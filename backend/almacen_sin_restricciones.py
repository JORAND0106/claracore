"""
Almacén sin restricciones de consistencia — flag por contrato.

Cuando está activo: no bloquea salida sin entrada / sobre stock ni entrada
sobre saldo OC; marca «Por regularizar» y notifica a Validar ENTSAL.
"""
from __future__ import annotations

import logging
from typing import Iterable, List, Optional

_log = logging.getLogger("claracore.almacen.sin_restricciones")

MOTIVO_SALIDA_SIN_ENTRADA = "salida_sin_entrada"
MOTIVO_SUPERA_RECIBIDO = "supera_recibido"
MOTIVO_ENTRADA_SIN_OC = "entrada_sin_oc"
MOTIVO_SUPERA_SALDO_OC = "supera_saldo_oc"
MOTIVO_OC_CONSUMIDA = "oc_consumida"

MOTIVO_ETIQUETA = {
    MOTIVO_SALIDA_SIN_ENTRADA: "Salida sin entrada",
    MOTIVO_SUPERA_RECIBIDO: "Supera lo recibido",
    MOTIVO_ENTRADA_SIN_OC: "Entrada sin OC",
    MOTIVO_SUPERA_SALDO_OC: "Supera saldo de la OC",
    MOTIVO_OC_CONSUMIDA: "OC consumida",
}


def etiqueta_motivo(codigo: str) -> str:
    return MOTIVO_ETIQUETA.get(codigo, (codigo or "").strip() or "Por regularizar")


def unir_motivos(codigos: Iterable[str]) -> str:
    seen = []
    for c in codigos or []:
        c = (c or "").strip()
        if not c or c in seen:
            continue
        seen.append(c)
    return " | ".join(etiqueta_motivo(c) for c in seen)


def patch_por_regularizar(motivos: List[str]) -> dict:
    unidos = unir_motivos(motivos)
    return {
        "por_regularizar": bool(unidos),
        "por_regularizar_motivos": unidos or None,
    }


def contrato_sin_restricciones(cfg: Optional[dict]) -> bool:
    if not cfg:
        return False
    v = cfg.get("sin_restricciones_consistencia")
    if isinstance(v, bool):
        return v
    return str(v or "").strip().lower() in ("1", "true", "t", "si", "sí", "yes")


def puede_cambiar_sin_restricciones(current_user) -> bool:
    from almacen_permissions import (
        es_contratista_gerencial,
        es_desarrollador_almacen,
        rol_excluido_almacen,
        tiene_permiso_almacen,
    )
    if rol_excluido_almacen(current_user):
        return False
    if es_desarrollador_almacen(current_user):
        return True
    if not es_contratista_gerencial(current_user):
        return False
    return tiene_permiso_almacen(current_user, "validar")


def require_cambiar_sin_restricciones(current_user) -> None:
    if puede_cambiar_sin_restricciones(current_user):
        return
    from fastapi import HTTPException
    raise HTTPException(
        status_code=403,
        detail=(
            "Solo Validar en Almacén con rol Contratista Gerencial "
            "(o el desarrollador) puede cambiar «sin restricciones de consistencia»."
        ),
    )


def leyenda_pdf_por_regularizar(row: Optional[dict]) -> Optional[str]:
    if not row or not row.get("por_regularizar"):
        return None
    motivo = (row.get("por_regularizar_motivos") or "").strip()
    if motivo:
        return f"Por regularizar · {motivo}"
    return "Por regularizar"


def _destinatarios_validar_entsal(sb, contrato_id: int) -> List[int]:
    """Cargos con Validar en Entradas y Salidas para el contrato."""
    import unicodedata

    def _norm(txt: str) -> str:
        s = unicodedata.normalize("NFD", str(txt or ""))
        s = "".join(c for c in s if unicodedata.category(c) != "Mn")
        return s.lower().strip().replace("  ", " ")

    funcs = sb.table("funciones").select("id, nombre, codigo").execute().data or []
    fid = None
    for f in funcs:
        codigo = str(f.get("codigo") or "").strip().upper()
        nombre = _norm(f.get("nombre") or "")
        if codigo == "ENTSAL" or ("entradas" in nombre and "salidas" in nombre):
            fid = f["id"]
            break
    if not fid:
        return []
    perms = (
        sb.table("permisos")
        .select("cargo_id, validar, contrato_id")
        .eq("funcion_id", fid)
        .eq("validar", True)
        .execute()
        .data
        or []
    )
    cargo_ids = set()
    for p in perms:
        pc = p.get("contrato_id")
        if pc is not None and int(pc) != int(contrato_id):
            continue
        if p.get("cargo_id") is not None:
            cargo_ids.add(int(p["cargo_id"]))
    if not cargo_ids:
        return []
    from almacen_service import _usuario_tiene_acceso_contrato
    usuarios = (
        sb.table("usuarios")
        .select("id, activo")
        .eq("activo", True)
        .in_("cargo_id", list(cargo_ids))
        .execute()
        .data
        or []
    )
    dest = []
    for u in usuarios:
        if _usuario_tiene_acceso_contrato(sb, int(u["id"]), contrato_id):
            dest.append(int(u["id"]))
    return dest


