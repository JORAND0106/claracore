"""
Rutas HTTP — módulo Seguimiento.
Prefijo: /seguimiento

Registrado en main.py vía include_router(seguimiento_router).
"""
from __future__ import annotations

import io
import logging
import os
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field

from main import _require_contract_access, get_current_user, registrar_log, supabase
from acta_grabacion_cupo_service import (
    finalizar_sesion as grabacion_finalizar_sesion,
    iniciar_sesion as grabacion_iniciar_sesion,
    leer_cupo as grabacion_leer_cupo,
    reclamar_segundos as grabacion_reclamar_segundos,
)
from acta_grabacion_live_service import (
    actualizar_temas_desde_checkpoint as grabacion_actualizar_temas,
    armar_checkpoint_temas as grabacion_armar_checkpoint,
    ingest_audio_chunk as grabacion_ingest_audio_chunk,
    ingest_transcript_delta as grabacion_ingest_transcript_delta,
    leer_estado_vivo as grabacion_leer_estado_vivo,
    reintentar_tramo as grabacion_reintentar_tramo,
    speech_status as grabacion_speech_status,
)
from seguimiento_permissions import require_permiso_seguimiento, tiene_permiso_seguimiento
from seguimiento_recordatorio_email import procesar_recordatorios_email_habil
from seguimiento_service import (
    ActaAccesoDenegado,
    MSG_ACTA_ACCESO_RESTRINGIDO,
    add_idea,
    actualizar_estado_asignado,
    actualizar_estado_gestion,
    actualizar_fecha_compromiso,
    actualizar_compromiso,
    adjuntar_imagen_idea_base64,
    adjuntar_imagen_tarea_base64,
    agregar_comentario,
    assert_puede_ver_acta,
    cargar_evidencia,
    compromisos_abiertos_contrato,
    create_acta,
    crear_compromiso_desde_idea,
    crear_compromiso_libre,
    crear_tarea,
    destinar_item,
    eliminar_acta,
    eliminar_item,
    generar_preview_pdf_acta,
    get_acta,
    get_item_detalle,
    list_actas,
    list_bandeja,
    list_externos_depuracion,
    list_usuarios_contrato_enriquecidos,
    procesar_vencimientos_y_llamados,
    procesar_recordatorios_reunion_acta,
    proximo_consecutivo,
    redaccion_asistida_clara,
    registrar_firma_asistente,
    reasignar_responsable_compromiso,
    reemplazar_externo_por_usuario,
    reparar_compromisos_externos_huerfanos,
    revertir_acta_a_borrador,
    revisar_justificacion,
    solicitar_justificacion,
    update_acta,
    update_idea,
    update_tarea,
)

_log = logging.getLogger("claracore.seguimiento.routes")

router = APIRouter(prefix="/seguimiento", tags=["seguimiento"])


def _uid(current_user) -> int:
    try:
        return int(current_user.get("sub"))
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=401, detail="Token inválido") from exc


def _http_value_error(exc: ValueError) -> HTTPException:
    msg = str(exc)
    if "no encontrad" in msg.lower():
        return HTTPException(status_code=404, detail=msg)
    return HTTPException(status_code=400, detail=msg)


def _http_acta_acceso(exc: ActaAccesoDenegado) -> HTTPException:
    return HTTPException(
        status_code=403,
        detail=getattr(exc, "detail", None) or MSG_ACTA_ACCESO_RESTRINGIDO,
    )


def _check_contrato(current_user, contrato_id: int) -> None:
    _require_contract_access(current_user, contrato_id)


def _cron_secret_ok(x_cron_secret: str | None) -> bool:
    expected = (os.getenv("CRON_SECRET") or os.getenv("INTERNAL_CRON_SECRET") or "").strip()
    if not expected:
        return False
    return (x_cron_secret or "").strip() == expected


# ── Bodies ───────────────────────────────────────────────────────────────────

class AsistenteBody(BaseModel):
    id: Optional[int] = None
    nombre: str = Field(..., min_length=1)
    cargo: Optional[str] = None
    entidad: Optional[str] = None
    email: Optional[str] = None
    usuario_id: Optional[int] = None
    orden: Optional[int] = None


class IdeaBody(BaseModel):
    id: Optional[int] = None
    texto: str = ""
    # Persistido como quien_dijo; "interviniente" es alias de API/UI.
    quien_dijo: Optional[str] = None
    interviniente: Optional[str] = None
    # Título institucional corto (Tema N: …), generado por Clara.
    titulo: Optional[str] = None
    orden: Optional[int] = None
    # Esquemas/gráficos ya persistidos (blob_path). Los pending se suben por /ideas/{id}/imagen.
    imagenes: Optional[List[Any]] = None


class ApartadoBody(BaseModel):
    id: Optional[int] = None
    titulo: Optional[str] = None
    contenido: Optional[str] = None
    orden: Optional[int] = None


class ActaCreateBody(BaseModel):
    fecha_reunion: str
    ubicacion: Optional[str] = None
    orden_del_dia: Optional[Any] = None  # texto legacy o checklist JSON
    elaborador_id: Optional[int] = None
    elaborador_nombre: Optional[str] = None
    tipo_acta: Optional[str] = "interna"
    asistentes: List[AsistenteBody] = Field(default_factory=list)
    ideas: List[IdeaBody] = Field(default_factory=list)
    apartados: List[ApartadoBody] = Field(default_factory=list)
    estado: Optional[str] = None
    proxima_fecha: Optional[str] = None
    proxima_hora: Optional[str] = None
    proxima_lugar: Optional[str] = None
    flujo_tabs: Optional[Any] = None
    gestion_obra: Optional[Any] = None


class ActaUpdateBody(BaseModel):
    fecha_reunion: Optional[str] = None
    ubicacion: Optional[str] = None
    orden_del_dia: Optional[Any] = None
    elaborador_id: Optional[int] = None
    elaborador_nombre: Optional[str] = None
    tipo_acta: Optional[str] = None
    estado: Optional[str] = None
    asistentes: Optional[List[AsistenteBody]] = None
    ideas: Optional[List[IdeaBody]] = None
    apartados: Optional[List[ApartadoBody]] = None
    proxima_fecha: Optional[str] = None
    proxima_hora: Optional[str] = None
    proxima_lugar: Optional[str] = None
    flujo_tabs: Optional[Any] = None
    gestion_obra: Optional[Any] = None


class GestionObraRecalcBody(BaseModel):
    fecha_desde: Optional[str] = None
    fecha_hasta: Optional[str] = None
    conservar_observaciones: Optional[bool] = True


class IdeaTextoBody(BaseModel):
    texto: str = ""


class AsignadoCompromisoBody(BaseModel):
    asignado_a_id: Optional[int] = None
    asignado_a_nombre: Optional[str] = None
    asignado_externo_id: Optional[int] = None
    es_externo: Optional[bool] = None
    asignado_cargo: Optional[str] = None
    asignado_entidad: Optional[str] = None
    asignado_email: Optional[str] = None


class CompromisoCreateBody(BaseModel):
    solicitante_id: Optional[int] = None
    solicitante_nombre: Optional[str] = None
    asignado_a_id: Optional[int] = None
    asignado_a_nombre: Optional[str] = None
    asignado_externo_id: Optional[int] = None
    es_externo: Optional[bool] = None
    asignados: Optional[List[AsignadoCompromisoBody]] = None
    fecha_vencimiento: str
    hora_vencimiento: Optional[str] = None
    titulo: Optional[str] = None
    redaccion: Optional[str] = None
    descripcion: Optional[str] = None


class EstadoGestionBody(BaseModel):
    estado_gestion: str = Field(..., min_length=3)
    nueva_fecha_vencimiento: Optional[str] = None
    hora_vencimiento: Optional[str] = None
    # Solo el botón «marcar cumplido» en Compromisos abiertos; no confundir con estado_gestion=cumplido.
    archivar: Optional[bool] = None


class DestinarBody(BaseModel):
    destinatario_id: int
    destinatario_nombre: Optional[str] = None
    relacion_destinatario: str = Field(..., description="asignacion | referencia")
    modo: Optional[str] = None
    checklist_id: Optional[str] = None


class AsignacionEstadoBody(BaseModel):
    estado_gestion: str = Field(..., min_length=3)
    checklist_id: Optional[str] = None


class DestinatarioTareaBody(BaseModel):
    id: Optional[int] = None
    usuario_id: Optional[int] = None
    nombre: Optional[str] = None
    asignado_a_id: Optional[int] = None
    asignado_a_nombre: Optional[str] = None


class TareaParteBody(BaseModel):
    titulo: Optional[str] = None
    texto: Optional[str] = None
    descripcion: Optional[str] = None
    fecha_vencimiento: Optional[str] = None
    fecha: Optional[str] = None
    hora_vencimiento: Optional[str] = None
    hora: Optional[str] = None
    estado_gestion: Optional[str] = "abierto"
    asignado_a_id: Optional[int] = None
    asignado_a_nombre: Optional[str] = None
    notas: Optional[str] = None
    enlace: Optional[str] = None
    notificar_a_id: Optional[int] = None
    notificar_a_nombre: Optional[str] = None
    relacion_notificacion: Optional[str] = None


class TareaCreateBody(BaseModel):
    titulo: str = Field(..., min_length=1)
    descripcion: Optional[str] = None
    fecha_vencimiento: Optional[str] = None
    hora_vencimiento: Optional[str] = None
    estado_gestion: Optional[str] = "abierto"
    campos_libres: Optional[Dict[str, Any]] = None
    imagenes: Optional[List[Any]] = None
    asignado_a_id: Optional[int] = None
    asignado_a_nombre: Optional[str] = None
    destinatario_id: Optional[int] = None
    destinatario_ids: Optional[List[int]] = None
    destinatarios: Optional[List[DestinatarioTareaBody]] = None
    referido_a_id: Optional[int] = None
    referido_a_nombre: Optional[str] = None
    relacion_destinatario: Optional[str] = None
    contrato_id: Optional[int] = None
    partes: Optional[List[TareaParteBody]] = None


class ExcepcionTerceroBody(BaseModel):
    motivo: str = Field(..., min_length=8)
    soporte_nombre: Optional[str] = None
    soporte_blob_path: Optional[str] = None
    soporte_mime: Optional[str] = None


class DecidirExcepcionBody(BaseModel):
    aprobar: bool
    decision_nota: Optional[str] = None


class TareaUpdateBody(BaseModel):
    titulo: Optional[str] = None
    descripcion: Optional[str] = None
    fecha_vencimiento: Optional[str] = None
    hora_vencimiento: Optional[str] = None
    estado_gestion: Optional[str] = None
    campos_libres: Optional[Dict[str, Any]] = None
    imagenes: Optional[List[Any]] = None


class ImagenBase64Body(BaseModel):
    nombre: str = "imagen.png"
    data_base64: str = Field(..., min_length=8)
    mime_type: Optional[str] = "image/png"
    destino: Optional[str] = Field(
        "checklist",
        description="checklist (imagen soporte) | checklist_esquema (dibujo del sub-ítem)",
    )
    checklist_id: Optional[str] = None


class ComentarioBody(BaseModel):
    mensaje: str = Field(..., min_length=1)


class FechaCompromisoBody(BaseModel):
    fecha_vencimiento: str = Field(..., min_length=8)
    hora_vencimiento: Optional[str] = None


