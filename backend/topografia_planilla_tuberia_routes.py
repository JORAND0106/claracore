"""Rutas HTTP — Planillas de Tubería (ALCANTARILLA / FILTRO)."""
from __future__ import annotations

import base64
import hashlib
import io
import logging
import re
from datetime import datetime, timezone
from typing import Any, Literal, Optional
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field

from main import _es_desarrollador, _require_contract_access, get_current_user, supabase
from topografia_audit import (
    ENTIDAD_PLANILLA_TUBERIA,
    contar_campos_modificados,
    log_topo,
    snapshot_edicion_planilla_tuberia,
    snapshot_planilla_tuberia,
)
from topografia_permissions import require_permiso_topografia, require_topo_puede_validar_nivel
from topografia_planilla_tuberia import (
    FILAS_INICIALES_CARTERA,
    ITEMS_CANTIDADES,
    ITEMS_DESCUENTOS_ALCANTARILLA,
    ITEMS_DESCUENTOS_FILTRO,
    MAX_FOTOS_POR_LINEA,
    RELACIONES_ATRAQUE,
    TIPOS_PLANILLA,
    abscisas_extremos_cartera,
    aplicar_firmas_validacion_export,
    calcular_planilla_completa,
    conservar_links_sicoe_vigentes,
    contar_planillas_sin_reporte_vigente,
    ids_reporte_enlazados,
    links_sicoe_meta_planilla,
    reportes_sicoe_para_listado,
    construir_fila_consolidado,
    html_pie_firmas_planilla,
    filtrar_descuentos_manuales_por_tipo,
    es_codigo_desc_otros,
    lineas_planilla_a_registros_sicoe,
    mapa_lineas_sicoe_por_origen,
    mensaje_faltan_evidencias,
    migrar_filas_campo_al_cambiar_tipo,
    normalizar_evidencias_fotograficas,
    normalizar_margen_sicoe,
    origen_key_linea_sicoe,
    patch_so_registro_desde_linea_planilla,
    presentar_calculo_resumen_2dec,
    puntos_topograficos_desde_planilla,
    nombre_archivo_planilla_tuberia,
    nombre_triturado_por_tipo,
    redondear_costo_directo_sicoe,
    resolver_lineas_por_origenes_seleccionados,
    validar_cartera_campo,
    validar_evidencias_fotograficas,
)
from topo_crs import gk_bogota_to_wgs84

logger = logging.getLogger("claracore.topo.planilla_tuberia")
router = APIRouter(tags=["topografia-planillas-tuberia"])

ESTADOS_VALIDACION_PT = frozenset({"Aprobado", "Pendiente", "Rechazado"})


class ValidarPlanillaTuberiaBody(BaseModel):
    estado: Literal["Aprobado", "Pendiente", "Rechazado"]
    comentario_data: Optional[dict] = None


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _uid(user) -> int:
    """ID numérico de public.usuarios (JWT sub), no UUID."""
    raw = (user or {}).get("sub") or (user or {}).get("id")
    try:
        return int(raw)
    except (TypeError, ValueError) as exc:
        raise HTTPException(401, "Token inválido: usuario_id no numérico") from exc


def _row(table: str, **eq) -> Optional[dict]:
    q = supabase.table(table).select("*")
    for k, v in eq.items():
        q = q.eq(k, v)
    data = q.limit(1).execute().data or []
    return data[0] if data else None


def _perm(user, accion: str, contrato_id=None) -> None:
    require_permiso_topografia(user, accion, contrato_id=contrato_id)  # type: ignore[arg-type]


def _assert_editable(p: dict) -> None:
    """Bloquea datos de topografía de una planilla aprobada. No aplica a precios ni reportes."""
    if _planilla_tuberia_sellada(p):
        raise HTTPException(409, "Planilla aprobada: los datos de topografía no se editan.")


def _fecha_hora_colombia() -> str:
    """Fecha y hora de Colombia, sin fracciones de segundo."""
    try:
        from zoneinfo import ZoneInfo
        ahora = datetime.now(ZoneInfo("America/Bogota"))
    except Exception:
        ahora = datetime.now(timezone.utc)
    return ahora.strftime("%Y-%m-%d %H:%M:%S")


def _calculo_para_vinculo_reporte(planilla: dict, filas: list, descuentos: list) -> dict:
    """En planilla aprobada usa la instantánea congelada; no recalcula ni la reescribe."""
    if _planilla_tuberia_sellada(planilla):
        from topografia_planilla_tuberia_motor import snapshot_completo
        snap = planilla.get("calculo_snapshot")
        if snapshot_completo(snap):
            return dict(snap)
    return _calcular(planilla, filas, descuentos)


def _firma_nivel_ya_registrada(row: dict, nivel: int) -> bool:
    """True si el nivel ya tiene firmante (usuario_id) guardado."""
    raw = (row or {}).get(f"nivel{nivel}_usuario_id")
    if raw is None:
        return False
    return str(raw).strip() != ""


def _aplicar_firma_nivel_en_update(
    update: dict[str, Any],
    row: dict,
    nivel: int,
    *,
    uid: int,
    now: str,
    current_user,
) -> bool:
    """Escribe usuario/fecha del nivel. Si Desarrollador y ya hay firma, la conserva.

    Returns True cuando se conservó la firma previa (no se sobrescribió).
    """
    key_uid = f"nivel{nivel}_usuario_id"
    key_fecha = f"nivel{nivel}_fecha"
    if _firma_nivel_ya_registrada(row, nivel) and _es_desarrollador(current_user):
        update[key_uid] = row.get(key_uid)
        update[key_fecha] = row.get(key_fecha)
        return True
    update[key_uid] = uid
    update[key_fecha] = now
    return False


def _assert_version(p: dict, version: int) -> None:
    actual = int(p.get("version") or 1)
    if int(version) != actual:
        raise HTTPException(409, f"Conflicto de versión: esperaba {actual}, recibió {version}.")


class CrearBody(BaseModel):
    tipo: str = "ALCANTARILLA"
    nombre: Optional[str] = None
    pk_id: Optional[str] = None
    costado: Optional[str] = None


class ParamsBody(BaseModel):
    version: int
    tipo: Optional[str] = None
    nombre: Optional[str] = None
    pk_id: Optional[str] = None
    costado: Optional[str] = None
    abscisa_inicial_txt: Optional[str] = None
    abscisa_final_txt: Optional[str] = None
    diametro_m: Optional[float] = None
    espesor_m: Optional[float] = None
    ancho_excavacion_m: Optional[float] = None
    relacion_atraque: Optional[str] = None
    material: Optional[str] = None
    norte_ref: Optional[float] = None
    este_ref: Optional[float] = None
    # Amplía cabecera XLSM sin migrar columnas: geo final, cama, partes, contrato.
    meta_cabecera: Optional[dict[str, Any]] = None
    firmas: Optional[dict[str, Any]] = None


class FilaBody(BaseModel):
    orden: int
    abscisa: Optional[float] = None
    terreno_natural: Optional[float] = None
    subrasante_via: Optional[float] = None
    terminado_filtro: Optional[float] = None
    cota_lomo: Optional[float] = None
    cota_fondo_excavacion: Optional[float] = None
    norte: Optional[float] = None
    este: Optional[float] = None
    observacion: Optional[str] = None


class DescBody(BaseModel):
    codigo: str
    cantidad: float = 0
    nota: Optional[str] = None
    long: Optional[float] = None
    ancho: Optional[float] = None
    espesor: Optional[float] = None
    nombre: Optional[str] = None


class CarteraBody(BaseModel):
    version: int
    filas: list[FilaBody] = Field(default_factory=list)
    descuentos_manuales: list[DescBody] = Field(default_factory=list)
    cantidades_manuales: Optional[list[dict[str, Any]]] = None
    # Cabecera/tramo (guardado unificado cabecera + cartera en una sola operación).
    meta_cabecera: Optional[dict[str, Any]] = None
    tipo: Optional[str] = None
    nombre: Optional[str] = None
    pk_id: Optional[str] = None
    costado: Optional[str] = None
    diametro_m: Optional[float] = None
    espesor_m: Optional[float] = None
    ancho_excavacion_m: Optional[float] = None
    relacion_atraque: Optional[str] = None
    material: Optional[str] = None
    norte_ref: Optional[float] = None
    este_ref: Optional[float] = None


class ItemsCobroBody(BaseModel):
    """Solo ítems de cobro. No toca cartera, cálculo, firmas ni instantánea."""
    version: int
    sicoe_items_por_linea: dict[str, Any] = Field(default_factory=dict)


class EvidenciaBody(BaseModel):
    version: int
    scope: str  # cantidades | descuentos
    codigo: str
    nombre: Optional[str] = None
    # Cámara/archivo: data URI o base64. Galería: URL pública SICOE (el backend descarga).
    data_base64: Optional[str] = None
    url: Optional[str] = None
    mime_type: Optional[str] = "image/jpeg"
    origen: Optional[str] = "archivo"


class EvidenciaDeleteBody(BaseModel):
    version: int
    scope: str
    codigo: str
    foto_id: str


class CrearReporteSicoeBody(BaseModel):
    """Datos que no se derivan de la planilla: actores + capítulo + nodos + esquema."""
    subcontratista_id: int
    inspector_id: int
    capitulo: str
    nodo_ini: Optional[str] = None
    nodo_fin: Optional[str] = None
    abs_inicio: Optional[float] = None
    abs_final: Optional[float] = None
    # Data URI PNG/JPEG del esquema del tramo (popup Crear reporte).
    esquema_data_uri: Optional[str] = None
    # Ítems asignados en la planilla (mismo listado de SICOE). Si viene, persiste y se usa.
    sicoe_items_por_linea: Optional[dict[str, Any]] = None
    # Competencia por origen «cantidades:CODIGO». El descuento hereda la del padre.
    sicoe_competencias_por_linea: Optional[dict[str, Any]] = None


class AsociarReporteSicoeBody(BaseModel):
    """Asocia la planilla a un so_reportes existente.

    Siempre actualiza coords/fotos. El esquema del tramo es obligatorio solo si
    el reporte aún no tiene gráfico; si ya tiene, los ítems nuevos se vinculan
    a esos gráficos sin modificarlos. Opcionalmente crea so_registros en
    «Sin Asignar Ítem» para los orígenes marcados (cantidades:CODIGO / descuentos:CODIGO).
    """
    reporte_id: Optional[int] = None
    numero_reporte: Optional[int] = None
    # Obligatorio solo si el reporte no tiene gráfico aún.
    esquema_data_uri: Optional[str] = None
    # Orígenes a insertar como registros nuevos (vacío = solo adjuntos).
    origenes_seleccionados: Optional[list[str]] = None


def _registro_sicoe_tiene_grafico(reg: Optional[dict]) -> bool:
    """True si el so_registro ya tiene grafico_url o historial con url."""
    if not isinstance(reg, dict):
        return False
    if str(reg.get("grafico_url") or "").strip():
        return True
    hist = reg.get("graficos_historial")
    if isinstance(hist, str) and hist.strip():
        try:
            import json as _json
            hist = _json.loads(hist)
        except Exception:
            hist = []
    if not isinstance(hist, list):
        return False
    return any(
        isinstance(g, dict) and str(g.get("url") or "").strip()
        for g in hist
    )


def _primer_grafico_desde_registros(regs: list[dict]) -> tuple[Optional[str], Any, Optional[str], list]:
    """Toma url/número/descripcion/historial del primer registro con gráfico."""
    for r in regs or []:
        if not _registro_sicoe_tiene_grafico(r):
            continue
        url = str(r.get("grafico_url") or "").strip() or None
        numero = r.get("grafico_numero")
        desc = r.get("grafico_descripcion")
        hist = r.get("graficos_historial")
        if isinstance(hist, str) and hist.strip():
            try:
                import json as _json
                hist = _json.loads(hist)
            except Exception:
                hist = []
        if not isinstance(hist, list):
            hist = []
        if not url and hist:
            for g in hist:
                if isinstance(g, dict) and str(g.get("url") or "").strip():
                    url = str(g.get("url")).strip()
                    if numero is None:
                        numero = g.get("numero")
                    if not desc:
                        desc = g.get("descripcion")
                    break
        if url or hist:
            return url, numero, desc, list(hist)
    return None, None, None, []


def _filas(planilla_id: str) -> list[dict]:
    return (
        supabase.table("topo_planilla_tuberia_filas")
        .select("*").eq("planilla_id", planilla_id).order("orden").execute().data or []
    )


def _descuentos(planilla_id: str) -> list[dict]:
    return (
        supabase.table("topo_planilla_tuberia_descuentos")
        .select("*").eq("planilla_id", planilla_id).execute().data or []
    )


def _desc_body_to_dict(d: "DescBody") -> dict[str, Any]:
    entry: dict[str, Any] = {"codigo": d.codigo, "cantidad": float(d.cantidad or 0)}
    if d.long is not None:
        entry["long"] = d.long
    if d.ancho is not None:
        entry["ancho"] = d.ancho
    if d.espesor is not None:
        entry["espesor"] = d.espesor
    if d.nombre is not None:
        entry["nombre"] = d.nombre
    elif d.nota is not None:
        entry["nombre"] = d.nota
        entry["nota"] = d.nota
    return entry


def _as_campo(filas_db: list[dict], *, tipo: Optional[str] = None) -> list[dict]:
    """Normaliza filas DB → campo. En ALC, cota_lomo usa columna propia o terminado_filtro."""
    tipo_u = (tipo or "").upper()
    out = []
    for f in filas_db:
        cota_lomo = f.get("cota_lomo")
        terminado = f.get("terminado_filtro")
        # Persistencia dual: si no hay columna cota_lomo, ALC guarda en terminado_filtro.
        if cota_lomo is None and tipo_u == "ALCANTARILLA":
            cota_lomo = terminado
        out.append({
            "orden": f.get("orden"),
            "abscisa": f.get("abscisa"),
            "terreno_natural": f.get("terreno_natural"),
            "subrasante_via": f.get("subrasante_via"),
            "terminado_filtro": terminado if tipo_u != "ALCANTARILLA" else None,
            "cota_lomo": cota_lomo if tipo_u != "FILTRO" else None,
            "cota_fondo_excavacion": f.get("cota_fondo_excavacion"),
            "norte": f.get("norte"),
            "este": f.get("este"),
            "observacion": f.get("observacion"),
        })
    return out


def _fila_campo_para_db(f: dict, *, tipo: str) -> dict:
    """Prepara fila para upsert: ALC mapea cota_lomo → terminado_filtro (+ cota_lomo si existe)."""
    tipo_u = (tipo or "ALCANTARILLA").upper()
    cota_lomo = f.get("cota_lomo")
    terminado = f.get("terminado_filtro")
    if tipo_u == "ALCANTARILLA":
        if cota_lomo is None and terminado is not None:
            cota_lomo = terminado
        terminado = cota_lomo  # fallback de persistencia sin columna dedicada
    return {
        "orden": f.get("orden"),
        "abscisa": f.get("abscisa"),
        "terreno_natural": f.get("terreno_natural"),
        "subrasante_via": f.get("subrasante_via") if tipo_u == "ALCANTARILLA" else None,
        "terminado_filtro": terminado,
        "cota_lomo": cota_lomo if tipo_u == "ALCANTARILLA" else None,
        "cota_fondo_excavacion": f.get("cota_fondo_excavacion"),
        "norte": f.get("norte"),
        "este": f.get("este"),
        "observacion": f.get("observacion"),
    }


def _cama_triturado_m(planilla: dict) -> float:
    meta = planilla.get("meta_cabecera") or {}
    if not isinstance(meta, dict):
        return 0.0
    try:
        return float(meta.get("cama_triturado_m") or 0)
    except (TypeError, ValueError):
        return 0.0


def _traslapo_m(planilla: dict) -> float:
    """Traslapo geotextil (m) desde meta_cabecera; solo relevante en FILTRO."""
    meta = planilla.get("meta_cabecera") or {}
    if not isinstance(meta, dict):
        return 0.0
    try:
        return float(meta.get("traslapo_m") or 0)
    except (TypeError, ValueError):
        return 0.0


def _assert_traslapo_filtro(tipo: str, meta: Any) -> None:
    """FILTRO: traslapo_m obligatorio en meta (≥ 0, no vacío)."""
    if str(tipo or "").upper() != "FILTRO":
        return
    meta_d = meta if isinstance(meta, dict) else {}
    raw = meta_d.get("traslapo_m")
    if raw is None or raw == "":
        raise HTTPException(
            422,
            "Traslapo es obligatorio en planillas tipo FILTRO (cabecera / tramo).",
        )
    try:
        val = float(raw)
    except (TypeError, ValueError) as exc:
        raise HTTPException(422, "Traslapo debe ser un número ≥ 0.") from exc
    if val < 0:
        raise HTTPException(422, "Traslapo debe ser ≥ 0.")


def _cantidades_manuales_from_meta(planilla: dict) -> list[dict]:
    meta = planilla.get("meta_cabecera") or {}
    if not isinstance(meta, dict):
        return []
    raw = meta.get("cantidades_manuales") or []
    return raw if isinstance(raw, list) else []


def _descuentos_manuales_from_meta(planilla: dict) -> list[dict]:
    """Overrides DESC_OTROS[_n] con dims/nombre (espejo de cantidades_manuales)."""
    meta = planilla.get("meta_cabecera") or {}
    if not isinstance(meta, dict):
        return []
    raw = meta.get("descuentos_manuales") or []
    return raw if isinstance(raw, list) else []


def _merge_descuentos_para_calculo(planilla: dict, desc_db: list[dict]) -> list[dict]:
    """
    Prefiere meta_cabecera.descuentos_manuales (dims/nombre multi-Otros);
    completa con filas DB que no estén en meta (p.ej. legacy solo cantidad).
    """
    meta_list = _descuentos_manuales_from_meta(planilla)
    if meta_list:
        seen = {
            str(d.get("codigo") or "").strip().upper()
            for d in meta_list
            if isinstance(d, dict)
        }
        out = [dict(d) for d in meta_list if isinstance(d, dict)]
        for d in desc_db or []:
            cod = str(d.get("codigo") or "").strip().upper()
            if not cod or cod in seen:
                continue
            # Si meta ya trae algún DESC_OTROS_*, no mezclar legacy DESC_OTROS de DB.
            if es_codigo_desc_otros(cod) and any(es_codigo_desc_otros(c) for c in seen):
                continue
            entry = {"codigo": cod, "cantidad": d.get("cantidad")}
            if d.get("nota"):
                entry["nombre"] = d.get("nota")
            out.append(entry)
            seen.add(cod)
        return out
    return [
        {
            "codigo": d.get("codigo"),
            "cantidad": d.get("cantidad"),
            **({"nombre": d.get("nota")} if d.get("nota") else {}),
        }
        for d in (desc_db or [])
        if d.get("codigo")
    ]


def _evidencias_from_meta(planilla: dict) -> dict[str, dict[str, list[dict]]]:
    meta = planilla.get("meta_cabecera") if isinstance(planilla.get("meta_cabecera"), dict) else {}
    return normalizar_evidencias_fotograficas(meta.get("evidencias_fotograficas"))


def _set_evidencias_meta(planilla_id: str, prev_meta: dict, evidencias: dict) -> dict:
    new_meta = {**(prev_meta or {}), "evidencias_fotograficas": evidencias}
    supabase.table("topo_planillas_tuberia").update({
        "meta_cabecera": new_meta,
        "updated_at": _now(),
    }).eq("id", planilla_id).execute()
    return new_meta


def _decode_imagen_b64(data_b64: str, mime: Optional[str]) -> tuple[bytes, str]:
    raw = data_b64 or ""
    mime_out = (mime or "image/jpeg").split(";")[0].strip() or "image/jpeg"
    if "," in raw and raw.strip().startswith("data:"):
        header, raw = raw.split(",", 1)
        m = re.search(r"data:([^;]+)", header)
        if m:
            mime_out = m.group(1).strip() or mime_out
    try:
        content = base64.b64decode(raw)
    except Exception as exc:
        raise HTTPException(422, "Imagen inválida") from exc
    if len(content) > 8_000_000:
        raise HTTPException(422, "La imagen supera 8 MB")
    if not mime_out.startswith("image/"):
        raise HTTPException(422, "Solo se permiten archivos de imagen")
    return content, mime_out


def _descargar_imagen_desde_url(url: str, mime_hint: Optional[str] = None) -> tuple[bytes, str]:
    """
    Descarga imagen de galería SICOE en el servidor (evita CORS del navegador).
    Preferir blob path Azure; si no, HTTP GET.
    """
    u = str(url or "").strip()
    if not u.startswith("http"):
        raise HTTPException(422, "URL de galería inválida")
    mime_out = (mime_hint or "image/jpeg").split(";")[0].strip() or "image/jpeg"
    try:
        from azure_blob_storage import blob_path_from_url, download_blob_bytes
        bp = blob_path_from_url(u)
        if bp:
            content = download_blob_bytes(bp)
            if content:
                if len(content) > 8_000_000:
                    raise HTTPException(422, "La imagen supera 8 MB")
                return content, mime_out
    except HTTPException:
        raise
    except Exception as exc:
        logger.warning("evidencia galeria blob_path: %s", exc)
    try:
        import httpx
        r = httpx.get(u, timeout=60.0, follow_redirects=True)
        r.raise_for_status()
        content = r.content
        ct = (r.headers.get("content-type") or mime_out).split(";")[0].strip() or mime_out
        if not ct.startswith("image/"):
            # Algunas CDNs no mandan content-type de imagen; aceptar si hay bytes.
            if not content:
                raise HTTPException(422, "La URL no devolvió una imagen")
            ct = mime_out if mime_out.startswith("image/") else "image/jpeg"
        if len(content) > 8_000_000:
            raise HTTPException(422, "La imagen supera 8 MB")
        return content, ct
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("evidencia galeria http")
        raise HTTPException(
            422,
            f"No se pudo descargar la imagen de la galería: {exc}",
        ) from exc


def _contenido_evidencia_desde_body(body: EvidenciaBody) -> tuple[bytes, str]:
    """Resuelve bytes desde data_base64 (cámara/archivo) o url (galería)."""
    raw_b64 = (body.data_base64 or "").strip()
    raw_url = (body.url or "").strip()
    if raw_url.startswith("http"):
        return _descargar_imagen_desde_url(raw_url, body.mime_type)
    if raw_b64:
        return _decode_imagen_b64(raw_b64, body.mime_type)
    raise HTTPException(
        422,
        "Se requiere data_base64 (cámara/archivo) o url (galería) para adjuntar la foto.",
    )


def _store_evidencia_bytes(
    contrato_id: int,
    planilla_id: str,
    scope: str,
    codigo: str,
    nombre: str,
    content: bytes,
    mime: str,
) -> dict:
    foto_id = str(uuid4())
    safe = re.sub(r"[^\w.\-]+", "_", nombre or "foto.jpg")[:80]
    blob_path = (
        f"topo-planilla-tuberia/{int(contrato_id)}/{planilla_id}/fotos/"
        f"{scope}/{codigo}/{foto_id}_{safe}"
    )
    stored_path = None
    try:
        from azure_blob_storage import upload_blob_private
        upload_blob_private(
            blob_path, content, content_type=mime or "image/jpeg",
            overwrite=True, contrato_id=int(contrato_id), storage_tipo="fotos",
        )
        stored_path = blob_path
    except Exception as exc:
        logger.warning("planilla_tuberia evidencia upload falló, data_uri: %s", exc)
    digest = hashlib.sha256(content).hexdigest()
    b64 = base64.b64encode(content).decode("ascii")
    data_uri = f"data:{mime or 'image/jpeg'};base64,{b64}"
    persist: dict[str, Any] = {
        "id": foto_id,
        "nombre": nombre or "foto.jpg",
        "mime_type": mime or "image/jpeg",
        "created_at": _now(),
        "content_hash": digest,
        "kind": "foto",
    }
    if stored_path:
        persist["blob_path"] = stored_path
    else:
        # Sin Azure: conservar data_uri en meta (entornos de prueba / local).
        persist["data_uri"] = data_uri
    return persist


def _assert_scope_codigo(scope: str, codigo: str) -> tuple[str, str]:
    scope_u = str(scope or "").strip().lower()
    if scope_u not in ("cantidades", "descuentos"):
        raise HTTPException(422, "scope debe ser 'cantidades' o 'descuentos'")
    cod = str(codigo or "").strip()
    if not cod:
        raise HTTPException(422, "codigo requerido")
    return scope_u, cod



