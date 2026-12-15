"""CC-MES integral: Presente = fórmula memoria H; encabezado sin corte/sub."""
from __future__ import annotations

import sys
from io import BytesIO
from types import ModuleType, SimpleNamespace
from unittest.mock import MagicMock, patch

from openpyxl import load_workbook

from corte_sub_conciliacion import build_resumen_conciliacion_4cols, valor_por_cantidad_vu
from excel_formula_eval import FormulaBook


def _import_informes_with_stubs():
    if "informes" in sys.modules:
        return sys.modules["informes"]

    stubs = {
        "main": SimpleNamespace(
            get_current_user=lambda: None,
            get_current_user_optional=lambda: None,
        ),
        "mail_smtp": SimpleNamespace(try_send_text_email=lambda *a, **k: None),
    }
    saved = {}
    for name, mod in stubs.items():
        saved[name] = sys.modules.get(name)
        fake = ModuleType(name)
        for k, v in vars(mod).items():
            if not k.startswith("_"):
                setattr(fake, k, v)
        sys.modules[name] = fake

    for extra in ("passlib", "passlib.context", "jose", "python_jose"):
        if extra not in sys.modules:
            sys.modules[extra] = ModuleType(extra)

    try:
        import informes as inf  # noqa: WPS433
    finally:
        for name, prev in saved.items():
            if prev is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = prev
    return inf


CAP = "3. OBRAS DE ARTE (ALCANTARILLA)"


def _item(num, desc, vu, act, pres, ant):
    acum = round(float(ant) + float(pres), 2)
    saldo = round(float(act) - acum, 2)
    return {
        "capitulo": CAP,
        "item_numero": num,
        "item_descripcion": desc,
        "unidad": "M",
        "norma_tecnica": "",
        "vlr_unitario_sub": vu,
        "vlr_unitario": vu,
        "cant_actualizadas": act,
        "cant_presente": pres,
        "cant_acum_anterior": ant,
        "cantidad": pres,
        "costo_directo": valor_por_cantidad_vu(pres, vu),
        "cant_acumulado": acum,
        "cant_saldo": saldo,
        "valor_actualizadas": valor_por_cantidad_vu(act, vu),
        "valor_presente": valor_por_cantidad_vu(pres, vu),
        "valor_acumulado": valor_por_cantidad_vu(acum, vu),
        "valor_saldo": valor_por_cantidad_vu(saldo, vu),
    }


