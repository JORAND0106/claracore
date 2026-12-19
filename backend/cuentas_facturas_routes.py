"""Rutas HTTP — Cuentas y Facturas. Prefijo: /cuentas-facturas/{contrato_id}"""
from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from main import _require_contract_access, get_current_user

_log = logging.getLogger("claracore.cuentas_facturas.routes")
router = APIRouter(prefix="/cuentas-facturas", tags=["cuentas-facturas"])


def _contrato(current_user, contrato_id: int) -> None:
    _require_contract_access(current_user, int(contrato_id))


def _http(exc: Exception) -> HTTPException:
    if isinstance(exc, HTTPException):
        return exc
    if isinstance(exc, ValueError):
        msg = str(exc).strip() or "No se pudo completar la operación."
        code = 404 if "no encontrad" in msg.lower() else 400
        return HTTPException(status_code=code, detail=msg)
    _log.exception("cuentas y facturas: %s", exc)
    return HTTPException(status_code=400, detail="No se pudo completar la operación.")


def _svc():
    import cuentas_facturas_service as svc

    return svc


def _sb():
    from main import supabase

    return supabase


class TipoBody(BaseModel):
    nombre: str = Field(..., max_length=80)
    anexos: list = Field(default_factory=list)


class ValidarBody(BaseModel):
    destinatarios: list = Field(default_factory=list)


class ValidarBloqueBody(BaseModel):
    ids: list = Field(default_factory=list)
    destinatarios: list = Field(default_factory=list)


class DevolverBody(BaseModel):
    observacion: str = ""


_CAMPOS = (
    "tipo_id", "fecha_documento", "numero_documento", "tercero_documento", "tercero_razon_social",
    "descripcion", "observaciones", "valor_bruto", "iva", "retenciones", "impuesto_consumo",
    "otros_deducibles", "fecha_limite_pago",
)


def _campos_json(body: dict) -> dict:
    return {clave: "" if body.get(clave) is None else str(body.get(clave)) for clave in _CAMPOS}


def _es_json(request: Request) -> bool:
    return "application/json" in str(request.headers.get("content-type") or "")


def _filtros(consulta, estado, tipo_id, tercero, nit, numero, radicado, desde, hasta) -> dict:
    return {
        "consulta": bool(int(consulta or 0)),
        "estado": estado or "",
        "tipo_id": tipo_id or "",
        "tercero": tercero or "",
        "nit": nit or "",
        "numero": numero or "",
        "radicado": radicado or "",
        "desde": desde or "",
        "hasta": hasta or "",
    }


async def _formulario(request: Request) -> tuple:
    form = await request.form()
    campos = {}
    for clave in (
        "tipo_id", "fecha_documento", "numero_documento", "tercero_documento", "tercero_razon_social",
        "descripcion", "observaciones", "valor_bruto", "iva", "retenciones", "impuesto_consumo",
        "otros_deducibles", "fecha_limite_pago",
    ):
        valor = form.get(clave)
        campos[clave] = "" if valor is None or hasattr(valor, "read") else str(valor)
    archivo = form.get("archivo")
    principal = None
    if archivo is not None and hasattr(archivo, "read"):
        data = await archivo.read()
        if data:
            principal = (data, archivo.content_type, archivo.filename)
    anexos = {}
    for clave in form.keys():
        if not str(clave).startswith("anexo_"):
            continue
        item = form.get(clave)
        if item is None or not hasattr(item, "read"):
            continue
        data = await item.read()
        if not data:
            continue
        anexos[str(clave).split("_", 1)[1]] = (data, item.content_type, item.filename)
    soportes = []
    for item in form.getlist("soporte"):
        if item is None or not hasattr(item, "read"):
            continue
        data = await item.read()
        if data:
            soportes.append((data, item.content_type, item.filename))
    return campos, principal, anexos, soportes


@router.get("/{contrato_id}/radicados")
def listar(
    contrato_id: int,
    consulta: int = 0,
    estado: str = "",
    tipo_id: str = "",
    tercero: str = "",
    nit: str = "",
    numero: str = "",
    radicado: str = "",
    desde: str = "",
    hasta: str = "",
    current_user=Depends(get_current_user),
):
    _contrato(current_user, contrato_id)
    try:
        return _svc().listar(
            _sb(), current_user, contrato_id,
            _filtros(consulta, estado, tipo_id, tercero, nit, numero, radicado, desde, hasta),
        )
    except Exception as exc:
        raise _http(exc) from exc


