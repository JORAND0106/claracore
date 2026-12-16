"""
Filtro SicoeObra «Corte del subcontratista».

- Opciones: solo cortes de los subcontratistas elegidos (nunca lista genérica).
- Aplicación: so_registros.corte_id ∈ ids (AND con el resto de filtros).
"""
from __future__ import annotations

import json
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set


def normalize_id_list(
    filtro_json: Optional[str] = None,
    legacy_id: Optional[Any] = None,
) -> List[int]:
    """Parsea JSON de ids o un id suelto. Sin duplicados, solo > 0."""
    out: List[int] = []
    if filtro_json is not None and str(filtro_json).strip():
        try:
            j = json.loads(filtro_json)
            if isinstance(j, list):
                for x in j:
                    try:
                        out.append(int(x))
                    except (TypeError, ValueError):
                        continue
            else:
                try:
                    out.append(int(j))
                except (TypeError, ValueError):
                    pass
        except Exception:
            pass
    if not out and legacy_id is not None and str(legacy_id).strip() != "":
        try:
            out.append(int(legacy_id))
        except (TypeError, ValueError):
            pass
    seen: Set[int] = set()
    deduped: List[int] = []
    for i in out:
        if i not in seen and i > 0:
            seen.add(i)
            deduped.append(i)
    return deduped


def normalize_corte_ids(
    cortes_filtro: Optional[str] = None,
    corte_id: Optional[Any] = None,
) -> List[int]:
    return normalize_id_list(cortes_filtro, corte_id)


def normalize_subcontratista_ids(
    subcontratistas_filtro: Optional[str] = None,
    subcontratista_id: Optional[Any] = None,
) -> List[int]:
    return normalize_id_list(subcontratistas_filtro, subcontratista_id)


def label_corte_no(consecutivo: Any) -> str:
    try:
        n = int(consecutivo)
    except (TypeError, ValueError):
        return "Sin Corte"
    if n <= 0:
        return "Sin Corte"
    return f"Corte No. {n}"


def podar_corte_ids_por_subs(
    corte_ids: Sequence[int],
    cortes_meta: Iterable[dict],
    sub_ids_permitidos: Sequence[int],
) -> List[int]:
    """Retira cortes cuyo subcontratista_id ya no está en la selección."""
    allow = {int(x) for x in (sub_ids_permitidos or []) if int(x) > 0}
    if not allow:
        return []
    by_id = {
        int(c["id"]): int(c["subcontratista_id"])
        for c in (cortes_meta or [])
        if c.get("id") is not None and c.get("subcontratista_id") is not None
    }
    out: List[int] = []
    for cid in corte_ids or []:
        sid = by_id.get(int(cid))
        if sid is not None and sid in allow:
            out.append(int(cid))
    return out


def opciones_cortes_para_subs(
    cortes_rows: Iterable[dict],
    *,
    multi_sub: bool,
    nombre_por_sub: Optional[Dict[int, str]] = None,
) -> List[dict]:
    """
    Lista de opciones {id, value, label, consecutivo, subcontratista_id, subcontratista_nombre}.
    Orden: subcontratista (nombre), luego consecutivo asc.
    """
    nombres = nombre_por_sub or {}
    rows = list(cortes_rows or [])
    rows.sort(
        key=lambda r: (
            str(nombres.get(int(r.get("subcontratista_id") or 0), "")).lower(),
            int(r.get("consecutivo") or 0),
            int(r.get("id") or 0),
        )
    )
    out: List[dict] = []
    for r in rows:
        try:
            cid = int(r["id"])
            sid = int(r["subcontratista_id"])
            cons = int(r.get("consecutivo") or 0)
        except (TypeError, ValueError, KeyError):
            continue
        if cid <= 0 or sid <= 0 or cons <= 0:
            continue
        base = label_corte_no(cons)
        sub_nom = str(nombres.get(sid) or "").strip() or f"Sub #{sid}"
        label = f"{sub_nom} · {base}" if multi_sub else base
        out.append(
            {
                "id": cid,
                "value": cid,
                "label": label,
                "consecutivo": cons,
                "subcontratista_id": sid,
                "subcontratista_nombre": sub_nom,
                "fecha_inicio": r.get("fecha_inicio"),
                "fecha_fin": r.get("fecha_fin"),
            }
        )
    return out