def _calcular(
    planilla: dict,
    filas_db: list[dict],
    desc_db: list[dict],
    *,
    aplicar_dims: bool = True,
    motor: Optional[str] = None,
) -> dict:
    from topografia_planilla_tuberia_motor import (
        MOTOR_ALTURA_V1,
        MOTOR_VIGENTE,
        stamp_motor_en_calculo,
    )

    diam = float(planilla.get("diametro_m") or 0)
    ancho = float(planilla.get("ancho_excavacion_m") or 0)
    if diam <= 0 or ancho <= 0:
        raise HTTPException(422, "Configure diámetro y ancho de excavación.")
    motor_eff = motor or MOTOR_VIGENTE
    catalog_areas = None
    try:
        from contrato_areas_descuento_tuberia import listar_areas

        cid = int(planilla.get("contrato_id") or 0)
        if cid:
            catalog_areas = listar_areas(supabase, cid, solo_activos=True)
    except Exception:
        catalog_areas = None
    kwargs = dict(
        tipo=planilla.get("tipo") or "ALCANTARILLA",
        diametro_m=diam,
        espesor_m=float(planilla.get("espesor_m") or 0),
        ancho_excavacion_m=ancho,
        relacion_atraque=planilla.get("relacion_atraque") or "1:3",
        filas_campo=_as_campo(filas_db, tipo=planilla.get("tipo")),
        descuentos_manuales=_merge_descuentos_para_calculo(planilla, desc_db),
        cantidades_manuales=_cantidades_manuales_from_meta(planilla),
        cama_triturado_m=_cama_triturado_m(planilla),
        traslapo_m=_traslapo_m(planilla),
        catalog_areas=catalog_areas,
    )
    if motor_eff == MOTOR_ALTURA_V1:
        from topografia_planilla_tuberia_motor_altura import calcular_planilla_completa_altura
        # Motor altura aún no recibe catálogo; se aplica a seccion tras el calc base.
        calc = calcular_planilla_completa_altura(
            **{k: v for k, v in kwargs.items() if k != "catalog_areas"}
        )
        if catalog_areas and isinstance(calc.get("seccion"), dict):
            try:
                from contrato_areas_descuento_tuberia import aplicar_catalogo_a_seccion

                calc["seccion"] = aplicar_catalogo_a_seccion(calc["seccion"], catalog_areas)
            except Exception:
                pass
    else:
        calc = calcular_planilla_completa(**kwargs)
    calc = stamp_motor_en_calculo(calc, motor_eff)
    if not aplicar_dims:
        return calc
    meta = planilla.get("meta_cabecera") if isinstance(planilla.get("meta_cabecera"), dict) else {}
    dims = meta.get("sicoe_dims_por_linea") if isinstance(meta, dict) else None
    if not isinstance(dims, dict) or not dims:
        return calc
    from topografia_planilla_sicoe_enlace import aplicar_dims_enlace
    return aplicar_dims_enlace(calc, dims)


def _contrastar_calculo_con_sicoe_sellados(
    planilla: dict,
    calculo: dict,
    contrato_id: int,
) -> dict[str, Any]:
    """
    Solo lectura: compara líneas del cálculo (memoria) con so_registros sellados.
    No escribe. Usado cuando se reconstruye un snapshot incompleto.
    """
    from topografia_planilla_tuberia_motor import cantidades_comparables

    links = _sicoe_links_from_meta(planilla.get("meta_cabecera"))
    if not links:
        return {"ok": True, "skipped": True, "reason": "sin_vinculos", "diferencias": []}
    lineas = cantidades_comparables(calculo)
    by_nombre: dict[str, dict] = {}
    for ln in lineas:
        key = _norm_nombre_match(ln.get("nombre") or ln.get("codigo"))
        if key and key not in by_nombre:
            by_nombre[key] = ln
    diferencias: list[dict] = []
    comparados = 0
    for link in links:
        try:
            reporte_id = int(link.get("reporte_id"))
        except (TypeError, ValueError):
            continue
        try:
            regs = (
                supabase.table("so_registros")
                .select("id,numero_registro,nombre,cantidad_total")
                .eq("contrato_id", int(contrato_id))
                .eq("reporte_id", reporte_id)
                .execute()
                .data
            ) or []
        except Exception:
            logger.exception("contraste sicoe lectura reporte=%s", reporte_id)
            continue
        for reg in regs:
            if not _registro_sellado_sync(reg, contrato_id):
                continue
            key = _norm_nombre_match(reg.get("nombre"))
            ln = by_nombre.get(key) if key else None
            if not ln:
                continue
            comparados += 1
            try:
                a = float(ln.get("cantidad") if ln.get("cantidad") is not None else 0)
                b = float(reg.get("cantidad_total") if reg.get("cantidad_total") is not None else 0)
            except (TypeError, ValueError):
                continue
            # Descuentos en planilla +; en SICOE a menudo −
            if abs(abs(a) - abs(b)) > 0.02:
                diferencias.append({
                    "codigo": ln.get("codigo"),
                    "nombre": ln.get("nombre") or reg.get("nombre"),
                    "cantidad_calculo": a,
                    "cantidad_sicoe_sellada": b,
                    "diferencia": round(a - b, 4),
                    "reporte_id": reporte_id,
                    "numero_registro": reg.get("numero_registro"),
                })
    return {
        "ok": len(diferencias) == 0,
        "comparados": comparados,
        "diferencias": diferencias,
    }


def _audit(
    contrato_id: int,
    planilla_id: str,
    accion: str,
    user,
    detalle: dict,
    *,
    valor_anterior=None,
    valor_nuevo=None,
) -> None:
    """Auditoría local (tabla topo) + sistema de logs plataforma (tabla `logs`)."""
    try:
        supabase.table("topo_planilla_tuberia_auditoria").insert({
            "planilla_id": planilla_id,
            "contrato_id": contrato_id,
            "accion": accion,
            "usuario_id": _uid(user),
            "detalle": detalle,
        }).execute()
    except Exception:
        logger.exception("audit")
    det = dict(detalle or {})
    det.setdefault("contrato_id", contrato_id)
    det.setdefault("planilla_id", planilla_id)
    log_topo(
        user,
        accion,
        ENTIDAD_PLANILLA_TUBERIA,
        planilla_id,
        det,
        valor_anterior=valor_anterior,
        valor_nuevo=valor_nuevo,
    )


def _detalle(
    contrato_id: int,
    planilla_id: str,
    *,
    persist_sicoe_links: bool = True,
) -> dict:
    from topografia_planilla_tuberia_motor import (
        MOTOR_VIGENTE,
        planilla_tuberia_sellada,
        resolver_motor_calculo,
        snapshot_completo,
    )

    planilla = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id)
    if not planilla:
        raise HTTPException(404, "Planilla no encontrada")
    sellada = planilla_tuberia_sellada(planilla)
    # Abrir sellada: cero escrituras. Abrir cualquiera: nunca escribe a so_* (solo meta local
    # de vínculos vigentes en borradores; en selladas tampoco se toca meta).
    # Vista embebida en SICOE (por-reporte): nunca persistir — solo lectura.
    planilla = _filtrar_sicoe_reportes_vigentes(
        contrato_id, planilla, persist=bool(persist_sicoe_links) and not sellada,
    )
    filas = _filas(planilla_id)
    descuentos = _descuentos(planilla_id)
    calculo = None
    calculo_origen = None
    calculo_reconstruido = False
    contraste_sicoe = None
    motor_version = resolver_motor_calculo(planilla)
    try:
        if sellada:
            snap = planilla.get("calculo_snapshot")
            if snapshot_completo(snap):
                calculo = dict(snap)
                calculo_origen = "snapshot"
                motor_version = str(
                    calculo.get("motor_calculo_version") or motor_version
                )
            elif planilla.get("diametro_m") and planilla.get("ancho_excavacion_m"):
                # Sin snapshot usable: reconstruir en memoria con el motor del sello.
                # No persistir.
                calculo = _calcular(
                    planilla, filas, descuentos,
                    aplicar_dims=False,
                    motor=motor_version,
                )
                calculo_origen = "reconstruido"
                calculo_reconstruido = True
                contraste_sicoe = _contrastar_calculo_con_sicoe_sellados(
                    planilla, calculo, contrato_id,
                )
            # Sellada: jamás UPDATE de altura_relleno / Area 1 / Area 2.
        elif planilla.get("diametro_m") and planilla.get("ancho_excavacion_m"):
            calculo = _calcular(
                planilla, filas, descuentos, motor=MOTOR_VIGENTE,
            )
            calculo_origen = "vivo"
            motor_version = MOTOR_VIGENTE
            sec = calculo["seccion"]
            supabase.table("topo_planillas_tuberia").update({
                "altura_relleno_m": sec["altura_relleno_m"],
                "area_1_m2": sec["area_1_m2"],
                "area_2_m2": sec["area_2_m2"],
                "updated_at": _now(),
            }).eq("id", planilla_id).execute()
            planilla = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id) or planilla
    except HTTPException:
        pass
    except Exception as exc:
        logger.warning("calculo %s: %s", planilla_id, exc)

    coords = None
    # WGS84 sigue usando el par de inicio (EPSG transform sin cambios).
    # Preferir columnas norte_ref/este_ref; si faltan, meta_cabecera de Abs Inicial.
    meta_geo = planilla.get("meta_cabecera") if isinstance(planilla.get("meta_cabecera"), dict) else {}
    norte_wgs = planilla.get("norte_ref")
    if norte_wgs is None:
        norte_wgs = meta_geo.get("norte_abs_inicial")
    este_wgs = planilla.get("este_ref")
    if este_wgs is None:
        este_wgs = meta_geo.get("este_abs_inicial")
    if este_wgs is not None and norte_wgs is not None:
        try:
            lon, lat = gk_bogota_to_wgs84(float(este_wgs), float(norte_wgs))
            coords = {"lon": lon, "lat": lat, "label": "Inicio"}
        except Exception:
            coords = None

    coords_fin = None
    norte_fin = meta_geo.get("norte_abs_final")
    este_fin = meta_geo.get("este_abs_final")
    if norte_fin is not None and este_fin is not None:
        try:
            lon_f, lat_f = gk_bogota_to_wgs84(float(este_fin), float(norte_fin))
            coords_fin = {"lon": lon_f, "lat": lat_f, "label": "Fin"}
        except Exception:
            coords_fin = None

    # Presentación 2 dec (dims→PRODUCT→cantidad). En memoria; no escribe snapshot ni crudos.
    calculo = presentar_calculo_resumen_2dec(calculo)

    return {
        "planilla": planilla,
        "filas_campo": _as_campo(filas, tipo=planilla.get("tipo")),
        "descuentos_manuales": _merge_descuentos_para_calculo(planilla, descuentos),
        "calculo": calculo,
        "calculo_origen": calculo_origen,
        "calculo_reconstruido": calculo_reconstruido,
        "motor_calculo_version": motor_version,
        "contraste_sicoe": contraste_sicoe,
        "coords_wgs84": coords,
        "coords_wgs84_fin": coords_fin,
        "relaciones_atraque": list(RELACIONES_ATRAQUE),
        "tipos": list(TIPOS_PLANILLA),
    }


# Conservado por compatibilidad de tests / imports; el replace ya no usa offset temporal.
_ORDEN_TEMP_OFFSET = 1_000_000


def _num_fp(v: Any) -> str:
    if v is None or v == "":
        return ""
    try:
        n = float(v)
    except (TypeError, ValueError):
        return str(v).strip()
    if not (n == n):  # NaN
        return ""
    s = f"{n:.6f}".rstrip("0").rstrip(".")
    return s if s not in ("", "-0") else "0"


def fingerprint_filas_campo(filas: list[dict]) -> list[str]:
    """Huella estable orden|abscisa|TN|CFE|subrasante|terminado|cota_lomo (eco post-guardado).

    Cota Lomo (ALC) puede vivir en `cota_lomo` o en `terminado_filtro` (fallback de
    persistencia); la huella usa el valor efectivo.
    """
    def _extra_nivel(f: dict) -> str:
        if f.get("cota_lomo") is not None and f.get("cota_lomo") != "":
            return _num_fp(f.get("cota_lomo"))
        return _num_fp(f.get("terminado_filtro"))

    return sorted(
        f"{int(f.get('orden') or 0)}|{_num_fp(f.get('abscisa'))}|"
        f"{_num_fp(f.get('terreno_natural'))}|{_num_fp(f.get('cota_fondo_excavacion'))}|"
        f"{_num_fp(f.get('subrasante_via'))}|{_extra_nivel(f)}"
        for f in (filas or [])
    )


def _fila_payload_db(planilla_id: str, f: dict, *, orden: int, row_id: Optional[str] = None) -> dict:
    # Cota Lomo se persiste en terminado_filtro (columna siempre presente).
    # Si el entorno ya tiene cota_lomo, también se escribe (ignorado si falla).
    return {
        "id": row_id or str(uuid4()),
        "planilla_id": planilla_id,
        "orden": int(orden),
        "abscisa": f.get("abscisa"),
        "terreno_natural": f.get("terreno_natural"),
        "subrasante_via": f.get("subrasante_via"),
        "terminado_filtro": f.get("terminado_filtro"),
        "cota_fondo_excavacion": f.get("cota_fondo_excavacion"),
        "norte": f.get("norte"),
        "este": f.get("este"),
        "observacion": f.get("observacion"),
    }


def _replace_filas(planilla_id: str, filas: list[dict], *, tipo: str = "ALCANTARILLA") -> list[dict]:
    """Reemplaza la cartera de forma idempotente por (planilla_id, orden).

    Evita el patrón insert+delete que chocaba con UNIQUE(planilla_id, orden) y
    que, ante fallos de verificación, podía dejar la cartera vacía.

    Estrategia:
      1) UPDATE filas cuyo orden ya existe
      2) INSERT órdenes nuevos
      3) DELETE órdenes que ya no vienen en el payload
      4) Verificar conteo + huella por SELECT (no confiar en insert.data)
    """
    prev = _filas(planilla_id)
    prev_by_orden: dict[int, dict] = {}
    for p in prev:
        try:
            prev_by_orden[int(p.get("orden"))] = p
        except (TypeError, ValueError):
            continue

    normalizadas = [_fila_campo_para_db(f, tipo=tipo) for f in filas]
    ordenes_finales = [int(f["orden"]) for f in normalizadas]
    wanted = set(ordenes_finales)
    expected_fp = fingerprint_filas_campo([
        {**f, "orden": o} for f, o in zip(normalizadas, ordenes_finales)
    ])

    logger.info(
        "planilla_tuberia_filas_replace start id=%s previas=%s payload=%s strategy=upsert_orden",
        planilla_id, len(prev), len(normalizadas),
    )

    try:
        for f, o in zip(normalizadas, ordenes_finales):
            fields = {
                "abscisa": f.get("abscisa"),
                "terreno_natural": f.get("terreno_natural"),
                "subrasante_via": f.get("subrasante_via"),
                "terminado_filtro": f.get("terminado_filtro"),
                "cota_fondo_excavacion": f.get("cota_fondo_excavacion"),
                "norte": f.get("norte"),
                "este": f.get("este"),
                "observacion": f.get("observacion"),
                "orden": o,
            }
            existing = prev_by_orden.get(o)
            if existing and existing.get("id"):
                supabase.table("topo_planilla_tuberia_filas").update(fields).eq(
                    "id", existing["id"]
                ).execute()
            else:
                supabase.table("topo_planilla_tuberia_filas").insert(
                    _fila_payload_db(planilla_id, f, orden=o)
                ).execute()

        obsolete_ids = [
            p["id"] for o, p in prev_by_orden.items()
            if o not in wanted and p.get("id")
        ]
        if obsolete_ids:
            for i in range(0, len(obsolete_ids), 100):
                supabase.table("topo_planilla_tuberia_filas").delete().in_(
                    "id", obsolete_ids[i:i + 100]
                ).execute()

        rows = _filas(planilla_id)
        if len(rows) != len(normalizadas):
            raise RuntimeError(f"Cartera inconsistente {len(rows)}/{len(normalizadas)}")
        got_fp = fingerprint_filas_campo(rows)
        if got_fp != expected_fp:
            # Log detallado; reintento de lectura (eventual consistency) antes de fallar
            rows2 = _filas(planilla_id)
            got_fp2 = fingerprint_filas_campo(rows2)
            if got_fp2 != expected_fp:
                logger.error(
                    "planilla_tuberia_filas_replace fingerprint mismatch id=%s expected=%s got=%s",
                    planilla_id, expected_fp, got_fp2,
                )
                raise RuntimeError(
                    "La huella de filas persistidas no coincide con el payload enviado."
                )
            rows = rows2
        logger.info(
            "planilla_tuberia_filas_replace ok id=%s saved=%s",
            planilla_id, len(rows),
        )
        return rows
    except Exception as exc:
        logger.exception(
            "planilla_tuberia_filas_replace fail id=%s err=%s", planilla_id, exc,
        )
        raise


@router.get("/{contrato_id}/planillas-tuberia")
def listar(contrato_id: int, current_user=Depends(get_current_user)):
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "ver", contrato_id)
    rows = (
        supabase.table("topo_planillas_tuberia")
        .select(
            "id,tipo,nombre,pk_id,costado,estado,version,diametro_m,relacion_atraque,"
            "created_at,updated_at,cerrado_at,creado_por,cerrado_por,validado_por,validado_at,"
            "nivel1_estado,nivel1_usuario_id,nivel1_fecha,"
            "nivel2_estado,nivel2_usuario_id,nivel2_fecha,"
            "comentario_interventoria,meta_cabecera"
        )
        .eq("contrato_id", contrato_id).order("created_at", desc=True).execute().data or []
    )
    uids = {
        int(u)
        for r in rows
        for u in (
            r.get("validado_por"), r.get("cerrado_por"), r.get("creado_por"),
            r.get("nivel1_usuario_id"), r.get("nivel2_usuario_id"),
        )
        if u is not None and str(u).strip() != ""
    }
    nombres: dict[int, str] = {}
    if uids:
        try:
            data = (
                supabase.table("usuarios")
                .select("id,nombre,apellidos")
                .in_("id", list(uids))
                .execute()
                .data
                or []
            )
            for u in data:
                uid = int(u["id"])
                nom = " ".join(
                    x for x in (str(u.get("nombre") or "").strip(), str(u.get("apellidos") or "").strip()) if x
                ).strip()
                if nom:
                    nombres[uid] = nom
        except Exception:
            logger.exception("No se pudieron resolver nombres de usuarios para listado de planillas")
    out = []
    for r in rows:
        item = dict(r)
        vid = r.get("validado_por") or r.get("cerrado_por")
        try:
            vid_i = int(vid) if vid is not None and str(vid).strip() != "" else None
        except (TypeError, ValueError):
            vid_i = None
        item["validado_por_nombre"] = nombres.get(vid_i) if vid_i is not None else None

        def _uid_nombre(raw):
            try:
                ui = int(raw) if raw is not None and str(raw).strip() != "" else None
            except (TypeError, ValueError):
                ui = None
            return nombres.get(ui) if ui is not None else None

        item["nivel1_usuario_nombre"] = _uid_nombre(r.get("nivel1_usuario_id"))
        item["nivel2_usuario_nombre"] = _uid_nombre(r.get("nivel2_usuario_id"))
        item.pop("meta_cabecera", None)
        out.append(item)
    # Misma consulta y la misma vigencia que la alerta del ícono: el número
    # guardado en la planilla no cuenta si el reporte ya no existe en SICOE Obra.
    vigentes = _so_reportes_existentes(contrato_id, ids_reporte_enlazados(rows))
    # Abscisas de cartera (min/max) como respaldo cuando aún no hay reporte asociado.
    abs_por_planilla: dict[str, tuple[Optional[float], Optional[float]]] = {}
    planilla_ids = [str(r.get("id")) for r in rows if r.get("id") is not None]
    if planilla_ids:
        try:
            filas_abs = (
                supabase.table("topo_planilla_tuberia_filas")
                .select("planilla_id,abscisa")
                .in_("planilla_id", planilla_ids)
                .execute()
                .data
            ) or []
            buckets: dict[str, list[float]] = {}
            for f in filas_abs:
                pid = str(f.get("planilla_id") or "")
                if not pid:
                    continue
                try:
                    v = float(f.get("abscisa")) if f.get("abscisa") is not None else None
                except (TypeError, ValueError):
                    v = None
                if v is None:
                    continue
                buckets.setdefault(pid, []).append(v)
            for pid, vals in buckets.items():
                abs_por_planilla[pid] = (min(vals), max(vals))
        except Exception:
            logger.exception("No se pudieron agregar abscisas de cartera al listado")

    actas_por_rep = _actas_rpo_por_reporte_ids(
        contrato_id, [int(r["id"]) for r in vigentes if r.get("id") is not None],
    )

    for item, src in zip(out, rows):
        links = reportes_sicoe_para_listado(src, vigentes)
        item["reportes_sicoe"] = links
        abs0 = abs1 = None
        for lk in links:
            if lk.get("abs_inicio") is not None:
                abs0 = lk.get("abs_inicio")
            if lk.get("abs_final") is not None:
                abs1 = lk.get("abs_final")
            if abs0 is not None or abs1 is not None:
                break
        if abs0 is None and abs1 is None:
            pid = str(src.get("id") or "")
            if pid in abs_por_planilla:
                abs0, abs1 = abs_por_planilla[pid]
        item["abs_inicio"] = abs0
        item["abs_final"] = abs1
        # Actas RPO de los registros de los reportes vigentes (todas, sin inventar).
        actas_planilla: list[dict] = []
        seen_acta: set[str] = set()
        for lk in links:
            try:
                rid = int(lk.get("reporte_id"))
            except (TypeError, ValueError):
                continue
            for a in actas_por_rep.get(rid) or []:
                key = str(a.get("numero_rpo"))
                if key in seen_acta:
                    continue
                seen_acta.add(key)
                actas_planilla.append(a)
        item["actas_rpo"] = actas_planilla
    return out


def _norm_nombre_planilla(nombre: Optional[str]) -> str:
    return str(nombre or "").strip()


def _assert_nombre_planilla_unico(
    contrato_id: int,
    nombre: Optional[str],
    *,
    exclude_id: Optional[str] = None,
) -> str:
    """Nombre obligatorio y único por contrato (comparación case-insensitive)."""
    nom = _norm_nombre_planilla(nombre)
    if not nom:
        raise HTTPException(422, "El nombre de la planilla es obligatorio.")
    rows = (
        supabase.table("topo_planillas_tuberia")
        .select("id,nombre")
        .eq("contrato_id", contrato_id)
        .execute()
        .data
        or []
    )
    low = nom.casefold()
    for r in rows:
        if exclude_id and str(r.get("id")) == str(exclude_id):
            continue
        other = _norm_nombre_planilla(r.get("nombre"))
        if other and other.casefold() == low:
            raise HTTPException(
                422,
                f"Ya existe una planilla con el nombre «{nom}» en este contrato.",
            )
    return nom


@router.post("/{contrato_id}/planillas-tuberia")
def crear(contrato_id: int, body: CrearBody, current_user=Depends(get_current_user)):
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "crear", contrato_id)
    tipo = (body.tipo or "ALCANTARILLA").upper()
    if tipo not in TIPOS_PLANILLA:
        raise HTTPException(422, f"Tipo inválido: {tipo}")
    nombre = _assert_nombre_planilla_unico(contrato_id, body.nombre)
    # creado_por = usuarios.id (INTEGER). No enviar UUID ni strings no numéricos.
    payload: dict[str, Any] = {
        "contrato_id": contrato_id,
        "tipo": tipo,
        "nombre": nombre,
        "estado": "borrador",
        "version": 1,
        "relacion_atraque": "1:3",
        "espesor_m": 0,
        "creado_por": _uid(current_user),
        "created_at": _now(),
        "updated_at": _now(),
    }
    if body.pk_id:
        payload["pk_id"] = body.pk_id
    if body.costado:
        payload["costado"] = body.costado
    row = supabase.table("topo_planillas_tuberia").insert(payload).execute().data
    if not row:
        raise HTTPException(500, "No se pudo crear la planilla")
    planilla_id = row[0]["id"]
    _audit(
        contrato_id,
        planilla_id,
        "CREAR",
        current_user,
        {"nombre": nombre, "tipo": tipo},
        valor_nuevo=snapshot_planilla_tuberia(row[0]),
    )
    return _detalle(contrato_id, planilla_id)


