"""Aviso diario del informe de validaciones: ventana en hora Colombia."""
from datetime import datetime, timezone

from informe_periodico_horario import slot_informe_periodico_colombia as slot


def test_slot_lunes_9_colombia():
    # 14:00 UTC = 09:00 Colombia
    now = datetime(2026, 8, 3, 14, 0, tzinfo=timezone.utc)
    assert slot(now) == "2026-08-03_0900"


def test_slot_antes_de_las_9_colombia():
    now = datetime(2026, 8, 3, 13, 59, tzinfo=timezone.utc)
    assert slot(now) is None


def test_slot_sabado_colombia():
    now = datetime(2026, 8, 1, 16, 0, tzinfo=timezone.utc)
    assert slot(now) is None


def test_slot_no_usa_el_dia_utc():
    # 04:30 UTC del martes = 23:30 Colombia del lunes
    now = datetime(2026, 8, 4, 4, 30, tzinfo=timezone.utc)
    assert slot(now) == "2026-08-03_0900"


def test_slot_dia_siguiente():
    now = datetime(2026, 8, 4, 14, 5, tzinfo=timezone.utc)
    assert slot(now) == "2026-08-04_0900"
