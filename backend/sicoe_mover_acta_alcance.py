"""
Alcance al mover registros entre actas RPO (SicoeObra).

- ``toda_acta``: todos los registros del acta de origen.
- ``solo_filtrado``: intersección del acta de origen con los filtros activos
  del módulo (misma semántica de colecta masiva / grilla).
"""
from __future__ import annotations

from typing import Any, Dict, Iterable, List, Optional, Set

ALCANCE_TODA_ACTA = "toda_acta"
ALCANCE_SOLO_FILTRADO = "solo_filtrado"
ALCANCE_VALIDOS = frozenset({ALCANCE_TODA_ACTA, ALCANCE_SOLO_FILTRADO})

# Claves de filtro que, solas, equivalen a «toda el acta» (el origen ya fija el acta).
_KEYS_SOLO_ACTA = frozenset(
    {
        "acta_rpo",
        "actas_filtro",
        "pendiente_item",
    }
)


def normalizar_alcance(valor: Any) -> str:
    s = str(valor or "").strip().lower().replace("-", "_").replace(" ", "_")
    if s in ("toda", "acta", "toda_el_acta", "todo", "all"):
        return ALCANCE_TODA_ACTA
    if s in ("filtrado", "filtro", "solo_filtro", "solo_filtros", "filtered"):
        return ALCANCE_SOLO_FILTRADO
    if s in ALCANCE_VALIDOS:
        return s
    return ALCANCE_TODA_ACTA


def totales_desde_items(items: Iterable[dict]) -> Dict[str, Any]:
    rows = list(items or [])
    n_sell = sum(1 for x in rows if x.get("sellado"))
    n_ok = len(rows) - n_sell
    valor = 0.0
    valor_default = 0.0
    for x in rows:
        try:
            cd = float(x.get("costo_directo") or 0)
        except (TypeError, ValueError):
            cd = 0.0
        valor += cd
        if x.get("seleccionable_por_defecto"):
            valor_default += cd
    return {
        "total": len(rows),
        "no_sellados": n_ok,
        "sellados": n_sell,
        "seleccionados_por_defecto": n_ok,
        "valor_total": round(valor, 2),
        "valor_seleccionables_por_defecto": round(valor_default, 2),
    }


def filtro_dict_tiene_criterios_extra(filtro: Optional[dict]) -> bool:
    """True si hay criterios distintos del acta (capítulo, ítem, tramo, capas, etc.)."""
    if not filtro:
        return False
    for k, v in filtro.items():
        if k in _KEYS_SOLO_ACTA or k in ("campos", "acta_rpo_id_forzar"):
            continue
        if v is None or v is False:
            continue
        if isinstance(v, str) and not v.strip():
            continue
        if isinstance(v, (list, dict)) and len(v) == 0:
            continue
        return True
    return False


def filtros_equivalentes_a_toda_acta(filtro: Optional[dict]) -> bool:
    return not filtro_dict_tiene_criterios_extra(filtro)


def ids_desde_items(items: Iterable[dict], *, solo_seleccionables: bool = False) -> List[int]:
    out: List[int] = []
    for x in items or []:
        if solo_seleccionables and not x.get("seleccionable_por_defecto"):
            continue
        try:
            out.append(int(x["id"]))
        except (KeyError, TypeError, ValueError):
            continue
    return out


def intersect_ids(a: Iterable[int], b: Iterable[int]) -> List[int]:
    sb: Set[int] = {int(x) for x in b}
    return sorted({int(x) for x in a if int(x) in sb})