class CompromisoUpdateBody(BaseModel):
    redaccion: Optional[str] = None
    titulo: Optional[str] = None
    descripcion: Optional[str] = None
    fecha_vencimiento: Optional[str] = None
    hora_vencimiento: Optional[str] = None
    estado_gestion: Optional[str] = None
    asignado_a_id: Optional[int] = None
    asignado_a_nombre: Optional[str] = None
    asignado_externo_id: Optional[int] = None
    es_externo: Optional[bool] = None
    asignados: Optional[List[AsignadoCompromisoBody]] = None


class ReasignarResponsableBody(BaseModel):
    asignado_a_id: int = Field(..., description="Usuario registrado que será el nuevo responsable")
    asignado_a_nombre: Optional[str] = None


class JustificacionBody(BaseModel):
    motivo: str = Field(..., min_length=5)
    nueva_fecha_vencimiento: str


class RevisarJustificacionBody(BaseModel):
    aprobar: bool
    comentario: Optional[str] = None


class RedaccionClaraBody(BaseModel):
    texto: str = ""
    instruccion: Optional[str] = None
    historial: Optional[List[Dict[str, str]]] = None
    # "redaccion" (default) | "compromiso" | "titulo_tema" (título corto institucional)
    modo: Optional[str] = "redaccion"


class FirmaBody(BaseModel):
    asistente_id: int


# ── Bandeja (sin contrato obligatorio — tareas personales) ───────────────────

@router.get("/bandeja")
def route_bandeja(
    estado: Optional[str] = Query(None),
    responsable_id: Optional[int] = Query(None),
    contrato_id: Optional[int] = Query(None),
    fecha_desde: Optional[str] = Query(None),
    fecha_hasta: Optional[str] = Query(None),
    origen: Optional[str] = Query(None),
    incluir_cerrados: bool = Query(False),
    solo_mias: bool = Query(False, description="Solo ítems del usuario (creador/asignado/solicitante)"),
    q: Optional[str] = Query(None, description="Buscador de palabras clave"),
    current_user=Depends(get_current_user),
):
    require_permiso_seguimiento(current_user, "ver")
    if contrato_id is not None:
        _check_contrato(current_user, contrato_id)
    return list_bandeja(
        supabase,
        _uid(current_user),
        current_user,
        estado=estado,
        responsable_id=responsable_id,
        contrato_id=contrato_id,
        fecha_desde=fecha_desde,
        fecha_hasta=fecha_hasta,
        origen=origen,
        incluir_cerrados=incluir_cerrados,
        solo_mias=solo_mias,
        q=q,
    )


@router.get("/bandeja/widget")
def route_bandeja_widget(
    contrato_id: Optional[int] = Query(None),
    current_user=Depends(get_current_user),
):
    """Misma bandeja recortada para el widget de inicio (siempre filtrada por contrato)."""
    if not tiene_permiso_seguimiento(current_user, "ver"):
        return []
    if contrato_id is None:
        return []
    try:
        _check_contrato(current_user, contrato_id)
    except HTTPException:
        return []
    rows = list_bandeja(
        supabase,
        _uid(current_user),
        current_user,
        contrato_id=contrato_id,
        estado=None,
    )
    abiertos = [r for r in rows if r.get("estado_gestion") in ("abierto", "en_progreso", "parcial", "vencido", "reprogramado")]
    return abiertos[:20]


