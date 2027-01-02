"""Ventana del aviso diario del informe de validaciones, siempre en hora Colombia."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional
from zoneinfo import ZoneInfo

BOGOTA = ZoneInfo("America/Bogota")


def ahora_colombia(now: Optional[datetime] = None) -> datetime:
    dt = now or datetime.now(timezone.utc)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(BOGOTA)


def slot_informe_periodico_colombia(now: Optional[datetime] = None) -> Optional[str]:
    """Lun–vie desde las 09:00 America/Bogota. None fuera de esa ventana."""
    local = ahora_colombia(now)
    if local.weekday() >= 5:
        return None
    if local.hour < 9:
        return None
    return f"{local.strftime('%Y-%m-%d')}_0900"