def _libro_integral(items, *, memoria_inflada: dict | None = None):
    """Genera Excel integral; memoria_inflada fuerza H distinto de cant_presente."""
    inf = _import_informes_with_stubs()
    r4 = build_resumen_conciliacion_4cols(items=items)
    contrato = {
        "numero": "ICCU-CTO-1614-2025",
        "contratista": "Ctor",
        "nit": "900",
        "interventoria": "Int",
    }
    ctx = {
        "contrato": contrato,
        "acta": {
            "numero_rpo": "2",
            "consecutivo": 2,
            "fecha_inicio": "2026-10-06",
            "fecha_fin": "2026-10-31",
        },
        "items": items,
        "total_costo": sum(it["valor_presente"] for it in items),
        "resumen_4cols": r4,
        "otros_conceptos": [],
        "usuario_nombre": "Ana Pérez",
        "usuario_cargo": "Residente",
    }
    user = {"nombre": "Ana", "apellidos": "Pérez", "cargo_nombre": "Residente"}
    inflada = memoria_inflada or {}

    def _fetch(_sb, _cid, inum, **_kw):
        it = next((x for x in items if str(x["item_numero"]) == str(inum)), None)
        if not it or float(it["cant_presente"]) <= 0:
            return []
        # Si memoria_inflada pide otra cantidad, L=inflada y A/E/C vacíos → H = inflada.
        cant = float(inflada.get(str(inum), it["cant_presente"]))
        return [
            {
                "numero_registro": 1,
                "capitulo": it["capitulo"],
                "item_numero": it["item_numero"],
                "item_descripcion": it["item_descripcion"],
                "unidad": it["unidad"],
                "longitud": cant,
                "ancho": "",
                "espesor": "",
                "cantidad": "",
                "cantidad_total": it["cant_presente"],
                "observacion": "",
                "abs_inicio": "",
                "abs_final": "",
                "infraestructura": "",
            }
        ]

    with (
        patch.object(inf, "_acta_pertenece_contrato", return_value=True),
        patch.object(inf, "_contexto_acta_mes_conciliacion", return_value=ctx),
        patch.object(inf, "_row", return_value=contrato),
        patch.object(
            inf,
            "_get_firma_cfg_para_documento",
            return_value={
                "aprobo_nombre": "Ing. Interventor",
                "aprobo_cargo": "Director de interventoría",
            },
        ),
        patch.object(inf, "_sub_corte_dummy_memoria", return_value=({}, {})),
        patch.object(inf, "fetch_registros_memoria_cc_mes_alineado_acta", side_effect=_fetch),
        patch(
            "informe_mes_items.fetch_listado_contrato",
            return_value=[
                {
                    "id": i + 1,
                    "capitulo": it["capitulo"],
                    "item_numero": it["item_numero"],
                    "descripcion": it.get("item_descripcion") or "",
                    "unidad": it.get("unidad") or "",
                    "precio_unitario": it.get("vlr_unitario") or 0,
                    "estado_precio": "Aprobado",
                }
                for i, it in enumerate(items)
            ],
        ),
    ):
        raw = inf._cc_mes_integral_excel_bytes(3, 620, user, nivel_aprobacion=4)
    return items, raw, load_workbook(BytesIO(raw))


def _filas_item(ws):
    rows = []
    for r in range(9, ws.max_row + 1):
        val = ws.cell(r, 1).value
        if val in (None, "") or (isinstance(val, str) and str(val).startswith("Subtotal")):
            continue
        if val == "RESUMEN DE CONCILIACIÓN":
            break
        rows.append(r)
    return rows


def test_presente_es_formula_hacia_h_de_memoria():
    """Presente acta = ROUND('memoria'!Htot,2); valor = ROUND(cant×VU,0)."""
    items = [
        _item("3.4.", "Alcantarilla", 104491.0, 200, 86.97, 0),
        _item("3.7.", "Caja", 190300.0, 300, 126.56, 0),
        _item("3.8.", "Cabezal", 9765.0, 400, 219.23, 0),
    ]
    # Memoria con dims = cant_presente → H evalúa a cant_presente.
    _items, _raw, wb = _libro_integral(items)
    ws = wb["CC-MES-001"]
    book = FormulaBook(wb)
    by_num = {it["item_numero"]: it for it in items}
    for row in _filas_item(ws):
        num = str(ws.cell(row, 1).value)
        it = by_num[num]
        pres = ws.cell(row, 8).value
        assert isinstance(pres, str) and pres.startswith("=ROUND(") and "!H" in pres
        assert book.eval_cell("CC-MES-001", row, 8) == it["cant_presente"]
        val = ws.cell(row, 9).value
        assert isinstance(val, str) and "ROUND(" in val
        assert book.eval_cell("CC-MES-001", row, 9) == it["valor_presente"]

    cd_row = next(
        r for r in range(9, ws.max_row + 1) if ws.cell(r, 1).value == "Costo Directo"
    )
    esperado = sum(it["valor_presente"] for it in items)
    assert book.eval_cell("CC-MES-001", cd_row, 9) == esperado


def test_presente_sigue_h_cuando_dims_memoria_difieren_de_cant_presente():
    """Cadena Excel: si H de memoria cambia, Presente y valor se recalculan."""
    items = [
        _item("3.4.", "Alcantarilla", 1000.0, 200, 86.97, 0),
    ]
    _items, _raw, wb = _libro_integral(items, memoria_inflada={"3.4.": 122.22})
    ws = wb["CC-MES-001"]
    book = FormulaBook(wb)
    row = _filas_item(ws)[0]
    assert isinstance(ws.cell(row, 8).value, str) and "!H" in str(ws.cell(row, 8).value)
    assert book.eval_cell("CC-MES-001", row, 8) == 122.22
    assert book.eval_cell("CC-MES-001", row, 9) == valor_por_cantidad_vu(122.22, 1000.0)


