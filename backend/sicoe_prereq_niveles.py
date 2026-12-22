"""Prerrequisito de validación SicoeObra según niveles activos del contrato."""
from __future__ import annotations

from typing import Callable, Dict, Iterable, List, Optional, Sequence, Tuple

NIVEL_CAMPO = {
    1: "nivel1_estado",
    2: "nivel2_estado",
    3: "nivel3_estado",
    4: "nivel4_estado",
    5: "nivel5_estado",
    6: "nivel6_estado",
}
CAMPO_NIVEL = {v: k for k, v in NIVEL_CAMPO.items()}


def _na(niveles_activos: Optional[Iterable]) -> List[int]:
    out: List[int] = []
    for x in niveles_activos or []:
        try:
            n = int(x)
        except (TypeError, ValueError):
            continue
        if 1 <= n <= 6:
            out.append(n)
    return sorted(set(out)) or [1, 2, 3]


def prereq_nivel_activo(
    campo_nivel: str,
    niveles_activos: Sequence[int],
) -> Optional[Tuple[str, str]]:
    """Campo del último nivel activo estrictamente menor; None si es el primero activo."""
    nivel_num = CAMPO_NIVEL.get(campo_nivel)
    if nivel_num is None:
        return None
    na = _na(niveles_activos)
    anteriores = sorted([n for n in na if n < nivel_num], reverse=True)
    if not anteriores:
        return None
    campo_previo = NIVEL_CAMPO.get(anteriores[0])
    if not campo_previo:
        return None
    return (campo_previo, "Aprobado")


def registro_cumple_prereq_validar(
    reg: Optional[dict],
    nivel: int,
    niveles_activos: Sequence[int],
    norm_estado: Optional[Callable] = None,
) -> bool:
    campo = NIVEL_CAMPO.get(int(nivel))
    if not campo:
        return True
    prereq = prereq_nivel_activo(campo, niveles_activos)
    if not prereq:
        return True
    prev_f, prev_ok = prereq
    cur = (reg or {}).get(prev_f)
    if (cur or "") == prev_ok:
        return True
    if callable(norm_estado):
        try:
            return norm_estado(cur) == prev_ok
        except Exception:
            return False
    return False


def nivel_previo_activo(nivel: int, niveles_activos: Sequence[int]) -> Optional[int]:
    campo = NIVEL_CAMPO.get(int(nivel))
    pr = prereq_nivel_activo(campo, niveles_activos) if campo else None
    if not pr:
        return None
    return CAMPO_NIVEL.get(pr[0])
