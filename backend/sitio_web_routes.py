"""Rutas del sitio web institucional.

GET /sitio-web es público y de solo lectura.
Todo lo demás exige sesión y cargo Desarrollador.
"""
from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from main import get_current_user, require_solo_desarrollador
import sitio_web_service as svc

_log = logging.getLogger("claracore.sitio_web.routes")

router = APIRouter(prefix="/sitio-web", tags=["sitio-web"])


class ConfigIn(BaseModel):
    seo_titulo: str | None = None
    seo_descripcion: str | None = None
    portada_kicker: str | None = None
    portada_titulo: str | None = None
    portada_frase: str | None = None
    quienes_somos: str | None = None
    mision: str | None = None
    vision: str | None = None
    servicios_intro: str | None = None
    contacto_intro: str | None = None
    pie_texto: str | None = None
    clientes_activo: bool | None = None
    video_publicado: bool | None = None
    tipografia: dict | None = None
    tipografia_borrador: dict | None = None
    etiquetas: dict | None = None


class SliderIn(BaseModel):
    texto: str | None = ""
    activo: bool | None = True
    publicado: bool | None = False


class ServicioIn(BaseModel):
    nombre: str = Field(min_length=1, max_length=160)
    resumen: str | None = ""
    icono: str | None = "generico"
    visible: bool | None = True
    publicado: bool | None = False


class LineaIn(BaseModel):
    servicio_id: int
    nombre: str = Field(min_length=1, max_length=160)
    descripcion: str | None = ""
    visible: bool | None = True
    publicado: bool | None = False


class ContactoIn(BaseModel):
    tipo: str
    etiqueta: str | None = ""
    valor: str = Field(min_length=1, max_length=400)
    visible: bool | None = True
    publicado: bool | None = False


class ItemFlags(BaseModel):
    texto: str | None = None
    nombre: str | None = None
    resumen: str | None = None
    descripcion: str | None = None
    icono: str | None = None
    etiqueta: str | None = None
    valor: str | None = None
    tipo: str | None = None
    activo: bool | None = None
    visible: bool | None = None
    publicado: bool | None = None


class OrdenIn(BaseModel):
    ids: list[int]


def _dev(current_user=Depends(get_current_user)):
    return require_solo_desarrollador(current_user)


def _http(exc: Exception) -> HTTPException:
    if isinstance(exc, HTTPException):
        return exc
    if isinstance(exc, ValueError):
        msg = str(exc).strip() or "No se pudo completar la operación."
        code = 404 if "no encontrado" in msg.lower() else 400
        return HTTPException(status_code=code, detail=msg)
    _log.exception("sitio web: %s", exc)
    return HTTPException(status_code=400, detail="No se pudo completar la operación del sitio web.")


@router.get("")
def sitio_web_publico():
    try:
        return svc.contenido_publico()
    except Exception as exc:
        raise _http(exc)


@router.get("/admin")
def sitio_web_admin(_user=Depends(_dev)):
    try:
        return svc.contenido_admin()
    except Exception as exc:
        if "borrador" in str(exc).lower():
            raise HTTPException(status_code=503, detail="Ejecute el script del editor visual antes de usar el borrador.")
        raise _http(exc)


class BorradorIn(BaseModel):
    borrador: dict


@router.put("/admin/borrador")
def sitio_web_guardar_borrador(body: BorradorIn, _user=Depends(_dev)):
    try:
        return {"borrador": svc.guardar_borrador(body.borrador)}
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/publicar")
def sitio_web_publicar(body: BorradorIn, _user=Depends(_dev)):
    try:
        svc.guardar_borrador(body.borrador)
        return svc.publicar_borrador(body.borrador)
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/descartar")
def sitio_web_descartar(_user=Depends(_dev)):
    try:
        svc.descartar_borrador()
        return svc.contenido_admin()
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/medio")
async def sitio_web_subir_medio(file: UploadFile = File(...), _user=Depends(_dev)):
    try:
        raw = await file.read()
        return svc.subir_imagen(raw, file.content_type or "", "editor")
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/medio-video")
async def sitio_web_subir_medio_video(file: UploadFile = File(...), _user=Depends(_dev)):
    try:
        raw = await file.read()
        return svc.subir_video(raw, file.content_type or "")
    except Exception as exc:
        raise _http(exc)