@router.get("/{contrato_id}/radicados/{radicado_id}")
def detalle(contrato_id: int, radicado_id: int, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        return _svc().obtener(_sb(), current_user, contrato_id, radicado_id)
    except Exception as exc:
        raise _http(exc) from exc


@router.post("/{contrato_id}/archivos")
async def subir_archivo(contrato_id: int, request: Request, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        form = await request.form()
        item = form.get("archivo") or form.get("soporte")
        if item is None or not hasattr(item, "read"):
            raise ValueError("Falta el archivo.")
        data = await item.read()
        soporte = str(form.get("clase") or "") == "soporte"
        return _svc().subir_temporal(
            _sb(), current_user, contrato_id, (data, item.content_type, item.filename), soporte=soporte,
        )
    except Exception as exc:
        raise _http(exc) from exc


@router.post("/{contrato_id}/radicados-lote")
async def radicar_lote(contrato_id: int, request: Request, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        body = await request.json()
        filas = []
        for fila in body.get("filas") or []:
            filas.append({
                "clave": fila.get("clave"),
                "campos": _campos_json(fila),
                "archivo": fila.get("archivo"),
                "anexos": fila.get("anexos") or {},
                "soportes": fila.get("soportes") or [],
            })
        return _svc().crear_lote(_sb(), current_user, contrato_id, filas)
    except Exception as exc:
        raise _http(exc) from exc


@router.post("/{contrato_id}/radicados")
async def radicar(contrato_id: int, request: Request, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        if _es_json(request):
            body = await request.json()
            return _svc().crear(
                _sb(), current_user, contrato_id, _campos_json(body),
                body.get("archivo"), body.get("anexos") or {}, soportes=body.get("soportes") or [],
            )
        campos, archivo, anexos, soportes = await _formulario(request)
        return _svc().crear(_sb(), current_user, contrato_id, campos, archivo, anexos, soportes=soportes)
    except Exception as exc:
        raise _http(exc) from exc


@router.put("/{contrato_id}/radicados/{radicado_id}")
async def corregir(contrato_id: int, radicado_id: int, request: Request, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        if _es_json(request):
            body = await request.json()
            return _svc().actualizar(
                _sb(), current_user, contrato_id, radicado_id, _campos_json(body),
                body.get("archivo"), body.get("anexos") or {}, soportes=body.get("soportes") or [],
            )
        campos, archivo, anexos, soportes = await _formulario(request)
        return _svc().actualizar(
            _sb(), current_user, contrato_id, radicado_id, campos, archivo, anexos, soportes=soportes,
        )
    except Exception as exc:
        raise _http(exc) from exc


@router.delete("/{contrato_id}/radicados/{radicado_id}")
def borrar(contrato_id: int, radicado_id: int, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        return _svc().eliminar(_sb(), current_user, contrato_id, radicado_id)
    except Exception as exc:
        raise _http(exc) from exc


@router.post("/{contrato_id}/validar-bloque")
def validar_bloque(contrato_id: int, body: ValidarBloqueBody, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        return _svc().validar_bloque(_sb(), current_user, contrato_id, body.ids, body.destinatarios)
    except Exception as exc:
        raise _http(exc) from exc


@router.post("/{contrato_id}/radicados/{radicado_id}/validar")
def validar(contrato_id: int, radicado_id: int, body: ValidarBody, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        return _svc().validar(_sb(), current_user, contrato_id, radicado_id, body.destinatarios)
    except Exception as exc:
        raise _http(exc) from exc


@router.post("/{contrato_id}/radicados/{radicado_id}/aprobar")
def aprobar(contrato_id: int, radicado_id: int, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        return _svc().aprobar(_sb(), current_user, contrato_id, radicado_id)
    except Exception as exc:
        raise _http(exc) from exc


@router.post("/{contrato_id}/radicados/{radicado_id}/devolver")
def devolver(contrato_id: int, radicado_id: int, body: DevolverBody, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        return _svc().devolver(_sb(), current_user, contrato_id, radicado_id, body.observacion)
    except Exception as exc:
        raise _http(exc) from exc


@router.get("/{contrato_id}/radicados/{radicado_id}/archivo")
def archivo(contrato_id: int, radicado_id: int, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        data, mime, nombre = _svc().archivo(_sb(), current_user, contrato_id, radicado_id)
        return Response(content=data, media_type=mime, headers={"Content-Disposition": f'inline; filename="{nombre}"'})
    except Exception as exc:
        raise _http(exc) from exc


@router.post("/{contrato_id}/radicados/{radicado_id}/soportes")
async def subir_soporte(contrato_id: int, radicado_id: int, request: Request, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        form = await request.form()
        item = form.get("soporte") or form.get("archivo")
        if item is None or not hasattr(item, "read"):
            raise ValueError("Falta el soporte.")
        data = await item.read()
        return _svc().agregar_soporte(
            _sb(), current_user, contrato_id, radicado_id, (data, item.content_type, item.filename),
        )
    except Exception as exc:
        raise _http(exc) from exc


@router.get("/{contrato_id}/radicados/{radicado_id}/soportes/{soporte_id}")
def soporte(contrato_id: int, radicado_id: int, soporte_id: int, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        data, mime, nombre = _svc().soporte_archivo(_sb(), current_user, contrato_id, radicado_id, soporte_id)
        return Response(content=data, media_type=mime, headers={"Content-Disposition": f'inline; filename="{nombre}"'})
    except Exception as exc:
        raise _http(exc) from exc


@router.get("/{contrato_id}/radicados/{radicado_id}/anexos/{anexo_id}")
def anexo(contrato_id: int, radicado_id: int, anexo_id: int, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        data, mime, nombre = _svc().anexo_archivo(_sb(), current_user, contrato_id, radicado_id, anexo_id)
        return Response(content=data, media_type=mime, headers={"Content-Disposition": f'inline; filename="{nombre}"'})
    except Exception as exc:
        raise _http(exc) from exc


@router.get("/{contrato_id}/radicados/{radicado_id}/autorizacion")
def autorizacion(contrato_id: int, radicado_id: int, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        data, mime, nombre = _svc().autorizacion(_sb(), current_user, contrato_id, radicado_id)
        return Response(content=data, media_type=mime, headers={"Content-Disposition": f'attachment; filename="{nombre}"'})
    except Exception as exc:
        raise _http(exc) from exc


@router.get("/{contrato_id}/exportar")
def exportar(
    contrato_id: int,
    estado: str = "",
    tipo_id: str = "",
    tercero: str = "",
    nit: str = "",
    numero: str = "",
    radicado: str = "",
    desde: str = "",
    hasta: str = "",
    current_user=Depends(get_current_user),
):
    _contrato(current_user, contrato_id)
    try:
        data = _svc().exportar(
            _sb(), current_user, contrato_id,
            _filtros(1, estado, tipo_id, tercero, nit, numero, radicado, desde, hasta),
        )
        return Response(
            content=data,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": 'attachment; filename="cuentas-facturas.xlsx"'},
        )
    except Exception as exc:
        raise _http(exc) from exc


@router.get("/{contrato_id}/tipos")
def tipos(contrato_id: int, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        return _svc().listar_tipos(_sb(), current_user, contrato_id)
    except Exception as exc:
        raise _http(exc) from exc


@router.post("/{contrato_id}/tipos")
def crear_tipo(contrato_id: int, body: TipoBody, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        return _svc().guardar_tipo(_sb(), current_user, contrato_id, body.model_dump())
    except Exception as exc:
        raise _http(exc) from exc


@router.put("/{contrato_id}/tipos/{tipo_id}")
def editar_tipo(contrato_id: int, tipo_id: int, body: TipoBody, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        return _svc().guardar_tipo(_sb(), current_user, contrato_id, body.model_dump(), tipo_id)
    except Exception as exc:
        raise _http(exc) from exc


@router.delete("/{contrato_id}/tipos/{tipo_id}")
def borrar_tipo(contrato_id: int, tipo_id: int, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        return _svc().eliminar_tipo(_sb(), current_user, contrato_id, tipo_id)
    except Exception as exc:
        raise _http(exc) from exc


@router.get("/{contrato_id}/administradores")
def admins(contrato_id: int, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        return _svc().administradores(_sb(), current_user, contrato_id)
    except Exception as exc:
        raise _http(exc) from exc


@router.get("/{contrato_id}/terceros")
def terceros(contrato_id: int, q: str = "", current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        return _svc().sugerir_terceros(_sb(), current_user, contrato_id, q)
    except Exception as exc:
        raise _http(exc) from exc


@router.get("/{contrato_id}/ficha")
def ficha(contrato_id: int, documento: str = "", tipo_id: int = 0, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        return _svc().ficha(_sb(), current_user, contrato_id, documento, tipo_id)
    except Exception as exc:
        raise _http(exc) from exc


@router.post("/{contrato_id}/leer")
async def leer(contrato_id: int, request: Request, current_user=Depends(get_current_user)):
    _contrato(current_user, contrato_id)
    try:
        _campos, archivo, _anexos, _soportes = await _formulario(request)
        if not archivo:
            raise ValueError("Falta el archivo.")
        nit = ""
        nombre = ""
        tipos = []
        try:
            contrato = _svc()._contrato(_sb(), contrato_id)
            nit = contrato.get("nit") or ""
            nombre = contrato.get("contratista") or ""
            tipos = _svc().listar_tipos(_sb(), current_user, contrato_id)
        except Exception:
            tipos = []
        return _svc().leer_soporte(
            archivo[0], archivo[1], archivo[2],
            contratista_nit=nit,
            contratista_nombre=nombre,
            tipos=tipos,
        )
    except Exception as exc:
        raise _http(exc) from exc
