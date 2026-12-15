"""Memorias deben traer es_varilla/peso para pintar Ancho = kg/m."""
from ccd_conciliacion import _SEL_MEMORIA_CC_MES
from sicoe_cantidad_redondeo import (
    cantidad_total_como_excel,
    excel_formula_cantidad_total,
    redondear_peso_kg_m,
)
from sicoe_varilla import sicoe_es_varilla_registro, sicoe_peso_factor_varilla


def test_sel_memoria_cc_mes_incluye_campos_varilla():
    assert "es_varilla" in _SEL_MEMORIA_CC_MES
    assert "peso_kg_m" in _SEL_MEMORIA_CC_MES
    assert "diametro_varilla" in _SEL_MEMORIA_CC_MES


def test_excel_pdf_factor_usa_catalogo_si_ancho_null():
    r = {
        "unidad": "kg",
        "es_varilla": True,
        "longitud": 2.05,
        "ancho": None,
        "cantidad": 4,
        "peso_kg_m": 0.99,
        "diametro_varilla": "1/2",
        "cantidad_total": 8.15,
    }
    assert sicoe_es_varilla_registro(r) is True
    peso = sicoe_peso_factor_varilla(
        ancho=r["ancho"], peso_kg_m=r["peso_kg_m"], diametro_varilla=r["diametro_varilla"]
    )
    assert peso == 0.994
    # Valor que debe ir a columna ANCHO del Excel/PDF
    assert redondear_peso_kg_m(peso) == 0.994
    # Long × Ancho × Cant = total de plataforma
    r2 = {**r, "ancho": 0.994, "peso_kg_m": 0.994}
    assert cantidad_total_como_excel(r2) == 8.15
    f = excel_formula_cantidad_total(12, es_varilla=True)
    assert "E12" in f and "D12" in f and "G12" in f and "F12" not in f


def test_fallback_sin_flag_si_hay_diametro_kg():
    r = {
        "unidad": "kg",
        # es_varilla omitido (select antiguo)
        "diametro_varilla": "1/2",
        "peso_kg_m": 0.99,
    }
    assert sicoe_es_varilla_registro(r) is True
