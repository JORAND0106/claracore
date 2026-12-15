"""Tests de la regla única de cantidad_total / dimensiones SICOE."""

from sicoe_cantidad_redondeo import (
    calcular_cantidad_con_redondeo,
    cantidad_fila_para_total,
    cantidad_total_como_excel,
    cantidad_total_cumple_regla,
    decimales_cantidad_total,
    excel_formula_sum_celdas_cantidad,
    excel_formula_total_cantidad_filas,
    formatear_cantidad_total,
    redondear_cantidad_total_dinamico,
    redondear_dimension,
    totalizar_cantidad_registros,
)


def test_espesor_m3_2_decimales():
    """Espesor 0,809 → 0,81 en ítem M3."""
    assert redondear_dimension(0.809, "M3") == 0.81
    assert redondear_dimension(0.809, "m³") == 0.81


def test_ha_cantidad_3_decimales():
    assert redondear_cantidad_total_dinamico(1.4911, "HA") == 1.491
    assert calcular_cantidad_con_redondeo(0.335, 1, 1, None, "HA") == 0.335
    assert decimales_cantidad_total(1.491, "HA") == 3


def test_producto_dims_ya_redondeadas():
    # 0.809 → 0.81; 2 × 0.81 × 3 = 4.86
    assert calcular_cantidad_con_redondeo(2, 0.809, 3, None, "M3") == 4.86


def test_producto_1_9_x_0_25_x_3_comercial_1_43():
    """Caso ticket: float binario 1,42499… no debe ganar al Decimal exacto."""
    assert calcular_cantidad_con_redondeo(1.9, 0.25, 3, None) == 1.43


def test_entero_y_dos_decimales():
    assert calcular_cantidad_con_redondeo(2, 3, 4, 1, "M3") == 24.0
    assert redondear_cantidad_total_dinamico(1.567, "M2") == 1.57


def test_varilla_peso_3dp():
    # L=6 (2dp), peso=0.994 (3dp), cant=4 → 23.856 → 23.86
    from sicoe_cantidad_redondeo import calcular_cantidad_varilla_con_redondeo

    assert calcular_cantidad_varilla_con_redondeo(6, 0.994, 4) == 23.86


def test_totales_suman_filas_guardadas():
    """Subtotal = suma directa de cantidad_total guardadas."""
    regs = [
        {"cantidad_total": 0.34, "unidad": "HA", "longitud": 0.335, "ancho": 1},
        {"cantidad_total": 0.34, "unidad": "HA", "longitud": 0.335, "ancho": 1},
        {"cantidad_total": 0.15, "unidad": "HA", "longitud": 0.1511, "ancho": 1},
    ]
    assert abs(totalizar_cantidad_registros(regs) - 0.83) < 1e-9
    assert abs(sum(cantidad_fila_para_total(r) for r in regs) - 0.83) < 1e-9


def test_memoria_igual_acta_por_suma_guardada():
    regs = [
        {"cantidad_total": 1.25, "unidad": "M3"},
        {"cantidad_total": 0.50, "unidad": "M3"},
    ]
    assert totalizar_cantidad_registros(regs) == 1.75


def test_excel_sum_celdas_h():
    f = excel_formula_sum_celdas_cantidad([10, 11, 12])
    assert f == "=SUM(H10:H12)"
    assert excel_formula_total_cantidad_filas([(10, False), (11, False)]) == "=SUM(H10:H11)"


def test_formato_y_cumple():
    assert formatear_cantidad_total(1.5, siempre_2_decimales=True) == "1.50"
    assert cantidad_total_cumple_regla(1.57) is True
    assert cantidad_total_cumple_regla(1.567) is False
    assert cantidad_total_como_excel(
        {"longitud": 0.809, "ancho": 2, "espesor": 1, "unidad": "M3"}
    ) == 1.62
