"""Tests — Excel institucional HE / asistencia / maquinaria."""
from datetime import date
from io import BytesIO

from openpyxl import load_workbook

from bitacora_horas_extra_export import (
    CODIGO_FORMATO_HORAS_EXTRA,
    EMPRESA_TODAS_LABEL,
    filas_informe_agrupadas,
)
from bitacora_informe_presencia import CODIGO_ASISTENCIA, meta_dias
from bitacora_informe_xlsx import generar_xlsx_horas_extra, generar_xlsx_presencia


def _payload_he(vista, **extra):
    base = {
        "contrato": {"numero": "CTO-3", "objeto": "Obra", "contratista": "Clara"},
        "empresa": EMPRESA_TODAS_LABEL,
        "fecha_desde": "2026-11-01",
        "fecha_hasta": "2026-11-15",
        "responsable": {"nombre": "Resp"},
        "elaboro": {"nombre": "Elab", "cargo": "Aux"},
        "aprobo": {"nombre": "Aprob", "cargo": "Dir"},
        "filas": vista,
        "formato": {
            "codigo": CODIGO_FORMATO_HORAS_EXTRA,
            "version": "1.0",
            "titulo": "INFORME DE HORAS EXTRAS DEL PERSONAL",
        },
    }
    base.update(extra)
    return base


def test_xlsx_he_formulas_numeros_y_sin_word():
    detalle = [
        {
            "nombre": "Ana Perez",
            "documento": "222",
            "fecha": "2026-11-11",
            "hora_inicio": "07:00",
            "hora_fin": "19:00",
            "tiempo_extra": 1.5,
            "extra_diurna": 1.5,
            "extra_nocturna": 0,
            "extra_festiva_diurna": 0,
            "extra_festiva_nocturna": 0,
            "observacion": "Cierre",
            "empresa": "Empresa A",
            "empresa_key": "empresa a",
        },
        {
            "nombre": "Luis Mora",
            "documento": "333",
            "fecha": "2026-11-12",
            "hora_inicio": "07:30",
            "hora_fin": "20:00",
            "tiempo_extra": 3.0,
            "extra_diurna": 2.0,
            "extra_nocturna": 1.0,
            "extra_festiva_diurna": 0,
            "extra_festiva_nocturna": 0,
            "observacion": "Extra",
            "empresa": "Empresa B",
            "empresa_key": "empresa b",
        },
    ]
    vista = filas_informe_agrupadas(detalle, agrupar_por_empresa=True)
    raw = generar_xlsx_horas_extra(_payload_he(vista))
    assert raw[:2] == b"PK"
    wb = load_workbook(BytesIO(raw))
    ws = wb.active
    assert "Todas las empresas" in str(ws.cell(3, 2).value) or any(
        "Todas las empresas" in str(c.value or "")
        for row in ws.iter_rows(min_row=2, max_row=6, max_col=6)
        for c in row
    )
    assert CODIGO_FORMATO_HORAS_EXTRA in str(ws.cell(1, 5).value or ws.cell(1, 9).value or "")

    # Buscar fila detalle Ana: números reales + fórmula total
    found_detalle = False
    found_sub_emp = False
    found_total = False
    for row in ws.iter_rows(min_row=1, max_row=ws.max_row):
        vals = [c.value for c in row]
        if vals[1] == "Ana Perez" and vals[3]:
            assert isinstance(vals[6], (int, float))
            assert vals[6] == 1.5
            assert isinstance(vals[10], str) and vals[10].startswith("=SUM(")
            found_detalle = True
        if isinstance(vals[1], str) and vals[1].startswith("Subtotal empresa"):
            assert isinstance(vals[6], str) and str(vals[6]).startswith("=")
            found_sub_emp = True
        if vals[1] == "Total general":
            assert isinstance(vals[10], str) and str(vals[10]).startswith("=")
            found_total = True
    assert found_detalle and found_sub_emp and found_total
    assert ws.freeze_panes is not None
    assert ws.page_setup.orientation == "landscape"
    assert ws.page_setup.fitToWidth == 1


