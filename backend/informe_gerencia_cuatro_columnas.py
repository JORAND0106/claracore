"""
CC-GER-001 — matriz de costo directo en 4 columnas mutuamente excluyentes.

Columnas (orden de informe):
  c1 Acta anterior — actas previas, selladas en interventoría (nivel máximo activo).
  c2 Presente acta — acta vigente (cualquier validación) + previos pendientes bajo interventoría.
  c3 Pendientes de interventoría — actas previas con nivel máximo = Pendiente.
  c4 Rechazados de interventoría — actas previas con nivel máximo = Rechazado.

Valores: regla canónica sicoe_valor_canonico (Σcant 2dp × VU listado → Round0),
agregados por (capítulo, ítem) dentro de cada columna; nunca costo_directo guardado.
"""
from __future__ import annotations

import logging
from collections import defaultdict
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

from ccd_conciliacion import (
    _bloque_capitulo_matriz,
    _campo_nivel_maximo_matriz,
    _leer_paginado,
    _nivel_norm_matriz,
    _norm_cap_informe_gerencia,
    _registro_aprobado_matriz_panel,
    matriz_params_contrato,
)
from sicoe_valor_canonico import (
    cap_item_key,
    load_listado_vu_by_cap_item,
    norm_capitulo,
    norm_item,
    sum_valor_canonico,
    valores_por_cap_item,
)

_log = logging.getLogger("uvicorn.error")

CapBloqueKey = Tuple[str, str]

COL_ACTA_ANTERIOR = "c1"
COL_PRESENTE = "c2"
COL_PEND_INTERV = "c3"
COL_RECH_INTERV = "c4"
COLS = (COL_ACTA_ANTERIOR, COL_PRESENTE, COL_PEND_INTERV, COL_RECH_INTERV)

_SEL_REGS = (
    "id, capitulo, item_numero, cantidad_total, acta_rpo_id, "
    "nivel1_estado, nivel2_estado, nivel3_estado, "
    "nivel4_estado, nivel5_estado, nivel6_estado"
)


def _aid(v: Any) -> Optional[int]:
    if v is None or v == "":
        return None
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def registro_valorizable(reg: dict, listado_idx: dict) -> bool:
    """Con capítulo, ítem y cruce VU>0 en listado vigente."""
    if not isinstance(reg, dict):
        return False
    k = cap_item_key(reg.get("capitulo"), reg.get("item_numero"))
    if not k[0] or not k[1]:
        return False
    meta = listado_idx.get(k)
    if not meta:
        return False
    try:
        vu = float(meta.get("vlr_unitario") or meta.get("precio_unitario") or 0)
    except (TypeError, ValueError):
        vu = 0.0
    return vu > 0


def clasificar_columna_gerencia(
    reg: dict,
    *,
    presente_id: int,
    ids_anteriores: Set[int],
    campo_max: str,
    niveles_activos: Sequence[int],
) -> str:
    """Una sola columna por registro (partición exclusiva)."""
    aid = _aid(reg.get("acta_rpo_id"))
    if aid is None or aid == int(presente_id) or aid not in ids_anteriores:
        return COL_PRESENTE

    na = list(niveles_activos or [1, 2, 3])
    if _registro_aprobado_matriz_panel(reg, na, campo_max):
        return COL_ACTA_ANTERIOR

    est_max = _nivel_norm_matriz(reg.get(campo_max))
    if est_max == "Pendiente":
        return COL_PEND_INTERV
    if est_max == "Rechazado":
        return COL_RECH_INTERV
    # Pendientes (u otros estados) en niveles inferiores al de interventoría → Presente.
    return COL_PRESENTE


def _mapa_cap_bloque_desde_regs(
    regs: List[dict], listado_idx: dict
) -> Dict[CapBloqueKey, float]:
    vals = valores_por_cap_item(regs, listado_idx)
    out: Dict[CapBloqueKey, float] = defaultdict(float)
    for (cap, _item), info in vals.items():
        if info.get("sin_listado"):
            continue
        nk = _norm_cap_informe_gerencia(cap) or "Sin capítulo"
        if not str(nk).strip():
            nk = "Sin capítulo"
        bl = _bloque_capitulo_matriz(cap)
        out[(nk, bl)] += float(info.get("valor") or 0.0)
    return dict(out)