@router.get("/{contrato_id}/planillas-tuberia/por-reporte-sicoe/{reporte_id}")
def planilla_por_reporte_sicoe(
    contrato_id: int, reporte_id: int, current_user=Depends(get_current_user),
):
    """Resuelve la planilla de origen vinculada a un so_reportes (pestaña SICOE).

    Debe declararse ANTES de `/{planilla_id}` para que el segmento estático
    no sea capturado como UUID de planilla (404 Not Found).

    Acceso: quien ya puede ver el reporte en el contrato (SICOE). No exige
    permiso Topografía·ver — la pestaña es solo lectura dentro del reporte.
    Cero escrituras (ni prune de vínculos).
    """
    _require_contract_access(current_user, contrato_id)
    rows = (
        supabase.table("topo_planillas_tuberia")
        .select("id,nombre,tipo,estado,pk_id,costado,meta_cabecera,updated_at")
        .eq("contrato_id", contrato_id)
        .order("updated_at", desc=True)
        .limit(500)
        .execute()
        .data
        or []
    )
    rid = int(reporte_id)
    for r in rows:
        for link in _sicoe_links_from_meta(r.get("meta_cabecera")):
            try:
                if int(link.get("reporte_id")) == rid:
                    return _detalle(
                        contrato_id, r["id"], persist_sicoe_links=False,
                    )
            except (TypeError, ValueError):
                continue
    raise HTTPException(404, "No hay planilla de tubería vinculada a este reporte.")


@router.get("/{contrato_id}/planillas-tuberia/alerta-sin-reporte")
def alerta_planillas_sin_reporte(contrato_id: int, current_user=Depends(get_current_user)):
    """Cuántas planillas de tubería no tienen un reporte que exista hoy en SICOE Obra.

    Misma regla de vigencia que la sección «Reportes SICOE». Solo quien puede ver
    Topografía obtiene el conteo.
    """
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "ver", contrato_id)
    rows = (
        supabase.table("topo_planillas_tuberia")
        .select("id,meta_cabecera")
        .eq("contrato_id", contrato_id)
        .execute()
        .data
        or []
    )
    vigentes = _so_reportes_existentes(contrato_id, ids_reporte_enlazados(rows))
    total = contar_planillas_sin_reporte_vigente(rows, vigentes)
    return {"hay": total > 0, "total": total}


def _so_reportes_existentes(contrato_id: int, ids: list[int]) -> list[dict]:
    """Filas de so_reportes que siguen existiendo. La alerta y el listado la comparten."""
    if not ids:
        return []
    try:
        return (
            supabase.table("so_reportes")
            .select("id, numero_reporte, abs_inicio, abs_final")
            .eq("contrato_id", int(contrato_id))
            .in_("id", ids)
            .execute()
            .data
        ) or []
    except Exception as exc:
        logger.exception("consultar reportes vigentes de planillas de tubería")
        raise HTTPException(500, "No se pudo consultar los reportes vigentes") from exc


def _actas_rpo_por_reporte_ids(
    contrato_id: int, reporte_ids: list[int],
) -> dict[int, list[dict]]:
    """Acta(s) RPO de los registros de cada reporte vigente.

    Fuente: ``so_registros.acta_rpo_id`` (no inventa desde la planilla).
    Si un reporte tiene registros en varias actas, se listan todas.
    """
    out: dict[int, list[dict]] = {}
    ids = [int(x) for x in (reporte_ids or []) if x is not None]
    if not ids:
        return out
    try:
        regs = (
            supabase.table("so_registros")
            .select("reporte_id, acta_rpo_id")
            .eq("contrato_id", int(contrato_id))
            .in_("reporte_id", ids)
            .not_.is_("acta_rpo_id", "null")
            .execute()
            .data
        ) or []
    except Exception:
        logger.exception("listado planillas: leer acta_rpo_id de so_registros")
        return out

    acta_ids: set[int] = set()
    por_rep: dict[int, set[int]] = {}
    for r in regs:
        try:
            rid = int(r.get("reporte_id"))
            aid = int(r.get("acta_rpo_id"))
        except (TypeError, ValueError):
            continue
        por_rep.setdefault(rid, set()).add(aid)
        acta_ids.add(aid)

    numeros: dict[int, Any] = {}
    if acta_ids:
        try:
            actas = (
                supabase.table("actas")
                .select("id, numero_rpo")
                .in_("id", list(acta_ids))
                .execute()
                .data
            ) or []
            for a in actas:
                try:
                    numeros[int(a["id"])] = a.get("numero_rpo")
                except (TypeError, ValueError, KeyError):
                    continue
        except Exception:
            logger.exception("listado planillas: resolver numero_rpo de actas")

    for rid, aids in por_rep.items():
        entries: list[dict] = []
        seen_num: set[str] = set()
        for aid in sorted(aids):
            num = numeros.get(aid)
            if num is None or num == "":
                continue
            key = str(num)
            if key in seen_num:
                continue
            seen_num.add(key)
            entries.append({"acta_rpo_id": aid, "numero_rpo": num})
        if entries:
            out[rid] = entries
    return out


def _puede_editar_reporte_cantidades(user, contrato_id: int) -> bool:
    """Alerta del ícono: solo quien edita el reporte de cantidades."""
    if _es_desarrollador(user):
        return True
    uid = _uid(user)
    if uid is None:
        return False
    try:
        from main import _cargo_permiso_editar_reporte_cantidades_user_id
    except ImportError:
        return False
    return bool(_cargo_permiso_editar_reporte_cantidades_user_id(uid, contrato_id))


@router.get("/{contrato_id}/planillas-tuberia/alerta-sync-cantidades")
def alerta_sync_cantidades(contrato_id: int, current_user=Depends(get_current_user)):
    """Planillas abiertas cuya edición modificó un reporte de cantidades enlazado."""
    _require_contract_access(current_user, contrato_id)
    if not _puede_editar_reporte_cantidades(current_user, contrato_id):
        return {"hay": False, "total": 0}
    from topografia_planilla_sicoe_enlace import contar_planillas_con_alerta_sync
    rows = (
        supabase.table("topo_planillas_tuberia")
        .select("id,meta_cabecera")
        .eq("contrato_id", contrato_id)
        .execute()
        .data
        or []
    )
    total = contar_planillas_con_alerta_sync(rows)
    return {"hay": total > 0, "total": total}


@router.post("/{contrato_id}/planillas-tuberia/alerta-sync-cantidades/vista")
def vista_alerta_sync_cantidades(contrato_id: int, current_user=Depends(get_current_user)):
    """Quita el indicador al entrar a SICOE Obra. No lo quita el GET que pinta el ícono."""
    _require_contract_access(current_user, contrato_id)
    if not _puede_editar_reporte_cantidades(current_user, contrato_id):
        return {"ok": True, "total": 0}
    from topografia_planilla_sicoe_enlace import limpiar_alerta_link, planilla_tiene_alerta_sync
    rows = (
        supabase.table("topo_planillas_tuberia")
        .select("id,meta_cabecera")
        .eq("contrato_id", contrato_id)
        .execute()
        .data
        or []
    )
    n = 0
    now = _now()
    for planilla in rows:
        if not planilla_tiene_alerta_sync(planilla):
            continue
        meta = planilla.get("meta_cabecera") if isinstance(planilla.get("meta_cabecera"), dict) else {}
        links = [
            limpiar_alerta_link(lk) if isinstance(lk, dict) else lk
            for lk in (meta.get("sicoe_reportes") or [])
        ]
        try:
            supabase.table("topo_planillas_tuberia").update({
                "meta_cabecera": {**meta, "sicoe_reportes": links},
                "updated_at": now,
            }).eq("id", planilla["id"]).eq("contrato_id", int(contrato_id)).execute()
            n += 1
        except Exception:
            logger.exception("limpiar alerta sync planilla=%s", planilla.get("id"))
    return {"ok": True, "total": n}


@router.get("/{contrato_id}/planillas-tuberia/{planilla_id}")
def obtener(contrato_id: int, planilla_id: str, current_user=Depends(get_current_user)):
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "ver", contrato_id)
    return _detalle(contrato_id, planilla_id)


@router.put("/{contrato_id}/planillas-tuberia/{planilla_id}/items-cobro")
def guardar_items_cobro(
    contrato_id: int,
    planilla_id: str,
    body: ItemsCobroBody,
    current_user=Depends(get_current_user),
):
    """Guarda solo los ítems de cobro. Vale también con la planilla aprobada.

    No modifica cartera, cantidades, firmas ni ``calculo_snapshot``.
    No sincroniza cantidades hacia registros SICOE.
    """
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "ver", contrato_id)
    p = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id)
    if not p:
        raise HTTPException(404, "Planilla no encontrada")
    _assert_version(p, body.version)
    if not _usuario_puede_asignar_item(current_user, contrato_id):
        raise HTTPException(
            403,
            "Solo quien puede crear o editar el reporte de cantidades puede asignar el ítem de cobro.",
        )
    from topografia_planilla_sicoe_enlace import (
        items_cambiaron,
        normalizar_items_por_linea,
    )
    prev_meta = p.get("meta_cabecera") if isinstance(p.get("meta_cabecera"), dict) else {}
    nuevos = normalizar_items_por_linea(body.sicoe_items_por_linea)
    if not items_cambiaron(prev_meta.get("sicoe_items_por_linea"), nuevos):
        return _detalle(contrato_id, planilla_id, persist_sicoe_links=False)
    new_meta = {**prev_meta, "sicoe_items_por_linea": nuevos}
    snap_antes = p.get("calculo_snapshot")
    firmas_antes = p.get("firmas")
    estado_antes = p.get("estado")
    supabase.table("topo_planillas_tuberia").update({
        "meta_cabecera": new_meta,
        "updated_at": _now(),
        "version": int(p.get("version") or 1) + 1,
    }).eq("id", planilla_id).eq("contrato_id", int(contrato_id)).execute()
    despues = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id) or {}
    if despues.get("calculo_snapshot") != snap_antes or despues.get("firmas") != firmas_antes:
        logger.error("items-cobro alteró snapshot o firmas planilla=%s", planilla_id)
    if str(despues.get("estado") or "") != str(estado_antes or ""):
        logger.error("items-cobro alteró estado planilla=%s", planilla_id)
    detalle_audit = {"ambito": "items_cobro"}
    if _planilla_tuberia_sellada(p):
        detalle_audit["planilla_aprobada"] = True
        detalle_audit["fecha_hora_colombia"] = _fecha_hora_colombia()
    _audit(
        contrato_id,
        planilla_id,
        "ASIGNAR_ITEMS",
        current_user,
        detalle_audit,
        valor_anterior={"sicoe_items_por_linea": prev_meta.get("sicoe_items_por_linea")},
        valor_nuevo={"sicoe_items_por_linea": nuevos},
    )
    return _detalle(contrato_id, planilla_id, persist_sicoe_links=False)


@router.put("/{contrato_id}/planillas-tuberia/{planilla_id}/params")
def actualizar_params(contrato_id: int, planilla_id: str, body: ParamsBody, current_user=Depends(get_current_user)):
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "editar", contrato_id)
    p = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id)
    if not p:
        raise HTTPException(404, "Planilla no encontrada")
    _assert_editable(p)
    _assert_version(p, body.version)
    patch: dict[str, Any] = {"updated_at": _now(), "version": int(p.get("version") or 1) + 1}
    if body.tipo is not None:
        tipo_up = str(body.tipo).upper()
        if tipo_up not in TIPOS_PLANILLA:
            raise HTTPException(422, f"Tipo inválido: {tipo_up}")
        patch["tipo"] = tipo_up
    for field in (
        "nombre", "pk_id", "costado", "abscisa_inicial_txt", "abscisa_final_txt",
        "diametro_m", "espesor_m", "ancho_excavacion_m", "material", "norte_ref", "este_ref",
    ):
        val = getattr(body, field)
        if val is not None:
            patch[field] = val
    # Nombre siempre obligatorio y único (aunque no venga en el body, validar el resultante).
    nombre_final = patch.get("nombre", p.get("nombre"))
    patch["nombre"] = _assert_nombre_planilla_unico(
        contrato_id, nombre_final, exclude_id=planilla_id,
    )
    if body.relacion_atraque is not None:
        if body.relacion_atraque not in RELACIONES_ATRAQUE:
            raise HTTPException(422, "Relación de atraque inválida")
        patch["relacion_atraque"] = body.relacion_atraque
    if body.meta_cabecera is not None:
        prev = p.get("meta_cabecera") if isinstance(p.get("meta_cabecera"), dict) else {}
        _assert_puede_cambiar_items(current_user, contrato_id, prev, body.meta_cabecera)
        from topografia_planilla_sicoe_enlace import fusionar_meta_cliente
        patch["meta_cabecera"] = fusionar_meta_cliente(prev, body.meta_cabecera)
    if body.firmas is not None:
        prev_f = p.get("firmas") if isinstance(p.get("firmas"), dict) else {}
        patch["firmas"] = {**prev_f, **body.firmas}
    diam = patch.get("diametro_m", p.get("diametro_m"))
    esp = patch.get("espesor_m", p.get("espesor_m") or 0)
    ancho = patch.get("ancho_excavacion_m", p.get("ancho_excavacion_m"))
    rel = patch.get("relacion_atraque", p.get("relacion_atraque") or "1:3")
    tipo_calc = patch.get("tipo", p.get("tipo") or "ALCANTARILLA")
    meta_for_calc = patch.get("meta_cabecera", p.get("meta_cabecera"))
    _assert_traslapo_filtro(tipo_calc, meta_for_calc)
    if diam and ancho:
        catalog_areas = None
        try:
            from contrato_areas_descuento_tuberia import listar_areas

            catalog_areas = listar_areas(supabase, int(contrato_id), solo_activos=True)
        except Exception:
            catalog_areas = None
        calc = calcular_planilla_completa(
            tipo=tipo_calc, diametro_m=float(diam), espesor_m=float(esp or 0),
            ancho_excavacion_m=float(ancho), relacion_atraque=rel, filas_campo=[],
            cama_triturado_m=_cama_triturado_m({"meta_cabecera": meta_for_calc}),
            traslapo_m=_traslapo_m({"meta_cabecera": meta_for_calc}),
            catalog_areas=catalog_areas,
        )
        sec = calc["seccion"]
        patch.update({
            "altura_relleno_m": sec["altura_relleno_m"],
            "area_1_m2": sec["area_1_m2"],
            "area_2_m2": sec["area_2_m2"],
        })
    # Planilla abierta: dejar constancia del motor vigente al calcular/guardar.
    from topografia_planilla_tuberia_motor import MOTOR_VIGENTE, merge_motor_en_meta
    meta_stamp = patch.get("meta_cabecera", p.get("meta_cabecera"))
    patch["meta_cabecera"] = merge_motor_en_meta(meta_stamp, MOTOR_VIGENTE)
    supabase.table("topo_planillas_tuberia").update(patch).eq("id", planilla_id).execute()

    # Al cambiar tipo: migrar nivel de cartera y depurar descuentos del catálogo anterior
    tipo_prev = (p.get("tipo") or "ALCANTARILLA").upper()
    if "tipo" in patch and patch["tipo"] != tipo_prev:
        filas_db = _filas(planilla_id)
        migradas = migrar_filas_campo_al_cambiar_tipo(
            _as_campo(filas_db, tipo=tipo_prev), patch["tipo"],
        )
        if migradas:
            _replace_filas(planilla_id, [
                {
                    "orden": f.get("orden"),
                    "abscisa": f.get("abscisa"),
                    "terreno_natural": f.get("terreno_natural"),
                    "subrasante_via": f.get("subrasante_via"),
                    "terminado_filtro": f.get("terminado_filtro"),
                    "cota_lomo": f.get("cota_lomo"),
                    "cota_fondo_excavacion": f.get("cota_fondo_excavacion"),
                    "norte": f.get("norte"),
                    "este": f.get("este"),
                    "observacion": f.get("observacion"),
                }
                for f in migradas
            ], tipo=patch["tipo"])
        desc_db = _descuentos(planilla_id)
        kept = filtrar_descuentos_manuales_por_tipo(
            patch["tipo"],
            [{"codigo": d.get("codigo"), "cantidad": d.get("cantidad")} for d in desc_db],
        )
        supabase.table("topo_planilla_tuberia_descuentos").delete().eq("planilla_id", planilla_id).execute()
        if kept:
            supabase.table("topo_planilla_tuberia_descuentos").insert([
                {
                    "planilla_id": planilla_id,
                    "codigo": d["codigo"],
                    "cantidad": float(d.get("cantidad") or 0),
                    "nota": None,
                }
                for d in kept
            ]).execute()

    detalle = _detalle(contrato_id, planilla_id)
    try:
        calc_final = detalle.get("calculo")
        if calc_final:
            sync = _sincronizar_so_registros_desde_calc(
                detalle.get("planilla") or p, calc_final, contrato_id,
                current_user=current_user,
            )
            if isinstance(detalle, dict):
                detalle = {**detalle, "sicoe_sync": sync}
    except Exception:
        logger.exception("sync sicoe tras actualizar params planilla=%s", planilla_id)
    _audit(
        contrato_id,
        planilla_id,
        "EDITAR",
        current_user,
        {"ambito": "params"},
        valor_anterior=snapshot_planilla_tuberia(p),
        valor_nuevo=snapshot_planilla_tuberia((detalle or {}).get("planilla")),
    )
    return detalle


@router.put("/{contrato_id}/planillas-tuberia/{planilla_id}/cartera")
def guardar_cartera(contrato_id: int, planilla_id: str, body: CarteraBody, current_user=Depends(get_current_user)):
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "editar", contrato_id)
    p = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id)
    if not p:
        raise HTTPException(404, "Planilla no encontrada")
    _assert_editable(p)
    _assert_version(p, body.version)

    # Snapshot pre-mutación (Cartera + Resumen + Descuentos) para trazabilidad campo a campo.
    p_antes = dict(p)
    filas_antes = _as_campo(_filas(planilla_id), tipo=p_antes.get("tipo"))
    cant_antes = _cantidades_manuales_from_meta(p_antes)
    desc_antes = _descuentos_manuales_from_meta(p_antes)
    if not desc_antes:
        # Fallback legacy: tabla descuentos sin dims en meta.
        desc_antes = [
            {"codigo": d.get("codigo"), "cantidad": d.get("cantidad"), "nombre": d.get("nota")}
            for d in (_descuentos(planilla_id) or [])
            if d.get("codigo")
        ]
    snap_antes = snapshot_edicion_planilla_tuberia(
        p_antes,
        filas=filas_antes,
        cantidades_manuales=cant_antes,
        descuentos_manuales=desc_antes,
    )

    # Cabecera/tramo + meta (incl. traslapo) en la misma operación que la cartera.
    # Evita el falso rechazo de Traslapo cuando el valor solo está en el form y no aún en DB.
    patch_cab: dict[str, Any] = {}
    if body.tipo is not None:
        tipo_up = str(body.tipo).upper()
        if tipo_up not in TIPOS_PLANILLA:
            raise HTTPException(422, f"Tipo inválido: {tipo_up}")
        patch_cab["tipo"] = tipo_up
    for field in (
        "pk_id", "costado", "diametro_m", "espesor_m", "ancho_excavacion_m",
        "material", "norte_ref", "este_ref",
    ):
        val = getattr(body, field, None)
        if val is not None:
            patch_cab[field] = val
    if body.nombre is not None:
        patch_cab["nombre"] = _assert_nombre_planilla_unico(
            contrato_id, body.nombre, exclude_id=planilla_id,
        )
    if body.relacion_atraque is not None:
        if body.relacion_atraque not in RELACIONES_ATRAQUE:
            raise HTTPException(422, "Relación de atraque inválida")
        patch_cab["relacion_atraque"] = body.relacion_atraque

    prev_meta = p.get("meta_cabecera") if isinstance(p.get("meta_cabecera"), dict) else {}
    new_meta = dict(prev_meta)
    meta_changed = False
    if body.meta_cabecera is not None:
        if not isinstance(body.meta_cabecera, dict):
            raise HTTPException(422, "meta_cabecera inválida")
        _assert_puede_cambiar_items(current_user, contrato_id, new_meta, body.meta_cabecera)
        from topografia_planilla_sicoe_enlace import fusionar_meta_cliente
        new_meta = fusionar_meta_cliente(new_meta, body.meta_cabecera)
        meta_changed = True

    if body.cantidades_manuales is not None:
        new_meta = {**new_meta, "cantidades_manuales": body.cantidades_manuales}
        meta_changed = True

    # Persistir overrides multi-Otros de Descuentos Específicos en meta (dims/nombre).
    if body.descuentos_manuales is not None:
        desc_meta = []
        for d in body.descuentos_manuales or []:
            if not d.codigo:
                continue
            entry: dict[str, Any] = {"codigo": d.codigo, "cantidad": float(d.cantidad or 0)}
            if d.long is not None:
                entry["long"] = d.long
            if d.ancho is not None:
                entry["ancho"] = d.ancho
            if d.espesor is not None:
                entry["espesor"] = d.espesor
            if d.nombre is not None:
                entry["nombre"] = d.nombre
            elif d.nota is not None:
                entry["nombre"] = d.nota
            desc_meta.append(entry)
        new_meta = {**new_meta, "descuentos_manuales": desc_meta}
        meta_changed = True

    if meta_changed:
        patch_cab["meta_cabecera"] = new_meta

    # Guardado de planilla abierta: motor vigente.
    from topografia_planilla_tuberia_motor import MOTOR_VIGENTE, merge_motor_en_meta
    meta_base = patch_cab.get("meta_cabecera", new_meta if meta_changed else prev_meta)
    patch_cab["meta_cabecera"] = merge_motor_en_meta(meta_base, MOTOR_VIGENTE)

    cabecera_explicit = (
        body.meta_cabecera is not None
        or body.tipo is not None
        or body.nombre is not None
        or body.relacion_atraque is not None
        or any(
            getattr(body, f, None) is not None
            for f in (
                "pk_id", "costado", "diametro_m", "espesor_m", "ancho_excavacion_m",
                "material", "norte_ref", "este_ref",
            )
        )
    )

    tipo_para_assert = patch_cab.get("tipo", p.get("tipo") or "ALCANTARILLA")
    meta_para_assert = patch_cab.get("meta_cabecera", p.get("meta_cabecera"))
    # Validar Traslapo sobre meta fusionada (form + DB) antes de persistir.
    _assert_traslapo_filtro(tipo_para_assert, meta_para_assert)

    # Recalc sección tipológica si cambian parámetros geométricos (mismo criterio que /params).
    if patch_cab:
        diam = patch_cab.get("diametro_m", p.get("diametro_m"))
        esp = patch_cab.get("espesor_m", p.get("espesor_m") or 0)
        ancho = patch_cab.get("ancho_excavacion_m", p.get("ancho_excavacion_m"))
        rel = patch_cab.get("relacion_atraque", p.get("relacion_atraque") or "1:3")
        tipo_calc = patch_cab.get("tipo", p.get("tipo") or "ALCANTARILLA")
        meta_for_calc = patch_cab.get("meta_cabecera", p.get("meta_cabecera"))
        if diam and ancho:
            calc = calcular_planilla_completa(
                tipo=tipo_calc, diametro_m=float(diam), espesor_m=float(esp or 0),
                ancho_excavacion_m=float(ancho), relacion_atraque=rel, filas_campo=[],
                cama_triturado_m=_cama_triturado_m({"meta_cabecera": meta_for_calc}),
                traslapo_m=_traslapo_m({"meta_cabecera": meta_for_calc}),
            )
            sec = calc["seccion"]
            patch_cab.update({
                "altura_relleno_m": sec["altura_relleno_m"],
                "area_1_m2": sec["area_1_m2"],
                "area_2_m2": sec["area_2_m2"],
            })
        patch_cab["updated_at"] = _now()
        supabase.table("topo_planillas_tuberia").update(patch_cab).eq("id", planilla_id).execute()
        p = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id) or {**p, **patch_cab}

    filas_util = []
    tipo_planilla = p.get("tipo") or "ALCANTARILLA"
    for f in (body.filas or []):
        d = f.model_dump() if hasattr(f, "model_dump") else dict(f)
        if any(d.get(k) is not None for k in (
            "abscisa", "terreno_natural", "subrasante_via", "terminado_filtro",
            "cota_lomo", "cota_fondo_excavacion",
        )):
            filas_util.append(d)

    # Cabecera sola (sin filas): solo si el body trae campos de cabecera/meta explícitos.
    if not filas_util:
        if not cabecera_explicit:
            raise HTTPException(422, "No hay filas con datos para guardar en la cartera.")
        nueva_v = int(p.get("version") or 1) + 1
        supabase.table("topo_planillas_tuberia").update({
            "version": nueva_v, "updated_at": _now(),
        }).eq("id", planilla_id).execute()
        detalle = _detalle(contrato_id, planilla_id)
        return {
            **detalle,
            "verified": True,
            "count": 0,
            "version": nueva_v,
            "cabecera_only": True,
            "validacion": {"infos": []},
            "sicoe_sync": {"updated": 0},
        }

    valid = validar_cartera_campo(filas_util, tipo_planilla)
    if not valid.get("ok"):
        raise HTTPException(422, {
            "mensaje": "Validación restrictiva: corrija errores antes de guardar.",
            "errores": valid.get("errores") or [],
            "infos": valid.get("infos") or [],
        })

    # Evidencias fotográficas: toda línea con cantidad ≠ 0 debe tener ≥1 foto.
    try:
        desc_for_calc = [
            _desc_body_to_dict(d)
            for d in (body.descuentos_manuales or []) if d.codigo
        ] or _descuentos(planilla_id)
        # Si el body trae overrides, inyectarlos en meta temporal para el merge.
        p_calc = p
        if body.descuentos_manuales is not None:
            prev_m = p.get("meta_cabecera") if isinstance(p.get("meta_cabecera"), dict) else {}
            p_calc = {
                **p,
                "meta_cabecera": {
                    **prev_m,
                    "descuentos_manuales": desc_for_calc,
                },
            }
        calc_previo = _calcular(p_calc, filas_util, desc_for_calc)
    except HTTPException:
        calc_previo = None
    evidencias = _evidencias_from_meta(p)
    ev_check = validar_evidencias_fotograficas(calc_previo, evidencias)
    if calc_previo is not None and not ev_check.get("ok"):
        raise HTTPException(422, {
            "mensaje": mensaje_faltan_evidencias(ev_check.get("faltantes") or []),
            "faltantes": ev_check.get("faltantes") or [],
        })

    try:
        rows = _replace_filas(planilla_id, filas_util, tipo=tipo_planilla)
    except Exception as exc:
        raise HTTPException(500, f"Error al guardar cartera: {exc}") from exc

    supabase.table("topo_planilla_tuberia_descuentos").delete().eq("planilla_id", planilla_id).execute()
    desc_rows = []
    for d in (body.descuentos_manuales or []):
        if not d.codigo:
            continue
        nota = d.nota
        if nota is None and d.nombre is not None:
            nota = d.nombre
        desc_rows.append({
            "planilla_id": planilla_id,
            "codigo": d.codigo,
            "cantidad": float(d.cantidad or 0),
            "nota": nota,
        })
    if desc_rows:
        supabase.table("topo_planilla_tuberia_descuentos").insert(desc_rows).execute()

    nueva_v = int(p.get("version") or 1) + 1
    supabase.table("topo_planillas_tuberia").update({"version": nueva_v, "updated_at": _now()}).eq("id", planilla_id).execute()
    detalle = _detalle(contrato_id, planilla_id)
    echo = detalle.get("filas_campo") or []
    if len(echo) != len(rows):
        raise HTTPException(500, "Verificación post-guardado falló (conteo).")
    fp = fingerprint_filas_campo(rows)
    if fingerprint_filas_campo(echo) != fp:
        raise HTTPException(500, "Verificación post-guardado falló (huella).")
    sync_info = {"updated": 0}
    try:
        calc_final = detalle.get("calculo")
        if calc_final:
            sync_info = _sincronizar_so_registros_desde_calc(
                detalle.get("planilla") or p, calc_final, contrato_id, current_user=current_user,
            )
    except Exception:
        logger.exception("sync sicoe tras guardar cartera planilla=%s", planilla_id)

    planilla_despues = (detalle or {}).get("planilla") or p
    filas_despues = _as_campo(detalle.get("filas_campo") or echo or [], tipo=planilla_despues.get("tipo"))
    cant_despues = _cantidades_manuales_from_meta(planilla_despues)
    if body.cantidades_manuales is not None:
        cant_despues = list(body.cantidades_manuales or [])
    desc_despues = _descuentos_manuales_from_meta(planilla_despues)
    if body.descuentos_manuales is not None:
        desc_despues = [_desc_body_to_dict(d) for d in body.descuentos_manuales if d.codigo]
    snap_despues = snapshot_edicion_planilla_tuberia(
        {**planilla_despues, "version": nueva_v},
        filas=filas_despues,
        cantidades_manuales=cant_despues,
        descuentos_manuales=desc_despues,
    )
    n_cambios = contar_campos_modificados(snap_antes, snap_despues)
    _audit(
        contrato_id,
        planilla_id,
        "EDITAR",
        current_user,
        {
            "ambito": "cartera_resumen_descuentos",
            "n_filas": len(rows),
            "version": nueva_v,
            "n_campos_modificados": n_cambios,
        },
        valor_anterior=snap_antes,
        valor_nuevo=snap_despues,
    )
    return {
        **detalle,
        "verified": True,
        "count": len(rows),
        "version": nueva_v,
        "fingerprint_orden": fp,
        "validacion": {"infos": valid.get("infos") or []},
        "sicoe_sync": sync_info,
    }


