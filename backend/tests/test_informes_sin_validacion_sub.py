"""CC-SUB: selector Con|Sin validación — pruebas sin importar informes.py completo."""
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "informes.py").read_text(encoding="utf-8")
MAIN = (ROOT / "main.py").read_text(encoding="utf-8")


def test_helpers_y_query_en_fuente():
    assert "_SIN_VALIDACION_SUB_Q = Query(" in SRC
    assert '_LEYENDA_SIN_VALIDACION_SUB = "Sin validación del subcontratista"' in SRC
    assert "def _aceptar_sin_validacion_sub(" in SRC
    assert "def _html_banner_sin_validacion_sub(" in SRC
    assert "def _excel_leyenda_sin_validacion_sub(" in SRC


def test_contexto_acepta_sin_validacion():
    assert "sin_validacion: bool = False," in SRC
    assert '"sin_validacion": bool(sin_validacion),' in SRC
    assert "_aceptar_sin_validacion_sub(" in SRC


def test_pdf_excel_exponen_query():
    assert SRC.count("sin_validacion: bool = _SIN_VALIDACION_SUB_Q") >= 6
    for name in (
        "def pdf_corte_sub(",
        "def pdf_memoria_item(",
        "def pdf_memoria_corte_completo(",
        "def excel_corte_subcontratista(",
        "def excel_memoria_item(",
        "def excel_memoria_corte_completo(",
    ):
        assert name in SRC


def test_leyenda_en_html_y_excel():
    assert "sin_validacion_sub=sin_validacion" in SRC or "sin_validacion_sub=sin_val" in SRC
    assert "_html_banner_sin_validacion_sub()" in SRC
    assert "_excel_leyenda_sin_validacion_sub(" in SRC
    assert "Sin validación del subcontratista" in SRC


def test_main_json_endpoints_exponen_query():
    assert "_SIN_VALIDACION_SUB_Q" in MAIN
    assert MAIN.count("sin_validacion: bool = _SIN_VALIDACION_SUB_Q") >= 4
