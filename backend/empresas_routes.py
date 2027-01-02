"""Rutas de la capa Empresa (Fase 1).

Administración: solo Desarrollador.
Bienvenida: el propio usuario autenticado.
"""
from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from registro_empresa import codigo_unico
from empresas_service import (
    contrato_publico,
    decidir_bienvenida,
    decidir_bienvenida_desarrollador,
    empleador_valido,
    ids_contratos_de_usuario,
    nit_empresa_valido,
    nombre_empresa_valido,
)

router = APIRouter(tags=["empresas"])


class EmpresaCreate(BaseModel):
    nombre: str
    nit: Optional[str] = None
    logo_url: Optional[str] = None
    administrador_usuario_id: Optional[int] = None


class EmpresaUpdate(BaseModel):
    nombre: Optional[str] = None
    nit: Optional[str] = None
    logo_url: Optional[str] = None
    administrador_usuario_id: Optional[int] = None


class EmpleadorBody(BaseModel):
    nombre: str
    nit: str


class AsignarContratosBody(BaseModel):
    contrato_ids: List[int] = Field(default_factory=list)


def _sb():
    from main import get_supabase

    return get_supabase()


def _dev():
    from main import require_solo_desarrollador

    return require_solo_desarrollador


def _user():
    from main import get_current_user

    return get_current_user


def _es_dev(current_user) -> bool:
    from main import _es_desarrollador

    return bool(_es_desarrollador(current_user))


def _http_value(exc: Exception) -> HTTPException:
    if isinstance(exc, HTTPException):
        return exc
    if isinstance(exc, ValueError):
        return HTTPException(status_code=400, detail=str(exc))
    return HTTPException(status_code=500, detail="No se pudo completar la operación de empresa.")


