"""El SELECT del panel /analisis no debe tumbarse por columnas opcionales ausentes."""
from pathlib import Path


def test_analisis_select_no_incluye_descuento_tuberia_catalogo():
    """
    descuento_tuberia_catalogo_id no está en todos los schema-cache de PostgREST.
    Incluirla en el SELECT del panel provocaba except silencioso → 0 regs / $0.
    """
    src = Path(__file__).resolve().parents[1].joinpath("main.py").read_text(encoding="utf-8")
    # Bloque del select del panel analisis (no otras rutas).
    start = src.index("def analisis_registros_obra(")
    end = src.index("\ndef ", start + 1)
    body = src[start:end]
    # Comentario puede mencionar la columna; el SELECT activo no debe incluirla.
    assert '_select_regs_ana_dims = (\n            "longitud, ancho, espesor, cantidad, "\n            "es_varilla, diametro_varilla, peso_kg_m"\n        )' in body
    assert "descuento_tuberia_catalogo_id," not in body
    assert "select_cols" in body
    assert "sicoe_analisis_v4" in src


def test_dashboard_scan_select_sin_descuento_tuberia():
    src = Path(__file__).resolve().parents[1].joinpath("main.py").read_text(encoding="utf-8")
    start = src.index("def _dashboard_scan_sicoe_by_item(")
    end = src.index("\ndef _dashboard_scan_sicoe_by_item_capitulo(")
    body = src[start:end]
    assert "descuento_tuberia_catalogo_id" not in body
