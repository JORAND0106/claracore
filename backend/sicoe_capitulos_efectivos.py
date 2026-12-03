"""
Filtro de capítulos alineado al capítulo efectivo del Listado de Precios.

El panel / Ejecución consolidada filtran por el capítulo del Listado; el texto
guardado en ``so_registros.capitulo`` puede diferir (p. ej. contrato 2). Expandir
vía ítems del listado evita vaciar la consulta.
"""
from __future__ import annotations

from typing import Callable, List, Optional, Sequence, Set, Tuple  # Callable used below

NormCapFn = Callable[[Optional[str]], str]
ListadoIdxLoader = Callable[[int], dict]


def pg_in_list_quoted(vals: Sequence[str]) -> str:
    """Lista para filtros PostgREST ``in.("a","b")`` con comillas escapadas."""
    out = []
    for v in vals:
        s = str(v).replace("\\", "\\\\").replace('"', '\\"')
        out.append(f'"{s}"')
    return ",".join(out)


def expand_capitulos_filtro_via_listado(
    contrato_id: Optional[int],
    capitulos: Sequence[str],
    *,
    load_listado_idx: Optional[ListadoIdxLoader] = None,
    norm_cap: Optional[NormCapFn] = None,
) -> Tuple[List[str], List[str]]:
    """
    Expande capítulos del panel (capítulo efectivo del Listado) a:
      - textos de capítulo a buscar en so_registros.capitulo
      - ítems del listado bajo esos capítulos
    """
    caps_in = [str(c).strip() for c in (capitulos or []) if c is not None and str(c).strip()]
    if not caps_in:
        return [], []
    if contrato_id is None or load_listado_idx is None or norm_cap is None:
        return caps_in, []
    try:
        cid = int(contrato_id)
    except (TypeError, ValueError):
        return caps_in, []

    wanted_raw = set(caps_in)
    wanted_norm = {norm_cap(c) for c in caps_in}
    wanted_norm.discard("")
    cap_aliases: Set[str] = set(caps_in)
    item_nums: Set[str] = set()
    try:
        idx = load_listado_idx(cid) or {}
    except Exception:
        idx = {}
    for (_ck, _ik), row in (idx.items() if isinstance(idx, dict) else []):
        if not isinstance(row, dict):
            continue
        cap_lp = str(row.get("capitulo") or "").strip()
        if not cap_lp:
            continue
        if cap_lp in wanted_raw or norm_cap(cap_lp) in wanted_norm:
            cap_aliases.add(cap_lp)
            it = str(row.get("item_numero") or "").strip()
            if it:
                item_nums.add(it)
    return sorted(cap_aliases), sorted(item_nums)


def apply_capitulos_exactos_to_q(q, capitulos: Sequence[str]):
    caps = [str(c).strip() for c in (capitulos or []) if c is not None and str(c).strip()]
    if not caps:
        return q
    if len(caps) == 1:
        return q.eq("capitulo", caps[0])
    return q.in_("capitulo", list(caps))


def apply_capitulos_efectivos_to_q(
    q,
    capitulos: Sequence[str],
    *,
    contrato_id: Optional[int] = None,
    load_listado_idx: Optional[ListadoIdxLoader] = None,
    norm_cap: Optional[NormCapFn] = None,
):
    """
    Candidatos SQL: ``capitulo IN aliases OR item_numero IN ítems_del_capítulo``.

    El OR por ítem es solo para no perder líneas cuyo ``capitulo`` guardado no
    coincide con el del Listado. **Siempre** debe aplicarse después
    ``filtrar_regs_por_capitulos_efectivos`` (AND con capítulo efectivo), si no
    un ítem homónimo de otro capítulo (p. ej. 8.07 ETB vs CODENSA) se cuela.
    """
    caps_in = [str(c).strip() for c in (capitulos or []) if c is not None and str(c).strip()]
    if not caps_in:
        return q
    aliases, items = expand_capitulos_filtro_via_listado(
        contrato_id,
        caps_in,
        load_listado_idx=load_listado_idx,
        norm_cap=norm_cap,
    )
    caps_use = aliases or caps_in
    if not items:
        return apply_capitulos_exactos_to_q(q, caps_use)
    try:
        caps_csv = pg_in_list_quoted(caps_use)
        items_csv = pg_in_list_quoted(items)
        return q.or_(f"capitulo.in.({caps_csv}),item_numero.in.({items_csv})")
    except Exception:
        return apply_capitulos_exactos_to_q(q, caps_use)


def capitulo_efectivo_coincide(
    capitulo_efectivo: Optional[str],
    capitulos_filtro: Sequence[str],
    *,
    norm_cap: Optional[NormCapFn] = None,
) -> bool:
    """True si el capítulo efectivo del ítem está en el filtro de capítulos."""
    wanted_raw = {str(c).strip() for c in (capitulos_filtro or []) if c is not None and str(c).strip()}
    if not wanted_raw:
        return True
    ce = str(capitulo_efectivo or "").strip()
    if ce in wanted_raw:
        return True
    if norm_cap is None:
        return False
    wanted_norm = {norm_cap(c) for c in wanted_raw}
    wanted_norm.discard("")
    return bool(ce) and norm_cap(ce) in wanted_norm


def filtrar_regs_por_capitulos_efectivos(
    regs: Sequence[dict],
    capitulos_filtro: Sequence[str],
    *,
    cap_efectivo_fn: Callable[[dict], str],
    norm_cap: Optional[NormCapFn] = None,
) -> List[dict]:
    """
    AND de capítulo por capítulo efectivo del ítem (no solo el texto guardado).

    Debe correr tras el SQL expandido; corta homónimos de ítem en otros capítulos.
    """
    caps = [str(c).strip() for c in (capitulos_filtro or []) if c is not None and str(c).strip()]
    if not caps:
        return list(regs or [])
    out: List[dict] = []
    for reg in regs or []:
        ce = cap_efectivo_fn(reg)
        if capitulo_efectivo_coincide(ce, caps, norm_cap=norm_cap):
            out.append(reg)
    return out
