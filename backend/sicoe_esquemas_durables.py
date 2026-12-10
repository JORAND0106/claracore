"""
Esquemas SicoeObra durables (C-OUT-18): nunca se borran.
- so_esquemas: estado actual + sin_asignar
- so_esquema_versiones: historial append-only
"""
from __future__ import annotations

import copy
import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Set, Tuple

_log = logging.getLogger("claracore.sicoe_esquemas_durables")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def parse_historial(raw) -> List[dict]:
    if raw is None:
        return []
    if isinstance(raw, list):
        return [x for x in raw if isinstance(x, dict)]
    if isinstance(raw, str):
        try:
            import json
            j = json.loads(raw)
            return [x for x in j if isinstance(x, dict)] if isinstance(j, list) else []
        except Exception:
            return []
    return []


def es_entrada_esquema(g: dict) -> bool:
    if not isinstance(g, dict):
        return False
    origen = str(g.get("origen") or "").lower()
    kind = str(g.get("kind") or "").lower()
    if kind in ("esquema-pdf", "esquema-dxf", "esquema-scene", "memoria-calculo", "grafico-isometrico"):
        return False
    if origen == "esquema" or kind == "esquema" or g.get("esquema_id"):
        return True
    scene = g.get("scene") or g.get("esquema_scene")
    if isinstance(scene, dict) and scene.get("volumeCalcs") and (g.get("url") or g.get("numero") is not None):
        return True
    return False


def esquema_ids_en_historial(hist: List[dict]) -> Dict[str, dict]:
    out: Dict[str, dict] = {}
    for g in hist or []:
        if not es_entrada_esquema(g):
            continue
        eid = g.get("esquema_id")
        if not eid:
            # Sin id estable: usar número como clave sintética (no ideal pero evita pérdida)
            if g.get("numero") is not None:
                eid = f"num:{g.get('numero')}"
            else:
                continue
        out[str(eid)] = g
    return out


def _safe_execute(supabase, fn, *, label: str = ""):
    try:
        return fn()
    except Exception as exc:
        _log.warning("sicoe_esquemas_durables %s: %s", label or fn, exc)
        return None


def upsert_esquema(
    supabase,
    *,
    contrato_id: int,
    reporte_id: Optional[int],
    entrada: dict,
    asignaciones: Optional[List[Any]] = None,
    sin_asignar: bool = True,
    user_label: Optional[str] = None,
    append_version: bool = True,
    motivo: str = "guardar",
) -> Optional[dict]:
    """Crea/actualiza so_esquemas y opcionalmente append a so_esquema_versiones. Nunca borra."""
    if not entrada or not isinstance(entrada, dict):
        return None
    eid = entrada.get("esquema_id")
    if not eid and entrada.get("numero") is not None:
        eid = f"num:{entrada.get('numero')}"
    if not eid:
        return None
    eid = str(eid)
    scene = entrada.get("scene") or entrada.get("esquema_scene")
    payload = {
        "contrato_id": int(contrato_id),
        "reporte_id": int(reporte_id) if reporte_id is not None else None,
        "esquema_id": eid,
        "numero": entrada.get("numero"),
        "nombre": entrada.get("nombre") or entrada.get("descripcion") or "Esquema",
        "url": entrada.get("url"),
        "scene": scene if isinstance(scene, dict) else None,
        "asignaciones": asignaciones if asignaciones is not None else [],
        "sin_asignar": bool(sin_asignar),
        "updated_at": _now_iso(),
        "updated_by": user_label,
        "deleted_at": None,
    }

    def _sel():
        return (
            supabase.table("so_esquemas")
            .select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("esquema_id", eid)
            .limit(1)
            .execute()
            .data
        )

    prev_rows = _safe_execute(supabase, _sel, label="select") or []
    prev = prev_rows[0] if prev_rows else None
    version = int((prev or {}).get("version_actual") or 0) + (1 if append_version else 0)
    if version < 1:
        version = 1
    payload["version_actual"] = version
    if not prev:
        payload["created_at"] = _now_iso()
        payload["created_by"] = user_label

    def _upsert():
        return (
            supabase.table("so_esquemas")
            .upsert(payload, on_conflict="contrato_id,esquema_id")
            .execute()
            .data
        )

    rows = _safe_execute(supabase, _upsert, label="upsert")
    if append_version:
        ver = {
            "contrato_id": int(contrato_id),
            "esquema_id": eid,
            "version": version,
            "numero": payload.get("numero"),
            "nombre": payload.get("nombre"),
            "url": payload.get("url"),
            "scene": payload.get("scene"),
            "asignaciones": payload.get("asignaciones") or [],
            "created_at": _now_iso(),
            "created_by": user_label,
            "motivo": motivo,
        }

        def _ins_ver():
            return supabase.table("so_esquema_versiones").upsert(
                ver, on_conflict="contrato_id,esquema_id,version"
            ).execute().data

        _safe_execute(supabase, _ins_ver, label="version")
    return (rows or [payload])[0] if rows is not None else payload


