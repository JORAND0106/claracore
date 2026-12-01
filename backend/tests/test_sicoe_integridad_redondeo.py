"""Control de integridad de redondeo + áreas de descuento."""

from sicoe_integridad_redondeo import (
    auditar_areas_descuento_planillas,
    auditar_registro_redondeo,
    construir_informe_integridad,
)
from topografia_planilla_tuberia import _floor_area_2dec, _floor_area_tubo_filtro_2dec


def test_area_36_floor_047():
    assert _floor_area_2dec(0.475) == 0.47
    assert _floor_area_2dec(0.470) == 0.47
    assert _floor_area_tubo_filtro_2dec(0.008) == 0.01
    assert _floor_area_tubo_filtro_2dec(0.009) == 0.01


def test_registro_espesor_decimales_de_mas():
    h = auditar_registro_redondeo(
        {
            "id": 1,
            "numero_registro": 10,
            "unidad": "M3",
            "espesor": 0.809,
            "longitud": 2,
            "ancho": 1,
            "cantidad_total": 1.62,
            "vlr_unitario": 1000,
            "costo_directo": 1620,
        }
    )
    tipos = {x.tipo for x in h}
    assert "dimension_decimales" in tipos


def test_registro_conforme():
    h = auditar_registro_redondeo(
        {
            "id": 2,
            "unidad": "M3",
            "espesor": 0.81,
            "longitud": 2,
            "ancho": 1,
            "cantidad_total": 1.62,
            "vlr_unitario": 1000,
            "costo_directo": 1620,
        }
    )
    assert h == []


def test_areas_inconsistentes_mismo_diametro():
    planillas = [
        {
            "id": 1,
            "contrato_id": 9,
            "seccion_tipica": {"tipo": "ALCANTARILLA", "diametro_m": 0.9, "area_1_m2": 0.47},
        },
        {
            "id": 2,
            "contrato_id": 9,
            "seccion_tipica": {"tipo": "ALCANTARILLA", "diametro_m": 0.9, "area_1_m2": 0.45},
        },
    ]
    h = auditar_areas_descuento_planillas(planillas)
    assert any(x.tipo == "area_descuento_inconsistente" for x in h)


def test_informe_conforme_vacio():
    out = construir_informe_integridad(contrato_id=1, registros=[], planillas=[])
    assert out["conforme"] is True
    assert "Conformidad" in out["mensaje"]
