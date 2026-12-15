"""No-regresión Informes CC-MES: fórmulas Presente→memoria, cadena Excel=PDF, redondeo.

Esta verificación se ejecuta antes de cerrar cambios en Informes. Comprueba:
- Presente acta = fórmula ROUND('memoria'!Htot,2)
- Valor Presente / acumulado / saldo / subtotales / CD / resumen son fórmulas
- Totales de memoria Excel = Presente CC-MES-001 = cadena PDF (mismo redondeo)
- Casos obligatorios HALF_UP
- Ítems aprobados sin PMT, descuentos negativos, orden
"""
from __future__ import annotations

import math
import sys
from io import BytesIO
from types import ModuleType, SimpleNamespace
from unittest.mock import patch

import pytest
from openpyxl import load_workbook

from corte_sub_conciliacion import build_resumen_conciliacion_4cols, valor_por_cantidad_vu
from excel_formula_eval import FormulaBook
from informe_mes_items import construir_cuadro_mensual, sumar_cantidad_por_clave
from plataforma_redondeo import excel_round
from sicoe_cantidad_redondeo import (
    cantidad_para_informe_memoria,
    totalizar_cantidad_informe_memoria,
)

CAP = "3. OBRAS DE ARTE (ALCANTARILLA)"
CAP_PMT = "2. SEÑALIZACIÓN Y CANALIZACIÓN"
CAP_PAV = "2. ESTRUCTURA DE PAVIMENTO Y ADOQUINES"

# Casos obligatorios (ndigits=2 salvo 0.0045→3 dp)
CASOS_OBLIGATORIOS = [
    (3.525, 2, 3.53),
    (-3.525, 2, -3.53),
    (4.935, 2, 4.94),
    (0.345, 2, 0.35),
    (0.015, 2, 0.02),
    (2.675, 2, 2.68),
    (1.005, 2, 1.01),
    (0.0045, 3, 0.005),
    (125.10, 2, 125.10),
    (84, 2, 84.0),
]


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


def _listado(cap, item, desc, *, vu=1000.0, estado="Aprobado", id_=1, und="M2"):
    return {
        "id": id_,
        "capitulo": cap,
        "item_numero": item,
        "descripcion": desc,
        "unidad": und,
        "precio_unitario": vu,
        "estado_precio": estado,
    }


def _reg(cap, item, desc, numero, *, L, A="", E="", C="", und="M2", vu=1000.0, desc_tub=False):
    from sicoe_cantidad_redondeo import cantidad_total_como_excel

    row = {
        "capitulo": cap,
        "item_numero": item,
        "item_descripcion": desc,
        "unidad": und,
        "numero_registro": numero,
        "longitud": L,
        "ancho": A,
        "espesor": E,
        "cantidad": C,
        "vlr_unitario": vu,
        "observacion": "",
        "abs_inicio": "",
        "abs_final": "",
        "infraestructura": "",
    }
    if desc_tub:
        row["descuento_tuberia_catalogo_id"] = 99
    cant = cantidad_para_informe_memoria(row)
    row["cantidad_total"] = cant  # puede estar desfasado a propósito en otros tests
    row["costo_directo"] = valor_por_cantidad_vu(cant, vu)
    return row


def _dataset_completo():
    """Ítems con HALF_UP (.x5), descuento negativo, PMT excluido, pendiente excluido."""
    filas = [
        _listado(CAP, "3.4.", "Alcantarilla", vu=104491.0, id_=1),
        _listado(CAP, "3.7.", "Caja", vu=190300.0, id_=2),
        _listado(CAP_PAV, "2.1", "Subbase", vu=50000.0, id_=3, und="M3"),
        _listado(CAP_PMT, "9.1", "Señal PMT", vu=100.0, id_=4),
        _listado(CAP, "3.9.", "Pendiente", vu=10.0, estado="Pendiente", id_=5),
    ]
    # 7.5 × 0.47 = 3.525 → 3.53 (HALF_UP); histórico HALF_EVEN sería 3.52
    regs = [
        _reg(CAP, "3.4.", "Alcantarilla", 483, L=7.5, A=0.47, vu=104491.0),
        _reg(CAP, "3.4.", "Alcantarilla", 484, L=7.5, A=0.47, vu=104491.0, desc_tub=True),
        _reg(CAP, "3.7.", "Caja", 732, L=10.5, A=0.47, vu=190300.0),
        _reg(CAP, "3.7.", "Caja", 733, L=1.0, A=2.0, E=1.0, vu=190300.0),
        _reg(CAP_PAV, "2.1", "Subbase", 10, L=1.005, A=1, E=1, und="M3", vu=50000.0),
        _reg(CAP_PMT, "9.1", "Señal PMT", 99, L=4, vu=100.0),
        _reg(CAP, "3.9.", "Pendiente", 88, L=5, vu=10.0),
    ]
    # Forzar cantidad_total histórico erróneo en 483/484 para demostrar cadena Excel.
    for r in regs:
        if r["numero_registro"] in (483, 484):
            r["cantidad_total"] = -3.52 if r.get("descuento_tuberia_catalogo_id") else 3.52
    return filas, regs