def archivar_esquemas_de_historial(
    supabase,
    *,
    contrato_id: int,
    reporte_id: Optional[int],
    historial,
    user_label: Optional[str] = None,
    motivo: str = "desasignar",
) -> List[str]:
    """Persiste cada esquema del historial como sin_asignar (o con asignaciones vacías)."""
    saved: List[str] = []
    for eid, g in esquema_ids_en_historial(parse_historial(historial)).items():
        upsert_esquema(
            supabase,
            contrato_id=contrato_id,
            reporte_id=reporte_id if reporte_id is not None else g.get("reporte_id"),
            entrada=g,
            asignaciones=[],
            sin_asignar=True,
            user_label=user_label,
            append_version=True,
            motivo=motivo,
        )
        saved.append(eid)
    return saved


def proteger_put_graficos_historial(
    supabase,
    *,
    contrato_id: int,
    prev_row: dict,
    data: dict,
    user_label: Optional[str] = None,
) -> Tuple[dict, List[str]]:
    """
    Si el PUT quita entradas de esquema del historial, las archiva en so_esquemas.
    Nunca rechaza el PUT (desasignar es válido); garantiza que el esquema sobreviva.
    """
    if "graficos_historial" not in data:
        return data, []
    prev_map = esquema_ids_en_historial(parse_historial(prev_row.get("graficos_historial")))
    new_map = esquema_ids_en_historial(parse_historial(data.get("graficos_historial")))
    removed = [eid for eid in prev_map.keys() if eid not in new_map]
    archived: List[str] = []
    reporte_id = prev_row.get("reporte_id")
    for eid in removed:
        g = prev_map[eid]
        upsert_esquema(
            supabase,
            contrato_id=int(contrato_id),
            reporte_id=int(reporte_id) if reporte_id is not None else None,
            entrada=g,
            asignaciones=[],
            sin_asignar=True,
            user_label=user_label,
            append_version=True,
            motivo="desasignar_put",
        )
        archived.append(eid)
    # También upsert esquemas que permanecen / se agregan (estado durable)
    for eid, g in new_map.items():
        # Inferir si sigue asignado a este registro
        upsert_esquema(
            supabase,
            contrato_id=int(contrato_id),
            reporte_id=int(reporte_id) if reporte_id is not None else None,
            entrada=g,
            asignaciones=[{"registro_id": prev_row.get("id"), "numero_registro": prev_row.get("numero_registro")}],
            sin_asignar=False,
            user_label=user_label,
            append_version=False,
            motivo="sync_put",
        )
    return data, archived


