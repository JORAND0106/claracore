"""
Asignación de corte de subcontratista en SicoeObra.

- Nunca crea cortes (solo el módulo Subcontratistas).
- Elige el corte cuyo período contiene la fecha del registro.
- Si hay solape en un día, prevalece el de menor consecutivo.
"""
from __future__ import annotations

from datetime import date, datetime
from typing import Any, Iterable, List, Optional


def _parse_day(val: Any) -> Optional[date]:
    if val is None or val == "":
        return None
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    s = str(val).strip().replace("Z", "+00:00")
    try:
        if "T" in s:
            return datetime.fromisoformat(s).date()
        return date.fromisoformat(s[:10])
    except ValueError:
        return None


def fecha_registro_para_corte(row: Optional[dict], *, fallback: Optional[date] = None) -> date:
    """Fecha del registro para buscar período de corte (created_at → hoy)."""
    if isinstance(row, dict):
        for key in ("created_at", "fecha_creacion", "fecha"):
            d = _parse_day(row.get(key))
            if d is not None:
                return d
    return fallback or date.today()


def elegir_corte_por_fecha(cortes: Iterable[dict], fecha: Any) -> Optional[dict]:
    """
    Entre los cortes cuyo [fecha_inicio, fecha_fin] contiene `fecha`,
    el de menor consecutivo. None si ninguno aplica.
    """
    day = _parse_day(fecha)
    if day is None:
        return None
    match: List[dict] = []
    for c in cortes or []:
        if not isinstance(c, dict):
            continue
        fi = _parse_day(c.get("fecha_inicio"))
        ff = _parse_day(c.get("fecha_fin"))
        if fi is None or ff is None:
            continue
        if fi <= day <= ff:
            match.append(c)
    if not match:
        return None
    match.sort(key=lambda c: int(c.get("consecutivo") or 0))
    return match[0]


def label_corte_no(consecutivo: Any, *, empty: str = "Sin Corte") -> str:
    try:
        n = int(consecutivo)
    except (TypeError, ValueError):
        return empty
    if n <= 0:
        return empty
    return f"Corte No. {n}"


def label_corte_con_periodo(meta: Optional[dict], *, empty: str = "Sin Corte") -> str:
    if not isinstance(meta, dict):
        return empty
    base = label_corte_no(meta.get("consecutivo"), empty=empty)
    if base == empty:
        return empty
    fi = str(meta.get("fecha_inicio") or "")[:10]
    ff = str(meta.get("fecha_fin") or "")[:10]
    if fi and ff:
        return f"{base} ({fi} → {ff})"
    return base