def _libro_y_cuadro(filas, regs, *, agrupar_np=False):
    inf = _import_informes_with_stubs()
    cant_pres = sumar_cantidad_por_clave(regs)
    cuadro = construir_cuadro_mensual(
        filas,
        cantidades_por_clave={
            (f["capitulo"], f["item_numero"]): 500.0 for f in filas
        },
        cant_presente=cant_pres,
        claves_con_registros_acta=cant_pres.keys(),
    )
    items = list(cuadro["items"])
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
        "total_costo": sum(float(it["valor_presente"]) for it in items),
        "resumen_4cols": r4,
        "otros_conceptos": [],
        "usuario_nombre": "Ana Pérez",
        "usuario_cargo": "Residente",
    }
    user = {"nombre": "Ana", "apellidos": "Pérez", "cargo_nombre": "Residente"}

    def _fetch(_sb, _cid, inum, **_kw):
        return [r for r in regs if str(r.get("item_numero")) == str(inum)]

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
        patch("informe_mes_items.fetch_listado_contrato", return_value=filas),
    ):
        raw = inf._cc_mes_integral_excel_bytes(
            3, 625, user, nivel_aprobacion=4, agrupar_np=agrupar_np
        )
    wb = load_workbook(BytesIO(raw))
    return inf, items, cuadro, wb, regs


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


def _sheet_tot_h(wb, sheet_name):
    ws = wb[sheet_name]
    for r in range(1, ws.max_row + 1):
        if ws.cell(r, 1).value == "CANTIDAD TOTAL DEL ÍTEM":
            return r, ws.cell(r, 8).value
    raise AssertionError(f"sin total ítem en {sheet_name}")


def test_casos_redondeo_obligatorios():
    for valor, nd, esperado in CASOS_OBLIGATORIOS:
        assert excel_round(valor, nd) == esperado, (valor, nd, excel_round(valor, nd))


