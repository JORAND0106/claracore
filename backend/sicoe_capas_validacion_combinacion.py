"""
Combinación canónica de capas de validación SicoeObra.

Regla (todos los contratos / vistas):
  - Varios estados del **mismo nivel** (mismo campo ``nivelX_estado``): se **suman** (OR).
  - Capas de **niveles distintos**: se **cruzan** (AND).
  - El resto de filtros (Acta RPO, capítulo, ítem, …) siguen en AND con el bloque de capas.

El parámetro legado ``validacion_capas_op`` (and/or global) no define esta lógica.
"""
from __future__ import annotations

from collections import OrderedDict
from typing import Callable, Dict, Iterable, List, Optional, Sequence, Tuple

CampoFn = Callable[[dict], Optional[str]]
EtiquetaFn = Callable[[dict], str]


def agrupar_capas_por_campo(
    capas: Sequence[dict],
    *,
    campo_fn: CampoFn,
) -> List[Tuple[str, List[dict]]]:
    """
    Agrupa capas con estado no vacío por campo de validación, conservando orden de aparición.
    Capas sin campo resoluble se omiten.
    """
    groups: "OrderedDict[str, List[dict]]" = OrderedDict()
    for c in capas or []:
        if not isinstance(c, dict):
            continue
        est = str(c.get("estado") or "").strip()
        if not est:
            continue
        fld = c.get("campo") or campo_fn(c)
        if not fld:
            continue
        fld_s = str(fld)
        if fld_s not in groups:
            groups[fld_s] = []
        groups[fld_s].append(c)
    return list(groups.items())


def registro_cumple_capas_agrupadas(
    reg: dict,
    capas: Sequence[dict],
    *,
    campo_fn: CampoFn,
    cumple_capa_fn: Callable[[dict, dict], bool],
) -> bool:
    """True si el registro cumple OR-dentro-de-nivel y AND-entre-niveles."""
    groups = agrupar_capas_por_campo(capas, campo_fn=campo_fn)
    if not groups:
        return True
    for _fld, group in groups:
        if not any(cumple_capa_fn(reg, c) for c in group):
            return False
    return True


def filtrar_registros_capas_agrupadas(
    regs: Iterable[dict],
    capas: Sequence[dict],
    *,
    campo_fn: CampoFn,
    cumple_capa_fn: Callable[[dict, dict], bool],
) -> List[dict]:
    out: List[dict] = []
    for reg in regs or []:
        if registro_cumple_capas_agrupadas(
            reg, capas, campo_fn=campo_fn, cumple_capa_fn=cumple_capa_fn
        ):
            out.append(reg)
    return out


def _norm_estado_etiqueta(est: str) -> str:
    s = str(est or "").strip()
    m = {
        "Aprobados": "Aprobado",
        "Pendientes": "Pendiente",
        "Rechazados": "Rechazado",
        "No Revisados": "No Revisado",
    }
    return m.get(s, s)


def resumen_capas_validacion(
    capas: Sequence[dict],
    *,
    campo_fn: CampoFn,
    etiqueta_fn: EtiquetaFn,
) -> str:
    """
    Texto institucional, p. ej. ``Nivel 4 · Interventoría: Aprobado o No Revisado``.
    Grupos de distinto nivel se unen con `` · `` (AND implícito).
    """
    groups = agrupar_capas_por_campo(capas, campo_fn=campo_fn)
    if not groups:
        return ""
    partes: List[str] = []
    for _fld, group in groups:
        label = etiqueta_fn(group[0]) if group else "Validación"
        estados: List[str] = []
        seen = set()
        for c in group:
            e = _norm_estado_etiqueta(c.get("estado") or "")
            if e and e not in seen:
                seen.add(e)
                estados.append(e)
        if not estados:
            continue
        if len(estados) == 1:
            partes.append(f"{label}: {estados[0]}")
        else:
            partes.append(f"{label}: {' o '.join(estados)}")
    return " · ".join(partes)