def _empresa_or_404(empresa_id: int) -> dict:
    rows = (
        _sb()
        .table("empresas")
        .select("*")
        .eq("id", int(empresa_id))
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Empresa no encontrada.")
    return rows[0]


def _usuario_existe(usuario_id: Optional[int]) -> None:
    if usuario_id is None:
        return
    rows = (
        _sb()
        .table("usuarios")
        .select("id")
        .eq("id", int(usuario_id))
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise HTTPException(status_code=400, detail="El usuario Administrador no existe.")


@router.get("/empresas/bienvenida")
def bienvenida_empresa(current_user=Depends(_user())):
    """Indica si este usuario debe ver la bienvenida de empresa al ingresar."""
    uid = int(current_user["sub"])
    sb = _sb()
    urows = sb.table("usuarios").select("id, contrato_id").eq("id", uid).limit(1).execute().data or []
    if not urows:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")
    extra = sb.table("usuario_contratos").select("contrato_id").eq("usuario_id", uid).execute().data or []
    ids = ids_contratos_de_usuario(
        urows[0].get("contrato_id"),
        [r.get("contrato_id") for r in extra],
    )
    contratos = []
    if ids:
        contratos = (
            sb.table("contratos")
            .select(
                "id, numero, contratista, nit, interventoria, fase, empresa_id, "
                "logo_contratista, logo_interventoria, logo_entidad"
            )
            .in_("id", ids)
            .execute()
            .data
            or []
        )
    if _es_dev(current_user):
        empresas = (
            sb.table("empresas")
            .select("id, nombre, logo_url")
            .order("nombre")
            .execute()
            .data
            or []
        )
        decision_dev = decidir_bienvenida_desarrollador(empresas)
        if not decision_dev.get("mostrar"):
            return decision_dev
        todos = (
            sb.table("contratos")
            .select(
                "id, numero, contratista, nit, interventoria, fase, empresa_id, "
                "logo_contratista, logo_interventoria, logo_entidad"
            )
            .order("numero")
            .execute()
            .data
            or []
        )
        por_empresa = {}
        sin_empresa = []
        for c in todos:
            pub = contrato_publico(c)
            eid = c.get("empresa_id")
            if eid is None or str(eid).strip() == "":
                sin_empresa.append(pub)
            else:
                por_empresa.setdefault(int(eid), []).append(pub)
        return {
            "mostrar": True,
            "modo": "desarrollador",
            "motivo": "desarrollador",
            "empresas": [
                {
                    "id": emp.get("id"),
                    "nombre": emp.get("nombre"),
                    "logo_url": emp.get("logo_url"),
                    "contratos": por_empresa.get(int(emp["id"]), []),
                }
                for emp in empresas
            ],
            "contratos_sin_empresa": sin_empresa,
        }
    decision = decidir_bienvenida(es_desarrollador=False, contratos=contratos)
    if not decision.get("mostrar"):
        return {"mostrar": False, "motivo": decision.get("motivo"), "contratos": [contrato_publico(c) for c in contratos]}
    empresa = _empresa_or_404(int(decision["empresa_id"]))
    orden = {cid: i for i, cid in enumerate(ids)}
    contratos_ord = sorted(contratos, key=lambda c: orden.get(int(c["id"]), 9999))
    return {
        "mostrar": True,
        "motivo": decision.get("motivo"),
        "empresa": {
            "id": empresa.get("id"),
            "nombre": empresa.get("nombre"),
            "logo_url": empresa.get("logo_url"),
        },
        "contratos": [contrato_publico(c) for c in contratos_ord],
    }


@router.get("/admin/empresas")
def listar_empresas(current_user=Depends(_dev())):
    sb = _sb()
    empresas = sb.table("empresas").select("*").order("nombre").execute().data or []
    empleadores = sb.table("empresa_empleadores").select("*").order("nombre").execute().data or []
    contratos = (
        sb.table("contratos")
        .select("id, numero, contratista, nit, interventoria, fase, empresa_id")
        .order("numero")
        .execute()
        .data
        or []
    )
    por_emp = {}
    for e in empleadores:
        por_emp.setdefault(e.get("empresa_id"), []).append(e)
    contratos_por = {}
    sin_empresa = []
    for c in contratos:
        if c.get("empresa_id") is None:
            sin_empresa.append(contrato_publico(c))
        else:
            contratos_por.setdefault(c.get("empresa_id"), []).append(contrato_publico(c))
    out = []
    for emp in empresas:
        item = dict(emp)
        item["empleadores"] = por_emp.get(emp.get("id"), [])
        item["contratos"] = contratos_por.get(emp.get("id"), [])
        out.append(item)
    return {"empresas": out, "contratos_sin_empresa": sin_empresa}


@router.get("/admin/empresas/usuarios-opciones")
def usuarios_opciones_empresa(current_user=Depends(_dev())):
    rows = (
        _sb()
        .table("usuarios")
        .select("id, nombre, apellidos, email, estado")
        .order("nombre")
        .execute()
        .data
        or []
    )
    out = []
    for u in rows:
        if str(u.get("estado") or "").strip().lower() == "rechazado":
            continue
        out.append(
            {
                "id": u.get("id"),
                "nombre": " ".join(x for x in [u.get("nombre"), u.get("apellidos")] if x).strip(),
                "email": u.get("email"),
                "estado": u.get("estado"),
            }
        )
    return out


@router.post("/admin/empresas")
def crear_empresa(body: EmpresaCreate, current_user=Depends(_dev())):
    try:
        nombre = nombre_empresa_valido(body.nombre)
        nit = nit_empresa_valido(body.nit, obligatorio=True)
    except ValueError as exc:
        raise _http_value(exc)
    _usuario_existe(body.administrador_usuario_id)
    payload = {
        "nombre": nombre,
        "nit": nit,
        "logo_url": (body.logo_url or "").strip() or None,
        "administrador_usuario_id": body.administrador_usuario_id,
        "created_by": int(current_user["sub"]),
    }
    try:
        payload["codigo_acceso"] = codigo_unico(_sb())
        created = _sb().table("empresas").insert(payload).execute().data or []
    except Exception as exc:
        msg = str(exc).lower()
        if "empresas_nombre_uq" in msg or ("duplicate" in msg and "nombre" in msg):
            raise HTTPException(status_code=400, detail="Ya existe una empresa con ese nombre.")
        if "codigo_acceso" in msg:
            raise HTTPException(status_code=503, detail="Ejecute el script del código de acceso antes de crear empresas.")
        raise HTTPException(status_code=500, detail="No se pudo crear la empresa.")
    if not created:
        raise HTTPException(status_code=500, detail="No se pudo crear la empresa.")
    return created[0]


@router.post("/admin/empresas/{empresa_id}/codigo-acceso")
def generar_codigo_empresa(empresa_id: int, current_user=Depends(_dev())):
    """Genera o regenera el código. El código anterior deja de servir. No cambia otros datos."""
    _empresa_or_404(empresa_id)
    try:
        codigo = codigo_unico(_sb())
        updated = (
            _sb()
            .table("empresas")
            .update({"codigo_acceso": codigo})
            .eq("id", int(empresa_id))
            .execute()
            .data
            or []
        )
    except HTTPException:
        raise
    except Exception as exc:
        msg = str(exc).lower()
        if "codigo_acceso" in msg:
            raise HTTPException(status_code=503, detail="Ejecute el script del código de acceso antes de generarlo.")
        raise HTTPException(status_code=500, detail="No se pudo generar el código de acceso.")
    if not updated:
        raise HTTPException(status_code=500, detail="No se pudo generar el código de acceso.")
    return {"id": int(empresa_id), "codigo_acceso": updated[0].get("codigo_acceso") or codigo}


@router.get("/empresas/codigo-acceso-consulta")
def consultar_codigo_empresa(current_user=Depends(_user())):
    """El administrador designado ve el código de su empresa. No puede cambiarlo."""
    uid = int(current_user["sub"])
    try:
        rows = (
            _sb()
            .table("empresas")
            .select("nombre, codigo_acceso")
            .eq("administrador_usuario_id", uid)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        if "codigo_acceso" in str(exc).lower():
            return {"empresas": []}
        raise HTTPException(status_code=500, detail="No se pudo consultar el código de acceso.")
    return {
        "empresas": [
            {"nombre": r.get("nombre") or "", "codigo_acceso": r.get("codigo_acceso") or ""}
            for r in rows
            if r.get("codigo_acceso")
        ]
    }


@router.put("/admin/empresas/{empresa_id}")
def actualizar_empresa(empresa_id: int, body: EmpresaUpdate, current_user=Depends(_dev())):
    _empresa_or_404(empresa_id)
    data = body.dict(exclude_unset=True)
    if "nombre" in data:
        try:
            data["nombre"] = nombre_empresa_valido(data.get("nombre"))
        except ValueError as exc:
            raise _http_value(exc)
    if "nit" in data:
        try:
            data["nit"] = nit_empresa_valido(data.get("nit"), obligatorio=False)
        except ValueError as exc:
            raise _http_value(exc)
    if "logo_url" in data:
        data["logo_url"] = (data.get("logo_url") or "").strip() or None
    if "administrador_usuario_id" in data:
        _usuario_existe(data.get("administrador_usuario_id"))
    if not data:
        return _empresa_or_404(empresa_id)
    try:
        updated = _sb().table("empresas").update(data).eq("id", int(empresa_id)).execute().data or []
    except Exception as exc:
        msg = str(exc).lower()
        if "empresas_nombre_uq" in msg or "duplicate" in msg:
            raise HTTPException(status_code=400, detail="Ya existe una empresa con ese nombre.")
        raise HTTPException(status_code=500, detail="No se pudo actualizar la empresa.")
    return updated[0] if updated else _empresa_or_404(empresa_id)


@router.post("/admin/empresas/{empresa_id}/empleadores")
def crear_empleador(empresa_id: int, body: EmpleadorBody, current_user=Depends(_dev())):
    _empresa_or_404(empresa_id)
    try:
        nombre, nit = empleador_valido(body.nombre, body.nit)
    except ValueError as exc:
        raise _http_value(exc)
    payload = {
        "empresa_id": int(empresa_id),
        "nombre": nombre,
        "nit": nit,
        "created_by": int(current_user["sub"]),
    }
    try:
        created = _sb().table("empresa_empleadores").insert(payload).execute().data or []
    except Exception as exc:
        msg = str(exc).lower()
        if "empresa_empleadores_nit_uq" in msg or "duplicate" in msg:
            raise HTTPException(status_code=400, detail="Esa empresa ya tiene un empleador con ese NIT.")
        raise HTTPException(status_code=500, detail="No se pudo crear el empleador.")
    return created[0]


@router.put("/admin/empresas/{empresa_id}/empleadores/{empleador_id}")
def actualizar_empleador(empresa_id: int, empleador_id: int, body: EmpleadorBody, current_user=Depends(_dev())):
    _empresa_or_404(empresa_id)
    try:
        nombre, nit = empleador_valido(body.nombre, body.nit)
    except ValueError as exc:
        raise _http_value(exc)
    rows = (
        _sb()
        .table("empresa_empleadores")
        .select("id")
        .eq("id", int(empleador_id))
        .eq("empresa_id", int(empresa_id))
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Empleador no encontrado.")
    try:
        updated = (
            _sb()
            .table("empresa_empleadores")
            .update({"nombre": nombre, "nit": nit})
            .eq("id", int(empleador_id))
            .execute()
            .data
            or []
        )
    except Exception as exc:
        msg = str(exc).lower()
        if "duplicate" in msg:
            raise HTTPException(status_code=400, detail="Esa empresa ya tiene un empleador con ese NIT.")
        raise HTTPException(status_code=500, detail="No se pudo actualizar el empleador.")
    return updated[0] if updated else rows[0]


@router.post("/admin/empresas/{empresa_id}/contratos")
def asignar_contratos(empresa_id: int, body: AsignarContratosBody, current_user=Depends(_dev())):
    """Asigna contratos que todavía no tienen empresa. No reasigna ni desasigna."""
    _empresa_or_404(empresa_id)
    ids = []
    for raw in body.contrato_ids or []:
        cid = int(raw)
        if cid not in ids:
            ids.append(cid)
    if not ids:
        raise HTTPException(status_code=400, detail="Selecciona al menos un contrato sin empresa.")
    sb = _sb()
    rows = sb.table("contratos").select("id, empresa_id, numero").in_("id", ids).execute().data or []
    found = {int(r["id"]): r for r in rows}
    faltan = [cid for cid in ids if cid not in found]
    if faltan:
        raise HTTPException(status_code=404, detail="Hay contratos que no existen.")
    ya = [found[cid].get("numero") or str(cid) for cid in ids if found[cid].get("empresa_id") is not None]
    if ya:
        raise HTTPException(
            status_code=400,
            detail="Estos contratos ya pertenecen a una empresa: " + ", ".join(ya),
        )
    sb.table("contratos").update({"empresa_id": int(empresa_id)}).in_("id", ids).is_("empresa_id", "null").execute()
    return {"asignados": ids, "empresa_id": int(empresa_id)}


@router.post("/admin/empresas/{empresa_id}/contratos/nuevo")
def crear_contrato_en_empresa(empresa_id: int, body: dict, current_user=Depends(_dev())):
    """Crea un contrato con el alta actual y lo deja nacido dentro de la empresa."""
    _empresa_or_404(empresa_id)
    from main import ContratoCreate, crear_contrato

    try:
        payload = ContratoCreate(**body)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Datos del contrato incompletos: {exc}")
    nuevo = crear_contrato(payload, current_user)
    cid = int(nuevo["id"])
    _sb().table("contratos").update({"empresa_id": int(empresa_id)}).eq("id", cid).execute()
    nuevo["empresa_id"] = int(empresa_id)
    return nuevo
