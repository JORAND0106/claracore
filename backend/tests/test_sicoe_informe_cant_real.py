"""Memoria PDF/Excel: CANT TOT = operación real de dims redondeadas."""
from sicoe_cantidad_redondeo import (
    cantidad_para_informe_memoria,
    excel_formula_cantidad_total,
    totalizar_cantidad_informe_memoria,
)


def test_registro_274_dims_producto_no_valor_viejo():
    """4 × 1,9 × 1,7 = 12,92 aunque BD tenga 12,88."""
    row = {
        "numero_registro": 274,
        "longitud": 4,
        "ancho": 1.9,
        "espesor": 1.7,
        "cantidad_total": 12.88,  # desfasado
        "unidad": "M3",
    }
    assert cantidad_para_informe_memoria(row) == 12.92


def test_espesor_1_695_se_redondea_a_1_70_en_producto():
    """Dims se redondean a 2 dp antes del producto (regla única)."""
    row = {
        "longitud": 4,
        "ancho": 1.9,
        "espesor": 1.695,  # → 1.70
        "cantidad_total": 12.88,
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


def test_total_informe_suma_productos_no_viejos():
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
    # 12.92 + 1.00 (no 12.88 + 0.99)
    assert abs(totalizar_cantidad_informe_memoria(regs) - 13.92) < 1e-9


def test_excel_formula_hace_round_producto():
    f = excel_formula_cantidad_total(25)
    assert f.startswith("=")
    assert "ROUND(" in f
    assert "D25" in f and "E25" in f and "F25" in f and "G25" in f