@router.post("/{contrato_id}/planillas-tuberia/{planilla_id}/evidencia")
def adjuntar_evidencia(
    contrato_id: int, planilla_id: str, body: EvidenciaBody,
    current_user=Depends(get_current_user),
):
    """Adjunta foto a una línea de Resumen de Cantidades o Descuentos Específicos."""
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "editar", contrato_id)
    p = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id)
    if not p:
        raise HTTPException(404, "Planilla no encontrada")
    _assert_editable(p)
    _assert_version(p, body.version)
    scope, codigo = _assert_scope_codigo(body.scope, body.codigo)
    content, mime = _contenido_evidencia_desde_body(body)
    evidencias = _evidencias_from_meta(p)
    actuales = list((evidencias.get(scope) or {}).get(codigo) or [])
    if len(actuales) >= MAX_FOTOS_POR_LINEA:
        raise HTTPException(
            422, f"Máximo {MAX_FOTOS_POR_LINEA} fotografías por línea de cantidad.",
        )
    foto = _store_evidencia_bytes(
        contrato_id, planilla_id, scope, codigo,
        body.nombre or f"{codigo}.jpg", content, mime,
    )
    origen = str(body.origen or "").strip() or ("galeria" if (body.url or "").strip() else "archivo")
    foto["origen"] = origen[:40]
    # Conservar URL de origen para trazabilidad (galería SICOE).
    if (body.url or "").strip().startswith("http"):
        foto["url"] = str(body.url).strip()
    actuales.append(foto)
    evidencias[scope][codigo] = actuales
    prev_meta = p.get("meta_cabecera") if isinstance(p.get("meta_cabecera"), dict) else {}
    new_meta = _set_evidencias_meta(planilla_id, prev_meta, evidencias)
    nueva_v = int(p.get("version") or 1) + 1
    supabase.table("topo_planillas_tuberia").update({
        "version": nueva_v, "updated_at": _now(),
    }).eq("id", planilla_id).execute()
    return {
        "ok": True,
        "version": nueva_v,
        "scope": scope,
        "codigo": codigo,
        "foto": {k: v for k, v in foto.items() if k != "data_uri" or not foto.get("blob_path")},
        "fotos": [
            {k: v for k, v in f.items() if k != "data_uri" or not f.get("blob_path")}
            for f in actuales
        ],
        "evidencias_fotograficas": evidencias,
        "meta_cabecera": new_meta,
    }


@router.post("/{contrato_id}/planillas-tuberia/{planilla_id}/evidencia/eliminar")
def eliminar_evidencia(
    contrato_id: int, planilla_id: str, body: EvidenciaDeleteBody,
    current_user=Depends(get_current_user),
):
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "editar", contrato_id)
    p = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id)
    if not p:
        raise HTTPException(404, "Planilla no encontrada")
    _assert_editable(p)
    _assert_version(p, body.version)
    scope, codigo = _assert_scope_codigo(body.scope, body.codigo)
    evidencias = _evidencias_from_meta(p)
    actuales = list((evidencias.get(scope) or {}).get(codigo) or [])
    foto_id = str(body.foto_id or "").strip()
    kept = [f for f in actuales if str(f.get("id") or "") != foto_id]
    if len(kept) == len(actuales):
        raise HTTPException(404, "Fotografía no encontrada")
    removed = next(f for f in actuales if str(f.get("id") or "") == foto_id)
    if removed.get("blob_path"):
        try:
            from azure_blob_storage import delete_blob_private
            delete_blob_private(removed["blob_path"])
        except Exception as exc:
            logger.warning("planilla_tuberia evidencia delete blob: %s", exc)
    if kept:
        evidencias[scope][codigo] = kept
    else:
        evidencias.get(scope, {}).pop(codigo, None)
    prev_meta = p.get("meta_cabecera") if isinstance(p.get("meta_cabecera"), dict) else {}
    new_meta = _set_evidencias_meta(planilla_id, prev_meta, evidencias)
    nueva_v = int(p.get("version") or 1) + 1
    supabase.table("topo_planillas_tuberia").update({
        "version": nueva_v, "updated_at": _now(),
    }).eq("id", planilla_id).execute()
    return {
        "ok": True,
        "version": nueva_v,
        "scope": scope,
        "codigo": codigo,
        "fotos": kept,
        "evidencias_fotograficas": evidencias,
        "meta_cabecera": new_meta,
    }


@router.get("/{contrato_id}/planillas-tuberia/{planilla_id}/evidencia-media")
def evidencia_media(
    contrato_id: int,
    planilla_id: str,
    path: str = Query(..., min_length=8),
    current_user=Depends(get_current_user),
):
    """Sirve una foto de evidencia (blob privado) bajo demanda."""
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "ver", contrato_id)
    p = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id)
    if not p:
        raise HTTPException(404, "Planilla no encontrada")
    blob = str(path or "").strip().lstrip("/")
    prefix = f"topo-planilla-tuberia/{int(contrato_id)}/{planilla_id}/"
    if not blob.startswith(prefix):
        raise HTTPException(403, "Ruta de evidencia no válida para esta planilla")
    try:
        from azure_blob_storage import download_blob_bytes_private
        data = download_blob_bytes_private(blob)
    except Exception as exc:
        raise HTTPException(404, "Archivo no encontrado") from exc
    if not data:
        raise HTTPException(404, "Archivo no encontrado")
    lower = blob.lower()
    if lower.endswith((".jpg", ".jpeg")):
        mime = "image/jpeg"
    elif lower.endswith(".webp"):
        mime = "image/webp"
    elif lower.endswith(".gif"):
        mime = "image/gif"
    else:
        mime = "image/png"
    return Response(
        content=data,
        media_type=mime,
        headers={"Cache-Control": "private, max-age=300"},
    )


@router.post("/{contrato_id}/planillas-tuberia/{planilla_id}/calcular")
def calcular(contrato_id: int, planilla_id: str, current_user=Depends(get_current_user)):
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "ver", contrato_id)
    return _detalle(contrato_id, planilla_id)


def _fetch_pk_maestro(contrato_id: int, pk_label: Optional[str]) -> Optional[dict[str, Any]]:
    """Fila del maestro pk_ids (id, pk_id, tramo, civ, …) o None."""
    label = str(pk_label or "").strip()
    if not label:
        return None
    cols = "id,pk_id,tramo,civ,infraestructura,calzada,ubicacion"
    rows = (
        supabase.table("pk_ids")
        .select(cols)
        .eq("contrato_id", contrato_id)
        .eq("pk_id", label)
        .limit(1)
        .execute()
        .data
        or []
    )
    if rows:
        return rows[0]
    # Fallback: match case-insensitive via scan acotado
    all_rows = (
        supabase.table("pk_ids")
        .select(cols)
        .eq("contrato_id", contrato_id)
        .execute()
        .data
        or []
    )
    label_l = label.lower()
    for r in all_rows:
        if str(r.get("pk_id") or "").strip().lower() == label_l:
            return r
    return None


def _resolver_pk_id_maestro(contrato_id: int, pk_label: Optional[str]) -> Optional[int]:
    row = _fetch_pk_maestro(contrato_id, pk_label)
    if not row:
        return None
    try:
        return int(row["id"])
    except (TypeError, ValueError, KeyError):
        return None


def _sicoe_links_from_meta(meta: Any) -> list[dict]:
    if not isinstance(meta, dict):
        return []
    raw = meta.get("sicoe_reportes")
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw:
        if isinstance(item, dict) and item.get("reporte_id") is not None:
            out.append(dict(item))
    return out


def _filtrar_sicoe_reportes_vigentes(
    contrato_id: int,
    planilla: dict,
    *,
    persist: bool = True,
) -> dict:
    """
    Quita de meta_cabecera.sicoe_reportes los reporte_id que ya no existen en so_reportes.
    Así «Reportes SICOE» en la planilla refleja solo números vigentes.
    """
    if not isinstance(planilla, dict):
        return planilla
    meta = planilla.get("meta_cabecera") if isinstance(planilla.get("meta_cabecera"), dict) else {}
    links = _sicoe_links_from_meta(meta)
    if not links:
        return planilla
    ids: list[int] = []
    for l in links:
        try:
            ids.append(int(l["reporte_id"]))
        except (TypeError, ValueError, KeyError):
            continue
    if not ids:
        new_meta = {**meta, "sicoe_reportes": []}
        if persist and planilla.get("id"):
            try:
                supabase.table("topo_planillas_tuberia").update({
                    "meta_cabecera": new_meta,
                    "updated_at": _now(),
                }).eq("id", planilla["id"]).eq("contrato_id", int(contrato_id)).execute()
            except Exception:
                logger.exception("prune sicoe_reportes vacío")
        return {**planilla, "meta_cabecera": new_meta}

    try:
        rows = (
            supabase.table("so_reportes")
            .select("id, numero_reporte")
            .eq("contrato_id", int(contrato_id))
            .in_("id", ids)
            .execute()
            .data
        ) or []
    except Exception:
        logger.exception("filtrar sicoe_reportes vigentes")
        return planilla

    kept = conservar_links_sicoe_vigentes(links, rows)

    if len(kept) == len(links):
        # Actualizar números si cambiaron, sin persistir si idéntico
        changed_nums = any(
            kept[i].get("numero_reporte") != links[i].get("numero_reporte")
            for i in range(len(kept))
        )
        if not changed_nums:
            return planilla

    new_meta = {**meta, "sicoe_reportes": kept}
    if persist and planilla.get("id"):
        try:
            supabase.table("topo_planillas_tuberia").update({
                "meta_cabecera": new_meta,
                "updated_at": _now(),
            }).eq("id", planilla["id"]).eq("contrato_id", int(contrato_id)).execute()
        except Exception:
            logger.exception("prune sicoe_reportes persist")
    return {**planilla, "meta_cabecera": new_meta}


def _planilla_tuberia_sellada(planilla: Optional[dict]) -> bool:
    """Sellada = cerrada/validada o interventoría (N2) Aprobado."""
    from topografia_planilla_tuberia_motor import planilla_tuberia_sellada
    return planilla_tuberia_sellada(planilla)


def _mapa_codigos_por_nombre_registros(
    contrato_id: int,
    reporte_id: int,
    by_origen: dict[str, dict[str, Any]],
) -> dict[str, int]:
    """Resuelve «scope:codigo» → numero_registro emparejando nombres de ítem."""
    try:
        regs = (
            supabase.table("so_registros")
            .select("id,numero_registro,nombre")
            .eq("contrato_id", int(contrato_id))
            .eq("reporte_id", int(reporte_id))
            .execute()
            .data
        ) or []
    except Exception:
        logger.exception(
            "mapa codigos por nombre reporte=%s contrato=%s", reporte_id, contrato_id,
        )
        return {}
    by_nombre: dict[str, dict] = {}
    for r in regs:
        key = _norm_nombre_match(r.get("nombre"))
        if key and key not in by_nombre:
            by_nombre[key] = r
    out: dict[str, int] = {}
    for origen_key, linea in (by_origen or {}).items():
        if not isinstance(linea, dict):
            continue
        nombre = _norm_nombre_match(linea.get("nombre"))
        reg = by_nombre.get(nombre) if nombre else None
        if not reg:
            continue
        try:
            out[str(origen_key)] = int(reg.get("numero_registro"))
        except (TypeError, ValueError):
            continue
    return out


def _usuario_puede_asignar_item(user, contrato_id: int) -> bool:
    """Crear o editar «reporte de cantidades». Desarrollador, igual que la edición SICOE."""
    from topografia_planilla_sicoe_enlace import puede_asignar_item_cobro
    try:
        from main import (
            _cargo_permiso_crear_reporte_cantidades_user_id,
            _cargo_permiso_editar_reporte_cantidades_user_id,
        )
    except ImportError:
        return puede_asignar_item_cobro(es_desarrollador=_es_desarrollador(user))
    if _es_desarrollador(user):
        return True
    uid = _uid(user)
    if uid is None:
        return False
    return puede_asignar_item_cobro(
        puede_crear=_cargo_permiso_crear_reporte_cantidades_user_id(uid, contrato_id),
        puede_editar=_cargo_permiso_editar_reporte_cantidades_user_id(uid, contrato_id),
    )


def _assert_puede_cambiar_items(user, contrato_id: int, prev_meta: Any, client_meta: Any) -> None:
    if not isinstance(client_meta, dict) or "sicoe_items_por_linea" not in client_meta:
        return
    from topografia_planilla_sicoe_enlace import items_cambiaron
    prev_items = (prev_meta or {}).get("sicoe_items_por_linea") if isinstance(prev_meta, dict) else None
    if not items_cambiaron(prev_items, client_meta.get("sicoe_items_por_linea")):
        return
    if not _usuario_puede_asignar_item(user, contrato_id):
        raise HTTPException(
            403,
            "Solo quien puede crear o editar el reporte de cantidades puede asignar el ítem de cobro.",
        )


def _registro_por_numero(contrato_id: int, reporte_id: int, numero: int) -> Optional[dict]:
    try:
        rows = (
            supabase.table("so_registros").select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("reporte_id", int(reporte_id))
            .eq("numero_registro", int(numero))
            .limit(1)
            .execute()
            .data
        ) or []
    except Exception:
        logger.exception("leer so_registro reporte=%s num=%s", reporte_id, numero)
        return None
    return rows[0] if rows else None


def _registro_por_id(contrato_id: int, registro_id: int) -> Optional[dict]:
    try:
        rows = (
            supabase.table("so_registros").select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("id", int(registro_id))
            .limit(1)
            .execute()
            .data
        ) or []
    except Exception:
        logger.exception("leer so_registro id=%s", registro_id)
        return None
    return rows[0] if rows else None


def _registro_sellado_sync(row: Optional[dict], contrato_id: int) -> bool:
    """No escribe un registro sellado en el nivel máximo (doble llave aún no reversada)."""
    if not isinstance(row, dict):
        return True
    try:
        from main import _registro_nivel_max_aprobado
    except ImportError:
        from topografia_planilla_sicoe_enlace import registro_esta_sellado
        return registro_esta_sellado(row, "nivel3_estado")
    try:
        return bool(_registro_nivel_max_aprobado(row, int(contrato_id)))
    except Exception:
        logger.exception("nivel max registro")
        return True


def _log_sync_registro(
    user,
    contrato_id: int,
    registro_id: Any,
    cambios: list[dict],
    *,
    origen_cambio: str,
    planilla_id: Any,
    reporte_id: Any,
    item_numero: Any,
) -> None:
    if not cambios or user is None:
        return
    try:
        from main import _audit_user_contrato, registrar_log
        from topografia_planilla_sicoe_enlace import detalle_sync_log, snapshots_de_diff
    except ImportError:
        return
    antes, despues = snapshots_de_diff(cambios)
    detalle = detalle_sync_log(
        cambios,
        origen_cambio=origen_cambio,
        planilla_id=planilla_id,
        reporte_id=reporte_id,
        registro_id=registro_id,
        item_numero=item_numero,
    )
    try:
        registrar_log(
            _audit_user_contrato(user, contrato_id),
            "SINCRONIZAR",
            "SICOE",
            "registro",
            str(registro_id),
            detalle,
            valor_anterior=antes,
            valor_nuevo=despues,
        )
    except Exception:
        logger.exception("log sync registro %s", registro_id)


def _sincronizar_so_registros_desde_calc(
    planilla: dict,
    calculo: Optional[dict],
    contrato_id: int,
    current_user=None,
) -> dict[str, Any]:
    """
    Actualiza so_registros ya vinculados (dims/cantidad) tras editar la planilla.
    No crea registros nuevos. Los vínculos con ``enlaces`` se identifican por el
    ítem de la línea; los vínculos anteriores siguen por ``registro_numeros_por_codigo``.
    Nunca modifica un registro sellado en el nivel máximo.
    """
    if _planilla_tuberia_sellada(planilla):
        return {"updated": 0, "skipped": True, "reason": "sellada"}
    links = _sicoe_links_from_meta(planilla.get("meta_cabecera"))
    if not links:
        return {"updated": 0, "skipped": True, "reason": "sin_vinculos"}
    pk_row = _fetch_pk_maestro(contrato_id, planilla.get("pk_id"))
    tramo_lbl = None
    if isinstance(pk_row, dict):
        tramo_lbl = str(pk_row.get("tramo") or "").strip() or None
    if not tramo_lbl:
        tramo_lbl = str(planilla.get("pk_id") or "").strip() or None
    by_origen = mapa_lineas_sicoe_por_origen(
        calculo,
        tipo=planilla.get("tipo"),
        tramo=tramo_lbl,
    )
    from topografia_planilla_sicoe_enlace import (
        diff_campos_sync,
        enlace_coincide_item,
        item_de_linea,
        items_desde_meta,
        marcar_alerta_link,
    )
    items = items_desde_meta(planilla.get("meta_cabecera"))
    updated = 0
    errors: list[str] = []
    mapa_persistir: dict[str, dict[str, int]] = {}
    links_alerta: set[int] = set()
    now = _now()
    for link in links:
        try:
            reporte_id = int(link.get("reporte_id"))
        except (TypeError, ValueError):
            continue
        enlaces = link.get("enlaces") if isinstance(link.get("enlaces"), list) else None
        if enlaces:
            for en in enlaces:
                if not isinstance(en, dict):
                    continue
                origen_key = str(en.get("origen") or "")
                linea = by_origen.get(origen_key)
                if not linea:
                    continue
                item = item_de_linea(
                    {**linea, "_origen_tabla": linea.get("_origen_tabla"), "_origen_codigo": linea.get("_origen_codigo"),
                     "_item_cant_codigo": linea.get("_item_cant_codigo")},
                    items,
                    planilla.get("tipo"),
                )
                if not enlace_coincide_item(en, item):
                    continue
                try:
                    rid = int(en.get("registro_id"))
                except (TypeError, ValueError):
                    continue
                reg = _registro_por_id(contrato_id, rid)
                if not reg or _registro_sellado_sync(reg, contrato_id):
                    continue
                patch = patch_so_registro_desde_linea_planilla(linea)
                vlr = reg.get("vlr_unitario")
                if patch.get("cantidad_total") is not None and vlr not in (None, ""):
                    try:
                        from topografia_planilla_tuberia import redondear_costo_directo_sicoe
                        patch["costo_directo"] = redondear_costo_directo_sicoe(
                            float(patch["cantidad_total"]) * float(vlr)
                        )
                    except (TypeError, ValueError):
                        pass
                cambios = diff_campos_sync(reg, patch)
                if not cambios:
                    continue
                try:
                    supabase.table("so_registros").update(patch).eq(
                        "contrato_id", int(contrato_id),
                    ).eq("id", rid).execute()
                    updated += 1
                    links_alerta.add(reporte_id)
                    _log_sync_registro(
                        current_user, contrato_id, rid, cambios,
                        origen_cambio="planilla",
                        planilla_id=planilla.get("id"),
                        reporte_id=reporte_id,
                        item_numero=en.get("item_numero"),
                    )
                except Exception as exc:
                    errors.append(f"{origen_key}#{rid}: {exc}")
                    logger.exception("sync enlace planilla→sicoe registro=%s", rid)
            continue
        mapa = link.get("registro_numeros_por_codigo") or {}
        if not isinstance(mapa, dict):
            mapa = {}
        # Vínculos previos (sin enlaces por ítem): mismo emparejamiento de siempre.
        if not mapa and by_origen:
            mapa = _mapa_codigos_por_nombre_registros(contrato_id, reporte_id, by_origen)
            if mapa:
                mapa_persistir[str(reporte_id)] = mapa
        if not mapa:
            continue
        for origen_key, num_raw in mapa.items():
            try:
                num = int(num_raw)
            except (TypeError, ValueError):
                continue
            linea = by_origen.get(str(origen_key))
            if not linea:
                continue
            reg = _registro_por_numero(contrato_id, reporte_id, num)
            if reg is None or _registro_sellado_sync(reg, contrato_id):
                continue
            patch = patch_so_registro_desde_linea_planilla(linea)
            try:
                supabase.table("so_registros").update(patch).eq(
                    "contrato_id", int(contrato_id),
                ).eq("reporte_id", reporte_id).eq("numero_registro", num).execute()
                updated += 1
            except Exception as exc:
                errors.append(f"{origen_key}#{num}: {exc}")
                logger.exception(
                    "sync so_registros planilla→sicoe reporte=%s num=%s",
                    reporte_id, num,
                )

    persistir = bool(mapa_persistir or links_alerta)
    if persistir and planilla.get("id"):
        try:
            prev_meta = planilla.get("meta_cabecera") if isinstance(planilla.get("meta_cabecera"), dict) else {}
            links_new = []
            for lk in links:
                entry = dict(lk) if isinstance(lk, dict) else {}
                try:
                    rid_k = int(entry.get("reporte_id"))
                except (TypeError, ValueError):
                    links_new.append(entry)
                    continue
                if str(rid_k) in mapa_persistir:
                    entry["registro_numeros_por_codigo"] = mapa_persistir[str(rid_k)]
                if rid_k in links_alerta:
                    entry = marcar_alerta_link(entry, now)
                links_new.append(entry)
            new_meta = {**prev_meta, "sicoe_reportes": links_new}
            supabase.table("topo_planillas_tuberia").update({
                "meta_cabecera": new_meta,
                "updated_at": now,
            }).eq("id", planilla["id"]).eq("contrato_id", int(contrato_id)).execute()
        except Exception:
            logger.exception("persist mapa codigos tras sync planilla=%s", planilla.get("id"))

    return {"updated": updated, "errors": errors, "alerta": bool(links_alerta)}