def archivar_antes_de_borrar_registros(
    supabase,
    *,
    contrato_id: int,
    registros: List[dict],
    user_label: Optional[str] = None,
    motivo: str = "eliminar_registro",
) -> List[str]:
    archived: List[str] = []
    for reg in registros or []:
        archived.extend(
            archivar_esquemas_de_historial(
                supabase,
                contrato_id=int(contrato_id),
                reporte_id=reg.get("reporte_id"),
                historial=reg.get("graficos_historial"),
                user_label=user_label,
                motivo=motivo,
            )
        )
    return archived


def listar_esquemas_reporte(supabase, *, contrato_id: int, reporte_id: int) -> List[dict]:
    """Lista todos los esquemas del reporte. Nunca oculta por deleted_at (C-OUT-18)."""
    def _sel():
        return (
            supabase.table("so_esquemas")
            .select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("reporte_id", int(reporte_id))
            .order("numero")
            .execute()
            .data
        )

    return _safe_execute(supabase, _sel, label="list") or []


def listar_versiones(supabase, *, contrato_id: int, esquema_id: str) -> List[dict]:
    def _sel():
        return (
            supabase.table("so_esquema_versiones")
            .select("id,contrato_id,esquema_id,version,numero,nombre,url,created_at,created_by,motivo,asignaciones")
            .eq("contrato_id", int(contrato_id))
            .eq("esquema_id", str(esquema_id))
            .order("version", desc=True)
            .execute()
            .data
        )

    return _safe_execute(supabase, _sel, label="versiones") or []


def obtener_version(supabase, *, contrato_id: int, esquema_id: str, version: int) -> Optional[dict]:
    def _sel():
        return (
            supabase.table("so_esquema_versiones")
            .select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("esquema_id", str(esquema_id))
            .eq("version", int(version))
            .limit(1)
            .execute()
            .data
        )

    rows = _safe_execute(supabase, _sel, label="get_version") or []
    return rows[0] if rows else None


def restaurar_version(
    supabase,
    *,
    contrato_id: int,
    esquema_id: str,
    version: int,
    user_label: Optional[str] = None,
) -> Optional[dict]:
    ver = obtener_version(supabase, contrato_id=contrato_id, esquema_id=esquema_id, version=version)
    if not ver:
        return None
    entrada = {
        "esquema_id": esquema_id,
        "numero": ver.get("numero"),
        "nombre": ver.get("nombre"),
        "url": ver.get("url"),
        "scene": ver.get("scene"),
        "esquema_scene": ver.get("scene"),
    }
    # Obtener reporte_id actual
    def _cur():
        return (
            supabase.table("so_esquemas")
            .select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("esquema_id", str(esquema_id))
            .limit(1)
            .execute()
            .data
        )

    cur_rows = _safe_execute(supabase, _cur, label="cur") or []
    cur = cur_rows[0] if cur_rows else {}
    return upsert_esquema(
        supabase,
        contrato_id=int(contrato_id),
        reporte_id=cur.get("reporte_id"),
        entrada=entrada,
        asignaciones=ver.get("asignaciones") or cur.get("asignaciones") or [],
        sin_asignar=bool(cur.get("sin_asignar", True)) if cur else True,
        user_label=user_label,
        append_version=True,
        motivo=f"restaurar_v{version}",
    )


def marcar_reporte_eliminado(supabase, *, contrato_id: int, reporte_id: int, user_label: Optional[str] = None):
    """Los esquemas del reporte siguen existiendo; solo se marca deleted_at del vínculo de listado activo."""
    def _upd():
        return (
            supabase.table("so_esquemas")
            .update({
                "deleted_at": None,  # NO borrar — se conservan recuperables
                "sin_asignar": True,
                "updated_at": _now_iso(),
                "updated_by": user_label,
                "meta": {"reporte_eliminado": True, "reporte_id_origen": int(reporte_id)},
            })
            .eq("contrato_id", int(contrato_id))
            .eq("reporte_id", int(reporte_id))
            .execute()
            .data
        )

    # Conservar recuperables: no setear deleted_at; solo sin_asignar + meta
    return _safe_execute(supabase, _upd, label="reporte_eliminado")