def test_no_regresion_formulas_y_cadena_excel_pdf():
    filas, regs = _dataset_completo()
    inf, items, cuadro, wb, regs = _libro_y_cuadro(filas, regs)
    ws = wb["CC-MES-001"]
    book = FormulaBook(wb)

    # Universo: sin PMT ni pendiente
    nums = {it["item_numero"] for it in items}
    assert "9.1" not in nums
    assert "3.9." not in nums
    assert {"3.4.", "3.7.", "2.1"} <= nums

    # Memorias solo de ítems del informe con ejecución
    mem_sheets = [n for n in wb.sheetnames if n != "CC-MES-001"]
    assert len(mem_sheets) >= 3
    assert not any("9.1" in n or "3.9" in n for n in mem_sheets)

    diffs = []
    for row in _filas_item(ws):
        num = str(ws.cell(row, 1).value)
        it = next(x for x in items if str(x["item_numero"]) == num)
        cant_pres_cell = ws.cell(row, 8).value
        val_pres_cell = ws.cell(row, 9).value
        acum_cell = ws.cell(row, 10).value
        saldo_cell = ws.cell(row, 12).value

        if abs(float(it["cant_presente"])) > 1e-12:
            if not (isinstance(cant_pres_cell, str) and cant_pres_cell.startswith("=ROUND(") and "!H" in cant_pres_cell):
                diffs.append(f"{num}: Presente no es fórmula H ({cant_pres_cell!r})")
        if not (isinstance(val_pres_cell, str) and "ROUND(" in str(val_pres_cell) and ",0)" in str(val_pres_cell)):
            diffs.append(f"{num}: valor Presente no formulado")
        if not (isinstance(acum_cell, str) and acum_cell.startswith("=ROUND(")):
            diffs.append(f"{num}: acumulado no formulado")
        if not (isinstance(saldo_cell, str) and saldo_cell.startswith("=ROUND(")):
            diffs.append(f"{num}: saldo no formulado")

        # Cadena PDF: suma memoria = cant_presente del cuadro
        regs_item = [r for r in regs if str(r["item_numero"]) == num and r["capitulo"] == it["capitulo"]]
        # Incluir solo regs de claves del informe (mismo capítulo)
        pdf_tot = float(excel_round(totalizar_cantidad_informe_memoria(regs_item), 2))
        excel_pres = float(book.eval_cell("CC-MES-001", row, 8))
        if not math.isclose(excel_pres, float(it["cant_presente"]), abs_tol=1e-9):
            diffs.append(
                f"{num}: Excel Presente {excel_pres} != cuadro {it['cant_presente']}"
            )
        if not math.isclose(excel_pres, pdf_tot, abs_tol=1e-9):
            diffs.append(f"{num}: Excel Presente {excel_pres} != PDF cadena {pdf_tot}")

        # Valor PDF = ROUND(cant×VU,0)
        pdf_val = valor_por_cantidad_vu(excel_pres, it["vlr_unitario"])
        excel_val = float(book.eval_cell("CC-MES-001", row, 9))
        if not math.isclose(excel_val, pdf_val, abs_tol=1e-9):
            diffs.append(f"{num}: valor Excel {excel_val} != PDF {pdf_val}")

        # Memoria sheet H total == Presente
        if abs(float(it["cant_presente"])) > 1e-12:
            mem = next(s for s in mem_sheets if num.rstrip(".") in s or num in s)
            tot_r, tot_f = _sheet_tot_h(wb, mem)
            assert isinstance(tot_f, str) and tot_f.startswith("=")
            mem_tot = float(book.eval_cell(mem, tot_r, 8))
            # Presente = ROUND(mem_tot, 2)
            if not math.isclose(excel_pres, float(excel_round(mem_tot, 2)), abs_tol=1e-9):
                diffs.append(f"{num}: Presente {excel_pres} != ROUND(mem H {mem_tot},2)")

    # HALF_UP explícito en 3.4 / 3.7
    by = {it["item_numero"]: it for it in items}
    assert by["3.4."]["cant_presente"] == excel_round(3.53 + (-3.53), 2)  # 0
    assert by["3.7."]["cant_presente"] == excel_round(4.94 + 2.0, 2)  # 6.94
    assert by["2.1"]["cant_presente"] == 1.01

    # Costo Directo formulado
    cd_row = next(r for r in range(9, ws.max_row + 1) if ws.cell(r, 1).value == "Costo Directo")
    assert isinstance(ws.cell(cd_row, 9).value, str) and str(ws.cell(cd_row, 9).value).startswith("=")
    cd_excel = float(book.eval_cell("CC-MES-001", cd_row, 9))
    cd_pdf = sum(float(it["valor_presente"]) for it in items)
    if not math.isclose(cd_excel, cd_pdf, abs_tol=1e-6):
        diffs.append(f"Costo Directo Excel {cd_excel} != PDF {cd_pdf}")

    # Resumen de conciliación presente
    resumen = next(
        r for r in range(1, ws.max_row + 1) if ws.cell(r, 1).value == "RESUMEN DE CONCILIACIÓN"
    )
    assert resumen > 0

    assert not diffs, "Fallos no-regresión:\n" + "\n".join(diffs)


def test_cadena_registro_483_484_half_up():
    """Regs foco: 7.5×0.47 → 3.53 / −3.53 (no 3.52 HALF_EVEN)."""
    pos = _reg(CAP, "3.4.", "A", 483, L=7.5, A=0.47)
    neg = _reg(CAP, "3.4.", "A", 484, L=7.5, A=0.47, desc_tub=True)
    pos["cantidad_total"] = 3.52
    neg["cantidad_total"] = -3.52
    assert cantidad_para_informe_memoria(pos) == 3.53
    assert cantidad_para_informe_memoria(neg) == -3.53