def _coords_wgs_planilla(p: dict) -> tuple[Optional[float], Optional[float]]:
    meta = p.get("meta_cabecera") if isinstance(p.get("meta_cabecera"), dict) else {}
    norte = p.get("norte_ref")
    if norte is None:
        norte = meta.get("norte_abs_inicial")
    este = p.get("este_ref")
    if este is None:
        este = meta.get("este_abs_inicial")
    if este is None or norte is None:
        return None, None
    try:
        lon, lat = gk_bogota_to_wgs84(float(este), float(norte))
        return float(lat), float(lon)
    except Exception:
        return None, None


def _sicoe_rpc_numero(rpc_name: str, contrato_id: int) -> int:
    """Siguiente número foto/gráfico vía RPC (misma semántica que /next-foto)."""
    try:
        from main import supabase_execute, _sicoe_normalizar_numero_rpc
    except ImportError:
        def supabase_execute(fn):  # type: ignore
            return fn()

        def _sicoe_normalizar_numero_rpc(raw, etiqueta="consecutivo"):  # type: ignore
            if isinstance(raw, (int, float)):
                return int(raw)
            if isinstance(raw, list) and raw:
                return int(raw[0])
            if isinstance(raw, dict):
                for v in raw.values():
                    if isinstance(v, (int, float)):
                        return int(v)
            raise ValueError("RPC número inválido")

    raw = supabase_execute(
        lambda: supabase.rpc(rpc_name, {"p_contrato_id": contrato_id}).execute().data
    )
    return int(_sicoe_normalizar_numero_rpc(raw, rpc_name))


def _bytes_desde_evidencia_foto(foto: dict) -> tuple[Optional[bytes], str]:
    """Lee bytes de una evidencia (blob privado, data_uri o url pública)."""
    if not isinstance(foto, dict):
        return None, "image/jpeg"
    mime = str(foto.get("mime_type") or "image/jpeg").split(";")[0].strip() or "image/jpeg"
    data_uri = foto.get("data_uri")
    if data_uri:
        try:
            return _decode_imagen_b64(str(data_uri), mime)[0], mime
        except HTTPException:
            pass
    blob_path = str(foto.get("blob_path") or "").strip().lstrip("/")
    if blob_path:
        try:
            from azure_blob_storage import download_blob_bytes_private
            data = download_blob_bytes_private(blob_path)
            if data:
                return data, mime
        except Exception as exc:
            logger.warning("evidencia blob_path download: %s", exc)
    url = str(foto.get("url") or "").strip()
    if url.startswith("data:"):
        try:
            return _decode_imagen_b64(url, mime)[0], mime
        except HTTPException:
            return None, mime
    if url.startswith("http"):
        try:
            from azure_blob_storage import blob_path_from_url, download_blob_bytes
            bp = blob_path_from_url(url)
            if bp:
                return download_blob_bytes(bp), mime
            import httpx
            r = httpx.get(url, timeout=60.0, follow_redirects=True)
            r.raise_for_status()
            ct = (r.headers.get("content-type") or mime).split(";")[0].strip()
            return r.content, ct or mime
        except Exception as exc:
            logger.warning("evidencia url download: %s", exc)
    return None, mime


def _ext_mime(mime: str) -> str:
    m = (mime or "").lower()
    if "png" in m:
        return ".png"
    if "webp" in m:
        return ".webp"
    if "gif" in m:
        return ".gif"
    return ".jpg"


def _subir_bytes_sicoe_foto(contrato_id: int, content: bytes, mime: str) -> tuple[Optional[str], Optional[int]]:
    """Copia bytes al path público SICOE fotos; retorna (url, numero)."""
    try:
        from azure_blob_storage import path_sicoe_foto, upload_blob
        from main import _so_foto_hash_lookup, _so_foto_hash_upsert, _sha256_hex
    except ImportError as exc:
        logger.warning("imports sicoe foto: %s", exc)
        return None, None
    digest = _sha256_hex(content)
    existing = _so_foto_hash_lookup(contrato_id, digest)
    if existing and existing.get("foto_url"):
        return existing.get("foto_url"), existing.get("foto_numero")
    try:
        numero = _sicoe_rpc_numero("siguiente_numero_foto", contrato_id)
    except Exception as exc:
        logger.warning("siguiente_numero_foto: %s", exc)
        return None, None
    ext = _ext_mime(mime)
    blob_path = path_sicoe_foto(contrato_id, numero, ext)
    try:
        url = upload_blob(
            blob_path, content, mime or "image/jpeg",
            overwrite=True, contrato_id=contrato_id, storage_tipo="fotos",
        )
    except Exception as exc:
        logger.warning("upload foto sicoe desde planilla: %s", exc)
        return None, None
    _so_foto_hash_upsert(contrato_id, digest, url, numero)
    return url, numero


def _subir_bytes_sicoe_grafico(contrato_id: int, content: bytes, mime: str) -> tuple[Optional[str], Optional[int]]:
    try:
        from azure_blob_storage import path_sicoe_grafico, upload_blob
    except ImportError as exc:
        logger.warning("imports sicoe grafico: %s", exc)
        return None, None
    try:
        numero = _sicoe_rpc_numero("siguiente_numero_grafico", contrato_id)
    except Exception as exc:
        logger.warning("siguiente_numero_grafico: %s", exc)
        return None, None
    ext = _ext_mime(mime)
    blob_path = path_sicoe_grafico(contrato_id, numero, ext)
    try:
        url = upload_blob(
            blob_path, content, mime or "image/png",
            overwrite=True, contrato_id=contrato_id, storage_tipo="fotos",
        )
    except Exception as exc:
        logger.warning("upload grafico sicoe desde planilla: %s", exc)
        return None, None
    return url, numero


def _rollback_crear_reporte_planilla_parcial(
    contrato_id: int,
    reporte_id: Optional[int],
    *,
    supabase_execute=None,
) -> None:
    """Compensa un Crear reporte a medias: borra registros/puntos/cabecera y realinea contadores.

    Sin esto, un PGRST204 (p. ej. columna inexistente) deja reporte huérfano,
    puntos sueltos y números de reporte/registro consumidos.
    No toca planillas ni reportes ajenos.
    """
    if reporte_id is None:
        return
    cid = int(contrato_id)
    rid = int(reporte_id)
    exec_fn = supabase_execute or (lambda fn: fn())
    for label, fn in (
        (
            "so_registros",
            lambda: (
                supabase.table("so_registros")
                .delete()
                .eq("contrato_id", cid)
                .eq("reporte_id", rid)
                .execute()
            ),
        ),
        (
            "so_puntos_topograficos",
            lambda: (
                supabase.table("so_puntos_topograficos")
                .delete()
                .eq("contrato_id", cid)
                .eq("reporte_id", rid)
                .execute()
            ),
        ),
        (
            "so_reportes",
            lambda: (
                supabase.table("so_reportes")
                .delete()
                .eq("contrato_id", cid)
                .eq("id", rid)
                .execute()
            ),
        ),
    ):
        try:
            exec_fn(fn)
        except Exception:
            logger.exception(
                "rollback crear-reporte planilla: %s contrato=%s reporte=%s",
                label, cid, rid,
            )
    try:
        from main import (
            _sincronizar_contador_numero_registro,
            _sincronizar_contador_numero_reporte,
        )
        _sincronizar_contador_numero_reporte(cid)
        _sincronizar_contador_numero_registro(cid)
    except Exception:
        logger.exception(
            "rollback crear-reporte planilla: sync contadores contrato=%s", cid,
        )


def _insertar_puntos_topograficos_planilla(
    contrato_id: int, reporte_id: int, planilla: dict, uid: int,
) -> int:
    """Escribe Inicio/Fin en so_puntos_topograficos. Retorna cantidad insertada."""
    puntos = puntos_topograficos_desde_planilla(planilla)
    if not puntos:
        return 0
    rows = []
    for pt in puntos:
        rows.append({
            "contrato_id": contrato_id,
            "reporte_id": reporte_id,
            "punto": pt.get("punto"),
            "norte": pt.get("norte"),
            "este": pt.get("este"),
            "cota": pt.get("cota"),
            "descripcion": pt.get("descripcion"),
            "creado_por": uid,
        })
    try:
        from main import supabase_execute
    except ImportError:
        def supabase_execute(fn):  # type: ignore
            return fn()
    try:
        supabase_execute(
            lambda: supabase.table("so_puntos_topograficos").insert(rows).execute().data
        )
        return len(rows)
    except Exception as exc:
        logger.exception(
            "insert so_puntos_topograficos planilla→sicoe reporte=%s: %s",
            reporte_id, exc,
        )
        return 0


def _reemplazar_puntos_topograficos_planilla(
    contrato_id: int, reporte_id: int, planilla: dict, uid: int,
) -> int:
    """Borra puntos previos del reporte e inserta Inicio/Fin desde la planilla."""
    try:
        from main import supabase_execute
    except ImportError:
        def supabase_execute(fn):  # type: ignore
            return fn()
    try:
        supabase_execute(
            lambda: (
                supabase.table("so_puntos_topograficos")
                .delete()
                .eq("contrato_id", int(contrato_id))
                .eq("reporte_id", int(reporte_id))
                .execute()
            )
        )
    except Exception as exc:
        logger.exception(
            "delete so_puntos_topograficos reporte=%s: %s", reporte_id, exc,
        )
        raise HTTPException(500, "No se pudieron reemplazar las coordenadas topográficas.") from exc
    return _insertar_puntos_topograficos_planilla(contrato_id, reporte_id, planilla, uid)


def _norm_nombre_match(v: Any) -> str:
    return " ".join(str(v or "").strip().lower().split())


def _esquema_desde_data_uri(data_uri: Optional[str]) -> tuple[Optional[bytes], str]:
    raw = str(data_uri or "").strip()
    if not raw:
        return None, "image/png"
    try:
        content, mime = _decode_imagen_b64(raw, "image/png")
        return content, mime
    except HTTPException:
        return None, "image/png"


@router.post("/{contrato_id}/planillas-tuberia/{planilla_id}/crear-reporte-sicoe")
def crear_reporte_sicoe_desde_planilla(
    contrato_id: int,
    planilla_id: str,
    body: CrearReporteSicoeBody,
    current_user=Depends(get_current_user),
):
    """
    Crea so_reportes + so_registros con el ítem ya asignado en la planilla.
    El reporte queda en «No Revisados» (pestaña Ítem/Registros). Los niveles
    siguen en «No Revisado» hasta el cierre de la planilla.

    Todo o nada: si falla tras crear la cabecera (p. ej. insert de registros),
    se eliminan reporte/registros/puntos parciales y se realinean contadores.
    """
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "editar", contrato_id)
    p = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id)
    if not p:
        raise HTTPException(404, "Planilla no encontrada")

    # Bloqueo de reenvío / segundo vínculo (salvo Desarrollador)
    links_previos = _sicoe_links_from_meta(p.get("meta_cabecera"))
    if links_previos and not _es_desarrollador(current_user):
        raise HTTPException(
            409,
            "Esta planilla ya está vinculada a un reporte SICOE Obra. "
            "Solo el rol Desarrollador puede reenviar.",
        )

    capitulo = str(body.capitulo or "").strip()
    if not capitulo:
        raise HTTPException(422, "Capítulo requerido")
    if not body.subcontratista_id or not body.inspector_id:
        raise HTTPException(422, "Subcontratista e Inspector son requeridos")

    nombre = str(p.get("nombre") or "").strip()
    if not nombre:
        raise HTTPException(422, "La planilla debe tener nombre antes de crear el reporte.")

    filas = _filas(planilla_id)
    if not filas:
        raise HTTPException(422, "Guarde la cartera de campo con datos antes de crear el reporte.")

    try:
        calc = _calculo_para_vinculo_reporte(p, filas, _descuentos(planilla_id))
    except HTTPException as exc:
        raise HTTPException(
            422,
            "Configure diámetro y ancho de excavación, y asegúrese de tener cartera calculable.",
        ) from exc

    abs0, abs1 = abscisas_extremos_cartera(calc, filas)
    if body.abs_inicio is not None:
        abs0 = float(body.abs_inicio)
    if body.abs_final is not None:
        abs1 = float(body.abs_final)
    if abs0 is not None and abs1 is not None and abs0 > abs1:
        abs0, abs1 = abs1, abs0

    nodo_ini = (body.nodo_ini if body.nodo_ini is not None else None)
    nodo_fin = (body.nodo_fin if body.nodo_fin is not None else None)
    if isinstance(nodo_ini, str):
        nodo_ini = nodo_ini.strip() or None
    if isinstance(nodo_fin, str):
        nodo_fin = nodo_fin.strip() or None
    if not nodo_ini or not nodo_fin:
        raise HTTPException(422, "Nodo inicio y nodo fin son obligatorios.")

    pk_row = _fetch_pk_maestro(contrato_id, p.get("pk_id"))
    pk_id_id = None
    if isinstance(pk_row, dict) and pk_row.get("id") is not None:
        try:
            pk_id_id = int(pk_row["id"])
        except (TypeError, ValueError):
            pk_id_id = None
    tramo_lbl = None
    if isinstance(pk_row, dict):
        tramo_lbl = str(pk_row.get("tramo") or "").strip() or None
    if not tramo_lbl:
        # Fallback: etiqueta PK de la planilla si el maestro no trae tramo
        tramo_lbl = str(p.get("pk_id") or "").strip() or None

    lineas = lineas_planilla_a_registros_sicoe(
        calc, tipo=p.get("tipo"), tramo=tramo_lbl,
    )
    if not lineas:
        raise HTTPException(
            422,
            "No hay líneas de cantidad/descuento con valor ≠ 0 para generar registros.",
        )

    from topografia_planilla_sicoe_enlace import (
        ESTADO_REPORTE_CON_ITEM,
        campos_item_en_registro,
        capitulo_para_precio_item,
        competencia_unica_listado,
        competencias_elegidas_limpias,
        construir_enlace,
        item_de_linea,
        items_desde_meta,
        lineas_sin_item,
        lineas_sin_precio,
        mensaje_faltan_competencias,
        mensaje_faltan_items,
        mensaje_faltan_precios,
        normalizar_items_por_linea,
        precio_listado_cap_item,
        resolver_competencias_por_linea,
    )
    meta_items = p.get("meta_cabecera") if isinstance(p.get("meta_cabecera"), dict) else {}
    if body.sicoe_items_por_linea is not None:
        _assert_puede_cambiar_items(current_user, contrato_id, meta_items, {
            "sicoe_items_por_linea": body.sicoe_items_por_linea,
        })
        items_cobro = normalizar_items_por_linea(body.sicoe_items_por_linea)
    else:
        items_cobro = items_desde_meta(meta_items)
    faltan_item = lineas_sin_item(lineas, items_cobro, p.get("tipo"))
    if faltan_item:
        raise HTTPException(422, mensaje_faltan_items(faltan_item))
    # Precio por (capítulo del ítem, ítem): el capítulo del reporte no define el V.U.
    listado_idx: dict = {}
    try:
        from sicoe_valor_canonico import load_listado_vu_by_cap_item

        listado_idx = load_listado_vu_by_cap_item(supabase, int(contrato_id)) or {}
    except Exception:
        try:
            from main import _listado_precios_vu_by_cap_item

            listado_idx = _listado_precios_vu_by_cap_item(int(contrato_id)) or {}
        except Exception:
            listado_idx = {}
    faltan_precio = lineas_sin_precio(
        lineas, items_cobro, capitulo, listado_idx, p.get("tipo"),
    )
    if faltan_precio:
        raise HTTPException(422, mensaje_faltan_precios(faltan_precio))
    # Competencia: elección del popup; si falta, la del Listado de Precios.
    # El descuento hereda la de la línea de la que descuenta.
    listado_comp_por_id: dict[int, Optional[str]] = {}
    ids_listado = []
    for it in items_cobro.values():
        try:
            lid = int(it.get("item_listado_id")) if it.get("item_listado_id") is not None else None
        except (TypeError, ValueError):
            lid = None
        if lid is not None:
            ids_listado.append(lid)
    filas_listado: list[dict] = []
    if ids_listado:
        try:
            filas_listado = (
                supabase.table("listado_precios")
                .select("id, capitulo, competencia, item_numero")
                .eq("contrato_id", int(contrato_id))
                .in_("id", list(set(ids_listado)))
                .execute()
                .data
            ) or []
        except Exception:
            logger.exception("crear reporte: leer competencia del listado de precios")
            filas_listado = []
    for it in items_cobro.values():
        try:
            lid = int(it.get("item_listado_id")) if it.get("item_listado_id") is not None else None
        except (TypeError, ValueError):
            lid = None
        if lid is None:
            continue
        listado_comp_por_id[lid] = competencia_unica_listado(filas_listado, it)
    elegidas = competencias_elegidas_limpias(
        getattr(body, "sicoe_competencias_por_linea", None),
    )
    competencias_linea, faltan_comp = resolver_competencias_por_linea(
        lineas,
        items_cobro,
        tipo=p.get("tipo"),
        elegidas=elegidas,
        listado_por_item_id=listado_comp_por_id,
    )
    if faltan_comp:
        raise HTTPException(422, mensaje_faltan_competencias(faltan_comp))
    # Un ítem de otro capítulo no bloquea: el formulario lo confirma y, si el
    # usuario sigue, el reporte queda con el capítulo seleccionado y cada
    # registro con el capítulo/precio de su ítem.

    lat, lng = _coords_wgs_planilla(p)
    # costado del maestro PK («Derecho») → catálogo so_reportes.margen («Derecha»)
    margen = normalizar_margen_sicoe(p.get("costado"))
    uid = _uid(current_user)

    # 1) Cabecera so_reportes (mismo flujo que POST /sicoe-obra/.../reportes)
    try:
        from main import (
            _get_niveles_activos_contrato,
            _invalidate_dashboard_financial_caches,
            _so_registro_normalizar_graficos_historial,
            _so_registros_insert_rows_omit_missing,
            _so_reportes_normalizar_payload_cabecera,
            _sicoe_resolver_acta_semana_corte,
            registrar_log,
            supabase_execute,
        )
    except ImportError:
        _so_reportes_normalizar_payload_cabecera = None  # type: ignore
        _so_registro_normalizar_graficos_historial = lambda d: d  # type: ignore
        _so_registros_insert_rows_omit_missing = None  # type: ignore
        _sicoe_resolver_acta_semana_corte = lambda *_a, **_k: (None, None, None)  # type: ignore
        _get_niveles_activos_contrato = lambda *_a, **_k: [1, 2, 3]  # type: ignore
        _invalidate_dashboard_financial_caches = lambda *_a, **_k: None  # type: ignore
        registrar_log = None  # type: ignore

        def supabase_execute(fn):  # type: ignore
            return fn()

    numero = supabase_execute(
        lambda: supabase.rpc("siguiente_numero_reporte", {"p_contrato_id": contrato_id}).execute().data
    )
    acta_rpo_id, semana_id, corte_id = _sicoe_resolver_acta_semana_corte(
        int(contrato_id), int(body.subcontratista_id),
    )

    ubicacion_pk: dict[str, Any] = {}
    if isinstance(pk_row, dict):
        for k in ("tramo", "civ", "infraestructura", "calzada", "ubicacion"):
            val = pk_row.get(k)
            if val is not None and str(val).strip() != "":
                ubicacion_pk[k] = val
    if "tramo" not in ubicacion_pk and tramo_lbl:
        ubicacion_pk["tramo"] = tramo_lbl

    reporte_payload: dict[str, Any] = {
        "descripcion_actividad": nombre,
        "subcontratista_id": int(body.subcontratista_id),
        "inspector_id": int(body.inspector_id),
        "capitulo": capitulo,
        "pk_id_id": pk_id_id,
        "margen": margen,
        **ubicacion_pk,
        "abs_inicio": abs0,
        "abs_final": abs1,
        "nodo_ini": nodo_ini,
        "nodo_fin": nodo_fin,
        "coord_lat": lat,
        "coord_lng": lng,
        "tipo_localizacion": "unica",
        "estado": ESTADO_REPORTE_CON_ITEM,
        "contrato_id": contrato_id,
        "numero_reporte": numero,
        "creado_por": uid,
        "acta_rpo_id": acta_rpo_id,
        "semana_id": semana_id,
        "corte_id": corte_id,
    }
    if _so_reportes_normalizar_payload_cabecera:
        _so_reportes_normalizar_payload_cabecera(reporte_payload)

    reporte_id: Optional[int] = None
    reporte: dict[str, Any] = {}
    n_puntos = 0
    n_fotos = 0
    grafico_url = None
    inserted: list = []
    rows_ins: list[dict[str, Any]] = []
    link: dict[str, Any] = {}

    try:
        rep_rows = supabase_execute(
            lambda: supabase.table("so_reportes").insert(reporte_payload).execute().data
        )
        if not rep_rows:
            raise HTTPException(500, "No se pudo crear el reporte en SICOE Obra")
        reporte = rep_rows[0]
        reporte_id = int(reporte["id"])

        # 1b) Coordenadas topográficas (tabla so_puntos_topograficos — Inicio/Fin GK)
        n_puntos = _insertar_puntos_topograficos_planilla(contrato_id, reporte_id, p, uid)

        # 1c) Esquema del tramo → gráfico SICOE (compartido por todos los registros)
        grafico_numero = None
        graficos_historial: list[dict[str, Any]] = []
        esquema_bytes, esquema_mime = _esquema_desde_data_uri(getattr(body, "esquema_data_uri", None))
        if esquema_bytes:
            grafico_url, grafico_numero = _subir_bytes_sicoe_grafico(
                contrato_id, esquema_bytes, esquema_mime,
            )
            if grafico_url:
                graficos_historial = [{
                    "url": grafico_url,
                    "numero": grafico_numero,
                    "descripcion": "Esquema del tramo — planilla de tubería",
                    "nombre": "esquema_tramo.png",
                    "origen": "planilla_tuberia",
                }]

        # Evidencias fotográficas por línea (meta_cabecera)
        evidencias = _evidencias_from_meta(p)

        # 2) Números de registro + insert lote
        nlines = len(lineas)
        numeros: list[int] = []
        try:
            raw_nums = supabase_execute(
                lambda: supabase.rpc(
                    "siguiente_n_numeros_registro",
                    {"p_contrato_id": contrato_id, "p_n": nlines},
                ).execute().data
            )
            if isinstance(raw_nums, list) and len(raw_nums) == nlines:
                numeros = [int(x) for x in raw_nums]
        except Exception:
            numeros = []
        if len(numeros) != nlines:
            numeros = []
            for _ in range(nlines):
                numeros.append(int(supabase_execute(
                    lambda: supabase.rpc(
                        "siguiente_numero_registro", {"p_contrato_id": contrato_id}
                    ).execute().data
                )))

        niveles = _get_niveles_activos_contrato(int(contrato_id)) or [1, 2, 3]
        mapa_codigos: dict[str, int] = {}
        n_fotos = 0
        for line, num in zip(lineas, numeros):
            data = {k: v for k, v in line.items() if not str(k).startswith("_")}
            # Defensa: nunca persistir columnas de descuento no garantizadas en so_registros.
            data.pop("descuento_tuberia_explicacion", None)
            data.pop("descuento_tuberia_catalogo_id", None)
            # Solo Longitud/Ancho/Espesor como dims; cantidad (factor) vacío.
            # cantidad_total ya viene del Resumen (2 dec) — no recalcular PRODUCT.
            data["cantidad"] = None
            item_line = dict(item_de_linea(line, items_cobro, p.get("tipo")) or {})
            # Capítulo y V.U. del ítem asignado (no del capítulo general del reporte).
            cap_item = capitulo_para_precio_item(item_line, capitulo)
            vu_cap = precio_listado_cap_item(
                listado_idx, cap_item, item_line.get("item_numero"),
            )
            if vu_cap is not None:
                item_line["precio_unitario"] = vu_cap
            origen_comp = origen_key_linea_sicoe(line)
            if competencias_linea.get(origen_comp):
                item_line["competencia"] = competencias_linea[origen_comp]
            try:
                data.update(campos_item_en_registro(line, item_line))
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc
            if data.get("costo_directo") is not None:
                data["costo_directo"] = redondear_costo_directo_sicoe(data.get("costo_directo"))
            data.update({
                "reporte_id": reporte_id,
                "numero_registro": int(num),
                "contrato_id": contrato_id,
                "creado_por_reg": uid,
                "modificado_por_reg": uid,
                "bloqueado": False,
                "capitulo": cap_item or capitulo,
                "pk_id_id": pk_id_id,
                "margen": margen,
                **ubicacion_pk,
                "abs_inicio": abs0,
                "abs_final": abs1,
                "nodo_ini": nodo_ini,
                "nodo_fin": nodo_fin,
                "coord_lat": lat,
                "coord_lng": lng,
                "subcontratista_id": int(body.subcontratista_id),
                "inspector_id": int(body.inspector_id),
                "acta_rpo_id": acta_rpo_id,
                "semana_id": semana_id,
                "corte_id": corte_id,
            })
            # Foto de la línea → so_registros.foto_url
            scope = str(line.get("_origen_tabla") or "").strip()
            codigo = str(line.get("_origen_codigo") or "").strip()
            fotos_linea = list((evidencias.get(scope) or {}).get(codigo) or [])
            if fotos_linea:
                content, mime = _bytes_desde_evidencia_foto(fotos_linea[0])
                if content:
                    foto_url, foto_numero = _subir_bytes_sicoe_foto(contrato_id, content, mime)
                    if foto_url:
                        data["foto_url"] = foto_url
                        data["foto_numero"] = foto_numero
                        data["foto_descripcion"] = (
                            str(fotos_linea[0].get("nombre") or "").strip()
                            or f"Evidencia {codigo}"
                        )
                        n_fotos += 1
            # Esquema del tramo → grafico_url / graficos_historial
            if grafico_url:
                data["grafico_url"] = grafico_url
                data["grafico_numero"] = grafico_numero
                data["grafico_descripcion"] = "Esquema del tramo — planilla de tubería"
                data["graficos_historial"] = list(graficos_historial)
            for n in niveles:
                try:
                    ni = int(n)
                except (TypeError, ValueError):
                    continue
                if 1 <= ni <= 6:
                    data[f"nivel{ni}_estado"] = "No Revisado"
                    data[f"nivel{ni}_usuario_id"] = None
                    data[f"nivel{ni}_fecha"] = None
            _so_registro_normalizar_graficos_historial(data)
            rows_ins.append(data)
            origen_key = origen_key_linea_sicoe(line)
            mapa_codigos[origen_key] = int(num)

        if _so_registros_insert_rows_omit_missing:
            inserted = _so_registros_insert_rows_omit_missing(rows_ins) or []
        else:
            inserted = supabase_execute(
                lambda: supabase.table("so_registros").insert(rows_ins).execute().data
            ) or []
        by_num: dict[int, dict] = {}
        for row in inserted:
            try:
                by_num[int(row.get("numero_registro"))] = row
            except (TypeError, ValueError):
                continue
        if any(not (row or {}).get("id") for row in by_num.values()) or len(by_num) != len(numeros):
            try:
                fetched = (
                    supabase.table("so_registros")
                    .select("id,numero_registro")
                    .eq("contrato_id", int(contrato_id))
                    .eq("reporte_id", reporte_id)
                    .execute()
                    .data
                ) or []
                for row in fetched:
                    try:
                        by_num[int(row.get("numero_registro"))] = {
                            **(by_num.get(int(row.get("numero_registro"))) or {}),
                            **row,
                        }
                    except (TypeError, ValueError):
                        continue
            except Exception:
                logger.exception("leer ids de registros del reporte %s", reporte_id)
        enlaces_planilla: list[dict[str, Any]] = []
        for line, num in zip(lineas, numeros):
            item_line = item_de_linea(line, items_cobro, p.get("tipo")) or {}
            row = by_num.get(int(num)) or {}
            try:
                rid = int(row["id"]) if row.get("id") is not None else None
            except (TypeError, ValueError, KeyError):
                rid = None
            enlaces_planilla.append(construir_enlace(
                line, item_line, registro_id=rid, numero_registro=int(num),
            ))

        # 3) Vínculo cruzado en meta_cabecera de la planilla
        prev_meta = p.get("meta_cabecera") if isinstance(p.get("meta_cabecera"), dict) else {}
        links = _sicoe_links_from_meta(prev_meta)
        link = {
            "reporte_id": reporte_id,
            "numero_reporte": reporte.get("numero_reporte"),
            "created_at": _now(),
            "capitulo": capitulo,
            "n_registros": len(rows_ins),
            "registro_numeros_por_codigo": mapa_codigos,
            "enlaces": enlaces_planilla,
            "n_puntos_topograficos": n_puntos,
            "n_fotos_sincronizadas": n_fotos,
            "esquema_adjunto": bool(grafico_url),
        }
        links.append(link)
        new_meta = {**prev_meta, "sicoe_reportes": links, "sicoe_items_por_linea": items_cobro}
        supabase.table("topo_planillas_tuberia").update({
            "meta_cabecera": new_meta,
            "updated_at": _now(),
            "version": int(p.get("version") or 1) + 1,
        }).eq("id", planilla_id).execute()
    except HTTPException:
        _rollback_crear_reporte_planilla_parcial(
            contrato_id, reporte_id, supabase_execute=supabase_execute,
        )
        raise
    except Exception as exc:
        logger.exception(
            "crear reporte planilla falló contrato=%s planilla=%s reporte=%s: %s",
            contrato_id, planilla_id, reporte_id, exc,
        )
        _rollback_crear_reporte_planilla_parcial(
            contrato_id, reporte_id, supabase_execute=supabase_execute,
        )
        detail = str(exc) or "No se pudo crear el reporte SICOE desde la planilla"
        raise HTTPException(500, detail) from exc

    try:
        if registrar_log:
            from main import _audit_user_contrato
            u_log = _audit_user_contrato(current_user, contrato_id)
            registrar_log(
                u_log, "CREAR", "SICOE", "reporte", str(reporte_id),
                {
                    "origen": "planilla_tuberia",
                    "planilla_id": planilla_id,
                    "numero_reporte": reporte.get("numero_reporte"),
                    "n_registros": len(rows_ins),
                    "n_puntos_topograficos": n_puntos,
                    "n_fotos_sincronizadas": n_fotos,
                    "esquema_adjunto": bool(grafico_url),
                },
            )
    except Exception:
        logger.exception("audit crear reporte desde planilla")
    _audit(
        contrato_id,
        planilla_id,
        "GENERAR_REPORTE",
        current_user,
        {
            "reporte_id": reporte_id,
            "numero_reporte": reporte.get("numero_reporte"),
            "n_registros": len(inserted) or len(rows_ins),
            **(
                {"planilla_aprobada": True, "fecha_hora_colombia": _fecha_hora_colombia()}
                if _planilla_tuberia_sellada(p) else {}
            ),
        },
        valor_anterior=snapshot_planilla_tuberia(p),
    )
    try:
        _invalidate_dashboard_financial_caches(int(contrato_id))
    except Exception:
        pass

    return {
        "ok": True,
        "reporte": reporte,
        "reporte_id": reporte_id,
        "numero_reporte": reporte.get("numero_reporte"),
        "n_registros": len(inserted) or len(rows_ins),
        "n_puntos_topograficos": n_puntos,
        "n_fotos_sincronizadas": n_fotos,
        "esquema_adjunto": bool(grafico_url),
        "link": link,
        "planilla": _detalle(contrato_id, planilla_id),
    }