class RedactarIn(BaseModel):
    texto: str
    modo: str | None = "mejorar"
    indicacion: str | None = ""


@router.post("/admin/redactar")
def sitio_web_redactar(body: RedactarIn, _user=Depends(_dev)):
    try:
        return {"propuesta": svc.redactar_texto(body.texto, body.modo or "mejorar", body.indicacion or "")}
    except Exception as exc:
        raise _http(exc)


@router.put("/admin/config")
def sitio_web_guardar_config(body: ConfigIn, _user=Depends(_dev)):
    try:
        cambios = body.model_dump(exclude_unset=True)
        if cambios.get("tipografia") is not None:
            cambios["tipografia"] = svc.normalizar_tipografia(cambios["tipografia"])
        if cambios.get("tipografia_borrador") is not None:
            cambios["tipografia_borrador"] = svc.normalizar_tipografia(cambios["tipografia_borrador"])
        return svc.guardar_config(cambios)
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/video")
async def sitio_web_subir_video(file: UploadFile = File(...), _user=Depends(_dev)):
    try:
        raw = await file.read()
        medio = svc.subir_video(raw, file.content_type or "")
        rows = svc.contenido_admin().get("config") or {}
        anterior = rows.get("video_blob") or ""
        svc.guardar_config({"video_publicado": False})
        from main import supabase

        supabase.table("sitio_web_config").update({
            "video_url": medio["video_url"],
            "video_blob": medio["video_blob"],
            "video_publicado": False,
        }).eq("id", 1).execute()
        if anterior and anterior != medio["video_blob"]:
            svc._borrar_blob(anterior)
        return svc.contenido_admin().get("config")
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/video/portada")
async def sitio_web_subir_portada_video(file: UploadFile = File(...), _user=Depends(_dev)):
    try:
        raw = await file.read()
        return svc.reemplazar_medio_config("video_poster_url", "video_poster_blob", raw, file.content_type or "", "video-portada")
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/og-image")
async def sitio_web_subir_og(file: UploadFile = File(...), _user=Depends(_dev)):
    try:
        raw = await file.read()
        return svc.reemplazar_medio_config("og_image_url", "og_image_blob", raw, file.content_type or "", "compartir")
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/slider")
async def sitio_web_crear_slider(
    file: UploadFile = File(...),
    texto: str = Form(""),
    _user=Depends(_dev),
):
    try:
        raw = await file.read()
        imagen = svc.subir_imagen(raw, file.content_type or "", "slider")
        return svc.crear("sitio_web_slider", {
            **imagen,
            "texto": svc.texto_limpio(texto, 240),
            "activo": True,
            "publicado": False,
        })
    except Exception as exc:
        raise _http(exc)


@router.patch("/admin/slider/{item_id}")
def sitio_web_editar_slider(item_id: int, body: ItemFlags, _user=Depends(_dev)):
    try:
        data = {}
        if body.texto is not None:
            data["texto"] = svc.texto_limpio(body.texto, 240)
        if body.activo is not None:
            data["activo"] = body.activo
        if body.publicado is not None:
            data["publicado"] = body.publicado
        return svc.actualizar("sitio_web_slider", item_id, data)
    except Exception as exc:
        raise _http(exc)


@router.delete("/admin/slider/{item_id}")
def sitio_web_borrar_slider(item_id: int, _user=Depends(_dev)):
    try:
        svc.eliminar("sitio_web_slider", item_id)
        return {"ok": True}
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/slider/reordenar")
def sitio_web_reordenar_slider(body: OrdenIn, _user=Depends(_dev)):
    try:
        return svc.reordenar("sitio_web_slider", body.ids)
    except Exception as exc:
        raise _http(exc)


def _icono(valor: str | None) -> str:
    icono = (valor or "generico").strip().lower()
    return icono if icono in svc.ICONOS else "generico"


