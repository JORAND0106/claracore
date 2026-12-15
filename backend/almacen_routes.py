"""
Rutas HTTP — módulo Almacén de Obra (Fase 1).
Prefijo: /almacen
"""
from __future__ import annotations

import io
import logging
from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from almacen_export import build_inventario_xlsx
from almacen_inventario_arbol import list_inventario_arbol
from almacen_inventario_graficos import get_inventario_graficos
from almacen_insumos_service import (
    create_insumo,
    create_proveedor,
    get_presupuesto_context,
    list_listado_capitulos,
    list_listado_items_capitulo,
    list_precios_insumo_proveedor,
    list_insumos_por_proveedor,
    list_presupuesto_registros,
    list_presupuesto_tramos,
    list_presupuesto_pks,
    list_presupuesto_tramo_detalle,
    resolve_insumo_for_solicitud,
    search_insumos,
    search_insumos_solo_catalogo,
    search_insumos_catalog,
    search_proveedores,
)
from almacen_solicitud_tareas import programar_tareas_tras_guardar, reintentar_tareas_solicitud
from almacen_permissions import (
    es_contratista_gerencial,
    es_desarrollador_almacen,
    puede_cambiar_proveedor_linea_aprobada,
    puede_ver_valores_economicos_almacen,
    require_cambiar_proveedor_linea_aprobada,
    require_acceso_ui_modulo_almacen,
    require_crear_o_editar_almacen,
    require_generar_orden_compra_almacen,
    require_regenerar_pdf_oc,
    require_editar_cantidad_salida_almacen,
    require_lectura_almacen,
    require_permiso_almacen,
    tiene_permiso_almacen,
)
from almacen_agrupar import (
    ejecutar_agrupacion,
    ejecutar_deshacer,
    vista_previa_agrupacion,
    vista_previa_deshacer,
)
from almacen_audit import (
    log_almacen,
    snapshot_devolucion,
    snapshot_entrada_cabecera,
    snapshot_entrada_item,
    snapshot_salida,
    snapshot_solicitud,
)
from catalogo_insumos_permissions import (
    require_permiso_catalogo_insumos,
    tiene_permiso_catalogo_insumos,
)
from entradas_salidas_permissions import (
    require_lectura_entradas_salidas,
    require_exportar_o_crear_entradas_salidas,
    require_permiso_entradas_salidas,
    tiene_alguna_accion_entradas_salidas,
    tiene_permiso_entradas_salidas,
)
from almacen_eliminar_reglas import registro_completo
from catalogo_insumos_service import delete_insumo_catalogo
from almacen_solicitud_mensajes import (
    buscar_destinatarios_almacen,
    contar_mensajes_no_leidos,
    enviar_mensaje_solicitud,
    listar_mensajes_solicitud,
    redactar_valores_economicos,
    reintentar_aviso_mensaje,
)
from almacen_service import (
    add_cotizacion,
    agregar_lineas_post_oc,
    alertas_vencimiento,
    anular_solicitud,
    aprobar_solicitud,
    aprobar_todos_items_solicitud,
    buscar_ordenes_compra_vigentes,
    buscar_ordenes_compra_por_pk,
    completar_revision_entrada,
    contexto_ordenes_compra_por_pk,
    create_entrada,
    create_salida,
    create_devolucion,
    create_solicitud,
    delete_cotizacion,
    download_disposicion_pdf,
    download_pdf_conjunto_solicitud,
    download_pdf_oc,
    download_salida_pdf,
    download_soporte,
    eliminar_entrada,
    eliminar_linea_solicitud,
    eliminar_salida,
    eliminar_solicitud,
    eliminar_solicitud_desarrollador,
    update_salida_cantidad,
    entradas_disponibles,
    entradas_disponibles_por_pk,
    clear_salida_inmediata_pendiente,
    completar_revision_salida,
    count_salidas_por_revisar,
    list_por_regularizar,
    regularizar_entrada,
    regularizar_salida,
    lookup_entrada_soporte_hash,
    lookup_entrada_por_numero_remision,
    list_entrada_soportes_galeria,
    enviar_solicitud,
    _fetch_solicitud_head,
    get_config,
    get_entrada,
    get_expediente,
    get_orden_compra,
    get_salida,
    get_solicitud,
    get_transportador_por_placa,
    listar_ofertas_proveedor_insumo,
    list_entradas,
    list_inventario,
    list_ocs_pendientes_tarjeta,
    list_materiales_solicitados_contrato,
    list_proveedores_solicitados_contrato,
    list_movimientos,
    list_ordenes_compra,
    list_presupuesto_items,
    list_salidas,
    list_devoluciones,
    get_devolucion,
    eliminar_devolucion,
    list_solicitudes_pagina,
    count_solicitudes,
    list_usuarios_receptor_obra,
    salidas_devolvibles_por_pk,
    cambiar_proveedor_linea_aprobada,
    mapear_item_solicitud_gerencial,
    mapear_items_bloque,
    aprobar_items_bloque,
    corregir_insumo_item_post_oc,
    ocr_remision_entrada,
    preview_proximo_numero_disposicion,
    preview_proximo_consecutivo_solicitud,
    rechazar_lineas_seleccion,
    rechazar_solicitud,
    reporte_autoria_lineas,
    revocar_aprobacion_lineas,
    trazabilidad_linea,
    search_transportadores,
    update_config,
    update_solicitud,
    upload_factura_oc,
    validar_item_solicitud,
)
from main import _require_contract_access, get_current_user, registrar_log, supabase

_log = logging.getLogger("claracore.almacen.routes")

router = APIRouter(prefix="/almacen", tags=["almacen"])


def _require_almacen_o_entsal(current_user, accion: str) -> None:
    """Recursos compartidos (p. ej. OC): basta Almacén o Entradas y Salidas."""
    from almacen_permissions import tiene_alguna_accion_almacen
    if accion == "ver":
        if tiene_alguna_accion_almacen(current_user) or tiene_alguna_accion_entradas_salidas(current_user):
            return
    if tiene_permiso_almacen(current_user, accion) or tiene_permiso_entradas_salidas(current_user, accion):
        return
    raise HTTPException(
        status_code=403,
        detail=(
            f"No tiene permiso (Almacén o Entradas y Salidas · {accion}). "
            "Configúrelo en Control de accesos."
        ),
    )


def _require_ver_ambito_obra(current_user) -> None:
    """Lecturas ligeras compartidas entre los tres ámbitos del módulo."""
    if (
        tiene_permiso_almacen(current_user, "ver")
        or tiene_permiso_entradas_salidas(current_user, "ver")
        or tiene_permiso_catalogo_insumos(current_user, "ver")
        or tiene_permiso_almacen(current_user, "crear")
        or tiene_permiso_entradas_salidas(current_user, "crear")
        or tiene_permiso_catalogo_insumos(current_user, "crear")
        or tiene_permiso_almacen(current_user, "editar")
        or tiene_permiso_entradas_salidas(current_user, "editar")
        or tiene_permiso_catalogo_insumos(current_user, "editar")
    ):
        return
    require_acceso_ui_modulo_almacen(current_user)



def _uid(current_user) -> int:
    try:
        return int(current_user.get("sub"))
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=401, detail="Token inválido") from exc


def _http_value_error(exc: ValueError) -> HTTPException:
    msg = str(exc)
    if msg.startswith("POSIBLE_DUPLICADO::"):
        parts = msg.split("::", 4)
        return HTTPException(
            status_code=409,
            detail={
                "code": "POSIBLE_DUPLICADO",
                "entrada_id": int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else None,
                "codigo_entrada": parts[2] if len(parts) > 2 else None,
                "minutos": float(parts[3]) if len(parts) > 3 else None,
                "message": parts[4] if len(parts) > 4 else msg,
            },
        )
    if "no encontrad" in msg.lower():
        return HTTPException(status_code=404, detail=msg)
    return HTTPException(status_code=400, detail=msg)


def _check_contrato(current_user, contrato_id: int) -> None:
    _require_contract_access(current_user, contrato_id)


def _puede_anular_solicitud(current_user, sol: dict) -> bool:
    """Anular exige únicamente Eliminar en Almacén (no Crear/Editar/Validar/cargo)."""
    if (sol.get("estado") or "") != "enviada":
        return False
    return tiene_permiso_almacen(current_user, "eliminar")


class ConfigUpdateBody(BaseModel):
    cotizaciones_minimas: int = Field(3, ge=1, le=10)
    dias_alerta_vencimiento: int = Field(30, ge=1, le=365)
    alerta_saldo_amarillo_pct: float = Field(20, gt=0, le=100)
    alerta_saldo_rojo_pct: float = Field(5, gt=0, le=100)
    sin_restricciones_consistencia: Optional[bool] = None


class SolicitudItemBody(BaseModel):
    id: Optional[int] = None
    presupuesto_id: Optional[int] = None
    presupuesto_ids: Optional[List[int]] = None
    presupuesto_capitulo: Optional[str] = None
    presupuesto_item: Optional[str] = None
    insumo_id: Optional[int] = None
    listado_precio_id: Optional[int] = None
    pk_id: Optional[str] = None
    pk_id_id: Optional[int] = None
    tramo: Optional[str] = None
    costado: Optional[str] = None
    abscisa_inicial: Optional[float] = None
    abscisa_final: Optional[float] = None
    observacion_residente: Optional[str] = None
    material_descripcion: Optional[str] = None
    descripcion_solicitada: Optional[str] = None
    unidad: Optional[str] = None
    cantidad: float = Field(..., gt=0)
    valor_compra_unitario: Optional[float] = None
    vlr_unitario_cobro: Optional[float] = None
    es_recurrente: bool = False
    es_principal: bool = True
    estado_validacion: Optional[str] = None
    grupo_seleccion: Optional[str] = None
    grupo_etiqueta: Optional[str] = None


class MapearItemGerencialBody(BaseModel):
    insumo_id: int = Field(..., gt=0)
    cantidad: Optional[float] = Field(None, gt=0)
    valor_compra_unitario: Optional[float] = Field(None, ge=0)
    vlr_unitario_cobro: Optional[float] = Field(None, ge=0)
    es_recurrente: Optional[bool] = None
    proveedor_seleccionado_id: Optional[int] = None
    proveedor_seleccionado_nombre: Optional[str] = None
    cotizacion_numero_seleccionada: Optional[str] = None


class MapearBloqueBody(BaseModel):
    item_ids: List[int] = Field(..., min_length=1)
    insumo_id: int = Field(..., gt=0)
    cantidad: Optional[float] = Field(None, gt=0)
    valor_compra_unitario: Optional[float] = Field(None, ge=0)
    vlr_unitario_cobro: Optional[float] = Field(None, ge=0)
    proveedor_seleccionado_id: Optional[int] = None
    proveedor_seleccionado_nombre: Optional[str] = None
    cotizacion_numero_seleccionada: Optional[str] = None
    # Revisión masiva: solo líneas del mismo insumo (no aplica a «Asignar insumo»).
    requerir_mismo_insumo: bool = False


class AprobarBloqueBody(BaseModel):
    item_ids: List[int] = Field(..., min_length=1)


class ImpuestoInsumoBody(BaseModel):
    nombre: str = Field(..., min_length=1)
    tipo: str = Field("porcentaje", pattern="^(porcentaje|valor)$")
    valor: float = Field(..., ge=0)


class InsumoCreateBody(BaseModel):
    codigo: str = Field(..., min_length=1)
    descripcion: str = Field(..., min_length=1)
    unidad: Optional[str] = "UND"
    costo_base: Optional[float] = Field(None, ge=0)
    impuestos: Optional[List[ImpuestoInsumoBody]] = None
    valor_compra_referencia: Optional[float] = Field(None, ge=0)
    listado_precio_id: Optional[int] = None


class ProveedorCreateBody(BaseModel):
    razon_social: str = Field(..., min_length=1)
    nit: str = Field(..., min_length=1)
    contacto_email: Optional[str] = None
    contacto_nombre: Optional[str] = None
    contacto_telefono: Optional[str] = None


class InsumoPreviewBody(BaseModel):
    insumo_id: Optional[int] = None
    listado_precio_id: Optional[int] = None
    presupuesto_id: Optional[int] = None
    presupuesto_ids: Optional[List[int]] = None
    presupuesto_capitulo: Optional[str] = None
    presupuesto_item: Optional[str] = None
    pk_id: str = Field(..., min_length=1)
    pk_id_id: Optional[int] = None
    tramo: Optional[str] = None
    costado: Optional[str] = None
    abscisa_inicial: Optional[float] = None
    abscisa_final: Optional[float] = None
    observacion_residente: Optional[str] = None
    cantidad: float = Field(..., gt=0)
    valor_compra_unitario: Optional[float] = None
    exclude_solicitud_id: Optional[int] = None
    cantidad_borrador_adicional: float = Field(0, ge=0)
    cantidad_borrador_adicional_insumo: float = Field(0, ge=0)


class SolicitudCreateBody(BaseModel):
    titulo: Optional[str] = None
    observaciones: Optional[str] = None
    items: List[SolicitudItemBody]


class CotizacionBody(BaseModel):
    proveedor_nombre: Optional[str] = None
    proveedor_id: Optional[int] = None
    razon_social: Optional[str] = None
    nit: Optional[str] = None
    valor_unitario: float = Field(..., ge=0)
    observaciones: Optional[str] = None


class CotizacionSeleccionBody(BaseModel):
    solicitud_item_id: int
    cotizacion_id: int


class NotificarProveedorOcBody(BaseModel):
    proveedor_id: Optional[int] = None
    proveedor_nombre: Optional[str] = None
    notificar: Optional[bool] = None
    # Solo este envío: no modifica la cotización del proveedor.
    correo_override: Optional[str] = None


class CorreosNotificarOcBody(BaseModel):
    item_ids: List[int] = Field(..., min_length=1)


class AprobarBody(BaseModel):
    fecha_compromiso: Optional[str] = None
    cotizaciones_seleccionadas: Optional[List[CotizacionSeleccionBody]] = None
    aprobar_todos_pendientes: bool = True
    item_ids: Optional[List[int]] = None
    notificar_proveedores: Optional[List[NotificarProveedorOcBody]] = None


class AgruparBody(BaseModel):
    confirmar_creacion: bool = False
    crear_hasta: int = 0