@router.get("/items/{item_id}")
def route_get_item(item_id: int, current_user=Depends(get_current_user)):
    require_permiso_seguimiento(current_user, "ver")
    try:
        return get_item_detalle(
            supabase,
            item_id,
            user_id=_uid(current_user),
            current_user=current_user,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.patch("/items/{item_id}/estado")
def route_estado_item(item_id: int, body: EstadoGestionBody, current_user=Depends(get_current_user)):
    require_permiso_seguimiento(current_user, "editar")
    try:
        return actualizar_estado_gestion(
            supabase,
            item_id,
            body.estado_gestion,
            _uid(current_user),
            nueva_fecha_vencimiento=body.nueva_fecha_vencimiento,
            hora_vencimiento=body.hora_vencimiento,
            archivar=body.archivar,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.patch("/items/{item_id}/asignacion-estado")
def route_asignacion_estado(item_id: int, body: AsignacionEstadoBody, current_user=Depends(get_current_user)):
    """Cumplido / estado individual de un destinatario (tarea o sub-ítem)."""
    require_permiso_seguimiento(current_user, "editar")
    try:
        return actualizar_estado_asignado(
            supabase,
            item_id,
            _uid(current_user),
            body.estado_gestion,
            checklist_id=body.checklist_id,
            current_user=current_user,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/items/{item_id}/destinar")
def route_destinar_item(item_id: int, body: DestinarBody, current_user=Depends(get_current_user)):
    require_permiso_seguimiento(current_user, "editar")
    try:
        row = destinar_item(
            supabase,
            item_id,
            _uid(current_user),
            current_user,
            body.model_dump(),
        )
        registrar_log(current_user, "EDITAR", "SEGUIMIENTO", "seguimiento_item_destinar", str(item_id), {})
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.delete("/items/{item_id}")
def route_eliminar_item(item_id: int, current_user=Depends(get_current_user)):
    # Compromisos: elaborador/Dev (editar). Otros ítems: solo Dev (service).
    require_permiso_seguimiento(current_user, "editar")
    try:
        row = eliminar_item(supabase, item_id, current_user)
        registrar_log(current_user, "ELIMINAR", "SEGUIMIENTO", "seguimiento_item", str(item_id), {})
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/items/{item_id}/comentarios")
def route_comentario(item_id: int, body: ComentarioBody, current_user=Depends(get_current_user)):
    require_permiso_seguimiento(current_user, "ver")
    try:
        return agregar_comentario(
            supabase, item_id, body.mensaje, _uid(current_user), current_user=current_user,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.patch("/items/{item_id}/fecha-compromiso")
def route_fecha_compromiso(
    item_id: int, body: FechaCompromisoBody, current_user=Depends(get_current_user)
):
    """Corrige fecha/hora de un compromiso de acta (solo elaborador)."""
    require_permiso_seguimiento(current_user, "editar")
    try:
        row = actualizar_fecha_compromiso(
            supabase,
            item_id,
            _uid(current_user),
            fecha_vencimiento=body.fecha_vencimiento,
            hora_vencimiento=body.hora_vencimiento,
            current_user=current_user,
        )
        registrar_log(current_user, "EDITAR", "SEGUIMIENTO", "seguimiento_compromiso_fecha", str(item_id), {})
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.patch("/items/{item_id}/compromiso")
def route_actualizar_compromiso(
    item_id: int, body: CompromisoUpdateBody, current_user=Depends(get_current_user)
):
    """Edita un compromiso existente (elaborador del acta o Desarrollador)."""
    require_permiso_seguimiento(current_user, "editar")
    try:
        row = actualizar_compromiso(
            supabase,
            item_id,
            _uid(current_user),
            current_user,
            body.model_dump(exclude_unset=True),
        )
        registrar_log(current_user, "EDITAR", "SEGUIMIENTO", "seguimiento_compromiso", str(item_id), {})
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/items/{item_id}/reasignar-responsable")
def route_reasignar_responsable(
    item_id: int, body: ReasignarResponsableBody, current_user=Depends(get_current_user)
):
    """Reasigna el responsable de un compromiso (solo elaborador del acta o Desarrollador)."""
    require_permiso_seguimiento(current_user, "editar")
    try:
        row = reasignar_responsable_compromiso(
            supabase,
            item_id,
            _uid(current_user),
            current_user,
            nuevo_asignado_id=body.asignado_a_id,
            nuevo_asignado_nombre=body.asignado_a_nombre,
        )
        registrar_log(
            current_user, "EDITAR", "SEGUIMIENTO",
            "seguimiento_compromiso_reasignar", str(item_id),
            {"asignado_a_id": body.asignado_a_id},
        )
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/items/{item_id}/evidencia")
async def route_evidencia(
    item_id: int,
    archivo: UploadFile = File(...),
    notas: Optional[str] = Form(None),
    current_user=Depends(get_current_user),
):
    require_permiso_seguimiento(current_user, "editar")
    content = await archivo.read()
    if not content:
        raise HTTPException(status_code=400, detail="Archivo vacío")
    try:
        return cargar_evidencia(
            supabase,
            item_id,
            _uid(current_user),
            nombre_archivo=archivo.filename or "evidencia.bin",
            content=content,
            mime_type=archivo.content_type or "application/octet-stream",
            notas=notas,
            current_user=current_user,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/items/{item_id}/justificacion")
def route_solicitar_justificacion(
    item_id: int, body: JustificacionBody, current_user=Depends(get_current_user)
):
    require_permiso_seguimiento(current_user, "editar")
    try:
        return solicitar_justificacion(
            supabase,
            item_id,
            _uid(current_user),
            body.motivo,
            body.nueva_fecha_vencimiento,
            current_user=current_user,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/justificaciones/{justificacion_id}/revisar")
def route_revisar_justificacion(
    justificacion_id: int, body: RevisarJustificacionBody, current_user=Depends(get_current_user)
):
    require_permiso_seguimiento(current_user, "validar")
    try:
        return revisar_justificacion(
            supabase,
            justificacion_id,
            _uid(current_user),
            body.aprobar,
            body.comentario,
            current_user=current_user,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


# ── Tareas ───────────────────────────────────────────────────────────────────

@router.post("/tareas")
def route_crear_tarea(body: TareaCreateBody, current_user=Depends(get_current_user)):
    require_permiso_seguimiento(current_user, "crear")
    payload = body.model_dump()
    cid = payload.get("contrato_id")
    if cid is not None:
        _check_contrato(current_user, int(cid))
    try:
        row = crear_tarea(supabase, payload, _uid(current_user))
        registrar_log(current_user, "CREAR", "SEGUIMIENTO", "seguimiento_tarea", str(row["id"]), {})
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.put("/tareas/{item_id}")
def route_update_tarea(item_id: int, body: TareaUpdateBody, current_user=Depends(get_current_user)):
    require_permiso_seguimiento(current_user, "editar")
    try:
        return update_tarea(
            supabase,
            item_id,
            body.model_dump(exclude_unset=True),
            _uid(current_user),
            current_user=current_user,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/tareas/{item_id}/partes")
def route_crear_parte(item_id: int, body: TareaParteBody, current_user=Depends(get_current_user)):
    """Agrega una parte (tarea completa) a una tarea madre."""
    require_permiso_seguimiento(current_user, "crear")
    try:
        from seguimiento_tarea_partes import crear_parte
        row = crear_parte(
            supabase,
            item_id,
            body.model_dump(exclude_unset=True),
            _uid(current_user),
            current_user=current_user,
        )
        registrar_log(current_user, "CREAR", "SEGUIMIENTO", "seguimiento_tarea_parte", str(row["id"]), {
            "padre_id": item_id,
        })
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    except HTTPException:
        raise


@router.post("/tareas/{item_id}/migrar-partes")
def route_migrar_partes(item_id: int, current_user=Depends(get_current_user)):
    """Convierte checklist legado en partes (idempotente)."""
    require_permiso_seguimiento(current_user, "editar")
    try:
        from seguimiento_tarea_partes import migrar_checklist_a_partes
        return migrar_checklist_a_partes(supabase, item_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    except HTTPException:
        raise


@router.get("/calificacion/config")
def route_calificacion_config(current_user=Depends(get_current_user)):
    require_permiso_seguimiento(current_user, "ver")
    from seguimiento_calificacion import get_calificacion_config
    return get_calificacion_config()


@router.get("/{contrato_id}/cumplimiento")
def route_cumplimiento_persona(
    contrato_id: int,
    usuario_id: Optional[int] = Query(None),
    current_user=Depends(get_current_user),
):
    """Vista de cumplimiento por persona (promedio de notas cerradas/vencidas)."""
    require_permiso_seguimiento(current_user, "ver")
    _check_contrato(current_user, contrato_id)
    from seguimiento_tarea_partes import listar_cumplimiento_persona
    return {
        "contrato_id": contrato_id,
        "personas": listar_cumplimiento_persona(
            supabase, contrato_id, usuario_id=usuario_id,
        ),
    }


@router.post("/items/{item_id}/excepcion-tercero")
def route_solicitar_excepcion(
    item_id: int,
    body: ExcepcionTerceroBody,
    current_user=Depends(get_current_user),
):
    require_permiso_seguimiento(current_user, "editar")
    try:
        from seguimiento_tarea_partes import solicitar_excepcion_tercero
        row = solicitar_excepcion_tercero(
            supabase,
            item_id,
            _uid(current_user),
            motivo=body.motivo,
            soporte_nombre=body.soporte_nombre,
            soporte_blob_path=body.soporte_blob_path,
            soporte_mime=body.soporte_mime,
        )
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/excepciones/{excepcion_id}/decidir")
def route_decidir_excepcion(
    excepcion_id: int,
    body: DecidirExcepcionBody,
    current_user=Depends(get_current_user),
):
    require_permiso_seguimiento(current_user, "editar")
    try:
        from seguimiento_tarea_partes import decidir_excepcion_tercero
        return decidir_excepcion_tercero(
            supabase,
            excepcion_id,
            _uid(current_user),
            current_user,
            aprobar=bool(body.aprobar),
            decision_nota=body.decision_nota or "",
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/tareas/{item_id}/imagen")
def route_tarea_imagen(item_id: int, body: ImagenBase64Body, current_user=Depends(get_current_user)):
    require_permiso_seguimiento(current_user, "editar")
    try:
        return adjuntar_imagen_tarea_base64(
            supabase,
            item_id,
            _uid(current_user),
            body.nombre,
            body.data_base64,
            body.mime_type or "image/png",
            destino=body.destino or "checklist",
            checklist_id=body.checklist_id,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/ideas/{idea_id}/imagen")
def route_idea_imagen(
    contrato_id: int,
    idea_id: int,
    body: ImagenBase64Body,
    current_user=Depends(get_current_user),
):
    require_permiso_seguimiento(current_user, "editar")
    _check_contrato(current_user, contrato_id)
    try:
        return adjuntar_imagen_idea_base64(
            supabase,
            contrato_id,
            idea_id,
            _uid(current_user),
            body.nombre,
            body.data_base64,
            body.mime_type or "image/png",
            current_user=current_user,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


# ── Clara redacción ──────────────────────────────────────────────────────────

@router.post("/redaccion-clara")
async def route_redaccion_clara(body: RedaccionClaraBody, current_user=Depends(get_current_user)):
    require_permiso_seguimiento(current_user, "editar")
    modo = (body.modo or "redaccion").strip().lower()
    if modo in ("redaccion", "compromiso") and not (body.instruccion or "").strip():
        raise HTTPException(status_code=422, detail="instruccion es requerida para modo redaccion/compromiso")
    try:
        return await redaccion_asistida_clara(
            supabase,
            str(_uid(current_user)),
            body.texto,
            body.instruccion or "",
            body.historial,
            modo=modo,
        )
    except HTTPException:
        raise
    except Exception as exc:
        _log.exception("redaccion-clara: %s", exc)
        try:
            from avi_service import mensaje_error_anthropic_usuario
            detail = mensaje_error_anthropic_usuario(exc, producto="Clara")
        except Exception:
            detail = "Clara no pudo responder en este momento. Intente de nuevo en un momento."
        raise HTTPException(status_code=502, detail=detail) from exc


# ── Cron vencimientos ──────────────────────────────────────────────────────

@router.post("/internal/cron/vencimientos")
def route_cron_vencimientos(
    x_cron_secret: str | None = Header(default=None, alias="X-Cron-Secret"),
):
    if not _cron_secret_ok(x_cron_secret):
        raise HTTPException(status_code=401, detail="Cron secret inválido")
    return procesar_vencimientos_y_llamados(supabase)


@router.post("/internal/cron/recordatorios-reunion")
def route_cron_recordatorios_reunion(
    x_cron_secret: str | None = Header(default=None, alias="X-Cron-Secret"),
    forzar: bool = Query(False, description="Ignorar ventana 06–10 Bogotá (pruebas)"),
):
    """Recordatorios a asistentes: día anterior y mismo día de fecha_reunion (≈07:00 Bogotá)."""
    if not _cron_secret_ok(x_cron_secret):
        raise HTTPException(status_code=401, detail="Cron secret inválido")
    return procesar_recordatorios_reunion_acta(supabase, forzar_hora=bool(forzar))


@router.post("/internal/cron/recordatorios-email-habil")
def route_cron_recordatorios_email_habil(
    x_cron_secret: str | None = Header(default=None, alias="X-Cron-Secret"),
    forzar: bool = Query(False, description="Ignorar ventana 15:30 / día hábil (pruebas)"),
    dry_run: bool = Query(False, description="No envía SMTP; solo calcula destinatarios"),
):
    """
    Recordatorio por correo el día hábil anterior al vencimiento (15:30 Bogotá).
    Consolida tareas, compromisos y reuniones en un correo por destinatario.
    """
    if not _cron_secret_ok(x_cron_secret):
        raise HTTPException(status_code=401, detail="Cron secret inválido")
    return procesar_recordatorios_email_habil(
        supabase,
        forzar_hora=bool(forzar),
        dry_run=bool(dry_run),
    )


# ── Actas ────────────────────────────────────────────────────────────────────

@router.get("/{contrato_id}/usuarios")
def route_usuarios_contrato(contrato_id: int, current_user=Depends(get_current_user)):
    require_permiso_seguimiento(current_user, "ver")
    _check_contrato(current_user, contrato_id)
    return list_usuarios_contrato_enriquecidos(supabase, contrato_id)


class ReemplazarExternoBody(BaseModel):
    """Reemplazo obligatorio de un asistente externo por usuario registrado."""
    usuario_id: int = Field(..., description="Usuario de plataforma que sustituye al externo")
    externo_id: Optional[int] = Field(None, description="Id en catálogo seguimiento_contacto_externo")
    match_key: Optional[str] = Field(
        None,
        description="Clave de agrupación del listado (email:… o nombre:…)",
    )
    match_keys: Optional[List[str]] = Field(
        None,
        description="Todas las claves del grupo deduplicado (email + nombre)",
    )
    email: Optional[str] = None
    nombre: Optional[str] = None


@router.get("/{contrato_id}/externos-depuracion")
def route_list_externos_depuracion(contrato_id: int, current_user=Depends(get_current_user)):
    """Listado de asistentes externos del histórico de actas (depuración)."""
    require_permiso_seguimiento(current_user, "editar")
    _check_contrato(current_user, contrato_id)
    # Auto-repara compromisos huérfanos de reemplazos previos (catálogo ya vinculado).
    try:
        reparacion = reparar_compromisos_externos_huerfanos(supabase, contrato_id)
    except Exception as exc:
        _log.warning("reparación huérfanos externos contrato=%s: %s", contrato_id, exc)
        reparacion = {"ok": False, "reparados": 0, "ambiguos": [], "detalle": str(exc)}
    rows = list_externos_depuracion(supabase, contrato_id)
    return {
        "externos": rows,
        "reparacion_huerfanos": {
            "reparados": int(reparacion.get("reparados") or 0),
            "ambiguos_count": int(reparacion.get("ambiguos_count") or len(reparacion.get("ambiguos") or [])),
            "ambiguos": reparacion.get("ambiguos") or [],
        },
    }


@router.post("/{contrato_id}/externos-depuracion/reparar-compromisos")
def route_reparar_compromisos_huerfanos(contrato_id: int, current_user=Depends(get_current_user)):
    """Repara compromisos que quedaron con externo tras reemplazos previos."""
    require_permiso_seguimiento(current_user, "editar")
    _check_contrato(current_user, contrato_id)
    try:
        result = reparar_compromisos_externos_huerfanos(supabase, contrato_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    registrar_log(
        current_user,
        "EDITAR",
        "SEGUIMIENTO",
        "seguimiento_externo_reparar_compromisos",
        str(contrato_id),
        {
            "contrato_id": contrato_id,
            "reparados": result.get("reparados"),
            "ambiguos_count": result.get("ambiguos_count"),
        },
    )
    return result


@router.post("/{contrato_id}/externos-depuracion/reemplazar")
def route_reemplazar_externo(
    contrato_id: int,
    body: ReemplazarExternoBody,
    current_user=Depends(get_current_user),
):
    """
    Sustituye al externo por el usuario registrado en todas las actas donde participó
    y traslada todos sus compromisos (cualquier estado) al mismo usuario.
    """
    require_permiso_seguimiento(current_user, "editar")
    _check_contrato(current_user, contrato_id)
    if body.usuario_id is None or int(body.usuario_id) <= 0:
        raise HTTPException(
            status_code=400,
            detail="Debe seleccionar un usuario registrado de reemplazo",
        )
    has_identity = (
        body.externo_id
        or (body.match_key or "").strip()
        or (body.match_keys or [])
        or (body.email or "").strip()
        or (body.nombre or "").strip()
    )
    if not has_identity:
        raise HTTPException(
            status_code=400,
            detail="Indique el asistente externo a reemplazar",
        )
    try:
        result = reemplazar_externo_por_usuario(
            supabase,
            contrato_id,
            usuario_id=int(body.usuario_id),
            externo_id=int(body.externo_id) if body.externo_id is not None else None,
            match_key=(body.match_key or None),
            match_keys=list(body.match_keys or []) or None,
            email=(body.email or None),
            nombre=(body.nombre or None),
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    registrar_log(
        current_user,
        "EDITAR",
        "SEGUIMIENTO",
        "seguimiento_externo_reemplazar",
        str(body.externo_id or body.match_key or ""),
        {
            "contrato_id": contrato_id,
            "usuario_id": body.usuario_id,
            "actas_count": result.get("actas_count"),
            "asistentes_actualizados": result.get("asistentes_actualizados"),
            "compromisos_actualizados": result.get("compromisos_actualizados"),
        },
    )
    return result


@router.get("/{contrato_id}/actas")
def route_list_actas(
    contrato_id: int,
    estado: Optional[str] = Query(None),
    tipo_acta: Optional[str] = Query(None),
    fecha_desde: Optional[str] = Query(None),
    fecha_hasta: Optional[str] = Query(None),
    solo_mias: bool = Query(
        False,
        description="Solo actas donde participa (también para Admin/Dev; por defecto ellos ven todas)",
    ),
    q: Optional[str] = Query(None, description="Buscador de palabras clave sobre contenido del acta"),
    current_user=Depends(get_current_user),
):
    require_permiso_seguimiento(current_user, "ver")
    _check_contrato(current_user, contrato_id)
    return list_actas(
        supabase,
        contrato_id,
        estado=estado,
        tipo_acta=tipo_acta,
        fecha_desde=fecha_desde,
        fecha_hasta=fecha_hasta,
        q=q,
        solo_mias=solo_mias,
        user_id=_uid(current_user),
        current_user=current_user,
    )


@router.get("/{contrato_id}/actas/tipos")
def route_list_tipos_acta(contrato_id: int, current_user=Depends(get_current_user)):
    """Builtins (Interna/Externa) + tipos personalizados del contrato."""
    require_permiso_seguimiento(current_user, "ver")
    _check_contrato(current_user, contrato_id)
    from seguimiento_tipo_acta import list_tipos_acta_contrato

    return {"tipos": list_tipos_acta_contrato(supabase, contrato_id)}


class TipoActaCustomBody(BaseModel):
    nombre: str = Field(..., min_length=1, max_length=80)


@router.post("/{contrato_id}/actas/tipos")
def route_upsert_tipo_acta(
    contrato_id: int,
    body: TipoActaCustomBody,
    current_user=Depends(get_current_user),
):
    """Registra un tipo personalizado (opción Otro) sin duplicados."""
    require_permiso_seguimiento(current_user, "editar")
    _check_contrato(current_user, contrato_id)
    from seguimiento_tipo_acta import list_tipos_acta_contrato, upsert_tipo_custom

    try:
        row = upsert_tipo_custom(supabase, contrato_id, body.nombre)
        return {
            "tipo": row,
            "tipos": list_tipos_acta_contrato(supabase, contrato_id),
        }
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/actas/proximo-consecutivo")
def route_proximo_consecutivo(contrato_id: int, current_user=Depends(get_current_user)):
    require_permiso_seguimiento(current_user, "ver")
    _check_contrato(current_user, contrato_id)
    return {"consecutivo": proximo_consecutivo(supabase, contrato_id)}


# ── Grabación de reuniones (cupo diario por contrato) ─────────────────────────

class GrabacionReclamarBody(BaseModel):
    segundos: int = Field(..., ge=0, le=120)


class GrabacionFinalizarBody(BaseModel):
    segundos_adicionales: int = Field(0, ge=0, le=120)
    motivo: Optional[str] = Field(None, max_length=80)


class GrabacionTranscripcionBody(BaseModel):
    texto_delta: str = Field("", max_length=8000)
    forzar_sintesis: bool = False


class GrabacionActualizarTemasBody(BaseModel):
    origen: Optional[str] = Field("manual", max_length=20)
    tema_clave_activa: Optional[str] = Field(None, max_length=40)
    temas_base: Optional[List[Dict[str, Any]]] = None


class GrabacionCheckpointTemasBody(BaseModel):
    tema_clave_activa: Optional[str] = Field(None, max_length=40)
    temas_base: Optional[List[Dict[str, Any]]] = None


@router.get("/{contrato_id}/grabacion/live-status")
def route_grabacion_live_status(contrato_id: int, current_user=Depends(get_current_user)):
    """Capacidades STT/síntesis (Azure Speech + Claude)."""
    require_permiso_seguimiento(current_user, "ver")
    _check_contrato(current_user, contrato_id)
    return grabacion_speech_status()


@router.get("/{contrato_id}/grabacion/cupo")
def route_grabacion_cupo(contrato_id: int, current_user=Depends(get_current_user)):
    """Cupo diario de grabación: 180 min/contrato (America/Bogota)."""
    require_permiso_seguimiento(current_user, "ver")
    _check_contrato(current_user, contrato_id)
    return grabacion_leer_cupo(supabase, contrato_id)


@router.post("/{contrato_id}/grabacion/sesiones")
def route_grabacion_iniciar(contrato_id: int, current_user=Depends(get_current_user)):
    """Inicia sesión de grabación si queda cupo (sin reservar minutos por adelantado)."""
    require_permiso_seguimiento(current_user, "crear")
    _check_contrato(current_user, contrato_id)
    return grabacion_iniciar_sesion(supabase, contrato_id, _uid(current_user))


@router.post("/{contrato_id}/grabacion/sesiones/{sesion_id}/reclamar")
def route_grabacion_reclamar(
    contrato_id: int,
    sesion_id: int,
    body: GrabacionReclamarBody,
    current_user=Depends(get_current_user),
):
    """Reclama segundos de cupo de forma atómica (heartbeat). Si agota, debe_cerrar=true."""
    require_permiso_seguimiento(current_user, "crear")
    _check_contrato(current_user, contrato_id)
    return grabacion_reclamar_segundos(
        supabase,
        contrato_id,
        sesion_id,
        _uid(current_user),
        body.segundos,
    )


@router.post("/{contrato_id}/grabacion/sesiones/{sesion_id}/finalizar")
def route_grabacion_finalizar(
    contrato_id: int,
    sesion_id: int,
    body: GrabacionFinalizarBody,
    current_user=Depends(get_current_user),
):
    """Cierra la sesión y opcionalmente reclama los últimos segundos pendientes."""
    require_permiso_seguimiento(current_user, "crear")
    _check_contrato(current_user, contrato_id)
    return grabacion_finalizar_sesion(
        supabase,
        contrato_id,
        sesion_id,
        _uid(current_user),
        segundos_adicionales=body.segundos_adicionales,
        motivo=body.motivo,
    )


@router.get("/{contrato_id}/grabacion/sesiones/{sesion_id}/vivo")
def route_grabacion_vivo(
    contrato_id: int,
    sesion_id: int,
    current_user=Depends(get_current_user),
):
    require_permiso_seguimiento(current_user, "ver")
    _check_contrato(current_user, contrato_id)
    return grabacion_leer_estado_vivo(
        supabase, contrato_id, sesion_id, _uid(current_user),
    )


@router.post("/{contrato_id}/grabacion/sesiones/{sesion_id}/transcripcion")
async def route_grabacion_transcripcion(
    contrato_id: int,
    sesion_id: int,
    body: GrabacionTranscripcionBody,
    current_user=Depends(get_current_user),
):
    """Ingesta texto STT (legado). Temas usan audio real vía Azure Speech + Actualizar."""
    require_permiso_seguimiento(current_user, "crear")
    _check_contrato(current_user, contrato_id)
    return await grabacion_ingest_transcript_delta(
        supabase,
        contrato_id,
        sesion_id,
        _uid(current_user),
        body.texto_delta,
        forzar_sintesis=bool(body.forzar_sintesis),
    )


@router.post("/{contrato_id}/grabacion/sesiones/{sesion_id}/chunk")
async def route_grabacion_chunk(
    contrato_id: int,
    sesion_id: int,
    current_user=Depends(get_current_user),
    archivo: UploadFile = File(...),
    forzar_sintesis: bool = Form(False),
    rms: Optional[str] = Form(None),
    samples: Optional[str] = Form(None),
):
    """Chunk de audio real → Azure Speech. No persiste audio ni sintetiza Temas."""
    require_permiso_seguimiento(current_user, "crear")
    _check_contrato(current_user, contrato_id)
    raw = await archivo.read()
    rms_cliente = None
    if rms is not None and str(rms).strip() != "":
        try:
            rms_cliente = float(rms)
        except (TypeError, ValueError):
            rms_cliente = None
    del samples  # solo diagnóstico cliente; el RMS del WAV manda en servidor
    return await grabacion_ingest_audio_chunk(
        supabase,
        contrato_id,
        sesion_id,
        _uid(current_user),
        raw,
        content_type=archivo.content_type or "audio/webm",
        forzar_sintesis=bool(forzar_sintesis),
        rms_cliente=rms_cliente,
    )


@router.post("/{contrato_id}/grabacion/sesiones/{sesion_id}/checkpoint-temas")
def route_grabacion_checkpoint_temas(
    contrato_id: int,
    sesion_id: int,
    body: Optional[GrabacionCheckpointTemasBody] = None,
    current_user=Depends(get_current_user),
):
    """Checkpoint inicial al habilitar TAB Temas: escucha audio sin generar temas aún."""
    require_permiso_seguimiento(current_user, "crear")
    _check_contrato(current_user, contrato_id)
    return grabacion_armar_checkpoint(
        supabase,
        contrato_id,
        sesion_id,
        _uid(current_user),
        temas_base=(body.temas_base if body else None),
        tema_clave_activa=(body.tema_clave_activa if body else None),
    )


@router.post("/{contrato_id}/grabacion/sesiones/{sesion_id}/actualizar-temas")
async def route_grabacion_actualizar_temas(
    contrato_id: int,
    sesion_id: int,
    body: Optional[GrabacionActualizarTemasBody] = None,
    current_user=Depends(get_current_user),
):
    """Analiza el tramo desde el checkpoint (auto ~5 min / manual / final al detener)."""
    require_permiso_seguimiento(current_user, "crear")
    _check_contrato(current_user, contrato_id)
    origen = (body.origen if body else None) or "manual"
    return await grabacion_actualizar_temas(
        supabase,
        contrato_id,
        sesion_id,
        _uid(current_user),
        origen=origen,
        tema_clave_activa=(body.tema_clave_activa if body else None),
        temas_base=(body.temas_base if body else None),
    )


@router.post("/{contrato_id}/grabacion/sesiones/{sesion_id}/reintentar-tramo")
async def route_grabacion_reintentar_tramo(
    contrato_id: int,
    sesion_id: int,
    tramo_id: Optional[int] = Query(None),
    current_user=Depends(get_current_user),
):
    """Reintenta el tramo fallido más antiguo (o uno concreto) en orden cronológico."""
    require_permiso_seguimiento(current_user, "crear")
    _check_contrato(current_user, contrato_id)
    return await grabacion_reintentar_tramo(
        supabase,
        contrato_id,
        sesion_id,
        _uid(current_user),
        tramo_id=tramo_id,
    )


@router.get("/{contrato_id}/compromisos-abiertos")
def route_compromisos_abiertos(
    contrato_id: int,
    excluir_acta_id: Optional[int] = Query(None),
    tipo_acta: Optional[str] = Query(None),
    convocado_ids: Optional[str] = Query(
        None,
        description="IDs de convocados separados por coma (filtra plan pendientes)",
    ),
    current_user=Depends(get_current_user),
):
    require_permiso_seguimiento(current_user, "ver")
    _check_contrato(current_user, contrato_id)
    incluir_plan = False
    try:
        from plan_actividades_permissions import tiene_permiso_plan_actividades

        incluir_plan = bool(
            tiene_permiso_plan_actividades(current_user, "ver", contrato_id)
        )
    except Exception:
        incluir_plan = False
    ids: list = []
    if convocado_ids:
        for part in str(convocado_ids).split(","):
            part = part.strip()
            if not part:
                continue
            try:
                ids.append(int(part))
            except (TypeError, ValueError):
                continue
    return compromisos_abiertos_contrato(
        supabase,
        contrato_id,
        excluir_acta_id=excluir_acta_id,
        tipo_acta=tipo_acta,
        incluir_plan_pendientes=incluir_plan,
        convocado_ids=ids or None,
    )


@router.post("/{contrato_id}/actas")
def route_create_acta(contrato_id: int, body: ActaCreateBody, current_user=Depends(get_current_user)):
    require_permiso_seguimiento(current_user, "crear")
    _check_contrato(current_user, contrato_id)
    try:
        row = create_acta(supabase, contrato_id, body.model_dump(), _uid(current_user))
        registrar_log(current_user, "CREAR", "SEGUIMIENTO", "seguimiento_acta", str(row["id"]), {})
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/actas/{acta_id}")
def route_get_acta(contrato_id: int, acta_id: int, current_user=Depends(get_current_user)):
    require_permiso_seguimiento(current_user, "ver")
    _check_contrato(current_user, contrato_id)
    try:
        acta = get_acta(supabase, acta_id, contrato_id, current_user=current_user)
        assert_puede_ver_acta(supabase, acta, _uid(current_user), current_user)
        acta["puede_abrir"] = True
        acta["acceso_restringido"] = False
        return acta
    except ActaAccesoDenegado as exc:
        raise _http_acta_acceso(exc) from exc
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.put("/{contrato_id}/actas/{acta_id}")
def route_update_acta(
    contrato_id: int, acta_id: int, body: ActaUpdateBody, current_user=Depends(get_current_user)
):
    require_permiso_seguimiento(current_user, "editar")
    _check_contrato(current_user, contrato_id)
    try:
        row = update_acta(
            supabase,
            contrato_id,
            acta_id,
            body.model_dump(exclude_unset=True),
            _uid(current_user),
            current_user=current_user,
        )
        registrar_log(current_user, "EDITAR", "SEGUIMIENTO", "seguimiento_acta", str(acta_id), {})
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/actas/{acta_id}/gestion-obra/recalcular")
def route_recalcular_gestion_obra(
    contrato_id: int,
    acta_id: int,
    body: Optional[GestionObraRecalcBody] = None,
    current_user=Depends(get_current_user),
):
    """Recalcula el consolidado de Gestión de obra para el rango indicado."""
    require_permiso_seguimiento(current_user, "editar")
    _check_contrato(current_user, contrato_id)
    from seguimiento_service import recalcular_gestion_obra_acta

    payload = body.model_dump(exclude_unset=True) if body is not None else {}
    try:
        row = recalcular_gestion_obra_acta(
            supabase,
            contrato_id,
            acta_id,
            fecha_desde=payload.get("fecha_desde"),
            fecha_hasta=payload.get("fecha_hasta"),
            user_id=_uid(current_user),
            current_user=current_user,
            conservar_observaciones=payload.get("conservar_observaciones", True),
        )
        registrar_log(
            current_user, "EDITAR", "SEGUIMIENTO", "seguimiento_acta_gestion_obra", str(acta_id), {},
        )
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/actas/{acta_id}/revertir")
def route_revertir_acta(contrato_id: int, acta_id: int, current_user=Depends(get_current_user)):
    """Desarrollador: desella el acta (realizada/firmada → borrador)."""
    require_permiso_seguimiento(current_user, "editar")
    _check_contrato(current_user, contrato_id)
    try:
        row = revertir_acta_a_borrador(supabase, contrato_id, acta_id, current_user)
        registrar_log(current_user, "EDITAR", "SEGUIMIENTO", "seguimiento_acta_revertir", str(acta_id), {})
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/actas/{acta_id}/ideas")
def route_add_idea(
    contrato_id: int, acta_id: int, body: IdeaTextoBody, current_user=Depends(get_current_user)
):
    require_permiso_seguimiento(current_user, "editar")
    _check_contrato(current_user, contrato_id)
    try:
        return add_idea(
            supabase, contrato_id, acta_id, body.texto,
            user_id=_uid(current_user), current_user=current_user,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.put("/{contrato_id}/ideas/{idea_id}")
def route_update_idea(
    contrato_id: int, idea_id: int, body: IdeaTextoBody, current_user=Depends(get_current_user)
):
    require_permiso_seguimiento(current_user, "editar")
    _check_contrato(current_user, contrato_id)
    try:
        return update_idea(
            supabase, contrato_id, idea_id, body.texto,
            user_id=_uid(current_user), current_user=current_user,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/actas/{acta_id}/ideas/{idea_id}/compromiso")
def route_crear_compromiso(
    contrato_id: int,
    acta_id: int,
    idea_id: int,
    body: CompromisoCreateBody,
    current_user=Depends(get_current_user),
):
    require_permiso_seguimiento(current_user, "crear")
    _check_contrato(current_user, contrato_id)
    try:
        row = crear_compromiso_desde_idea(
            supabase,
            contrato_id,
            acta_id,
            idea_id,
            body.model_dump(),
            _uid(current_user),
            current_user=current_user,
        )
        log_id = str(row.get("id") or (row.get("items") or [{}])[0].get("id") or idea_id)
        registrar_log(current_user, "CREAR", "SEGUIMIENTO", "seguimiento_compromiso", log_id, {})
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/actas/{acta_id}/compromisos")
def route_crear_compromiso_libre(
    contrato_id: int,
    acta_id: int,
    body: CompromisoCreateBody,
    current_user=Depends(get_current_user),
):
    """Compromiso puntual del acta sin ligarlo a una idea/tema completo."""
    require_permiso_seguimiento(current_user, "crear")
    _check_contrato(current_user, contrato_id)
    try:
        row = crear_compromiso_libre(
            supabase,
            contrato_id,
            acta_id,
            body.model_dump(),
            _uid(current_user),
            current_user=current_user,
        )
        log_id = str(row.get("id") or (row.get("items") or [{}])[0].get("id") or acta_id)
        registrar_log(current_user, "CREAR", "SEGUIMIENTO", "seguimiento_compromiso", log_id, {"libre": True})
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.delete("/{contrato_id}/actas/{acta_id}")
def route_eliminar_acta(contrato_id: int, acta_id: int, current_user=Depends(get_current_user)):
    require_permiso_seguimiento(current_user, "eliminar")
    _check_contrato(current_user, contrato_id)
    try:
        row = eliminar_acta(supabase, contrato_id, acta_id, current_user)
        registrar_log(current_user, "ELIMINAR", "SEGUIMIENTO", "seguimiento_acta", str(acta_id), {})
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/actas/{acta_id}/pdf")
def route_pdf_acta(
    contrato_id: int,
    acta_id: int,
    force: bool = Query(False, description="Ignorar caché Blob y regenerar el PDF"),
    current_user=Depends(get_current_user),
):
    require_permiso_seguimiento(current_user, "ver")
    _check_contrato(current_user, contrato_id)
    try:
        pdf = generar_preview_pdf_acta(
            supabase,
            contrato_id,
            acta_id,
            force=force,
            user_id=_uid(current_user),
            current_user=current_user,
        )
    except ActaAccesoDenegado as exc:
        raise _http_acta_acceso(exc) from exc
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    except Exception as exc:
        # Detalle técnico solo en logs; el usuario ve un aviso breve institucional.
        _log.exception("pdf acta %s: %s", acta_id, exc)
        raise HTTPException(
            status_code=500,
            detail="No se pudo generar el PDF del acta. Intente de nuevo o contacte a soporte.",
        ) from exc
    if not pdf:
        raise HTTPException(
            status_code=500,
            detail="No se pudo generar el PDF del acta. Intente de nuevo o contacte a soporte.",
        )
    return StreamingResponse(
        io.BytesIO(pdf),
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'inline; filename="acta_seguimiento_{acta_id}.pdf"',
            # Evita que el navegador/CDN reutilice un PDF generado con plantilla anterior.
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma": "no-cache",
        },
    )


@router.post("/{contrato_id}/actas/{acta_id}/firmar")
def route_firmar_acta(
    contrato_id: int, acta_id: int, body: FirmaBody, current_user=Depends(get_current_user)
):
    require_permiso_seguimiento(current_user, "validar")
    _check_contrato(current_user, contrato_id)
    try:
        row = registrar_firma_asistente(supabase, contrato_id, acta_id, body.asistente_id, _uid(current_user))
        registrar_log(current_user, "FIRMAR", "SEGUIMIENTO", "seguimiento_acta", str(acta_id), {})
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


# ── Bitácora de Obra ──────────────────────────────────────────────────────────

from bitacora_service import (  # noqa: E402
    adjuntar_imagen_entrada,
    auditar_integridad_eventos,
    cerrar_diarios_vencidos,
    cerrar_reporte_diario,
    crear_reporte_diario,
    crear_reporte_evento,
    desactivar_equipo,
    eliminar_entrada,
    get_diario_por_fecha,
    get_diario_por_fecha_tramo,
    get_entrada,
    leer_media_bitacora,
    list_cargos_custom,
    list_colaboradores,
    list_diarios_por_fecha,
    list_entradas,
    list_equipos,
    list_galeria,
    list_tipos_material,
    list_visitantes,
    migrar_eventos_legacy_contrato,
    plantilla_autocompletar_diario,
    plantilla_personal_contrato,
    revertir_cierre_diario,
    update_entrada,
    upsert_cargo_custom,
    upsert_colaborador,
    upsert_equipo,
    upsert_tipo_material,
    upsert_visitante,
)
from bitacora_pdf import generar_pdf_bitacora_dia  # noqa: E402
from bitacora_export_rango import exportar_bitacora_rango  # noqa: E402
from bitacora_horas_extra_export import (  # noqa: E402
    exportar_informe_horas_extra,
    opciones_informe_horas_extra,
)
from bitacora_informe_presencia import (  # noqa: E402
    exportar_informe_presencia,
    opciones_informe_presencia,
)
from bitacora_permissions import require_permiso_bitacora  # noqa: E402


class BitacoraDiarioBody(BaseModel):
    fecha: Optional[str] = None
    tramo: Optional[str] = None
    hora_inicio_labores: Optional[str] = None
    clima_codigo: Optional[int] = None
    clima_temp_c: Optional[float] = None
    clima_descripcion: Optional[str] = None
    clima_editado_manual: Optional[bool] = False
    personal: Optional[List[Dict[str, Any]]] = None
    personal_manual: Optional[List[Dict[str, Any]]] = None
    asistencia_colaboradores: Optional[List[Dict[str, Any]]] = None
    novedades_personal: Optional[List[Dict[str, Any]]] = None
    equipos_uso: Optional[List[Dict[str, Any]]] = None
    materiales: Optional[List[Dict[str, Any]]] = None
    cuerpo_html: Optional[str] = None
    eventos: Optional[List[Dict[str, Any]]] = None


class BitacoraEventoBody(BaseModel):
    fecha: Optional[str] = None
    evento_tipo: str = Field(..., min_length=1)
    evento_detalle: Optional[Dict[str, Any]] = None
    dirigido_a: Optional[str] = None
    cuerpo_html: Optional[str] = None
    imagenes: Optional[List[Dict[str, Any]]] = None


class BitacoraUpdateBody(BaseModel):
    tramo: Optional[str] = None
    hora_inicio_labores: Optional[str] = None
    clima_codigo: Optional[int] = None
    clima_temp_c: Optional[float] = None
    clima_descripcion: Optional[str] = None
    clima_editado_manual: Optional[bool] = None
    personal: Optional[List[Dict[str, Any]]] = None
    personal_manual: Optional[List[Dict[str, Any]]] = None
    asistencia_colaboradores: Optional[List[Dict[str, Any]]] = None
    novedades_personal: Optional[List[Dict[str, Any]]] = None
    equipos_uso: Optional[List[Dict[str, Any]]] = None
    materiales: Optional[List[Dict[str, Any]]] = None
    cuerpo_html: Optional[str] = None
    eventos: Optional[List[Dict[str, Any]]] = None
    evento_tipo: Optional[str] = None
    evento_detalle: Optional[Dict[str, Any]] = None
    dirigido_a: Optional[str] = None
    imagenes: Optional[List[Dict[str, Any]]] = None


class BitacoraEquipoBody(BaseModel):
    nombre: str = Field(..., min_length=1)
    tipo: Optional[str] = "equipo"


class BitacoraCargoBody(BaseModel):
    nombre: str = Field(..., min_length=1)


class BitacoraTipoMaterialBody(BaseModel):
    nombre: str = Field(..., min_length=1)


class BitacoraVisitanteBody(BaseModel):
    nombre: str = Field(..., min_length=1)
    cargo: Optional[str] = None


class BitacoraColaboradorBody(BaseModel):
    nombre: str = Field(..., min_length=1)
    documento_tipo: Optional[str] = "CC"
    documento_numero: Optional[str] = None
    cargo: Optional[str] = None
    subcontratista_id: Optional[int] = None
    subcontratista_nombre: Optional[str] = None
    fecha_ingreso: Optional[str] = None
    fecha_retiro: Optional[str] = None


class BitacoraImagenBody(BaseModel):
    nombre: Optional[str] = "foto.png"
    data_base64: str = Field(..., min_length=1)
    mime_type: Optional[str] = "image/png"
    origen: Optional[str] = "archivo"
    pie: Optional[str] = None


@router.get("/{contrato_id}/bitacora")
def route_list_bitacora(
    contrato_id: int,
    fecha_desde: Optional[str] = Query(None),
    fecha_hasta: Optional[str] = Query(None),
    tipo: Optional[str] = Query(None),
    q: Optional[str] = Query(None),
    para_calendario: bool = Query(
        False,
        description="Respuesta ligera para el calendario (sin usos/media)",
    ),
    current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "ver", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        return list_entradas(
            supabase,
            contrato_id,
            fecha_desde=fecha_desde,
            fecha_hasta=fecha_hasta,
            tipo=tipo,
            q=q,
            para_calendario=para_calendario,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/bitacora/diario")
def route_get_diario_fecha(
    contrato_id: int,
    fecha: str = Query(..., min_length=8),
    tramo: Optional[str] = Query(None, description="Tramo concreto; si se omite, lista todos"),
    current_user=Depends(get_current_user),
):
    """
    Sin `tramo`: { fecha, diarios: [...] } — listado para el selector del día.
    Con `tramo`: un diario o {} si no existe.
    """
    require_permiso_bitacora(current_user, "ver", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        if tramo is not None and str(tramo).strip() != "":
            row = get_diario_por_fecha_tramo(supabase, contrato_id, fecha, tramo)
            return row or {}
        items = list_diarios_por_fecha(supabase, contrato_id, fecha)
        return {"fecha": str(fecha)[:10], "diarios": items}
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/bitacora/plantilla-autocompletar")
def route_plantilla_autocompletar(
    contrato_id: int,
    tramo: Optional[str] = Query(None),
    antes_de: Optional[str] = Query(
        None,
        description="Fecha YYYY-MM-DD del reporte en edición; se toma el último diario diligenciado anterior.",
    ),
    current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "crear", contrato_id)
    _check_contrato(current_user, contrato_id)
    data = plantilla_autocompletar_diario(
        supabase, contrato_id, tramo=tramo, antes_de=antes_de,
    )
    return data or {}


@router.get("/{contrato_id}/bitacora/integridad-eventos")
def route_bitacora_integridad_eventos(
    contrato_id: int,
    current_user=Depends(get_current_user),
):
    """
    Auditoría de integridad/visibilidad de eventos (independientes vs embebidos).
    Solo lectura. Útil para confirmar que no hubo pérdida de datos tras la unificación.
    """
    require_permiso_bitacora(current_user, "ver", contrato_id)
    _check_contrato(current_user, contrato_id)
    return auditar_integridad_eventos(supabase, contrato_id)


@router.post("/{contrato_id}/bitacora/migrar-eventos-legacy")
def route_bitacora_migrar_eventos_legacy(
    contrato_id: int,
    current_user=Depends(get_current_user),
):
    """Ejecuta migración idempotente de eventos independientes → bloques del diario."""
    require_permiso_bitacora(current_user, "editar", contrato_id)
    _check_contrato(current_user, contrato_id)
    from bitacora_service import es_desarrollador_bitacora
    if not es_desarrollador_bitacora(current_user):
        raise HTTPException(status_code=403, detail="Solo Desarrollador puede forzar la migración")
    n = migrar_eventos_legacy_contrato(supabase, contrato_id)
    audit = auditar_integridad_eventos(supabase, contrato_id)
    return {"migrados": n, "integridad": audit}


@router.get("/{contrato_id}/bitacora/export/pdf")
def route_bitacora_export_pdf(
    contrato_id: int,
    fecha: str = Query(..., min_length=8, description="YYYY-MM-DD"),
    tramo: Optional[str] = Query(None),
    entrada_id: Optional[int] = Query(None),
    current_user=Depends(get_current_user),
):
    """PDF de un Reporte Diario (un tramo / una fecha)."""
    require_permiso_bitacora(current_user, "exportar", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        pdf = generar_pdf_bitacora_dia(
            supabase, contrato_id, fecha, tramo=tramo, entrada_id=entrada_id,
        )
        suffix = f"_{tramo}" if tramo else (f"_id{entrada_id}" if entrada_id else "")
        fname = f"bitacora_{contrato_id}_{str(fecha)[:10]}{suffix}.pdf"
        return Response(
            content=pdf,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{fname}"',
                "Cache-Control": "no-store",
            },
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    except Exception as exc:
        logging.getLogger("claracore.bitacora").exception("export pdf bitácora: %s", exc)
        raise HTTPException(status_code=500, detail="No se pudo generar el PDF de bitácora") from exc


@router.get("/{contrato_id}/bitacora/preoperacional/config")
def route_bitacora_preoperacional_config(
    contrato_id: int,
    equipo_nombre: str = Query(""),
    tipo: str = Query(""),
    current_user=Depends(get_current_user),
):
    """Checklist/umbrales del preoperacional (config editable, no hardcode en FE)."""
    require_permiso_bitacora(current_user, "ver", contrato_id)
    _check_contrato(current_user, contrato_id)
    from bitacora_preoperacional_config import get_config
    return get_config(
        contrato_id=contrato_id,
        equipo_nombre=equipo_nombre,
        tipo=tipo,
    )


class BitacoraPreoperacionalPdfBody(BaseModel):
    fecha: str
    uso: Dict[str, Any]
    preoperacional: Optional[Dict[str, Any]] = None


@router.post("/{contrato_id}/bitacora/preoperacional/pdf")
def route_bitacora_preoperacional_pdf(
    contrato_id: int,
    body: BitacoraPreoperacionalPdfBody,
    current_user=Depends(get_current_user),
):
    """PDF del preoperacional de un equipo/día."""
    require_permiso_bitacora(current_user, "exportar", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        from bitacora_pdf import contrato_meta_bitacora
        from bitacora_preoperacional_pdf import generar_pdf_preoperacional
        contrato = contrato_meta_bitacora(supabase, contrato_id) or {"id": contrato_id}
        if isinstance(contrato, dict):
            contrato = {**contrato, "id": contrato_id}
        pdf = generar_pdf_preoperacional(
            contrato=contrato,
            fecha=str(body.fecha or "")[:10],
            uso=body.uso or {},
            preoperacional=body.preoperacional,
        )
        eq = str((body.uso or {}).get("equipo_nombre") or "equipo").strip().replace(" ", "_")[:40]
        fname = f"preoperacional_{contrato_id}_{str(body.fecha)[:10]}_{eq}.pdf"
        return Response(
            content=pdf,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{fname}"',
                "Cache-Control": "no-store",
            },
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    except Exception as exc:
        logging.getLogger("claracore.bitacora").exception("preoperacional pdf: %s", exc)
        raise HTTPException(status_code=500, detail="No se pudo generar el PDF del preoperacional") from exc


@router.get("/{contrato_id}/bitacora/export/rango")
def route_bitacora_export_rango(
    contrato_id: int,
    fecha_desde: str = Query(..., min_length=8, description="YYYY-MM-DD"),
    fecha_hasta: str = Query(..., min_length=8, description="YYYY-MM-DD"),
    formato: str = Query("pdf", description="pdf | docx | md"),
    current_user=Depends(get_current_user),
):
    """Exportación consolidada de Bitácora por rango (PDF, Word o Markdown)."""
    require_permiso_bitacora(current_user, "exportar", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        data, media_type, fname = exportar_bitacora_rango(
            supabase,
            contrato_id,
            fecha_desde,
            fecha_hasta,
            formato=formato,
        )
        return Response(
            content=data,
            media_type=media_type,
            headers={
                "Content-Disposition": f'attachment; filename="{fname}"',
                "Cache-Control": "no-store",
            },
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    except Exception as exc:
        logging.getLogger("claracore.bitacora").exception(
            "export rango bitácora: %s", exc,
        )
        raise HTTPException(
            status_code=500,
            detail="No se pudo generar la exportación consolidada de bitácora",
        ) from exc


@router.get("/{contrato_id}/bitacora/export/horas-extra/opciones")
def route_bitacora_horas_extra_opciones(
    contrato_id: int,
    fecha_desde: str = Query(..., min_length=8, description="YYYY-MM-DD"),
    fecha_hasta: str = Query(..., min_length=8, description="YYYY-MM-DD"),
    empresa: Optional[str] = Query(None, description="Clave/nombre empresa → filas preview"),
    current_user=Depends(get_current_user),
):
    """Empresas + usuarios; con empresa, también la grilla de horas extras."""
    require_permiso_bitacora(current_user, "exportar", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        return opciones_informe_horas_extra(
            supabase,
            contrato_id,
            fecha_desde=fecha_desde,
            fecha_hasta=fecha_hasta,
            empresa_key=empresa,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/bitacora/export/horas-extra")
def route_bitacora_export_horas_extra(
    contrato_id: int,
    fecha_desde: str = Query(..., min_length=8, description="YYYY-MM-DD"),
    fecha_hasta: str = Query(..., min_length=8, description="YYYY-MM-DD"),
    empresa: str = Query(..., min_length=1, description="Clave o nombre de empresa"),
    formato: str = Query("pdf", description="pdf | xlsx"),
    responsable_id: Optional[int] = Query(None),
    elaborador_id: Optional[int] = Query(None),
    aprobador_id: Optional[int] = Query(None),
    current_user=Depends(get_current_user),
):
    """Informe de horas extras del personal (PDF / Excel)."""
    require_permiso_bitacora(current_user, "exportar", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        data, media_type, fname = exportar_informe_horas_extra(
            supabase,
            contrato_id,
            fecha_desde=fecha_desde,
            fecha_hasta=fecha_hasta,
            empresa_key=empresa,
            formato=formato,
            responsable_id=responsable_id,
            elaborador_id=elaborador_id,
            aprobador_id=aprobador_id,
        )
        return Response(
            content=data,
            media_type=media_type,
            headers={
                "Content-Disposition": f'attachment; filename="{fname}"',
                "Cache-Control": "no-store",
            },
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    except Exception as exc:
        logging.getLogger("claracore.bitacora").exception(
            "export horas extra bitácora: %s", exc,
        )
        raise HTTPException(
            status_code=500,
            detail="No se pudo generar el informe de horas extras",
        ) from exc


@router.get("/{contrato_id}/bitacora/export/presencia/opciones")
def route_bitacora_presencia_opciones(
    contrato_id: int,
    tipo: str = Query(..., description="personal | maquinaria"),
    fecha_desde: str = Query(..., min_length=8, description="YYYY-MM-DD"),
    fecha_hasta: str = Query(..., min_length=8, description="YYYY-MM-DD"),
    empresa: Optional[str] = Query(None, description="Clave/nombre empresa → filas preview"),
    current_user=Depends(get_current_user),
):
    """Empresas + grilla preview (asistencia personal o maquinaria)."""
    require_permiso_bitacora(current_user, "exportar", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        return opciones_informe_presencia(
            supabase,
            contrato_id,
            tipo=tipo,
            fecha_desde=fecha_desde,
            fecha_hasta=fecha_hasta,
            empresa_key=empresa,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/bitacora/export/presencia")
def route_bitacora_export_presencia(
    contrato_id: int,
    tipo: str = Query(..., description="personal | maquinaria"),
    fecha_desde: str = Query(..., min_length=8, description="YYYY-MM-DD"),
    fecha_hasta: str = Query(..., min_length=8, description="YYYY-MM-DD"),
    empresa: str = Query(..., min_length=1, description="Clave o nombre de empresa"),
    formato: str = Query("pdf", description="pdf | xlsx"),
    current_user=Depends(get_current_user),
):
    """Informe consolidado de asistencia de personal o presencia de maquinaria (PDF / Excel)."""
    require_permiso_bitacora(current_user, "exportar", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        data, media_type, fname = exportar_informe_presencia(
            supabase,
            contrato_id,
            tipo=tipo,
            fecha_desde=fecha_desde,
            fecha_hasta=fecha_hasta,
            empresa_key=empresa,
            formato=formato,
        )
        return Response(
            content=data,
            media_type=media_type,
            headers={
                "Content-Disposition": f'attachment; filename="{fname}"',
                "Cache-Control": "no-store",
            },
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    except Exception as exc:
        logging.getLogger("claracore.bitacora").exception(
            "export presencia bitácora: %s", exc,
        )
        raise HTTPException(
            status_code=500,
            detail="No se pudo generar el informe de presencia",
        ) from exc


@router.get("/{contrato_id}/bitacora/equipos")
def route_list_bitacora_equipos(
    contrato_id: int,
    q: Optional[str] = Query(None),
    current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "ver", contrato_id)
    _check_contrato(current_user, contrato_id)
    return list_equipos(supabase, contrato_id, q or "")


@router.get("/{contrato_id}/bitacora/cargos")
def route_list_bitacora_cargos(contrato_id: int, current_user=Depends(get_current_user)):
    require_permiso_bitacora(current_user, "ver", contrato_id)
    _check_contrato(current_user, contrato_id)
    return {
        "plantilla": plantilla_personal_contrato(supabase, contrato_id),
        "custom": list_cargos_custom(supabase, contrato_id),
    }


@router.post("/{contrato_id}/bitacora/cargos")
def route_upsert_bitacora_cargo(
    contrato_id: int,
    body: BitacoraCargoBody,
    current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "crear", contrato_id)
    _check_contrato(current_user, contrato_id)
    row = upsert_cargo_custom(
        supabase, contrato_id, body.nombre, user_id=_uid(current_user),
    )
    return row or {"ok": False, "detail": "Cargo no registrado (vacío o ya en plantilla)"}


@router.get("/{contrato_id}/bitacora/tipos-material")
def route_list_bitacora_tipos_material(
    contrato_id: int,
    q: Optional[str] = Query(None),
    current_user=Depends(get_current_user),
):
    """Catálogo propio de Bitácora (no Almacén / insumos)."""
    require_permiso_bitacora(current_user, "ver", contrato_id)
    _check_contrato(current_user, contrato_id)
    return list_tipos_material(
        supabase,
        contrato_id,
        q or "",
        user_id=_uid(current_user),
    )


@router.post("/{contrato_id}/bitacora/tipos-material")
def route_upsert_bitacora_tipo_material(
    contrato_id: int,
    body: BitacoraTipoMaterialBody,
    current_user=Depends(get_current_user),
):
    """Registra tipo en catálogo Bitácora. Permite crear o editar (flujo del Diario)."""
    from bitacora_permissions import tiene_permiso_bitacora

    if not (
        tiene_permiso_bitacora(current_user, "crear", contrato_id)
        or tiene_permiso_bitacora(current_user, "editar", contrato_id)
    ):
        require_permiso_bitacora(current_user, "crear", contrato_id)
    _check_contrato(current_user, contrato_id)
    row = upsert_tipo_material(
        supabase, contrato_id, body.nombre, user_id=_uid(current_user),
    )
    if row:
        return row
    nombre = str(body.nombre or "").strip()
    if not nombre:
        return {"ok": False, "detail": "Tipo de material no registrado (vacío)"}
    return {
        "ok": False,
        "detail": (
            "No se pudo guardar el tipo de material en el catálogo de Bitácora. "
            "Verifique que la migración seguimiento_bitacora_tipo_material esté aplicada."
        ),
    }


@router.get("/{contrato_id}/bitacora/visitantes")
def route_list_bitacora_visitantes(
    contrato_id: int,
    q: Optional[str] = Query(None),
    current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "ver", contrato_id)
    _check_contrato(current_user, contrato_id)
    return list_visitantes(supabase, contrato_id, q or "")


@router.post("/{contrato_id}/bitacora/visitantes")
def route_upsert_bitacora_visitante(
    contrato_id: int,
    body: BitacoraVisitanteBody,
    current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "crear", contrato_id)
    _check_contrato(current_user, contrato_id)
    row = upsert_visitante(
        supabase,
        contrato_id,
        body.nombre,
        cargo=body.cargo or "",
        user_id=_uid(current_user),
    )
    return row or {"ok": False, "detail": "Visitante no registrado (nombre vacío)"}


@router.get("/{contrato_id}/bitacora/colaboradores")
def route_list_bitacora_colaboradores(
    contrato_id: int,
    q: Optional[str] = Query(None),
    current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "ver", contrato_id)
    _check_contrato(current_user, contrato_id)
    return list_colaboradores(supabase, contrato_id, q or "")


@router.get("/{contrato_id}/bitacora/rrhh-trabajadores")
def route_list_bitacora_rrhh_trabajadores(
    contrato_id: int,
    q: Optional[str] = Query(None),
    current_user=Depends(get_current_user),
):
    """Catálogo RRHH para autocompletado de Personal en obra (permiso Bitácora)."""
    from bitacora_service import catalogo_rrhh_para_bitacora

    require_permiso_bitacora(current_user, "ver", contrato_id)
    _check_contrato(current_user, contrato_id)
    return catalogo_rrhh_para_bitacora(supabase, contrato_id, q or "")


@router.get("/{contrato_id}/bitacora/rrhh-cargos")
def route_list_bitacora_rrhh_cargos(
    contrato_id: int,
    current_user=Depends(get_current_user),
):
    """Catálogo completo de cargos RRHH para el resumen por cargo (permiso Bitácora)."""
    from bitacora_service import list_rrhh_cargos_para_bitacora

    require_permiso_bitacora(current_user, "ver", contrato_id)
    _check_contrato(current_user, contrato_id)
    return {"items": list_rrhh_cargos_para_bitacora(supabase, contrato_id)}


@router.get("/{contrato_id}/bitacora/asistencia-rrhh-policy")
def route_bitacora_asistencia_rrhh_policy(
    contrato_id: int,
    current_user=Depends(get_current_user),
):
    """Estado del gate Bitácora↔RRHH (corte, exento ID 3, toggle)."""
    from bitacora_service import get_asistencia_rrhh_policy

    require_permiso_bitacora(current_user, "ver", contrato_id)
    _check_contrato(current_user, contrato_id)
    return get_asistencia_rrhh_policy(supabase, contrato_id)


class BitacoraAsistenciaRrhhActivaBody(BaseModel):
    activa: bool = False


@router.put("/{contrato_id}/bitacora/asistencia-rrhh-activa")
def route_bitacora_asistencia_rrhh_activa(
    contrato_id: int,
    body: BitacoraAsistenciaRrhhActivaBody,
    current_user=Depends(get_current_user),
):
    """
    Activa/desactiva el gate RRHH en el contrato exento (ID 3).
    Solo Desarrollador. En otros contratos no aplica.
    """
    from bitacora_asistencia_rrhh_policy import (
        BITACORA_ASISTENCIA_RRHH_EXENTO_CONTRATO_ID,
        es_contrato_exento_asistencia_rrhh,
    )
    from bitacora_permissions import _es_desarrollador_seguro
    from bitacora_service import get_asistencia_rrhh_policy, set_asistencia_rrhh_activa

    if not _es_desarrollador_seguro(current_user):
        raise HTTPException(
            status_code=403,
            detail="Solo el cargo Desarrollador puede activar o desactivar esta opción.",
        )
    _check_contrato(current_user, contrato_id)
    if not es_contrato_exento_asistencia_rrhh(contrato_id):
        raise HTTPException(
            status_code=400,
            detail=(
                f"Solo el contrato ID {BITACORA_ASISTENCIA_RRHH_EXENTO_CONTRATO_ID} "
                "admite activación manual del gate Bitácora↔RRHH."
            ),
        )
    try:
        set_asistencia_rrhh_activa(
            supabase,
            contrato_id,
            bool(body.activa),
            current_user=current_user,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    estado = "encendido" if body.activa else "apagado"
    try:
        from rrhh_timezone import format_fecha_hora_colombia, now_iso_bogota

        registrar_log(
            current_user,
            "ACTUALIZAR",
            "BITACORA",
            "contratos",
            str(contrato_id),
            {
                "accion": f"interruptor_bitacora_rrhh_{estado}",
                "activa": bool(body.activa),
                "hora_colombia": format_fecha_hora_colombia(
                    now_iso_bogota(), with_seconds=True,
                ),
            },
        )
    except Exception:
        pass
    return get_asistencia_rrhh_policy(supabase, contrato_id)



@router.post("/{contrato_id}/bitacora/colaboradores")
def route_upsert_bitacora_colaborador(
    contrato_id: int,
    body: BitacoraColaboradorBody,
    current_user=Depends(get_current_user),
):
    from bitacora_permissions import tiene_permiso_bitacora

    if not (
        tiene_permiso_bitacora(current_user, "crear", contrato_id)
        or tiene_permiso_bitacora(current_user, "editar", contrato_id)
    ):
        require_permiso_bitacora(current_user, "crear", contrato_id)
    _check_contrato(current_user, contrato_id)
    row = upsert_colaborador(
        supabase,
        contrato_id,
        body.nombre,
        documento_tipo=body.documento_tipo or "CC",
        documento_numero=body.documento_numero or "",
        cargo=body.cargo or "",
        subcontratista_id=body.subcontratista_id,
        subcontratista_nombre=body.subcontratista_nombre or "",
        fecha_ingreso=body.fecha_ingreso,
        fecha_retiro=body.fecha_retiro,
        user_id=_uid(current_user),
    )
    return row or {"ok": False, "detail": "Colaborador no registrado (nombre vacío)"}


@router.post("/{contrato_id}/bitacora/equipos")
def route_upsert_bitacora_equipo(
    contrato_id: int,
    body: BitacoraEquipoBody,
    current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "crear", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        return upsert_equipo(
            supabase,
            contrato_id,
            body.nombre,
            tipo=body.tipo or "equipo",
            user_id=_uid(current_user),
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.delete("/{contrato_id}/bitacora/equipos/{equipo_id}")
def route_delete_bitacora_equipo(
    contrato_id: int,
    equipo_id: int,
    current_user=Depends(get_current_user),
):
    """Soft-delete del catálogo de Maquinaria (solo Desarrollador)."""
    from bitacora_service import es_desarrollador_bitacora
    if not es_desarrollador_bitacora(current_user):
        raise HTTPException(
            status_code=403,
            detail="Solo el cargo Desarrollador puede eliminar del catálogo de Maquinaria",
        )
    require_permiso_bitacora(current_user, "editar", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        return desactivar_equipo(supabase, contrato_id, equipo_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/bitacora/galeria")
def route_bitacora_galeria(
    contrato_id: int,
    q: Optional[str] = Query(None),
    current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "ver", contrato_id)
    _check_contrato(current_user, contrato_id)
    return list_galeria(supabase, contrato_id, q or "")


@router.get("/{contrato_id}/bitacora/media")
def route_bitacora_media(
    contrato_id: int,
    path: str = Query(..., min_length=8, description="blob_path privado de bitácora"),
    current_user=Depends(get_current_user),
):
    """Sirve un adjunto de bitácora bajo demanda (auth Bearer). Evita embeber data_uri en list/save."""
    require_permiso_bitacora(current_user, "ver", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        data, mime = leer_media_bitacora(contrato_id, path)
        return Response(
            content=data,
            media_type=mime,
            headers={"Cache-Control": "private, max-age=300"},
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/bitacora/diario")
def route_crear_diario(
    contrato_id: int,
    body: BitacoraDiarioBody,
    current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "crear", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        row = crear_reporte_diario(
            supabase,
            contrato_id,
            body.model_dump(exclude_unset=True),
            _uid(current_user),
            current_user=current_user,
        )
        registrar_log(
            current_user, "CREAR", "BITACORA", "seguimiento_bitacora_entrada",
            str(row.get("id")), {
                "tipo": "diario",
                "fecha": row.get("fecha"),
                "tramo": row.get("tramo"),
            },
        )
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/bitacora/evento")
def route_crear_evento(
    contrato_id: int,
    body: BitacoraEventoBody,
    current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "crear", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        row = crear_reporte_evento(
            supabase,
            contrato_id,
            body.model_dump(exclude_unset=True),
            _uid(current_user),
            current_user=current_user,
        )
        registrar_log(
            current_user, "CREAR", "BITACORA", "seguimiento_bitacora_entrada",
            str(row.get("id")), {"tipo": "evento", "evento_tipo": row.get("evento_tipo")},
        )
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


def _require_desarrollador_carga_horarios(current_user) -> None:
    from bitacora_carga_horarios import MSG_SOLO_DESARROLLADOR, require_desarrollador_carga

    try:
        require_desarrollador_carga(current_user)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc) or MSG_SOLO_DESARROLLADOR) from exc


class BitacoraCargaHorariosBody(BaseModel):
    empresa_key: str = ""
    empresa_nombre: Optional[str] = None
    fecha_desde: str
    fecha_hasta: str
    celdas: List[dict] = Field(default_factory=list)
    confirmar_conflictos: bool = False


@router.get("/{contrato_id}/bitacora/carga-masiva-horarios/opciones")
def route_carga_horarios_opciones(
    contrato_id: int, current_user=Depends(get_current_user),
):
    _require_desarrollador_carga_horarios(current_user)
    _check_contrato(current_user, contrato_id)
    from bitacora_carga_horarios import opciones_carga

    try:
        return opciones_carga(supabase, contrato_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/bitacora/carga-masiva-horarios/matriz")
def route_carga_horarios_matriz(
    contrato_id: int,
    empresa: str = Query(..., min_length=1),
    fecha_desde: str = Query(..., min_length=8),
    fecha_hasta: str = Query(..., min_length=8),
    current_user=Depends(get_current_user),
):
    _require_desarrollador_carga_horarios(current_user)
    _check_contrato(current_user, contrato_id)
    from bitacora_carga_horarios import matriz_periodo

    try:
        return matriz_periodo(
            supabase,
            contrato_id,
            empresa_key=empresa,
            fecha_desde=fecha_desde,
            fecha_hasta=fecha_hasta,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/bitacora/carga-masiva-horarios/preview")
def route_carga_horarios_preview(
    contrato_id: int,
    body: BitacoraCargaHorariosBody,
    current_user=Depends(get_current_user),
):
    _require_desarrollador_carga_horarios(current_user)
    _check_contrato(current_user, contrato_id)
    from bitacora_carga_horarios import preview_carga

    try:
        return preview_carga(supabase, contrato_id, body.model_dump())
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/bitacora/carga-masiva-horarios/aplicar")
def route_carga_horarios_aplicar(
    contrato_id: int,
    body: BitacoraCargaHorariosBody,
    current_user=Depends(get_current_user),
):
    """Aplica la carga y emite avance en NDJSON (respaldo → escritura por día → listo)."""
    _require_desarrollador_carga_horarios(current_user)
    _check_contrato(current_user, contrato_id)
    from bitacora_carga_horarios import iter_aplicar_carga, preview_carga

    payload = body.model_dump()
    try:
        prev = preview_carga(supabase, contrato_id, payload)
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    if not prev.get("puede_aplicar"):
        if prev.get("errores"):
            raise HTTPException(status_code=400, detail=prev["errores"][0])
        if prev.get("pendientes"):
            raise HTTPException(
                status_code=400,
                detail="Hay celdas con tiempo extra sin justificación o sin tramo. Complételas antes de aplicar.",
            )
        if prev.get("conflictos") and not payload.get("confirmar_conflictos"):
            raise HTTPException(
                status_code=400,
                detail="Hay colaboradores con novedad en días de la carga. Confirme el conflicto para sobrescribir esas celdas.",
            )
        raise HTTPException(status_code=400, detail="No hay cambios para aplicar.")

    uid = _uid(current_user)

    def _stream():
        import json as _json

        try:
            for ev in iter_aplicar_carga(
                supabase, contrato_id, payload, uid, current_user=current_user,
            ):
                yield _json.dumps(ev, ensure_ascii=False) + "\n"
        except ValueError as exc:
            yield _json.dumps({"fase": "error", "detail": str(exc)}, ensure_ascii=False) + "\n"
        except Exception as exc:
            logging.getLogger("claracore.bitacora").exception("carga masiva horarios: %s", exc)
            yield _json.dumps(
                {"fase": "error", "detail": "No se pudo aplicar la carga de horarios"},
                ensure_ascii=False,
            ) + "\n"

    return StreamingResponse(_stream(), media_type="application/x-ndjson")


@router.post("/{contrato_id}/bitacora/carga-masiva-horarios/deshacer")
def route_carga_horarios_deshacer(
    contrato_id: int,
    current_user=Depends(get_current_user),
):
    _require_desarrollador_carga_horarios(current_user)
    _check_contrato(current_user, contrato_id)
    from bitacora_carga_horarios import deshacer_ultima_carga

    try:
        return deshacer_ultima_carga(
            supabase, contrato_id, _uid(current_user), current_user=current_user,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/bitacora/{entrada_id}")
def route_get_bitacora_entrada(
    contrato_id: int, entrada_id: int, current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "ver", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        return get_entrada(supabase, contrato_id, entrada_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.put("/{contrato_id}/bitacora/{entrada_id}")
def route_update_bitacora(
    contrato_id: int,
    entrada_id: int,
    body: BitacoraUpdateBody,
    current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "editar", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        row = update_entrada(
            supabase,
            contrato_id,
            entrada_id,
            body.model_dump(exclude_unset=True),
            _uid(current_user),
            current_user=current_user,
        )
        registrar_log(
            current_user, "EDITAR", "BITACORA", "seguimiento_bitacora_entrada",
            str(entrada_id), {},
        )
        return row
    except ValueError as exc:
        # El detalle viaja en el 400: imprescindible para diagnosticar en Network.
        import logging
        logging.getLogger("claracore.bitacora").warning(
            "PUT bitacora 400 contrato=%s entrada=%s: %s",
            contrato_id, entrada_id, exc,
        )
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/bitacora/{entrada_id}/cerrar")
def route_cerrar_diario(
    contrato_id: int, entrada_id: int, current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "editar", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        row = cerrar_reporte_diario(
            supabase, contrato_id, entrada_id, _uid(current_user), current_user=current_user,
        )
        registrar_log(
            current_user, "CERRAR", "BITACORA", "seguimiento_bitacora_entrada",
            str(entrada_id), {"motivo": "manual"},
        )
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/bitacora/{entrada_id}/revertir")
def route_revertir_diario(
    contrato_id: int, entrada_id: int, current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "editar", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        row = revertir_cierre_diario(
            supabase, contrato_id, entrada_id, _uid(current_user), current_user=current_user,
        )
        registrar_log(
            current_user, "REVERTIR", "BITACORA", "seguimiento_bitacora_entrada",
            str(entrada_id), {},
        )
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.delete("/{contrato_id}/bitacora/{entrada_id}")
def route_eliminar_bitacora(
    contrato_id: int, entrada_id: int, current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "eliminar", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        prev = get_entrada(supabase, contrato_id, entrada_id)
        eliminar_entrada(supabase, contrato_id, entrada_id, current_user=current_user)

        def _n_items(key):
            val = prev.get(key) if isinstance(prev, dict) else None
            return len(val) if isinstance(val, list) else 0

        n_fotos = _n_items("imagenes")
        for bloc in (prev.get("materiales") or []) if isinstance(prev, dict) else []:
            if isinstance(bloc, dict):
                n_fotos += len(bloc.get("adjuntos") or [])
        for uso in (prev.get("equipos_uso") or []) if isinstance(prev, dict) else []:
            if isinstance(uso, dict):
                n_fotos += len(uso.get("preoperacionales") or [])
        registrar_log(
            current_user, "ELIMINAR", "BITACORA", "seguimiento_bitacora_entrada",
            str(entrada_id), {
                "fecha": str(prev.get("fecha") or "")[:10] if isinstance(prev, dict) else "",
                "contrato_id": int(contrato_id),
                "resumen": {
                    "personal": _n_items("asistencia_colaboradores"),
                    "maquinaria": _n_items("equipos_uso"),
                    "materiales": _n_items("materiales"),
                    "fotos": n_fotos,
                },
            },
        )
        return {"ok": True}
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/bitacora/{entrada_id}/imagen")
def route_bitacora_imagen(
    contrato_id: int,
    entrada_id: int,
    body: BitacoraImagenBody,
    current_user=Depends(get_current_user),
):
    require_permiso_bitacora(current_user, "editar", contrato_id)
    _check_contrato(current_user, contrato_id)
    try:
        return adjuntar_imagen_entrada(
            supabase,
            contrato_id,
            entrada_id,
            _uid(current_user),
            body.nombre or "foto.png",
            body.data_base64,
            body.mime_type or "image/png",
            origen=body.origen or "archivo",
            pie=body.pie,
            current_user=current_user,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/internal/cron/bitacora-autocierre")
def route_cron_bitacora_autocierre(
    x_cron_secret: Optional[str] = Header(None, alias="X-Cron-Secret"),
    contrato_id: Optional[int] = Query(None),
):
    if not _cron_secret_ok(x_cron_secret):
        raise HTTPException(status_code=403, detail="Cron secret inválido")
    return cerrar_diarios_vencidos(supabase, contrato_id)