def test_xlsx_he_rapido():
    import time

    detalle = []
    for i in range(40):
        detalle.append({
            "nombre": f"Colab {i:03d}",
            "documento": str(1000 + i),
            "fecha": "2026-11-10",
            "hora_inicio": "07:30",
            "hora_fin": "19:30",
            "tiempo_extra": 2.0,
            "extra_diurna": 1.5,
            "extra_nocturna": 0.5,
            "extra_festiva_diurna": 0,
            "extra_festiva_nocturna": 0,
            "observacion": "Extra",
            "empresa": "Empresa A" if i % 2 == 0 else "Empresa B",
            "empresa_key": "empresa a" if i % 2 == 0 else "empresa b",
        })
    vista = filas_informe_agrupadas(detalle, agrupar_por_empresa=True)
    t0 = time.perf_counter()
    raw = generar_xlsx_horas_extra(_payload_he(vista))
    assert time.perf_counter() - t0 < 10.0
    assert raw[:2] == b"PK"


def test_xlsx_asistencia_countif_y_festivo():
    dias = meta_dias([date(2026, 11, d) for d in (15, 16, 17)])  # D, festivo L, X
    filas = [
        {
            "tipo": "empresa",
            "nombre": "Empresa A",
            "marcas": ["", "", ""],
            "total": "",
        },
        {
            "tipo": "detalle",
            "no": 1,
            "nombre": "Ana Perez",
            "documento": "222",
            "cargo": "Oficial",
            "marcas": ["X", "", "X"],
            "total": 2,
        },
        {
            "tipo": "subtotal_empresa",
            "nombre": "Empresa A",
            "marcas": ["1", "", "1"],
            "total": 2,
        },
        {
            "tipo": "total",
            "nombre": "Total general",
            "marcas": ["1", "", "1"],
            "total": 2,
        },
    ]
    payload = {
        "tipo": "personal",
        "contrato": {"numero": "CTO-3", "objeto": "Obra", "contratista": "X"},
        "empresa": EMPRESA_TODAS_LABEL,
        "fecha_desde": "2026-11-15",
        "fecha_hasta": "2026-11-17",
        "dias": dias,
        "filas": filas,
        "formato": {
            "codigo": CODIGO_ASISTENCIA,
            "version": "1.0",
            "titulo": "INFORME DE ASISTENCIA DE PERSONAL",
        },
    }
    raw = generar_xlsx_presencia(payload)
    wb = load_workbook(BytesIO(raw))
    ws = wb.active
    # Encabezado día festivo sombreado
    fest_cell = None
    for c in range(5, 8):
        if ws.cell(ws.max_row > 0 and 1, c).value:  # noqa: silly
            pass
    # Buscar thead: fila con "No"
    header_row = None
    for r in range(1, 10):
        if ws.cell(r, 1).value == "No":
            header_row = r
            break
    assert header_row
    # Columna día 16 (festivo) entre fijas y total
    assert ws.cell(header_row, 6).fill.fgColor.rgb in ("00FED7AA", "FED7AA") or \
        str(ws.cell(header_row, 6).fill.fgColor.rgb or "").endswith("FED7AA")

    # Detalle: X y fórmula COUNTIF
    det = header_row + 2  # empresa + detalle
    # find Ana
    for r in range(header_row + 1, ws.max_row + 1):
        if ws.cell(r, 2).value == "Ana Perez":
            assert ws.cell(r, 5).value == "X"
            assert isinstance(ws.cell(r, 8).value, str)
            assert "COUNTIF" in ws.cell(r, 8).value
            break
    else:
        raise AssertionError("detalle Ana no encontrado")

    for r in range(header_row + 1, ws.max_row + 1):
        v = ws.cell(r, 2).value
        if isinstance(v, str) and v.startswith("Subtotal empresa"):
            assert "COUNTIF" in str(ws.cell(r, 5).value)
            break
    else:
        raise AssertionError("subtotal empresa no encontrado")