class DeshacerAgruparBody(BaseModel):
    confirmar: bool = False


class ValidarItemBody(BaseModel):
    accion: str = Field(..., pattern="^(aprobar|rechazar)$")
    motivo: Optional[str] = None


class RechazarBody(BaseModel):
    motivo: str = Field(..., min_length=3)


class RechazarLineasBody(BaseModel):
    motivo: str = Field(..., min_length=3)
    item_ids: List[int]


class MensajeSolicitudBody(BaseModel):
    texto: str = Field(..., min_length=1, max_length=4000)
    destinatario_ids: List[int] = Field(..., min_length=1)
    solicitud_item_id: Optional[int] = None
    asunto: Optional[str] = None
    linea_etiqueta: Optional[str] = None


class ReintentarAvisoBody(BaseModel):
    destinatario_ids: Optional[List[int]] = None


class CambiarProveedorLineaBody(BaseModel):
    proveedor_seleccionado_id: Optional[int] = None
    proveedor_seleccionado_nombre: Optional[str] = None
    cotizacion_numero_seleccionada: Optional[str] = None


class CambiarProveedorBloqueBody(BaseModel):
    item_ids: List[int]
    proveedor_seleccionado_id: Optional[int] = None
    proveedor_seleccionado_nombre: Optional[str] = None
    cotizacion_numero_seleccionada: Optional[str] = None
    confirmar_aprobadas: bool = False


class DeshacerProveedorBloqueBody(BaseModel):
    confirmar: bool = False


class RevocarAprobacionBody(BaseModel):
    item_ids: List[int] = Field(..., min_length=1)
    confirmar: bool = False


class ReenviarOcBody(BaseModel):
    correo: Optional[str] = None


class RegenerarPdfOcBody(BaseModel):
    orden_compra_ids: List[int] = Field(default_factory=list)


class ReenvioPdfRegeneradoBody(BaseModel):
    reenviar: bool = False
    correo: Optional[str] = None


class EntradaItemBody(BaseModel):
    orden_compra_item_id: int
    cantidad_recibida: float = Field(..., gt=0)
    lote: Optional[str] = None
    fecha_vencimiento: Optional[str] = None


class EntradaCreateBody(BaseModel):
    orden_compra_id: int
    fecha_entrada: Optional[str] = None
    observaciones: Optional[str] = None
    items: List[EntradaItemBody]


