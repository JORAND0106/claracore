"""API del catálogo de áreas de descuento de tubería por contrato."""
from __future__ import annotations

import logging
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

import contrato_areas_descuento_tuberia as cat
from main import _es_desarrollador, get_current_user, supabase as sb

_log = logging.getLogger("uvicorn.error")

router = APIRouter(tags=["areas-descuento-tuberia"])


def _uid(user) -> Optional[int]:
    if not isinstance(user, dict):
        return None
    for k in ("id", "usuario_id", "sub"):
        v = user.get(k)
        if v is None or v == "":
            continue
        try:
            return int(v)
        except (TypeError, ValueError):
            continue
    return None


def _puede_admin_catalogo(user) -> bool:
    if _es_desarrollador(user):
        return True
    rol = str(user.get("rol_nombre") or user.get("rol") or "").strip().lower()
    cargo = str(user.get("cargo_nombre") or user.get("cargo") or "").strip().lower()
    blob = f"{rol} {cargo}"
    if "contratista gerencial" in blob or "gerencia contratista" in blob:
        return True
    try:
        if int(user.get("rol_id") or 0) == 7:
            return True
    except (TypeError, ValueError):
        pass
    return False


def _require_admin(user) -> None:
    if not _puede_admin_catalogo(user):
        raise HTTPException(
            403,
            "Solo Desarrollador o Contratista gerencial pueden administrar "
            "el catálogo de áreas de descuento.",
        )


def _require_ver_contrato(user, contrato_id: int) -> None:
    if _es_desarrollador(user):
        return
    try:
        from main import _require_contract_access

        _require_contract_access(user, int(contrato_id))
        return
    except HTTPException:
        raise
    except Exception:
        pass
    try:
        if int(user.get("contrato_id") or 0) != int(contrato_id):
            raise HTTPException(403, "Sin acceso a este contrato")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(403, "Sin acceso a este contrato") from exc


class AreaBody(BaseModel):
    id: Optional[int] = None
    diametro_label: str = Field(..., min_length=1, max_length=40)
    diametro_m: Optional[float] = None
    radio_exterior_m: float = Field(..., gt=0)
    tipo: str = Field(..., pattern="^(completo|medio)$")
    es_filtro: bool = False
    activo: bool = True


class PreviewBody(BaseModel):
    radio_exterior_m: float = Field(..., gt=0)
    tipo: str = Field(..., pattern="^(completo|medio)$")
    es_filtro: bool = False
    diametro_label: str = "—"


@router.get("/sicoe-obra/{contrato_id}/areas-descuento-tuberia")
def list_areas_descuento(
    contrato_id: int,
    todos: bool = Query(False),
    current_user: Any = Depends(get_current_user),
):
    _require_ver_contrato(current_user, contrato_id)
    solo_activos = True
    if todos:
        _require_admin(current_user)
        solo_activos = False
    rows = cat.listar_areas(sb, contrato_id, solo_activos=solo_activos)
    return {"ok": True, "items": rows, "puede_admin": _puede_admin_catalogo(current_user)}


@router.post("/sicoe-obra/{contrato_id}/areas-descuento-tuberia/preview")
def preview_area_descuento(
    contrato_id: int,
    body: PreviewBody,
    current_user: Any = Depends(get_current_user),
):
    _require_ver_contrato(current_user, contrato_id)
    try:
        calc = cat.calcular_area_descuento(
            body.radio_exterior_m, body.tipo, es_filtro=body.es_filtro
        )
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    exp = cat.formatear_explicacion_area(
        diametro_label=body.diametro_label,
        radio_exterior_m=body.radio_exterior_m,
        tipo=body.tipo,
        area_exacta=calc["area_exacta"],
        area_redondeada=calc["area_redondeada"],
        es_filtro=body.es_filtro,
    )
    return {"ok": True, **calc, "explicacion": exp}


@router.post("/sicoe-obra/{contrato_id}/areas-descuento-tuberia")
def upsert_area_descuento(
    contrato_id: int,
    body: AreaBody,
    current_user: Any = Depends(get_current_user),
):
    _require_admin(current_user)
    _require_ver_contrato(current_user, contrato_id)
    try:
        row = cat.upsert_area(
            sb,
            contrato_id,
            body.model_dump(),
            user_id=_uid(current_user),
        )
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    except Exception as e:
        _log.exception("upsert area descuento")
        raise HTTPException(500, f"No se pudo guardar el área: {e!s}") from e
    impacto = cat.contar_impacto_registros(sb, contrato_id, int(row["id"]))
    return {"ok": True, "item": row, "impacto": impacto}


@router.get("/sicoe-obra/{contrato_id}/areas-descuento-tuberia/{area_id}/impacto")
def impacto_area_descuento(
    contrato_id: int,
    area_id: int,
    current_user: Any = Depends(get_current_user),
):
    _require_admin(current_user)
    _require_ver_contrato(current_user, contrato_id)
    return {"ok": True, **cat.contar_impacto_registros(sb, contrato_id, area_id)}


@router.post("/sicoe-obra/{contrato_id}/areas-descuento-tuberia/{area_id}/aplicar")
def aplicar_area_descuento(
    contrato_id: int,
    area_id: int,
    current_user: Any = Depends(get_current_user),
):
    """Aplica el área vigente del catálogo a registros no sellados vinculados."""
    _require_admin(current_user)
    _require_ver_contrato(current_user, contrato_id)
    area = cat.obtener_area(sb, contrato_id, area_id)
    if not area:
        raise HTTPException(404, "Área no encontrada")
    impacto = cat.contar_impacto_registros(sb, contrato_id, area_id)
    if int(impacto.get("no_sellados") or 0) <= 0:
        return {"ok": True, "actualizados": 0, "impacto": impacto}
    res = cat.aplicar_area_a_registros_no_sellados(sb, contrato_id, area)
    return {"ok": True, **res, "impacto": impacto}


@router.delete("/sicoe-obra/{contrato_id}/areas-descuento-tuberia/{area_id}")
def desactivar_area_descuento(
    contrato_id: int,
    area_id: int,
    current_user: Any = Depends(get_current_user),
):
    _require_admin(current_user)
    _require_ver_contrato(current_user, contrato_id)
    try:
        sb.table("contrato_areas_descuento_tuberia").update(
            {"activo": False, "updated_by": _uid(current_user)}
        ).eq("id", int(area_id)).eq("contrato_id", int(contrato_id)).execute()
    except Exception as e:
        raise HTTPException(500, f"No se pudo desactivar: {e!s}") from e
    return {"ok": True}