@router.post("/{contrato_id}/planillas-tuberia/{planilla_id}/asociar-reporte-sicoe")
def asociar_reporte_sicoe_existente(
    contrato_id: int,
    planilla_id: str,
    body: AsociarReporteSicoeBody,
    current_user=Depends(get_current_user),
):
    """
    Vincula la planilla a un so_reportes ya existente.
    Siempre reemplaza coordenadas y actualiza fotos.
    Si el reporte no tiene gráfico, exige esquema_data_uri y lo aplica a todos
    los registros; si ya tiene, reutiliza esos gráficos en ítems nuevos sin
    modificarlos. Opcionalmente inserta en «Sin Asignar Ítem» las líneas
    marcadas (origenes_seleccionados); permite duplicados si ya existían.
    Las cantidades del resto se sincronizan en Guardar mientras no esté sellada.
    Si la planilla ya tiene un vínculo SICOE (crear o asociar), se rechaza salvo Dev.
    """
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "editar", contrato_id)
    p = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id)
    if not p:
        raise HTTPException(404, "Planilla no encontrada")

    # Un solo vínculo por planilla (crear o asociar). Salvo Desarrollador.
    links_previos = _sicoe_links_from_meta(p.get("meta_cabecera"))
    if links_previos and not _es_desarrollador(current_user):
        raise HTTPException(
            409,
            "Esta planilla ya está vinculada a un reporte SICOE Obra. "
            "Solo el rol Desarrollador puede re-asociar.",
        )

    nombre = str(p.get("nombre") or "").strip()
    if not nombre:
        raise HTTPException(422, "La planilla debe tener nombre antes de asociar el reporte.")

    esquema_bytes, esquema_mime = _esquema_desde_data_uri(body.esquema_data_uri)

    try:
        from main import (
            _get_niveles_activos_contrato,
            _invalidate_dashboard_financial_caches,
            _so_registro_normalizar_graficos_historial,
            registrar_log,
            supabase_execute,
        )
    except ImportError:
        _so_registro_normalizar_graficos_historial = lambda d: d  # type: ignore
        _get_niveles_activos_contrato = lambda *_a, **_k: [1, 2, 3]  # type: ignore
        _invalidate_dashboard_financial_caches = lambda *_a, **_k: None  # type: ignore
        registrar_log = None  # type: ignore

        def supabase_execute(fn):  # type: ignore
            return fn()

    _REP_SELECT = (
        "id,numero_reporte,descripcion_actividad,estado,contrato_id,"
        "capitulo,subcontratista_id,inspector_id,pk_id_id,margen,"
        "tramo,civ,infraestructura,calzada,ubicacion,"
        "abs_inicio,abs_final,nodo_ini,nodo_fin,coord_lat,coord_lng,"
        "acta_rpo_id,semana_id,corte_id"
    )
    reporte = None
    if body.reporte_id is not None:
        rows = supabase_execute(
            lambda: (
                supabase.table("so_reportes")
                .select(_REP_SELECT)
                .eq("contrato_id", int(contrato_id))
                .eq("id", int(body.reporte_id))
                .limit(1)
                .execute()
                .data
            )
        ) or []
        reporte = rows[0] if rows else None
    elif body.numero_reporte is not None:
        rows = supabase_execute(
            lambda: (
                supabase.table("so_reportes")
                .select(_REP_SELECT)
                .eq("contrato_id", int(contrato_id))
                .eq("numero_reporte", int(body.numero_reporte))
                .limit(1)
                .execute()
                .data
            )
        ) or []
        reporte = rows[0] if rows else None
    else:
        raise HTTPException(422, "Indique reporte_id o numero_reporte.")

    if not reporte:
        raise HTTPException(404, "Reporte SICOE no encontrado en este contrato.")
    reporte_id = int(reporte["id"])
    uid = _uid(current_user)

    filas = _filas(planilla_id)
    if not filas:
        raise HTTPException(422, "Guarde la cartera de campo con datos antes de asociar el reporte.")

    try:
        calc = _calculo_para_vinculo_reporte(p, filas, _descuentos(planilla_id))
    except HTTPException as exc:
        raise HTTPException(
            422,
            "Configure diámetro y ancho de excavación, y asegúrese de tener cartera calculable.",
        ) from exc

    evidencias = _evidencias_from_meta(p)
    ev_check = validar_evidencias_fotograficas(calc, evidencias)
    if not ev_check.get("ok"):
        raise HTTPException(422, {
            "mensaje": mensaje_faltan_evidencias(ev_check.get("faltantes") or []),
            "faltantes": ev_check.get("faltantes") or [],
        })

    pk_row = _fetch_pk_maestro(contrato_id, p.get("pk_id"))
    tramo_lbl = None
    if isinstance(pk_row, dict):
        tramo_lbl = str(pk_row.get("tramo") or "").strip() or None
    if not tramo_lbl:
        tramo_lbl = str(p.get("pk_id") or "").strip() or None

    lineas = lineas_planilla_a_registros_sicoe(
        calc, tipo=p.get("tipo"), tramo=tramo_lbl,
    )

    # 1) Coordenadas: reemplazar tabla so_puntos_topograficos
    n_puntos = _reemplazar_puntos_topograficos_planilla(contrato_id, reporte_id, p, uid)

    regs = supabase_execute(
        lambda: (
            supabase.table("so_registros")
            .select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("reporte_id", reporte_id)
            .execute()
            .data
        )
    ) or []
    planilla_aprobada = _planilla_tuberia_sellada(p)

    def _registro_intocable(reg: Optional[dict]) -> bool:
        """Planilla aprobada: no modificar registros ya sellados en SICOE."""
        return bool(planilla_aprobada and reg and _registro_sellado_sync(reg, contrato_id))

    reporte_ya_tiene_grafico = any(_registro_sicoe_tiene_grafico(r) for r in regs)
    n_graf = 0
    grafico_url: Optional[str] = None
    grafico_numero: Any = None
    grafico_descripcion: Optional[str] = "Esquema del tramo — planilla de tubería"
    graficos_historial: list = []
    esquema_adjunto = False

    # 2) Gráfico: subir esquema solo si el reporte aún no tiene; si ya tiene, reutilizar.
    if reporte_ya_tiene_grafico:
        grafico_url, grafico_numero, grafico_descripcion, graficos_historial = (
            _primer_grafico_desde_registros(regs)
        )
        if not grafico_descripcion:
            grafico_descripcion = "Esquema del tramo — planilla de tubería"
        # No se modifican los gráficos existentes del reporte.
    else:
        if not esquema_bytes:
            raise HTTPException(
                422,
                "El esquema del tramo es obligatorio para actualizar el gráfico.",
            )
        grafico_url, grafico_numero = _subir_bytes_sicoe_grafico(
            contrato_id, esquema_bytes, esquema_mime,
        )
        if not grafico_url:
            raise HTTPException(500, "No se pudo subir el esquema del tramo como gráfico SICOE.")
        graficos_historial = [{
            "url": grafico_url,
            "numero": grafico_numero,
            "descripcion": "Esquema del tramo — planilla de tubería (asociada)",
            "nombre": "esquema_tramo.png",
            "origen": "planilla_tuberia_asociar",
        }]
        esquema_adjunto = True

        # 2a) Reemplazar gráfico en TODOS los registros del reporte (no depende de match por nombre).
        patch_graf: dict[str, Any] = {
            "grafico_url": grafico_url,
            "grafico_numero": grafico_numero,
            "grafico_descripcion": "Esquema del tramo — planilla de tubería",
            "graficos_historial": list(graficos_historial),
            "modificado_por_reg": uid,
        }
        _so_registro_normalizar_graficos_historial(patch_graf)
        regs_graf = [r for r in regs if not _registro_intocable(r)]
        if regs_graf:
            try:
                ids_graf = [int(r["id"]) for r in regs_graf if r.get("id") is not None]
                supabase_execute(
                    lambda: (
                        supabase.table("so_registros")
                        .update(patch_graf)
                        .eq("contrato_id", int(contrato_id))
                        .eq("reporte_id", int(reporte_id))
                        .in_("id", ids_graf)
                        .execute()
                    )
                )
                n_graf = len(ids_graf)
            except Exception as exc:
                logger.exception("asociar grafico masivo reporte=%s: %s", reporte_id, exc)
                raise HTTPException(
                    500,
                    "No se pudo reemplazar el gráfico en los registros del reporte.",
                ) from exc

    # 2b) Fotos por línea: match por nombre de ítem (sin tocar cantidades).
    by_nombre: dict[str, dict] = {}
    for r in regs:
        key = _norm_nombre_match(r.get("nombre"))
        if key and key not in by_nombre:
            by_nombre[key] = r

    mapa_codigos: dict[str, int] = {}
    n_fotos = 0
    for line in lineas:
        origen_key = origen_key_linea_sicoe(line)
        nombre_line = _norm_nombre_match(line.get("nombre"))
        reg = by_nombre.get(nombre_line) if nombre_line else None
        if not reg:
            continue
        try:
            mapa_codigos[origen_key] = int(reg.get("numero_registro"))
        except (TypeError, ValueError):
            pass

        scope = str(line.get("_origen_tabla") or "").strip()
        codigo = str(line.get("_origen_codigo") or "").strip()
        fotos_linea = list((evidencias.get(scope) or {}).get(codigo) or [])
        if not fotos_linea or _registro_intocable(reg):
            continue
        content, mime = _bytes_desde_evidencia_foto(fotos_linea[0])
        if not content:
            continue
        foto_url, foto_numero = _subir_bytes_sicoe_foto(contrato_id, content, mime)
        if not foto_url:
            continue
        patch_foto: dict[str, Any] = {
            "foto_url": foto_url,
            "foto_numero": foto_numero,
            "foto_descripcion": (
                str(fotos_linea[0].get("nombre") or "").strip()
                or f"Evidencia {codigo}"
            ),
            "modificado_por_reg": uid,
        }
        try:
            supabase_execute(
                lambda rid=reg["id"], payload=dict(patch_foto): (
                    supabase.table("so_registros")
                    .update(payload)
                    .eq("id", int(rid))
                    .eq("contrato_id", int(contrato_id))
                    .execute()
                )
            )
            n_fotos += 1
        except Exception as exc:
            logger.exception(
                "asociar foto so_registro id=%s reporte=%s: %s",
                reg.get("id"), reporte_id, exc,
            )

    # 2c) Insertar líneas marcadas como registros nuevos en Sin Asignar Ítem.
    lineas_crear, origenes_faltantes = resolver_lineas_por_origenes_seleccionados(
        lineas, body.origenes_seleccionados,
    )
    if origenes_faltantes:
        raise HTTPException(
            422,
            "No se encontraron en la planilla las líneas seleccionadas para crear "
            f"registros: {', '.join(origenes_faltantes)}. "
            "Guarde la cartera y vuelva a intentar.",
        )
    n_creados = 0
    if lineas_crear:
        nlines = len(lineas_crear)
        numeros: list[int] = []
        try:
            raw_nums = supabase_execute(
                lambda: supabase.rpc(
                    "siguiente_n_numeros_registro",
                    {"p_contrato_id": contrato_id, "p_n": nlines},
                ).execute().data
            )
            if isinstance(raw_nums, list) and len(raw_nums) == nlines:
                numeros = [int(x) for x in raw_nums]
        except Exception:
            numeros = []
        if len(numeros) != nlines:
            numeros = []
            for _ in range(nlines):
                numeros.append(int(supabase_execute(
                    lambda: supabase.rpc(
                        "siguiente_numero_registro", {"p_contrato_id": contrato_id}
                    ).execute().data
                )))

        niveles = _get_niveles_activos_contrato(int(contrato_id)) or [1, 2, 3]
        cab_keys = (
            "capitulo", "subcontratista_id", "inspector_id", "pk_id_id", "margen",
            "tramo", "civ", "infraestructura", "calzada", "ubicacion",
            "abs_inicio", "abs_final", "nodo_ini", "nodo_fin",
            "coord_lat", "coord_lng", "acta_rpo_id", "semana_id", "corte_id",
        )
        cab_from_rep: dict[str, Any] = {}
        for k in cab_keys:
            if reporte.get(k) is not None:
                cab_from_rep[k] = reporte.get(k)

        rows_ins: list[dict[str, Any]] = []
        for line, num in zip(lineas_crear, numeros):
            data = {k: v for k, v in line.items() if not str(k).startswith("_")}
            data.pop("descuento_tuberia_explicacion", None)
            data.pop("descuento_tuberia_catalogo_id", None)
            data["cantidad"] = None
            if data.get("costo_directo") is not None:
                data["costo_directo"] = redondear_costo_directo_sicoe(data.get("costo_directo"))
            data.update({
                "reporte_id": reporte_id,
                "numero_registro": int(num),
                "contrato_id": contrato_id,
                "creado_por_reg": uid,
                "modificado_por_reg": uid,
                "bloqueado": False,
                **cab_from_rep,
            })
            scope = str(line.get("_origen_tabla") or "").strip()
            codigo = str(line.get("_origen_codigo") or "").strip()
            fotos_linea = list((evidencias.get(scope) or {}).get(codigo) or [])
            if fotos_linea:
                content, mime = _bytes_desde_evidencia_foto(fotos_linea[0])
                if content:
                    foto_url, foto_numero = _subir_bytes_sicoe_foto(contrato_id, content, mime)
                    if foto_url:
                        data["foto_url"] = foto_url
                        data["foto_numero"] = foto_numero
                        data["foto_descripcion"] = (
                            str(fotos_linea[0].get("nombre") or "").strip()
                            or f"Evidencia {codigo}"
                        )
                        n_fotos += 1
            if grafico_url or graficos_historial:
                data["grafico_url"] = grafico_url
                data["grafico_numero"] = grafico_numero
                data["grafico_descripcion"] = (
                    grafico_descripcion or "Esquema del tramo — planilla de tubería"
                )
                data["graficos_historial"] = list(graficos_historial)
            for n in niveles:
                try:
                    ni = int(n)
                except (TypeError, ValueError):
                    continue
                if 1 <= ni <= 6:
                    data[f"nivel{ni}_estado"] = "No Revisado"
                    data[f"nivel{ni}_usuario_id"] = None
                    data[f"nivel{ni}_fecha"] = None
            _so_registro_normalizar_graficos_historial(data)
            rows_ins.append(data)
            origen_key = origen_key_linea_sicoe(line)
            mapa_codigos[origen_key] = int(num)

        try:
            supabase_execute(
                lambda: supabase.table("so_registros").insert(rows_ins).execute().data
            )
            n_creados = len(rows_ins)
            # Solo contar como “gráficos actualizados” cuando se subió esquema nuevo.
            if esquema_adjunto:
                n_graf += n_creados
        except Exception as exc:
            logger.exception("asociar insert so_registros reporte=%s: %s", reporte_id, exc)
            raise HTTPException(
                500,
                "No se pudieron crear los registros seleccionados en el reporte SICOE.",
            ) from exc
        try:
            _invalidate_dashboard_financial_caches(int(contrato_id))
        except Exception:
            pass

    # 3) Vínculo en meta. solo_adjunto = True si no se crearon registros nuevos.
    prev_meta = p.get("meta_cabecera") if isinstance(p.get("meta_cabecera"), dict) else {}
    links = _sicoe_links_from_meta(prev_meta)
    link = {
        "reporte_id": reporte_id,
        "numero_reporte": reporte.get("numero_reporte"),
        "created_at": _now(),
        "asociado_at": _now(),
        "solo_adjunto": n_creados == 0,
        "n_registros": len(regs) + n_creados,
        "n_registros_creados": n_creados,
        "registro_numeros_por_codigo": mapa_codigos,
        "n_puntos_topograficos": n_puntos,
        "n_fotos_sincronizadas": n_fotos,
        "n_graficos_actualizados": n_graf,
        "esquema_adjunto": esquema_adjunto,
        "grafico_reutilizado": bool(reporte_ya_tiene_grafico and not esquema_adjunto),
        "origen": "asociar",
    }
    # Reemplazar vínculo previo al mismo reporte_id si existía
    links = [
        x for x in links
        if not (
            isinstance(x, dict)
            and str(x.get("reporte_id")) == str(reporte_id)
        )
    ]
    links.append(link)
    new_meta = {**prev_meta, "sicoe_reportes": links}
    supabase.table("topo_planillas_tuberia").update({
        "meta_cabecera": new_meta,
        "updated_at": _now(),
        "version": int(p.get("version") or 1) + 1,
    }).eq("id", planilla_id).execute()

    try:
        if registrar_log:
            from main import _audit_user_contrato
            u_log = _audit_user_contrato(current_user, contrato_id)
            registrar_log(
                u_log, "ACTUALIZAR", "SICOE", "reporte", str(reporte_id),
                {
                    "origen": "planilla_tuberia_asociar",
                    "planilla_id": planilla_id,
                    "numero_reporte": reporte.get("numero_reporte"),
                    "n_puntos_topograficos": n_puntos,
                    "n_fotos_sincronizadas": n_fotos,
                    "n_graficos_actualizados": n_graf,
                    "n_registros_creados": n_creados,
                    "solo_adjunto": n_creados == 0,
                },
            )
    except Exception:
        logger.exception("audit asociar reporte desde planilla")
    _audit(
        contrato_id,
        planilla_id,
        "ASOCIAR_REPORTE",
        current_user,
        {
            "reporte_id": reporte_id,
            "numero_reporte": reporte.get("numero_reporte"),
            "n_registros_creados": n_creados,
            **(
                {"planilla_aprobada": True, "fecha_hora_colombia": _fecha_hora_colombia()}
                if _planilla_tuberia_sellada(p) else {}
            ),
        },
        valor_anterior=snapshot_planilla_tuberia(p),
    )

    return {
        "ok": True,
        "reporte": reporte,
        "reporte_id": reporte_id,
        "numero_reporte": reporte.get("numero_reporte"),
        "n_puntos_topograficos": n_puntos,
        "n_fotos_sincronizadas": n_fotos,
        "n_graficos_actualizados": n_graf,
        "n_registros_creados": n_creados,
        "esquema_adjunto": True,
        "solo_adjunto": n_creados == 0,
        "link": link,
        "planilla": _detalle(contrato_id, planilla_id),
    }