@router.post("/admin/servicios")
def sitio_web_crear_servicio(body: ServicioIn, _user=Depends(_dev)):
    try:
        return svc.crear("sitio_web_servicios", {
            "nombre": svc.texto_limpio(body.nombre, 160),
            "resumen": svc.texto_limpio(body.resumen or "", 1200),
            "icono": _icono(body.icono),
            "visible": True if body.visible is None else body.visible,
            "publicado": bool(body.publicado),
        })
    except Exception as exc:
        raise _http(exc)


@router.patch("/admin/servicios/{item_id}")
def sitio_web_editar_servicio(item_id: int, body: ItemFlags, _user=Depends(_dev)):
    try:
        data = {}
        if body.nombre is not None:
            data["nombre"] = svc.texto_limpio(body.nombre, 160)
        if body.resumen is not None:
            data["resumen"] = svc.texto_limpio(body.resumen, 1200)
        if body.icono is not None:
            data["icono"] = _icono(body.icono)
        if body.visible is not None:
            data["visible"] = body.visible
        if body.publicado is not None:
            data["publicado"] = body.publicado
        return svc.actualizar("sitio_web_servicios", item_id, data)
    except Exception as exc:
        raise _http(exc)


@router.delete("/admin/servicios/{item_id}")
def sitio_web_borrar_servicio(item_id: int, _user=Depends(_dev)):
    try:
        svc.eliminar("sitio_web_servicios", item_id)
        return {"ok": True}
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/servicios/reordenar")
def sitio_web_reordenar_servicios(body: OrdenIn, _user=Depends(_dev)):
    try:
        return svc.reordenar("sitio_web_servicios", body.ids)
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/lineas")
def sitio_web_crear_linea(body: LineaIn, _user=Depends(_dev)):
    try:
        return svc.crear("sitio_web_lineas", {
            "servicio_id": body.servicio_id,
            "nombre": svc.texto_limpio(body.nombre, 160),
            "descripcion": svc.texto_limpio(body.descripcion or "", 2000),
            "visible": True if body.visible is None else body.visible,
            "publicado": bool(body.publicado),
        })
    except Exception as exc:
        raise _http(exc)


@router.patch("/admin/lineas/{item_id}")
def sitio_web_editar_linea(item_id: int, body: ItemFlags, _user=Depends(_dev)):
    try:
        data = {}
        if body.nombre is not None:
            data["nombre"] = svc.texto_limpio(body.nombre, 160)
        if body.descripcion is not None:
            data["descripcion"] = svc.texto_limpio(body.descripcion, 2000)
        if body.visible is not None:
            data["visible"] = body.visible
        if body.publicado is not None:
            data["publicado"] = body.publicado
        return svc.actualizar("sitio_web_lineas", item_id, data)
    except Exception as exc:
        raise _http(exc)


@router.delete("/admin/lineas/{item_id}")
def sitio_web_borrar_linea(item_id: int, _user=Depends(_dev)):
    try:
        svc.eliminar("sitio_web_lineas", item_id)
        return {"ok": True}
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/lineas/reordenar")
def sitio_web_reordenar_lineas(body: OrdenIn, _user=Depends(_dev)):
    try:
        return svc.reordenar("sitio_web_lineas", body.ids)
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/fotos")
async def sitio_web_subir_foto(
    file: UploadFile = File(...),
    ambito: str = Form(...),
    ambito_id: int = Form(...),
    _user=Depends(_dev),
):
    try:
        if ambito not in ("servicio", "linea"):
            raise ValueError("La foto debe pertenecer a un servicio o a una línea de servicio.")
        raw = await file.read()
        imagen = svc.subir_imagen(raw, file.content_type or "", ambito)
        return svc.crear("sitio_web_fotos", {
            **imagen,
            "ambito": ambito,
            "ambito_id": ambito_id,
            "activo": True,
            "publicado": False,
        })
    except Exception as exc:
        raise _http(exc)


