"""
Competencia obligatoria en so_registros (SicoeObra).

Regla: ningún registro con ítem asignado puede persistirse ni validarse
sin competencia no vacía. Los borradores en blanco (sin ítem) pueden
existir temporalmente hasta asignar ítem.
"""
from __future__ import annotations

from typing import Any, Optional


MSG_COMPETENCIA_OBLIGATORIA = (
    "La competencia es obligatoria. "
    "Seleccione una competencia antes de guardar el registro."
)

MSG_COMPETENCIA_AL_ASIGNAR = (
    "La competencia es obligatoria al asignar un ítem. "
    "Seleccione una competencia (o use la del Listado de Precios)."
)

MSG_COMPETENCIA_PARA_VALIDAR = (
    "No se puede validar un registro sin competencia. "
    "Asigne una competencia antes de validar."
)


def sicoe_competencia_limpia(valor: Any) -> Optional[str]:
    if valor is None:
        return None
    s = str(valor).strip()
    return s or None


def sicoe_registro_tiene_item(row: Optional[dict]) -> bool:
    if not row:
        return False
    return bool(str(row.get("item_numero") or "").strip())


def sicoe_competencia_ok(row: Optional[dict]) -> bool:
    return sicoe_competencia_limpia((row or {}).get("competencia")) is not None


def sicoe_requiere_competencia(row: Optional[dict]) -> bool:
    """True si el registro ya tiene (o tendrá) ítem y por tanto exige competencia."""
    return sicoe_registro_tiene_item(row)


def sicoe_resolver_competencia(*candidatos: Any) -> Optional[str]:
    for c in candidatos:
        limpia = sicoe_competencia_limpia(c)
        if limpia:
            return limpia
    return None


def sicoe_merged_competencia_item(
    prev: Optional[dict],
    patch: Optional[dict],
) -> dict:
    """Estado efectivo ítem/competencia tras aplicar patch sobre prev."""
    p = prev or {}
    d = patch or {}
    item = d["item_numero"] if "item_numero" in d else p.get("item_numero")
    if "competencia" in d:
        comp = d.get("competencia")
    else:
        comp = p.get("competencia")
    return {"item_numero": item, "competencia": comp}