@router.post("/{contrato_id}/planillas-tuberia/{planilla_id}/cerrar")
def cerrar(contrato_id: int, planilla_id: str, current_user=Depends(get_current_user)):
    """
    Cierre manual (API / compatibilidad).
    En UI el cierre ocurre al aprobar interventoría (nivel 2); este endpoint
    permanece por si se invoca desde herramientas o flujos legacy.
    """
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "editar", contrato_id)
    p = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id)
    if not p:
        raise HTTPException(404, "Planilla no encontrada")
    _ejecutar_cierre_planilla_tuberia(
        contrato_id, planilla_id, p, current_user, estado_final="cerrado",
    )
    return _detalle(contrato_id, planilla_id)


def _ejecutar_cierre_planilla_tuberia(
    contrato_id: int,
    planilla_id: str,
    p: dict,
    current_user,
    *,
    estado_final: str = "cerrado",
    validado_por: Optional[int] = None,
) -> dict:
    """
    Congela cartera, genera snapshot y consolidado.
    estado_final: 'cerrado' (legacy) o 'validado' (auto-cierre al aprobar N2).
    """
    estado_act = (p.get("estado") or "").lower()
    if estado_act not in ("borrador", "cerrado"):
        # Ya validada u otro estado: no re-cerrar.
        if estado_act == "validado" and estado_final == "validado":
            _sellar_registros_enlazados_planilla(contrato_id, p, current_user)
            return p
        raise HTTPException(422, "Solo se cierran planillas en borrador (o cerrado previo a sello).")
    if estado_act == "borrador":
        filas = _filas(planilla_id)
        if not filas:
            raise HTTPException(
                422,
                "No hay cartera para cerrar. Guarde la cartera de campo (con datos) "
                "antes de que interventoría apruebe la planilla.",
            )
        calc = _calcular(p, filas, _descuentos(planilla_id))
    else:
        # Ya cerrada: reutilizar snapshot si existe; si no, recalcular.
        calc = p.get("calculo_snapshot")
        if not isinstance(calc, dict) or not calc:
            filas = _filas(planilla_id)
            if not filas:
                raise HTTPException(422, "No hay cartera para cerrar.")
            calc = _calcular(p, filas, _descuentos(planilla_id))

    now = _now()
    uid = _uid(current_user)
    estado_out = "validado" if estado_final == "validado" else "cerrado"
    update: dict[str, Any] = {
        "estado": estado_out,
        "calculo_snapshot": calc,
        "version": int(p.get("version") or 1) + 1,
        "updated_at": now,
    }
    # Sellar versión del motor junto al snapshot (meta + cálculo).
    from topografia_planilla_tuberia_motor import (
        MOTOR_VIGENTE,
        merge_motor_en_meta,
        resolver_motor_calculo,
        stamp_motor_en_calculo,
    )
    motor_sello = resolver_motor_calculo(p) if estado_act != "borrador" else MOTOR_VIGENTE
    # Al cerrar desde borrador se usa el motor vigente de ese momento.
    if estado_act == "borrador":
        motor_sello = MOTOR_VIGENTE
    calc = stamp_motor_en_calculo(calc if isinstance(calc, dict) else {}, motor_sello)
    update["calculo_snapshot"] = calc
    prev_meta = p.get("meta_cabecera") if isinstance(p.get("meta_cabecera"), dict) else {}
    update["meta_cabecera"] = merge_motor_en_meta(prev_meta, motor_sello)
    consol = construir_fila_consolidado(
        {**p, "estado": estado_out, "cerrado_at": p.get("cerrado_at") or now, "contrato_id": contrato_id},
        calc,
    )
    if not p.get("cerrado_at"):
        update["cerrado_at"] = now
        update["cerrado_por"] = uid
    if estado_out == "validado":
        update["validado_at"] = now
        update["validado_por"] = validado_por if validado_por is not None else uid

    supabase.table("topo_planillas_tuberia").update(update).eq("id", planilla_id).execute()
    supabase.table("topo_planilla_tuberia_consolidado").delete().eq("planilla_id", planilla_id).execute()
    supabase.table("topo_planilla_tuberia_consolidado").insert({
        "contrato_id": contrato_id,
        "planilla_id": planilla_id,
        "c01_planilla_id": consol.get("c01_planilla_id"),
        "c02_tipo": consol.get("c02_tipo"),
        "c03_pk_id": consol.get("c03_pk_id"),
        "c04_nombre": consol.get("c04_nombre"),
        "c05_costado": consol.get("c05_costado"),
        "c06_abscisa_inicial": consol.get("c06_abscisa_inicial"),
        "c07_abscisa_final": consol.get("c07_abscisa_final"),
        "c08_longitud_m": consol.get("c08_longitud_m"),
        "c09_diametro_m": consol.get("c09_diametro_m"),
        "c10_espesor_m": consol.get("c10_espesor_m"),
        "c11_relacion_atraque": consol.get("c11_relacion_atraque"),
        "c12_ancho_excavacion_m": consol.get("c12_ancho_excavacion_m"),
        "c13_vol_excavacion_m3": consol.get("c13_vol_excavacion_m3"),
        "c14_vol_triturado_m3": consol.get("c14_vol_triturado_m3"),
        "c15_vol_relleno_m3": consol.get("c15_vol_relleno_m3"),
        "c16_area_geotextil_m2": consol.get("c16_area_geotextil_m2"),
        "c17_long_tuberia_m": consol.get("c17_long_tuberia_m"),
        "c18_norte_ref": consol.get("c18_norte_ref"),
        "c19_este_ref": consol.get("c19_este_ref"),
        "c20_estado": estado_out,
        "c21_cerrado_at": update.get("cerrado_at") or p.get("cerrado_at") or now,
        "c22_contrato_id": contrato_id,
    }).execute()
    _audit(
        contrato_id, planilla_id,
        "CERRAR" if estado_out == "cerrado" else "CERRAR_AL_APROBAR_N2",
        current_user,
        {"consolidado": consol, "estado": estado_out},
    )
    if estado_out == "validado":
        _sellar_registros_enlazados_planilla(
            contrato_id, {**p, **update}, current_user,
        )
    return {**p, **update}


def _sellar_registros_enlazados_planilla(contrato_id: int, planilla: dict, current_user) -> int:
    """Sello de validación de cantidades al cerrar por interventoría.

    Reutiliza niveles activos → Aprobado y ``_sicoe_aplicar_bloqueado_si_nivel_es_maximo``.
    Solo los registros del enlace. Idempotente si ya están en el nivel máximo.
    """
    from topografia_planilla_sicoe_enlace import (
        enlaces_de_meta,
        limpiar_alerta_link,
        payload_sellado_registro,
    )
    meta = planilla.get("meta_cabecera") if isinstance(planilla.get("meta_cabecera"), dict) else {}
    enlaces = enlaces_de_meta(meta)
    if not enlaces:
        return 0
    try:
        from main import (
            _get_nivel_numero_maximo_contrato,
            _get_niveles_activos_contrato,
            _registro_nivel_max_aprobado,
            _sicoe_aplicar_bloqueado_si_nivel_es_maximo,
        )
    except ImportError:
        logger.exception("sellado: helpers SICOE no disponibles")
        return 0
    niveles = _get_niveles_activos_contrato(int(contrato_id)) or [1, 2, 3]
    max_n = _get_nivel_numero_maximo_contrato(int(contrato_id))
    now = _now()
    uid = _uid(current_user)
    sellados = 0
    for en in enlaces:
        try:
            rid = int(en.get("registro_id"))
        except (TypeError, ValueError):
            continue
        reg = _registro_por_id(contrato_id, rid)
        if not reg or _registro_nivel_max_aprobado(reg, int(contrato_id)):
            continue
        update = payload_sellado_registro(niveles, uid, now)
        _sicoe_aplicar_bloqueado_si_nivel_es_maximo(
            int(contrato_id), int(max_n), update, "Aprobado",
        )
        supabase.table("so_registros").update(update).eq("id", rid).eq(
            "contrato_id", int(contrato_id),
        ).execute()
        cambios = [
            {"campo": k, "anterior": reg.get(k), "nuevo": v}
            for k, v in update.items()
            if reg.get(k) != v and (str(k).endswith("_estado") or k == "bloqueado")
        ]
        _log_sync_registro(
            current_user, contrato_id, rid, cambios,
            origen_cambio="planilla",
            planilla_id=planilla.get("id"),
            reporte_id=None,
            item_numero=en.get("item_numero"),
        )
        sellados += 1
    links = _sicoe_links_from_meta(meta)
    if links and planilla.get("id"):
        limpios = [limpiar_alerta_link(lk) if isinstance(lk, dict) else lk for lk in links]
        try:
            supabase.table("topo_planillas_tuberia").update({
                "meta_cabecera": {**meta, "sicoe_reportes": limpios},
                "updated_at": now,
            }).eq("id", planilla["id"]).eq("contrato_id", int(contrato_id)).execute()
        except Exception:
            logger.exception("limpiar alerta sync al sellar planilla=%s", planilla.get("id"))
    return sellados


def _aplicar_validacion_planilla_tuberia(
    contrato_id: int,
    planilla_id: str,
    row: dict,
    nivel: int,
    body: ValidarPlanillaTuberiaBody,
    current_user,
) -> dict:
    """Validación dual contratista (N1) → interventoría (N2), patrón topo/SICOE.

    El cierre de la planilla (congelar cartera + consolidado) ocurre automáticamente
    cuando interventoría (N2) marca Aprobado. Pendiente/Rechazado dejan la planilla
    editable (borrador).
    """
    require_topo_puede_validar_nivel(current_user, nivel, contrato_id)
    estado_planilla = (row.get("estado") or "").lower() or "borrador"
    if estado_planilla not in ("borrador", "cerrado", "validado"):
        raise HTTPException(422, f"Estado de planilla no válido para validar: {estado_planilla}")
    if body.estado not in ESTADOS_VALIDACION_PT:
        raise HTTPException(
            422,
            f"Estado inválido. Use: {sorted(ESTADOS_VALIDACION_PT)}",
        )
    if body.estado in ("Pendiente", "Rechazado") and not body.comentario_data:
        raise HTTPException(
            422,
            "Se requiere comentario cuando el estado es Pendiente o Rechazado.",
        )
    if nivel == 2 and (row.get("nivel1_estado") or "No Revisado") != "Aprobado":
        raise HTTPException(
            422,
            "La interventoría solo puede validar cuando la contratista haya aprobado (nivel 1).",
        )
    # Si ya está sellada por interventoría, no permitir re-validar salvo revocación Dev.
    if (row.get("nivel2_estado") or "") == "Aprobado" and estado_planilla == "validado":
        raise HTTPException(422, "Planilla ya validada por interventoría (sellada).")

    uid = _uid(current_user)
    now = _now()
    update: dict[str, Any] = {
        f"nivel{nivel}_estado": body.estado,
        "nivel_validacion": nivel,
        "version": int(row.get("version") or 1) + 1,
        "updated_at": now,
    }
    firma_conservada = _aplicar_firma_nivel_en_update(
        update, row, nivel, uid=uid, now=now, current_user=current_user,
    )

    # Adjuntos de imagen (archivo / Ctrl+V) asociados a esta validación (N1 o N2).
    adjuntos: list[dict[str, Any]] = []
    if body.comentario_data and isinstance(body.comentario_data, dict):
        raw_adj = body.comentario_data.get("adjuntos") or []
        if isinstance(raw_adj, list):
            for item in raw_adj[:5]:
                if not isinstance(item, dict):
                    continue
                url = str(item.get("url") or "").strip()
                if not url:
                    continue
                adjuntos.append({
                    "url": url[:2000],
                    "nombre": str(item.get("nombre") or "imagen")[:200],
                    "mime": str(item.get("mime") or "image/jpeg")[:100],
                })
    if adjuntos:
        update["comentario_validacion_adjuntos"] = {
            "nivel": nivel,
            "estado": body.estado,
            "adjuntos": adjuntos,
            "at": now,
        }

    if nivel == 2:
        msg = ""
        if body.comentario_data and isinstance(body.comentario_data, dict):
            msg = (body.comentario_data.get("mensaje") or "").strip()
        if body.estado in ("Pendiente", "Rechazado") and not msg and not adjuntos:
            raise HTTPException(422, "El comentario debe incluir un mensaje.")
        if not msg and adjuntos:
            msg = "(Soporte fotográfico)"
        update["comentario_interventoria"] = msg or None
        update["comentario_interventoria_at"] = now if msg else None
        if body.estado == "Aprobado":
            # Auto-cierre: mismo efecto que el antiguo botón «Cerrar planilla».
            _ejecutar_cierre_planilla_tuberia(
                contrato_id, planilla_id, row, current_user,
                estado_final="validado", validado_por=uid,
            )
            # El cierre ya escribió estado/validado_*/cerrado_*/version/snapshot;
            # solo aplicamos campos de nivel + comentario encima.
            # Recargar versión tras cierre para no pisar version bump.
            p_post = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id) or row
            update["version"] = int(p_post.get("version") or 1) + 1
            # No reescribir estado/validado_at (ya puestos por el cierre).
            update.pop("estado", None)
        else:
            # Pendiente/Rechazado: permanece editable (borrador).
            update["estado"] = "borrador"
            update["validado_at"] = None
            update["validado_por"] = None

    try:
        supabase.table("topo_planillas_tuberia").update(update).eq("id", planilla_id).execute()
    except Exception as exc:
        # Columnas de validación pueden faltar si la migración SQL no se aplicó.
        err = str(exc).lower()
        if "comentario_validacion_adjuntos" in err and "comentario_validacion_adjuntos" in update:
            update.pop("comentario_validacion_adjuntos", None)
            # Fallback: URLs en el texto de interventoría (N2) para no perder el respaldo.
            if nivel == 2 and adjuntos and update.get("comentario_interventoria"):
                urls = "\n".join(f"[adjunto] {a['url']}" for a in adjuntos)
                update["comentario_interventoria"] = f"{update['comentario_interventoria']}\n\n{urls}".strip()
            try:
                supabase.table("topo_planillas_tuberia").update(update).eq("id", planilla_id).execute()
            except Exception as exc2:
                err2 = str(exc2).lower()
                if "nivel1_estado" in err2 or "comentario_interventoria" in err2 or "column" in err2:
                    raise HTTPException(
                        503,
                        "Faltan columnas de validación en topo_planillas_tuberia. "
                        "Ejecute backend/sql/topo_alter_planillas_tuberia_validacion.sql",
                    ) from exc2
                raise
        elif "nivel1_estado" in err or "comentario_interventoria" in err or "column" in err:
            raise HTTPException(
                503,
                "Faltan columnas de validación en topo_planillas_tuberia. "
                "Ejecute backend/sql/topo_alter_planillas_tuberia_validacion.sql "
                "y backend/sql/topo_alter_validacion_adjuntos.sql",
            ) from exc
        else:
            raise

    _audit(
        contrato_id,
        planilla_id,
        f"VALIDAR_NIVEL{nivel}",
        current_user,
        {
            "estado": body.estado,
            "comentario": bool(body.comentario_data),
            "mensaje": (update.get("comentario_interventoria") if nivel == 2 else None),
            "auto_cierre": bool(nivel == 2 and body.estado == "Aprobado"),
            "firma_conservada": bool(firma_conservada),
            "firmante_usuario_id": update.get(f"nivel{nivel}_usuario_id"),
        },
    )
    return {
        "ok": True,
        "nivel": nivel,
        "estado": body.estado,
        "planilla": _detalle(contrato_id, planilla_id),
    }


@router.put("/{contrato_id}/planillas-tuberia/{planilla_id}/validar-nivel1")
def validar_nivel1(
    contrato_id: int,
    planilla_id: str,
    body: ValidarPlanillaTuberiaBody,
    current_user=Depends(get_current_user),
):
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "validar", contrato_id)
    p = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id)
    if not p:
        raise HTTPException(404, "Planilla no encontrada")
    return _aplicar_validacion_planilla_tuberia(contrato_id, planilla_id, p, 1, body, current_user)


@router.put("/{contrato_id}/planillas-tuberia/{planilla_id}/validar-nivel2")
def validar_nivel2(
    contrato_id: int,
    planilla_id: str,
    body: ValidarPlanillaTuberiaBody,
    current_user=Depends(get_current_user),
):
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "validar", contrato_id)
    p = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id)
    if not p:
        raise HTTPException(404, "Planilla no encontrada")
    return _aplicar_validacion_planilla_tuberia(contrato_id, planilla_id, p, 2, body, current_user)


def sincronizar_planilla_desde_registro_sicoe(
    contrato_id: int,
    registro_id: int,
    prev_row: dict,
    row: dict,
    current_user=None,
) -> dict[str, Any]:
    """Empuja dimensiones y cantidad del registro enlazado hacia la planilla abierta.

    No reescribe el registro (evita el bucle con el PUT). Un registro creado a
    mano no está en ``enlaces`` y no se toca. Un registro sellado tampoco.
    """
    if _registro_sellado_sync(prev_row, contrato_id) or _registro_sellado_sync(row, contrato_id):
        return {"updated": False, "reason": "sellado"}
    from topografia_planilla_sicoe_enlace import (
        codigo_manual_de_origen,
        detalle_sync_log,
        diff_campos_sync,
        enlaces_de_meta,
        override_desde_registro,
        patch_manual_desde_override,
        snapshots_de_diff,
    )
    from topografia_planilla_sicoe_enlace import _natural_de
    cambios = diff_campos_sync(prev_row or {}, {
        "longitud": (row or {}).get("longitud"),
        "ancho": (row or {}).get("ancho"),
        "espesor": (row or {}).get("espesor"),
        "cantidad_total": (row or {}).get("cantidad_total"),
    })
    if not cambios:
        return {"updated": False, "reason": "sin_cambios"}
    try:
        planillas = (
            supabase.table("topo_planillas_tuberia")
            .select("id,estado,nivel2_estado,meta_cabecera,version")
            .eq("contrato_id", int(contrato_id))
            .order("updated_at", desc=True)
            .limit(200)
            .execute()
            .data
        ) or []
    except Exception:
        logger.exception("buscar planilla del registro %s", registro_id)
        return {"updated": False, "reason": "error"}
    target = None
    enlace = None
    for p in planillas:
        if _planilla_tuberia_sellada(p):
            continue
        for en in enlaces_de_meta(p.get("meta_cabecera")):
            try:
                if int(en.get("registro_id")) == int(registro_id):
                    target = p
                    enlace = en
                    break
            except (TypeError, ValueError):
                continue
        if target:
            break
    if not target or not enlace:
        return {"updated": False, "reason": "sin_enlace"}
    full = _row("topo_planillas_tuberia", id=target["id"], contrato_id=contrato_id) or target
    if _planilla_tuberia_sellada(full):
        return {"updated": False, "reason": "sellada"}
    origen = str(enlace.get("origen") or "")
    try:
        natural_calc = _calcular(full, _filas(full["id"]), _descuentos(full["id"]), aplicar_dims=False)
    except HTTPException:
        natural_calc = {}
    natural = _natural_de(natural_calc, origen) if natural_calc else {}
    ov = override_desde_registro(row, signo=int(enlace.get("signo") or 1), natural=natural)
    meta = dict(full.get("meta_cabecera") or {}) if isinstance(full.get("meta_cabecera"), dict) else {}
    dims = dict(meta.get("sicoe_dims_por_linea") or {})
    dims[origen] = ov
    meta["sicoe_dims_por_linea"] = dims
    cod_manual = codigo_manual_de_origen(origen)
    if cod_manual:
        if cod_manual.startswith("DESC_"):
            meta["descuentos_manuales"] = patch_manual_desde_override(
                meta.get("descuentos_manuales"), cod_manual, ov,
            )
        else:
            meta["cantidades_manuales"] = patch_manual_desde_override(
                meta.get("cantidades_manuales"), cod_manual, ov,
            )
    now = _now()
    supabase.table("topo_planillas_tuberia").update({
        "meta_cabecera": meta,
        "version": int(full.get("version") or 1) + 1,
        "updated_at": now,
    }).eq("id", full["id"]).eq("contrato_id", int(contrato_id)).execute()
    antes, despues = snapshots_de_diff(cambios)
    tabla = "resumen_cantidades" if origen.startswith("cantidades:") else "descuentos_especificos"
    cod = origen.split(":")[-1] or origen
    _audit(
        contrato_id,
        full["id"],
        "SINCRONIZAR",
        current_user,
        detalle_sync_log(
            cambios,
            origen_cambio="reporte",
            planilla_id=full.get("id"),
            reporte_id=(row or {}).get("reporte_id"),
            registro_id=registro_id,
            item_numero=enlace.get("item_numero"),
        ),
        valor_anterior={tabla: {cod: antes}},
        valor_nuevo={tabla: {cod: despues}},
    )
    return {"updated": True, "planilla_id": full.get("id")}


