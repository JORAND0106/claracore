"""Casos de prueba obligatorios: ROUND Excel HALF_UP en base decimal.

Todo redondeo de cantidades/valores de la plataforma debe pasar aquí.
No usar round()/format float del lenguaje.
"""
from __future__ import annotations

import pytest

from informes_formatos_numericos import fmt_cant_informe, fmt_dim_informe, fmt_money_informe
from plataforma_redondeo import (
    excel_round,
    format_excel_number,
    formatear_cantidad_total,
)


# (valor, ndigits, esperado) — redondeo a 2 dp salvo indicación.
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


@pytest.mark.parametrize("valor,ndigits,esperado", CASOS_OBLIGATORIOS)
def test_excel_round_casos_obligatorios(valor, ndigits, esperado):
    got = excel_round(valor, ndigits)
    assert got == esperado
    # También desde texto (evita binario).
    got_txt = excel_round(str(valor), ndigits)
    assert got_txt == esperado


@pytest.mark.parametrize("valor,ndigits,esperado", CASOS_OBLIGATORIOS)
def test_format_excel_number_no_usa_half_even(valor, ndigits, esperado):
    """Presentación: mismo ROUND; nunca format(float) binario."""
    texto = format_excel_number(valor, ndigits, thousands=False)
    assert float(texto) == esperado



def test_formatear_y_pdf_fmt_cant_half_up():
    assert formatear_cantidad_total("3.525", siempre_2_decimales=True) == "3.53"
    assert formatear_cantidad_total("-3.525", siempre_2_decimales=True) == "-3.53"
    assert formatear_cantidad_total("4.935", siempre_2_decimales=True) == "4.94"
    assert formatear_cantidad_total("0.015", siempre_2_decimales=True) == "0.02"
    assert formatear_cantidad_total("2.675", siempre_2_decimales=True) == "2.68"
    assert formatear_cantidad_total("1.005", siempre_2_decimales=True) == "1.01"
    assert formatear_cantidad_total(84) == "84"
    assert formatear_cantidad_total("125.10", siempre_2_decimales=True) == "125.10"

    assert fmt_cant_informe("3.525") == "3.53"
    assert fmt_cant_informe("-3.525") == "-3.53"
    assert fmt_cant_informe("4.935") == "4.94"
    assert fmt_dim_informe("0.015") == "0.02"
    assert fmt_money_informe(2.5) == "$ 3.00"  # Round0 HALF_UP
    assert fmt_money_informe(13230.4) == "$ 13,230.00"


def test_python_round_y_format_divergen_en_casos_clave():
    """Documenta por qué no se puede usar round()/:,.2f del lenguaje."""
    assert round(3.525, 2) == 3.52
    assert round(4.935, 2) == 4.93
    assert round(0.015, 2) == 0.01
    assert format(3.525, ".2f") == "3.52"
    assert format(1.005, ".2f") == "1.00"
    # La regla única sí:
    assert excel_round(3.525, 2) == 3.53
    assert excel_round(4.935, 2) == 4.94
    assert excel_round(0.015, 2) == 0.02
    assert excel_round(1.005, 2) == 1.01
