"""Catálogo de áreas de descuento de tubería: floor 2dp + explicación coherente."""
from __future__ import annotations

import math

from contrato_areas_descuento_tuberia import (
    TIPO_COMPLETO,
    TIPO_MEDIO,
    aplicar_catalogo_a_seccion,
    calcular_area_descuento,
    floor_area_2dec,
    floor_area_filtro_2dec,
    formatear_explicacion_area,
    payload_registro_desde_catalogo,
)


def test_floor_area_4752_to_047():
    assert floor_area_2dec(0.4752) == 0.47
    assert floor_area_2dec(0.47) == 0.47
    assert floor_area_2dec(0.4799) == 0.47


def test_filtro_nunca_cero():
    assert floor_area_filtro_2dec(0.004) == 0.01
    assert floor_area_filtro_2dec(0.0123) == 0.01


def test_medio_tubo_36_pulgadas_radio_055():
    """π × 0,55² / 2 = 0,4752… → 0,47 m²."""
    calc = calcular_area_descuento(0.55, TIPO_MEDIO)
    assert abs(calc["area_exacta"] - (math.pi * 0.55 * 0.55 / 2)) < 1e-9
    assert calc["area_redondeada"] == 0.47
    exp = formatear_explicacion_area(
        diametro_label='36"',
        radio_exterior_m=0.55,
        tipo=TIPO_MEDIO,
        area_exacta=calc["area_exacta"],
        area_redondeada=calc["area_redondeada"],
    )
    assert "0,47" in exp
    assert "medio tubo 36" in exp
    assert "0,475" in exp or "0,4752" in exp


def test_completo_vs_medio():
    c = calcular_area_descuento(0.55, TIPO_COMPLETO)
    m = calcular_area_descuento(0.55, TIPO_MEDIO)
    assert c["area_redondeada"] == floor_area_2dec(math.pi * 0.55 * 0.55)
    assert m["area_redondeada"] == 0.47
    assert c["area_redondeada"] >= m["area_redondeada"]


def test_aplicar_catalogo_a_seccion_medio_y_completo():
    areas = [
        {
            "id": 1,
            "radio_exterior_m": 0.55,
            "tipo": "medio",
            "es_filtro": False,
            "activo": True,
            "area_redondeada": 0.47,
            "explicacion": "medio",
        },
        {
            "id": 2,
            "radio_exterior_m": 0.55,
            "tipo": "completo",
            "es_filtro": False,
            "activo": True,
            "area_redondeada": 0.95,
            "explicacion": "completo",
        },
    ]
    sec = {
        "tipo": "ALCANTARILLA",
        "radio_externo_m": 0.55,
        "area_1_m2": 0.40,
        "area_2_m2": 0.50,
        "area_tuberia_m2": 0.90,
    }
    out = aplicar_catalogo_a_seccion(sec, areas)
    assert out["area_1_m2"] == 0.47
    assert out["area_tuberia_m2"] == 0.95
    assert out["area_2_m2"] == 0.48  # floor(0.95-0.47)
    assert out["area_1_catalogo_id"] == 1


def test_payload_registro_descuento_negativo():
    area = {
        "id": 9,
        "diametro_label": '36"',
        "radio_exterior_m": 0.55,
        "tipo": "medio",
        "es_filtro": False,
        "area_exacta": 0.4752,
        "area_redondeada": 0.47,
    }
    p = payload_registro_desde_catalogo(area, longitud=10, nota_usuario="nota")
    assert p["espesor"] == 0.47
    assert p["ancho"] is None
    assert p["cantidad_total"] < 0
    assert abs(abs(p["cantidad_total"]) - 4.7) < 1e-9
    assert "0,47" in p["descuento_tuberia_explicacion"]
    assert "nota" in p["observacion"]
