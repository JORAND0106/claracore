"""PDF y Excel: dim 2dp (HA→3), cant 2dp (HA→3), money .00."""
from __future__ import annotations

from informes_formatos_numericos import (
    EXCEL_FMT_CANT,
    EXCEL_FMT_DIM,
    EXCEL_FMT_MONEY,
    fmt_cant_informe,
    fmt_dim_informe,
    fmt_money_informe,
)


def test_definicion_unica_constantes():
    assert EXCEL_FMT_DIM == "0.00"
    assert EXCEL_FMT_CANT == "0.00"
    assert EXCEL_FMT_MONEY == '"$"#,##0.00'


def test_fmt_dim_cant_money_siempre_decimales():
    assert fmt_dim_informe(1) == "1.00"
    assert fmt_dim_informe(1.5) == "1.50"
    assert fmt_dim_informe(None) == "—"
    assert fmt_dim_informe(0.335, unidad="HA") == "0.335"
    assert fmt_cant_informe(6) == "6.00"
    assert fmt_cant_informe(6.01) == "6.01"
    assert fmt_cant_informe(0) == "0.00"
    assert fmt_cant_informe(1.491, unidad="HA") == "1.491"
    assert fmt_money_informe(13239136) == "$ 13,239,136.00"
    assert fmt_money_informe(13230.4) == "$ 13,230.00"
    assert fmt_money_informe(0) == "$ 0.00"


def test_espesor_m3_y_medio_tubo_areas():
    from sicoe_cantidad_redondeo import redondear_dimension
    from topografia_planilla_tuberia import _floor_area_2dec, _floor_area_tubo_filtro_2dec

    assert redondear_dimension(0.809, "M3") == 0.81
    assert _floor_area_2dec(0.475) == 0.47
    assert _floor_area_tubo_filtro_2dec(0.008) == 0.01