def notificar_por_regularizar(
    sb,
    contrato_id: int,
    *,
    user_id: int,
    entidad_tipo: str,
    entidad_id: int,
    codigo: str,
    material: str,
    cantidad,
    motivos: List[str],
) -> None:
    """Una notificación por registro a quienes tienen Validar en ENTSAL."""
    try:
        dest = [d for d in _destinatarios_validar_entsal(sb, contrato_id) if d != int(user_id)]
    except Exception as exc:
        _log.warning("destinatarios ENTSAL: %s", exc)
        dest = []
    if not dest:
        try:
            from almacen_service import _destinatarios_validadores_almacen
            dest = [d for d in _destinatarios_validadores_almacen(contrato_id) if d != int(user_id)]
        except Exception as exc:
            _log.warning("fallback validadores: %s", exc)
            return
    if not dest:
        return

    # Evitar duplicar: si ya hay notificación SISTEMA para esta entidad, no repetir.
    try:
        existing = (
            sb.table("notificaciones")
            .select("id")
            .eq("contrato_id", int(contrato_id))
            .eq("modulo", "ALMACEN")
            .eq("entidad_tipo", entidad_tipo)
            .eq("entidad_id", str(entidad_id))
            .eq("tipo", "SISTEMA")
            .ilike("asunto", "%Por regularizar%")
            .limit(1)
            .execute()
            .data
            or []
        )
        if existing:
            return
    except Exception:
        pass

    motivo_txt = unir_motivos(motivos) or "inconsistencia"
    asunto = f"Por regularizar · {codigo}"
    mensaje = (
        f"Se registró un movimiento que requiere regularización.\n\n"
        f"Registro: {codigo}\n"
        f"Material: {material or '—'}\n"
        f"Cantidad: {cantidad}\n"
        f"Motivo: {motivo_txt}\n"
        f"Usuario: #{user_id}\n\n"
        f"Abra Almacén → Entradas → Por regularizar."
    )
    rows = []
    for did in sorted(set(dest)):
        rows.append({
            "remitente_id": int(user_id),
            "remitente_nombre": "ClaraCore",
            "destinatario_id": did,
            "asunto": asunto,
            "mensaje": mensaje,
            "tipo": "SISTEMA",
            "modulo": "ALMACEN",
            "contrato_id": int(contrato_id),
            "entidad_tipo": entidad_tipo,
            "entidad_id": str(entidad_id),
            "leido": False,
            "oculto_destinatario": False,
            "oculto_remitente": False,
        })
    if not rows:
        return
    try:
        sb.table("notificaciones").insert(rows).execute()
    except Exception as exc:
        _log.warning("No se pudo notificar por regularizar: %s", exc)


def avisar_salidas_regularizables(
    sb,
    contrato_id: int,
    *,
    user_id: int,
    material: str,
    entrada_codigo: str,
) -> None:
    """Si hay salidas «Por regularizar» del mismo material, avisa al administrador."""
    mat = (material or "").strip()
    if not mat:
        return
    try:
        rows = (
            sb.table("almacen_salida")
            .select("id, codigo, material_descripcion, por_regularizar_motivos")
            .eq("contrato_id", int(contrato_id))
            .eq("por_regularizar", True)
            .is_("entrada_item_id", "null")
            .limit(20)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _log.warning("avisar regularizables: %s", exc)
        return
    mat_l = mat.lower()
    match = [
        r for r in rows
        if mat_l in (r.get("material_descripcion") or "").lower()
        or "sin entrada" in (r.get("por_regularizar_motivos") or "").lower()
    ]
    if not match:
        return
    try:
        dest = [d for d in _destinatarios_validar_entsal(sb, contrato_id) if d != int(user_id)]
    except Exception:
        dest = []
    if not dest:
        return
    codigos = ", ".join(
        str(r.get("codigo") or r.get("id")) for r in match[:8]
    )
    asunto = f"Hay salidas por regularizar · {entrada_codigo}"
    mensaje = (
        f"La entrada {entrada_codigo} de «{mat}» puede permitir regularizar "
        f"salidas pendientes: {codigos}.\n\n"
        f"Abra Almacén → Entradas → Por regularizar."
    )
    rows_n = []
    for did in sorted(set(dest)):
        rows_n.append({
            "remitente_id": int(user_id),
            "remitente_nombre": "ClaraCore",
            "destinatario_id": did,
            "asunto": asunto,
            "mensaje": mensaje,
            "tipo": "SISTEMA",
            "modulo": "ALMACEN",
            "contrato_id": int(contrato_id),
            "entidad_tipo": "entrada",
            "entidad_id": str(entrada_codigo),
            "leido": False,
            "oculto_destinatario": False,
            "oculto_remitente": False,
        })
    try:
        sb.table("notificaciones").insert(rows_n).execute()
    except Exception as exc:
        _log.warning("avisar salidas regularizables: %s", exc)
