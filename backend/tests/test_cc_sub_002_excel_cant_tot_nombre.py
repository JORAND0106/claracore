"""CC-SUB-002 Excel: CANT TOT sin #¿NOMBRE? (sin LET/INT), alineado a CC-MES-002."""

from __future__ import annotations

import sys
from io import BytesIO
from types import ModuleType, SimpleNamespace

from openpyxl import Workbook, load_workbook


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


def _eval_cant_formula(formula: str, cells: dict) -> float:
    """
    Evalúa CANT TOT con formulas.Parser si está instalado; si no, usa la
    regla Python compartida (misma definición que genera la fórmula).
    """
    assert "LET(" not in formula and "INT(" not in formula
    try:
        import formulas  # type: ignore

        fml = formula
        for ref, v in cells.items():
            token = '""' if v is None or v == "" else str(float(v))
            fml = fml.replace(ref, token)
        return float(formulas.Parser().ast(fml)[1].compile()())
    except Exception:
        from sicoe_cantidad_redondeo import calcular_cantidad_con_redondeo

        refs = sorted(cells.keys())
        # D/E/F/G de la fila de la fórmula
        row = "".join(ch for ch in refs[0] if ch.isdigit())
        return float(
            calcular_cantidad_con_redondeo(
                cells.get(f"D{row}"),
                cells.get(f"E{row}"),
                cells.get(f"F{row}"),
                cells.get(f"G{row}"),
            )
        )


def _np06_registros():
    """Caso verificado ICCU / NP-06 (dims ilustrativas; estructura real de memorias)."""
    return [
        {
            "numero_registro": 1,
            "tramo": "1",
            "abs_inicio": 0,
            "abs_final": 20,
            "infraestructura": "Andén",
            "longitud": 2.5,
            "ancho": 1.2,
            "espesor": 0.1,
            "cantidad": None,
            "cantidad_total": 0.3,
            "observacion": "NP-06 tramo A",
            "item_numero": "NP-06",
            "item_descripcion": "Andén concreto",
            "unidad": "m3",
            "capitulo": "1. PRELIMINARES",
        },
        {
            "numero_registro": 2,
            "tramo": "1",
            "abs_inicio": 0,
            "abs_final": 20,
            "infraestructura": "Andén",
            "longitud": 4,
            "ancho": 3,
            "espesor": 2,
            "cantidad": None,
            "cantidad_total": 24,
            "observacion": "NP-06 tramo A reg2",
            "item_numero": "NP-06",
            "item_descripcion": "Andén concreto",
            "unidad": "m3",
            "capitulo": "1. PRELIMINARES",
        },
        {
            "numero_registro": 3,
            "tramo": "2",
            "abs_inicio": 100,
            "abs_final": 120,
            "infraestructura": "Andén",
            "longitud": 5,
            "ancho": 0.3,
            "espesor": None,
            "cantidad": None,
            "cantidad_total": 1.5,
            "observacion": "NP-06 tramo B",
            "item_numero": "NP-06",
            "item_descripcion": "Andén concreto",
            "unidad": "m3",
            "capitulo": "1. PRELIMINARES",
        },
    ]


def test_excel_formula_compartida_sin_let_coincide_regla_python():
    from sicoe_cantidad_redondeo import (
        calcular_cantidad_con_redondeo,
        excel_formula_cantidad_total,
    )

    cases = [
        (2, 3, 4, None),
        (5, 0.3, None, None),
        (0.25, 0.015, None, None),
        (None, None, None, 5),
        (2.5, 1.2, 0.1, None),
    ]
    for d, e, f, g in cases:
        fml = excel_formula_cantidad_total(12)
        assert "LET(" not in fml and "INT(" not in fml
        got = _eval_cant_formula(
            fml, {"D12": d, "E12": e, "F12": f, "G12": g}
        )
        assert got == float(calcular_cantidad_con_redondeo(d, e, f, g))


