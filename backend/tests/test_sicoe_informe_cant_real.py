"""Memoria PDF/Excel: CANT TOT = cantidad_total guardada (regla Excel al persistir)."""
from sicoe_cantidad_redondeo import (
    cantidad_para_informe_memoria,
    excel_formula_cantidad_total,
    totalizar_cantidad_informe_memoria,
)


def test_memoria_usa_cantidad_total_guardada_aunque_dims_digan_otra():
    """Salidas no recalculan: usan el valor persistido (corrección vía dry_run/apply)."""
    row = {
        "numero_registro": 274,
        "longitud": 4,
        "ancho": 1.9,
        "espesor": 1.7,
        "cantidad_total": 12.88,  # desfasado vs producto Excel 12.92
        "unidad": "M3",
    }
    assert cantidad_para_informe_memoria(row) == 12.88


def test_memoria_con_guardado_alineado_excel():
    row = {
        "longitud": 4,
        "ancho": 1.9,
        "espesor": 1.7,
        "cantidad_total": 12.92,
        "unidad": "M3",
    }
    assert cantidad_para_informe_memoria(row) == 12.92


def test_sin_dims_usa_guardado():
    row = {"cantidad_total": 7.5, "unidad": "M3"}
    assert cantidad_para_informe_memoria(row) == 7.5


def test_descuento_catalogo_negativo():
    row = {
        "longitud": 2,
        "ancho": 3,
        "espesor": 1,
        "cantidad_total": 6,
        "descuento_tuberia_catalogo_id": 9,
    }
    assert cantidad_para_informe_memoria(row) == -6.0


def test_total_informe_suma_guardados():
    regs = [
        {
            "longitud": 4,
            "ancho": 1.9,
            "espesor": 1.7,
            "cantidad_total": 12.88,
            "unidad": "M3",
        },
        {
            "longitud": 1,
            "ancho": 1,
            "espesor": 1,
            "cantidad_total": 0.99,
            "unidad": "M3",
        },
    ]
    assert abs(totalizar_cantidad_informe_memoria(regs) - 13.87) < 1e-9


def test_casos_half_up_excel_7_5_y_10_5():
    """Producto terminado en 5: Excel ROUND → arriba (3.53 / 4.94)."""
    from plataforma_redondeo import calcular_cantidad_con_redondeo

    assert calcular_cantidad_con_redondeo(7.5, 0.47, None, None) == 3.53
    assert calcular_cantidad_con_redondeo(10.5, 0.47, None, None) == 4.94


def test_excel_formula_hace_round_producto():
    f = excel_formula_cantidad_total(25)
    assert f.startswith("=")
    assert "ROUND(" in f
    assert "D25" in f and "E25" in f and "F25" in f and "G25" in f