@router.patch("/admin/fotos/{item_id}")
def sitio_web_editar_foto(item_id: int, body: ItemFlags, _user=Depends(_dev)):
    try:
        data = {}
        if body.activo is not None:
            data["activo"] = body.activo
        if body.publicado is not None:
            data["publicado"] = body.publicado
        return svc.actualizar("sitio_web_fotos", item_id, data)
    except Exception as exc:
        raise _http(exc)


@router.delete("/admin/fotos/{item_id}")
def sitio_web_borrar_foto(item_id: int, _user=Depends(_dev)):
    try:
        svc.eliminar("sitio_web_fotos", item_id)
        return {"ok": True}
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/fotos/reordenar")
def sitio_web_reordenar_fotos(body: OrdenIn, _user=Depends(_dev)):
    try:
        return svc.reordenar("sitio_web_fotos", body.ids)
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/contactos")
def sitio_web_crear_contacto(body: ContactoIn, _user=Depends(_dev)):
    try:
        if body.tipo not in svc.TIPOS_CONTACTO:
            raise ValueError("Tipo de contacto no válido.")
        return svc.crear("sitio_web_contactos", {
            "tipo": body.tipo,
            "etiqueta": svc.texto_limpio(body.etiqueta or "", 80),
            "valor": svc.texto_limpio(body.valor, 400),
            "visible": True if body.visible is None else body.visible,
            "publicado": bool(body.publicado),
        })
    except Exception as exc:
        raise _http(exc)


@router.patch("/admin/contactos/{item_id}")
def sitio_web_editar_contacto(item_id: int, body: ItemFlags, _user=Depends(_dev)):
    try:
        data = {}
        if body.tipo is not None:
            if body.tipo not in svc.TIPOS_CONTACTO:
                raise ValueError("Tipo de contacto no válido.")
            data["tipo"] = body.tipo
        if body.etiqueta is not None:
            data["etiqueta"] = svc.texto_limpio(body.etiqueta, 80)
        if body.valor is not None:
            data["valor"] = svc.texto_limpio(body.valor, 400)
        if body.visible is not None:
            data["visible"] = body.visible
        if body.publicado is not None:
            data["publicado"] = body.publicado
        return svc.actualizar("sitio_web_contactos", item_id, data)
    except Exception as exc:
        raise _http(exc)


@router.delete("/admin/contactos/{item_id}")
def sitio_web_borrar_contacto(item_id: int, _user=Depends(_dev)):
    try:
        svc.eliminar("sitio_web_contactos", item_id)
        return {"ok": True}
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/contactos/reordenar")
def sitio_web_reordenar_contactos(body: OrdenIn, _user=Depends(_dev)):
    try:
        return svc.reordenar("sitio_web_contactos", body.ids)
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/clientes")
async def sitio_web_crear_cliente(file: UploadFile = File(...), _user=Depends(_dev)):
    try:
        raw = await file.read()
        imagen = svc.subir_imagen(raw, file.content_type or "", "clientes")
        return svc.crear("sitio_web_clientes", {**imagen, "activo": True, "publicado": False})
    except Exception as exc:
        raise _http(exc)


@router.patch("/admin/clientes/{item_id}")
def sitio_web_editar_cliente(item_id: int, body: ItemFlags, _user=Depends(_dev)):
    try:
        data = {}
        if body.activo is not None:
            data["activo"] = body.activo
        if body.publicado is not None:
            data["publicado"] = body.publicado
        return svc.actualizar("sitio_web_clientes", item_id, data)
    except Exception as exc:
        raise _http(exc)


@router.delete("/admin/clientes/{item_id}")
def sitio_web_borrar_cliente(item_id: int, _user=Depends(_dev)):
    try:
        svc.eliminar("sitio_web_clientes", item_id)
        return {"ok": True}
    except Exception as exc:
        raise _http(exc)


@router.post("/admin/clientes/reordenar")
def sitio_web_reordenar_clientes(body: OrdenIn, _user=Depends(_dev)):
    try:
        return svc.reordenar("sitio_web_clientes", body.ids)
    except Exception as exc:
        raise _http(exc)
