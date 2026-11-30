from datetime import date

from sicoe_corte_asignacion import (
    elegir_corte_por_fecha,
    fecha_registro_para_corte,
    label_corte_con_periodo,
    label_corte_no,
)


def test_label_nunca_id():
    assert label_corte_no(2) == "Corte No. 2"
    assert label_corte_no(None) == "Sin Corte"
    assert label_corte_con_periodo(
        {"consecutivo": 2, "fecha_inicio": "2026-01-01", "fecha_fin": "2026-01-15"}
    ) == "Corte No. 2 (2026-01-01 → 2026-01-15)"
    assert label_corte_con_periodo({"id": 16}) == "Sin Corte"


def test_elegir_por_fecha_y_solape_menor_numero():
    cortes = [
        {"id": 10, "consecutivo": 1, "fecha_inicio": "2026-01-01", "fecha_fin": "2026-01-15"},
        {"id": 16, "consecutivo": 2, "fecha_inicio": "2026-01-15", "fecha_fin": "2026-01-31"},
    ]
    assert elegir_corte_por_fecha(cortes, "2026-01-10")["id"] == 10
    assert elegir_corte_por_fecha(cortes, "2026-01-15")["consecutivo"] == 1
    assert elegir_corte_por_fecha(cortes, "2026-01-20")["id"] == 16
    assert elegir_corte_por_fecha(cortes, "2025-12-01") is None


def test_fecha_registro_created_at():
    assert fecha_registro_para_corte({"created_at": "2026-01-10T12:00:00Z"}) == date(2026, 1, 10)
    assert fecha_registro_para_corte({}, fallback=date(2026, 2, 1)) == date(2026, 2, 1)