def test_encabezado_acta_rpo_sin_subcontratista_ni_corte():
    items = [_item("3.4.", "Alcantarilla", 1000.0, 10, 2.5, 1.5)]
    _items, _raw, wb = _libro_integral(items)
    ws = wb["CC-MES-001"]
    texto = " | ".join(
        str(c.value)
        for row in ws.iter_rows(min_row=1, max_row=8, max_col=13)
        for c in row
        if c.value is not None
    )
    assert "INFORME EJECUCIÓN MENSUAL" in texto
    assert "CC-MES-001" in texto
    assert "ACTA RPO" in texto
    assert "CONSECUTIVO" in texto
    assert "PERÍODO DEL ACTA" in texto
    assert "SUBCONTRATISTA" not in texto
    assert "INFORME CORTE DE SUB" not in texto
    assert "PERÍODO DEL CORTE" not in texto
    # Valor de meta: Acta RPO 2 (no etiqueta CORTE 02).
    assert any(
        str(c.value) == "2"
        for row in ws.iter_rows(min_row=3, max_row=3, max_col=13)
        for c in row
    )
    # Firma interventoría, no subcontratista.
    firmas = " | ".join(
        str(c.value)
        for row in ws.iter_rows(min_row=1, max_row=ws.max_row, max_col=2)
        for c in row
        if isinstance(c.value, str) and "Aprob" in c.value
    )
    assert "Aprobó (interventoría):" in firmas
    assert "Aprobó (subcontratista)" not in firmas


def test_acumulado_suma_anterior_mas_presente():
    items = [_item("3.4.", "Alcantarilla", 1000.0, 10, 2.5, 1.5)]
    _items, _raw, wb = _libro_integral(items)
    ws = wb["CC-MES-001"]
    book = FormulaBook(wb)
    row = _filas_item(ws)[0]
    assert book.eval_cell("CC-MES-001", row, 8) == 2.5
    assert book.eval_cell("CC-MES-001", row, 10) == 4.0  # 1.5 + 2.5
    assert book.eval_cell("CC-MES-001", row, 11) == valor_por_cantidad_vu(4.0, 1000.0)


def test_actas_enviadas_anteriores_exige_conciliacion_enviada():
    """Acumulado anterior solo incluye actas con acta_mes_conciliacion.estado=enviado."""
    import acta_mes_conciliacion as amc

    conc_table = MagicMock()
    conc_table.select.return_value.eq.return_value.eq.return_value.execute.return_value.data = [
        {"acta_id": 100, "estado": amc.ESTADO_ENVIADO, "contrato_id": 3},
    ]
    actas_table = MagicMock()
    actas_table.select.return_value.eq.return_value.in_.return_value.execute.return_value.data = [
        {
            "id": 100,
            "contrato_id": 3,
            "consecutivo": 1,
            "numero_rpo": "1",
            "fecha_inicio": "2026-09-01",
            "fecha_fin": "2026-09-30",
            "tipo_grupo": "RPO",
        },
    ]

    def table_sel(name):
        return conc_table if name == "acta_mes_conciliacion" else actas_table

    sb = MagicMock()
    sb.table.side_effect = table_sel
    out = amc.actas_enviadas_anteriores(sb, contrato_id=3, consecutivo_actual=2)
    assert len(out) == 1
    assert int(out[0]["id"]) == 100
    assert int(out[0]["consecutivo"]) == 1

    # Sin ninguna enviada → acumulado anterior vacío (Acumulado = Presente).
    conc_table.select.return_value.eq.return_value.eq.return_value.execute.return_value.data = []
    assert amc.actas_enviadas_anteriores(sb, contrato_id=3, consecutivo_actual=2) == []