def fetch_registros_contrato_gerencia(sb, contrato_id: int) -> List[dict]:
    cid = int(contrato_id)

    def _q():
        return (
            sb.table("so_registros")
            .select(_SEL_REGS)
            .eq("contrato_id", cid)
            .order("id")
        )

    try:
        return _leer_paginado(_q)
    except Exception as e:
        _log.warning("gerencia fetch so_registros contrato %s: %s", cid, e)
        return []


def construir_mapas_cuatro_columnas(
    sb,
    contrato_id: int,
    *,
    presente_id: int,
    ids_anteriores: Sequence[int],
) -> Dict[str, Any]:
    """
    Devuelve maps c1..c4 por (capítulo, bloque), total plataforma, suma 4 cols,
    verificación y conteo de no valorizables.
    """
    campo_max, niveles_act = matriz_params_contrato(sb, int(contrato_id))
    if not campo_max:
        campo_max = _campo_nivel_maximo_matriz(niveles_act or [1, 2, 3])
    ids_ant: Set[int] = set()
    for x in ids_anteriores or []:
        try:
            ids_ant.add(int(x))
        except (TypeError, ValueError):
            continue

    listado_idx = load_listado_vu_by_cap_item(sb, int(contrato_id))
    regs = fetch_registros_contrato_gerencia(sb, int(contrato_id))

    buckets: Dict[str, List[dict]] = {c: [] for c in COLS}
    no_val: List[dict] = []
    for r in regs:
        if not registro_valorizable(r, listado_idx):
            # Solo contar candidatos a valorizar fallidos (tienen cantidad o ítem vacío / sin listado)
            it = norm_item(r.get("item_numero"))
            cap = norm_capitulo(r.get("capitulo"))
            if it or cap or r.get("cantidad_total") not in (None, "", 0, 0.0):
                no_val.append(r)
            continue
        col = clasificar_columna_gerencia(
            r,
            presente_id=int(presente_id),
            ids_anteriores=ids_ant,
            campo_max=campo_max,
            niveles_activos=niveles_act,
        )
        buckets[col].append(r)

    maps = {c: _mapa_cap_bloque_desde_regs(buckets[c], listado_idx) for c in COLS}
    suma_cols = {
        c: float(sum(maps[c].values())) for c in COLS
    }
    suma_cuatro = float(round(sum(suma_cols.values()), 0))
    total_plataforma = float(sum_valor_canonico(regs, listado_idx))
    diferencia = float(round(total_plataforma - suma_cuatro, 0))

    return {
        "c1": maps[COL_ACTA_ANTERIOR],
        "c2": maps[COL_PRESENTE],
        "c3": maps[COL_PEND_INTERV],
        "c4": maps[COL_RECH_INTERV],
        "totales_cd": suma_cols,
        "suma_cuatro_columnas": suma_cuatro,
        "total_reportado_plataforma": total_plataforma,
        "diferencia_verificacion": diferencia,
        "registros_no_valorizables": len(no_val),
        "n_registros_leidos": len(regs),
        "campo_nivel_max": campo_max,
        "niveles_activos": list(niveles_act or []),
        "criterio_columnas": (
            "C1 Acta anterior: actas RPO previas selladas en interventoría (nivel máximo activo). "
            "C2 Presente acta: registros del acta vigente (sin filtro de validación) y previos "
            "pendientes en niveles inferiores al de interventoría. "
            "C3 Pendientes de interventoría: previos con nivel máximo = Pendiente. "
            "C4 Rechazados de interventoría: previos con nivel máximo = Rechazado. "
            "Partición exclusiva; valor = regla canónica listado (Σcant 2dp × VU → Round0)."
        ),
    }
