"""Alcance toda_acta / solo_filtrado al mover registros entre actas."""
from __future__ import annotations

from sicoe_mover_acta_alcance import (
    ALCANCE_SOLO_FILTRADO,
    ALCANCE_TODA_ACTA,
    filtro_dict_tiene_criterios_extra,
    filtros_equivalentes_a_toda_acta,
    normalizar_alcance,
    totales_desde_items,
)


def test_normalizar_alcance():
    assert normalizar_alcance("toda_acta") == ALCANCE_TODA_ACTA
    assert normalizar_alcance("solo_filtrado") == ALCANCE_SOLO_FILTRADO
    assert normalizar_alcance("filtrado") == ALCANCE_SOLO_FILTRADO
    assert normalizar_alcance(None) == ALCANCE_TODA_ACTA


def test_totales_valor():
    items = [
        {"id": 1, "sellado": False, "seleccionable_por_defecto": True, "costo_directo": 100},
        {"id": 2, "sellado": True, "seleccionable_por_defecto": False, "costo_directo": 50},
    ]
    t = totales_desde_items(items)
    assert t["total"] == 2
    assert t["sellados"] == 1
    assert t["no_sellados"] == 1
    assert t["valor_total"] == 150
    assert t["valor_seleccionables_por_defecto"] == 100


def test_filtros_equivalentes_solo_acta():
    assert filtros_equivalentes_a_toda_acta(None)
    assert filtros_equivalentes_a_toda_acta({})
    assert filtros_equivalentes_a_toda_acta({"acta_rpo": 5})
    assert filtros_equivalentes_a_toda_acta({"actas_filtro": "[5]"})
    assert not filtros_equivalentes_a_toda_acta({"item": "1.01"})
    assert not filtros_equivalentes_a_toda_acta({"capitulo": "Alumbrado", "acta_rpo": 5})
    assert filtro_dict_tiene_criterios_extra({"tramo": "T1"})