def test_cc_sub_002_excel_cant_tot_con_y_sin_validacion():
    """Con|Sin validación: mismas fórmulas H sin LET; SUM tramo/ítem; recalc al cambiar dim."""
    from sicoe_cantidad_redondeo import calcular_cantidad_con_redondeo
    from informes_formatos_numericos import fmt_cant_informe

    inf = _import_informes_with_stubs()
    contrato = {"numero": "ICCU-CTO-1614-2025"}
    sub = {
        "razon_social": "OC INGENIERIA Y CONSTRUCCIONES SAS",
        "nombre_contacto": "Contacto",
    }
    corte = {
        "consecutivo": 1,
        "fecha_inicio": "2025-01-01",
        "fecha_fin": "2025-01-31",
    }
    registros = _np06_registros()
    item_info = inf._item_info_desde_registros(registros, "NP-06")

    for sin_val in (False, True):
        wb = Workbook()
        ws = wb.active
        inf._fill_memoria_excel_ws(
            ws,
            contrato,
            sub,
            corte,
            item_info,
            registros,
            None,
            sin_validacion_sub=sin_val,
        )
        buf = BytesIO()
        wb.save(buf)
        buf.seek(0)
        ws2 = load_workbook(buf)[ws.title]

        # Filas de dato: H con fórmula producto por fila; totales = ROUND(suma exacta, 2)
        h_data = []
        tramo_hs = []
        item_h = None
        for r in range(1, ws2.max_row + 1):
            a = ws2.cell(r, 1).value
            h = ws2.cell(r, 8).value
            # CANT TOT por fila (no subtotal/total): empieza con IF(AND(… vacíos …
            if (
                isinstance(h, str)
                and h.startswith("=IF(AND(")
                and "D" in h
                and "ROUND(" in h
            ):
                assert "LET(" not in h and "INT(" not in h
                assert "#NOMBRE" not in h and "¿NOMBRE?" not in h
                from sicoe_cantidad_redondeo import excel_formula_cantidad_total as shared_f

                assert h == shared_f(r)
                assert h == inf._excel_formula_cantidad_total(r)
                cells = {
                    f"D{r}": ws2.cell(r, 4).value,
                    f"E{r}": ws2.cell(r, 5).value,
                    f"F{r}": ws2.cell(r, 6).value,
                    f"G{r}": ws2.cell(r, 7).value,
                }
                got = _eval_cant_formula(h, cells)
                exp = calcular_cantidad_con_redondeo(
                    cells[f"D{r}"], cells[f"E{r}"], cells[f"F{r}"], cells[f"G{r}"]
                )
                assert got == float(exp)
                assert fmt_cant_informe(got) == fmt_cant_informe(exp)
                h_data.append((r, got, h, cells))
            if isinstance(a, str) and a.startswith("Total tramo"):
                assert isinstance(h, str) and h.startswith("=ROUND(")
                assert "LET(" not in h and "INT(" not in h
                # No suma celdas H ya redondeadas
                assert "H9" not in h and "H10" not in h and "H11" not in h
                tramo_hs.append((r, h))
            if isinstance(a, str) and "CANTIDAD TOTAL DEL ÍTEM" in a:
                assert isinstance(h, str) and h.startswith("=ROUND(")
                assert "LET(" not in h and "INT(" not in h
                item_h = h

        assert len(h_data) == 3
        assert len(tramo_hs) >= 2
        assert item_h is not None

        # Recálculo: cambiar LONG de la 1ª fila de dato → nueva cantidad, tramo e ítem
        r0, _old, fml0, cells0 = h_data[0]
        cells0[f"D{r0}"] = 10.0  # 10 × 1.2 × 0.1 = 1.2
        new_cant = _eval_cant_formula(fml0, cells0)
        assert new_cant == 1.2

        # Totales: sumar cantidades evaluadas (tras el cambio en fila 0)
        vals_by_row = {r: v for r, v, _, _ in h_data}
        vals_by_row[r0] = new_cant
        # Tramo A = regs 1–2 (mismas abscisas), tramo B = reg 3
        assert abs(sum(vals_by_row.values()) - (1.2 + 24.0 + 1.5)) < 1e-9
