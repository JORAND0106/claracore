"""Casos fijos de la regla única de redondeo comercial (gate de publicación)."""
from plataforma_redondeo import (
    calcular_cantidad_con_redondeo,
    calcular_cantidad_varilla_con_redondeo,
    excel_round,
    floor_area_2dec,
    redondear_cantidad,
    redondear_costo_directo,
    redondear_peso_kg_m,
)


def test_caso_ticket_1_9_x_0_25_x_3_es_1_43():
    """1,9 × 0,25 × 3 = 1,425 → 1,43 (no 1,42 por float)."""
    assert calcular_cantidad_con_redondeo(1.9, 0.25, 3, None) == 1.43
    # Producto float binario no debe filtrarse al redondear vía Decimal de factores.
    assert 1.9 * 0.25 * 3 != 1.425  # precondición del bug
    assert calcular_cantidad_con_redondeo("1.9", "0.25", "3", None) == 1.43


def test_resultado_entero_sin_decimales_valor():
    assert calcular_cantidad_con_redondeo(2, 3, 4, 1) == 24.0
    assert redondear_cantidad(24) == 24.0


def test_tercer_decimal_en_4_no_sube():
    """1,424 → 1,42 (mitad comercial solo desde 5)."""
    assert redondear_cantidad(1.424) == 1.42
    assert excel_round(1.424, 2) == 1.42


def test_ha_tres_decimales():
    assert redondear_cantidad(1.4911, "HA") == 1.491
    assert calcular_cantidad_con_redondeo(0.335, 1, 1, None, "HA") == 0.335


def test_menor_a_0_01_anti_cero():
    assert redondear_cantidad(0.00375) == 0.004
    assert redondear_cantidad(0.004) == 0.004
    assert redondear_cantidad(0.0004) == 0.0004


def test_varilla_peso_3dp_y_cantidad():
    assert redondear_peso_kg_m(0.9944) == 0.994
    # L=6, peso=0.994, cant=4 → 23.856 → 23.86
    assert calcular_cantidad_varilla_con_redondeo(6, 0.994, 4) == 23.86


def test_area_descuento_tuberia_floor():
    assert floor_area_2dec(0.4752) == 0.47
    assert floor_area_2dec(0.47) == 0.47
    assert floor_area_2dec(0.4799) == 0.47


def test_costo_directo_un_solo_redondeo_comercial():
    # 1.43 × 1000 = 1430
    assert redondear_costo_directo(1.43, 1000) == 1430.0
    # Mitad comercial (no banker): 2.5 → 3
    assert excel_round(2.5, 0) == 3.0
    assert excel_round(1.5, 0) == 2.0