@router.get("/{contrato_id}/config")
def route_get_config(contrato_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_acceso_ui_modulo_almacen(current_user)
    return get_config(contrato_id)


@router.put("/{contrato_id}/config")
def route_put_config(contrato_id: int, body: ConfigUpdateBody, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "validar")
    try:
        payload = body.model_dump(exclude_none=True)
        return update_config(
            contrato_id, _uid(current_user), payload, current_user=current_user,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/presupuesto-items")
def route_presupuesto_items(contrato_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    return list_presupuesto_items(contrato_id)


@router.get("/{contrato_id}/listado-capitulos")
def route_listado_capitulos(contrato_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    return list_listado_capitulos(contrato_id)


@router.get("/{contrato_id}/listado-items")
def route_listado_items(
    contrato_id: int,
    capitulo: str,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    return list_listado_items_capitulo(contrato_id, capitulo)


@router.get("/{contrato_id}/insumos/search")
def route_search_insumos(
    contrato_id: int,
    q: str = "",
    limit: int = 30,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    return search_insumos(contrato_id, q, min(limit, 50))


@router.get("/{contrato_id}/insumos/catalog")
def route_insumos_catalog(
    contrato_id: int,
    q: str = "",
    limit: int = 50,
    offset: int = 0,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    rows, total, catalog_total = search_insumos_solo_catalogo(contrato_id, q, min(limit, 100), max(offset, 0))
    return {"items": rows, "total": total, "catalogo_vacio": catalog_total == 0}


@router.post("/{contrato_id}/insumos")
async def route_create_insumo(
    contrato_id: int,
    codigo: str = Form(...),
    descripcion: str = Form(...),
    unidad: str = Form("UND"),
    costo_base: float = Form(...),
    rendimiento: Optional[float] = Form(None),
    tipo_impuesto: Optional[str] = Form(None),
    impuesto_porcentaje: Optional[float] = Form(None),
    proveedor_id: Optional[int] = Form(None),
    razon_social: Optional[str] = Form(None),
    nit: Optional[str] = Form(None),
    soporte_pdf: Optional[UploadFile] = File(None),
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_permiso_catalogo_insumos(current_user, "crear")
    soporte = None
    if soporte_pdf and soporte_pdf.filename:
        data = await soporte_pdf.read()
        mime = soporte_pdf.content_type or "application/pdf"
        if mime != "application/pdf":
            raise HTTPException(status_code=400, detail="El soporte debe ser un archivo PDF.")
        soporte = (data, soporte_pdf.filename, mime)
    body = {
        "codigo": codigo,
        "descripcion": descripcion,
        "unidad": unidad,
        "costo_base": costo_base,
        "rendimiento": rendimiento,
        "tipo_impuesto": tipo_impuesto,
        "impuesto_porcentaje": impuesto_porcentaje,
        "proveedor_id": proveedor_id,
        "razon_social": razon_social,
        "nit": nit,
    }
    try:
        return create_insumo(contrato_id, _uid(current_user), body, soporte=soporte)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/insumos/json")
def route_create_insumo_json(contrato_id: int, body: InsumoCreateBody, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_permiso_catalogo_insumos(current_user, "crear")
    try:
        return create_insumo(contrato_id, _uid(current_user), {
            **body.model_dump(),
            "impuestos": [i.model_dump() if hasattr(i, "model_dump") else i for i in (body.impuestos or [])],
        })
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/insumos/{insumo_id}/ofertas-proveedor")
def route_ofertas_proveedor_insumo(contrato_id: int, insumo_id: int, current_user=Depends(get_current_user)):
    """Proveedores con cotización del insumo. Las cifras solo si el rol las puede ver."""
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    try:
        ofertas = listar_ofertas_proveedor_insumo(
            contrato_id,
            insumo_id,
            ver_economicos=puede_ver_valores_economicos_almacen(current_user),
        )
        return {"ofertas": ofertas}
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/insumos/{insumo_id}/precios-proveedor")
def route_precios_insumo(contrato_id: int, insumo_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    try:
        return list_precios_insumo_proveedor(contrato_id, insumo_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.delete("/{contrato_id}/insumos/{insumo_id}")
def route_delete_insumo(contrato_id: int, insumo_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_permiso_catalogo_insumos(current_user, "eliminar")
    try:
        result = delete_insumo_catalogo(contrato_id, insumo_id)
        registrar_log(
            current_user, "ELIMINAR", "ALMACEN", "almacen_insumo", str(insumo_id),
            {"codigo": result.get("codigo")},
            valor_anterior=result.get("registro"),
            valor_nuevo={"deleted": True, "id": insumo_id},
        )
        result.pop("registro", None)
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/proveedores/search")
def route_search_proveedores(
    contrato_id: int,
    q: str = "",
    limit: int = 25,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_acceso_ui_modulo_almacen(current_user)
    return search_proveedores(contrato_id, q, min(limit, 50))


@router.post("/{contrato_id}/proveedores")
def route_create_proveedor(contrato_id: int, body: ProveedorCreateBody, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    if not (
        tiene_permiso_catalogo_insumos(current_user, "crear")
        or tiene_permiso_almacen(current_user, "editar")
        or tiene_permiso_entradas_salidas(current_user, "editar")
    ):
        raise HTTPException(status_code=403, detail="No tiene permiso para crear proveedores.")
    try:
        return create_proveedor(contrato_id, _uid(current_user), body.model_dump())
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/transportadores/por-placa")
def route_transportador_por_placa(
    contrato_id: int,
    placa: str = "",
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "crear")
    row = get_transportador_por_placa(contrato_id, placa)
    if not row:
        return {"encontrado": False}
    return {**row, "encontrado": True}


@router.get("/{contrato_id}/transportadores/search")
def route_search_transportadores(
    contrato_id: int,
    q: str = "",
    limit: int = 25,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "crear")
    return search_transportadores(contrato_id, q, min(limit, 50))


@router.get("/{contrato_id}/presupuesto-tramos")
def route_presupuesto_tramos(
    contrato_id: int,
    capitulo: str,
    item: str,
    exclude_solicitud_id: Optional[int] = None,
    insumo_id: Optional[int] = None,
    current_user=Depends(get_current_user),
):
    """Acordeón nivel 1: cantidades agregadas por tramo."""
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    try:
        return list_presupuesto_tramos(
            contrato_id, capitulo, item, exclude_solicitud_id, insumo_id,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/presupuesto-tramo-pks")
def route_presupuesto_tramo_pks(
    contrato_id: int,
    capitulo: str,
    item: str,
    tramo: str = "",
    exclude_solicitud_id: Optional[int] = None,
    insumo_id: Optional[int] = None,
    current_user=Depends(get_current_user),
):
    """Acordeón nivel 2: PK-ID de un tramo (se pide al expandir)."""
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    try:
        return list_presupuesto_pks(
            contrato_id, capitulo, item, tramo, exclude_solicitud_id, insumo_id,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/presupuesto-tramo-detalle")
def route_presupuesto_tramo_detalle(
    contrato_id: int,
    capitulo: str,
    item: str,
    tramo: str = "",
    exclude_solicitud_id: Optional[int] = None,
    insumo_id: Optional[int] = None,
    current_user=Depends(get_current_user),
):
    """PK-ID y registros de un tramo, para generar las líneas al confirmar."""
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    try:
        return list_presupuesto_tramo_detalle(
            contrato_id, capitulo, item, tramo, exclude_solicitud_id, insumo_id,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/presupuesto-registros")
def route_presupuesto_registros(
    contrato_id: int,
    capitulo: str,
    item: str,
    pk_id: str,
    exclude_solicitud_id: Optional[int] = None,
    insumo_id: Optional[int] = None,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    try:
        return list_presupuesto_registros(
            contrato_id,
            capitulo,
            item,
            pk_id,
            exclude_solicitud_id,
            insumo_id,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/insumos/preview-line")
def route_preview_insumo_line(contrato_id: int, body: InsumoPreviewBody, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    try:
        resolved = resolve_insumo_for_solicitud(contrato_id, _uid(current_user), body.model_dump())
        return {
            "presupuesto_id": resolved.get("presupuesto_id"),
            "presupuesto_ids": resolved.get("presupuesto_ids"),
            "pk_id": resolved.get("pk_id"),
            "capitulo": resolved.get("capitulo"),
            "item": resolved.get("item"),
            "material_descripcion": resolved.get("material_descripcion"),
            "unidad": resolved.get("unidad"),
            "valor_compra_unitario": resolved.get("valor_compra_unitario"),
            "contexto_presupuesto": resolved.get("contexto_presupuesto"),
            "analisis_valor": resolved.get("analisis_valor"),
            "supera_presupuesto": resolved.get("supera_presupuesto"),
            "supera_negociado": resolved.get("supera_negociado"),
            "contexto_negociado": resolved.get("contexto_negociado"),
            "repartos": resolved.get("repartos"),
            "tiene_precio_compra": resolved.get("tiene_precio_compra"),
        }
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/presupuesto-context")
def route_presupuesto_context(
    contrato_id: int,
    presupuesto_id: int,
    pk_id: str,
    cantidad: float = 0,
    exclude_solicitud_id: Optional[int] = None,
    insumo_id: Optional[int] = None,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    try:
        return get_presupuesto_context(
            contrato_id,
            presupuesto_id,
            pk_id,
            cantidad,
            exclude_solicitud_id,
            descontar_linea_actual=cantidad > 0,
            insumo_id=insumo_id,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/resumen-proveedores")
def route_resumen_proveedores(contrato_id: int, current_user=Depends(get_current_user)):
    """Líneas con insumo, agrupadas en el cliente por el proveedor guardado. No escribe.

    Reservado a quien puede ver valores económicos (Contratista Gerencial,
    Administrativo, Desarrollador). Operativo no tiene acceso a esta vista.
    """
    from almacen_resumen import cargar_resumen_proveedores

    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    if not puede_ver_valores_economicos_almacen(current_user):
        raise HTTPException(
            status_code=403,
            detail=(
                "El resumen por proveedor está reservado a roles con visibilidad "
                "de valores económicos (Contratista Gerencial, Administrativo)."
            ),
        )
    try:
        return cargar_resumen_proveedores(
            contrato_id,
            ver_economicos=True,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/solicitudes")
def route_list_solicitudes(
    contrato_id: int,
    estado: Optional[str] = None,
    estados: Optional[str] = Query(
        None,
        description="Chips de estado BD separados por coma: borrador,enviada,aprobada,rechazada",
    ),
    con_oc: Optional[bool] = Query(None, description="Chip Con OC"),
    oc_parcial: Optional[bool] = Query(None, description="Chip OC parcial"),
    resumen: bool = Query(True),
    limit: int = Query(80, ge=1, le=200),
    offset: int = Query(0, ge=0),
    q: Optional[str] = Query(None, max_length=200),
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    ver_eco = puede_ver_valores_economicos_almacen(current_user)
    estados_list = [p.strip() for p in str(estados or "").split(",") if p.strip()] or None
    page = list_solicitudes_pagina(
        contrato_id,
        estado,
        estados=estados_list,
        ver_economicos=ver_eco,
        resumen=resumen,
        limit=limit,
        offset=offset,
        q=q,
        con_oc=True if con_oc else None,
        oc_parcial=True if oc_parcial else None,
    )
    items = page.get("items") or []
    no_leidos = contar_mensajes_no_leidos(
        contrato_id,
        [it.get("id") for it in items if isinstance(it, dict)],
        _uid(current_user),
    )
    for it in items:
        if isinstance(it, dict) and it.get("id") is not None:
            it["mensajes_no_leidos"] = no_leidos.get(int(it["id"]), 0)
    total = int(page.get("total") or 0)
    return {
        "items": items,
        "total": total,
        "limit": limit,
        "offset": offset,
        "has_more": (offset + len(items)) < total,
    }


@router.get("/{contrato_id}/solicitudes-count")
def route_count_solicitudes(
    contrato_id: int,
    estado: Optional[str] = None,
    current_user=Depends(get_current_user),
):
    """Conteo ligero (p. ej. badge de enviadas pendientes de validar)."""
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    return {"count": count_solicitudes(contrato_id, estado)}


@router.get("/{contrato_id}/solicitudes-estado-counts")
def route_solicitudes_estado_counts(
    contrato_id: int,
    current_user=Depends(get_current_user),
):
    """Contadores de chips rápidos de la grilla (Todas, Enviadas, OC parcial, etc.)."""
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    from almacen_service import count_solicitudes_estados
    return count_solicitudes_estados(contrato_id)


def _log_proveedores_completados(current_user, contrato_id: int, result: dict) -> None:
    """El completado no es un movimiento de Agrupar: Deshacer no lo revierte."""
    n = int((result or {}).get("proveedores_completados") or 0)
    if n <= 0:
        return
    log_almacen(
        current_user,
        "COMPLETAR_PROVEEDOR",
        "solicitud",
        contrato_id,
        {
            "motivo": "Proveedor guardado desde la cotización del insumo",
            "lineas": n,
        },
        valor_anterior=None,
        valor_nuevo={"lineas": n},
    )


@router.post("/{contrato_id}/solicitudes/agrupar/vista-previa")
def route_vista_previa_agrupar(contrato_id: int, current_user=Depends(get_current_user)):
    """Cómo quedarían las solicitudes. Guarda el proveedor que faltaba; no mueve líneas."""
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "editar")
    try:
        result = vista_previa_agrupacion(
            contrato_id,
            ver_economicos=puede_ver_valores_economicos_almacen(current_user),
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    _log_proveedores_completados(current_user, contrato_id, result)
    return result


@router.post("/{contrato_id}/solicitudes/agrupar")
def route_agrupar_solicitudes(
    contrato_id: int,
    body: AgruparBody,
    current_user=Depends(get_current_user),
):
    """Mueve líneas entre solicitudes ya existentes. Crea solo las que falten, si se confirmó."""
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "editar")
    try:
        result = ejecutar_agrupacion(
            contrato_id,
            _uid(current_user),
            confirmar_creacion=bool(body.confirmar_creacion),
            crear_hasta=int(body.crear_hasta or 0),
            ver_economicos=puede_ver_valores_economicos_almacen(current_user),
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    _log_proveedores_completados(current_user, contrato_id, result)
    eid = result.get("ejecucion_id")
    detalle_mov = {"motivo": "Agrupar solicitudes por proveedor y estado"}
    if eid:
        detalle_mov["ejecucion_id"] = eid
    for mov in result.get("movimientos") or []:
        log_almacen(
            current_user,
            "AGRUPAR",
            "solicitud_item",
            mov.get("item_id"),
            detalle_mov,
            valor_anterior=mov.get("antes"),
            valor_nuevo=mov.get("despues"),
        )
    for aj in result.get("ajustes") or []:
        log_almacen(
            current_user,
            "AGRUPAR",
            "solicitud",
            aj.get("solicitud_id"),
            detalle_mov,
            valor_anterior=aj.get("antes"),
            valor_nuevo=aj.get("despues"),
        )
    for creada in result.get("creadas_detalle") or []:
        log_almacen(
            current_user,
            "AGRUPAR",
            "solicitud",
            creada.get("id"),
            {
                "motivo": "Solicitud creada porque faltaban grupos",
                **({"ejecucion_id": eid} if eid else {}),
            },
            valor_anterior=None,
            valor_nuevo=creada,
        )
    return result


@router.post("/{contrato_id}/solicitudes/agrupar/deshacer/vista-previa")
def route_vista_previa_deshacer(contrato_id: int, current_user=Depends(get_current_user)):
    """Qué devolvería Deshacer de la última Agrupar. No escribe."""
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "editar")
    try:
        return vista_previa_deshacer(contrato_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/solicitudes/agrupar/deshacer")
def route_deshacer_agrupar(
    contrato_id: int,
    body: DeshacerAgruparBody,
    current_user=Depends(get_current_user),
):
    """Revierte por completo la última Agrupar, si nada cambió después."""
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "editar")
    try:
        result = ejecutar_deshacer(
            contrato_id,
            _uid(current_user),
            confirmar=bool(body.confirmar),
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    eid = result.get("ejecucion_id")
    origen = result.get("ejecucion_origen")
    detalle = {"motivo": "Deshacer la última agrupación"}
    if eid:
        detalle["ejecucion_id"] = eid
    if origen:
        detalle["ejecucion_deshecha"] = origen
    for mov in result.get("movimientos") or []:
        log_almacen(
            current_user,
            "AGRUPAR_DESHACER",
            "solicitud_item",
            mov.get("item_id"),
            detalle,
            valor_anterior=mov.get("antes"),
            valor_nuevo=mov.get("despues"),
        )
    for aj in result.get("ajustes") or []:
        log_almacen(
            current_user,
            "AGRUPAR_DESHACER",
            "solicitud",
            aj.get("solicitud_id"),
            detalle,
            valor_anterior=aj.get("antes"),
            valor_nuevo=aj.get("despues"),
        )
    for creada in result.get("creadas") or []:
        log_almacen(
            current_user,
            "AGRUPAR_DESHACER",
            "solicitud",
            creada.get("id"),
            {**detalle, "motivo": "Solicitud creada por Agrupar, eliminada al deshacer"},
            valor_anterior=creada,
            valor_nuevo=None,
        )
    return result


@router.get("/{contrato_id}/solicitudes/proximo-consecutivo")
def route_proximo_consecutivo_solicitud(contrato_id: int, current_user=Depends(get_current_user)):
    """Próximo consecutivo para el título automático antes del primer guardado."""
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "crear")
    return preview_proximo_consecutivo_solicitud(contrato_id)


@router.get("/{contrato_id}/solicitudes/autoria-lineas")
def route_reporte_autoria_lineas(
    contrato_id: int,
    current_user=Depends(get_current_user),
):
    """Informe de líneas movidas. No escribe.

    Va antes de /solicitudes/{solicitud_id}: si no, «autoria-lineas» se lee como id.
    """
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "ver")
    try:
        return reporte_autoria_lineas(contrato_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/solicitudes/{solicitud_id}")
def route_get_solicitud(
    contrato_id: int,
    solicitud_id: int,
    ligera: bool = False,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    ver_eco = puede_ver_valores_economicos_almacen(current_user)
    try:
        sol = get_solicitud(
            contrato_id,
            solicitud_id,
            ver_economicos=ver_eco,
            ligera=ligera,
            include_rentabilidad=bool(ver_eco and not ligera),
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    counts = contar_mensajes_no_leidos(contrato_id, [solicitud_id], _uid(current_user))
    if isinstance(sol, dict):
        sol["mensajes_no_leidos"] = counts.get(int(solicitud_id), 0)
    return sol


@router.get("/{contrato_id}/solicitudes/mensajes/destinatarios")
def route_destinatarios_mensaje_solicitud(
    contrato_id: int,
    q: str = Query("", max_length=80),
    current_user=Depends(get_current_user),
):
    """Usuarios con acceso a Almacén en el contrato, para el buzón. Exige Crear."""
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "crear")
    return {"items": buscar_destinatarios_almacen(contrato_id, q)}


@router.get("/{contrato_id}/solicitudes/{solicitud_id}/mensajes")
def route_list_mensajes_solicitud(
    contrato_id: int,
    solicitud_id: int,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "ver")
    try:
        return listar_mensajes_solicitud(
            contrato_id,
            solicitud_id,
            _uid(current_user),
            ver_economicos=puede_ver_valores_economicos_almacen(current_user),
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/mensajes")
def route_enviar_mensaje_solicitud(
    contrato_id: int,
    solicitud_id: int,
    body: MensajeSolicitudBody,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "crear")
    try:
        result = enviar_mensaje_solicitud(
            contrato_id,
            solicitud_id,
            _uid(current_user),
            body.model_dump(),
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    if result.get("avisos_fallidos"):
        log_almacen(
            current_user,
            "MENSAJE_SOLICITUD_AVISO",
            "solicitud",
            solicitud_id,
            {
                "mensaje_id": result.get("id"),
                "avisos_fallidos": result.get("avisos_fallidos"),
            },
            valor_anterior=None,
            valor_nuevo={"avisos_fallidos": result.get("avisos_fallidos")},
        )
    texto_log = redactar_valores_economicos(result.get("texto") or "")
    linea_log = redactar_valores_economicos(result.get("linea_etiqueta") or "")
    log_almacen(
        current_user,
        "MENSAJE_SOLICITUD",
        "solicitud",
        solicitud_id,
        {
            "mensaje_id": result.get("id"),
            "destinatario_ids": result.get("destinatario_ids"),
            "linea": linea_log or None,
            "texto": texto_log,
        },
        valor_anterior=None,
        valor_nuevo={
            "mensaje_id": result.get("id"),
            "texto": texto_log,
            "destinatario_ids": result.get("destinatario_ids"),
            "solicitud_item_id": result.get("solicitud_item_id"),
        },
    )
    return result


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/mensajes/{mensaje_id}/reintentar-aviso")
def route_reintentar_aviso_mensaje(
    contrato_id: int,
    solicitud_id: int,
    mensaje_id: int,
    body: ReintentarAvisoBody = ReintentarAvisoBody(),
    current_user=Depends(get_current_user),
):
    """Reintenta el aviso interno si algún destinatario no lo recibió."""
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "crear")
    try:
        result = reintentar_aviso_mensaje(
            contrato_id,
            solicitud_id,
            mensaje_id,
            _uid(current_user),
            solo_ids=body.destinatario_ids,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    log_almacen(
        current_user,
        "MENSAJE_SOLICITUD_AVISO",
        "solicitud",
        solicitud_id,
        {"mensaje_id": mensaje_id, "reintento": True, "avisos_fallidos": result.get("avisos_fallidos")},
        valor_anterior=None,
        valor_nuevo=result,
    )
    return result


@router.post("/{contrato_id}/solicitudes")
def route_create_solicitud(
    contrato_id: int,
    body: SolicitudCreateBody,
    background_tasks: BackgroundTasks,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "crear")
    try:
        result = create_solicitud(contrato_id, _uid(current_user), body.model_dump())
        programar_tareas_tras_guardar(
            background_tasks,
            contrato_id,
            int(result["id"]),
            current_user,
            accion="CREAR",
            detalle={"consecutivo": result.get("consecutivo")},
            valor_anterior=None,
            valor_nuevo=snapshot_solicitud(result),
            resultado=result,
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.put("/{contrato_id}/solicitudes/{solicitud_id}")
def route_update_solicitud(
    contrato_id: int,
    solicitud_id: int,
    body: SolicitudCreateBody,
    background_tasks: BackgroundTasks,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    # Crear basta para seguir editando/guardando el borrador propio tras el primer alta.
    require_crear_o_editar_almacen(current_user)
    try:
        prev = _fetch_solicitud_head(contrato_id, solicitud_id)
        result = update_solicitud(contrato_id, solicitud_id, _uid(current_user), body.model_dump())
        programar_tareas_tras_guardar(
            background_tasks,
            contrato_id,
            solicitud_id,
            current_user,
            accion="EDITAR",
            detalle={"consecutivo": result.get("consecutivo")},
            valor_anterior=snapshot_solicitud(prev),
            valor_nuevo=snapshot_solicitud(result),
            resultado=result,
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/tareas-fondo")
def route_reintentar_tareas_fondo(
    contrato_id: int,
    solicitud_id: int,
    current_user=Depends(get_current_user),
):
    """Reintenta nombre, precio, proveedor o log sin volver a crear la solicitud."""
    _check_contrato(current_user, contrato_id)
    require_crear_o_editar_almacen(current_user)
    try:
        return reintentar_tareas_solicitud(contrato_id, solicitud_id, current_user)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/enviar")
def route_enviar_solicitud(contrato_id: int, solicitud_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    # Crear basta para solicitar aprobación (no exigir Editar).
    require_crear_o_editar_almacen(current_user)
    try:
        prev = _fetch_solicitud_head(contrato_id, solicitud_id)
        result = enviar_solicitud(contrato_id, solicitud_id, _uid(current_user))
        log_almacen(
            current_user, "ENVIAR", "solicitud", solicitud_id,
            {"consecutivo": result.get("consecutivo") or prev.get("consecutivo")},
            valor_anterior=snapshot_solicitud(prev),
            valor_nuevo=snapshot_solicitud(result),
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/agregar-lineas-post-oc")
def route_agregar_lineas_post_oc(
    contrato_id: int,
    solicitud_id: int,
    body: SolicitudCreateBody,
    current_user=Depends(get_current_user),
):
    """Reabrir OC: agrega solo líneas nuevas; las ya en la OC quedan intactas."""
    _check_contrato(current_user, contrato_id)
    # Crear o editar: quien puede generar solicitudes puede agregar líneas post-OC.
    if not (
        tiene_permiso_almacen(current_user, "editar")
        or tiene_permiso_almacen(current_user, "crear")
    ):
        require_permiso_almacen(current_user, "editar")
    try:
        prev = _fetch_solicitud_head(contrato_id, solicitud_id)
        result = agregar_lineas_post_oc(
            contrato_id, solicitud_id, _uid(current_user), body.model_dump(),
        )
        log_almacen(
            current_user, "REABRIR_OC", "solicitud", solicitud_id,
            {
                "consecutivo": prev.get("consecutivo"),
                "lineas_agregadas": result.get("lineas_agregadas"),
            },
            valor_anterior=snapshot_solicitud(prev),
            valor_nuevo=snapshot_solicitud(result),
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/correos-notificar-oc")
def route_correos_notificar_oc(
    contrato_id: int,
    solicitud_id: int,
    body: CorreosNotificarOcBody,
    current_user=Depends(get_current_user),
):
    """Correo de destino por proveedor (cotización elegida) antes de generar la OC."""
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "validar")
    require_generar_orden_compra_almacen(current_user)
    try:
        from almacen_oc_email import correos_destino_grupos_oc

        proveedores = correos_destino_grupos_oc(
            contrato_id, solicitud_id, body.item_ids,
        )
        return {"proveedores": proveedores}
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/aprobar")
def route_aprobar_solicitud(
    contrato_id: int,
    solicitud_id: int,
    body: AprobarBody = AprobarBody(),
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "validar")
    require_generar_orden_compra_almacen(current_user)
    try:
        prev = _fetch_solicitud_head(contrato_id, solicitud_id)
        result = aprobar_solicitud(contrato_id, solicitud_id, _uid(current_user), body.model_dump())
        log_almacen(
            current_user, "APROBAR", "solicitud", solicitud_id,
            {"accion": "aprobar", "consecutivo": prev.get("consecutivo")},
            valor_anterior=snapshot_solicitud(prev),
            valor_nuevo=snapshot_solicitud(result if isinstance(result, dict) else {**prev, "estado": "aprobada"}),
        )
        if isinstance(result, dict):
            for mov in result.get("movimientos_linea") or []:
                log_almacen(
                    current_user,
                    "MOVER_LINEA_OC",
                    "solicitud_item",
                    mov.get("item_id"),
                    {
                        "solicitud_origen_id": solicitud_id,
                        "solicitud_destino_id": (mov.get("despues") or {}).get("solicitud_id"),
                    },
                    valor_anterior=mov.get("antes"),
                    valor_nuevo=mov.get("despues"),
                )
        if isinstance(result, dict):
            for oc in result.get("ordenes_compra_generadas") or []:
                if not isinstance(oc, dict) or not isinstance(oc.get("notificar"), bool):
                    continue
                log_almacen(
                    current_user, "NOTIFICAR_PROVEEDOR_OC", "orden_compra", oc.get("id"),
                    {
                        "decision": "si" if oc.get("notificar") else "no",
                        "numero_oc": oc.get("numero_oc"),
                        "proveedor": oc.get("proveedor_nombre"),
                        "documento_sistema": oc.get("documento_sistema") is True,
                    },
                )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    except Exception as exc:
        # Si el UNIQUE de BD aún no se aplicó, no devolver el APIError crudo al usuario.
        from almacen_service import _humanize_oc_db_error

        msg = _humanize_oc_db_error(exc)
        if msg:
            raise HTTPException(status_code=400, detail=msg) from exc
        raise


@router.patch("/{contrato_id}/solicitudes/{solicitud_id}/items/{item_id}/mapear")
def route_mapear_item_gerencial(
    contrato_id: int,
    solicitud_id: int,
    item_id: int,
    body: MapearItemGerencialBody,
    current_user=Depends(get_current_user),
):
    """Asigna el insumo del catálogo. Requiere Almacén · editar; no exige rol gerencial."""
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "editar")
    try:
        payload = body.model_dump(exclude_none=True)
        result = mapear_item_solicitud_gerencial(
            contrato_id,
            solicitud_id,
            item_id,
            _uid(current_user),
            payload,
        )
        log_almacen(
            current_user, "MAPEAR_ITEM", "solicitud_item", item_id,
            {"item_id": item_id, "solicitud_id": solicitud_id, **{k: payload.get(k) for k in ("insumo_id", "cantidad") if k in payload}},
            valor_anterior={"item_id": item_id, "solicitud_id": solicitud_id},
            valor_nuevo={"item_id": item_id, "solicitud_id": solicitud_id, **(payload or {})},
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/items/proveedor-bloque/vista-previa")
def route_vista_previa_proveedor_bloque(
    contrato_id: int,
    solicitud_id: int,
    body: CambiarProveedorBloqueBody,
    current_user=Depends(get_current_user),
):
    """Ofertas y totales para cambiar proveedor de un solo insumo (varias líneas)."""
    from almacen_proveedor_bloque import vista_previa_cambio_proveedor

    _check_contrato(current_user, contrato_id)
    if not (
        tiene_permiso_almacen(current_user, "editar")
        or puede_cambiar_proveedor_linea_aprobada(current_user)
    ):
        raise HTTPException(
            status_code=403,
            detail="No tiene permiso para cambiar el proveedor de las líneas.",
        )
    try:
        return vista_previa_cambio_proveedor(
            contrato_id,
            solicitud_id,
            body.item_ids,
            ver_economicos=puede_ver_valores_economicos_almacen(current_user),
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/items/proveedor-bloque")
def route_cambiar_proveedor_bloque(
    contrato_id: int,
    solicitud_id: int,
    body: CambiarProveedorBloqueBody,
    current_user=Depends(get_current_user),
):
    """Cambia el proveedor de todas las líneas de un mismo insumo. Todo o nada."""
    from almacen_proveedor_bloque import ACCION_CAMBIO, cambiar_proveedor_bloque

    _check_contrato(current_user, contrato_id)
    if not (
        tiene_permiso_almacen(current_user, "editar")
        or puede_cambiar_proveedor_linea_aprobada(current_user)
    ):
        raise HTTPException(
            status_code=403,
            detail="No tiene permiso para cambiar el proveedor de las líneas.",
        )
    try:
        out = cambiar_proveedor_bloque(
            contrato_id,
            solicitud_id,
            _uid(current_user),
            body.item_ids,
            {
                "proveedor_seleccionado_id": body.proveedor_seleccionado_id,
                "proveedor_seleccionado_nombre": body.proveedor_seleccionado_nombre,
                "cotizacion_numero_seleccionada": body.cotizacion_numero_seleccionada,
            },
            ver_economicos=puede_ver_valores_economicos_almacen(current_user),
            confirmar_aprobadas=bool(body.confirmar_aprobadas),
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc

    antes = {"lineas": out.get("antes") or []}
    despues = {"lineas": out.get("despues") or []}
    if not puede_ver_valores_economicos_almacen(current_user):
        for lado in (antes["lineas"], despues["lineas"]):
            for row in lado:
                if isinstance(row, dict):
                    row.pop("valor_compra_unitario", None)
    log_almacen(
        current_user,
        ACCION_CAMBIO,
        "solicitud",
        solicitud_id,
        {
            "ejecucion_id": out.get("ejecucion_id"),
            "insumo_id": out.get("insumo_id"),
            "lineas_cambiadas": out.get("lineas_cambiadas"),
            "lineas_en_oc": out.get("lineas_en_oc"),
            "proveedor_nuevo_nombre": out.get("proveedor_nuevo_nombre"),
        },
        valor_anterior=antes,
        valor_nuevo=despues,
    )
    return out


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/items/proveedor-bloque/deshacer/vista-previa")
def route_vista_previa_deshacer_proveedor(
    contrato_id: int,
    solicitud_id: int,
    current_user=Depends(get_current_user),
):
    from almacen_proveedor_bloque import vista_previa_deshacer_proveedor

    _check_contrato(current_user, contrato_id)
    if not (
        tiene_permiso_almacen(current_user, "editar")
        or puede_cambiar_proveedor_linea_aprobada(current_user)
    ):
        raise HTTPException(status_code=403, detail="No tiene permiso para deshacer el cambio de proveedor.")
    try:
        return vista_previa_deshacer_proveedor(contrato_id, solicitud_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/items/proveedor-bloque/deshacer")
def route_deshacer_proveedor_bloque(
    contrato_id: int,
    solicitud_id: int,
    body: DeshacerProveedorBloqueBody,
    current_user=Depends(get_current_user),
):
    from almacen_proveedor_bloque import ACCION_DESHACER, ejecutar_deshacer_proveedor

    _check_contrato(current_user, contrato_id)
    if not (
        tiene_permiso_almacen(current_user, "editar")
        or puede_cambiar_proveedor_linea_aprobada(current_user)
    ):
        raise HTTPException(status_code=403, detail="No tiene permiso para deshacer el cambio de proveedor.")
    try:
        out = ejecutar_deshacer_proveedor(
            contrato_id,
            solicitud_id,
            _uid(current_user),
            confirmar=bool(body.confirmar),
            ver_economicos=puede_ver_valores_economicos_almacen(current_user),
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    log_almacen(
        current_user,
        ACCION_DESHACER,
        "solicitud",
        solicitud_id,
        {
            "lineas_revertidas": out.get("lineas_revertidas"),
            "proveedor_volver": out.get("proveedor_volver"),
        },
        valor_anterior={"lineas": out.get("antes") or []},
        valor_nuevo=None,
    )
    return out


@router.patch("/{contrato_id}/solicitudes/{solicitud_id}/items/{item_id}/proveedor")
def route_cambiar_proveedor_linea_aprobada(
    contrato_id: int,
    solicitud_id: int,
    item_id: int,
    body: CambiarProveedorLineaBody,
    current_user=Depends(get_current_user),
):
    """Cambia el proveedor de una línea aprobada. La línea sigue aprobada."""
    _check_contrato(current_user, contrato_id)
    require_cambiar_proveedor_linea_aprobada(current_user)
    try:
        payload = body.model_dump(exclude_none=True)
        ver_eco = puede_ver_valores_economicos_almacen(current_user)
        result, meta = cambiar_proveedor_linea_aprobada(
            contrato_id,
            solicitud_id,
            item_id,
            _uid(current_user),
            payload,
            ver_economicos=ver_eco,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    if meta.get("cambio"):
        antes = dict(meta.get("antes") or {})
        despues = dict(meta.get("despues") or {})
        if not ver_eco:
            antes.pop("valor_compra_unitario", None)
            despues.pop("valor_compra_unitario", None)
        log_almacen(
            current_user,
            "CAMBIAR_PROVEEDOR_LINEA",
            "solicitud_item",
            item_id,
            {"solicitud_id": solicitud_id, "item_id": item_id},
            valor_anterior=antes,
            valor_nuevo=despues,
        )
    return result


@router.patch("/{contrato_id}/solicitudes/{solicitud_id}/items/{item_id}/proveedor-resumen")
def route_cambiar_proveedor_resumen(
    contrato_id: int,
    solicitud_id: int,
    item_id: int,
    body: CambiarProveedorLineaBody,
    current_user=Depends(get_current_user),
):
    """Cambia el proveedor guardado. La línea sigue en su solicitud y la OC no se toca."""
    from almacen_resumen import cambiar_proveedor_desde_resumen

    _check_contrato(current_user, contrato_id)
    try:
        meta = cambiar_proveedor_desde_resumen(
            contrato_id,
            solicitud_id,
            item_id,
            _uid(current_user),
            body.model_dump(exclude_none=True),
            current_user,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    if meta.get("cambio"):
        antes = dict(meta.get("antes") or {})
        despues = dict(meta.get("despues") or {})
        log_almacen(
            current_user,
            "CAMBIAR_PROVEEDOR_LINEA",
            "solicitud_item",
            item_id,
            {"solicitud_id": solicitud_id, "item_id": item_id, "origen": "resumen"},
            valor_anterior=antes,
            valor_nuevo=despues,
        )
    return meta


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/items/mapear-bloque")
def route_mapear_items_bloque(
    contrato_id: int,
    solicitud_id: int,
    body: MapearBloqueBody,
    current_user=Depends(get_current_user),
):
    """Asigna un insumo a varias líneas. Requiere Almacén · editar."""
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "editar")
    try:
        result = mapear_items_bloque(
            contrato_id,
            solicitud_id,
            _uid(current_user),
            body.item_ids,
            body.model_dump(exclude_none=True),
        )
        log_almacen(
            current_user, "MAPEAR_BLOQUE", "solicitud", solicitud_id,
            {
                "item_ids": body.item_ids,
                "insumo_id": body.insumo_id,
                "proveedor_seleccionado_id": body.proveedor_seleccionado_id,
                "proveedor_seleccionado_nombre": body.proveedor_seleccionado_nombre,
            },
            valor_anterior=None,
            valor_nuevo={
                "item_ids": body.item_ids,
                "insumo_id": body.insumo_id,
                "proveedor_seleccionado_id": body.proveedor_seleccionado_id,
                "proveedor_seleccionado_nombre": body.proveedor_seleccionado_nombre,
            },
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/items/aprobar-bloque")
def route_aprobar_items_bloque(
    contrato_id: int,
    solicitud_id: int,
    body: AprobarBloqueBody,
    current_user=Depends(get_current_user),
):
    """Aprueba varias líneas. Exige Almacén · validar. Informa las que no aplican."""
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "validar")
    try:
        result = aprobar_items_bloque(
            contrato_id,
            solicitud_id,
            _uid(current_user),
            body.item_ids,
        )
        log_almacen(
            current_user, "APROBAR_BLOQUE", "solicitud", solicitud_id,
            {"item_ids": body.item_ids},
            valor_anterior=None,
            valor_nuevo={"item_ids": body.item_ids},
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.patch("/{contrato_id}/solicitudes/{solicitud_id}/items/{item_id}/corregir-insumo")
def route_corregir_insumo_post_oc(
    contrato_id: int,
    solicitud_id: int,
    item_id: int,
    body: MapearItemGerencialBody,
    current_user=Depends(get_current_user),
):
    """Excepción post-OC: corregir insumo si no hay entradas (Gerencial + editar)."""
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "editar")
    if not es_contratista_gerencial(current_user):
        raise HTTPException(
            status_code=403,
            detail="Solo Contratista Gerencial puede corregir el insumo de una OC.",
        )
    try:
        payload = body.model_dump(exclude_none=True)
        result = corregir_insumo_item_post_oc(
            contrato_id,
            solicitud_id,
            item_id,
            _uid(current_user),
            payload,
        )
        log_almacen(
            current_user, "CORREGIR_INSUMO_OC", "solicitud", solicitud_id,
            {"item_id": item_id, **{k: payload.get(k) for k in ("insumo_id", "cantidad") if k in payload}},
            valor_anterior={"item_id": item_id},
            valor_nuevo={"item_id": item_id, **(payload or {})},
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/items/{item_id}/validar")
def route_validar_item_solicitud(
    contrato_id: int,
    solicitud_id: int,
    item_id: int,
    body: ValidarItemBody,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "validar")
    try:
        result = validar_item_solicitud(
            contrato_id,
            solicitud_id,
            item_id,
            _uid(current_user),
            body.accion,
            body.motivo,
        )
        accion_log = "APROBAR_ITEM" if (body.accion or "").lower().startswith("aprob") else "RECHAZAR_ITEM"
        log_almacen(
            current_user, accion_log, "solicitud_item", item_id,
            {"item_id": item_id, "solicitud_id": solicitud_id, "accion": body.accion, "motivo": body.motivo},
            valor_anterior={"item_id": item_id, "solicitud_id": solicitud_id, "estado_validacion": "pendiente"},
            valor_nuevo={
                "item_id": item_id,
                "solicitud_id": solicitud_id,
                "estado_validacion": "aprobado" if accion_log == "APROBAR_ITEM" else "rechazado",
                "motivo": body.motivo,
            },
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/aprobar-todos-items")
def route_aprobar_todos_items(
    contrato_id: int,
    solicitud_id: int,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "validar")
    try:
        result = aprobar_todos_items_solicitud(contrato_id, solicitud_id, _uid(current_user))
        log_almacen(
            current_user, "APROBAR_ITEMS", "solicitud", solicitud_id,
            {"accion": "aprobar_todos_items"},
            valor_anterior=None,
            valor_nuevo={"items_aprobados": True},
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/rechazar")
def route_rechazar_solicitud(
    contrato_id: int,
    solicitud_id: int,
    body: RechazarBody,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "validar")
    try:
        prev = _fetch_solicitud_head(contrato_id, solicitud_id)
        result = rechazar_solicitud(contrato_id, solicitud_id, _uid(current_user), body.motivo)
        log_almacen(
            current_user, "RECHAZAR", "solicitud", solicitud_id,
            {"motivo": body.motivo, "consecutivo": prev.get("consecutivo")},
            valor_anterior=snapshot_solicitud(prev),
            valor_nuevo=snapshot_solicitud(result),
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/rechazar-lineas")
def route_rechazar_lineas_solicitud(
    contrato_id: int,
    solicitud_id: int,
    body: RechazarLineasBody,
    current_user=Depends(get_current_user),
):
    """Rechaza solo las líneas enviadas. No rechaza el resto de la solicitud."""
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "validar")
    try:
        result = rechazar_lineas_seleccion(
            contrato_id, solicitud_id, _uid(current_user), body.item_ids, body.motivo,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    for item_id in result.get("lineas_rechazadas") or []:
        log_almacen(
            current_user,
            "RECHAZAR_LINEA",
            "solicitud_item",
            item_id,
            {"item_id": item_id, "solicitud_id": solicitud_id, "motivo": body.motivo},
            valor_anterior={"item_id": item_id, "estado_validacion": "pendiente"},
            valor_nuevo={
                "item_id": item_id,
                "estado_validacion": "rechazado",
                "motivo_rechazo_linea": body.motivo,
            },
        )
    return result


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/items/revocar-aprobacion")
def route_revocar_aprobacion_lineas(
    contrato_id: int,
    solicitud_id: int,
    body: RevocarAprobacionBody,
    current_user=Depends(get_current_user),
):
    """Revoca la aprobación de líneas seleccionadas → Pendiente. Validar o Desarrollador."""
    _check_contrato(current_user, contrato_id)
    if not (
        tiene_permiso_almacen(current_user, "validar")
        or es_desarrollador_almacen(current_user)
    ):
        raise HTTPException(
            status_code=403,
            detail="No tiene permiso para revocar la aprobación de las líneas.",
        )
    try:
        out = revocar_aprobacion_lineas(
            contrato_id,
            solicitud_id,
            _uid(current_user),
            body.item_ids,
            confirmar=bool(body.confirmar),
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    log_almacen(
        current_user,
        "REVOCAR_APROBACION",
        "solicitud",
        solicitud_id,
        {
            "item_ids": out.get("lineas_revocadas"),
            "lineas": out.get("lineas"),
        },
        valor_anterior={"lineas": out.get("antes") or []},
        valor_nuevo={
            "estado_validacion": "pendiente",
            "item_ids": out.get("lineas_revocadas"),
        },
    )
    return out


@router.get("/lineas/{item_id}/trazabilidad")
def route_trazabilidad_linea(
    item_id: int,
    current_user=Depends(get_current_user),
):
    """Ficha de la línea. Visible con Ver en Almacén o con acceso al módulo de Logs."""
    if not tiene_permiso_almacen(current_user, "ver"):
        try:
            from main import _cargo_puede_auditar_logs
            if not _cargo_puede_auditar_logs(current_user):
                require_permiso_almacen(current_user, "ver")
        except HTTPException:
            raise
        except Exception:
            require_permiso_almacen(current_user, "ver")
    try:
        data = trazabilidad_linea(
            item_id,
            ver_economicos=puede_ver_valores_economicos_almacen(current_user),
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    contrato_id = data.get("contrato_id")
    if contrato_id is not None:
        _check_contrato(current_user, int(contrato_id))
    return data


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/anular")
def route_anular_solicitud(
    contrato_id: int,
    solicitud_id: int,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    try:
        sol = _fetch_solicitud_head(contrato_id, solicitud_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    if not _puede_anular_solicitud(current_user, sol):
        raise HTTPException(
            status_code=403,
            detail="No tiene permiso (Almacén · eliminar) para anular esta solicitud.",
        )
    try:
        result = anular_solicitud(contrato_id, solicitud_id, _uid(current_user))
        log_almacen(
            current_user, "ANULAR", "solicitud", solicitud_id,
            {"estado_previo": sol.get("estado"), "deleted": result.get("deleted", False)},
            valor_anterior=snapshot_solicitud(sol),
            valor_nuevo=snapshot_solicitud(result if isinstance(result, dict) and result.get("estado") else None)
            or {"deleted": True, "id": solicitud_id},
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.delete("/{contrato_id}/solicitudes/items/{item_id}")
def route_eliminar_linea_solicitud(
    contrato_id: int,
    item_id: int,
    current_user=Depends(get_current_user),
):
    """Elimina una línea que no está en una orden de compra. Solo permiso Eliminar."""
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "eliminar")
    try:
        result = eliminar_linea_solicitud(contrato_id, item_id)
        log_almacen(
            current_user, "ELIMINAR", "solicitud_item", item_id,
            {"solicitud_id": result.get("solicitud_id")},
            valor_anterior=result.get("registro"),
            valor_nuevo={"deleted": True, "id": item_id},
        )
        result.pop("registro", None)
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.delete("/{contrato_id}/solicitudes/{solicitud_id}")
def route_eliminar_solicitud(
    contrato_id: int,
    solicitud_id: int,
    current_user=Depends(get_current_user),
):
    """Elimina una solicitud sin líneas en orden de compra. Solo permiso Eliminar."""
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "eliminar")
    try:
        result = eliminar_solicitud(contrato_id, solicitud_id)
        log_almacen(
            current_user, "ELIMINAR", "solicitud", solicitud_id,
            {"consecutivo": result.get("consecutivo")},
            valor_anterior=result.get("registro"),
            valor_nuevo={"deleted": True, "id": solicitud_id},
        )
        result.pop("registro", None)
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.delete("/{contrato_id}/solicitudes/{solicitud_id}/desarrollador")
def route_eliminar_solicitud_desarrollador(
    contrato_id: int,
    solicitud_id: int,
    current_user=Depends(get_current_user),
):
    """Eliminación permanente — solo cargo Desarrollador (limpieza de datos)."""
    _check_contrato(current_user, contrato_id)
    try:
        prev = _fetch_solicitud_head(contrato_id, solicitud_id)
        result = eliminar_solicitud_desarrollador(contrato_id, solicitud_id, current_user)
        log_almacen(
            current_user, "ELIMINAR_DEV", "solicitud", solicitud_id,
            {"deleted": True},
            valor_anterior=snapshot_solicitud(prev),
            valor_nuevo={"deleted": True, "id": solicitud_id},
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/solicitudes/items/{item_id}/cotizaciones")
def route_add_cotizacion(
    contrato_id: int,
    item_id: int,
    body: CotizacionBody,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "editar")
    try:
        return add_cotizacion(contrato_id, item_id, _uid(current_user), body.model_dump())
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.delete("/{contrato_id}/cotizaciones/{cotizacion_id}")
def route_delete_cotizacion(contrato_id: int, cotizacion_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "eliminar")
    try:
        delete_cotizacion(contrato_id, cotizacion_id)
        return {"ok": True}
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/ordenes-compra")
def route_list_oc(contrato_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    _require_almacen_o_entsal(current_user, "ver")
    return list_ordenes_compra(contrato_id)


@router.get("/{contrato_id}/ordenes-compra/buscar-por-pk")
def route_buscar_oc_por_pk(
    contrato_id: int,
    pk_id: str,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    _require_almacen_o_entsal(current_user, "ver")
    try:
        return buscar_ordenes_compra_por_pk(contrato_id, pk_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/ordenes-compra/contexto-por-pk")
def route_contexto_oc_por_pk(
    contrato_id: int,
    pk_id: str,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    _require_almacen_o_entsal(current_user, "ver")
    try:
        return contexto_ordenes_compra_por_pk(contrato_id, pk_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/ordenes-compra/buscar-vigentes")
def route_buscar_oc_vigentes(
    contrato_id: int,
    proveedor_id: int,
    insumo_id: int,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    _require_almacen_o_entsal(current_user, "ver")
    try:
        return buscar_ordenes_compra_vigentes(contrato_id, proveedor_id, insumo_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/ordenes-compra/{oc_id}")
def route_get_oc(contrato_id: int, oc_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    _require_almacen_o_entsal(current_user, "ver")
    try:
        return get_orden_compra(contrato_id, oc_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/proveedores/{proveedor_id}/insumos")
def route_insumos_por_proveedor(
    contrato_id: int,
    proveedor_id: int,
    q: str = "",
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    try:
        return list_insumos_por_proveedor(contrato_id, proveedor_id, q)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/entradas/ocr-remision")
async def route_ocr_remision(
    contrato_id: int,
    archivo: UploadFile = File(...),
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "crear")
    data = await archivo.read()
    mime = archivo.content_type or "application/octet-stream"
    return ocr_remision_entrada(data, mime)


@router.post("/{contrato_id}/ordenes-compra/{oc_id}/factura")
async def route_upload_factura(
    contrato_id: int,
    oc_id: int,
    archivo: UploadFile = File(...),
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    _require_almacen_o_entsal(current_user, "crear")
    data = await archivo.read()
    mime = archivo.content_type or "application/octet-stream"
    try:
        return upload_factura_oc(contrato_id, oc_id, data, archivo.filename or "factura.pdf", mime)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/ordenes-compra/{oc_id}/factura/download")
def route_download_factura(contrato_id: int, oc_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    _require_almacen_o_entsal(current_user, "ver")
    try:
        oc = get_orden_compra(contrato_id, oc_id)
        data, mime = download_soporte(oc.get("factura_blob_path"))
        fname = oc.get("factura_nombre") or "factura"
        return StreamingResponse(
            io.BytesIO(data),
            media_type=mime,
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/solicitudes/{solicitud_id}/ordenes-compra/pdf")
def route_download_pdf_ocs_solicitud(
    contrato_id: int,
    solicitud_id: int,
    current_user=Depends(get_current_user),
):
    """PDF con todas las OC de la solicitud, una por hoja. No es el correo al proveedor."""
    _check_contrato(current_user, contrato_id)
    _require_almacen_o_entsal(current_user, "exportar")
    try:
        data, fname = download_pdf_conjunto_solicitud(contrato_id, solicitud_id, _uid(current_user))
        safe_name = fname.replace('"', "'")
        return StreamingResponse(
            io.BytesIO(data),
            media_type="application/pdf",
            headers={"Content-Disposition": f'inline; filename="{safe_name}"'},
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    except Exception as exc:
        _log.exception("Error descargando PDF de OCs solicitud %s", solicitud_id)
        raise HTTPException(
            status_code=500,
            detail="No se pudo generar el PDF de la orden de compra.",
        ) from exc


@router.get("/{contrato_id}/ordenes-compra/{oc_id}/pdf/download")
def route_download_oc_pdf(contrato_id: int, oc_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    _require_almacen_o_entsal(current_user, "exportar")
    try:
        data, fname = download_pdf_oc(contrato_id, oc_id, _uid(current_user))
        safe_name = fname.replace('"', "'")
        return StreamingResponse(
            io.BytesIO(data),
            media_type="application/pdf",
            headers={"Content-Disposition": f'inline; filename="{safe_name}"'},
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc
    except Exception as exc:
        _log.exception("Error descargando PDF OC %s contrato %s", oc_id, contrato_id)
        raise HTTPException(
            status_code=500,
            detail="No se pudo generar el PDF de la orden de compra.",
        ) from exc


@router.post("/{contrato_id}/solicitudes/{solicitud_id}/ordenes-compra/regenerar-pdf")
def route_regenerar_pdf_ocs(
    contrato_id: int,
    solicitud_id: int,
    body: RegenerarPdfOcBody,
    current_user=Depends(get_current_user),
):
    """Reconstruye el PDF de las OC elegidas de esta solicitud. No cambia sus datos."""
    _check_contrato(current_user, contrato_id)
    require_regenerar_pdf_oc(current_user)
    ids = []
    for raw in body.orden_compra_ids or []:
        try:
            oc_id = int(raw)
        except (TypeError, ValueError):
            continue
        if oc_id not in ids:
            ids.append(oc_id)
    if not ids:
        raise HTTPException(status_code=400, detail="Seleccione al menos una orden de compra.")
    from almacen_oc_pdf_version import regenerar_pdfs_solicitud

    try:
        return regenerar_pdfs_solicitud(contrato_id, solicitud_id, ids, current_user)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/ordenes-compra/{oc_id}/pdf/versiones")
def route_listar_versiones_pdf_oc(contrato_id: int, oc_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_regenerar_pdf_oc(current_user)
    from almacen_oc_pdf_version import listar_versiones_pdf

    try:
        return listar_versiones_pdf(contrato_id, oc_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/ordenes-compra/{oc_id}/pdf/versiones/{version}/download")
def route_download_version_pdf_oc(
    contrato_id: int,
    oc_id: int,
    version: int,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_regenerar_pdf_oc(current_user)
    from almacen_oc_pdf_version import descargar_version_pdf

    try:
        data, fname = descargar_version_pdf(contrato_id, oc_id, version)
        safe_name = fname.replace('"', "'")
        return StreamingResponse(
            io.BytesIO(data),
            media_type="application/pdf",
            headers={"Content-Disposition": f'inline; filename="{safe_name}"'},
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/ordenes-compra/{oc_id}/pdf/reenvio-regenerado")
def route_reenvio_pdf_regenerado(
    contrato_id: int,
    oc_id: int,
    body: ReenvioPdfRegeneradoBody,
    current_user=Depends(get_current_user),
):
    """Reenvía, o deja sin reenviar, el PDF ya regenerado. No genera otro archivo."""
    _check_contrato(current_user, contrato_id)
    require_regenerar_pdf_oc(current_user)
    from almacen_oc_pdf_version import resolver_reenvio_pdf

    try:
        return resolver_reenvio_pdf(
            contrato_id,
            oc_id,
            current_user,
            reenviar=bool(body.reenviar),
            correo=(body.correo or "").strip() or None,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/ordenes-compra/{oc_id}/enviar-correo")
def route_reenviar_oc_correo(
    contrato_id: int,
    oc_id: int,
    body: ReenviarOcBody = ReenviarOcBody(),
    current_user=Depends(get_current_user),
):
    """Reintenta el correo de la OC o lo envía a un correo corregido. No regenera la orden."""
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "validar")
    require_generar_orden_compra_almacen(current_user)
    try:
        from almacen_oc_email import enviar_oc_por_correo

        result = enviar_oc_por_correo(
            contrato_id,
            oc_id,
            _uid(current_user),
            correo_override=(body.correo or "").strip() or None,
        )
        log_almacen(
            current_user, "ENVIAR_OC_PROVEEDOR", "orden_compra", oc_id,
            {
                "resultado": (result or {}).get("resultado"),
                "numero_oc": (result or {}).get("numero_oc"),
                "proveedor": (result or {}).get("proveedor_nombre"),
            },
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/entradas/proximo-numero-disposicion")
def route_proximo_numero_disposicion(contrato_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "crear")
    return preview_proximo_numero_disposicion(contrato_id)


@router.get("/{contrato_id}/entradas/disponibles-por-pk")
def route_entradas_disponibles_por_pk(
    contrato_id: int,
    pk_id: str,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    try:
        return entradas_disponibles_por_pk(contrato_id, pk_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/entradas/disponibles")
def route_entradas_disponibles(contrato_id: int, current_user=Depends(get_current_user)):
    """Líneas con saldo despachable (material-first / Salió material)."""
    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    return entradas_disponibles(contrato_id)


@router.get("/{contrato_id}/entradas")
def route_list_entradas(contrato_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    return list_entradas(contrato_id)


# ── Modo Retroactivo ─────────────────────────────────────────────────────────

class RetroHabilitacionBody(BaseModel):
    usuario_ids: List[int] = Field(..., min_length=1)
    desde: str
    hasta: str
    motivo: Optional[str] = None


class RetroAmpliarBody(BaseModel):
    hasta: str


class RetroValidarBody(BaseModel):
    entrada_ids: Optional[List[int]] = None
    salida_ids: Optional[List[int]] = None


@router.get("/{contrato_id}/retroactivo/estado")
def route_retroactivo_estado(contrato_id: int, current_user=Depends(get_current_user)):
    from almacen_retroactivo import estado_retroactivo_usuario

    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    return estado_retroactivo_usuario(
        supabase, contrato_id, _uid(current_user), current_user=current_user,
    )


@router.get("/{contrato_id}/retroactivo/habilitaciones")
def route_list_habilitaciones_retro(
    contrato_id: int,
    incluir_vencidas: bool = True,
    current_user=Depends(get_current_user),
):
    from almacen_retroactivo import list_habilitaciones, require_habilitar_modo_retroactivo

    _check_contrato(current_user, contrato_id)
    require_habilitar_modo_retroactivo(current_user)
    return list_habilitaciones(supabase, contrato_id, incluir_vencidas=incluir_vencidas)


@router.post("/{contrato_id}/retroactivo/habilitaciones")
def route_crear_habilitacion_retro(
    contrato_id: int,
    body: RetroHabilitacionBody,
    current_user=Depends(get_current_user),
):
    from almacen_retroactivo import crear_habilitacion, require_habilitar_modo_retroactivo

    _check_contrato(current_user, contrato_id)
    require_habilitar_modo_retroactivo(current_user)
    try:
        rows = crear_habilitacion(
            supabase,
            contrato_id,
            usuario_ids=body.usuario_ids,
            desde=body.desde,
            hasta=body.hasta,
            motivo=body.motivo,
            habilitado_por=_uid(current_user),
        )
        for r in rows:
            log_almacen(
                current_user, "HABILITAR_RETROACTIVO", "habilitacion_retroactivo", r.get("id"),
                {
                    "usuario_id": r.get("usuario_id"),
                    "desde": r.get("desde"),
                    "hasta": r.get("hasta"),
                    "motivo": r.get("motivo"),
                },
                valor_anterior=None,
                valor_nuevo=r,
            )
        return {"ok": True, "habilitaciones": rows}
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.patch("/{contrato_id}/retroactivo/habilitaciones/{hab_id}")
def route_ampliar_habilitacion_retro(
    contrato_id: int,
    hab_id: int,
    body: RetroAmpliarBody,
    current_user=Depends(get_current_user),
):
    from almacen_retroactivo import ampliar_habilitacion, require_habilitar_modo_retroactivo

    _check_contrato(current_user, contrato_id)
    require_habilitar_modo_retroactivo(current_user)
    try:
        prev = None
        try:
            prev_rows = (
                supabase.table("almacen_habilitacion_retroactivo")
                .select("*")
                .eq("id", hab_id)
                .eq("contrato_id", contrato_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            prev = prev_rows[0] if prev_rows else None
        except Exception:
            prev = None
        row = ampliar_habilitacion(
            supabase, contrato_id, hab_id, hasta=body.hasta, user_id=_uid(current_user),
        )
        log_almacen(
            current_user, "AMPLIAR_RETROACTIVO", "habilitacion_retroactivo", hab_id,
            {"hasta": body.hasta},
            valor_anterior=prev,
            valor_nuevo=row,
        )
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.delete("/{contrato_id}/retroactivo/habilitaciones/{hab_id}")
def route_revocar_habilitacion_retro(
    contrato_id: int,
    hab_id: int,
    current_user=Depends(get_current_user),
):
    from almacen_retroactivo import require_habilitar_modo_retroactivo, revocar_habilitacion

    _check_contrato(current_user, contrato_id)
    require_habilitar_modo_retroactivo(current_user)
    try:
        row = revocar_habilitacion(
            supabase, contrato_id, hab_id, user_id=_uid(current_user),
        )
        log_almacen(
            current_user, "REVOCAR_RETROACTIVO", "habilitacion_retroactivo", hab_id,
            {"revocado": True},
            valor_anterior=None,
            valor_nuevo=row,
        )
        return row
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/retroactivo/pendientes-count")
def route_retroactivo_pendientes_count(contrato_id: int, current_user=Depends(get_current_user)):
    from almacen_retroactivo import contar_pendientes_validacion, puede_validar_registros_retroactivos

    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    if not puede_validar_registros_retroactivos(current_user):
        return {"entradas": 0, "salidas": 0, "total": 0}
    return contar_pendientes_validacion(supabase, contrato_id)


@router.post("/{contrato_id}/retroactivo/validar")
def route_validar_retroactivo(
    contrato_id: int,
    body: RetroValidarBody,
    current_user=Depends(get_current_user),
):
    from almacen_retroactivo import require_validar_registros_retroactivos, validar_registros_retroactivos

    _check_contrato(current_user, contrato_id)
    require_validar_registros_retroactivos(current_user)
    try:
        out = validar_registros_retroactivos(
            supabase,
            contrato_id,
            validador_id=_uid(current_user),
            entrada_ids=body.entrada_ids,
            salida_ids=body.salida_ids,
        )
        log_almacen(
            current_user, "VALIDAR_RETROACTIVO", "retroactivo", None,
            {
                "entradas": out.get("entradas_validadas"),
                "salidas": out.get("salidas_validadas"),
            },
            valor_anterior=None,
            valor_nuevo=out,
        )
        return out
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/entradas/ocs-pendientes")
def route_ocs_pendientes_entrada(contrato_id: int, current_user=Depends(get_current_user)):
    """Tarjetas de OC con saldo para el registro tablet (consulta liviana + timing)."""
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "crear")
    return list_ocs_pendientes_tarjeta(
        contrato_id,
        ver_economicos=puede_ver_valores_economicos_almacen(current_user),
        include_timing=True,
    )


@router.get("/{contrato_id}/entradas/materiales-solicitados")
def route_materiales_solicitados_entrada(
    contrato_id: int,
    q: str = "",
    proveedor_id: Optional[int] = None,
    limit: int = 40,
    current_user=Depends(get_current_user),
):
    """Autocompletar: solo materiales que figuran en solicitudes del contrato."""
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "crear")
    return list_materiales_solicitados_contrato(
        contrato_id,
        q=q or "",
        proveedor_id=proveedor_id,
        limit=limit,
    )


@router.get("/{contrato_id}/entradas/proveedores-solicitados")
def route_proveedores_solicitados_entrada(
    contrato_id: int,
    q: str = "",
    insumo_id: Optional[int] = None,
    limit: int = 40,
    current_user=Depends(get_current_user),
):
    """Autocompletar: proveedores con solicitud/OC del contrato (filtrable por material)."""
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "crear")
    return list_proveedores_solicitados_contrato(
        contrato_id,
        q=q or "",
        insumo_id=insumo_id,
        limit=limit,
    )


# Rutas literales bajo /entradas/ (check-*, soportes-galeria) deben ir ANTES
# de la ruta parametrizada por id numérico; si no, FastAPI interpreta
# p. ej. "soportes-galeria" como entero y responde 422.
@router.post("/{contrato_id}/entradas/check-soporte-hash")
def route_check_entrada_soporte_hash(
    contrato_id: int,
    content_hash: str = Form(...),
    current_user=Depends(get_current_user),
):
    """Indica si el SHA-256 ya se usó como remisión o foto de descargue."""
    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    existing = lookup_entrada_soporte_hash(contrato_id, content_hash)
    if not existing:
        return {"exists": False}
    codigo = (existing.get("codigo_entrada") or "").strip()
    if not codigo and existing.get("entrada_id"):
        try:
            ent = get_entrada(contrato_id, int(existing["entrada_id"]), incluir_movimientos=False)
            codigo = (ent.get("codigo") or "").strip()
        except Exception:
            codigo = ""
    return {
        "exists": True,
        "entrada_id": existing.get("entrada_id"),
        "codigo_entrada": codigo or None,
        "tipo_soporte": existing.get("tipo_soporte"),
        "message": (
            f"Este archivo ya se usó en la entrada {codigo or existing.get('entrada_id')}. "
            "Cargue otro distinto."
        ),
    }


@router.get("/{contrato_id}/entradas/soportes-galeria")
def route_list_entrada_soportes_galeria(
    contrato_id: int,
    tipo: str = Query("remision"),
    current_user=Depends(get_current_user),
):
    """Galería del módulo: soportes de entradas (marcados en uso / Ent-…)."""
    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    items = list_entrada_soportes_galeria(contrato_id, tipo)
    return {"items": items, "tipo": (tipo or "remision").strip().lower()}


@router.post("/{contrato_id}/entradas/check-numero-remision")
def route_check_entrada_numero_remision(
    contrato_id: int,
    numero_documento: str = Form(...),
    proveedor_id: Optional[int] = Form(None),
    proveedor_nombre_texto: Optional[str] = Form(None),
    current_user=Depends(get_current_user),
):
    """Bloqueo: mismo N.º de remisión ya usado con el mismo proveedor."""
    from almacen_entrada_duplicados import mensaje_remision_duplicada
    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    existing = lookup_entrada_por_numero_remision(
        contrato_id,
        numero_documento,
        proveedor_id=proveedor_id,
        proveedor_nombre=proveedor_nombre_texto,
    )
    if not existing:
        return {"exists": False, "blocked": False}
    codigo = (existing.get("codigo_entrada") or "").strip() or str(existing.get("entrada_id") or "")
    return {
        "exists": True,
        "blocked": True,
        "entrada_id": existing.get("entrada_id"),
        "codigo_entrada": existing.get("codigo_entrada"),
        "numero_documento": existing.get("numero_documento"),
        "message": mensaje_remision_duplicada(codigo),
    }


@router.post("/{contrato_id}/entradas/check-similar-reciente")
async def route_check_entrada_similar_reciente(
    contrato_id: int,
    items_json: str = Form(...),
    orden_compra_id: Optional[int] = Form(None),
    current_user=Depends(get_current_user),
):
    """Confirmación suave: misma OC + mismos insumos/cantidades en ~10 min."""
    from almacen_entrada_duplicados import lookup_entrada_similar_reciente
    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    import json
    try:
        items = json.loads(items_json)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="items_json inválido") from exc
    sb = None
    try:
        from almacen_service import _sb
        sb = _sb()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    hit = lookup_entrada_similar_reciente(
        sb,
        contrato_id,
        orden_compra_id=orden_compra_id,
        items=items if isinstance(items, list) else [],
    )
    if not hit:
        return {"exists": False}
    return {"exists": True, **hit}


@router.get("/{contrato_id}/entradas/{entrada_id}")
def route_get_entrada(contrato_id: int, entrada_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    try:
        return get_entrada(contrato_id, entrada_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


class CompletarRevisionSalidaBody(BaseModel):
    receptor_usuario_id: Optional[int] = None
    pk_id: Optional[str] = None
    pk_id_id: Optional[int] = None
    tramo: Optional[str] = None
    costado: Optional[str] = None
    abscisa_inicial: Optional[str] = None
    abscisa_final: Optional[str] = None
    limpiar_marca: Optional[bool] = None
    quitar_marca: Optional[bool] = None
    confirmar: Optional[bool] = None
    forzar_limpiar: Optional[bool] = None


class CompletarRevisionEntradaBody(BaseModel):
    orden_compra_id: Optional[int] = None
    proveedor_id: Optional[int] = None
    confirmar: bool = True
    limpiar_marca: bool = True


@router.post("/{contrato_id}/entradas/{entrada_id}/salida-inmediata/completar")
def route_clear_salida_inmediata(
    contrato_id: int,
    entrada_id: int,
    current_user=Depends(get_current_user),
):
    """Quita la marca de salida inmediata pendiente (p. ej. si se cancela el aviso)."""
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "crear")
    try:
        return clear_salida_inmediata_pendiente(contrato_id, entrada_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/entradas/{entrada_id}/completar-revision")
def route_completar_revision_entrada(
    contrato_id: int,
    entrada_id: int,
    body: CompletarRevisionEntradaBody,
    current_user=Depends(get_current_user),
):
    """Completa una entrada «por revisar». Exige Validar en Entradas y Salidas."""
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "validar")
    try:
        prev = get_entrada(contrato_id, entrada_id, incluir_movimientos=False)
        result = completar_revision_entrada(
            contrato_id,
            entrada_id,
            _uid(current_user),
            body.model_dump(exclude_none=True),
        )
        log_almacen(
            current_user,
            "COMPLETAR_REVISION_ENTRADA",
            "entrada",
            entrada_id,
            {
                "orden_compra_id": body.orden_compra_id,
                "proveedor_id": body.proveedor_id,
            },
            valor_anterior={
                "por_revisar": prev.get("por_revisar"),
                "por_revisar_motivos": prev.get("por_revisar_motivos"),
                "orden_compra_id": prev.get("orden_compra_id"),
                "proveedor_id": prev.get("proveedor_id"),
            },
            valor_nuevo={
                "por_revisar": result.get("por_revisar"),
                "por_revisar_motivos": result.get("por_revisar_motivos"),
                "orden_compra_id": result.get("orden_compra_id"),
                "proveedor_id": result.get("proveedor_id"),
            },
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/entradas")
async def route_create_entrada(
    contrato_id: int,
    orden_compra_id: Optional[int] = Form(None),
    fecha_entrada: Optional[str] = Form(None),
    observaciones: Optional[str] = Form(None),
    items_json: str = Form(...),
    tipo: Optional[str] = Form("recibo"),
    numero_documento: Optional[str] = Form(None),
    proveedor_id: Optional[int] = Form(None),
    proveedor_nombre_texto: Optional[str] = Form(None),
    material_descripcion: Optional[str] = Form(None),
    unidad: Optional[str] = Form(None),
    insumo_id: Optional[int] = Form(None),
    pk_id: Optional[str] = Form(None),
    tramo: Optional[str] = Form(None),
    costado: Optional[str] = Form(None),
    abscisa_inicial: Optional[str] = Form(None),
    abscisa_final: Optional[str] = Form(None),
    placa: Optional[str] = Form(None),
    transportador: Optional[str] = Form(None),
    llegada_domicilio: Optional[str] = Form(None),
    salida_inmediata_pendiente: Optional[str] = Form(None),
    idempotency_key: Optional[str] = Form(None),
    confirm_posible_duplicado: Optional[str] = Form(None),
    remision_content_hash: Optional[str] = Form(None),
    material_content_hash: Optional[str] = Form(None),
    es_retroactivo: Optional[str] = Form(None),
    fecha_aproximada: Optional[str] = Form(None),
    remision: Optional[UploadFile] = File(None),
    material_foto: Optional[UploadFile] = File(None),
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    es_retro = str(es_retroactivo or "").strip().lower() in ("1", "true", "si", "yes")
    if es_retro:
        if not (
            tiene_permiso_entradas_salidas(current_user, "crear")
            or tiene_permiso_entradas_salidas(current_user, "editar")
            or es_desarrollador_almacen(current_user)
        ):
            raise HTTPException(
                status_code=403,
                detail="Se requiere Crear o Editar en Entradas y Salidas para modo Retroactivo.",
            )
    else:
        require_permiso_entradas_salidas(current_user, "crear")
    import json
    try:
        items = json.loads(items_json)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="items_json inválido") from exc
    tipo_norm = (tipo or "recibo").strip().lower()
    numero_norm = (numero_documento or "").strip()
    rem_data = rem_mime = rem_nombre = None
    if remision and remision.filename:
        rem_data = await remision.read()
        rem_mime = remision.content_type or "image/jpeg"
        rem_nombre = remision.filename
        if len(rem_data) > 300 * 1024:
            raise HTTPException(
                status_code=400,
                detail="El PDF o archivo de remisión no puede superar 300 KB. Use un archivo más liviano.",
            )
    mat_data = mat_mime = mat_nombre = None
    if material_foto and material_foto.filename:
        mat_data = await material_foto.read()
        mat_mime = material_foto.content_type or "image/jpeg"
        mat_nombre = material_foto.filename
        if len(mat_data) > 300 * 1024:
            raise HTTPException(
                status_code=400,
                detail="La foto del descargue no puede superar 300 KB.",
            )
    # Recibo: remisión + foto descargue obligatorias (única excepción a no bloquear).
    if tipo_norm == "recibo":
        if not rem_data:
            raise HTTPException(status_code=400, detail="La remisión (imagen o PDF) es obligatoria.")
        if not mat_data:
            raise HTTPException(status_code=400, detail="La foto del descargue es obligatoria.")
    body = {
        "orden_compra_id": orden_compra_id,
        "fecha_entrada": fecha_entrada,
        "observaciones": observaciones,
        "items": items,
        "tipo": tipo_norm,
        "numero_documento": numero_norm or None,
        "proveedor_id": proveedor_id,
        "proveedor_nombre_texto": (proveedor_nombre_texto or "").strip() or None,
        "material_descripcion": (material_descripcion or "").strip() or None,
        "unidad": (unidad or "").strip() or None,
        "insumo_id": insumo_id,
        "pk_id": pk_id,
        "tramo": tramo,
        "costado": costado,
        "abscisa_inicial": abscisa_inicial,
        "abscisa_final": abscisa_final,
        "placa": placa,
        "transportador": transportador,
        "llegada_domicilio": str(llegada_domicilio or "").strip().lower() in ("1", "true", "si", "yes"),
        "salida_inmediata_pendiente": str(salida_inmediata_pendiente or "").strip().lower()
        in ("1", "true", "si", "yes"),
        "idempotency_key": (idempotency_key or "").strip() or None,
        "confirm_posible_duplicado": str(confirm_posible_duplicado or "").strip().lower()
        in ("1", "true", "si", "yes"),
        "remision_content_hash": (remision_content_hash or "").strip() or None,
        "material_content_hash": (material_content_hash or "").strip() or None,
        "es_retroactivo": es_retro,
        "fecha_aproximada": str(fecha_aproximada or "").strip().lower() in ("1", "true", "si", "yes"),
        "_current_user": current_user,
    }
    try:
        result = create_entrada(
            contrato_id, _uid(current_user), body,
            remision_data=rem_data, remision_nombre=rem_nombre, remision_mime=rem_mime,
            material_foto_data=mat_data, material_foto_nombre=mat_nombre, material_foto_mime=mat_mime,
        )
        # Log en segundo plano: no bloquea la confirmación al usuario.
        def _log_crear_entrada_bg() -> None:
            try:
                cab = snapshot_entrada_cabecera(result)
                items = result.get("items") or []
                if items:
                    for it in items:
                        ei_id = it.get("id")
                        if ei_id is None:
                            continue
                        log_almacen(
                            current_user, "CREAR", "entrada_item", ei_id,
                            {
                                "entrada_id": result.get("id"),
                                "numero_entrada": result.get("numero_entrada"),
                                "material_descripcion": it.get("material_descripcion"),
                            },
                            valor_anterior=None,
                            valor_nuevo=snapshot_entrada_item(it, result),
                        )
                else:
                    log_almacen(
                        current_user, "CREAR", "entrada", result.get("id"),
                        {"numero_entrada": result.get("numero_entrada")},
                        valor_anterior=None,
                        valor_nuevo=cab,
                    )
            except Exception as exc:
                logging.getLogger(__name__).warning("Log CREAR entrada en background: %s", exc)

        import threading
        threading.Thread(target=_log_crear_entrada_bg, daemon=True).start()
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.delete("/{contrato_id}/entradas/{entrada_id}")
def route_eliminar_entrada(contrato_id: int, entrada_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "eliminar")
    try:
        prev = get_entrada(contrato_id, entrada_id, incluir_movimientos=False)
        result = eliminar_entrada(contrato_id, entrada_id, ent_prefetched=prev)
        log_almacen(
            current_user, "ELIMINAR", "entrada", entrada_id,
            {"numero_entrada": prev.get("numero_entrada")},
            valor_anterior=registro_completo(prev),
            valor_nuevo={"deleted": True, "id": entrada_id},
        )
        for it in prev.get("items") or []:
            ei_id = it.get("id")
            if ei_id is None:
                continue
            log_almacen(
                current_user, "ELIMINAR", "entrada_item", ei_id,
                {"entrada_id": entrada_id},
                valor_anterior=snapshot_entrada_item(it, prev),
                valor_nuevo={"deleted": True, "id": ei_id},
            )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/entradas/{entrada_id}/remision/download")
def route_download_remision(contrato_id: int, entrada_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    try:
        ent = get_entrada(contrato_id, entrada_id)
        data, mime = download_soporte(ent.get("remision_blob_path"))
        fname = ent.get("remision_nombre") or "remision"
        return StreamingResponse(
            io.BytesIO(data),
            media_type=mime,
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/entradas/{entrada_id}/material-foto/download")
def route_download_material_foto(contrato_id: int, entrada_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    try:
        ent = get_entrada(contrato_id, entrada_id)
        path = ent.get("material_foto_blob_path")
        if not path:
            raise ValueError("Esta entrada no tiene foto del material.")
        data, mime = download_soporte(path)
        fname = ent.get("material_foto_nombre") or "material.jpg"
        return StreamingResponse(
            io.BytesIO(data),
            media_type=mime,
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/entradas/{entrada_id}/disposicion/download")
def route_download_disposicion(contrato_id: int, entrada_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_exportar_o_crear_entradas_salidas(current_user)
    try:
        data, fname = download_disposicion_pdf(contrato_id, entrada_id)
        return StreamingResponse(
            io.BytesIO(data),
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


class SalidaItemBody(BaseModel):
    entrada_item_id: Optional[int] = None
    cantidad_salida: float = Field(..., gt=0)
    material_descripcion: Optional[str] = None
    unidad: Optional[str] = None
    insumo_id: Optional[int] = None
    presupuesto_id: Optional[int] = None


class SalidaCreateBody(BaseModel):
    receptor_usuario_id: Optional[int] = None
    fecha_hora_salida: Optional[str] = None
    pk_id: Optional[str] = None
    pk_id_id: Optional[int] = None
    tramo: Optional[str] = None
    costado: Optional[str] = None
    abscisa_inicial: Optional[str] = None
    abscisa_final: Optional[str] = None
    # Compat: una sola línea.
    entrada_item_id: Optional[int] = None
    cantidad_salida: Optional[float] = Field(None, gt=0)
    # Salida sin entrada (solo con flag sin_restricciones_consistencia).
    material_descripcion: Optional[str] = None
    unidad: Optional[str] = None
    insumo_id: Optional[int] = None
    presupuesto_id: Optional[int] = None
    # Multi-línea: varias filas en un mismo registro.
    items: Optional[List[SalidaItemBody]] = None
    observaciones: Optional[str] = None
    es_retroactivo: Optional[bool] = False
    fecha_aproximada: Optional[bool] = False


class SalidaCantidadUpdateBody(BaseModel):
    cantidad_salida: float = Field(..., gt=0)


@router.get("/{contrato_id}/usuarios-receptor-obra")
def route_usuarios_receptor_obra(
    contrato_id: int,
    q: str = "",
    limit: int = 30,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    return list_usuarios_receptor_obra(contrato_id, q, min(limit, 50))


@router.get("/{contrato_id}/salidas")
def route_list_salidas(contrato_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    return list_salidas(contrato_id)


@router.get("/{contrato_id}/salidas/por-revisar/count")
def route_count_salidas_por_revisar(contrato_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    return {"count": count_salidas_por_revisar(contrato_id)}


@router.get("/{contrato_id}/por-regularizar")
def route_list_por_regularizar(contrato_id: int, current_user=Depends(get_current_user)):
    """Panel «Por regularizar». Exige Validar en Entradas y Salidas."""
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "validar")
    return list_por_regularizar(contrato_id)


class RegularizarEntradaBody(BaseModel):
    orden_compra_id: Optional[int] = None


class RegularizarSalidaBody(BaseModel):
    entrada_item_id: Optional[int] = None


@router.post("/{contrato_id}/entradas/{entrada_id}/regularizar")
def route_regularizar_entrada(
    contrato_id: int,
    entrada_id: int,
    body: RegularizarEntradaBody,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "validar")
    try:
        return regularizar_entrada(
            contrato_id,
            entrada_id,
            _uid(current_user),
            body.model_dump(exclude_none=True),
            current_user=current_user,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/salidas/{salida_id}/regularizar")
def route_regularizar_salida(
    contrato_id: int,
    salida_id: int,
    body: RegularizarSalidaBody,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "validar")
    try:
        return regularizar_salida(
            contrato_id,
            salida_id,
            _uid(current_user),
            body.model_dump(exclude_none=True),
            current_user=current_user,
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/salidas/{salida_id}/completar-revision")
def route_completar_revision_salida(
    contrato_id: int,
    salida_id: int,
    body: CompletarRevisionSalidaBody,
    current_user=Depends(get_current_user),
):
    """Completa una salida «por revisar». Exige Validar en Entradas y Salidas."""
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "validar")
    try:
        prev = get_salida(contrato_id, salida_id)
        result = completar_revision_salida(
            contrato_id,
            salida_id,
            _uid(current_user),
            body.model_dump(exclude_none=True),
        )
        log_almacen(
            current_user,
            "COMPLETAR_REVISION_SALIDA",
            "salida",
            salida_id,
            {
                "receptor_usuario_id": body.receptor_usuario_id,
                "pk_id": body.pk_id,
            },
            valor_anterior={
                "por_revisar": prev.get("por_revisar"),
                "por_revisar_motivos": prev.get("por_revisar_motivos"),
                "receptor_usuario_id": prev.get("receptor_usuario_id"),
                "pk_id": prev.get("pk_id"),
            },
            valor_nuevo={
                "por_revisar": result.get("por_revisar"),
                "por_revisar_motivos": result.get("por_revisar_motivos"),
                "receptor_usuario_id": result.get("receptor_usuario_id"),
                "pk_id": result.get("pk_id"),
            },
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/salidas/devolvibles-por-pk")
def route_salidas_devolvibles_por_pk(
    contrato_id: int,
    pk_id: str = Query(..., min_length=1),
    current_user=Depends(get_current_user),
):
    """Debe ir antes de /salidas/{salida_id} para no capturar el path como id."""
    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    try:
        return salidas_devolvibles_por_pk(contrato_id, pk_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/salidas/{salida_id}")
def route_get_salida(contrato_id: int, salida_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    try:
        return get_salida(contrato_id, salida_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.post("/{contrato_id}/salidas")
def route_create_salida(contrato_id: int, body: SalidaCreateBody, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    if body.es_retroactivo:
        if not (
            tiene_permiso_entradas_salidas(current_user, "crear")
            or tiene_permiso_entradas_salidas(current_user, "editar")
            or es_desarrollador_almacen(current_user)
        ):
            raise HTTPException(
                status_code=403,
                detail="Se requiere Crear o Editar en Entradas y Salidas para modo Retroactivo.",
            )
    else:
        require_permiso_entradas_salidas(current_user, "crear")
    try:
        payload = body.dict()
        if body.items:
            payload["items"] = [it.dict() for it in body.items]
        payload["_current_user"] = current_user
        result = create_salida(contrato_id, _uid(current_user), payload)
        snap = snapshot_salida(result)
        log_almacen(
            current_user, "CREAR", "salida", result.get("id"),
            {
                "numero_salida": result.get("numero_salida"),
                "entrada_item_id": result.get("entrada_item_id"),
                "salidas_creadas": result.get("salidas_creadas") or 1,
            },
            valor_anterior=None,
            valor_nuevo=snap,
        )
        # Historial por línea de entrada asociada (una o varias del lote).
        salidas_log = result.get("salidas") if isinstance(result.get("salidas"), list) else [result]
        for sal in salidas_log:
            ei_id = sal.get("entrada_item_id")
            if ei_id is None:
                continue
            log_almacen(
                current_user, "DESPACHO", "entrada_item", ei_id,
                {
                    "salida_id": sal.get("id"),
                    "numero_salida": sal.get("numero_salida"),
                    "cantidad_salida": sal.get("cantidad_salida"),
                },
                valor_anterior=None,
                valor_nuevo={
                    "salida_id": sal.get("id"),
                    "cantidad_salida": sal.get("cantidad_salida"),
                    "pk_id": sal.get("pk_id") or result.get("pk_id"),
                },
            )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.patch("/{contrato_id}/salidas/{salida_id}/cantidad")
def route_update_salida_cantidad(
    contrato_id: int,
    salida_id: int,
    body: SalidaCantidadUpdateBody,
    current_user=Depends(get_current_user),
):
    """Edición sensible: solo Contratista Gerencial o Desarrollador."""
    _check_contrato(current_user, contrato_id)
    require_editar_cantidad_salida_almacen(current_user)
    try:
        result = update_salida_cantidad(contrato_id, salida_id, body.cantidad_salida)
        anterior = result.get("cantidad_salida_anterior")
        nuevo = result.get("cantidad_salida")
        registrar_log(
            current_user,
            "EDITAR",
            "ALMACEN",
            "salida",
            salida_id,
            {
                "campo": "cantidad_salida",
                "entrada_item_id": result.get("entrada_item_id"),
                "numero_salida": result.get("numero_salida"),
            },
            valor_anterior={"cantidad_salida": anterior},
            valor_nuevo={"cantidad_salida": nuevo},
        )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.delete("/{contrato_id}/salidas/{salida_id}")
def route_eliminar_salida(contrato_id: int, salida_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "eliminar")
    try:
        prev = get_salida(contrato_id, salida_id)
        result = eliminar_salida(contrato_id, salida_id, sal_prefetched=prev)
        log_almacen(
            current_user, "ELIMINAR", "salida", salida_id,
            {"numero_salida": prev.get("numero_salida")},
            valor_anterior=registro_completo(prev),
            valor_nuevo={"deleted": True, "id": salida_id},
        )
        ei_id = prev.get("entrada_item_id")
        if ei_id is not None:
            log_almacen(
                current_user, "REVERTIR_DESPACHO", "entrada_item", ei_id,
                {"salida_id": salida_id},
                valor_anterior=snapshot_salida(prev),
                valor_nuevo={"salida_eliminada": salida_id},
            )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/salidas/{salida_id}/recibo/download")
def route_download_salida_pdf(contrato_id: int, salida_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_exportar_o_crear_entradas_salidas(current_user)
    try:
        data, fname = download_salida_pdf(contrato_id, salida_id)
        return StreamingResponse(
            io.BytesIO(data),
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except ValueError as exc:
        raise _http_value_error(exc) from exc


class DevolucionCreateBody(BaseModel):
    receptor_usuario_id: int
    fecha_hora_devolucion: Optional[str] = None
    pk_id: str = Field(..., min_length=1)
    pk_id_id: Optional[int] = None
    tramo: Optional[str] = None
    costado: str = Field(..., min_length=1)
    abscisa_inicial: str = Field(..., min_length=1)
    abscisa_final: str = Field(..., min_length=1)
    salida_id: int
    cantidad: float = Field(..., gt=0)
    observaciones: Optional[str] = None


@router.get("/{contrato_id}/devoluciones")
def route_list_devoluciones(contrato_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_lectura_entradas_salidas(current_user)
    return list_devoluciones(contrato_id)


@router.post("/{contrato_id}/devoluciones")
def route_create_devolucion(contrato_id: int, body: DevolucionCreateBody, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "crear")
    try:
        salida_prev = get_salida(contrato_id, int(body.salida_id))
        result = create_devolucion(contrato_id, _uid(current_user), body.dict())
        snap_dev = snapshot_devolucion({
            **result,
            "entrada_item_id": salida_prev.get("entrada_item_id"),
        })
        log_almacen(
            current_user, "CREAR", "devolucion", result.get("id"),
            {
                "salida_id": body.salida_id,
                "entrada_item_id": salida_prev.get("entrada_item_id"),
            },
            valor_anterior=None,
            valor_nuevo=snap_dev,
        )
        # Antes/después en la salida (devuelto / neto).
        dev_antes = float(salida_prev.get("cantidad_devuelta") or 0)
        qty = float(result.get("cantidad") or body.cantidad or 0)
        sal_despues = {
            **snapshot_salida(salida_prev),
            "cantidad_devuelta": round(dev_antes + qty, 4),
            "cantidad_neta": max(
                0.0,
                round(float(salida_prev.get("cantidad_salida") or 0) - (dev_antes + qty), 4),
            ),
        }
        log_almacen(
            current_user, "DEVOLUCION", "salida", body.salida_id,
            {"devolucion_id": result.get("id"), "cantidad": qty},
            valor_anterior=snapshot_salida(salida_prev),
            valor_nuevo=sal_despues,
        )
        ei_id = salida_prev.get("entrada_item_id")
        if ei_id is not None:
            log_almacen(
                current_user, "DEVOLUCION", "entrada_item", ei_id,
                {
                    "devolucion_id": result.get("id"),
                    "salida_id": body.salida_id,
                    "cantidad": qty,
                },
                valor_anterior={"cantidad_devuelta_salida": dev_antes},
                valor_nuevo={"cantidad_devuelta_salida": round(dev_antes + qty, 4), "cantidad": qty},
            )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.delete("/{contrato_id}/devoluciones/{devolucion_id}")
def route_eliminar_devolucion(
    contrato_id: int,
    devolucion_id: int,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_permiso_entradas_salidas(current_user, "eliminar")
    try:
        prev = get_devolucion(contrato_id, devolucion_id)
        salida_id = prev.get("salida_id")
        # Snapshot de salida ANTES del delete (evita un get_salida extra tras borrar).
        sal_antes = None
        if salida_id is not None:
            try:
                sal_antes = get_salida(contrato_id, int(salida_id))
            except ValueError:
                sal_antes = None

        result = eliminar_devolucion(
            contrato_id, devolucion_id, dev_prefetched=prev,
        )
        log_almacen(
            current_user, "ELIMINAR", "devolucion", devolucion_id,
            {
                "salida_id": prev.get("salida_id"),
                "entrada_item_id": prev.get("entrada_item_id"),
                "numero_devolucion": prev.get("numero_devolucion"),
            },
            valor_anterior=registro_completo(prev),
            valor_nuevo={"deleted": True, "id": devolucion_id},
        )
        if sal_antes is not None and salida_id is not None:
            qty = float(prev.get("cantidad") or 0)
            dev_antes = float(sal_antes.get("cantidad_devuelta") or 0)
            sal_despues = {
                **snapshot_salida(sal_antes),
                "cantidad_devuelta": max(0.0, round(dev_antes - qty, 4)),
                "cantidad_neta": max(
                    0.0,
                    round(float(sal_antes.get("cantidad_salida") or 0) - max(0.0, dev_antes - qty), 4),
                ),
            }
            log_almacen(
                current_user, "REVERTIR_DEVOLUCION", "salida", salida_id,
                {"devolucion_id": devolucion_id, "cantidad": prev.get("cantidad")},
                valor_anterior={
                    **snapshot_salida(sal_antes),
                    "cantidad_devuelta_antes_delete": dev_antes,
                },
                valor_nuevo=sal_despues,
            )
        return result
    except ValueError as exc:
        raise _http_value_error(exc) from exc


@router.get("/{contrato_id}/inventario/graficos")
def route_inventario_graficos(
    contrato_id: int,
    capitulo: Optional[str] = Query(None),
    item: Optional[str] = Query(None),
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    return get_inventario_graficos(contrato_id, capitulo=capitulo, item=item)


@router.get("/{contrato_id}/inventario/arbol")
def route_inventario_arbol(
    contrato_id: int,
    refresh: bool = False,
    current_user=Depends(get_current_user),
):
    """Tabla Excel del inventario: capítulo → ítem → insumo → OC + resumen."""
    from almacen_inventario_arbol import invalidar_cache_inventario_arbol

    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    if refresh:
        invalidar_cache_inventario_arbol(contrato_id)
    data = list_inventario_arbol(contrato_id)
    if not puede_ver_valores_economicos_almacen(current_user):
        # Ocultar montos unitarios / valores monetarios.
        for it in data.get("items") or []:
            it["vu_cobro"] = None
            it["vu_costo"] = None
            it["utilidad"] = None
            it["rentabilidad_pct"] = None
            it["valor_entradas"] = None
            it["valor_salidas"] = None
            it["valor_stock"] = None
            it["stock"] = None
            it["saldo_por_consumir"] = None
            for ins in it.get("insumos") or []:
                ins["vu_costo"] = None
                ins["costo_contribucion"] = None
                ins["valor_entradas"] = None
                ins["valor_salidas"] = None
                ins["valor_stock"] = None
                ins["stock"] = None
                ins["valor_negociado_total"] = None
                ins["saldo_por_consumir"] = None
                for oc in ins.get("ordenes_compra") or []:
                    oc["valor_unitario"] = None
                    oc["valor_entradas"] = None
                    oc["valor_salidas"] = None
                    oc["valor_stock"] = None
            for oc in it.get("ordenes_compra") or []:
                oc["valor_unitario"] = None
                oc["valor_entradas"] = None
                oc["valor_salidas"] = None
                oc["valor_stock"] = None
        for cap in data.get("capitulos") or []:
            cap["valor_entradas"] = None
            cap["valor_salidas"] = None
            cap["valor_stock"] = None
            cap["stock"] = None
            cap["saldo_por_consumir"] = None
            for it in cap.get("items") or []:
                it["vu_cobro"] = None
                it["vu_costo"] = None
                it["utilidad"] = None
                it["rentabilidad_pct"] = None
                it["valor_entradas"] = None
                it["valor_salidas"] = None
                it["valor_stock"] = None
                it["stock"] = None
                it["saldo_por_consumir"] = None
                for ins in it.get("insumos") or []:
                    ins["vu_costo"] = None
                    ins["costo_contribucion"] = None
                    ins["valor_entradas"] = None
                    ins["valor_salidas"] = None
                    ins["valor_stock"] = None
                    ins["stock"] = None
                    ins["valor_negociado_total"] = None
                    ins["saldo_por_consumir"] = None
                    for oc in ins.get("ordenes_compra") or []:
                        oc["valor_unitario"] = None
                        oc["valor_entradas"] = None
                        oc["valor_salidas"] = None
                        oc["valor_stock"] = None
                for oc in it.get("ordenes_compra") or []:
                    oc["valor_unitario"] = None
                    oc["valor_entradas"] = None
                    oc["valor_salidas"] = None
                    oc["valor_stock"] = None
        data["resumen"] = {
            **(data.get("resumen") or {}),
            "valor_stock": None,
            "valor_entradas": None,
            "valor_salidas": None,
            "economicos_ocultos": True,
        }
    return data


@router.get("/{contrato_id}/inventario")
def route_inventario(contrato_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    return list_inventario(contrato_id)


@router.get("/{contrato_id}/inventario/{presupuesto_id}/movimientos")
def route_movimientos(
    contrato_id: int,
    presupuesto_id: int,
    material: Optional[str] = None,
    current_user=Depends(get_current_user),
):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    return list_movimientos(contrato_id, presupuesto_id, material)


@router.get("/{contrato_id}/inventario/export/excel")
def route_export_inventario(contrato_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_permiso_almacen(current_user, "exportar")
    ct = (
        supabase.table("contratos")
        .select("numero")
        .eq("id", contrato_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    numero = ct[0].get("numero") if ct else ""
    xbytes = build_inventario_xlsx(contrato_id, numero or "")
    fname = f"inventario_almacen_{contrato_id}.xlsx"
    return StreamingResponse(
        io.BytesIO(xbytes),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/{contrato_id}/alertas-vencimiento")
def route_alertas(contrato_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    return alertas_vencimiento(contrato_id)


@router.get("/{contrato_id}/expedientes/{oc_id}")
def route_expediente(contrato_id: int, oc_id: int, current_user=Depends(get_current_user)):
    _check_contrato(current_user, contrato_id)
    require_lectura_almacen(current_user)
    try:
        return get_expediente(contrato_id, oc_id)
    except ValueError as exc:
        raise _http_value_error(exc) from exc