@router.post("/{contrato_id}/planillas-tuberia/{planilla_id}/reabrir")
def reabrir(contrato_id: int, planilla_id: str, current_user=Depends(get_current_user)):
    """Reabre una planilla sellada (cerrado, validado o N2 Aprobado).

    Desarrollador: siempre puede, conserva firmas Elaboró/Aprobó y no toca
    so_registros. Otros roles: solo con vínculo SICOE y doble llave revertida.
    """
    _require_contract_access(current_user, contrato_id)
    p = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id)
    if not p:
        raise HTTPException(404, "Planilla no encontrada")
    # Misma definición de sellado que la UI (cerrado | validado | N2 Aprobado).
    if not _planilla_tuberia_sellada(p):
        raise HTTPException(422, "La planilla no está cerrada.")
    # Desarrollador: la reapertura de pruebas no toca registros sellados.
    if not _es_desarrollador(current_user):
        _perm(current_user, "editar", contrato_id)
        from topografia_planilla_sicoe_enlace import enlaces_de_meta, puede_reabrir_para_editar
        enlaces = enlaces_de_meta(p.get("meta_cabecera"))
        if not enlaces:
            raise HTTPException(403, "Solo Desarrollador puede reabrir planillas.")
        try:
            from main import _get_nivel_maximo_contrato
            campo = _get_nivel_maximo_contrato(int(contrato_id))
        except ImportError:
            campo = "nivel3_estado"
        regs = []
        for en in enlaces:
            try:
                rid = int(en.get("registro_id"))
            except (TypeError, ValueError):
                continue
            row = _registro_por_id(contrato_id, rid)
            if row:
                regs.append(row)
        ok, msg = puede_reabrir_para_editar(regs, campo)
        if not ok:
            raise HTTPException(422, msg)
    p = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id)
    if not p:
        raise HTTPException(404, "Planilla no encontrada")
    if not _planilla_tuberia_sellada(p):
        raise HTTPException(422, "La planilla no está cerrada.")
    now = _now()
    # Desarrollador: reabre para corregir valores sin borrar quién Elaboró / Aprobó.
    # Revocar validación sigue siendo la vía explícita para limpiar firmas.
    es_dev = _es_desarrollador(current_user)
    patch_reabrir: dict[str, Any] = {
        "estado": "borrador",
        "nivel_validacion": 0,
        "validado_at": None,
        "validado_por": None,
        "reabierto_at": now,
        "reabierto_por": _uid(current_user),
        "version": int(p.get("version") or 1) + 1,
        "updated_at": now,
    }
    if not es_dev:
        patch_reabrir.update({
            "nivel1_estado": "No Revisado",
            "nivel1_usuario_id": None,
            "nivel1_fecha": None,
            "nivel2_estado": "No Revisado",
            "nivel2_usuario_id": None,
            "nivel2_fecha": None,
            "comentario_interventoria": None,
            "comentario_interventoria_at": None,
        })
    supabase.table("topo_planillas_tuberia").update(patch_reabrir).eq("id", planilla_id).execute()
    supabase.table("topo_planilla_tuberia_consolidado").delete().eq("planilla_id", planilla_id).execute()
    _audit(
        contrato_id,
        planilla_id,
        "REABRIR",
        current_user,
        {
            "estado_previo": p.get("estado"),
            "firmas_conservadas": bool(es_dev),
        },
    )
    return _detalle(contrato_id, planilla_id)


@router.post("/{contrato_id}/planillas-tuberia/{planilla_id}/revocar-validacion")
def revocar(contrato_id: int, planilla_id: str, current_user=Depends(get_current_user)):
    _require_contract_access(current_user, contrato_id)
    if not _es_desarrollador(current_user):
        raise HTTPException(403, "Solo Desarrollador puede revocar validación.")
    p = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id)
    if not p:
        raise HTTPException(404, "Planilla no encontrada")
    now = _now()
    supabase.table("topo_planillas_tuberia").update({
        "nivel_validacion": 0,
        "estado": "cerrado" if p.get("cerrado_at") else "borrador",
        "validado_at": None,
        "validado_por": None,
        "nivel1_estado": "No Revisado",
        "nivel1_usuario_id": None,
        "nivel1_fecha": None,
        "nivel2_estado": "No Revisado",
        "nivel2_usuario_id": None,
        "nivel2_fecha": None,
        "comentario_interventoria": None,
        "comentario_interventoria_at": None,
        "validacion_revocada_at": now,
        "validacion_revocada_por": _uid(current_user),
        "version": int(p.get("version") or 1) + 1,
        "updated_at": now,
    }).eq("id", planilla_id).execute()
    _audit(contrato_id, planilla_id, "REVOCAR_VALIDACION", current_user, {})
    return _detalle(contrato_id, planilla_id)



@router.delete("/{contrato_id}/planillas-tuberia/{planilla_id}")
def eliminar(contrato_id: int, planilla_id: str, current_user=Depends(get_current_user)):
    """Elimina la planilla y todos sus registros asociados (cartera, descuentos, consolidado).

    La UI confirma de forma básica si la cartera está vacía, o con alerta
    explícita si ya hay datos diligenciados. El backend reporta `tenia_datos`.
    """
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "eliminar", contrato_id)
    p = _row("topo_planillas_tuberia", id=planilla_id, contrato_id=contrato_id)
    if not p:
        raise HTTPException(status_code=404, detail="Planilla no encontrada")

    det = _detalle(contrato_id, planilla_id)
    tenia_datos = _tiene_datos_exportables(det)
    logger.info(
        "eliminar planilla_tuberia id=%s contrato=%s tenia_datos=%s user=%s",
        planilla_id, contrato_id, tenia_datos, _uid(current_user),
    )

    for table in (
        "topo_planilla_tuberia_filas",
        "topo_planilla_tuberia_descuentos",
        "topo_planilla_tuberia_consolidado",
        "topo_planilla_tuberia_auditoria",
    ):
        try:
            supabase.table(table).delete().eq("planilla_id", planilla_id).execute()
        except Exception:
            logger.exception("eliminar %s planilla=%s", table, planilla_id)

    supabase.table("topo_planillas_tuberia").delete().eq("id", planilla_id).eq(
        "contrato_id", contrato_id
    ).execute()
    _audit(
        contrato_id,
        planilla_id,
        "ELIMINAR",
        current_user,
        {"tenia_datos": tenia_datos, "nombre": p.get("nombre"), "tipo": p.get("tipo")},
        valor_anterior=snapshot_planilla_tuberia(p),
    )
    return {"ok": True, "id": planilla_id, "tenia_datos": tenia_datos}


@router.get("/{contrato_id}/planillas-tuberia-consolidado")
def consolidado(contrato_id: int, current_user=Depends(get_current_user)):
    _require_contract_access(current_user, contrato_id)
    _perm(current_user, "ver", contrato_id)
    return (
        supabase.table("topo_planilla_tuberia_consolidado").select("*")
        .eq("contrato_id", contrato_id).order("created_at", desc=True).execute().data or []
    )


def _tiene_datos_exportables(det: dict) -> bool:
    """True si hay al menos una fila de cartera con dato de campo (no plantilla vacía)."""
    calc = det.get("calculo") or {}
    for f in (calc.get("cartera") or {}).get("filas") or []:
        if not f.get("vacio"):
            return True
    for f in det.get("filas_campo") or []:
        if any(f.get(k) is not None for k in (
            "abscisa", "terreno_natural", "subrasante_via", "terminado_filtro", "cota_fondo_excavacion"
        )):
            return True
    return False


def _assert_export_permitido(current_user, det: dict, contrato_id: int) -> bool:
    """
    Exportación con datos: permiso exportar (scoped al contrato).
    Plantilla vacía (sin datos): solo Desarrollador (para verificar formato).
    Returns True si es plantilla vacía.
    """
    vacia = not _tiene_datos_exportables(det)
    if vacia:
        if not _es_desarrollador(current_user):
            raise HTTPException(
                422,
                "Sin datos para exportar. Solo Desarrollador puede descargar la plantilla vacía.",
            )
        return True
    _perm(current_user, "exportar", contrato_id)
    return False


def _catalogo_descuentos(tipo: str):
    return ITEMS_DESCUENTOS_FILTRO if tipo == "FILTRO" else ITEMS_DESCUENTOS_ALCANTARILLA


def _contrato_para_pdf(contrato_id: int) -> dict:
    row = _row(
        "contratos",
        id=contrato_id,
    ) or {}
    # Ampliar select de logos/número/objeto si la fila genérica no los trae.
    if not row.get("numero") and not row.get("logo_contratista"):
        try:
            q = (
                supabase.table("contratos")
                .select(
                    "id, numero, objeto, contratista, interventoria, "
                    "logo_contratista, logo_interventoria, logo_entidad"
                )
                .eq("id", contrato_id)
                .limit(1)
                .execute()
            )
            data = q.data or []
            if data:
                return data[0]
        except Exception:
            logger.exception("contrato para pdf planilla tuberia")
    return row


def _nombres_validadores_planilla(planilla: dict) -> dict[int, str]:
    """Nombre y apellidos de quien validó cada nivel, desde usuarios."""
    ids: list[int] = []
    for key in ("nivel1_usuario_id", "nivel2_usuario_id"):
        raw = (planilla or {}).get(key)
        if raw is None or str(raw).strip() == "":
            continue
        try:
            ids.append(int(raw))
        except (TypeError, ValueError):
            continue
    ids = list(dict.fromkeys(ids))
    if not ids:
        return {}
    try:
        data = (
            supabase.table("usuarios")
            .select("id,nombre,apellidos")
            .in_("id", ids)
            .execute()
            .data
            or []
        )
    except Exception:
        logger.exception("nombres validadores planilla tuberia")
        return {}
    out: dict[int, str] = {}
    for u in data:
        try:
            uid = int(u["id"])
        except (TypeError, ValueError, KeyError):
            continue
        nom = " ".join(
            x
            for x in (
                str(u.get("nombre") or "").strip(),
                str(u.get("apellidos") or "").strip(),
            )
            if x
        ).strip()
        if nom:
            out[uid] = nom
    return out


def _links_reporte_vigente_export(contrato_id: int, planilla: dict) -> list[dict]:
    """Reportes que existen hoy en so_reportes, igual que «Reportes SICOE»."""
    vigente = _filtrar_sicoe_reportes_vigentes(contrato_id, planilla, persist=False)
    meta = vigente.get("meta_cabecera") if isinstance(vigente, dict) else None
    return _sicoe_links_from_meta(meta)


def _nombre_descarga_planilla(
    contrato_id: int,
    planilla: dict,
    *,
    extension: str,
    plantilla: bool,
) -> str:
    links = _links_reporte_vigente_export(contrato_id, planilla)
    return nombre_archivo_planilla_tuberia(
        links, extension=extension, plantilla=plantilla,
    )


@router.get("/{contrato_id}/planillas-tuberia/{planilla_id}/excel")
def excel(contrato_id: int, planilla_id: str, current_user=Depends(get_current_user)):
    """Exporta .xlsx (sin macros) construido desde el inventario JSON versionado."""
    _require_contract_access(current_user, contrato_id)
    det = _detalle(contrato_id, planilla_id)
    vacia = _assert_export_permitido(current_user, det, contrato_id)
    try:
        from topografia_planilla_tuberia_excel import build_planilla_tuberia_xlsx
    except ImportError as exc:
        raise HTTPException(500, "Exportador Excel no disponible") from exc

    p = det["planilla"]
    calc = det.get("calculo") or {}
    p_export = aplicar_firmas_validacion_export(p, _nombres_validadores_planilla(p))
    try:
        content = build_planilla_tuberia_xlsx(planilla=p_export, calculo=calc, vacia=vacia)
    except FileNotFoundError as exc:
        raise HTTPException(500, str(exc)) from exc
    except Exception as exc:
        logger.exception("excel planilla tuberia")
        raise HTTPException(500, f"No se pudo generar Excel: {exc}") from exc

    fname = _nombre_descarga_planilla(
        contrato_id, p, extension="xlsx", plantilla=vacia,
    )
    _audit(
        contrato_id,
        planilla_id,
        "EXPORTAR",
        current_user,
        {"formato": "excel", "plantilla_vacia": vacia},
    )
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/{contrato_id}/planillas-tuberia/{planilla_id}/pdf")
def pdf(contrato_id: int, planilla_id: str, current_user=Depends(get_current_user)):
    _require_contract_access(current_user, contrato_id)
    det = _detalle(contrato_id, planilla_id)
    vacia = _assert_export_permitido(current_user, det, contrato_id)
    p = det["planilla"]
    calc = det.get("calculo") or {}
    tipo = p.get("tipo") or "ALCANTARILLA"
    contrato = _contrato_para_pdf(contrato_id)

    def fmt(v, d=3):
        if v is None:
            return ""
        try:
            return f"{float(v):.{d}f}"
        except Exception:
            return str(v)

    filas = [f for f in (calc.get("cartera") or {}).get("filas") or [] if not f.get("vacio")]
    if vacia and not filas:
        filas = [{"orden": i, "vacio": True} for i in range(1, FILAS_INICIALES_CARTERA + 1)]

    nivel_hdr = "Terminado Filtro" if tipo == "FILTRO" else "Subrasante de Vía"
    meta = p.get("meta_cabecera") if isinstance(p.get("meta_cabecera"), dict) else {}
    titulo = (
        "PLANILLA DE INSTALACIÓN DE FILTROS"
        if tipo == "FILTRO"
        else "PLANILLA DE INSTALACIÓN DE TUBERÍA ALCANTARILLAS"
    )

    tot_cartera = (calc.get("cartera") or {}).get("totales") or {}
    if tipo == "ALCANTARILLA":
        rows = "".join(
            f"<tr><td>{f.get('orden')}</td><td>{fmt(f.get('abscisa'),2)}</td>"
            f"<td>{fmt(f.get('terreno_natural'))}</td>"
            f"<td>{fmt(f.get('subrasante_via'))}</td>"
            f"<td>{fmt(f.get('cota_lomo'))}</td>"
            f"<td>{fmt(f.get('cota_fondo_excavacion'))}</td>"
            f"<td class='calc'>{fmt(f.get('altura_excavacion'))}</td>"
            f"<td class='calc'>{fmt(f.get('altura_triturado'))}</td>"
            f"<td class='calc'>{fmt(f.get('altura_relleno'))}</td>"
            f"<td class='calc'>{fmt(f.get('ancho_geotextil'))}</td></tr>"
            for f in filas
        )
        cartera_hdr = (
            "<th>#</th><th>Abscisa</th><th>Terreno Natural</th>"
            "<th>Subrasante de Vía</th><th>Cota Lomo</th><th>Cota Fondo Excavación</th>"
            "<th>Altura Excavacion</th><th>Altura Triturado</th>"
            "<th>Altura Relleno</th><th>Ancho Geotextil</th>"
        )
        # Fila de promedios: mismos valores del cálculo (totales), 3 dec como columnas.
        rows += (
            "<tr class='promedios'>"
            f"<td colspan='6' style='text-align:left;font-weight:700;'>"
            f"Promedio · L={fmt(tot_cartera.get('longitud_m'), 2)} m</td>"
            f"<td class='calc'>{fmt(tot_cartera.get('prom_altura_excavacion'))}</td>"
            f"<td class='calc'>{fmt(tot_cartera.get('prom_altura_triturado'))}</td>"
            f"<td class='calc'>{fmt(tot_cartera.get('prom_altura_relleno'))}</td>"
            f"<td class='calc'>{fmt(tot_cartera.get('prom_ancho_geotextil'))}</td>"
            "</tr>"
        )
    else:
        rows = "".join(
            f"<tr><td>{f.get('orden')}</td><td>{fmt(f.get('abscisa'),2)}</td>"
            f"<td>{fmt(f.get('terreno_natural'))}</td>"
            f"<td>{fmt(f.get('terminado_filtro'))}</td>"
            f"<td>{fmt(f.get('cota_fondo_excavacion'))}</td>"
            f"<td class='calc'>{fmt(f.get('altura_excavacion'))}</td>"
            f"<td class='calc'>{fmt(f.get('altura_triturado'))}</td>"
            f"<td class='calc'>{fmt(f.get('altura_relleno'))}</td>"
            f"<td class='calc'>{fmt(f.get('ancho_geotextil'))}</td></tr>"
            for f in filas
        )
        cartera_hdr = (
            f"<th>#</th><th>Abscisa</th><th>Terreno Natural</th><th>{nivel_hdr}</th>"
            "<th>Cota Fondo Excavación</th>"
            "<th>Altura Excavacion</th><th>Altura Triturado</th>"
            "<th>Altura Relleno</th><th>Ancho Geotextil</th>"
        )
        rows += (
            "<tr class='promedios'>"
            f"<td colspan='5' style='text-align:left;font-weight:700;'>"
            f"Promedio · L={fmt(tot_cartera.get('longitud_m'), 2)} m</td>"
            f"<td class='calc'>{fmt(tot_cartera.get('prom_altura_excavacion'))}</td>"
            f"<td class='calc'>{fmt(tot_cartera.get('prom_altura_triturado'))}</td>"
            f"<td class='calc'>{fmt(tot_cartera.get('prom_altura_relleno'))}</td>"
            f"<td class='calc'>{fmt(tot_cartera.get('prom_ancho_geotextil'))}</td>"
            "</tr>"
        )
    netos = calc.get("netos") or [
        {
            **it,
            "nombre": (
                nombre_triturado_por_tipo(tipo) if it["codigo"] == "TRI" else it["nombre"]
            ),
            "long": None, "ancho": None, "espesor": None,
            "bruto": None, "descuentos": None, "neto": None,
        }
        for it in ITEMS_CANTIDADES
    ]
    # Resumen / Descuentos: presentación a 2 decimales (no aplica a cartera ni a SICOE).
    # Agrupación solo visual (totales informativos = suma de netos visibles).
    from topografia_planilla_tuberia_resumen_grupos import agrupar_netos_resumen

    def _neto_pdf(n: dict):
        v = n.get("neto")
        if v is None:
            v = n.get("bruto")
        return v

    cants_parts: list[str] = []
    for grupo in agrupar_netos_resumen(netos, tipo=tipo, display_neto=_neto_pdf):
        lineas = grupo.get("lineas") or []
        if not lineas:
            continue
        cants_parts.append(
            f"<tr class='grupo'><td class='item'>{grupo.get('titulo') or ''}</td>"
            f"<td class='calc num'></td>"
            f"<td class='calc num'></td><td class='calc num'></td>"
            f"<td class='calc num'></td><td class='calc num'></td>"
            f"<td class='calc num'>{fmt(grupo.get('total'), 2)}</td></tr>"
        )
        for n in lineas:
            cants_parts.append(
                f"<tr><td class='item' style='padding-left:8px'>{n.get('nombre') or ''}</td>"
                f"<td class='calc num'>{n.get('unidad') or ''}</td>"
                f"<td class='calc num'>{fmt(n.get('long'), 2)}</td>"
                f"<td class='calc num'>{fmt(n.get('ancho'), 2)}</td>"
                f"<td class='calc num'>{fmt(n.get('espesor'), 2)}</td>"
                f"<td class='calc num'>{fmt(n.get('descuentos'), 2)}</td>"
                f"<td class='calc num'>{fmt(_neto_pdf(n), 2)}</td></tr>"
            )
    cants = "".join(cants_parts)
    descuentos = calc.get("descuentos") or [
        {**it, "cantidad": None, "long": None, "ancho": None, "espesor": None}
        for it in _catalogo_descuentos(tipo)
    ]
    descs = "".join(
        f"<tr><td class='item'>{d['nombre']}</td>"
        f"<td class='calc num'>{fmt(d.get('long'), 2)}</td>"
        f"<td class='calc num'>{fmt(d.get('ancho'), 2)}</td>"
        f"<td class='calc num'>{fmt(d.get('espesor'), 2)}</td>"
        f"<td class='calc num'>{fmt(d.get('cantidad'), 2)}</td></tr>"
        for d in descuentos
        if d.get("nombre")
    )
    badge = (
        "<p class='badge'>PLANTILLA VACÍA — solo Desarrollador (verificación de formato)</p>"
        if vacia else ""
    )
    sec = calc.get("seccion") or {}
    firmas_validacion = aplicar_firmas_validacion_export(
        p, _nombres_validadores_planilla(p),
    ).get("firmas") or {}
    elaboro = str(firmas_validacion.get("elaboro_nombre") or "")
    aprobo = str(firmas_validacion.get("aprobo_nombre") or "")
    tabla_firmas = html_pie_firmas_planilla(elaboro, aprobo)

    from topografia_planilla_tuberia_pdf import (
        html_bloque_graficos_pdf,
        html_cabecera_planilla_tuberia,
        html_franja_tramo_tuberia,
        html_notas_descuento_volumen_pdf,
    )

    cabecera = html_cabecera_planilla_tuberia(
        contrato=contrato, meta=meta, titulo=titulo
    )
    franja = html_franja_tramo_tuberia(planilla=p, calculo=calc, meta=meta)
    graficos = html_bloque_graficos_pdf(calc, tipo=tipo)
    notas_descuento = html_notas_descuento_volumen_pdf(calc)

    html_doc = f"""<!DOCTYPE html><html><head><meta charset="utf-8"/>
    <style>
    @page {{ size: letter portrait; margin: 6mm 5mm; }}
    body{{font-family:Arial,sans-serif;font-size:6.5pt;color:#0f172a;margin:0}}
    h2{{font-size:7pt;margin:2px 0 1px}}
    table.sheet{{border-collapse:collapse;width:100%;margin-bottom:2px}}
    table.sheet th,table.sheet td{{border:0.4pt solid #64748b;padding:4px 5px;font-size:7.5pt;line-height:1.4}}
    table.sheet th{{background:#D9D9D9;font-size:6pt}}
    table.sheet.cartera th,table.sheet.cartera td{{padding:1px 3px;font-size:5.5pt;line-height:1.0}}
    table.sheet.cartera th{{font-size:5pt;background:#B0B0B0;color:#1e293b}}
    table.sheet.resumen th,table.sheet.resumen td{{padding:2px 3px;font-size:6.5pt;line-height:1.05}}
    table.sheet.resumen th{{font-size:5.5pt}}
    table.sheet.resumen th.item,table.sheet.resumen td.item{{width:42%;white-space:nowrap;text-align:left}}
    table.sheet.resumen th.num,table.sheet.resumen td.num{{width:11%;white-space:nowrap}}
    table.sheet.resumen tr.grupo td{{background:#E8EEF7;font-weight:700}}
    .graficos-wrap{{width:100%;border-collapse:collapse;margin:2px 0 3px;table-layout:fixed}}
    .graficos-wrap td{{border:0.4pt solid #94a3b8;padding:1px;vertical-align:top;height:158px}}
    .graficos-wrap img{{display:block;width:100%;height:auto;margin:0 auto}}
    table.sheet th.desc{{background:#EA4296;color:#fff}}
    table.sheet th.cant{{background:#4472C4;color:#fff}}
    table.sheet td.calc{{background:#F2F2F2;text-align:right;font-family:Consolas,monospace}}
    .meta{{color:#334155;margin:0;font-size:6.5pt}}
    .badge{{background:#fef3c7;border:1px solid #f59e0b;padding:1px 5px;font-size:6.5pt;margin:1px 0}}
    .grid2{{width:100%;border-collapse:collapse;margin-top:1px}}
    .grid2 td{{vertical-align:top;padding:0 2px}}
    .firmas{{width:100%;border-collapse:collapse;margin-top:4px}}
    .firmas td{{width:50%;border-top:0.5pt solid #94a3b8;padding-top:2px;font-size:6.5pt;vertical-align:top}}
    </style></head><body>
    {cabecera}
    {badge}
    {franja}
    <h2>Cartera</h2>
    <table class="sheet cartera"><thead><tr>
      {cartera_hdr}
    </tr></thead><tbody>{rows}</tbody></table>
    <div style="clear:both;height:2px;"></div>{graficos}<div style="clear:both;height:6px;">&nbsp;</div>
    <table class="grid2"><tr>
      <td width="58%">
        <h2>Resumen de Cantidades</h2>
        <table class="sheet resumen"><thead><tr>
          <th class="cant item" width="36%">Observación</th><th class="cant num">Und.</th>
          <th class="cant num">Long</th><th class="cant num">Ancho</th>
          <th class="cant num">Espesor</th><th class="cant num">Desc.</th><th class="cant num">Cantidad</th>
        </tr></thead><tbody>{cants}</tbody></table>
      </td>
      <td width="42%">
        <h2>Descuentos Específicos</h2>
        <table class="sheet resumen"><thead><tr>
          <th class="desc item" width="46%">Item</th><th class="desc num">Long</th><th class="desc num">Ancho</th>
          <th class="desc num">Área</th><th class="desc num">Cantidad</th>
        </tr></thead><tbody>{descs}</tbody></table>
      </td>
    </tr></table>
    {notas_descuento}
    {tabla_firmas}
    </body></html>"""
    try:
        from topografia_utils import to_pdf_bytes
        content, media = to_pdf_bytes(html_doc, landscape=False), "application/pdf"
    except Exception:
        content, media = html_doc.encode("utf-8"), "text/html; charset=utf-8"
    fname = _nombre_descarga_planilla(
        contrato_id, p, extension="pdf", plantilla=vacia,
    )
    _audit(
        contrato_id,
        planilla_id,
        "EXPORTAR",
        current_user,
        {"formato": "pdf", "plantilla_vacia": vacia},
    )
    return Response(
        content=content, media_type=media,
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )

