"""
Permisos de Cuentas y Facturas (código CTAFAC).
Ver, Crear, Editar, Validar, Eliminar, Exportar.
Independientes de Caja Menor. El cargo Administrador aprueba; no hereda Validar.
El desarrollador entra sin matriz.
"""
from __future__ import annotations

from typing import Literal, Optional

from caja_menor_calc import es_cargo_administrador
from caja_menor_permissions import es_desarrollador_usuario

Accion = Literal["ver", "crear", "editar", "validar", "eliminar", "exportar"]
ACCIONES = ("ver", "crear", "editar", "validar", "eliminar", "exportar")

_NOMBRES = frozenset({"cuentas y facturas"})
_CODIGOS = frozenset({"CTAFAC", "CUENTAS_FACTURAS"})


def _norm(txt: str) -> str:
    from cuentas_facturas_calc import norm

    return norm(txt)


def _es_funcion(row: dict) -> bool:
    nombre = _norm(row.get("nombre") or row.get("funcion_nombre") or "")
    codigo = str(row.get("codigo") or row.get("funcion_codigo") or "").strip().upper()
    return nombre in _NOMBRES or codigo in _CODIGOS


def es_cargo_administrador_usuario(current_user, nombre_bd: str = "") -> bool:
    user = current_user or {}
    cargo = user.get("cargo_nombre") or user.get("cargo") or ""
    return es_cargo_administrador(cargo) or es_cargo_administrador(nombre_bd)


def _permiso_token(current_user, accion: str, contrato_id: Optional[int]) -> bool:
    for fila in (current_user or {}).get("permisos") or []:
        if not isinstance(fila, dict) or not _es_funcion(fila):
            continue
        cid = fila.get("contrato_id")
        if contrato_id is not None and cid not in (None, "") and int(cid) != int(contrato_id):
            continue
        if fila.get(accion):
            return True
    return False


def _matriz(cargo_id: int, contrato_id: Optional[int]):
    from main import supabase, supabase_execute

    cid_cargo = int(cargo_id)
    if contrato_id is not None:
        scoped = supabase_execute(
            lambda: supabase.table("permisos")
            .select("*")
            .eq("cargo_id", cid_cargo)
            .eq("contrato_id", int(contrato_id))
            .execute()
            .data
        ) or []
        if scoped:
            return scoped
    return supabase_execute(
        lambda: supabase.table("permisos")
        .select("*")
        .eq("cargo_id", cid_cargo)
        .is_("contrato_id", "null")
        .execute()
        .data
    ) or []


def tiene_permiso_cuentas_facturas(current_user, accion: Accion, contrato_id: Optional[int] = None) -> bool:
    if es_desarrollador_usuario(current_user):
        return True
    # Entrar y ver lo enviado. Aprobar no es el permiso Validar.
    if accion == "ver" and es_cargo_administrador_usuario(current_user):
        return True
    if "permisos" in (current_user or {}):
        return _permiso_token(current_user, accion, contrato_id)
    try:
        uid = int((current_user or {}).get("sub"))
    except (TypeError, ValueError, AttributeError):
        return False
    try:
        from main import supabase

        urows = supabase.table("usuarios").select("cargo_id").eq("id", uid).limit(1).execute().data
        u = urows[0] if urows else None
        if not u or u.get("cargo_id") is None:
            return False
        if accion == "ver":
            crows = (
                supabase.table("cargos").select("nombre").eq("id", int(u["cargo_id"])).limit(1).execute().data
            )
            nombre = (crows[0].get("nombre") if crows else "") or ""
            if es_cargo_administrador_usuario(None, nombre):
                return True
        perms = _matriz(int(u["cargo_id"]), contrato_id)
        flagged = [p for p in perms if p.get(accion)]
        if not flagged:
            return False
        for p in flagged:
            if _es_funcion(p):
                return True
        fids = list({int(p["funcion_id"]) for p in flagged if p.get("funcion_id") is not None})
        if not fids:
            return False
        funcs = (
            supabase.table("funciones").select("id, codigo, nombre").in_("id", fids).execute().data
            or []
        )
        return any(_es_funcion(f) for f in funcs)
    except Exception:
        return False


def acceso_cuentas_facturas(current_user, contrato_id: Optional[int] = None) -> dict:
    flags = {a: tiene_permiso_cuentas_facturas(current_user, a, contrato_id) for a in ACCIONES}
    flags["puedeEntrar"] = bool(flags["ver"])
    flags["cargo_administrador"] = es_cargo_administrador_usuario(current_user)
    flags["accesoTotal"] = es_desarrollador_usuario(current_user)
    return flags


def require_permiso_cuentas_facturas(current_user, accion: Accion, contrato_id: Optional[int] = None) -> None:
    if tiene_permiso_cuentas_facturas(current_user, accion, contrato_id):
        return
    from fastapi import HTTPException

    raise HTTPException(status_code=403, detail=f"No tiene permiso (Cuentas y Facturas · {accion}).")
