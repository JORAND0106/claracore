import io
import json
import logging
import html
import hashlib
import base64
import difflib
import math
import os as _os
import re
import threading
import time
from datetime import datetime, date
import pytz
from concurrent.futures import ThreadPoolExecutor, as_completed
from zoneinfo import ZoneInfo
from typing import Any, Dict, Iterable, List, Literal, Optional, Tuple

_log = logging.getLogger("uvicorn.error")

_GERENCIA_MATRIZ_CACHE: Dict[tuple, Dict[str, Any]] = {}
_GERENCIA_MATRIZ_CACHE_LOCK = threading.Lock()
_GERENCIA_MATRIZ_CACHE_TTL_SEC = 600
_GERENCIA_MATRIZ_CACHE_STALE_SEC = 1800
_GERENCIA_PDF_CACHE: Dict[tuple, Dict[str, Any]] = {}
_GERENCIA_PDF_CACHE_LOCK = threading.Lock()
_GERENCIA_PDF_CACHE_TTL_SEC = 600


_FICHA_LISTADO_CACHE: Dict[int, tuple] = {}
_FICHA_LISTADO_TTL_SEC = 15


def invalidate_caches_dependientes_listado(contrato_id: int) -> None:
    """Limpia caches de Informes que embeben ficha de ítem tras editar listado_precios."""
    cid = int(contrato_id)
    _FICHA_LISTADO_CACHE.pop(cid, None)
    with _GERENCIA_MATRIZ_CACHE_LOCK:
        dead_m = [k for k in _GERENCIA_MATRIZ_CACHE if len(k) >= 3 and k[2] == cid]
        for k in dead_m:
            _GERENCIA_MATRIZ_CACHE.pop(k, None)
    with _GERENCIA_PDF_CACHE_LOCK:
        dead_p = [k for k in _GERENCIA_PDF_CACHE if len(k) >= 3 and k[2] == cid]
        for k in dead_p:
            _GERENCIA_PDF_CACHE.pop(k, None)
    try:
        _cc_mes_002_cache_invalidate_contrato(cid)
    except Exception as exc:
        _log.warning("invalidate MES-002 cache contrato=%s: %s", cid, exc)


def _informe_generado_now() -> datetime:
    """Instante de generación del informe en America/Bogota."""
    return datetime.now(ZoneInfo("America/Bogota"))


def _informe_generado_display(when: Optional[datetime] = None) -> str:
    """Texto legible de fecha/hora de generación (zona America/Bogota)."""
    n = when or _informe_generado_now()
    return n.strftime("%d/%m/%Y %H:%M:%S %Z")


def _informe_generado_iso(when: Optional[datetime] = None) -> str:
    n = when or _informe_generado_now()
    return n.isoformat()


def _doc_footer_institucional_html(*, generado_display: Optional[str] = None) -> str:
    """Pie institucional con marca de generación vigente."""
    gen = generado_display or _informe_generado_display()
    return (
        f'<div class="doc-footer">Generado: {_h(gen)}. '
        "Documento institucional de control interno. "
        "Prohibida su reproduccion parcial o total sin autorizacion escrita.</div>"
    )


def _stamp_html_informe_generado(html: str, *, generado_display: Optional[str] = None) -> str:
    """Inserta/actualiza la marca de generación en HTML de memorias ya armado.

    Si el pie ya trae ``Generado: …``, lo reemplaza (no concatena otra marca).
    Así todas las partes del PDF quedan con una sola hora de generación.
    """
    gen = generado_display or _informe_generado_display()
    marker = "Documento institucional de control interno."
    stamped = f"Generado: {gen}. {marker}"
    src = html or ""
    if stamped in src:
        return src
    # Pie ya sellado con otra hora → sustituir todas las ocurrencias (detalle + fotos).
    if "Generado:" in src and marker in src:
        src = re.sub(
            r"Generado:\s*[^.<]*\.?\s*" + re.escape(marker),
            stamped,
            src,
        )
        return src
    if marker in src:
        return src.replace(marker, stamped, 1)
    return src


def _indice_ficha_listado(contrato_id: int) -> dict:
    """(capítulo_norm, ítem_norm) → ficha vigente de listado_precios."""
    import time
    from sicoe_valor_canonico import load_listado_vu_by_cap_item

    cid = int(contrato_id)
    now = time.monotonic()
    hit = _FICHA_LISTADO_CACHE.get(cid)
    if hit and now - hit[0] < _FICHA_LISTADO_TTL_SEC:
        return hit[1]
    idx = load_listado_vu_by_cap_item(_sb, cid)
    _FICHA_LISTADO_CACHE[cid] = (now, idx)
    return idx


def _aplicar_ficha_items(contrato_id: int, items: list, *, aplicar_vu: bool = False) -> list:
    """Identificación del ítem solo desde el listado del contrato.

    Con ``aplicar_vu`` el valor unitario también sale de ese listado
    (informes de obra). Los formatos de subcontratista pasan aplicar_vu=False
    y conservan el precio del listado del sub.
    """
    if not items:
        return items
    try:
        from listado_precios_meta import aplicar_identificacion_listado

        res = aplicar_identificacion_listado(
            items, _indice_ficha_listado(int(contrato_id)), aplicar_vu=aplicar_vu
        )
        if isinstance(items, list):
            items[:] = res
        return res
    except Exception as exc:
        _log.warning("ficha listado contrato=%s: %s", contrato_id, exc)
        return items


def _aplicar_meta_vivo_listado_sicoe(contrato_id: int, rows: list) -> list:
    """Resuelve item_numero / item_descripcion / unidad desde listado_precios (en vivo)."""
    if not rows:
        return rows
    try:
        from main import _overlay_sicoe_meta_vivo

        return _overlay_sicoe_meta_vivo(int(contrato_id), rows)
    except Exception as exc:
        _log.warning("meta_vivo listado overlay falló contrato=%s: %s", contrato_id, exc)
        return rows


def _gerencia_matriz_cache_key(contrato_id: int, acta_presente_override: Optional[int]) -> tuple:
    ap = int(acta_presente_override) if acta_presente_override is not None else None
    # v6: 4 columnas exclusivas + regla canónica listado (informe_gerencia_cuatro_columnas).
    return ("gerencia_matriz", 6, int(contrato_id), ap)


def _gerencia_matriz_cache_get(key: tuple) -> Optional[Dict[str, Any]]:
    now = time.time()
    with _GERENCIA_MATRIZ_CACHE_LOCK:
        entry = _GERENCIA_MATRIZ_CACHE.get(key)
        if not entry:
            return None
        age = now - entry["ts"]
        if age <= _GERENCIA_MATRIZ_CACHE_STALE_SEC:
            return entry["data"]
        _GERENCIA_MATRIZ_CACHE.pop(key, None)
    return None


def _gerencia_matriz_cache_set(key: tuple, data: Dict[str, Any]) -> None:
    with _GERENCIA_MATRIZ_CACHE_LOCK:
        _GERENCIA_MATRIZ_CACHE[key] = {"data": data, "ts": time.time()}
        if len(_GERENCIA_MATRIZ_CACHE) > 32:
            oldest = min(_GERENCIA_MATRIZ_CACHE, key=lambda k: _GERENCIA_MATRIZ_CACHE[k]["ts"])
            _GERENCIA_MATRIZ_CACHE.pop(oldest, None)


def _gerencia_pdf_cache_key(contrato_id: int, acta_presente: Optional[int], modo: str, con_sello: bool) -> tuple:
    ap = int(acta_presente) if acta_presente is not None else -1
    return ("gerencia_pdf", 4, int(contrato_id), ap, (modo or "matriz").lower().strip(), bool(con_sello))


def _gerencia_pdf_cache_get(key: tuple) -> Optional[Tuple[bytes, str]]:
    now = time.time()
    with _GERENCIA_PDF_CACHE_LOCK:
        entry = _GERENCIA_PDF_CACHE.get(key)
        if not entry:
            return None
        if now - entry["ts"] <= _GERENCIA_PDF_CACHE_TTL_SEC:
            return entry["data"], str(entry.get("nr") or "ger")
        _GERENCIA_PDF_CACHE.pop(key, None)
    return None


def _gerencia_pdf_cache_set(key: tuple, data: bytes, nr: str = "ger") -> None:
    with _GERENCIA_PDF_CACHE_LOCK:
        _GERENCIA_PDF_CACHE[key] = {"data": data, "ts": time.time(), "nr": nr}
        if len(_GERENCIA_PDF_CACHE) > 16:
            oldest = min(_GERENCIA_PDF_CACHE, key=lambda k: _GERENCIA_PDF_CACHE[k]["ts"])
            _GERENCIA_PDF_CACHE.pop(oldest, None)


def _gerencia_caches_clear() -> None:
    with _GERENCIA_MATRIZ_CACHE_LOCK:
        _GERENCIA_MATRIZ_CACHE.clear()
    with _GERENCIA_PDF_CACHE_LOCK:
        _GERENCIA_PDF_CACHE.clear()


from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import HTMLResponse, Response
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from pydantic import BaseModel
from xhtml2pdf import pisa
from main import get_current_user as _get_user
from main import get_current_user_optional as _get_user_optional
from mail_smtp import try_send_text_email
from supabase import create_client as _create_client
try:
    # Preferir el ClientOptions exportado por supabase (incluye httpx_client).
    from supabase import ClientOptions as _SbClientOptions
except Exception:  # pragma: no cover
    try:
        from supabase.lib.client_options import ClientOptions as _SbClientOptions
    except Exception:  # pragma: no cover
        _SbClientOptions = None
import httpx as _httpx

# Mismos timeouts que main.get_supabase: informes hace lecturas largas (CC-MES-002 completo).
_INFORMES_SB_TIMEOUT = _httpx.Timeout(
    connect=float(_os.getenv("SUPABASE_HTTP_CONNECT_TIMEOUT", "20")),
    read=float(_os.getenv("SUPABASE_HTTP_READ_TIMEOUT", "180")),
    write=float(_os.getenv("SUPABASE_HTTP_WRITE_TIMEOUT", "600")),
    pool=float(_os.getenv("SUPABASE_HTTP_POOL_TIMEOUT", "30")),
)


def _make_informes_supabase():
    url = (_os.getenv("SUPABASE_URL") or "").strip()
    key = (_os.getenv("SUPABASE_KEY") or "").strip()
    # Placeholder solo para import/tests locales sin .env (prod siempre define URL/KEY).
    if not url:
        url = "http://127.0.0.1"
    if not key:
        key = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.test"
    if _SbClientOptions is not None:
        try:
            kwargs = {}
            # supabase≥2.x: postgrest_client_timeout y/o httpx_client según versión.
            try:
                kwargs["postgrest_client_timeout"] = _INFORMES_SB_TIMEOUT
            except Exception:
                pass
            try:
                opts = _SbClientOptions(
                    httpx_client=_httpx.Client(http2=False, timeout=_INFORMES_SB_TIMEOUT),
                    **kwargs,
                )
            except TypeError:
                opts = _SbClientOptions(**kwargs) if kwargs else _SbClientOptions()
            return _create_client(url, key, options=opts)
        except Exception as exc:
            _log.warning("informes supabase ClientOptions: %s; fallback default", exc)
    return _create_client(url, key)


_sb = _make_informes_supabase()
from ccd_conciliacion import (
    _bloque_capitulo_matriz,
    _nivel_norm_matriz as _norm_estado_n3,
    _orden_titulo_capitulo_obra,
    _registro_aprobado_matriz_panel,
    aggregate_items_conciliacion,
    fetch_registros_acta_todas_sico_obra,
    fetch_registros_conciliacion,
    fetch_registros_informe_cc_mes_por_acta,
    fetch_registros_memoria_cc_mes_acta_todos,
    fetch_registros_memoria_cc_mes_alineado_acta,
    fetch_registros_memoria_conciliacion,
    group_registros_memoria_por_item,
    informe_gerencia_matriz_maps_por_rpc,
    _norm_cap_informe_gerencia,
    overlay_enlace_soporte_desde_reporte,
    rpo_conciliacion_por_contrato,
    rpo_conciliacion_un_acta_rpc,
    rpo_resumen_actas_rpc,
    registro_tiene_pendiente_matriz,
    suma_por_capitulo_desde_registros,
    suma_por_capitulo_solo_cdirecto_almacenado,
    suma_por_capitulo_interventoria_sellada,
    _fetch_cascade_interventoria_actas_rpo,
    matriz_params_contrato,
)
_aggregate_items_conciliacion_raw = aggregate_items_conciliacion


def aggregate_items_conciliacion(registros, contrato_id=None, *, vu="auto"):
    """Agrega registros y sustituye la ficha por el listado de precios del contrato.

    ``vu="auto"`` o ``"contrato"``: valor unitario del listado del contrato.
    ``vu="identidad"``: solo capítulo, ítem, descripción, unidad y norma.
    Sin contrato_id no hay cruce y se conserva el agregado crudo.
    """
    items, _total = _aggregate_items_conciliacion_raw(registros)
    cid = contrato_id
    if cid is None:
        for r in registros or []:
            if isinstance(r, dict) and r.get("contrato_id") not in (None, ""):
                try:
                    cid = int(r["contrato_id"])
                    break
                except (TypeError, ValueError):
                    continue
    aplicar_vu = vu in ("auto", "contrato")
    if cid is not None and vu != "no":
        _aplicar_ficha_items(int(cid), items, aplicar_vu=aplicar_vu)
        if aplicar_vu:
            from corte_sub_conciliacion import valor_por_cantidad_vu

            for it in items:
                it["costo_directo"] = valor_por_cantidad_vu(
                    it.get("cantidad"), it.get("vlr_unitario")
                )
    total = sum(_sf(i.get("costo_directo"), 0.0) for i in items)
    if not math.isfinite(total):
        total = 0.0
    return items, total


from ccd_firma_integridad import (
    FIRMA_INVALIDADA_MARKER,
    es_marcador_firma_invalidada,
    hash_canonico,
    html_caja_firma_invalidada,
    html_fo_eo04_firma_invalidada,
    payload_desde_items_agregados,
    payload_desde_registros,
)

# ClaraCore Documentación (CCD): código único por tipo de formato (gestión documental).
CODIGO_FORMATO_CCD_CC_SUB_001 = "CC-SUB-001"
CODIGO_FORMATO_CCD_CC_SUB_002 = "CC-SUB-002"
CODIGO_FORMATO_CCD_CC_SEM_001 = "CC-SEM-001"
CODIGO_FORMATO_CCD_CC_SEM_002 = "CC-SEM-002"
CODIGO_FORMATO_CCD_CC_MES_001 = "CC-MES-001"
CODIGO_FORMATO_CCD_CC_MES_002 = "CC-MES-002"
# Formato contractual entidad contratante (IDU — gestión documental ClaraCore).
CODIGO_FORMATO_IDU_FO_EO_04_V2 = "FO-IDU-EO-04-V2"
# Informe gerencia: comparativo de costo directo (cascada N1–N3) entre dos actas RPO; firmas CCD = acta «presente».
CODIGO_FORMATO_CCD_CC_GER_001 = "CC-GER-001"
CODIGO_FORMATO_CCD_CC_BIT_001 = "CC-BIT-001"
CODIGO_FORMATO_CCD_CC_BIT_HE_001 = "CC-BIT-HE-001"

router = APIRouter(tags=["informes"])


def _permisos_rows_cargo_contrato(cargo_id: int, contrato_id: Optional[int] = None) -> List[dict]:
    """Misma regla que main._permisos_rows_para_cargo: filas por contrato si existen."""
    try:
        if contrato_id is not None:
            scoped = (
                _sb.table("permisos")
                .select("*")
                .eq("cargo_id", int(cargo_id))
                .eq("contrato_id", int(contrato_id))
                .execute()
                .data
                or []
            )
            if scoped:
                return scoped
        legacy = (
            _sb.table("permisos")
            .select("*")
            .eq("cargo_id", int(cargo_id))
            .is_("contrato_id", "null")
            .execute()
            .data
            or []
        )
        if legacy:
            return legacy
        return (
            _sb.table("permisos")
            .select("*")
            .eq("cargo_id", int(cargo_id))
            .execute()
            .data
            or []
        )
    except Exception as e:
        _log.debug("informes perms: permisos_rows_cargo_contrato: %s", e)
        return []


def _cargar_permisos_cargo_por_sub(uid: int, contrato_id: Optional[int] = None) -> List[dict]:
    """
    El JWT de get_current_user no incluye la matriz de permisos (solo se envía en el body del login al cliente).
    Replica la carga de /auth/log-in para decidir acceso a Informes (incl. permisos acotados por contrato).
    """
    if not uid:
        return []
    try:
        urows = (
            _sb.table("usuarios")
            .select("cargo_id, subcontratista_id, contrato_id")
            .eq("id", uid)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception as e0:
        _log.debug("informes perms: usuario: %s", e0)
        return []
    if not urows:
        return []
    urow = urows[0]
    cargo_id = urow.get("cargo_id")
    if not cargo_id:
        return []
    cid = contrato_id
    if cid is None and urow.get("contrato_id") is not None:
        try:
            cid = int(urow["contrato_id"])
        except (TypeError, ValueError):
            cid = None
    cargo_nombre = ""
    try:
        c = _sb.table("cargos").select("nombre").eq("id", int(cargo_id)).limit(1).execute().data
        if c:
            cargo_nombre = (c[0].get("nombre") or "").strip().lower()
    except Exception:
        pass
    if cargo_nombre == "subcontratista" and not urow.get("subcontratista_id"):
        return []
    try:
        permisos_raw = _permisos_rows_cargo_contrato(int(cargo_id), cid)
        funciones_rows = _sb.table("funciones").select("id, nombre").execute().data or []
    except Exception as e1:
        _log.debug("informes perms: matriz: %s", e1)
        return []
    fmap = {f["id"]: f["nombre"] for f in funciones_rows}
    out = [{**p, "funcion_nombre": fmap.get(p.get("funcion_id"), "")} for p in permisos_raw]
    if cargo_nombre == "desarrollador":
        out = [{**p, "exportar": True, "ver": True} for p in (out or [])]
    return out or []


def _contrato_id_para_permisos_informes(user: dict, contrato_id: Optional[int] = None) -> Optional[int]:
    if contrato_id is not None:
        try:
            return int(contrato_id)
        except (TypeError, ValueError):
            pass
    raw = user.get("contrato_id")
    if raw is None:
        return None
    try:
        return int(raw)
    except (TypeError, ValueError):
        return None


def _perm_informes_ccd(
    user: Any,
    necesita: Literal["ver", "editar", "validar", "exportar"],
    *,
    contrato_id: Optional[int] = None,
) -> None:
    """
    Módulo Informes CCD / funciones: matriz «informes ccd» (ver, editar, validar, exportar).
    Desarrollador: acceso completo. Cargo Administrador ya no bypassea la matriz.
    """
    if user is None:
        raise HTTPException(401, "No autenticado")
    try:
        u = user if isinstance(user, dict) else dict(user)
    except Exception:
        u = {}
    # Ver nota en _cargar_permisos_cargo_por_sub: el token JWT no trae "permisos".
    try:
        uid = int(str(u.get("sub") or "0").strip() or 0)
    except (TypeError, ValueError):
        uid = 0
    if uid:
        cid = _contrato_id_para_permisos_informes(u, contrato_id)
        u = {**u, "permisos": _cargar_permisos_cargo_por_sub(uid, cid)}
    cn = (u.get("cargo_nombre") or "").strip().lower()
    if cn == "desarrollador":
        return
    for p in (u.get("permisos") or []):
        if (p.get("funcion_nombre") or "").strip().lower() != "informes ccd":
            continue
        if necesita == "ver" and p.get("ver"):
            return
        if necesita == "editar" and p.get("editar"):
            return
        if necesita == "validar" and p.get("validar"):
            return
        if necesita == "exportar" and p.get("exportar"):
            return
    raise HTTPException(
        403,
        f"Sin permiso para esta acción en Informes (se requiere permiso «{necesita}» en la función Informes CCD).",
    )


def _perm_informes_ccd_ver_o_validar(user: Any, *, contrato_id: Optional[int] = None) -> None:
    """Estado de firmas registradas: «ver» o «validar» (quien firma suele tener solo validar en la matriz)."""
    try:
        _perm_informes_ccd(user, "ver", contrato_id=contrato_id)
        return
    except HTTPException as ex:
        if ex.status_code != 403:
            raise
    _perm_informes_ccd(user, "validar", contrato_id=contrato_id)


def _perm_informes_ccd_lectura(user: Any, *, contrato_id: Optional[int] = None) -> None:
    """Listados, biblioteca, actas RPO, ítems de conciliación: basta ver, validar o exportar."""
    for accion in ("ver", "validar", "exportar"):
        try:
            _perm_informes_ccd(user, accion, contrato_id=contrato_id)
            return
        except HTTPException as ex:
            if ex.status_code != 403:
                raise
    raise HTTPException(
        403,
        "Sin permiso de lectura en Informes (se requiere Ver, Validar o Exportar en Informes CCD).",
    )


# ── Biblioteca CCD (gestión documental): metadatos por código de formato ─────
# Más adelante el contrato podrá elegir qué códigos aplican; las plantillas siguen en código.
FORMATOS_CCD: Dict[str, Dict[str, Any]] = {
    CODIGO_FORMATO_CCD_CC_SUB_001: {
        "titulo": "Informe corte de subcontratista",
        "descripcion": "Preacta / corte de cantidades aprobadas por subcontratista",
        "plantilla_html": "cc_sub_001_v1_plain",
        "motor_pdf": "xhtml2pdf",
        "layout": {
            "orientacion": "landscape",
            "encabezado_institucional_solo_primera_hoja": True,
            "tabla_items_continua_en_siguientes_hojas": True,
            "firmas_solo_ultima_hoja": True,
            "firmas_bloque_inferior": True,
        },
        # Misma estructura de slots para futuros formatos (Elaboró / Revisó configurables; Aprobó según reglas del formato).
        "slots_firma": [
            {"id": "elaboro", "label": "Elaboró", "origen": "configuracion"},
            {"id": "reviso", "label": "Revisó", "origen": "configuracion"},
            {"id": "aprobo", "label": "Aprobó", "origen": "subcontratista"},
        ],
        # Si False, perfiles de interventoría pueden ocultar el formato en la biblioteca (UI).
        "acceso_interventoria": False,
    },
    CODIGO_FORMATO_CCD_CC_SUB_002: {
        "titulo": "Memoria por ítem (corte subcontratista)",
        "descripcion": "Detalle de cantidades aprobadas y registro fotográfico por ítem",
        "plantilla_html": "memoria_item",
        "motor_pdf": "xhtml2pdf",
        "layout": {
            "orientacion": "landscape",
            "encabezado_institucional_solo_primera_hoja": True,
            "firmas_solo_ultima_hoja": True,
            "firmas_bloque_inferior": True,
        },
        "slots_firma": [
            {"id": "elaboro", "label": "Elaboró", "origen": "configuracion"},
            {"id": "reviso", "label": "Revisó", "origen": "configuracion"},
            {"id": "aprobo", "label": "Aprobó", "origen": "subcontratista"},
        ],
        "acceso_interventoria": False,
    },
    CODIGO_FORMATO_CCD_CC_SEM_001: {
        "titulo": "Informe ejecución semanal (conciliación interventoría–contratista)",
        "descripcion": "Cantidades nivel 3 aprobadas y bloqueadas, filtradas por semana de aprobación (so_semanas).",
        "plantilla_html": "cc_conc_sem_001_v1",
        "motor_pdf": "xhtml2pdf",
        "layout": {
            "encabezado_institucional_solo_primera_hoja": True,
            "tabla_items_continua_en_siguientes_hojas": True,
            "firmas_solo_ultima_hoja": True,
            "firmas_bloque_inferior": True,
        },
        "slots_firma": [
            {"id": "elaboro", "label": "Elaboró", "origen": "configuracion"},
            {"id": "reviso", "label": "Revisó", "origen": "configuracion"},
            {"id": "aprobo", "label": "Aprobó", "origen": "configuracion"},
        ],
        "acceso_interventoria": True,
    },
    CODIGO_FORMATO_CCD_CC_SEM_002: {
        "titulo": "Memoria por ítem — semanal (conciliación)",
        "descripcion": "Detalle y anexo fotográfico por ítem; mismo criterio de filtro que CC-SEM-001.",
        "plantilla_html": "memoria_item_conc_sem",
        "motor_pdf": "xhtml2pdf",
        "layout": {
            "orientacion": "landscape",
            "encabezado_institucional_solo_primera_hoja": True,
            "firmas_solo_ultima_hoja": True,
            "firmas_bloque_inferior": True,
        },
        "slots_firma": [
            {"id": "elaboro", "label": "Elaboró", "origen": "configuracion"},
            {"id": "reviso", "label": "Revisó", "origen": "configuracion"},
            {"id": "aprobo", "label": "Aprobó", "origen": "configuracion"},
        ],
        "acceso_interventoria": True,
    },
    CODIGO_FORMATO_CCD_CC_MES_001: {
        "titulo": "Informe ejecución mensual (conciliación interventoría–contratista)",
        "descripcion": "Cantidades nivel 3 aprobadas y bloqueadas, filtradas por acta RPO.",
        "plantilla_html": "cc_conc_mes_001_v1",
        "motor_pdf": "xhtml2pdf",
        "layout": {
            "encabezado_institucional_solo_primera_hoja": True,
            "tabla_items_continua_en_siguientes_hojas": True,
            "firmas_solo_ultima_hoja": True,
            "firmas_bloque_inferior": True,
        },
        "slots_firma": [
            {"id": "elaboro", "label": "Elaboró", "origen": "configuracion"},
            {"id": "reviso", "label": "Revisó", "origen": "configuracion"},
            {"id": "aprobo", "label": "Aprobó", "origen": "configuracion"},
        ],
        "acceso_interventoria": True,
    },
    CODIGO_FORMATO_CCD_CC_MES_002: {
        "titulo": "Memoria por ítem — mensual (conciliación)",
        "descripcion": "Detalle y anexo fotográfico por ítem; mismo criterio de filtro que CC-MES-001.",
        "plantilla_html": "memoria_item_conc_mes",
        "motor_pdf": "xhtml2pdf",
        "layout": {
            "orientacion": "landscape",
            "encabezado_institucional_solo_primera_hoja": True,
            "firmas_solo_ultima_hoja": True,
            "firmas_bloque_inferior": True,
        },
        "slots_firma": [
            {"id": "elaboro", "label": "Elaboró", "origen": "configuracion"},
            {"id": "reviso", "label": "Revisó", "origen": "configuracion"},
            {"id": "aprobo", "label": "Aprobó", "origen": "configuracion"},
        ],
        "acceso_interventoria": True,
    },
    CODIGO_FORMATO_CCD_CC_BIT_001: {
        "titulo": "Bitácora de obra — reporte diario",
        "descripcion": "Firmas del reporte diario de bitácora (residente y director de obra).",
        "plantilla_html": "bitacora_diario_v1",
        "motor_pdf": "xhtml2pdf",
        "layout": {
            "orientacion": "landscape",
            "firmas_solo_ultima_hoja": True,
            "firmas_bloque_inferior": True,
        },
        "slots_firma": [
            {"id": "elaboro", "label": "Residente de obra", "origen": "configuracion"},
            {"id": "reviso", "label": "Director de obra", "origen": "configuracion"},
        ],
        "acceso_interventoria": True,
    },
    CODIGO_FORMATO_CCD_CC_BIT_HE_001: {
        "titulo": "Informe de horas extras del personal",
        "descripcion": (
            "Informe exportable de tiempo extra del personal reportado en Bitácora "
            "(por empresa y rango de fechas). Firmas Elaboró / Aprobó."
        ),
        "plantilla_html": "bitacora_horas_extra_v1",
        "motor_pdf": "xhtml2pdf",
        "layout": {
            "orientacion": "landscape",
            "firmas_solo_ultima_hoja": True,
            "firmas_bloque_inferior": True,
            "tabla_encabezado_repetido": True,
        },
        "slots_firma": [
            {"id": "elaboro", "label": "Elaboró", "origen": "seleccion_usuario"},
            {"id": "aprobo", "label": "Aprobó", "origen": "seleccion_usuario"},
        ],
        "acceso_interventoria": True,
    },
    CODIGO_FORMATO_CCD_CC_GER_001: {
        "titulo": "Informe de gerencia (avance ejecución de obra — comparativo por acta RPO)",
        "descripcion": (
            "Comparación de costo directo aprobado en cascada (SICOE Obra, N1·N2·N3) por capítulo, "
            "acta presente frente a acta de referencia. Firmas CCD vinculadas al acta presente."
        ),
        "plantilla_html": "informe_gerencia_v1",
        "motor_pdf": "xhtml2pdf",
        "layout": {
            "encabezado_institucional_solo_primera_hoja": True,
            "tabla_items_continua_en_siguientes_hojas": True,
            "firmas_solo_ultima_hoja": True,
            "firmas_bloque_inferior": True,
        },
        "slots_firma": [
            {"id": "elaboro", "label": "Elaboró", "origen": "configuracion"},
            {"id": "reviso", "label": "Revisó", "origen": "configuracion"},
            {"id": "aprobo", "label": "Aprobó", "origen": "configuracion"},
        ],
        "acceso_interventoria": True,
    },
    CODIGO_FORMATO_IDU_FO_EO_04_V2: {
        "titulo": "Memorias IDU FO-EO-04 V2.0",
        "descripcion": "Memoria de cálculo de cantidades de obra — Instituto de Desarrollo Urbano (IDU).",
        "plantilla_html": "idu_memoria_fo_eo_04_v2",
        "motor_pdf": "xhtml2pdf",
        "grupo_ccd": "entidades_externas",
        "layout": {
            "orientacion": "portrait",
            "encabezado_institucional_solo_primera_hoja": True,
            "firmas_solo_ultima_hoja": True,
            "firmas_bloque_inferior": True,
        },
        "slots_firma": [
            {"id": "elaboro", "label": "Elaboró", "origen": "configuracion"},
            {"id": "reviso", "label": "Revisó", "origen": "configuracion"},
        ],
        "acceso_interventoria": True,
    },
}


def _safe_filename_part(s: object) -> str:
    """Nombre de archivo seguro para Content-Disposition: solo ASCII (HTTP/latin-1).
    Antes se usaba \\w (Unicode); un acento en razón social rompía el envío de cabeceras → 500 genérico."""
    raw = str(s if s is not None else "").strip()
    t = re.sub(r"[^A-Za-z0-9._\-]+", "_", raw)
    return (t or "x")[:80]


def _safe_filename_pdf(s: object) -> str:
    """Como _safe_filename_part, pero garantiza extensión .pdf (el [:80] no debe cortarla).

    Sin esto, actas con RPO/nombre largo producían Content-Disposition sin «.pdf» y
    WhatsApp/visores móviles reportaban «No pudimos abrir este archivo».
    """
    raw = str(s if s is not None else "").strip()
    if raw.lower().endswith(".pdf"):
        raw = raw[:-4]
    stem = _safe_filename_part(raw)
    if len(stem) > 76:
        stem = stem[:76].rstrip("._-") or "documento"
    return f"{stem}.pdf"


def _natural_sort_key_cadena(s: object) -> Tuple[Any, ...]:
    """Orden de código de ítem: numérico por nivel; NP al final (misma regla que CC-SUB/MES)."""
    import corte_sub_conciliacion as csc

    return csc.item_numero_sort_key_asc(s)


def _capitulo_sort_key_asc(s: object) -> Tuple[Any, ...]:
    """Primer entero al inicio del texto de capítulo (1.PRELIMIN… → 1; 16. ZONA… → 16)."""
    import corte_sub_conciliacion as csc

    return csc._capitulo_sort_key_listado(s)


def _capitulos_por_item_numero_desde_items(items: List[dict]) -> Dict[str, str]:
    """Un capítulo por código de ítem (prioriza el primero no vacío al fusionar)."""
    m: Dict[str, str] = {}
    for it in items or []:
        k = (it.get("item_numero") or "").strip()
        if not k:
            continue
        cap = str(it.get("capitulo") or "").strip()
        if k not in m:
            m[k] = cap
        elif cap and not m[k]:
            m[k] = cap
    return m


def _sort_identificadores_item_asc(
    identificadores: List[str],
    capitulos_por_item: Optional[Dict[str, str]] = None,
) -> List[str]:
    if capitulos_por_item:
        return sorted(
            identificadores,
            key=lambda k: (
                _capitulo_sort_key_asc((capitulos_por_item or {}).get(k, "")),
                _natural_sort_key_cadena(k),
            ),
        )
    return sorted(identificadores, key=_natural_sort_key_cadena)


def _sort_items_corte_por_item_numero_asc(items: List[dict]) -> None:
    """Orden in-place: capítulo → ítem numérico ascendente; NP al final de cada capítulo."""
    import corte_sub_conciliacion as csc

    items[:] = csc.sort_items_capitulo_item_asc(items)


def _nombre_archivo_cc_sub_001(corte: dict, sub: dict, corte_id: int) -> str:
    """Patrón CCD: {CODIGO}_Corte_{n}_{Subcontratista}.pdf (ASCII seguro)."""
    co = corte.get("consecutivo")
    if co is None or co == "":
        co = corte.get("id") if corte.get("id") is not None else corte_id
    try:
        num = f"{int(float(str(co))):02d}"
    except Exception:
        num = _safe_filename_part(str(co))[:12] or "00"
    sub_nom = _safe_filename_part((sub.get("razon_social") or "sub")[:56])
    base = f"{CODIGO_FORMATO_CCD_CC_SUB_001}_Corte_{num}_{sub_nom}.pdf"
    return _safe_filename_part(base.replace(".pdf", "")) + ".pdf"


def _parse_numero_contrato(numero: str) -> tuple:
    """Extrae (numero_corto, año) de strings como 'IDU-1551-2017' o 'ICCU-CTO-1614-2025'.

    Regla: el último segmento separado por '-' es el año y el penúltimo es el número.
    Ejemplos:
      'IDU-1551-2017'      → ('1551', '2017')
      'ICCU-CTO-1614-2025' → ('1614', '2025')
    Si no hay suficientes segmentos devuelve (numero_completo, '').
    """
    partes = (numero or "").strip().split("-")
    if len(partes) >= 2:
        return partes[-2].strip(), partes[-1].strip()
    return (numero or "").strip(), ""


def _logo_url_pdf_safe(url: str) -> str:
    """Prepara logo para PDF: aplana transparencia (evita fondo negro) y convierte GIF→PNG.

    xhtml2pdf/reportlab pinta alpha como negro; ``prepare_image_for_pdf`` aplana sobre blanco.
    """
    if not url or not str(url).strip():
        return url
    try:
        from pdf_institucional import prepare_image_for_pdf

        uri = prepare_image_for_pdf(str(url).strip(), allow_http=True)
        return uri or url
    except Exception:
        # Fallback legacy: solo GIF→PNG (puede conservar alpha; preferible al crash)
        if not url.startswith("data:image/gif;base64,"):
            return url
        try:
            import base64, io
            from PIL import Image
            from almacen_firma_pdf import _flatten_image_bytes_on_white

            b64_data = url.split(",", 1)[1]
            img_bytes = base64.b64decode(b64_data)
            flat, mime = _flatten_image_bytes_on_white(img_bytes)
            png_b64 = base64.b64encode(flat).decode()
            return f"data:{mime or 'image/png'};base64,{png_b64}"
        except Exception:
            return url


# Caja estándar para logos de contratista e interventoría en memorias FO-EO-04
# (mismo alto/ancho de referencia; object-fit:contain evita deformar).
_FO_EO04_LOGO_PAR_MAX_H = "40px"
_FO_EO04_LOGO_PAR_MAX_W = "110px"
_FO_EO04_LOGO_ENTIDAD_MAX_H = "44px"


def _html_logo_memoria_caja(
    logo_url: Optional[str],
    *,
    placeholder: str,
    max_h: str = _FO_EO04_LOGO_PAR_MAX_H,
    max_w: str = _FO_EO04_LOGO_PAR_MAX_W,
) -> str:
    """Logo en caja de tamaño fijo (contain) para encabezados de memorias."""
    box = (
        f'display:table;width:{max_w};height:{max_h};min-width:{max_w};min-height:{max_h};'
        f'max-width:{max_w};max-height:{max_h};box-sizing:border-box;margin:0 auto;'
    )
    if not logo_url or not str(logo_url).strip():
        ph = html.escape(str(placeholder or "Logo")).replace("\n", "<br/>")
        return (
            f'<div style="{box}border:1px dashed #cbd5e1;">'
            f'<div style="display:table-cell;width:100%;height:{max_h};vertical-align:middle;'
            f'text-align:center;font-size:5pt;color:#94a3b8;line-height:1.15;">'
            f'{ph}</div></div>'
        )
    u = html.escape(_logo_url_pdf_safe(str(logo_url).strip()), quote=True)
    return (
        f'<div style="{box}">'
        f'<div style="display:table-cell;width:100%;height:{max_h};vertical-align:middle;text-align:center;">'
        f'<img src="{u}" alt="" style="max-width:{max_w};max-height:{max_h};width:auto;height:auto;'
        f'display:inline-block;object-fit:contain;vertical-align:middle;margin:0;" />'
        f'</div></div>'
    )


def _html_logo_entidad(logo_url: Optional[str]) -> str:
    """Recuadro del logo de la entidad para el encabezado del FO-EO-04 (derecha).

    Si no hay URL muestra un placeholder con borde punteado.
    Convierte GIF a PNG antes de embeber (limitación de xhtml2pdf).
    """
    return _html_logo_memoria_caja(
        logo_url,
        placeholder="Logo\nentidad",
        max_h=_FO_EO04_LOGO_ENTIDAD_MAX_H,
        max_w="120px",
    )


def _html_logo_contratista(contrato: dict, compact: bool = False, compact_box_height: str = "") -> str:
    """Logo del contratista (URL en BD). xhtml2pdf intenta cargar la URL; si falla, queda placeholder.
    compact=True: CC-SUB-002; si compact_box_height (p.ej. \"1.28cm\") el logo llena ese rectángulo (object-fit: contain)."""
    url = contrato.get("logo_contratista")
    box = (compact_box_height or "").strip()
    if url is None or str(url).strip() == "":
        h = box if (compact and box) else ("40px" if compact else "84px")
        fs = "5.5pt" if compact else "6.5pt"
        # display:table + table-cell: xhtml2pdf maneja mejor que flex el centrado del placeholder.
        return (
            f'<div style="width:100%;height:{h};display:table;box-sizing:border-box;border:1px dashed #cbd5e1;">'
            f'<div style="display:table-cell;width:100%;height:{h};vertical-align:middle;text-align:center;'
            f'font-size:{fs};color:#94a3b8;">LOGO</div></div>'
        )
    u = html.escape(_logo_url_pdf_safe(str(url).strip()), quote=True)
    if compact and box:
        return (
            f'<div style="width:100%;height:{box};min-height:{box};box-sizing:border-box;padding:0;margin:0;'
            'display:table;table-layout:fixed;overflow:hidden;">'
            f'<div style="display:table-cell;width:100%;height:{box};vertical-align:middle;text-align:center;padding:0;">'
            f'<img src="{u}" alt="" style="max-width:100%;max-height:100%;width:auto;height:auto;display:inline-block;'
            'object-fit:contain;vertical-align:middle;margin:0;" />'
            "</div></div>"
        )
    if compact:
        return (
            f'<img src="{u}" alt="" style="max-width:118px;max-height:40px;display:block;margin:0 auto;'
            'object-fit:contain;" />'
        )
    return (
        f'<img src="{u}" alt="" style="max-width:132px;max-height:92px;display:block;margin:0 auto;'
        'object-fit:contain;" />'
    )


def _row(table: str, select: str, **eq: Any) -> Optional[Dict[str, Any]]:
    """Una fila o None; evita excepciones de PostgREST por `.single()` sin resultados.

    Reintenta ante RemoteProtocolError/timeouts (mismo patrón que CC-MES-002 completo).
    """
    last_err: Optional[BaseException] = None
    for attempt in range(3):
        try:
            q = _sb.table(table).select(select)
            for k, v in eq.items():
                q = q.eq(k, v)
            rows = q.limit(1).execute().data or []
            return rows[0] if rows else None
        except Exception as e:
            last_err = e
            name = type(e).__name__
            msg = str(e).lower()
            transient = name in (
                "RemoteProtocolError",
                "ConnectError",
                "ReadTimeout",
                "ConnectTimeout",
                "WriteTimeout",
                "PoolTimeout",
            ) or "server disconnected" in msg or "timed out" in msg
            if transient and attempt < 2:
                time.sleep(0.35 * (attempt + 1))
                continue
            _log.warning("_row %s (attempt %s): %s", table, attempt + 1, e)
            raise
    if last_err:
        raise last_err
    return None


class CcdEstiloPdfBody(BaseModel):
    """Colores PDF por formato (hex #RRGGBB). Vacío = defaults del backend."""

    section_bar_bg: Optional[str] = None
    section_bar_text: Optional[str] = None
    thead_bg: Optional[str] = None
    row_even_bg: Optional[str] = None
    row_odd_bg: Optional[str] = None
    subtotal_bg: Optional[str] = None
    capitulo_subtotal_bg: Optional[str] = None
    # CC-GER-001 (informe de gerencia, matriz 4 columnas): filas resumidas
    ger_titulo_bloque_bg: Optional[str] = None
    ger_subtotal_obra_con_aiu_bg: Optional[str] = None
    ger_fila_tasa_aiu_bg: Optional[str] = None
    ger_cdirecto_mas_aiu_bg: Optional[str] = None
    ger_filas_post_cdu_bg: Optional[str] = None
    ger_vtot_obra_ajustes_bg: Optional[str] = None
    ger_subtotal_obra_con_iva_bg: Optional[str] = None
    ger_fila_tasa_iva_bg: Optional[str] = None
    ger_cdirecto_mas_iva_bg: Optional[str] = None
    ger_vtot_obra_iva_bg: Optional[str] = None
    ger_valor_total_acta_bg: Optional[str] = None


class CcdFirmaConfigBody(BaseModel):
    elaboro_nombre: Optional[str] = None
    elaboro_cargo: Optional[str] = None
    elaboro2_nombre: Optional[str] = None
    elaboro2_cargo: Optional[str] = None
    reviso_nombre: Optional[str] = None
    reviso_cargo: Optional[str] = None
    reviso2_nombre: Optional[str] = None
    reviso2_cargo: Optional[str] = None
    aprobo_nombre: Optional[str] = None
    aprobo_cargo: Optional[str] = None
    elaboro_usuario_id: Optional[int] = None
    elaboro2_usuario_id: Optional[int] = None
    reviso_usuario_id: Optional[int] = None
    reviso2_usuario_id: Optional[int] = None
    aprobo_usuario_id: Optional[int] = None
    estilo_pdf: Optional[CcdEstiloPdfBody] = None


def _sanitize_ccd_hex_color(val: object, default: str) -> str:
    """Acepta #RGB / #RRGGBB; si es inválido devuelve default."""
    d = (default or "#000000").strip()
    if val is None:
        return d
    s = str(val).strip()
    if not s:
        return d
    if not s.startswith("#"):
        s = "#" + s
    if re.match(r"^#[0-9A-Fa-f]{3}$", s):
        r, g, b = s[1], s[2], s[3]
        s = f"#{r}{r}{g}{g}{b}{b}"
    if re.match(r"^#[0-9A-Fa-f]{6}$", s):
        return s.lower()
    return d


def _default_estilo_pdf(formato_codigo: str) -> Dict[str, str]:
    """Valores por defecto alineados a las plantillas actuales (CC-SUB-001 / CC-SUB-002)."""
    if formato_codigo in (
        CODIGO_FORMATO_CCD_CC_SUB_001,
        CODIGO_FORMATO_CCD_CC_SEM_001,
        CODIGO_FORMATO_CCD_CC_MES_001,
    ):
        d: Dict[str, str] = {
            "section_bar_bg": "#e5e7eb",
            "section_bar_text": "#111827",
            "thead_bg": "#e8e8e8",
            "row_even_bg": "#ffffff",
            "row_odd_bg": "#f9fafb",
            "subtotal_bg": "#dbeafe",
        }
        if formato_codigo in (CODIGO_FORMATO_CCD_CC_SEM_001, CODIGO_FORMATO_CCD_CC_MES_001):
            d["capitulo_subtotal_bg"] = "#93c5fd"
        return d
    if formato_codigo == CODIGO_FORMATO_CCD_CC_GER_001:
        d: Dict[str, str] = {
            "section_bar_bg": "#e5e7eb",
            "section_bar_text": "#111827",
            "thead_bg": "#e8e8e8",
            "row_even_bg": "#ffffff",
            "row_odd_bg": "#f9fafb",
            "subtotal_bg": "#dbeafe",
            "capitulo_subtotal_bg": "#93c5fd",
            "ger_titulo_bloque_bg": "#bfdbfe",
            "ger_subtotal_obra_con_aiu_bg": "#e0f2fe",
            "ger_fila_tasa_aiu_bg": "#dbeafe",
            "ger_cdirecto_mas_aiu_bg": "#c7d8f0",
            "ger_filas_post_cdu_bg": "#e8edf5",
            "ger_vtot_obra_ajustes_bg": "#a8bfdb",
            "ger_subtotal_obra_con_iva_bg": "#e0f2fe",
            "ger_fila_tasa_iva_bg": "#e8eeff",
            "ger_cdirecto_mas_iva_bg": "#d4dcf5",
            "ger_vtot_obra_iva_bg": "#c3d0f0",
            "ger_valor_total_acta_bg": "#93c5fd",
        }
        return d
    if formato_codigo in (
        CODIGO_FORMATO_CCD_CC_SUB_002,
        CODIGO_FORMATO_CCD_CC_SEM_002,
        CODIGO_FORMATO_CCD_CC_MES_002,
    ):
        return {
            "section_bar_bg": "#e5e7eb",
            "section_bar_text": "#111827",
            "thead_bg": "#f3f4f6",
            "row_even_bg": "#f8fafc",
            "row_odd_bg": "#ffffff",
            "subtotal_bg": "#e5e7eb",
        }
    return {
        "section_bar_bg": "#e5e7eb",
        "section_bar_text": "#111827",
        "thead_bg": "#f3f4f6",
        "row_even_bg": "#f8fafc",
        "row_odd_bg": "#ffffff",
        "subtotal_bg": "#e5e7eb",
    }


def _merge_estilo_pdf(raw: Any, formato_codigo: str) -> Dict[str, str]:
    base = _default_estilo_pdf(formato_codigo)
    if raw is None:
        return base
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except Exception:
            return base
    if not isinstance(raw, dict):
        return base
    out = dict(base)
    for k in base:
        if k in raw and raw[k] is not None and str(raw[k]).strip() != "":
            out[k] = _sanitize_ccd_hex_color(raw[k], base[k])
    return out


def _estilo_pdf_from_body(body: Optional[CcdEstiloPdfBody], formato_codigo: str) -> Dict[str, str]:
    if body is None:
        return _default_estilo_pdf(formato_codigo)
    d = body.model_dump(exclude_none=True)
    return _merge_estilo_pdf(d, formato_codigo)


def _resolve_estilo_for_upsert(
    body: CcdFirmaConfigBody, contrato_id: int, formato_codigo: str
) -> Dict[str, str]:
    """Si el cliente no envía estilo_pdf, conserva el guardado (no resetea a defaults)."""
    if body.estilo_pdf is not None:
        return _estilo_pdf_from_body(body.estilo_pdf, formato_codigo)
    prev = _get_ccd_firma_config(contrato_id, formato_codigo)
    raw = prev.get("estilo_pdf")
    if isinstance(raw, dict) and raw:
        return _merge_estilo_pdf(raw, formato_codigo)
    return _merge_estilo_pdf(None, formato_codigo)


def _is_ccd_formato_firma_table_missing(exc: BaseException) -> bool:
    s = str(exc).lower()
    return "pgrst205" in s or ("could not find the table" in s and "ccd_formato_firma" in s)


def _opt_usuario_id(val: Any) -> Optional[int]:
    if val is None:
        return None
    try:
        i = int(val)
        return i if i > 0 else None
    except (TypeError, ValueError):
        return None


def _ccd_config_from_row(r: Dict[str, Any], formato_codigo: str) -> Dict[str, Any]:
    return {
        "elaboro_nombre": str(r.get("elaboro_nombre") or "").strip(),
        "elaboro_cargo": str(r.get("elaboro_cargo") or "").strip(),
        "elaboro2_nombre": str(r.get("elaboro2_nombre") or "").strip(),
        "elaboro2_cargo": str(r.get("elaboro2_cargo") or "").strip(),
        "reviso_nombre": str(r.get("reviso_nombre") or "").strip(),
        "reviso_cargo": str(r.get("reviso_cargo") or "").strip(),
        "reviso2_nombre": str(r.get("reviso2_nombre") or "").strip(),
        "reviso2_cargo": str(r.get("reviso2_cargo") or "").strip(),
        "aprobo_nombre": str(r.get("aprobo_nombre") or "").strip(),
        "aprobo_cargo": str(r.get("aprobo_cargo") or "").strip(),
        "elaboro_usuario_id": _opt_usuario_id(r.get("elaboro_usuario_id")),
        "elaboro2_usuario_id": _opt_usuario_id(r.get("elaboro2_usuario_id")),
        "reviso_usuario_id": _opt_usuario_id(r.get("reviso_usuario_id")),
        "reviso2_usuario_id": _opt_usuario_id(r.get("reviso2_usuario_id")),
        "aprobo_usuario_id": _opt_usuario_id(r.get("aprobo_usuario_id")),
        "estilo_pdf": _merge_estilo_pdf(r.get("estilo_pdf"), formato_codigo),
    }


def _ccd_formato_firma_row_get(contrato_id: int, formato_codigo: str) -> Optional[Dict[str, Any]]:
    """Lee fila; reintenta con menos columnas si el esquema aún no tiene aprobo_* o estilo_pdf."""
    selects = (
        # Completo: incluye elaboro2/reviso2 y todos los _usuario_id
        (
            "elaboro_nombre, elaboro_cargo, elaboro2_nombre, elaboro2_cargo,"
            " reviso_nombre, reviso_cargo, reviso2_nombre, reviso2_cargo,"
            " aprobo_nombre, aprobo_cargo, estilo_pdf,"
            " elaboro_usuario_id, elaboro2_usuario_id, reviso_usuario_id, reviso2_usuario_id, aprobo_usuario_id"
        ),
        # Sin elaboro2/reviso2
        (
            "elaboro_nombre, elaboro_cargo, reviso_nombre, reviso_cargo,"
            " aprobo_nombre, aprobo_cargo, estilo_pdf,"
            " elaboro_usuario_id, reviso_usuario_id, aprobo_usuario_id"
        ),
        # Sin aprobo
        "elaboro_nombre, elaboro_cargo, reviso_nombre, reviso_cargo, estilo_pdf, elaboro_usuario_id, reviso_usuario_id, aprobo_usuario_id",
        # Sin _usuario_id de aprobo
        "elaboro_nombre, elaboro_cargo, reviso_nombre, reviso_cargo, estilo_pdf, elaboro_usuario_id, reviso_usuario_id",
        # Solo nombres básicos + estilo
        "elaboro_nombre, elaboro_cargo, reviso_nombre, reviso_cargo, estilo_pdf",
        # Mínimo absoluto
        "elaboro_nombre, elaboro_cargo, reviso_nombre, reviso_cargo",
    )
    last_exc: Optional[BaseException] = None
    for sel in selects:
        try:
            rows = (
                _sb.table("ccd_formato_firma")
                .select(sel)
                .eq("contrato_id", contrato_id)
                .eq("formato_codigo", formato_codigo)
                .limit(1)
                .execute()
                .data
                or []
            )
            if not rows:
                return None
            r = dict(rows[0])
            if "estilo_pdf" not in r:
                r["estilo_pdf"] = None
            return r
        except Exception as e:
            last_exc = e
            continue
    if last_exc:
        _log.warning("ccd_formato_firma_row_get: %s", last_exc)
    return None


def _get_ccd_firma_from_contrato_json(contrato_id: int, formato_codigo: str) -> Dict[str, Any]:
    """Fallback: contratos.ccd_firma_config[formato_codigo] (firmas + estilo_pdf opcional)."""
    try:
        rows = (
            _sb.table("contratos")
            .select("ccd_firma_config")
            .eq("id", contrato_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        _blank = {
            "elaboro_nombre": "", "elaboro_cargo": "",
            "elaboro2_nombre": "", "elaboro2_cargo": "",
            "reviso_nombre": "", "reviso_cargo": "",
            "reviso2_nombre": "", "reviso2_cargo": "",
            "aprobo_nombre": "", "aprobo_cargo": "",
            "elaboro_usuario_id": None, "elaboro2_usuario_id": None,
            "reviso_usuario_id": None, "reviso2_usuario_id": None,
                "aprobo_usuario_id": None,
                "estilo_pdf": _merge_estilo_pdf(None, formato_codigo),
            }
        if not rows:
            return dict(_blank)
        raw = rows[0].get("ccd_firma_config")
        if raw is None:
            return dict(_blank)
        if isinstance(raw, str):
            raw = json.loads(raw)
        if not isinstance(raw, dict):
            return dict(_blank)
        block = raw.get(formato_codigo)
        if not isinstance(block, dict):
            return dict(_blank)
        return {
            "elaboro_nombre": str(block.get("elaboro_nombre") or "").strip(),
            "elaboro_cargo": str(block.get("elaboro_cargo") or "").strip(),
            "elaboro2_nombre": str(block.get("elaboro2_nombre") or "").strip(),
            "elaboro2_cargo": str(block.get("elaboro2_cargo") or "").strip(),
            "reviso_nombre": str(block.get("reviso_nombre") or "").strip(),
            "reviso_cargo": str(block.get("reviso_cargo") or "").strip(),
            "reviso2_nombre": str(block.get("reviso2_nombre") or "").strip(),
            "reviso2_cargo": str(block.get("reviso2_cargo") or "").strip(),
            "aprobo_nombre": str(block.get("aprobo_nombre") or "").strip(),
            "aprobo_cargo": str(block.get("aprobo_cargo") or "").strip(),
            "elaboro_usuario_id": _opt_usuario_id(block.get("elaboro_usuario_id")),
            "elaboro2_usuario_id": _opt_usuario_id(block.get("elaboro2_usuario_id")),
            "reviso_usuario_id": _opt_usuario_id(block.get("reviso_usuario_id")),
            "reviso2_usuario_id": _opt_usuario_id(block.get("reviso2_usuario_id")),
            "aprobo_usuario_id": _opt_usuario_id(block.get("aprobo_usuario_id")),
            "estilo_pdf": _merge_estilo_pdf(block.get("estilo_pdf"), formato_codigo),
        }
    except Exception as e:
        _log.warning("ccd_firma_config en contratos no disponible: %s", e)
        return {
            "elaboro_nombre": "", "elaboro_cargo": "",
            "elaboro2_nombre": "", "elaboro2_cargo": "",
            "reviso_nombre": "", "reviso_cargo": "",
            "reviso2_nombre": "", "reviso2_cargo": "",
            "aprobo_nombre": "", "aprobo_cargo": "",
            "elaboro_usuario_id": None, "elaboro2_usuario_id": None,
            "reviso_usuario_id": None, "reviso2_usuario_id": None,
            "aprobo_usuario_id": None,
            "estilo_pdf": _merge_estilo_pdf(None, formato_codigo),
        }


def _get_ccd_firma_config(contrato_id: int, formato_codigo: str) -> Dict[str, Any]:
    """Lee Elaboró/Revisó y estilo_pdf desde ccd_formato_firma o contratos.ccd_firma_config."""
    try:
        row = _ccd_formato_firma_row_get(contrato_id, formato_codigo)
    except Exception as e:
        if _is_ccd_formato_firma_table_missing(e):
            _log.info("ccd_formato_firma ausente; usando contratos.ccd_firma_config si existe")
            return _get_ccd_firma_from_contrato_json(contrato_id, formato_codigo)
        _log.warning("ccd_formato_firma: %s", e)
        return _get_ccd_firma_from_contrato_json(contrato_id, formato_codigo)
    if row:
        cfg = _ccd_config_from_row(row, formato_codigo)
        jcfg = _get_ccd_firma_from_contrato_json(contrato_id, formato_codigo)
        # El JSON backup se actualiza en cada guardado (fuente de verdad para
        # nombre/cargo/id). La tabla puede tener datos desactualizados si el
        # UPDATE falló silenciosamente (columnas faltantes, RLS, etc.).
        # Regla: JSON gana sobre tabla para todos los campos de firmantes.
        _CAMPOS_FIRMANTE = (
            "elaboro_nombre",  "elaboro_cargo",  "elaboro_usuario_id",
            "elaboro2_nombre", "elaboro2_cargo", "elaboro2_usuario_id",
            "reviso_nombre",   "reviso_cargo",   "reviso_usuario_id",
            "reviso2_nombre",  "reviso2_cargo",  "reviso2_usuario_id",
            "aprobo_nombre",   "aprobo_cargo",   "aprobo_usuario_id",
        )
        for _k in _CAMPOS_FIRMANTE:
            jv = jcfg.get(_k)
            # JSON tiene dato válido → usarlo (puede ser None/vacío = "borrado")
            if _k in jcfg:
                cfg[_k] = jv
        # estilo_pdf: tabla gana (columna JSONB dedicada), JSON como fallback
        ep = row.get("estilo_pdf")
        if ep in (None, "", {}):
            cfg["estilo_pdf"] = jcfg.get("estilo_pdf") or cfg["estilo_pdf"]
        return cfg
    return _get_ccd_firma_from_contrato_json(contrato_id, formato_codigo)


def _list_firmantes_candidatos_contrato(contrato_id: int) -> List[Dict[str, Any]]:
    """Usuarios activos del contrato (principal + usuario_contratos) con cargo para elegir Elaboró/Revisó."""
    try:
        # IDs desde la tabla de relación many-to-many
        uc = (
            _sb.table("usuario_contratos")
            .select("usuario_id")
            .eq("contrato_id", contrato_id)
            .execute()
            .data
            or []
        )
        ids_uc = [r["usuario_id"] for r in uc]
        # IDs de usuarios cuyo contrato principal es este
        pr = (
            _sb.table("usuarios")
            .select("id")
            .eq("contrato_id", contrato_id)
            .execute()
            .data
            or []
        )
        ids_principal = [u["id"] for u in pr]
        todos_ids = list(dict.fromkeys(ids_uc + ids_principal))
        if not todos_ids:
            return []
        # Recuperar datos; campo activo = True/False (no "estado")
        rows = (
            _sb.table("usuarios")
            .select("id, nombre, apellidos, cargo_id, activo")
            .in_("id", todos_ids)
            .execute()
            .data
            or []
        )
        # Preferir solo activos; si ninguno lo es, mostrar todos
        rows_activos = [r for r in rows if r.get("activo") is True]
        rows = rows_activos if rows_activos else rows
        # Mapa cargo_id → nombre de cargo
        carg_rows = _sb.table("cargos").select("id, nombre").execute().data or []
        cmap = {c["id"]: (c.get("nombre") or "").strip() for c in carg_rows}
        out: List[Dict[str, Any]] = []
        for r in rows:
            nom = f"{r.get('nombre') or ''} {r.get('apellidos') or ''}".strip()
            cid = r.get("cargo_id")
            out.append(
                {
                    "id": r.get("id"),
                    "nombre_completo": nom or "—",
                    "cargo": cmap.get(cid, "—"),
                }
            )
        out.sort(key=lambda x: (x.get("nombre_completo") or "").lower())
        return out
    except Exception as e:
        _log.warning("firmantes candidatos: %s", e)
        return []


def _upsert_ccd_firma_in_contrato_json(contrato_id: int, formato_codigo: str, body: CcdFirmaConfigBody) -> None:
    est = _resolve_estilo_for_upsert(body, contrato_id, formato_codigo)
    patch = {
        "elaboro_nombre": (body.elaboro_nombre or "").strip() or None,
        "elaboro_cargo": (body.elaboro_cargo or "").strip() or None,
        "elaboro2_nombre": (body.elaboro2_nombre or "").strip() or None,
        "elaboro2_cargo": (body.elaboro2_cargo or "").strip() or None,
        "reviso_nombre": (body.reviso_nombre or "").strip() or None,
        "reviso_cargo": (body.reviso_cargo or "").strip() or None,
        "reviso2_nombre": (body.reviso2_nombre or "").strip() or None,
        "reviso2_cargo": (body.reviso2_cargo or "").strip() or None,
        "aprobo_nombre": (body.aprobo_nombre or "").strip() or None,
        "aprobo_cargo": (body.aprobo_cargo or "").strip() or None,
        "elaboro_usuario_id": body.elaboro_usuario_id,
        "elaboro2_usuario_id": body.elaboro2_usuario_id,
        "reviso_usuario_id": body.reviso_usuario_id,
        "reviso2_usuario_id": body.reviso2_usuario_id,
        "aprobo_usuario_id": body.aprobo_usuario_id,
        "estilo_pdf": est,
    }
    rows = (
        _sb.table("contratos").select("ccd_firma_config").eq("id", contrato_id).limit(1).execute().data or []
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Contrato no encontrado")
    raw = rows[0].get("ccd_firma_config")
    if raw is None:
        cfg: Dict[str, Any] = {}
    elif isinstance(raw, str):
        cfg = json.loads(raw) if raw.strip() else {}
    elif isinstance(raw, dict):
        cfg = dict(raw)
    else:
        cfg = {}
    cfg[formato_codigo] = patch
    _sb.table("contratos").update({"ccd_firma_config": cfg}).eq("id", contrato_id).execute()


def _upsert_ccd_firma_config(contrato_id: int, formato_codigo: str, body: CcdFirmaConfigBody) -> Dict[str, Any]:
    est = _resolve_estilo_for_upsert(body, contrato_id, formato_codigo)
    row = {
        "contrato_id": contrato_id,
        "formato_codigo": formato_codigo,
        "elaboro_nombre": (body.elaboro_nombre or "").strip() or None,
        "elaboro_cargo": (body.elaboro_cargo or "").strip() or None,
        "elaboro2_nombre": (body.elaboro2_nombre or "").strip() or None,
        "elaboro2_cargo": (body.elaboro2_cargo or "").strip() or None,
        "reviso_nombre": (body.reviso_nombre or "").strip() or None,
        "reviso_cargo": (body.reviso_cargo or "").strip() or None,
        "reviso2_nombre": (body.reviso2_nombre or "").strip() or None,
        "reviso2_cargo": (body.reviso2_cargo or "").strip() or None,
        "aprobo_nombre": (body.aprobo_nombre or "").strip() or None,
        "aprobo_cargo": (body.aprobo_cargo or "").strip() or None,
        "elaboro_usuario_id": body.elaboro_usuario_id,
        "elaboro2_usuario_id": body.elaboro2_usuario_id,
        "reviso_usuario_id": body.reviso_usuario_id,
        "reviso2_usuario_id": body.reviso2_usuario_id,
        "aprobo_usuario_id": body.aprobo_usuario_id,
        "estilo_pdf": est,
    }
    try:
        ex = (
            _sb.table("ccd_formato_firma")
            .select("id")
            .eq("contrato_id", contrato_id)
            .eq("formato_codigo", formato_codigo)
            .limit(1)
            .execute()
            .data
            or []
        )
        row_write = dict(row)

        def _err_txt(exc: BaseException) -> str:
            return f"{exc!s} {repr(exc)}".lower()

        def _do_write(rw: Dict[str, Any]) -> None:
            if ex:
                upd = {k: v for k, v in rw.items() if k not in ("contrato_id", "formato_codigo")}
                res = _sb.table("ccd_formato_firma").update(upd).eq("id", ex[0]["id"]).execute()
                if hasattr(res, "error") and res.error:
                    raise Exception(f"Supabase update error: {res.error}")
                # Nota: res.data == [] puede ocurrir en supabase-py v2 incluso en UPDATEs exitosos
                # (depende del header Prefer/RETURNING). No tratarlo como fallo.
            else:
                res = _sb.table("ccd_formato_firma").insert(rw).execute()
                if hasattr(res, "error") and res.error:
                    raise Exception(f"Supabase insert error: {res.error}")

        def _missing_schema_err(exc: BaseException) -> bool:
            et = _err_txt(exc)
            return any(
                x in et
                for x in (
                    "pgrst204",
                    "schema cache",
                    "could not find",
                    "column",
                    "42703",
                    "does not exist",
                )
            )

        _RM_APROBO = ("aprobo_nombre", "aprobo_cargo", "aprobo_usuario_id")
        _RM_UIDS = ("elaboro_usuario_id", "reviso_usuario_id", "aprobo_usuario_id",
                    "elaboro2_usuario_id", "reviso2_usuario_id")
        _RM_ELABORO2_REVISO2 = (
            "elaboro2_nombre", "elaboro2_cargo", "elaboro2_usuario_id",
            "reviso2_nombre", "reviso2_cargo", "reviso2_usuario_id",
        )
        _RM_ESTILO = ("estilo_pdf",)

        try:
            _do_write(row_write)
            # Siempre sincronizar el JSON backup (fuente de verdad para lectura).
            _upsert_ccd_firma_in_contrato_json(contrato_id, formato_codigo, body)
        except Exception as e2:
            if not _missing_schema_err(e2):
                raise
            last_strip_exc: Optional[BaseException] = e2
            wrote = False
            for rm in (
                _RM_ELABORO2_REVISO2,
                _RM_APROBO,
                tuple(set(_RM_ELABORO2_REVISO2) | set(_RM_APROBO)),
                _RM_UIDS,
                tuple(set(_RM_APROBO) | set(_RM_UIDS)),
                tuple(set(_RM_ELABORO2_REVISO2) | set(_RM_APROBO) | set(_RM_UIDS)),
                tuple(set(_RM_APROBO) | set(_RM_UIDS) | set(_RM_ESTILO)),
                tuple(set(_RM_ELABORO2_REVISO2) | set(_RM_APROBO) | set(_RM_UIDS) | set(_RM_ESTILO)),
            ):
                rm_set = set(rm)
                rw = {k: v for k, v in row_write.items() if k not in rm_set}
                try:
                    _do_write(rw)
                    wrote = True
                    if rm_set:
                        _log.info(
                            "ccd_formato_firma: columnas omitidas en tabla %s; copia completa en contratos.ccd_firma_config",
                            sorted(rm_set),
                        )
                    _upsert_ccd_firma_in_contrato_json(contrato_id, formato_codigo, body)
                    break
                except Exception as ex:
                    last_strip_exc = ex
                    if not _missing_schema_err(ex):
                        raise
                    continue
            if not wrote:
                _upsert_ccd_firma_in_contrato_json(contrato_id, formato_codigo, body)
                _log.warning(
                    "ccd_formato_firma: solo contratos.ccd_firma_config (tabla no aceptó el registro). Último error: %s",
                    last_strip_exc,
                )
    except Exception as e:
        if _is_ccd_formato_firma_table_missing(e):
            try:
                _upsert_ccd_firma_in_contrato_json(contrato_id, formato_codigo, body)
            except HTTPException:
                raise
            except Exception as e2:
                _log.exception("upsert ccd_firma_config en contratos")
                raise HTTPException(
                    status_code=503,
                    detail=(
                        "No se pudo guardar la configuración de firmas en la base de datos. "
                        "Esto no tiene que ver con el subcontratista vacío: solo se guardan Elaboró y Revisó; "
                        "Aprobó se toma del subcontratista al generar el PDF. "
                        "En Supabase → SQL Editor, ejecuta el archivo backend/sql/ccd_formato_firma.sql "
                        "(incluye ALTER TABLE … ccd_firma_config y CREATE TABLE ccd_formato_firma). "
                        f"Detalle: {e2!s}"
                    ),
                ) from e2
            return _get_ccd_firma_config(contrato_id, formato_codigo)
        try:
            _upsert_ccd_firma_in_contrato_json(contrato_id, formato_codigo, body)
            _log.warning(
                "ccd_formato_firma: guardado degradado en contratos.ccd_firma_config tras error en tabla: %s",
                e,
            )
            return _get_ccd_firma_config(contrato_id, formato_codigo)
        except HTTPException:
            raise
        except Exception as e3:
            _log.exception("upsert ccd_formato_firma; JSON contratos también falló")
            raise HTTPException(
                status_code=503,
                detail="No se pudo guardar la configuración de firmas. ¿Existe la tabla ccd_formato_firma? "
                f"Ver backend/sql/ccd_formato_firma.sql (incluye columnas aprobo_*). Detalle tabla: {e!s}. JSON: {e3!s}",
            ) from e3
    return _get_ccd_firma_config(contrato_id, formato_codigo)


# ── REGISTRO DE FORMATOS ────────────────────────────────────────────────────────
# CC-SUB-001 : Corte Subcontratista
# CC-SUB-002 : Memorias Corte Subcontratista (por ítem)

# ── Selectores ────────────────────────────────────────────────────────────────

@router.get("/{contrato_id}/subcontratistas")
def inf_subcontratistas(contrato_id: int, current_user=Depends(_get_user)):
    _perm_informes_ccd_lectura(current_user, contrato_id=contrato_id)
    rows = (
        _sb.table("subcontratistas")
        .select("id, razon_social, nit, nombre_contacto, telefono")
        .eq("contrato_id", int(contrato_id))
        .order("razon_social")
        .execute()
        .data
    )
    return rows or []

@router.get("/{contrato_id}/cortes/{sub_id}")
def inf_cortes(contrato_id: int, sub_id: int, current_user=Depends(_get_user)):
    _perm_informes_ccd(current_user, "ver")
    sub = _row("subcontratistas", "id, contrato_id", id=int(sub_id))
    if not sub or int(sub.get("contrato_id") or 0) != int(contrato_id):
        raise HTTPException(status_code=404, detail="Subcontratista no encontrado en este contrato")
    rows = (
        _sb.table("subcontratista_cortes")
        .select("*")
        .eq("subcontratista_id", int(sub_id))
        .order("consecutivo")
        .execute()
        .data
    )
    return rows or []

# Query CC-SUB: por defecto solo registros con sub_estado=Aprobado (comportamiento histórico).
_SOLO_APROBADOS_SUB_Q = Query(
    True,
    description=(
        "true = solo registros aprobados por el subcontratista (default). "
        "false = todos los registros del corte sin filtrar por sub_estado."
    ),
)

# Consulta/descarga de corte y memorias sin exigir la validación formal del sub.
# Independiente de solo_aprobados (Todo | Aprobado). Solo editores de Informes CCD;
# el usuario subcontratista siempre queda en Con validación.
_SIN_VALIDACION_SUB_Q = Query(
    False,
    description=(
        "true = documento de consulta «Sin validación del subcontratista» "
        "(requiere permiso editar en Informes CCD; no aplica a vista subcontratista). "
        "false = comportamiento actual (Con validación)."
    ),
)

_LEYENDA_SIN_VALIDACION_SUB = "Sin validación del subcontratista"


def _apply_filtro_sub_estado(q, *, solo_aprobados: bool = True):
    """Aplica filtro sub_estado=Aprobado cuando corresponde (toggle Todo | Aprobado)."""
    if solo_aprobados:
        return q.eq("sub_estado", "Aprobado")
    return q


def _aceptar_sin_validacion_sub(
    user: Any,
    solicitado: bool,
    *,
    contrato_id: Optional[int] = None,
) -> bool:
    """Autoriza ``sin_validacion`` solo a editores de Informes (no vista subcontratista)."""
    if not solicitado:
        return False
    try:
        from subcontratista_visibilidad import scope_from_user_dict

        restricted, _ = scope_from_user_dict(user if isinstance(user, dict) else None)
        if restricted:
            return False
    except Exception:
        pass
    try:
        _perm_informes_ccd(user, "editar", contrato_id=contrato_id)
        return True
    except HTTPException:
        return False


def _html_banner_sin_validacion_sub() -> str:
    return (
        '<div style="margin:3mm 0 2mm 0;padding:4px 8px;background:#fef3c7;border:1px solid #f59e0b;'
        'color:#92400e;font-size:8pt;font-weight:bold;text-align:center;">'
        f"⚠ {_LEYENDA_SIN_VALIDACION_SUB}</div>"
    )


def _excel_leyenda_sin_validacion_sub(ws, *, ncols: int, row: int = 6) -> None:
    """Fila de leyenda entre metadatos (1–5) y cabecera de datos (7+)."""
    if not ncols or ncols < 1:
        return
    try:
        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=int(ncols))
    except Exception:
        pass
    cell = ws.cell(row=row, column=1, value=f"⚠ {_LEYENDA_SIN_VALIDACION_SUB}")
    cell.font = Font(bold=True, size=9, color="92400E")
    cell.fill = PatternFill("solid", fgColor="FEF3C7")
    cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    thin = Side(style="thin", color="F59E0B")
    bd = Border(left=thin, right=thin, top=thin, bottom=thin)
    for c in range(1, int(ncols) + 1):
        ws.cell(row=row, column=c).border = bd
        if c > 1:
            ws.cell(row=row, column=c).fill = PatternFill("solid", fgColor="FEF3C7")
    try:
        ws.row_dimensions[row].height = 18
    except Exception:
        pass


@router.get("/{contrato_id}/items-corte/{corte_id}")
def inf_items_corte(
    contrato_id: int,
    corte_id: int,
    solo_aprobados: bool = _SOLO_APROBADOS_SUB_Q,
    current_user=Depends(_get_user),
):
    """Ítems únicos del corte (por defecto solo aprobados por el sub)."""
    _perm_informes_ccd(current_user, "ver")
    try:
        q = (
            _sb.table("so_registros")
            .select("item_numero, item_descripcion, unidad, capitulo")
            .eq("contrato_id", contrato_id)
            .eq("corte_id", corte_id)
        )
        q = _apply_filtro_sub_estado(q, solo_aprobados=solo_aprobados)
        rows = q.execute().data or []
    except Exception as e0:
        err = str(e0).lower()
        if "capitulo" in err or "column" in err or "schema cache" in err:
            _log.warning("so_registros sin columna capitulo (items-corte); reintento sin ella: %s", e0)
            q = (
                _sb.table("so_registros")
                .select("item_numero, item_descripcion, unidad")
                .eq("contrato_id", contrato_id)
                .eq("corte_id", corte_id)
            )
            q = _apply_filtro_sub_estado(q, solo_aprobados=solo_aprobados)
            rows = q.execute().data or []
        else:
            raise
    rows = _aplicar_meta_vivo_listado_sicoe(contrato_id, rows)
    seen = {}
    for r in rows:
        k = r.get("item_numero")
        if k and k not in seen:
            seen[k] = r
    out = list(seen.values())
    _sort_items_corte_por_item_numero_asc(out)
    return out


def _contexto_corte_sub(
    contrato_id: int,
    corte_id: int,
    current_user: dict,
    *,
    solo_aprobados: bool = True,
    sin_validacion: bool = False,
) -> Dict[str, Any]:
    """Datos compartidos por vista previa (JSON) y PDF."""
    if not isinstance(current_user, dict):
        try:
            current_user = dict(current_user)
        except Exception:
            current_user = {}
    sin_validacion = _aceptar_sin_validacion_sub(
        current_user, bool(sin_validacion), contrato_id=contrato_id
    )

    contrato = _row(
        "contratos",
        "numero, objeto, contratista, nit, interventoria, logo_contratista",
        id=contrato_id,
    )
    if not contrato:
        raise HTTPException(404, "Contrato no encontrado")

    corte = _row("subcontratista_cortes", "*", id=corte_id)
    if not corte:
        raise HTTPException(404, "Corte no encontrado")

    sub_id = corte.get("subcontratista_id")
    if sub_id is None:
        raise HTTPException(400, "Corte sin subcontratista asociado (subcontratista_id nulo)")

    try:
        sub = _row(
            "subcontratistas",
            "razon_social, nit, nombre_contacto, objeto_contrato, anticipo, amortizacion_pct, tipo",
            id=sub_id,
        ) or {}
    except Exception:
        try:
            sub = _row(
                "subcontratistas",
                "razon_social, nit, nombre_contacto, objeto_contrato, anticipo, amortizacion_pct",
                id=sub_id,
            ) or {}
        except Exception:
            sub = _row(
                "subcontratistas",
                "razon_social, nit, nombre_contacto, objeto_contrato",
                id=sub_id,
            ) or {}

    from subcontratista_servicios import (
        construir_control_presencia,
        es_subcontratista_por_servicios,
        fetch_tarifas_servicio,
        items_corte_desde_tarifas,
    )

    por_servicios = es_subcontratista_por_servicios(sub)
    presencia = None
    vu_map: Dict[str, float] = {}
    vu_cap_map: Dict[str, float] = {}
    items: List[dict] = []
    items_sin_precio: List[str] = []
    total_costo = 0.0

    if por_servicios:
        # Corte por servicios: tarifas pactadas × factor período (no SICOE).
        tarifas = fetch_tarifas_servicio(_sb, int(sub_id))
        items, total_costo = items_corte_desde_tarifas(
            tarifas, tipo_periodo=corte.get("tipo_periodo")
        )
        # Control de presencia informativo (Bitácora).
        try:
            trabajadores = []
            try:
                from rrhh_service import list_trabajadores

                trabajadores = [
                    t
                    for t in (list_trabajadores(_sb, int(contrato_id)) or [])
                    if t.get("empresa_subcontratista_id") is not None
                    and int(t.get("empresa_subcontratista_id")) == int(sub_id)
                ]
            except Exception as exc_rrhh:
                _log.warning("presencia RRHH corte %s: %s", corte_id, exc_rrhh)
            fi = str(corte.get("fecha_inicio") or "")[:10]
            ff = str(corte.get("fecha_fin") or "")[:10]
            diarios = []
            try:
                diarios = (
                    _sb.table("seguimiento_bitacora_entrada")
                    .select(
                        "fecha, asistencia_colaboradores, personal, personal_manual, equipos_uso"
                    )
                    .eq("contrato_id", int(contrato_id))
                    .gte("fecha", fi)
                    .lte("fecha", ff)
                    .order("fecha")
                    .execute()
                    .data
                    or []
                )
            except Exception:
                try:
                    diarios = (
                        _sb.table("seguimiento_bitacora_entrada")
                        .select("fecha, asistencia_colaboradores")
                        .eq("contrato_id", int(contrato_id))
                        .gte("fecha", fi)
                        .lte("fecha", ff)
                        .order("fecha")
                        .execute()
                        .data
                        or []
                    )
                except Exception as exc_bit:
                    _log.warning("presencia bitácora corte %s: %s", corte_id, exc_bit)
            presencia = construir_control_presencia(
                subcontratista_id=int(sub_id),
                fecha_inicio=fi,
                fecha_fin=ff,
                trabajadores=trabajadores,
                diarios=diarios,
            )
            presencia["aplicable"] = True
        except Exception as exc_pres:
            _log.warning("presencia corte servicios %s: %s", corte_id, exc_pres)
            presencia = {"aplicable": True, "informativo": True, "error": str(exc_pres)}
    else:
        try:
            try:
                q = (
                    _sb.table("so_registros")
                    .select(
                        "item_numero, item_descripcion, unidad, cantidad_total, "
                        "vlr_unitario_subcontratista, capitulo"
                    )
                    .eq("contrato_id", contrato_id)
                    .eq("corte_id", corte_id)
                )
                q = _apply_filtro_sub_estado(q, solo_aprobados=solo_aprobados)
                registros = q.execute().data or []
            except Exception as e0:
                err = str(e0).lower()
                if "capitulo" in err or "column" in err or "schema cache" in err:
                    _log.warning("so_registros sin columna capitulo; reintento sin ella: %s", e0)
                    q = (
                        _sb.table("so_registros")
                        .select(
                            "item_numero, item_descripcion, unidad, cantidad_total, "
                            "vlr_unitario_subcontratista"
                        )
                        .eq("contrato_id", contrato_id)
                        .eq("corte_id", corte_id)
                    )
                    q = _apply_filtro_sub_estado(q, solo_aprobados=solo_aprobados)
                    registros = q.execute().data or []
                else:
                    raise
        except Exception as e:
            _log.exception("so_registros corte sub")
            raise HTTPException(503, f"No se pudieron leer las cantidades del corte: {e!s}") from e

        items_map = {}
        for r in registros:
            raw_item = r.get("item_numero")
            k = str(raw_item or "").strip() or "SIN_ITEM"
            if k not in items_map:
                items_map[k] = {
                    "item_numero":      "" if k == "SIN_ITEM" else k,
                    "item_descripcion": r.get("item_descripcion", ""),
                    "unidad":           r.get("unidad", ""),
                    "cantidad":         0.0,
                    "vlr_unitario_sub": 0.0,
                    "costo_directo":    0.0,
                    "capitulo":         "",
                    "sin_precio":       False,
                }
            cap = str(r.get("capitulo") or "").strip()
            if cap and not items_map[k].get("capitulo"):
                items_map[k]["capitulo"] = cap
            items_map[k]["cantidad"] += _sf(r.get("cantidad_total"), 0.0)
            vu = _sf(r.get("vlr_unitario_subcontratista"), 0.0)
            if items_map[k]["vlr_unitario_sub"] == 0.0 and vu != 0.0:
                items_map[k]["vlr_unitario_sub"] = vu

        # Fuente de verdad: subcontratista_precios del sub del corte (nunca precios del contrato).
        import corte_sub_conciliacion as csc

        vu_map, vu_cap_map = csc.precios_vu_sub_maps(
            _sb, contrato_id=int(contrato_id), subcontratista_id=int(sub_id)
        )
        items, items_sin_precio = csc.aplicar_precios_sub_a_items(
            list(items_map.values()), vu_map, vu_por_cap_item=vu_cap_map
        )
        _sort_items_corte_por_item_numero_asc(items)
        total_costo = sum(_sf(i.get("costo_directo"), 0.0) for i in items)
        if not math.isfinite(total_costo):
            total_costo = 0.0

    usuario_nombre = f"{current_user.get('nombre','')} {current_user.get('apellidos','')}".strip() or "—"
    usuario_cargo = current_user.get("cargo_nombre", "—") or "—"

    ctx = {
        "contrato": contrato,
        "sub": sub,
        "corte": corte,
        "items": items,
        "total_costo": total_costo,
        "usuario_nombre": usuario_nombre,
        "usuario_cargo": usuario_cargo,
        "solo_aprobados": bool(solo_aprobados),
        "sin_validacion": bool(sin_validacion),
        "conciliacion": None,
        "aiu_resumen": None,
        "otros_conceptos": [],
        "gran_total": None,
        "items_sin_precio": items_sin_precio,
        "vu_por_item": vu_map,
        "vu_por_cap_item": vu_cap_map,
        "amortizacion": None,
        "tipo_subcontratista": "por_servicios" if por_servicios else "por_cantidades",
        "presencia": presencia,
    }
    try:
        _enriquecer_ctx_corte_sub_conciliacion(ctx, contrato_id, solo_aprobados=solo_aprobados)
    except Exception as exc:
        _log.warning("enriquecer conciliación corte %s: %s", corte_id, exc)
    return ctx


def _enriquecer_ctx_corte_sub_conciliacion(
    ctx: Dict[str, Any],
    contrato_id: int,
    *,
    solo_aprobados: bool = True,
) -> None:
    """Bloques Actualizadas/Acumulado/Saldo + AIU + amortización + snapshot."""
    import corte_sub_conciliacion as csc

    corte = ctx.get("corte") or {}
    sub_id = int(corte.get("subcontratista_id") or 0)
    if not sub_id:
        return
    try:
        consecutivo = int(corte.get("consecutivo") or 0)
    except (TypeError, ValueError):
        consecutivo = 0

    vu_map = dict(ctx.get("vu_por_item") or {})
    vu_cap_map = dict(ctx.get("vu_por_cap_item") or {})
    if not vu_map and not vu_cap_map:
        vu_map, vu_cap_map = csc.precios_vu_sub_maps(
            _sb, contrato_id=int(contrato_id), subcontratista_id=sub_id
        )
    meta_map = csc.meta_listado_sub(
        _sb, contrato_id=int(contrato_id), subcontratista_id=sub_id
    )
    meta_cap_map = csc.meta_listado_sub_by_cap_item(
        _sb, contrato_id=int(contrato_id), subcontratista_id=sub_id
    )
    # Completar VU solo con VU Costo M.O. del meta del sub (nunca VU Cobro del contrato).
    for k, m in meta_map.items():
        if k not in vu_map and _sf(m.get("vlr_unitario")) > 0 and m.get("tiene_vu_costo_mo", True):
            vu_map[k] = _sf(m.get("vlr_unitario"))
    for ck, m in (meta_cap_map or {}).items():
        if ck not in vu_cap_map and _sf(m.get("vlr_unitario")) > 0 and m.get("tiene_vu_costo_mo", True):
            vu_cap_map[ck] = _sf(m.get("vlr_unitario"))
    cant_act = csc.cantidades_actualizadas_sub(
        _sb, contrato_id=int(contrato_id), subcontratista_id=sub_id
    )
    previos = csc.cortes_enviados_anteriores(
        _sb, subcontratista_id=sub_id, consecutivo_actual=consecutivo
    )
    prev_ids = [int(c["id"]) for c in previos if c.get("id") is not None]
    cant_ant = csc.cantidades_por_item_cortes(
        _sb,
        contrato_id=int(contrato_id),
        subcontratista_id=sub_id,
        corte_ids=prev_ids,
        solo_aprobados=solo_aprobados,
    )
    items = csc.enriquecer_items_bloques(
        list(ctx.get("items") or []),
        cant_actualizadas=cant_act,
        cant_acum_anterior=cant_ant,
        vu_por_item=vu_map,
        vu_por_cap_item=vu_cap_map,
        meta_por_item=meta_map,
        meta_por_cap_item=meta_cap_map,
    )
    # Reaplicar sin_precio tras enriquecer
    for it in items:
        if _sf(it.get("vlr_unitario_sub")) <= 0:
            it["sin_precio"] = True
    items = csc.filtrar_items_con_cantidades(items)
    items = csc.sort_items_capitulo_item_asc(items)
    total_costo = sum(_sf(i.get("valor_presente"), i.get("costo_directo")) for i in items)
    ctx["items"] = items
    ctx["total_costo"] = total_costo if math.isfinite(total_costo) else 0.0
    ctx["vu_por_item"] = vu_map
    ctx["vu_por_cap_item"] = vu_cap_map
    ctx["items_sin_precio"] = [
        str(i.get("item_numero") or "")
        for i in items
        if i.get("sin_precio") and str(i.get("item_numero") or "").strip()
    ]

    tributos = csc.resolve_tributos_sub(_sb, sub_id)
    aiu = csc.calc_aiu_desglose(ctx["total_costo"], tributos)

    ant_cfg = csc.fetch_anticipo_amortizacion_sub(_sb, sub_id)
    amort_ant = csc.amortizado_en_cortes_enviados_anteriores(
        _sb, subcontratista_id=sub_id, consecutivo_actual=consecutivo
    )
    amort = csc.calc_amortizacion(
        aiu.get("costo_directo_mas_aiu") or 0,
        anticipo=ant_cfg.get("anticipo"),
        amortizacion_pct=ant_cfg.get("amortizacion_pct"),
        amortizado_anterior=amort_ant,
    )

    conc = csc.fetch_conciliacion(_sb, int(corte.get("id") or 0))
    otros: List[dict] = []
    if conc and conc.get("id"):
        otros = csc.fetch_otros_conceptos(_sb, int(conc["id"]))
        if str(conc.get("estado") or "") == csc.ESTADO_ENVIADO:
            aiu = {
                "pct_administracion": conc.get("pct_administracion"),
                "pct_imprevistos": conc.get("pct_imprevistos"),
                "pct_utilidad": conc.get("pct_utilidad"),
                "pct_iva_utilidad": conc.get("pct_iva_utilidad"),
                "costo_directo": conc.get("costo_directo"),
                "valor_administracion": conc.get("valor_administracion"),
                "valor_imprevistos": conc.get("valor_imprevistos"),
                "valor_utilidad": conc.get("valor_utilidad"),
                "valor_iva_utilidad": conc.get("valor_iva_utilidad"),
                "costo_directo_mas_aiu": conc.get("costo_directo_mas_aiu"),
            }
            amort = {
                "anticipo_entregado": conc.get("anticipo_entregado", amort.get("anticipo_entregado")),
                "amortizado_anterior": conc.get("amortizado_anterior", amort.get("amortizado_anterior")),
                "pct_amortizacion": conc.get("pct_amortizacion", amort.get("pct_amortizacion")),
                "amortizacion_presente": conc.get("amortizacion_presente", amort.get("amortizacion_presente")),
                "saldo_por_amortizar": conc.get("saldo_por_amortizar", amort.get("saldo_por_amortizar")),
                "subtotal_despues_amortizacion": conc.get(
                    "subtotal_despues_amortizacion", amort.get("subtotal_despues_amortizacion")
                ),
                "tope_por_saldo": False,
            }
    tot_otros = csc.total_otros_conceptos(otros)
    if conc and str(conc.get("estado") or "") == csc.ESTADO_ENVIADO:
        tot_otros = _sf(conc.get("total_otros_conceptos"), tot_otros)
        gt = _sf(
            conc.get("gran_total"),
            csc.gran_total_con_amortizacion(
                amort.get("subtotal_despues_amortizacion"), tot_otros
            ),
        )
    else:
        gt = csc.gran_total_con_amortizacion(
            amort.get("subtotal_despues_amortizacion"), tot_otros
        )

    aiu_otros_ant = csc.fetch_aiu_otros_anteriores_enviados(
        _sb, subcontratista_id=sub_id, consecutivo_actual=consecutivo
    )
    aiu_override = None
    amort_override = None
    if conc and str(conc.get("estado") or "") == csc.ESTADO_ENVIADO:
        aiu_override = aiu
        amort_override = amort
    resumen4 = csc.build_resumen_conciliacion_4cols(
        items=items,
        tributos=tributos,
        anticipo=ant_cfg.get("anticipo"),
        amortizacion_pct=ant_cfg.get("amortizacion_pct"),
        amortizado_anterior=amort_ant,
        otros_presente=tot_otros,
        aiu_otros_anterior=aiu_otros_ant,
        aiu_presente_override=aiu_override,
        amort_presente_override=amort_override,
    )

    ctx["conciliacion"] = conc
    ctx["aiu_resumen"] = aiu
    ctx["amortizacion"] = amort
    ctx["otros_conceptos"] = otros
    ctx["gran_total"] = gt
    ctx["resumen_4cols"] = resumen4
    ctx["cortes_acum_anteriores_ids"] = prev_ids
    _aplicar_ficha_items(int(contrato_id), ctx.get("items") or [], aplicar_vu=False)
    ctx["items"] = csc.sort_items_capitulo_item_asc(list(ctx.get("items") or []))


def _aplicar_norma_tecnica_desde_listado(items: List[dict], meta_cap_item: Optional[dict]) -> None:
    """Copia la especificación técnica del listado (capítulo, ítem) al ítem del informe.

    En el Excel mensual esa ficha se muestra como columna Norma técnica.
    Si el listado no tiene texto para ese capítulo e ítem, queda cadena vacía.
    """
    from sicoe_valor_canonico import cap_item_key

    for it in items or []:
        if not isinstance(it, dict):
            continue
        meta = (meta_cap_item or {}).get(cap_item_key(it.get("capitulo"), it.get("item_numero"))) or {}
        it["norma_tecnica"] = str(meta.get("especificacion_tecnica") or "").strip()


def _contexto_acta_mes_conciliacion(
    contrato_id: int,
    acta_id: int,
    current_user: dict,
    *,
    nivel_aprobacion: Optional[int] = None,
) -> Dict[str, Any]:
    """
    Contexto CC-MES-001 con bloques Actualizadas/Presente/Acumulado/Saldo,
    AIU del contrato, amortización de anticipo y resumen 4 cols.
    Reutiliza acta_mes_conciliacion → corte_sub_conciliacion (misma matemática).
    """
    import acta_mes_conciliacion as amc
    from ccd_conciliacion import aggregate_items_conciliacion

    if not _acta_pertenece_contrato(contrato_id, acta_id):
        raise HTTPException(404, "Acta no encontrada en este contrato")

    acta = _row(
        "actas",
        "id, contrato_id, consecutivo, numero_rpo, fecha_inicio, fecha_fin, tipo_grupo",
        id=int(acta_id),
    ) or {}
    try:
        consecutivo = int(acta.get("consecutivo") or 0)
    except (TypeError, ValueError):
        consecutivo = 0

    contrato = _row(
        "contratos",
        "id, numero, objeto, contratista, nit, interventoria, logo_contratista, aiu, iva, anticipo, amortizacion_pct",
        id=int(contrato_id),
    )
    if not contrato:
        # Degradación si faltan columnas anticipo
        contrato = _row(
            "contratos",
            "id, numero, objeto, contratista, nit, interventoria, logo_contratista, aiu, iva",
            id=int(contrato_id),
        )
    if not contrato:
        raise HTTPException(404, "Contrato no encontrado")

    reg = fetch_registros_informe_cc_mes_por_acta(
        _sb, int(contrato_id), int(acta_id), nivel_aprobacion=nivel_aprobacion
    )

    cfg = amc.fetch_anticipo_amortizacion_contrato(_sb, int(contrato_id))
    # El índice normalizado sigue alimentando la auditoría de integridad.
    # El cuadro de ítems no lo usa: esa clave colapsa 2.1 con 2.1._.
    meta_cap_item = amc.precios_vu_contrato_by_cap_item(_sb, contrato_id=int(contrato_id))

    from informe_mes_items import (
        clasificar_registros_excluidos,
        construir_cuadro_mensual,
        fetch_cantidades_presupuesto_exactas,
        fetch_listado_contrato,
        sumar_cantidad_por_clave,
    )

    filas_listado = fetch_listado_contrato(_sb, int(contrato_id))
    cantidades_listado = fetch_cantidades_presupuesto_exactas(_sb, int(contrato_id))
    cant_pres = sumar_cantidad_por_clave(reg)
    previos = amc.actas_enviadas_anteriores(
        _sb, contrato_id=int(contrato_id), consecutivo_actual=consecutivo
    )
    prev_ids = [int(c["id"]) for c in previos if c.get("id") is not None]
    cant_ant: Dict[Tuple[str, str], float] = {}
    for aid in prev_ids:
        prev_regs = fetch_registros_informe_cc_mes_por_acta(
            _sb, int(contrato_id), int(aid), nivel_aprobacion=nivel_aprobacion
        )
        for clave, qty in sumar_cantidad_por_clave(prev_regs).items():
            cant_ant[clave] = cant_ant.get(clave, 0.0) + qty
    cuadro = construir_cuadro_mensual(
        filas_listado,
        cantidades_por_clave=cantidades_listado,
        cant_presente=cant_pres,
        cant_anterior=cant_ant,
        claves_con_registros_acta=cant_pres.keys(),
    )
    items = list(cuadro.get("items") or [])
    excluidos = clasificar_registros_excluidos(
        reg, filas_listado, cuadro.get("claves") or []
    )
    sin_precio = [
        str(it.get("item_numero") or "")
        for it in items
        if it.get("sin_precio") and str(it.get("item_numero") or "").strip()
    ]
    # Presente acta: solo ítems aprobados del listado, fuera de PMT.
    total_costo = float(sum(_sf(it.get("valor_presente")) for it in items))
    if not math.isfinite(total_costo):
        total_costo = 0.0

    tributos = amc.tributos_from_contrato(cfg.get("aiu"), cfg.get("iva"))
    aiu = amc.calc_aiu_desglose(total_costo, tributos)
    aiu["pct_aiu"] = aiu.get("pct_utilidad")
    aiu["valor_aiu"] = aiu.get("valor_utilidad")

    amort_ant = amc.amortizado_en_actas_enviadas_anteriores(
        _sb, contrato_id=int(contrato_id), consecutivo_actual=consecutivo
    )
    amort = amc.calc_amortizacion(
        aiu.get("costo_directo_mas_aiu") or 0,
        anticipo=cfg.get("anticipo"),
        amortizacion_pct=cfg.get("amortizacion_pct"),
        amortizado_anterior=amort_ant,
    )

    conc = amc.fetch_conciliacion(_sb, int(acta_id))
    otros: List[dict] = []
    if conc and conc.get("id"):
        otros = amc.fetch_otros_conceptos(_sb, int(conc["id"]))
        if str(conc.get("estado") or "") == amc.ESTADO_ENVIADO:
            aiu = {
                "pct_administracion": conc.get("pct_administracion"),
                "pct_imprevistos": conc.get("pct_imprevistos"),
                "pct_utilidad": conc.get("pct_utilidad"),
                "pct_iva_utilidad": conc.get("pct_iva_utilidad"),
                "pct_aiu": conc.get("pct_aiu", conc.get("pct_utilidad")),
                "costo_directo": conc.get("costo_directo"),
                "valor_administracion": conc.get("valor_administracion"),
                "valor_imprevistos": conc.get("valor_imprevistos"),
                "valor_utilidad": conc.get("valor_utilidad"),
                "valor_iva_utilidad": conc.get("valor_iva_utilidad"),
                "valor_aiu": conc.get("valor_aiu", conc.get("valor_utilidad")),
                "costo_directo_mas_aiu": conc.get("costo_directo_mas_aiu"),
            }
            amort = {
                "anticipo_entregado": conc.get("anticipo_entregado", amort.get("anticipo_entregado")),
                "amortizado_anterior": conc.get("amortizado_anterior", amort.get("amortizado_anterior")),
                "pct_amortizacion": conc.get("pct_amortizacion", amort.get("pct_amortizacion")),
                "amortizacion_presente": conc.get("amortizacion_presente", amort.get("amortizacion_presente")),
                "saldo_por_amortizar": conc.get("saldo_por_amortizar", amort.get("saldo_por_amortizar")),
                "subtotal_despues_amortizacion": conc.get(
                    "subtotal_despues_amortizacion", amort.get("subtotal_despues_amortizacion")
                ),
                "tope_por_saldo": False,
            }
    tot_otros = amc.total_otros_conceptos(otros)
    if conc and str(conc.get("estado") or "") == amc.ESTADO_ENVIADO:
        tot_otros = _sf(conc.get("total_otros_conceptos"), tot_otros)
        gt = _sf(
            conc.get("gran_total"),
            amc.gran_total_con_amortizacion(amort.get("subtotal_despues_amortizacion"), tot_otros),
        )
    else:
        gt = amc.gran_total_con_amortizacion(amort.get("subtotal_despues_amortizacion"), tot_otros)

    aiu_otros_ant = amc.fetch_aiu_otros_anteriores_enviados(
        _sb, contrato_id=int(contrato_id), consecutivo_actual=consecutivo
    )
    aiu_override = None
    amort_override = None
    if conc and str(conc.get("estado") or "") == amc.ESTADO_ENVIADO:
        aiu_override = aiu
        amort_override = amort
    resumen4 = amc.build_resumen_contrato_4cols(
        items=items,
        tributos=tributos,
        anticipo=cfg.get("anticipo"),
        amortizacion_pct=cfg.get("amortizacion_pct"),
        amortizado_anterior=amort_ant,
        otros_presente=tot_otros,
        aiu_otros_anterior=aiu_otros_ant,
        aiu_presente_override=aiu_override,
        amort_presente_override=amort_override,
    )

    from sicoe_valor_canonico import (
        TRAZABILIDAD_PRECIOS_STATUS,
        auditar_integridad_registros,
        resumen_integridad,
    )

    _incs_ctx = auditar_integridad_registros(reg or [], meta_cap_item)
    _integ_ctx = resumen_integridad(_incs_ctx)

    u = current_user if isinstance(current_user, dict) else dict(current_user)
    usuario_nombre = f"{u.get('nombre','')} {u.get('apellidos','')}".strip() or "—"
    usuario_cargo = u.get("cargo_nombre", "—") or "—"

    return {
        "contrato": contrato,
        "acta": acta,
        "items": items,
        "total_costo": total_costo if math.isfinite(total_costo) else 0.0,
        "regla_valor": "Ítems aprobados del listado de precios, sin capítulos PMT; valor = ROUND0(ROUND(cant,2)×VU) del capítulo y código exactos",
        "integridad": {
            **_integ_ctx,
            "inconsistencias": [i.to_dict() for i in _incs_ctx[:200]],
            "aviso": (
                f"{_integ_ctx['n_registros_afectados']} registro(s) inconsistentes vs listado "
                f"(impacto ≈ ${_integ_ctx['impacto_plata']:,.0f}). "
                "El total canónico no usa costo_directo guardado; los sin cruce aportan 0 y aparecen aquí."
                if _integ_ctx.get("tiene_inconsistencias")
                else None
            ),
        },
        "trazabilidad_precios": TRAZABILIDAD_PRECIOS_STATUS,
        "items_sin_precio": [
            str(i.get("item_numero") or "")
            for i in items
            if i.get("sin_precio") and str(i.get("item_numero") or "").strip()
        ] or sin_precio,
        "conciliacion": conc,
        "aiu_resumen": aiu,
        "amortizacion": amort,
        "otros_conceptos": otros,
        "gran_total": gt,
        "resumen_4cols": resumen4,
        "actas_acum_anteriores_ids": prev_ids,
        "usuario_nombre": usuario_nombre,
        "usuario_cargo": usuario_cargo,
        "nivel_aprobacion": nivel_aprobacion,
        "cfg_anticipo": cfg,
        "costo_directo_presupuesto": cuadro.get("costo_directo_actualizadas"),
        "registros_excluidos_informe": excluidos,
    }


def _contexto_memoria_item(
    contrato_id: int,
    corte_id: int,
    item_numero: str,
    current_user: dict,
    *,
    item_exacto: bool = False,
    solo_aprobados: bool = True,
    sin_validacion: bool = False,
) -> Dict[str, Any]:
    if not isinstance(current_user, dict):
        try:
            current_user = dict(current_user)
        except Exception:
            current_user = {}
    sin_validacion = _aceptar_sin_validacion_sub(
        current_user, bool(sin_validacion), contrato_id=contrato_id
    )

    contrato = _row(
        "contratos",
        "numero, objeto, contratista, nit, interventoria, logo_contratista",
        id=contrato_id,
    )
    if not contrato:
        raise HTTPException(404, "Contrato no encontrado")

    corte = _row("subcontratista_cortes", "*", id=corte_id)
    if not corte:
        raise HTTPException(404, "Corte no encontrado")

    mem_sub_id = corte.get("subcontratista_id")
    if mem_sub_id is None:
        raise HTTPException(400, "Corte sin subcontratista asociado (subcontratista_id nulo)")

    sub = _row(
        "subcontratistas",
        "razon_social, nit, nombre_contacto, objeto_contrato",
        id=mem_sub_id,
    ) or {}

    sel_mem = (
        "id, reporte_id, numero_registro, abs_inicio, abs_final, pk_id_id, pk_ids(pk_id), calzada, "
        "infraestructura, enlace_soporte, longitud, ancho, espesor, cantidad, cantidad_total, "
        "observacion, foto_url, foto_numero, grafico_url, grafico_numero, graficos_historial, "
        "item_numero, item_descripcion, unidad, capitulo, tramo, "
        "es_varilla, diametro_varilla, peso_kg_m"
    )
    try:
        q = (
            _sb.table("so_registros")
            .select(sel_mem)
            .eq("contrato_id", contrato_id)
            .eq("corte_id", corte_id)
        )
        q = _apply_filtro_sub_estado(q, solo_aprobados=solo_aprobados)
        if item_exacto:
            q = q.eq("item_numero", (item_numero or "").strip())
        else:
            q = q.ilike("item_numero", f"%{item_numero}%")
        registros = q.order("numero_registro").execute().data or []
    except Exception as e0:
        err = str(e0).lower()
        if "column" in err or "schema cache" in err or "enlace" in err or "infraestructura" in err or "grafico" in err or "capitulo" in err:
            _log.warning("so_registros select memoria ampliado falló; reintento base: %s", e0)
            q = (
                _sb.table("so_registros")
                .select(
                    "numero_registro, abs_inicio, abs_final, pk_id_id, pk_ids(pk_id), calzada, "
                    "longitud, ancho, espesor, cantidad, cantidad_total, observacion, foto_url, "
                    "foto_numero, grafico_url, grafico_numero, item_numero, item_descripcion, unidad, capitulo"
                )
                .eq("contrato_id", contrato_id)
                .eq("corte_id", corte_id)
            )
            q = _apply_filtro_sub_estado(q, solo_aprobados=solo_aprobados)
            if item_exacto:
                q = q.eq("item_numero", (item_numero or "").strip())
            else:
                q = q.ilike("item_numero", f"%{item_numero}%")
            try:
                registros = q.order("numero_registro").execute().data or []
            except Exception as e1:
                err1 = str(e1).lower()
                if "capitulo" in err1 or "grafico" in err1 or "column" in err1 or "schema cache" in err1:
                    _log.warning("so_registros select memoria mínimo: %s", e1)
                    q = (
                        _sb.table("so_registros")
                        .select(
                            "numero_registro, abs_inicio, abs_final, pk_id_id, pk_ids(pk_id), calzada, "
                            "longitud, ancho, espesor, cantidad, cantidad_total, observacion, foto_url, "
                            "foto_numero, item_numero, item_descripcion, unidad"
                        )
                        .eq("contrato_id", contrato_id)
                        .eq("corte_id", corte_id)
                    )
                    q = _apply_filtro_sub_estado(q, solo_aprobados=solo_aprobados)
                    if item_exacto:
                        q = q.eq("item_numero", (item_numero or "").strip())
                    else:
                        q = q.ilike("item_numero", f"%{item_numero}%")
                    registros = q.order("numero_registro").execute().data or []
                else:
                    raise
        else:
            raise

    if not registros:
        if solo_aprobados:
            raise HTTPException(404, "No hay registros aprobados para este ítem en el corte")
        raise HTTPException(404, "No hay registros para este ítem en el corte")

    # Enlace de memorias = biblioteca del reporte (so_reportes), no del registro.
    registros = overlay_enlace_soporte_desde_reporte(_sb, registros)

    for r in registros:
        if isinstance(r, dict) and r.get("contrato_id") in (None, ""):
            r["contrato_id"] = int(contrato_id)
    registros = _aplicar_ficha_items(int(contrato_id), registros, aplicar_vu=False)
    item_info = _item_info_desde_registros(registros, item_numero)

    usuario_nombre = f"{current_user.get('nombre','')} {current_user.get('apellidos','')}".strip() or "—"
    usuario_cargo = current_user.get("cargo_nombre", "—") or "—"

    return {
        "contrato": contrato,
        "sub": sub,
        "corte": corte,
        "item_info": item_info,
        "registros": registros,
        "usuario_nombre": usuario_nombre,
        "usuario_cargo": usuario_cargo,
        "sin_validacion": bool(sin_validacion),
        "solo_aprobados": bool(solo_aprobados),
    }


def _list_item_numeros_memoria_corte(
    contrato_id: int,
    corte_id: int,
    *,
    solo_aprobados: bool = True,
) -> List[str]:
    """Ítems distintos con al menos un registro del corte (por defecto solo aprobados).

    Orden: capítulo (número inicial) ascendente, luego código de ítem (orden natural), alineado a CC-SUB-001.
    """
    try:
        q = (
            _sb.table("so_registros")
            .select("item_numero, capitulo")
            .eq("contrato_id", contrato_id)
            .eq("corte_id", corte_id)
        )
        q = _apply_filtro_sub_estado(q, solo_aprobados=solo_aprobados)
        rows = q.order("numero_registro").execute().data or []
    except Exception as e0:
        err = str(e0).lower()
        if "capitulo" in err or "column" in err or "schema cache" in err:
            _log.warning("so_registros sin columna capitulo (memoria ítems); reintento sin ella: %s", e0)
            q = (
                _sb.table("so_registros")
                .select("item_numero")
                .eq("contrato_id", contrato_id)
                .eq("corte_id", corte_id)
            )
            q = _apply_filtro_sub_estado(q, solo_aprobados=solo_aprobados)
            rows = q.order("numero_registro").execute().data or []
        else:
            raise
    seen: set[str] = set()
    out: List[str] = []
    caps: Dict[str, str] = {}
    for r in rows:
        k = (r.get("item_numero") or "").strip()
        if k and k not in seen:
            seen.add(k)
            out.append(k)
        if k:
            cap = str(r.get("capitulo") or "").strip()
            if k not in caps:
                caps[k] = cap
            elif cap and not caps[k]:
                caps[k] = cap
    return _sort_identificadores_item_asc(out, caps if caps else None)


# ── CC-SUB-001 : Corte Subcontratista ─────────────────────────────────────────

def _respuesta_json_corte(
    contrato_id: int,
    corte_id: int,
    current_user: dict,
    *,
    solo_aprobados: bool = True,
    sin_validacion: bool = False,
) -> Dict[str, Any]:
    ctx = _contexto_corte_sub(
        contrato_id,
        corte_id,
        current_user,
        solo_aprobados=solo_aprobados,
        sin_validacion=sin_validacion,
    )
    return {"formato": "CC-SUB-001", **ctx}


def _respuesta_json_memoria(
    contrato_id: int,
    corte_id: int,
    item_numero: str,
    current_user: dict,
    *,
    solo_aprobados: bool = True,
    sin_validacion: bool = False,
) -> Dict[str, Any]:
    ctx = _contexto_memoria_item(
        contrato_id,
        corte_id,
        item_numero,
        current_user,
        solo_aprobados=solo_aprobados,
        sin_validacion=sin_validacion,
    )
    return {"formato": "CC-SUB-002", **ctx}


# Rutas JSON de vista previa: definidas en main.py (evita duplicar y asegura registro en la app).

@router.get("/test-sin-auth")
def test_sin_auth():
    return {"ok": True}


@router.get("/formatos-ccd")
def listar_formatos_ccd(current_user=Depends(_get_user)):
    """Biblioteca de formatos ClaraCore Documentación (CCD); convive con asignación futura por contrato."""
    _perm_informes_ccd(current_user, "ver")
    return [{"codigo": k, **v} for k, v in FORMATOS_CCD.items()]


@router.get("/{contrato_id}/ccd/biblioteca")
def ccd_biblioteca_contrato(contrato_id: int, current_user=Depends(_get_user)):
    """Formatos CCD con slots de firma y configuración guardada (Elaboró/Revisó) para este contrato."""
    _perm_informes_ccd_lectura(current_user, contrato_id=contrato_id)
    out: List[Dict[str, Any]] = []
    for codigo, meta in FORMATOS_CCD.items():
        cfg = _get_ccd_firma_config(contrato_id, codigo)
        out.append({"codigo": codigo, **meta, "config_firma": cfg})
    return out


@router.get("/{contrato_id}/ccd/firmantes-candidatos")
def ccd_firmantes_candidatos(contrato_id: int, current_user=Depends(_get_user)):
    """Usuarios del contrato con cargo — para asignar Elaboró y Revisó en la biblioteca CCD."""
    _perm_informes_ccd(current_user, "editar")
    return _list_firmantes_candidatos_contrato(contrato_id)


@router.get("/{contrato_id}/ccd/config-firma/{formato_codigo}")
def ccd_get_config_firma(contrato_id: int, formato_codigo: str, current_user=Depends(_get_user)):
    _perm_informes_ccd(current_user, "ver")
    if formato_codigo not in FORMATOS_CCD:
        raise HTTPException(status_code=404, detail="Código de formato CCD desconocido")
    return _get_ccd_firma_config(contrato_id, formato_codigo)


@router.put("/{contrato_id}/ccd/config-firma/{formato_codigo}")
def ccd_put_config_firma(
    contrato_id: int,
    formato_codigo: str,
    body: CcdFirmaConfigBody,
    current_user=Depends(_get_user),
):
    _perm_informes_ccd(current_user, "editar")
    if formato_codigo not in FORMATOS_CCD:
        raise HTTPException(status_code=404, detail="Código de formato CCD desconocido")
    _upsert_ccd_firma_config(contrato_id, formato_codigo, body)
    # Devuelve el config tal como quedó en BD (permite al frontend detectar fallos silenciosos)
    return _get_ccd_firma_config(contrato_id, formato_codigo)


def _corte_pertenece_contrato(contrato_id: int, corte_id: int) -> bool:
    c = _row("subcontratista_cortes", "id, subcontratista_id", id=corte_id)
    if not c:
        return False
    sid = c.get("subcontratista_id")
    if sid is None:
        return False
    s = _row("subcontratistas", "id, contrato_id", id=sid)
    return bool(s and int(s.get("contrato_id") or 0) == int(contrato_id))


_SLOT_FIRMA_ES = {"elaboro": "Elaboró", "reviso": "Revisó", "aprobo": "Aprobó"}


def _ccd_enviar_correo_confirmacion_firma(
    current_user: dict,
    contrato_id: int,
    formato_codigo: str,
    slot: str,
    *,
    corte_id: Optional[int] = None,
    contexto_ref: Optional[str] = None,
) -> None:
    """Correo al usuario que firmó (misma cuenta). SMTP opcional vía mail_smtp; fallos no bloquean."""
    email = (current_user.get("email") or "").strip()
    if not email:
        return
    slot_es = _SLOT_FIRMA_ES.get(slot, slot)
    num_contrato = ""
    try:
        cr = _row("contratos", "numero", id=contrato_id)
        num_contrato = str((cr or {}).get("numero") or "").strip() or f"id {contrato_id}"
    except Exception:
        num_contrato = f"id {contrato_id}"
    ref_doc = ""
    if contexto_ref:
        ref_doc = str(contexto_ref).strip()
    elif corte_id is not None:
        try:
            cor = _row("subcontratista_cortes", "consecutivo", id=corte_id)
            ref_doc = f"Corte No. {str((cor or {}).get('consecutivo') or '').strip() or '—'}"
        except Exception:
            ref_doc = "Corte No. —"
    ahora = datetime.now(ZoneInfo("America/Bogota")).strftime("%d/%m/%Y %H:%M %Z")
    ref_line = (f"{ref_doc}\n" if ref_doc else "")
    body = (
        f"ClaraCore — Confirmación de firma registrada\n\n"
        f"Se registró tu firma digital en el documento CCD asociado a tu cuenta.\n\n"
        f"Rol en el PDF: {slot_es}\n"
        f"Formato: {formato_codigo}\n"
        f"Contrato: {num_contrato}\n"
        f"{ref_line}"
        f"Fecha y hora (registro): {ahora}\n\n"
        f"Si no fuiste tú quien firmó, cambia tu contraseña y avisa al administrador del contrato.\n"
    )
    subj = f"ClaraCore: firma registrada ({slot_es} · {formato_codigo})"
    r = try_send_text_email(email, subj, body)
    if r is None:
        _log.debug("CCD firma: correo no enviado (SMTP no configurado)")
    elif r is False:
        _log.warning("CCD firma: no se pudo enviar correo de confirmación a %s", email)


# ── Snapshot inmutable de firmantes por documento ─────────────────────────────

def _snapshot_key_corte(contrato_id: int, formato_codigo: str, corte_id: int) -> Optional[Dict[str, Any]]:
    """Lee el snapshot guardado para un corte, o None si no existe."""
    try:
        rows = (
            _sb.table("ccd_documento_firma_snapshot")
            .select("*")
            .eq("contrato_id", contrato_id)
            .eq("formato_codigo", formato_codigo)
            .eq("corte_id", corte_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        return rows[0] if rows else None
    except Exception as e:
        _log.debug("ccd_documento_firma_snapshot (corte) get: %s", e)
        return None


def _snapshot_key_contexto(
    contrato_id: int, formato_codigo: str, contexto_tipo: str, contexto_id: int
) -> Optional[Dict[str, Any]]:
    """Lee el snapshot guardado para un documento de contexto (semana/acta_rpo), o None."""
    try:
        rows = (
            _sb.table("ccd_documento_firma_snapshot")
            .select("*")
            .eq("contrato_id", contrato_id)
            .eq("formato_codigo", formato_codigo)
            .eq("contexto_tipo", contexto_tipo)
            .eq("contexto_id", contexto_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        return rows[0] if rows else None
    except Exception as e:
        _log.debug("ccd_documento_firma_snapshot (contexto) get: %s", e)
        return None


def _snapshot_to_firma_cfg(snap: Dict[str, Any]) -> Dict[str, Any]:
    """Convierte un snapshot de tabla en el mismo formato que _get_ccd_firma_config."""
    return {
        "elaboro_nombre":      str(snap.get("elaboro_nombre") or "").strip(),
        "elaboro_cargo":       str(snap.get("elaboro_cargo") or "").strip(),
        "elaboro_usuario_id":  _opt_usuario_id(snap.get("elaboro_usuario_id")),
        "elaboro2_nombre":     str(snap.get("elaboro2_nombre") or "").strip(),
        "elaboro2_cargo":      str(snap.get("elaboro2_cargo") or "").strip(),
        "elaboro2_usuario_id": _opt_usuario_id(snap.get("elaboro2_usuario_id")),
        "reviso_nombre":       str(snap.get("reviso_nombre") or "").strip(),
        "reviso_cargo":        str(snap.get("reviso_cargo") or "").strip(),
        "reviso_usuario_id":   _opt_usuario_id(snap.get("reviso_usuario_id")),
        "reviso2_nombre":      str(snap.get("reviso2_nombre") or "").strip(),
        "reviso2_cargo":       str(snap.get("reviso2_cargo") or "").strip(),
        "reviso2_usuario_id":  _opt_usuario_id(snap.get("reviso2_usuario_id")),
        "aprobo_nombre":       str(snap.get("aprobo_nombre") or "").strip(),
        "aprobo_cargo":        str(snap.get("aprobo_cargo") or "").strip(),
        "aprobo_usuario_id":   _opt_usuario_id(snap.get("aprobo_usuario_id")),
    }


def _fetch_registros_integridad_corte(
    contrato_id: int,
    corte_id: int,
    *,
    solo_aprobados: bool = True,
) -> List[Dict[str, Any]]:
    """Registros base que alimentan CC-SUB-001/002 (por defecto sub_estado Aprobado)."""
    sel = (
        "id, item_numero, item_descripcion, unidad, capitulo, cantidad_total, "
        "vlr_unitario_subcontratista, sub_estado, foto_url, foto_numero, "
        "grafico_url, grafico_numero, abs_inicio, abs_final"
    )
    try:
        q = (
            _sb.table("so_registros")
            .select(sel)
            .eq("contrato_id", contrato_id)
            .eq("corte_id", corte_id)
        )
        q = _apply_filtro_sub_estado(q, solo_aprobados=solo_aprobados)
        return q.execute().data or []
    except Exception as e:
        _log.warning("integridad corte: %s", e)
        return []


def _fetch_registros_integridad_contexto(
    contrato_id: int, contexto_tipo: str, contexto_id: int
) -> List[Dict[str, Any]]:
    """Registros que alimentan CC-SEM / CC-MES / gerencia (nivel máx. aprobado)."""
    if contexto_tipo == "semana":
        return fetch_registros_conciliacion(_sb, contrato_id, semana_id=contexto_id)
    if contexto_tipo == "acta_rpo":
        return fetch_registros_conciliacion(_sb, contrato_id, acta_rpo_id=contexto_id)
    return []


def _payload_contenido_documento(
    contrato_id: int,
    formato_codigo: str,
    *,
    corte_id: Optional[int] = None,
    contexto_tipo: Optional[str] = None,
    contexto_id: Optional[int] = None,
) -> Optional[Dict[str, Any]]:
    """
    Payload canónico del contenido fuente del informe (misma base que el PDF).
    CC-SUB-001 / CC-SEM-001 / CC-MES-001 / CC-GER: ítems agregados.
    Memorias (*-002) y FO-EO-04: filas de registro (+ medios / imágenes).
    """
    fmt = (formato_codigo or "").strip()
    try:
        if corte_id is not None:
            regs = _fetch_registros_integridad_corte(contrato_id, int(corte_id))
            if fmt == CODIGO_FORMATO_CCD_CC_SUB_002:
                return payload_desde_registros(
                    formato_codigo=fmt,
                    contexto_tipo="corte",
                    contexto_id=int(corte_id),
                    registros=regs,
                )
            items, total = aggregate_items_conciliacion(
                [
                    {
                        **r,
                        "vlr_unitario": r.get("vlr_unitario_subcontratista"),
                        "bloqueado": False,
                    }
                    for r in regs
                ],
                contrato_id,
                vu="identidad",
            )
            # CC-SUB agrega con vlr_unitario_sub en _contexto_corte_sub; alinear claves.
            for it in items:
                if it.get("vlr_unitario") is not None and it.get("vlr_unitario_sub") is None:
                    it["vlr_unitario_sub"] = it.get("vlr_unitario")
            return payload_desde_items_agregados(
                formato_codigo=fmt,
                contexto_tipo="corte",
                contexto_id=int(corte_id),
                items=items,
                total_costo=total,
            )

        if contexto_tipo and contexto_id is not None:
            cid = int(contexto_id)
            if fmt == CODIGO_FORMATO_IDU_FO_EO_04_V2 and contexto_tipo == "acta_rpo":
                items = _fetch_items_n3_acta(cid, contrato_id)
                imgs = _fo_eo_04_list_imagenes_acta(contrato_id, cid)
                return payload_desde_items_agregados(
                    formato_codigo=fmt,
                    contexto_tipo=contexto_tipo,
                    contexto_id=cid,
                    items=items,
                    total_costo=sum(float(it.get("cantidad") or 0) for it in items),
                    extra={
                        "imagenes": sorted(
                            [
                                {
                                    "item_numero": (im.get("item_numero") or ""),
                                    "foto_url": (im.get("foto_url") or ""),
                                    "foto_numero": str(im.get("foto_numero") or ""),
                                    "grafico_url": (im.get("grafico_url") or ""),
                                    "grafico_numero": str(im.get("grafico_numero") or ""),
                                }
                                for im in imgs
                            ],
                            key=lambda x: (
                                x["item_numero"],
                                x["foto_numero"],
                                x["grafico_numero"],
                            ),
                        )
                    },
                )
            regs = _fetch_registros_integridad_contexto(contrato_id, contexto_tipo, cid)
            if fmt in (CODIGO_FORMATO_CCD_CC_SEM_002, CODIGO_FORMATO_CCD_CC_MES_002):
                # Memorias: ampliar con campos de medio si el select base no los trae.
                return payload_desde_registros(
                    formato_codigo=fmt,
                    contexto_tipo=contexto_tipo,
                    contexto_id=cid,
                    registros=regs,
                )
            items, total = aggregate_items_conciliacion(regs, contrato_id)
            return payload_desde_items_agregados(
                formato_codigo=fmt,
                contexto_tipo=contexto_tipo,
                contexto_id=cid,
                items=items,
                total_costo=total,
            )
    except Exception as e:
        _log.warning("payload_contenido_documento: %s", e)
        return None
    return None


def _calcular_contenido_hash_documento(
    contrato_id: int,
    formato_codigo: str,
    *,
    corte_id: Optional[int] = None,
    contexto_tipo: Optional[str] = None,
    contexto_id: Optional[int] = None,
) -> Optional[str]:
    payload = _payload_contenido_documento(
        contrato_id,
        formato_codigo,
        corte_id=corte_id,
        contexto_tipo=contexto_tipo,
        contexto_id=contexto_id,
    )
    if not payload:
        return None
    return hash_canonico(payload)


def _contenido_hash_guardado(
    contrato_id: int,
    formato_codigo: str,
    *,
    corte_id: Optional[int] = None,
    contexto_tipo: Optional[str] = None,
    contexto_id: Optional[int] = None,
) -> Optional[str]:
    snap: Optional[Dict[str, Any]] = None
    if corte_id is not None:
        snap = _snapshot_key_corte(contrato_id, formato_codigo, int(corte_id))
    elif contexto_tipo and contexto_id is not None:
        snap = _snapshot_key_contexto(
            contrato_id, formato_codigo, contexto_tipo, int(contexto_id)
        )
    if not snap:
        return None
    h = (snap.get("contenido_hash") or "").strip()
    return h or None


def _firma_contenido_modificado(
    contrato_id: int,
    formato_codigo: str,
    *,
    corte_id: Optional[int] = None,
    contexto_tipo: Optional[str] = None,
    contexto_id: Optional[int] = None,
) -> bool:
    """
    True si hay hash guardado al firmar y el contenido fuente actual difiere.
    Sin hash (firmas legacy) → False (no invalidar visualmente).
    """
    guardado = _contenido_hash_guardado(
        contrato_id,
        formato_codigo,
        corte_id=corte_id,
        contexto_tipo=contexto_tipo,
        contexto_id=contexto_id,
    )
    if not guardado:
        return False
    actual = _calcular_contenido_hash_documento(
        contrato_id,
        formato_codigo,
        corte_id=corte_id,
        contexto_tipo=contexto_tipo,
        contexto_id=contexto_id,
    )
    if not actual:
        return False
    return actual != guardado


def _guardar_snapshot_si_no_existe(
    contrato_id: int,
    formato_codigo: str,
    fc: Dict[str, Any],
    *,
    corte_id: Optional[int] = None,
    contexto_tipo: Optional[str] = None,
    contexto_id: Optional[int] = None,
    contenido_hash: Optional[str] = None,
) -> None:
    """
    Guarda un snapshot del config de firmantes (+ hash de contenido) la primera vez
    que se firma un documento. Si ya existe un snapshot, no hace nada (inmutabilidad
    de firmantes). Para refrescar el hash tras re-firmar, usar
    ``_actualizar_contenido_hash_snapshot``.
    Silencia cualquier error para no bloquear el flujo principal.
    """
    try:
        # Verificar si ya existe
        if corte_id is not None:
            if _snapshot_key_corte(contrato_id, formato_codigo, corte_id):
                return  # ya hay snapshot → no sobreescribir
            row = {"corte_id": corte_id}
        elif contexto_tipo and contexto_id is not None:
            if _snapshot_key_contexto(contrato_id, formato_codigo, contexto_tipo, contexto_id):
                return  # ya hay snapshot → no sobreescribir
            row = {"contexto_tipo": contexto_tipo, "contexto_id": contexto_id}
        else:
            return

        row.update({
            "contrato_id":         contrato_id,
            "formato_codigo":      formato_codigo,
            "elaboro_nombre":      fc.get("elaboro_nombre") or None,
            "elaboro_cargo":       fc.get("elaboro_cargo") or None,
            "elaboro_usuario_id":  fc.get("elaboro_usuario_id") or None,
            "elaboro2_nombre":     fc.get("elaboro2_nombre") or None,
            "elaboro2_cargo":      fc.get("elaboro2_cargo") or None,
            "elaboro2_usuario_id": fc.get("elaboro2_usuario_id") or None,
            "reviso_nombre":       fc.get("reviso_nombre") or None,
            "reviso_cargo":        fc.get("reviso_cargo") or None,
            "reviso_usuario_id":   fc.get("reviso_usuario_id") or None,
            "reviso2_nombre":      fc.get("reviso2_nombre") or None,
            "reviso2_cargo":       fc.get("reviso2_cargo") or None,
            "reviso2_usuario_id":  fc.get("reviso2_usuario_id") or None,
            "aprobo_nombre":       fc.get("aprobo_nombre") or None,
            "aprobo_cargo":        fc.get("aprobo_cargo") or None,
            "aprobo_usuario_id":   fc.get("aprobo_usuario_id") or None,
        })
        if contenido_hash:
            row["contenido_hash"] = contenido_hash
        _sb.table("ccd_documento_firma_snapshot").insert(row).execute()
        _log.info(
            "ccd_documento_firma_snapshot: snapshot guardado — formato=%s contrato=%s %s hash=%s",
            formato_codigo, contrato_id,
            f"corte={corte_id}" if corte_id else f"{contexto_tipo}={contexto_id}",
            "si" if contenido_hash else "no",
        )
    except Exception as e:
        _log.warning("ccd_documento_firma_snapshot: no se pudo guardar snapshot: %s", e)


def _actualizar_contenido_hash_snapshot(
    contrato_id: int,
    formato_codigo: str,
    contenido_hash: str,
    *,
    corte_id: Optional[int] = None,
    contexto_tipo: Optional[str] = None,
    contexto_id: Optional[int] = None,
) -> None:
    """Actualiza solo ``contenido_hash`` del snapshot (re-firma tras invalidación).

    No toca firmantes (siguen inmutables). Si no hay snapshot, no hace nada:
    el llamador debe haber intentado insertar antes con ``_guardar_snapshot_si_no_existe``.
    """
    h = (contenido_hash or "").strip()
    if not h:
        return
    try:
        q = (
            _sb.table("ccd_documento_firma_snapshot")
            .update({"contenido_hash": h})
            .eq("contrato_id", int(contrato_id))
            .eq("formato_codigo", str(formato_codigo))
        )
        if corte_id is not None:
            q = q.eq("corte_id", int(corte_id))
        elif contexto_tipo and contexto_id is not None:
            q = q.eq("contexto_tipo", str(contexto_tipo)).eq("contexto_id", int(contexto_id))
        else:
            return
        q.execute()
        _log.info(
            "ccd_documento_firma_snapshot: contenido_hash actualizado — formato=%s contrato=%s %s",
            formato_codigo,
            contrato_id,
            f"corte={corte_id}" if corte_id is not None else f"{contexto_tipo}={contexto_id}",
        )
    except Exception as e:
        _log.warning("ccd_documento_firma_snapshot: no se pudo actualizar hash: %s", e)


def _asegurar_snapshot_con_hash_actual(
    contrato_id: int,
    formato_codigo: str,
    fc: Dict[str, Any],
    *,
    corte_id: Optional[int] = None,
    contexto_tipo: Optional[str] = None,
    contexto_id: Optional[int] = None,
    contenido_hash: Optional[str] = None,
) -> None:
    """Inserta snapshot en la 1.ª firma; en re-firma solo refresca el hash vigente."""
    _guardar_snapshot_si_no_existe(
        contrato_id,
        formato_codigo,
        fc,
        corte_id=corte_id,
        contexto_tipo=contexto_tipo,
        contexto_id=contexto_id,
        contenido_hash=contenido_hash,
    )
    if contenido_hash:
        _actualizar_contenido_hash_snapshot(
            contrato_id,
            formato_codigo,
            contenido_hash,
            corte_id=corte_id,
            contexto_tipo=contexto_tipo,
            contexto_id=contexto_id,
        )


_FIRMA_SLOTS_CFG = ("elaboro", "elaboro2", "reviso", "reviso2", "aprobo")


def _ccd_slot_tiene_firma_vigente(
    contrato_id: int,
    formato_codigo: str,
    slot: str,
    *,
    corte_id: Optional[int] = None,
    contexto_tipo: Optional[str] = None,
    contexto_id: Optional[int] = None,
) -> bool:
    """True si el slot tiene imagen registrada y el contenido no invalidó las firmas."""
    reg: Optional[Dict[str, Any]] = None
    if corte_id is not None:
        reg = _ccd_firma_registro_get(corte_id, formato_codigo, slot)
    elif contexto_tipo and contexto_id is not None:
        reg = _ccd_firma_registro_contexto_get(
            contrato_id, contexto_tipo, contexto_id, formato_codigo, slot
        )
    if not reg or not reg.get("firma_imagen_url"):
        return False
    if _firma_contenido_modificado(
        contrato_id,
        formato_codigo,
        corte_id=corte_id,
        contexto_tipo=contexto_tipo,
        contexto_id=contexto_id,
    ):
        return False
    return True


def _fusionar_firma_cfg_asignacion_vigente(
    cfg_snap: Dict[str, Any],
    cfg_lib: Dict[str, Any],
    *,
    contrato_id: int,
    formato_codigo: str,
    corte_id: Optional[int] = None,
    contexto_tipo: Optional[str] = None,
    contexto_id: Optional[int] = None,
) -> Dict[str, Any]:
    """
    Snapshot + Biblioteca:
    - Slot con firma vigente → conserva nombre/cargo/usuario del snapshot (quien firmó
      se muestra con marca; el snapshot fija el rol sellado).
    - Slot pendiente o invalidado → nombre/cargo/usuario de la Biblioteca CCD vigente.
    """
    out = dict(cfg_snap or {})
    lib = cfg_lib or {}
    out["estilo_pdf"] = lib.get("estilo_pdf", {})
    for slot in _FIRMA_SLOTS_CFG:
        if _ccd_slot_tiene_firma_vigente(
            contrato_id,
            formato_codigo,
            slot,
            corte_id=corte_id,
            contexto_tipo=contexto_tipo,
            contexto_id=contexto_id,
        ):
            continue
        for suf in ("nombre", "cargo", "usuario_id"):
            key = f"{slot}_{suf}"
            if suf == "usuario_id":
                out[key] = _opt_usuario_id(lib.get(key))
            else:
                out[key] = str(lib.get(key) or "").strip()
    return out


def _get_firma_cfg_para_documento(
    contrato_id: int,
    formato_codigo: str,
    *,
    corte_id: Optional[int] = None,
    contexto_tipo: Optional[str] = None,
    contexto_id: Optional[int] = None,
) -> Dict[str, Any]:
    """
    Configuración de firmantes para un documento:
    - Sin snapshot → Biblioteca CCD vigente.
    - Con snapshot → firmas vigentes conservan el snapshot; roles pendientes o
      invalidados toman la asignación vigente de la Biblioteca CCD.
    Así un cambio de firmante en Biblioteca se ve en la siguiente generación del PDF
    en los roles aún abiertos, sin reutilizar nombres viejos del snapshot.

    FO-IDU-EO-04-V2: siempre biblioteca (sin snapshot por acta).
    """
    if formato_codigo == CODIGO_FORMATO_IDU_FO_EO_04_V2:
        return _get_ccd_firma_config(contrato_id, formato_codigo)
    snap: Optional[Dict[str, Any]] = None
    if corte_id is not None:
        snap = _snapshot_key_corte(contrato_id, formato_codigo, corte_id)
    elif contexto_tipo and contexto_id is not None:
        snap = _snapshot_key_contexto(contrato_id, formato_codigo, contexto_tipo, contexto_id)

    cfg_lib = _get_ccd_firma_config(contrato_id, formato_codigo)
    if snap:
        cfg_snap = _snapshot_to_firma_cfg(snap)
        return _fusionar_firma_cfg_asignacion_vigente(
            cfg_snap,
            cfg_lib,
            contrato_id=contrato_id,
            formato_codigo=formato_codigo,
            corte_id=corte_id,
            contexto_tipo=contexto_tipo,
            contexto_id=contexto_id,
        )

    return cfg_lib


@router.post("/{contrato_id}/ccd/corte/{corte_id}/registrar-firma/{formato_codigo}")
def ccd_registrar_firma_corte(
    contrato_id: int,
    corte_id: int,
    formato_codigo: str,
    current_user: dict = Depends(_get_user),
):
    """Guarda la URL de firma del perfil en el/los roles que la Biblioteca CCD asigna a este usuario.

    Un solo acto: todos los roles asignados pendientes (o invalidados por modificación).
    Al re-firmar, actualiza ``contenido_hash`` del snapshot para que el PDF deje de
    mostrar «Firma invalidada por modificación posterior».
    """
    _perm_registrar_firma_formato(current_user, formato_codigo, contrato_id=contrato_id)
    if formato_codigo not in FORMATOS_CCD:
        raise HTTPException(status_code=404, detail="Código de formato CCD desconocido")
    uid = _uid_session(current_user)
    if not uid:
        raise HTTPException(status_code=401, detail="Sesión requerida")
    if not _corte_pertenece_contrato(contrato_id, corte_id):
        raise HTTPException(status_code=404, detail="Corte no encontrado en este contrato")
    fc = _get_ccd_firma_config(contrato_id, formato_codigo)
    contenido_modificado = _firma_contenido_modificado(
        contrato_id, formato_codigo, corte_id=corte_id
    )
    if _firma_sigue_asignacion_biblioteca(formato_codigo):
        ocupados = _slots_firma_ocupados_corte(corte_id, formato_codigo)
        slots = _resolver_slots_registrar_firma(
            formato_codigo,
            fc,
            uid,
            current_user,
            ocupados,
            contenido_modificado=contenido_modificado,
        )
    else:
        slot_one = _slot_firma_usuario_en_config(fc, uid, current_user)
        if not slot_one:
            raise HTTPException(
                status_code=400,
                detail=_detalle_usuario_no_asignado_firma(formato_codigo),
            )
        slots = [slot_one]
    slots = [
        s
        for s in slots
        if not (
            formato_codigo in (CODIGO_FORMATO_CCD_CC_SUB_001, CODIGO_FORMATO_CCD_CC_SUB_002)
            and s == "aprobo"
        )
    ]
    if not slots:
        raise HTTPException(
            status_code=400,
            detail="En CC-SUB el Aprobó corresponde al subcontratista en el PDF; aquí solo se registra firma para Elaboró o Revisó.",
        )
    url = _firma_imagen_url_usuario(uid)
    if not url:
        raise HTTPException(status_code=400, detail="Configura la imagen de firma en tu perfil antes de registrar.")
    ahora = datetime.now(pytz.UTC).isoformat()
    try:
        for slot in slots:
            row_ins = {
                "contrato_id": contrato_id,
                "corte_id": corte_id,
                "formato_codigo": formato_codigo,
                "slot": slot,
                "usuario_id": uid,
                "firma_imagen_url": url,
                "created_at": ahora,
            }
            _sb.table("ccd_corte_firma_registro").upsert(
                row_ins, on_conflict="corte_id,formato_codigo,slot"
            ).execute()
    except Exception as e:
        _log.exception("ccd_corte_firma_registro upsert")
        raise HTTPException(
            status_code=503,
            detail=(
                "No se pudo registrar la firma. Si la tabla no existe, ejecuta en Supabase el archivo "
                "backend/sql/ccd_corte_firma_registro.sql. "
                f"Detalle: {e!s}"
            ),
        ) from e
    # Snapshot de firmantes (1.ª vez) + hash vigente (también en re-firma tras invalidación).
    chash = _calcular_contenido_hash_documento(
        contrato_id, formato_codigo, corte_id=corte_id
    )
    _asegurar_snapshot_con_hash_actual(
        contrato_id, formato_codigo, fc, corte_id=corte_id, contenido_hash=chash
    )
    slot_principal = slots[0]
    _ccd_enviar_correo_confirmacion_firma(
        current_user, contrato_id, formato_codigo, slot_principal, corte_id=corte_id
    )
    return {
        "ok": True,
        "slot": slot_principal,
        "slots": slots,
        "corte_id": corte_id,
        "formato_codigo": formato_codigo,
        "contenido_revalidado": bool(contenido_modificado),
    }


@router.get("/{contrato_id}/ccd/corte/{corte_id}/firmas-registradas/{formato_codigo}")
def ccd_firmas_registradas_corte(
    contrato_id: int,
    corte_id: int,
    formato_codigo: str,
    current_user: dict = Depends(_get_user),
):
    """Quién ya registró firma en este corte (Elaboró / Revisó)."""
    _perm_informes_ccd_lectura(current_user, contrato_id=contrato_id)
    if formato_codigo not in FORMATOS_CCD:
        raise HTTPException(status_code=404, detail="Código de formato CCD desconocido")
    if not _corte_pertenece_contrato(contrato_id, corte_id):
        raise HTTPException(status_code=404, detail="Corte no encontrado en este contrato")
    try:
        rows = (
            _sb.table("ccd_corte_firma_registro")
            .select("slot, usuario_id, firma_imagen_url, created_at")
            .eq("corte_id", corte_id)
            .eq("formato_codigo", formato_codigo)
            .execute()
            .data
            or []
        )
    except Exception as e:
        _log.debug("firmas registradas: %s", e)
        return {
            "elaboro": None,
            "reviso": None,
            "tabla_disponible": False,
            "contenido_modificado": False,
        }
    out_e = None
    out_r = None
    for r in rows:
        sl = (r.get("slot") or "").strip()
        item = {
            "usuario_id": r.get("usuario_id"),
            "created_at": r.get("created_at"),
            "registrada": True,
        }
        if sl == "elaboro":
            out_e = item
        elif sl == "reviso":
            out_r = item
    modificado = _firma_contenido_modificado(
        contrato_id, formato_codigo, corte_id=corte_id
    )
    return {
        "elaboro": out_e,
        "reviso": out_r,
        "tabla_disponible": True,
        "contenido_modificado": bool(modificado),
    }


def _semana_pertenece_contrato(contrato_id: int, semana_id: int) -> bool:
    r = _row("so_semanas", "id, contrato_id", id=semana_id)
    return bool(r and int(r.get("contrato_id") or 0) == int(contrato_id))


def _acta_pertenece_contrato(contrato_id: int, acta_id: int) -> bool:
    r = _row("actas", "id, contrato_id", id=acta_id)
    return bool(r and int(r.get("contrato_id") or 0) == int(contrato_id))


def _nivel_aprobacion_mes_query(
    contrato_id: int,
    nivel_aprobacion: Optional[int],
) -> Optional[int]:
    """
    Query opcional ``nivel_aprobacion`` para Preacta mensual (CC-MES-001/002).

    None → último nivel activo del contrato (comportamiento histórico).
    Entero → debe ser un nivel activo; 422 si no pertenece al contrato.
    """
    if nivel_aprobacion is None:
        return None
    try:
        n = int(nivel_aprobacion)
    except (TypeError, ValueError) as e:
        raise HTTPException(422, "nivel_aprobacion debe ser un entero entre 1 y 6") from e
    try:
        matriz_params_contrato(_sb, int(contrato_id), nivel_aprobacion=n)
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    return n


_NIVEL_APROBACION_MES_Q = Query(
    None,
    ge=1,
    le=6,
    description=(
        "Nivel de validación activo del contrato con el que filtrar cantidades Aprobadas "
        "(cascada hasta ese nivel). Por defecto: último nivel activo."
    ),
)

def _resolver_acta_id_en_contrato(contrato_id: int, acta_ref: Optional[int]) -> Optional[int]:
    """Resuelve una referencia de acta al id real dentro del contrato.

    Acepta: id, numero_rpo o consecutivo. Devuelve id o None si no coincide.
    """
    if acta_ref is None:
        return None
    sref = str(acta_ref).strip()
    if not sref:
        return None
    # 1) Intentar como id directo
    try:
        aid = int(sref)
    except (TypeError, ValueError):
        aid = None
    if aid is not None:
        r = _row("actas", "id, contrato_id", id=aid)
        if r and int(r.get("contrato_id") or 0) == int(contrato_id):
            return int(r.get("id"))
    # 2) Intentar como numero_rpo (texto visible)
    try:
        rows = (
            _sb.table("actas")
            .select("id")
            .eq("contrato_id", int(contrato_id))
            .eq("numero_rpo", sref)
            .order("id", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows and rows[0].get("id") is not None:
            return int(rows[0]["id"])
    except Exception:
        pass
    # 3) Intentar como consecutivo (numérico)
    if aid is not None:
        try:
            rows = (
                _sb.table("actas")
                .select("id")
                .eq("contrato_id", int(contrato_id))
                .eq("consecutivo", aid)
                .order("id", desc=True)
                .limit(1)
                .execute()
                .data
                or []
            )
            if rows and rows[0].get("id") is not None:
                return int(rows[0]["id"])
        except Exception:
            pass
    return None


_NIVEL_ESTADO_COLS = {f"nivel{n}_estado" for n in range(1, 7)}


def _distinct_semana_ids_nivel_max_rpc(contrato_id: int) -> Optional[set[int]]:
    """Una sola llamada Postgres (distinct) usando el NIVEL MÁXIMO configurado del contrato.
    Requiere backend/sql/ccd_distinct_semanas_nivel_max_rpc.sql (multinivel)."""
    try:
        res = _sb.rpc(
            "ccd_distinct_semanas_nivel_max_aprobado",
            {"p_contrato_id": int(contrato_id)},
        ).execute()
        raw = getattr(res, "data", None)
        if raw is None:
            return set()
        out: set[int] = set()
        if isinstance(raw, list):
            for x in raw:
                if x is None:
                    continue
                try:
                    out.add(int(x))
                except (TypeError, ValueError):
                    continue
            return out
    except Exception as e:
        _log.info("ccd_distinct_semanas_nivel_max_aprobado RPC: %s", e)
    return None


def _distinct_semana_ids_nivel_max_fallback_paginado(
    contrato_id: int, campo_nivel_max: str, *, max_pages: int = 60
) -> set[int]:
    """Reserva si no existe la RPC: pagina so_registros filtrando por el nivel máximo del
    contrato (lento; acotado en páginas). max_pages alto para cubrir contratos grandes."""
    campo = campo_nivel_max if campo_nivel_max in _NIVEL_ESTADO_COLS else "nivel3_estado"
    out: set[int] = set()
    chunk = 1000
    start = 0
    pages = 0
    while pages < max_pages:
        try:
            page = (
                _sb.table("so_registros")
                .select("semana_id")
                .eq("contrato_id", contrato_id)
                .eq(campo, "Aprobado")
                .not_.is_("semana_id", "null")
                .range(start, start + chunk - 1)
                .execute()
                .data
                or []
            )
        except Exception as e:
            _log.warning("ccd semanas: paginación registros %s: %s", campo, e)
            break
        if not page:
            break
        for r in page:
            sid = r.get("semana_id")
            if sid is None:
                continue
            try:
                out.add(int(sid))
            except (TypeError, ValueError):
                continue
        pages += 1
        if len(page) < chunk:
            break
        start += chunk
    if pages >= max_pages:
        _log.warning(
            "ccd semanas: límite de paginación (%s páginas, campo=%s); despliega la RPC "
            "ccd_distinct_semanas_nivel_max_aprobado en Supabase.",
            max_pages,
            campo,
        )
    return out


def _distinct_semana_ids_nivel_max_aprobado(contrato_id: int) -> set[int]:
    """IDs de so_semanas con al menos un registro en el NIVEL MÁXIMO del contrato «Aprobado».

    El sello de interventoría no siempre es nivel 3: depende de niveles_activos del contrato
    (multinivel). Por eso se resuelve el campo con matriz_params_contrato.
    """
    campo_mx, _niveles_mx = matriz_params_contrato(_sb, int(contrato_id))
    s = _distinct_semana_ids_nivel_max_rpc(contrato_id)
    if s is not None:
        return s
    return _distinct_semana_ids_nivel_max_fallback_paginado(contrato_id, campo_mx)


def _fetch_semanas_rows_por_ids(contrato_id: int, sem_ids: List[int]) -> List[Dict[str, Any]]:
    """PostgREST limita el tamaño del filtro `in`; partimos en lotes."""
    if not sem_ids:
        return []
    batch_size = 120
    rows: List[Dict[str, Any]] = []
    for i in range(0, len(sem_ids), batch_size):
        part = sem_ids[i : i + batch_size]
        try:
            chunk = (
                _sb.table("so_semanas")
                .select("id, numero_semana, fecha_inicio, fecha_fin, estado")
                .eq("contrato_id", contrato_id)
                .in_("id", part)
                .execute()
                .data
                or []
            )
            rows.extend(chunk)
        except Exception as e:
            _log.warning("ccd semanas: fetch so_semanas batch: %s", e)
    return rows


@router.get("/{contrato_id}/ccd/semanas")
def ccd_listar_semanas(contrato_id: int, current_user=Depends(_get_user)):
    _perm_informes_ccd_lectura(current_user, contrato_id=contrato_id)
    sem_ids = _distinct_semana_ids_nivel_max_aprobado(contrato_id)
    if not sem_ids:
        return []
    rows = _fetch_semanas_rows_por_ids(contrato_id, list(sem_ids))
    # Más reciente primero: fecha_fin descendente, luego número de semana descendente
    def _sort_key(r: Dict[str, Any]) -> tuple:
        ff = str(r.get("fecha_fin") or "")
        fi = str(r.get("fecha_inicio") or "")
        try:
            nsem = int(r.get("numero_semana") or 0)
        except (TypeError, ValueError):
            nsem = 0
        return (ff, fi, nsem)

    rows.sort(key=_sort_key, reverse=True)
    return rows


def _fo_eo_04_list_imagenes_acta(contrato_id: int, acta_id: int) -> List[Dict[str, Any]]:
    """
    Fotos/gráficos de ítems del acta con sellado interventoría (nivel máximo del contrato).
    Una entrada por ítem del PDF, no por cada línea suelta de so_registros.
    """
    items = _fetch_items_n3_acta(int(acta_id), int(contrato_id))
    out: List[Dict[str, Any]] = []
    seen_f: set = set()
    seen_g: set = set()
    for it in items:
        itn = (it.get("item_numero") or "").strip()
        cap = (it.get("capitulo") or "").strip()
        desc = (it.get("item_descripcion") or "").strip() or f"{itn} · {cap}".strip(" ·")
        fn = it.get("foto_numero")
        fu = (it.get("foto_url") or "").strip()
        if fn is not None and fu:
            try:
                n = int(fn)
                if n not in seen_f:
                    seen_f.add(n)
                    out.append({
                        "item_numero": itn,
                        "capitulo": cap,
                        "item_descripcion": desc,
                        "foto_url": fu,
                        "foto_numero": n,
                        "grafico_url": None,
                        "grafico_numero": None,
                    })
            except (TypeError, ValueError):
                pass
        gn = it.get("grafico_numero")
        gu = (it.get("grafico_url") or "").strip()
        if gn is not None and gu:
            try:
                n = int(gn)
                if n not in seen_g:
                    seen_g.add(n)
                    out.append({
                        "item_numero": itn,
                        "capitulo": cap,
                        "item_descripcion": desc,
                        "foto_url": None,
                        "foto_numero": None,
                        "grafico_url": gu,
                        "grafico_numero": n,
                    })
            except (TypeError, ValueError):
                pass
    _log.info(
        "fo_eo_04 list_imagenes_acta: acta=%s items_pdf=%s entradas_img=%s",
        acta_id,
        len(items),
        len(out),
    )
    return out


@router.get("/{contrato_id}/ccd/fo-eo-04/fotos-acta")
def ccd_fo_eo_04_fotos_acta(
    contrato_id: int,
    acta_id: int = Query(..., description="Id del acta RPO"),
    current_user=Depends(_get_user),
):
    """Fotos/gráficos de ítems sellados por interventoría (mismos que el PDF FO-EO-04)."""
    _perm_informes_ccd_lectura(current_user, contrato_id=contrato_id)
    acta_norm = _resolver_acta_id_en_contrato(contrato_id, acta_id)
    if not acta_norm:
        raise HTTPException(404, "Acta no encontrada en este contrato")
    return _fo_eo_04_list_imagenes_acta(int(contrato_id), int(acta_norm))


@router.get("/{contrato_id}/ccd/fo-eo-04/diagnostico")
def ccd_fo_eo_04_diagnostico(
    contrato_id: int,
    acta_id: int = Query(..., description="Id del acta RPO"),
    current_user=Depends(_get_user),
):
    """Diagnóstico: por qué el FO-EO-04 puede salir sin cantidades (misma regla que panel Actas)."""
    _perm_informes_ccd_lectura(current_user, contrato_id=contrato_id)
    acta_norm = _resolver_acta_id_en_contrato(contrato_id, acta_id)
    if not acta_norm:
        raise HTTPException(404, "Acta no encontrada en este contrato")
    matriz = matriz_params_contrato(_sb, int(contrato_id))
    campo_mx, niveles_act = matriz
    cascade = _fetch_cascade_interventoria_actas_rpo(
        _sb,
        int(contrato_id),
        [int(acta_norm)],
        campo_nivel_max=campo_mx,
        niveles_activos=niveles_act,
    )
    raw = _fo_eo_04_fetch_registros_acta(int(contrato_id), int(acta_norm))
    sellados = _fo_eo_04_registros_sellados_acta(
        int(contrato_id), int(acta_norm), matriz=matriz
    )
    items = _fetch_items_n3_acta(int(acta_norm), int(contrato_id))
    prev_ids = _fo_eo_04_actas_anteriores_ids(int(contrato_id), int(acta_norm))
    raw_prev = (
        _fo_eo_04_fetch_registros_actas_ids(int(contrato_id), prev_ids) if prev_ids else []
    )
    tot_batch, tot_meta = (
        _fetch_totales_batch(int(contrato_id), int(acta_norm), items) if items else ({}, {})
    )
    muestra_ant = None
    if items:
        it0 = items[0]
        k0 = _fo_eo_04_norm_item_key(it0.get("item_numero") or "", it0.get("capitulo") or "")
        muestra_ant = tot_batch.get(k0, 0.0)
    return {
        "acta_id": acta_norm,
        "campo_nivel_maximo": campo_mx,
        "niveles_activos": niveles_act,
        "registros_raw_acta": len(raw),
        "registros_cascade_panel_actas": len(cascade or []),
        "registros_sellados_memoria": len(sellados),
        "items_pdf": len(items),
        "actas_anteriores_ids": len(prev_ids),
        "registros_actas_anteriores_raw": len(raw_prev),
        "muestra_total_anteriores_item0": muestra_ant,
        "totales_meta": tot_meta,
        "mensaje": (
            "OK: hay ítems para el PDF."
            if items
            else (
                "Sin ítems: no hay líneas con el nivel máximo del contrato en Aprobado para este acta. "
                "Revise matriz SICOE y acta_rpo_id en registros/reportes."
            )
        ),
    }


@router.get("/{contrato_id}/ccd/actas-rpo")
def ccd_listar_actas_rpo(contrato_id: int, current_user=Depends(_get_user)):
    """Actas de cobro RPO (excluye administrativas u otros grupos)."""
    _perm_informes_ccd_lectura(current_user, contrato_id=contrato_id)
    rows = (
        _sb.table("actas")
        .select("id, numero_rpo, consecutivo, fecha_inicio, fecha_fin")
        .eq("contrato_id", contrato_id)
        .eq("tipo_grupo", "RPO")
        .order("consecutivo", desc=True)
        .execute()
        .data
        or []
    )
    return rows


@router.get("/{contrato_id}/ccd/conciliacion/semana/{semana_id}/items")
def ccd_items_conciliacion_semana(contrato_id: int, semana_id: int, current_user=Depends(_get_user)):
    _perm_informes_ccd(current_user, "ver")
    if not _semana_pertenece_contrato(contrato_id, semana_id):
        raise HTTPException(404, "Semana no encontrada en este contrato")
    reg = fetch_registros_conciliacion(_sb, contrato_id, semana_id=semana_id)
    items, total = aggregate_items_conciliacion(reg)
    _sort_items_corte_por_item_numero_asc(items)
    caps = _capitulos_por_item_numero_desde_items(items)
    nums = _sort_identificadores_item_asc(
        list({(it.get("item_numero") or "").strip() for it in items if (it.get("item_numero") or "").strip()}),
        caps,
    )
    return {"items": items, "total_costo": total, "item_numeros": nums, "registros_raw": len(reg)}


def _filtrar_registros_memorias_al_informe(
    contrato_id: int,
    registros: Optional[List[dict]],
    filas_listado: Optional[List[dict]] = None,
    claves: Optional[Iterable[Tuple[str, str]]] = None,
) -> List[dict]:
    """Mismo universo de ítems que CC-MES-001. El listado se lee una vez por solicitud."""
    from informe_mes_items import (
        claves_que_entran_al_informe,
        fetch_listado_contrato,
        filtrar_registros_memorias_mes,
    )

    if claves is None:
        if filas_listado is None:
            filas_listado = fetch_listado_contrato(_sb, int(contrato_id))
        claves = claves_que_entran_al_informe(filas_listado)
    return filtrar_registros_memorias_mes(registros or [], filas_listado, claves=claves)


@router.get("/{contrato_id}/ccd/conciliacion/acta/{acta_id}/items")
def ccd_items_conciliacion_acta(
    contrato_id: int,
    acta_id: int,
    nivel_aprobacion: Optional[int] = _NIVEL_APROBACION_MES_Q,
    current_user=Depends(_get_user),
):
    _perm_informes_ccd_lectura(current_user, contrato_id=contrato_id)
    if not _acta_pertenece_contrato(contrato_id, acta_id):
        raise HTTPException(404, "Acta no encontrada en este contrato")
    niv = _nivel_aprobacion_mes_query(contrato_id, nivel_aprobacion)
    reg = fetch_registros_informe_cc_mes_por_acta(
        _sb, contrato_id, acta_id, nivel_aprobacion=niv
    )
    reg = _filtrar_registros_memorias_al_informe(contrato_id, reg)
    items, total = aggregate_items_conciliacion(reg)
    _sort_items_corte_por_item_numero_asc(items)
    caps = _capitulos_por_item_numero_desde_items(items)
    nums = _sort_identificadores_item_asc(
        list({(it.get("item_numero") or "").strip() for it in items if (it.get("item_numero") or "").strip()}),
        caps,
    )
    return {"items": items, "total_costo": total, "item_numeros": nums, "registros_raw": len(reg)}


@router.get("/{contrato_id}/ccd/conciliacion/acta/{acta_id}/tiene-items-np")
def ccd_acta_tiene_items_np(
    contrato_id: int,
    acta_id: int,
    current_user=Depends(_get_user),
):
    """True si el informe mensual de este contrato incluye códigos NP-.

    El universo es el mismo del cuadro: listado aprobado, sin capítulos de PMT.
    No mira solo los registros del acta, porque un NP sin cantidad también entra.
    """
    _perm_informes_ccd_lectura(current_user, contrato_id=contrato_id)
    if not _acta_pertenece_contrato(contrato_id, acta_id):
        raise HTTPException(404, "Acta no encontrada en este contrato")
    from informe_mes_items import (
        fetch_listado_contrato,
        filas_que_entran_al_informe,
        informe_tiene_items_np,
    )

    filas = filas_que_entran_al_informe(fetch_listado_contrato(_sb, int(contrato_id)))
    return {"tiene_items_np": informe_tiene_items_np(filas)}


@router.post("/{contrato_id}/ccd/contexto/{contexto_tipo}/{contexto_id}/registrar-firma/{formato_codigo}")
def ccd_registrar_firma_contexto(
    contrato_id: int,
    contexto_tipo: str,
    contexto_id: int,
    formato_codigo: str,
    current_user: dict = Depends(_get_user),
):
    """Registra firma en todos los roles asignados al usuario (o re-firma si invalidado)."""
    _perm_registrar_firma_formato(current_user, formato_codigo, contrato_id=contrato_id)
    if formato_codigo not in FORMATOS_CCD:
        raise HTTPException(status_code=404, detail="Código de formato CCD desconocido")
    if contexto_tipo not in ("semana", "acta_rpo"):
        raise HTTPException(400, "contexto_tipo debe ser semana o acta_rpo")
    uid = _uid_session(current_user)
    if not uid:
        raise HTTPException(status_code=401, detail="Sesión requerida")
    if contexto_tipo == "semana" and not _semana_pertenece_contrato(contrato_id, contexto_id):
        raise HTTPException(404, "Semana no encontrada en este contrato")
    if contexto_tipo == "acta_rpo" and not _acta_pertenece_contrato(contrato_id, contexto_id):
        raise HTTPException(404, "Acta no encontrada en este contrato")
    fc = _get_ccd_firma_config(contrato_id, formato_codigo)
    contenido_modificado = _firma_contenido_modificado(
        contrato_id,
        formato_codigo,
        contexto_tipo=contexto_tipo,
        contexto_id=contexto_id,
    )
    if _firma_sigue_asignacion_biblioteca(formato_codigo):
        ocupados = _slots_firma_ocupados_contexto(
            contrato_id, contexto_tipo, contexto_id, formato_codigo
        )
        slots = _resolver_slots_registrar_firma(
            formato_codigo,
            fc,
            uid,
            current_user,
            ocupados,
            contenido_modificado=contenido_modificado,
        )
    else:
        slot_one = _slot_firma_usuario_en_config(fc, uid, current_user)
        if not slot_one:
            raise HTTPException(
                status_code=400,
                detail=_detalle_usuario_no_asignado_firma(formato_codigo),
            )
        slots = [slot_one]
    url = _firma_imagen_url_usuario(uid)
    if not url:
        raise HTTPException(status_code=400, detail="Configura la imagen de firma en tu perfil antes de registrar.")
    ahora = datetime.now(pytz.UTC).isoformat()
    try:
        for slot in slots:
            row_ins = {
                "contrato_id": contrato_id,
                "formato_codigo": formato_codigo,
                "contexto_tipo": contexto_tipo,
                "contexto_id": contexto_id,
                "slot": slot,
                "usuario_id": uid,
                "firma_imagen_url": url,
                "created_at": ahora,
            }
            _sb.table("ccd_firma_registro").upsert(
                row_ins,
                on_conflict="contrato_id,formato_codigo,contexto_tipo,contexto_id,slot",
            ).execute()
    except Exception as e:
        _log.exception("ccd_firma_registro upsert")
        raise HTTPException(
            status_code=503,
            detail=(
                "No se pudo registrar la firma. Si el error menciona check constraint en slot, ejecuta en Supabase "
                "backend/sql/ccd_firma_registro_slot_elaboro2_reviso2.sql (slots elaboro2/reviso2 para FO-EO-04). "
                "Si falta la tabla, ejecuta backend/sql/ccd_firma_registro_contexto.sql. "
                f"Detalle: {e!s}"
            ),
        ) from e
    # Snapshot firmantes (1.ª) + hash vigente (también re-firma tras invalidación).
    chash = _calcular_contenido_hash_documento(
        contrato_id,
        formato_codigo,
        contexto_tipo=contexto_tipo,
        contexto_id=contexto_id,
    )
    _asegurar_snapshot_con_hash_actual(
        contrato_id,
        formato_codigo,
        fc,
        contexto_tipo=contexto_tipo,
        contexto_id=contexto_id,
        contenido_hash=chash,
    )
    slot_principal = slots[0]
    ref = ""
    if contexto_tipo == "semana":
        sm = _row("so_semanas", "numero_semana", id=contexto_id)
        ref = f"Semana N°: {str((sm or {}).get('numero_semana') or contexto_id)}"
    elif contexto_tipo == "acta_rpo":
        ac = _row("actas", "numero_rpo, consecutivo", id=contexto_id)
        ref = f"Acta RPO: {str((ac or {}).get('numero_rpo') or (ac or {}).get('consecutivo') or contexto_id)}"
    _ccd_enviar_correo_confirmacion_firma(
        current_user, contrato_id, formato_codigo, slot_principal, contexto_ref=ref
    )
    # Tras re-firmar, invalidar caché PDF CC-MES-002 para no servir HTML con
    # «Firma invalidada…» ya renderizado (fingerprint anterior no incluía el hash).
    if formato_codigo == CODIGO_FORMATO_CCD_CC_MES_002 and contexto_tipo == "acta_rpo":
        try:
            _cc_mes_002_cache_invalidate_contrato(int(contrato_id))
        except Exception:
            _log.debug("cc-mes-002 cache invalidate tras firma: omitido", exc_info=True)
    return {
        "ok": True,
        "slot": slot_principal,
        "slots": slots,
        "contexto_tipo": contexto_tipo,
        "contexto_id": contexto_id,
        "formato_codigo": formato_codigo,
        "contenido_revalidado": bool(contenido_modificado),
    }


@router.get("/{contrato_id}/ccd/contexto/{contexto_tipo}/{contexto_id}/firmas-registradas/{formato_codigo}")
def ccd_firmas_registradas_contexto(
    contrato_id: int,
    contexto_tipo: str,
    contexto_id: int,
    formato_codigo: str,
    current_user: dict = Depends(_get_user),
):
    _perm_informes_ccd_lectura(current_user, contrato_id=contrato_id)
    if formato_codigo not in FORMATOS_CCD:
        raise HTTPException(status_code=404, detail="Código de formato CCD desconocido")
    if contexto_tipo not in ("semana", "acta_rpo"):
        raise HTTPException(400, "contexto_tipo debe ser semana o acta_rpo")
    if contexto_tipo == "semana" and not _semana_pertenece_contrato(contrato_id, contexto_id):
        raise HTTPException(404, "Semana no encontrada en este contrato")
    if contexto_tipo == "acta_rpo" and not _acta_pertenece_contrato(contrato_id, contexto_id):
        raise HTTPException(404, "Acta no encontrada en este contrato")
    try:
        rows = (
            _sb.table("ccd_firma_registro")
            .select("slot, usuario_id, firma_imagen_url, created_at")
            .eq("contrato_id", contrato_id)
            .eq("contexto_tipo", contexto_tipo)
            .eq("contexto_id", contexto_id)
            .eq("formato_codigo", formato_codigo)
            .execute()
            .data
            or []
        )
    except Exception as e:
        _log.debug("firmas contexto: %s", e)
        return {
            "elaboro": None,
            "elaboro2": None,
            "reviso": None,
            "reviso2": None,
            "aprobo": None,
            "tabla_disponible": False,
            "contenido_modificado": False,
        }
    out: Dict[str, Any] = {
        "elaboro": None,
        "elaboro2": None,
        "reviso": None,
        "reviso2": None,
        "aprobo": None,
        "tabla_disponible": True,
    }
    for r in rows:
        sl = (r.get("slot") or "").strip()
        item = {"usuario_id": r.get("usuario_id"), "created_at": r.get("created_at"), "registrada": True}
        if sl in out:
            out[sl] = item
    out["contenido_modificado"] = bool(
        _firma_contenido_modificado(
            contrato_id,
            formato_codigo,
            contexto_tipo=contexto_tipo,
            contexto_id=contexto_id,
        )
    )
    return out


def _pdf_bytes_conciliacion_informe_v1(
    contrato_id: int,
    current_user: dict,
    *,
    formato_codigo: str,
    contexto_tipo: str,
    contexto_id: int,
    titulo_documento: str,
    c3_label: str,
    c3_value: str,
    c4_label: str,
    c4_value: str,
    pie_contexto: str,
    items: List[dict],
    total_costo: float,
) -> bytes:
    contrato = _row(
        "contratos",
        "numero, objeto, contratista, nit, interventoria, logo_contratista",
        id=contrato_id,
    )
    if not contrato:
        raise HTTPException(404, "Contrato no encontrado")
    u = current_user if isinstance(current_user, dict) else dict(current_user)
    usuario_nombre = f"{u.get('nombre','')} {u.get('apellidos','')}".strip() or "—"
    usuario_cargo = u.get("cargo_nombre", "—") or "—"
    firma_cfg = _get_firma_cfg_para_documento(
        contrato_id, formato_codigo, contexto_tipo=contexto_tipo, contexto_id=contexto_id
    )
    fc = firma_cfg or {}
    e_uid = _opt_usuario_id(fc.get("elaboro_usuario_id"))
    r_uid = _opt_usuario_id(fc.get("reviso_usuario_id"))
    a_uid = _opt_usuario_id(fc.get("aprobo_usuario_id"))
    enom = str(fc.get("elaboro_nombre") or "").strip()
    rnom = str(fc.get("reviso_nombre") or "").strip()
    anom = str(fc.get("aprobo_nombre") or "").strip()
    elaboro_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, contexto_tipo, contexto_id, formato_codigo, "elaboro", e_uid, enom, current_user
    )
    reviso_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, contexto_tipo, contexto_id, formato_codigo, "reviso", r_uid, rnom, current_user
    )
    aprobo_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, contexto_tipo, contexto_id, formato_codigo, "aprobo", a_uid, anom, current_user
    )
    elaboro_marca = _ccd_marca_detalle_slot_contexto(
        contrato_id, contexto_tipo, contexto_id, formato_codigo, "elaboro"
    )
    reviso_marca = _ccd_marca_detalle_slot_contexto(
        contrato_id, contexto_tipo, contexto_id, formato_codigo, "reviso"
    )
    aprobo_marca = _ccd_marca_detalle_slot_contexto(
        contrato_id, contexto_tipo, contexto_id, formato_codigo, "aprobo"
    )
    html = _html_cc_conciliacion_informe_v1(
        contrato,
        items,
        total_costo,
        usuario_nombre,
        usuario_cargo,
        codigo_ccd=formato_codigo,
        titulo_documento=titulo_documento,
        c3_label=c3_label,
        c3_value=c3_value,
        c4_label=c4_label,
        c4_value=c4_value,
        pie_contexto=pie_contexto,
        firma_cfg=firma_cfg,
        elaboro_firma_data_uri=elaboro_uri,
        reviso_firma_data_uri=reviso_uri,
        aprobo_firma_data_uri=aprobo_uri,
        estilo_formato_codigo=formato_codigo,
        elaboro_marca=elaboro_marca,
        reviso_marca=reviso_marca,
        aprobo_marca=aprobo_marca,
    )
    return _to_pdf(html)


def _rpo_gerencia_vacio() -> Dict[str, Any]:
    return {
        "costo_directo_total": 0.0,
        "registros_cascade_interventoria": 0,
        "registros_n3_aprobado": 0,
        "por_capitulo": [],
        "secciones": {},
    }


def _map_por_capitulo_a_montos(por: Optional[List[Dict[str, Any]]]) -> Dict[str, float]:
    m: Dict[str, float] = {}
    for r in por or []:
        c = (str(r.get("capitulo") or "—").strip()) or "—"
        m[c] = float(r.get("costo_directo") or 0)
    return m


def _merge_filas_gerencia_dos_actas(
    p_list: Optional[List[Dict[str, Any]]],
    a_list: Optional[List[Dict[str, Any]]],
) -> List[Tuple[str, float, float, float]]:
    m_p = _map_por_capitulo_a_montos(p_list)
    m_a = _map_por_capitulo_a_montos(a_list)
    keys = set(m_p) | set(m_a)
    caps = sorted(keys, key=lambda c: _orden_titulo_capitulo_obra(c))
    out: List[Tuple[str, float, float, float]] = []
    for c in caps:
        vp, va = m_p.get(c, 0.0), m_a.get(c, 0.0)
        out.append((c, vp, va, vp - va))
    return out


def _cobro_item_numeros_contrato(contrato_id: int) -> set:
    try:
        rows = _sb.table("cobro").select("item").eq("contrato_id", contrato_id).execute().data or []
    except Exception:
        return set()
    return {str(r.get("item") or "").strip() for r in rows if str(r.get("item") or "").strip()}


def _actas_rpo_consecutivo_ascendente(contrato_id: int) -> List[Dict[str, Any]]:
    rows = (
        _sb.table("actas")
        .select("id, consecutivo, numero_rpo, fecha_inicio, fecha_fin, tipo_grupo, pct_proyectado_ajustes")
        .eq("contrato_id", contrato_id)
        .eq("tipo_grupo", "RPO")
        .order("consecutivo", desc=False)
        .execute()
        .data
        or []
    )
    return [r for r in rows if r.get("id") is not None]


def _parse_fecha_acta_informe(val: Any) -> Optional[date]:
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    s = str(val).strip()[:10]
    if not s:
        return None
    try:
        return date.fromisoformat(s)
    except ValueError:
        return None


def _acta_rpo_vigente_desde_lista_actas(actas: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Misma semántica que main._acta_rpo_vigente_row (orden SQL: fecha_inicio desc, numero_rpo desc, id desc)."""
    today = date.today()
    cand: List[Dict[str, Any]] = []
    for a in actas:
        fi = _parse_fecha_acta_informe(a.get("fecha_inicio"))
        ff = _parse_fecha_acta_informe(a.get("fecha_fin"))
        if fi and ff and fi <= today <= ff:
            cand.append(a)
    if not cand:
        return None

    def _sort_key(a: Dict[str, Any]):
        fi = _parse_fecha_acta_informe(a.get("fecha_inicio")) or date.min
        try:
            nr = int(a.get("numero_rpo") or 0)
        except (TypeError, ValueError):
            nr = 0
        try:
            aid = int(a.get("id") or 0)
        except (TypeError, ValueError):
            aid = 0
        return (-fi.toordinal(), -nr, -aid)

    return sorted(cand, key=_sort_key)[0]


_ECON_OH_KEYS = (
    "valor_comp_ambiental",
    "valor_comp_social",
    "valor_comp_pmt",
    "valor_cobrado_adicional",
    "ajuste_iccp",
    "ajuste_icociv",
    "ajuste_ipc",
)


def _suma_historico_economia_rpo_antes_presente(
    contrato_id: int, acta_presente_id: int
) -> Dict[str, float]:
    """
    Suma en COP (solo actas RPO estrictamente anteriores al acta presente del informe).
    El aporte del acta vigente (col.1: factor VR o líneas) se agrega en _embalaje, no en BD si no está diligenciado.
    """
    z = {k: 0.0 for k in _ECON_OH_KEYS}
    if contrato_id <= 0 or acta_presente_id <= 0:
        return z
    actas = _actas_rpo_consecutivo_ascendente(contrato_id)
    idx = next(
        (i for i, a in enumerate(actas) if int(a.get("id") or 0) == int(acta_presente_id)),
        None,
    )
    if idx is None or idx < 1:
        return z
    ids: List[int] = []
    for a in actas[:idx]:
        aid = a.get("id")
        if aid is not None:
            try:
                ids.append(int(aid))
            except (TypeError, ValueError):
                continue
    if not ids:
        return z
    cols = ", ".join(_ECON_OH_KEYS)
    for off in range(0, len(ids), 200):
        chunk = ids[off : off + 200]
        try:
            rws = _sb.table("actas").select(cols).in_("id", chunk).execute().data or []
        except Exception:
            rws = []
        for row in rws or []:
            if not isinstance(row, dict):
                continue
            for k in _ECON_OH_KEYS:
                try:
                    p = float(row.get(k) or 0.0)
                except (TypeError, ValueError):
                    p = 0.0
                if not math.isfinite(p):
                    p = 0.0
                z[k] += p
    for k in z:
        z[k] = float(round(z[k], 0))
    return z


def _resolver_acta_gerencia_presente_y_anterior(
    contrato_id: int, acta_presente_id: Optional[int] = None
) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]], List[Dict[str, Any]]]:
    """
    Acta «presente» (columna 1) por defecto: **RPO en período** — hoy ∈ [fecha_inicio, fecha_fin],
    alineado con la matriz SICOE / acta vigente. Si no hay ninguna (p. ej. sin actas o hueco entre períodos),
    se usa la de **mayor consecutivo** (legado). Con `acta_presente_id` se fuerza un acta concreta.
    Anterior = RPO inmediata previa por consecutivo respecto al presente.
    Devuelve también la lista de actas RPO ya cargada (orden ascendente por consecutivo) para evitar otra consulta.
    """
    actas = _actas_rpo_consecutivo_ascendente(contrato_id)
    if not actas:
        return None, None, []
    if acta_presente_id is not None and _acta_pertenece_contrato(contrato_id, int(acta_presente_id)):
        for i, a in enumerate(actas):
            if int(a.get("id") or 0) == int(acta_presente_id):
                return a, (actas[i - 1] if i > 0 else None), actas
    vig = _acta_rpo_vigente_desde_lista_actas(actas)
    if vig and vig.get("id"):
        vid = int(vig["id"])
        for i, a in enumerate(actas):
            if int(a.get("id") or 0) == vid:
                return a, (actas[i - 1] if i > 0 else None), actas
        c_v = int(vig.get("consecutivo") or 0)
        anterior = None
        best_c = -1
        for a in actas:
            try:
                ac = int(a.get("consecutivo") or 0)
            except (TypeError, ValueError):
                continue
            if ac < c_v and ac > best_c:
                best_c = ac
                anterior = a
        return vig, anterior, actas
    presente = actas[-1]
    anterior = actas[-2] if len(actas) >= 2 else None
    return presente, anterior, actas


def _construir_datos_informe_gerencia_matriz_fallback_por_capitulo(
    contrato_id: int,
    pres: dict,
    ant: Optional[dict],
    ap_id: int,
    c_pres: int,
    a_ant: Optional[int],
    ids_cascade_hasta: List[int],
    t2: float,
    t_acc: float,
    aiu_c: Optional[float] = None,
    iva_c: Optional[float] = None,
    vr_contr: Optional[dict] = None,
) -> Dict[str, Any]:
    """Lento: paginación Python; se usa si los RPC de informe_gerencia no existen aún en Supabase."""
    todas = fetch_registros_acta_todas_sico_obra(_sb, contrato_id, ap_id)
    c1r = list(todas)
    m1 = suma_por_capitulo_solo_cdirecto_almacenado(c1r)
    m4 = suma_por_capitulo_desde_registros([r for r in todas if registro_tiene_pendiente_matriz(r)])
    rmap = rpo_conciliacion_por_contrato(_sb, contrato_id, [ap_id, a_ant] if a_ant else [ap_id])
    d_p = rmap.get(ap_id) or _rpo_gerencia_vacio()
    m2: Dict[str, float] = {}
    if a_ant is not None:
        d_a = rmap.get(int(a_ant)) or _rpo_gerencia_vacio()
        for row in d_a.get("por_capitulo") or []:
            c2 = (str(row.get("capitulo") or "—").strip()) or "—"
            m2[c2] = m2.get(c2, 0.0) + float(row.get("costo_directo") or 0.0)
    campo_max, niveles_act = matriz_params_contrato(_sb, contrato_id)
    sellados = _fetch_cascade_interventoria_actas_rpo(
        _sb,
        contrato_id,
        [int(x) for x in ids_cascade_hasta],
        campo_nivel_max=campo_max,
        niveles_activos=niveles_act,
    )
    m3 = suma_por_capitulo_interventoria_sellada(
        sellados,
        niveles_activos=niveles_act,
        campo_nivel_max=campo_max,
    )
    caps = set(m1) | set(m2) | set(m3) | set(m4)
    caps_orden = sorted(caps, key=lambda c: _orden_titulo_capitulo_obra(c))
    c1b: Dict[Tuple[str, str], float] = {}
    c2b: Dict[Tuple[str, str], float] = {}
    c3b: Dict[Tuple[str, str], float] = {}
    c4b: Dict[Tuple[str, str], float] = {}
    for c in m1:
        nk = _norm_cap_informe_gerencia(c)
        bl = _bloque_capitulo_matriz(c)
        c1b[(nk, bl)] = c1b.get((nk, bl), 0.0) + m1.get(c, 0.0)
    for c in m2:
        nk = _norm_cap_informe_gerencia(c)
        c2b[(nk, _bloque_capitulo_matriz(c))] = c2b.get((nk, _bloque_capitulo_matriz(c)), 0.0) + m2.get(c, 0.0)
    for c in m3:
        nk = _norm_cap_informe_gerencia(c)
        c3b[(nk, _bloque_capitulo_matriz(c))] = c3b.get((nk, _bloque_capitulo_matriz(c)), 0.0) + m3.get(c, 0.0)
    for c in m4:
        nk = _norm_cap_informe_gerencia(c)
        c4b[(nk, _bloque_capitulo_matriz(c))] = c4b.get((nk, _bloque_capitulo_matriz(c)), 0.0) + m4.get(c, 0.0)
    rpv = rpo_resumen_actas_rpc(_sb, contrato_id, [ap_id]) or {}
    t_pl = float((rpv.get(int(ap_id)) or {}).get("costo_directo_total", 0) or 0)
    vr = vr_contr
    if vr is None:
        vr = (
            _row(
                "contratos",
                "aiu, iva, costo_directo_contrato, valor_componente_ambiental, "
                "valor_componente_social, valor_componente_pmt, costos_adicionales_lista",
                id=contrato_id,
            )
            or {}
        )
    return _embalaje_informe_gerencia_bloques(
        pres,
        ant,
        c_pres,
        ids_cascade_hasta,
        t2,
        t_acc,
        t_pl,
        c1b,
        c2b,
        c3b,
        c4b,
        d_p,
        a_ant,
        aiu_c,
        iva_c,
        vr_contr=vr,
        contrato_id=contrato_id,
    )  # t2, t_acc, t_pl desde rpo_resumen (listado actas) para coherencia


def _tasa_fraccion_desde_valor_contrato(tasa_raw: Optional[Any]) -> float:
    """
    Panel admin (AIU, IVA): lo habitual es 0,19 = 19 %. Si el valor es >1,
    asumir porcentaje (p. ej. 19) y normalizar a fracción.
    """
    if tasa_raw is None:
        return 0.0
    try:
        f = float(tasa_raw)
    except (TypeError, ValueError):
        return 0.0
    if not math.isfinite(f) or f < 0.0:
        return 0.0
    if f > 1.0:
        f = f / 100.0
    if f > 1.0:
        f = 1.0
    return f


def _embalaje_informe_gerencia_bloques(
    pres: dict,
    ant: Optional[dict],
    c_pres: int,
    ids_cascade_hasta: List[int],
    t2: float,
    t_acc: float,
    t_presente_lista: float,
    c1: Dict[Tuple[str, str], float],
    c2: Dict[Tuple[str, str], float],
    c3: Dict[Tuple[str, str], float],
    c4: Dict[Tuple[str, str], float],
    d_p: dict,
    a_ant: Optional[int],
    aiu_pct: Optional[float] = None,
    iva_pct: Optional[float] = None,
    vr_contr: Optional[dict] = None,
    contrato_id: Optional[int] = None,
) -> Dict[str, Any]:
    all_keys: set = set()
    for m in (c1, c2, c3, c4):
        all_keys |= set(m.keys())
    aiu = _tasa_fraccion_desde_valor_contrato(aiu_pct)
    iva = _tasa_fraccion_desde_valor_contrato(iva_pct)

    def _fila_bloque(bid: str, tit: str) -> dict:
        keys = sorted([k for k in all_keys if k[1] == bid], key=lambda t: _orden_titulo_capitulo_obra(t[0]))
        fils = [
            {
                "capitulo": k[0],
                "bloque": k[1],
                "c1": float(c1.get(k, 0.0)),  # Acta anterior (todas las RPO previas selladas)
                "c2": float(c2.get(k, 0.0)),  # Presente acta
                "c3": float(c3.get(k, 0.0)),  # Pendientes interventoría
                "c4": float(c4.get(k, 0.0)),  # Rechazados interventoría
            }
            for k in keys
        ]
        st = {
            "c1": sum(f["c1"] for f in fils) if fils else 0.0,
            "c2": sum(f["c2"] for f in fils) if fils else 0.0,
            "c3": sum(f["c3"] for f in fils) if fils else 0.0,
            "c4": sum(f["c4"] for f in fils) if fils else 0.0,
        }
        out: Dict[str, Any] = {
            "id": bid,
            "titulo": tit,
            "filas": fils,
            "subtotal": st,
        }
        if bid == "obra" and aiu > 0.0 and (st.get("c1", 0) or st.get("c2", 0) or st.get("c3", 0) or st.get("c4", 0)):
            out["fila_aiu"] = {
                "c1": st["c1"] * aiu,
                "c2": st["c2"] * aiu,
                "c3": st["c3"] * aiu,
                "c4": st["c4"] * aiu,
            }
            out["fila_costo_directo_mas_aiu"] = {
                "c1": st["c1"] + out["fila_aiu"]["c1"],
                "c2": st["c2"] + out["fila_aiu"]["c2"],
                "c3": st["c3"] + out["fila_aiu"]["c3"],
                "c4": st["c4"] + out["fila_aiu"]["c4"],
            }
        if bid == "obra" and isinstance(vr_contr, dict):
            f_cdu = out.get("fila_costo_directo_mas_aiu")
            # c2 = Presente acta (base económica del periodo); c3 = Pendientes interventoría.
            n_acta = 0.0
            if isinstance(f_cdu, dict) and f_cdu:
                n_acta = float(f_cdu.get("c2") or 0.0)
            else:
                n_acta = float(st.get("c2") or 0.0)
            n_acta_r = round(n_acta, 0)
            try:
                cd0 = float(vr_contr.get("costo_directo_contrato") or 0.0)
            except (TypeError, ValueError):
                cd0 = 0.0
            n_con = round(cd0 * (1.0 + aiu), 0)
            factor = 0.0
            if n_con > 0.0 and math.isfinite(n_con) and n_con == n_con:
                factor = float(n_acta_r) / float(n_con)
            if not math.isfinite(factor):
                factor = 0.0

            n_acta4 = 0.0
            if isinstance(f_cdu, dict) and f_cdu:
                n_acta4 = float(f_cdu.get("c3") or 0.0)
            else:
                n_acta4 = float(st.get("c3") or 0.0)
            n_acta4_r = round(n_acta4, 0)
            factor4 = 0.0
            if n_con > 0.0 and math.isfinite(n_con) and n_con == n_con:
                factor4 = float(n_acta4_r) / float(n_con)
            if not math.isfinite(factor4):
                factor4 = 0.0

            def _v1(vv) -> float:
                try:
                    w = float(vv)
                except (TypeError, ValueError):
                    w = 0.0
                return float(round(factor * w, 0))

            def _v4(vv) -> float:
                """Escala a col. Pendientes interventoría (c3) con CD+AIU de esa columna."""
                try:
                    w = float(vv)
                except (TypeError, ValueError):
                    w = 0.0
                return float(round(factor4 * w, 0))

            # Col.2 (acta de referencia anterior a la vigente): importes reales de esa acta (no factores c1).
            ant_vals: Optional[dict] = None
            if a_ant is not None:
                try:
                    ant_vals = _row(
                        "actas",
                        "valor_comp_ambiental, valor_comp_social, valor_comp_pmt, "
                        "valor_cobrado_adicional, ajuste_iccp, ajuste_icociv, ajuste_ipc",
                        id=int(a_ant),
                    )
                except (TypeError, ValueError):
                    ant_vals = None
            if not isinstance(ant_vals, dict):
                ant_vals = None

            def _a2(k: str) -> float:
                if not ant_vals:
                    return 0.0
                try:
                    v = float(ant_vals.get(k) or 0.0)
                except (TypeError, ValueError):
                    return 0.0
                if not math.isfinite(v):
                    return 0.0
                return float(round(v, 0))

            def _a2r(k: str) -> float:
                if not ant_vals:
                    return 0.0
                try:
                    v = float(ant_vals.get(k) or 0.0)
                except (TypeError, ValueError):
                    return 0.0
                if not math.isfinite(v):
                    return 0.0
                return v

            c2_cobrado_adic = _a2("valor_cobrado_adicional")
            ap0 = int((pres or {}).get("id") or 0)
            cid0 = int(contrato_id or 0)
            if cid0 and ap0:
                econ_antes = _suma_historico_economia_rpo_antes_presente(cid0, ap0)
            else:
                econ_antes = {k: 0.0 for k in _ECON_OH_KEYS}
            c1_camb = _v1(vr_contr.get("valor_componente_ambiental"))
            c1_csoc = _v1(vr_contr.get("valor_componente_social"))
            c1_cpmt = _v1(vr_contr.get("valor_componente_pmt"))
            pres_econ: Optional[dict] = None
            if ap0:
                try:
                    pe_cols = (
                        "valor_comp_ambiental, valor_comp_social, valor_comp_pmt, "
                        "valor_cobrado_adicional, ajuste_iccp, ajuste_icociv, ajuste_ipc"
                    )
                    pres_econ = _row("actas", pe_cols, id=int(ap0)) or None
                except (TypeError, ValueError):
                    pres_econ = None
            if not isinstance(pres_econ, dict):
                pres_econ = None

            def _pv(k: str) -> float:
                if not pres_econ:
                    return 0.0
                try:
                    w = float(pres_econ.get(k) or 0.0)
                except (TypeError, ValueError):
                    w = 0.0
                if not math.isfinite(w):
                    w = 0.0
                return w

            def _vig_mas_c1(db_v: float, c1b: float) -> float:
                try:
                    w = float(db_v or 0.0)
                except (TypeError, ValueError):
                    w = 0.0
                if not math.isfinite(w):
                    w = 0.0
                return w if w else float(c1b)

            c3_amb = float(econ_antes.get("valor_comp_ambiental") or 0.0) + _vig_mas_c1(
                _pv("valor_comp_ambiental"), c1_camb
            )
            c3_soc = float(econ_antes.get("valor_comp_social") or 0.0) + _vig_mas_c1(
                _pv("valor_comp_social"), c1_csoc
            )
            c3_pmt = float(econ_antes.get("valor_comp_pmt") or 0.0) + _vig_mas_c1(
                _pv("valor_comp_pmt"), c1_cpmt
            )
            c3_cobrado_antes = float(econ_antes.get("valor_cobrado_adicional") or 0.0)
            try:
                pres_aj = float(
                    round(
                        _pv("ajuste_iccp")
                        + _pv("ajuste_icociv")
                        + _pv("ajuste_ipc"),
                        0,
                    )
                )
            except (TypeError, ValueError):
                pres_aj = 0.0
            if not math.isfinite(pres_aj):
                pres_aj = 0.0
            c3_ajus_hist = float(
                round(
                    float(econ_antes.get("ajuste_iccp") or 0.0)
                    + float(econ_antes.get("ajuste_icociv") or 0.0)
                    + float(econ_antes.get("ajuste_ipc") or 0.0)
                    + pres_aj,
                    0,
                )
            )
            filas_t = [
                {
                    "id": "comp_amb",
                    "label": "Componente Ambiental",
                    "c1": c1_camb,
                    "c2": _a2("valor_comp_ambiental"),
                    "c3": float(round(c3_amb, 0)),
                    "c4": _v4(vr_contr.get("valor_componente_ambiental")),
                },
                {
                    "id": "comp_soc",
                    "label": "Componente Social",
                    "c1": c1_csoc,
                    "c2": _a2("valor_comp_social"),
                    "c3": float(round(c3_soc, 0)),
                    "c4": _v4(vr_contr.get("valor_componente_social")),
                },
                {
                    "id": "comp_pmt",
                    "label": "Componente PMT",
                    "c1": c1_cpmt,
                    "c2": _a2("valor_comp_pmt"),
                    "c3": float(round(c3_pmt, 0)),
                    "c4": _v4(vr_contr.get("valor_componente_pmt")),
                },
            ]
            raw_ads: Any = vr_contr.get("costos_adicionales_lista")
            if isinstance(raw_ads, str) and str(raw_ads).strip():
                try:
                    raw_ads = json.loads(raw_ads)
                except (TypeError, ValueError, json.JSONDecodeError):
                    raw_ads = []
            if not isinstance(raw_ads, list):
                raw_ads = []
            suma_c1_adic = 0.0
            suma_c4_adic = 0.0
            adic_c2_puesto = False
            adic_c3_puesto = False
            for idx, it in enumerate(raw_ads):
                if not isinstance(it, dict):
                    continue
                cap = (str(it.get("concepto_contractual") or "")).strip()
                if not cap:
                    continue
                vmm: float
                try:
                    vmm = float(it.get("valor_mensual") or 0.0)
                except (TypeError, ValueError):
                    vmm = 0.0
                if vmm == 0.0 and (it.get("valor_mensual") in (None, "", "null")) and it.get("valor") is not None:
                    try:
                        vtot_leg = float(it.get("valor") or 0.0)
                    except (TypeError, ValueError):
                        vtot_leg = 0.0
                    try:
                        tm_leg = float(it.get("tiempo_meses") or 0.0) or 0.0
                    except (TypeError, ValueError):
                        tm_leg = 0.0
                    dtm = max(tm_leg, 1.0) if vtot_leg or tm_leg else 1.0
                    vmm = vtot_leg / dtm
                # Col.1: mensual completo (COP) entero. Col.4: misma tasa de obra que componentes = factor4 × mensual
                c1_ads = float(round(float(vmm), 0))
                c4_ads = float(round(factor4 * c1_ads, 0))
                suma_c1_adic += c1_ads
                suma_c4_adic += c4_ads
                c2_line = 0.0
                if not adic_c2_puesto:
                    c2_line = c2_cobrado_adic
                    adic_c2_puesto = True
                c3_line = 0.0
                if not adic_c3_puesto:
                    c3_line = float(
                        round(
                            c3_cobrado_antes
                            + _vig_mas_c1(_pv("valor_cobrado_adicional"), float(c1_ads)),
                            0,
                        )
                    )
                    adic_c3_puesto = True
                filas_t.append(
                    {
                        "id": f"adic_{idx}",
                        "label": cap,
                        "c1": c1_ads,
                        "c2": c2_line,
                        "c3": c3_line,
                        "c4": c4_ads,
                    }
                )
            c1_cd_aiu_aj = 0.0
            if isinstance(f_cdu, dict):
                c1_cd_aiu_aj = float(f_cdu.get("c1") or 0.0)
            else:
                c1_cd_aiu_aj = float(st.get("c1") or 0.0)
            c4_camb = _v4(vr_contr.get("valor_componente_ambiental"))
            c4_csoc = _v4(vr_contr.get("valor_componente_social"))
            c4_cpmt = _v4(vr_contr.get("valor_componente_pmt"))
            c4_cd_aiu_aj = 0.0
            if isinstance(f_cdu, dict):
                c4_cd_aiu_aj = float(f_cdu.get("c4") or 0.0)
            else:
                c4_cd_aiu_aj = float(st.get("c4") or 0.0)
            base_aj = float(c1_cd_aiu_aj) + float(c1_camb) + float(c1_csoc) + float(c1_cpmt) + float(suma_c1_adic)
            base4_aj = float(c4_cd_aiu_aj) + float(c4_camb) + float(c4_csoc) + float(c4_cpmt) + float(suma_c4_adic)
            # col.1/4 subtotal obra = costo directo (sin fila AIU)
            c1_directo_sin_aiu = float(st.get("c1") or 0.0)
            c4_directo_sin_aiu = float(st.get("c4") or 0.0)
            p_aj = _tasa_fraccion_desde_valor_contrato(
                (pres or {}).get("pct_proyectado_ajustes")
                if isinstance(pres, dict)
                else None
            )
            if int(contrato_id or 0) == 2:
                c1_ajustes = float(round(c1_directo_sin_aiu * float(p_aj), 0))
                c4_ajustes = float(round(c4_directo_sin_aiu * float(p_aj), 0))
            else:
                c1_ajustes = float(round(float(base_aj) * float(p_aj), 0))
                c4_ajustes = float(round(float(base4_aj) * float(p_aj), 0))
            c1_vtot_obr = float(round(float(base_aj) + c1_ajustes, 0))
            c4_vtot_obr = float(round(float(base4_aj) + c4_ajustes, 0))
            c2_cd_aiu_aj = 0.0
            if isinstance(f_cdu, dict):
                c2_cd_aiu_aj = float(f_cdu.get("c2") or 0.0)
            else:
                c2_cd_aiu_aj = float(st.get("c2") or 0.0)
            c2_ajustes = float(
                round(_a2r("ajuste_iccp") + _a2r("ajuste_icociv") + _a2r("ajuste_ipc"), 0)
            )
            c2_camb = _a2("valor_comp_ambiental")
            c2_csoc = _a2("valor_comp_social")
            c2_cpmt = _a2("valor_comp_pmt")
            base2_aj = (
                float(c2_cd_aiu_aj)
                + float(c2_camb)
                + float(c2_csoc)
                + float(c2_cpmt)
                + float(c2_cobrado_adic)
            )
            c2_vtot_obr = float(round(float(base2_aj) + float(c2_ajustes), 0))
            c3_cd_aiu_aj = 0.0
            if isinstance(f_cdu, dict):
                c3_cd_aiu_aj = float(f_cdu.get("c3") or 0.0)
            else:
                c3_cd_aiu_aj = float(st.get("c3") or 0.0)
            c3_cobrado_h = 0.0
            for _f in filas_t:
                if not isinstance(_f, dict) or not str(_f.get("id") or "").startswith("adic_"):
                    continue
                try:
                    c3_cobrado_h = float(_f.get("c3") or 0.0)
                except (TypeError, ValueError):
                    c3_cobrado_h = 0.0
                break
            if not c3_cobrado_h and c3_cobrado_antes:
                c3_cobrado_h = c3_cobrado_antes
            base3_aj = (
                float(c3_cd_aiu_aj)
                + float(c3_amb)
                + float(c3_soc)
                + float(c3_pmt)
                + float(c3_cobrado_h)
            )
            c3_vtot_obr = float(round(float(base3_aj) + float(c3_ajus_hist), 0))
            filas_t += [
                {
                    "id": "ajustes",
                    "label": "Ajustes",
                    "c1": c1_ajustes,
                    "c2": c2_ajustes,
                    "c3": c3_ajus_hist,
                    "c4": c4_ajustes,
                },
                {
                    "id": "vtot_aj",
                    "label": "VALOR TOTAL OBRA CON AIU Y AJUSTES",
                    "c1": c1_vtot_obr,
                    "c2": c2_vtot_obr,
                    "c3": c3_vtot_obr,
                    "c4": c4_vtot_obr,
                },
            ]
            out["filas_tras_costo_directo_mas_aiu"] = filas_t
            out["_calc_componentes_meta"] = {
                "n_acta_cd_aiu_c1": n_acta_r,
                "n_contrato_cd_aiu": n_con,
                "factor_sobre_vr_componente": round(factor, 12) if factor else 0.0,
            }
        if bid == "ensayos" and iva > 0.0 and (st.get("c1", 0) or st.get("c2", 0) or st.get("c3", 0) or st.get("c4", 0)):
            out["fila_iva"] = {
                "c1": st["c1"] * iva,
                "c2": st["c2"] * iva,
                "c3": st["c3"] * iva,
                "c4": st["c4"] * iva,
            }
            out["fila_directo_mas_iva"] = {
                "c1": st["c1"] + out["fila_iva"]["c1"],
                "c2": st["c2"] + out["fila_iva"]["c2"],
                "c3": st["c3"] + out["fila_iva"]["c3"],
                "c4": st["c4"] + out["fila_iva"]["c4"],
            }
            fd0 = out["fila_directo_mas_iva"]
            out["fila_valor_total_obra_iva"] = {
                "c1": float(fd0.get("c1") or 0.0),
                "c2": float(fd0.get("c2") or 0.0),
                "c3": float(fd0.get("c3") or 0.0),
                "c4": float(fd0.get("c4") or 0.0),
            }
        return out

    blq = [
        _fila_bloque("obra", "Obra ejecutada (directo con AIU — sección SICOE / matriz)"),
        _fila_bloque("ensayos", "Ensayos, sondeos y 14/15 (IVA — sección SICOE / matriz)"),
    ]
    c_vtot_ob: Dict[str, float] = {"c1": 0.0, "c2": 0.0, "c3": 0.0, "c4": 0.0}
    c_ens_iva: Dict[str, float] = {"c1": 0.0, "c2": 0.0, "c3": 0.0, "c4": 0.0}
    for _b in blq:
        if not isinstance(_b, dict):
            continue
        if _b.get("id") == "obra":
            for _ft in _b.get("filas_tras_costo_directo_mas_aiu") or []:
                if not isinstance(_ft, dict) or str(_ft.get("id") or "") != "vtot_aj":
                    continue
                c_vtot_ob = {
                    "c1": float(_ft.get("c1") or 0.0),
                    "c2": float(_ft.get("c2") or 0.0),
                    "c3": float(_ft.get("c3") or 0.0),
                    "c4": float(_ft.get("c4") or 0.0),
                }
        if _b.get("id") == "ensayos":
            fdiv = _b.get("fila_valor_total_obra_iva") or _b.get("fila_directo_mas_iva")
            if isinstance(fdiv, dict):
                c_ens_iva = {
                    "c1": float(fdiv.get("c1") or 0.0),
                    "c2": float(fdiv.get("c2") or 0.0),
                    "c3": float(fdiv.get("c3") or 0.0),
                    "c4": float(fdiv.get("c4") or 0.0),
                }
    totales_doc = {
        "c1": float(c_vtot_ob.get("c1", 0.0) + c_ens_iva.get("c1", 0.0)),
        "c2": float(c_vtot_ob.get("c2", 0.0) + c_ens_iva.get("c2", 0.0)),
        "c3": float(c_vtot_ob.get("c3", 0.0) + c_ens_iva.get("c3", 0.0)),
        "c4": float(c_vtot_ob.get("c4", 0.0) + c_ens_iva.get("c4", 0.0)),
    }
    filas_unidas: List[Dict[str, Any]] = []
    for b in blq:
        for f in b["filas"]:
            filas_unidas.append(f)
    return {
        "acta_presente": pres,
        "acta_anterior": ant,
        "criterio": (
            "C1 Acta anterior: actas RPO previas selladas en interventoría (nivel máximo activo). "
            "C2 Presente acta: acta vigente sin filtro de validación + previos pendientes bajo interventoría. "
            "C3 Pendientes de interventoría: previos con nivel máximo = Pendiente. "
            "C4 Rechazados de interventoría: previos con nivel máximo = Rechazado. "
            "Partición exclusiva; valor canónico listado (Σcant 2dp × VU → Round0). "
            "Tras subtotal obra: AIU; tras ensayos: IVA (tasas del contrato)."
        ),
        "aiu_pactado": aiu,
        "iva_pactado": iva,
        "resolucion": {
            "consecutivo_presente": c_pres,
            "ids_cascade_acumulado": ids_cascade_hasta,
        },
        "validacion_misma_que_lista_actas": {
            "cascade_acta_presente_cdirecto_lista": float(t_presente_lista),
            "cascade_acta_anterior_cdirecto": float(t2) if a_ant is not None else None,
            "cascade_acumulado_todas_las_rpo_cdirecto": float(t_acc),
        },
        "filas_por_bloque": blq,
        "totales": {
            "c1": totales_doc["c1"],
            "c2": totales_doc["c2"],
            "c3": totales_doc["c3"],
            "c4": totales_doc["c4"],
        },
        "valor_total_acta": {
            "c1": totales_doc["c1"],
            "c2": totales_doc["c2"],
            "c3": totales_doc["c3"],
            "c4": totales_doc["c4"],
        },
        "filas_orden_capitulo": filas_unidas,
        "secciones_presente": d_p.get("secciones") or {},
    }


def _construir_datos_informe_gerencia_matriz(
    contrato_id: int,
    acta_presente_override: Optional[int] = None,
    *,
    skip_cache: bool = False,
) -> Dict[str, Any]:
    cache_key = _gerencia_matriz_cache_key(contrato_id, acta_presente_override)
    if not skip_cache:
        cached = _gerencia_matriz_cache_get(cache_key)
        if cached is not None:
            return cached

    pres, ant, actas_asc = _resolver_acta_gerencia_presente_y_anterior(
        int(contrato_id), acta_presente_override
    )
    if not pres or not pres.get("id"):
        raise HTTPException(404, "No hay actas RPO (cobro) en el contrato para el informe de gerencia")
    ap_id = int(pres["id"])
    c_pres = int(pres.get("consecutivo") or 0) or 0
    ids_cascade_hasta: List[int] = [
        int(a["id"])
        for a in actas_asc
        if a.get("id") is not None and int(a.get("consecutivo") or 0) <= c_pres
    ]
    a_ant = int(ant["id"]) if (ant and ant.get("id")) else None
    _seen_rsum: set = set()
    ids_rsum: List[int] = []
    for x in [ap_id] + ([int(a_ant)] if a_ant is not None else []) + list(ids_cascade_hasta):
        try:
            xi = int(x)
        except (TypeError, ValueError):
            continue
        if xi not in _seen_rsum:
            _seen_rsum.add(xi)
            ids_rsum.append(xi)

    def _rpc_resumen() -> Dict[Any, Any]:
        return rpo_resumen_actas_rpc(_sb, contrato_id, ids_rsum) or {}

    def _row_contrato() -> Dict[str, Any]:
        return (
            _row(
                "contratos",
                "aiu, iva, costo_directo_contrato, valor_componente_ambiental, "
                "valor_componente_social, valor_componente_pmt, costos_adicionales_lista",
                id=contrato_id,
            )
            or {}
        )

    def _rpc_conc_p() -> Optional[Dict[str, Any]]:
        return rpo_conciliacion_un_acta_rpc(_sb, contrato_id, ap_id)

    def _maps_cuatro() -> Dict[str, Any]:
        from informe_gerencia_cuatro_columnas import construir_mapas_cuatro_columnas

        ids_ant = [
            int(a["id"])
            for a in actas_asc
            if a.get("id") is not None and int(a.get("consecutivo") or 0) < c_pres
        ]
        return construir_mapas_cuatro_columnas(
            _sb,
            contrato_id,
            presente_id=ap_id,
            ids_anteriores=ids_ant,
        )

    with ThreadPoolExecutor(max_workers=4) as _pool_ger:
        _f_res = _pool_ger.submit(_rpc_resumen)
        _f_ctr = _pool_ger.submit(_row_contrato)
        _f_map = _pool_ger.submit(_maps_cuatro)
        _f_con = _pool_ger.submit(_rpc_conc_p)
        r_all = _f_res.result()
        ctr_r = _f_ctr.result()
        maps_pack = _f_map.result()
        d_p = _f_con.result()

    if not isinstance(r_all, dict):
        r_all = {}

    t_presente_lista = float((r_all.get(int(ap_id)) or {}).get("costo_directo_total", 0) or 0)
    t2 = 0.0
    if a_ant is not None:
        t2 = float((r_all.get(int(a_ant)) or {}).get("costo_directo_total", 0) or 0)
    t_acc = 0.0
    for _oid in ids_cascade_hasta:
        t_acc += float((r_all.get(int(_oid)) or {}).get("costo_directo_total", 0) or 0)
    aiu_c: Optional[float] = None
    iva_c: Optional[float] = None
    if ctr_r.get("aiu") is not None:
        try:
            aiu_c = float(ctr_r["aiu"])
        except (TypeError, ValueError):
            aiu_c = None
    if ctr_r.get("iva") is not None:
        try:
            iva_c = float(ctr_r["iva"])
        except (TypeError, ValueError):
            iva_c = None

    if d_p is None:
        d_p = _rpo_gerencia_vacio()
        _log.warning(
            "CC-GER-001: rpo_panel_acta_por_capitulo_bloque no disponible; secciones AIU en cero."
        )

    c1 = maps_pack.get("c1") or {}
    c2 = maps_pack.get("c2") or {}
    c3 = maps_pack.get("c3") or {}
    c4 = maps_pack.get("c4") or {}
    result = _embalaje_informe_gerencia_bloques(
        pres,
        ant,
        c_pres,
        ids_cascade_hasta,
        t2,
        t_acc,
        t_presente_lista,
        c1,
        c2,
        c3,
        c4,
        d_p,
        a_ant,
        aiu_c,
        iva_c,
        vr_contr=ctr_r,
        contrato_id=contrato_id,
    )
    result["verificacion_total"] = {
        "total_reportado_plataforma": maps_pack.get("total_reportado_plataforma"),
        "suma_cuatro_columnas": maps_pack.get("suma_cuatro_columnas"),
        "diferencia": maps_pack.get("diferencia_verificacion"),
        "registros_no_valorizables": maps_pack.get("registros_no_valorizables"),
        "totales_cd_columnas": maps_pack.get("totales_cd"),
    }
    if maps_pack.get("criterio_columnas"):
        result["criterio"] = maps_pack["criterio_columnas"]
    _gerencia_matriz_cache_set(cache_key, result)
    return result


def _acta_cab_gerencia(acta_id: int) -> Dict[str, Any]:
    r = _row("actas", "id, numero_rpo, consecutivo, fecha_inicio, fecha_fin, tipo_grupo", id=acta_id) or {}
    if not r:
        return r
    return r


def _html_informe_gerencia_cc_ger_001(
    contrato: dict,
    acta_p: dict,
    acta_a: Optional[dict],
    d_p: dict,
    d_a: Optional[dict],
    *,
    usuario_nombre: str,
    usuario_cargo: str,
    formato_ccd: str,
    contexto_tipo: str,
    contexto_id: int,
    firma_cfg: Optional[Dict[str, Any]],
    elaboro_firma_data_uri: Optional[str],
    reviso_firma_data_uri: Optional[str],
    aprobo_firma_data_uri: Optional[str],
    elaboro_marca: Optional[Tuple[str, str, str, str]] = None,
    reviso_marca: Optional[Tuple[str, str, str, str]] = None,
    aprobo_marca: Optional[Tuple[str, str, str, str]] = None,
) -> str:
    """PDF CC-GER-001: matriz SICOE (N1 N2 N3) por capítulo; dos actas; firmas terciarias."""
    bd = "border:1px solid #9ca3af"
    bd_blk = "border:1px solid #1f2937"
    fmt = formato_ccd
    est = _merge_estilo_pdf((firma_cfg or {}).get("estilo_pdf"), fmt)
    fc = firma_cfg or {}
    logo_html = _html_logo_contratista(contrato)
    fecha_gen = _fmt_informe_fecha_generacion()
    contratista_nom = _h(str(contrato.get("contratista") or ""))
    interv = _h(str(contrato.get("interventoria") or ""))
    nit_raw = str(contrato.get("nit") or "").strip()
    nit_en_valor = f' <span style="font-size:6.5pt;color:#444;">(NIT: {_h(nit_raw)})</span>' if nit_raw else ""
    lbl = "font-size:6pt;font-weight:bold;color:#111;text-transform:uppercase;letter-spacing:0.2px;"
    und = "border-bottom:1px solid #1f2937;font-size:7pt;padding:1px 0 2px 0;margin-top:1px;"
    objeto = str(contrato.get("objeto") or "—")
    mrg = _merge_filas_gerencia_dos_actas(d_p.get("por_capitulo"), d_a.get("por_capitulo") if d_a else None)
    t_p = float(d_p.get("costo_directo_total") or 0)
    t_a = float(d_a.get("costo_directo_total") or 0) if d_a else 0.0

    def _lbl_acta(ra: dict) -> str:
        n = str(ra.get("numero_rpo") or ra.get("consecutivo") or "—")
        fi = str((ra.get("fecha_inicio") or "") or "")[:10] or "—"
        ff = str((ra.get("fecha_fin") or "") or "")[:10] or "—"
        return f"RPO {n} — {fi} → {ff} (consecutivo: {str(ra.get('consecutivo') or '—')})"

    c3l, c3v = "ACTA (PRESENTE — CCD / FIRMA)", _lbl_acta(acta_p)
    if acta_a:
        c4l, c4v = "ACTA (REFERENCIA / COMPARACIÓN)", _lbl_acta(acta_a)
    else:
        c4l, c4v = "ACTA (REFERENCIA / COMPARACIÓN)", "— (sin acta de referencia; solo se lista el acta presente)"

    elaboro_n = _h(str(fc.get("elaboro_nombre") or "").strip() or "—")
    elaboro_c = _h(str(fc.get("elaboro_cargo") or "").strip() or "—")
    reviso_n = _h(str(fc.get("reviso_nombre") or "").strip() or "—")
    reviso_c = _h(str(fc.get("reviso_cargo") or "").strip() or "—")
    aprobo_n = _h(str(fc.get("aprobo_nombre") or "").strip() or "—")
    aprobo_c = _h(str(fc.get("aprobo_cargo") or "").strip() or "—")

    thead_bg = _sanitize_ccd_hex_color(est.get("thead_bg"), "#1e3a5f")
    reven = _sanitize_ccd_hex_color(est.get("row_even_bg"), "#f8fafc")
    rodd = _sanitize_ccd_hex_color(est.get("row_odd_bg"), "#e5e7eb")

    filas = []
    for i, (cap, vp, va, dlt) in enumerate(mrg):
        rbg = reven if i % 2 == 0 else rodd
        cshow = (cap if len(cap) <= 100 else cap[:97] + "…")
        if acta_a:
            filas.append(
                f'<tr style="background:{rbg}">'
                f'<td style="{bd};padding:3px 4px;font-size:7pt;text-align:left;word-wrap:break-word">{_h(cshow)}</td>'
                f'<td style="{bd};padding:3px 4px;font-size:7pt;text-align:right">{_fm(vp)}</td>'
                f'<td style="{bd};padding:3px 4px;font-size:7pt;text-align:right">{_fm(va)}</td>'
                f'<td style="{bd};padding:3px 4px;font-size:7pt;text-align:right;font-weight:600">{_fm(dlt)}</td>'
                f"</tr>"
            )
        else:
            filas.append(
                f'<tr style="background:{rbg}">'
                f'<td style="{bd};padding:3px 4px;font-size:7pt;text-align:left;word-wrap:break-word">{_h(cshow)}</td>'
                f'<td style="{bd};padding:3px 4px;font-size:7pt;text-align:right">{_fm(vp)}</td>'
                f"</tr>"
            )
    tbody = "".join(filas) if filas else (
        f'<tr><td colspan="{4 if acta_a else 2}" style="{bd};padding:6px;font-size:7pt;color:#6b7280">'
        "Sin capítulos con registro aprobado en matriz (revisa sincronización SICOE / acta RPO).</td></tr>"
    )
    tot_row = (
        f'<tr style="background:{_sanitize_ccd_hex_color(est.get("subtotal_bg"), "#dbeafe")}">'
        f'<td style="{bd};padding:4px 6px;font-size:7.5pt;font-weight:800;text-align:right">'
        f'TOTAL costo directo aprob. (N1·N2·N3 en cascada)</td>'
        f'<td style="{bd};padding:4px 6px;font-size:7.5pt;font-weight:800;text-align:right">{_fm(t_p)}</td>'
    )
    if acta_a:
        tot_row += (
            f'<td style="{bd};padding:4px 6px;font-size:7.5pt;font-weight:800;text-align:right">{_fm(t_a)}</td>'
            f'<td style="{bd};padding:4px 6px;font-size:7.5pt;font-weight:800;text-align:right">{_fm(t_p - t_a)}</td>'
        )
    tot_row += "</tr>"

    pie = (
        f"Informe gerencia · criterio matriz: mismos N1, N2 y N3 aprobado en SICOE Obra que en conciliación. "
        f"Contexto CCD: {contexto_tipo} {contexto_id}."
    )

    th_act = (
        f'<th style="{bd};background:{thead_bg};color:#fff;padding:3px 4px;font-size:6.5pt">CAPÍTULO (obra según título SICOE)</th>'
        f'<th style="{bd};background:{thead_bg};color:#fff;padding:3px 4px;font-size:6.5pt">ACTA PRESENTE · COP$</th>'
    )
    if acta_a:
        th_act += (
            f'<th style="{bd};background:{thead_bg};color:#fff;padding:3px 4px;font-size:6.5pt">'
            f"ACTA REFERENCIA · COP$</th>"
            f'<th style="{bd};background:{thead_bg};color:#fff;padding:3px 4px;font-size:6.5pt">DIF. · COP$</th>'
        )

    em = elaboro_marca or ("", "", "", "")
    rm = reviso_marca or ("", "", "", "")
    am = aprobo_marca or ("", "", "", "")
    elaboro_td = _html_cc_sub_td_firma_columna(
        bd, "Elaboró:", elaboro_n, elaboro_c, elaboro_firma_data_uri,
        marca_nombre=em[0], marca_cargo=em[1], marca_fecha=em[2], marca_hora=em[3],
    )
    reviso_td = _html_cc_sub_td_firma_columna(
        bd, "Revisó:", reviso_n, reviso_c, reviso_firma_data_uri,
        marca_nombre=rm[0], marca_cargo=rm[1], marca_fecha=rm[2], marca_hora=rm[3],
    )
    aprobo_td = _html_cc_sub_td_firma_columna(
        bd, "Aprobó:", aprobo_n, aprobo_c, aprobo_firma_data_uri,
        marca_nombre=am[0], marca_cargo=am[1], marca_fecha=am[2], marca_hora=am[3],
    )

    secc = d_p.get("secciones") or {}
    sec_txt = []
    for _k, blo in (secc.items() if isinstance(secc, dict) else []):
        if isinstance(blo, dict) and blo.get("titulo") and (blo.get("subtotal") is not None):
            sec_txt.append(f"{_h(str(blo.get('titulo') or ''))} · {_h(_fm(blo.get('subtotal')))}")
    sum_sec = f"<p style=\"font-size:6.5pt;color:#374151;margin:6px 0 4px 0\">{' &nbsp;|&nbsp; '.join(sec_txt)}</p>" if sec_txt else ""

    return f"""<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:pdf="http://www.xhtml2pdf.org/pdf">
<head><meta charset="UTF-8"/><title>{_h(formato_ccd)}</title>
<style type="text/css">
@page {{ size: letter; margin: 8mm 10mm 5mm 10mm; }}
</style></head>
<body style="margin:0;padding:4px;font-family:Arial,Helvetica,sans-serif;font-size:7.5pt;color:#111;">
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;{bd_blk};table-layout:fixed;">
<tr>
<td style="width:20%;{bd_blk};vertical-align:middle;padding:2px;text-align:center;background:#fff">
{logo_html}
</td>
<td style="width:48%;{bd_blk};vertical-align:middle;text-align:center;font-weight:bold;font-size:7.5pt;padding:3px 5px;line-height:1.1;">
INFORME DE AVANCE (GERENCIAL) — EJECUCIÓN DE OBRA
</td>
<td style="width:32%;{bd_blk};vertical-align:middle;text-align:center;padding:3px 5px;">
<div style="color:#1e3a8a;font-weight:bold;font-size:12pt;letter-spacing:0.3px;">{_h(formato_ccd)}</div>
<div style="font-size:8.5pt;color:#1e3a8a;font-weight:bold;">CCD · ClaraCore</div>
</td>
</tr>
<tr><td colspan="3" style="padding:0;border:none;">
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;{bd_blk};background:#fff">
<tr><td style="padding:2px 6px;border:none;">
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:none;">
<tr>
<td style="width:25%;padding:0 5px 2px 0;border:none;vertical-align:top;">
<div style="{lbl}">CONTRATO</div>
<div style="{und}">{_h(contrato.get("numero", ""))}</div>
</td>
<td style="width:25%;padding:0 5px 2px 0;border:none;vertical-align:top;">
<div style="{lbl}">FECHA DE EMISIÓN</div>
<div style="{und}">{_h(fecha_gen)}</div>
</td>
<td style="width:25%;padding:0 5px 2px 0;border:none;vertical-align:top;">
<div style="{lbl}">{_h(c3l)}</div>
<div style="{und}">{_h(c3v)}</div>
</td>
<td style="width:25%;padding:0 0 2px 0;border:none;vertical-align:top;">
<div style="{lbl}">{_h(c4l)}</div>
<div style="{und}">{_h(c4v)}</div>
</td>
</tr>
<tr>
<td colspan="2" style="padding:3px 5px 1px 0;border:none;vertical-align:top;">
<div style="{lbl}">CONTRATISTA</div>
<div style="{und}">{contratista_nom}{nit_en_valor}</div>
</td>
<td colspan="2" style="padding:3px 0 1px 0;border:none;vertical-align:top;">
<div style="{lbl}">INTERVENTORÍA</div>
<div style="{und}">{interv}</div>
</td>
</tr>
<tr>
<td colspan="4" style="padding:4px 5px 0 0;border:none;vertical-align:top;">
<div style="{lbl}">OBJETO</div>
<div style="border-bottom:1px solid #1f2937;font-size:7pt;padding:1px 0 2px 0;word-wrap:break-word">{_h(objeto)}</div>
</td>
</tr>
</table>
</td></tr>
</table>
</td></tr>
</table>
{sum_sec}
<div style="font-size:6.3pt;color:#4b5563;margin:4px 0 2px 0">Datos: sincronizados con SICOE Obra; costo = línea directa aprobada en interventoría, sin Excel intermedio.</div>
<table width="100%" cellspacing="0" cellpadding="0" class="cc001-tabla-ger" style="border-collapse:collapse;">
<thead><tr>{th_act}</tr></thead>
<tbody>
{tbody}
{tot_row}
</tbody>
</table>
<div class="ccd-cc001-firmas-wrap" style="margin-top:4mm;page-break-inside:avoid;">
<table class="ccd-cc001-firmas-tbl" style="width:100%;border-collapse:collapse" cellspacing="0" cellpadding="0">
<tr>
{elaboro_td}
{reviso_td}
{aprobo_td}
</tr>
</table>
</div>
<p style="font-size:6pt;color:#64748b;margin-top:6px;text-align:center;">{_h(pie)} · Generado ClaraCore · {_h(usuario_cargo)} · {_h(usuario_nombre)}</p>
</body></html>"""


def _html_informe_gerencia_cc_ger_001_matriz(
    contrato: dict,
    datos: Dict[str, Any],
    *,
    usuario_nombre: str,
    usuario_cargo: str,
    formato_ccd: str,
    ap_id: int,
    firma_cfg: Optional[Dict[str, Any]],
    elaboro_firma_data_uri: Optional[str],
    reviso_firma_data_uri: Optional[str],
    aprobo_firma_data_uri: Optional[str],
    elaboro_marca: Optional[Tuple[str, str, str, str]] = None,
    reviso_marca: Optional[Tuple[str, str, str, str]] = None,
    aprobo_marca: Optional[Tuple[str, str, str, str]] = None,
) -> str:
    """CC-GER-001: 4 columnas, horizontal, compacto; Obra/AIU y Ensayos/IVA con subtotales independientes."""
    bd = "border:0.4px solid #b8c5d0"
    bd_blk = "border:0.4px solid #9ca3af"
    fmt = formato_ccd
    est = _merge_estilo_pdf((firma_cfg or {}).get("estilo_pdf"), fmt)
    fc = firma_cfg or {}
    logo_html = _html_logo_contratista(contrato, compact=True, compact_box_height="0.9cm")
    fecha_gen = _fmt_informe_fecha_generacion()
    contratista_nom = _h(str(contrato.get("contratista") or ""))
    interv = _h(str(contrato.get("interventoria") or ""))
    nit_raw = str(contrato.get("nit") or "").strip()
    nit_en_valor = f' <span style="font-size:4.2pt;color:#444;">(NIT: {_h(nit_raw)})</span>' if nit_raw else ""
    # Encabezado compacto (una sola hoja): no reducir contenido, solo padding/tipos.
    lbl = "font-size:4.5pt;font-weight:bold;color:#111;text-transform:uppercase;letter-spacing:0.1px;padding-top:0;line-height:1.05;"
    und = "border-bottom:0.4px solid #4b5563;font-size:4.65pt;padding:0.5px 0 0.5px 0;margin-top:0;line-height:1.08;word-wrap:break-word;"
    # Bloque metadatos (CONTRATO…OBJETO, recuadro bajo título, no fila de logos): +20% altura / aire.
    _meta_h = 1.2
    _pye = 0.5 * _meta_h
    lbl_m = (
        f"font-size:4.5pt;font-weight:bold;color:#111;text-transform:uppercase;letter-spacing:0.1px;"
        f"padding-top:0;line-height:{1.05 * _meta_h:.2f};"
    )
    und_m = (
        f"border-bottom:0.4px solid #4b5563;font-size:4.65pt;padding:{_pye:.2f}px 0 {_pye:.2f}px 0;margin-top:0;"
        f"line-height:{1.08 * _meta_h:.2f};word-wrap:break-word;"
    )
    pad_m4 = f"padding:{_pye:.2f}px 2px {_pye:.2f}px 0"
    pad_m4l = f"padding:{_pye:.2f}px 0 {_pye:.2f}px 0"
    pad_m2l = f"padding:{_pye:.2f}px 3px {_pye:.2f}px 0"
    pad_mct1 = f"padding:{_pye:.2f}px 2px {_pye:.2f}px 0"
    pad_mct2 = f"padding:{_pye:.2f}px 0 {_pye:.2f}px 0"
    pad_mob = f"padding:{_pye:.2f}px 0 {_pye:.2f}px 3px"
    objeto = str(contrato.get("objeto") or "—")
    ap = (datos.get("acta_presente") or {}) or {}
    aa = (datos.get("acta_anterior") or {}) or {}
    val = (datos.get("validacion_misma_que_lista_actas") or {}) or {}
    tit_acta = f"RPO {ap.get('numero_rpo') or ap.get('consecutivo') or '—'}"
    if aa and aa.get("id"):
        subt_ref = f"RPO ant. {aa.get('numero_rpo') or aa.get('consecutivo') or '—'}"
    else:
        subt_ref = "RPO ant.: —"
    t = (datos.get("valor_total_acta") or datos.get("totales") or {}) or {}
    aiu_pac = float(datos.get("aiu_pactado") or 0) or 0.0
    iva_pac = float(datos.get("iva_pactado") or 0) or 0.0
    aiu_lbl = f"AIU ({(aiu_pac * 100):g} % contrato)"
    iva_lbl = f"IVA ({(iva_pac * 100):g} % contrato)"
    thead_bg = _sanitize_ccd_hex_color(est.get("thead_bg"), "#1e3a5f")
    reven = _sanitize_ccd_hex_color(est.get("row_even_bg"), "#f8fafc")
    rodd = _sanitize_ccd_hex_color(est.get("row_odd_bg"), "#eef2f7")
    sub_bg = _sanitize_ccd_hex_color(est.get("subtotal_bg"), "#bfdbfe")
    g_tit_blo = _sanitize_ccd_hex_color(est.get("ger_titulo_bloque_bg"), sub_bg)
    g_su_aiu = _sanitize_ccd_hex_color(est.get("ger_subtotal_obra_con_aiu_bg"), "#e0f2fe")
    g_ta_aiu = _sanitize_ccd_hex_color(est.get("ger_fila_tasa_aiu_bg"), "#dbeafe")
    g_cdu = _sanitize_ccd_hex_color(est.get("ger_cdirecto_mas_aiu_bg"), "#c7d8f0")
    g_post = _sanitize_ccd_hex_color(est.get("ger_filas_post_cdu_bg"), "#e8edf5")
    g_vo_aj = _sanitize_ccd_hex_color(est.get("ger_vtot_obra_ajustes_bg"), "#a8bfdb")
    g_su_iva = _sanitize_ccd_hex_color(est.get("ger_subtotal_obra_con_iva_bg"), "#e0f2fe")
    g_ta_iva = _sanitize_ccd_hex_color(est.get("ger_fila_tasa_iva_bg"), "#e8eeff")
    g_cdiva = _sanitize_ccd_hex_color(est.get("ger_cdirecto_mas_iva_bg"), "#d4dcf5")
    g_v_iva = _sanitize_ccd_hex_color(est.get("ger_vtot_obra_iva_bg"), "#c3d0f0")
    g_vacta = _sanitize_ccd_hex_color(est.get("ger_valor_total_acta_bg"), "#93c5fd")
    sec_tit = "#0c4a6e"
    # Grilla: +1 pt respecto a la base compacta original (antes se probó +2; una hoja: +1).
    _dpt = 1.0
    fs = f"{4.9 + _dpt}pt"
    fs_th = f"{5.5 + _dpt}pt"
    fs_th_sub = f"{4.0 + _dpt}pt"
    pd_cell = "0.6px 1.6px"

    def _th_encab_cabecera_rpo(ra: Optional[dict], *, sin_referencia: str) -> str:
        if not ra or not ra.get("id"):
            return f'<div style="line-height:1.1;font-size:{fs_th}">{_h(sin_referencia)}</div>'
        n = str(ra.get("numero_rpo") or ra.get("id") or "—")
        c = str(ra.get("consecutivo") or "").strip() or "—"
        fi0 = (ra.get("fecha_inicio") or "") or ""
        ff0 = (ra.get("fecha_fin") or "") or ""
        fi = (str(fi0)[:10] if fi0 else "—") or "—"
        ff = (str(ff0)[:10] if ff0 else "—") or "—"
        l1 = f"RPO {n} · cons. {c}"
        l2 = f"{fi} → {ff}"
        return (
            f'<div style="line-height:1.0;font-size:{fs_th}">{_h(l1)}</div>'
            f'<div style="line-height:1.0;font-size:{fs_th_sub};font-weight:600;opacity:0.95;padding-top:0">{_h(l2)}</div>'
        )

    # 10,2% c/u +15% de ancho → 11,73% c/u; capítulo el resto (xhtml2pdf: celdas + CSS nth-child).
    w_num = "11.73%"
    w_cap = "53.08%"  # 100 − 4×11,73%
    st_w_cap = f"width:{w_cap};max-width:{w_cap};min-width:0;box-sizing:border-box;"
    st_w_num = f"width:{w_num};max-width:{w_num};min-width:0;box-sizing:border-box;word-wrap:break-word;"
    colgrp = (
        f'<colgroup>'
        f'<col style="{st_w_cap}" />'
        f'<col style="{st_w_num}" />'
        f'<col style="{st_w_num}" />'
        f'<col style="{st_w_num}" />'
        f'<col style="{st_w_num}" />'
        f"</colgroup>"
    )
    th = (
        f'<th style="{st_w_cap}{bd};background:{thead_bg};color:#fff;padding:0.5px 1px;font-size:{fs_th};line-height:1.05">'
        f"Capítulo</th>"
        f'<th style="{st_w_num}{bd};background:{thead_bg};color:#fff;padding:0.5px 0;font-size:{fs_th};line-height:1.05;text-align:center;vertical-align:middle">'
        f"Acta anterior</th>"
        f'<th style="{st_w_num}{bd};background:{thead_bg};color:#fff;padding:0.5px 0;font-size:{fs_th};line-height:1.05;text-align:center;vertical-align:middle">'
        f"Presente acta</th>"
        f'<th style="{st_w_num}{bd};background:{thead_bg};color:#fff;padding:0.5px 0;font-size:{fs_th};line-height:1.05">'
        f"Pendientes interventoría</th>"
        f'<th style="{st_w_num}{bd};background:{thead_bg};color:#fff;padding:0.5px 0;font-size:{fs_th};line-height:1.05">'
        f"Rechazados interventoría</th>"
    )
    # Sin max-width:0 (provocaba que la 1.ª col se colapsara y las numéricas comían el ancho en el PDF).
    td_cap = f"{st_w_cap}word-wrap:break-word;overflow-wrap:break-word;white-space:normal;{bd}"
    td_num = f"{st_w_num}{bd}"

    def _row_dat(r: Dict[str, Any], i: int) -> str:
        rbg = reven if i % 2 == 0 else rodd
        cap = str(r.get("capitulo") or "—")
        cshow = cap
        return (
            f'<tr style="background:{rbg}">'
            f'<td style="{td_cap};padding:{pd_cell};font-size:{fs};line-height:1.1">{_h(cshow)}</td>'
            f'<td style="{td_num};padding:{pd_cell};font-size:{fs};line-height:1.05;text-align:right">{_fm(float(r.get("c1") or 0))}</td>'
            f'<td style="{td_num};padding:{pd_cell};font-size:{fs};line-height:1.05;text-align:right">{_fm(float(r.get("c2") or 0))}</td>'
            f'<td style="{td_num};padding:{pd_cell};font-size:{fs};line-height:1.05;text-align:right">{_fm(float(r.get("c3") or 0))}</td>'
            f'<td style="{td_num};padding:{pd_cell};font-size:{fs};line-height:1.05;text-align:right">{_fm(float(r.get("c4") or 0))}</td>'
            f"</tr>"
        )

    bdy: list = []
    bloques = datos.get("filas_por_bloque")
    if isinstance(bloques, list) and bloques:
        for j, bsec in enumerate(bloques):
            if not isinstance(bsec, dict):
                continue
            titb = str(bsec.get("titulo") or "")
            bdy.append(
                f'<tr><td colspan="5" style="{bd};background:{g_tit_blo};color:{sec_tit};font-size:{4.7 + _dpt}pt;'
                f'font-weight:800;padding:0.5px 1px;">{_h(titb)}</td></tr>'
            )
            for i, frow in enumerate(bsec.get("filas") or []):
                if not isinstance(frow, dict):
                    continue
                bdy.append(_row_dat(frow, (j * 200) + i))
            st = bsec.get("subtotal") or {}
            st_lbl = "Subtotal"
            st_row_bg = g_su_aiu
            if bsec.get("id") == "obra":
                st_lbl = "Subtotal Obra con AIU"
                st_row_bg = g_su_aiu
            elif bsec.get("id") == "ensayos":
                st_lbl = "Subtotal Obra con IVA"
                st_row_bg = g_su_iva
            bdy.append(
                f'<tr style="background:{st_row_bg}">'
                f'<td style="{td_cap};font-size:{4.8 + _dpt}pt;font-weight:800;text-align:left;padding:{pd_cell}">{_h(st_lbl)}</td>'
                f'<td style="{td_num};font-size:{4.8 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">{_fm(float(st.get("c1") or 0))}</td>'
                f'<td style="{td_num};font-size:{4.8 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">{_fm(float(st.get("c2") or 0))}</td>'
                f'<td style="{td_num};font-size:{4.8 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">{_fm(float(st.get("c3") or 0))}</td>'
                f'<td style="{td_num};font-size:{4.8 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">{_fm(float(st.get("c4") or 0))}</td>'
                f"</tr>"
            )
            f_aiu = bsec.get("fila_aiu")
            f_cd_aiu = bsec.get("fila_costo_directo_mas_aiu")
            if bsec.get("id") == "obra" and isinstance(f_aiu, dict):
                bdy.append(
                    f'<tr style="background:{g_ta_aiu}">'
                    f'<td style="{td_cap};font-size:{4.6 + _dpt}pt;font-weight:700;text-align:left;padding:{pd_cell}">'
                    f"{_h(aiu_lbl)}</td>"
                    f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:700;text-align:right;padding:{pd_cell}">'
                    f'{_fm(float(f_aiu.get("c1") or 0))}</td>'
                    f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:700;text-align:right;padding:{pd_cell}">'
                    f'{_fm(float(f_aiu.get("c2") or 0))}</td>'
                    f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:700;text-align:right;padding:{pd_cell}">'
                    f'{_fm(float(f_aiu.get("c3") or 0))}</td>'
                    f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:700;text-align:right;padding:{pd_cell}">'
                    f'{_fm(float(f_aiu.get("c4") or 0))}</td>'
                    f"</tr>"
                )
            if bsec.get("id") == "obra" and isinstance(f_cd_aiu, dict):
                bdy.append(
                    f'<tr style="background:{g_cdu}">'
                    f'<td style="{td_cap};font-size:{4.6 + _dpt}pt;font-weight:800;text-align:left;padding:{pd_cell}">'
                    f"Costo Directo + AIU</td>"
                    f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">'
                    f'{_fm(float(f_cd_aiu.get("c1") or 0))}</td>'
                    f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">'
                    f'{_fm(float(f_cd_aiu.get("c2") or 0))}</td>'
                    f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">'
                    f'{_fm(float(f_cd_aiu.get("c3") or 0))}</td>'
                    f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">'
                    f'{_fm(float(f_cd_aiu.get("c4") or 0))}</td>'
                    f"</tr>"
                )
            for f_aux in bsec.get("filas_tras_costo_directo_mas_aiu") or []:
                if not isinstance(f_aux, dict) or not f_aux.get("label"):
                    continue
                lab2 = str(f_aux.get("label") or "—")
                fx_id = str(f_aux.get("id") or "")
                fxb = g_vo_aj if fx_id == "vtot_aj" else g_post
                c1s = "—" if f_aux.get("c1") is None else _fm(float(f_aux.get("c1") or 0.0))
                c2s = "—" if f_aux.get("c2") is None else _fm(float(f_aux.get("c2") or 0.0))
                c3s = "—" if f_aux.get("c3") is None else _fm(float(f_aux.get("c3") or 0.0))
                c4s = "—" if f_aux.get("c4") is None else _fm(float(f_aux.get("c4") or 0.0))
                wfx = "800" if fx_id == "vtot_aj" else "700"
                bdy.append(
                    f'<tr style="background:{fxb}">'
                    f'<td style="{td_cap};font-size:{4.4 + _dpt}pt;font-weight:{wfx};text-align:left;padding:{pd_cell}">'
                    f"{_h(lab2)}</td>"
                    f'<td style="{td_num};font-size:{4.4 + _dpt}pt;font-weight:{wfx};text-align:right;padding:{pd_cell}">'
                    f"{c1s}</td>"
                    f'<td style="{td_num};font-size:{4.4 + _dpt}pt;font-weight:{wfx};text-align:right;padding:{pd_cell}">'
                    f"{c2s}</td>"
                    f'<td style="{td_num};font-size:{4.4 + _dpt}pt;font-weight:{wfx};text-align:right;padding:{pd_cell}">'
                    f"{c3s}</td>"
                    f'<td style="{td_num};font-size:{4.4 + _dpt}pt;font-weight:{wfx};text-align:right;padding:{pd_cell}">'
                    f"{c4s}</td>"
                    f"</tr>"
                )
            f_iva = bsec.get("fila_iva")
            f_vt_iva = bsec.get("fila_valor_total_obra_iva")
            if bsec.get("id") == "ensayos" and isinstance(f_iva, dict):
                bdy.append(
                    f'<tr style="background:{g_ta_iva}">'
                    f'<td style="{td_cap};font-size:{4.6 + _dpt}pt;font-weight:700;text-align:left;padding:{pd_cell}">'
                    f"{_h(iva_lbl)}</td>"
                    f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:700;text-align:right;padding:{pd_cell}">'
                    f'{_fm(float(f_iva.get("c1") or 0))}</td>'
                    f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:700;text-align:right;padding:{pd_cell}">'
                    f'{_fm(float(f_iva.get("c2") or 0))}</td>'
                    f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:700;text-align:right;padding:{pd_cell}">'
                    f'{_fm(float(f_iva.get("c3") or 0))}</td>'
                    f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:700;text-align:right;padding:{pd_cell}">'
                    f'{_fm(float(f_iva.get("c4") or 0))}</td>'
                    f"</tr>"
                )
            if bsec.get("id") == "ensayos" and isinstance(f_vt_iva, dict):
                bdy.append(
                    f'<tr style="background:{g_v_iva}">'
                    f'<td style="{td_cap};font-size:{4.6 + _dpt}pt;font-weight:800;text-align:left;padding:{pd_cell}">'
                    f"VALOR TOTAL OBRA CON IVA</td>"
                    f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">'
                    f'{_fm(float(f_vt_iva.get("c1") or 0))}</td>'
                    f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">'
                    f'{_fm(float(f_vt_iva.get("c2") or 0))}</td>'
                    f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">'
                    f'{_fm(float(f_vt_iva.get("c3") or 0))}</td>'
                    f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">'
                    f'{_fm(float(f_vt_iva.get("c4") or 0))}</td>'
                    f"</tr>"
                )
    else:
        filas = datos.get("filas_orden_capitulo") or []
        for i, row in enumerate(filas):
            if not isinstance(row, dict):
                continue
            bdy.append(_row_dat(row, i))
    tbody = "".join(bdy) if bdy else (
        f'<tr><td colspan="5" style="{bd};padding:4px;font-size:{6 + _dpt}pt;color:#6b7280">Sin filas SICOE.</td></tr>'
    )
    tot_tr = (
        f'<tr style="background:{g_vacta}">'
        f'<td style="{td_cap};padding:{pd_cell};font-size:{4.8 + _dpt}pt;font-weight:800">VALOR TOTAL ACTA</td>'
        f'<td style="{td_num};font-size:{4.8 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">{_fm(float(t.get("c1") or 0))}</td>'
        f'<td style="{td_num};font-size:{4.8 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">{_fm(float(t.get("c2") or 0))}</td>'
        f'<td style="{td_num};font-size:{4.8 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">{_fm(float(t.get("c3") or 0))}</td>'
        f'<td style="{td_num};font-size:{4.8 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">{_fm(float(t.get("c4") or 0))}</td>'
        f"</tr>"
    )
    ver = (datos.get("verificacion_total") or {}) or {}
    tot_cd = (ver.get("totales_cd_columnas") or {}) or {}
    cd_c1 = float(tot_cd.get("c1") or 0)
    cd_c2 = float(tot_cd.get("c2") or 0)
    cd_c3 = float(tot_cd.get("c3") or 0)
    cd_c4 = float(tot_cd.get("c4") or 0)
    tot_plat = float(ver.get("total_reportado_plataforma") or 0)
    suma4 = float(ver.get("suma_cuatro_columnas") or (cd_c1 + cd_c2 + cd_c3 + cd_c4))
    diff_v = float(ver.get("diferencia") if ver.get("diferencia") is not None else (tot_plat - suma4))
    n_noval = int(ver.get("registros_no_valorizables") or 0)
    tot_cd_tr = (
        f'<tr style="background:{g_cdu}">'
        f'<td style="{td_cap};padding:{pd_cell};font-size:{4.7 + _dpt}pt;font-weight:800">TOTAL GENERAL (costo directo)</td>'
        f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">{_fm(cd_c1)}</td>'
        f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">{_fm(cd_c2)}</td>'
        f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">{_fm(cd_c3)}</td>'
        f'<td style="{td_num};font-size:{4.7 + _dpt}pt;font-weight:800;text-align:right;padding:{pd_cell}">{_fm(cd_c4)}</td>'
        f"</tr>"
    )
    ver_html = (
        f'<div style="margin:2px 0 4px 0;padding:3px 5px;border:0.4px solid #f59e0b;background:#fffbeb;'
        f'font-size:{4.4 + _dpt}pt;line-height:1.25;color:#92400e;">'
        f'<b>Verificación total reportado:</b> plataforma {_h(_fm(tot_plat))} · '
        f'suma 4 columnas {_h(_fm(suma4))} · diferencia {_h(_fm(diff_v))}'
        f'{" · OK" if abs(diff_v) < 0.5 else " · REVISAR"}'
        f'<br/><b>No valorizables</b> (sin ítem o sin cruce listado): {n_noval} registro(s) — no suman.</div>'
    )
    v_a = val.get("cascade_acta_anterior_cdirecto")
    s_ant = _h(_fm(float(v_a))) if v_a is not None else "—"
    s_acc = _h(_fm(float(val.get("cascade_acumulado_todas_las_rpo_cdirecto") or 0)))
    s_pr = _h(_fm(float(val.get("cascade_acta_presente_cdirecto_lista") or 0)))
    vline = f"Presente (lista actas) CD: {s_pr} · RPO ant. CD: {s_ant} · Acum. CD: {s_acc}"
    elaboro_n = _h(str(fc.get("elaboro_nombre") or "").strip() or "—")
    elaboro_c = _h(str(fc.get("elaboro_cargo") or "").strip() or "—")
    reviso_n = _h(str(fc.get("reviso_nombre") or "").strip() or "—")
    reviso_c = _h(str(fc.get("reviso_cargo") or "").strip() or "—")
    aprobo_n = _h(str(fc.get("aprobo_nombre") or "").strip() or "—")
    aprobo_c = _h(str(fc.get("aprobo_cargo") or "").strip() or "—")
    pie2 = f"Firmas CCD · {tit_acta} · {vline}"
    em = elaboro_marca or ("", "", "", "")
    rm = reviso_marca or ("", "", "", "")
    am = aprobo_marca or ("", "", "", "")
    elaboro_td = _html_cc_sub_td_firma_columna(
        bd, "Elaboró:", elaboro_n, elaboro_c, elaboro_firma_data_uri, memoria_compact=True,
        marca_nombre=em[0], marca_cargo=em[1], marca_fecha=em[2], marca_hora=em[3],
    )
    reviso_td = _html_cc_sub_td_firma_columna(
        bd, "Revisó:", reviso_n, reviso_c, reviso_firma_data_uri, memoria_compact=True,
        marca_nombre=rm[0], marca_cargo=rm[1], marca_fecha=rm[2], marca_hora=rm[3],
    )
    aprobo_td = _html_cc_sub_td_firma_columna(
        bd, "Aprobó:", aprobo_n, aprobo_c, aprobo_firma_data_uri, memoria_compact=True,
        marca_nombre=am[0], marca_cargo=am[1], marca_fecha=am[2], marca_hora=am[3],
    )
    return f"""<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:pdf="http://www.xhtml2pdf.org/pdf">
<head><meta charset="UTF-8"/><title>{_h(formato_ccd)}</title>
<style type="text/css">
@page {{ size: letter landscape; margin: 2.8mm 3.2mm 2.8mm 3.2mm; }}
th, td {{ word-wrap: break-word; }}
table.cc-ger-mat {{ table-layout: fixed; width: 100%; border-collapse: collapse; page-break-inside: auto; }}
table.cc-ger-mat th, table.cc-ger-mat td {{ box-sizing: border-box; }}
/* xhtml2pdf a veces ignora colgroup: reforzar anchos (mismos % que celdas). */
table.cc-ger-mat th:nth-child(1), table.cc-ger-mat td:nth-child(1) {{ width: {w_cap} !important; max-width: {w_cap} !important; }}
table.cc-ger-mat th:nth-child(2), table.cc-ger-mat td:nth-child(2),
table.cc-ger-mat th:nth-child(3), table.cc-ger-mat td:nth-child(3),
table.cc-ger-mat th:nth-child(4), table.cc-ger-mat td:nth-child(4),
table.cc-ger-mat th:nth-child(5), table.cc-ger-mat td:nth-child(5) {{ width: {w_num} !important; max-width: {w_num} !important; }}
</style></head>
<body style="margin:0;padding:0;font-family:Arial,Helvetica,sans-serif;font-size:4.8pt;color:#0f172a;">
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;{bd_blk};table-layout:fixed">
<tr>
<td style="width:13%;{bd_blk};vertical-align:middle;padding:0;text-align:center;background:#fff">
{logo_html}
</td>
<td style="width:55%;{bd_blk};vertical-align:middle;text-align:center;font-weight:bold;font-size:5.05pt;padding:0 2px;line-height:1.04;">
INFORME DE AVANCE (GERENCIAL) — EJECUCIÓN DE OBRA
</td>
<td style="width:32%;{bd_blk};vertical-align:middle;text-align:center;padding:0 1px;">
<div style="color:#1d4ed8;font-weight:800;font-size:4.4pt;letter-spacing:0.1px;line-height:1.02;">{_h(formato_ccd)}</div>
<div style="font-size:3.1pt;color:#1d4ed8;font-weight:700;line-height:1.0">CCD · ClaraCore</div>
</td>
</tr>
</table>
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;{bd_blk};background:#fff">
<tr>
<td style="padding:0;border:none">
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:none">
<tr>
<td style="width:25%;{pad_m4};border:none;vertical-align:top">
<div style="{lbl_m}">CONTRATO</div>
<div style="{und_m}">{_h(str(contrato.get("numero") or ""))}</div>
</td>
<td style="width:25%;{pad_m4};border:none;vertical-align:top">
<div style="{lbl_m}">FECHA DE EMISIÓN</div>
<div style="{und_m}">{_h(fecha_gen)}</div>
</td>
<td style="width:25%;{pad_m4};border:none;vertical-align:top">
<div style="{lbl_m}">ACTA VIGENTE</div>
<div style="{und_m}">{_h(tit_acta)}</div>
</td>
<td style="width:25%;{pad_m4l};border:none;vertical-align:top">
<div style="{lbl_m}">ACTA ANTERIOR</div>
<div style="{und_m}">{_h(subt_ref)}</div>
</td>
</tr>
</table>
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:none;margin:0;table-layout:fixed">
<tr>
<td style="width:50%;border:none;vertical-align:top;{pad_m2l}">
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:none;table-layout:fixed">
<tr>
<td style="width:50%;{pad_mct1};border:none;vertical-align:top">
<div style="{lbl_m}">CONTRATISTA</div>
<div style="{und_m}">{contratista_nom}{nit_en_valor}</div>
</td>
<td style="width:50%;{pad_mct2};border:none;vertical-align:top">
<div style="{lbl_m}">INTERVENTORÍA</div>
<div style="{und_m}">{interv}</div>
</td>
</tr>
</table>
</td>
<td style="width:50%;border:none;border-left:0.4px solid #b8c5d0;vertical-align:top;{pad_mob}">
<div style="{lbl_m}">OBJETO</div>
<div style="{und_m}">{_h(objeto)}</div>
</td>
</tr>
</table>
</td>
</tr>
</table>
<div style="font-size:3.25pt;color:#334155;padding:0 1px 0.5px 1px;line-height:1.1">{_h(pie2)}</div>
<table width="100%" style="border-collapse:collapse" cellspacing="0" cellpadding="0" class="cc-ger-mat">
{colgrp}
<thead><tr>{th}</tr></thead>
<tbody>{tbody}{tot_cd_tr}{tot_tr}</tbody>
</table>
{ver_html}
<div style="margin-top:0;page-break-inside:avoid">
<table style="width:100%;border-collapse:collapse;font-size:3.45pt" cellspacing="0" cellpadding="0">
<tr>
{elaboro_td}
{reviso_td}
{aprobo_td}
</tr>
</table>
</div>
<div style="font-size:3.0pt;color:#64748b;padding-top:0">ClaraCore · {_h(usuario_cargo)} · {_h(usuario_nombre)}</div>
</body></html>"""


def _pdf_bytes_informe_gerencia_pareja(
    contrato_id: int,
    acta_presente_id: int,
    acta_anterior_id: Optional[int],
    current_user: dict,
) -> bytes:
    if not _acta_pertenece_contrato(contrato_id, acta_presente_id):
        raise HTTPException(404, "Acta (presente) no encontrada en este contrato")
    a_ant = int(acta_anterior_id) if acta_anterior_id is not None else None
    if a_ant is not None and (
        not _acta_pertenece_contrato(contrato_id, a_ant) or a_ant == int(acta_presente_id)
    ):
        raise HTTPException(400, "Acta de referencia no pertenece al contrato o es la misma que el acta presente")
    ap = int(acta_presente_id)
    contrato = _row(
        "contratos", "id, numero, objeto, contratista, nit, interventoria, logo_contratista", id=contrato_id
    )
    if not contrato:
        raise HTTPException(404, "Contrato no encontrado")
    acta_p = _acta_cab_gerencia(ap)
    if not acta_p.get("id"):
        raise HTTPException(404, "Acta (presente) no encontrada")
    acta_ref = _acta_cab_gerencia(a_ant) if a_ant is not None else None
    ids: List[int] = [ap]
    if a_ant is not None:
        ids.append(a_ant)
    rmap = rpo_conciliacion_por_contrato(_sb, contrato_id, ids)
    d_p = rmap.get(ap) or _rpo_gerencia_vacio()
    d_a: Optional[dict] = None
    if a_ant is not None:
        d_a = rmap.get(int(a_ant)) or _rpo_gerencia_vacio()
    u = current_user if isinstance(current_user, dict) else dict(current_user)
    un = f"{u.get('nombre','')} {u.get('apellidos','')}".strip() or "—"
    uc = u.get("cargo_nombre", "—") or "—"
    fmtc = CODIGO_FORMATO_CCD_CC_GER_001
    firma_cfg = _get_firma_cfg_para_documento(contrato_id, fmtc, contexto_tipo="acta_rpo", contexto_id=ap)
    fc2 = firma_cfg or {}
    e_uid2 = _opt_usuario_id(fc2.get("elaboro_usuario_id"))
    r_uid2 = _opt_usuario_id(fc2.get("reviso_usuario_id"))
    a_uid2 = _opt_usuario_id(fc2.get("aprobo_usuario_id"))
    enom2 = str(fc2.get("elaboro_nombre") or "").strip()
    rnom2 = str(fc2.get("reviso_nombre") or "").strip()
    anom2 = str(fc2.get("aprobo_nombre") or "").strip()
    el_ur = _firma_data_uri_para_slot_contexto(
        contrato_id, "acta_rpo", ap, fmtc, "elaboro", e_uid2, enom2, current_user
    )
    re_ur = _firma_data_uri_para_slot_contexto(
        contrato_id, "acta_rpo", ap, fmtc, "reviso", r_uid2, rnom2, current_user
    )
    ap_ur = _firma_data_uri_para_slot_contexto(
        contrato_id, "acta_rpo", ap, fmtc, "aprobo", a_uid2, anom2, current_user
    )
    el_mk = _ccd_marca_detalle_slot_contexto(contrato_id, "acta_rpo", ap, fmtc, "elaboro")
    re_mk = _ccd_marca_detalle_slot_contexto(contrato_id, "acta_rpo", ap, fmtc, "reviso")
    ap_mk = _ccd_marca_detalle_slot_contexto(contrato_id, "acta_rpo", ap, fmtc, "aprobo")
    html = _html_informe_gerencia_cc_ger_001(
        contrato,
        acta_p,
        acta_ref,
        d_p,
        d_a,
        usuario_nombre=un,
        usuario_cargo=uc,
        formato_ccd=fmtc,
        contexto_tipo="acta_rpo",
        contexto_id=ap,
        firma_cfg=firma_cfg,
        elaboro_firma_data_uri=el_ur,
        reviso_firma_data_uri=re_ur,
        aprobo_firma_data_uri=ap_ur,
        elaboro_marca=el_mk,
        reviso_marca=re_mk,
        aprobo_marca=ap_mk,
    )
    return _to_pdf(html)


def _pdf_bytes_informe_gerencia_matriz(
    contrato_id: int,
    current_user: dict,
    acta_presente_override: Optional[int] = None,
    datos: Optional[Dict[str, Any]] = None,
) -> bytes:
    if datos is None:
        datos = _construir_datos_informe_gerencia_matriz(contrato_id, acta_presente_override)
    ap = datos.get("acta_presente") or {}
    ap_id = int(ap.get("id") or 0)
    if not ap_id:
        raise HTTPException(404, "No se pudo determinar el acta presente")
    contrato = _row(
        "contratos", "id, numero, objeto, contratista, nit, interventoria, logo_contratista", id=contrato_id
    )
    if not contrato:
        raise HTTPException(404, "Contrato no encontrado")
    u = current_user if isinstance(current_user, dict) else dict(current_user)
    un = f"{u.get('nombre','')} {u.get('apellidos','')}".strip() or "—"
    uc = u.get("cargo_nombre", "—") or "—"
    fmtc = CODIGO_FORMATO_CCD_CC_GER_001
    firma_cfg = _get_firma_cfg_para_documento(contrato_id, fmtc, contexto_tipo="acta_rpo", contexto_id=ap_id)
    fc2 = firma_cfg or {}
    e_uid2 = _opt_usuario_id(fc2.get("elaboro_usuario_id"))
    r_uid2 = _opt_usuario_id(fc2.get("reviso_usuario_id"))
    a_uid2 = _opt_usuario_id(fc2.get("aprobo_usuario_id"))
    enom2 = str(fc2.get("elaboro_nombre") or "").strip()
    rnom2 = str(fc2.get("reviso_nombre") or "").strip()
    anom2 = str(fc2.get("aprobo_nombre") or "").strip()
    el_ur = re_ur = ap_ur = None
    with ThreadPoolExecutor(max_workers=3) as _pool:
        fut_el = _pool.submit(
            _firma_data_uri_para_slot_contexto,
            contrato_id, "acta_rpo", ap_id, fmtc, "elaboro", e_uid2, enom2, current_user,
        )
        fut_re = _pool.submit(
            _firma_data_uri_para_slot_contexto,
            contrato_id, "acta_rpo", ap_id, fmtc, "reviso", r_uid2, rnom2, current_user,
        )
        fut_ap = _pool.submit(
            _firma_data_uri_para_slot_contexto,
            contrato_id, "acta_rpo", ap_id, fmtc, "aprobo", a_uid2, anom2, current_user,
        )
        el_ur = fut_el.result()
        re_ur = fut_re.result()
        ap_ur = fut_ap.result()
    el_mk = _ccd_marca_detalle_slot_contexto(contrato_id, "acta_rpo", ap_id, fmtc, "elaboro")
    re_mk = _ccd_marca_detalle_slot_contexto(contrato_id, "acta_rpo", ap_id, fmtc, "reviso")
    ap_mk = _ccd_marca_detalle_slot_contexto(contrato_id, "acta_rpo", ap_id, fmtc, "aprobo")
    html = _html_informe_gerencia_cc_ger_001_matriz(
        contrato,
        datos,
        usuario_nombre=un,
        usuario_cargo=uc,
        formato_ccd=fmtc,
        ap_id=ap_id,
        firma_cfg=firma_cfg,
        elaboro_firma_data_uri=el_ur,
        reviso_firma_data_uri=re_ur,
        aprobo_firma_data_uri=ap_ur,
        elaboro_marca=el_mk,
        reviso_marca=re_mk,
        aprobo_marca=ap_mk,
    )
    return _to_pdf(html)


def _generar_pdf_bytes_corte_sub_desde_ctx(
    ctx: Dict[str, Any],
    contrato_id: int,
    corte_id: int,
    current_user: Optional[dict] = None,
) -> bytes:
    """Mismo PDF que la vista previa CC-SUB-001. Firmas en Elaboró/Revisó según usuarios configurados y registros por corte."""
    contrato = ctx["contrato"]
    sub = ctx["sub"]
    corte = ctx["corte"]
    items = ctx["items"]
    total_costo = ctx["total_costo"]
    usuario_nombre = ctx["usuario_nombre"]
    usuario_cargo = ctx["usuario_cargo"]
    firma_cfg = _get_firma_cfg_para_documento(contrato_id, CODIGO_FORMATO_CCD_CC_SUB_001, corte_id=corte_id)
    fmt001 = CODIGO_FORMATO_CCD_CC_SUB_001
    e_uid = _opt_usuario_id(firma_cfg.get("elaboro_usuario_id"))
    r_uid = _opt_usuario_id(firma_cfg.get("reviso_usuario_id"))
    enom = str(firma_cfg.get("elaboro_nombre") or "").strip()
    rnom = str(firma_cfg.get("reviso_nombre") or "").strip()
    elaboro_firma_uri = _firma_data_uri_para_slot_corte(
        contrato_id, corte_id, fmt001, "elaboro", e_uid, enom, current_user
    )
    reviso_firma_uri = _firma_data_uri_para_slot_corte(
        contrato_id, corte_id, fmt001, "reviso", r_uid, rnom, current_user
    )
    elaboro_marca = _ccd_marca_detalle_slot_corte(corte_id, fmt001, "elaboro")
    reviso_marca = _ccd_marca_detalle_slot_corte(corte_id, fmt001, "reviso")
    _conc = ctx.get("conciliacion") or {}
    sin_validacion = bool(ctx.get("sin_validacion"))
    # Leyenda «Sin validación…» tiene prioridad; el banner de desarrollador
    # (sin conciliar) solo si no se pidió esa consulta explícita.
    vista_sin_conciliar = (not sin_validacion) and str(_conc.get("estado") or "") != "enviado"

    errs: list[str] = []
    pdf_bytes: bytes | None = None
    for name, fn in (
        (
            "v1_plana",
            lambda: _html_cc_sub_v1_plain(
                contrato,
                sub,
                corte,
                items,
                total_costo,
                usuario_nombre,
                usuario_cargo,
                firma_cfg=firma_cfg,
                elaboro_firma_data_uri=elaboro_firma_uri,
                reviso_firma_data_uri=reviso_firma_uri,
                aiu_resumen=ctx.get("aiu_resumen"),
                otros_conceptos=ctx.get("otros_conceptos") or [],
                gran_total=ctx.get("gran_total"),
                amortizacion=ctx.get("amortizacion"),
                items_sin_precio=ctx.get("items_sin_precio") or [],
                vista_sin_conciliar=vista_sin_conciliar,
                sin_validacion_sub=sin_validacion,
                resumen_4cols=ctx.get("resumen_4cols"),
                elaboro_marca=elaboro_marca,
                reviso_marca=reviso_marca,
            ),
        ),
        ("modo_seguro", lambda: _html_corte_sub_fallback(contrato, sub, corte, items, total_costo, usuario_nombre, usuario_cargo)),
        ("minima", lambda: _html_corte_sub_minima(
            contrato, sub, corte, items, total_costo, usuario_nombre, usuario_cargo, "prev", "prev",
        )),
    ):
        try:
            pdf_bytes = _to_pdf(fn())
            break
        except Exception as e:
            errs.append(f"{name}:{e!s}"[:220])
            _log.warning("pdf_corte_sub falló %s: %s", name, e)

    if pdf_bytes is None:
        try:
            html_last = _html_cc_sub_v1_plain(
                contrato,
                sub,
                corte,
                items,
                total_costo,
                usuario_nombre,
                usuario_cargo,
                firma_cfg=firma_cfg,
                elaboro_firma_data_uri=elaboro_firma_uri,
                reviso_firma_data_uri=reviso_firma_uri,
                aiu_resumen=ctx.get("aiu_resumen"),
                otros_conceptos=ctx.get("otros_conceptos") or [],
                gran_total=ctx.get("gran_total"),
                amortizacion=ctx.get("amortizacion"),
                items_sin_precio=ctx.get("items_sin_precio") or [],
                vista_sin_conciliar=vista_sin_conciliar,
                sin_validacion_sub=sin_validacion,
                resumen_4cols=ctx.get("resumen_4cols"),
                elaboro_marca=elaboro_marca,
                reviso_marca=reviso_marca,
            )
            pdf_bytes = _to_pdf_corte_garantizado(html_last)
        except Exception as e:
            _log.exception("pdf_corte_sub: sin PDF tras cadena de respaldo")
            raise HTTPException(
                status_code=500,
                detail="PDF corte: " + " | ".join(errs)[:900] + f" | garantizado: {e!s}"[:1200],
            ) from e
    return pdf_bytes


def _merge_pdf_bytes(parte_principal: bytes, parte_anexa: bytes) -> bytes:
    return _merge_pdf_bytes_list([parte_principal, parte_anexa])


def _merge_pdf_bytes_list(partes: List[bytes]) -> bytes:
    from pypdf import PdfReader, PdfWriter
    w = PdfWriter()
    for parte in partes:
        if not parte:
            continue
        for page in PdfReader(io.BytesIO(parte)).pages:
            w.add_page(page)
    try:
        w.compress_identical_objects()
    except Exception as exc:
        _log.debug("compress_identical_objects: %s", exc)
    out = io.BytesIO()
    w.write(out)
    return out.getvalue()


def _merge_pdf_bytes_tree(partes: List[bytes]) -> bytes:
    """Fusiona muchos PDFs en árbol (menos picos de RAM que un solo merge gigante)."""
    chunk = [p for p in partes if p]
    if not chunk:
        return b""
    if len(chunk) == 1:
        return chunk[0]
    while len(chunk) > 1:
        next_lvl: List[bytes] = []
        for i in range(0, len(chunk), 12):
            next_lvl.append(_merge_pdf_bytes_list(chunk[i : i + 12]))
        chunk = next_lvl
    return chunk[0]


def _attachment_pdf_con_pagina_sello_usuario(
    pdf_main: bytes,
    current_user: dict,
    *,
    titulo_doc: str,
    formato_ccd: str,
    contrato_numero: str,
    nombre_archivo_pdf: str,
) -> Response:
    """
    Anexa la página de sello ClaraCore (firma de perfil, fecha, SHA-256 del PDF previo).
    Misma lógica que corte CC-SUB-001 /con-sello-firma.
    """
    uid = int(current_user.get("sub") or 0)
    if not uid:
        raise HTTPException(status_code=401, detail="Debes iniciar sesión para descargar el PDF firmado.")

    digest = hashlib.sha256(pdf_main).hexdigest()
    ufir = _usuario_datos_firma_sello(uid)
    if not ufir.get("firma_imagen_url"):
        raise HTTPException(
            status_code=400,
            detail="Configura tu imagen de firma en Perfil antes de descargar el PDF con sello.",
        )
    try:
        img_uri = _fetch_img_data_uri(ufir["firma_imagen_url"])
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"No se pudo cargar la imagen de firma: {e!s}") from e

    tz = ZoneInfo("America/Bogota")
    ahora = datetime.now(tz)
    cuando = ahora.strftime("%Y-%m-%d %H:%M:%S %Z")

    html_sello = _html_pagina_sello_firma_claracore(
        titulo_doc=str(titulo_doc or "")[:280],
        digest_sha256_hex=digest,
        cuando_bogota=cuando,
        contrato_numero=str(contrato_numero or ""),
        formato_ccd=formato_ccd,
        nombre_firmante=ufir["nombre_completo"],
        cargo_firmante=ufir["cargo"],
        img_data_uri=img_uri,
    )
    pdf_sello = _to_pdf(html_sello)
    out = _merge_pdf_bytes(pdf_main, pdf_sello)
    base = nombre_archivo_pdf.strip() or "documento.pdf"
    fname = _safe_filename_pdf(
        (base[:-4] + "_firmado.pdf") if base.lower().endswith(".pdf") else (base + "_firmado.pdf")
    )
    return Response(
        content=out,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{fname}"',
            "Content-Length": str(len(out)),
            "Cache-Control": "no-store",
        },
    )


def _usuario_datos_firma_sello(uid: int) -> Dict[str, Any]:
    rows = _sb.table("usuarios").select("nombre, apellidos, firma_imagen_url, cargo_id").eq("id", uid).limit(1).execute().data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    row = rows[0]
    cargo_nom = "—"
    cid = row.get("cargo_id")
    if cid:
        cr = _sb.table("cargos").select("nombre").eq("id", cid).limit(1).execute().data or []
        if cr:
            cargo_nom = str(cr[0].get("nombre") or "—").strip() or "—"
    nombre = f"{row.get('nombre') or ''} {row.get('apellidos') or ''}".strip() or "—"
    return {
        "nombre_completo": nombre,
        "cargo": cargo_nom,
        "firma_imagen_url": (row.get("firma_imagen_url") or "").strip(),
    }


# ── Compresión de imágenes para PDF ─────────────────────────────────────────
# FO-EO-04: cada ítem lleva foto+gráfico; firmas/logos se repiten en TODAS las
# páginas. Sin presupuesto de bytes, 124 páginas × ~1 MB/imagen ≈ 160–200 MB.
_FO_EO04_IMG_MAX_PX = int(_os.getenv("FO_EO04_IMG_MAX_PX", "480") or "480")
_FO_EO04_IMG_JPEG_Q = int(_os.getenv("FO_EO04_IMG_JPEG_Q", "58") or "58")
_FO_EO04_IMG_MAX_BYTES = int(_os.getenv("FO_EO04_IMG_MAX_BYTES", "70000") or "70000")
# Gráficos/esquemas (tabla coords / memoria / despiece): PNG sin pérdida a
# resolución completa. Env: FO_EO04_GRAFICO_IMG_* .
_FO_EO04_GRAFICO_IMG_MAX_PX = int(_os.getenv("FO_EO04_GRAFICO_IMG_MAX_PX", "4800") or "4800")
_FO_EO04_GRAFICO_IMG_JPEG_Q = int(_os.getenv("FO_EO04_GRAFICO_IMG_JPEG_Q", "92") or "92")
_FO_EO04_GRAFICO_IMG_MAX_BYTES = int(
    _os.getenv("FO_EO04_GRAFICO_IMG_MAX_BYTES", "2500000") or "2500000"
)
_FO_EO04_GRAFICO_LOSSLESS = (
    str(_os.getenv("FO_EO04_GRAFICO_LOSSLESS", "1") or "1").strip().lower()
    not in ("0", "false", "no", "off")
)
# Firmas/logos (se repiten por página; en pantalla miden ~38–92 px).
_REPORT_IMG_MAX_PX = int(_os.getenv("REPORT_FIRMA_LOGO_MAX_PX", "320") or "320")
_REPORT_IMG_JPEG_Q = int(_os.getenv("REPORT_FIRMA_LOGO_JPEG_Q", "72") or "72")
_REPORT_IMG_MAX_BYTES = int(_os.getenv("REPORT_FIRMA_LOGO_MAX_BYTES", "15000") or "15000")


def _comprimir_img_bytes_para_pdf(
    img_bytes: bytes,
    *,
    max_px: int = _REPORT_IMG_MAX_PX,
    jpeg_q: int = _REPORT_IMG_JPEG_Q,
    max_bytes: Optional[int] = None,
    force_jpeg: bool = False,
    prefer_png: bool = False,
    min_px: int = 200,
    min_q: int = 38,
) -> Optional[Tuple[bytes, str]]:
    """Redimensiona + comprime una imagen para embeber en PDF.

    Si max_bytes está definido, reduce calidad y tamaño iterativamente hasta
    caber en el presupuesto (p. ej. fotos FO-EO-04 ~70 KB). force_jpeg aplana
    transparencia sobre blanco — útil para fotos de obra en PNG pesados.
    prefer_png=True: PNG sin pérdida (gráficos/esquema nítidos al ampliar).
    """
    try:
        from PIL import Image

        img = Image.open(io.BytesIO(img_bytes))
        try:
            img.load()
        except Exception:
            pass
        has_alpha = (not force_jpeg) and (not prefer_png) and (
            img.mode in ("RGBA", "LA")
            or (img.mode == "P" and "transparency" in img.info)
        )

        def _encode(cur_img, cur_px: int, cur_q: int) -> Tuple[bytes, str]:
            w, h = cur_img.size
            if max(w, h) > cur_px:
                scale = cur_px / float(max(w, h))
                cur_img = cur_img.resize(
                    (max(1, int(w * scale)), max(1, int(h * scale))),
                    Image.Resampling.LANCZOS,
                )
            buf = io.BytesIO()
            if prefer_png:
                if cur_img.mode in ("RGBA", "LA", "P"):
                    bg = Image.new("RGB", cur_img.size, (255, 255, 255))
                    if cur_img.mode == "P":
                        cur_img = cur_img.convert("RGBA")
                    if cur_img.mode in ("RGBA", "LA"):
                        bg.paste(cur_img, mask=cur_img.split()[-1])
                    else:
                        bg.paste(cur_img)
                    cur_img = bg
                elif cur_img.mode != "RGB":
                    cur_img = cur_img.convert("RGB")
                cur_img.save(buf, format="PNG", optimize=True)
                return buf.getvalue(), "image/png"
            if has_alpha:
                cur_img = cur_img.convert("RGBA")
                cur_img.save(buf, format="PNG", optimize=True)
                return buf.getvalue(), "image/png"
            if force_jpeg and cur_img.mode in ("RGBA", "LA", "P"):
                bg = Image.new("RGB", cur_img.size, (255, 255, 255))
                if cur_img.mode == "P":
                    cur_img = cur_img.convert("RGBA")
                if cur_img.mode in ("RGBA", "LA"):
                    bg.paste(cur_img, mask=cur_img.split()[-1])
                else:
                    bg.paste(cur_img)
                cur_img = bg
            else:
                cur_img = cur_img.convert("RGB")
            cur_img.save(buf, format="JPEG", quality=cur_q, optimize=True)
            return buf.getvalue(), "image/jpeg"

        cur_px, cur_q = int(max_px), int(jpeg_q)
        best: Optional[Tuple[bytes, str]] = None
        for _ in range(14):
            out, ct = _encode(img, cur_px, cur_q)
            best = (out, ct)
            if max_bytes is None or len(out) <= max_bytes:
                return best
            if prefer_png:
                # Sin JPEG: solo bajar px si el PNG supera el presupuesto.
                if cur_px > min_px:
                    cur_px = max(min_px, int(cur_px * 0.88))
                else:
                    break
            elif cur_q > min_q:
                cur_q = max(min_q, cur_q - 7)
            elif cur_px > min_px:
                cur_px = max(min_px, int(cur_px * 0.82))
                cur_q = int(jpeg_q)
            else:
                break
        return best
    except Exception as exc:
        _log.warning("_comprimir_img_bytes_para_pdf: %s", exc)
        return None


def _img_bytes_a_data_uri(raw: bytes, content_type: str) -> str:
    ct = (content_type or "image/jpeg").split(";")[0].strip()
    return f"data:{ct};base64,{base64.b64encode(raw).decode('ascii')}"


def _fetch_img_data_uri(url: str) -> str:
    """Convierte una URL de imagen a data-URI (firmas/logos; se repiten por página)."""
    u = (url or "").strip()
    if u.startswith("data:"):
        u = _logo_url_pdf_safe(u)
        try:
            if u.startswith("data:") and ";base64," in u:
                raw = base64.b64decode(u.split(",", 1)[1])
                comp = _comprimir_img_bytes_para_pdf(
                    raw,
                    max_px=_REPORT_IMG_MAX_PX,
                    jpeg_q=_REPORT_IMG_JPEG_Q,
                    max_bytes=_REPORT_IMG_MAX_BYTES,
                )
                if comp:
                    b, ct = comp
                    return _img_bytes_a_data_uri(b, ct)
        except Exception as exc:
            _log.debug("comprimir data-uri firma/logo: %s", exc)
        return u
    import requests
    r = requests.get(u, timeout=25)
    r.raise_for_status()
    ct = (r.headers.get("content-type") or "image/png").split(";")[0].strip()
    if not ct.startswith("image/"):
        ct = "image/png"
    comp = _comprimir_img_bytes_para_pdf(
        r.content,
        max_px=_REPORT_IMG_MAX_PX,
        jpeg_q=_REPORT_IMG_JPEG_Q,
        max_bytes=_REPORT_IMG_MAX_BYTES,
    )
    if comp:
        b, ct = comp
        return _img_bytes_a_data_uri(b, ct)
    return _img_bytes_a_data_uri(r.content, ct)


def _firma_imagen_url_usuario(uid: int) -> Optional[str]:
    rows = _sb.table("usuarios").select("firma_imagen_url").eq("id", uid).limit(1).execute().data or []
    if not rows:
        return None
    u = (rows[0].get("firma_imagen_url") or "").strip()
    return u or None


def _uid_session(current_user: Optional[dict]) -> Optional[int]:
    if not current_user or not current_user.get("sub"):
        return None
    try:
        return int(current_user["sub"])
    except (TypeError, ValueError):
        return None


def _usuario_firma_img_data_uri_opcional(current_user: Optional[dict]) -> Optional[str]:
    """Data URI de la imagen de firma del usuario en sesión (perfil)."""
    uid = _uid_session(current_user)
    if not uid:
        return None
    url = _firma_imagen_url_usuario(uid)
    if not url:
        return None
    try:
        return _fetch_img_data_uri(url)
    except Exception as e:
        _log.warning("Firma de perfil omitida: %s", e)
        return None


def _ccd_firma_registro_get(corte_id: int, formato_codigo: str, slot: str) -> Optional[Dict[str, Any]]:
    try:
        rows = (
            _sb.table("ccd_corte_firma_registro")
            .select("firma_imagen_url, usuario_id, created_at")
            .eq("corte_id", corte_id)
            .eq("formato_codigo", formato_codigo)
            .eq("slot", slot)
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        return rows[0] if rows else None
    except Exception as e:
        _log.debug("ccd_corte_firma_registro: %s", e)
        return None


def _ccd_firma_registro_contexto_get(
    contrato_id: int,
    contexto_tipo: str,
    contexto_id: int,
    formato_codigo: str,
    slot: str,
) -> Optional[Dict[str, Any]]:
    try:
        rows = (
            _sb.table("ccd_firma_registro")
            .select("firma_imagen_url, usuario_id, created_at")
            .eq("contrato_id", contrato_id)
            .eq("contexto_tipo", contexto_tipo)
            .eq("contexto_id", contexto_id)
            .eq("formato_codigo", formato_codigo)
            .eq("slot", slot)
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        return rows[0] if rows else None
    except Exception as e:
        _log.debug("ccd_firma_registro: %s", e)
        return None


def _fecha_hora_marca_bo_desde_created_at(created_at: Optional[object]) -> Tuple[str, str]:
    """(fecha dd/mm/aaaa, hora HH:MM) en America/Bogota desde `ccd_firma_registro.created_at`."""
    if created_at is None:
        return "", ""
    try:
        tz_bo = ZoneInfo("America/Bogota")
        if isinstance(created_at, datetime):
            dt = created_at
        elif isinstance(created_at, date):
            dt = datetime.combine(created_at, datetime.min.time(), tzinfo=tz_bo)
        else:
            s = str(created_at).strip()
            if not s:
                return "", ""
            if " " in s and "T" not in s.upper():
                s = s.replace(" ", "T", 1)
            if s.endswith("Z"):
                s = s[:-1] + "+00:00"
            dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=ZoneInfo("UTC"))
        dt_bo = dt.astimezone(tz_bo)
        return dt_bo.strftime("%d/%m/%Y"), dt_bo.strftime("%H:%M")
    except Exception as e:
        _log.debug("marca fecha/hora firma: %s", e)
        return "", ""


def _ccd_usuario_nombre_completo_por_id(usuario_id: Optional[int]) -> str:
    """Nombre y apellidos desde `usuarios.id` (firma registrada)."""
    nom, _cargo = _ccd_usuario_nombre_y_cargo_por_id(usuario_id)
    return nom


def _ccd_usuario_nombre_y_cargo_por_id(usuario_id: Optional[int]) -> Tuple[str, str]:
    """(nombre completo, cargo) desde `usuarios` + `cargos` para el firmante registrado."""
    uid = _opt_usuario_id(usuario_id)
    if not uid:
        return "", ""
    try:
        rows = (
            _sb.table("usuarios")
            .select("nombre, apellidos, cargo_id")
            .eq("id", int(uid))
            .limit(1)
            .execute()
            .data
            or []
        )
        if not rows:
            return "", ""
        r = rows[0]
        nom = f"{r.get('nombre') or ''} {r.get('apellidos') or ''}".strip()
        cargo = ""
        cid = r.get("cargo_id")
        if cid:
            cr = (
                _sb.table("cargos")
                .select("nombre")
                .eq("id", int(cid))
                .limit(1)
                .execute()
                .data
                or []
            )
            if cr:
                cargo = str(cr[0].get("nombre") or "").strip()
        return nom, cargo
    except Exception as e:
        _log.debug("nombre/cargo usuario id=%s: %s", uid, e)
        return "", ""


def _ccd_marca_detalle_desde_reg(reg: Optional[Dict[str, Any]]) -> Tuple[str, str, str, str]:
    """(nombre, cargo, fecha, hora) del usuario que firmó; vacíos si no hay registro."""
    if not reg:
        return "", "", "", ""
    nom, cargo = _ccd_usuario_nombre_y_cargo_por_id(reg.get("usuario_id"))
    fecha, hora = _fecha_hora_marca_bo_desde_created_at(reg.get("created_at"))
    return nom, cargo, fecha, hora


def _ccd_marca_detalle_slot_corte(
    corte_id: int, formato_codigo: str, slot: str
) -> Tuple[str, str, str, str]:
    return _ccd_marca_detalle_desde_reg(
        _ccd_firma_registro_get(corte_id, formato_codigo, slot)
    )


def _ccd_marca_detalle_slot_contexto(
    contrato_id: int,
    contexto_tipo: str,
    contexto_id: int,
    formato_codigo: str,
    slot: str,
) -> Tuple[str, str, str, str]:
    return _ccd_marca_detalle_desde_reg(
        _ccd_firma_registro_contexto_get(
            contrato_id, contexto_tipo, contexto_id, formato_codigo, slot
        )
    )


def _ccd_marcas_tres_slots_contexto(
    contrato_id: int,
    contexto_tipo: str,
    contexto_id: int,
    formato_codigo: str,
) -> Tuple[Tuple[str, str, str, str], Tuple[str, str, str, str], Tuple[str, str, str, str]]:
    """Marcas (nombre, cargo, fecha, hora) de elaboro/reviso/aprobo en un solo llamado."""
    return (
        _ccd_marca_detalle_slot_contexto(
            contrato_id, contexto_tipo, contexto_id, formato_codigo, "elaboro"
        ),
        _ccd_marca_detalle_slot_contexto(
            contrato_id, contexto_tipo, contexto_id, formato_codigo, "reviso"
        ),
        _ccd_marca_detalle_slot_contexto(
            contrato_id, contexto_tipo, contexto_id, formato_codigo, "aprobo"
        ),
    )


def _html_ccd_firma_meta_texto(
    *,
    firmado: bool,
    nombre_cfg: str,
    cargo_cfg: str,
    marca_nombre: str = "",
    marca_cargo: str = "",
    marca_fecha: str = "",
    marca_hora: str = "",
) -> str:
    """Línea fija bajo la imagen: «Nombre – Cargo | Fecha – Hora» (o Nombre – Cargo sin firma)."""
    if firmado:
        n = _h(str(marca_nombre or "").strip()) or nombre_cfg
        c = _h(str(marca_cargo or "").strip()) or cargo_cfg
        f = _h(str(marca_fecha or "").strip())
        h = _h(str(marca_hora or "").strip())
        left = " – ".join(p for p in (n, c) if p)
        right = " – ".join(p for p in (f, h) if p)
        if left and right:
            return f"{left} | {right}"
        return left or right or "&nbsp;"
    left = " – ".join(p for p in (nombre_cfg, cargo_cfg) if p)
    return left or "&nbsp;"


def _firma_data_uri_para_slot_contexto(
    contrato_id: int,
    contexto_tipo: str,
    contexto_id: int,
    formato_codigo: str,
    slot: str,
    config_usuario_id: Optional[int],
    nombre_configurado: str,
    current_user: Optional[dict],
) -> Optional[str]:
    """Firma del slot SOLO desde registro explícito (no autocompleta desde perfil).

    Si el contenido fuente cambió respecto al hash de la primera firma, devuelve
    FIRMA_INVALIDADA_MARKER para que el PDF muestre el texto de invalidación.
    """
    reg = _ccd_firma_registro_contexto_get(contrato_id, contexto_tipo, contexto_id, formato_codigo, slot)
    if reg and reg.get("firma_imagen_url"):
        if _firma_contenido_modificado(
            contrato_id,
            formato_codigo,
            contexto_tipo=contexto_tipo,
            contexto_id=contexto_id,
        ):
            return FIRMA_INVALIDADA_MARKER
        try:
            return _fetch_img_data_uri(reg["firma_imagen_url"])
        except Exception as e:
            _log.warning("Firma registrada contexto slot %s: %s", slot, e)
    return None


def _normalizar_nombre_firma_txt(s: str) -> str:
    """Quita signos, colapsa espacios — útil cuando el config tiene «Jaime!» o el usuario «Jaimes»."""
    t = (s or "").lower().strip()
    t = re.sub(r"[!?.¡¿,;:]+", " ", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t


def _nombre_apellidos_usuario_sesion(current_user: Optional[dict]) -> str:
    """El JWT suele traer solo `sub`; completa nombre desde tabla usuarios si hace falta."""
    if not current_user:
        return ""
    n = f"{current_user.get('nombre', '')} {current_user.get('apellidos', '')}".strip()
    if n:
        return n
    uid = _uid_session(current_user)
    if not uid:
        return ""
    try:
        rows = _sb.table("usuarios").select("nombre, apellidos").eq("id", uid).limit(1).execute().data or []
        if rows:
            return f"{rows[0].get('nombre') or ''} {rows[0].get('apellidos') or ''}".strip()
    except Exception as e:
        _log.debug("nombre usuario sesión: %s", e)
    return ""


def _nombre_coincide_firma_cfg(nombre_en_config: str, current_user: Optional[dict]) -> bool:
    """Compatibilidad sin usuario_id: compara nombre del config con nombre/apellidos del usuario."""
    if not current_user:
        return False
    nc = _normalizar_nombre_firma_txt(nombre_en_config)
    if not nc or nc in ("—", "ej. elaboró", "ej. revisó"):
        return False
    nom = _normalizar_nombre_firma_txt(_nombre_apellidos_usuario_sesion(current_user))
    if not nom:
        return False
    if nom == nc or nom in nc or nc in nom:
        return True
    # Tipos «Jaime» vs «Jaimes», espacios o puntuación. Solo FO-EO-04 conserva este umbral.
    if difflib.SequenceMatcher(None, nom, nc).ratio() >= 0.82:
        return True
    return False


def _nombre_asignado_sin_id(nombre_en_config: str, current_user: Optional[dict]) -> bool:
    """Nombre legado, sin el umbral difuso: igualdad o que un texto contenga al otro."""
    if not current_user:
        return False
    nc = _normalizar_nombre_firma_txt(nombre_en_config)
    if not nc or nc in ("—", "ej. elaboró", "ej. revisó"):
        return False
    nom = _normalizar_nombre_firma_txt(_nombre_apellidos_usuario_sesion(current_user))
    if not nom:
        return False
    return nom == nc or nom in nc or nc in nom


_ORDEN_SLOTS_FIRMA = ("elaboro", "elaboro2", "reviso", "reviso2", "aprobo")


def _firma_sigue_asignacion_biblioteca(formato_codigo: str) -> bool:
    """True en los formatos del módulo salvo Formatos Entidades Externas."""
    meta = FORMATOS_CCD.get(formato_codigo) or {}
    return meta.get("grupo_ccd") != "entidades_externas"


def _slots_firma_configurables(formato_codigo: str) -> List[str]:
    meta = FORMATOS_CCD.get(formato_codigo) or {}
    out: List[str] = []
    for slot in meta.get("slots_firma") or []:
        if str((slot or {}).get("origen") or "") != "configuracion":
            continue
        sid = str((slot or {}).get("id") or "").strip()
        if sid:
            out.append(sid)
    return out


def _slots_firma_del_usuario(
    fc: Dict[str, Any],
    uid: int,
    current_user: dict,
    formato_codigo: str,
) -> List[str]:
    """Roles de origen configuracion asignados a este usuario, en orden de bloque."""
    configurables = set(_slots_firma_configurables(formato_codigo))
    uid_i = int(uid)
    out: List[str] = []
    for slot_name in _ORDEN_SLOTS_FIRMA:
        if slot_name not in configurables:
            continue
        sid = _opt_usuario_id(fc.get(f"{slot_name}_usuario_id"))
        if sid and int(sid) == uid_i:
            out.append(slot_name)
            continue
        if sid:
            continue
        nombre = str(fc.get(f"{slot_name}_nombre") or "")
        if _nombre_asignado_sin_id(nombre, current_user):
            out.append(slot_name)
    return out


def _slot_firma_pendiente(
    fc: Dict[str, Any],
    uid: int,
    current_user: dict,
    formato_codigo: str,
    ocupados: set,
    *,
    contenido_modificado: bool = False,
) -> Optional[str]:
    """Primer rol asignado pendiente: vacío, o cualquiera del usuario si el contenido invalidó firmas."""
    coinciden = _slots_firma_del_usuario(fc, uid, current_user, formato_codigo)
    if not coinciden:
        return None
    if contenido_modificado:
        return coinciden[0]
    ya = {str(s or "").strip() for s in (ocupados or set()) if str(s or "").strip()}
    for slot_name in coinciden:
        if slot_name not in ya:
            return slot_name
    return None


def _perm_registrar_firma_formato(user: Any, formato_codigo: str, *, contrato_id: int) -> None:
    """Entidades externas siguen exigiendo Validar. El resto, quien puede abrir Informes."""
    if not _firma_sigue_asignacion_biblioteca(formato_codigo):
        _perm_informes_ccd(user, "validar", contrato_id=contrato_id)
        return
    _perm_informes_ccd_lectura(user, contrato_id=contrato_id)


def _detalle_usuario_no_asignado_firma(formato_codigo: str) -> str:
    if formato_codigo in (CODIGO_FORMATO_CCD_CC_SUB_001, CODIGO_FORMATO_CCD_CC_SUB_002):
        return (
            "Tu usuario no coincide con Elaboró ni Revisó en la biblioteca CCD para este formato. "
            "Elige al usuario en los desplegables (no solo el texto) y guarda, o revisa que el nombre "
            "coincida con tu perfil."
        )
    return (
        "Tu usuario no coincide con Elaboró, Revisó ni Aprobó configurados en la biblioteca CCD para este formato. "
        "Vuelve a guardar la biblioteca (asigna tu usuario en el desplegable o revisa nombres). "
        "Si al guardar falla el servidor, ejecuta en Supabase los ALTER de aprobo_* en backend/sql/ccd_formato_firma.sql."
    )


def _resolver_slots_registrar_firma(
    formato_codigo: str,
    fc: Dict[str, Any],
    uid: int,
    current_user: dict,
    ocupados: set,
    *,
    contenido_modificado: bool = False,
) -> List[str]:
    """Slots a persistir en un solo acto (todos los roles del usuario pendientes o invalidados).

    - Primera firma / roles vacíos: todos los slots asignados aún sin registro.
    - Tras invalidación por modificación: todos los slots asignados al usuario
      (reemplazan el estado invalidado sin borrar historial de filas).
    409 si ya están firmados y el contenido no cambió; 400 si no está asignado.
    """
    coinciden = _slots_firma_del_usuario(fc, uid, current_user, formato_codigo)
    if not coinciden:
        raise HTTPException(status_code=400, detail=_detalle_usuario_no_asignado_firma(formato_codigo))
    if contenido_modificado:
        return list(coinciden)
    ya = {str(s or "").strip() for s in (ocupados or set()) if str(s or "").strip()}
    pendientes = [s for s in coinciden if s not in ya]
    if pendientes:
        return pendientes
    raise HTTPException(status_code=409, detail="Este rol ya está firmado.")


def _resolver_slot_registrar_firma(
    formato_codigo: str,
    fc: Dict[str, Any],
    uid: int,
    current_user: dict,
    ocupados: set,
    *,
    contenido_modificado: bool = False,
) -> str:
    """Compat: primer slot de ``_resolver_slots_registrar_firma``."""
    return _resolver_slots_registrar_firma(
        formato_codigo,
        fc,
        uid,
        current_user,
        ocupados,
        contenido_modificado=contenido_modificado,
    )[0]


def _slots_desde_filas_firma(rows: List[dict]) -> set:
    out: set = set()
    for row in rows or []:
        sl = str((row or {}).get("slot") or "").strip()
        if sl:
            out.add(sl)
    return out


def _slots_firma_ocupados_corte(corte_id: int, formato_codigo: str) -> set:
    try:
        rows = (
            _sb.table("ccd_corte_firma_registro")
            .select("slot")
            .eq("corte_id", corte_id)
            .eq("formato_codigo", formato_codigo)
            .execute()
            .data
            or []
        )
    except Exception as e:
        _log.exception("ccd_corte_firma_registro slots")
        raise HTTPException(
            status_code=503,
            detail=(
                "No se pudo consultar las firmas ya registradas. "
                "Si la tabla no existe, ejecuta en Supabase backend/sql/ccd_corte_firma_registro.sql. "
                f"Detalle: {e!s}"
            ),
        ) from e
    return _slots_desde_filas_firma(rows)


def _slots_firma_ocupados_contexto(
    contrato_id: int,
    contexto_tipo: str,
    contexto_id: int,
    formato_codigo: str,
) -> set:
    try:
        rows = (
            _sb.table("ccd_firma_registro")
            .select("slot")
            .eq("contrato_id", contrato_id)
            .eq("contexto_tipo", contexto_tipo)
            .eq("contexto_id", contexto_id)
            .eq("formato_codigo", formato_codigo)
            .execute()
            .data
            or []
        )
    except Exception as e:
        _log.exception("ccd_firma_registro slots")
        raise HTTPException(
            status_code=503,
            detail=(
                "No se pudo consultar las firmas ya registradas. "
                "Si falta la tabla, ejecuta backend/sql/ccd_firma_registro_contexto.sql. "
                f"Detalle: {e!s}"
            ),
        ) from e
    return _slots_desde_filas_firma(rows)


def _slot_firma_usuario_en_config(fc: Dict[str, Any], uid: int, current_user: dict) -> Optional[str]:
    """Elaboró / Elaboró2 / Revisó / Revisó2 / Aprobó según ids guardados o, si faltan, por nombre."""
    uid_i = int(uid)
    slots_id = [
        ("elaboro",  _opt_usuario_id(fc.get("elaboro_usuario_id"))),
        ("elaboro2", _opt_usuario_id(fc.get("elaboro2_usuario_id"))),
        ("reviso",   _opt_usuario_id(fc.get("reviso_usuario_id"))),
        ("reviso2",  _opt_usuario_id(fc.get("reviso2_usuario_id"))),
        ("aprobo",   _opt_usuario_id(fc.get("aprobo_usuario_id"))),
    ]
    for slot_name, sid in slots_id:
        if sid and int(sid) == uid_i:
            return slot_name
    # Fallback por nombre cuando no hay usuario_id registrado
    slots_nombre = [
        ("elaboro",  str(fc.get("elaboro_nombre") or "")),
        ("elaboro2", str(fc.get("elaboro2_nombre") or "")),
        ("reviso",   str(fc.get("reviso_nombre") or "")),
        ("reviso2",  str(fc.get("reviso2_nombre") or "")),
        ("aprobo",   str(fc.get("aprobo_nombre") or "")),
    ]
    for slot_name, nombre in slots_nombre:
        if _nombre_coincide_firma_cfg(nombre, current_user):
            return slot_name
    return None


def _firma_data_uri_para_slot_corte(
    contrato_id: int,
    corte_id: int,
    formato_codigo: str,
    slot: str,
    config_usuario_id: Optional[int],
    nombre_configurado: str,
    current_user: Optional[dict],
) -> Optional[str]:
    """
    Imagen para Elaboró o Revisó: primero firma registrada en BD; si no hay,
    el usuario asignado a ese slot ve su imagen de perfil al generar/descargar.
    Si no hay usuario_id en config (datos viejos), se intenta coincidencia por nombre.

    Si hay firma registrada y el contenido del informe cambió tras firmar,
    devuelve FIRMA_INVALIDADA_MARKER (texto en el PDF, sin bloquear descarga).
    """
    reg = _ccd_firma_registro_get(corte_id, formato_codigo, slot)
    if reg and reg.get("firma_imagen_url"):
        if _firma_contenido_modificado(
            contrato_id, formato_codigo, corte_id=corte_id
        ):
            return FIRMA_INVALIDADA_MARKER
        try:
            return _fetch_img_data_uri(reg["firma_imagen_url"])
        except Exception as e:
            _log.warning("Firma registrada slot %s: %s", slot, e)
    cu = _opt_usuario_id(config_usuario_id)
    sess = _uid_session(current_user)
    if cu and sess and int(cu) == int(sess):
        return _usuario_firma_img_data_uri_opcional(current_user)
    if (not cu) and _nombre_coincide_firma_cfg(nombre_configurado, current_user):
        return _usuario_firma_img_data_uri_opcional(current_user)
    return None


def _html_pagina_sello_firma_claracore(
    *,
    titulo_doc: str,
    digest_sha256_hex: str,
    cuando_bogota: str,
    contrato_numero: str,
    formato_ccd: str,
    nombre_firmante: str,
    cargo_firmante: str,
    img_data_uri: str,
) -> str:
    esc = lambda s: html.escape(str(s if s is not None else ""), quote=True)
    td0 = str(titulo_doc or "")
    doc_corto = td0[:120] + ("…" if len(td0) > 120 else "")
    return f"""<!DOCTYPE html><html><head><meta charset="UTF-8"/><style>
    @page {{ size: A4; margin: 14mm 16mm; }}
    body {{ font-family: DejaVu Sans, Arial, Helvetica, sans-serif; font-size: 6.5pt; color: #0f172a; margin: 0; padding: 0; }}
    .box {{ border: 1px solid #0e7490; border-radius: 3px; padding: 5px 7px; background: #f0fdfa; page-break-inside: avoid; }}
    .t1 {{ font-size: 7pt; font-weight: bold; color: #0f766e; text-transform: uppercase; letter-spacing: 0.3px; margin: 0; padding: 0 0 3px 0; border-bottom: 1px solid #99f6e4; }}
    .muted {{ font-size: 5.5pt; color: #64748b; margin-top: 2px; line-height: 1.2; }}
    .hash {{ font-family: DejaVu Sans Mono, Consolas, monospace; font-size: 5pt; word-break: break-all; color: #334155; line-height: 1.15; margin-top: 1px; }}
    .sigwrap {{ height: 2.4cm; max-height: 2.4cm; overflow: hidden; text-align: center; line-height: 0; }}
    .sigwrap img {{ max-width: 100%; max-height: 2.2cm; width: auto; height: auto; display: block; margin: 0 auto; }}
    .sigcap {{ font-size: 5pt; color: #94a3b8; margin-top: 2px; }}
    </style></head><body>
    <div class="box">
      <div class="t1">Revisado y aprobado por</div>
      <table style="width:100%;margin-top:4px;border-collapse:collapse;">
        <tr>
          <td style="width:58%;vertical-align:top;padding-right:6px;">
            <div style="font-size:6.5pt;line-height:1.15;"><strong>{esc(cargo_firmante)}</strong></div>
            <div style="font-size:7pt;margin-top:1px;font-weight:bold;">{esc(nombre_firmante)}</div>
            <div class="muted">Doc.: {esc(doc_corto)} · {esc(formato_ccd)}</div>
            <div class="muted">Contrato: {esc(contrato_numero)}</div>
            <div class="muted">Firma (America/Bogotá): {esc(cuando_bogota)}</div>
            <div class="muted">SHA-256 (PDF previo al sello):</div>
            <div class="hash">{esc(digest_sha256_hex)}</div>
            <div class="muted" style="margin-top:3px;">
              Protocolo ClaraCore: huella de integridad del binario previo; no es firma electrónica avanzada (p. ej. Adobe Sign).
            </div>
          </td>
          <td style="width:42%;vertical-align:top;text-align:center;padding-left:4px;">
            <div class="sigwrap"><img src="{img_data_uri}" alt="Firma"/></div>
            <div class="sigcap">Imagen de firma del perfil</div>
          </td>
        </tr>
      </table>
    </div>
    </body></html>"""


@router.get("/{contrato_id}/pdf/corte-subcontratista/{corte_id}", dependencies=[])
def pdf_corte_sub(
    contrato_id: int,
    corte_id: int,
    solo_aprobados: bool = _SOLO_APROBADOS_SUB_Q,
    sin_validacion: bool = _SIN_VALIDACION_SUB_Q,
    current_user: dict = Depends(_get_user),
):
    _perm_informes_ccd(current_user, "ver")
    try:
        try:
            ctx = _contexto_corte_sub(
                contrato_id,
                corte_id,
                current_user,
                solo_aprobados=solo_aprobados,
                sin_validacion=sin_validacion,
            )
        except HTTPException:
            raise
        except Exception as e:
            _log.exception("pdf_corte_sub: contexto")
            raise HTTPException(503, f"No se pudieron cargar los datos del informe: {e!s}") from e

        pdf_bytes = _generar_pdf_bytes_corte_sub_desde_ctx(ctx, contrato_id, corte_id, current_user)
        corte = ctx["corte"]
        sub = ctx["sub"]
        fname = _nombre_archivo_cc_sub_001(corte, sub, corte_id)
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        tb = traceback.format_exc()
        print("ERROR pdf_corte_sub:", tb, flush=True)
        raise HTTPException(status_code=500, detail=f"PDF corte: {type(e).__name__}: {e!s} | {tb[-500:]}") from e


@router.get("/{contrato_id}/pdf/corte-subcontratista/{corte_id}/con-sello-firma")
def pdf_corte_sub_con_sello_firma(
    contrato_id: int,
    corte_id: int,
    solo_aprobados: bool = _SOLO_APROBADOS_SUB_Q,
    sin_validacion: bool = _SIN_VALIDACION_SUB_Q,
    current_user: dict = Depends(_get_user),
):
    """
    PDF CC-SUB-001 + página final de sello: imagen de firma del usuario, cargo, nombre,
    fecha/hora (America/Bogotá), contrato, y SHA-256 del PDF del informe *antes* de añadir el sello.
    Requiere imagen de firma en perfil (firma_imagen_url).
    """
    _perm_informes_ccd(current_user, "ver")
    try:
        ctx = _contexto_corte_sub(
            contrato_id,
            corte_id,
            current_user,
            solo_aprobados=solo_aprobados,
            sin_validacion=sin_validacion,
        )
        pdf_main = _generar_pdf_bytes_corte_sub_desde_ctx(ctx, contrato_id, corte_id, current_user)
        contrato = ctx["contrato"]
        corte = ctx["corte"]
        sub = ctx["sub"]
        titulo = f"Informe corte subcontratista — Corte {_corte_consecutivo_fmt(corte)} — {sub.get('razon_social') or ''}"
        base = _nombre_archivo_cc_sub_001(corte, sub, corte_id)
        return _attachment_pdf_con_pagina_sello_usuario(
            pdf_main,
            current_user,
            titulo_doc=titulo,
            formato_ccd=CODIGO_FORMATO_CCD_CC_SUB_001,
            contrato_numero=str(contrato.get("numero") or ""),
            nombre_archivo_pdf=base,
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("pdf_corte_sub_con_sello_firma")
        raise HTTPException(status_code=500, detail=f"PDF firmado: {e!s}") from e


# ── CC-SUB-001 conciliación (popup + Enviar + consolidado) ─────────────────────

class CorteSubConciliacionBody(BaseModel):
    otros_conceptos: Optional[List[dict]] = None
    enviar: bool = False
    reabrir: bool = False


class ActaMesConciliacionBody(BaseModel):
    otros_conceptos: Optional[List[dict]] = None
    enviar: bool = False
    reabrir: bool = False


def _corte_pertenece_contrato(corte_id: int, contrato_id: int) -> dict:
    corte = _row("subcontratista_cortes", "*", id=int(corte_id))
    if not corte:
        raise HTTPException(404, "Corte no encontrado")
    if int(corte.get("contrato_id") or 0) != int(contrato_id):
        raise HTTPException(403, "El corte no pertenece a este contrato")
    if corte.get("subcontratista_id") is None:
        raise HTTPException(400, "Corte sin subcontratista asociado")
    return corte


@router.get("/{contrato_id}/corte-sub/{corte_id}/conciliacion")
def get_corte_sub_conciliacion(
    contrato_id: int,
    corte_id: int,
    solo_aprobados: bool = _SOLO_APROBADOS_SUB_Q,
    current_user: dict = Depends(_get_user),
):
    """Datos del popup de conciliación: AIU vivo, otros conceptos, estado enviado."""
    _perm_informes_ccd_lectura(current_user)
    corte = _corte_pertenece_contrato(corte_id, contrato_id)
    ctx = _contexto_corte_sub(
        contrato_id, corte_id, current_user, solo_aprobados=solo_aprobados
    )
    import corte_sub_conciliacion as csc

    aiu = ctx.get("aiu_resumen") or csc.calc_aiu_desglose(ctx.get("total_costo") or 0)
    conc = ctx.get("conciliacion")
    otros = ctx.get("otros_conceptos") or []
    estado = str((conc or {}).get("estado") or csc.ESTADO_BORRADOR)
    puede_reabrir = False
    try:
        _perm_informes_ccd(current_user, "editar", contrato_id=contrato_id)
        puede_reabrir = True
    except HTTPException:
        puede_reabrir = False
    return {
        "corte_id": int(corte_id),
        "subcontratista_id": int(corte["subcontratista_id"]),
        "estado": estado,
        "enviado": estado == csc.ESTADO_ENVIADO,
        "bloqueado": estado == csc.ESTADO_ENVIADO,
        "puede_reabrir": puede_reabrir,
        "costo_directo": aiu.get("costo_directo"),
        "aiu": aiu,
        "aiu_lineas": csc.aiu_lineas_resumen(aiu),
        "amortizacion": ctx.get("amortizacion"),
        "amortizacion_lineas": csc.amortizacion_lineas_resumen(ctx.get("amortizacion") or {}),
        "resumen_4cols": ctx.get("resumen_4cols"),
        "items_sin_precio": ctx.get("items_sin_precio") or [],
        "otros_conceptos": otros,
        "total_otros_conceptos": csc.total_otros_conceptos(otros)
            if estado != csc.ESTADO_ENVIADO
            else _sf((conc or {}).get("total_otros_conceptos"), csc.total_otros_conceptos(otros)),
        "gran_total": ctx.get("gran_total"),
        "items_resumen": {
            "n_items": len(ctx.get("items") or []),
            "total_presente": ctx.get("total_costo"),
        },
        "items": ctx.get("items") or [],
        "tipo_subcontratista": ctx.get("tipo_subcontratista") or "por_cantidades",
        "presencia": ctx.get("presencia"),
        "corte": {
            "id": corte.get("id"),
            "tipo_periodo": corte.get("tipo_periodo"),
            "fecha_inicio": corte.get("fecha_inicio"),
            "fecha_fin": corte.get("fecha_fin"),
            "consecutivo": corte.get("consecutivo"),
        },
        "conciliacion_id": (conc or {}).get("id"),
    }


@router.get("/{contrato_id}/corte-sub/conceptos-catalogo")
def get_corte_sub_conceptos_catalogo(
    contrato_id: int,
    q: str = Query(""),
    current_user: dict = Depends(_get_user),
):
    _perm_informes_ccd_lectura(current_user)
    import corte_sub_conciliacion as csc

    return {"descripciones": csc.list_catalogo_descripciones(_sb, int(contrato_id), q)}


@router.put("/{contrato_id}/corte-sub/{corte_id}/conciliacion")
def put_corte_sub_conciliacion(
    contrato_id: int,
    corte_id: int,
    body: CorteSubConciliacionBody,
    solo_aprobados: bool = _SOLO_APROBADOS_SUB_Q,
    current_user: dict = Depends(_get_user),
):
    """Guarda borrador o envía (bloquea). Reabrir requiere permiso editar en Informes."""
    import corte_sub_conciliacion as csc

    corte = _corte_pertenece_contrato(corte_id, contrato_id)
    prev = csc.fetch_conciliacion(_sb, int(corte_id))
    enviado = bool(prev and str(prev.get("estado")) == csc.ESTADO_ENVIADO)

    if body.reabrir:
        _perm_informes_ccd(current_user, "editar", contrato_id=contrato_id)
        if not enviado:
            raise HTTPException(400, "El corte no está enviado.")
    elif enviado:
        raise HTTPException(
            409,
            "El corte ya fue enviado. Reábralo con permiso de edición para modificarlo.",
        )
    else:
        _perm_informes_ccd_lectura(current_user, contrato_id=contrato_id)

    ctx = _contexto_corte_sub(
        contrato_id, corte_id, current_user, solo_aprobados=solo_aprobados
    )
    # AIU siempre recalculado con % del sub y CD del presente acta (salvo snapshot al enviar)
    tributos = csc.resolve_tributos_sub(_sb, int(corte["subcontratista_id"]))
    aiu = csc.calc_aiu_desglose(ctx.get("total_costo") or 0, tributos)
    amort = ctx.get("amortizacion") or csc.calc_amortizacion(aiu.get("costo_directo_mas_aiu") or 0)
    uid = str(current_user.get("id") or "") or None
    try:
        saved = csc.guardar_conciliacion(
            _sb,
            contrato_id=int(contrato_id),
            corte_id=int(corte_id),
            subcontratista_id=int(corte["subcontratista_id"]),
            aiu=aiu,
            otros=list(body.otros_conceptos or []),
            usuario_id=uid,
            enviar=bool(body.enviar) and not bool(body.reabrir),
            reabrir=bool(body.reabrir),
            amortizacion=amort,
        )
    except PermissionError as e:
        raise HTTPException(409, str(e)) from e
    except Exception as e:
        _log.exception("put_corte_sub_conciliacion")
        raise HTTPException(503, f"No se pudo guardar la conciliación: {e!s}") from e

    return {
        "ok": True,
        "estado": saved.get("estado"),
        "enviado": str(saved.get("estado")) == csc.ESTADO_ENVIADO,
        "conciliacion": saved,
        "aiu": aiu,
        "amortizacion": amort,
        "gran_total": saved.get("gran_total"),
        "items_sin_precio": ctx.get("items_sin_precio") or [],
    }


# ── CC-MES-001 conciliación mensual (reutiliza matemática CC-SUB) ──────────────

@router.get("/{contrato_id}/acta-mes/{acta_id}/conciliacion")
def get_acta_mes_conciliacion(
    contrato_id: int,
    acta_id: int,
    nivel_aprobacion: Optional[int] = _NIVEL_APROBACION_MES_Q,
    current_user: dict = Depends(_get_user),
):
    """Datos del popup de conciliación mensual: AIU contrato, amortización, otros, 4 cols."""
    _perm_informes_ccd_lectura(current_user)
    import acta_mes_conciliacion as amc

    niv = _nivel_aprobacion_mes_query(contrato_id, nivel_aprobacion)
    ctx = _contexto_acta_mes_conciliacion(
        contrato_id, acta_id, current_user, nivel_aprobacion=niv
    )
    aiu = ctx.get("aiu_resumen") or amc.calc_aiu_desglose(ctx.get("total_costo") or 0)
    conc = ctx.get("conciliacion")
    otros = ctx.get("otros_conceptos") or []
    estado = str((conc or {}).get("estado") or amc.ESTADO_BORRADOR)
    puede_reabrir = False
    try:
        _perm_informes_ccd(current_user, "editar", contrato_id=contrato_id)
        puede_reabrir = True
    except HTTPException:
        puede_reabrir = False
    return {
        "acta_id": int(acta_id),
        "estado": estado,
        "enviado": estado == amc.ESTADO_ENVIADO,
        "bloqueado": estado == amc.ESTADO_ENVIADO,
        "puede_reabrir": puede_reabrir,
        "costo_directo": aiu.get("costo_directo"),
        "aiu": aiu,
        "aiu_lineas": amc.aiu_lineas_resumen(aiu),
        "amortizacion": ctx.get("amortizacion"),
        "amortizacion_lineas": amc.amortizacion_lineas_resumen(ctx.get("amortizacion") or {}),
        "resumen_4cols": ctx.get("resumen_4cols"),
        "items_sin_precio": ctx.get("items_sin_precio") or [],
        "otros_conceptos": otros,
        "total_otros_conceptos": amc.total_otros_conceptos(otros)
            if estado != amc.ESTADO_ENVIADO
            else _sf((conc or {}).get("total_otros_conceptos"), amc.total_otros_conceptos(otros)),
        "gran_total": ctx.get("gran_total"),
        "items_resumen": {
            "n_items": len(ctx.get("items") or []),
            "total_presente": ctx.get("total_costo"),
        },
        "conciliacion_id": (conc or {}).get("id"),
        "actas_acum_anteriores_ids": ctx.get("actas_acum_anteriores_ids") or [],
    }


@router.put("/{contrato_id}/acta-mes/{acta_id}/conciliacion")
def put_acta_mes_conciliacion(
    contrato_id: int,
    acta_id: int,
    body: ActaMesConciliacionBody,
    nivel_aprobacion: Optional[int] = _NIVEL_APROBACION_MES_Q,
    current_user: dict = Depends(_get_user),
):
    """Guarda borrador o envía (bloquea). Reabrir requiere permiso editar en Informes."""
    import acta_mes_conciliacion as amc

    if not _acta_pertenece_contrato(contrato_id, acta_id):
        raise HTTPException(404, "Acta no encontrada en este contrato")
    prev = amc.fetch_conciliacion(_sb, int(acta_id))
    enviado = bool(prev and str(prev.get("estado")) == amc.ESTADO_ENVIADO)

    if body.reabrir:
        _perm_informes_ccd(current_user, "editar", contrato_id=contrato_id)
        if not enviado:
            raise HTTPException(400, "El acta no está enviada.")
    elif enviado:
        raise HTTPException(
            409,
            "El acta ya fue enviada. Reábrala con permiso de edición para modificarla.",
        )
    else:
        _perm_informes_ccd_lectura(current_user, contrato_id=contrato_id)

    niv = _nivel_aprobacion_mes_query(contrato_id, nivel_aprobacion)
    ctx = _contexto_acta_mes_conciliacion(
        contrato_id, acta_id, current_user, nivel_aprobacion=niv
    )
    cfg = ctx.get("cfg_anticipo") or amc.fetch_anticipo_amortizacion_contrato(_sb, int(contrato_id))
    tributos = amc.tributos_from_contrato(cfg.get("aiu"), cfg.get("iva"))
    aiu = amc.calc_aiu_desglose(ctx.get("total_costo") or 0, tributos)
    aiu["pct_aiu"] = aiu.get("pct_utilidad")
    aiu["valor_aiu"] = aiu.get("valor_utilidad")
    amort = ctx.get("amortizacion") or amc.calc_amortizacion(aiu.get("costo_directo_mas_aiu") or 0)
    uid = str(current_user.get("id") or "") or None
    try:
        saved = amc.guardar_conciliacion(
            _sb,
            contrato_id=int(contrato_id),
            acta_id=int(acta_id),
            aiu=aiu,
            otros=list(body.otros_conceptos or []),
            usuario_id=uid,
            enviar=bool(body.enviar) and not bool(body.reabrir),
            reabrir=bool(body.reabrir),
            amortizacion=amort,
        )
    except PermissionError as e:
        raise HTTPException(409, str(e)) from e
    except Exception as e:
        _log.exception("put_acta_mes_conciliacion")
        raise HTTPException(503, f"No se pudo guardar la conciliación mensual: {e!s}") from e

    return {
        "ok": True,
        "estado": saved.get("estado"),
        "enviado": str(saved.get("estado")) == amc.ESTADO_ENVIADO,
        "conciliacion": saved,
        "aiu": aiu,
        "amortizacion": amort,
        "gran_total": saved.get("gran_total"),
        "items_sin_precio": ctx.get("items_sin_precio") or [],
        "resumen_4cols": ctx.get("resumen_4cols"),
    }


@router.post("/{contrato_id}/acta-mes/{acta_id}/otros-conceptos/soporte")
async def post_acta_mes_otro_concepto_soporte(
    contrato_id: int,
    acta_id: int,
    archivo: UploadFile = File(...),
    current_user: dict = Depends(_get_user),
):
    """Sube soporte JPG/PNG/PDF de un otro concepto del informe mensual."""
    _perm_informes_ccd_lectura(current_user)
    import acta_mes_conciliacion as amc
    from azure_blob_storage import path_subcontratista_documento, upload_blob_private

    if not _acta_pertenece_contrato(contrato_id, acta_id):
        raise HTTPException(404, "Acta no encontrada en este contrato")
    prev = amc.fetch_conciliacion(_sb, int(acta_id))
    if prev and str(prev.get("estado")) == amc.ESTADO_ENVIADO:
        raise HTTPException(409, "Acta enviada: reabra antes de adjuntar soportes.")

    data = await archivo.read()
    try:
        mime = amc.validate_soporte_upload(archivo.content_type, len(data or b""))
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    fname = amc.sanitize_filename(archivo.filename or "soporte.pdf")
    # subcontratista_id=0: ruta por contrato para soportes del informe mensual
    blob_path = path_subcontratista_documento(
        int(contrato_id),
        0,
        f"acta_mes_{int(acta_id)}_otro",
        fname,
    )
    try:
        upload_blob_private(blob_path, data, mime, overwrite=True)
    except Exception as e:
        _log.exception("post_acta_mes_otro_concepto_soporte upload")
        raise HTTPException(503, f"No se pudo subir el soporte: {e!s}") from e
    return {
        "soporte_azure_path": blob_path,
        "soporte_nombre": fname,
        "soporte_mime": mime,
    }


@router.post("/{contrato_id}/corte-sub/{corte_id}/otros-conceptos/soporte")
async def post_corte_sub_otro_concepto_soporte(
    contrato_id: int,
    corte_id: int,
    archivo: UploadFile = File(...),
    current_user: dict = Depends(_get_user),
):
    """Sube soporte JPG/PNG/PDF de un otro concepto (devuelve path para incluir en PUT)."""
    _perm_informes_ccd_lectura(current_user)
    import corte_sub_conciliacion as csc
    from azure_blob_storage import path_subcontratista_documento, upload_blob_private

    corte = _corte_pertenece_contrato(corte_id, contrato_id)
    prev = csc.fetch_conciliacion(_sb, int(corte_id))
    if prev and str(prev.get("estado")) == csc.ESTADO_ENVIADO:
        raise HTTPException(409, "Corte enviado: reabra antes de adjuntar soportes.")

    data = await archivo.read()
    try:
        mime = csc.validate_soporte_upload(archivo.content_type, len(data or b""))
    except ValueError as e:
        raise HTTPException(400, str(e)) from e

    fname = csc.sanitize_filename(archivo.filename or "soporte.pdf")
    blob_path = path_subcontratista_documento(
        int(contrato_id),
        int(corte["subcontratista_id"]),
        "otro_concepto",
        fname,
    )
    try:
        upload_blob_private(blob_path, data, mime, overwrite=True)
    except Exception as e:
        _log.exception("upload soporte otro concepto")
        raise HTTPException(503, f"No se pudo subir el soporte: {e!s}") from e

    return {
        "soporte_azure_path": blob_path,
        "soporte_nombre": fname,
        "soporte_mime": mime,
    }


def _bytes_adjunto_a_pdf(data: bytes, mime: str, titulo: str = "") -> Optional[bytes]:
    """Convierte PDF/imagen a bytes PDF (una o más páginas)."""
    mime = (mime or "").split(";")[0].strip().lower()
    if mime == "application/pdf" or (data[:4] == b"%PDF"):
        return data
    if mime in ("image/jpeg", "image/jpg", "image/png", "image/webp"):
        try:
            import fitz  # PyMuPDF

            doc = fitz.open()
            page = doc.new_page(width=792, height=612)  # letter landscape
            page.insert_image(page.rect, stream=data, keep_proportion=True)
            if titulo:
                page.insert_text((36, 24), titulo[:120], fontsize=8, color=(0.2, 0.2, 0.2))
            out = doc.tobytes()
            doc.close()
            return out
        except Exception as exc:
            _log.warning("imagen→pdf falló (%s): %s", mime, exc)
            # Fallback HTML via xhtml2pdf
            import base64

            b64 = base64.b64encode(data).decode("ascii")
            html = (
                f'<!DOCTYPE html><html><body style="margin:0;text-align:center;">'
                f'<img src="data:{mime};base64,{b64}" style="max-width:100%;max-height:100%;"/>'
                f"</body></html>"
            )
            try:
                return _to_pdf(html)
            except Exception:
                return None
    return None


@router.get("/{contrato_id}/pdf/corte-subcontratista/{corte_id}/consolidado")
def pdf_corte_sub_consolidado(
    contrato_id: int,
    corte_id: int,
    solo_aprobados: bool = _SOLO_APROBADOS_SUB_Q,
    current_user: dict = Depends(_get_user),
):
    """
    PDF único: corte conciliado + seguridad social del sub en el corte + soportes de otros conceptos.
    Solo cortes enviados. Informa documentos faltantes en cabecera Content-Warning / JSON paralelo no;
    se incluye portada de avisos si falta algo.
    """
    _perm_informes_ccd(current_user, "ver")
    import corte_sub_conciliacion as csc
    from azure_blob_storage import download_blob_bytes_private
    from subcontratistas_docs_service import periodo_corte, _docs_visibles

    corte = _corte_pertenece_contrato(corte_id, contrato_id)
    conc = csc.fetch_conciliacion(_sb, int(corte_id))
    if not conc or str(conc.get("estado")) != csc.ESTADO_ENVIADO:
        raise HTTPException(
            409,
            "La descarga consolidada requiere un corte enviado y conciliado.",
        )

    ctx = _contexto_corte_sub(
        contrato_id, corte_id, current_user, solo_aprobados=solo_aprobados
    )
    pdf_corte = _generar_pdf_bytes_corte_sub_desde_ctx(ctx, contrato_id, corte_id, current_user)
    partes: List[bytes] = [pdf_corte]
    avisos: List[str] = []

    # Seguridad social del subcontratista para el periodo / corte
    sub_id = int(corte["subcontratista_id"])
    ss_found = False
    try:
        periodo = periodo_corte(corte.get("fecha_inicio"), corte.get("fecha_fin"))
        docs = _docs_visibles(_sb, sub_id, "seguridad_social")
        candidatos = [
            d for d in docs
            if int(d.get("corte_id") or 0) == int(corte_id)
            or str(d.get("periodo") or "") == periodo
        ]
        # Preferir el ligado al corte_id
        candidatos.sort(key=lambda d: 0 if int(d.get("corte_id") or 0) == int(corte_id) else 1)
        for d in candidatos:
            path = d.get("azure_blob_path")
            if not path:
                continue
            try:
                raw = download_blob_bytes_private(path)
                pdf_ss = _bytes_adjunto_a_pdf(
                    raw, str(d.get("mime_type") or "application/pdf"), "Seguridad social"
                )
                if pdf_ss:
                    partes.append(pdf_ss)
                    ss_found = True
                    break
            except Exception as exc:
                _log.warning("SS consolidado: %s", exc)
        if not ss_found:
            avisos.append("No se encontró seguridad social adjunta para este corte/periodo.")
    except Exception as exc:
        avisos.append(f"Seguridad social no disponible: {exc!s}"[:200])

    # Soportes de otros conceptos (orden de filas)
    otros = csc.fetch_otros_conceptos(_sb, int(conc["id"]))
    for i, oc in enumerate(otros):
        path = oc.get("soporte_azure_path")
        if not path:
            avisos.append(
                f"Sin soporte: fila {i + 1} «{str(oc.get('descripcion') or '')[:60]}»."
            )
            continue
        try:
            raw = download_blob_bytes_private(path)
            pdf_oc = _bytes_adjunto_a_pdf(
                raw,
                str(oc.get("soporte_mime") or "application/pdf"),
                str(oc.get("descripcion") or "Soporte"),
            )
            if pdf_oc:
                partes.append(pdf_oc)
            else:
                avisos.append(
                    f"No se pudo incorporar soporte de «{str(oc.get('descripcion') or '')[:60]}»."
                )
        except Exception as exc:
            avisos.append(
                f"Error soporte «{str(oc.get('descripcion') or '')[:40]}»: {exc!s}"[:180]
            )

    if avisos:
        avisos_html = "".join(f"<li>{_h(a)}</li>" for a in avisos)
        portada = (
            "<!DOCTYPE html><html><head><meta charset='UTF-8'/></head>"
            "<body style='font-family:Arial;font-size:10pt;padding:20px'>"
            "<h2>Descarga consolidada — avisos</h2>"
            "<p>El consolidado se generó con los documentos disponibles. "
            "Faltaron o no se pudieron incorporar:</p>"
            f"<ul>{avisos_html}</ul></body></html>"
        )
        try:
            partes.insert(1, _to_pdf(portada))
        except Exception:
            pass

    merged = _merge_pdf_bytes_list(partes)
    sub = ctx.get("sub") or {}
    fname = _nombre_archivo_cc_sub_001(corte, sub, corte_id).replace(".pdf", "_consolidado.pdf")
    headers = {"Content-Disposition": f'attachment; filename="{fname}"'}
    if avisos:
        headers["X-ClaraCore-Avisos"] = " | ".join(avisos)[:900]
    return Response(content=merged, media_type="application/pdf", headers=headers)


# ── CC-SUB-002 : Memorias Corte Subcontratista ─────────────────────────────────

@router.get("/{contrato_id}/pdf/memoria-item/{corte_id}")
def pdf_memoria_item(
    contrato_id: int,
    corte_id:    int,
    item_numero: str = Query(...),
    solo_aprobados: bool = _SOLO_APROBADOS_SUB_Q,
    sin_validacion: bool = _SIN_VALIDACION_SUB_Q,
    current_user=Depends(_get_user)
):
    _perm_informes_ccd(current_user, "ver")
    try:
        ctx = _contexto_memoria_item(
            contrato_id,
            corte_id,
            item_numero,
            current_user,
            solo_aprobados=solo_aprobados,
            sin_validacion=sin_validacion,
        )
        contrato = ctx["contrato"]
        sub = ctx["sub"]
        corte = ctx["corte"]
        item_info = ctx["item_info"]
        registros = ctx["registros"]
        usuario_nombre = ctx["usuario_nombre"]
        usuario_cargo = ctx["usuario_cargo"]
        sin_val = bool(ctx.get("sin_validacion"))
        firma_cfg = _get_firma_cfg_para_documento(contrato_id, CODIGO_FORMATO_CCD_CC_SUB_002, corte_id=corte_id)
        fc = firma_cfg or {}
        fmt002 = CODIGO_FORMATO_CCD_CC_SUB_002
        e_uid = _opt_usuario_id(fc.get("elaboro_usuario_id"))
        r_uid = _opt_usuario_id(fc.get("reviso_usuario_id"))
        enom = str(fc.get("elaboro_nombre") or "").strip()
        rnom = str(fc.get("reviso_nombre") or "").strip()
        elaboro_firma_uri = _firma_data_uri_para_slot_corte(
            contrato_id, corte_id, fmt002, "elaboro", e_uid, enom, current_user
        )
        reviso_firma_uri = _firma_data_uri_para_slot_corte(
            contrato_id, corte_id, fmt002, "reviso", r_uid, rnom, current_user
        )
        elaboro_marca = _ccd_marca_detalle_slot_corte(corte_id, fmt002, "elaboro")
        reviso_marca = _ccd_marca_detalle_slot_corte(corte_id, fmt002, "reviso")

        try:
            html = _html_memoria_item(
                contrato,
                sub,
                corte,
                item_info,
                registros,
                usuario_nombre,
                usuario_cargo,
                firma_cfg=firma_cfg,
                elaboro_firma_data_uri=elaboro_firma_uri,
                reviso_firma_data_uri=reviso_firma_uri,
                elaboro_marca=elaboro_marca,
                reviso_marca=reviso_marca,
                sin_validacion_sub=sin_val,
            )
            pdf_bytes = _to_pdf(html)
        except Exception as e:
            _log.exception("pdf_memoria_item: fallo HTML/PDF, intento plantilla mínima")
            try:
                html_min = _html_memoria_minima(contrato, sub, corte, item_info, registros, usuario_nombre, usuario_cargo, str(e))
                pdf_bytes = _to_pdf(html_min)
            except Exception as e2:
                raise HTTPException(500, f"Error generando PDF memoria: {e!s} | mínima: {e2!s}") from e2

        item_safe = _safe_filename_part(item_numero.replace("/", "-").replace(" ", ""))
        fname = _safe_filename_part(f"CC-SUB-002_Corte{corte.get('consecutivo', '')}_{item_safe}.pdf")
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("pdf_memoria_item: error no controlado")
        raise HTTPException(500, f"Error interno memoria PDF: {repr(e)}")


@router.get("/{contrato_id}/pdf/memoria-corte-completo/{corte_id}")
def pdf_memoria_corte_completo(
    contrato_id: int,
    corte_id: int,
    solo_aprobados: bool = _SOLO_APROBADOS_SUB_Q,
    sin_validacion: bool = _SIN_VALIDACION_SUB_Q,
    current_user=Depends(_get_user),
):
    """Un solo PDF CC-SUB-002: todos los ítems del corte (mismo formato que por ítem, separados con salto de página)."""
    _perm_informes_ccd(current_user, "ver")
    try:
        numeros = _list_item_numeros_memoria_corte(
            contrato_id, corte_id, solo_aprobados=solo_aprobados
        )
        if not numeros:
            raise HTTPException(
                status_code=404,
                detail=(
                    "No hay registros aprobados en este corte para generar memorias"
                    if solo_aprobados
                    else "No hay registros en este corte para generar memorias"
                ),
            )

        firma_cfg = _get_firma_cfg_para_documento(contrato_id, CODIGO_FORMATO_CCD_CC_SUB_002, corte_id=corte_id)
        fc = firma_cfg or {}
        fmt002 = CODIGO_FORMATO_CCD_CC_SUB_002
        e_uid = _opt_usuario_id(fc.get("elaboro_usuario_id"))
        r_uid = _opt_usuario_id(fc.get("reviso_usuario_id"))
        enom = str(fc.get("elaboro_nombre") or "").strip()
        rnom = str(fc.get("reviso_nombre") or "").strip()
        elaboro_firma_uri = _firma_data_uri_para_slot_corte(
            contrato_id, corte_id, fmt002, "elaboro", e_uid, enom, current_user
        )
        reviso_firma_uri = _firma_data_uri_para_slot_corte(
            contrato_id, corte_id, fmt002, "reviso", r_uid, rnom, current_user
        )
        est = _merge_estilo_pdf(fc.get("estilo_pdf"), CODIGO_FORMATO_CCD_CC_SUB_002)
        estilo_css = _memoria_pdf_estilo_css(est)

        parts: list[str] = []
        corte_out: dict = {}
        for i, item_numero in enumerate(numeros):
            ctx = _contexto_memoria_item(
                contrato_id,
                corte_id,
                item_numero,
                current_user,
                item_exacto=True,
                solo_aprobados=solo_aprobados,
                sin_validacion=sin_validacion,
            )
            contrato = ctx["contrato"]
            sub = ctx["sub"]
            corte = ctx["corte"]
            corte_out = corte
            item_info = ctx["item_info"]
            registros = ctx["registros"]
            usuario_nombre = ctx["usuario_nombre"]
            usuario_cargo = ctx["usuario_cargo"]
            inner = _html_memoria_item_body(
                contrato,
                sub,
                corte,
                item_info,
                registros,
                usuario_nombre,
                usuario_cargo,
                firma_cfg=firma_cfg,
                elaboro_firma_data_uri=elaboro_firma_uri,
                reviso_firma_data_uri=reviso_firma_uri,
                sin_validacion_sub=bool(ctx.get("sin_validacion")),
            )
            if i > 0:
                parts.append("<pdf:nextpage />")
            parts.append(inner)

        html = _wrap_memoria_item_html("".join(parts), estilo_css)
        try:
            pdf_bytes = _to_pdf(html)
        except Exception as e:
            _log.exception("pdf_memoria_corte_completo: fallo PDF")
            raise HTTPException(500, f"Error generando PDF memoria completa: {e!s}") from e

        cons = corte_out.get("consecutivo", "")
        fname = _safe_filename_part(f"CC-SUB-002_Corte{cons}_todos-items.pdf")
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("pdf_memoria_corte_completo: error no controlado")
        raise HTTPException(500, f"Error interno memoria PDF completa: {repr(e)}")


# ── CC-SEM / CC-MES : Conciliación interventoría–contratista ───────────────────


def _sub_corte_dummy_memoria() -> tuple:
    return ({"razon_social": "—", "nombre_contacto": "—"}, {"consecutivo": "—", "fecha_inicio": None, "fecha_fin": None})


def _contexto_cc_sem_001(contrato_id: int, semana_id: int, current_user: dict) -> Dict[str, Any]:
    """Fuente única PDF+Excel CC-SEM-001: ítems, total y metadatos de banda."""
    if not _semana_pertenece_contrato(contrato_id, semana_id):
        raise HTTPException(404, "Semana no encontrada en este contrato")
    reg = fetch_registros_conciliacion(_sb, contrato_id, semana_id=semana_id)
    items, total = aggregate_items_conciliacion(reg)
    _sort_items_corte_por_item_numero_asc(items)
    sm = _row("so_semanas", "id, numero_semana, fecha_inicio, fecha_fin", id=semana_id) or {}
    nsem = sm.get("numero_semana")
    fi = str(sm.get("fecha_inicio") or "—")
    ff = str(sm.get("fecha_fin") or "—")
    contrato = _row(
        "contratos",
        "numero, objeto, contratista, nit, interventoria, logo_contratista",
        id=contrato_id,
    )
    if not contrato:
        raise HTTPException(404, "Contrato no encontrado")
    u = current_user if isinstance(current_user, dict) else dict(current_user)
    return {
        "contrato": contrato,
        "semana": sm,
        "items": items,
        "total_costo": float(total or 0.0),
        "nsem": nsem,
        "fi": fi,
        "ff": ff,
        "c3_label": "SEMANA",
        "c3_value": f"N° {nsem}",
        "c4_label": "VIGENCIA",
        "c4_value": f"{fi} — {ff}",
        "pie_contexto": (
            f"Semana N° {nsem} · {fi} — {ff} · Registros nivel 3 aprobados y bloqueados"
        ),
        "titulo_documento": (
            "INFORME EJECUCIÓN SEMANAL (CONCILIACIÓN INTERVENTORÍA–CONTRATISTA)"
        ),
        "usuario_nombre": f"{u.get('nombre','')} {u.get('apellidos','')}".strip() or "—",
        "usuario_cargo": u.get("cargo_nombre", "—") or "—",
    }


def _contexto_cc_sem_002_item(
    contrato_id: int, semana_id: int, item_numero: str, current_user: dict
) -> Dict[str, Any]:
    """Fuente única PDF+Excel CC-SEM-002 por ítem."""
    if not _semana_pertenece_contrato(contrato_id, semana_id):
        raise HTTPException(404, "Semana no encontrada en este contrato")
    registros = fetch_registros_memoria_conciliacion(
        _sb, contrato_id, item_numero, semana_id=semana_id, item_exacto=True
    )
    if not registros:
        raise HTTPException(404, "No hay registros para este ítem y semana")
    contrato = _row(
        "contratos",
        "numero, objeto, contratista, nit, interventoria, logo_contratista",
        id=contrato_id,
    )
    if not contrato:
        raise HTTPException(404, "Contrato no encontrado")
    u = current_user if isinstance(current_user, dict) else dict(current_user)
    item_info = _item_info_desde_registros(registros, item_numero)
    sm = _row("so_semanas", "numero_semana, fecha_inicio, fecha_fin", id=semana_id) or {}
    nsem = sm.get("numero_semana")
    fi = str(sm.get("fecha_inicio") or "—")
    ff = str(sm.get("fecha_fin") or "—")
    conc_meta = {
        "titulo": "RESUMEN ACTIVIDADES — CONCILIACIÓN SEMANAL (INTERVENTORÍA–CONTRATISTA)",
        "codigo": CODIGO_FORMATO_CCD_CC_SEM_002,
        "cells": [
            ("CONTRATO", str(contrato.get("numero") or "")),
            ("SEMANA", f"N° {nsem}"),
            ("VIGENCIA", f"{fi} — {ff}"),
            ("REFERENCIA", "Cantidades ejecutadas — conciliación"),
        ],
    }
    fmt = CODIGO_FORMATO_CCD_CC_SEM_002
    firma_cfg = _get_firma_cfg_para_documento(
        contrato_id, fmt, contexto_tipo="semana", contexto_id=semana_id
    )
    sub, corte = _sub_corte_dummy_memoria()
    return {
        "contrato": contrato,
        "registros": registros,
        "item_info": item_info,
        "sm": sm,
        "nsem": nsem,
        "fi": fi,
        "ff": ff,
        "conc_meta": conc_meta,
        "firma_cfg": firma_cfg,
        "fmt": fmt,
        "sub": sub,
        "corte": corte,
        "pie_fotos_contexto": f"Semana N° {nsem} · {fi} — {ff}",
        "usuario_nombre": f"{u.get('nombre','')} {u.get('apellidos','')}".strip() or "—",
        "usuario_cargo": u.get("cargo_nombre", "—") or "—",
    }


def _contexto_cc_mes_002_item(
    contrato_id: int,
    acta_id: int,
    item_numero: str,
    current_user: dict,
    *,
    nivel_aprobacion: Optional[int] = None,
) -> Dict[str, Any]:
    """Fuente única PDF+Excel CC-MES-002 por ítem."""
    if not _acta_pertenece_contrato(contrato_id, acta_id):
        raise HTTPException(404, "Acta no encontrada en este contrato")
    registros = fetch_registros_memoria_cc_mes_alineado_acta(
        _sb,
        contrato_id,
        item_numero,
        acta_rpo_id=acta_id,
        item_exacto=True,
        nivel_aprobacion=nivel_aprobacion,
    )
    registros = _filtrar_registros_memorias_al_informe(contrato_id, registros)
    if not registros:
        raise HTTPException(404, "No hay registros para este ítem y acta")
    contrato = _row(
        "contratos",
        "numero, objeto, contratista, nit, interventoria, logo_contratista",
        id=contrato_id,
    )
    if not contrato:
        raise HTTPException(404, "Contrato no encontrado")
    u = current_user if isinstance(current_user, dict) else dict(current_user)
    item_info = _item_info_desde_registros(registros, item_numero)
    ac = _row("actas", "numero_rpo, consecutivo, fecha_inicio, fecha_fin", id=acta_id) or {}
    nrpo = str(ac.get("numero_rpo") or ac.get("consecutivo") or acta_id)
    cons = str(ac.get("consecutivo") or "—")
    conc_meta = _conc_meta_cc_mes_002(contrato, ac)
    fmt = CODIGO_FORMATO_CCD_CC_MES_002
    firma_cfg = _get_firma_cfg_para_documento(
        contrato_id, fmt, contexto_tipo="acta_rpo", contexto_id=acta_id
    )
    sub, corte = _sub_corte_dummy_memoria()
    return {
        "contrato": contrato,
        "acta": ac,
        "registros": registros,
        "item_info": item_info,
        "nrpo": nrpo,
        "cons": cons,
        "conc_meta": conc_meta,
        "firma_cfg": firma_cfg,
        "fmt": fmt,
        "sub": sub,
        "corte": corte,
        "pie_fotos_contexto": f"Acta RPO {nrpo} · cons. {cons}",
        "usuario_nombre": f"{u.get('nombre','')} {u.get('apellidos','')}".strip() or "—",
        "usuario_cargo": u.get("cargo_nombre", "—") or "—",
    }


def _datos_cc_mes_002_acta_completo(
    contrato_id: int,
    acta_id: int,
    current_user: dict,
    *,
    nivel_aprobacion: Optional[int] = None,
) -> Dict[str, Any]:
    """Datos compartidos PDF+Excel CC-MES-002 completo (sin HTML ni firmas URI)."""
    if not _acta_pertenece_contrato(contrato_id, acta_id):
        raise HTTPException(404, "Acta no encontrada en este contrato")
    todos = fetch_registros_memoria_cc_mes_acta_todos(
        _sb, contrato_id, acta_id, nivel_aprobacion=nivel_aprobacion
    )
    todos = _filtrar_registros_memorias_al_informe(contrato_id, todos)
    if not todos:
        raise HTTPException(
            status_code=404,
            detail="No hay registros aprobados en esta acta para generar memorias",
        )
    items_agg, _total = aggregate_items_conciliacion(todos)
    _sort_items_corte_por_item_numero_asc(items_agg)
    numeros = [
        (it.get("item_numero") or "").strip()
        for it in items_agg
        if (it.get("item_numero") or "").strip()
    ]
    by_item = {k: regs for k, regs in group_registros_memoria_por_item(todos)}
    contrato = _row(
        "contratos",
        "numero, objeto, contratista, nit, interventoria, logo_contratista",
        id=contrato_id,
    )
    if not contrato:
        raise HTTPException(404, "Contrato no encontrado")
    u = current_user if isinstance(current_user, dict) else dict(current_user)
    ac = _row("actas", "numero_rpo, consecutivo, fecha_inicio, fecha_fin", id=acta_id) or {}
    nrpo = str(ac.get("numero_rpo") or ac.get("consecutivo") or acta_id)
    cons = str(ac.get("consecutivo") or "—")
    return {
        "contrato": contrato,
        "acta": ac,
        "items_agg": items_agg,
        "numeros": numeros,
        "by_item": by_item,
        "nrpo": nrpo,
        "cons": cons,
        "conc_meta": _conc_meta_cc_mes_002(contrato, ac),
        "firma_cfg": _get_firma_cfg_para_documento(
            contrato_id,
            CODIGO_FORMATO_CCD_CC_MES_002,
            contexto_tipo="acta_rpo",
            contexto_id=acta_id,
        ),
        "fmt": CODIGO_FORMATO_CCD_CC_MES_002,
        "pie": f"Acta RPO {nrpo} · cons. {cons}",
        "usuario_nombre": f"{u.get('nombre','')} {u.get('apellidos','')}".strip() or "—",
        "usuario_cargo": u.get("cargo_nombre", "—") or "—",
    }


@router.get("/{contrato_id}/pdf/cc-sem-001/semana/{semana_id}")
def pdf_cc_sem_001_semana(
    contrato_id: int,
    semana_id: int,
    current_user=Depends(_get_user),
):
    _perm_informes_ccd(current_user, "ver")
    ctx = _contexto_cc_sem_001(contrato_id, semana_id, current_user)
    pdf_bytes = _pdf_bytes_conciliacion_informe_v1(
        contrato_id,
        current_user,
        formato_codigo=CODIGO_FORMATO_CCD_CC_SEM_001,
        contexto_tipo="semana",
        contexto_id=semana_id,
        titulo_documento=ctx["titulo_documento"],
        c3_label=ctx["c3_label"],
        c3_value=ctx["c3_value"],
        c4_label=ctx["c4_label"],
        c4_value=ctx["c4_value"],
        pie_contexto=ctx["pie_contexto"],
        items=ctx["items"],
        total_costo=ctx["total_costo"],
    )
    fname = _safe_filename_part(f"CC-SEM-001_semana_{ctx['nsem']}.pdf")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


def _items_informe_mes_presentacion(items, agrupar_np: bool = False):
    """Presentación del cuadro. Sin el flag, la lista queda exactamente como está."""
    if not agrupar_np:
        return items
    from informe_mes_items import agrupar_items_np_en_capitulo

    return agrupar_items_np_en_capitulo(items)


@router.get("/{contrato_id}/pdf/cc-mes-001/acta/{acta_id}")
def pdf_cc_mes_001_acta(
    contrato_id: int,
    acta_id: int,
    nivel_aprobacion: Optional[int] = _NIVEL_APROBACION_MES_Q,
    agrupar_np: bool = Query(
        False,
        description="Si es verdadero, los ítems NP- van al capítulo NO PREVISTOS al final.",
    ),
    current_user=Depends(_get_user),
):
    _perm_informes_ccd(current_user, "ver")
    if not _acta_pertenece_contrato(contrato_id, acta_id):
        raise HTTPException(404, "Acta no encontrada en este contrato")
    niv = _nivel_aprobacion_mes_query(contrato_id, nivel_aprobacion)
    pdf_bytes = _pdf_bytes_cc_mes_001_desde_ctx(
        contrato_id, acta_id, current_user, nivel_aprobacion=niv, agrupar_np=bool(agrupar_np)
    )
    ac = _row("actas", "id, numero_rpo, consecutivo", id=acta_id) or {}
    nrpo = str(ac.get("numero_rpo") or ac.get("consecutivo") or acta_id)
    fname = _safe_filename_part(f"CC-MES-001_acta_{nrpo}.pdf")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


def _pdf_bytes_cc_mes_001_desde_ctx(
    contrato_id: int,
    acta_id: int,
    current_user: dict,
    *,
    nivel_aprobacion: Optional[int] = None,
    agrupar_np: bool = False,
) -> bytes:
    """PDF CC-MES-001 landscape: ítems 4 bloques + resumen conciliación (misma lógica que popup)."""
    ctx = _contexto_acta_mes_conciliacion(
        contrato_id, acta_id, current_user, nivel_aprobacion=nivel_aprobacion
    )
    contrato = ctx["contrato"]
    acta = ctx["acta"]
    items = _items_informe_mes_presentacion(ctx["items"], agrupar_np)
    total_costo = ctx["total_costo"]
    usuario_nombre = ctx["usuario_nombre"]
    usuario_cargo = ctx["usuario_cargo"]
    nrpo = str(acta.get("numero_rpo") or acta.get("consecutivo") or acta_id)
    cons = str(acta.get("consecutivo") or "—")
    fa = "—"
    firma_cfg = _get_firma_cfg_para_documento(
        contrato_id, CODIGO_FORMATO_CCD_CC_MES_001, contexto_tipo="acta_rpo", contexto_id=acta_id
    )
    fc = firma_cfg or {}
    e_uid = _opt_usuario_id(fc.get("elaboro_usuario_id"))
    r_uid = _opt_usuario_id(fc.get("reviso_usuario_id"))
    a_uid = _opt_usuario_id(fc.get("aprobo_usuario_id"))
    enom = str(fc.get("elaboro_nombre") or "").strip()
    rnom = str(fc.get("reviso_nombre") or "").strip()
    anom = str(fc.get("aprobo_nombre") or "").strip()
    elaboro_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "acta_rpo", acta_id, CODIGO_FORMATO_CCD_CC_MES_001, "elaboro", e_uid, enom, current_user
    )
    reviso_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "acta_rpo", acta_id, CODIGO_FORMATO_CCD_CC_MES_001, "reviso", r_uid, rnom, current_user
    )
    aprobo_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "acta_rpo", acta_id, CODIGO_FORMATO_CCD_CC_MES_001, "aprobo", a_uid, anom, current_user
    )
    elaboro_marca = _ccd_marca_detalle_slot_contexto(
        contrato_id, "acta_rpo", acta_id, CODIGO_FORMATO_CCD_CC_MES_001, "elaboro"
    )
    reviso_marca = _ccd_marca_detalle_slot_contexto(
        contrato_id, "acta_rpo", acta_id, CODIGO_FORMATO_CCD_CC_MES_001, "reviso"
    )
    aprobo_marca = _ccd_marca_detalle_slot_contexto(
        contrato_id, "acta_rpo", acta_id, CODIGO_FORMATO_CCD_CC_MES_001, "aprobo"
    )
    _conc = ctx.get("conciliacion") or {}
    vista_sin_conciliar = str(_conc.get("estado") or "") != "enviado"
    html = _html_cc_mes_001_v1(
        contrato,
        acta,
        items,
        total_costo,
        usuario_nombre,
        usuario_cargo,
        firma_cfg=firma_cfg,
        elaboro_firma_data_uri=elaboro_uri,
        reviso_firma_data_uri=reviso_uri,
        aprobo_firma_data_uri=aprobo_uri,
        aiu_resumen=ctx.get("aiu_resumen"),
        otros_conceptos=ctx.get("otros_conceptos") or [],
        gran_total=ctx.get("gran_total"),
        amortizacion=ctx.get("amortizacion"),
        items_sin_precio=ctx.get("items_sin_precio") or [],
        vista_sin_conciliar=vista_sin_conciliar,
        resumen_4cols=ctx.get("resumen_4cols"),
        c3_label="ACTA RPO",
        c3_value=nrpo,
        c4_label="CONSECUTIVO",
        c4_value=cons,
        elaboro_marca=elaboro_marca,
        reviso_marca=reviso_marca,
        aprobo_marca=aprobo_marca,
        pie_contexto=(
            f"Acta RPO {nrpo} · consecutivo {cons} · fecha {fa} · "
            "Bloques Actualizadas|Presente|Acumulado|Saldo · acumulado solo actas enviadas"
        ),
    )
    return _acercar_firmas_pie_mes(_to_pdf(html))


def _y_fin_contenido_sobre_firmas(page, banda_top: float) -> Optional[float]:
    """Última tinta del flujo, sin contar la franja de firmas."""
    limite = banda_top - 1.0
    fin: Optional[float] = None
    for w in page.get_text("words"):
        y0, y1 = float(w[1]), float(w[3])
        if y0 < limite and y1 <= limite + 0.6:
            fin = y1 if fin is None else max(fin, y1)
    for draw in page.get_drawings():
        rect = draw.get("rect")
        if rect is None or rect.is_empty or rect.height > 120:
            continue
        if rect.y0 < limite and rect.y1 <= limite + 0.4:
            fin = float(rect.y1) if fin is None else max(fin, float(rect.y1))
    return fin


def _acercar_firmas_pie_mes(pdf: bytes) -> bytes:
    """Identidad: las firmas permanecen en la franja inferior fija.

    Subir la franja (versión anterior) dejaba un vacío grande *bajo* el bloque
    de firmas (medido >12 mm). El criterio vigente es margen inferior ≤ 5 mm
    bajo las firmas y hueco, si lo hay, *encima* de la franja.
    """
    return pdf


def _html_cc_mes_001_v1(
    contrato,
    acta,
    items,
    total_costo,
    usuario_nombre,
    usuario_cargo,
    firma_cfg: Optional[Dict[str, Any]] = None,
    elaboro_firma_data_uri: Optional[str] = None,
    reviso_firma_data_uri: Optional[str] = None,
    aprobo_firma_data_uri: Optional[str] = None,
    *,
    aiu_resumen: Optional[Dict[str, Any]] = None,
    otros_conceptos: Optional[List[dict]] = None,
    gran_total: Optional[float] = None,
    amortizacion: Optional[Dict[str, Any]] = None,
    items_sin_precio: Optional[List[str]] = None,
    vista_sin_conciliar: bool = False,
    resumen_4cols: Optional[Dict[str, Any]] = None,
    c3_label: str = "ACTA RPO",
    c3_value: str = "—",
    c4_label: str = "CONSECUTIVO",
    c4_value: str = "—",
    pie_contexto: str = "",
    elaboro_marca: Optional[Tuple[str, str, str, str]] = None,
    reviso_marca: Optional[Tuple[str, str, str, str]] = None,
    aprobo_marca: Optional[Tuple[str, str, str, str]] = None,
) -> str:
    """CC-MES-001 landscape: mismos bloques/resumen que CC-SUB-001, encabezado de acta mensual."""
    # Valores en celdas meta: c3_value en slot SUBCONTRATISTA, c4_value vía consecutivo del corte
    sub = {
        "razon_social": c3_value,
        "nombre_contacto": str((firma_cfg or {}).get("aprobo_nombre") or "").strip() or "—",
    }
    try:
        cons_int = int(float(str(c4_value).replace(",", "."))) if str(c4_value).strip() not in ("", "—") else 0
    except (TypeError, ValueError):
        cons_int = 0
    corte = {
        "consecutivo": cons_int or (acta or {}).get("consecutivo"),
        "fecha_inicio": (acta or {}).get("fecha_inicio") if isinstance(acta, dict) else None,
        "fecha_fin": (acta or {}).get("fecha_fin") if isinstance(acta, dict) else None,
    }
    html = _html_cc_sub_v1_plain(
        contrato,
        sub,
        corte,
        items,
        total_costo,
        usuario_nombre,
        usuario_cargo,
        firma_cfg=firma_cfg,
        elaboro_firma_data_uri=elaboro_firma_data_uri,
        reviso_firma_data_uri=reviso_firma_data_uri,
        aiu_resumen=aiu_resumen,
        otros_conceptos=otros_conceptos,
        gran_total=gran_total,
        amortizacion=amortizacion,
        items_sin_precio=items_sin_precio,
        vista_sin_conciliar=vista_sin_conciliar,
        resumen_4cols=resumen_4cols,
        firmas_pie=True,
        elaboro_marca=elaboro_marca,
        reviso_marca=reviso_marca,
        aprobo_firma_data_uri=aprobo_firma_data_uri,
        aprobo_marca=aprobo_marca,
        aprobo_desde_firma_cfg=True,
    )
    html = html.replace(CODIGO_FORMATO_CCD_CC_SUB_001, CODIGO_FORMATO_CCD_CC_MES_001)
    html = html.replace(
        "INFORME CORTE DE SUB CONTRATISTA",
        "INFORME EJECUCIÓN MENSUAL (CONCILIACIÓN INTERVENTORÍA–CONTRATISTA)",
    )
    html = html.replace(">SUB CONTRATISTA<", f">{_h(c3_label)}<")
    html = html.replace(">CORTE<", f">{_h(c4_label)}<")
    if pie_contexto:
        html = html.replace(
            "Período del corte:",
            f"{_h(pie_contexto)} · Período:",
            1,
        )
    return html


@router.get("/{contrato_id}/pdf/cc-sem-002/semana/{semana_id}")
def pdf_cc_sem_002_semana(
    contrato_id: int,
    semana_id: int,
    item_numero: str = Query(...),
    current_user=Depends(_get_user),
):
    _perm_informes_ccd(current_user, "ver")
    ctx = _contexto_cc_sem_002_item(contrato_id, semana_id, item_numero, current_user)
    fmt = ctx["fmt"]
    firma_cfg = ctx["firma_cfg"]
    fc = firma_cfg or {}
    e_uid = _opt_usuario_id(fc.get("elaboro_usuario_id"))
    r_uid = _opt_usuario_id(fc.get("reviso_usuario_id"))
    a_uid = _opt_usuario_id(fc.get("aprobo_usuario_id"))
    enom = str(fc.get("elaboro_nombre") or "").strip()
    rnom = str(fc.get("reviso_nombre") or "").strip()
    anom = str(fc.get("aprobo_nombre") or "").strip()
    elaboro_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "semana", semana_id, fmt, "elaboro", e_uid, enom, current_user
    )
    reviso_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "semana", semana_id, fmt, "reviso", r_uid, rnom, current_user
    )
    aprobo_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "semana", semana_id, fmt, "aprobo", a_uid, anom, current_user
    )
    elaboro_marca, reviso_marca, aprobo_marca = _ccd_marcas_tres_slots_contexto(
        contrato_id, "semana", semana_id, fmt
    )
    html = _html_memoria_item(
        ctx["contrato"],
        ctx["sub"],
        ctx["corte"],
        ctx["item_info"],
        ctx["registros"],
        ctx["usuario_nombre"],
        ctx["usuario_cargo"],
        firma_cfg=firma_cfg,
        elaboro_firma_data_uri=elaboro_uri,
        reviso_firma_data_uri=reviso_uri,
        conc_meta=ctx["conc_meta"],
        aprobo_firma_data_uri=aprobo_uri,
        aprobo_interventoria_desde_config=True,
        pie_fotos_contexto=ctx["pie_fotos_contexto"],
        estilo_formato_codigo=fmt,
        elaboro_marca=elaboro_marca,
        reviso_marca=reviso_marca,
        aprobo_marca=aprobo_marca,
    )
    pdf_bytes = _to_pdf(html)
    item_safe = _safe_filename_part(item_numero.replace("/", "-").replace(" ", ""))
    fname = _safe_filename_part(f"CC-SEM-002_semana{ctx['nsem']}_{item_safe}.pdf")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/{contrato_id}/pdf/cc-sem-002/semana/{semana_id}/completo")
def pdf_cc_sem_002_semana_completo(
    contrato_id: int,
    semana_id: int,
    current_user=Depends(_get_user),
):
    """Un solo PDF CC-SEM-002: todos los ítems de la semana (mismo formato que por ítem, salto entre ítems)."""
    _perm_informes_ccd(current_user, "ver")
    try:
        if not _semana_pertenece_contrato(contrato_id, semana_id):
            raise HTTPException(404, "Semana no encontrada en este contrato")
        reg_agg = fetch_registros_conciliacion(_sb, contrato_id, semana_id=semana_id)
        items_agg, _total = aggregate_items_conciliacion(reg_agg)
        _sort_items_corte_por_item_numero_asc(items_agg)
        numeros = [
            (it.get("item_numero") or "").strip()
            for it in items_agg
            if (it.get("item_numero") or "").strip()
        ]
        if not numeros:
            raise HTTPException(
                status_code=404,
                detail="No hay registros en esta semana para generar memorias",
            )

        contrato = _row(
            "contratos",
            "numero, objeto, contratista, nit, interventoria, logo_contratista",
            id=contrato_id,
        )
        if not contrato:
            raise HTTPException(404, "Contrato no encontrado")
        u = current_user if isinstance(current_user, dict) else dict(current_user)
        usuario_nombre = f"{u.get('nombre','')} {u.get('apellidos','')}".strip() or "—"
        usuario_cargo = u.get("cargo_nombre", "—") or "—"
        sm = _row("so_semanas", "numero_semana, fecha_inicio, fecha_fin", id=semana_id) or {}
        nsem = sm.get("numero_semana")
        fi = str(sm.get("fecha_inicio") or "—")
        ff = str(sm.get("fecha_fin") or "—")
        conc_meta = {
            "titulo": "RESUMEN ACTIVIDADES — CONCILIACIÓN SEMANAL (INTERVENTORÍA–CONTRATISTA)",
            "codigo": CODIGO_FORMATO_CCD_CC_SEM_002,
            "cells": [
                ("CONTRATO", str(contrato.get("numero") or "")),
                ("SEMANA", f"N° {nsem}"),
                ("VIGENCIA", f"{fi} — {ff}"),
                ("REFERENCIA", "Cantidades ejecutadas — conciliación"),
            ],
        }
        fmt = CODIGO_FORMATO_CCD_CC_SEM_002
        firma_cfg = _get_firma_cfg_para_documento(contrato_id, fmt, contexto_tipo="semana", contexto_id=semana_id)
        fc = firma_cfg or {}
        e_uid = _opt_usuario_id(fc.get("elaboro_usuario_id"))
        r_uid = _opt_usuario_id(fc.get("reviso_usuario_id"))
        a_uid = _opt_usuario_id(fc.get("aprobo_usuario_id"))
        enom = str(fc.get("elaboro_nombre") or "").strip()
        rnom = str(fc.get("reviso_nombre") or "").strip()
        anom = str(fc.get("aprobo_nombre") or "").strip()
        elaboro_uri = _firma_data_uri_para_slot_contexto(
            contrato_id, "semana", semana_id, fmt, "elaboro", e_uid, enom, current_user
        )
        reviso_uri = _firma_data_uri_para_slot_contexto(
            contrato_id, "semana", semana_id, fmt, "reviso", r_uid, rnom, current_user
        )
        aprobo_uri = _firma_data_uri_para_slot_contexto(
            contrato_id, "semana", semana_id, fmt, "aprobo", a_uid, anom, current_user
        )
        elaboro_marca, reviso_marca, aprobo_marca = _ccd_marcas_tres_slots_contexto(
            contrato_id, "semana", semana_id, fmt
        )
        sub, corte = _sub_corte_dummy_memoria()
        est = _merge_estilo_pdf(fc.get("estilo_pdf"), fmt)
        estilo_css = _memoria_pdf_estilo_css(est)

        parts: list[str] = []
        for item_numero in numeros:
            registros = fetch_registros_memoria_conciliacion(
                _sb, contrato_id, item_numero, semana_id=semana_id, item_exacto=True
            )
            if not registros:
                continue
            item_info = _item_info_desde_registros(registros, item_numero)
            inner = _html_memoria_item_body(
                contrato,
                sub,
                corte,
                item_info,
                registros,
                usuario_nombre,
                usuario_cargo,
                firma_cfg=firma_cfg,
                elaboro_firma_data_uri=elaboro_uri,
                reviso_firma_data_uri=reviso_uri,
                conc_meta=conc_meta,
                aprobo_firma_data_uri=aprobo_uri,
                aprobo_interventoria_desde_config=True,
                pie_fotos_contexto=f"Semana N° {nsem} · {fi} — {ff}",
                elaboro_marca=elaboro_marca,
                reviso_marca=reviso_marca,
                aprobo_marca=aprobo_marca,
            )
            if parts:
                parts.append("<pdf:nextpage />")
            parts.append(inner)

        if not parts:
            raise HTTPException(
                status_code=404,
                detail="No hay registros aprobados por ítem en esta semana",
            )

        html = _wrap_memoria_item_html("".join(parts), estilo_css)
        try:
            pdf_bytes = _to_pdf(html)
        except Exception as e:
            _log.exception("pdf_cc_sem_002_semana_completo: fallo PDF")
            raise HTTPException(500, f"Error generando PDF memoria semanal completa: {e!s}") from e

        fname = _safe_filename_part(f"CC-SEM-002_semana{nsem}_todos-items.pdf")
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("pdf_cc_sem_002_semana_completo: error no controlado")
        raise HTTPException(500, f"Error interno memoria PDF semanal completa: {repr(e)}")


@router.get("/{contrato_id}/pdf/cc-mes-002/acta/{acta_id}")
def pdf_cc_mes_002_acta(
    contrato_id: int,
    acta_id: int,
    item_numero: str = Query(...),
    nivel_aprobacion: Optional[int] = _NIVEL_APROBACION_MES_Q,
    current_user=Depends(_get_user),
):
    _perm_informes_ccd(current_user, "ver")
    niv = _nivel_aprobacion_mes_query(contrato_id, nivel_aprobacion)
    ctx = _contexto_cc_mes_002_item(
        contrato_id, acta_id, item_numero, current_user, nivel_aprobacion=niv
    )
    fmt = ctx["fmt"]
    firma_cfg = ctx["firma_cfg"]
    fc = firma_cfg or {}
    e_uid = _opt_usuario_id(fc.get("elaboro_usuario_id"))
    r_uid = _opt_usuario_id(fc.get("reviso_usuario_id"))
    a_uid = _opt_usuario_id(fc.get("aprobo_usuario_id"))
    enom = str(fc.get("elaboro_nombre") or "").strip()
    rnom = str(fc.get("reviso_nombre") or "").strip()
    anom = str(fc.get("aprobo_nombre") or "").strip()
    elaboro_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "acta_rpo", acta_id, fmt, "elaboro", e_uid, enom, current_user
    )
    reviso_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "acta_rpo", acta_id, fmt, "reviso", r_uid, rnom, current_user
    )
    aprobo_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "acta_rpo", acta_id, fmt, "aprobo", a_uid, anom, current_user
    )
    elaboro_marca, reviso_marca, aprobo_marca = _ccd_marcas_tres_slots_contexto(
        contrato_id, "acta_rpo", acta_id, fmt
    )
    html = _html_memoria_item(
        ctx["contrato"],
        ctx["sub"],
        ctx["corte"],
        ctx["item_info"],
        ctx["registros"],
        ctx["usuario_nombre"],
        ctx["usuario_cargo"],
        firma_cfg=firma_cfg,
        elaboro_firma_data_uri=elaboro_uri,
        reviso_firma_data_uri=reviso_uri,
        conc_meta=ctx["conc_meta"],
        aprobo_firma_data_uri=aprobo_uri,
        aprobo_interventoria_desde_config=True,
        pie_fotos_contexto=ctx["pie_fotos_contexto"],
        estilo_formato_codigo=fmt,
        firmas_pie=True,
        elaboro_marca=elaboro_marca,
        reviso_marca=reviso_marca,
        aprobo_marca=aprobo_marca,
    )
    pdf_bytes = _acercar_firmas_pie_mes(_to_pdf(html))
    item_safe = _safe_filename_part(item_numero.replace("/", "-").replace(" ", ""))
    fname = _safe_filename_part(f"CC-MES-002_acta_{ctx['nrpo']}_{item_safe}.pdf")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/{contrato_id}/pdf/cc-sem-001/semana/{semana_id}/con-sello-firma")
def pdf_cc_sem_001_semana_con_sello_firma(
    contrato_id: int,
    semana_id: int,
    current_user=Depends(_get_user),
):
    """Mismo PDF que CC-SEM-001 + página final de sello (firma de perfil, SHA-256, fecha)."""
    _perm_informes_ccd(current_user, "ver")
    if not _semana_pertenece_contrato(contrato_id, semana_id):
        raise HTTPException(404, "Semana no encontrada en este contrato")
    reg = fetch_registros_conciliacion(_sb, contrato_id, semana_id=semana_id)
    items, total = aggregate_items_conciliacion(reg)
    _sort_items_corte_por_item_numero_asc(items)
    sm = _row("so_semanas", "id, numero_semana, fecha_inicio, fecha_fin", id=semana_id) or {}
    nsem = sm.get("numero_semana")
    fi = str(sm.get("fecha_inicio") or "—")
    ff = str(sm.get("fecha_fin") or "—")
    pdf_bytes = _pdf_bytes_conciliacion_informe_v1(
        contrato_id,
        current_user,
        formato_codigo=CODIGO_FORMATO_CCD_CC_SEM_001,
        contexto_tipo="semana",
        contexto_id=semana_id,
        titulo_documento="INFORME EJECUCIÓN SEMANAL (CONCILIACIÓN INTERVENTORÍA–CONTRATISTA)",
        c3_label="SEMANA",
        c3_value=f"N° {nsem}",
        c4_label="VIGENCIA",
        c4_value=f"{fi} — {ff}",
        pie_contexto=f"Semana N° {nsem} · {fi} — {ff} · Registros nivel 3 aprobados y bloqueados",
        items=items,
        total_costo=total,
    )
    fname = _safe_filename_part(f"CC-SEM-001_semana_{nsem}.pdf")
    ctr = _row("contratos", "numero", id=contrato_id) or {}
    return _attachment_pdf_con_pagina_sello_usuario(
        pdf_bytes,
        current_user,
        titulo_doc=f"Informe ejecución semanal CC-SEM-001 — Semana N° {nsem} — {fi} — {ff}",
        formato_ccd=CODIGO_FORMATO_CCD_CC_SEM_001,
        contrato_numero=str(ctr.get("numero") or ""),
        nombre_archivo_pdf=fname,
    )


@router.get("/{contrato_id}/pdf/cc-mes-001/acta/{acta_id}/con-sello-firma")
def pdf_cc_mes_001_acta_con_sello_firma(
    contrato_id: int,
    acta_id: int,
    nivel_aprobacion: Optional[int] = _NIVEL_APROBACION_MES_Q,
    agrupar_np: bool = Query(
        False,
        description="Si es verdadero, los ítems NP- van al capítulo NO PREVISTOS al final.",
    ),
    current_user=Depends(_get_user),
):
    """Mismo PDF que CC-MES-001 + página final de sello."""
    _perm_informes_ccd(current_user, "ver")
    if not _acta_pertenece_contrato(contrato_id, acta_id):
        raise HTTPException(404, "Acta no encontrada en este contrato")
    niv = _nivel_aprobacion_mes_query(contrato_id, nivel_aprobacion)
    pdf_bytes = _pdf_bytes_cc_mes_001_desde_ctx(
        contrato_id, acta_id, current_user, nivel_aprobacion=niv, agrupar_np=bool(agrupar_np)
    )
    ac = _row("actas", "id, numero_rpo, consecutivo", id=acta_id) or {}
    nrpo = str(ac.get("numero_rpo") or ac.get("consecutivo") or acta_id)
    fname = _safe_filename_part(f"CC-MES-001_acta_{nrpo}.pdf")
    ctr = _row("contratos", "numero", id=contrato_id) or {}
    return _attachment_pdf_con_pagina_sello_usuario(
        pdf_bytes,
        current_user,
        titulo_doc=f"Informe ejecución mensual CC-MES-001 — Acta RPO {nrpo}",
        formato_ccd=CODIGO_FORMATO_CCD_CC_MES_001,
        contrato_numero=str(ctr.get("numero") or ""),
        nombre_archivo_pdf=fname,
    )


@router.get("/{contrato_id}/json/informe-gerencia")
def json_informe_gerencia_pareja(
    contrato_id: int,
    acta_presente: int = Query(..., description="Acta RPO cuyo contexto CCD aplica a firmas"),
    acta_referencia: Optional[int] = Query(
        None, description="Otro acta RPO para columnas de comparación (opcional)"
    ),
    current_user=Depends(_get_user),
):
    """JSON (modo clásico) dos actas. Preferir /json/informe-gerencia-matriz para 4 columnas v2."""
    _perm_informes_ccd(current_user, "ver")
    if not _acta_pertenece_contrato(contrato_id, acta_presente):
        raise HTTPException(404, "Acta (presente) no encontrada")
    a_ref = int(acta_referencia) if acta_referencia is not None else None
    if a_ref is not None and (not _acta_pertenece_contrato(contrato_id, a_ref) or a_ref == int(acta_presente)):
        raise HTTPException(400, "Acta de referencia no válida")
    ids: List[int] = [int(acta_presente)]
    if a_ref is not None:
        ids.append(a_ref)
    rmap = rpo_conciliacion_por_contrato(_sb, contrato_id, ids)
    d_p = rmap.get(int(acta_presente)) or _rpo_gerencia_vacio()
    d_a = rmap.get(int(a_ref)) if a_ref is not None else None
    if d_a is None and a_ref is not None:
        d_a = _rpo_gerencia_vacio()
    filas = _merge_filas_gerencia_dos_actas(d_p.get("por_capitulo"), d_a.get("por_capitulo") if d_a else None)
    return {
        "formato_ccd": CODIGO_FORMATO_CCD_CC_GER_001,
        "criterio": "Costo directo aprobado en interventoría: N1, N2 y N3 aprobado en cascada (SICOE Obra).",
        "acta_presente_id": int(acta_presente),
        "acta_referencia_id": a_ref,
        "contexto_firma_ccd": {"tipo": "acta_rpo", "id": int(acta_presente)},
        "totales": {
            "acta_presente_cdirecto": d_p.get("costo_directo_total"),
            "acta_referencia_cdirecto": (d_a or {}).get("costo_directo_total") if a_ref is not None else None,
        },
        "por_capitulo_merged": [
            {"capitulo": a, "costo_presente": b, "costo_referencia": c, "diferencia": d} for a, b, c, d in filas
        ],
        "secciones_presente": d_p.get("secciones") or {},
    }


@router.get("/{contrato_id}/json/informe-gerencia-matriz")
def json_informe_gerencia_matriz(
    contrato_id: int,
    acta_presente: Optional[int] = Query(
        None,
        description="Opcional. Si se omite: acta RPO **en período** (hoy ∈ fechas del acta), "
        "igual que la matriz SICOE; si no aplica ninguna, la de mayor consecutivo.",
    ),
    refresh: bool = Query(
        False,
        description="true = ignora caché en memoria y recalcula (usar tras correcciones o si el PDF salió mal).",
    ),
    current_user=Depends(_get_user),
):
    """4 columnas exclusivas (Acta anterior / Presente / Pend. interv. / Rech. interv.) por capítulo."""
    _perm_informes_ccd(current_user, "ver")
    if refresh:
        _gerencia_caches_clear()
    d = _construir_datos_informe_gerencia_matriz(
        contrato_id, acta_presente, skip_cache=refresh
    )
    ap = d.get("acta_presente") or {}
    return {
        "formato_ccd": CODIGO_FORMATO_CCD_CC_GER_001,
        "v": 3,
        "contexto_firma_ccd": {"tipo": "acta_rpo", "id": int(ap.get("id") or 0)},
        **d,
    }


def _pdf_cc_ger_001_bytes_cached(
    contrato_id: int,
    current_user,
    acta_presente: Optional[int],
    acta_referencia: Optional[int],
    modo: str,
    *,
    skip_cache: bool = False,
) -> Tuple[bytes, str]:
    m = (modo or "").lower().strip()
    cache_key = _gerencia_pdf_cache_key(contrato_id, acta_presente, m, False)
    if not skip_cache:
        cached = _gerencia_pdf_cache_get(cache_key)
        if cached is not None:
            return cached

    if m in ("pareja", "2", "dos", "clásico", "clasico"):
        raw = _pdf_bytes_informe_gerencia_pareja(
            contrato_id, int(acta_presente), acta_referencia, current_user
        )
        ac = _row("actas", "numero_rpo, consecutivo", id=int(acta_presente)) or {}
        nr = str(ac.get("numero_rpo") or ac.get("consecutivo") or acta_presente)
    else:
        datosg = _construir_datos_informe_gerencia_matriz(
            contrato_id, acta_presente, skip_cache=skip_cache
        )
        raw = _pdf_bytes_informe_gerencia_matriz(
            contrato_id, current_user, acta_presente, datos=datosg
        )
        apd = (datosg.get("acta_presente") or {}) or {}
        nr = str(apd.get("numero_rpo") or apd.get("consecutivo") or apd.get("id") or "ger")
    if not skip_cache:
        _gerencia_pdf_cache_set(cache_key, raw, nr)
    return raw, nr


@router.get("/{contrato_id}/pdf/cc-ger-001")
def pdf_cc_ger_001_pareja(
    contrato_id: int,
    acta_presente: Optional[int] = Query(
        None,
        description="Opcional. Si se omite: acta RPO en período (matriz SICOE); si no hay, mayor consecutivo.",
    ),
    acta_referencia: Optional[int] = Query(
        None, description="(Deprecada en v2) se ignora; usaba comparación 2 actas en modo clásico."
    ),
    modo: str = Query(
        "matriz", description="matriz = 4 col. (defecto). pareja = dos actas requiere acta_presente (Query obligatorio manual)."
    ),
    refresh: bool = Query(False, description="true = recalcula sin caché PDF/matríz."),
    current_user=Depends(_get_user),
):
    """
    PDF CC-GER-001. Por defecto: 4 columnas (horizontal). Acta presente = RPO en período (misma lógica que matriz SICOE), salvo `acta_presente`.
    modo=pareja: comparación 2 actas; acta_presente requerida; acta_referencia opcional.
    """
    _perm_informes_ccd(current_user, "ver")
    m = (modo or "").lower().strip()
    if m in ("pareja", "2", "dos", "clásico", "clasico") and acta_presente is None:
        raise HTTPException(400, "Con modo=pareja debe indicar acta_presente")
    if refresh:
        _gerencia_caches_clear()
    raw, nr = _pdf_cc_ger_001_bytes_cached(
        contrato_id, current_user, acta_presente, acta_referencia, m, skip_cache=refresh
    )
    fname = _safe_filename_part(f"CC-GER-001_RPO{nr}.pdf")
    return Response(
        content=raw,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


def _excel_cc_ger_001_bytes(datos: Dict[str, Any], contrato: dict) -> bytes:
    """Excel CC-GER-001: misma estructura de filas que el PDF matriz (bloques/AIU/IVA/totales).

    Fuente: ``_construir_datos_informe_gerencia_matriz``. Valores numéricos Round0;
    TOTAL GENERAL CD y verificación con fórmulas SUM/resta como en el PDF.
    """
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "CC-GER-001"
    headers = [
        "Capítulo",
        "Acta anterior",
        "Presente acta",
        "Pendientes interventoría",
        "Rechazados interventoría",
    ]
    thin = Side(style="thin", color="9CA3AF")
    bd = Border(left=thin, right=thin, top=thin, bottom=thin)
    fill_th = PatternFill("solid", fgColor="1E3A5F")
    fill_blo = PatternFill("solid", fgColor="1E40AF")
    fill_sub = PatternFill("solid", fgColor="BFDBFE")
    fill_aiu = PatternFill("solid", fgColor="DBEAFE")
    fill_tot = PatternFill("solid", fgColor="93C5FD")
    fill_vacta = PatternFill("solid", fgColor="86EFAC")
    fill_ver = PatternFill("solid", fgColor="FEF3C7")
    for col, h in enumerate(headers, start=1):
        cell = ws.cell(row=1, column=col, value=h)
        cell.font = Font(bold=True, color="FFFFFF", size=10)
        cell.fill = fill_th
        cell.border = bd
        cell.alignment = Alignment(horizontal="center", wrap_text=True)
    ws.column_dimensions["A"].width = 42
    for col in range(2, 6):
        ws.column_dimensions[get_column_letter(col)].width = 16

    def _write_nums(r: int, src: dict, *, bold: bool = False, fill=None, skip_none: bool = False):
        for ci, key in enumerate(("c1", "c2", "c3", "c4"), start=2):
            raw = src.get(key)
            if skip_none and raw is None:
                cell = ws.cell(row=r, column=ci, value="—")
            else:
                cell = ws.cell(row=r, column=ci, value=float(raw or 0))
                cell.number_format = '#,##0'
            cell.border = bd
            if bold:
                cell.font = Font(bold=True)
            if fill is not None:
                cell.fill = fill

    aiu_pac = float(datos.get("aiu_pactado") or 0) or 0.0
    iva_pac = float(datos.get("iva_pactado") or 0) or 0.0
    aiu_lbl = f"AIU ({(aiu_pac * 100):g} % contrato)"
    iva_lbl = f"IVA ({(iva_pac * 100):g} % contrato)"
    row = 2
    cd_rows: List[int] = []
    bloques = datos.get("filas_por_bloque")
    if isinstance(bloques, list) and bloques:
        for bsec in bloques:
            if not isinstance(bsec, dict):
                continue
            titb = str(bsec.get("titulo") or "")
            cell_t = ws.cell(row=row, column=1, value=titb)
            cell_t.font = Font(bold=True, color="FFFFFF", size=9)
            cell_t.fill = fill_blo
            cell_t.border = bd
            for ci in range(2, 6):
                c = ws.cell(row=row, column=ci, value=None)
                c.fill = fill_blo
                c.border = bd
            row += 1
            for frow in bsec.get("filas") or []:
                if not isinstance(frow, dict):
                    continue
                ws.cell(row=row, column=1, value=str(frow.get("capitulo") or "—")).border = bd
                _write_nums(row, frow)
                cd_rows.append(row)
                row += 1
            st = bsec.get("subtotal") or {}
            if bsec.get("id") == "obra":
                st_lbl = "Subtotal Obra con AIU"
            elif bsec.get("id") == "ensayos":
                st_lbl = "Subtotal Obra con IVA"
            else:
                st_lbl = "Subtotal"
            c_lab = ws.cell(row=row, column=1, value=st_lbl)
            c_lab.font = Font(bold=True)
            c_lab.fill = fill_sub
            c_lab.border = bd
            _write_nums(row, st, bold=True, fill=fill_sub)
            row += 1
            f_aiu = bsec.get("fila_aiu")
            if bsec.get("id") == "obra" and isinstance(f_aiu, dict):
                c_lab = ws.cell(row=row, column=1, value=aiu_lbl)
                c_lab.font = Font(bold=True)
                c_lab.fill = fill_aiu
                c_lab.border = bd
                _write_nums(row, f_aiu, bold=True, fill=fill_aiu)
                row += 1
            f_cd_aiu = bsec.get("fila_costo_directo_mas_aiu")
            if bsec.get("id") == "obra" and isinstance(f_cd_aiu, dict):
                c_lab = ws.cell(row=row, column=1, value="Costo Directo + AIU")
                c_lab.font = Font(bold=True)
                c_lab.fill = fill_aiu
                c_lab.border = bd
                _write_nums(row, f_cd_aiu, bold=True, fill=fill_aiu)
                row += 1
            for f_aux in bsec.get("filas_tras_costo_directo_mas_aiu") or []:
                if not isinstance(f_aux, dict) or not f_aux.get("label"):
                    continue
                c_lab = ws.cell(row=row, column=1, value=str(f_aux.get("label") or "—"))
                c_lab.font = Font(bold=True)
                c_lab.border = bd
                _write_nums(row, f_aux, bold=True, skip_none=True)
                row += 1
            f_iva = bsec.get("fila_iva")
            if bsec.get("id") == "ensayos" and isinstance(f_iva, dict):
                c_lab = ws.cell(row=row, column=1, value=iva_lbl)
                c_lab.font = Font(bold=True)
                c_lab.fill = fill_aiu
                c_lab.border = bd
                _write_nums(row, f_iva, bold=True, fill=fill_aiu)
                row += 1
            f_vt_iva = bsec.get("fila_valor_total_obra_iva")
            if bsec.get("id") == "ensayos" and isinstance(f_vt_iva, dict):
                c_lab = ws.cell(row=row, column=1, value="VALOR TOTAL OBRA CON IVA")
                c_lab.font = Font(bold=True)
                c_lab.fill = fill_sub
                c_lab.border = bd
                _write_nums(row, f_vt_iva, bold=True, fill=fill_sub)
                row += 1
    else:
        for frow in datos.get("filas_orden_capitulo") or []:
            if not isinstance(frow, dict):
                continue
            ws.cell(row=row, column=1, value=str(frow.get("capitulo") or "—")).border = bd
            _write_nums(row, frow)
            cd_rows.append(row)
            row += 1

    t = (datos.get("valor_total_acta") or datos.get("totales") or {}) or {}
    c_lab = ws.cell(row=row, column=1, value="VALOR TOTAL ACTA")
    c_lab.font = Font(bold=True)
    c_lab.fill = fill_vacta
    c_lab.border = bd
    _write_nums(row, t, bold=True, fill=fill_vacta)
    row += 1

    # TOTAL GENERAL (costo directo) — SUM solo de filas de capítulo CD
    ws.cell(row=row, column=1, value="TOTAL GENERAL (costo directo)").font = Font(bold=True)
    ws.cell(row=row, column=1).fill = fill_tot
    ws.cell(row=row, column=1).border = bd
    for ci in range(2, 6):
        letter = get_column_letter(ci)
        if cd_rows:
            refs = "+".join(f"{letter}{r}" for r in cd_rows)
            cell = ws.cell(row=row, column=ci, value=f"={refs}")
        else:
            cell = ws.cell(row=row, column=ci, value=0)
        cell.font = Font(bold=True)
        cell.fill = fill_tot
        cell.number_format = '#,##0'
        cell.border = bd
    tot_row = row
    row += 2
    ver = (datos.get("verificacion_total") or {}) or {}
    tot_plat = float(ver.get("total_reportado_plataforma") or 0)
    n_noval = int(ver.get("registros_no_valorizables") or 0)
    ws.cell(row=row, column=1, value="Total reportado plataforma (regla canónica)").border = bd
    c_plat = ws.cell(row=row, column=2, value=tot_plat)
    c_plat.number_format = '#,##0'
    c_plat.fill = fill_ver
    c_plat.border = bd
    row_plat = row
    row += 1
    ws.cell(row=row, column=1, value="Suma 4 columnas (fórmula)").border = bd
    c_suma = ws.cell(
        row=row,
        column=2,
        value=f"=B{tot_row}+C{tot_row}+D{tot_row}+E{tot_row}",
    )
    c_suma.number_format = '#,##0'
    c_suma.fill = fill_ver
    c_suma.border = bd
    row_suma = row
    row += 1
    ws.cell(row=row, column=1, value="Diferencia (debe ser 0)").border = bd
    c_dif = ws.cell(row=row, column=2, value=f"=B{row_plat}-B{row_suma}")
    c_dif.number_format = '#,##0'
    c_dif.font = Font(bold=True)
    c_dif.fill = fill_ver
    c_dif.border = bd
    row += 1
    ws.cell(
        row=row,
        column=1,
        value=f"Registros no valorizables (sin ítem o sin cruce listado): {n_noval}",
    ).border = bd
    ws.cell(row=row + 2, column=1, value=f"Contrato: {contrato.get('numero') or '—'}")
    ap = (datos.get("acta_presente") or {}) or {}
    ws.cell(
        row=row + 3,
        column=1,
        value=f"Acta vigente RPO {ap.get('numero_rpo') or ap.get('consecutivo') or '—'}",
    )
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


@router.get("/{contrato_id}/excel/cc-ger-001")
def excel_cc_ger_001(
    contrato_id: int,
    acta_presente: Optional[int] = Query(
        None,
        description="Opcional. Si se omite: acta RPO en período (matriz SICOE).",
    ),
    refresh: bool = Query(False, description="true = ignora caché y recalcula."),
    current_user=Depends(_get_user),
):
    """Excel CC-GER-001: misma matriz 4 columnas; totales y verificación como fórmulas."""
    _perm_informes_ccd(current_user, "exportar")
    if refresh:
        _gerencia_caches_clear()
    datos = _construir_datos_informe_gerencia_matriz(
        contrato_id, acta_presente, skip_cache=refresh
    )
    contrato = _row(
        "contratos", "numero, objeto, contratista, nit, interventoria", id=contrato_id
    ) or {}
    xbytes = _excel_cc_ger_001_bytes(datos, contrato)
    ap = (datos.get("acta_presente") or {}) or {}
    nr = str(ap.get("numero_rpo") or ap.get("consecutivo") or ap.get("id") or "ger")
    fname = _safe_filename_part(f"CC-GER-001_RPO{nr}.xlsx")
    return Response(
        content=xbytes,
        media_type=_XLSX_MEDIA,
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/{contrato_id}/pdf/cc-ger-001/con-sello-firma")
def pdf_cc_ger_001_pareja_con_sello_firma(
    contrato_id: int,
    acta_presente: Optional[int] = Query(
        None,
        description="Opcional en matriz: RPO en período por defecto; forzar id de acta si se requiere.",
    ),
    acta_referencia: Optional[int] = Query(
        None, description="(Deprecada) solo modo pareja; ignorada en matriz v2"
    ),
    modo: str = Query("matriz", description="matriz | pareja"),
    refresh: bool = Query(False, description="true = recalcula sin caché PDF/matríz."),
    current_user=Depends(_get_user),
):
    """Mismo PDF CC-GER-001 (matriz v2 o pareja) + página de sello (huella, fecha)."""
    _perm_informes_ccd(current_user, "ver")
    m = (modo or "").lower().strip()
    if m in ("pareja", "2", "dos", "clásico", "clasico") and acta_presente is None:
        raise HTTPException(400, "Con modo=pareja debe indicar acta_presente")
    if refresh:
        _gerencia_caches_clear()
    pdf_bytes, nr = _pdf_cc_ger_001_bytes_cached(
        contrato_id, current_user, acta_presente, acta_referencia, m, skip_cache=refresh
    )
    fname = _safe_filename_part(f"CC-GER-001_RPO{nr}.pdf")
    ctr = _row("contratos", "numero", id=contrato_id) or {}
    return _attachment_pdf_con_pagina_sello_usuario(
        pdf_bytes,
        current_user,
        titulo_doc=f"Informe gerencia CC-GER-001 — Acta RPO {nr}",
        formato_ccd=CODIGO_FORMATO_CCD_CC_GER_001,
        contrato_numero=str(ctr.get("numero") or ""),
        nombre_archivo_pdf=fname,
    )


@router.get("/{contrato_id}/pdf/cc-sem-002/semana/{semana_id}/con-sello-firma")
def pdf_cc_sem_002_semana_con_sello_firma(
    contrato_id: int,
    semana_id: int,
    item_numero: str = Query(...),
    current_user=Depends(_get_user),
):
    """Misma memoria CC-SEM-002 que por ítem + página de sello."""
    _perm_informes_ccd(current_user, "ver")
    if not _semana_pertenece_contrato(contrato_id, semana_id):
        raise HTTPException(404, "Semana no encontrada en este contrato")
    registros = fetch_registros_memoria_conciliacion(
        _sb, contrato_id, item_numero, semana_id=semana_id, item_exacto=True
    )
    if not registros:
        raise HTTPException(404, "No hay registros para este ítem y semana")
    contrato = _row(
        "contratos",
        "numero, objeto, contratista, nit, interventoria, logo_contratista",
        id=contrato_id,
    )
    if not contrato:
        raise HTTPException(404, "Contrato no encontrado")
    u = current_user if isinstance(current_user, dict) else dict(current_user)
    usuario_nombre = f"{u.get('nombre','')} {u.get('apellidos','')}".strip() or "—"
    usuario_cargo = u.get("cargo_nombre", "—") or "—"
    item_info = _item_info_desde_registros(registros, item_numero)
    sm = _row("so_semanas", "numero_semana, fecha_inicio, fecha_fin", id=semana_id) or {}
    nsem = sm.get("numero_semana")
    fi = str(sm.get("fecha_inicio") or "—")
    ff = str(sm.get("fecha_fin") or "—")
    conc_meta = {
        "titulo": "RESUMEN ACTIVIDADES — CONCILIACIÓN SEMANAL (INTERVENTORÍA–CONTRATISTA)",
        "codigo": CODIGO_FORMATO_CCD_CC_SEM_002,
        "cells": [
            ("CONTRATO", str(contrato.get("numero") or "")),
            ("SEMANA", f"N° {nsem}"),
            ("VIGENCIA", f"{fi} — {ff}"),
            ("REFERENCIA", "Cantidades ejecutadas — conciliación"),
        ],
    }
    fmt = CODIGO_FORMATO_CCD_CC_SEM_002
    firma_cfg = _get_firma_cfg_para_documento(contrato_id, fmt, contexto_tipo="semana", contexto_id=semana_id)
    fc = firma_cfg or {}
    e_uid = _opt_usuario_id(fc.get("elaboro_usuario_id"))
    r_uid = _opt_usuario_id(fc.get("reviso_usuario_id"))
    a_uid = _opt_usuario_id(fc.get("aprobo_usuario_id"))
    enom = str(fc.get("elaboro_nombre") or "").strip()
    rnom = str(fc.get("reviso_nombre") or "").strip()
    anom = str(fc.get("aprobo_nombre") or "").strip()
    elaboro_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "semana", semana_id, fmt, "elaboro", e_uid, enom, current_user
    )
    reviso_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "semana", semana_id, fmt, "reviso", r_uid, rnom, current_user
    )
    aprobo_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "semana", semana_id, fmt, "aprobo", a_uid, anom, current_user
    )
    elaboro_marca, reviso_marca, aprobo_marca = _ccd_marcas_tres_slots_contexto(
        contrato_id, "semana", semana_id, fmt
    )
    sub, corte = _sub_corte_dummy_memoria()
    html = _html_memoria_item(
        contrato,
        sub,
        corte,
        item_info,
        registros,
        usuario_nombre,
        usuario_cargo,
        firma_cfg=firma_cfg,
        elaboro_firma_data_uri=elaboro_uri,
        reviso_firma_data_uri=reviso_uri,
        conc_meta=conc_meta,
        aprobo_firma_data_uri=aprobo_uri,
        aprobo_interventoria_desde_config=True,
        pie_fotos_contexto=f"Semana N° {nsem} · {fi} — {ff}",
        estilo_formato_codigo=fmt,
        elaboro_marca=elaboro_marca,
        reviso_marca=reviso_marca,
        aprobo_marca=aprobo_marca,
    )
    pdf_bytes = _to_pdf(html)
    item_safe = _safe_filename_part(item_numero.replace("/", "-").replace(" ", ""))
    fname = _safe_filename_part(f"CC-SEM-002_semana{nsem}_{item_safe}.pdf")
    return _attachment_pdf_con_pagina_sello_usuario(
        pdf_bytes,
        current_user,
        titulo_doc=f"Memoria CC-SEM-002 — Ítem {item_numero} — Semana N° {nsem}",
        formato_ccd=CODIGO_FORMATO_CCD_CC_SEM_002,
        contrato_numero=str(contrato.get("numero") or ""),
        nombre_archivo_pdf=fname,
    )


@router.get("/{contrato_id}/pdf/cc-sem-002/semana/{semana_id}/completo/con-sello-firma")
def pdf_cc_sem_002_semana_completo_con_sello_firma(
    contrato_id: int,
    semana_id: int,
    current_user=Depends(_get_user),
):
    """Mismo PDF «todos los ítems» CC-SEM-002 + página de sello."""
    _perm_informes_ccd(current_user, "ver")
    try:
        if not _semana_pertenece_contrato(contrato_id, semana_id):
            raise HTTPException(404, "Semana no encontrada en este contrato")
        reg_agg = fetch_registros_conciliacion(_sb, contrato_id, semana_id=semana_id)
        items_agg, _total = aggregate_items_conciliacion(reg_agg)
        _sort_items_corte_por_item_numero_asc(items_agg)
        numeros = [
            (it.get("item_numero") or "").strip()
            for it in items_agg
            if (it.get("item_numero") or "").strip()
        ]
        if not numeros:
            raise HTTPException(
                status_code=404,
                detail="No hay registros en esta semana para generar memorias",
            )

        contrato = _row(
            "contratos",
            "numero, objeto, contratista, nit, interventoria, logo_contratista",
            id=contrato_id,
        )
        if not contrato:
            raise HTTPException(404, "Contrato no encontrado")
        u = current_user if isinstance(current_user, dict) else dict(current_user)
        usuario_nombre = f"{u.get('nombre','')} {u.get('apellidos','')}".strip() or "—"
        usuario_cargo = u.get("cargo_nombre", "—") or "—"
        sm = _row("so_semanas", "numero_semana, fecha_inicio, fecha_fin", id=semana_id) or {}
        nsem = sm.get("numero_semana")
        fi = str(sm.get("fecha_inicio") or "—")
        ff = str(sm.get("fecha_fin") or "—")
        conc_meta = {
            "titulo": "RESUMEN ACTIVIDADES — CONCILIACIÓN SEMANAL (INTERVENTORÍA–CONTRATISTA)",
            "codigo": CODIGO_FORMATO_CCD_CC_SEM_002,
            "cells": [
                ("CONTRATO", str(contrato.get("numero") or "")),
                ("SEMANA", f"N° {nsem}"),
                ("VIGENCIA", f"{fi} — {ff}"),
                ("REFERENCIA", "Cantidades ejecutadas — conciliación"),
            ],
        }
        fmt = CODIGO_FORMATO_CCD_CC_SEM_002
        firma_cfg = _get_firma_cfg_para_documento(contrato_id, fmt, contexto_tipo="semana", contexto_id=semana_id)
        fc = firma_cfg or {}
        e_uid = _opt_usuario_id(fc.get("elaboro_usuario_id"))
        r_uid = _opt_usuario_id(fc.get("reviso_usuario_id"))
        a_uid = _opt_usuario_id(fc.get("aprobo_usuario_id"))
        enom = str(fc.get("elaboro_nombre") or "").strip()
        rnom = str(fc.get("reviso_nombre") or "").strip()
        anom = str(fc.get("aprobo_nombre") or "").strip()
        elaboro_uri = _firma_data_uri_para_slot_contexto(
            contrato_id, "semana", semana_id, fmt, "elaboro", e_uid, enom, current_user
        )
        reviso_uri = _firma_data_uri_para_slot_contexto(
            contrato_id, "semana", semana_id, fmt, "reviso", r_uid, rnom, current_user
        )
        aprobo_uri = _firma_data_uri_para_slot_contexto(
            contrato_id, "semana", semana_id, fmt, "aprobo", a_uid, anom, current_user
        )
        elaboro_marca, reviso_marca, aprobo_marca = _ccd_marcas_tres_slots_contexto(
            contrato_id, "semana", semana_id, fmt
        )
        sub, corte = _sub_corte_dummy_memoria()
        est = _merge_estilo_pdf(fc.get("estilo_pdf"), fmt)
        estilo_css = _memoria_pdf_estilo_css(est)

        parts: list[str] = []
        for item_numero in numeros:
            registros = fetch_registros_memoria_conciliacion(
                _sb, contrato_id, item_numero, semana_id=semana_id, item_exacto=True
            )
            if not registros:
                continue
            item_info = _item_info_desde_registros(registros, item_numero)
            inner = _html_memoria_item_body(
                contrato,
                sub,
                corte,
                item_info,
                registros,
                usuario_nombre,
                usuario_cargo,
                firma_cfg=firma_cfg,
                elaboro_firma_data_uri=elaboro_uri,
                reviso_firma_data_uri=reviso_uri,
                conc_meta=conc_meta,
                aprobo_firma_data_uri=aprobo_uri,
                aprobo_interventoria_desde_config=True,
                pie_fotos_contexto=f"Semana N° {nsem} · {fi} — {ff}",
                elaboro_marca=elaboro_marca,
                reviso_marca=reviso_marca,
                aprobo_marca=aprobo_marca,
            )
            if parts:
                parts.append("<pdf:nextpage />")
            parts.append(inner)

        if not parts:
            raise HTTPException(
                status_code=404,
                detail="No hay registros aprobados por ítem en esta semana",
            )

        html = _wrap_memoria_item_html("".join(parts), estilo_css)
        try:
            pdf_bytes = _to_pdf(html)
        except Exception as e:
            _log.exception("pdf_cc_sem_002_semana_completo_con_sello_firma: fallo PDF")
            raise HTTPException(500, f"Error generando PDF memoria semanal completa: {e!s}") from e

        fname = _safe_filename_part(f"CC-SEM-002_semana{nsem}_todos-items.pdf")
        return _attachment_pdf_con_pagina_sello_usuario(
            pdf_bytes,
            current_user,
            titulo_doc=f"Memorias CC-SEM-002 — Semana N° {nsem} — todos los ítems",
            formato_ccd=CODIGO_FORMATO_CCD_CC_SEM_002,
            contrato_numero=str(contrato.get("numero") or ""),
            nombre_archivo_pdf=fname,
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("pdf_cc_sem_002_semana_completo_con_sello_firma: error no controlado")
        raise HTTPException(500, f"Error interno memoria PDF semanal completa: {repr(e)}")


@router.get("/{contrato_id}/pdf/cc-mes-002/acta/{acta_id}/con-sello-firma")
def pdf_cc_mes_002_acta_con_sello_firma(
    contrato_id: int,
    acta_id: int,
    item_numero: str = Query(...),
    nivel_aprobacion: Optional[int] = _NIVEL_APROBACION_MES_Q,
    current_user=Depends(_get_user),
):
    """Misma memoria CC-MES-002 + página de sello."""
    _perm_informes_ccd(current_user, "ver")
    if not _acta_pertenece_contrato(contrato_id, acta_id):
        raise HTTPException(404, "Acta no encontrada en este contrato")
    niv = _nivel_aprobacion_mes_query(contrato_id, nivel_aprobacion)
    registros = fetch_registros_memoria_cc_mes_alineado_acta(
        _sb,
        contrato_id,
        item_numero,
        acta_rpo_id=acta_id,
        item_exacto=True,
        nivel_aprobacion=niv,
    )
    registros = _filtrar_registros_memorias_al_informe(contrato_id, registros)
    if not registros:
        raise HTTPException(404, "No hay registros para este ítem y acta")
    contrato = _row(
        "contratos",
        "numero, objeto, contratista, nit, interventoria, logo_contratista",
        id=contrato_id,
    )
    if not contrato:
        raise HTTPException(404, "Contrato no encontrado")
    u = current_user if isinstance(current_user, dict) else dict(current_user)
    usuario_nombre = f"{u.get('nombre','')} {u.get('apellidos','')}".strip() or "—"
    usuario_cargo = u.get("cargo_nombre", "—") or "—"
    item_info = _item_info_desde_registros(registros, item_numero)
    ac = _row("actas", "numero_rpo, consecutivo, fecha_inicio, fecha_fin", id=acta_id) or {}
    nrpo = str(ac.get("numero_rpo") or ac.get("consecutivo") or acta_id)
    cons = str(ac.get("consecutivo") or "—")
    conc_meta = _conc_meta_cc_mes_002(contrato, ac)
    fmt = CODIGO_FORMATO_CCD_CC_MES_002
    firma_cfg = _get_firma_cfg_para_documento(contrato_id, fmt, contexto_tipo="acta_rpo", contexto_id=acta_id)
    fc = firma_cfg or {}
    e_uid = _opt_usuario_id(fc.get("elaboro_usuario_id"))
    r_uid = _opt_usuario_id(fc.get("reviso_usuario_id"))
    a_uid = _opt_usuario_id(fc.get("aprobo_usuario_id"))
    enom = str(fc.get("elaboro_nombre") or "").strip()
    rnom = str(fc.get("reviso_nombre") or "").strip()
    anom = str(fc.get("aprobo_nombre") or "").strip()
    elaboro_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "acta_rpo", acta_id, fmt, "elaboro", e_uid, enom, current_user
    )
    reviso_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "acta_rpo", acta_id, fmt, "reviso", r_uid, rnom, current_user
    )
    aprobo_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "acta_rpo", acta_id, fmt, "aprobo", a_uid, anom, current_user
    )
    elaboro_marca, reviso_marca, aprobo_marca = _ccd_marcas_tres_slots_contexto(
        contrato_id, "acta_rpo", acta_id, fmt
    )
    sub, corte = _sub_corte_dummy_memoria()
    html = _html_memoria_item(
        contrato,
        sub,
        corte,
        item_info,
        registros,
        usuario_nombre,
        usuario_cargo,
        firma_cfg=firma_cfg,
        elaboro_firma_data_uri=elaboro_uri,
        reviso_firma_data_uri=reviso_uri,
        conc_meta=conc_meta,
        aprobo_firma_data_uri=aprobo_uri,
        aprobo_interventoria_desde_config=True,
        pie_fotos_contexto=f"Acta RPO {nrpo} · cons. {cons}",
        estilo_formato_codigo=fmt,
        firmas_pie=True,
        elaboro_marca=elaboro_marca,
        reviso_marca=reviso_marca,
        aprobo_marca=aprobo_marca,
    )
    pdf_bytes = _acercar_firmas_pie_mes(_to_pdf(html))
    item_safe = _safe_filename_part(item_numero.replace("/", "-").replace(" ", ""))
    fname = _safe_filename_part(f"CC-MES-002_acta_{nrpo}_{item_safe}.pdf")
    return _attachment_pdf_con_pagina_sello_usuario(
        pdf_bytes,
        current_user,
        titulo_doc=f"Memoria CC-MES-002 — Ítem {item_numero} — Acta RPO {nrpo}",
        formato_ccd=CODIGO_FORMATO_CCD_CC_MES_002,
        contrato_numero=str(contrato.get("numero") or ""),
        nombre_archivo_pdf=fname,
    )


# Umbrales: por debajo → un solo HTML→PDF (más compacto); por encima → PDF por ítem + merge
# (evita OOM / cuelgues de xhtml2pdf y libera el worker entre ítems).
_CC_MES_002_SINGLE_PASS_MAX_ITEMS = max(
    1, int(_os.environ.get("CC_MES_002_SINGLE_PASS_MAX_ITEMS", "4") or "4")
)
_CC_MES_002_SINGLE_PASS_MAX_REGS = max(
    1, int(_os.environ.get("CC_MES_002_SINGLE_PASS_MAX_REGS", "120") or "120")
)


def _cc_mes_002_acta_completo_ctx(
    contrato_id: int,
    acta_id: int,
    current_user,
    *,
    nivel_aprobacion: Optional[int] = None,
    generado_display: Optional[str] = None,
) -> Dict[str, Any]:
    """Contexto «todos los ítems» CC-MES-002: datos compartidos + HTML/firmas PDF."""
    gen_disp = (generado_display or "").strip() or None
    datos = _datos_cc_mes_002_acta_completo(
        contrato_id, acta_id, current_user, nivel_aprobacion=nivel_aprobacion
    )
    numeros = datos["numeros"]
    by_item = datos["by_item"]
    items_agg = datos.get("items_agg") or []
    contrato = datos["contrato"]
    usuario_nombre = datos["usuario_nombre"]
    usuario_cargo = datos["usuario_cargo"]
    nrpo = datos["nrpo"]
    cons = datos["cons"]
    conc_meta = datos["conc_meta"]
    fmt = datos["fmt"]
    firma_cfg = datos["firma_cfg"]
    fc = firma_cfg or {}
    e_uid = _opt_usuario_id(fc.get("elaboro_usuario_id"))
    r_uid = _opt_usuario_id(fc.get("reviso_usuario_id"))
    a_uid = _opt_usuario_id(fc.get("aprobo_usuario_id"))
    enom = str(fc.get("elaboro_nombre") or "").strip()
    rnom = str(fc.get("reviso_nombre") or "").strip()
    anom = str(fc.get("aprobo_nombre") or "").strip()
    elaboro_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "acta_rpo", acta_id, fmt, "elaboro", e_uid, enom, current_user
    )
    reviso_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "acta_rpo", acta_id, fmt, "reviso", r_uid, rnom, current_user
    )
    aprobo_uri = _firma_data_uri_para_slot_contexto(
        contrato_id, "acta_rpo", acta_id, fmt, "aprobo", a_uid, anom, current_user
    )
    elaboro_marca = _ccd_marca_detalle_slot_contexto(
        contrato_id, "acta_rpo", acta_id, fmt, "elaboro"
    )
    reviso_marca = _ccd_marca_detalle_slot_contexto(
        contrato_id, "acta_rpo", acta_id, fmt, "reviso"
    )
    aprobo_marca = _ccd_marca_detalle_slot_contexto(
        contrato_id, "acta_rpo", acta_id, fmt, "aprobo"
    )
    sub, corte = _sub_corte_dummy_memoria()
    est = _merge_estilo_pdf(fc.get("estilo_pdf"), fmt)
    estilo_css = _memoria_pdf_estilo_css(est)
    pie = f"Acta RPO {nrpo} · cons. {cons}"

    item_bodies: List[str] = []
    item_htmls: List[str] = []
    n_regs = 0
    # Cuerpos sin firmas; el bloque pie se añade una vez por PDF (ítem o consolidado).
    firmas_bloque = _html_mem002_bloque_firmas(
        sub,
        firma_cfg,
        elaboro_uri,
        reviso_uri,
        aprobo_firma_data_uri=aprobo_uri,
        aprobo_interventoria_desde_config=True,
        footer_frame=True,
        elaboro_marca=elaboro_marca,
        reviso_marca=reviso_marca,
        aprobo_marca=aprobo_marca,
    )
    for item_numero in numeros:
        registros = by_item.get(item_numero) or []
        if not registros:
            continue
        n_regs += len(registros)
        item_info = _item_info_desde_registros(registros, item_numero)
        inner = _html_memoria_item_body(
            contrato,
            sub,
            corte,
            item_info,
            registros,
            usuario_nombre,
            usuario_cargo,
            firma_cfg=firma_cfg,
            elaboro_firma_data_uri=elaboro_uri,
            reviso_firma_data_uri=reviso_uri,
            conc_meta=conc_meta,
            aprobo_firma_data_uri=aprobo_uri,
            aprobo_interventoria_desde_config=True,
            pie_fotos_contexto=pie,
            firmas_pie=True,
            emitir_firmas=False,
            generado_display=gen_disp,
        )
        item_bodies.append(inner)
        item_htmls.append(
            _wrap_memoria_item_html(inner + firmas_bloque, estilo_css, firmas_pie=True)
        )

    if not item_bodies:
        raise HTTPException(
            status_code=404,
            detail="No hay registros aprobados por ítem en esta acta",
        )

    joined_parts: List[str] = []
    for i, body in enumerate(item_bodies):
        if i > 0:
            joined_parts.append("<pdf:nextpage />")
        joined_parts.append(body)
    joined_parts.append(firmas_bloque)
    html_joined = _wrap_memoria_item_html("".join(joined_parts), estilo_css, firmas_pie=True)

    return {
        "contrato": contrato,
        "nrpo": nrpo,
        "cons": cons,
        "firma_cfg": firma_cfg,
        "n_items": len(item_bodies),
        "n_regs": n_regs,
        "item_htmls": item_htmls,
        "html_joined": html_joined,
        "items_agg": items_agg,
        "by_item": by_item,
        "numeros": [n for n in numeros if by_item.get(n)],
        "conc_meta": conc_meta,
        "pie": pie,
        "sub": sub,
        "corte": corte,
    }


def _cc_mes_002_acta_html_parts_completo(
    contrato_id: int,
    acta_id: int,
    current_user,
    *,
    nivel_aprobacion: Optional[int] = None,
):
    """Arma el HTML «todos los ítems» de un acta RPO (CC-MES-002). Devuelve (html, contrato, nrpo)."""
    ctx = _cc_mes_002_acta_completo_ctx(
        contrato_id, acta_id, current_user, nivel_aprobacion=nivel_aprobacion
    )
    return ctx["html_joined"], ctx["contrato"], ctx["nrpo"]


def _cc_mes_002_pdf_completo_bytes(ctx: Dict[str, Any]) -> bytes:
    """Renderiza el PDF consolidado: single-pass si el volumen es bajo; si no, por ítem + merge."""
    n_items = int(ctx.get("n_items") or 0)
    n_regs = int(ctx.get("n_regs") or 0)
    item_htmls: List[str] = list(ctx.get("item_htmls") or [])
    html_joined = str(ctx.get("html_joined") or "")

    use_single = (
        n_items <= _CC_MES_002_SINGLE_PASS_MAX_ITEMS
        and n_regs <= _CC_MES_002_SINGLE_PASS_MAX_REGS
        and bool(html_joined)
    )
    if use_single or len(item_htmls) <= 1:
        _log.info(
            "cc_mes_002 PDF completo single-pass items=%s regs=%s",
            n_items,
            n_regs,
        )
        return _acercar_firmas_pie_mes(
            _to_pdf(html_joined if html_joined else item_htmls[0])
        )

    _log.info(
        "cc_mes_002 PDF completo por lotes items=%s regs=%s (evita HTML monolítico)",
        n_items,
        n_regs,
    )
    partes: List[bytes] = []
    for i, h in enumerate(item_htmls):
        try:
            partes.append(_acercar_firmas_pie_mes(_to_pdf(h)))
        except Exception as e:
            _log.exception("cc_mes_002 PDF ítem %s/%s falló", i + 1, n_items)
            raise RuntimeError(
                f"Fallo renderizando memoria ítem {i + 1}/{n_items}: {e!s}"
            ) from e
    merged = _merge_pdf_bytes_tree(partes)
    if not merged:
        raise ValueError("PDF consolidado vacío tras fusionar ítems")
    return merged


# Caché en disco del PDF consolidado CC-MES-002 (sin sello). Evita regenerar 300+ páginas
# al pedir /con-sello-firma justo después de la vista previa (causa de demoras >15 min).
# La clave incluye fingerprint de datos vigentes: si cambian registros/dims/firmas/listado,
# el hit falla y se regenera (no se sirve un PDF de una generación anterior).
import tempfile as _ccd_mes_tmp

_CCD_MES_002_CACHE_DIR = _os.environ.get(
    "CCD_MES_002_PDF_CACHE_DIR",
    _os.path.join(_ccd_mes_tmp.gettempdir(), "claracore_cc_mes_002_cache"),
)
_CCD_MES_002_CACHE_TTL_SEC = max(
    300, int(_os.environ.get("CCD_MES_002_PDF_CACHE_TTL_SEC", "1800") or "1800")
)
_CCD_MES_002_CACHE_LOCK = threading.Lock()


def _cc_mes_002_fingerprint_from_regs(
    regs: List[Dict[str, Any]],
    *,
    firma_cfg: Optional[Dict[str, Any]] = None,
    acta: Optional[Dict[str, Any]] = None,
    contenido_hash: Optional[str] = None,
    firmas_registros: Optional[List[Dict[str, Any]]] = None,
    contenido_modificado: Optional[bool] = None,
) -> str:
    """Huella de contenido que afecta el PDF consolidado CC-MES-002.

    Incluye hash de integridad y registros de firma: tras re-firmar o invalidar,
    la clave de caché cambia y no se sirve un PDF con «Firma invalidada…» viejo.
    """
    h = hashlib.sha256()
    ac = acta or {}
    for k in ("id", "numero_rpo", "consecutivo", "fecha_inicio", "fecha_fin", "updated_at"):
        h.update(f"a:{k}={ac.get(k)!s}|".encode("utf-8", errors="replace"))
    fc = firma_cfg or {}
    for k in sorted(
        {
            "elaboro_usuario_id",
            "reviso_usuario_id",
            "aprobo_usuario_id",
            "elaboro_nombre",
            "reviso_nombre",
            "aprobo_nombre",
            "elaboro_cargo",
            "reviso_cargo",
            "aprobo_cargo",
            "estilo_pdf",
            "updated_at",
            "id",
            "contenido_hash",
        }
    ):
        v = fc.get(k) if k != "contenido_hash" else (contenido_hash or fc.get("contenido_hash"))
        if isinstance(v, (dict, list)):
            v = json.dumps(v, sort_keys=True, default=str)
        h.update(f"f:{k}={v!s}|".encode("utf-8", errors="replace"))
    h.update(f"chash={str(contenido_hash or '').strip()}|".encode("utf-8", errors="replace"))
    h.update(
        f"cmod={1 if contenido_modificado else 0}|".encode("utf-8", errors="replace")
    )
    for fr in sorted(
        firmas_registros or [],
        key=lambda x: str((x or {}).get("slot") or ""),
    ):
        h.update(
            (
                f"fr:{fr.get('slot')}={fr.get('usuario_id')}|{fr.get('firma_imagen_url')}|"
                f"{fr.get('created_at')}\n"
            ).encode("utf-8", errors="replace")
        )
    campos = (
        "id",
        "numero_registro",
        "item_numero",
        "item_descripcion",
        "unidad",
        "capitulo",
        "longitud",
        "ancho",
        "espesor",
        "cantidad",
        "cantidad_total",
        "es_varilla",
        "peso_kg_m",
        "diametro_varilla",
        "observacion",
        "abs_inicio",
        "abs_final",
        "tramo",
        "infraestructura",
        "calzada",
        "enlace_soporte",
        "foto_url",
        "foto_numero",
        "grafico_url",
        "grafico_numero",
        "vlr_unitario",
        "costo_directo",
        "nivel1_estado",
        "nivel2_estado",
        "nivel3_estado",
        "nivel4_estado",
        "nivel5_estado",
        "nivel6_estado",
        "bloqueado",
    )

    def _sort_key(r: Dict[str, Any]) -> tuple:
        try:
            nr = int(r.get("numero_registro") or 0)
        except (TypeError, ValueError):
            nr = 0
        return (str(r.get("item_numero") or ""), nr, str(r.get("id") or ""))

    for r in sorted(regs or [], key=_sort_key):
        parts = [f"{c}={r.get(c)!s}" for c in campos]
        h.update(("|".join(parts) + "\n").encode("utf-8", errors="replace"))
    return h.hexdigest()[:40]


def _cc_mes_002_live_content_fingerprint(
    contrato_id: int,
    acta_id: int,
    *,
    nivel_aprobacion: Optional[int] = None,
) -> str:
    """Fingerprint vigente desde BD (registros + firmas + acta) sin renderizar PDF."""
    regs = fetch_registros_memoria_cc_mes_acta_todos(
        _sb, contrato_id, acta_id, nivel_aprobacion=nivel_aprobacion
    )
    regs = _filtrar_registros_memorias_al_informe(contrato_id, regs)
    firma_cfg = _get_firma_cfg_para_documento(
        contrato_id,
        CODIGO_FORMATO_CCD_CC_MES_002,
        contexto_tipo="acta_rpo",
        contexto_id=acta_id,
    )
    ac = (
        _row(
            "actas",
            "id, numero_rpo, consecutivo, fecha_inicio, fecha_fin, updated_at",
            id=acta_id,
        )
        or {}
    )
    chash = _contenido_hash_guardado(
        contrato_id,
        CODIGO_FORMATO_CCD_CC_MES_002,
        contexto_tipo="acta_rpo",
        contexto_id=acta_id,
    )
    cmod = _firma_contenido_modificado(
        contrato_id,
        CODIGO_FORMATO_CCD_CC_MES_002,
        contexto_tipo="acta_rpo",
        contexto_id=acta_id,
    )
    firmas_regs: List[Dict[str, Any]] = []
    try:
        firmas_regs = (
            _sb.table("ccd_firma_registro")
            .select("slot, usuario_id, firma_imagen_url, created_at")
            .eq("contrato_id", int(contrato_id))
            .eq("formato_codigo", CODIGO_FORMATO_CCD_CC_MES_002)
            .eq("contexto_tipo", "acta_rpo")
            .eq("contexto_id", int(acta_id))
            .execute()
            .data
            or []
        )
    except Exception:
        firmas_regs = []
    return _cc_mes_002_fingerprint_from_regs(
        regs,
        firma_cfg=firma_cfg,
        acta=ac,
        contenido_hash=chash,
        firmas_registros=firmas_regs,
        contenido_modificado=cmod,
    )


def _cc_mes_002_cache_key(
    contrato_id: int,
    acta_id: int,
    *,
    nivel_aprobacion: Optional[int] = None,
    content_fp: str = "",
) -> str:
    # nivel 0 = último nivel activo (default); distinto nivel/fingerprint → distinta clave.
    nkey = int(nivel_aprobacion) if nivel_aprobacion is not None else 0
    fp = (content_fp or "").strip() or "nofp"
    # v3: fingerprint incluye hash de firma / registros (evita hit con PDF invalidado).
    raw = f"CC-MES-002|completo|v3|{int(contrato_id)}|{int(acta_id)}|n{nkey}|{fp}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:40]


def _cc_mes_002_cache_paths(key: str) -> Tuple[str, str]:
    root = _CCD_MES_002_CACHE_DIR
    _os.makedirs(root, exist_ok=True)
    return (
        _os.path.join(root, f"{key}.pdf"),
        _os.path.join(root, f"{key}.meta.json"),
    )


def _cc_mes_002_cache_unlink_pair(pdf_path: str, meta_path: str) -> None:
    for p in (pdf_path, meta_path):
        try:
            if _os.path.isfile(p):
                _os.unlink(p)
        except OSError:
            pass


def _cc_mes_002_cache_invalidate_contrato(contrato_id: int) -> int:
    """Borra entradas de caché MES-002 del contrato (p. ej. tras editar listado)."""
    root = _CCD_MES_002_CACHE_DIR
    if not _os.path.isdir(root):
        return 0
    cid = int(contrato_id)
    removed = 0
    with _CCD_MES_002_CACHE_LOCK:
        for name in _os.listdir(root):
            if not name.endswith(".meta.json"):
                continue
            meta_path = _os.path.join(root, name)
            try:
                with open(meta_path, encoding="utf-8") as f:
                    meta = json.load(f)
                if int(meta.get("contrato_id") or 0) != cid:
                    continue
                key = str(meta.get("key") or name[: -len(".meta.json")])
                pdf_path, _ = _cc_mes_002_cache_paths(key)
                _cc_mes_002_cache_unlink_pair(pdf_path, meta_path)
                removed += 1
            except Exception:
                continue
    if removed:
        _log.info("cc_mes_002 cache invalidate contrato=%s removed=%s", cid, removed)
    return removed


def _cc_mes_002_cache_put(
    contrato_id: int,
    acta_id: int,
    pdf_bytes: bytes,
    *,
    nrpo: str = "",
    fname: str = "",
    contrato_numero: str = "",
    n_items: Any = None,
    n_regs: Any = None,
    nivel_aprobacion: Optional[int] = None,
    content_fp: str = "",
    generado_iso: str = "",
    generado_display: str = "",
) -> str:
    """Persiste el PDF sin sello; devuelve la clave de caché."""
    key = _cc_mes_002_cache_key(
        contrato_id,
        acta_id,
        nivel_aprobacion=nivel_aprobacion,
        content_fp=content_fp,
    )
    pdf_path, meta_path = _cc_mes_002_cache_paths(key)
    with _CCD_MES_002_CACHE_LOCK:
        # Limpia otras huellas del mismo acta/nivel (evita acumular PDF obsoletos).
        try:
            for name in _os.listdir(_CCD_MES_002_CACHE_DIR):
                if not name.endswith(".meta.json"):
                    continue
                mp = _os.path.join(_CCD_MES_002_CACHE_DIR, name)
                try:
                    with open(mp, encoding="utf-8") as f:
                        old = json.load(f)
                except Exception:
                    continue
                if int(old.get("contrato_id") or 0) != int(contrato_id):
                    continue
                if int(old.get("acta_id") or 0) != int(acta_id):
                    continue
                old_n = old.get("nivel_aprobacion")
                new_n = int(nivel_aprobacion) if nivel_aprobacion is not None else None
                if old_n != new_n:
                    continue
                if str(old.get("key") or "") == key:
                    continue
                old_key = str(old.get("key") or name[: -len(".meta.json")])
                op, _ = _cc_mes_002_cache_paths(old_key)
                _cc_mes_002_cache_unlink_pair(op, mp)
        except OSError:
            pass
        tmp = pdf_path + ".part"
        with open(tmp, "wb") as f:
            f.write(pdf_bytes)
        _os.replace(tmp, pdf_path)
        meta = {
            "key": key,
            "contrato_id": int(contrato_id),
            "acta_id": int(acta_id),
            "nivel_aprobacion": int(nivel_aprobacion) if nivel_aprobacion is not None else None,
            "content_fp": str(content_fp or ""),
            "nrpo": str(nrpo or ""),
            "fname": str(fname or ""),
            "contrato_numero": str(contrato_numero or ""),
            "n_items": n_items,
            "n_regs": n_regs,
            "bytes": len(pdf_bytes),
            "generado_iso": str(generado_iso or ""),
            "generado_display": str(generado_display or ""),
            "ts": time.time(),
        }
        tmp_m = meta_path + ".tmp"
        with open(tmp_m, "w", encoding="utf-8") as f:
            json.dump(meta, f)
        _os.replace(tmp_m, meta_path)
    _log.info(
        "cc_mes_002 cache put key=%s fp=%s bytes=%s acta=%s nivel=%s",
        key[:12],
        (content_fp or "")[:12],
        len(pdf_bytes),
        acta_id,
        nivel_aprobacion,
    )
    return key


def _cc_mes_002_cache_get(
    contrato_id: int,
    acta_id: int,
    *,
    nivel_aprobacion: Optional[int] = None,
    content_fp: str = "",
) -> Optional[Tuple[bytes, Dict[str, Any]]]:
    """Devuelve (pdf_bytes, meta) si el caché es válido para la huella vigente; si no, None."""
    fp = (content_fp or "").strip()
    if not fp:
        return None
    key = _cc_mes_002_cache_key(
        contrato_id,
        acta_id,
        nivel_aprobacion=nivel_aprobacion,
        content_fp=fp,
    )
    pdf_path, meta_path = _cc_mes_002_cache_paths(key)
    with _CCD_MES_002_CACHE_LOCK:
        if not (_os.path.isfile(pdf_path) and _os.path.isfile(meta_path)):
            return None
        try:
            with open(meta_path, encoding="utf-8") as f:
                meta = json.load(f)
            ts = float(meta.get("ts") or 0)
            if time.time() - ts > _CCD_MES_002_CACHE_TTL_SEC:
                _cc_mes_002_cache_unlink_pair(pdf_path, meta_path)
                return None
            if str(meta.get("content_fp") or "") != fp:
                _cc_mes_002_cache_unlink_pair(pdf_path, meta_path)
                return None
            with open(pdf_path, "rb") as f:
                data = f.read()
            if not data:
                return None
            return data, meta if isinstance(meta, dict) else {}
        except Exception as exc:
            _log.warning("cc_mes_002 cache get: %s", exc)
            return None


def _cc_mes_002_pdf_completo_bytes_cached(
    contrato_id: int,
    acta_id: int,
    current_user,
    *,
    force_refresh: bool = False,
    nivel_aprobacion: Optional[int] = None,
) -> Tuple[bytes, Dict[str, Any]]:
    """PDF consolidado reutilizando caché solo si la huella de datos vigentes coincide.

    Returns:
        (pdf_bytes, info) con nrpo, fname, contrato, from_cache, n_items, n_regs,
        content_fp, generado_iso, generado_display.
    """
    content_fp = _cc_mes_002_live_content_fingerprint(
        contrato_id, acta_id, nivel_aprobacion=nivel_aprobacion
    )
    if not force_refresh:
        hit = _cc_mes_002_cache_get(
            contrato_id,
            acta_id,
            nivel_aprobacion=nivel_aprobacion,
            content_fp=content_fp,
        )
        if hit:
            pdf_bytes, meta = hit
            _log.info(
                "cc_mes_002 PDF completo desde caché acta=%s bytes=%s nivel=%s fp=%s",
                acta_id,
                len(pdf_bytes),
                nivel_aprobacion,
                content_fp[:12],
            )
            nrpo = str(meta.get("nrpo") or acta_id)
            fname = _safe_filename_pdf(
                str(meta.get("fname") or f"CC-MES-002_acta_{nrpo}_todos-items.pdf")
            )
            contrato = {"numero": meta.get("contrato_numero") or ""}
            if not contrato.get("numero"):
                row = _row("contratos", "numero", id=contrato_id) or {}
                contrato = {"numero": str(row.get("numero") or "")}
            return pdf_bytes, {
                "nrpo": nrpo,
                "fname": fname,
                "contrato": contrato,
                "from_cache": True,
                "n_items": meta.get("n_items"),
                "n_regs": meta.get("n_regs"),
                "content_fp": content_fp,
                "generado_iso": meta.get("generado_iso") or "",
                "generado_display": meta.get("generado_display") or "",
            }

    gen_dt = _informe_generado_now()
    gen_iso = _informe_generado_iso(gen_dt)
    gen_disp = _informe_generado_display(gen_dt)
    # Una sola marca de generación desde el armado del HTML (no reloj distinto al stamp).
    ctx = _cc_mes_002_acta_completo_ctx(
        contrato_id,
        acta_id,
        current_user,
        nivel_aprobacion=nivel_aprobacion,
        generado_display=gen_disp,
    )
    ctx["generado_display"] = gen_disp
    ctx["generado_iso"] = gen_iso
    # Unifica pies por si alguna página quedó sin gen_disp (idempotente, sin duplicar).
    if ctx.get("html_joined"):
        ctx["html_joined"] = _stamp_html_informe_generado(
            str(ctx["html_joined"]), generado_display=gen_disp
        )
    stamped_items: List[str] = []
    for h in list(ctx.get("item_htmls") or []):
        stamped_items.append(_stamp_html_informe_generado(h, generado_display=gen_disp))
    if stamped_items:
        ctx["item_htmls"] = stamped_items
    # Misma huella que en el get (live) para que el sello post-preview acierte el hit.
    pdf_bytes = _cc_mes_002_pdf_completo_bytes(ctx)
    nrpo = ctx["nrpo"]
    fname = _safe_filename_pdf(f"CC-MES-002_acta_{nrpo}_todos-items.pdf")
    contrato = ctx["contrato"]
    _cc_mes_002_cache_put(
        contrato_id,
        acta_id,
        pdf_bytes,
        nrpo=nrpo,
        fname=fname,
        contrato_numero=str(contrato.get("numero") or ""),
        n_items=ctx.get("n_items"),
        n_regs=ctx.get("n_regs"),
        nivel_aprobacion=nivel_aprobacion,
        content_fp=content_fp,
        generado_iso=gen_iso,
        generado_display=gen_disp,
    )
    return pdf_bytes, {
        "nrpo": nrpo,
        "fname": fname,
        "contrato": contrato,
        "from_cache": False,
        "n_items": ctx.get("n_items"),
        "n_regs": ctx.get("n_regs"),
        "content_fp": content_fp,
        "generado_iso": gen_iso,
        "generado_display": gen_disp,
    }


@router.get("/{contrato_id}/pdf/cc-mes-002/acta/{acta_id}/completo")
def pdf_cc_mes_002_acta_completo(
    contrato_id: int,
    acta_id: int,
    nivel_aprobacion: Optional[int] = _NIVEL_APROBACION_MES_Q,
    refresh: bool = Query(
        False,
        description="true = ignora caché en disco y regenera el PDF con datos vigentes.",
    ),
    current_user=Depends(_get_user),
):
    """Un solo PDF CC-MES-002: todos los ítems del acta (mismo formato que por ítem, salto entre ítems)."""
    _perm_informes_ccd(current_user, "ver")
    try:
        if not _acta_pertenece_contrato(contrato_id, acta_id):
            raise HTTPException(404, "Acta no encontrada en este contrato")
        niv = _nivel_aprobacion_mes_query(contrato_id, nivel_aprobacion)
        try:
            pdf_bytes, info = _cc_mes_002_pdf_completo_bytes_cached(
                contrato_id,
                acta_id,
                current_user,
                force_refresh=bool(refresh),
                nivel_aprobacion=niv,
            )
        except Exception as e:
            _log.exception("pdf_cc_mes_002_acta_completo: fallo PDF")
            raise HTTPException(500, f"Error generando PDF memoria mensual completa: {e!s}") from e
        fname = _safe_filename_pdf(info["fname"])
        if not pdf_bytes.startswith(b"%PDF"):
            raise HTTPException(
                500,
                f"PDF consolidado inválido (sin cabecera %PDF, {len(pdf_bytes)} bytes).",
            )
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{fname}"',
                "Content-Length": str(len(pdf_bytes)),
                "Cache-Control": "no-store",
                "X-ClaraCore-Pdf-Cache": "hit" if info.get("from_cache") else "miss",
                "X-ClaraCore-Pdf-Items": str(info.get("n_items") or ""),
                "X-ClaraCore-Pdf-Bytes": str(len(pdf_bytes)),
                "X-ClaraCore-Generated-At": str(info.get("generado_iso") or ""),
                "X-ClaraCore-Content-Fp": str(info.get("content_fp") or "")[:40],
            },
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("pdf_cc_mes_002_acta_completo: error no controlado")
        raise HTTPException(500, f"Error interno memoria PDF mensual completa: {repr(e)}")


@router.get("/{contrato_id}/pdf/cc-mes-002/acta/{acta_id}/completo/con-sello-firma")
def pdf_cc_mes_002_acta_completo_con_sello_firma(
    contrato_id: int,
    acta_id: int,
    nivel_aprobacion: Optional[int] = _NIVEL_APROBACION_MES_Q,
    refresh: bool = Query(
        False,
        description="true = ignora caché y regenera el consolidado antes del sello.",
    ),
    current_user=Depends(_get_user),
):
    """PDF «todos los ítems» CC-MES-002 + página de sello.

    Reutiliza el PDF de la vista previa solo si la huella de datos vigentes coincide
    (SHA-256 + 1 página de sello en segundos). Ante cambio de registros/dims/firmas
    o con refresh=1 regenera el consolidado.
    """
    _perm_informes_ccd(current_user, "ver")
    try:
        if not _acta_pertenece_contrato(contrato_id, acta_id):
            raise HTTPException(404, "Acta no encontrada en este contrato")
        niv = _nivel_aprobacion_mes_query(contrato_id, nivel_aprobacion)
        try:
            pdf_bytes, info = _cc_mes_002_pdf_completo_bytes_cached(
                contrato_id,
                acta_id,
                current_user,
                force_refresh=bool(refresh),
                nivel_aprobacion=niv,
            )
        except Exception as e:
            _log.exception(
                "pdf_cc_mes_002_acta_completo_con_sello_firma: fallo PDF from_cache=%s",
                False,
            )
            raise HTTPException(500, f"Error generando PDF memoria mensual completa: {e!s}") from e
        _log.info(
            "cc_mes_002 sello: from_cache=%s bytes=%s items=%s fp=%s",
            info.get("from_cache"),
            len(pdf_bytes),
            info.get("n_items"),
            str(info.get("content_fp") or "")[:12],
        )
        contrato = info["contrato"]
        nrpo = info["nrpo"]
        fname = info["fname"]
        return _attachment_pdf_con_pagina_sello_usuario(
            pdf_bytes,
            current_user,
            titulo_doc=f"Memorias CC-MES-002 — Acta RPO {nrpo} — todos los ítems",
            formato_ccd=CODIGO_FORMATO_CCD_CC_MES_002,
            contrato_numero=str(contrato.get("numero") or ""),
            nombre_archivo_pdf=fname,
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("pdf_cc_mes_002_acta_completo_con_sello_firma: error no controlado")
        raise HTTPException(500, f"Error interno memoria PDF mensual completa: {repr(e)}")


_XLSX_MEDIA = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@router.get("/{contrato_id}/excel/memoria-item/{corte_id}")
def excel_memoria_item(
    contrato_id: int,
    corte_id: int,
    item_numero: str = Query(...),
    solo_aprobados: bool = _SOLO_APROBADOS_SUB_Q,
    sin_validacion: bool = _SIN_VALIDACION_SUB_Q,
    current_user=Depends(_get_user),
):
    _perm_informes_ccd(current_user, "exportar")
    try:
        ctx = _contexto_memoria_item(
            contrato_id,
            corte_id,
            item_numero,
            current_user,
            solo_aprobados=solo_aprobados,
            sin_validacion=sin_validacion,
        )
        firma_cfg = _get_firma_cfg_para_documento(contrato_id, CODIGO_FORMATO_CCD_CC_SUB_002, corte_id=corte_id)
        xbytes = _memoria_item_excel_bytes(
            ctx["contrato"],
            ctx["sub"],
            ctx["corte"],
            ctx["item_info"],
            ctx["registros"],
            firma_cfg,
            sin_validacion_sub=bool(ctx.get("sin_validacion")),
        )
        item_safe = _safe_filename_part(item_numero.replace("/", "-").replace(" ", ""))
        cons = (ctx["corte"] or {}).get("consecutivo", "")
        fname = _safe_filename_part(f"CC-SUB-002_Corte{cons}_{item_safe}.xlsx")
        return Response(
            content=xbytes,
            media_type=_XLSX_MEDIA,
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("excel_memoria_item")
        raise HTTPException(500, f"Error generando Excel memoria: {repr(e)}") from e


@router.get("/{contrato_id}/excel/memoria-corte-completo/{corte_id}")
def excel_memoria_corte_completo(
    contrato_id: int,
    corte_id: int,
    solo_aprobados: bool = _SOLO_APROBADOS_SUB_Q,
    sin_validacion: bool = _SIN_VALIDACION_SUB_Q,
    current_user=Depends(_get_user),
):
    """Un libro con una hoja por ítem (orden ascendente por código, igual que el PDF completo)."""
    _perm_informes_ccd(current_user, "exportar")
    try:
        numeros = _list_item_numeros_memoria_corte(
            contrato_id, corte_id, solo_aprobados=solo_aprobados
        )
        if not numeros:
            raise HTTPException(
                status_code=404,
                detail=(
                    "No hay registros aprobados en este corte para generar memorias"
                    if solo_aprobados
                    else "No hay registros en este corte para generar memorias"
                ),
            )
        firma_cfg = _get_firma_cfg_para_documento(contrato_id, CODIGO_FORMATO_CCD_CC_SUB_002, corte_id=corte_id)
        xbytes = _memoria_corte_completo_excel_bytes(
            contrato_id,
            corte_id,
            numeros,
            current_user,
            firma_cfg,
            solo_aprobados=solo_aprobados,
            sin_validacion=sin_validacion,
        )
        corte_row = _row("subcontratista_cortes", "consecutivo", id=corte_id) or {}
        cons = corte_row.get("consecutivo", "")
        fname = _safe_filename_part(f"CC-SUB-002_Corte{cons}_todos-items.xlsx")
        return Response(
            content=xbytes,
            media_type=_XLSX_MEDIA,
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("excel_memoria_corte_completo")
        raise HTTPException(500, f"Error generando Excel memoria completa: {repr(e)}") from e


@router.get("/{contrato_id}/excel/corte-subcontratista/{corte_id}")
def excel_corte_subcontratista(
    contrato_id: int,
    corte_id: int,
    solo_aprobados: bool = _SOLO_APROBADOS_SUB_Q,
    sin_validacion: bool = _SIN_VALIDACION_SUB_Q,
    current_user=Depends(_get_user),
):
    """Excel CC-SUB-001: mismo contenido lógico que el informe de corte (PDF)."""
    _perm_informes_ccd(current_user, "exportar")
    try:
        ctx = _contexto_corte_sub(
            contrato_id,
            corte_id,
            current_user,
            solo_aprobados=solo_aprobados,
            sin_validacion=sin_validacion,
        )
        firma_cfg = _get_firma_cfg_para_documento(contrato_id, CODIGO_FORMATO_CCD_CC_SUB_001, corte_id=corte_id)
        xbytes = _corte_sub_001_excel_bytes(
            ctx["contrato"],
            ctx["sub"],
            ctx["corte"],
            ctx["items"],
            float(ctx["total_costo"] or 0.0),
            ctx["usuario_nombre"],
            ctx["usuario_cargo"],
            firma_cfg,
            resumen_4cols=ctx.get("resumen_4cols"),
            otros_conceptos=ctx.get("otros_conceptos") or [],
            sin_validacion_sub=bool(ctx.get("sin_validacion")),
        )
        fname = _nombre_archivo_cc_sub_001(ctx["corte"], ctx["sub"], corte_id).replace(".pdf", ".xlsx")
        return Response(
            content=xbytes,
            media_type=_XLSX_MEDIA,
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("excel_corte_subcontratista")
        raise HTTPException(500, f"Error generando Excel corte subcontratista: {repr(e)}") from e


@router.get("/{contrato_id}/excel/cc-sem-001/semana/{semana_id}")
def excel_cc_sem_001_semana(
    contrato_id: int,
    semana_id: int,
    current_user=Depends(_get_user),
):
    """Excel CC-SEM-001: mismo contenido lógico que el informe semanal (PDF)."""
    _perm_informes_ccd(current_user, "exportar")
    try:
        xbytes = _cc_sem_001_excel_bytes(contrato_id, semana_id, current_user)
        sm = _row("so_semanas", "numero_semana", id=semana_id) or {}
        nsem = sm.get("numero_semana")
        fname = _safe_filename_part(f"CC-SEM-001_semana_{nsem}.xlsx")
        return Response(
            content=xbytes,
            media_type=_XLSX_MEDIA,
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("excel_cc_sem_001_semana")
        raise HTTPException(500, f"Error generando Excel CC-SEM-001: {repr(e)}") from e


@router.get("/{contrato_id}/excel/cc-sem-002/semana/{semana_id}")
def excel_cc_sem_002_semana(
    contrato_id: int,
    semana_id: int,
    item_numero: str = Query(...),
    current_user=Depends(_get_user),
):
    """Excel CC-SEM-002 por ítem: misma estructura que la memoria PDF semanal."""
    _perm_informes_ccd(current_user, "exportar")
    try:
        xbytes = _cc_sem_002_item_excel_bytes(contrato_id, semana_id, item_numero, current_user)
        sm = _row("so_semanas", "numero_semana", id=semana_id) or {}
        nsem = sm.get("numero_semana")
        item_safe = _safe_filename_part(item_numero.replace("/", "-").replace(" ", ""))
        fname = _safe_filename_part(f"CC-SEM-002_semana{nsem}_{item_safe}.xlsx")
        return Response(
            content=xbytes,
            media_type=_XLSX_MEDIA,
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("excel_cc_sem_002_semana")
        raise HTTPException(500, f"Error generando Excel CC-SEM-002: {repr(e)}") from e


@router.get("/{contrato_id}/excel/cc-sem-002/semana/{semana_id}/completo")
def excel_cc_sem_002_semana_completo(
    contrato_id: int,
    semana_id: int,
    current_user=Depends(_get_user),
):
    """Excel CC-SEM-002: una hoja por ítem (todos los ítems de la semana)."""
    _perm_informes_ccd(current_user, "exportar")
    try:
        xbytes = _cc_sem_002_semana_completo_excel_bytes(contrato_id, semana_id, current_user)
        sm = _row("so_semanas", "numero_semana", id=semana_id) or {}
        nsem = sm.get("numero_semana")
        fname = _safe_filename_part(f"CC-SEM-002_semana{nsem}_todos-items.xlsx")
        return Response(
            content=xbytes,
            media_type=_XLSX_MEDIA,
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("excel_cc_sem_002_semana_completo")
        raise HTTPException(500, f"Error generando Excel CC-SEM-002 completo: {repr(e)}") from e


@router.get("/{contrato_id}/excel/cc-mes-001/acta/{acta_id}")
def excel_cc_mes_001_acta(
    contrato_id: int,
    acta_id: int,
    nivel_aprobacion: Optional[int] = _NIVEL_APROBACION_MES_Q,
    agrupar_np: bool = Query(
        False,
        description="Si es verdadero, los ítems NP- van al capítulo NO PREVISTOS al final.",
    ),
    current_user=Depends(_get_user),
):
    """Excel CC-MES-001: mismo contenido lógico que el informe mensual (PDF)."""
    _perm_informes_ccd(current_user, "exportar")
    try:
        niv = _nivel_aprobacion_mes_query(contrato_id, nivel_aprobacion)
        xbytes = _cc_mes_001_excel_bytes(
            contrato_id, acta_id, current_user, nivel_aprobacion=niv, agrupar_np=bool(agrupar_np)
        )
        ac = _row("actas", "numero_rpo, consecutivo", id=acta_id) or {}
        nrpo = str(ac.get("numero_rpo") or ac.get("consecutivo") or acta_id)
        fname = _safe_filename_part(f"CC-MES-001_acta_{nrpo}.xlsx")
        return Response(
            content=xbytes,
            media_type=_XLSX_MEDIA,
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("excel_cc_mes_001_acta")
        raise HTTPException(500, f"Error generando Excel CC-MES-001: {repr(e)}") from e


@router.get("/{contrato_id}/excel/cc-mes-002/acta/{acta_id}")
def excel_cc_mes_002_acta(
    contrato_id: int,
    acta_id: int,
    item_numero: str = Query(...),
    nivel_aprobacion: Optional[int] = _NIVEL_APROBACION_MES_Q,
    current_user=Depends(_get_user),
):
    """Excel CC-MES-002 por ítem: misma estructura que la memoria PDF mensual."""
    _perm_informes_ccd(current_user, "exportar")
    try:
        niv = _nivel_aprobacion_mes_query(contrato_id, nivel_aprobacion)
        xbytes = _cc_mes_002_item_excel_bytes(
            contrato_id, acta_id, item_numero, current_user, nivel_aprobacion=niv
        )
        ac = _row("actas", "numero_rpo, consecutivo", id=acta_id) or {}
        nrpo = str(ac.get("numero_rpo") or ac.get("consecutivo") or acta_id)
        item_safe = _safe_filename_part(item_numero.replace("/", "-").replace(" ", ""))
        fname = _safe_filename_part(f"CC-MES-002_acta_{nrpo}_{item_safe}.xlsx")
        return Response(
            content=xbytes,
            media_type=_XLSX_MEDIA,
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("excel_cc_mes_002_acta")
        raise HTTPException(500, f"Error generando Excel CC-MES-002: {repr(e)}") from e


@router.get("/{contrato_id}/excel/cc-mes-002/acta/{acta_id}/completo")
def excel_cc_mes_002_acta_completo(
    contrato_id: int,
    acta_id: int,
    nivel_aprobacion: Optional[int] = _NIVEL_APROBACION_MES_Q,
    current_user=Depends(_get_user),
):
    """Excel CC-MES-002: una hoja por ítem (todos los ítems del acta). Sin caché de bytes."""
    _perm_informes_ccd(current_user, "exportar")
    try:
        niv = _nivel_aprobacion_mes_query(contrato_id, nivel_aprobacion)
        gen_iso = _informe_generado_iso()
        xbytes = _cc_mes_002_acta_completo_excel_bytes(
            contrato_id, acta_id, current_user, nivel_aprobacion=niv
        )
        ac = _row("actas", "numero_rpo, consecutivo", id=acta_id) or {}
        nrpo = str(ac.get("numero_rpo") or ac.get("consecutivo") or acta_id)
        fname = _safe_filename_part(f"CC-MES-002_acta_{nrpo}_todos-items.xlsx")
        return Response(
            content=xbytes,
            media_type=_XLSX_MEDIA,
            headers={
                "Content-Disposition": f'attachment; filename="{fname}"',
                "Cache-Control": "no-store",
                "X-ClaraCore-Generated-At": gen_iso,
            },
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("excel_cc_mes_002_acta_completo")
        raise HTTPException(500, f"Error generando Excel CC-MES-002 completo: {repr(e)}") from e



@router.get("/{contrato_id}/excel/cc-sem-integral/semana/{semana_id}")
def excel_cc_sem_integral_semana(
    contrato_id: int,
    semana_id: int,
    current_user=Depends(_get_user),
):
    """Excel integral semanal: CC-SEM-001 + memorias CC-SEM-002 (una pestaña por capítulo|ítem), formulado."""
    _perm_informes_ccd(current_user, "exportar")
    try:
        xbytes = _cc_sem_integral_excel_bytes(contrato_id, semana_id, current_user)
        sm = _row("so_semanas", "numero_semana", id=semana_id) or {}
        nsem = sm.get("numero_semana")
        fname = _safe_filename_part(f"CC-SEM-integral_semana_{nsem}.xlsx")
        return Response(
            content=xbytes,
            media_type=_XLSX_MEDIA,
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("excel_cc_sem_integral_semana")
        raise HTTPException(500, f"Error generando Excel integral semanal: {repr(e)}") from e


@router.get("/{contrato_id}/excel/cc-mes-integral/acta/{acta_id}")
def excel_cc_mes_integral_acta(
    contrato_id: int,
    acta_id: int,
    nivel_aprobacion: Optional[int] = _NIVEL_APROBACION_MES_Q,
    agrupar_np: bool = Query(
        False,
        description="Si es verdadero, los ítems NP- van al capítulo NO PREVISTOS al final.",
    ),
    current_user=Depends(_get_user),
):
    """Excel integral mensual: CC-MES-001 + memorias CC-MES-002 (una pestaña por capítulo|ítem), formulado."""
    _perm_informes_ccd(current_user, "exportar")
    try:
        niv = _nivel_aprobacion_mes_query(contrato_id, nivel_aprobacion)
        xbytes = _cc_mes_integral_excel_bytes(
            contrato_id, acta_id, current_user, nivel_aprobacion=niv, agrupar_np=bool(agrupar_np)
        )
        ac = _row("actas", "numero_rpo, consecutivo", id=acta_id) or {}
        nrpo = str(ac.get("numero_rpo") or ac.get("consecutivo") or acta_id)
        fname = _safe_filename_part(f"CC-MES-integral_Acta_{nrpo}.xlsx")
        return Response(
            content=xbytes,
            media_type=_XLSX_MEDIA,
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    except HTTPException:
        raise
    except Exception as e:
        _log.exception("excel_cc_mes_integral_acta")
        raise HTTPException(500, f"Error generando Excel integral mensual: {repr(e)}") from e


# ── Preview / desarrollo ───────────────────────────────────────────────────────

def _orden_item_numero(num: str) -> tuple:
    """Sort key natural para números de ítem: NP-001 < NP-010, 1.01 < 1.10 < 2.01."""
    parts = re.split(r"(\d+)", (num or "").strip().upper())
    return tuple(int(p) if p.isdigit() else p for p in parts)


def _fetch_foto_grafico_item(
    contrato_id: int, acta_id: int, item_numero: str, capitulo: str = ""
) -> dict:
    """
    Devuelve dict con {foto_url, foto_numero, grafico_url, grafico_numero} del primer
    registro que coincida con contrato + acta + ítem + capítulo.
    """
    empty = {"foto_url": None, "foto_numero": None, "grafico_url": None, "grafico_numero": None}
    if not item_numero:
        return empty

    def _extraer(rows: list) -> dict:
        foto_url = next(
            (r.get("foto_url") for r in rows if str(r.get("foto_url") or "").strip()), None
        )
        foto_num = next(
            (r.get("foto_numero") for r in rows if str(r.get("foto_url") or "").strip()), None
        )
        graf_url = next(
            (r.get("grafico_url") for r in rows if str(r.get("grafico_url") or "").strip()), None
        )
        graf_num = next(
            (r.get("grafico_numero") for r in rows if str(r.get("grafico_url") or "").strip()), None
        )
        return {"foto_url": foto_url, "foto_numero": foto_num,
                "grafico_url": graf_url, "grafico_numero": graf_num}

    def _q_registros(q):
        """Aplica filtros comunes a una query de so_registros."""
        q = q.eq("item_numero", item_numero)
        if (capitulo or "").strip():
            q = q.eq("capitulo", capitulo.strip())
        return q

    try:
        sel = "foto_url, foto_numero, grafico_url, grafico_numero"

        # 1. Vía so_reportes.acta_rpo_id → reporte_ids → so_registros (semántica dashboard)
        if acta_id:
            rp_batch = (
                _sb.table("so_reportes")
                .select("id")
                .eq("contrato_id", int(contrato_id))
                .eq("acta_rpo_id", int(acta_id))
                .limit(1000)
                .execute()
                .data or []
            )
            reporte_ids = [r["id"] for r in rp_batch if r.get("id")]
            if reporte_ids:
                CHUNK = 200
                rows: list = []
                for i in range(0, len(reporte_ids), CHUNK):
                    q = (
                        _sb.table("so_registros")
                        .select(sel)
                        .eq("contrato_id", int(contrato_id))
                        .in_("reporte_id", reporte_ids[i : i + CHUNK])
                    )
                    part = _q_registros(q).limit(200).execute().data or []
                    rows.extend(part)
                result = _extraer(rows)
                if result["foto_url"] or result["grafico_url"]:
                    _log.info("fetch_foto_grafico via reportes: item=%s cap=%s acta=%s foto=#%s grf=#%s",
                              item_numero, capitulo, acta_id, result["foto_numero"], result["grafico_numero"])
                    return result

        # 2. Fallback directo por so_registros.acta_rpo_id
        if acta_id:
            q = (
                _sb.table("so_registros")
                .select(sel)
                .eq("contrato_id", int(contrato_id))
                .eq("acta_rpo_id", int(acta_id))
            )
            rows_d = _q_registros(q).limit(100).execute().data or []
            result = _extraer(rows_d)
            if result["foto_url"] or result["grafico_url"]:
                _log.info("fetch_foto_grafico via acta_rpo_id: item=%s cap=%s foto=#%s grf=#%s",
                          item_numero, capitulo, result["foto_numero"], result["grafico_numero"])
                return result

        _log.info("fetch_foto_grafico: sin imagen para item=%s cap=%s acta=%s", item_numero, capitulo, acta_id)
        return empty

    except Exception as exc:
        _log.warning("fetch_foto_grafico_item ERROR item=%s: %s", item_numero, exc)
        return empty


def _url_a_data_url_pdf(
    url: Optional[str],
    *,
    for_logo: bool = False,
    kind: str = "foto",
) -> Optional[str]:
    """
    Convierte URL http(s) o data: a data-URI comprimida para PDF.
    for_logo=True aplica presupuesto menor (logo entidad, ~12 KB).
    kind='grafico' usa presupuesto alto (esquemas con tabla de coordenadas).
    kind='foto' (default) mantiene el presupuesto histórico de fotos de obra.
    """
    if not url or not str(url).strip():
        return None
    u = str(url).strip()
    kind_norm = (kind or "foto").strip().lower()
    es_grafico = kind_norm in ("grafico", "esquema", "plano")
    if for_logo:
        max_px, max_bytes, jpeg_q = 240, 12_000, 70
    elif es_grafico:
        max_px = _FO_EO04_GRAFICO_IMG_MAX_PX
        max_bytes = _FO_EO04_GRAFICO_IMG_MAX_BYTES
        jpeg_q = _FO_EO04_GRAFICO_IMG_JPEG_Q
    else:
        max_px = _FO_EO04_IMG_MAX_PX
        max_bytes = _FO_EO04_IMG_MAX_BYTES
        jpeg_q = _FO_EO04_IMG_JPEG_Q
    prefer_png = bool(es_grafico and _FO_EO04_GRAFICO_LOSSLESS and not for_logo)
    try:
        if u.startswith("data:") and ";base64," in u:
            raw = base64.b64decode(u.split(",", 1)[1])
        elif u.startswith("http"):
            resp = requests.get(u, timeout=_FO_EO04_IMG_FETCH_TIMEOUT_SEC)
            resp.raise_for_status()
            raw = resp.content
        else:
            return None
        comp = _comprimir_img_bytes_para_pdf(
            raw,
            max_px=max_px,
            jpeg_q=jpeg_q,
            max_bytes=max_bytes,
            force_jpeg=(not for_logo) and (not prefer_png),
            prefer_png=prefer_png,
            min_px=1200 if es_grafico else 200,
            min_q=72 if es_grafico else 38,
        )
        if comp:
            b, ct = comp
            return _img_bytes_a_data_uri(b, ct)
        if u.startswith("data:"):
            return _logo_url_pdf_safe(u)
        ct = "image/jpeg"
        return _img_bytes_a_data_uri(raw, ct)
    except Exception as exc:
        _log.warning("_url_a_data_url_pdf ERROR url=%s: %s", u[:80], exc)
        return None


_FO_EO_04_SEL_REGISTROS = (
    "id, acta_rpo_id, reporte_id, capitulo, item_numero, item_descripcion, unidad, "
    "nivel1_estado, nivel2_estado, nivel3_estado, nivel4_estado, nivel5_estado, nivel6_estado, "
    "cantidad_total, semana_id, foto_url, foto_numero, grafico_url, grafico_numero"
)
_FO_EO_04_SEL_TOTALES = (
    "id, acta_rpo_id, reporte_id, capitulo, item_numero, "
    "nivel1_estado, nivel2_estado, nivel3_estado, nivel4_estado, nivel5_estado, nivel6_estado, "
    "cantidad_total"
)


def _fo_eo_04_paginar_so_registros(q_builder) -> list:
    """Pagina una query de so_registros (máx. 200k filas).

    IMPORTANTE: ordena SIEMPRE por id antes de paginar. PostgREST/Postgres no
    garantiza un orden estable entre peticiones .range() sin ORDER BY explícito,
    de modo que con >1000 filas se SALTABAN registros entre páginas → acumulados
    incompletos (p. ej. FO-EO-04 «actas anteriores» que junta decenas de miles de
    filas). El orden por id (clave estable) hace la paginación determinista y completa.
    """
    _PAGE = 1000
    rows: list = []
    off = 0
    seen_ids: set = set()
    for _ in range(200):
        part = q_builder().order("id").range(off, off + _PAGE - 1).execute().data or []
        for r in part:
            rid = r.get("id") if isinstance(r, dict) else None
            if rid is not None:
                if rid in seen_ids:
                    continue
                seen_ids.add(rid)
            rows.append(r)
        if len(part) < _PAGE:
            break
        off += _PAGE
    return rows


def _fo_eo_04_registros_via_reporte(
    contrato_id: int,
    target_acta_ids: set,
    *,
    select_cols: str,
    item_chunks: List[Optional[List[str]]],
) -> List[Dict[str, Any]]:
    """Registros con acta_rpo_id NULL cuyo reporte pertenece a una acta objetivo.

    Estrategia «registros-first»: algunos contratos tienen DECENAS DE MILES de reportes
    (p. ej. contrato 2: ~27k) pero muy pocos registros con acta nula (~300). El método
    anterior pedía TODOS los reportes de las actas y luego registros en lotes de 80
    reporte_id → ~1000 consultas secuenciales → timeout 502 en Azure (sin CORS).
    Aquí traemos primero esos pocos registros (filtrados por ítem) y luego mapeamos sus
    reporte_id → acta_rpo_id con 1-2 consultas. Resultado equivalente, ~5 consultas.
    """
    cid = int(contrato_id)
    if not target_acta_ids:
        return []

    def _cand_q(ic):
        q = (
            _sb.table("so_registros")
            .select(select_cols)
            .eq("contrato_id", cid)
            .is_("acta_rpo_id", "null")
            .not_.is_("reporte_id", "null")
            .not_.is_("item_numero", "null")
            .neq("item_numero", "")
        )
        if ic is not None:
            q = q.in_("item_numero", ic)
        return q

    cand: List[Dict[str, Any]] = []
    for ic in (item_chunks or [None]):
        cand.extend(_fo_eo_04_paginar_so_registros(lambda ic=ic: _cand_q(ic)))
    if not cand:
        return []

    rep_ids = sorted({int(r["reporte_id"]) for r in cand if r.get("reporte_id") is not None})
    rep_to_acta: Dict[int, int] = {}
    for i in range(0, len(rep_ids), 200):
        chunk = rep_ids[i : i + 200]
        try:
            rp = (
                _sb.table("so_reportes")
                .select("id, acta_rpo_id")
                .eq("contrato_id", cid)
                .in_("id", chunk)
                .execute()
                .data
                or []
            )
        except Exception as exc:
            _log.warning("fo_eo_04 reportes map: %s", exc)
            rp = []
        for x in rp:
            if x.get("id") is None or x.get("acta_rpo_id") is None:
                continue
            try:
                rep_to_acta[int(x["id"])] = int(x["acta_rpo_id"])
            except (TypeError, ValueError):
                continue

    out: List[Dict[str, Any]] = []
    seen: set = set()
    for r in cand:
        rid_rep = r.get("reporte_id")
        if rid_rep is None:
            continue
        try:
            if rep_to_acta.get(int(rid_rep)) not in target_acta_ids:
                continue
        except (TypeError, ValueError):
            continue
        rid = r.get("id")
        if rid in seen:
            continue
        seen.add(rid)
        out.append(r)
    return out


def _fo_eo_04_fetch_registros_acta(contrato_id: int, acta_id: int) -> List[Dict[str, Any]]:
    """
    Líneas del acta: acta_rpo_id en el registro y, además, registros de reportes con
    so_reportes.acta_rpo_id = acta (muchos contratos no replican acta_rpo_id en cada línea).
    Excluye líneas con acta_rpo_id distinto al acta seleccionado.
    """
    cid, aid = int(contrato_id), int(acta_id)

    def _base_q():
        return (
            _sb.table("so_registros")
            .select(_FO_EO_04_SEL_REGISTROS)
            .eq("contrato_id", cid)
            .not_.is_("item_numero", "null")
            .neq("item_numero", "")
        )

    rows_direct = _fo_eo_04_paginar_so_registros(lambda: _base_q().eq("acta_rpo_id", aid))

    rows_rep = _fo_eo_04_registros_via_reporte(
        cid, {aid}, select_cols=_FO_EO_04_SEL_REGISTROS, item_chunks=[None]
    )

    by_id: Dict[Any, Dict[str, Any]] = {}
    for r in rows_direct:
        rid = r.get("id")
        if rid is not None:
            by_id[rid] = r
    for r in rows_rep:
        rid = r.get("id")
        if rid is None:
            continue
        ara = r.get("acta_rpo_id")
        if ara is not None:
            try:
                if int(ara) != aid:
                    continue
            except (TypeError, ValueError):
                continue
        by_id[rid] = r

    rows = list(by_id.values())
    _log.info(
        "fo_eo_04 registros_acta: acta=%s direct=%s via_reporte=%s uniq=%s",
        aid,
        len(rows_direct),
        len(rows_rep),
        len(rows),
    )
    return _aplicar_meta_vivo_listado_sicoe(cid, rows)


def _fo_eo_04_norm_item_key(item_numero: str, capitulo: str = "") -> tuple:
    """Clave ítem+capítulo alineada con UI (1.02 vs 1.02.)."""
    it = (item_numero or "").strip()
    while it.endswith("."):
        it = it[:-1].strip()
    return (it, (capitulo or "").strip())


def _fo_eo_04_item_keys_match(a_item: str, a_cap: str, b_item: str, b_cap: str) -> bool:
    return _fo_eo_04_norm_item_key(a_item, a_cap) == _fo_eo_04_norm_item_key(b_item, b_cap)


def _fo_eo_04_item_numeros_filtro_in(items: list) -> List[str]:
    """Variantes de item_numero para filtros .in_() en Supabase (1.02 vs 1.02.)."""
    out: set = set()
    for item in items:
        num = (item.get("item_numero") or "").strip()
        if not num:
            continue
        out.add(num)
        core = num.rstrip(".").strip()
        if core:
            out.add(core)
            out.add(core + ".")
    return sorted(out)


def _fo_eo_04_acumular_totales_desde_registros(
    raw_prev: List[Dict[str, Any]],
    contrato_id: int,
    items_set: set,
    matriz: Tuple[str, List[int]],
) -> Tuple[dict, int]:
    """Suma cantidad_total por clave normalizada (ítem+capítulo) desde registros previos."""
    from collections import defaultdict

    totales: dict = defaultdict(float)
    n_nivel_max = 0
    for r in raw_prev:
        if not _fo_eo_04_registro_aprobado_nivel_max(r, int(contrato_id), matriz=matriz):
            continue
        n_nivel_max += 1
        k = _fo_eo_04_norm_item_key(r.get("item_numero") or "", r.get("capitulo") or "")
        if k in items_set:
            totales[k] += float(r.get("cantidad_total") or 0)
    return dict(totales), n_nivel_max


def _fo_eo_04_es_acta_rpo(acta_row: Dict[str, Any]) -> bool:
    return (str(acta_row.get("tipo_grupo") or "").strip().upper()) == "RPO"


def _fo_eo_04_parse_entero_acta(val: object) -> Optional[int]:
    """numero_rpo / consecutivo: int, float 3.0, texto '3' (prod y local pueden diferir)."""
    if val is None:
        return None
    if isinstance(val, bool):
        return None
    try:
        return int(val)
    except (TypeError, ValueError):
        pass
    try:
        f = float(val)
        if f == int(f):
            return int(f)
    except (TypeError, ValueError):
        pass
    s = str(val).strip()
    if not s:
        return None
    import re

    m = re.search(r"\d+", s)
    if m:
        try:
            return int(m.group(0))
        except ValueError:
            pass
    return None


def _fo_eo_04_list_actas_contrato(contrato_id: int) -> List[Dict[str, Any]]:
    """Todas las actas del contrato (paginado; en prod Supabase limita ~1000 filas por request)."""
    cid = int(contrato_id)
    _PAGE = 1000
    rows: List[Dict[str, Any]] = []
    off = 0
    for _ in range(50):
        part = (
            _sb.table("actas")
            .select("id, numero_rpo, consecutivo, tipo_grupo")
            .eq("contrato_id", cid)
            .order("id")
            .range(off, off + _PAGE - 1)
            .execute()
            .data
            or []
        )
        rows.extend(part)
        if len(part) < _PAGE:
            break
        off += _PAGE
    return rows


def _fo_eo_04_actas_anteriores_ids(contrato_id: int, acta_id: int) -> List[int]:
    """
    Actas RPO anteriores al acta actual.
    Orden: numero_rpo (como recibo parcial); si falta en actas viejas, consecutivo; último fallback id.
    """
    try:
        acta_row = (
            _sb.table("actas")
            .select("id, consecutivo, numero_rpo, tipo_grupo")
            .eq("id", int(acta_id))
            .single()
            .execute()
            .data
            or {}
        )
    except Exception:
        return []
    n_cur = _fo_eo_04_parse_entero_acta(acta_row.get("numero_rpo"))
    c_cur = _fo_eo_04_parse_entero_acta(acta_row.get("consecutivo"))
    try:
        todas = _fo_eo_04_list_actas_contrato(int(contrato_id))
    except Exception:
        return []
    rpo_actas = [a for a in todas if _fo_eo_04_es_acta_rpo(a)]
    prev: List[int] = []
    seen: set = set()

    def _add(aid: int) -> None:
        if aid not in seen:
            seen.add(aid)
            prev.append(aid)

    if n_cur is not None:
        for a in rpo_actas:
            aid = a.get("id")
            if aid is None:
                continue
            nr = _fo_eo_04_parse_entero_acta(a.get("numero_rpo"))
            if nr is not None and nr < n_cur:
                _add(int(aid))
            elif nr is None and c_cur is not None:
                ac = _fo_eo_04_parse_entero_acta(a.get("consecutivo"))
                if ac is not None and ac < c_cur:
                    _add(int(aid))
    if not prev and c_cur is not None:
        for a in rpo_actas:
            aid = a.get("id")
            if aid is None:
                continue
            ac = _fo_eo_04_parse_entero_acta(a.get("consecutivo"))
            if ac is not None and ac < c_cur:
                _add(int(aid))
    if not prev:
        try:
            aid_cur = int(acta_id)
            for a in rpo_actas:
                aid = a.get("id")
                if aid is not None and int(aid) < aid_cur:
                    _add(int(aid))
        except (TypeError, ValueError):
            pass
    _log.info(
        "fo_eo_04 actas_anteriores_ids: acta=%s num_rpo=%s consec=%s prev=%s (rpo_en_contrato=%s)",
        acta_id,
        acta_row.get("numero_rpo"),
        acta_row.get("consecutivo"),
        len(prev),
        len(rpo_actas),
    )
    if not prev and (n_cur is not None and n_cur > 1 or c_cur is not None and c_cur > 1):
        _log.warning(
            "fo_eo_04 actas_anteriores VACÍO con acta aparentemente no primera: acta=%s num_rpo=%s consec=%s rpo=%s",
            acta_id,
            acta_row.get("numero_rpo"),
            acta_row.get("consecutivo"),
            len(rpo_actas),
        )
    return prev


def _fo_eo_04_fetch_registros_actas_ids(
    contrato_id: int,
    acta_ids: List[int],
    *,
    select_cols: str = _FO_EO_04_SEL_REGISTROS,
    item_numeros: Optional[List[str]] = None,
) -> List[Dict[str, Any]]:
    """
    Líneas de varias actas: acta_rpo_id en el conjunto y registros vía so_reportes.acta_rpo_id
    (misma regla que _fo_eo_04_fetch_registros_acta; necesario para totales acumulados).
    item_numeros: si se pasa, solo trae esos ítems (mucho más rápido en prod).
    """
    if not acta_ids:
        return []
    cid = int(contrato_id)
    ids_u = sorted({int(x) for x in acta_ids})
    by_id: Dict[Any, Dict[str, Any]] = {}
    item_chunks: List[Optional[List[str]]] = [None]
    if item_numeros:
        inums = sorted({(x or "").strip() for x in item_numeros if (x or "").strip()})
        if inums:
            item_chunks = [inums[i : i + 40] for i in range(0, len(inums), 40)]

    def _base_q():
        return (
            _sb.table("so_registros")
            .select(select_cols)
            .eq("contrato_id", cid)
            .not_.is_("item_numero", "null")
            .neq("item_numero", "")
        )

    # Directos: registros con acta_rpo_id en el conjunto (por lotes de actas + ítem).
    for i in range(0, len(ids_u), 80):
        chunk = ids_u[i : i + 80]
        for ic in item_chunks:
            rows_direct = _fo_eo_04_paginar_so_registros(
                lambda c=chunk, ic=ic: (
                    _base_q().in_("acta_rpo_id", c).in_("item_numero", ic)
                    if ic is not None
                    else _base_q().in_("acta_rpo_id", c)
                )
            )
            for r in rows_direct:
                rid = r.get("id")
                if rid is not None:
                    by_id[rid] = r

    # Vía reporte (registros con acta nula): «registros-first» para evitar miles de
    # consultas cuando el contrato tiene decenas de miles de reportes.
    for r in _fo_eo_04_registros_via_reporte(
        cid, set(ids_u), select_cols=select_cols, item_chunks=item_chunks
    ):
        rid = r.get("id")
        if rid is not None:
            by_id[rid] = r

    rows = list(by_id.values())
    _log.info(
        "fo_eo_04 registros_actas_ids: actas=%s items_filtro=%s registros=%s",
        len(ids_u),
        len(item_numeros or []),
        len(rows),
    )
    return _aplicar_meta_vivo_listado_sicoe(cid, rows)


def _fo_eo_04_registro_aprobado_nivel_max(
    reg: Dict[str, Any],
    contrato_id: int,
    *,
    matriz: Optional[Tuple[str, List[int]]] = None,
) -> bool:
    """
    FO-EO-04 / acumulados: solo «Aprobado» en el nivel máximo activo del contrato.
    No exige cascada N1·N2·… (eso es sellado / panel matriz; aquí no aplica).
    Misma regla que SICOE KPI dashboard (_registro_nivel_max_aprobado en main).
    """
    if not (str(reg.get("item_numero") or "").strip()):
        return False
    if matriz is None:
        matriz = matriz_params_contrato(_sb, int(contrato_id))
    campo_mx, _niveles_act = matriz
    return _norm_estado_n3(reg.get(campo_mx)) == "Aprobado"


def _fo_eo_04_registro_aprobado_interventoria(
    reg: Dict[str, Any],
    contrato_id: int,
    *,
    matriz: Optional[Tuple[str, List[int]]] = None,
) -> bool:
    """Alias histórico → aprobado en nivel máximo (no sellado en cascada)."""
    return _fo_eo_04_registro_aprobado_nivel_max(reg, contrato_id, matriz=matriz)


def _fo_eo_04_registros_sellados_acta(
    contrato_id: int,
    acta_id: int,
    *,
    matriz: Optional[Tuple[str, List[int]]] = None,
) -> List[Dict[str, Any]]:
    """Líneas del acta con nivel máximo en Aprobado (vínculo acta/reporte)."""
    if matriz is None:
        matriz = matriz_params_contrato(_sb, int(contrato_id))
    campo_mx, niveles_act = matriz
    raw = _fo_eo_04_fetch_registros_acta(int(contrato_id), int(acta_id))
    aprobados = [
        r
        for r in raw
        if _fo_eo_04_registro_aprobado_nivel_max(r, int(contrato_id), matriz=matriz)
    ]
    _log.info(
        "fo_eo_04 aprobados_nivel_max_acta: acta=%s campo_max=%s niveles=%s raw=%s aprobados=%s",
        acta_id,
        campo_mx,
        niveles_act,
        len(raw),
        len(aprobados),
    )
    return aprobados


def _fetch_total_actas_anteriores(
    contrato_id: int, acta_id: int, item_numero: str, capitulo: str = ""
) -> float:
    """
    Opción A: suma de cantidad_total N3-Aprobado para el capítulo+ítem en todas
    las actas del contrato con consecutivo < al del acta actual.
    Fallback: si consecutivo es NULL, compara por id < acta_id.
    """
    if not acta_id or not item_numero:
        return 0.0
    try:
        prev_ids = _fo_eo_04_actas_anteriores_ids(int(contrato_id), int(acta_id))
        if not prev_ids:
            return 0.0

        matriz = matriz_params_contrato(_sb, int(contrato_id))
        total = 0.0
        cap_strip = (capitulo or "").strip()
        itn = (item_numero or "").strip()

        key_tgt = _fo_eo_04_norm_item_key(itn, cap_strip)
        raw_prev = _fo_eo_04_fetch_registros_actas_ids(
            int(contrato_id), prev_ids, select_cols=_FO_EO_04_SEL_TOTALES
        )
        for r in raw_prev:
            if not _fo_eo_04_registro_aprobado_nivel_max(
                r, int(contrato_id), matriz=matriz
            ):
                continue
            if _fo_eo_04_norm_item_key(
                r.get("item_numero") or "", r.get("capitulo") or ""
            ) != key_tgt:
                continue
            total += float(r.get("cantidad_total") or 0)

        _log.info(
            "fo_eo_04 actas_anteriores: contrato=%s acta=%s item=%s cap=%s prev_actas=%s total=%.3f",
            contrato_id, acta_id, item_numero, cap_strip, len(prev_ids), total,
        )
        return total
    except Exception as exc:
        _log.warning("fetch_total_actas_anteriores ERROR item=%s: %s", item_numero, exc)
        return 0.0


def _fo_eo_04_totales_batch_via_rpc(
    contrato_id: int,
    acta_id: int,
    items_set: set,
    meta: Dict[str, Any],
) -> Optional[dict]:
    """Agregación en Postgres (1 consulta); evita timeout al paginar miles de registros."""
    try:
        resp = (
            _sb.rpc(
                "fo_eo_04_totales_actas_anteriores_batch",
                {
                    "p_contrato_id": int(contrato_id),
                    "p_acta_id": int(acta_id),
                },
            )
            .execute()
        )
        rows = resp.data or []
        meta["totales_source"] = "rpc"
        meta["totales_rpc_rows"] = len(rows)
        totales: dict = {}
        for row in rows:
            if not isinstance(row, dict):
                continue
            k = _fo_eo_04_norm_item_key(
                row.get("item_numero") or "", row.get("capitulo") or ""
            )
            if k in items_set:
                totales[k] = float(row.get("total") or 0)
        return totales
    except Exception as exc:
        _log.warning(
            "fo_eo_04 totales RPC no disponible (contrato=%s acta=%s): %s",
            contrato_id,
            acta_id,
            exc,
        )
        meta["totales_rpc_error"] = str(exc)[:500]
        return None


def _fetch_totales_batch(contrato_id: int, acta_id: int, items: list) -> Tuple[dict, Dict[str, Any]]:
    """
    Totales de actas anteriores: cantidad_total con nivel máximo del contrato en Aprobado
    (sin exigir cascada / sellado en niveles inferiores).
    Returns: (dict {(item_numero, capitulo): total_float}, meta diagnóstico).
    """
    from collections import defaultdict
    matriz0 = matriz_params_contrato(_sb, int(contrato_id)) if acta_id and items else None
    campo_mx0 = matriz0[0] if matriz0 else ""
    meta: Dict[str, Any] = {
        "prev_actas_count": 0,
        "registros_prev_raw": 0,
        "registros_prev_nivel_max": 0,
        "items_con_acumulado": 0,
        "criterio_aprobacion": "nivel_max_aprobado",
        "campo_nivel_maximo": campo_mx0,
    }
    if not items or not acta_id:
        return {}, meta
    default_result: dict = {
        _fo_eo_04_norm_item_key(
            item.get("item_numero") or "", item.get("capitulo") or ""
        ): 0.0
        for item in items
    }
    try:
        prev_ids = _fo_eo_04_actas_anteriores_ids(int(contrato_id), int(acta_id))
        meta["prev_actas_count"] = len(prev_ids)
        if not prev_ids:
            _log.warning(
                "fo_eo_04 totales_batch sin actas previas: contrato=%s acta=%s items=%s",
                contrato_id,
                acta_id,
                len(items),
            )
            return default_result, meta

        matriz = matriz_params_contrato(_sb, int(contrato_id))
        items_set = {
            _fo_eo_04_norm_item_key(
                item.get("item_numero") or "", item.get("capitulo") or ""
            )
            for item in items
        }
        rpc_totales = _fo_eo_04_totales_batch_via_rpc(
            int(contrato_id), int(acta_id), items_set, meta
        )
        if rpc_totales is not None:
            meta["items_con_acumulado"] = sum(1 for v in rpc_totales.values() if v)
            _log.info(
                "fo_eo_04 totales_batch RPC: acta=%s prev_actas=%s filas_rpc=%s items_con_total=%s",
                acta_id,
                len(prev_ids),
                meta.get("totales_rpc_rows"),
                meta["items_con_acumulado"],
            )
            return {**default_result, **rpc_totales}, meta

        nums_filtro = _fo_eo_04_item_numeros_filtro_in(items)
        raw_prev = _fo_eo_04_fetch_registros_actas_ids(
            int(contrato_id),
            prev_ids,
            select_cols=_FO_EO_04_SEL_TOTALES,
            item_numeros=nums_filtro or None,
        )
        meta["registros_prev_raw"] = len(raw_prev)
        totales, n_nivel_max = _fo_eo_04_acumular_totales_desde_registros(
            raw_prev, int(contrato_id), items_set, matriz
        )
        meta["registros_prev_nivel_max"] = n_nivel_max

        # Si hay actas previas pero 0 acumulado, el filtro .in_(item_numero) pudo
        # excluir variantes (1.02 vs 1.02.) — reintento sin filtro de ítem.
        if not totales and nums_filtro:
            _log.warning(
                "fo_eo_04 totales_batch: 0 acumulado con filtro item; reintento sin filtro "
                "(acta=%s prev_actas=%s items_filtro=%s)",
                acta_id,
                len(prev_ids),
                len(nums_filtro),
            )
            raw_prev2 = _fo_eo_04_fetch_registros_actas_ids(
                int(contrato_id),
                prev_ids,
                select_cols=_FO_EO_04_SEL_TOTALES,
                item_numeros=None,
            )
            meta["registros_prev_raw_reintento"] = len(raw_prev2)
            totales, n_nivel_max = _fo_eo_04_acumular_totales_desde_registros(
                raw_prev2, int(contrato_id), items_set, matriz
            )
            meta["registros_prev_nivel_max"] = n_nivel_max
            meta["totales_reintento_sin_filtro_item"] = True

        meta["items_con_acumulado"] = sum(1 for v in totales.values() if v)
        _log.info(
            "fo_eo_04 totales_batch: acta=%s prev_actas=%s raw_prev=%s nivel_max=%s items=%s con_total=%s campo=%s",
            acta_id,
            len(prev_ids),
            len(raw_prev),
            n_nivel_max,
            len(items_set),
            meta["items_con_acumulado"],
            meta.get("campo_nivel_maximo"),
        )
        # Combinar: ítems con datos + ítems sin registros anteriores (→ 0.0)
        meta["totales_source"] = "python_paginado"
        result = {**default_result, **dict(totales)}
        return result, meta
    except Exception as exc:
        _log.exception(
            "fetch_totales_batch ERROR contrato=%s acta=%s (prod suele ser timeout o límite Supabase): %s",
            contrato_id,
            acta_id,
            exc,
        )
        meta["totales_fetch_failed"] = True
        meta["totales_error"] = str(exc)[:500]
        return {}, meta


def _fetch_items_n3_acta(acta_id: int, contrato_id: int) -> list:
    """
    Ítems del acta con nivel máximo del contrato en Aprobado (FO-EO-04; no cascada sellado).
    """
    from collections import defaultdict
    from concurrent.futures import ThreadPoolExecutor, as_completed

    if not acta_id:
        return []
    try:
        matriz = matriz_params_contrato(_sb, int(contrato_id))
        aprobados = _fo_eo_04_registros_sellados_acta(
            int(contrato_id), int(acta_id), matriz=matriz
        )
        if not aprobados:
            return []

        # 3. Agrupar por (item_numero, capitulo) × semana_id
        #    En algunas entidades externas puede repetirse item_numero en capítulos distintos.
        items_sem: dict = defaultdict(lambda: defaultdict(float))
        items_meta: dict = {}
        items_foto: dict = {}

        for r in aprobados:
            num = (r.get("item_numero") or "").strip()
            cap = (r.get("capitulo") or "").strip()
            if not num:
                continue
            key = (num, cap)
            sem_id = r.get("semana_id")
            items_sem[key][sem_id] += float(r.get("cantidad_total") or 0)
            if key not in items_meta:
                items_meta[key] = {
                    "item_numero": num,
                    "unidad": (r.get("unidad") or "").strip(),
                    "capitulo": cap,
                    "item_descripcion": (r.get("item_descripcion") or "").strip(),
                }
            if key not in items_foto:
                items_foto[key] = {"foto_url": None, "foto_numero": None,
                                   "grafico_url": None, "grafico_numero": None}
            fi = items_foto[key]
            if not fi["foto_url"] and str(r.get("foto_url") or "").strip():
                fi["foto_url"] = r["foto_url"]
                fi["foto_numero"] = r.get("foto_numero")
            if not fi["grafico_url"] and str(r.get("grafico_url") or "").strip():
                fi["grafico_url"] = r["grafico_url"]
                fi["grafico_numero"] = r.get("grafico_numero")
        _log.info("fo_eo_04 fetch_items_n3: items_unicos=%s", len(items_meta))

        # Semanas del acta. La norma técnica sale del listado por capítulo e ítem
        # (no por número de ítem suelto: el mismo código puede repetirse).
        all_sem_ids = list({sid for sems in items_sem.values() for sid in sems if sid})
        sem_info: dict = {}

        def _fetch_semanas():
            if not all_sem_ids:
                return {}
            try:
                s_rows = (
                    _sb.table("so_semanas")
                    .select("id, numero_semana, fecha_inicio, fecha_fin")
                    .in_("id", all_sem_ids)
                    .execute()
                    .data or []
                )
                return {s["id"]: s for s in s_rows}
            except Exception as exc:
                _log.warning("fetch_items_n3: semanas: %s", exc)
                return {}

        try:
            sem_info = _fetch_semanas()
        except Exception as exc:
            _log.warning("fetch_items_n3: semanas: %s", exc)
            sem_info = {}

        # 6. Construir lista final con semanas ordenadas por numero_semana
        result: list = []
        for key, meta in items_meta.items():
            num = meta.get("item_numero") or ""
            sem_entries: list = []
            total_acta = 0.0
            for sem_id, cantidad in items_sem[key].items():
                info = sem_info.get(sem_id, {}) if sem_id else {}
                sem_entries.append({
                    "numero_semana": info.get("numero_semana"),
                    "fecha_inicio": (info.get("fecha_inicio") or "")[:10],
                    "fecha_fin": (info.get("fecha_fin") or "")[:10],
                    "cantidad": cantidad,
                })
                total_acta += cantidad
            sem_entries.sort(key=lambda s: (s.get("numero_semana") or 0))
            meta["semanas"] = sem_entries
            meta["total_acta"] = total_acta
            # Fotos de registros sellados en el nivel máximo del contrato
            fi = items_foto.get(key, {})
            meta["foto_url"]       = fi.get("foto_url")
            meta["foto_numero"]    = fi.get("foto_numero")
            meta["grafico_url"]    = fi.get("grafico_url")
            meta["grafico_numero"] = fi.get("grafico_numero")
            _log.info("fo_eo_04 item=%s foto=#%s grf=#%s", num, meta["foto_numero"], meta["grafico_numero"])
            result.append(meta)

        ordenado = sorted(
            result,
            key=lambda r: (
                _orden_titulo_capitulo_obra(r.get("capitulo") or ""),
                _orden_item_numero(r.get("item_numero") or ""),
            ),
        )
        return _aplicar_ficha_items(int(contrato_id), ordenado, aplicar_vu=False)
    except Exception as exc:
        _log.warning("fetch_items_n3_acta ERROR: %s", exc)
        return []


def _fo_eo_04_clave_presentacion(capitulo: Any, item_numero: Any) -> Tuple[str, str]:
    """Capítulo e ítem tal como quedan en el formato, después del listado."""
    return (str(capitulo or "").strip(), str(item_numero or "").strip())


def _fo_eo_04_filtrar_items_seleccion(items: Optional[list], claves: Optional[list]) -> list:
    """None conserva el informe completo. Una lista recorta y mantiene el orden."""
    base = [it for it in (items or []) if isinstance(it, dict)]
    if claves is None:
        return base
    permitidas = set()
    for raw in claves:
        if not isinstance(raw, dict):
            continue
        clave = _fo_eo_04_clave_presentacion(raw.get("capitulo"), raw.get("item_numero"))
        if clave[1]:
            permitidas.add(clave)
    return [
        it
        for it in base
        if _fo_eo_04_clave_presentacion(it.get("capitulo"), it.get("item_numero")) in permitidas
    ]


def _fo_eo_04_filas_seleccion(items: Optional[list]) -> List[dict]:
    """Filas de la ventana: identidad del formato y cantidad del presente acta."""
    filas: List[dict] = []
    for it in items or []:
        if not isinstance(it, dict):
            continue
        cap, num = _fo_eo_04_clave_presentacion(it.get("capitulo"), it.get("item_numero"))
        if not num:
            continue
        try:
            cantidad = round(float(it.get("total_acta") or 0), 3)
        except (TypeError, ValueError):
            cantidad = 0.0
        filas.append(
            {
                "capitulo": cap,
                "item_numero": num,
                "descripcion": str(it.get("item_descripcion") or "").strip(),
                "unidad": str(it.get("unidad") or "").strip(),
                "cantidad": cantidad,
            }
        )
    return filas


def _fo_eo_04_claves_desde_body(raw: Any) -> Optional[list]:
    """None = todos los ítems. Lista vacía o inválida no genera formatos."""
    if raw is None:
        return None
    if not isinstance(raw, dict) or "items" not in raw or raw.get("items") is None:
        return None
    items = raw.get("items")
    if not isinstance(items, list):
        raise HTTPException(status_code=400, detail="items debe ser una lista.")
    claves = []
    for row in items:
        if not isinstance(row, dict):
            continue
        cap, num = _fo_eo_04_clave_presentacion(row.get("capitulo"), row.get("item_numero"))
        if num:
            claves.append({"capitulo": cap, "item_numero": num})
    if not claves:
        raise HTTPException(status_code=400, detail="Seleccione al menos un ítem.")
    return claves


def _combine_html_pages(htmls: list) -> str:
    """Une múltiples páginas HTML en un solo documento con saltos de página entre ellas."""
    if not htmls:
        return ""
    if len(htmls) == 1:
        return htmls[0]
    # Quita el cierre del primer documento
    base = htmls[0].rstrip()
    if base.endswith("</body></html>"):
        base = base[: -len("</body></html>")].rstrip()
    parts = [base]
    for page_html in htmls[1:]:
        # Extrae solo el contenido del body
        body_start = page_html.find("<body>")
        body_end = page_html.rfind("</body>")
        if body_start != -1 and body_end != -1:
            body_content = page_html[body_start + len("<body>") : body_end].strip()
        else:
            body_content = page_html
        parts.append(
            '\n<div style="page-break-before:always;height:0;margin:0;padding:0;"></div>\n'
            + body_content
        )
    parts.append("\n</body></html>")
    return "".join(parts)


def _render_items_n3_html(
    items: list,
    navy: str,
    navy_hdr: str,
    bg_hdr: str,
    bd: str,
    z: str,
) -> str:
    """
    Genera HTML para la sección de ítems N3 aprobados del acta.

    Sin ítems → plantilla estática (ÍTEM No / UNIDAD / ESPECIFICACIÓN / CAPÍTULO / DESCRIPCIÓN)
                con 13 filas vacías.
    Con ítems → bloque por ítem (encabezado CAPÍTULO + info ítem + tabla de medidas de 5 filas),
                ordenados por capítulo y número de ítem.
    """
    bd_top_none = f"border:1px solid {navy};border-top:none"
    col_labels = ["UBICACI\u00d3N", "LARGO", "ANCHO", "ALTO", "CANTIDAD", "TOTAL"]
    col_widths = ["40%", "13%", "13%", "13%", "12%", "9%"]
    tot_labels = [
        "TOTAL EJECUTADO PRESENTE ACTA",
        "TOTAL EJECUTADO ACTAS ANTERIORES",
        "TOTAL EJECUTADO ACUMULADO",
        "TOTAL POR EJECUTAR",
    ]

    def _meas_header() -> str:
        cells = "".join(
            f'<td style="{bd};border-top:none;padding:3px 4px;font-size:6.5pt;'
            f'font-weight:bold;text-align:center;color:{navy_hdr};width:{w};">{lbl}</td>'
            for lbl, w in zip(col_labels, col_widths)
        )
        return (
            f'<table width="100%" cellspacing="0" cellpadding="0" '
            f'style="border-collapse:collapse;{bd_top_none};">'
            f'<tr style="background-color:{bg_hdr};">{cells}</tr>'
        )

    def _meas_row_empty() -> str:
        return (
            f'<tr style="height:15px;">'
            f'<td style="{bd};padding:2px 4px;font-size:6pt;color:{navy};">{z}</td>'
            f'<td style="{bd};padding:2px 3px;font-size:6pt;text-align:center;color:{navy};">{z}</td>'
            f'<td style="{bd};padding:2px 3px;font-size:6pt;text-align:center;color:{navy};">{z}</td>'
            f'<td style="{bd};padding:2px 3px;font-size:6pt;text-align:center;color:{navy};">{z}</td>'
            f'<td style="{bd};padding:2px 3px;font-size:6pt;text-align:center;color:{navy};">{z}</td>'
            f'<td style="{bd};padding:2px 3px;font-size:6pt;text-align:right;color:{navy};">{z}</td>'
            f'</tr>'
        )

    def _tot_rows() -> str:
        return "".join(
            f'<tr><td colspan="4" style="{bd};padding:3px 5px;font-size:6.5pt;text-align:right;'
            f'font-weight:bold;color:{navy_hdr};background-color:{bg_hdr};">{_h(lbl)}</td>'
            f'<td colspan="2" style="{bd};padding:3px 5px;font-size:6.5pt;text-align:right;color:{navy};">{z}</td></tr>'
            for lbl in tot_labels
        )

    def _meas_table(n_filas: int) -> str:
        return _meas_header() + _meas_row_empty() * n_filas + _tot_rows() + "</table>"

    # ── Plantilla vacía (sin ítems) ──────────────────────────────────────────
    if not items:
        return (
            f'<table width="100%" cellspacing="0" cellpadding="0" '
            f'style="border-collapse:collapse;{bd_top_none};">'
            # Fila 1: ÍTEM No | UNIDAD | ESPECIFICACIÓN TÉCNICA
            f'<tr>'
            f'<td style="border-right:1px solid {navy};width:20%;padding:4px 7px;vertical-align:top;">'
            f'<div style="font-weight:bold;font-size:6pt;color:{navy_hdr};">&#205;TEM No</div>'
            f'<div style="min-height:14px;border-bottom:1px solid {navy};">&nbsp;</div>'
            f'</td>'
            f'<td style="border-right:1px solid {navy};width:12%;padding:4px 7px;vertical-align:top;">'
            f'<div style="font-weight:bold;font-size:6pt;color:{navy_hdr};">UNIDAD</div>'
            f'<div style="min-height:14px;border-bottom:1px solid {navy};">&nbsp;</div>'
            f'</td>'
            f'<td style="width:68%;padding:4px 7px;vertical-align:top;">'
            f'<div style="font-weight:bold;font-size:6pt;color:{navy_hdr};">ESPECIFICACI&#211;N T&#201;CNICA</div>'
            f'<div style="min-height:14px;border-bottom:1px solid {navy};">&nbsp;</div>'
            f'</td>'
            f'</tr>'
            # Fila 2: CAPÍTULO (debajo de ESPECIFICACIÓN TÉCNICA, sin línea separadora)
            f'<tr>'
            f'<td colspan="3" style="border-top:1px solid {navy};padding:4px 7px;">'
            f'<div style="font-weight:bold;font-size:6pt;color:{navy_hdr};">CAP&#205;TULO</div>'
            f'<div style="min-height:14px;border-bottom:1px solid {navy};">&nbsp;</div>'
            f'</td>'
            f'</tr>'
            # Fila 3: DESCRIPCIÓN (sin línea separadora desde CAPÍTULO)
            f'<tr>'
            f'<td colspan="3" style="border-top:1px solid {navy};padding:4px 7px;">'
            f'<div style="font-weight:bold;font-size:6pt;color:{navy_hdr};">DESCRIPCI&#211;N DEL &#205;TEM</div>'
            f'<div style="min-height:15px;">&nbsp;</div>'
            f'</td>'
            f'</tr>'
            f'</table>'
            + _meas_table(13)
        )

    # ── Ítems reales: un bloque por ítem, agrupados por capítulo ─────────────
    parts: list = []
    current_cap: Optional[str] = None

    for item in items:
        cap = (item.get("capitulo") or "Sin cap\u00edtulo").strip()
        item_num = _h(item.get("item_numero") or "")
        unidad = _h(item.get("unidad") or "")
        descripcion = _h(item.get("item_descripcion") or "")

        # Encabezado de capítulo cuando cambia
        if cap != current_cap:
            current_cap = cap
            parts.append(
                f'<table width="100%" cellspacing="0" cellpadding="0" '
                f'style="border-collapse:collapse;{bd_top_none};">'
                f'<tr style="background-color:{bg_hdr};">'
                f'<td style="padding:3px 8px;font-weight:bold;font-size:7pt;color:{navy_hdr};">'
                f'CAP&#205;TULO: {_h(cap)}'
                f'</td></tr></table>'
            )

        # Info del ítem: ÍTEM No | UNIDAD | DESCRIPCIÓN
        parts.append(
            f'<table width="100%" cellspacing="0" cellpadding="0" '
            f'style="border-collapse:collapse;{bd_top_none};">'
            f'<tr>'
            f'<td style="border-right:1px solid {navy};width:20%;padding:4px 7px;vertical-align:top;">'
            f'<div style="font-weight:bold;font-size:6pt;color:{navy_hdr};">&#205;TEM No</div>'
            f'<div style="font-size:8pt;font-weight:bold;color:{navy_hdr};">{item_num}</div>'
            f'</td>'
            f'<td style="border-right:1px solid {navy};width:12%;padding:4px 7px;vertical-align:top;">'
            f'<div style="font-weight:bold;font-size:6pt;color:{navy_hdr};">UNIDAD</div>'
            f'<div style="font-size:8pt;color:{navy_hdr};">{unidad}</div>'
            f'</td>'
            f'<td style="width:68%;padding:4px 7px;vertical-align:top;">'
            f'<div style="font-weight:bold;font-size:6pt;color:{navy_hdr};">DESCRIPCI&#211;N DEL &#205;TEM</div>'
            f'<div style="font-size:7pt;color:{navy_hdr};">{descripcion}</div>'
            f'</td>'
            f'</tr>'
            f'</table>'
        )

        # Tabla de medidas (5 filas vacías por ítem)
        parts.append(_meas_table(5))

    return "".join(parts)


def _fo_eo_04_firmas_data_uris(
    contrato_id: int,
    formato_codigo: str,
    acta_id: Optional[int],
    firma_cfg: Dict[str, Any],
    current_user: Optional[dict],
) -> Tuple[Optional[str], Optional[str], Optional[str], Optional[str]]:
    """Imágenes de firma (ccd_firma_registro + acta_rpo) para los 4 slots del FO-EO-04."""
    if not acta_id:
        return None, None, None, None
    ct, cid = "acta_rpo", int(acta_id)
    fc = firma_cfg or {}

    def _slot(slot: str, uid_key: str, nombre_key: str) -> Optional[str]:
        return _firma_data_uri_para_slot_contexto(
            contrato_id,
            ct,
            cid,
            formato_codigo,
            slot,
            _opt_usuario_id(fc.get(uid_key)),
            str(fc.get(nombre_key) or "").strip(),
            current_user,
        )

    return (
        _slot("elaboro", "elaboro_usuario_id", "elaboro_nombre"),
        _slot("elaboro2", "elaboro2_usuario_id", "elaboro2_nombre"),
        _slot("reviso", "reviso_usuario_id", "reviso_nombre"),
        _slot("reviso2", "reviso2_usuario_id", "reviso2_nombre"),
    )


def _fo_eo_04_marca_detalle_por_slot(
    contrato_id: int,
    formato_codigo: str,
    acta_id: Optional[int],
    slot: str,
) -> Tuple[str, str, str]:
    """Nombre del usuario que registró la firma + fecha y hora (Bogotá). Vacíos si no hay registro."""
    if not acta_id:
        return "", "", ""
    reg = _ccd_firma_registro_contexto_get(
        contrato_id, "acta_rpo", int(acta_id), formato_codigo, slot
    )
    if not reg:
        return "", "", ""
    nom = _ccd_usuario_nombre_completo_por_id(reg.get("usuario_id"))
    mf, mh = _fecha_hora_marca_bo_desde_created_at(reg.get("created_at"))
    return nom, mf, mh


def _fo_eo_04_firmas_marcas_registro(
    contrato_id: int,
    formato_codigo: str,
    acta_id: Optional[int],
) -> Tuple[
    Tuple[str, str, str],
    Tuple[str, str, str],
    Tuple[str, str, str],
    Tuple[str, str, str],
]:
    """Cuatro ternas (nombre firmante, fecha, hora) por slot — solo si existe fila en ccd_firma_registro."""
    if not acta_id:
        return ("", "", ""), ("", "", ""), ("", "", ""), ("", "", "")
    return (
        _fo_eo_04_marca_detalle_por_slot(contrato_id, formato_codigo, acta_id, "elaboro"),
        _fo_eo_04_marca_detalle_por_slot(contrato_id, formato_codigo, acta_id, "elaboro2"),
        _fo_eo_04_marca_detalle_por_slot(contrato_id, formato_codigo, acta_id, "reviso"),
        _fo_eo_04_marca_detalle_por_slot(contrato_id, formato_codigo, acta_id, "reviso2"),
    )


# FO-IDU-EO-04-V2: xhtml2pdf ignora a menudo overflow en <div>; misma técnica que CC-SUB-001 (_html_cc_sub_td_firma_columna).
# Alturas fijas: caja firma + celda verificación alineada; reducción acumulada vs 63/53 + compactación tipográfica en marca.
_FO_EO04_FIRMA_BOX = "45px"
_FO_EO04_FIRMA_IMG = "38px"
# Descarga paralela de foto + gráfico por ítem (alineado con informe gerencia matriz).
_FO_EO04_ITEM_IMG_WORKERS = 16
_FO_EO04_MAX_DATA_URI_LEN = 120_000
_FO_EO04_PDF_PARALLEL_MIN_PAGES = 2
_FO_EO04_PDF_PAGES_PER_TASK = max(
    1,
    int(_os.environ.get("FO_EO04_PDF_PAGES_PER_TASK", "2") or "2"),
)
_FO_EO04_PDF_TASK_TIMEOUT_SEC = max(
    45,
    int(_os.environ.get("FO_EO04_PDF_TASK_TIMEOUT_SEC", "90") or "90"),
)
_FO_EO04_IMG_FETCH_TIMEOUT_SEC = max(
    5,
    int(_os.environ.get("FO_EO04_IMG_FETCH_TIMEOUT_SEC", "12") or "12"),
)
# Auto-test del pool al crearlo: si el hijo no responde en este tiempo, se asume roto
# (p. ej. /dev/shm minúsculo o sin permiso de fork en el host) y se cae a secuencial.
_FO_EO04_POOL_PING_TIMEOUT_SEC = max(
    8,
    int(_os.environ.get("FO_EO04_PDF_POOL_PING_TIMEOUT_SEC", "25") or "25"),
)


def _fo_eo_04_pdf_page_workers() -> int:
    """Nº de procesos para renderizar páginas en paralelo (meta ≈ 2 mem/s).

    Configurable con FO_EO04_PDF_PAGE_WORKERS. IMPORTANTE: en Azure App Service
    `os.cpu_count()` reporta TODOS los núcleos del HOST (no los del plan), así que
    dimensionar el pool con cpu_count creaba demasiados procesos → OOM → cuelgue
    silencioso. Por eso el default en Azure es conservador (3) y NO depende de cpu_count.
    """
    raw = (_os.environ.get("FO_EO04_PDF_PAGE_WORKERS") or "").strip()
    if raw:
        try:
            n = int(raw)
            if n >= 1:
                return min(n, 12)
        except ValueError:
            pass
    if _os.environ.get("WEBSITE_SITE_NAME") or _os.environ.get("WEBSITE_INSTANCE_ID"):
        return 3
    return max(3, min(8, (_os.cpu_count() or 4)))


def _fo_eo_04_pdf_use_processes() -> bool:
    """
    Renderizar el PDF en procesos hijos mantiene vivo el event loop del worker:
    el trabajo CPU-bound de xhtml2pdf no bloquea uvicorn (el hilo espera el futuro y
    suelta el GIL) ⇒ gunicorn --timeout no mata al worker, y además paraleliza.

    Antes se desactivaba en Azure por cuelgues, pero esos cuelgues eran por exceso de
    procesos (RAM, ver _fo_eo_04_pdf_page_workers). Ahora el nº de procesos es
    conservador/configurable y hay auto-test con fallback. FO_EO04_PDF_USE_PROCESSES=0
    fuerza el modo secuencial (hilo principal) si hiciera falta.
    """
    env = (_os.environ.get("FO_EO04_PDF_USE_PROCESSES") or "").strip().lower()
    if env in ("0", "false", "no"):
        return False
    return True


def _fo_eo_04_pdf_single_pass_max_pages() -> int:
    """Por encima de este nº de páginas se usa lote+ProcessPool (más rápido en CPU).

    El single-pass compacta firmas/logos, pero xhtml2pdf es monohilo y en actas
    grandes (100–300+ memorias) supera con facilidad los 20 minutos.
    """
    return max(
        1,
        int(_os.environ.get("FO_EO04_PDF_SINGLE_PASS_MAX_PAGES", "24") or "24"),
    )


def _fo_eo_04_pdf_single_pass_preferred(n_pages: Optional[int] = None) -> bool:
    """Un solo HTML→PDF deduplica firmas/logos (PDF más liviano).

    - FO_EO04_PDF_SINGLE_PASS=0 → siempre lotes (paralelo).
    - FO_EO04_PDF_SINGLE_PASS=force → siempre single-pass (escape hatch).
    - Por defecto (auto/1): single-pass solo si n_pages ≤ FO_EO04_PDF_SINGLE_PASS_MAX_PAGES.
    """
    env = (_os.environ.get("FO_EO04_PDF_SINGLE_PASS") or "auto").strip().lower()
    if env in ("0", "false", "no"):
        return False
    if env in ("force", "always"):
        return True
    if n_pages is not None:
        try:
            n = int(n_pages)
        except (TypeError, ValueError):
            n = 0
        if n > _fo_eo_04_pdf_single_pass_max_pages():
            return False
    return True


_FO_EO04_PROCESS_POOL = None
_FO_EO04_POOL_LOCK = threading.Lock()
_FO_EO04_POOL_BROKEN = False
_FO_EO04_MARCA_LBL_ELABORO = "Elaborado y firmado por:"
_FO_EO04_MARCA_LBL_REVISO = "Revisado y Aprobado por:"


def _html_fo_eo_04_firmas_4(
    navy: str,
    navy_hdr: str,
    bd: str,
    elaboro_nombre: str,
    elaboro_cargo: str,
    elaboro2_nombre: str,
    elaboro2_cargo: str,
    reviso_nombre: str,
    reviso_cargo: str,
    reviso2_nombre: str,
    reviso2_cargo: str,
    elaboro_firma_data_uri: Optional[str] = None,
    elaboro2_firma_data_uri: Optional[str] = None,
    reviso_firma_data_uri: Optional[str] = None,
    reviso2_firma_data_uri: Optional[str] = None,
    elaboro_marca_fecha: str = "",
    elaboro_marca_hora: str = "",
    elaboro2_marca_fecha: str = "",
    elaboro2_marca_hora: str = "",
    reviso_marca_fecha: str = "",
    reviso_marca_hora: str = "",
    reviso2_marca_fecha: str = "",
    reviso2_marca_hora: str = "",
    elaboro_marca_usuario: str = "",
    elaboro2_marca_usuario: str = "",
    reviso_marca_usuario: str = "",
    reviso2_marca_usuario: str = "",
) -> str:
    """Bloque de firmas: col izquierda = Elaboró (1 arriba, 2 abajo); col derecha = Revisó (1 arriba, 2 abajo)."""
    import html as _html_mod

    def _fila_firma(
        nombre: str,
        cargo: str,
        borde_top: bool = False,
        firma_uri: Optional[str] = None,
        marca_fecha: str = "",
        marca_hora: str = "",
        marca_usuario: str = "",
        marca_es_elaboro: bool = True,
    ) -> str:
        nombre_h = _html_mod.escape(nombre) if nombre else "&nbsp;"
        cargo_h  = _html_mod.escape(cargo) if cargo else "&nbsp;"
        bt = f"border-top:1px solid {navy};" if borde_top else ""
        bp = _FO_EO04_FIRMA_BOX
        ip = _FO_EO04_FIRMA_IMG
        if es_marcador_firma_invalidada(firma_uri):
            sig_td = html_fo_eo04_firma_invalidada(box_pt=bp)
        elif firma_uri:
            src_h = _html_mod.escape(firma_uri, quote=True)
            sig_td = (
                f'<img src="{src_h}" alt="" style="display:block;margin:0 auto;max-width:100%;width:auto;'
                f'height:{ip};max-height:{ip};border:0;padding:0;"/>'
            )
        else:
            sig_td = "&nbsp;"
        fd_h = _html_mod.escape(marca_fecha.strip()) if (marca_fecha or "").strip() else ""
        hr_h = _html_mod.escape(marca_hora.strip()) if (marca_hora or "").strip() else ""
        usr_h = _html_mod.escape(marca_usuario.strip()) if (marca_usuario or "").strip() else ""
        if fd_h and hr_h:
            fh_line = f"{fd_h} &#8211; {hr_h}"
        elif fd_h:
            fh_line = fd_h
        elif hr_h:
            fh_line = hr_h
        else:
            fh_line = ""

        tiene_marca = bool(usr_h or fh_line)
        lbl = _FO_EO04_MARCA_LBL_ELABORO if marca_es_elaboro else _FO_EO04_MARCA_LBL_REVISO
        if tiene_marca:
            marca_block = (
                f'<div style="font-size:6pt;font-weight:bold;color:{navy_hdr};'
                f'line-height:1.05;margin:0;padding:0;text-align:center;">{_html_mod.escape(lbl)}</div>'
                f'<div style="font-size:6.5pt;font-weight:bold;color:{navy};line-height:1.05;'
                f'margin:0;padding:0;text-align:center;">{usr_h if usr_h else "&#8212;"}</div>'
                f'<div style="font-size:6.5pt;color:#64748b;line-height:1.05;text-align:center;margin:0;padding:0;">'
                f'{fh_line if fh_line else "&#8212;"}</div>'
            )
        else:
            marca_block = (
                '<div style="font-size:6pt;color:#cbd5e1;line-height:1.05;margin:0;padding:0;">&nbsp;</div>'
                '<div style="font-size:6pt;color:#cbd5e1;line-height:1.05;margin:0;padding:0;">&nbsp;</div>'
                '<div style="font-size:6pt;color:#cbd5e1;line-height:1.05;margin:0;padding:0;">&nbsp;</div>'
            )
        marca_cell_inner = marca_block
        firma_row = f"""<table cellspacing="0" cellpadding="0" width="100%" style="border-collapse:collapse;table-layout:fixed;margin:0 0 3px 0;">
<tr>
<td style="width:76%;vertical-align:middle;padding:0;border:none;">
<table cellspacing="0" cellpadding="0" width="100%" style="border-collapse:collapse;table-layout:fixed;">
<tr><td style="height:{bp};max-height:{bp};min-height:{bp};overflow:hidden;vertical-align:middle;text-align:center;line-height:0;font-size:0;padding:0;border:none;border-bottom:1px solid {navy};">
{sig_td}
</td></tr>
</table>
</td>
<td style="width:24%;height:{bp};max-height:{bp};min-height:{bp};overflow:hidden;vertical-align:middle;text-align:center;border-bottom:1px solid {navy};padding:1px 2px;line-height:1;">
{marca_cell_inner}
</td>
</tr>
</table>"""
        return f"""<tr>
<td style="vertical-align:top;{bt}padding:5px 8px;">
  {firma_row}
  <div style="font-size:8.5pt;font-weight:bold;color:{navy};text-align:center;border-bottom:1px solid {navy};padding:1px 0;margin-bottom:1px;line-height:1.15;">{nombre_h}</div>
  <div style="font-size:7.5pt;color:#475569;text-align:center;line-height:1.15;">{cargo_h}</div>
</td>
</tr>"""

    def _columna(
        titulo: str,
        n1: str,
        c1: str,
        n2: str,
        c2: str,
        uri1: Optional[str] = None,
        uri2: Optional[str] = None,
        m1_f: str = "",
        m1_h: str = "",
        m1_u: str = "",
        m2_f: str = "",
        m2_h: str = "",
        m2_u: str = "",
        columna_es_elaboro: bool = True,
    ) -> str:
        return f"""<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
<tr>
<td style="font-weight:bold;text-align:center;font-size:8.5pt;padding:3px 5px;
           background-color:#dce8f0;color:{navy_hdr};
           border-bottom:1px solid {navy};">{titulo}</td>
</tr>
{_fila_firma(n1, c1, borde_top=False, firma_uri=uri1, marca_fecha=m1_f, marca_hora=m1_h, marca_usuario=m1_u, marca_es_elaboro=columna_es_elaboro)}
{_fila_firma(n2, c2, borde_top=True, firma_uri=uri2, marca_fecha=m2_f, marca_hora=m2_h, marca_usuario=m2_u, marca_es_elaboro=columna_es_elaboro)}
</table>"""

    elab_col  = _columna(
        "ELABOR\u00d3",
        elaboro_nombre,
        elaboro_cargo,
        elaboro2_nombre,
        elaboro2_cargo,
        elaboro_firma_data_uri,
        elaboro2_firma_data_uri,
        elaboro_marca_fecha,
        elaboro_marca_hora,
        elaboro_marca_usuario,
        elaboro2_marca_fecha,
        elaboro2_marca_hora,
        elaboro2_marca_usuario,
        columna_es_elaboro=True,
    )
    revis_col = _columna(
        "REVIS\u00d3",
        reviso_nombre,
        reviso_cargo,
        reviso2_nombre,
        reviso2_cargo,
        reviso_firma_data_uri,
        reviso2_firma_data_uri,
        reviso_marca_fecha,
        reviso_marca_hora,
        reviso_marca_usuario,
        reviso2_marca_fecha,
        reviso2_marca_hora,
        reviso2_marca_usuario,
        columna_es_elaboro=False,
    )

    return f"""<table width="100%" cellspacing="0" cellpadding="0"
       style="border-collapse:collapse;margin-top:5px;{bd};">
<tr>
<td width="50%" style="vertical-align:top;{bd};padding:0;">
{elab_col}
</td>
<td width="50%" style="vertical-align:top;{bd};padding:0;border-left:none;">
{revis_col}
</td>
</tr>
</table>"""


_FO_EO_04_PREVIEW_HEAD_EXTRA = """
<style>
.cc-rotate-btn { font-family: system-ui, sans-serif; }
.cc-rotate-btn:hover { background: #eef2ff !important; }
.cc-rotate-btn:disabled { opacity: 0.55; cursor: wait; }
@media print { .cc-rotate-btn { display: none !important; } }
</style>
"""


def _fo_eo_04_wrap_preview_html(html: str) -> str:
    if not html:
        return html
    if "<head>" in html:
        return html.replace("<head>", "<head>" + _FO_EO_04_PREVIEW_HEAD_EXTRA, 1)
    return _FO_EO_04_PREVIEW_HEAD_EXTRA + html


def _fo_eo_04_html_embed_fragment(html: str) -> str:
    """Fragmento sin documento HTML anidado (mejor para embeber en React)."""
    if not html:
        return html
    bs = html.lower().find("<body")
    be = html.lower().rfind("</body>")
    if bs != -1 and be != -1:
        start = html.find(">", bs)
        if start != -1:
            return html[start + 1 : be].strip()
    return html


# Caja única de foto y gráfico. xhtml2pdf ignora max-height: una foto vertical
# crecía con su alto original y pasaba la memoria a la página siguiente.
# 130 mm de ancho × 98 mm de alto, igual para las dos, sin depender del archivo.
_FO_EO04_MEDIA_ANCHO_MM = 130.0
_FO_EO04_MEDIA_ALTO_MM = 98.0


def _fo_eo_04_pt_desde_mm(mm: float) -> float:
    return round(float(mm) * 72.0 / 25.4, 2)


def _fo_eo_04_contain_pt(uri: str, max_w: float, max_h: float) -> Tuple[float, float]:
    """Escala para caber en la caja. Conserva la proporción y puede agrandar."""
    try:
        from PIL import Image

        m = re.match(r"data:image/[^;]+;base64,(.+)$", str(uri or ""), re.I | re.S)
        if not m:
            return max_w, max_h
        im = Image.open(io.BytesIO(base64.b64decode(m.group(1))))
        px_w, px_h = im.size
        if not px_w or not px_h:
            return max_w, max_h
        scale = min(max_w / float(px_w), max_h / float(px_h))
        return round(px_w * scale, 2), round(px_h * scale, 2)
    except Exception:
        return max_w, max_h


def _fo_eo_04_caja_media_html(inner: str) -> str:
    w = _FO_EO04_MEDIA_ANCHO_MM
    h = _FO_EO04_MEDIA_ALTO_MM
    return (
        f'<table cellspacing="0" cellpadding="0" '
        f'style="width:{w}mm;height:{h}mm;margin:0 auto;border-collapse:collapse;">'
        f'<tr><td style="width:{w}mm;height:{h}mm;max-height:{h}mm;min-height:{h}mm;'
        f'text-align:center;vertical-align:middle;overflow:hidden;line-height:0;padding:0;">'
        f'{inner}</td></tr></table>'
    )


def _fo_eo_04_img_block_html(
    url: Optional[str],
    numero: Optional[int],
    tipo: str,
    *,
    preview_ui: bool,
    empty_label: str,
    mostrar_rotar: bool = True,
) -> str:
    w_mm = _FO_EO04_MEDIA_ANCHO_MM
    h_mm = _FO_EO04_MEDIA_ALTO_MM
    if not url or not str(url).strip():
        inner = f'<div style="font-size:6pt;color:#94a3b8;line-height:1.2;">{empty_label}</div>'
        return _fo_eo_04_caja_media_html(inner)
    src_raw = str(url).strip()
    src = html.escape(src_raw, quote=True)
    if preview_ui:
        # El navegador respeta object-fit dentro de la caja. El PDF no.
        extra_attr = ' loading="lazy" decoding="async"'
        img = (
            f'<img data-cc-img="1" src="{src}" alt=""{extra_attr} '
            f'style="width:{w_mm}mm;height:{h_mm}mm;max-width:{w_mm}mm;max-height:{h_mm}mm;'
            f'object-fit:contain;display:inline-block;margin:0 auto;" />'
        )
    else:
        w_pt = _fo_eo_04_pt_desde_mm(w_mm)
        h_pt = _fo_eo_04_pt_desde_mm(h_mm)
        fw, fh = _fo_eo_04_contain_pt(src_raw, w_pt, h_pt)
        fw = min(fw, w_pt)
        fh = min(fh, h_pt)
        w_px = max(1, int(round(fw * 96.0 / 72.0)))
        h_px = max(1, int(round(fh * 96.0 / 72.0)))
        img = (
            f'<img data-cc-img="1" src="{src}" alt="" '
            f'width="{w_px}" height="{h_px}" '
            f'style="width:{fw}pt;height:{fh}pt;max-width:{w_pt}pt;max-height:{h_pt}pt;'
            f'display:inline-block;margin:0 auto;" />'
        )
    caja = _fo_eo_04_caja_media_html(img)
    if not preview_ui or numero is None or not mostrar_rotar:
        return caja
    num = int(numero)
    tipo_esc = html.escape(tipo, quote=True)
    btn = (
        f'<button type="button" class="cc-rotate-btn" data-cc-rotate="1" '
        f'data-cc-tipo="{tipo_esc}" data-cc-num="{num}" '
        f'style="position:absolute;top:6px;right:6px;z-index:5;padding:6px 10px;'
        f'font-size:11px;font-weight:700;border:1px solid #6366f1;border-radius:8px;'
        f'background:rgba(255,255,255,0.92);cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.15);">'
        f'&#8635; Girar</button>'
    )
    return (
        f'<div class="cc-img-slot" data-cc-slot="1" data-cc-tipo="{tipo_esc}" data-cc-num="{num}" '
        f'style="position:relative;width:{w_mm}mm;height:{h_mm}mm;max-height:{h_mm}mm;'
        f'margin:0 auto;">{caja}{btn}</div>'
    )


def _html_idu_fo_eo_04_v2_plantilla_vacia(
    logo_entidad: Optional[str] = None,
    logo_entidad_html: Optional[str] = None,
    logo_contratista: Optional[str] = None,
    logo_contratista_html: Optional[str] = None,
    logo_interventoria: Optional[str] = None,
    logo_interventoria_html: Optional[str] = None,
    entidad: str = "IDU",
    subsistema: str = "vial",
    num_contrato: str = "",
    año_contrato: str = "",
    objeto_contrato: str = "",
    num_acta: str = "",
    fecha_desde: str = "",
    fecha_hasta: str = "",
    # Partes firmantes (del contrato / admin)
    contratista: str = "",
    interventoria: str = "",
    supervisor: str = "",
    # Elaboró / Revisó (Biblioteca CCD – 2 por sección)
    elaboro_nombre: str = "",
    elaboro_cargo: str = "",
    elaboro2_nombre: str = "",
    elaboro2_cargo: str = "",
    reviso_nombre: str = "",
    reviso_cargo: str = "",
    reviso2_nombre: str = "",
    reviso2_cargo: str = "",
    # Firmas registradas (ccd_firma_registro) o perfil — data URI para el PDF
    elaboro_firma_data_uri: Optional[str] = None,
    elaboro2_firma_data_uri: Optional[str] = None,
    reviso_firma_data_uri: Optional[str] = None,
    reviso2_firma_data_uri: Optional[str] = None,
    # Marcas fecha/hora (registro en ccd_firma_registro) a la derecha de cada firma
    elaboro_marca_fecha: str = "",
    elaboro_marca_hora: str = "",
    elaboro2_marca_fecha: str = "",
    elaboro2_marca_hora: str = "",
    reviso_marca_fecha: str = "",
    reviso_marca_hora: str = "",
    reviso2_marca_fecha: str = "",
    reviso2_marca_hora: str = "",
    elaboro_marca_usuario: str = "",
    elaboro2_marca_usuario: str = "",
    reviso_marca_usuario: str = "",
    reviso2_marca_usuario: str = "",
    # Datos específicos del ítem (vacíos = plantilla en blanco)
    item_numero: str = "",
    item_unidad: str = "",
    item_especificacion: str = "",
    item_capitulo: str = "",
    item_descripcion: str = "",
    # Filas semanales: lista de {numero_semana, fecha_inicio, fecha_fin, cantidad}
    semanas_item: Optional[list] = None,
    # Totales de actas anteriores (Opción A: actas con consecutivo < actual)
    total_actas_anteriores: Optional[float] = None,
    foto_url: Optional[str] = None,
    foto_numero: Optional[int] = None,
    grafico_url: Optional[str] = None,
    grafico_numero: Optional[int] = None,
    preview_ui: bool = False,
    mostrar_rotar: bool = True,
) -> str:
    """Plantilla FO-EO-04 V2.0: vista previa sin datos de obra.

    Estructura y proporciones extraídas del SVG original (A3 portrait, 841.96×1201.02 pt).
    Colores: navy=#102a42 (texto), navy_hdr=#192739 (encabezados), bg_hdr=#dce8f0 (fondo filas cabecera).
    Columnas: UBICACIÓN 40% · LARGO 13% · ANCHO 13% · ALTO 13% · CANTIDAD 12% · TOTAL 9%.
    Filas de datos: 13 (coincide con el formulario original IDU).

    entidad:   'IDU' | 'ICCU' | 'ENEL' | 'EAB' | cualquier nombre — determina la sección institucional.
    subsistema: 'vial' | 'transporte' — solo aplica cuando entidad == 'IDU'.
    """
    # Paleta de colores extraída del SVG original
    navy = "#102a42"        # texto principal de filas
    navy_hdr = "#192739"    # texto de encabezados y etiquetas clave
    bg_hdr = "#dce8f0"      # fondo suave azul-marino para filas de cabecera (≈ rgba(28,55,90,0.16) sobre blanco)
    bd = f"border:1px solid {navy}"
    z = "\u2014"  # em dash como valor vacío

    obs = (
        "Las dimensiones de la presente cantidad se soportan en los archivos que surgen de las respectivas "
        "conciliaciones semanales, realizadas entre contratista e interventoría. Toda esta información se adjunta "
        "en la entrega mensual para la verificación final del acta de recibo parcial de obra."
    )

    # Logos precargados en data-URI (evita N descargas HTTP al renderizar cada memoria)
    if not logo_entidad_html:
        logo_entidad_html = _html_logo_entidad(logo_entidad)
    if not logo_contratista_html:
        logo_contratista_html = _html_logo_memoria_caja(
            logo_contratista, placeholder="Logo\ncontratista"
        )
    if not logo_interventoria_html:
        logo_interventoria_html = _html_logo_memoria_caja(
            logo_interventoria, placeholder="Logo\ninterventoría"
        )

    # ── Sección institucional debajo del encabezado ──────────────────────────
    _lbl_inst = (
        f'font-size:6.5pt;font-weight:bold;color:{navy_hdr};text-transform:uppercase;'
    )
    entidad_upper = (entidad or "IDU").strip().upper()

    if entidad_upper == "IDU":
        _sub_txt = (
            "DE EJECUCI&#211;N DEL SUBSISTEMA VIAL"
            if subsistema == "vial"
            else "DE EJECUCI&#211;N DEL SUBSISTEMA DE TRANSPORTE"
        )
        seccion_institucional = (
            # TD exterior: borde izq/der/top pero SIN borde inferior (el siguiente bloque lo provee)
            f'<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">'
            f'<tr><td style="border:1px solid {navy};border-top:none;border-bottom:none;padding:0;">'
            # Fila 1: Subdirección General (div, sin borde)
            f'<div style="text-align:center;padding:3px 8px;{_lbl_inst}">'
            f'SUBDIRECCI&#211;N GENERAL DE INFRAESTRUCTURA'
            f'</div>'
            # Fila 2: Dirección + Subdirección (tabla interna sin bordes)
            f'<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">'
            f'<tr>'
            f'<td style="width:38%;padding:3px 7px;{_lbl_inst}">DIRECCI&#211;N T&#201;CNICA DE CONSTRUCCIONES</td>'
            f'<td style="width:62%;padding:3px 7px;{_lbl_inst}">SUBDIRECCI&#211;N T&#201;CNICA &nbsp; {_sub_txt}</td>'
            f'</tr>'
            f'</table>'
            f'</td></tr>'
            f'</table>'
        )
    elif entidad_upper == "ICCU":
        seccion_institucional = (
            f'<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">'
            f'<tr><td style="border:1px solid {navy};border-top:none;border-bottom:none;text-align:center;padding:3px 8px;{_lbl_inst}">'
            f'INSTITUTO DE CAMINOS Y CONSTRUCCIONES DE CUNDINAMARCA'
            f'</td></tr></table>'
        )
    else:
        seccion_institucional = (
            f'<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">'
            f'<tr><td style="border:1px solid {navy};border-top:none;border-bottom:none;text-align:center;padding:3px 8px;{_lbl_inst}">'
            f'{_h(entidad)}'
            f'</td></tr></table>'
        )

    def _fmt_fecha(iso: str) -> str:
        """'2024-03-11' → '11/03/2024'"""
        if not iso or len(iso) < 10:
            return iso or ""
        try:
            y, m, d = iso[:10].split("-")
            return f"{d}/{m}/{y}"
        except Exception:
            return iso

    def _fmt_cant(v) -> str:
        """Formato numérico con 3 decimales (punto miles, coma decimal)."""
        try:
            n = float(v)
            formatted = f"{n:,.3f}"
            return formatted.replace(",", "X").replace(".", ",").replace("X", ".")
        except Exception:
            return z

    # ── Estilos de la grilla: líneas muy sutiles punteadas ──────────────────
    # Color muy suave para que las líneas sean casi imperceptibles
    bd_row = "border:1px dotted #aec6d4"
    # Tamaño de fuente de datos: +2pt respecto al diseño base (6pt → 8pt)
    fs_data = "8pt"
    fs_hdr_grid = "8.5pt"
    # Siempre 10 filas visibles en la grilla
    TOTAL_FILAS = 10

    # ── Filas de datos: una por semana N3 + vacías hasta completar 10 ───────
    if semanas_item:
        data_rows: list = []
        for s in semanas_item:
            num_sem = s.get("numero_semana")
            fi = _fmt_fecha(s.get("fecha_inicio", ""))
            ff = _fmt_fecha(s.get("fecha_fin", ""))
            periodo = f"{fi} - {ff}" if (fi or ff) else z
            ubicacion = f"Semana {num_sem} \u00b7 {periodo}" if num_sem else f"Semana {z} \u00b7 {periodo}"
            cant_fmt = _fmt_cant(s.get("cantidad"))
            data_rows.append((ubicacion, cant_fmt))
        total_acta_fmt = _fmt_cant(sum(s.get("cantidad", 0) for s in semanas_item))
    else:
        data_rows = []
        total_acta_fmt = z

    _vm = "vertical-align:middle;"
    filas_det = ""
    for i in range(TOTAL_FILAS):
        if i < len(data_rows):
            ubicacion, cant_fmt = data_rows[i]
            filas_det += (
                f'<tr style="height:22px;">'
                f'<td style="{bd_row};padding:3px 5px;font-size:{fs_data};color:{navy};{_vm}">{_h(ubicacion)}</td>'
                f'<td style="{bd_row};padding:3px 3px;font-size:{fs_data};text-align:center;color:{navy};{_vm}">{z}</td>'
                f'<td style="{bd_row};padding:3px 3px;font-size:{fs_data};text-align:center;color:{navy};{_vm}">{z}</td>'
                f'<td style="{bd_row};padding:3px 3px;font-size:{fs_data};text-align:center;color:{navy};{_vm}">{z}</td>'
                f'<td style="{bd_row};padding:3px 3px;font-size:{fs_data};text-align:center;color:{navy};{_vm}">{z}</td>'
                f'<td style="{bd_row};padding:3px 3px;font-size:{fs_data};text-align:center;font-weight:bold;color:{navy};{_vm}">{cant_fmt}</td>'
                f'</tr>'
            )
        else:
            filas_det += (
                f'<tr style="height:22px;">'
                f'<td style="{bd_row};padding:3px 4px;font-size:{fs_data};color:{navy};{_vm}">&nbsp;</td>'
                f'<td style="{bd_row};padding:3px 3px;font-size:{fs_data};text-align:center;color:{navy};{_vm}">&nbsp;</td>'
                f'<td style="{bd_row};padding:3px 3px;font-size:{fs_data};text-align:center;color:{navy};{_vm}">&nbsp;</td>'
                f'<td style="{bd_row};padding:3px 3px;font-size:{fs_data};text-align:center;color:{navy};{_vm}">&nbsp;</td>'
                f'<td style="{bd_row};padding:3px 3px;font-size:{fs_data};text-align:center;color:{navy};{_vm}">&nbsp;</td>'
                f'<td style="{bd_row};padding:3px 3px;font-size:{fs_data};text-align:center;color:{navy};{_vm}">&nbsp;</td>'
                f'</tr>'
            )

    # Calcular totales
    _t_presente = sum(s.get("cantidad", 0) for s in semanas_item) if semanas_item else 0.0
    _t_anteriores = total_actas_anteriores if total_actas_anteriores is not None else None
    _t_acumulado = (_t_presente + _t_anteriores) if _t_anteriores is not None else None

    _tiene_acum_prev = total_actas_anteriores is not None
    tot_rows = [
        ("TOTAL EJECUTADO PRESENTE ACTA",    total_acta_fmt),
        (
            "TOTAL EJECUTADO ACTAS ANTERIORES",
            _fmt_cant(_t_anteriores) if _tiene_acum_prev else z,
        ),
        (
            "TOTAL EJECUTADO ACUMULADO",
            _fmt_cant(_t_acumulado) if _t_acumulado is not None else z,
        ),
        ("TOTAL POR EJECUTAR",               z),
    ]
    tot_block = "".join(
        f'<tr><td colspan="4" style="{bd};padding:3px 5px;font-size:{fs_hdr_grid};text-align:right;'
        f'font-weight:bold;color:{navy_hdr};background-color:{bg_hdr};">'
        f"{_h(lbl)}</td>"
        f'<td colspan="2" style="{bd};padding:3px 5px;font-size:{fs_hdr_grid};text-align:center;'
        f'font-weight:{"bold" if val != z else "normal"};color:{navy};">{val}</td></tr>'
        for lbl, val in tot_rows
    )

    return f"""<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><meta charset="UTF-8"/><title>FO-EO-04 V2.0 \u2014 IDU</title>
<style type="text/css">
@page {{ size: A3 portrait; margin: 10mm 12mm; }}
body {{ margin:0;padding:0;font-family:Arial,Helvetica,sans-serif;font-size:7pt;color:{navy};line-height:1.2; }}
.lbl {{ font-size:5.5pt;font-weight:bold;text-transform:uppercase;color:{navy_hdr}; }}
.hint {{ font-size:5pt;color:#4a5568;margin-top:1px; }}
</style></head><body>

<!-- ═══ ENCABEZADO INSTITUCIONAL ═══ -->
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;{bd}">

  <!-- FILA 1: Logos C+I (izq, mismo tamaño) | Título | Logo entidad (derecha, rowspan 2) -->
  <tr>
    <td rowspan="2" style="width:12%;border-right:1px solid {navy};vertical-align:middle;
                           text-align:center;padding:2px 4px;">
      {logo_contratista_html}
    </td>
    <td rowspan="2" style="width:12%;border-right:1px solid {navy};vertical-align:middle;
                           text-align:center;padding:2px 4px;">
      {logo_interventoria_html}
    </td>
    <td colspan="3" style="text-align:center;padding:3px 10px;
                           border-bottom:1px solid {navy};border-right:1px solid {navy};">
      <div style="font-size:6pt;color:{navy};">FORMATO</div>
      <div style="font-size:8.5pt;font-weight:bold;color:{navy_hdr};margin-top:1px;">
        MEMORIA DE C&#193;LCULO DE CANTIDADES DE OBRA
      </div>
    </td>
    <td rowspan="2" style="width:14%;vertical-align:middle;text-align:center;padding:2px 6px;">
      {logo_entidad_html}
    </td>
  </tr>

  <!-- FILA 2: CÓDIGO | PROCESO | VERSIÓN -->
  <tr>
    <td style="width:14%;border-right:1px solid {navy};padding:2px 6px;
               text-align:center;vertical-align:middle;">
      <div class="lbl">C&#243;digo</div>
      <div style="font-size:7pt;font-weight:bold;color:{navy_hdr};">FO-EO-04</div>
    </td>
    <td style="width:36%;border-right:1px solid {navy};padding:2px 6px;
               text-align:center;vertical-align:middle;">
      <div class="lbl">Proceso</div>
      <div style="font-size:7pt;font-weight:bold;color:{navy_hdr};">CONSTRUCCI&#211;N DE PROYECTOS</div>
    </td>
    <td style="width:12%;padding:2px 6px;text-align:center;vertical-align:middle;
               border-right:1px solid {navy};">
      <div class="lbl">Versi&#243;n</div>
      <div style="font-size:7pt;font-weight:bold;color:{navy_hdr};">2.0</div>
    </td>
  </tr>

</table>

<!-- ═══ SECCIÓN INSTITUCIONAL (condicional por entidad) ═══ -->
{seccion_institucional}

<!-- ═══ DATOS GENERALES DEL CONTRATO ═══ -->
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;{bd};border-top:none;">
<tr>
  <td style="{bd};padding:4px 7px;border-top:none;border-bottom:none;">
    <table width="50%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
    <tr>
      <td style="padding-right:5px;font-weight:bold;color:{navy_hdr};font-size:7pt;white-space:nowrap;vertical-align:bottom;">
        CONTRATO No
      </td>
      <td style="padding:0 6px 0 0;vertical-align:bottom;">
        <div style="border-bottom:1px solid {navy};min-width:55px;text-align:center;
                    font-size:8pt;font-weight:bold;color:{navy_hdr};padding:0 4px;">
          {_h(num_contrato)}
        </div>
        <div style="font-size:4.5pt;color:#6b7280;text-align:center;margin-top:1px;">
          (N&#250;mero de Contrato)
        </div>
      </td>
      <td style="padding-right:5px;font-weight:bold;color:{navy_hdr};font-size:7pt;white-space:nowrap;vertical-align:bottom;">
        DE
      </td>
      <td style="padding:0;vertical-align:bottom;">
        <div style="border-bottom:1px solid {navy};min-width:40px;text-align:center;
                    font-size:8pt;font-weight:bold;color:{navy_hdr};padding:0 4px;">
          {_h(año_contrato)}
        </div>
        <div style="font-size:4.5pt;color:#6b7280;text-align:center;margin-top:1px;">
          (A&#241;o de suscripci&#243;n)
        </div>
</td>
</tr>
    </table>
    <div style="margin-top:5px;font-weight:bold;color:{navy_hdr};">OBJETO DEL CONTRATO</div>
    <div style="border:1px solid {navy};padding:4px 6px;margin-top:2px;
                font-size:7pt;color:{navy_hdr};min-height:22px;line-height:1.4;">
      {_h(objeto_contrato) if objeto_contrato else "&nbsp;"}
    </div>
</td>
</tr>
<tr>
  <td style="{bd};padding:4px 7px;border-top:none;">
    <!-- RECIBO PARCIAL: 6 celdas alternando label / valor -->
    <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-bottom:4px;"><tr>
    <td style="width:16%;font-weight:bold;color:{navy_hdr};vertical-align:bottom;white-space:nowrap;">RECIBO PARCIAL No.</td>
    <td style="width:10%;border-bottom:1px solid {navy};text-align:center;font-size:8pt;font-weight:bold;color:{navy_hdr};vertical-align:bottom;">{_h(num_acta)}</td>
    <td style="width:36%;font-weight:bold;color:{navy_hdr};vertical-align:bottom;padding-left:8px;white-space:nowrap;">CORRESPONDIENTE AL PERIODO DESDE</td>
    <td style="width:14%;border-bottom:1px solid {navy};text-align:center;font-size:8pt;font-weight:bold;color:{navy_hdr};vertical-align:bottom;">{_h(fecha_desde)}</td>
    <td style="width:6%;font-weight:bold;color:{navy_hdr};vertical-align:bottom;padding-left:8px;white-space:nowrap;">HASTA</td>
    <td style="width:18%;border-bottom:1px solid {navy};text-align:center;font-size:8pt;font-weight:bold;color:{navy_hdr};vertical-align:bottom;">{_h(fecha_hasta)}</td>
    </tr></table>
    <!-- ITEM No | UNIDAD | ESPECIFICACIÓN TÉCNICA | CAPÍTULO (una sola línea) -->
    <table width="100%" cellspacing="0" cellpadding="0" style="margin-top:3px;border-collapse:collapse;">
    <tr>
      <td style="width:15%;white-space:nowrap;vertical-align:bottom;padding-bottom:2px;">
        <span style="font-weight:bold;color:{navy_hdr};">ITEM No</span>&nbsp;
        <span style="border-bottom:1px solid {navy};display:inline-block;min-width:42px;font-size:8pt;font-weight:bold;color:{navy_hdr};">{_h(item_numero) if item_numero else "&nbsp;"}</span>
</td>
      <td style="width:10%;white-space:nowrap;vertical-align:bottom;padding-bottom:2px;">
        <span style="font-weight:bold;color:{navy_hdr};">UNIDAD</span>&nbsp;
        <span style="border-bottom:1px solid {navy};display:inline-block;min-width:30px;font-size:8pt;color:{navy_hdr};">{_h(item_unidad) if item_unidad else "&nbsp;"}</span>
</td>
      <td style="width:45%;white-space:nowrap;vertical-align:bottom;padding-bottom:2px;">
        <span style="font-weight:bold;color:{navy_hdr};">ESPECIFICACI&#211;N T&#201;CNICA</span>&nbsp;
        <span style="border-bottom:1px solid {navy};display:inline-block;min-width:80px;font-size:8pt;color:{navy_hdr};">{_h(item_especificacion) if item_especificacion else "&nbsp;"}</span>
</td>
      <td style="width:30%;vertical-align:bottom;padding-bottom:2px;">
        <span style="border-bottom:1px solid {navy};display:inline-block;width:100%;font-size:8pt;font-weight:bold;color:{navy_hdr};text-align:center;">{_h(item_capitulo) if item_capitulo else "&nbsp;"}</span>
</td>
</tr>
    </table>
    <!-- DESCRIPCIÓN DEL ÍTEM: en recuadro (como OBJETO DEL CONTRATO) -->
    <div style="margin-top:3px;font-weight:bold;font-size:6pt;color:{navy_hdr};">DESCRIPCI&#211;N DEL &#205;TEM</div>
    <div style="border:1px solid {navy};padding:3px 6px;margin-top:1px;font-size:7pt;
                color:{navy_hdr};min-height:18px;line-height:1.4;">
      {_h(item_descripcion) if item_descripcion else "&nbsp;"}
    </div>
</td>
</tr>
<tr>
  <td style="{bd};padding:3px 7px;border-top:none;">
    <!-- CONTRATISTA -->
    <table width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:2px;">
    <tr>
      <td style="width:20%;font-weight:bold;font-size:6.5pt;color:{navy_hdr};white-space:nowrap;vertical-align:bottom;">CONTRATISTA</td>
      <td style="border-bottom:1px solid {navy};font-size:7.5pt;font-weight:bold;color:{navy_hdr};vertical-align:bottom;padding-left:4px;">{_h(contratista) if contratista else "&nbsp;"}</td>
</tr>
    </table>
    <!-- INTERVENTORÍA -->
    <table width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:2px;">
    <tr>
      <td style="width:20%;font-weight:bold;font-size:6.5pt;color:{navy_hdr};white-space:nowrap;vertical-align:bottom;">INTERVENTOR&#205;A</td>
      <td style="border-bottom:1px solid {navy};font-size:7.5pt;font-weight:bold;color:{navy_hdr};vertical-align:bottom;padding-left:4px;">{_h(interventoria) if interventoria else "&nbsp;"}</td>
</tr>
    </table>
    <!-- SUPERVISOR -->
    <table width="100%" cellspacing="0" cellpadding="0">
    <tr>
      <td style="width:20%;font-weight:bold;font-size:6.5pt;color:{navy_hdr};white-space:nowrap;vertical-align:bottom;">SUPERVISOR(A)</td>
      <td style="border-bottom:1px solid {navy};font-size:7.5pt;font-weight:bold;color:{navy_hdr};vertical-align:bottom;padding-left:4px;">{_h(supervisor) if supervisor else "&nbsp;"}</td>
    </tr>
    </table>
</td>
</tr>
</table>

<!-- ═══ TABLA DE CANTIDADES ═══
     Proporciones del SVG original: UBICACIÓN 40% · LARGO/ANCHO/ALTO 13% c/u · CANTIDAD 12% · TOTAL 9% -->
<table width="100%" cellspacing="0" cellpadding="0"
       style="border-collapse:collapse;{bd};border-top:none;margin-top:0;">
<tr style="background-color:{bg_hdr};">
  <td style="{bd};padding:3px 5px;font-size:{fs_hdr_grid};font-weight:bold;text-align:center;
            width:40%;color:{navy_hdr};">UBICACI&#211;N</td>
  <td style="{bd};padding:3px 4px;font-size:{fs_hdr_grid};font-weight:bold;text-align:center;
            width:13%;color:{navy_hdr};">LARGO</td>
  <td style="{bd};padding:3px 4px;font-size:{fs_hdr_grid};font-weight:bold;text-align:center;
            width:13%;color:{navy_hdr};">ANCHO</td>
  <td style="{bd};padding:3px 4px;font-size:{fs_hdr_grid};font-weight:bold;text-align:center;
            width:13%;color:{navy_hdr};">ALTO</td>
  <td style="{bd};padding:3px 4px;font-size:{fs_hdr_grid};font-weight:bold;text-align:center;
            width:12%;color:{navy_hdr};">CANTIDAD</td>
  <td style="{bd};padding:3px 4px;font-size:{fs_hdr_grid};font-weight:bold;text-align:center;
            width:9%;color:{navy_hdr};">TOTAL</td>
</tr>
{filas_det}
{tot_block}
</table>

<!-- ═══ PLANO / FOTOGRAFÍA ═══ -->
<table width="100%" cellspacing="0" cellpadding="0"
       style="border-collapse:collapse;margin-top:6px;{bd};border-top:none;">
<tr>
<td width="50%" style="vertical-align:top;{bd};padding:0;border-top:none;">
  <div style="font-weight:bold;font-size:6.5pt;padding:3px 5px;
              border-bottom:1px solid {navy};text-align:center;
              background-color:{bg_hdr};color:{navy_hdr};">PLANO/ESQUEMA</div>
  <div style="padding:4px 2px;text-align:center;">
    {_fo_eo_04_img_block_html(grafico_url, grafico_numero, "grafico", preview_ui=preview_ui, empty_label="Sin gr&aacute;fico", mostrar_rotar=mostrar_rotar)}
  </div>
  <div style="height:16px;min-height:16px;font-size:5.5pt;text-align:center;padding:2px;border-top:1px solid {navy};color:{navy_hdr};">
    {"Gr&aacute;fico #" + str(grafico_numero) if grafico_numero else "&nbsp;"}
  </div>
</td>
<td width="50%" style="vertical-align:top;{bd};padding:0;border-top:none;border-left:none;">
  <div style="font-weight:bold;font-size:6.5pt;padding:3px 5px;
              border-bottom:1px solid {navy};text-align:center;
              background-color:{bg_hdr};color:{navy_hdr};">FOTOGRAF&#205;A</div>
  <div style="padding:4px 2px;text-align:center;">
    {_fo_eo_04_img_block_html(foto_url, foto_numero, "foto", preview_ui=preview_ui, empty_label="Sin fotograf&iacute;a", mostrar_rotar=mostrar_rotar)}
  </div>
  <div style="height:16px;min-height:16px;font-size:5.5pt;text-align:center;padding:2px;border-top:1px solid {navy};color:{navy_hdr};">
    {"Foto #" + str(foto_numero) if foto_numero else "&nbsp;"}
  </div>
</td>
</tr>
</table>

<!-- ═══ OBSERVACIONES ═══ -->
<div style="margin-top:6px;{bd};padding:5px 7px;">
  <div style="font-weight:bold;margin-bottom:3px;color:{navy_hdr};">OBSERVACIONES</div>
  <div style="font-size:7pt;text-align:justify;line-height:1.4;color:{navy};">{_h(obs)}</div>
</div>

<!-- ═══ FIRMAS: ELABORÓ / REVISÓ (2 × 2) ═══ -->
{_html_fo_eo_04_firmas_4(navy, navy_hdr, bd, elaboro_nombre, elaboro_cargo, elaboro2_nombre, elaboro2_cargo, reviso_nombre, reviso_cargo, reviso2_nombre, reviso2_cargo,
    elaboro_firma_data_uri=elaboro_firma_data_uri, elaboro2_firma_data_uri=elaboro2_firma_data_uri, reviso_firma_data_uri=reviso_firma_data_uri, reviso2_firma_data_uri=reviso2_firma_data_uri,
    elaboro_marca_fecha=elaboro_marca_fecha, elaboro_marca_hora=elaboro_marca_hora, elaboro2_marca_fecha=elaboro2_marca_fecha, elaboro2_marca_hora=elaboro2_marca_hora,
    reviso_marca_fecha=reviso_marca_fecha, reviso_marca_hora=reviso_marca_hora, reviso2_marca_fecha=reviso2_marca_fecha, reviso2_marca_hora=reviso2_marca_hora,
    elaboro_marca_usuario=elaboro_marca_usuario, elaboro2_marca_usuario=elaboro2_marca_usuario,
    reviso_marca_usuario=reviso_marca_usuario, reviso2_marca_usuario=reviso2_marca_usuario)}

<!-- ═══ DISTRIBUCIÓN ═══ -->
<div style="font-size:5.5pt;text-align:center;margin-top:10px;padding:4px;color:#334155;">
ORIGINAL: INTERVENTOR&#205;A &nbsp;|&nbsp; 1ra COPIA: CONTRATISTA &nbsp;|&nbsp; 2da COPIA: DEPENDENCIA RESPONSABLE DEL CONTRATO
</div>
<div style="font-size:5pt;text-align:center;margin-top:3px;color:#64748b;">
Vista previa ClaraCore &middot; sin datos de obra &middot; {CODIGO_FORMATO_IDU_FO_EO_04_V2}
</div>
</body></html>"""


def _fo_eo_04_img_src_for_pdf(http_url: str, cache: Dict[str, str]) -> Optional[str]:
    """
    src para xhtml2pdf: data-URI embebida si cabe; si falla o es enorme, URL http
    (el worker usa link_callback para descargarla al renderizar).
    """
    if not http_url or not str(http_url).strip():
        return None
    u = str(http_url).strip()
    if u.startswith("data:"):
        return u
    if u in cache:
        return cache[u] or u
    return u


def _fo_eo_04_prefetch_item_imgs_data_uri(
    items_n3: list,
    on_progress=None,
) -> List[Tuple[Optional[str], Optional[str]]]:
    """Data URI por ítem; cada URL única se descarga una sola vez (mismo foto_numero en muchos ítems).

    Los gráficos usan presupuesto de compresión alto (tabla de coordenadas legible);
    las fotos conservan el presupuesto histórico.
    """
    n = len(items_n3)
    if not n:
        return []
    # url → kind ('foto' | 'grafico'); si aparece en ambos, prioriza grafico.
    url_kind: Dict[str, str] = {}
    for item in items_n3:
        fu = (item.get("foto_url") or "").strip()
        gu = (item.get("grafico_url") or "").strip()
        if fu.startswith("http") and fu not in url_kind:
            url_kind[fu] = "foto"
        if gu.startswith("http"):
            url_kind[gu] = "grafico"
    url_to_uri: Dict[str, str] = {}
    if url_kind:
        n_u = len(url_kind)
        done_u = 0
        with ThreadPoolExecutor(max_workers=min(_FO_EO04_ITEM_IMG_WORKERS, n_u)) as pool:
            futs = {
                pool.submit(_url_a_data_url_pdf, u, kind=k): u
                for u, k in url_kind.items()
            }
            for fut in as_completed(futs):
                u = futs[fut]
                done_u += 1
                if on_progress:
                    on_progress({
                        "pct": 50 + int(4 * done_u / max(n_u, 1)),
                        "msg": f"Descargando fotos/gráficos ({done_u}/{n_u})…",
                    })
                try:
                    uri = fut.result(timeout=_FO_EO04_IMG_FETCH_TIMEOUT_SEC + 5)
                    if uri:
                        url_to_uri[u] = uri
                    else:
                        url_to_uri[u] = u
                except Exception as exc:
                    _log.warning("fo_eo_04 prefetch url=%s: %s", u[:80], exc)
                    url_to_uri[u] = u
        ok_embed = sum(1 for v in url_to_uri.values() if v.startswith("data:"))
        _log.info(
            "fo_eo_04 prefetch: %s urls, %s embebidas, %s http para %s ítems",
            len(url_kind),
            ok_embed,
            len(url_kind) - ok_embed,
            n,
        )
    out: List[Tuple[Optional[str], Optional[str]]] = []
    for item in items_n3:
        fu = (item.get("foto_url") or "").strip()
        gu = (item.get("grafico_url") or "").strip()
        out.append((
            _fo_eo_04_img_src_for_pdf(fu, url_to_uri) if fu else None,
            _fo_eo_04_img_src_for_pdf(gu, url_to_uri) if gu else None,
        ))
    return out


def _fo_eo_04_init_pdf_pool() -> None:
    """Crea el pool en el hilo de la petición HTTP (Windows no permite hijos desde hilos daemon).

    Hace un ping con timeout para detectar hosts donde el ProcessPool no arranca
    (p. ej. /dev/shm minúsculo en App Service): en ese caso marca el pool como roto
    y el render cae a modo secuencial en vez de quedarse colgado indefinidamente.
    """
    global _FO_EO04_PROCESS_POOL, _FO_EO04_POOL_BROKEN
    if _FO_EO04_POOL_BROKEN or _FO_EO04_PROCESS_POOL is not None:
        return
    with _FO_EO04_POOL_LOCK:
        if _FO_EO04_POOL_BROKEN or _FO_EO04_PROCESS_POOL is not None:
            return
        import multiprocessing
        from concurrent.futures import ProcessPoolExecutor

        workers = _fo_eo_04_pdf_page_workers()
        ctx = multiprocessing.get_context("spawn")
        pool = ProcessPoolExecutor(max_workers=workers, mp_context=ctx)
        try:
            from fo_eo_04_pdf_worker import ping as _pool_ping

            pool.submit(_pool_ping).result(timeout=_FO_EO04_POOL_PING_TIMEOUT_SEC)
        except Exception as exc:
            _FO_EO04_POOL_BROKEN = True
            _log.warning(
                "fo_eo_04 PDF pool no operativo (%s); se usará modo secuencial. "
                "Ajusta FO_EO04_PDF_PAGE_WORKERS o FO_EO04_PDF_USE_PROCESSES=0 si persiste.",
                exc,
            )
            try:
                pool.shutdown(wait=False, cancel_futures=True)
            except Exception:
                pass
            return
        _FO_EO04_PROCESS_POOL = pool
        _log.info("fo_eo_04 PDF pool: %s workers (ping OK)", workers)


def _fo_eo_04_pdf_from_pages(
    pages_html: List[str],
    on_progress=None,
) -> bytes:
    """
    Una memoria → un PDF pequeño → fusión. Procesos en lotes de 2 páginas (~meta 2 mem/s).
    Actas grandes: evita single-pass monolítico (cuello de botella >20 min).
    """
    n = len(pages_html)
    if n == 0:
        return _to_pdf("<!DOCTYPE html><html><head><meta charset=\"UTF-8\"/></head><body></body></html>")
    if n == 1:
        if on_progress:
            on_progress({"pct": 88, "msg": "Renderizando PDF…", "current_item": 1, "total_items": 1})
        return _to_pdf(pages_html[0])

    # Compacto solo bajo umbral de volumen; por encima → ProcessPool por lotes.
    if _fo_eo_04_pdf_single_pass_preferred(n):
        if on_progress:
            on_progress({"pct": 78, "msg": f"Renderizando PDF único ({n} páginas, modo compacto)…", "total_items": n})
        t_sp = time.time()
        combined = _combine_html_pages(pages_html)
        pdf = _to_pdf(combined)
        if on_progress:
            on_progress({"pct": 98, "msg": f"PDF listo ({len(pdf) // 1024} KB)", "total_items": n})
        _log.info(
            "fo_eo_04 PDF single-pass: %s páginas, %s KB, %.1fs",
            n,
            len(pdf) // 1024,
            time.time() - t_sp,
        )
        return pdf

    _log.info(
        "fo_eo_04 PDF batch: %s páginas (single-pass max=%s)",
        n,
        _fo_eo_04_pdf_single_pass_max_pages(),
    )
    if on_progress:
        on_progress({
            "pct": 76,
            "msg": f"Renderizando PDF en paralelo ({n} páginas)…",
            "current_item": 0,
            "total_items": n,
        })

    t0 = time.time()
    done_pages = 0

    def _report(done: int) -> None:
        if not on_progress:
            return
        elapsed = max(0.001, time.time() - t0)
        rate = done / elapsed
        on_progress({
            "pct": 76 + int(22 * done / n),
            "msg": f"Renderizando PDF… ({done}/{n} páginas · ~{rate:.1f} mem/s)",
            "current_item": done,
            "total_items": n,
        })

    use_processes = (
        _fo_eo_04_pdf_use_processes()
        and n >= _FO_EO04_PDF_PARALLEL_MIN_PAGES
        and _FO_EO04_PROCESS_POOL is not None
    )
    # Actas muy grandes: más páginas por tarea → menos IPC.
    per_task = max(1, _FO_EO04_PDF_PAGES_PER_TASK)
    if n >= 80:
        per_task = max(per_task, 4)
    if n >= 200:
        per_task = max(per_task, 6)
    page_pdfs: List[Optional[bytes]] = [None] * n

    if use_processes:
        from fo_eo_04_pdf_worker import render_html_batch

        pool = _FO_EO04_PROCESS_POOL
        batches: List[Tuple[int, List[str]]] = []
        for start in range(0, n, per_task):
            batches.append((start, pages_html[start : start + per_task]))
        futs = {pool.submit(render_html_batch, batch_html): start for start, batch_html in batches}
        for fut in as_completed(futs):
            start = futs[fut]
            batch_html = pages_html[start : start + per_task]
            try:
                chunk_pdfs = fut.result(timeout=_FO_EO04_PDF_TASK_TIMEOUT_SEC)
            except Exception as exc:
                _log.warning(
                    "fo_eo_04 lote PDF start=%s timeout/err (%s); secuencial",
                    start,
                    exc,
                )
                chunk_pdfs = [_to_pdf(h) for h in batch_html]
            for j, pdf in enumerate(chunk_pdfs):
                if start + j < n:
                    page_pdfs[start + j] = pdf
            done_pages = sum(1 for p in page_pdfs if p is not None)
            _report(done_pages)
    else:
        _log.info("fo_eo_04 PDF secuencial (sin ProcessPool): %s páginas", n)
        for i, h in enumerate(pages_html):
            if on_progress:
                on_progress({
                    "pct": 76 + int(22 * (i + 1) / max(n, 1)),
                    "msg": f"Renderizando PDF página {i + 1}/{n}…",
                    "current_item": i + 1,
                    "total_items": n,
                })
            page_pdfs[i] = _to_pdf_unlocked(h)
            _report(i + 1)

    parts = [p for p in page_pdfs if p]
    if not parts:
        raise ValueError("No se generó ninguna página PDF")
    merged = _merge_pdf_bytes_tree(parts)
    elapsed = time.time() - t0
    _log.info(
        "fo_eo_04 PDF listo: %s páginas en %.1fs (%.2f mem/s) procesos=%s per_task=%s",
        n,
        elapsed,
        n / max(0.001, elapsed),
        use_processes,
        per_task,
    )
    return merged


def _build_fo_eo_04_html(
    contrato_id: int,
    formato_codigo: str,
    subsistema: str,
    acta_id: Optional[int],
    supervisor: str,
    current_user: Optional[dict] = None,
    *,
    preview_ui: bool = False,
    on_progress=None,
    standalone: bool = False,
    mostrar_rotar: bool = True,
    claves_items: Optional[list] = None,
) -> tuple:
    """
    Arma el HTML del FO-IDU-EO-04-V2 (todas las páginas del acta).
    preview_ui=True: URLs directas (solo vista previa en pantalla).
    standalone=True: devuelve un documento HTML completo (para iframe), no un fragmento.
    mostrar_rotar=False: omite los botones «Girar» (no funcionan fuera de React/iframe).
    Devuelve (html_combinado, fname, contrato_numero, lista_html_por_página).
    """

    def _prog(
        pct: int,
        msg: str,
        current_item: Optional[int] = None,
        total_items: Optional[int] = None,
        **extra,
    ):
        if on_progress:
            payload = {
                "pct": pct,
                "msg": msg,
                "current_item": current_item,
                "total_items": total_items,
            }
            payload.update(extra)
            on_progress(payload)

    def _fmt_fecha(f: object) -> str:
        if not f:
            return ""
        try:
            from datetime import date as _date
            d = _date.fromisoformat(str(f)[:10])
            return f"{d.day:02d}/{d.month:02d}/{d.year}"
        except Exception:
            return str(f)[:10]

    acta_id_norm = _resolver_acta_id_en_contrato(contrato_id, acta_id)

    _prog(5, "Leyendo datos del contrato…")
    logo_entidad: Optional[str] = None
    logo_contratista: Optional[str] = None
    logo_interventoria: Optional[str] = None
    entidad: str = "IDU"
    num_contrato: str = ""
    año_contrato: str = ""
    objeto_contrato: str = ""
    contratista_nombre: str = ""
    interventoria_nombre: str = ""
    contrato_numero_raw: str = ""
    try:
        contrato_row = _row(
            "contratos",
            "logo_entidad, logo_contratista, logo_interventoria, entidad, entidad_otra, "
            "numero, objeto, contratista, interventoria",
            id=contrato_id,
        )
        if contrato_row:
            logo_entidad = contrato_row.get("logo_entidad") or None
            logo_contratista = contrato_row.get("logo_contratista") or None
            logo_interventoria = contrato_row.get("logo_interventoria") or None
            ent = (contrato_row.get("entidad") or "").strip().upper()
            if ent == "OTRA":
                ent = (contrato_row.get("entidad_otra") or "OTRA").strip().upper()
            entidad = ent or "IDU"
            num_contrato, año_contrato = _parse_numero_contrato(contrato_row.get("numero") or "")
            objeto_contrato = (contrato_row.get("objeto") or "").strip()
            contratista_nombre = (contrato_row.get("contratista") or "").strip()
            interventoria_nombre = (contrato_row.get("interventoria") or "").strip()
            contrato_numero_raw = (contrato_row.get("numero") or "").strip()
    except Exception:
        pass

    def _fo_logo_html(url: Optional[str], *, es_entidad: bool = False, placeholder: str = "Logo") -> str:
        def _build(u: Optional[str]) -> str:
            if es_entidad:
                return _html_logo_entidad(u)
            return _html_logo_memoria_caja(u, placeholder=placeholder)

        if not url:
            return _build(None)
        try:
            logo_du = _url_a_data_url_pdf(url, for_logo=True)
            return _build(logo_du or url)
        except Exception as exc:
            _log.warning("fo_eo_04 logo (%s): %s", placeholder, exc)
            return _build(url)

    logo_entidad_html = _fo_logo_html(logo_entidad, es_entidad=True, placeholder="Logo entidad")
    logo_contratista_html = _fo_logo_html(
        logo_contratista, placeholder="Logo\ncontratista"
    )
    logo_interventoria_html = _fo_logo_html(
        logo_interventoria, placeholder="Logo\ninterventoría"
    )

    _prog(15, "Consultando datos del acta…")
    num_acta: str = ""
    fecha_desde: str = ""
    fecha_hasta: str = ""
    if acta_id_norm:
        try:
            acta_row = _row("actas", "id, numero_rpo, consecutivo, fecha_inicio, fecha_fin", id=acta_id_norm)
            if acta_row:
                num_acta = str(acta_row.get("numero_rpo") or acta_row.get("consecutivo") or "")
                fecha_desde = _fmt_fecha(acta_row.get("fecha_inicio"))
                fecha_hasta = _fmt_fecha(acta_row.get("fecha_fin"))
        except Exception:
            pass

    _prog(22, "Consultando configuración de firmas…")
    subsistema_norm = subsistema.strip().lower()
    if subsistema_norm not in ("vial", "transporte"):
        subsistema_norm = "vial"

    firma_cfg: Dict[str, Any] = {}
    try:
        firma_cfg = _get_firma_cfg_para_documento(
            contrato_id,
            formato_codigo,
            contexto_tipo="acta_rpo" if acta_id_norm else None,
            contexto_id=acta_id_norm if acta_id_norm else None,
        )
    except Exception:
        pass

    _base_kwargs = dict(
        logo_entidad=logo_entidad,
        logo_entidad_html=logo_entidad_html,
        logo_contratista=logo_contratista,
        logo_contratista_html=logo_contratista_html,
        logo_interventoria=logo_interventoria,
        logo_interventoria_html=logo_interventoria_html,
        entidad=entidad,
        subsistema=subsistema_norm,
        num_contrato=num_contrato,
        año_contrato=año_contrato,
        objeto_contrato=objeto_contrato,
        num_acta=num_acta,
        fecha_desde=fecha_desde,
        fecha_hasta=fecha_hasta,
        contratista=contratista_nombre,
        interventoria=interventoria_nombre,
        supervisor=supervisor.strip(),
        elaboro_nombre=str(firma_cfg.get("elaboro_nombre") or "").strip(),
        elaboro_cargo=str(firma_cfg.get("elaboro_cargo") or "").strip(),
        elaboro2_nombre=str(firma_cfg.get("elaboro2_nombre") or "").strip(),
        elaboro2_cargo=str(firma_cfg.get("elaboro2_cargo") or "").strip(),
        reviso_nombre=str(firma_cfg.get("reviso_nombre") or "").strip(),
        reviso_cargo=str(firma_cfg.get("reviso_cargo") or "").strip(),
        reviso2_nombre=str(firma_cfg.get("reviso2_nombre") or "").strip(),
        reviso2_cargo=str(firma_cfg.get("reviso2_cargo") or "").strip(),
    )
    e_uri, e2_uri, r_uri, r2_uri = _fo_eo_04_firmas_data_uris(
        contrato_id, formato_codigo, acta_id_norm, firma_cfg, current_user
    )
    (em_u, em_f, em_h), (e2m_u, e2m_f, e2m_h), (rm_u, rm_f, rm_h), (r2m_u, r2m_f, r2m_h) = _fo_eo_04_firmas_marcas_registro(
        contrato_id, formato_codigo, acta_id_norm
    )
    _base_kwargs.update(
        elaboro_firma_data_uri=e_uri,
        elaboro2_firma_data_uri=e2_uri,
        reviso_firma_data_uri=r_uri,
        reviso2_firma_data_uri=r2_uri,
        elaboro_marca_usuario=em_u,
        elaboro_marca_fecha=em_f,
        elaboro_marca_hora=em_h,
        elaboro2_marca_usuario=e2m_u,
        elaboro2_marca_fecha=e2m_f,
        elaboro2_marca_hora=e2m_h,
        reviso_marca_usuario=rm_u,
        reviso_marca_fecha=rm_f,
        reviso_marca_hora=rm_h,
        reviso2_marca_usuario=r2m_u,
        reviso2_marca_fecha=r2m_f,
        reviso2_marca_hora=r2m_h,
    )

    _prog(30, "Obteniendo ítems (aprobados en nivel máximo del contrato)…")
    items_n3 = _fetch_items_n3_acta(acta_id_norm, contrato_id) if acta_id_norm else []
    if acta_id_norm and not items_n3:
        campo_mx, niveles_act = matriz_params_contrato(_sb, int(contrato_id))
        raise ValueError(
            f"No hay líneas aprobadas en {campo_mx} (niveles activos {niveles_act}) "
            f"para el acta {acta_id_norm}."
        )
    if claves_items is not None:
        items_n3 = _fo_eo_04_filtrar_items_seleccion(items_n3, claves_items)
        if acta_id_norm and not items_n3:
            raise ValueError("Ninguno de los ítems seleccionados tiene formato para este acta.")
    n_items = len(items_n3)

    if items_n3:
        _prog(
            48,
            f"Calculando totales de actas anteriores ({n_items} ítem{'s' if n_items != 1 else ''})…",
            total_items=n_items,
        )
        totales_batch, fo_totales_meta = (
            _fetch_totales_batch(contrato_id, acta_id_norm, items_n3)
            if acta_id_norm
            else ({}, {})
        )
        _prog(
            49,
            f"Totales actas anteriores: {fo_totales_meta.get('items_con_acumulado', 0)} ítem(s) con acumulado",
            total_items=n_items,
            fo_totales_meta=fo_totales_meta,
        )
        if not preview_ui:
            _prog(
                50,
                f"Descargando fotos y gráficos ({n_items} ítem{'s' if n_items != 1 else ''})…",
                total_items=n_items,
            )
            img_pairs = _fo_eo_04_prefetch_item_imgs_data_uri(
                items_n3,
                on_progress=lambda d: _prog(
                    d.get("pct", 52),
                    d.get("msg", "Descargando imágenes…"),
                    total_items=n_items,
                )
                if on_progress
                else None,
            )
        else:
            img_pairs = None

        pages = []
        for i, item in enumerate(items_n3):
            item_num = (item.get("item_numero") or "").strip()
            item_cap = (item.get("capitulo") or "").strip()
            desc_corta = (item.get("item_descripcion") or item_num or "")[:40]
            if on_progress:
                pct_page = 55 + int(20 * (i + 1) / max(n_items, 1))
                _prog(pct_page, f"Página {i + 1}/{n_items}: {desc_corta}", current_item=i + 1, total_items=n_items)
            k_item = _fo_eo_04_norm_item_key(item_num, item_cap)
            if not acta_id_norm:
                t_anteriores = None
            elif fo_totales_meta.get("totales_fetch_failed"):
                t_anteriores = None
            elif k_item in totales_batch:
                t_anteriores = float(totales_batch[k_item])
            else:
                t_anteriores = 0.0
            if preview_ui:
                foto_src = (item.get("foto_url") or "").strip() or None
                graf_src = (item.get("grafico_url") or "").strip() or None
            else:
                foto_src, graf_src = img_pairs[i]
            pages.append(
                _html_idu_fo_eo_04_v2_plantilla_vacia(
                    **_base_kwargs,
                    item_numero=item_num,
                    item_unidad=item.get("unidad") or "",
                    item_especificacion=item.get("especificacion_tecnica") or "",
                    item_capitulo=item_cap,
                    item_descripcion=item.get("item_descripcion") or "",
                    semanas_item=item.get("semanas") or [],
                    total_actas_anteriores=t_anteriores,
                    foto_url=foto_src,
                    foto_numero=item.get("foto_numero"),
                    grafico_url=graf_src,
                    grafico_numero=item.get("grafico_numero"),
                    preview_ui=preview_ui,
                    mostrar_rotar=mostrar_rotar,
                )
            )
        _prog(76, f"Documento listo ({n_items} página{'s' if n_items != 1 else ''})…", total_items=n_items)
        html = _combine_html_pages(pages)
        pages_out = pages
    else:
        _prog(76, "Generando plantilla vacía…")
        pages_out = [_html_idu_fo_eo_04_v2_plantilla_vacia(**_base_kwargs, preview_ui=preview_ui, mostrar_rotar=mostrar_rotar)]
        html = pages_out[0]

    if preview_ui:
        if standalone:
            # Documento HTML completo (con estilos del preview) para mostrar en un iframe.
            html = _fo_eo_04_wrap_preview_html(html)
        else:
            html = _fo_eo_04_wrap_preview_html(_fo_eo_04_html_embed_fragment(html))

    suffix = f"_acta{num_acta}" if num_acta else ""
    fname = _safe_filename_part(f"{formato_codigo}{suffix}.pdf")
    return html, fname, contrato_numero_raw, pages_out


def _build_fo_eo_04_pdf_bytes(
    contrato_id: int,
    formato_codigo: str,
    subsistema: str,
    acta_id: Optional[int],
    supervisor: str,
    current_user: Optional[dict] = None,
) -> tuple:
    """Genera los bytes del PDF FO-IDU-EO-04-V2. Devuelve (pdf_bytes, fname, contrato_numero)."""
    cu = current_user if isinstance(current_user, dict) else dict(current_user or {})
    _html, fname, contrato_numero_raw, pages = _build_fo_eo_04_html(
        contrato_id,
        formato_codigo,
        subsistema,
        acta_id,
        supervisor,
        current_user=cu,
        preview_ui=False,
    )
    pdf_bytes = _fo_eo_04_pdf_from_pages(pages)
    return pdf_bytes, fname, contrato_numero_raw


# ── Sistema de jobs en background para generación progresiva de PDF ──────────

import uuid as _uuid_mod
import threading as _threading_mod
import time as _time_mod
import tempfile as _tempfile_mod
import secrets as _secrets_mod
import shutil as _shutil_mod

_pdf_jobs: dict = {}
_pdf_jobs_lock = _threading_mod.Lock()
_PDF_JOBS_ROOT = _os.environ.get(
    "FO_EO04_PDF_JOBS_DIR",
    _os.path.join(_tempfile_mod.gettempdir(), "claracore_pdf_jobs"),
)
_PDF_JOB_DISK_TTL_SEC = 1800
_PDF_JOB_DL_TOKEN_TTL_SEC = 900


def _pdf_job_disk_dir(job_id: str) -> str:
    root = _PDF_JOBS_ROOT
    _os.makedirs(root, exist_ok=True)
    d = _os.path.join(root, str(job_id))
    _os.makedirs(d, exist_ok=True)
    return d


def _pdf_job_disk_meta_path(job_id: str) -> str:
    return _os.path.join(_pdf_job_disk_dir(job_id), "meta.json")


def _pdf_job_disk_pdf_path(job_id: str) -> str:
    return _os.path.join(_pdf_job_disk_dir(job_id), "memoria.pdf")


def _pdf_job_disk_save(job_id: str, patch: dict) -> None:
    """Persiste estado en disco para que cualquier worker Gunicorn vea el job."""
    try:
        path = _pdf_job_disk_meta_path(job_id)
        cur: dict = {}
        if _os.path.isfile(path):
            with open(path, encoding="utf-8") as f:
                cur = json.load(f)
        cur.update(patch)
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(cur, f)
        _os.replace(tmp, path)
    except Exception as exc:
        _log.warning("pdf_job disk save %s: %s", job_id[:8], exc)


def _pdf_job_disk_load(job_id: str) -> Optional[dict]:
    try:
        path = _pdf_job_disk_meta_path(job_id)
        if not _os.path.isfile(path):
            return None
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else None
    except Exception as exc:
        _log.warning("pdf_job disk load %s: %s", job_id[:8], exc)
        return None


def _pdf_job_resolve(job_id: str) -> Optional[dict]:
    with _pdf_jobs_lock:
        mem = dict(_pdf_jobs.get(job_id) or {})
    disk = _pdf_job_disk_load(job_id) or {}
    if not mem and not disk:
        return None
    merged = {**disk, **mem}
    pdf_disk = _pdf_job_disk_pdf_path(job_id)
    if _os.path.isfile(pdf_disk):
        merged["pdf_path"] = pdf_disk
    return merged


def _pdf_job_issue_download_token(job_id: str) -> str:
    tok = _secrets_mod.token_urlsafe(24)
    exp = _time_mod.time() + _PDF_JOB_DL_TOKEN_TTL_SEC
    _pdf_job_disk_save(job_id, {"download_token": tok, "download_token_exp": exp})
    with _pdf_jobs_lock:
        if job_id in _pdf_jobs:
            _pdf_jobs[job_id]["download_token"] = tok
            _pdf_jobs[job_id]["download_token_exp"] = exp
    return tok


def _pdf_job_validate_download_token(contrato_id: int, job_id: str, token: str) -> dict:
    job = _pdf_job_resolve(job_id)
    if not job or int(job.get("contrato_id") or 0) != int(contrato_id):
        raise HTTPException(status_code=404, detail="Job no encontrado")
    if job.get("status") != "listo":
        raise HTTPException(status_code=409, detail="PDF aún no está listo")
    exp = job.get("download_token_exp")
    try:
        exp_f = float(exp)
    except (TypeError, ValueError):
        exp_f = 0.0
    if not token or token != str(job.get("download_token") or ""):
        raise HTTPException(status_code=403, detail="Token de descarga inválido")
    if _time_mod.time() > exp_f:
        raise HTTPException(status_code=410, detail="Enlace de descarga expirado; genere de nuevo.")
    return job


def _pdf_job_unlink_path(path: Optional[str]) -> None:
    if not path:
        return
    try:
        _os.unlink(path)
    except OSError:
        pass


def _pdf_job_remove_dir(job_id: str) -> None:
    try:
        _shutil_mod.rmtree(_pdf_job_disk_dir(job_id), ignore_errors=True)
    except Exception:
        pass


def _pdf_job_store_pdf(job_id: str, pdf_bytes: bytes) -> str:
    """Guarda en carpeta del job (compartida entre workers en el mismo servidor)."""
    path = _pdf_job_disk_pdf_path(job_id)
    tmp = path + ".part"
    with open(tmp, "wb") as f:
        f.write(pdf_bytes)
    _os.replace(tmp, path)
    return path


def _pdf_job_read_bytes(job: dict) -> bytes:
    path = job.get("pdf_path")
    if path and _os.path.isfile(path):
        with open(path, "rb") as f:
            return f.read()
    raw = job.get("bytes")
    if raw:
        return raw
    raise HTTPException(status_code=410, detail="PDF del job ya no está disponible; vuelva a generar.")


def _pdf_jobs_cleanup():
    """Elimina jobs en memoria y carpetas en disco con más de 30 minutos."""
    ahora = _time_mod.time()
    with _pdf_jobs_lock:
        caducados: List[str] = []
        for k, v in list(_pdf_jobs.items()):
            ca = v.get("created_at", 0)
            try:
                ca_f = float(ca)
            except (TypeError, ValueError):
                caducados.append(k)
                continue
            if ahora - ca_f > _PDF_JOB_DISK_TTL_SEC:
                caducados.append(k)
        for k in caducados:
            _pdf_jobs.pop(k, None)
    try:
        if _os.path.isdir(_PDF_JOBS_ROOT):
            for name in _os.listdir(_PDF_JOBS_ROOT):
                d = _os.path.join(_PDF_JOBS_ROOT, name)
                if not _os.path.isdir(d):
                    continue
                meta_p = _os.path.join(d, "meta.json")
                ca_f = ahora
                if _os.path.isfile(meta_p):
                    try:
                        with open(meta_p, encoding="utf-8") as f:
                            meta = json.load(f)
                        ca_f = float(meta.get("created_at") or 0)
                    except Exception:
                        ca_f = 0.0
                if ahora - ca_f > _PDF_JOB_DISK_TTL_SEC:
                    _pdf_job_remove_dir(name)
    except Exception as exc:
        _log.warning("pdf_jobs_cleanup disk: %s", exc)


def _build_fo_eo_04_pdf_bytes_prog(
    contrato_id: int,
    formato_codigo: str,
    subsistema: str,
    acta_id: Optional[int],
    supervisor: str,
    on_progress=None,
    current_user: Optional[dict] = None,
    claves_items: Optional[list] = None,
) -> tuple:
    """Igual que _build_fo_eo_04_pdf_bytes con reporte de progreso."""
    cu = current_user if isinstance(current_user, dict) else dict(current_user or {})
    t0 = time.time()
    _html, fname, contrato_numero_raw, pages = _build_fo_eo_04_html(
        contrato_id,
        formato_codigo,
        subsistema,
        acta_id,
        supervisor,
        current_user=cu,
        preview_ui=False,
        on_progress=on_progress,
        claves_items=claves_items,
    )
    t_html = time.time()
    _log.info(
        "fo_eo_04 job HTML listo: %s páginas en %.1fs",
        len(pages or []),
        t_html - t0,
    )
    pdf_bytes = _fo_eo_04_pdf_from_pages(pages, on_progress=on_progress)
    _log.info(
        "fo_eo_04 job PDF listo: %s KB en %.1fs (html=%.1fs render=%.1fs)",
        len(pdf_bytes) // 1024,
        time.time() - t0,
        t_html - t0,
        time.time() - t_html,
    )
    if on_progress:
        on_progress({"pct": 100, "msg": "¡Listo!"})
    return pdf_bytes, fname, contrato_numero_raw


@router.post("/{contrato_id}/ccd/pdf-job/iniciar")
async def ccd_pdf_job_iniciar(
    contrato_id: int,
    formato_codigo: str,
    request: Request,
    subsistema: str = "vial",
    acta_id: Optional[int] = None,
    supervisor: str = "",
    current_user=Depends(_get_user),
):
    """Inicia la generación del PDF en background. Devuelve {job_id} para hacer polling."""
    _perm_informes_ccd(current_user, "ver")
    if formato_codigo not in FORMATOS_CCD:
        raise HTTPException(status_code=404, detail="Código de formato CCD desconocido")
    meta = FORMATOS_CCD[formato_codigo]
    if meta.get("plantilla_html") != "idu_memoria_fo_eo_04_v2":
        raise HTTPException(status_code=404, detail="Job de PDF no disponible para este formato")
    if acta_id is not None and _resolver_acta_id_en_contrato(contrato_id, acta_id) is None:
        raise HTTPException(status_code=404, detail="Acta no encontrada en este contrato")
    claves_items = None
    if "application/json" in (request.headers.get("content-type") or "").lower():
        try:
            raw_body = await request.json()
        except Exception:
            raw_body = None
        claves_items = _fo_eo_04_claves_desde_body(raw_body)

    if _fo_eo_04_pdf_use_processes():
        try:
            _fo_eo_04_init_pdf_pool()
        except Exception as pool_exc:
            _log.warning("fo_eo_04 pool al iniciar job (se usará modo secuencial): %s", pool_exc)
    else:
        _log.info("fo_eo_04 PDF job: modo secuencial (Azure o FO_EO04_PDF_USE_PROCESSES=0)")
    _pdf_jobs_cleanup()
    job_id = str(_uuid_mod.uuid4())
    created_at = _time_mod.time()
    job_base = {
        "status": "pendiente",
        "pct": 0,
        "msg": "Iniciando…",
        "current_item": None,
        "total_items": None,
        "bytes": None,
        "fname": None,
        "error": None,
        "contrato_id": contrato_id,
        "created_at": created_at,
    }
    with _pdf_jobs_lock:
        _pdf_jobs[job_id] = dict(job_base)
    _pdf_job_disk_save(job_id, job_base)

    cu_pdf = current_user if isinstance(current_user, dict) else dict(current_user)

    def _run():
        if _fo_eo_04_pdf_use_processes():
            try:
                _fo_eo_04_init_pdf_pool()
            except Exception as pool_exc:
                _log.warning("fo_eo_04 pool en worker: %s", pool_exc)

        def on_progress(d: dict):
            patch = {
                "status": "progresando",
                "pct": d.get("pct", 0),
                "msg": d.get("msg", ""),
                "current_item": d.get("current_item"),
                "total_items": d.get("total_items"),
            }
            if d.get("fo_totales_meta"):
                patch["fo_totales_meta"] = d["fo_totales_meta"]
            with _pdf_jobs_lock:
                if job_id in _pdf_jobs:
                    _pdf_jobs[job_id].update(patch)
            _pdf_job_disk_save(job_id, patch)

        try:
            pdf_bytes, fname, contrato_numero = _build_fo_eo_04_pdf_bytes_prog(
                contrato_id, formato_codigo, subsistema, acta_id, supervisor,
                on_progress=on_progress,
                current_user=cu_pdf,
                claves_items=claves_items,
            )
            pdf_path = _pdf_job_store_pdf(job_id, pdf_bytes)
            dl_tok = _pdf_job_issue_download_token(job_id)
            job_snap = _pdf_job_resolve(job_id) or {}
            done_patch = {
                "status": "listo",
                "pct": 100,
                "msg": "¡Listo!",
                "bytes": None,
                "pdf_path": pdf_path,
                "fname": fname,
                "contrato_numero": contrato_numero,
                "formato_codigo": formato_codigo,
                "acta_id": acta_id,
                "download_token": dl_tok,
                "fo_totales_meta": job_snap.get("fo_totales_meta"),
            }
            with _pdf_jobs_lock:
                if job_id in _pdf_jobs:
                    _pdf_jobs[job_id].update(done_patch)
            _pdf_job_disk_save(job_id, done_patch)
            _log.info(
                "ccd_pdf_job listo job_id=%s bytes=%s",
                job_id[:8],
                len(pdf_bytes),
            )
        except Exception as exc:
            _log.exception("ccd_pdf_job error job_id=%s", job_id)
            err_patch = {"status": "error", "error": str(exc)[:2000]}
            with _pdf_jobs_lock:
                if job_id in _pdf_jobs:
                    _pdf_jobs[job_id].update(err_patch)
            _pdf_job_disk_save(job_id, err_patch)

    t = _threading_mod.Thread(target=_run, daemon=False, name=f"pdf-job-{job_id[:8]}")
    t.start()
    return {"job_id": job_id}


@router.get("/{contrato_id}/ccd/pdf-job/{job_id}/estado")
def ccd_pdf_job_estado(
    contrato_id: int,
    job_id: str,
    current_user=Depends(_get_user),
):
    """Retorna el estado actual del job (para polling desde el frontend)."""
    _perm_informes_ccd(current_user, "ver")
    job = _pdf_job_resolve(job_id)
    if not job or job.get("contrato_id") != contrato_id:
        raise HTTPException(
            status_code=404,
            detail=(
                "Job no encontrado o expirado (TTL ~30 min). "
                "Detenga el polling e inicie de nuevo la generación."
            ),
        )
    out = {
        "status": job.get("status"),
        "pct": job.get("pct", 0),
        "msg": job.get("msg", ""),
        "current_item": job.get("current_item"),
        "total_items": job.get("total_items"),
        "error": job.get("error"),
    }
    if job.get("fo_totales_meta"):
        out["fo_totales_meta"] = job.get("fo_totales_meta")
    if job.get("status") == "listo" and job.get("download_token"):
        out["download_token"] = job.get("download_token")
        pdf_p = job.get("pdf_path") or _pdf_job_disk_pdf_path(job_id)
        try:
            if pdf_p and _os.path.isfile(pdf_p):
                out["pdf_size_bytes"] = _os.path.getsize(pdf_p)
        except OSError:
            pass
    return out


def _ccd_pdf_job_file_response(job: dict):
    path = job.get("pdf_path") or ""
    fname = job.get("fname") or "memoria.pdf"
    if path and _os.path.isfile(path):
        from fastapi.responses import FileResponse

        return FileResponse(
            path,
            media_type="application/pdf",
            filename=fname,
            headers={
                "Content-Disposition": f'inline; filename="{fname}"',
                "Cache-Control": "private, max-age=300",
            },
        )
    if job.get("bytes"):
        return Response(
            content=job["bytes"],
            media_type="application/pdf",
            headers={"Content-Disposition": f'inline; filename="{fname}"'},
        )
    raise HTTPException(status_code=410, detail="PDF no disponible; genere de nuevo.")


@router.get("/{contrato_id}/ccd/pdf-job/{job_id}/pdf")
def ccd_pdf_job_resultado(
    contrato_id: int,
    job_id: str,
    token: Optional[str] = Query(None, description="Token de descarga (iframe sin Authorization)"),
    current_user=Depends(_get_user_optional),
):
    """PDF del job: FileResponse en streaming. ?token= (visor) o JWT Bearer."""
    dl_tok = (token or "").strip()
    if dl_tok:
        job = _pdf_job_validate_download_token(contrato_id, job_id, dl_tok)
    elif current_user:
        _perm_informes_ccd(current_user, "ver")
        job = _pdf_job_resolve(job_id)
        if not job or job.get("contrato_id") != contrato_id:
            raise HTTPException(status_code=404, detail="Job no encontrado")
        if job.get("status") != "listo":
            raise HTTPException(status_code=409, detail="PDF aún no está listo")
    else:
        raise HTTPException(
            status_code=401,
            detail="Indique ?token= de descarga (estado del job) o Authorization: Bearer.",
        )
    return _ccd_pdf_job_file_response(job)


@router.get("/{contrato_id}/ccd/pdf-job/{job_id}/con-sello-firma")
def ccd_pdf_job_con_sello_firma(
    contrato_id: int,
    job_id: str,
    current_user=Depends(_get_user),
):
    """Anexa sello al PDF ya generado por el job (sin volver a armar las memorias)."""
    _perm_informes_ccd(current_user, "ver")
    job = _pdf_job_resolve(job_id) or {}
    if not job or job.get("contrato_id") != contrato_id:
        raise HTTPException(status_code=404, detail="Job no encontrado")
    if job.get("status") != "listo":
        raise HTTPException(
            status_code=409,
            detail="Primero genere el PDF del acta; luego podrá descargar la versión con sello.",
        )
    fmt = str(job.get("formato_codigo") or "FO-IDU-EO-04-V2")
    acta_ref = job.get("acta_id")
    titulo = f"Memoria de cálculo {fmt}" + (f" — Acta {acta_ref}" if acta_ref else "")
    return _attachment_pdf_con_pagina_sello_usuario(
        _pdf_job_read_bytes(job),
        current_user,
        titulo_doc=titulo,
        formato_ccd=fmt,
        contrato_numero=str(job.get("contrato_numero") or ""),
        nombre_archivo_pdf=str(job.get("fname") or "memoria.pdf"),
    )


@router.get("/{contrato_id}/ccd/fo-eo-04/items-seleccion")
def ccd_fo_eo_04_items_seleccion(
    contrato_id: int,
    acta_id: int = Query(..., description="Id del acta RPO"),
    subsistema: str = Query("vial"),
    current_user=Depends(_get_user),
):
    """Ítems cuyo formato entraría con el acta y el subsistema elegidos.

    Descripción y unidad salen del listado (la misma ficha que usa el formato).
    Cantidad es el total ejecutado del presente acta, el que imprime el formato.
    El subsistema no cambia el universo: solo el encabezado del formato.
    """
    _perm_informes_ccd_lectura(current_user, contrato_id=contrato_id)
    acta_norm = _resolver_acta_id_en_contrato(contrato_id, acta_id)
    if not acta_norm:
        raise HTTPException(404, "Acta no encontrada en este contrato")
    items = _fetch_items_n3_acta(int(acta_norm), int(contrato_id))
    filas = _fo_eo_04_filas_seleccion(items)
    sub = (subsistema or "vial").strip().lower()
    if sub not in ("vial", "transporte"):
        sub = "vial"
    return {"items": filas, "total": len(filas), "subsistema": sub}


def _respuesta_preview_fo_eo_04(
    contrato_id: int,
    *,
    subsistema: str,
    acta_id: Optional[int],
    supervisor: str,
    formato_codigo: str,
    standalone: bool,
    current_user,
    claves_items: Optional[list] = None,
):
    _perm_informes_ccd(current_user, "ver")
    if formato_codigo not in FORMATOS_CCD:
        raise HTTPException(status_code=404, detail="Código de formato CCD desconocido")
    meta = FORMATOS_CCD[formato_codigo]
    if meta.get("plantilla_html") != "idu_memoria_fo_eo_04_v2":
        raise HTTPException(status_code=404, detail="Vista previa HTML no disponible para este formato")
    if acta_id is not None and _resolver_acta_id_en_contrato(contrato_id, acta_id) is None:
        raise HTTPException(status_code=404, detail="Acta no encontrada en este contrato")
    cu = current_user if isinstance(current_user, dict) else dict(current_user)
    acta_norm = _resolver_acta_id_en_contrato(contrato_id, acta_id) if acta_id is not None else None
    try:
        html, _, _, pages = _build_fo_eo_04_html(
            contrato_id,
            formato_codigo,
            subsistema,
            acta_id,
            supervisor,
            current_user=cu,
            preview_ui=True,
            standalone=standalone,
            mostrar_rotar=not standalone,
            claves_items=claves_items,
        )
    except ValueError as ex:
        raise HTTPException(status_code=404, detail=str(ex)) from ex
    n_items = len(pages or []) if acta_norm else 0
    content = html if standalone else _fo_eo_04_html_embed_fragment(html)
    return HTMLResponse(
        content=content,
        media_type="text/html; charset=utf-8",
        headers={
            "X-CC-Fo-Eo-04-Items": str(n_items),
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": 'inline; filename="FO-IDU-EO-04-V2-preview.html"',
        },
    )


@router.get("/{contrato_id}/ccd/fo-eo-04/preview-html")
def ccd_fo_eo_04_preview_html(
    contrato_id: int,
    subsistema: str = "vial",
    acta_id: Optional[int] = None,
    supervisor: str = "",
    formato_codigo: str = "FO-IDU-EO-04-V2",
    standalone: bool = False,
    current_user=Depends(_get_user),
):
    """Vista previa HTML del acta (todas las páginas), renderizada por el navegador.

    Es el camino rápido del botón «lupa»: NO usa xhtml2pdf (sin bloqueo de CPU en el
    worker), así que 120 memorias se muestran en segundos en cualquier plan de Azure.
    standalone=True devuelve un documento HTML completo (para cargar en un iframe) y
    omite los botones «Girar» (la orientación se hace en su propio modal).
    Sin cuerpo JSON genera todos los ítems, igual que antes.
    """
    return _respuesta_preview_fo_eo_04(
        contrato_id,
        subsistema=subsistema,
        acta_id=acta_id,
        supervisor=supervisor,
        formato_codigo=formato_codigo,
        standalone=standalone,
        current_user=current_user,
        claves_items=None,
    )


@router.post("/{contrato_id}/ccd/fo-eo-04/preview-html")
async def ccd_fo_eo_04_preview_html_seleccion(
    contrato_id: int,
    request: Request,
    subsistema: str = "vial",
    acta_id: Optional[int] = None,
    supervisor: str = "",
    formato_codigo: str = "FO-IDU-EO-04-V2",
    standalone: bool = False,
    current_user=Depends(_get_user),
):
    """Vista previa solo de los ítems enviados en {"items": [{capitulo, item_numero}]}."""
    raw_body = None
    if "application/json" in (request.headers.get("content-type") or "").lower():
        try:
            raw_body = await request.json()
        except Exception:
            raw_body = None
    claves = _fo_eo_04_claves_desde_body(raw_body)
    if claves is None:
        raise HTTPException(status_code=400, detail="Seleccione al menos un ítem.")
    return _respuesta_preview_fo_eo_04(
        contrato_id,
        subsistema=subsistema,
        acta_id=acta_id,
        supervisor=supervisor,
        formato_codigo=formato_codigo,
        standalone=standalone,
        current_user=current_user,
        claves_items=claves,
    )


@router.get("/{contrato_id}/ccd/preview-plantilla-vacia/{formato_codigo}")
def ccd_preview_plantilla_vacia_pdf(
    contrato_id: int,
    formato_codigo: str,
    subsistema: str = "vial",
    acta_id: Optional[int] = None,
    supervisor: str = "",
    current_user=Depends(_get_user),
):
    """PDF de plantilla (vista previa inline) — FO-IDU-EO-04-V2.

    Query params:
      subsistema: 'vial' (default) | 'transporte'  — solo aplica cuando la entidad es IDU.
    """
    _perm_informes_ccd(current_user, "ver")
    if formato_codigo not in FORMATOS_CCD:
        raise HTTPException(status_code=404, detail="Código de formato CCD desconocido")
    meta = FORMATOS_CCD[formato_codigo]
    if meta.get("plantilla_html") != "idu_memoria_fo_eo_04_v2":
        raise HTTPException(status_code=404, detail="Vista previa vacía no disponible para este formato")
    if acta_id is not None and _resolver_acta_id_en_contrato(contrato_id, acta_id) is None:
        raise HTTPException(status_code=404, detail="Acta no encontrada en este contrato")
    cu_pdf = current_user if isinstance(current_user, dict) else dict(current_user)
    pdf_bytes, fname, _ = _build_fo_eo_04_pdf_bytes(
        contrato_id, formato_codigo, subsistema, acta_id, supervisor,
        current_user=cu_pdf,
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{fname}"'},
    )


@router.get("/{contrato_id}/ccd/preview-plantilla-vacia/{formato_codigo}/con-sello-firma")
def ccd_preview_plantilla_vacia_con_sello(
    contrato_id: int,
    formato_codigo: str,
    subsistema: str = "vial",
    acta_id: Optional[int] = None,
    supervisor: str = "",
    current_user=Depends(_get_user),
):
    """PDF FO-IDU-EO-04-V2 + página de sello ClaraCore (firma de perfil, SHA-256, fecha)."""
    _perm_informes_ccd(current_user, "ver")
    if formato_codigo not in FORMATOS_CCD:
        raise HTTPException(status_code=404, detail="Código de formato CCD desconocido")
    meta = FORMATOS_CCD[formato_codigo]
    if meta.get("plantilla_html") != "idu_memoria_fo_eo_04_v2":
        raise HTTPException(status_code=404, detail="Vista previa vacía no disponible para este formato")
    if acta_id is not None and _resolver_acta_id_en_contrato(contrato_id, acta_id) is None:
        raise HTTPException(status_code=404, detail="Acta no encontrada en este contrato")
    cu_pdf = current_user if isinstance(current_user, dict) else dict(current_user)
    pdf_bytes, fname, contrato_numero = _build_fo_eo_04_pdf_bytes(
        contrato_id, formato_codigo, subsistema, acta_id, supervisor,
        current_user=cu_pdf,
    )
    return _attachment_pdf_con_pagina_sello_usuario(
        pdf_bytes,
        current_user,
        titulo_doc=f"Memoria de cálculo {formato_codigo}" + (f" — Acta {acta_id}" if acta_id else ""),
        formato_ccd=formato_codigo,
        contrato_numero=contrato_numero,
        nombre_archivo_pdf=fname,
    )


@router.get("/preview/corte-sub-001")
def preview_corte_sub():
    contrato = {
        "numero": "IDU-1551-2017",
        "objeto": "Mantenimiento y rehabilitación de la malla vial local",
        "contratista": "CONSORCIO CONCRESCOL INZIGNIA",
        "nit": "901.234.567-8",
        "interventoria": "SETEC INGENIEROS CONSULTORES",
        "logo_contratista": None
    }
    sub = {
        "razon_social": "SOILING SAS",
        "nit": "900.512.882-1",
        "nombre_contacto": "Carlos Soiling",
        "objeto_contrato": "Excavaciones y perforaciones"
    }
    corte = {
        "consecutivo": 5,
        "fecha_inicio": "2026-03-18",
        "fecha_fin": "2026-04-01",
        "tipo_periodo": "quincenal"
    }
    items = [
        {"capitulo": "IV", "item_numero": "NP-491", "item_descripcion": "PERFORACIÓN PREBARRENADO EN DIAMETRO 3\" HASTA 12M", "unidad": "ML", "cantidad": 144.0, "vlr_unitario_sub": 144716, "costo_directo": 20839104},
        {"capitulo": "IV", "item_numero": "NP-492", "item_descripcion": "EXCAVACIÓN MANUAL EN MATERIAL COMÚN", "unidad": "M3", "cantidad": 38.5, "vlr_unitario_sub": 85000, "costo_directo": 3272500},
        {"capitulo": "IV", "item_numero": "NP-493", "item_descripcion": "RELLENO COMPACTADO CON MATERIAL SELECCIONADO", "unidad": "M3", "cantidad": 22.0, "vlr_unitario_sub": 120000, "costo_directo": 2640000},
        {"capitulo": "IV", "item_numero": "NP-494", "item_descripcion": "SUMINISTRO E INSTALACIÓN TUBERÍA PVC D=8\"", "unidad": "ML", "cantidad": 65.0, "vlr_unitario_sub": 195000, "costo_directo": 12675000},
        {"capitulo": "IV", "item_numero": "NP-495", "item_descripcion": "CONCRETO DE LIMPIEZA f'c=140 kg/cm2", "unidad": "M3", "cantidad": 8.2, "vlr_unitario_sub": 380000, "costo_directo": 3116000},
    ]
    total_costo = sum(i["costo_directo"] for i in items)
    html = _html_cc_sub_v1_plain(
        contrato,
        sub,
        corte,
        items,
        total_costo,
        "Jorge Andrés Jaimes",
        "Desarrollador / Controlador de Obra",
        firma_cfg={
            "elaboro_nombre": "Ej. Elaboró",
            "elaboro_cargo": "Cargo",
            "reviso_nombre": "Ej. Revisó",
            "reviso_cargo": "Cargo",
        },
    )
    pdf_bytes = _to_pdf(html)
    return Response(content=pdf_bytes, media_type="application/pdf",
                    headers={"Content-Disposition": "inline; filename=preview_CC-SUB-001.pdf"})

# ── Utilidades ─────────────────────────────────────────────────────────────────

_TO_PDF_LOCK = threading.Lock()


def _to_pdf(html: str) -> bytes:
    """Genera PDF. xhtml2pdf a veces marca `err` por advertencias aun con salida válida."""
    with _TO_PDF_LOCK:
        return _to_pdf_unlocked(html)


def _to_pdf_unlocked(html: str) -> bytes:
    from fo_eo_04_pdf_worker import _pdf_link_callback

    buf = io.BytesIO()
    # StringIO + caracteres raros en Windows puede fallar; UTF-8 explícito reduce errores 500.
    src = io.BytesIO(html.encode("utf-8", errors="replace"))
    result = pisa.CreatePDF(
        src,
        dest=buf,
        encoding="utf-8",
        link_callback=_pdf_link_callback,
    )
    buf.seek(0)
    out = buf.read()
    if not out:
        raise ValueError("xhtml2pdf no produjo bytes (PDF vacío)")
    if getattr(result, "err", 0):
        _log.warning("xhtml2pdf reportó advertencias (err=%s); se devuelve PDF de %s bytes", result.err, len(out))
    return out


def _to_pdf_corte_garantizado(html: str) -> bytes:
    """Intenta PDF; si falla, HTML mínimo de una línea (siempre debe producir bytes)."""
    try:
        return _to_pdf(html)
    except Exception as e:
        _log.warning("pisa falló primer HTML (%s); intento mínimo", e)
        try:
            return _to_pdf(
                "<!DOCTYPE html><html><head><meta charset=\"UTF-8\"/></head><body>"
                "<p style=\"font-family:Arial\">ClaraCore: el informe no pudo renderizarse con la plantilla. "
                "Contacte soporte o reintente.</p></body></html>"
            )
        except Exception as e2:
            _log.exception("pisa falló incluso HTML mínimo: %s", e2)
            raise RuntimeError(f"pisa: {e!s} | minimo: {e2!s}") from e2

def _fd(d):
    """Formatea fecha ISO → dd/mm/yyyy."""
    if not d: return "—"
    try:    return datetime.fromisoformat(str(d)).strftime("%d/%m/%Y")
    except: return str(d)


def _fecha_acta_yyyy_mm_dd(val: Any) -> str:
    """Fecha de acta como en Admin › Actas: solo YYYY-MM-DD (sin hora)."""
    if val is None or val == "":
        return ""
    s = str(val).strip()
    if not s:
        return ""
    return s[:10]


def _periodo_acta_admin_fmt(acta: Optional[dict]) -> str:
    """
    Periodo del acta (Admin › Actas): ``YYYY-MM-DD → YYYY-MM-DD``.

    Si faltan ambas fechas → ``—`` (mismo vacío del formato).
    """
    if not isinstance(acta, dict):
        return "—"
    fi = _fecha_acta_yyyy_mm_dd(acta.get("fecha_inicio"))
    ff = _fecha_acta_yyyy_mm_dd(acta.get("fecha_fin"))
    if fi and ff:
        return f"{fi} → {ff}"
    if fi or ff:
        return f"{fi or '—'} → {ff or '—'}"
    return "—"


# Título institucional CC-MES-002 (dos líneas, igual PDF y Excel).
_MEMORIA_MES_TITULO_L1 = "RESUMEN ACTIVIDADES"
_MEMORIA_MES_TITULO_L2 = "CONCILIACIÓN MENSUAL (INTERVENTORÍA–CONTRATISTA)"
_MEMORIA_MES_TITULO = f"{_MEMORIA_MES_TITULO_L1} — {_MEMORIA_MES_TITULO_L2}"


def _conc_meta_cc_mes_002(contrato: Any, acta: Optional[dict] = None) -> Dict[str, Any]:
    """Banda CC-MES-002: CONTRATO · OBJETO · ACTA RPO · PERÍODO; Cap.|Ítem|Und.; Descripción.

    ``contrato`` puede ser dict (numero/objeto) o el número (legado).
    """
    ac = acta if isinstance(acta, dict) else {}
    if isinstance(contrato, dict):
        numero = contrato.get("numero")
        objeto = contrato.get("objeto")
    else:
        numero = contrato
        objeto = None
    nrpo = str(ac.get("numero_rpo") or ac.get("consecutivo") or "—")
    return {
        "titulo": _MEMORIA_MES_TITULO,
        "codigo": CODIGO_FORMATO_CCD_CC_MES_002,
        "banda": "mes_3filas",
        "cells": [
            ("CONTRATO", str(numero or "") or "—"),
            ("OBJETO", str(objeto or "").strip() or "—"),
            ("ACTA RPO", nrpo),
            ("PERÍODO", _periodo_acta_admin_fmt(ac)),
        ],
    }


def _memoria_es_banda_mes_3filas(conc_meta: Optional[Dict[str, Any]], codigo: Any = None) -> bool:
    """True si la memoria usa la banda CC-MES-002 de 3 filas."""
    if isinstance(conc_meta, dict):
        if str(conc_meta.get("banda") or "").strip().lower() == "mes_3filas":
            return True
        codigo = conc_meta.get("codigo") if codigo is None else codigo
    return str(codigo or "").strip().upper() == CODIGO_FORMATO_CCD_CC_MES_002


def _memoria_mes_3filas_id_cells(conc_meta: Optional[Dict[str, Any]]) -> List[Tuple[str, str]]:
    """CONTRATO · OBJETO · ACTA RPO · PERÍODO (tolera celdas legadas CTO./sin OBJETO)."""
    raw = list((conc_meta or {}).get("cells") or [])
    by: Dict[str, Any] = {}
    for c in raw:
        if not c or len(c) < 2:
            continue
        key = (
            str(c[0] or "")
            .strip()
            .upper()
            .replace("Í", "I")
            .replace("Ó", "O")
            .replace(".", "")
        )
        by[key] = c[1]

    def _v(key: str, *aliases: str) -> str:
        for k in (key, *aliases):
            if k in by and by[k] not in (None, ""):
                return str(by[k])
        if key in by:
            return "—"
        for k in aliases:
            if k in by:
                return "—"
        return "—"

    return [
        ("CONTRATO", _v("CONTRATO", "CTO")),
        ("OBJETO", _v("OBJETO")),
        ("ACTA RPO", _v("ACTA RPO")),
        ("PERÍODO", _v("PERIODO")),
    ]


def _memoria_celda_etiqueta_valor(label: Any, value: Any) -> str:
    """Texto de celda: etiqueta arriba y valor debajo (misma celda)."""
    lab = str(label or "").strip() or "—"
    val = value if value not in (None, "") else "—"
    return f"{lab}\n{val}"


def _excel_count_wrapped_lines(text: Any, chars_per_line: int) -> int:
    """Número de líneas que ocupará ``text`` con wrap a ``chars_per_line``."""
    t = "" if text is None else str(text)
    if not t.strip():
        return 1
    cpl = max(int(chars_per_line), 1)
    lines = 0
    for para in t.splitlines() or [""]:
        n = len(para)
        lines += max(1, (n + cpl - 1) // cpl) if n else 1
    return max(1, lines)


def _excel_row_height_wrapped_text(
    text: Any,
    *,
    chars_per_line: int = 52,
    line_pt: float = 15.0,
    min_pt: float = 15.0,
    max_pt: float = 200.0,
    padding_pt: float = 1.0,
) -> float:
    """Altura exacta de fila Excel para celda con wrap_text (celdas combinadas no autoajustan).

    Una línea de contenido → una línea de altura (≈15 pt estándar); sin holgura extra.
    """
    lines = _excel_count_wrapped_lines(text, chars_per_line)
    return float(min(max_pt, max(min_pt, lines * line_pt + padding_pt)))


def _excel_row_height_desc_banda_completa(desc: Any) -> float:
    """Altura fila descripción A:J (ancho ~119 → ~110 chars/línea), etiqueta + cuerpo."""
    cuerpo = str(desc or "").strip()
    return _excel_row_height_wrapped_text(
        _memoria_celda_etiqueta_valor("DESCRIPCIÓN", cuerpo or "—"),
        chars_per_line=110,
        line_pt=15.0,
        min_pt=15.0,
        max_pt=200.0,
        padding_pt=1.0,
    )


def _excel_row_height_objeto_banda(objeto: Any) -> float:
    """Altura fila 3 por OBJETO en C:H (ancho ~54 → ~54 chars/línea)."""
    cuerpo = str(objeto or "").strip()
    return _excel_row_height_wrapped_text(
        _memoria_celda_etiqueta_valor("OBJETO", cuerpo or "—"),
        chars_per_line=54,
        line_pt=15.0,
        min_pt=15.0,
        max_pt=160.0,
        padding_pt=1.0,
    )


def _excel_try_add_logo_contratista(
    ws,
    contrato: Optional[dict],
    *,
    anchor: str = "A1",
    max_h_px: int = 28,
    max_w_px: int = 110,
    inset_px: int = 3,
) -> None:
    """Inserta el logo real del contratista en Excel (mismo pipeline que PDF).

    Se escala en modo *contain* para caber entero en el ancla (p. ej. A1:B2 con
    filas de 15 pt) con un pequeño inset, sin recortar ni deformar. Sin URL o
    si falla la descarga, deja la celda vacía (no escribe «LOGO»).
    """
    url = str((contrato or {}).get("logo_contratista") or "").strip()
    if not url:
        return
    try:
        from openpyxl.drawing.image import Image as XLImage
        from openpyxl.drawing.spreadsheet_drawing import AnchorMarker, OneCellAnchor
        from openpyxl.drawing.xdr import XDRPositiveSize2D
        from openpyxl.utils.cell import coordinate_to_tuple
        from openpyxl.utils.units import pixels_to_EMU
        from pdf_institucional import prepare_image_for_pdf

        # Pedir un poco más grande y reescalar nosotros con margen (evita recorte).
        prep_h = max(int(max_h_px) + 8, 24)
        prep_w = max(int(max_w_px) + 16, 48)
        uri = prepare_image_for_pdf(url, allow_http=True, max_px_w=prep_w, max_px_h=prep_h)
        if not uri or ";base64," not in uri:
            if url.startswith("http"):
                import requests

                resp = requests.get(url, timeout=10)
                resp.raise_for_status()
                raw = resp.content
            else:
                return
        else:
            raw = base64.b64decode(uri.split(",", 1)[1])
        img = XLImage(io.BytesIO(raw))
        target_h = float(max(8, int(max_h_px)))
        target_w = float(max(8, int(max_w_px)))
        ih = float(img.height or target_h)
        iw = float(img.width or target_w)
        if ih > 0 and iw > 0:
            scale = min(target_h / ih, target_w / iw, 1.0)
            img.height = max(8, int(round(ih * scale)))
            img.width = max(8, int(round(iw * scale)))
        # Ancla OneCell con inset: evita que el borde superior/izquierdo se recorte
        # contra el borde de la celda combinada.
        row_1based, col_1based = coordinate_to_tuple(anchor)
        off = max(0, int(inset_px))
        marker = AnchorMarker(
            col=col_1based - 1,
            colOff=pixels_to_EMU(off),
            row=row_1based - 1,
            rowOff=pixels_to_EMU(off),
        )
        size = XDRPositiveSize2D(
            cx=pixels_to_EMU(int(img.width)),
            cy=pixels_to_EMU(int(img.height)),
        )
        img.anchor = OneCellAnchor(_from=marker, ext=size)
        ws.add_image(img)
    except Exception as exc:
        _log.warning("excel logo contratista: %s", exc)

def _fn(n, dec=2):
    """Formatea número con ROUND Excel (nunca float :,.Nf / HALF_EVEN)."""
    if n is None:
        return "—"
    try:
        x = float(n)
        if math.isnan(x):
            return "—"
        if math.isinf(x):
            return "> max" if x > 0 else "< min"
    except Exception:
        return str(n)
    try:
        from sicoe_cantidad_redondeo import format_excel_number

        return format_excel_number(n, int(dec), thousands=True)
    except Exception:
        return str(n)


def _fn_cant(n):
    """cantidad_total con redondeo dinámico de visualización (2 ó 3 dp)."""
    try:
        from sicoe_cantidad_redondeo import formatear_cantidad_total
        return formatear_cantidad_total(n)
    except Exception:
        return _fn(n, 2)


def _fn_cant_informe(n, unidad=None):
    """Cantidades memorias/informes PDF: 2 dp (HA → 3)."""
    from informes_formatos_numericos import fmt_cant_informe

    return fmt_cant_informe(n, unidad=unidad)


def _fn_dim_informe(n, unidad=None):
    """Dimensiones memorias (PDF): 2 dp (HA → 3)."""
    from informes_formatos_numericos import fmt_dim_informe

    return fmt_dim_informe(n, unidad=unidad)


def _memoria_cant_tot_excel(r: Optional[dict]) -> float:
    """CANT TOT de fila para memoria PDF/Excel (producto dims redondeadas)."""
    from sicoe_cantidad_redondeo import cantidad_para_informe_memoria

    return float(cantidad_para_informe_memoria(r or {}))


def _memoria_total_cantidad_registros(regs: Optional[List[dict]]) -> float:
    """Total tramo/ítem: suma directa de las CANT TOT usadas en el informe."""
    from sicoe_cantidad_redondeo import totalizar_cantidad_informe_memoria

    return float(totalizar_cantidad_informe_memoria(regs or []))


def _excel_formula_total_cantidad_filas(rows_meta: List[Any]) -> Any:
    """Total Excel = SUM de celdas H (CANT TOT ya redondeada)."""
    from sicoe_cantidad_redondeo import excel_formula_total_cantidad_filas

    return excel_formula_total_cantidad_filas(rows_meta)


def _fm_informe(n):
    """Valores CC-SUB/MES (PDF): Round0 con .00 — misma definición que Excel."""
    from informes_formatos_numericos import fmt_money_informe

    return fmt_money_informe(n)


def _excel_num_format_cant_informe(n: Any = None) -> str:
    """Cantidades de informe en Excel: siempre 2 decimales."""
    from informes_formatos_numericos import EXCEL_FMT_CANT

    return EXCEL_FMT_CANT


# Alias a la definición única compartida con el PDF
from informes_formatos_numericos import (  # noqa: E402
    EXCEL_FMT_CANT as _EXCEL_NUM_FMT_CANT,
    EXCEL_FMT_DIM as _EXCEL_NUM_FMT_DIM,
    EXCEL_FMT_MONEY as _EXCEL_NUM_FMT_MONEY,
)

def _sf(n, default=0.0):
    """Convierte a float sin romper el endpoint (strings, comas, vacíos)."""
    if n is None or n == "":
        return float(default)
    try:
        return float(n)
    except Exception:
        try:
            return float(str(n).replace(",", "").replace(" ", "").strip())
        except Exception:
            return float(default)

def _fm(n):
    """Formatea como moneda colombiana (evita ValueError con inf en f'{x:,.0f}')."""
    if n is None: return "—"
    try:
        x = float(n)
        if math.isnan(x):
            return "—"
        if math.isinf(x):
            return "$ (valor fuera de rango)"
        return f"$ {x:,.0f}"
    except Exception:
        return str(n)

def _h(v):
    """Escape de caracteres especiales para HTML/PDF."""
    return html.escape("" if v is None else str(v), quote=True)


def _descripcion_memoria_compacta(s: object) -> str:
    """Descripción u observación en CC-SUB-002: minúsculas para PDF más compacto (la BD suele venir en mayúsculas)."""
    t = "" if s is None else str(s).strip()
    return t.lower()

# ── CSS base (compatible xhtml2pdf) ────────────────────────────────────────────
# CC-SUB-002 NO debe concatenar PAGE_CSS_PORTRAIT: xhtml2pdf aplica el primer @page a
# todas las hojas; un segundo @page no cambia orientación en páginas siguientes → queda
# vertical rota / columnas aplastadas. Memoria usa solo BASE_CSS_SHARED + MEMORIA002_CSS.

PAGE_CSS_LETTER_PORTRAIT = """
@page {
    size: letter;
    margin: 1.2cm 1.2cm 1.4cm 1.2cm;
}
"""

BASE_CSS_SHARED = """
body { font-family: Arial, sans-serif; font-size: 8pt; color: #1a1a2e; }
table { border-collapse: collapse; }
.w100 { width: 100%; }
.hdr-outer { width: 100%; border: 1px solid #9ca3af; margin-bottom: 6px; }
.hdr-logo  { width: 150px; border-right: 1px solid #9ca3af; padding: 6px; text-align: center; vertical-align: middle; }
.hdr-logo img { max-width: 138px; max-height: 48px; }
.hdr-main  { padding: 5px 8px; vertical-align: middle; text-align: center; }
.doc-title { font-size: 10.5pt; font-weight: bold; color: #111827; text-transform: uppercase; }
.doc-code  { font-size: 10pt; font-weight: bold; color: #374151; margin: 2px 0 4px 0; text-align: center; }
.lbl { color: #555; font-weight: normal; }
.val { font-weight: bold; color: #1a1a2e; }
.section-bar {
    background: #e5e7eb; color: #111827;
    font-size: 8pt; font-weight: bold;
    border: 1px solid #9ca3af;
    padding: 3px 8px; margin: 6px 0 3px 0;
}
.data-th {
    background: #f3f4f6; color: #111827;
    font-weight: bold; padding: 4px 5px;
    border: 1px solid #9ca3af; text-align: center;
    font-size: 7.5pt;
}
.data-td {
    padding: 3px 5px;
    border: 1px solid #e2e8f0;
    font-size: 7.5pt;
    vertical-align: middle;
}
.even { background: #f8fafc; }
.total-td {
    background: #e5e7eb; color: #111827;
    font-weight: bold; padding: 4px 5px;
    border: 1px solid #9ca3af; font-size: 7.5pt;
}
.firma-linea { border-top: 1px solid #333; margin-top: 55px; margin-bottom: 4px; }
.firma-nombre { font-weight: bold; font-size: 8pt; }
.firma-cargo  { font-size: 7pt; color: #555; }
.firma-dato   { font-size: 7pt; color: #333; }
.foto-caption { font-size: 7pt; color: #555; margin-top: 3px; text-align: center; }
.sep { border: none; border-top: 1px solid #e2e8f0; margin: 4px 0; }
.doc-meta td { border: 1px solid #9ca3af; padding: 3px 5px; font-size: 7.4pt; vertical-align: top; }
.doc-footer {
    margin-top: 8px;
    border-top: 1px solid #9ca3af;
    padding-top: 4px;
    font-size: 6.7pt;
    color: #4b5563;
    text-align: center;
}
"""

BASE_CSS = PAGE_CSS_LETTER_PORTRAIT + BASE_CSS_SHARED

# CC-SUB-002 / SEM / MES: estilos de cuerpo. El @page se arma en `_memoria002_page_css`.
MEMORIA002_CSS_BODY = """
body.mem002-doc {
  font-family: Arial, sans-serif;
  font-size: 6pt;
  color: #1a1a2e;
}
body.mem002-doc .mem002-head-wrap {
  width: 100%;
  page-break-inside: avoid;
  -pdf-keep-with-next: true;
  /* Evitar page-break-after:avoid: dejaba el encabezado solo en una hoja. */
  margin-bottom: 1px;
}
/* Descripción del ítem: completa, multilínea; la fila crece (sin ellipsis ni max-height). */
body.mem002-doc .mem002-item-desc {
  display: block;
  white-space: normal;
  word-wrap: break-word;
  overflow-wrap: break-word;
  overflow: visible;
  max-height: none;
  height: auto;
  line-height: 1.15;
  margin: 0;
  padding: 0;
  font-size: 6.5pt;
  font-weight: normal;
  color: #1a1a2e;
  text-transform: none;
}
body.mem002-doc .mem002-banda-mes td {
  vertical-align: middle;
  overflow: visible;
}
body.mem002-doc .mem002-detail thead {
  display: table-header-group;
}
body.mem002-doc .mem002-detail td,
body.mem002-doc .mem002-detail th {
  vertical-align: middle;
}
body.mem002-doc .mem002-objeto {
  display: block;
  white-space: normal;
  word-wrap: break-word;
  overflow-wrap: break-word;
  overflow: visible;
  max-height: none;
  height: auto;
  line-height: 1.2;
  font-size: 6.5pt;
  font-weight: normal;
  color: #1a1a2e;
  text-transform: none;
}
body.mem002-doc .mem002-section {
  page-break-after: avoid;
  -pdf-keep-with-next: true;
  margin-top: 1px;
  margin-bottom: 2px;
  font-size: 7pt;
  padding: 2px 6px;
}
body.mem002-doc .mem002-detail {
  width: 100%;
  border-collapse: collapse;
  /* auto: xhtml2pdf + colgroup/table-layout:fixed aplastaba OBSERVACIÓN; anchos en <th> */
  table-layout: auto;
}
body.mem002-doc .mem002-detail th.data-th {
  padding: 2px 2px;
  font-size: 6pt;
  line-height: 1.1;
}
body.mem002-doc .mem002-detail td.data-td {
  padding: 1px 2px;
  font-size: 6pt;
  line-height: 1.12;
  min-height: 0.26cm;
  vertical-align: middle;
}
body.mem002-doc .mem002-detail td.mem002-obs {
  vertical-align: middle;
  word-wrap: break-word;
  overflow-wrap: break-word;
}
body.mem002-doc .mem002-detail td.mem002-enlace {
  vertical-align: middle;
  text-align: left;
  font-size: 5.5pt;
  line-height: 1.15;
  word-wrap: break-word;
  overflow-wrap: break-word;
}
body.mem002-doc .mem002-detail td.mem002-enlace a {
  color: #1d4ed8;
  text-decoration: underline;
}
body.mem002-doc .mem002-detail .total-td {
  font-size: 6pt;
  padding: 2px 3px;
}
body.mem002-doc .mem002-detail tr.subtramo td.mem002-subtramo,
body.mem002-doc .mem002-detail td.mem002-subtramo {
  background: #dbeafe !important;
  font-weight: bold;
  font-size: 6pt;
  padding: 2px 3px;
  border: 1px solid #9ca3af;
}
/* Totales fuera de .mem002-detail: evita colspan que en xhtml2pdf deforma la última hoja del detalle */
body.mem002-doc .mem002-total-wrap {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  page-break-before: avoid;
  -pdf-keep-with-previous: true;
}
body.mem002-doc .mem002-total-wrap td.total-td {
  font-size: 6pt;
  padding: 2px 3px;
}
body.mem002-doc .doc-footer {
  margin-top: 2px;
  padding-top: 1px;
  font-size: 6pt;
  page-break-before: avoid;
  -pdf-keep-with-previous: true;
}
body.mem002-doc .mem002-cierre-keep {
  page-break-inside: avoid;
  -pdf-keep-with-previous: true;
}
/* Registro fotográfico / gráfico: plantilla fija 3×2 (6 imágenes por página).
   Alto de caja = espacio útil tras encabezado + sección + pies + franja firmas
   (ver _MEMORIA_MEDIA_BOX_H_CM). page-break-inside evita hoja solo con encabezado. */
body.mem002-doc .mem002-media-page {
  page-break-inside: avoid;
}
body.mem002-doc .mem002-foto-grid {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  margin-top: 1px;
}
body.mem002-doc .mem002-foto-grid td.mem002-foto-slot {
  /* NO usar max-width:0 aquí: en xhtml2pdf colapsa la celda y las imgs desaparecen
     (mismo hallazgo documentado en el thead de gerencia matriz). */
  width: 33.33%;
  vertical-align: top;
  padding: 2px 3px;
  overflow: hidden;
}
/* Caja de media: tamaño fijo; la imagen se adapta (nunca al revés). */
body.mem002-doc .mem002-foto-box {
  width: 100%;
  table-layout: fixed;
  height: 5.40cm;
  max-height: 5.40cm;
  border: 1px solid #dee2e6;
  background: #f8fafc;
  text-align: center;
  vertical-align: middle;
  overflow: hidden;
}
body.mem002-doc .mem002-foto-box td {
  width: 100%;
  height: 5.40cm;
  max-height: 5.40cm;
  overflow: hidden;
  text-align: center;
  vertical-align: middle;
  padding: 1px;
}
/* Contención definitiva: el bitmap ya viene escalado (contain) y la img declara
   width/height en pt. CSS refuerza el tope de la caja sin max-width:0 en el td. */
body.mem002-doc .mem002-foto-box img,
body.mem002-doc .mem002-foto-box img.mem002-media-img {
  max-width: 100%;
  max-height: 5.15cm;
  display: inline-block;
  margin: 0 auto;
  object-fit: contain;
  object-position: center center;
  vertical-align: middle;
  border: 0;
}
body.mem002-doc .mem002-foto-caption {
  height: 0.95cm;
  max-height: 0.95cm;
  overflow: hidden;
  margin-top: 1px;
  text-align: center;
}
body.mem002-doc .mem002-foto-caption .foto-caption {
  font-size: 6pt;
  line-height: 1.1;
  margin: 0;
  padding: 0;
}
body.mem002-doc .mem002-foto-caption .mem002-foto-obs {
  font-size: 5.5pt;
  color: #666;
  line-height: 1.05;
  margin: 0;
  padding: 0;
  max-height: 0.55cm;
  overflow: hidden;
}
/* Bloque firmas (misma lógica que CC-SUB-001: Elaboró / Revisó / Aprobó subcontratista) */
body.mem002-doc .mem002-firmas-wrap {
  margin-top: 2mm;
  page-break-inside: avoid;
}
body.mem002-doc .mem002-firmas-tbl { width: 100%; border-collapse: collapse; table-layout: fixed; }
body.mem002-doc .mem002-firmas-tbl td {
  vertical-align: top !important;
  padding: 1px 3px !important;
}
body.mem002-doc .mem002-firma-slot-hdr {
  font-weight: bold;
  font-size: 6pt;
  margin: 0;
  padding: 0;
  color: #111;
  line-height: 1;
}
body.mem002-doc .mem002-firma-slot-body {
  height: 0.45cm;
  min-height: 0.45cm;
  max-height: 0.45cm;
  overflow: hidden;
  box-sizing: border-box;
  padding: 0;
  margin: 0;
}
body.mem002-doc .mem002-firma-line {
  border: none;
  border-top: 1px solid #111;
  width: 100%;
  height: 0;
  line-height: 0;
  font-size: 0;
  margin: 0 0 1px 0;
  padding: 0;
  overflow: hidden;
}
body.mem002-doc .mem002-firma-nombre {
  font-weight: bold;
  font-size: 6.5pt;
  line-height: 1.05;
  margin: 0;
  padding: 0;
  word-wrap: break-word;
}
body.mem002-doc .mem002-firma-cargo {
  font-size: 6pt;
  color: #444;
  line-height: 1.05;
  margin: 0;
  padding: 0;
  word-wrap: break-word;
}
body.mem002-doc .mem002-firma-rep {
  font-size: 6pt;
  color: #333;
  line-height: 1.05;
  margin: 0;
  padding: 0;
  word-wrap: break-word;
}
/* _html_cc_sub_td_firma_columna usa clases ccd-firma-* (no mem002-*). CC-SUB-001 incrusta estas
   reglas en su <style>; sin ellas xhtml2pdf estira .ccd-firma-slot-body / la línea y toda la fila
   de firmas queda desproporcionada (hueco entre imagen y nombre en CC-SEM/CC-MES memorias). */
body.mem002-doc .mem002-firmas-wrap .ccd-firma-slot-hdr {
  font-weight: bold;
  font-size: 6pt;
  margin: 0;
  padding: 0;
  color: #111;
  line-height: 1;
}
body.mem002-doc .mem002-firmas-wrap .ccd-firma-slot-stack {
  overflow: hidden;
  box-sizing: border-box;
  padding: 0;
  margin: 0;
}
body.mem002-doc .mem002-firmas-wrap .ccd-firma-slot-body {
  /* Compat columnas Aprobó subcontratista (sin jaula CCD). */
  height: 0.45cm;
  min-height: 0.45cm;
  max-height: 0.45cm;
  overflow: hidden;
  box-sizing: border-box;
  padding: 0;
  margin: 0;
}
body.mem002-doc .mem002-firmas-wrap .ccd-firma-line {
  border: none;
  border-top: 1px solid #111;
  width: 100%;
  height: 0;
  line-height: 0;
  font-size: 0;
  margin: 0 0 1px 0;
  padding: 0;
  overflow: hidden;
}
/* Memorias / pie @frame: jaula compacta 18pt; firmada o vacía — misma altura. */
body.mem002-doc .mem002-firmas-wrap table.ccd-firma-img-cage {
  height: 18pt !important;
  max-height: 18pt !important;
  margin: 0 !important;
  overflow: hidden !important;
  background: transparent !important;
}
body.mem002-doc .mem002-firmas-wrap .ccd-firma-img-cage td {
  overflow: hidden !important;
  padding: 0 !important;
  height: 18pt !important;
  max-height: 18pt !important;
  line-height: 0 !important;
  vertical-align: middle !important;
  background: transparent !important;
}
body.mem002-doc .mem002-firmas-wrap .ccd-firma-img-cage img {
  max-width: 100% !important;
  height: 16pt !important;
  max-height: 16pt !important;
  width: auto !important;
  display: block !important;
  margin: 0 auto !important;
  background: transparent !important;
}
body.mem002-doc .mem002-firmas-wrap .ccd-firma-meta {
  white-space: nowrap;
  font-size: 5pt;
  color: #333;
  line-height: 1.0;
  height: 9pt;
  max-height: 9pt;
  overflow: hidden;
  margin: 0 !important;
  padding: 0;
}
body.mem002-doc .mem002-firmas-wrap .ccd-firma-nombre {
  word-wrap: break-word;
  font-weight: bold;
  font-size: 6.5pt;
  line-height: 1.05;
  margin: 0 !important;
  padding: 0;
}
body.mem002-doc .mem002-firmas-wrap .ccd-firma-cargo {
  word-wrap: break-word;
  font-size: 6pt;
  color: #444;
  line-height: 1.05;
  margin: 0 !important;
  padding: 0;
}
"""


def _memoria002_page_css(*, firmas_pie: bool = False) -> str:
    """@page landscape; márgenes ≤5 mm; con firmas_pie reserva franja inferior fija."""
    if not firmas_pie:
        return """@page {
  size: letter landscape;
  margin: 4.0mm 6.5mm 4.0mm 6.5mm;
}
"""
    margen_inf = (
        _CC_MES_FIRMAS_BOTTOM_MM + _CC_MES_FIRMAS_ALTO_MM + _CC_MES_FIRMAS_SEPARACION_MM
    )
    return f"""@page {{
  size: letter landscape;
  margin: 4.0mm 6.5mm {margen_inf:.1f}mm 6.5mm;
  @frame footer {{
    -pdf-frame-content: firmasFooter;
    bottom: {_CC_MES_FIRMAS_BOTTOM_MM:.1f}mm;
    margin-left: 6.5mm;
    margin-right: 6.5mm;
    height: {_CC_MES_FIRMAS_ALTO_MM:.1f}mm;
    -pdf-keep-in-frame-mode: shrink;
  }}
}}
body.mem002-doc {{ margin: 0; padding: 0; }}
body.mem002-doc .mem002-firmas-wrap {{
  margin: 0; padding: 0;
  height: {_CC_MES_FIRMAS_ALTO_MM:.1f}mm;
  max-height: {_CC_MES_FIRMAS_ALTO_MM:.1f}mm;
  overflow: hidden;
}}
"""


# Compat: CSS completo sin franja de firmas (SUB/SEM por defecto).
MEMORIA002_CSS = _memoria002_page_css(firmas_pie=False) + MEMORIA002_CSS_BODY

# ── Template CC-SUB-001 (réplica maqueta institucional; sin <pdf:nextpage/>; tablas + estilos inline) ──

def _fmt_informe_fecha_generacion() -> str:
    """Ej.: 15 Abr 26, 02:04 pm (alineado a la maqueta)."""
    n = datetime.now(pytz.timezone("America/Bogota"))
    meses = ("Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic")
    h12 = n.strftime("%I").lstrip("0") or "12"
    mi = n.strftime("%M")
    ap = n.strftime("%p").lower()
    return f"{n.day:02d} {meses[n.month - 1]} {n.year % 100:02d}, {h12}:{mi} {ap}"


def _sello_verificado_por(usuario_nombre: str) -> str:
    nom = (usuario_nombre or "—").strip().upper()
    n = datetime.now(pytz.timezone("America/Bogota"))
    return f"Verificado y aprobado por: {nom} {n.strftime('%Y.%m.%d')} - {n.strftime('%H:%M:%S')}"


def _corte_consecutivo_fmt(corte: dict) -> str:
    co = corte.get("consecutivo")
    if co is None or co == "":
        return "—"
    try:
        return f"{int(float(str(co))):02d}"
    except Exception:
        return str(co)


def _excel_sheet_name(item_numero: object) -> str:
    """Nombre de hoja Excel (máx. 31, sin caracteres prohibidos)."""
    raw = str(item_numero if item_numero is not None else "Item").strip() or "Item"
    t = re.sub(r"[\[\]\*\?\/\\:]", "_", raw)[:31]
    return t or "Item"


def _excel_sheet_name_cap_item(capitulo: object, item_numero: object) -> str:
    """Hoja de memoria identificada por capítulo + ítem (mismo código puede repetirse en capítulos)."""
    cap = re.sub(r"[\[\]\*\?\/\\:]", "-", str(capitulo or "").strip()) or "Cap"
    item = re.sub(r"[\[\]\*\?\/\\:]", "-", str(item_numero or "").strip()) or "Item"
    joined = f"{cap}|{item}"
    if len(joined) <= 31:
        return joined
    # Prioriza el ítem; acorta el capítulo si hace falta.
    room_item = max(8, 31 - len(cap) - 1)
    return f"{cap[: max(1, 31 - room_item - 1)]}|{item[:room_item]}"[:31]


def _excel_quote_sheet_ref(sheet_name: str) -> str:
    """Referencia de hoja para fórmulas Excel (comillas si hace falta)."""
    name = str(sheet_name or "").strip() or "Hoja"
    esc = name.replace("'", "''")
    return f"'{esc}'"


def _excel_unique_sheet_name(wb: Workbook, base: str) -> str:
    b = _excel_sheet_name(base)
    if b not in wb.sheetnames:
        return b
    for i in range(2, 500):
        suf = f"_{i}"
        t = (b[: 31 - len(suf)] + suf)[:31]
        if t not in wb.sheetnames:
            return t
    return f"H{len(wb.sheetnames)}"[:31]


def _excel_unique_sheet_name_raw(wb: Workbook, base: str) -> str:
    """Como _excel_unique_sheet_name pero respeta el nombre ya saneado (p. ej. Cap|Ítem)."""
    b = str(base or "Item").strip()[:31] or "Item"
    if b not in wb.sheetnames:
        return b
    for i in range(2, 500):
        suf = f"_{i}"
        t = (b[: 31 - len(suf)] + suf)[:31]
        if t not in wb.sheetnames:
            return t
    return f"H{len(wb.sheetnames)}"[:31]


def _item_info_desde_registros(registros: List[dict], item_numero: str = "") -> Dict[str, Any]:
    """Ítem + capítulo para encabezado de memorias (CC-SUB/SEM/MES-002).

    Si el registro trae contrato_id, la ficha sale del listado de precios.
    """
    r0 = registros[0] if registros else {}
    info = {
        "item_numero": r0.get("item_numero", item_numero) or item_numero,
        "item_descripcion": r0.get("item_descripcion", "") or "",
        "unidad": r0.get("unidad", "") or "",
        "capitulo": str(r0.get("capitulo") or "").strip(),
        "contrato_id": r0.get("contrato_id"),
        "norma_tecnica": r0.get("norma_tecnica") or r0.get("especificacion_tecnica") or "",
        "especificacion_tecnica": r0.get("especificacion_tecnica") or "",
    }
    cid = r0.get("contrato_id")
    if cid not in (None, ""):
        try:
            got = _aplicar_ficha_items(int(cid), [info], aplicar_vu=False)
            if got:
                info = got[0]
        except (TypeError, ValueError):
            pass
    return info


def _capitulo_memoria(item_info: Optional[dict], registros: Optional[List[dict]] = None) -> str:
    """Capítulo del ítem: item_info o primer registro (misma ambigüedad ítem/capítulo)."""
    cap = str((item_info or {}).get("capitulo") or "").strip()
    if cap:
        return cap
    for r in registros or []:
        cap = str(r.get("capitulo") or "").strip()
        if cap:
            return cap
    return ""


def _memoria_cells_con_capitulo(
    cells: Optional[List[Any]],
    capitulo: str,
) -> List[Tuple[str, str]]:
    """Banda de identificación con CAPÍTULO (5 campos). No duplica si ya viene en cells."""
    out: List[Tuple[str, str]] = []
    for c in cells or []:
        if not c or len(c) < 2:
            continue
        out.append((str(c[0] or ""), str(c[1] if c[1] is not None else "")))
    labels = {a.strip().upper().replace("Í", "I") for a, _ in out}
    if "CAPITULO" not in labels:
        out.append(("CAPÍTULO", (capitulo or "").strip() or "—"))
    return out


def _excel_num_or_blank(v: Any) -> Optional[float]:
    """Dato de entrada numérico para Excel (vacío → None, no string formateado)."""
    if v is None or v == "" or v == "—":
        return None
    try:
        x = float(v)
        if math.isnan(x) or math.isinf(x):
            return None
        return x
    except (TypeError, ValueError):
        try:
            x = float(str(v).replace(",", "").replace(" ", "").strip())
            if math.isnan(x) or math.isinf(x):
                return None
            return x
        except (TypeError, ValueError):
            return None


def _excel_dim_redondeada(v: Any, unidad: Any = None) -> Optional[float]:
    """Dimensión ya redondeada para celda Excel (valor = lo que se ve)."""
    from sicoe_cantidad_redondeo import redondear_dimension

    if v is None or v == "" or v == "—":
        return None
    return redondear_dimension(v, unidad)


def _excel_formula_cantidad_total(
    row: int,
    *,
    es_varilla: bool = False,
    ndigits: int = 2,
    negativo: bool = False,
) -> str:
    """
    CANT TOT (cols D–G) = ROUND(producto de dims en celdas, ndigits).
    Las celdas D–G ya llevan el valor redondeado (lo que se ve = lo que multiplica).
    """
    from sicoe_cantidad_redondeo import excel_formula_cantidad_total

    fml = excel_formula_cantidad_total(row, es_varilla=es_varilla, ndigits=ndigits)
    if negativo and isinstance(fml, str) and fml.startswith("="):
        return f"=-ABS({fml[1:]})"
    return fml


def _excel_formula_redondeo_cant_ref(cant_ref: str) -> str:
    """Cantidad de informe: misma regla única (sin LET/INT)."""
    from sicoe_cantidad_redondeo import excel_formula_redondeo_producto

    return excel_formula_redondeo_producto(
        cant_ref, empty_predicate=None, leading_eq=False
    )


def _excel_formula_valor_cant_vu(cant_ref: str, vu_ref: str) -> str:
    """Valor = ROUND(Cant.Total ya redondeada × VU, 0)."""
    return (
        f'=IF(OR({vu_ref}="",{cant_ref}=""),0,'
        f"ROUND({cant_ref}*{vu_ref},0))"
    )


def _parse_abscisa_metros_memoria(val: Any) -> Optional[float]:
    """Convierte abscisa (metros, 1+000 o K1+000.00) a float metros."""
    if val is None or val == "":
        return None
    if isinstance(val, (int, float)):
        n = float(val)
        return n if math.isfinite(n) and n >= 0 else None
    s = str(val).strip().replace(",", ".")
    m = re.match(r"^K?(\d+)\+(\d+(?:\.\d+)?)$", s, re.I)
    if m:
        return int(m.group(1)) * 1000 + float(m.group(2))
    try:
        n = float(s)
        return n if math.isfinite(n) and n >= 0 else None
    except (TypeError, ValueError):
        return None


def _fmt_abscisa_k(val: Any) -> str:
    """Formato de abscisa K0+000.00 (ej. 11090.0 → K11+090.00; 1+314.5 → K1+314.50)."""
    n = _parse_abscisa_metros_memoria(val)
    if n is None:
        s = str(val or "").strip()
        return s if s else ""
    km = int(n // 1000)
    rest = n - km * 1000
    return f"K{km}+{rest:06.2f}"


def _memoria_abscisas_txt(r: dict) -> str:
    """Abscisas concatenadas inicial – final en formato K0+000.00."""
    a = _fmt_abscisa_k(r.get("abs_inicio"))
    b = _fmt_abscisa_k(r.get("abs_final"))
    if a and b:
        return f"{a} – {b}"
    return a or b or "—"


def _memoria_tramo_label(r: dict) -> str:
    t = str(r.get("tramo") or "").strip()
    return t if t else "—"


def _memoria_sort_key_registro(r: dict) -> tuple:
    """Orden: abs_inicio ↑, abs_final ↑, número de registro."""
    a = _parse_abscisa_metros_memoria(r.get("abs_inicio"))
    b = _parse_abscisa_metros_memoria(r.get("abs_final"))
    return (
        a if a is not None else float("inf"),
        b if b is not None else float("inf"),
        str(r.get("numero_registro") or ""),
    )


def _memoria_tramo_group_sort_key(tramo: str, regs: List[dict]) -> tuple:
    """Tramos ordenados por su abscisado (mín. abs_inicio del grupo), luego etiqueta."""
    mins = [
        _parse_abscisa_metros_memoria(r.get("abs_inicio"))
        for r in (regs or [])
    ]
    finite = [x for x in mins if x is not None]
    min_abs = min(finite) if finite else float("inf")
    try:
        tnum = float(str(tramo).replace(",", ".").strip())
    except (TypeError, ValueError):
        tnum = float("inf")
    return (min_abs, tnum, str(tramo or ""))


def _memoria_plan_filas_detalle(registros: Optional[List[dict]]) -> List[Dict[str, Any]]:
    """
    Plan de filas del detalle: registros ordenados por tramo/abscisa + marcadores de subtotal.

    Cada entrada:
      {"kind": "reg", "reg": dict}
      {"kind": "subtramo", "tramo": str, "regs": [dict, ...]}
    """
    regs = list(registros or [])
    by_tramo: Dict[str, List[dict]] = {}
    for r in regs:
        lab = _memoria_tramo_label(r)
        by_tramo.setdefault(lab, []).append(r)
    ordered_tramos = sorted(
        by_tramo.keys(),
        key=lambda t: _memoria_tramo_group_sort_key(t, by_tramo[t]),
    )
    plan: List[Dict[str, Any]] = []
    for tramo in ordered_tramos:
        group = sorted(by_tramo[tramo], key=_memoria_sort_key_registro)
        for r in group:
            plan.append({"kind": "reg", "reg": r})
        if group:
            plan.append({"kind": "subtramo", "tramo": tramo, "regs": group})
    return plan


def _excel_sum_rows_formula(col: str, rows: List[int]) -> Any:
    """Fórmula SUM de celdas no contiguas o rango; 0 si no hay filas."""
    if not rows:
        return 0
    rows = sorted(int(r) for r in rows)
    # Compactar rangos consecutivos: H9:H11+H13
    parts: List[str] = []
    start = prev = rows[0]
    for r in rows[1:]:
        if r == prev + 1:
            prev = r
            continue
        parts.append(f"{col}{start}" if start == prev else f"{col}{start}:{col}{prev}")
        start = prev = r
    parts.append(f"{col}{start}" if start == prev else f"{col}{start}:{col}{prev}")
    if len(parts) == 1 and ":" in parts[0]:
        return f"=SUM({parts[0]})"
    if len(parts) == 1:
        return f"={parts[0]}"
    return "=" + "+".join(f"SUM({p})" if ":" in p else p for p in parts)


def _memoria_parse_enlaces_soporte(raw: object) -> List[str]:
    """Parsea URLs de soporte (JSON array, lista o string suelto).

    En memorias, tras ``overlay_enlace_soporte_desde_reporte``, ``raw`` es el
    ``enlace_soporte`` del **reporte** (so_reportes), no el del registro.
    """
    if raw is None or raw == "":
        return []
    if isinstance(raw, list):
        out: List[str] = []
        for u in raw:
            if isinstance(u, dict):
                s = str(u.get("url") or u.get("href") or u.get("enlace") or "").strip()
            else:
                s = str(u or "").strip()
            if s and s not in out:
                out.append(s)
        return out
    s = str(raw).strip()
    if not s:
        return []
    if s.startswith("[") or s.startswith("{"):
        try:
            j = json.loads(s)
        except Exception:
            return [s]
        if isinstance(j, list):
            return _memoria_parse_enlaces_soporte(j)
        if isinstance(j, dict):
            one = str(j.get("url") or j.get("href") or j.get("enlace") or "").strip()
            return [one] if one else []
        return [str(j)]
    return [s]


def _memoria_enlace_label(url: str, idx: int) -> str:
    """Texto corto identificable del soporte (no la URL completa)."""
    u = (url or "").strip()
    if not u:
        return f"Soporte {idx}"
    host = ""
    path = ""
    try:
        # Parse manual liviano (sin fallar ante URLs raras).
        rest = u.split("://", 1)[-1] if "://" in u else u
        host_part, _, path_part = rest.partition("/")
        host = host_part.split("@")[-1].split(":")[0].lower()
        path = path_part.split("?")[0].split("#")[0]
    except Exception:
        host, path = "", ""

    # Nombre de archivo en la ruta (si parece archivo real).
    if path:
        seg = path.rstrip("/").split("/")[-1]
        try:
            from urllib.parse import unquote

            seg = unquote(seg)
        except Exception:
            pass
        if seg and "." in seg and not seg.startswith("."):
            base = seg[:40] + ("…" if len(seg) > 40 else "")
            return base

    if "drive.google" in host or "docs.google" in host:
        return f"Drive {idx}"
    if "sharepoint" in host or "onedrive" in host or "1drv.ms" in host:
        return f"SharePoint {idx}"
    if "dropbox" in host:
        return f"Dropbox {idx}"
    if "blob.core.windows" in host or "azure" in host:
        return f"Azure {idx}"
    if host:
        short_host = host[4:] if host.startswith("www.") else host
        short_host = short_host[:22] + ("…" if len(short_host) > 22 else "")
        return f"{short_host} ({idx})" if idx > 1 else short_host
    return f"Soporte {idx}"


def _memoria_enlaces_soporte(r: dict) -> List[Dict[str, str]]:
    """Enlaces de la biblioteca de soportes del reporte: [{url, label}, ...] en orden.

    Requiere que el registro ya traiga ``enlace_soporte`` sellado desde
    ``so_reportes`` (ver ``overlay_enlace_soporte_desde_reporte``).
    """
    urls = _memoria_parse_enlaces_soporte(r.get("enlace_soporte"))
    out: List[Dict[str, str]] = []
    for i, url in enumerate(urls, start=1):
        out.append({"url": url, "label": _memoria_enlace_label(url, i)})
    return out


def _memoria_enlace_txt(r: dict) -> str:
    """Primer URL de soporte (compat); preferir _memoria_enlaces_soporte."""
    links = _memoria_enlaces_soporte(r)
    return links[0]["url"] if links else ""


# ── Media contain (foto/gráfico): xhtml2pdf ignora max-width/height CSS ─────────
# Evidencia: pdf_institucional.py docstring — «ignora max-height/max-width CSS →
# fijar width/height en pt + attrs HTML». La vista previa de memorias es el PDF
# (blob), así que la regla explícita en pt aplica a preview y descarga.
#
# Letter landscape 215,9 mm de alto. Con firmas_pie el útil es:
#   215,9 − 4,0 (margen sup.) − (BOTTOM+ALTO+SEP ≈ 16,5) ≈ 195,4 mm.
# Menos encabezado (~42), barra de sección (~8), leyenda (~5), 2×pie foto (~2×9,5)
# y pads de fila (~4) → 2 cajas ≤ ~58 mm. 5,40 cm deja holgura y evita la hoja
# huérfana (solo encabezado+firmas) que provocaba 6,85 cm.
# Grilla 3×2: ~240 pt de ancho por columna (márgenes laterales 6,5 mm).
_MEMORIA_MEDIA_BOX_H_CM = 5.40
_MEMORIA_MEDIA_IMG_MAX_H_CM = 5.15
_MEMORIA_MEDIA_CAPTION_H_CM = 0.95
_MEMORIA_MEDIA_BOX_W_PT = 240.0
_MEMORIA_MEDIA_BOX_H_PT = round(_MEMORIA_MEDIA_BOX_H_CM * 72.0 / 2.54, 1)  # ≈ 153.1
_MEMORIA_MEDIA_MAX_PX_W = 480
_MEMORIA_MEDIA_MAX_PX_H = 310
_MEMORIA_MEDIA_PREFETCH_WORKERS = 8
_MEMORIA_MEDIA_FOTOS_PER_PAGE = 6
_MEMORIA_MEDIA_FOTOS_COLS = 3


def _memoria_fit_media_pt(uri: str, max_w: float, max_h: float) -> Tuple[float, float]:
    """Contain proporcional en pt (misma lógica que pdf_institucional._fit_pt)."""
    try:
        from PIL import Image

        m = re.match(r"data:image/[^;]+;base64,(.+)$", str(uri or ""), re.I | re.S)
        if not m:
            return round(max_w * 0.55, 2), round(max_h, 2)
        raw = base64.b64decode(m.group(1))
        im = Image.open(io.BytesIO(raw))
        px_w, px_h = im.size
        if not px_w or not px_h:
            return round(max_w * 0.55, 2), round(max_h, 2)
        nat_w = px_w * 72.0 / 96.0
        nat_h = px_h * 72.0 / 96.0
        scale = min(max_h / nat_h, max_w / nat_w, 1.0)
        return round(nat_w * scale, 2), round(nat_h * scale, 2)
    except Exception:
        return round(max_w * 0.55, 2), round(max_h, 2)


def _memoria_prepare_media_uri(url: str) -> str:
    """Data-URI JPEG redimensionada (contain) para embeber en PDF/preview."""
    u = str(url or "").strip()
    if not u:
        return ""
    try:
        from pdf_institucional import prepare_image_for_pdf

        return (
            prepare_image_for_pdf(
                u,
                max_px_w=_MEMORIA_MEDIA_MAX_PX_W,
                max_px_h=_MEMORIA_MEDIA_MAX_PX_H,
                allow_http=True,
            )
            or ""
        )
    except Exception:
        return ""


def _memoria_prefetch_media_uris(urls: List[str]) -> Dict[str, str]:
    """Prepara en paralelo URLs únicas → data-URI (vacío si falla)."""
    uniq: List[str] = []
    seen = set()
    for u in urls:
        s = str(u or "").strip()
        if not s or s in seen:
            continue
        seen.add(s)
        uniq.append(s)
    out: Dict[str, str] = {}
    if not uniq:
        return out
    workers = min(_MEMORIA_MEDIA_PREFETCH_WORKERS, max(1, len(uniq)))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futs = {pool.submit(_memoria_prepare_media_uri, u): u for u in uniq}
        for fut in as_completed(futs):
            u = futs[fut]
            try:
                out[u] = fut.result() or ""
            except Exception:
                out[u] = ""
    return out


def _memoria_media_img_html(url: str, prepared: Optional[Dict[str, str]] = None) -> str:
    """Img contenida en la caja fija: width/height explícitos en pt (sin deformar).

    1) Preferir data-URI preparada (PIL thumbnail contain) + dimensiones _fit_pt.
    2) Si no hay data-URI, usar URL original con caja máxima en pt (best-effort).
    """
    raw_url = str(url or "").strip()
    if not raw_url:
        return ""
    uri = ""
    if prepared is not None:
        uri = str(prepared.get(raw_url) or "").strip()
    if not uri:
        uri = _memoria_prepare_media_uri(raw_url)
    src = uri if uri.startswith("data:") else raw_url
    if uri.startswith("data:"):
        w_pt, h_pt = _memoria_fit_media_pt(uri, _MEMORIA_MEDIA_BOX_W_PT, _MEMORIA_MEDIA_BOX_H_PT)
    else:
        # Sin bitmap medible: no inventar alto×ancho que deforme; limitar por CSS+pt.
        w_pt, h_pt = _MEMORIA_MEDIA_BOX_W_PT, _MEMORIA_MEDIA_BOX_H_PT
        return (
            f'<img class="mem002-media-img" src="{html.escape(src, quote=True)}" alt="media" '
            f'style="max-width:{w_pt}pt;max-height:{h_pt}pt;width:auto;height:auto;'
            f'display:inline-block;margin:0 auto;object-fit:contain;vertical-align:middle;" />'
        )
    w_px = max(1, int(round(w_pt * 96.0 / 72.0)))
    h_px = max(1, int(round(h_pt * 96.0 / 72.0)))
    return (
        f'<img class="mem002-media-img" src="{html.escape(src, quote=True)}" alt="media" '
        f'width="{w_px}" height="{h_px}" '
        f'style="width:{w_pt}pt;height:{h_pt}pt;border:0;display:inline-block;'
        f'margin:0 auto;vertical-align:middle;object-fit:contain;" />'
    )


def _memoria_enlaces_html_cell(r: dict) -> str:
    """Celda Enlace HTML/PDF/preview: hipervínculos cortos; vacío → igual que el formato (blanco)."""
    links = _memoria_enlaces_soporte(r)
    if not links:
        return ""
    parts: List[str] = []
    for L in links:
        href = html.escape(L["url"], quote=True)
        lab = _h(L["label"])
        parts.append(
            f'<a href="{href}" style="color:#1d4ed8;text-decoration:underline;font-size:5.5pt;">'
            f"{lab}</a>"
        )
    return "<br/>".join(parts)


def _excel_write_enlaces_soporte(cell, links: List[Dict[str, str]]) -> None:
    """Etiquetas cortas en la celda Enlace; hipervínculo(s) usables en Excel.

    Excel admite un hyperlink activo por celda: se asigna el primero y, si hay
    más, todas las URLs quedan en el comentario de la celda (abribles / copiables).
    Las etiquetas de todos los soportes se listan en la celda.
    """
    if not links:
        cell.value = ""
        return
    cell.value = "\n".join(L["label"] for L in links)
    cell.alignment = Alignment(wrap_text=True, vertical="top")
    cell.font = Font(size=8, color="0563C1", underline="single")
    first = (links[0].get("url") or "").strip()
    if first.startswith(("http://", "https://")):
        cell.hyperlink = first
    if len(links) > 1:
        try:
            from openpyxl.comments import Comment

            tip = "\n".join(f'{L["label"]}: {L["url"]}' for L in links)
            cell.comment = Comment(
                tip,
                "ClaraCore",
                width=320,
                height=min(40 + 18 * len(links), 140),
            )
        except Exception:
            pass


def _memoria_infraestructura_txt(r: dict) -> str:
    v = str(r.get("infraestructura") or "").strip()
    if v:
        return v
    pk = r.get("pk_ids")
    if isinstance(pk, dict):
        return str(pk.get("infraestructura") or "").strip()
    return ""


def _grafico_memoria_es_pdf(entrada: dict) -> bool:
    """Un PDF de memoria de cálculo no es el gráfico que se dibuja en la hoja."""
    mime = str(entrada.get("mime") or entrada.get("mime_type") or "").lower()
    kind = str(entrada.get("kind") or "").lower()
    nombre = str(entrada.get("nombre") or "")
    url = str(entrada.get("url") or "")
    if kind == "memoria-calculo":
        return True
    if "pdf" in mime:
        return True
    return bool(re.search(r"\.pdf(\?|$)", nombre, re.I) or re.search(r"\.pdf(\?|$)", url, re.I))


def _lista_graficos_memoria_registro(r: dict) -> List[Dict[str, Any]]:
    """Gráficos del registro para PDF y Excel.

    ``grafico_url`` es el gráfico vigente (el que muestra la pantalla, también
    después de rotar o de reemplazar). Si el historial conserva la URL anterior
    del mismo número, esa versión no se imprime. El resto del historial —otros
    gráficos que el registro sí conserva— sigue en la hoja, detrás del vigente.
    """
    hist = r.get("graficos_historial")
    if isinstance(hist, str) and hist.strip():
        try:
            hist = json.loads(hist)
        except Exception:
            hist = []
    if not isinstance(hist, list):
        hist = []
    items = [x for x in hist if isinstance(x, dict) and str(x.get("url") or "").strip() and not _grafico_memoria_es_pdf(x)]
    vigente = str(r.get("grafico_url") or "").strip()
    vigente_num = r.get("grafico_numero")
    if vigente and vigente_num not in (None, ""):
        items = [
            x
            for x in items
            if str(x.get("numero") if x.get("numero") is not None else "") != str(vigente_num)
            or str(x.get("url") or "").strip() == vigente
        ]
    esquemas = [x for x in items if str(x.get("origen") or "") == "esquema"]
    if len(esquemas) > 1:
        def _cuando(x: dict) -> str:
            return str(x.get("creado_en") or "")

        ultimo = max(esquemas, key=_cuando)
        items = [x for x in items if str(x.get("origen") or "") != "esquema" or x is ultimo]
    if vigente and not any(str(x.get("url") or "").strip() == vigente for x in items):
        items.append(
            {
                "url": vigente,
                "numero": r.get("grafico_numero"),
                "creado_en": "",
                "origen": "vigente",
            }
        )
    items.sort(key=lambda x: (0 if str(x.get("url") or "").strip() == vigente and vigente else 1, str(x.get("creado_en") or ""), str(x.get("url") or "")))
    if not items and vigente:
        items = [{"url": vigente, "numero": r.get("grafico_numero")}]
    out: List[Dict[str, Any]] = []
    for g in items:
        url = str(g.get("url") or "").strip()
        if not url:
            continue
        out.append(
            {
                "grafico_url": url,
                "grafico_numero": g.get("numero") if g.get("numero") is not None else r.get("grafico_numero"),
                "numero_registro": r.get("numero_registro"),
                "observacion": r.get("observacion") or "",
            }
        )
    return out


def _memoria_norm_media_url(url: object) -> str:
    """Clave de identidad de foto/gráfico: misma URL = mismo archivo (como FO-EO-04)."""
    return str(url or "").strip()


def _memoria_regs_txt(nums: List[Any]) -> str:
    parts: List[str] = []
    for n in nums:
        if n is None or n == "":
            continue
        s = str(n).strip()
        if s and s not in parts:
            parts.append(s)
    return ", ".join(parts)


def _memoria_registros_en_orden_detalle(registros: Optional[List[dict]]) -> List[dict]:
    """Filas de registro de la tabla de detalle, sin las filas de subtotal.

    Mismo criterio que ``_memoria_plan_filas_detalle``: tramo según su abscisa
    mínima y, dentro del tramo, abscisa inicial, abscisa final y número.
    """
    return [
        p["reg"]
        for p in _memoria_plan_filas_detalle(registros)
        if p.get("kind") == "reg" and isinstance(p.get("reg"), dict)
    ]


def _dedupe_fotos_memoria(registros: List[dict]) -> List[Dict[str, Any]]:
    """Una foto por URL única, en el orden de la tabla de detalle.

    La foto compartida se ubica en el primero de sus registros según ese
    orden. El pie lista todos los números asociados, en el mismo recorrido.
    """
    order: List[str] = []
    by_key: Dict[str, Dict[str, Any]] = {}
    for r in _memoria_registros_en_orden_detalle(registros):
        url = _memoria_norm_media_url(r.get("foto_url"))
        if not url:
            continue
        if url not in by_key:
            by_key[url] = {
                "foto_url": url,
                "foto_numero": r.get("foto_numero"),
                "numeros_registro": [],
                "observacion": (r.get("observacion") or "").strip(),
            }
            order.append(url)
        entry = by_key[url]
        nr = r.get("numero_registro")
        if nr is not None and str(nr).strip() != "":
            s = str(nr).strip()
            if s not in [str(x) for x in entry["numeros_registro"]]:
                entry["numeros_registro"].append(nr)
        if entry.get("foto_numero") in (None, "") and r.get("foto_numero") not in (None, ""):
            entry["foto_numero"] = r.get("foto_numero")
        if not entry.get("observacion"):
            entry["observacion"] = (r.get("observacion") or "").strip()
    return [by_key[k] for k in order]


def _dedupe_graficos_memoria(registros: List[dict]) -> List[Dict[str, Any]]:
    """Un gráfico por URL única, en el orden de la tabla de detalle.

    El gráfico compartido se ubica en el primero de sus registros según ese
    orden. Dentro de un mismo registro se conserva el orden del historial.
    """
    order: List[str] = []
    by_key: Dict[str, Dict[str, Any]] = {}
    for r in _memoria_registros_en_orden_detalle(registros):
        for g in _lista_graficos_memoria_registro(r):
            url = _memoria_norm_media_url(g.get("grafico_url"))
            if not url:
                continue
            if url not in by_key:
                by_key[url] = {
                    "grafico_url": url,
                    "grafico_numero": g.get("grafico_numero"),
                    "numeros_registro": [],
                    "observacion": (g.get("observacion") or "").strip(),
                }
                order.append(url)
            entry = by_key[url]
            nr = g.get("numero_registro")
            if nr is not None and str(nr).strip() != "":
                s = str(nr).strip()
                if s not in [str(x) for x in entry["numeros_registro"]]:
                    entry["numeros_registro"].append(nr)
            if entry.get("grafico_numero") in (None, "") and g.get("grafico_numero") not in (None, ""):
                entry["grafico_numero"] = g.get("grafico_numero")
            if not entry.get("observacion"):
                entry["observacion"] = (g.get("observacion") or "").strip()
    return [by_key[k] for k in order]


def _memoria_media_caption_top(kind: str, numero: object, nums: List[Any]) -> str:
    label = "Foto" if kind == "foto" else "Gráfico"
    regs = _memoria_regs_txt(nums)
    num_s = "" if numero in (None, "") else str(numero)
    if regs:
        return f"{label} {num_s} — Reg. {regs}".strip()
    return f"{label} {num_s}".strip()


def _memoria_media_caption_obs(entry: dict) -> str:
    """Descripción del pie: relaciona registros; si hay obs del primer reg, la usa truncada."""
    regs = _memoria_regs_txt(entry.get("numeros_registro") or [])
    obs = (entry.get("observacion") or "").strip()
    if regs and len((entry.get("numeros_registro") or [])) > 1:
        base = f"Regs. {regs}"
        if obs:
            return f"{base} · {obs}"
        return base
    return obs


def _fill_memoria_excel_ws(
    ws,
    contrato: dict,
    sub: dict,
    corte: dict,
    item_info: dict,
    registros: List[dict],
    firma_cfg: Optional[Dict[str, Any]],
    *,
    conc_meta: Optional[Dict[str, Any]] = None,
    pie_fotos_contexto: Optional[str] = None,
    aprobo_interventoria_desde_config: bool = False,
    sin_validacion_sub: bool = False,
) -> None:
    """Hoja CC-SUB-002 / CC-SEM-002 / CC-MES-002: encabezado, detalle, total, fotos, firmas.

    Entradas (longitud/ancho/espesor/cantidad) como valores; CANT TOT y total del ítem como fórmulas.
    """
    fc = firma_cfg or {}
    elaboro_n = str(fc.get("elaboro_nombre") or "").strip() or "—"
    elaboro_c = str(fc.get("elaboro_cargo") or "").strip() or "—"
    reviso_n = str(fc.get("reviso_nombre") or "").strip() or "—"
    reviso_c = str(fc.get("reviso_cargo") or "").strip() or "—"
    if aprobo_interventoria_desde_config:
        aprobo_emp = str(fc.get("aprobo_nombre") or "").strip() or "—"
        aprobo_rep = str(fc.get("aprobo_cargo") or "").strip() or "—"
    else:
        aprobo_emp = str(sub.get("razon_social") or "").strip() or "—"
        aprobo_rep = str(sub.get("nombre_contacto") or "").strip() or "—"

    thin = Side(style="thin", color="9CA3AF")
    bd = Border(left=thin, right=thin, top=thin, bottom=thin)
    fill_bar = PatternFill("solid", fgColor="E5E7EB")
    fill_th = PatternFill("solid", fgColor="F3F4F6")
    fill_tot = PatternFill("solid", fgColor="E5E7EB")
    lbl_font = Font(size=8, color="64748B")

    # 10 columnas: N°, Abscisas, Infraestructura, Long, Ancho, Esp, Cant, Cant Tot, Enlace, Observación
    for i, w in enumerate([5, 14, 12, 8, 8, 8, 8, 10, 18, 28], start=1):
        ws.column_dimensions[get_column_letter(i)].width = w

    corte_lbl = _corte_consecutivo_fmt(corte)
    periodo = f"{_fd(corte.get('fecha_inicio'))} — {_fd(corte.get('fecha_fin'))}"
    cap_val = _capitulo_memoria(item_info, registros) or "—"

    titulo_h = "RESUMEN ACTIVIDADES CONCILIACIÓN CORTE SUBCONTRATISTA"
    codigo_h = "CC-SUB-002"
    if conc_meta:
        titulo_h = str(conc_meta.get("titulo") or titulo_h)
        codigo_h = str(conc_meta.get("codigo") or codigo_h)

    desc_txt = str(item_info.get("item_descripcion") or "").strip()
    it_num = str(item_info.get("item_numero") or "—")
    it_und = str(item_info.get("unidad") or "—")
    val_font = Font(size=9, bold=True, color="1A1A2E")
    # Vertical centrado en todo el formato; horizontal se conserva por celda.
    align_lv = Alignment(wrap_text=True, vertical="center", horizontal="left")
    align_ctr = Alignment(horizontal="center", vertical="center", wrap_text=True)
    _EXCEL_ROW_STD = 15.0

    if _memoria_es_banda_mes_3filas(conc_meta, codigo_h):
        # Encabezado institucional = PDF: logo A1:B2 | título C1:I2 | código J1:J2
        # Filas 1–2 a altura estándar de fila.
        ws.merge_cells("A1:B2")
        ws["A1"].alignment = align_ctr
        ws["A1"].border = bd
        # A1:B2 = 2×15 pt ≈ 40 px de alto; logo contain con margen (sin recorte).
        _excel_try_add_logo_contratista(
            ws, contrato, anchor="A1", max_h_px=28, max_w_px=110, inset_px=3
        )
        ws.merge_cells("C1:I2")
        ws["C1"] = f"{_MEMORIA_MES_TITULO_L1}\n{_MEMORIA_MES_TITULO_L2}"
        ws["C1"].font = Font(bold=True, size=10, color="111827")
        ws["C1"].alignment = align_ctr
        ws["C1"].border = bd
        ws.merge_cells("J1:J2")
        ws["J1"] = str(codigo_h or CODIGO_FORMATO_CCD_CC_MES_002)
        ws["J1"].font = Font(bold=True, size=11, color="1E40AF")
        ws["J1"].alignment = align_ctr
        ws["J1"].border = bd
        ws.row_dimensions[1].height = _EXCEL_ROW_STD
        ws.row_dimensions[2].height = _EXCEL_ROW_STD
        for cc in (1, 3, 10):
            ws.cell(row=1, column=cc).border = bd

        # Fila 3: CONTRATO A:B | OBJETO C:H | ACTA RPO I | PERÍODO J
        cells3 = _memoria_mes_3filas_id_cells(conc_meta)
        ctr_lab, ctr_val = cells3[0][0], cells3[0][1]
        obj_lab, obj_val = cells3[1][0], cells3[1][1]
        acta_lab, acta_val = cells3[2][0], cells3[2][1]
        per_lab, per_val = cells3[3][0], cells3[3][1]
        # Si meta no trae objeto, usar el del contrato vivo.
        if obj_val in (None, "", "—"):
            obj_val = str((contrato or {}).get("objeto") or "").strip() or "—"
        if ctr_val in (None, "", "—"):
            ctr_val = str((contrato or {}).get("numero") or "").strip() or "—"

        ws.merge_cells("A3:B3")
        ws["A3"] = _memoria_celda_etiqueta_valor(ctr_lab or "CONTRATO", ctr_val)
        ws["A3"].font = val_font
        ws["A3"].alignment = align_lv
        ws.merge_cells("C3:H3")
        ws["C3"] = _memoria_celda_etiqueta_valor(obj_lab or "OBJETO", obj_val)
        ws["C3"].font = Font(size=9, color="1A1A2E")
        ws["C3"].alignment = align_lv
        ws["I3"] = _memoria_celda_etiqueta_valor(acta_lab or "ACTA RPO", acta_val)
        ws["I3"].font = val_font
        ws["I3"].alignment = align_lv
        ws["J3"] = _memoria_celda_etiqueta_valor(per_lab or "PERÍODO", per_val)
        ws["J3"].font = val_font
        ws["J3"].alignment = align_lv
        ws.row_dimensions[3].height = _excel_row_height_objeto_banda(obj_val)
        for cc in (1, 3, 9, 10):
            ws.cell(row=3, column=cc).border = bd

        # Fila 4: CAPÍTULO (A–H) | ÍTEM (I) | UNIDAD (J)
        ws.merge_cells("A4:H4")
        ws["A4"] = _memoria_celda_etiqueta_valor("CAPÍTULO", cap_val)
        ws["A4"].font = val_font
        ws["A4"].alignment = align_lv
        ws["I4"] = _memoria_celda_etiqueta_valor("ÍTEM", it_num)
        ws["I4"].font = val_font
        ws["I4"].alignment = align_lv
        ws["J4"] = _memoria_celda_etiqueta_valor("UNIDAD", it_und)
        ws["J4"].font = val_font
        ws["J4"].alignment = align_lv
        ws.row_dimensions[4].height = _excel_row_height_wrapped_text(
            _memoria_celda_etiqueta_valor("CAPÍTULO", cap_val),
            chars_per_line=70,
            line_pt=15.0,
            min_pt=15.0,
            padding_pt=1.0,
        )
        for cc in (1, 9, 10):
            ws.cell(row=4, column=cc).border = bd

        # Fila 5: DESCRIPCIÓN a todo el ancho (A–J)
        ws.merge_cells("A5:J5")
        ws["A5"] = _memoria_celda_etiqueta_valor("DESCRIPCIÓN", desc_txt or "—")
        ws["A5"].font = Font(size=9, color="1A1A2E")
        ws["A5"].alignment = align_lv
        ws["A5"].border = bd
        ws.row_dimensions[5].height = _excel_row_height_desc_banda_completa(desc_txt)
    else:
        ws.merge_cells("A1:J1")
        c = ws["A1"]
        c.value = titulo_h
        c.font = Font(bold=True, size=12)
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

        ws.merge_cells("A2:J2")
        ws["A2"] = f"{codigo_h} · CCD · Memoria por ítem"
        ws["A2"].font = Font(bold=True, size=10, color="1E40AF")
        ws["A2"].alignment = Alignment(horizontal="center")

        if conc_meta:
            cells = _memoria_cells_con_capitulo(list(conc_meta.get("cells") or []), cap_val)
        else:
            cells = _memoria_cells_con_capitulo(
                [
                    ("CONTRATO", str(contrato.get("numero") or "—")),
                    ("SUB CONTRATISTA", str(sub.get("razon_social") or "—")),
                    ("CORTE No.", corte_lbl),
                    ("PERÍODO", periodo),
                ],
                cap_val,
            )
        while len(cells) < 5:
            cells.append(("", ""))
        ws["A3"] = str(cells[0][0] or "")
        ws["A3"].font = lbl_font
        ws.merge_cells("B3:C3")
        ws["B3"] = str(cells[0][1] or "—")
        ws["D3"] = str(cells[1][0] or "")
        ws["D3"].font = lbl_font
        ws.merge_cells("E3:F3")
        ws["E3"] = str(cells[1][1] or "—")
        ws["G3"] = str(cells[2][0] or "")
        ws["G3"].font = lbl_font
        ws.merge_cells("H3:J3")
        ws["H3"] = str(cells[2][1] or "—")
        ws["A4"] = str(cells[3][0] or "")
        ws["A4"].font = lbl_font
        ws.merge_cells("B4:E4")
        ws["B4"] = str(cells[3][1] or "—")
        ws["F4"] = str(cells[4][0] or "")
        ws["F4"].font = lbl_font
        ws.merge_cells("G4:J4")
        ws["G4"] = str(cells[4][1] or "—")
        for rr, cols in ((3, (1, 2, 4, 5, 7, 8)), (4, (1, 2, 6, 7))):
            for cc in cols:
                ws.cell(row=rr, column=cc).border = bd

        ws["A5"], ws["B5"] = "ÍTEM", it_num
        ws.merge_cells("B5:C5")
        ws["D5"] = "DESCRIPCIÓN"
        ws["D5"].font = lbl_font
        ws.merge_cells("E5:H5")
        ws["E5"] = desc_txt
        ws["E5"].alignment = Alignment(wrap_text=True, vertical="top")
        ws.row_dimensions[5].height = _excel_row_height_wrapped_text(desc_txt)
        ws["I5"] = "UNIDAD"
        ws["I5"].font = lbl_font
        ws["J5"] = it_und
        for cc in (1, 2, 4, 5, 9, 10):
            ws.cell(row=5, column=cc).border = bd
            ws.cell(row=5, column=cc).alignment = Alignment(
                wrap_text=(cc == 5), vertical="top"
            )
    if sin_validacion_sub:
        _excel_leyenda_sin_validacion_sub(ws, ncols=10, row=6)
    r0 = 7
    ws.merge_cells(start_row=r0, start_column=1, end_row=r0, end_column=10)
    bar = ws.cell(row=r0, column=1, value="DETALLE DE CANTIDADES APROBADAS")
    bar.fill = fill_bar
    bar.font = Font(bold=True, size=9)
    bar.alignment = Alignment(horizontal="center", vertical="center")
    bar.border = bd

    try:
        from sicoe_varilla import sicoe_headers_medicion_para_regs
        hdr_info = sicoe_headers_medicion_para_regs(registros or [])
        hdr = [
            "N°",
            "ABSCISAS",
            "INFRAESTRUCTURA",
            hdr_info.get("long") or "LONG",
            hdr_info.get("col2") or "ANCHO",
            hdr_info.get("col3") or "ESP",
            hdr_info.get("cant") or "CANT",
            hdr_info.get("cant_tot") or "CANT TOT",
            "ENLACE",
            "OBSERVACIÓN",
        ]
    except Exception:
        hdr = [
            "N°",
            "ABSCISAS",
            "INFRAESTRUCTURA",
            "LONG",
            "ANCHO",
            "ESP",
            "CANT",
            "CANT TOT",
            "ENLACE",
            "OBSERVACIÓN",
        ]
    hr = r0 + 1
    for col, h in enumerate(hdr, start=1):
        cell = ws.cell(row=hr, column=col, value=h)
        cell.fill = fill_th
        cell.font = Font(bold=True, size=8)
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = bd

    data_row = hr + 1
    plan = _memoria_plan_filas_detalle(registros)
    unidad_item = str(item_info.get("unidad") or "").strip()
    fill_sub = PatternFill("solid", fgColor="DBEAFE")
    row = data_row
    # (excel_row, es_varilla) — H = fórmula ROUND(producto); totales = SUM(H).
    data_h_meta: List[Tuple[int, bool]] = []
    reg_parity = 0
    from sicoe_cantidad_redondeo import (
        decimales_cantidad_por_unidad as _dec_cant_u,
        redondear_peso_kg_m as _r_peso,
        unidad_es_ha as _u_ha,
    )
    from informes_formatos_numericos import EXCEL_FMT_CANT_HA as _FMT_CANT_HA
    from informes_formatos_numericos import EXCEL_FMT_DIM_HA as _FMT_DIM_HA
    _fmt_dim = _FMT_DIM_HA if _u_ha(unidad_item) else _EXCEL_NUM_FMT_DIM
    _fmt_cant = _FMT_CANT_HA if _u_ha(unidad_item) else _EXCEL_NUM_FMT_CANT
    for entry in plan:
        if entry.get("kind") == "reg":
            r = entry["reg"]
            obs = r.get("observacion") or ""
            fn = r.get("foto_numero")
            if fn:
                obs = f"{obs} [Foto {fn}]".strip()
            obs = _descripcion_memoria_compacta(obs)
            links = _memoria_enlaces_soporte(r)
            infra = _memoria_infraestructura_txt(r)
            es_var = False
            try:
                from sicoe_varilla import sicoe_es_varilla_registro as _esv
                es_var = _esv(r)
            except Exception:
                es_var = False
            uni_row = r.get("unidad") or unidad_item
            if es_var:
                # Ancho = kg/m (factor visible); Espesor vacío; Ø en diametro_varilla.
                from sicoe_varilla import sicoe_peso_factor_varilla as _peso_vis
                peso_vis = _peso_vis(
                    ancho=r.get("ancho"),
                    peso_kg_m=r.get("peso_kg_m"),
                    diametro_varilla=r.get("diametro_varilla"),
                )
                col2_val = _r_peso(peso_vis)
                col3_val = None
            else:
                col2_val = _excel_dim_redondeada(r.get("ancho"), uni_row)
                col3_val = _excel_dim_redondeada(r.get("espesor"), uni_row)
            # Dims = valores redondeados (lo que se ve). CANT TOT = fórmula del producto.
            vals = [
                r.get("numero_registro"),
                _memoria_abscisas_txt(r),
                infra or "—",
                _excel_dim_redondeada(r.get("longitud"), uni_row),
                col2_val,
                col3_val,
                _excel_dim_redondeada(r.get("cantidad"), uni_row),
                None,  # H se escribe con fórmula abajo
                None,  # Enlace
                (obs or "")[:500],
            ]
            nd_cant = int(_dec_cant_u(uni_row))
            neg_desc = bool(r.get("descuento_tuberia_catalogo_id"))
            for col, v in enumerate(vals, start=1):
                if col == 8:
                    cell = ws.cell(
                        row=row,
                        column=col,
                        value=_excel_formula_cantidad_total(
                            row,
                            es_varilla=bool(es_var),
                            ndigits=nd_cant,
                            negativo=neg_desc,
                        ),
                    )
                    cell.border = bd
                    cell.font = Font(size=8)
                    cell.alignment = Alignment(horizontal="right", vertical="center")
                    cell.number_format = _fmt_cant
                    continue
                if col == 9:
                    cell = ws.cell(row=row, column=col)
                    cell.border = bd
                    _excel_write_enlaces_soporte(cell, links)
                    continue
                cell = ws.cell(row=row, column=col, value=v)
                cell.border = bd
                cell.font = Font(size=8)
                if col in (4, 5, 6, 7):
                    # Dimensiones / Ancho(kg/m) (valor ya redondeado = factor real)
                    cell.alignment = Alignment(horizontal="right", vertical="center")
                    if es_var and col == 5:
                        cell.number_format = "0.000"  # Ancho = kg/m
                    else:
                        cell.number_format = _fmt_dim
                elif col == 10:
                    cell.alignment = Alignment(wrap_text=True, vertical="center")
                else:
                    cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            # Altura de detalle: comportamiento previo (sin fijar row_dimensions;
            # el ajuste exacto aplica solo a Objeto/Descripción del encabezado).
            if reg_parity % 2 == 0:
                for col in range(1, 11):
                    ws.cell(row=row, column=col).fill = PatternFill("solid", fgColor="F8FAFC")
            data_h_meta.append((row, bool(es_var)))
            reg_parity += 1
            row += 1
            continue

        # Subtotal por tramo = SUM de CANT TOT (celdas H) del tramo
        tramo = str(entry.get("tramo") or "—")
        n_regs = len(entry.get("regs") or [])
        tramo_meta = data_h_meta[-n_regs:] if n_regs else []
        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=7)
        lab = ws.cell(row=row, column=1, value=f"Total tramo {tramo}")
        lab.font = Font(bold=True, size=8)
        lab.alignment = Alignment(horizontal="right", vertical="center")
        lab.fill = fill_sub
        lab.border = bd
        for cc in range(2, 8):
            ws.cell(row=row, column=cc).border = bd
            ws.cell(row=row, column=cc).fill = fill_sub
        c_sub = ws.cell(row=row, column=8, value=_excel_formula_total_cantidad_filas(tramo_meta))
        c_sub.font = Font(bold=True, size=8)
        c_sub.alignment = Alignment(horizontal="right", vertical="center")
        c_sub.number_format = _fmt_cant
        c_sub.border = bd
        c_sub.fill = fill_sub
        c_und = ws.cell(row=row, column=9, value=unidad_item or None)
        c_und.font = Font(bold=True, size=8)
        c_und.alignment = Alignment(horizontal="left", vertical="center")
        c_und.border = bd
        c_und.fill = fill_sub
        c_obs = ws.cell(row=row, column=10, value=None)
        c_obs.border = bd
        c_obs.fill = fill_sub
        row += 1

    tot_r = row
    ws.merge_cells(start_row=tot_r, start_column=1, end_row=tot_r, end_column=7)
    ws.cell(row=tot_r, column=1, value="CANTIDAD TOTAL DEL ÍTEM").alignment = Alignment(
        horizontal="right", vertical="center"
    )
    ws.cell(row=tot_r, column=1).font = Font(bold=True, size=9)
    # Total ítem = SUM de CANT TOT de todas las filas (igual a sumar filas visibles).
    tot_formula = _excel_formula_total_cantidad_filas(data_h_meta)
    c_tot = ws.cell(row=tot_r, column=8, value=tot_formula)
    c_tot.font = Font(bold=True, size=9)
    c_tot.alignment = Alignment(horizontal="right")
    c_tot.number_format = _fmt_cant
    c_tot.border = bd
    c_tot.fill = fill_tot
    c_lab = ws.cell(row=tot_r, column=1)
    c_lab.border = bd
    c_lab.fill = fill_tot
    for cc in range(2, 8):
        ws.cell(row=tot_r, column=cc).border = bd
        ws.cell(row=tot_r, column=cc).fill = fill_tot
    c_und_tot = ws.cell(row=tot_r, column=9, value=unidad_item or None)
    c_und_tot.font = Font(bold=True, size=9)
    c_und_tot.alignment = Alignment(horizontal="left", vertical="center")
    c_und_tot.border = bd
    c_und_tot.fill = fill_tot
    c_e = ws.cell(row=tot_r, column=10)
    c_e.border = bd
    c_e.fill = fill_tot

    fotos = _dedupe_fotos_memoria(registros)
    graficos = _dedupe_graficos_memoria(registros)
    fr = tot_r + 2
    ws.merge_cells(start_row=fr, start_column=1, end_row=fr, end_column=10)
    cap_foto = f"REGISTRO FOTOGRÁFICO — ÍTEM {item_info.get('item_numero', '')} | Corte No. {corte.get('consecutivo', '')}"
    if conc_meta and (pie_fotos_contexto or "").strip():
        cap_foto = f"REGISTRO FOTOGRÁFICO — ÍTEM {item_info.get('item_numero', '')} | {pie_fotos_contexto}"
    fb = ws.cell(row=fr, column=1, value=cap_foto)
    fb.fill = fill_bar
    fb.font = Font(bold=True, size=9)
    fb.alignment = Alignment(horizontal="center", vertical="center")
    fb.border = bd

    fhdr = fr + 1
    ws.cell(row=fhdr, column=1, value="Regs.").fill = fill_th
    ws.cell(row=fhdr, column=1).font = Font(bold=True, size=8)
    ws.cell(row=fhdr, column=1).border = bd
    ws.cell(row=fhdr, column=2, value="Foto N°").fill = fill_th
    ws.cell(row=fhdr, column=2).font = Font(bold=True, size=8)
    ws.cell(row=fhdr, column=2).border = bd
    ws.merge_cells(start_row=fhdr, start_column=3, end_row=fhdr, end_column=7)
    c3 = ws.cell(row=fhdr, column=3, value="Enlace / URL")
    c3.fill = fill_th
    c3.font = Font(bold=True, size=8)
    c3.alignment = Alignment(horizontal="center", vertical="center")
    c3.border = bd
    ws.merge_cells(start_row=fhdr, start_column=8, end_row=fhdr, end_column=10)
    c9 = ws.cell(row=fhdr, column=8, value="Observación")
    c9.fill = fill_th
    c9.font = Font(bold=True, size=8)
    c9.alignment = Alignment(horizontal="center", vertical="center")
    c9.border = bd

    pr = fhdr + 1
    if not fotos:
        ws.merge_cells(start_row=pr, start_column=1, end_row=pr, end_column=10)
        sf = ws.cell(row=pr, column=1, value="Sin fotos en este ítem.")
        sf.font = Font(size=8, italic=True, color="64748B")
        sf.alignment = Alignment(horizontal="left")
        sf.border = bd
        pr += 1
    else:
        for r in fotos:
            fu = (r.get("foto_url") or "").strip()
            regs_txt = _memoria_regs_txt(r.get("numeros_registro") or [])
            obs_f = _descripcion_memoria_compacta((_memoria_media_caption_obs(r) or "")[:300])
            ws.cell(row=pr, column=1, value=regs_txt).border = bd
            ws.cell(row=pr, column=2, value=r.get("foto_numero")).border = bd
            ws.merge_cells(start_row=pr, start_column=3, end_row=pr, end_column=7)
            fu_cell = fu if len(fu) < 8000 else fu[:7990] + "…"
            lc = ws.cell(row=pr, column=3, value=fu_cell)
            lc.font = Font(size=8, color="0563C1", underline="single")
            if fu.startswith(("http://", "https://")):
                lc.hyperlink = fu
            lc.alignment = Alignment(wrap_text=True, vertical="top")
            lc.border = bd
            ws.merge_cells(start_row=pr, start_column=8, end_row=pr, end_column=10)
            oc = ws.cell(row=pr, column=8, value=obs_f)
            oc.font = Font(size=8)
            oc.alignment = Alignment(wrap_text=True, vertical="top")
            oc.border = bd
            pr += 1

    # Registro gráfico (solo si hay gráficos asociados; una fila por URL única).
    if graficos:
        gr = pr + 1
        ws.merge_cells(start_row=gr, start_column=1, end_row=gr, end_column=10)
        cap_gr = f"REGISTRO GRÁFICO — ÍTEM {item_info.get('item_numero', '')} | Corte No. {corte.get('consecutivo', '')}"
        if conc_meta and (pie_fotos_contexto or "").strip():
            cap_gr = f"REGISTRO GRÁFICO — ÍTEM {item_info.get('item_numero', '')} | {pie_fotos_contexto}"
        gb = ws.cell(row=gr, column=1, value=cap_gr)
        gb.fill = fill_bar
        gb.font = Font(bold=True, size=9)
        gb.alignment = Alignment(horizontal="center", vertical="center")
        gb.border = bd
        ghdr = gr + 1
        ws.cell(row=ghdr, column=1, value="Regs.").fill = fill_th
        ws.cell(row=ghdr, column=1).font = Font(bold=True, size=8)
        ws.cell(row=ghdr, column=1).border = bd
        ws.cell(row=ghdr, column=2, value="Gráfico N°").fill = fill_th
        ws.cell(row=ghdr, column=2).font = Font(bold=True, size=8)
        ws.cell(row=ghdr, column=2).border = bd
        ws.merge_cells(start_row=ghdr, start_column=3, end_row=ghdr, end_column=7)
        gc3 = ws.cell(row=ghdr, column=3, value="Enlace / URL")
        gc3.fill = fill_th
        gc3.font = Font(bold=True, size=8)
        gc3.alignment = Alignment(horizontal="center", vertical="center")
        gc3.border = bd
        ws.merge_cells(start_row=ghdr, start_column=8, end_row=ghdr, end_column=10)
        gc9 = ws.cell(row=ghdr, column=8, value="Observación")
        gc9.fill = fill_th
        gc9.font = Font(bold=True, size=8)
        gc9.alignment = Alignment(horizontal="center", vertical="center")
        gc9.border = bd
        pr = ghdr + 1
        for g in graficos:
            gu = (g.get("grafico_url") or "").strip()
            regs_txt = _memoria_regs_txt(g.get("numeros_registro") or [])
            obs_g = _descripcion_memoria_compacta((_memoria_media_caption_obs(g) or "")[:300])
            ws.cell(row=pr, column=1, value=regs_txt).border = bd
            ws.cell(row=pr, column=2, value=g.get("grafico_numero")).border = bd
            ws.merge_cells(start_row=pr, start_column=3, end_row=pr, end_column=7)
            gu_cell = gu if len(gu) < 8000 else gu[:7990] + "…"
            lc = ws.cell(row=pr, column=3, value=gu_cell)
            lc.font = Font(size=8, color="0563C1", underline="single")
            if gu.startswith(("http://", "https://")):
                lc.hyperlink = gu
            lc.alignment = Alignment(wrap_text=True, vertical="top")
            lc.border = bd
            ws.merge_cells(start_row=pr, start_column=8, end_row=pr, end_column=10)
            oc = ws.cell(row=pr, column=8, value=obs_g)
            oc.font = Font(size=8)
            oc.alignment = Alignment(wrap_text=True, vertical="top")
            oc.border = bd
            pr += 1

    sr = pr + 1
    ws.merge_cells(start_row=sr, start_column=1, end_row=sr, end_column=10)
    ws.cell(row=sr, column=1, value="FIRMAS").fill = fill_bar
    ws.cell(row=sr, column=1).font = Font(bold=True, size=9)
    ws.cell(row=sr, column=1).alignment = Alignment(horizontal="center")
    ws.cell(row=sr, column=1).border = bd

    fr0 = sr + 1
    ws.cell(row=fr0, column=1, value="Elaboró:").font = Font(size=8, bold=True)
    ws.merge_cells(start_row=fr0, start_column=2, end_row=fr0, end_column=4)
    ws.cell(row=fr0, column=2, value=f"{elaboro_n}\n{elaboro_c}").alignment = Alignment(wrap_text=True)
    ws.cell(row=fr0, column=2).font = Font(size=8)
    ws.cell(row=fr0, column=5, value="Revisó:").font = Font(size=8, bold=True)
    ws.merge_cells(start_row=fr0, start_column=6, end_row=fr0, end_column=8)
    ws.cell(row=fr0, column=6, value=f"{reviso_n}\n{reviso_c}").alignment = Alignment(wrap_text=True)
    ws.cell(row=fr0, column=6).font = Font(size=8)
    lbl_apro = "Aprobó (interventoría):" if aprobo_interventoria_desde_config else "Aprobó (subcontratista):"
    txt_apro = f"{aprobo_emp}\n{aprobo_rep}" if aprobo_interventoria_desde_config else f"{aprobo_emp}\nRepresentante: {aprobo_rep}"
    # 10 cols: Elaboró A|B–D · Revisó E|F–H · Aprobó I|J (valor en J; etiqueta en I).
    ws.cell(row=fr0, column=9, value=lbl_apro).font = Font(size=8, bold=True)
    ws.cell(row=fr0, column=10, value=txt_apro).alignment = Alignment(wrap_text=True)
    ws.cell(row=fr0, column=10).font = Font(size=8)
    for cc in (1, 2, 5, 6, 9, 10):
        ws.cell(row=fr0, column=cc).border = bd

    gen_r = fr0 + 2
    ws.merge_cells(start_row=gen_r, start_column=1, end_row=gen_r, end_column=10)
    gen_cell = ws.cell(
        row=gen_r,
        column=1,
        value=f"Generado: {_informe_generado_display()}",
    )
    gen_cell.font = Font(size=7, color="64748B", italic=True)
    gen_cell.alignment = Alignment(horizontal="left", vertical="center")

    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = 9
    ws.print_options.horizontalCentered = True
    return tot_r


def _memoria_item_excel_bytes(
    contrato: dict,
    sub: dict,
    corte: dict,
    item_info: dict,
    registros: List[dict],
    firma_cfg: Optional[Dict[str, Any]],
    *,
    sin_validacion_sub: bool = False,
) -> bytes:
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = _excel_sheet_name(item_info.get("item_numero"))
    _fill_memoria_excel_ws(
        ws,
        contrato,
        sub,
        corte,
        item_info,
        registros,
        firma_cfg,
        sin_validacion_sub=sin_validacion_sub,
    )
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _memoria_corte_completo_excel_bytes(
    contrato_id: int,
    corte_id: int,
    numeros: List[str],
    current_user: dict,
    firma_cfg: Optional[Dict[str, Any]],
    *,
    solo_aprobados: bool = True,
    sin_validacion: bool = False,
) -> bytes:
    wb = Workbook()
    first = True
    for item_numero in numeros:
        ctx = _contexto_memoria_item(
            contrato_id,
            corte_id,
            item_numero,
            current_user,
            item_exacto=True,
            solo_aprobados=solo_aprobados,
            sin_validacion=sin_validacion,
        )
        contrato = ctx["contrato"]
        sub = ctx["sub"]
        corte = ctx["corte"]
        item_info = ctx["item_info"]
        registros = ctx["registros"]
        sin_val = bool(ctx.get("sin_validacion"))
        if first:
            ws = wb.active
            assert ws is not None
            ws.title = _excel_unique_sheet_name(wb, item_info.get("item_numero"))
            _fill_memoria_excel_ws(
                ws,
                contrato,
                sub,
                corte,
                item_info,
                registros,
                firma_cfg,
                sin_validacion_sub=sin_val,
            )
            first = False
        else:
            ws = wb.create_sheet(title=_excel_unique_sheet_name(wb, item_info.get("item_numero")))
            _fill_memoria_excel_ws(
                ws,
                contrato,
                sub,
                corte,
                item_info,
                registros,
                firma_cfg,
                sin_validacion_sub=sin_val,
            )
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _cc_sem_002_item_excel_bytes(
    contrato_id: int,
    semana_id: int,
    item_numero: str,
    current_user: dict,
) -> bytes:
    """Excel CC-SEM-002 por ítem: misma fuente que el PDF semanal."""
    ctx = _contexto_cc_sem_002_item(contrato_id, semana_id, item_numero, current_user)
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = _excel_sheet_name(ctx["item_info"].get("item_numero"))
    _fill_memoria_excel_ws(
        ws,
        ctx["contrato"],
        ctx["sub"],
        ctx["corte"],
        ctx["item_info"],
        ctx["registros"],
        ctx["firma_cfg"],
        conc_meta=ctx["conc_meta"],
        pie_fotos_contexto=ctx["pie_fotos_contexto"],
        aprobo_interventoria_desde_config=True,
    )
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _cc_sem_002_semana_completo_excel_bytes(contrato_id: int, semana_id: int, current_user: dict) -> bytes:
    """Excel CC-SEM-002: una hoja por ítem (misma lógica que PDF completo)."""
    if not _semana_pertenece_contrato(contrato_id, semana_id):
        raise HTTPException(404, "Semana no encontrada en este contrato")
    reg_agg = fetch_registros_conciliacion(_sb, contrato_id, semana_id=semana_id)
    items_agg, _total = aggregate_items_conciliacion(reg_agg)
    _sort_items_corte_por_item_numero_asc(items_agg)
    numeros = [
        (it.get("item_numero") or "").strip()
        for it in items_agg
        if (it.get("item_numero") or "").strip()
    ]
    if not numeros:
        raise HTTPException(404, "No hay registros en esta semana para generar memorias")

    contrato = _row(
        "contratos",
        "numero, objeto, contratista, nit, interventoria, logo_contratista",
        id=contrato_id,
    )
    if not contrato:
        raise HTTPException(404, "Contrato no encontrado")
    sm = _row("so_semanas", "numero_semana, fecha_inicio, fecha_fin", id=semana_id) or {}
    nsem = sm.get("numero_semana")
    fi = str(sm.get("fecha_inicio") or "—")
    ff = str(sm.get("fecha_fin") or "—")
    conc_meta = {
        "titulo": "RESUMEN ACTIVIDADES — CONCILIACIÓN SEMANAL (INTERVENTORÍA–CONTRATISTA)",
        "codigo": CODIGO_FORMATO_CCD_CC_SEM_002,
        "cells": [
            ("CONTRATO", str(contrato.get("numero") or "")),
            ("SEMANA", f"N° {nsem}"),
            ("VIGENCIA", f"{fi} — {ff}"),
            ("REFERENCIA", "Cantidades ejecutadas — conciliación"),
        ],
    }
    fmt = CODIGO_FORMATO_CCD_CC_SEM_002
    firma_cfg = _get_firma_cfg_para_documento(contrato_id, fmt, contexto_tipo="semana", contexto_id=semana_id)
    sub, corte = _sub_corte_dummy_memoria()
    pie = f"Semana N° {nsem} · {fi} — {ff}"

    wb = Workbook()
    first = True
    for inum in numeros:
        registros = fetch_registros_memoria_conciliacion(
            _sb, contrato_id, inum, semana_id=semana_id, item_exacto=True
        )
        if not registros:
            continue
        item_info = _item_info_desde_registros(registros, inum)
        if first:
            ws = wb.active
            assert ws is not None
            ws.title = _excel_unique_sheet_name(wb, item_info.get("item_numero"))
            _fill_memoria_excel_ws(
                ws,
                contrato,
                sub,
                corte,
                item_info,
                registros,
                firma_cfg,
                conc_meta=conc_meta,
                pie_fotos_contexto=pie,
                aprobo_interventoria_desde_config=True,
            )
            first = False
        else:
            ws = wb.create_sheet(title=_excel_unique_sheet_name(wb, item_info.get("item_numero")))
            _fill_memoria_excel_ws(
                ws,
                contrato,
                sub,
                corte,
                item_info,
                registros,
                firma_cfg,
                conc_meta=conc_meta,
                pie_fotos_contexto=pie,
                aprobo_interventoria_desde_config=True,
            )
    if first:
        raise HTTPException(404, "No hay registros aprobados por ítem en esta semana")
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _cc_mes_002_item_excel_bytes(
    contrato_id: int,
    acta_id: int,
    item_numero: str,
    current_user: dict,
    *,
    nivel_aprobacion: Optional[int] = None,
) -> bytes:
    """Excel CC-MES-002 por ítem: misma fuente que el PDF mensual."""
    ctx = _contexto_cc_mes_002_item(
        contrato_id, acta_id, item_numero, current_user, nivel_aprobacion=nivel_aprobacion
    )
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = _excel_sheet_name(ctx["item_info"].get("item_numero"))
    _fill_memoria_excel_ws(
        ws,
        ctx["contrato"],
        ctx["sub"],
        ctx["corte"],
        ctx["item_info"],
        ctx["registros"],
        ctx["firma_cfg"],
        conc_meta=ctx["conc_meta"],
        pie_fotos_contexto=ctx["pie_fotos_contexto"],
        aprobo_interventoria_desde_config=True,
    )
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _cc_mes_002_acta_completo_excel_bytes(
    contrato_id: int,
    acta_id: int,
    current_user: dict,
    *,
    nivel_aprobacion: Optional[int] = None,
) -> bytes:
    """Excel CC-MES-002: una hoja por ítem (misma fuente de datos que PDF completo)."""
    datos = _datos_cc_mes_002_acta_completo(
        contrato_id, acta_id, current_user, nivel_aprobacion=nivel_aprobacion
    )
    numeros = datos["numeros"]
    by_item = datos["by_item"]
    if not numeros:
        raise HTTPException(404, "No hay registros en esta acta para generar memorias")
    contrato = datos["contrato"]
    conc_meta = datos["conc_meta"]
    firma_cfg = datos["firma_cfg"]
    sub, corte = _sub_corte_dummy_memoria()
    pie = datos["pie"]

    wb = Workbook()
    first = True
    for inum in numeros:
        registros = by_item.get(inum) or []
        if not registros:
            continue
        item_info = _item_info_desde_registros(registros, inum)
        if first:
            ws = wb.active
            assert ws is not None
            ws.title = _excel_unique_sheet_name(wb, item_info.get("item_numero"))
            _fill_memoria_excel_ws(
                ws,
                contrato,
                sub,
                corte,
                item_info,
                registros,
                firma_cfg,
                conc_meta=conc_meta,
                pie_fotos_contexto=pie,
                aprobo_interventoria_desde_config=True,
            )
            first = False
        else:
            ws = wb.create_sheet(title=_excel_unique_sheet_name(wb, item_info.get("item_numero")))
            _fill_memoria_excel_ws(
                ws,
                contrato,
                sub,
                corte,
                item_info,
                registros,
                firma_cfg,
                conc_meta=conc_meta,
                pie_fotos_contexto=pie,
                aprobo_interventoria_desde_config=True,
            )
    if first:
        raise HTTPException(404, "No hay registros aprobados por ítem en esta acta")
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _ccd_hex_to_excel_rgb(h: str, default: str = "E8E8E8") -> str:
    t = _sanitize_ccd_hex_color(h, "#" + default).lstrip("#")
    return t if len(t) == 6 else default


def _fill_corte_sub_001_excel_ws(
    ws,
    contrato: dict,
    sub: dict,
    corte: dict,
    items: List[dict],
    total_costo: float,
    usuario_nombre: str,
    usuario_cargo: str,
    firma_cfg: Optional[Dict[str, Any]],
    *,
    resumen_4cols: Optional[Dict[str, Any]] = None,
    otros_conceptos: Optional[List[dict]] = None,
    memoria_links: Optional[Dict[str, Dict[str, Any]]] = None,
    incluir_norma_tecnica: bool = False,
    sin_validacion_sub: bool = False,
    titulo_documento: Optional[str] = None,
    codigo_ccd: Optional[str] = None,
    c3_label: str = "SUBCONTRATISTA",
    c3_value: Optional[str] = None,
    c4_label: str = "CORTE",
    c4_value: Optional[str] = None,
    periodo_label: str = "PERÍODO DEL CORTE",
    aprobo_label: str = "Aprobó (subcontratista):",
    presente_desde_cantidad_acta: bool = False,
) -> None:
    """Hoja CC-SUB-001: encabezado tipo PDF, ítems 4 bloques, resumen 4 cols formulado, firmas.

    Sin columna Capítulo: ítems agrupados con fila Subtotal {capítulo}.
    Si `memoria_links` está presente, la cantidad Presente acta es siempre la
    fórmula ``=ROUND('memoria'!H{tot},2)`` (total de la pestaña de memoria).
    El valor Presente es ``ROUND(cant×VU,0)``. Acumulado/saldo/subtotales y el
    resumen de conciliación siguen formulados.
    ``presente_desde_cantidad_acta`` solo ajusta encabezado/firmas del mensual
    (Acta RPO / interventoría); no sustituye la fórmula del Presente.

    Con `incluir_norma_tecnica` (informe mensual) se inserta NORMA TÉCNICA
    entre UND y V. UNIT. y el resto de columnas se corre un lugar.
    """
    import corte_sub_conciliacion as csc

    fc = firma_cfg or {}
    codigo_doc = (codigo_ccd or "").strip() or CODIGO_FORMATO_CCD_CC_SUB_001
    est = _merge_estilo_pdf(fc.get("estilo_pdf"), codigo_doc)
    thead_bg = _ccd_hex_to_excel_rgb(est.get("thead_bg"), "E8E8E8")
    row_even = _ccd_hex_to_excel_rgb(est.get("row_even_bg"), "F8FAFC")
    row_odd = _ccd_hex_to_excel_rgb(est.get("row_odd_bg"), "FFFFFF")
    blk_bg = "DBEAFE"
    cap_sub_bg = _ccd_hex_to_excel_rgb(est.get("capitulo_subtotal_bg"), "93C5FD")

    elaboro_n = str(fc.get("elaboro_nombre") or "").strip() or "—"
    elaboro_c = str(fc.get("elaboro_cargo") or "").strip() or "—"
    reviso_n = str(fc.get("reviso_nombre") or "").strip() or "—"
    reviso_c = str(fc.get("reviso_cargo") or "").strip() or "—"
    aprobo_emp = str(sub.get("razon_social") or "").strip() or "—"
    if presente_desde_cantidad_acta:
        # Mensual: firma de interventoría desde config CCD, no razón social del "sub" sintético.
        aprobo_emp = str(fc.get("aprobo_nombre") or aprobo_emp).strip() or "—"
    aprobo_rep = str(sub.get("nombre_contacto") or "").strip() or "—"
    if presente_desde_cantidad_acta:
        aprobo_rep = str(fc.get("aprobo_cargo") or aprobo_rep).strip() or "—"

    thin = Side(style="thin", color="9CA3AF")
    bd = Border(left=thin, right=thin, top=thin, bottom=thin)
    fill_bar = PatternFill("solid", fgColor="E5E7EB")
    fill_th = PatternFill("solid", fgColor=thead_bg)
    fill_blk = PatternFill("solid", fgColor=blk_bg)
    fill_hdr = PatternFill("solid", fgColor="1E3A8A")
    fill_cap_sub = PatternFill("solid", fgColor=cap_sub_bg)
    # Informe mensual: NORMA TÉCNICA entre UND y V. UNIT. corre valor/cantidad +1.
    norma_shift = 1 if incluir_norma_tecnica else 0
    ncols = _CC_SUB_001_NCOLS + norma_shift
    id_cols = _CC_SUB_001_ID_COLS + norma_shift
    col_vu = 4 + norma_shift
    col_cant_act = 5 + norma_shift
    col_val_act = 6 + norma_shift
    col_cant_pres = 7 + norma_shift
    col_val_pres = 8 + norma_shift
    col_cant_acum = 9 + norma_shift
    col_val_acum = 10 + norma_shift
    col_cant_saldo = 11 + norma_shift
    col_val_saldo = 12 + norma_shift
    L_vu = get_column_letter(col_vu)
    L_cant_act = get_column_letter(col_cant_act)
    L_act = get_column_letter(col_val_act)
    L_cant_pres = get_column_letter(col_cant_pres)
    L_pres = get_column_letter(col_val_pres)
    L_cant_acum = get_column_letter(col_cant_acum)
    L_acum = get_column_letter(col_val_acum)
    L_cant_saldo = get_column_letter(col_cant_saldo)
    L_saldo = get_column_letter(col_val_saldo)

    def _link_for_item(it: dict) -> Optional[Dict[str, Any]]:
        if not memoria_links:
            return None
        inum = str(it.get("item_numero") or "").strip()
        cap = str(it.get("capitulo") or "").strip()
        origen = str(it.get("capitulo_origen") or "").strip()
        # El capítulo (u origen NP) desambigua el mismo código en dos capítulos.
        # No caer al ítem suelto si hay capítulo: evita Presente de otra memoria.
        claves = []
        if origen and inum:
            claves.append(f"{origen}||{inum}")
        if cap and inum:
            claves.append(f"{cap}||{inum}")
        if inum and not cap and not origen:
            claves.append(inum)
        for key in claves:
            if key in memoria_links:
                return memoria_links[key]
        return None

    # ÍTEM, DESCRIPCIÓN, UND, [NORMA], V.UNIT. + 4 bloques cant/valor.
    widths = [8, 36, 6, 11, 9, 12, 9, 12, 9, 12, 9, 12]
    if incluir_norma_tecnica:
        widths.insert(3, 18)
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = w

    fecha_gen = _fmt_informe_fecha_generacion()
    corte_lbl = _corte_consecutivo_fmt(corte)
    nit_raw = str(contrato.get("nit") or "").strip()
    contratista_val = str(contrato.get("contratista") or "—")
    if nit_raw:
        contratista_val = f"{contratista_val} (NIT: {nit_raw})"
    periodo = f"{_fd(corte.get('fecha_inicio'))} — {_fd(corte.get('fecha_fin'))}"
    meta_c3 = c3_value if c3_value is not None else str(sub.get("razon_social") or "—")
    meta_c4 = c4_value if c4_value is not None else corte_lbl
    titulo_doc = (titulo_documento or "").strip() or "INFORME CORTE DE SUB CONTRATISTA"
    periodo_lbl = (periodo_label or "").strip() or "PERÍODO DEL CORTE"
    firma_aprobo_lbl = (aprobo_label or "").strip() or "Aprobó (subcontratista):"

    # ── Encabezado tipo PDF: logo | título | código ──────────────────────────
    ws.merge_cells(start_row=1, start_column=1, end_row=2, end_column=3)
    logo_c = ws.cell(row=1, column=1, value="LOGO")
    logo_c.font = Font(size=9, color="94A3B8", italic=True)
    logo_c.alignment = Alignment(horizontal="center", vertical="center")
    for r in (1, 2):
        for c in range(1, 4):
            ws.cell(row=r, column=c).border = bd

    ws.merge_cells(start_row=1, start_column=4, end_row=2, end_column=8)
    t1 = ws.cell(row=1, column=4, value=titulo_doc)
    t1.font = Font(bold=True, size=12)
    t1.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    for r in (1, 2):
        for c in range(4, 9):
            ws.cell(row=r, column=c).border = bd

    ws.merge_cells(start_row=1, start_column=9, end_row=1, end_column=ncols)
    t2 = ws.cell(row=1, column=9, value=codigo_doc)
    t2.font = Font(bold=True, size=14, color="1E40AF")
    t2.alignment = Alignment(horizontal="center", vertical="center")
    ws.merge_cells(start_row=2, start_column=9, end_row=2, end_column=ncols)
    t2b = ws.cell(row=2, column=9, value="CCD · ClaraCore")
    t2b.font = Font(bold=True, size=9, color="1E40AF")
    t2b.alignment = Alignment(horizontal="center", vertical="center")
    for c in range(9, ncols + 1):
        ws.cell(row=1, column=c).border = bd
        ws.cell(row=2, column=c).border = bd

    def _meta_quad(row: int, pairs: list) -> None:
        for label, value, c1, c2 in pairs:
            lab = ws.cell(row=row, column=c1, value=label)
            lab.font = Font(size=7, bold=True, color="374151")
            lab.alignment = Alignment(horizontal="left", vertical="bottom")
            lab.border = bd
            if c2 > c1 + 1:
                ws.merge_cells(start_row=row, start_column=c1 + 1, end_row=row, end_column=c2)
            val = ws.cell(row=row, column=c1 + 1, value=value if value is not None else "—")
            val.font = Font(size=8)
            val.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
            for c in range(c1 + 1, c2 + 1):
                ws.cell(row=row, column=c).border = bd

    _meta_quad(3, [
        ("CONTRATO", str(contrato.get("numero") or "—"), 1, 3),
        ("FECHA", fecha_gen, 4, 6),
        (c3_label, meta_c3, 7, 9),
        (c4_label, meta_c4, 10, ncols),
    ])
    _meta_quad(4, [
        ("CONTRATISTA", contratista_val, 1, 7),
        ("INTERVENTORÍA", str(contrato.get("interventoria") or "—"), 8, ncols),
    ])
    ws.merge_cells(start_row=5, start_column=1, end_row=5, end_column=ncols)
    per = ws.cell(row=5, column=1, value=f"{periodo_lbl}: {periodo}")
    per.font = Font(size=8, bold=True)
    per.alignment = Alignment(horizontal="left", vertical="center")
    for c in range(1, ncols + 1):
        ws.cell(row=5, column=c).border = bd

    if sin_validacion_sub:
        _excel_leyenda_sin_validacion_sub(ws, ncols=ncols, row=6)

    # ── Cabecera ítems (2 filas) — sin CAP. ───────────────────────────────────
    hr, hr2 = 7, 8
    id_headers = ["ÍTEM", "DESCRIPCIÓN", "UND"]
    if incluir_norma_tecnica:
        id_headers.append("NORMA TÉCNICA")
    id_headers.append("V. UNIT.")
    for col, h in enumerate(id_headers, start=1):
        ws.merge_cells(start_row=hr, start_column=col, end_row=hr2, end_column=col)
        cell = ws.cell(row=hr, column=col, value=h)
        cell.fill = fill_th
        cell.font = Font(bold=True, size=7)
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = bd
        ws.cell(row=hr2, column=col).border = bd
        ws.cell(row=hr2, column=col).fill = fill_th

    bloques = [
        (col_cant_act, col_val_act, "ACTUALIZADAS", True),
        (col_cant_pres, col_val_pres, "PRESENTE ACTA", False),
        (col_cant_acum, col_val_acum, "ACUMULADO", True),
        (col_cant_saldo, col_val_saldo, "SALDO", False),
    ]
    for c1, c2, titulo, alt in bloques:
        ws.merge_cells(start_row=hr, start_column=c1, end_row=hr, end_column=c2)
        cell = ws.cell(row=hr, column=c1, value=titulo)
        cell.fill = fill_blk if alt else fill_th
        cell.font = Font(bold=True, size=7)
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = bd
        ws.cell(row=hr, column=c2).border = bd
        for subcol, sublab in ((c1, "Cant."), (c2, "Valor")):
            sc = ws.cell(row=hr2, column=subcol, value=sublab)
            sc.fill = fill_blk if alt else fill_th
            sc.font = Font(bold=True, size=7)
            sc.alignment = Alignment(horizontal="center", vertical="center")
            sc.border = bd

    data0 = hr2 + 1
    plan = _cc_sub_001_plan_filas_capitulo(list(items or []))
    presente_valor_rows: List[int] = []
    act_valor_rows: List[int] = []
    acum_valor_rows: List[int] = []
    saldo_valor_rows: List[int] = []
    # Filas de subtotal por capítulo (Costo Directo = suma de estas, no de ítems)
    cap_subtotal_rows: List[int] = []
    # Filas de ítem del capítulo en curso (para fórmulas de subtotal)
    cap_item_rows: List[int] = []
    row = data0
    for entry in plan:
        kind = entry[0]
        if kind == "subcap":
            _, cap_name, _sums = entry
            label = f"Subtotal {cap_name}" if cap_name and cap_name != "—" else "Subtotal"
            ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=id_cols)
            lab = ws.cell(row=row, column=1, value=label)
            lab.font = Font(size=7, bold=True)
            lab.alignment = Alignment(horizontal="left", vertical="center", wrap_text=False)
            lab.fill = fill_cap_sub
            for col in range(1, id_cols + 1):
                ws.cell(row=row, column=col).border = bd
                ws.cell(row=row, column=col).fill = fill_cap_sub

            # Cant vacías + Valor = SUM(rango) de ítems del capítulo (nunca celda+celda)
            for col, letter, rows, key in (
                (col_cant_act, None, None, None),
                (col_val_act, L_act, cap_item_rows, "valor_actualizadas"),
                (col_cant_pres, None, None, None),
                (col_val_pres, L_pres, cap_item_rows, "valor_presente"),
                (col_cant_acum, None, None, None),
                (col_val_acum, L_acum, cap_item_rows, "valor_acumulado"),
                (col_cant_saldo, None, None, None),
                (col_val_saldo, L_saldo, cap_item_rows, "valor_saldo"),
            ):
                cell = ws.cell(row=row, column=col)
                cell.border = bd
                cell.fill = fill_cap_sub
                if letter and rows is not None:
                    cell.value = (
                        _excel_sum_rows_formula(letter, rows)
                        if rows
                        else float(_sums.get(key) or 0)
                    )
                    cell.number_format = _EXCEL_NUM_FMT_MONEY
                    cell.font = Font(size=7, bold=True)
                    cell.alignment = Alignment(horizontal="right", vertical="center")
                else:
                    cell.value = None
            cap_subtotal_rows.append(row)
            cap_item_rows = []
            row += 1
            continue

        _, it, idx = entry
        desc = str(it.get("item_descripcion", "") or "").strip()
        sin_p = bool(it.get("sin_precio"))
        if sin_p:
            desc = f"⚠ SIN PRECIO SUB · {desc}".strip()
        bg = "FEF3C7" if sin_p else (row_even if idx % 2 == 0 else row_odd)
        fill = PatternFill("solid", fgColor=bg)

        from sicoe_cantidad_redondeo import excel_round as _er_fill

        cant_act = float(
            _er_fill(_excel_num_or_blank(it.get("cant_actualizadas", it.get("cantidad"))) or 0.0, 2)
        )
        cant_pres = float(
            _er_fill(_excel_num_or_blank(it.get("cant_presente", it.get("cantidad"))) or 0.0, 2)
        )
        cant_ant = float(_er_fill(_excel_num_or_blank(it.get("cant_acum_anterior")) or 0.0, 2))
        vu_num = _excel_num_or_blank(it.get("vlr_unitario_sub"))
        if sin_p or vu_num is None:
            vu_num = 0.0

        id_vals = [it.get("item_numero", ""), desc, it.get("unidad", "")]
        if incluir_norma_tecnica:
            norma = str(it.get("norma_tecnica") or it.get("especificacion_tecnica") or "").strip()
            id_vals.append(norma or None)
        id_vals.append(vu_num)
        for col, v in enumerate(id_vals, start=1):
            cell = ws.cell(row=row, column=col, value=v)
            cell.border = bd
            cell.font = Font(size=7, bold=(sin_p and col == col_vu), color="B45309" if sin_p and col == col_vu else "000000")
            cell.fill = fill
            if col == 2:
                cell.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)
            elif incluir_norma_tecnica and col == 4:
                cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
            elif col == col_vu:
                cell.alignment = Alignment(horizontal="right", vertical="center")
                cell.number_format = "#,##0.00"
            else:
                cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

        c_e = ws.cell(row=row, column=col_cant_act, value=cant_act)
        c_e.border = bd; c_e.font = Font(size=7); c_e.fill = fill
        c_e.alignment = Alignment(horizontal="right", vertical="center")
        c_e.number_format = _EXCEL_NUM_FMT_CANT

        if it.get("valor_actualizadas_literal"):
            valor_act_cell = float(_er_fill(_sf(it.get("valor_actualizadas")), 0))
        else:
            valor_act_cell = _excel_formula_valor_cant_vu(f"{L_cant_act}{row}", f"{L_vu}{row}")
        c_f = ws.cell(row=row, column=col_val_act, value=valor_act_cell)
        c_f.border = bd; c_f.font = Font(size=7); c_f.fill = fill
        c_f.alignment = Alignment(horizontal="right", vertical="center"); c_f.number_format = _EXCEL_NUM_FMT_MONEY
        act_valor_rows.append(row)

        c_g = ws.cell(row=row, column=col_cant_pres, value=cant_pres)
        link = _link_for_item(it)
        if link and link.get("sheet") and link.get("tot_row"):
            sh = str(link["sheet"]).replace("'", "''")
            # Cadena única: Presente = ROUND(total H de memoria, 2).
            # Al cambiar una dimensión en la pestaña, se recalcula memoria → Presente → valor/acum/saldo.
            c_g.value = f"=ROUND('{sh}'!H{int(link['tot_row'])},2)"
            if presente_desde_cantidad_acta:
                try:
                    c_g.hyperlink = f"#'{sh}'!A1"
                except Exception:
                    pass
        c_g.border = bd; c_g.font = Font(size=7); c_g.fill = fill
        c_g.alignment = Alignment(horizontal="right", vertical="center")
        c_g.number_format = _EXCEL_NUM_FMT_CANT

        c_h = ws.cell(row=row, column=col_val_pres, value=_excel_formula_valor_cant_vu(f"{L_cant_pres}{row}", f"{L_vu}{row}"))
        c_h.border = bd; c_h.font = Font(size=7); c_h.fill = fill
        c_h.alignment = Alignment(horizontal="right", vertical="center"); c_h.number_format = _EXCEL_NUM_FMT_MONEY
        presente_valor_rows.append(row)

        c_i = ws.cell(row=row, column=col_cant_acum, value=f"=ROUND({L_cant_pres}{row}+{cant_ant},2)")
        c_i.border = bd; c_i.font = Font(size=7); c_i.fill = fill
        c_i.alignment = Alignment(horizontal="right", vertical="center")
        c_i.number_format = _EXCEL_NUM_FMT_CANT

        c_j = ws.cell(row=row, column=col_val_acum, value=_excel_formula_valor_cant_vu(f"{L_cant_acum}{row}", f"{L_vu}{row}"))
        c_j.border = bd; c_j.font = Font(size=7); c_j.fill = fill
        c_j.alignment = Alignment(horizontal="right", vertical="center"); c_j.number_format = _EXCEL_NUM_FMT_MONEY
        acum_valor_rows.append(row)

        c_k = ws.cell(row=row, column=col_cant_saldo, value=f"=ROUND({L_cant_act}{row}-{L_cant_acum}{row},2)")
        c_k.border = bd; c_k.font = Font(size=7); c_k.fill = fill
        c_k.alignment = Alignment(horizontal="right", vertical="center")
        c_k.number_format = _EXCEL_NUM_FMT_CANT

        c_l = ws.cell(row=row, column=col_val_saldo, value=_excel_formula_valor_cant_vu(f"{L_cant_saldo}{row}", f"{L_vu}{row}"))
        c_l.border = bd; c_l.font = Font(size=7); c_l.fill = fill
        c_l.alignment = Alignment(horizontal="right", vertical="center"); c_l.number_format = _EXCEL_NUM_FMT_MONEY
        saldo_valor_rows.append(row)

        cap_item_rows.append(row)
        row += 1

    tot_r = row
    if not plan:
        ws.merge_cells(start_row=tot_r, start_column=1, end_row=tot_r, end_column=ncols)
        emp = ws.cell(
            row=tot_r,
            column=1,
            value="Sin ítems con cantidad en Actualizadas, Presente acta o Acumulado para este filtro.",
        )
        emp.font = Font(size=8, italic=True, color="64748B")
        emp.border = bd
        tot_r += 1

    # Costo Directo = suma de subtotales por capítulo (no suma celda a celda de ítems).

    def _sum_formula(rows: List[int], col_letter: str, fallback: float) -> object:
        if rows:
            return _excel_sum_rows_formula(col_letter, rows)
        return float(fallback or 0)

    # ── Resumen 4 columnas ──────────────────────────────────────────────────
    r4 = resumen_4cols or {}
    lineas = list(r4.get("lineas") or [])
    aiu_ant = r4.get("aiu_anterior") or {}
    otros_ant = float(r4.get("total_otros_anterior") or 0)
    anticipo_val = float((r4.get("amortizacion") or {}).get("anticipo_entregado") or 0)
    amort_ant = float((r4.get("amortizacion") or {}).get("amortizado_anterior") or 0)

    res_start = tot_r + 1
    ws.merge_cells(start_row=res_start, start_column=1, end_row=res_start, end_column=ncols)
    rh = ws.cell(row=res_start, column=1, value="RESUMEN DE CONCILIACIÓN")
    rh.fill = fill_hdr
    rh.font = Font(bold=True, size=9, color="FFFFFF")
    rh.alignment = Alignment(horizontal="left", vertical="center")
    for c in range(1, ncols + 1):
        ws.cell(row=res_start, column=c).border = bd
        ws.cell(row=res_start, column=c).fill = fill_hdr

    hdr_r = res_start + 1
    # Label en columnas de identificación; valores bajo las columnas Valor de cada bloque.
    ws.merge_cells(start_row=hdr_r, start_column=1, end_row=hdr_r, end_column=id_cols)
    h0 = ws.cell(row=hdr_r, column=1, value="Concepto")
    h0.font = Font(bold=True, size=7)
    h0.fill = fill_blk
    h0.border = bd
    for c in range(1, id_cols + 1):
        ws.cell(row=hdr_r, column=c).fill = fill_blk
        ws.cell(row=hdr_r, column=c).border = bd
    for col, title in (
        (col_cant_act, ""),
        (col_val_act, "Actualizadas"),
        (col_cant_pres, ""),
        (col_val_pres, "Presente acta"),
        (col_cant_acum, ""),
        (col_val_acum, "Acumulado"),
        (col_cant_saldo, ""),
        (col_val_saldo, "Saldo"),
    ):
        cell = ws.cell(row=hdr_r, column=col, value=title or None)
        cell.font = Font(bold=True, size=7)
        cell.fill = fill_blk
        cell.border = bd
        cell.alignment = Alignment(horizontal="center", vertical="center")

    row_by_key: Dict[str, int] = {}

    cur = hdr_r + 1
    ant_map = {
        "cd": float(aiu_ant.get("costo_directo") or 0),
        "a": float(aiu_ant.get("valor_administracion") or 0),
        "i": float(aiu_ant.get("valor_imprevistos") or 0),
        "u": float(aiu_ant.get("valor_utilidad") or 0),
        "iva": float(aiu_ant.get("valor_iva_utilidad") or 0),
        "cd_aiu": float(aiu_ant.get("costo_directo_mas_aiu") or 0),
    }

    pct_by_key = {}
    for ln in lineas:
        if ln.get("pct") is not None:
            pct_by_key[ln["key"]] = float(ln["pct"])

    def _money_cell(row, col, value, *, bold=False, fill=None, color=None):
        cell = ws.cell(row=row, column=col, value=value)
        cell.border = bd
        cell.font = Font(size=7, bold=bold, color=color or "000000")
        cell.alignment = Alignment(horizontal="right", vertical="center")
        if isinstance(value, (int, float)) or (isinstance(value, str) and value.startswith("=")):
            cell.number_format = _EXCEL_NUM_FMT_MONEY
        if fill:
            cell.fill = fill
        return cell

    cds = (resumen_4cols or {}).get("cd_bloques") or {}
    for ln in lineas:
        key = ln.get("key")
        label = ln.get("label") or csc.label_linea_resumen_4cols(ln)
        vals = ln.get("valores") or {}
        strong = bool(ln.get("strong"))
        if key == "gran_total":
            bg = PatternFill("solid", fgColor="1E40AF")
            font_color = "FFFFFF"
        elif key == "cd_aiu":
            bg = PatternFill("solid", fgColor="DBEAFE")
            font_color = "000000"
        elif key == "sub_amort":
            bg = PatternFill("solid", fgColor="FEF3C7")
            font_color = "000000"
        elif key == "amort":
            bg = PatternFill("solid", fgColor="FFFBEB")
            font_color = "000000"
        else:
            bg = PatternFill("solid", fgColor="FFFFFF")
            font_color = "000000"

        ws.merge_cells(start_row=cur, start_column=1, end_row=cur, end_column=id_cols)
        lab = ws.cell(row=cur, column=1, value=label)
        lab.font = Font(size=7, bold=strong or key == "gran_total", color=font_color)
        lab.fill = bg
        lab.border = bd
        lab.alignment = Alignment(horizontal="left", vertical="center")
        for c in range(1, id_cols + 1):
            ws.cell(row=cur, column=c).fill = bg
            ws.cell(row=cur, column=c).border = bd

        for col in (col_cant_act, col_cant_pres, col_cant_acum, col_cant_saldo):
            cell = ws.cell(row=cur, column=col, value="")
            cell.border = bd
            cell.fill = bg

        row_by_key[key] = cur
        saldo_f = f"={L_act}{cur}-{L_acum}{cur}"

        if key == "cd":
            # Suma de subtotales por capítulo (no suma celda a celda de ítems)
            formulas = {
                col_val_act: _sum_formula(cap_subtotal_rows, L_act, cds.get("actualizadas") or 0),
                col_val_pres: _sum_formula(cap_subtotal_rows, L_pres, cds.get("presente") or total_costo or 0),
                col_val_acum: _sum_formula(cap_subtotal_rows, L_acum, cds.get("acumulado") or 0),
                col_val_saldo: saldo_f,
            }
        elif key in ("a", "i", "u"):
            pct = pct_by_key.get(key, 0.0) / 100.0
            cd_r = row_by_key.get("cd", cur)
            ant_c = ant_map.get(key, 0.0)
            formulas = {
                col_val_act: f"=ROUND({L_act}{cd_r}*{pct},0)",
                col_val_pres: f"=ROUND({L_pres}{cd_r}*{pct},0)",
                col_val_acum: f"={L_pres}{cur}+{ant_c}",
                col_val_saldo: saldo_f,
            }
        elif key == "iva":
            pct = pct_by_key.get("iva", 0.0) / 100.0
            u_r = row_by_key.get("u", cur)
            ant_c = ant_map.get("iva", 0.0)
            formulas = {
                col_val_act: f"=ROUND({L_act}{u_r}*{pct},0)",
                col_val_pres: f"=ROUND({L_pres}{u_r}*{pct},0)",
                col_val_acum: f"={L_pres}{cur}+{ant_c}",
                col_val_saldo: saldo_f,
            }
        elif key == "cd_aiu":
            refs = [row_by_key.get(k) for k in ("cd", "a", "i", "u", "iva")]
            refs = [r for r in refs if r]
            def _sum_col(letter):
                return "=" + "+".join(f"{letter}{r}" for r in refs) if refs else 0
            formulas = {
                col_val_act: _sum_col(L_act),
                col_val_pres: _sum_col(L_pres),
                col_val_acum: _sum_col(L_acum),
                col_val_saldo: saldo_f,
            }
        elif key == "amort":
            pct = pct_by_key.get("amort")
            cd_aiu_r = row_by_key.get("cd_aiu", cur)
            if pct is not None:
                bruto = f"ROUND({L_pres}{cd_aiu_r}*{float(pct)/100.0},0)"
                saldo_pend = max(0.0, anticipo_val - amort_ant)
                pres_f = f"=MIN({bruto},{saldo_pend})"
            else:
                pres_f = 0
            formulas = {
                col_val_act: anticipo_val,
                col_val_pres: pres_f,
                col_val_acum: f"={L_pres}{cur}+{amort_ant}",
                col_val_saldo: saldo_f,
            }
        elif key == "sub_amort":
            cd_aiu_r = row_by_key.get("cd_aiu", cur)
            am_r = row_by_key.get("amort", cur)
            formulas = {
                col_val_act: f"={L_act}{cd_aiu_r}-{L_act}{am_r}",
                col_val_pres: f"={L_pres}{cd_aiu_r}-{L_pres}{am_r}",
                col_val_acum: f"={L_acum}{cd_aiu_r}-{L_acum}{am_r}",
                col_val_saldo: saldo_f,
            }
        elif key == "otros":
            formulas = {
                col_val_act: None,
                col_val_pres: float(vals.get("presente") or 0),
                col_val_acum: f"={L_pres}{cur}+{otros_ant}",
                col_val_saldo: None,
            }
        elif key == "gran_total":
            sub_r = row_by_key.get("sub_amort", cur)
            ot_r = row_by_key.get("otros", cur)
            formulas = {
                col_val_act: f"={L_act}{sub_r}",
                col_val_pres: f"={L_pres}{sub_r}+{L_pres}{ot_r}" if ot_r else f"={L_pres}{sub_r}",
                col_val_acum: f"={L_acum}{sub_r}+{L_acum}{ot_r}" if ot_r else f"={L_acum}{sub_r}",
                col_val_saldo: saldo_f,
            }
        else:
            formulas = {
                col_val_act: vals.get("actualizadas"),
                col_val_pres: vals.get("presente"),
                col_val_acum: vals.get("acumulado"),
                col_val_saldo: vals.get("saldo"),
            }

        for col in (col_val_act, col_val_pres, col_val_acum, col_val_saldo):
            v = formulas.get(col)
            if v is None:
                cell = ws.cell(row=cur, column=col, value="—")
                cell.border = bd
                cell.fill = bg
                cell.font = Font(size=7, color=font_color)
                cell.alignment = Alignment(horizontal="center", vertical="center")
            else:
                _money_cell(cur, col, v, bold=strong or key == "gran_total", fill=bg, color=font_color)

        if key == "sub_amort" and (otros_conceptos or []):
            cur += 1
            ws.merge_cells(start_row=cur, start_column=1, end_row=cur, end_column=ncols)
            d0 = ws.cell(row=cur, column=1, value="Detalle otros conceptos (presente)")
            d0.font = Font(size=7, bold=True)
            d0.fill = PatternFill("solid", fgColor="F3F4F6")
            for c in range(1, ncols + 1):
                ws.cell(row=cur, column=c).border = bd
                ws.cell(row=cur, column=c).fill = PatternFill("solid", fgColor="F3F4F6")
            for oc in (otros_conceptos or []):
                cur += 1
                det = f'{oc.get("descripcion") or "—"} · {oc.get("unidad") or "—"} · {_fn(oc.get("cantidad"))} · {_fm(oc.get("valor_unitario"))}'
                ws.merge_cells(start_row=cur, start_column=1, end_row=cur, end_column=id_cols)
                ws.cell(row=cur, column=1, value=det).font = Font(size=6)
                for c in range(1, id_cols + 1):
                    ws.cell(row=cur, column=c).border = bd
                for col in range(id_cols + 1, ncols + 1):
                    cell = ws.cell(
                        row=cur,
                        column=col,
                        value=float(oc.get("costo_total") or 0) if col == col_val_pres else "—",
                    )
                    cell.border = bd
                    if col == col_val_pres:
                        cell.number_format = _EXCEL_NUM_FMT_MONEY
                        cell.alignment = Alignment(horizontal="right", vertical="center")
                        cell.font = Font(size=7)
                    else:
                        cell.alignment = Alignment(horizontal="center", vertical="center")
                        cell.font = Font(size=7, color="94A3B8")

        cur += 1

    # ── Firmas ──────────────────────────────────────────────────────────────
    sr = cur + 1
    ws.merge_cells(start_row=sr, start_column=1, end_row=sr, end_column=ncols)
    ws.cell(row=sr, column=1, value="FIRMAS").fill = fill_bar
    ws.cell(row=sr, column=1).font = Font(bold=True, size=9)
    ws.cell(row=sr, column=1).alignment = Alignment(horizontal="center")
    for c in range(1, ncols + 1):
        ws.cell(row=sr, column=c).border = bd

    def firma_block(r: int, lab: str, txt: str) -> None:
        ws.cell(row=r, column=1, value=lab).font = Font(size=8, bold=True)
        ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=ncols)
        c = ws.cell(row=r, column=2, value=txt)
        c.font = Font(size=8)
        c.alignment = Alignment(wrap_text=True, vertical="top")
        ws.cell(row=r, column=1).border = bd
        c.border = bd

    firma_block(sr + 1, "Elaboró:", f"{elaboro_n}\n{elaboro_c}")
    firma_block(sr + 2, "Revisó:", f"{reviso_n}\n{reviso_c}")
    if presente_desde_cantidad_acta:
        firma_aprobo_txt = f"{aprobo_emp}\n{aprobo_rep}"
    else:
        firma_aprobo_txt = f"{aprobo_emp}\nRepresentante: {aprobo_rep}"
    firma_block(sr + 3, firma_aprobo_lbl, firma_aprobo_txt)

    foot_r = sr + 5
    ws.merge_cells(start_row=foot_r, start_column=1, end_row=foot_r, end_column=ncols)
    pie_periodo = "Período del acta" if presente_desde_cantidad_acta else "Período del corte"
    pie = ws.cell(
        row=foot_r,
        column=1,
        value=f"{pie_periodo}: {periodo} · Generado ClaraCore · {usuario_cargo} · {usuario_nombre}",
    )
    pie.font = Font(size=7, color="64748B")
    pie.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    pie.border = bd

    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = 1
    ws.print_options.horizontalCentered = True


def _corte_sub_001_excel_bytes(
    contrato: dict,
    sub: dict,
    corte: dict,
    items: List[dict],
    total_costo: float,
    usuario_nombre: str,
    usuario_cargo: str,
    firma_cfg: Optional[Dict[str, Any]],
    *,
    resumen_4cols: Optional[Dict[str, Any]] = None,
    otros_conceptos: Optional[List[dict]] = None,
    sin_validacion_sub: bool = False,
) -> bytes:
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "CC-SUB-001"
    _fill_corte_sub_001_excel_ws(
        ws,
        contrato,
        sub,
        corte,
        items,
        total_costo,
        usuario_nombre,
        usuario_cargo,
        firma_cfg,
        resumen_4cols=resumen_4cols,
        otros_conceptos=otros_conceptos,
        sin_validacion_sub=sin_validacion_sub,
    )
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _fill_cc_conc_001_excel_ws(
    ws,
    contrato: dict,
    items: List[dict],
    total_costo: float,
    usuario_nombre: str,
    usuario_cargo: str,
    firma_cfg: Optional[Dict[str, Any]],
    *,
    titulo_documento: str,
    codigo_ccd: str,
    c3_label: str,
    c3_value: str,
    c4_label: str,
    c4_value: str,
    pie_contexto: str,
    memoria_links: Optional[Dict[str, Dict[str, Any]]] = None,
) -> None:
    """Hoja tipo CC-SEM-001 / CC-MES-001: encabezado conciliación, tabla de ítems, subtotal, firmas interventoría.

    Si `memoria_links` está presente (clave = ítem o «capítulo||ítem»), la cantidad y el costo
    directo se escriben como fórmulas que referencian el total de la pestaña de memoria.
    """
    fc = firma_cfg or {}
    est = _merge_estilo_pdf(fc.get("estilo_pdf"), codigo_ccd)
    thead_bg = _ccd_hex_to_excel_rgb(est.get("thead_bg"), "E8E8E8")
    row_even = _ccd_hex_to_excel_rgb(est.get("row_even_bg"), "F8FAFC")
    row_odd = _ccd_hex_to_excel_rgb(est.get("row_odd_bg"), "FFFFFF")
    subtotal_bg = _ccd_hex_to_excel_rgb(est.get("subtotal_bg"), "DBEAFE")
    cap_sub_bg = _ccd_hex_to_excel_rgb(est.get("capitulo_subtotal_bg"), "93C5FD")
    use_formulas = bool(memoria_links)

    elaboro_n = str(fc.get("elaboro_nombre") or "").strip() or "—"
    elaboro_c = str(fc.get("elaboro_cargo") or "").strip() or "—"
    reviso_n = str(fc.get("reviso_nombre") or "").strip() or "—"
    reviso_c = str(fc.get("reviso_cargo") or "").strip() or "—"
    aprobo_n = str(fc.get("aprobo_nombre") or "").strip() or "—"
    aprobo_c = str(fc.get("aprobo_cargo") or "").strip() or "—"

    thin = Side(style="thin", color="9CA3AF")
    bd = Border(left=thin, right=thin, top=thin, bottom=thin)
    fill_bar = PatternFill("solid", fgColor="E5E7EB")
    fill_th = PatternFill("solid", fgColor=thead_bg)

    for i, w in enumerate([10, 9, 36, 8, 12, 11, 14], start=1):
        ws.column_dimensions[get_column_letter(i)].width = w

    def meta_row(r: int, label: str, value: object) -> None:
        ws.cell(row=r, column=1, value=label).font = Font(size=8, bold=True, color="374151")
        ws.cell(row=r, column=1).alignment = Alignment(vertical="center")
        ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=7)
        v = ws.cell(row=r, column=2, value=value if value is not None else "—")
        v.font = Font(size=8)
        v.alignment = Alignment(vertical="center", wrap_text=True)
        ws.cell(row=r, column=1).border = bd
        v.border = bd

    def _link_for_item(it: dict) -> Optional[Dict[str, Any]]:
        if not memoria_links:
            return None
        inum = str(it.get("item_numero") or "").strip()
        cap = str(it.get("capitulo") or "").strip()
        origen = str(it.get("capitulo_origen") or "").strip()
        # El capítulo (u origen NP) desambigua el mismo código en dos capítulos.
        # No caer al ítem suelto si hay capítulo: evita Presente de otra memoria.
        claves = []
        if origen and inum:
            claves.append(f"{origen}||{inum}")
        if cap and inum:
            claves.append(f"{cap}||{inum}")
        if inum and not cap and not origen:
            claves.append(inum)
        for key in claves:
            if key in memoria_links:
                return memoria_links[key]
        return None

    fecha_gen = _fmt_informe_fecha_generacion()
    nit_raw = str(contrato.get("nit") or "").strip()
    contratista_val = str(contrato.get("contratista") or "—")
    if nit_raw:
        contratista_val = f"{contratista_val} (NIT: {nit_raw})"

    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=7)
    t1 = ws.cell(row=1, column=1, value=str(titulo_documento or "").strip() or "—")
    t1.font = Font(bold=True, size=11)
    t1.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    t1.border = bd

    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=7)
    t2 = ws.cell(row=2, column=1, value=f"{codigo_ccd} · CCD · ClaraCore")
    t2.font = Font(bold=True, size=10, color="1E40AF")
    t2.alignment = Alignment(horizontal="center", vertical="center")
    t2.border = bd

    meta_row(3, "CONTRATO", str(contrato.get("numero") or "—"))
    meta_row(4, "FECHA", fecha_gen)
    meta_row(5, str(c3_label or "").strip() or "—", str(c3_value or "").strip() or "—")
    meta_row(6, str(c4_label or "").strip() or "—", str(c4_value or "").strip() or "—")
    meta_row(7, "CONTRATISTA", contratista_val)
    meta_row(8, "INTERVENTORÍA", str(contrato.get("interventoria") or "—"))

    r0 = 10
    ws.merge_cells(start_row=r0, start_column=1, end_row=r0, end_column=7)
    br = ws.cell(row=r0, column=1, value="CANTIDADES APROBADAS POR ÍTEM")
    br.fill = fill_bar
    br.font = Font(bold=True, size=9)
    br.alignment = Alignment(horizontal="center", vertical="center")
    br.border = bd

    hdr = [
        "CAPÍTULO",
        "ÍTEM",
        "DESCRIPCIÓN",
        "UNIDAD",
        "VALOR UNIT.",
        "CANTIDAD",
        "COSTO DIRECTO",
    ]
    hr = r0 + 1
    for col, h in enumerate(hdr, start=1):
        cell = ws.cell(row=hr, column=col, value=h)
        cell.fill = fill_th
        cell.font = Font(bold=True, size=8)
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = bd

    data0 = hr + 1
    item_list = list(items or [])
    row = data0
    data_idx = 0
    costo_item_rows: List[int] = []
    if not item_list:
        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=7)
        emp = ws.cell(row=row, column=1, value="Sin registros nivel 3 aprobados para este filtro.")
        emp.font = Font(size=8, italic=True, color="64748B")
        emp.alignment = Alignment(horizontal="left")
        emp.border = bd
        row += 1
    else:
        i = 0
        while i < len(item_list):
            cap = _capitulo_norm_conc(item_list[i])
            j = i
            sub_sum = 0.0
            cap_cost_rows: List[int] = []
            while j < len(item_list) and _capitulo_norm_conc(item_list[j]) == cap:
                it = item_list[j]
                cap_cell = (it.get("capitulo") or "").strip() or "—"
                desc = str(it.get("item_descripcion", "") or "").strip()
                vu = it.get("vlr_unitario")
                if vu is None:
                    vu = it.get("vlr_unitario_sub")
                bg = row_even if data_idx % 2 == 0 else row_odd
                link = _link_for_item(it) if use_formulas else None
                if link:
                    sheet_ref = _excel_quote_sheet_ref(link.get("sheet") or "")
                    tot_row = int(link.get("tot_row") or 0)
                    qty_val = f"={sheet_ref}!H{tot_row}" if tot_row else 0
                    vu_num = _excel_num_or_blank(vu)
                    if vu_num is None:
                        vu_num = 0.0
                    cost_val = _excel_formula_valor_cant_vu(f"F{row}", f"E{row}")
                    vals = [
                        cap_cell,
                        it.get("item_numero", ""),
                        desc,
                        it.get("unidad", ""),
                        vu_num,
                        qty_val,
                        cost_val,
                    ]
                else:
                    vals = [
                        cap_cell,
                        it.get("item_numero", ""),
                        desc,
                        it.get("unidad", ""),
                        _fm(vu),
                        _fn(it.get("cantidad")),
                        _fm(it.get("costo_directo")),
                    ]
                for col, v in enumerate(vals, start=1):
                    cell = ws.cell(row=row, column=col, value=v)
                    cell.border = bd
                    cell.font = Font(size=8)
                    cell.fill = PatternFill("solid", fgColor=bg)
                    if col == 3:
                        cell.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)
                    elif col in (5, 6, 7):
                        cell.alignment = Alignment(horizontal="right", vertical="center")
                        if link and col == 5:
                            cell.number_format = "#,##0.00"  # VU
                        if link and col == 6:
                            cell.number_format = _EXCEL_NUM_FMT_CANT  # cantidad
                        if link and col == 7:
                            cell.number_format = _EXCEL_NUM_FMT_MONEY
                    else:
                        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
                if link:
                    cap_cost_rows.append(row)
                    costo_item_rows.append(row)
                else:
                    sub_sum += _sf(it.get("costo_directo"))
                data_idx += 1
                row += 1
                j += 1
            ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=5)
            cs1 = ws.cell(row=row, column=1, value=f"Subtotal capítulo — {cap}")
            cs1.font = Font(bold=True, size=8)
            cs1.alignment = Alignment(horizontal="right", vertical="center")
            cs1.fill = PatternFill("solid", fgColor=cap_sub_bg)
            cs1.border = bd
            ws.merge_cells(start_row=row, start_column=6, end_row=row, end_column=7)
            if use_formulas and cap_cost_rows:
                sub_formula = _excel_sum_rows_formula("G", cap_cost_rows)
                cs2 = ws.cell(row=row, column=6, value=sub_formula)
                cs2.number_format = _EXCEL_NUM_FMT_MONEY
            else:
                cs2 = ws.cell(row=row, column=6, value=_fm(sub_sum))
            cs2.font = Font(bold=True, size=9)
            cs2.alignment = Alignment(horizontal="right", vertical="center")
            cs2.fill = PatternFill("solid", fgColor=cap_sub_bg)
            cs2.border = bd
            row += 1
            i = j

    tot_r = row
    st_r = tot_r
    ws.merge_cells(start_row=st_r, start_column=1, end_row=st_r, end_column=5)
    s1 = ws.cell(row=st_r, column=1, value="SUBTOTAL:")
    s1.font = Font(bold=True, size=9)
    s1.alignment = Alignment(horizontal="right", vertical="center")
    s1.fill = PatternFill("solid", fgColor=subtotal_bg)
    s1.border = bd
    ws.merge_cells(start_row=st_r, start_column=6, end_row=st_r, end_column=7)
    if use_formulas and costo_item_rows:
        # SUBTOTAL = suma de subtotales de capítulo cuando hay filas de capítulo;
        # aquí el layout legacy suma costos de ítem — preferir SUM de rango.
        tot_formula = _excel_sum_rows_formula("G", costo_item_rows)
        s2 = ws.cell(row=st_r, column=6, value=tot_formula)
        s2.number_format = _EXCEL_NUM_FMT_MONEY
    else:
        s2 = ws.cell(row=st_r, column=6, value=_fm(total_costo))
    s2.font = Font(bold=True, size=9)
    s2.alignment = Alignment(horizontal="right", vertical="center")
    s2.fill = PatternFill("solid", fgColor=subtotal_bg)
    s2.border = bd

    sr = st_r + 2
    ws.merge_cells(start_row=sr, start_column=1, end_row=sr, end_column=7)
    ws.cell(row=sr, column=1, value="FIRMAS").fill = fill_bar
    ws.cell(row=sr, column=1).font = Font(bold=True, size=9)
    ws.cell(row=sr, column=1).alignment = Alignment(horizontal="center")
    ws.cell(row=sr, column=1).border = bd

    def firma_block(r: int, lab: str, txt: str) -> None:
        ws.cell(row=r, column=1, value=lab).font = Font(size=8, bold=True)
        ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=7)
        c = ws.cell(row=r, column=2, value=txt)
        c.font = Font(size=8)
        c.alignment = Alignment(wrap_text=True, vertical="top")
        ws.cell(row=r, column=1).border = bd
        c.border = bd

    firma_block(sr + 1, "Elaboró:", f"{elaboro_n}\n{elaboro_c}")
    firma_block(sr + 2, "Revisó:", f"{reviso_n}\n{reviso_c}")
    firma_block(sr + 3, "Aprobó (interventoría):", f"{aprobo_n}\n{aprobo_c}")

    foot_r = sr + 5
    ws.merge_cells(start_row=foot_r, start_column=1, end_row=foot_r, end_column=7)
    pie = ws.cell(
        row=foot_r,
        column=1,
        value=f"{pie_contexto} · Generado ClaraCore · {usuario_cargo} · {usuario_nombre}",
    )
    pie.font = Font(size=7, color="64748B")
    pie.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    pie.border = bd

    ws.page_setup.orientation = "portrait"
    ws.page_setup.paperSize = 1
    ws.print_options.horizontalCentered = True


def _cc_sem_001_excel_bytes(contrato_id: int, semana_id: int, current_user: dict) -> bytes:
    ctx = _contexto_cc_sem_001(contrato_id, semana_id, current_user)
    firma_cfg = _get_firma_cfg_para_documento(
        contrato_id, CODIGO_FORMATO_CCD_CC_SEM_001, contexto_tipo="semana", contexto_id=semana_id
    )
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "CC-SEM-001"
    _fill_cc_conc_001_excel_ws(
        ws,
        ctx["contrato"],
        ctx["items"],
        ctx["total_costo"],
        ctx["usuario_nombre"],
        ctx["usuario_cargo"],
        firma_cfg,
        titulo_documento=ctx["titulo_documento"],
        codigo_ccd=CODIGO_FORMATO_CCD_CC_SEM_001,
        c3_label=ctx["c3_label"],
        c3_value=ctx["c3_value"],
        c4_label=ctx["c4_label"],
        c4_value=ctx["c4_value"],
        pie_contexto=ctx["pie_contexto"],
    )
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _cc_mes_001_excel_bytes(
    contrato_id: int,
    acta_id: int,
    current_user: dict,
    *,
    nivel_aprobacion: Optional[int] = None,
    agrupar_np: bool = False,
) -> bytes:
    """Excel CC-MES-001: misma estructura 4 bloques + resumen que el PDF mensual."""
    if not _acta_pertenece_contrato(contrato_id, acta_id):
        raise HTTPException(404, "Acta no encontrada en este contrato")
    ctx = _contexto_acta_mes_conciliacion(
        contrato_id, acta_id, current_user, nivel_aprobacion=nivel_aprobacion
    )
    contrato = ctx["contrato"]
    acta = ctx["acta"]
    items = _items_informe_mes_presentacion(ctx["items"], agrupar_np)
    total = ctx["total_costo"]
    nrpo = str(acta.get("numero_rpo") or acta.get("consecutivo") or acta_id)
    cons = str(acta.get("consecutivo") or "—")
    firma_cfg = _get_firma_cfg_para_documento(
        contrato_id,
        CODIGO_FORMATO_CCD_CC_MES_001,
        contexto_tipo="acta_rpo",
        contexto_id=acta_id,
    )
    # Reutilizar fill SUB (13 cols + resumen 4cols) con etiquetas de Acta RPO.
    sub = {
        "razon_social": nrpo,
        "nombre_contacto": str((firma_cfg or {}).get("aprobo_nombre") or "").strip() or "—",
    }
    corte = {
        "consecutivo": acta.get("consecutivo"),
        "fecha_inicio": acta.get("fecha_inicio"),
        "fecha_fin": acta.get("fecha_fin"),
    }
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "CC-MES-001"
    _fill_corte_sub_001_excel_ws(
        ws,
        contrato,
        sub,
        corte,
        items,
        float(total or 0.0),
        ctx["usuario_nombre"],
        ctx["usuario_cargo"],
        firma_cfg,
        resumen_4cols=ctx.get("resumen_4cols"),
        otros_conceptos=ctx.get("otros_conceptos") or [],
        titulo_documento="INFORME EJECUCIÓN MENSUAL (CONCILIACIÓN INTERVENTORÍA–CONTRATISTA)",
        codigo_ccd=CODIGO_FORMATO_CCD_CC_MES_001,
        c3_label="ACTA RPO",
        c3_value=nrpo,
        c4_label="CONSECUTIVO",
        c4_value=cons,
        periodo_label="PERÍODO DEL ACTA",
        aprobo_label="Aprobó (interventoría):",
        presente_desde_cantidad_acta=True,
    )
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()



def _cc_sem_mes_integral_excel_bytes(
    contrato_id: int,
    current_user: dict,
    *,
    modo: str,
    semana_id: Optional[int] = None,
    acta_id: Optional[int] = None,
    nivel_aprobacion: Optional[int] = None,
    agrupar_np: bool = False,
) -> bytes:
    """Libro integral: hoja 1 = ejecución (001) formulada; siguientes = memorias (002) por capítulo|ítem."""
    modo = (modo or "").strip().lower()
    if modo not in ("sem", "mes"):
        raise HTTPException(400, "modo integral inválido")
    mes_acta: Optional[dict] = None
    if modo == "sem":
        if semana_id is None:
            raise HTTPException(400, "semana_id requerido")
        if not _semana_pertenece_contrato(contrato_id, semana_id):
            raise HTTPException(404, "Semana no encontrada en este contrato")
        reg = fetch_registros_conciliacion(_sb, contrato_id, semana_id=semana_id)
        items, total = aggregate_items_conciliacion(reg)
        _sort_items_corte_por_item_numero_asc(items)
        sm = _row("so_semanas", "id, numero_semana, fecha_inicio, fecha_fin", id=semana_id) or {}
        nsem = sm.get("numero_semana")
        fi = str(sm.get("fecha_inicio") or "—")
        ff = str(sm.get("fecha_fin") or "—")
        codigo_001 = CODIGO_FORMATO_CCD_CC_SEM_001
        codigo_002 = CODIGO_FORMATO_CCD_CC_SEM_002
        titulo_001 = "INFORME EJECUCIÓN SEMANAL (CONCILIACIÓN INTERVENTORÍA–CONTRATISTA)"
        c3_label, c3_value = "SEMANA", f"N° {nsem}"
        c4_label, c4_value = "VIGENCIA", f"{fi} — {ff}"
        pie_001 = f"Semana N° {nsem} · {fi} — {ff} · Registros nivel 3 aprobados y bloqueados"
        conc_meta = {
            "titulo": "RESUMEN ACTIVIDADES — CONCILIACIÓN SEMANAL (INTERVENTORÍA–CONTRATISTA)",
            "codigo": codigo_002,
            "cells": [
                ("CONTRATO", None),  # se completa abajo
                ("SEMANA", f"N° {nsem}"),
                ("VIGENCIA", f"{fi} — {ff}"),
                ("REFERENCIA", "Cantidades ejecutadas — conciliación"),
            ],
        }
        pie_fotos = f"Semana N° {nsem} · {fi} — {ff}"
        ctx_tipo, ctx_id = "semana", semana_id
        sheet_ejec = "CC-SEM-001"
        mes_resumen_4cols = None
        mes_otros = None
        mes_acta = None
    else:
        if acta_id is None:
            raise HTTPException(400, "acta_id requerido")
        if not _acta_pertenece_contrato(contrato_id, acta_id):
            raise HTTPException(404, "Acta no encontrada en este contrato")
        ctx_mes = _contexto_acta_mes_conciliacion(
            contrato_id, int(acta_id), current_user, nivel_aprobacion=nivel_aprobacion
        )
        items = list(ctx_mes.get("items") or [])
        total = float(ctx_mes.get("total_costo") or 0.0)
        ac = ctx_mes.get("acta") or {}
        nrpo = str(ac.get("numero_rpo") or ac.get("consecutivo") or acta_id)
        cons = str(ac.get("consecutivo") or "—")
        codigo_001 = CODIGO_FORMATO_CCD_CC_MES_001
        codigo_002 = CODIGO_FORMATO_CCD_CC_MES_002
        titulo_001 = "INFORME EJECUCIÓN MENSUAL (CONCILIACIÓN INTERVENTORÍA–CONTRATISTA)"
        c3_label, c3_value = "ACTA RPO", nrpo
        c4_label, c4_value = "CONSECUTIVO", cons
        niv_txt = f"N{nivel_aprobacion}" if nivel_aprobacion is not None else "último nivel activo"
        pie_001 = (
            f"Acta RPO {nrpo} · consecutivo {cons} · {niv_txt} · "
            "4 bloques + resumen conciliación (acumulado solo actas enviadas)"
        )
        pie_fotos = f"Acta RPO {nrpo} · cons. {cons}"
        ctx_tipo, ctx_id = "acta_rpo", acta_id
        sheet_ejec = "CC-MES-001"
        mes_resumen_4cols = ctx_mes.get("resumen_4cols")
        mes_otros = ctx_mes.get("otros_conceptos") or []
        mes_acta = ac
        # conc_meta se completa abajo con número de contrato + periodo del acta.
        conc_meta = None


    contrato = _row(
        "contratos",
        "numero, objeto, contratista, nit, interventoria, logo_contratista",
        id=contrato_id,
    )
    if not contrato:
        raise HTTPException(404, "Contrato no encontrado")
    if codigo_002 == CODIGO_FORMATO_CCD_CC_MES_002 and conc_meta is None:
        conc_meta = _conc_meta_cc_mes_002(contrato, mes_acta or {})
    else:
        # Completar CONTRATO en meta de memorias (SEM / otros)
        cells = list((conc_meta or {}).get("cells") or [])
        if cells:
            cells[0] = (cells[0][0], str(contrato.get("numero") or ""))
            conc_meta["cells"] = cells

    u = current_user if isinstance(current_user, dict) else dict(current_user)
    usuario_nombre = f"{u.get('nombre','')} {u.get('apellidos','')}".strip() or "—"
    usuario_cargo = u.get("cargo_nombre", "—") or "—"
    firma_001 = _get_firma_cfg_para_documento(contrato_id, codigo_001, contexto_tipo=ctx_tipo, contexto_id=ctx_id)
    firma_002 = _get_firma_cfg_para_documento(contrato_id, codigo_002, contexto_tipo=ctx_tipo, contexto_id=ctx_id)
    sub, corte = _sub_corte_dummy_memoria()

    wb = Workbook()
    # Reservar hoja de ejecución; se llena al final con links a memorias.
    ws_ejec = wb.active
    assert ws_ejec is not None
    ws_ejec.title = sheet_ejec

    claves_mes = None
    if modo == "mes":
        from informe_mes_items import claves_que_entran_al_informe, fetch_listado_contrato

        claves_mes = claves_que_entran_al_informe(
            fetch_listado_contrato(_sb, int(contrato_id))
        )

    memoria_links: Dict[str, Dict[str, Any]] = {}
    for it in items:
        inum = str(it.get("item_numero") or "").strip()
        if not inum:
            continue
        cap = str(it.get("capitulo") or "").strip()
        if modo == "sem":
            registros = fetch_registros_memoria_conciliacion(
                _sb, contrato_id, inum, semana_id=semana_id, item_exacto=True
            )
            if cap:
                registros = [
                    r for r in (registros or [])
                    if str(r.get("capitulo") or "").strip() == cap
                    or not str(r.get("capitulo") or "").strip()
                ] or registros
            if not registros:
                # Memoria vacía semanal: se conserva la hoja para no romper el vínculo.
                registros = []
        else:
            # Mensual: solo el capítulo y el código exactos. Sin registros, sin pestaña.
            registros = fetch_registros_memoria_cc_mes_alineado_acta(
                _sb,
                contrato_id,
                inum,
                acta_rpo_id=acta_id,
                item_exacto=True,
                nivel_aprobacion=nivel_aprobacion,
            )
            if cap:
                registros = [
                    r for r in (registros or [])
                    if str(r.get("capitulo") or "").strip() == cap
                ]
            else:
                registros = []
            registros = _filtrar_registros_memorias_al_informe(
                contrato_id, registros, claves=claves_mes
            )
            if not registros:
                continue
        item_info = _item_info_desde_registros(registros, inum) if registros else {
            "item_numero": inum,
            "item_descripcion": it.get("item_descripcion") or "",
            "unidad": it.get("unidad") or "",
            "capitulo": cap,
        }
        if not item_info.get("capitulo"):
            item_info["capitulo"] = cap
        base_name = _excel_sheet_name_cap_item(item_info.get("capitulo") or cap, inum)
        sheet_name = _excel_unique_sheet_name_raw(wb, base_name)
        ws_m = wb.create_sheet(title=sheet_name)
        tot_row = _fill_memoria_excel_ws(
            ws_m,
            contrato,
            sub,
            corte,
            item_info,
            registros,
            firma_002,
            conc_meta=conc_meta,
            pie_fotos_contexto=pie_fotos,
            aprobo_interventoria_desde_config=True,
        )
        link = {"sheet": sheet_name, "tot_row": int(tot_row or 0)}
        memoria_links[inum] = link
        if cap:
            memoria_links[f"{cap}||{inum}"] = link
        if modo == "mes" and agrupar_np:
            from informe_mes_items import CAPITULO_NO_PREVISTOS, es_item_np

            if es_item_np(inum):
                memoria_links[f"{CAPITULO_NO_PREVISTOS}||{inum}"] = link

    items_cuadro = items
    if modo == "mes" and agrupar_np:
        items_cuadro = _items_informe_mes_presentacion(items, True)

    _fill_cc_conc_001_excel_ws(
        ws_ejec,
        contrato,
        items_cuadro,
        float(total or 0.0),
        usuario_nombre,
        usuario_cargo,
        firma_001,
        titulo_documento=titulo_001,
        codigo_ccd=codigo_001,
        c3_label=c3_label,
        c3_value=c3_value,
        c4_label=c4_label,
        c4_value=c4_value,
        pie_contexto=pie_001,
        memoria_links=memoria_links or None,
    )
    if modo == "mes" and mes_resumen_4cols is not None:
        # Reemplazar hoja 1 con layout 4 bloques + resumen (como PDF).
        # Presente acta = fórmula ROUND(H memoria, 2) cuando hay pestaña de memoria.
        sub_m = {
            "razon_social": c3_value,
            "nombre_contacto": str((firma_001 or {}).get("aprobo_nombre") or "").strip() or "—",
        }
        corte_m = {
            "consecutivo": (mes_acta or {}).get("consecutivo"),
            "fecha_inicio": (mes_acta or {}).get("fecha_inicio"),
            "fecha_fin": (mes_acta or {}).get("fecha_fin"),
        }
        wb.remove(ws_ejec)
        ws_ejec = wb.create_sheet(title=sheet_ejec, index=0)
        _fill_corte_sub_001_excel_ws(
            ws_ejec,
            contrato,
            sub_m,
            corte_m,
            items_cuadro,
            float(total or 0.0),
            usuario_nombre,
            usuario_cargo,
            firma_001,
            resumen_4cols=mes_resumen_4cols,
            otros_conceptos=mes_otros or [],
            memoria_links=memoria_links or None,
            incluir_norma_tecnica=True,
            titulo_documento=titulo_001,
            codigo_ccd=codigo_001,
            c3_label=c3_label,
            c3_value=c3_value,
            c4_label=c4_label,
            c4_value=c4_value,
            periodo_label="PERÍODO DEL ACTA",
            aprobo_label="Aprobó (interventoría):",
            presente_desde_cantidad_acta=True,
        )
    # Orden: ejecución primero (ya es active), memorias en el orden creado.
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _cc_sem_integral_excel_bytes(contrato_id: int, semana_id: int, current_user: dict) -> bytes:
    return _cc_sem_mes_integral_excel_bytes(
        contrato_id, current_user, modo="sem", semana_id=semana_id
    )


def _cc_mes_integral_excel_bytes(
    contrato_id: int,
    acta_id: int,
    current_user: dict,
    *,
    nivel_aprobacion: Optional[int] = None,
    agrupar_np: bool = False,
) -> bytes:
    return _cc_sem_mes_integral_excel_bytes(
        contrato_id,
        current_user,
        modo="mes",
        acta_id=acta_id,
        nivel_aprobacion=nivel_aprobacion,
        agrupar_np=bool(agrupar_np),
    )



# Identificación sin columna Capítulo: ÍTEM | DESCRIPCIÓN | UND | V.UNIT. (4 cols)
# Paginación: una sola tabla continua (xhtml2pdf + thead table-header-group).
# No chunkear con <pdf:nextpage/>: eso dejaba páginas a medias (espacios muertos).
_CC_SUB_001_NCOLS = 12
_CC_SUB_001_ID_COLS = 4


def _cc_sub_001_plan_filas_capitulo(items: List[dict]) -> List[tuple]:
    """
    Filas del cuadro CC-SUB/MES-001 tras quitar la columna Capítulo.

    - ``('item', item_dict, idx_paridad)``
    - ``('subcap', nombre_capitulo, sumas)`` donde ``sumas`` tiene
      valor_actualizadas / valor_presente / valor_acumulado / valor_saldo
      (cantidades vacías: unidades distintas dentro del capítulo).
    """
    items = list(items or [])
    if not items:
        return []
    out: List[tuple] = []
    idx = 0
    i = 0
    while i < len(items):
        cap = _capitulo_norm_conc(items[i])
        j = i
        sums = {
            "valor_actualizadas": 0.0,
            "valor_presente": 0.0,
            "valor_acumulado": 0.0,
            "valor_saldo": 0.0,
        }
        while j < len(items) and _capitulo_norm_conc(items[j]) == cap:
            it = items[j]
            sums["valor_actualizadas"] += _sf(it.get("valor_actualizadas"))
            sums["valor_presente"] += _sf(it.get("valor_presente"), it.get("costo_directo"))
            sums["valor_acumulado"] += _sf(it.get("valor_acumulado"))
            sums["valor_saldo"] += _sf(it.get("valor_saldo"))
            out.append(("item", it, idx))
            idx += 1
            j += 1
        out.append(("subcap", cap, sums))
        i = j
    return out


def _cc_sub_001_chunk_plan(plan: List[tuple]) -> List[List[tuple]]:
    """Compat: ya no se pagina por chunks fijos; un solo bloque continuo."""
    if not plan:
        return [[]]
    return [list(plan)]


def _cc_sub_001_chunk_items(items: List[dict]) -> List[List[dict]]:
    """Compat: un solo bloque (sin saltos forzados)."""
    if not items:
        return [[]]
    return [list(items)]


def _html_cc_sub_001_tr_item(item: dict, bd: str, row_bg: str = "") -> str:
    desc = str(item.get("item_descripcion", "") or "").strip()
    if item.get("sin_precio"):
        desc = f"⚠ SIN PRECIO SUB · {desc}".strip()
    trs = f"background:{row_bg};" if row_bg else ""
    if item.get("sin_precio"):
        trs = "background:#fef3c7;"
    fs = "5.5pt"
    pad = "padding:1px 2px"
    vu_txt = "⚠ SIN PRECIO" if item.get("sin_precio") else _fm_informe(item.get("vlr_unitario_sub"))
    return (
        f"<tr style=\"{trs}\">"
        f"<td style=\"{bd};{pad};font-size:{fs};vertical-align:top\">{_h(item.get('item_numero', ''))}</td>"
        f"<td style=\"{bd};{pad};font-size:{fs};text-align:left\">{_h(desc)}</td>"
        f"<td style=\"{bd};{pad};font-size:{fs};text-align:center\">{_h(item.get('unidad', ''))}</td>"
        f"<td style=\"{bd};{pad};font-size:{fs};text-align:right;{'color:#b45309;font-weight:bold;' if item.get('sin_precio') else ''}\">{vu_txt}</td>"
        f"<td style=\"{bd};{pad};font-size:{fs};text-align:right\">{_fn_cant_informe(item.get('cant_actualizadas', item.get('cantidad')))}</td>"
        f"<td style=\"{bd};{pad};font-size:{fs};text-align:right\">{_fm_informe(item.get('valor_actualizadas'))}</td>"
        f"<td style=\"{bd};{pad};font-size:{fs};text-align:right\">{_fn_cant_informe(item.get('cant_presente', item.get('cantidad')))}</td>"
        f"<td style=\"{bd};{pad};font-size:{fs};text-align:right\">{_fm_informe(item.get('valor_presente', item.get('costo_directo')))}</td>"
        f"<td style=\"{bd};{pad};font-size:{fs};text-align:right\">{_fn_cant_informe(item.get('cant_acumulado'))}</td>"
        f"<td style=\"{bd};{pad};font-size:{fs};text-align:right\">{_fm_informe(item.get('valor_acumulado'))}</td>"
        f"<td style=\"{bd};{pad};font-size:{fs};text-align:right\">{_fn_cant_informe(item.get('cant_saldo'))}</td>"
        f"<td style=\"{bd};{pad};font-size:{fs};text-align:right\">{_fm_informe(item.get('valor_saldo'))}</td>"
        "</tr>"
    )


def _html_cc_sub_001_tr_subtotal_capitulo(
    bd: str,
    capitulo: str,
    sums: dict,
    bg_hex: str,
) -> str:
    """Fila Subtotal {capítulo}: solo valores por bloque; cantidades vacías."""
    st = _sanitize_ccd_hex_color(bg_hex, "#93c5fd")
    fs = "5.5pt"
    pad = "padding:2px 3px"
    label = f"Subtotal {capitulo}" if capitulo and capitulo != "—" else "Subtotal"

    def _v(key: str) -> str:
        return _fm_informe(sums.get(key))

    return (
        f'<tr class="cc001-cap-sub" style="background:{st};">'
        f'<td colspan="{_CC_SUB_001_ID_COLS}" style="{bd};{pad};font-size:{fs};font-weight:bold;'
        f'text-align:left;vertical-align:middle;white-space:nowrap;">{_h(label)}</td>'
        f'<td style="{bd};{pad};font-size:{fs};">&nbsp;</td>'
        f'<td style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:right;">{_v("valor_actualizadas")}</td>'
        f'<td style="{bd};{pad};font-size:{fs};">&nbsp;</td>'
        f'<td style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:right;">{_v("valor_presente")}</td>'
        f'<td style="{bd};{pad};font-size:{fs};">&nbsp;</td>'
        f'<td style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:right;">{_v("valor_acumulado")}</td>'
        f'<td style="{bd};{pad};font-size:{fs};">&nbsp;</td>'
        f'<td style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:right;">{_v("valor_saldo")}</td>'
        "</tr>"
    )


def _html_cc_sub_001_thead_items(bd: str, thead_bg: str) -> str:
    th = _sanitize_ccd_hex_color(thead_bg, "#e8e8e8")
    th2 = "#dbeafe"
    fs = "5.5pt"
    pad = "padding:2px 1px"
    return f"""<thead>
<tr style="background:{th};">
<th rowspan="2" style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:center;width:5%;">ÍTEM</th>
<th rowspan="2" style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:left;width:25%;">DESCRIPCIÓN</th>
<th rowspan="2" style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:center;width:4%;">UND</th>
<th rowspan="2" style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:center;width:7%;">V. UNIT.</th>
<th colspan="2" style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:center;background:{th2};">ACTUALIZADAS</th>
<th colspan="2" style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:center;">PRESENTE ACTA</th>
<th colspan="2" style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:center;background:{th2};">ACUMULADO</th>
<th colspan="2" style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:center;">SALDO</th>
</tr>
<tr style="background:{th};">
<th style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:center;background:{th2};">Cant.</th>
<th style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:center;background:{th2};">Valor</th>
<th style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:center;">Cant.</th>
<th style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:center;">Valor</th>
<th style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:center;background:{th2};">Cant.</th>
<th style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:center;background:{th2};">Valor</th>
<th style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:center;">Cant.</th>
<th style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:center;">Valor</th>
</tr>
</thead>"""

# Área de imagen de firma en PDFs CCD (flujo, sin @frame). Jaula fija en <td>.
_CCD_FIRMA_BOX_PT = "22pt"
_CCD_FIRMA_IMG_INNER_PT = "20pt"
# Franja inferior fija (@frame). under_mm ≈ BOTTOM + (ALTO − alto_visual).
# Jaula compacta: HTML cabe desde ~13 mm; ALTO=13,5 + BOTTOM=2 → under medido ≈ 4,6 mm
# (≤ 5 mm). Subir la franja post-PDF dejaba vacío grande *bajo* las firmas.
_CC_MES_FIRMAS_BOTTOM_MM = 2.0
_CC_MES_FIRMAS_ALTO_MM = 13.5
_CC_MES_FIRMAS_SEPARACION_MM = 1.0
# Legacy (tests / hueco): ya no se sube la franja; el vacío queda ENCIMA de las firmas.
_CC_MES_FIRMAS_HUECO_MAX_MM = 14.0
_CC_MES_FIRMAS_HUECO_OBJETIVO_MM = 4.0
# Pie @frame y memorias landscape: jaula compacta (misma altura firmada o vacía).
_CCD_FIRMA_MEM002_BOX_PT = "18pt"
_CCD_FIRMA_MEM002_IMG_INNER_PT = "16pt"


def _html_cc_sub_td_firma_columna(
    bd: str,
    etiqueta_hdr: str,
    nombre_h: str,
    cargo_h: str,
    firma_data_uri: Optional[str],
    *,
    memoria_compact: bool = False,
    marca_nombre: str = "",
    marca_cargo: str = "",
    marca_fecha: str = "",
    marca_hora: str = "",
) -> str:
    """Columna de firma de altura fija (firmada o no).

    Estructura idéntica siempre: encabezado + línea + jaula de imagen (tamaño fijo,
    fondo transparente) + meta «Nombre – Cargo | Fecha – Hora». La imagen se ajusta
    dentro de la jaula (contain) y nunca cambia la altura del bloque ni de la fila.
    """
    td_pad = "padding:1px 3px" if memoria_compact else "padding:3px 5px"
    fs = "6pt" if memoria_compact else "6.5pt"
    img_marg = "margin:0" if memoria_compact else "margin:0"
    bp = _CCD_FIRMA_MEM002_BOX_PT if memoria_compact else _CCD_FIRMA_BOX_PT
    ip = _CCD_FIRMA_MEM002_IMG_INNER_PT if memoria_compact else _CCD_FIRMA_IMG_INNER_PT
    invalidada = es_marcador_firma_invalidada(firma_data_uri)
    firmado = bool(firma_data_uri) and not invalidada
    if invalidada:
        cage = html_caja_firma_invalidada(box_pt=bp, memoria_compact=memoria_compact)
    elif firmado:
        cage = (
            f'<table class="ccd-firma-img-cage" cellspacing="0" cellpadding="0" width="100%" '
            f'style="border-collapse:collapse;table-layout:fixed;background:transparent;{img_marg};">'
            f'<tr><td style="height:{bp};max-height:{bp};min-height:{bp};overflow:hidden;'
            f'vertical-align:middle;text-align:center;line-height:0;font-size:0;padding:0;'
            f'border:none;background:transparent;">'
            f'<img src="{firma_data_uri}" alt="" style="display:block;margin:0 auto;'
            f'max-width:100%;width:auto;height:{ip};max-height:{ip};border:0;padding:0;'
            f'background:transparent;"/>'
            f"</td></tr></table>"
        )
    else:
        # Misma jaula vacía: reserva el alto aunque no haya imagen.
        cage = (
            f'<table class="ccd-firma-img-cage" cellspacing="0" cellpadding="0" width="100%" '
            f'style="border-collapse:collapse;table-layout:fixed;background:transparent;{img_marg};">'
            f'<tr><td style="height:{bp};max-height:{bp};min-height:{bp};overflow:hidden;'
            f'vertical-align:middle;text-align:center;line-height:0;font-size:0;padding:0;'
            f'border:none;background:transparent;">&nbsp;</td></tr></table>'
        )
    meta = _html_ccd_firma_meta_texto(
        firmado=firmado,
        nombre_cfg=nombre_h,
        cargo_cfg=cargo_h,
        marca_nombre=marca_nombre,
        marca_cargo=marca_cargo,
        marca_fecha=marca_fecha,
        marca_hora=marca_hora,
    )
    return f"""<td style="width:33.33%;{bd};{td_pad};font-size:{fs};vertical-align:top;">
<div class="ccd-firma-slot-hdr">{etiqueta_hdr}</div>
<div class="ccd-firma-slot-stack">
<div class="ccd-firma-line"></div>
{cage}
<div class="ccd-firma-meta">{meta}</div>
</div>
</td>"""


def _html_cc_sub_v1_plain(
    contrato,
    sub,
    corte,
    items,
    total_costo,
    usuario_nombre,
    usuario_cargo,
    firma_cfg: Optional[Dict[str, Any]] = None,
    elaboro_firma_data_uri: Optional[str] = None,
    reviso_firma_data_uri: Optional[str] = None,
    *,
    aiu_resumen: Optional[Dict[str, Any]] = None,
    otros_conceptos: Optional[List[dict]] = None,
    gran_total: Optional[float] = None,
    amortizacion: Optional[Dict[str, Any]] = None,
    items_sin_precio: Optional[List[str]] = None,
    vista_sin_conciliar: bool = False,
    sin_validacion_sub: bool = False,
    resumen_4cols: Optional[Dict[str, Any]] = None,
    firmas_pie: bool = False,
    elaboro_marca: Optional[Tuple[str, str, str, str]] = None,
    reviso_marca: Optional[Tuple[str, str, str, str]] = None,
    aprobo_firma_data_uri: Optional[str] = None,
    aprobo_marca: Optional[Tuple[str, str, str, str]] = None,
    aprobo_desde_firma_cfg: bool = False,
) -> str:
    """CC-SUB-001 landscape: bloques Actualizadas/Presente/Acumulado/Saldo + resumen conciliación.

    ``firmas_pie`` reserva la franja inferior y repite Elaboró/Revisó/Aprobó en
    cada página. Solo el informe mensual lo activa; el corte de subcontratista
    sigue con las firmas a continuación del resumen.

    Con ``aprobo_desde_firma_cfg=True`` (CC-MES-001) Aprobó usa la columna CCD
    estándar (imagen + meta) en lugar de empresa/representante del subcontratista.
    """
    import corte_sub_conciliacion as csc

    bd = "border:1px solid #9ca3af"
    bd_blk = "border:1px solid #1f2937"
    codigo_ccd = CODIGO_FORMATO_CCD_CC_SUB_001
    logo_html = _html_logo_contratista(contrato)
    fecha_gen = _fmt_informe_fecha_generacion()
    corte_lbl = _corte_consecutivo_fmt(corte)
    contratista_nom = _h(str(contrato.get("contratista") or ""))
    interv = _h(str(contrato.get("interventoria") or ""))
    nit_raw = str(contrato.get("nit") or "").strip()
    nit_en_valor = f' <span style="font-size:6.5pt;color:#444;">(NIT: {_h(nit_raw)})</span>' if nit_raw else ""
    fc = firma_cfg or {}
    est = _merge_estilo_pdf(fc.get("estilo_pdf"), CODIGO_FORMATO_CCD_CC_SUB_001)
    elaboro_n = _h(str(fc.get("elaboro_nombre") or "").strip() or "—")
    elaboro_c = _h(str(fc.get("elaboro_cargo") or "").strip() or "—")
    reviso_n = _h(str(fc.get("reviso_nombre") or "").strip() or "—")
    reviso_c = _h(str(fc.get("reviso_cargo") or "").strip() or "—")
    aprobo_empresa = _h(str(sub.get("razon_social") or "").strip() or "—")
    aprobo_rep = _h(str(sub.get("nombre_contacto") or "").strip() or "—")
    lbl = "font-size:6pt;font-weight:bold;color:#111;text-transform:uppercase;letter-spacing:0.2px;"
    und = "border-bottom:1px solid #1f2937;font-size:7pt;padding:1px 0 2px 0;margin-top:1px;"

    plan = _cc_sub_001_plan_filas_capitulo(list(items or []))
    cap_sub_bg = est.get("capitulo_subtotal_bg") or "#93c5fd"
    if firmas_pie:
        margen_inf = (
            _CC_MES_FIRMAS_BOTTOM_MM + _CC_MES_FIRMAS_ALTO_MM + _CC_MES_FIRMAS_SEPARACION_MM
        )
        page_css = f"""@page {{
  size: letter landscape;
  margin: 4.0mm 7mm {margen_inf:.1f}mm 7mm;
  @frame footer {{
    -pdf-frame-content: firmasFooter;
    bottom: {_CC_MES_FIRMAS_BOTTOM_MM:.1f}mm;
    margin-left: 7mm;
    margin-right: 7mm;
    height: {_CC_MES_FIRMAS_ALTO_MM:.1f}mm;
    -pdf-keep-in-frame-mode: shrink;
  }}
}}"""
        firmas_wrap_css = (
            ".ccd-cc001-firmas-wrap { margin: 0; padding: 0; "
            f"height: {_CC_MES_FIRMAS_ALTO_MM:.1f}mm; max-height: {_CC_MES_FIRMAS_ALTO_MM:.1f}mm; "
            "overflow: hidden; }"
        )
        firmas_attr = ' id="firmasFooter"'
        periodo_css = "margin:0;padding:0;line-height:1.05;"
        body_pad = "0"
        # Pie @frame: tipografía/jaula compacta (igual que memorias) para caber en ALTO_MM.
        firma_hdr_css = (
            ".ccd-firma-slot-hdr { font-weight: bold; font-size: 6pt; margin: 0; "
            "padding: 0; color: #111; line-height: 1; }"
        )
        firma_line_css = (
            ".ccd-firma-line { border: none; border-top: 1px solid #111; width: 100%; "
            "height: 0; line-height: 0; font-size: 0; margin: 0 0 1px 0; padding: 0; overflow: hidden; }"
        )
        firma_meta_css = (
            ".ccd-firma-meta { font-size: 5pt; color: #333; line-height: 1.0; height: 8pt; "
            "max-height: 8pt; overflow: hidden; margin: 0; padding: 0; white-space: nowrap; }"
        )
        firma_img_inner = _CCD_FIRMA_MEM002_IMG_INNER_PT
    else:
        page_css = "@page { size: letter landscape; margin: 4.0mm 7mm; }"
        firmas_wrap_css = ".ccd-cc001-firmas-wrap { margin-top: 4mm; page-break-inside: avoid; }"
        firmas_attr = ""
        periodo_css = "margin-top:6px;"
        body_pad = "0"
        firma_hdr_css = (
            ".ccd-firma-slot-hdr { font-weight: bold; font-size: 6.5pt; margin: 0 0 1px 0; "
            "padding: 0; color: #111; line-height: 1.1; }"
        )
        firma_line_css = (
            ".ccd-firma-line { border: none; border-top: 1px solid #111; width: 100%; "
            "height: 0; line-height: 0; font-size: 0; margin: 0 0 2px 0; padding: 0; overflow: hidden; }"
        )
        firma_meta_css = (
            ".ccd-firma-meta { font-size: 5.5pt; color: #333; line-height: 1.05; height: 10pt; "
            "max-height: 10pt; overflow: hidden; margin: 0; padding: 0; white-space: nowrap; }"
        )
        firma_img_inner = _CCD_FIRMA_IMG_INNER_PT

    parts: list[str] = []
    parts.append(f"""<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:pdf="http://www.xhtml2pdf.org/pdf">
<head><meta charset="UTF-8"/><title>{_h(codigo_ccd)}</title>
<style type="text/css">
{page_css}
.cc001-tabla-items {{
  width:100%; border-collapse:collapse; table-layout:fixed;
  page-break-inside: auto;
}}
.cc001-tabla-items thead {{ display: table-header-group; }}
.cc001-tabla-items tbody {{ display: table-row-group; }}
.cc001-tabla-items tr {{ page-break-inside: avoid; page-break-after: auto; }}
.cc001-tabla-items tr.cc001-cap-sub {{ page-break-inside: avoid; }}
{firmas_wrap_css}
.ccd-cc001-firmas-tbl {{ width: 100%; border-collapse: collapse; table-layout: fixed; }}
.ccd-cc001-firmas-tbl td {{ vertical-align: top; }}
{firma_hdr_css}
.ccd-firma-slot-stack {{ overflow: hidden; box-sizing: border-box; padding: 0; margin: 0; }}
.ccd-firma-slot-body {{
  height: 0.75cm; min-height: 0.75cm; max-height: 0.75cm;
  overflow: hidden; box-sizing: border-box; padding: 0; margin: 0;
}}
{firma_line_css}
{firma_meta_css}
.ccd-firma-nombre {{ font-weight: bold; font-size: 7pt; line-height: 1.1; margin: 1px 0 0 0; padding: 0; word-wrap: break-word; }}
.ccd-firma-cargo {{ font-size: 6.5pt; color: #444; line-height: 1.08; margin: 0; padding: 0; word-wrap: break-word; }}
.ccd-firma-rep {{ font-size: 6.5pt; color: #333; line-height: 1.1; margin: 1px 0 0 0; padding: 0; word-wrap: break-word; }}
.ccd-firma-img-cage {{ background: transparent !important; }}
.ccd-firma-img-cage td {{ overflow: hidden !important; padding: 0 !important; background: transparent !important; }}
.ccd-firma-img-cage img {{
  max-width: 100% !important; height: {firma_img_inner} !important;
  max-height: {firma_img_inner} !important; width: auto !important;
  display: block !important; margin: 0 auto !important; background: transparent !important;
}}
/* Sin page-break-inside:avoid en el resumen: evita empujar el bloque entero
   a la página siguiente dejando un hueco grande tras la tabla. */
.cc001-resumen {{ width:100%; border-collapse:collapse; margin-top:4mm; page-break-inside: auto; }}
.cc001-resumen tr {{ page-break-inside: avoid; }}
/* El gran total viaja con la línea de período: si no cabe, los dos pasan
   juntos y no queda una hoja cuyo único flujo es esa línea. */
.cc001-cierre {{ width:100%; border-collapse:collapse; margin:0; -pdf-keep-with-next: true; }}
</style></head>
<body style="margin:0;padding:{body_pad};font-family:Arial,Helvetica,sans-serif;font-size:7pt;color:#111;">
""")

    parts.append(f"""
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;{bd_blk};table-layout:fixed;">
<tr>
<td style="width:18%;{bd_blk};vertical-align:middle;padding:2px;text-align:center;background:#fff">{logo_html}</td>
<td style="width:52%;{bd_blk};vertical-align:middle;text-align:center;font-weight:bold;font-size:8.2pt;padding:3px 5px;line-height:1.1;">
INFORME CORTE DE SUB CONTRATISTA
</td>
<td style="width:30%;{bd_blk};vertical-align:middle;text-align:center;padding:3px 5px;">
<div style="color:#1e3a8a;font-weight:bold;font-size:12pt;letter-spacing:0.5px;">{_h(codigo_ccd)}</div>
<div style="font-size:8pt;color:#1e3a8a;font-weight:bold;margin-top:2px;">CCD · ClaraCore</div>
</td>
</tr>
<tr><td colspan="3" style="padding:0;border:none;">
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;{bd_blk};background:#fff">
<tr><td style="padding:2px 6px;border:none;">
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:none;">
<tr>
<td style="width:25%;padding:0 5px 2px 0;border:none;vertical-align:top;">
<div style="{lbl}">CONTRATO</div><div style="{und}">{_h(contrato.get('numero', ''))}</div></td>
<td style="width:25%;padding:0 5px 2px 0;border:none;vertical-align:top;">
<div style="{lbl}">FECHA</div><div style="{und}">{_h(fecha_gen)}</div></td>
<td style="width:25%;padding:0 5px 2px 0;border:none;vertical-align:top;">
<div style="{lbl}">SUB CONTRATISTA</div><div style="{und}">{_h(sub.get('razon_social', ''))}</div></td>
<td style="width:25%;padding:0 0 2px 0;border:none;vertical-align:top;">
<div style="{lbl}">CORTE</div><div style="{und}">{_h(corte_lbl)}</div></td>
</tr>
<tr>
<td colspan="2" style="padding:3px 5px 1px 0;border:none;vertical-align:top;">
<div style="{lbl}">CONTRATISTA</div><div style="{und}">{contratista_nom}{nit_en_valor}</div></td>
<td colspan="2" style="padding:3px 0 1px 0;border:none;vertical-align:top;">
<div style="{lbl}">INTERVENTORÍA</div><div style="{und}">{interv}</div></td>
</tr>
</table>
</td></tr></table>
</td></tr></table>
""")

    if sin_validacion_sub:
        parts.append(_html_banner_sin_validacion_sub())
    elif vista_sin_conciliar:
        parts.append(
            '<div style="margin:3mm 0 2mm 0;padding:4px 8px;background:#fef3c7;border:1px solid #f59e0b;'
            'color:#92400e;font-size:8pt;font-weight:bold;text-align:center;">'
            '⚠ VISTA SIN CONCILIAR — borrador de revisión (no enviado)</div>'
        )

    parts.append('<table class="cc001-tabla-items" cellspacing="0" cellpadding="0">')
    parts.append(_html_cc_sub_001_thead_items(bd, est["thead_bg"]))
    parts.append("<tbody>")
    if not plan:
        parts.append(
            f'<tr><td colspan="{_CC_SUB_001_NCOLS}" style="{bd};padding:5px;font-size:7pt;color:#6b7280">'
            "Sin ítems con estado Aprobado en este corte.</td></tr>"
        )
    else:
        for entry in plan:
            kind = entry[0]
            if kind == "subcap":
                _, cap_name, sums = entry
                parts.append(
                    _html_cc_sub_001_tr_subtotal_capitulo(bd, cap_name, sums, cap_sub_bg)
                )
            else:
                _, it, idx = entry
                row_bg = est["row_even_bg"] if idx % 2 == 0 else est["row_odd_bg"]
                parts.append(_html_cc_sub_001_tr_item(it, bd, row_bg))
    # Costo Directo solo en el resumen de conciliación (no fila bajo el cuadro).
    parts.append("</tbody></table>")

    aiu = aiu_resumen or {}
    otros = list(otros_conceptos or [])
    r4 = resumen_4cols or {}
    lineas4 = list(r4.get("lineas") or [])
    if not lineas4 and aiu:
        # Fallback legacy → construir 4 cols en vivo desde presente
        lineas4 = (csc.build_resumen_conciliacion_4cols(
            items=items,
            tributos={
                "administracion": aiu.get("pct_administracion"),
                "imprevistos": aiu.get("pct_imprevistos"),
                "utilidad": aiu.get("pct_utilidad"),
                "iva": {"porcentaje": aiu.get("pct_iva_utilidad")},
            },
            anticipo=(amortizacion or {}).get("anticipo_entregado"),
            amortizacion_pct=(amortizacion or {}).get("pct_amortizacion"),
            amortizado_anterior=(amortizacion or {}).get("amortizado_anterior"),
            otros_presente=sum(_sf(o.get("costo_total")) for o in otros),
            aiu_presente_override=aiu,
            amort_presente_override=amortizacion,
        ) or {}).get("lineas") or []

    gran_total_row = None
    if lineas4:
        parts.append('<table class="cc001-resumen" cellspacing="0" cellpadding="0">')
        parts.append(
            f'<tr style="background:#1e3a8a;color:#fff;">'
            f'<td colspan="5" style="{bd};padding:3px 6px;font-size:7pt;font-weight:bold;">'
            "RESUMEN DE CONCILIACIÓN</td></tr>"
        )
        parts.append(
            f'<tr style="background:#dbeafe;">'
            f'<td style="{bd};padding:2px 4px;font-size:6pt;font-weight:bold;width:36%;">Concepto</td>'
            f'<td style="{bd};padding:2px 4px;font-size:6pt;font-weight:bold;text-align:center;width:16%;">Actualizadas</td>'
            f'<td style="{bd};padding:2px 4px;font-size:6pt;font-weight:bold;text-align:center;width:16%;">Presente acta</td>'
            f'<td style="{bd};padding:2px 4px;font-size:6pt;font-weight:bold;text-align:center;width:16%;">Acumulado</td>'
            f'<td style="{bd};padding:2px 4px;font-size:6pt;font-weight:bold;text-align:center;width:16%;">Saldo</td>'
            "</tr>"
        )
        for line in lineas4:
            if line.get("key") == "otros":
                continue  # detalle de filas abajo; fila resumen "Otros conceptos" se pinta tras el detalle
            label = line.get("label") or csc.label_linea_resumen_4cols(line)
            vals = line.get("valores") or {}
            key = line.get("key")
            if key == "gran_total":
                bg = "#1e40af"
                color = "color:#fff;"
                fw = "font-weight:bold;"
            elif line.get("strong") or key in ("cd_aiu", "sub_amort"):
                bg = "#dbeafe" if key == "cd_aiu" else "#fef3c7"
                color = ""
                fw = "font-weight:bold;"
            elif key == "amort":
                bg = "#fffbeb"
                color = ""
                fw = ""
            else:
                bg = "#fff"
                color = ""
                fw = ""

            def _cell(v):
                if v is None:
                    return "—"
                return _fm_informe(v)

            fila_resumen = (
                f'<tr style="background:{bg};">'
                f'<td style="{bd};padding:2px 6px;font-size:6.5pt;text-align:left;{fw}{color}">{_h(label)}</td>'
                f'<td style="{bd};padding:2px 4px;font-size:6.5pt;text-align:right;{fw}{color}">{_cell(vals.get("actualizadas"))}</td>'
                f'<td style="{bd};padding:2px 4px;font-size:6.5pt;text-align:right;{fw}{color}">{_cell(vals.get("presente"))}</td>'
                f'<td style="{bd};padding:2px 4px;font-size:6.5pt;text-align:right;{fw}{color}">{_cell(vals.get("acumulado"))}</td>'
                f'<td style="{bd};padding:2px 4px;font-size:6.5pt;text-align:right;{fw}{color}">{_cell(vals.get("saldo"))}</td>'
                "</tr>"
            )
            if firmas_pie and key == "gran_total":
                gran_total_row = fila_resumen
            else:
                parts.append(fila_resumen)
            if key == "sub_amort":
                # Insertar detalle de otros conceptos + fila resumen otros antes del gran total
                sinp = [str(x) for x in (items_sin_precio or []) if str(x).strip()]
                if sinp:
                    parts.append(
                        f'<tr style="background:#fee2e2;"><td colspan="5" style="{bd};padding:3px 6px;font-size:6.5pt;color:#991b1b;font-weight:bold;">'
                        f'Ítems sin precio en listado del subcontratista: {_h(", ".join(sinp))}</td></tr>'
                    )
                if otros:
                    parts.append(
                        f'<tr style="background:#f3f4f6;"><td colspan="5" style="{bd};padding:3px 6px;font-size:6.5pt;font-weight:bold;">'
                        "Detalle otros conceptos (presente)</td></tr>"
                    )
                    for oc in otros:
                        desc = str(oc.get("descripcion") or "—")
                        und_o = str(oc.get("unidad") or "—")
                        det = f'{desc} · {und_o} · {_fn_cant_informe(oc.get("cantidad"))} · {_fm_informe(oc.get("valor_unitario"))}'
                        parts.append(
                            f"<tr>"
                            f'<td style="{bd};padding:2px 4px;font-size:6pt;">{_h(det)}</td>'
                            f'<td style="{bd};padding:2px 4px;font-size:6pt;text-align:right;">—</td>'
                            f'<td style="{bd};padding:2px 4px;font-size:6pt;text-align:right;">{_fm_informe(oc.get("costo_total"))}</td>'
                            f'<td style="{bd};padding:2px 4px;font-size:6pt;text-align:right;">—</td>'
                            f'<td style="{bd};padding:2px 4px;font-size:6pt;text-align:right;">—</td>'
                            "</tr>"
                        )
                # fila Otros conceptos del resumen 4 cols
                otros_line = next((x for x in lineas4 if x.get("key") == "otros"), None)
                if otros_line:
                    ov = otros_line.get("valores") or {}
                    parts.append(
                        f'<tr style="background:#f8fafc;">'
                        f'<td style="{bd};padding:2px 6px;font-size:6.5pt;font-weight:bold;">Otros conceptos</td>'
                        f'<td style="{bd};padding:2px 4px;font-size:6.5pt;text-align:right;">—</td>'
                        f'<td style="{bd};padding:2px 4px;font-size:6.5pt;text-align:right;font-weight:bold;">{_fm_informe(ov.get("presente") or 0)}</td>'
                        f'<td style="{bd};padding:2px 4px;font-size:6.5pt;text-align:right;font-weight:bold;">{_fm_informe(ov.get("acumulado") or 0)}</td>'
                        f'<td style="{bd};padding:2px 4px;font-size:6.5pt;text-align:right;">—</td>'
                        "</tr>"
                    )
        parts.append("</table>")

    if gran_total_row:
        parts.append(
            '<table class="cc001-cierre" cellspacing="0" cellpadding="0">'
            + gran_total_row
            + "</table>"
        )

    em = elaboro_marca or ("", "", "", "")
    rm = reviso_marca or ("", "", "", "")
    am = aprobo_marca or ("", "", "", "")
    # firmas_pie (@frame): jaula compacta para que el HTML quepa en ALTO_MM sin drop.
    pie_compact = bool(firmas_pie)
    elaboro_td = _html_cc_sub_td_firma_columna(
        bd,
        "Elaboró:",
        elaboro_n,
        elaboro_c,
        elaboro_firma_data_uri,
        memoria_compact=pie_compact,
        marca_nombre=em[0],
        marca_cargo=em[1],
        marca_fecha=em[2],
        marca_hora=em[3],
    )
    reviso_td = _html_cc_sub_td_firma_columna(
        bd,
        "Revisó:",
        reviso_n,
        reviso_c,
        reviso_firma_data_uri,
        memoria_compact=pie_compact,
        marca_nombre=rm[0],
        marca_cargo=rm[1],
        marca_fecha=rm[2],
        marca_hora=rm[3],
    )
    if aprobo_desde_firma_cfg:
        aprobo_n = _h(str(fc.get("aprobo_nombre") or "").strip() or "—")
        aprobo_c = _h(str(fc.get("aprobo_cargo") or "").strip() or "—")
        aprobo_td = _html_cc_sub_td_firma_columna(
            bd,
            "Aprobó:",
            aprobo_n,
            aprobo_c,
            aprobo_firma_data_uri,
            memoria_compact=pie_compact,
            marca_nombre=am[0],
            marca_cargo=am[1],
            marca_fecha=am[2],
            marca_hora=am[3],
        )
    else:
        aprobo_box = _CCD_FIRMA_MEM002_BOX_PT if pie_compact else _CCD_FIRMA_BOX_PT
        aprobo_pad = "padding:1px 3px;font-size:6pt" if pie_compact else "padding:3px 5px;font-size:6.5pt"
        aprobo_td = f"""<td style="width:33.33%;{bd};{aprobo_pad};vertical-align:top;">
<div class="ccd-firma-slot-hdr">Aprobó:</div>
<div class="ccd-firma-slot-stack">
<div class="ccd-firma-line"></div>
<table class="ccd-firma-img-cage" cellspacing="0" cellpadding="0" width="100%" style="border-collapse:collapse;table-layout:fixed;background:transparent;margin:0;">
<tr><td style="height:{aprobo_box};max-height:{aprobo_box};min-height:{aprobo_box};overflow:hidden;vertical-align:middle;text-align:center;line-height:0;font-size:0;padding:0;border:none;background:transparent;">&nbsp;</td></tr>
</table>
<div class="ccd-firma-meta">{aprobo_empresa} – Representante: {aprobo_rep}</div>
</div>
</td>"""

    parts.append(f"""
<div class="ccd-cc001-firmas-wrap"{firmas_attr}>
<table class="ccd-cc001-firmas-tbl" cellspacing="0" cellpadding="0">
<tr>
{elaboro_td}
{reviso_td}
{aprobo_td}
</tr>
</table>
</div>
<p style="font-size:6pt;color:#64748b;{periodo_css}text-align:center;">
Período del corte: {_h(_fd(corte.get('fecha_inicio')))} — {_h(_fd(corte.get('fecha_fin')))} · Generado ClaraCore · {_h(usuario_cargo)} · Sesión: {_h(usuario_nombre)}
</p>
</body></html>""")
    return "".join(parts)


def _capitulo_norm_conc(it: dict) -> str:
    return (it.get("capitulo") or "").strip() or "—"


def _cc_conc_plan_filas_con_subtotal_capitulo(items: List[dict]) -> List[tuple]:
    """Secuencia de filas: ('item', item, idx_paridad) o ('subcap', etiqueta_corta, total_costo_directo)."""
    items = list(items or [])
    if not items:
        return []
    out: List[tuple] = []
    idx = 0
    i = 0
    while i < len(items):
        cap = _capitulo_norm_conc(items[i])
        j = i
        tot = 0.0
        while j < len(items) and _capitulo_norm_conc(items[j]) == cap:
            tot += _sf(items[j].get("costo_directo"))
            out.append(("item", items[j], idx))
            idx += 1
            j += 1
        # Misma etiqueta completa que Excel (_fill_cc_conc_001_excel_ws).
        out.append(("subcap", cap, tot))
        i = j
    return out


def _html_cc_conc_001_thead_items(bd: str, thead_bg: str) -> str:
    """Thead 7 cols CC-SEM-001 (alineado a Excel y a ``_html_cc_conc_001_tr_item``)."""
    th = _sanitize_ccd_hex_color(thead_bg, "#e8e8e8")
    fs = "7pt"
    pad = "padding:3px 2px"
    headers = (
        "CAPÍTULO",
        "ÍTEM",
        "DESCRIPCIÓN",
        "UNIDAD",
        "VALOR UNIT.",
        "CANTIDAD",
        "COSTO DIRECTO",
    )
    cells = "".join(
        f'<th style="{bd};{pad};font-size:{fs};font-weight:bold;text-align:center;'
        f'background:{th};">{h}</th>'
        for h in headers
    )
    return f"<thead><tr>{cells}</tr></thead>"


def _html_cc_conc_001_tr_subtotal_capitulo(bd: str, cap_etiqueta: str, sum_cd: float, bg_hex: str) -> str:
    st = _sanitize_ccd_hex_color(bg_hex, "#93c5fd")
    return (
        f'<tr class="cc001-cap-sub" style="background:{st};">'
        f'<td colspan="5" style="{bd};padding:3px 6px;font-size:7pt;font-weight:bold;text-align:right;vertical-align:middle">'
        f"Subtotal capítulo — {_h(cap_etiqueta)}</td>"
        f'<td colspan="2" style="{bd};padding:3px 6px;font-size:7.5pt;font-weight:bold;text-align:right;vertical-align:middle">'
        f"{_fm(sum_cd)}</td>"
        "</tr>"
    )


def _html_cc_conc_001_tr_item(item: dict, bd: str, row_bg: str = "") -> str:
    cap = (item.get("capitulo") or "").strip() or "—"
    desc = str(item.get("item_descripcion", "") or "").strip()
    trs = f"background:{row_bg};" if row_bg else ""
    vu = item.get("vlr_unitario")
    if vu is None:
        vu = item.get("vlr_unitario_sub")
    return (
        f"<tr style=\"{trs}\">"
        f"<td style=\"{bd};padding:2px 3px;font-size:7pt;vertical-align:top\">{_h(cap)}</td>"
        f"<td style=\"{bd};padding:2px 3px;font-size:7pt;vertical-align:top\">{_h(item.get('item_numero', ''))}</td>"
        f"<td style=\"{bd};padding:2px 3px;font-size:7pt;text-align:left\">{_h(desc)}</td>"
        f"<td style=\"{bd};padding:2px 3px;font-size:7pt;text-align:center\">{_h(item.get('unidad', ''))}</td>"
        f"<td style=\"{bd};padding:2px 3px;font-size:7pt;text-align:right\">{_fm(vu)}</td>"
        f"<td style=\"{bd};padding:2px 3px;font-size:7pt;text-align:right\">{_fn(item.get('cantidad'))}</td>"
        f"<td style=\"{bd};padding:2px 3px;font-size:7pt;text-align:right\">{_fm(item.get('costo_directo'))}</td>"
        "</tr>"
    )


def _html_cc_conciliacion_informe_v1(
    contrato,
    items,
    total_costo,
    usuario_nombre,
    usuario_cargo,
    *,
    codigo_ccd: str,
    titulo_documento: str,
    c3_label: str,
    c3_value: str,
    c4_label: str,
    c4_value: str,
    pie_contexto: str,
    firma_cfg: Optional[Dict[str, Any]],
    elaboro_firma_data_uri: Optional[str],
    reviso_firma_data_uri: Optional[str],
    aprobo_firma_data_uri: Optional[str],
    estilo_formato_codigo: str,
    elaboro_marca: Optional[Tuple[str, str, str, str]] = None,
    reviso_marca: Optional[Tuple[str, str, str, str]] = None,
    aprobo_marca: Optional[Tuple[str, str, str, str]] = None,
) -> str:
    """Informe tipo CC-SEM-001 / CC-MES-001: sin subcontratista; Aprobó interventoría con firma opcional."""
    bd = "border:1px solid #9ca3af"
    bd_blk = "border:1px solid #1f2937"
    logo_html = _html_logo_contratista(contrato)
    fecha_gen = _fmt_informe_fecha_generacion()
    contratista_nom = _h(str(contrato.get("contratista") or ""))
    interv = _h(str(contrato.get("interventoria") or ""))
    nit_raw = str(contrato.get("nit") or "").strip()
    nit_en_valor = f' <span style="font-size:6.5pt;color:#444;">(NIT: {_h(nit_raw)})</span>' if nit_raw else ""
    fc = firma_cfg or {}
    est = _merge_estilo_pdf(fc.get("estilo_pdf"), estilo_formato_codigo)
    elaboro_n = _h(str(fc.get("elaboro_nombre") or "").strip() or "—")
    elaboro_c = _h(str(fc.get("elaboro_cargo") or "").strip() or "—")
    reviso_n = _h(str(fc.get("reviso_nombre") or "").strip() or "—")
    reviso_c = _h(str(fc.get("reviso_cargo") or "").strip() or "—")
    aprobo_n = _h(str(fc.get("aprobo_nombre") or "").strip() or "—")
    aprobo_c = _h(str(fc.get("aprobo_cargo") or "").strip() or "—")
    lbl = "font-size:6pt;font-weight:bold;color:#111;text-transform:uppercase;letter-spacing:0.2px;"
    und = "border-bottom:1px solid #1f2937;font-size:7pt;padding:1px 0 2px 0;margin-top:1px;"
    plan = _cc_conc_plan_filas_con_subtotal_capitulo(list(items or []))
    cap_st_bg = est.get("capitulo_subtotal_bg") or "#93c5fd"
    parts: list[str] = []
    parts.append(f"""<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:pdf="http://www.xhtml2pdf.org/pdf">
<head><meta charset="UTF-8"/><title>{_h(codigo_ccd)}</title>
<style type="text/css">
@page {{ size: letter; margin: 8mm 10mm 5mm 10mm; }}
.cc001-tabla-items {{ width:100%; border-collapse:collapse; table-layout:fixed; }}
.cc001-tabla-items thead {{ display: table-header-group; }}
.cc001-tabla-items tr.cc001-cap-sub {{ page-break-inside: avoid; }}
.cc001-tabla-items tr.cc001-grand-sub {{ page-break-inside: avoid; }}
.ccd-cc001-firmas-wrap {{ margin-top: 5mm; page-break-inside: avoid; }}
.ccd-cc001-firmas-tbl {{ width: 100%; border-collapse: collapse; table-layout: fixed; }}
.ccd-cc001-firmas-tbl td {{ vertical-align: top; }}
.ccd-firma-slot-hdr {{ font-weight: bold; font-size: 6.5pt; margin: 0 0 1px 0; padding: 0; color: #111; line-height: 1.1; }}
.ccd-firma-slot-stack {{ overflow: hidden; box-sizing: border-box; padding: 0; margin: 0; }}
.ccd-firma-slot-body {{
  height: 0.75cm;
  min-height: 0.75cm;
  max-height: 0.75cm;
  overflow: hidden;
  box-sizing: border-box;
  padding: 0;
  margin: 0;
}}
.ccd-firma-line {{
  border: none;
  border-top: 1px solid #111;
  width: 100%;
  height: 0;
  line-height: 0;
  font-size: 0;
  margin: 0 0 2px 0;
  padding: 0;
  overflow: hidden;
}}
.ccd-firma-meta {{
  font-size: 5.5pt; color: #333; line-height: 1.05; height: 10pt; max-height: 10pt;
  overflow: hidden; margin: 0; padding: 0; white-space: nowrap;
}}
.ccd-firma-nombre {{ font-weight: bold; font-size: 7pt; line-height: 1.1; margin: 1px 0 0 0; padding: 0; word-wrap: break-word; }}
.ccd-firma-cargo {{ font-size: 6.5pt; color: #444; line-height: 1.08; margin: 0; padding: 0; word-wrap: break-word; }}
.ccd-firma-img-cage {{ background: transparent !important; }}
.ccd-firma-img-cage td {{
  overflow: hidden !important;
  padding: 0 !important;
  background: transparent !important;
}}
.ccd-firma-img-cage img {{
  max-width: 100% !important;
  height: {_CCD_FIRMA_IMG_INNER_PT} !important;
  max-height: {_CCD_FIRMA_IMG_INNER_PT} !important;
  width: auto !important;
  display: block !important;
  margin: 0 auto !important;
  background: transparent !important;
}}
</style></head>
<body style="margin:0;padding:4px;font-family:Arial,Helvetica,sans-serif;font-size:7.5pt;color:#111;">
""")
    parts.append(f"""
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;{bd_blk};table-layout:fixed;">
<tr>
<td style="width:20%;{bd_blk};vertical-align:middle;padding:2px;text-align:center;background:#fff">
{logo_html}
</td>
<td style="width:48%;{bd_blk};vertical-align:middle;text-align:center;font-weight:bold;font-size:8.2pt;padding:3px 5px;line-height:1.1;height:32px;">
{_h(titulo_documento)}
</td>
<td style="width:32%;{bd_blk};vertical-align:middle;text-align:center;padding:3px 5px;">
<div style="color:#1e3a8a;font-weight:bold;font-size:12.5pt;letter-spacing:0.5px;line-height:1;">{_h(codigo_ccd)}</div>
<div style="font-size:8.5pt;color:#1e3a8a;font-weight:bold;margin-top:2px;">CCD · ClaraCore</div>
</td>
</tr>
<tr><td colspan="3" style="padding:0;border:none;">
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;{bd_blk};background:#fff">
<tr><td style="padding:2px 6px;border:none;">
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:none;">
<tr>
<td style="width:25%;padding:0 5px 2px 0;border:none;vertical-align:top;">
<div style="{lbl}">CONTRATO</div>
<div style="{und}">{_h(contrato.get('numero', ''))}</div>
</td>
<td style="width:25%;padding:0 5px 2px 0;border:none;vertical-align:top;">
<div style="{lbl}">FECHA</div>
<div style="{und}">{_h(fecha_gen)}</div>
</td>
<td style="width:25%;padding:0 5px 2px 0;border:none;vertical-align:top;">
<div style="{lbl}">{_h(c3_label)}</div>
<div style="{und}">{_h(c3_value)}</div>
</td>
<td style="width:25%;padding:0 0 2px 0;border:none;vertical-align:top;">
<div style="{lbl}">{_h(c4_label)}</div>
<div style="{und}">{_h(c4_value)}</div>
</td>
</tr>
<tr>
<td colspan="2" style="padding:3px 5px 1px 0;border:none;vertical-align:top;">
<div style="{lbl}">CONTRATISTA</div>
<div style="{und}">{contratista_nom}{nit_en_valor}</div>
</td>
<td colspan="2" style="padding:3px 0 1px 0;border:none;vertical-align:top;">
<div style="{lbl}">INTERVENTORÍA</div>
<div style="{und}">{interv}</div>
</td>
</tr>
</table>
</td></tr>
</table>
</td></tr>
</table>
""")
    parts.append('<table class="cc001-tabla-items" cellspacing="0" cellpadding="0">')
    # Thead 7 cols (no el thead 12 cols de CC-SUB-001): mismo encabezado que Excel.
    parts.append(_html_cc_conc_001_thead_items(bd, est["thead_bg"]))
    parts.append("<tbody>")
    if not items:
        parts.append(
            f"<tr><td colspan=\"7\" style=\"{bd};padding:5px;font-size:7pt;color:#6b7280\">"
            "Sin registros nivel 3 aprobados (y bloqueados) para este filtro.</td></tr>"
        )
    else:
        for row in plan:
            if row[0] == "item":
                _, it, idx = row
                row_bg = est["row_even_bg"] if idx % 2 == 0 else est["row_odd_bg"]
                parts.append(_html_cc_conc_001_tr_item(it, bd, row_bg))
            else:
                _, cap_lab, sub_amt = row
                parts.append(_html_cc_conc_001_tr_subtotal_capitulo(bd, cap_lab, sub_amt, cap_st_bg))
        st = _sanitize_ccd_hex_color(est.get("subtotal_bg"), "#dbeafe")
        parts.append(
            f"""<tr class="cc001-grand-sub" style="background:{st};">
<td colspan="5" style="{bd};text-align:right;padding:4px 6px;font-weight:bold;font-size:7.5pt;">SUB TOTAL:</td>
<td colspan="2" style="{bd};text-align:right;padding:4px 6px;font-weight:bold;font-size:7.5pt;">{_fm(total_costo)}</td>
</tr>"""
        )
    parts.append("</tbody></table>")
    em = elaboro_marca or ("", "", "", "")
    rm = reviso_marca or ("", "", "", "")
    am = aprobo_marca or ("", "", "", "")
    elaboro_td = _html_cc_sub_td_firma_columna(
        bd, "Elaboró:", elaboro_n, elaboro_c, elaboro_firma_data_uri,
        marca_nombre=em[0], marca_cargo=em[1], marca_fecha=em[2], marca_hora=em[3],
    )
    reviso_td = _html_cc_sub_td_firma_columna(
        bd, "Revisó:", reviso_n, reviso_c, reviso_firma_data_uri,
        marca_nombre=rm[0], marca_cargo=rm[1], marca_fecha=rm[2], marca_hora=rm[3],
    )
    aprobo_td = _html_cc_sub_td_firma_columna(
        bd, "Aprobó:", aprobo_n, aprobo_c, aprobo_firma_data_uri,
        marca_nombre=am[0], marca_cargo=am[1], marca_fecha=am[2], marca_hora=am[3],
    )
    parts.append(f"""
<div class="ccd-cc001-firmas-wrap">
<table class="ccd-cc001-firmas-tbl" cellspacing="0" cellpadding="0">
<tr>
{elaboro_td}
{reviso_td}
{aprobo_td}
</tr>
</table>
</div>
<p style="font-size:6pt;color:#64748b;margin-top:6px;text-align:center;">
{_h(pie_contexto)} · Generado ClaraCore · {_h(usuario_cargo)} · Sesión: {_h(usuario_nombre)}
</p>
</body></html>""")
    return "".join(parts)


def _html_corte_sub(contrato, sub, corte, items, total_costo, usuario_nombre, usuario_cargo):
    now = datetime.now(pytz.timezone("America/Bogota")).strftime("%d %b %y, %I:%M %p")
    # Sin logo en PDF: evita descargas y <img> (xhtml2pdf es frágil con imágenes/data URI largas).
    logo_td = "<span style='font-size:7pt;color:#6b7280'>LOGO CONTRATISTA</span>"

    ROWS_PER_PAGE = 40

    def bloque_encabezado():
        return f"""
<table class="w100 hdr-outer">
  <tr>
    <td class="hdr-logo">{logo_td}</td>
    <td class="hdr-main" style="border-right:1px solid #9ca3af"><div class="doc-title">INFORME CORTE DE SUB CONTRATISTA</div></td>
    <td class="hdr-main" style="width:190px;border-right:1px solid #9ca3af"><div class="doc-code">UNION TEMPORAL MURCON</div></td>
    <td class="hdr-main" style="width:95px"><div class="doc-code">SICOE</div></td>
  </tr>
</table>
<table class="w100 doc-meta">
  <tr>
    <td style="width:25%"><span class="lbl">CONTRATO</span><br/><span class="val">{_h(contrato.get('numero',''))}</span></td>
    <td style="width:20%"><span class="lbl">FECHA:</span><br/><span class="val">{_h(now)}</span></td>
    <td style="width:40%"><span class="lbl">SUB CONTRATISTA:</span><br/><span class="val">{_h((sub.get('razon_social','') or '').upper())}</span></td>
    <td style="width:15%"><span class="lbl">CORTE</span><br/><span class="val">{_h(corte.get('consecutivo',''))}</span></td>
  </tr>
  <tr>
    <td colspan="2"><span class="lbl">CONTRATISTA:</span><br/><span class="val">{_h(contrato.get('contratista',''))}</span></td>
    <td colspan="2"><span class="lbl">INTERVENTORÍA:</span><br/><span class="val">{_h(contrato.get('interventoria',''))}</span></td>
  </tr>
  <tr>
    <td colspan="4"><span class="lbl">NIT SUB:</span><br/><span class="val">{_h(sub.get('nit',''))}</span></td>
  </tr>
</table>
"""

    chunks = [items[i:i + ROWS_PER_PAGE] for i in range(0, len(items), ROWS_PER_PAGE)] or [[]]
    tablas = ""
    for ci, chunk in enumerate(chunks):
        if ci > 0:
            tablas += "<pdf:nextpage />"
        tablas += bloque_encabezado()
        tablas += """
<div class="section-bar">CANTIDADES APROBADAS POR SUBCONTRATISTA</div>
<table class="w100">
  <tr>
    <th class="data-th" style="width:10%">ITEM</th>
    <th class="data-th" style="width:8%">UNIDAD</th>
    <th class="data-th" style="width:12%">CANTIDAD</th>
    <th class="data-th" style="width:16%">VALOR UNIT.</th>
    <th class="data-th" style="width:18%">COSTO DIR.</th>
    <th class="data-th" style="width:36%">DESCRIPCIÓN</th>
  </tr>
"""
        for i, item in enumerate(chunk):
            cls = "even" if i % 2 == 0 else ""
            tablas += f"""<tr class="{cls}">
            <td class="data-td" style="text-align:center">{_h(item.get('item_numero',''))}</td>
            <td class="data-td" style="text-align:center">{_h(item.get('unidad',''))}</td>
            <td class="data-td" style="text-align:right">{_fn(item.get('cantidad'))}</td>
            <td class="data-td" style="text-align:right">{_fm(item.get('vlr_unitario_sub'))}</td>
            <td class="data-td" style="text-align:right">{_fm(item.get('costo_directo'))}</td>
            <td class="data-td">{_h(item.get('item_descripcion',''))}</td>
        </tr>"""
        if ci == len(chunks) - 1:
            tablas += f"""
  <tr>
    <td class="total-td" colspan="4" style="text-align:right;padding-right:10px">SUB TOTAL:</td>
    <td class="total-td" style="text-align:right">{_fm(total_costo)}</td>
    <td class="total-td"></td>
  </tr>
"""
        tablas += "</table>"

    # Sin bloque de firmas (xhtml2pdf es inestable con saltos extra + tablas de firmas). Se reintroducirá en una versión posterior.
    pie_periodo = (
        f"Período del corte: {_fd(corte.get('fecha_inicio'))} — {_fd(corte.get('fecha_fin'))}. "
        f"Generado en sesión: {_h(usuario_nombre)} ({_h(usuario_cargo)})."
    )

    return f"""<!DOCTYPE html><html><head><meta charset="UTF-8"/>
<style>{BASE_CSS}
</style></head><body>
{tablas}

<p style="font-size:7.5pt;color:#555;margin:10px 0 6px 0">{pie_periodo}</p>
<div class="doc-footer">
  Documento institucional de control interno. Prohibida su reproduccion parcial o total sin autorizacion escrita.
</div>

</body></html>"""

def _html_corte_sub_fallback(contrato, sub, corte, items, total_costo, usuario_nombre, usuario_cargo):
    """Plantilla simple y estable (sin logo ni layout complejo) para no bloquear operación."""
    filas = ""
    for item in items:
        filas += f"""<tr>
          <td style="border:1px solid #999;padding:4px">{_h(item.get('item_numero',''))}</td>
          <td style="border:1px solid #999;padding:4px">{_h(item.get('item_descripcion',''))}</td>
          <td style="border:1px solid #999;padding:4px;text-align:center">{_h(item.get('unidad',''))}</td>
          <td style="border:1px solid #999;padding:4px;text-align:right">{_fn(item.get('cantidad',0))}</td>
          <td style="border:1px solid #999;padding:4px;text-align:right">{_fm(item.get('vlr_unitario_sub',0))}</td>
          <td style="border:1px solid #999;padding:4px;text-align:right">{_fm(item.get('costo_directo',0))}</td>
        </tr>"""

    return f"""<!DOCTYPE html><html><head><meta charset="UTF-8"/></head>
<body style="font-family:Arial,sans-serif;font-size:9pt;color:#111">
  <h2 style="margin:0 0 6px 0">INFORME CORTE DE SUB CONTRATISTA (MODO SEGURO)</h2>
  <div style="margin-bottom:8px">
    <b>Contrato:</b> {_h(contrato.get('numero',''))} &nbsp;|&nbsp;
    <b>Subcontratista:</b> {_h(sub.get('razon_social',''))} &nbsp;|&nbsp;
    <b>Corte:</b> {_h(corte.get('consecutivo',''))}
  </div>
  <table style="width:100%;border-collapse:collapse">
    <tr style="background:#eee">
      <th style="border:1px solid #999;padding:4px">Item</th>
      <th style="border:1px solid #999;padding:4px">Descripcion</th>
      <th style="border:1px solid #999;padding:4px">Und</th>
      <th style="border:1px solid #999;padding:4px">Cantidad</th>
      <th style="border:1px solid #999;padding:4px">Vlr Unit.</th>
      <th style="border:1px solid #999;padding:4px">Costo Dir.</th>
    </tr>
    {filas}
    <tr>
      <td colspan="5" style="border:1px solid #999;padding:4px;text-align:right"><b>SUB TOTAL</b></td>
      <td style="border:1px solid #999;padding:4px;text-align:right"><b>{_fm(total_costo)}</b></td>
    </tr>
  </table>
  <div style="margin-top:14px">
    <b>Generado por:</b> {_h(usuario_nombre)} - {_h(usuario_cargo)}
  </div>
  <div style="margin-top:10px;font-size:7pt;color:#555">
    Documento institucional de control interno. Prohibida su reproduccion parcial o total sin autorizacion escrita.
  </div>
</body></html>"""


def _html_corte_sub_minima(contrato, sub, corte, items, total_costo, usuario_nombre, usuario_cargo, err1: str, err2: str) -> str:
    """Último recurso CC-SUB-001: tabla simple sin estilos complejos ni firmas multipágina."""
    filas = ""
    for item in items:
        filas += f"""<tr>
          <td>{_h(item.get("item_numero", ""))}</td>
          <td>{_h(item.get("unidad", ""))}</td>
          <td>{_fn(item.get("cantidad"))}</td>
          <td>{_fm(item.get("vlr_unitario_sub"))}</td>
          <td>{_fm(item.get("costo_directo"))}</td>
          <td>{_h(item.get("item_descripcion", ""))}</td>
        </tr>"""
    return f"""<!DOCTYPE html><html><head><meta charset="UTF-8"/></head>
<body style="font-family:Arial,sans-serif;font-size:9pt">
  <p style="color:#b45309;font-size:8pt">Vista simplificada CC-SUB-001. Motivo: {_h((err1 + " | " + err2)[:500])}</p>
  <p><b>Contrato</b> {_h(contrato.get("numero", ""))} · <b>Sub</b> {_h(sub.get("razon_social", ""))} · <b>Corte</b> {_h(corte.get("consecutivo", ""))}</p>
  <table border="1" cellpadding="4" style="border-collapse:collapse;width:100%">
    <tr><th>Ítem</th><th>Und</th><th>Cant</th><th>Vlr u.</th><th>Costo</th><th>Descripción</th></tr>
    {filas}
    <tr><td colspan="4" align="right"><b>Subtotal</b></td><td colspan="2"><b>{_fm(total_costo)}</b></td></tr>
  </table>
  <p>{_h(usuario_nombre)} — {_h(usuario_cargo)}</p>
</body></html>"""


def _html_memoria_minima(contrato, sub, corte, item_info, registros, usuario_nombre, usuario_cargo, err_note: str) -> str:
    """Si la plantilla completa falla (datos raros / xhtml2pdf), al menos un PDF legible."""
    filas = ""
    plan = _memoria_plan_filas_detalle(registros)
    unidad = str(item_info.get("unidad") or "").strip()
    for entry in plan:
        if entry.get("kind") == "subtramo":
            tramo = str(entry.get("tramo") or "—")
            sub_sum = _memoria_total_cantidad_registros(entry.get("regs") or [])
            filas += f"""<tr style="background:#dbeafe">
          <td colspan="3" style="border:1px solid #999;padding:4px;text-align:right;font-weight:bold">Total tramo {_h(tramo)}</td>
          <td style="border:1px solid #999;padding:4px;text-align:right;font-weight:bold">{_fn_cant_informe(sub_sum)}</td>
          <td style="border:1px solid #999;padding:4px;font-weight:bold">{_h(unidad)}</td>
        </tr>"""
            continue
        r = entry.get("reg") or {}
        filas += f"""<tr>
          <td style="border:1px solid #999;padding:4px">{_h(r.get("numero_registro"))}</td>
          <td style="border:1px solid #999;padding:4px">{_h(_memoria_abscisas_txt(r))}</td>
          <td style="border:1px solid #999;padding:4px">{_fn_cant_informe(_memoria_cant_tot_excel(r))}</td>
          <td style="border:1px solid #999;padding:4px">{_h((r.get("observacion") or "")[:300])}</td>
          <td style="border:1px solid #999;padding:4px">&nbsp;</td>
        </tr>"""
    total_cant = _memoria_total_cantidad_registros(registros)
    return f"""<!DOCTYPE html><html><head><meta charset="UTF-8"/></head>
<body style="font-family:Arial,sans-serif;font-size:9pt;color:#111">
  <p style="color:#b45309;font-size:8pt">Vista simplificada (hubo un problema al armar el formato completo): {_h(err_note[:400])}</p>
  <h2 style="margin:0 0 8px 0">CC-SUB-002 · {_h(item_info.get("item_numero", ""))}</h2>
  <p><b>Contrato:</b> {_h(contrato.get("numero", ""))} &nbsp; <b>Sub:</b> {_h(sub.get("razon_social", ""))} &nbsp; <b>Corte:</b> {_h(corte.get("consecutivo", ""))}</p>
  <table border="1" cellpadding="4" style="border-collapse:collapse;width:100%">
    <tr><th>N°</th><th>Abscisas</th><th>Cant tot</th><th>Observación</th><th>Und</th></tr>
    {filas}
    <tr style="background:#e5e7eb"><td colspan="2" align="right"><b>CANTIDAD TOTAL DEL ÍTEM</b></td><td align="right"><b>{_fn_cant_informe(total_cant)}</b></td><td colspan="2"><b>{_h(unidad)}</b></td></tr>
  </table>
  <p>{_h(usuario_nombre)} — {_h(usuario_cargo)}</p>
</body></html>"""


def _html_mem002_bloque_firmas(
    sub: dict,
    firma_cfg: Optional[Dict[str, Any]],
    elaboro_firma_data_uri: Optional[str] = None,
    reviso_firma_data_uri: Optional[str] = None,
    *,
    aprobo_firma_data_uri: Optional[str] = None,
    aprobo_interventoria_desde_config: bool = False,
    footer_frame: bool = False,
    elaboro_marca: Optional[Tuple[str, str, str, str]] = None,
    reviso_marca: Optional[Tuple[str, str, str, str]] = None,
    aprobo_marca: Optional[Tuple[str, str, str, str]] = None,
) -> str:
    """Tres columnas Elaboró / Revisó / Aprobó: subcontratista (CC-SUB) o interventoría desde biblioteca (CC-SEM/MES).

    ``footer_frame=True``: id firmasFooter para @frame (criterio CC-MES-001, pie de cada página).
    """
    fc = firma_cfg or {}
    elaboro_n = _h(str(fc.get("elaboro_nombre") or "").strip() or "—")
    elaboro_c = _h(str(fc.get("elaboro_cargo") or "").strip() or "—")
    reviso_n = _h(str(fc.get("reviso_nombre") or "").strip() or "—")
    reviso_c = _h(str(fc.get("reviso_cargo") or "").strip() or "—")
    bd = "border:1px solid #9ca3af"
    em = elaboro_marca or ("", "", "", "")
    rm = reviso_marca or ("", "", "", "")
    am = aprobo_marca or ("", "", "", "")
    elaboro_td = _html_cc_sub_td_firma_columna(
        bd,
        "Elaboró:",
        elaboro_n,
        elaboro_c,
        elaboro_firma_data_uri,
        memoria_compact=True,
        marca_nombre=em[0],
        marca_cargo=em[1],
        marca_fecha=em[2],
        marca_hora=em[3],
    )
    reviso_td = _html_cc_sub_td_firma_columna(
        bd,
        "Revisó:",
        reviso_n,
        reviso_c,
        reviso_firma_data_uri,
        memoria_compact=True,
        marca_nombre=rm[0],
        marca_cargo=rm[1],
        marca_fecha=rm[2],
        marca_hora=rm[3],
    )
    if aprobo_interventoria_desde_config:
        aprobo_n = _h(str(fc.get("aprobo_nombre") or "").strip() or "—")
        aprobo_c = _h(str(fc.get("aprobo_cargo") or "").strip() or "—")
        aprobo_td = _html_cc_sub_td_firma_columna(
            bd,
            "Aprobó:",
            aprobo_n,
            aprobo_c,
            aprobo_firma_data_uri,
            memoria_compact=True,
            marca_nombre=am[0],
            marca_cargo=am[1],
            marca_fecha=am[2],
            marca_hora=am[3],
        )
    else:
        aprobo_empresa = _h(str(sub.get("razon_social") or "").strip() or "—")
        aprobo_rep = _h(str(sub.get("nombre_contacto") or "").strip() or "—")
        aprobo_td = f"""<td style="width:33.33%;{bd};padding:1px 3px;font-size:6pt;vertical-align:top;">
<div class="ccd-firma-slot-hdr">Aprobó:</div>
<div class="ccd-firma-slot-stack">
<div class="ccd-firma-line"></div>
<table class="ccd-firma-img-cage" cellspacing="0" cellpadding="0" width="100%" style="border-collapse:collapse;table-layout:fixed;background:transparent;margin:0;">
<tr><td style="height:{_CCD_FIRMA_MEM002_BOX_PT};max-height:{_CCD_FIRMA_MEM002_BOX_PT};min-height:{_CCD_FIRMA_MEM002_BOX_PT};overflow:hidden;vertical-align:middle;text-align:center;line-height:0;font-size:0;padding:0;border:none;background:transparent;">&nbsp;</td></tr>
</table>
<div class="ccd-firma-meta">{aprobo_empresa} – Representante: {aprobo_rep}</div>
</div>
</td>"""
    firmas_attr = ' id="firmasFooter"' if footer_frame else ""
    return f"""<div class="mem002-firmas-wrap"{firmas_attr}>
<table class="mem002-firmas-tbl" cellspacing="0" cellpadding="0">
<tr>
{elaboro_td}
{reviso_td}
{aprobo_td}
</tr>
</table>
</div>"""


# Medido en el PDF (letter landscape, márgenes 4 mm):
# cabecera MES compacta (institucional + banda) ≈ 32–36 mm → presupuesto 38 mm.
# Con firmas en @frame el cierre en flujo es total + leyenda (~12–14 mm).
_MEM002_HOJA_UTIL_MM = 205.9
_MEM002_CABECERA_MM = 38.0
_MEM002_BARRA_THEAD_MM = 12.0
_MEM002_CIERRE_MM = 22.0
_MEM002_CIERRE_FIRMAS_PIE_MM = 14.0
_MEM002_FILA_BASE_MM = 3.4
_MEM002_FILA_LINEA_MM = 2.55
_MEM002_OBS_CHARS = 74
# Márgenes base 4 mm (@page); con firmas_pie el inferior pasa a BOTTOM+ALTO+SEPARACIÓN.
_MEM002_MARGEN_BASE_MM = 4.0


def _memoria_altura_entrada_mm(entry: Any) -> float:
    """Alto estimado de una fila del detalle, un poco por encima del medido."""
    if not isinstance(entry, dict) or entry.get("kind") != "reg":
        return 4.0
    reg = entry.get("reg") if isinstance(entry.get("reg"), dict) else {}
    obs = str(reg.get("observacion") or "")
    if reg.get("foto_numero"):
        obs = f"{obs} [Foto {reg.get('foto_numero')}]"
    lineas = max(1, (len(obs) + _MEM002_OBS_CHARS - 1) // _MEM002_OBS_CHARS)
    enlace = reg.get("enlace_soporte")
    n_enl = len(enlace) if isinstance(enlace, list) else (1 if str(enlace or "").strip() else 0)
    lineas = min(8, max(lineas, n_enl or 1))
    return _MEM002_FILA_BASE_MM + (lineas - 1) * _MEM002_FILA_LINEA_MM


def _memoria_hoja_util_mm(*, firmas_pie: bool = False) -> float:
    util = _MEM002_HOJA_UTIL_MM
    if firmas_pie:
        margen_inf = (
            _CC_MES_FIRMAS_BOTTOM_MM + _CC_MES_FIRMAS_ALTO_MM + _CC_MES_FIRMAS_SEPARACION_MM
        )
        util -= max(0.0, margen_inf - _MEM002_MARGEN_BASE_MM)
    return util


def _memoria_presupuesto_hoja_mm(primera: bool, *, firmas_pie: bool = False) -> float:
    util = _memoria_hoja_util_mm(firmas_pie=firmas_pie)
    if primera:
        return util - _MEM002_CABECERA_MM
    return util - _MEM002_BARRA_THEAD_MM


def _memoria_cierre_mm(*, firmas_pie: bool = False) -> float:
    return _MEM002_CIERRE_FIRMAS_PIE_MM if firmas_pie else _MEM002_CIERRE_MM


def _memoria_indice_inicio_ultimo_tramo(filas: List[Any]) -> int:
    """Índice del primer `reg` del último tramo (acompaña al cierre anti-huérfano)."""
    if not filas:
        return 0
    last_sub = None
    for i in range(len(filas) - 1, -1, -1):
        e = filas[i]
        if isinstance(e, dict) and e.get("kind") == "subtramo":
            last_sub = i
            break
    if last_sub is None:
        return max(0, len(filas) - 1)
    # Retrocede hasta el inicio del grupo de regs de ese tramo.
    j = last_sub - 1
    while j >= 0:
        e = filas[j]
        if isinstance(e, dict) and e.get("kind") == "subtramo":
            return j + 1
        if isinstance(e, dict) and e.get("kind") == "reg":
            j -= 1
            continue
        break
    return max(0, j + 1)


def _chunks_memoria_detalle(
    registros: List[Any],
    rows_primera_hoja: int,
    rows_hoja_siguiente: int,
    *,
    firmas_pie: bool = False,
) -> List[List[Any]]:
    """Parte el detalle según lo que cabe en la hoja, no con una cuota fija de filas.

    El cierre (CANTIDAD TOTAL + leyenda) viaja con el último tramo completo: nunca
    queda solo en una página. Los argumentos de cuota se conservan por los
    llamadores; el corte lo decide la altura.
    """
    del rows_primera_hoja, rows_hoja_siguiente
    cierre = _memoria_cierre_mm(firmas_pie=firmas_pie)
    filas = list(registros or [])
    if not filas:
        return [[]]
    chunks: List[List[Any]] = []
    i = 0
    n = len(filas)
    primera = True
    while i < n:
        presupuesto = _memoria_presupuesto_hoja_mm(primera, firmas_pie=firmas_pie)
        resto = sum(_memoria_altura_entrada_mm(filas[k]) for k in range(i, n))
        if resto + cierre <= presupuesto:
            chunks.append(filas[i:])
            break
        # Hoja intermedia: llenar sin dejar el cierre (ni el último tramo) solo.
        usado = 0.0
        j = i
        while j < n - 1:
            alto = _memoria_altura_entrada_mm(filas[j])
            if j > i and usado + alto > presupuesto:
                break
            usado += alto
            j += 1
        if j == i:
            j = i + 1
        chunks.append(filas[i:j])
        i = j
        primera = False
    if len(chunks) >= 2:
        previo = chunks[-2]
        ultimo = chunks[-1]
        presupuesto = _memoria_presupuesto_hoja_mm(len(chunks) == 2, firmas_pie=firmas_pie)
        usado = sum(_memoria_altura_entrada_mm(e) for e in previo)
        extra = sum(_memoria_altura_entrada_mm(e) for e in ultimo)
        if usado + extra + cierre <= presupuesto:
            chunks[-2] = previo + ultimo
            chunks.pop()
    # Anti-huérfano: último tramo completo siempre en el chunk final (con el cierre).
    ini_tramo = _memoria_indice_inicio_ultimo_tramo(filas)
    if ini_tramo > 0 and ini_tramo < n:
        prefijo = filas[:ini_tramo]
        tramo_final = filas[ini_tramo:]
        rechunks = _chunks_memoria_detalle_sin_cierre(prefijo, firmas_pie=firmas_pie)
        alto_tramo = sum(_memoria_altura_entrada_mm(e) for e in tramo_final)
        if not rechunks:
            chunks = [tramo_final]
        else:
            presupuesto_ult = _memoria_presupuesto_hoja_mm(False, firmas_pie=firmas_pie)
            cola = rechunks[-1]
            if (
                sum(_memoria_altura_entrada_mm(e) for e in cola)
                + alto_tramo
                + cierre
                <= presupuesto_ult
            ):
                rechunks[-1] = cola + tramo_final
                chunks = rechunks
            else:
                chunks = rechunks + [tramo_final]
    return chunks


def _chunks_memoria_detalle_sin_cierre(
    filas: List[Any], *, firmas_pie: bool = False
) -> List[List[Any]]:
    """Empaqueta filas sin reservar cierre (hojas intermedias del prefijo)."""
    if not filas:
        return []
    chunks: List[List[Any]] = []
    i = 0
    n = len(filas)
    primera = True
    while i < n:
        presupuesto = _memoria_presupuesto_hoja_mm(primera, firmas_pie=firmas_pie)
        resto = sum(_memoria_altura_entrada_mm(filas[k]) for k in range(i, n))
        if resto <= presupuesto:
            chunks.append(filas[i:])
            break
        usado = 0.0
        j = i
        while j < n:
            alto = _memoria_altura_entrada_mm(filas[j])
            if j > i and usado + alto > presupuesto:
                break
            usado += alto
            j += 1
        if j == i:
            j = i + 1
        chunks.append(filas[i:j])
        i = j
        primera = False
    return chunks


def _memoria_pdf_estilo_css(est: Dict[str, str]) -> str:
    """CSS extra CC-SUB-002 según estilo guardado en biblioteca (colores ya validados)."""
    sb = _sanitize_ccd_hex_color(est.get("section_bar_bg"), "#e5e7eb")
    st = _sanitize_ccd_hex_color(est.get("section_bar_text"), "#111827")
    th = _sanitize_ccd_hex_color(est.get("thead_bg"), "#f3f4f6")
    ev = _sanitize_ccd_hex_color(est.get("row_even_bg"), "#f8fafc")
    od = _sanitize_ccd_hex_color(est.get("row_odd_bg"), "#ffffff")
    su = _sanitize_ccd_hex_color(est.get("subtotal_bg"), "#e5e7eb")
    return (
        f"body.mem002-doc .section-bar.mem002-section{{background:{sb}!important;color:{st}!important;}}"
        f"body.mem002-doc .mem002-detail th.data-th{{background:{th}!important;}}"
        f"body.mem002-doc .mem002-detail tr.even td{{background:{ev}!important;}}"
        f"body.mem002-doc .mem002-detail tr.odd td{{background:{od}!important;}}"
        f"body.mem002-doc .mem002-detail tr.subtramo td.mem002-subtramo{{background:{su}!important;}}"
        f"body.mem002-doc .mem002-total-wrap td.total-td{{background:{su}!important;}}"
    )


def _wrap_memoria_item_html(
    body_html: str,
    estilo_css: str,
    *,
    firmas_pie: bool = False,
) -> str:
    page_css = _memoria002_page_css(firmas_pie=firmas_pie)
    return f"""<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:pdf="http://www.xhtml2pdf.org/pdf">
<head><meta charset="UTF-8"/>
<style>{page_css}{BASE_CSS_SHARED}{MEMORIA002_CSS_BODY}{estilo_css}</style></head>
<body class="mem002-doc">
{body_html}
</body></html>"""


# ── Template CC-SUB-002 ────────────────────────────────────────────────────────

def _html_memoria_item_body(
    contrato,
    sub,
    corte,
    item_info,
    registros,
    usuario_nombre,
    usuario_cargo,
    firma_cfg: Optional[Dict[str, Any]] = None,
    elaboro_firma_data_uri: Optional[str] = None,
    reviso_firma_data_uri: Optional[str] = None,
    *,
    conc_meta: Optional[Dict[str, Any]] = None,
    aprobo_firma_data_uri: Optional[str] = None,
    aprobo_interventoria_desde_config: bool = False,
    pie_fotos_contexto: Optional[str] = None,
    firmas_pie: bool = False,
    emitir_firmas: bool = True,
    elaboro_marca: Optional[Tuple[str, str, str, str]] = None,
    reviso_marca: Optional[Tuple[str, str, str, str]] = None,
    aprobo_marca: Optional[Tuple[str, str, str, str]] = None,
    sin_validacion_sub: bool = False,
    generado_display: Optional[str] = None,
):
    # Filas: CANT TOT = valor guardado. Total ítem = suma directa (sin redondeo intermedio).
    total_cant = _memoria_total_cantidad_registros(registros)

    # La altura de la fila decide el corte. 26/30 se conservan en la llamada;
    # una cuota fija partía la hoja con el total y las firmas solos.
    ROWS_MEMORIA_PRIMERA_HOJA = 26
    ROWS_MEMORIA_SIGUIENTES = 30
    # Plantilla fija 3×2 (6 por página). Alto de caja = espacio útil medido
    # (encabezado + sección + pies + franja firmas); ver _MEMORIA_MEDIA_BOX_H_CM.
    FOTOS_PER_PAGE = _MEMORIA_MEDIA_FOTOS_PER_PAGE
    FOTOS_COLS = _MEMORIA_MEDIA_FOTOS_COLS
    FOTO_BOX_H = f"{_MEMORIA_MEDIA_BOX_H_CM:.2f}cm"

    fotos = _dedupe_fotos_memoria(registros)
    graficos = _dedupe_graficos_memoria(registros)
    # Prefetch: data-URI contain-escaladas (xhtml2pdf no respeta max-width/height CSS).
    media_prepared = _memoria_prefetch_media_uris(
        [f.get("foto_url") for f in fotos]
        + [g.get("grafico_url") for g in graficos]
    )
    cap_val = _capitulo_memoria(item_info, registros) or "—"

    def encabezado():
        # Encabezado institucional + banda de identificación.
        # CC-MES-002: logo|título 2 líneas|código (altura doble) +
        #   CONTRATO|OBJETO|Acta|Período · Cap.|Ítem|Und. · Descripción.
        # CC-SUB/SEM-002: banda 5 campos + fila ítem|descripción|unidad.
        bd = "border:1px solid #9ca3af"
        titulo = "RESUMEN ACTIVIDADES CONCILIACIÓN CORTE SUBCONTRATISTA"
        codigo_raw = "CC-SUB-002"
        if conc_meta:
            titulo = str(conc_meta.get("titulo") or titulo)
            codigo_raw = str(conc_meta.get("codigo") or codigo_raw)
        codigo_h = _h(codigo_raw)
        it_num = _h(str(item_info.get("item_numero") or ""))
        # Descripción completa del listado (sin recorte ni ellipsis).
        it_desc = _h(str(item_info.get("item_descripcion") or "").strip())
        it_und = _h(str(item_info.get("unidad") or ""))
        lbl = "font-size:5.5pt;color:#555;font-weight:normal;"
        val = "font-size:6.5pt;font-weight:bold;color:#1a1a2e;line-height:1.12;"
        lbl_blk = "font-size:6pt;color:#555;font-weight:normal;display:block;margin:0;padding:0;line-height:1.05;"
        es_mes = _memoria_es_banda_mes_3filas(conc_meta, codigo_raw)

        if es_mes:
            # ~mitad+ de la altura previa (2.28cm): franja compacta sin vacío.
            fila1_h = "1.20cm"
            logo_box_h = "1.05cm"
            logo_html = _html_logo_contratista(contrato, compact=True, compact_box_height=logo_box_h)
            titulo_html = (
                f'<div style="font-size:7.5pt;font-weight:bold;color:#111827;text-transform:uppercase;'
                f'line-height:1.1;">{_h(_MEMORIA_MES_TITULO_L1)}</div>'
                f'<div style="font-size:6.5pt;font-weight:bold;color:#111827;text-transform:uppercase;'
                f'line-height:1.1;margin-top:1px;">{_h(_MEMORIA_MES_TITULO_L2)}</div>'
            )
            # Anchos alineados a Excel: A:B≈16% · C:I≈69% · J≈15%
            head_inst = f"""<tr>
<td style="width:16%;{bd};padding:1px 2px;vertical-align:middle;text-align:center;height:{fila1_h};min-height:{fila1_h};">
{logo_html}
</td>
<td style="width:69%;{bd};padding:2px 6px;vertical-align:middle;text-align:center;height:{fila1_h};min-height:{fila1_h};">
{titulo_html}
</td>
<td style="width:15%;{bd};padding:1px 2px;vertical-align:middle;text-align:center;height:{fila1_h};min-height:{fila1_h};">
<div style="font-size:10pt;font-weight:bold;color:#1e40af;line-height:1.05;">{codigo_h}</div>
<div style="font-size:5.5pt;color:#64748b;margin-top:1px;">CCD</div>
</td>
</tr>"""
        else:
            fila1_h = "1.14cm"
            logo_box_h = "1.08cm"
            logo_html = _html_logo_contratista(contrato, compact=True, compact_box_height=logo_box_h)
            head_inst = f"""<tr>
<td style="width:17%;{bd};padding:1px 2px;vertical-align:middle;text-align:center;height:{fila1_h};min-height:{fila1_h};">
{logo_html}
</td>
<td style="width:65%;{bd};padding:2px 6px;vertical-align:middle;text-align:center;height:{fila1_h};min-height:{fila1_h};">
<div style="font-size:6.8pt;font-weight:bold;color:#111827;text-transform:uppercase;line-height:1.08;">{_h(titulo)}</div>
</td>
<td style="width:18%;{bd};padding:2px;vertical-align:middle;text-align:center;height:{fila1_h};min-height:{fila1_h};">
<div style="font-size:10pt;font-weight:bold;color:#1e40af;line-height:1;">{codigo_h}</div>
<div style="font-size:6pt;color:#64748b;margin-top:1px;">CCD</div>
</td>
</tr>"""

        def _td_lv(
            lab: str,
            celval: Any,
            width_pct: str,
            *,
            bold_val: bool = True,
            extra_class: str = "",
            v_align: str = "middle",
        ) -> str:
            vstyle = val if bold_val else (
                "font-size:6.5pt;font-weight:normal;color:#1a1a2e;line-height:1.18;"
                "text-transform:none;word-wrap:break-word;overflow-wrap:break-word;"
            )
            shown = _h(str(celval) if celval not in (None, "") else "—")
            cls = f' class="{extra_class}"' if extra_class else ""
            inner = (
                f'<div{cls} style="{vstyle};margin:1px 0 0 0;padding:0;">{shown}</div>'
                if extra_class
                else f'<span style="{vstyle};display:block;margin:1px 0 0 0;padding:0;">{shown}</span>'
            )
            return (
                f'<td style="width:{width_pct};{bd};padding:2px 4px;vertical-align:{v_align};">'
                f'<span style="{lbl_blk}">{_h(lab)}</span>'
                f"{inner}"
                f"</td>"
            )

        if es_mes:
            cells3 = _memoria_mes_3filas_id_cells(conc_meta)
            ctr_val = cells3[0][1]
            obj_val = cells3[1][1]
            if obj_val in (None, "", "—"):
                obj_val = str((contrato or {}).get("objeto") or "").strip() or "—"
            if ctr_val in (None, "", "—"):
                ctr_val = str((contrato or {}).get("numero") or "").strip() or "—"
            # Anchos ≈ Excel: CONTRATO A:B ~16% · OBJETO C:H ~45% · Acta I ~15% · Período J ~24%
            r_id = (
                "<tr>"
                + _td_lv("CONTRATO", ctr_val, "16%")
                + _td_lv("OBJETO", obj_val, "45%", bold_val=False, extra_class="mem002-objeto")
                + _td_lv("ACTA RPO", cells3[2][1], "15%")
                + _td_lv("PERÍODO", cells3[3][1], "24%")
                + "</tr>"
            )
            # Misma grilla de 4 cols que CONTRATO|OBJETO|Acta|Período (Capítulo ocupa 2).
            r_cap = f"""<tr>
<td colspan="2" style="width:61%;{bd};padding:2px 4px;vertical-align:middle;">
<span style="{lbl_blk}">CAPÍTULO</span>
<span style="{val};display:block;margin:1px 0 0 0;padding:0;">{_h(str(cap_val) if cap_val not in (None, '') else '—')}</span>
</td>
{_td_lv("ÍTEM", item_info.get("item_numero") or "", "15%")}
{_td_lv("UNIDAD", item_info.get("unidad") or "", "24%")}
</tr>"""
            r_desc = f"""<tr>
<td colspan="4" style="{bd};padding:2px 4px;vertical-align:middle;">
<span style="{lbl_blk}">DESCRIPCIÓN</span>
<div class="mem002-item-desc">{it_desc}</div>
</td>
</tr>"""
            banda = f"""<tr>
<td colspan="3" style="padding:0;">
<table class="w100 mem002-banda-mes" cellspacing="0" cellpadding="0" style="border-collapse:collapse;table-layout:fixed;width:100%;">
{r_id}
{r_cap}
{r_desc}
</table>
</td>
</tr>"""
            return (
                f'<div class="mem002-head-wrap"><table class="w100" cellspacing="0" cellpadding="0" '
                f'style="border-collapse:collapse;table-layout:fixed;width:100%;margin-bottom:1px;border:1px solid #9ca3af;">'
                f"{head_inst}{banda}</table></div>"
            )

        if conc_meta:
            cells = _memoria_cells_con_capitulo(list(conc_meta.get("cells") or []), cap_val)
        else:
            cells = _memoria_cells_con_capitulo(
                [
                    ("CONTRATO", str(contrato.get("numero") or "")),
                    ("SUB CONTRATISTA", str(sub.get("razon_social") or "")),
                    ("CORTE No.", _corte_consecutivo_fmt(corte)),
                    ("PERÍODO", f"{_fd(corte.get('fecha_inicio'))} — {_fd(corte.get('fecha_fin'))}"),
                ],
                cap_val,
            )
        while len(cells) < 5:
            cells.append(("", ""))
        c5 = cells[:5]
        row2 = ""
        for lab, celval in c5:
            row2 += f"""<td style="width:20%;{bd};padding:2px 4px;vertical-align:top;">
<span style="{lbl}">{_h(str(lab))}</span><br/><span style="{val}">{_h(str(celval) if celval not in (None, '') else '—')}</span>
</td>"""
        return f"""<div class="mem002-head-wrap"><table class="w100" cellspacing="0" cellpadding="0" style="border-collapse:collapse;table-layout:fixed;width:100%;margin-bottom:1px;border:1px solid #9ca3af;">
{head_inst}
<tr>
<td colspan="3" style="padding:0;">
<table class="w100" cellspacing="0" cellpadding="0" style="border-collapse:collapse;table-layout:fixed;width:100%;">
<tr>
{row2}
</tr>
</table>
</td>
</tr>
<tr>
<td colspan="3" style="padding:0;">
<table class="w100" cellspacing="0" cellpadding="0" style="border-collapse:collapse;table-layout:fixed;width:100%;">
<tr>
<td style="width:13%;{bd};padding:2px 4px;vertical-align:top;">
<span style="{lbl_blk}">ÍTEM</span><span style="{val};display:block;margin:1px 0 0 0;padding:0;">{it_num}</span>
</td>
<td style="width:74%;{bd};padding:2px 4px;vertical-align:top;">
<span style="{lbl_blk}">DESCRIPCIÓN</span>
<div class="mem002-item-desc">{it_desc}</div>
</td>
<td style="width:13%;{bd};padding:2px 4px;vertical-align:top;">
<span style="{lbl_blk}">UNIDAD</span><span style="{val};display:block;margin:1px 0 0 0;padding:0;">{it_und}</span>
</td>
</tr>
</table>
</td>
</tr>
</table></div>"""

    chunks_foto = [fotos[i : i + FOTOS_PER_PAGE] for i in range(0, len(fotos), FOTOS_PER_PAGE)]
    chunks_graf = [graficos[i : i + FOTOS_PER_PAGE] for i in range(0, len(graficos), FOTOS_PER_PAGE)]
    plan_filas = _memoria_plan_filas_detalle(registros)
    unidad_item = str(item_info.get("unidad") or "").strip()
    chunks_reg = _chunks_memoria_detalle(
        plan_filas,
        ROWS_MEMORIA_PRIMERA_HOJA,
        ROWS_MEMORIA_SIGUIENTES,
        firmas_pie=firmas_pie,
    )

    # Orden: N°, Abscisas, Infraestructura, Long, Ancho/Ø, Esp/kg/m, Cant, Cant Tot, Enlace, Observación.
    try:
        from sicoe_varilla import sicoe_headers_medicion_para_regs as _hdr_med
        _hi = _hdr_med(registros or [])
        _h2, _h3 = _hi.get("col2") or "ANCHO", _hi.get("col3") or "ESP"
    except Exception:
        _h2, _h3 = "ANCHO", "ESP"
    thead_detalle = f"""<tr>
            <th class="data-th" style="width:4%">N°</th>
            <th class="data-th" style="width:12%">ABSCISAS</th>
            <th class="data-th" style="width:11%">INFRAESTRUCTURA</th>
            <th class="data-th" style="width:6%">LONG</th>
            <th class="data-th" style="width:6%">{_h(_h2)}</th>
            <th class="data-th" style="width:6%">{_h(_h3)}</th>
            <th class="data-th" style="width:7%">CANT</th>
            <th class="data-th" style="width:8%">CANT TOT</th>
            <th class="data-th" style="width:12%">ENLACE</th>
            <th class="data-th" style="width:28%">OBSERVACIÓN</th>
        </tr>"""

    body = ""
    row_offset = 0
    for ci, chunk in enumerate(chunks_reg):
        if ci > 0:
            body += "<pdf:nextpage />"
        if ci == 0:
            body += encabezado()
            if sin_validacion_sub:
                body += _html_banner_sin_validacion_sub()
        body += '<div class="section-bar mem002-section">DETALLE DE CANTIDADES APROBADAS</div>'
        # <thead> para repetir títulos en cada página de continuación (xhtml2pdf).
        body += (
            f'<table class="w100 mem002-detail" cellspacing="0" cellpadding="0">'
            f"<thead>{thead_detalle}</thead><tbody>"
        )

        for j, entry in enumerate(chunk):
            i = row_offset + j
            if isinstance(entry, dict) and entry.get("kind") == "subtramo":
                tramo = str(entry.get("tramo") or "—")
                regs_g = entry.get("regs") or []
                sub_sum = _memoria_total_cantidad_registros(regs_g)
                body += f"""<tr class="subtramo">
                <td class="data-td mem002-subtramo" colspan="7" style="text-align:right;font-weight:bold">Total tramo {_h(tramo)}</td>
                <td class="data-td mem002-subtramo" style="text-align:right;font-weight:bold">{_fn_cant_informe(sub_sum)}</td>
                <td class="data-td mem002-subtramo" style="text-align:left;font-weight:bold">{_h(unidad_item)}</td>
                <td class="data-td mem002-subtramo">&nbsp;</td>
            </tr>"""
                continue
            r = entry.get("reg") if isinstance(entry, dict) and entry.get("kind") == "reg" else entry
            cls = "even" if i % 2 == 0 else "odd"
            obs = (r or {}).get("observacion") or ""
            fn = (r or {}).get("foto_numero")
            if fn:
                obs = f"{obs} [Foto {fn}]".strip()
            obs = _descripcion_memoria_compacta(obs)
            infra = _memoria_infraestructura_txt(r) or "—"
            enlace_cell = _memoria_enlaces_html_cell(r)
            es_var_pdf = False
            try:
                from sicoe_varilla import sicoe_es_varilla_registro as _esv_pdf
                es_var_pdf = _esv_pdf(r)
            except Exception:
                es_var_pdf = False
            uni_pdf = (r or {}).get("unidad") or unidad_item
            if es_var_pdf:
                from sicoe_cantidad_redondeo import format_excel_number as _fmt_er_pdf
                from sicoe_varilla import sicoe_peso_factor_varilla as _peso_pdf
                pw = _peso_pdf(
                    ancho=r.get("ancho"),
                    peso_kg_m=r.get("peso_kg_m"),
                    diametro_varilla=r.get("diametro_varilla"),
                )
                c2 = _fmt_er_pdf(pw, 3) if pw not in (None, "") else "—"
                c3 = "—"
            else:
                c2 = _fn_dim_informe(r.get("ancho"), uni_pdf)
                c3 = _fn_dim_informe(r.get("espesor"), uni_pdf)
            cant_tot = _memoria_cant_tot_excel(r)
            body += f"""<tr class="{cls}">
                <td class="data-td" style="text-align:center">{_h(r.get('numero_registro',''))}</td>
                <td class="data-td" style="text-align:center">{_h(_memoria_abscisas_txt(r))}</td>
                <td class="data-td" style="text-align:center">{_h(infra)}</td>
                <td class="data-td" style="text-align:right">{_fn_dim_informe(r.get('longitud'), uni_pdf)}</td>
                <td class="data-td" style="text-align:right">{c2}</td>
                <td class="data-td" style="text-align:right">{c3}</td>
                <td class="data-td" style="text-align:right">{_fn_dim_informe(r.get('cantidad'), uni_pdf)}</td>
                <td class="data-td" style="text-align:right;font-weight:bold">{_fn_cant_informe(cant_tot, uni_pdf)}</td>
                <td class="data-td mem002-enlace">{enlace_cell}</td>
                <td class="data-td mem002-obs">{_h((obs or '')[:500])}</td>
            </tr>"""

        row_offset += len(chunk)
        body += "</tbody></table>"

    # Total + leyenda: bloque inseparable del final del detalle (anti-huérfano).
    # xhtml2pdf: total en tabla aparte (sin colspan) para no aplastar OBS/CANT TOT.
    body += f"""<div class="mem002-cierre-keep">
<table class="w100 mem002-total-wrap" cellspacing="0" cellpadding="0">
        <tr>
            <td class="total-td" style="width:60%;text-align:right;padding-right:8px">CANTIDAD TOTAL DEL ÍTEM</td>
            <td class="total-td" style="width:8%;text-align:right">{_fn_cant_informe(total_cant)}</td>
            <td class="total-td" style="width:8%;text-align:left;padding-left:4px">{_h(unidad_item)}</td>
            <td class="total-td" style="width:24%">&nbsp;</td>
        </tr>
    </table>
{_doc_footer_institucional_html(generado_display=generado_display)}
</div>"""

    # SUB/SEM: firmas en flujo tras el detalle (antes de fotos).
    # MES con firmas_pie: se emiten al final con id firmasFooter (@frame).
    if emitir_firmas and not firmas_pie:
        body += _html_mem002_bloque_firmas(
            sub,
            firma_cfg,
            elaboro_firma_data_uri,
            reviso_firma_data_uri,
            aprobo_firma_data_uri=aprobo_firma_data_uri,
            aprobo_interventoria_desde_config=aprobo_interventoria_desde_config,
            footer_frame=False,
            elaboro_marca=elaboro_marca,
            reviso_marca=reviso_marca,
            aprobo_marca=aprobo_marca,
        )

    # Páginas de fotos / gráficos: encabezado + sección + grilla 3×2 + firmas (@frame).
    if pie_fotos_contexto:
        pie_foto = _h(pie_fotos_contexto)
    else:
        pie_foto = f'Corte No. {_h(corte.get("consecutivo",""))}'

    def _celda_media_slot(
        url: Optional[str],
        caption_top: str,
        caption_obs: str,
    ) -> str:
        # Contenedor fijo; la IMG lleva width/height en pt (contain) — única regla
        # que xhtml2pdf respeta (CSS max-* / object-fit no bastan).
        box_td = (
            f'style="width:100%;height:{FOTO_BOX_H};max-height:{FOTO_BOX_H};'
            'overflow:hidden;text-align:center;vertical-align:middle;padding:1px;'
            'line-height:0;"'
        )
        if not url:
            return (
                '<td class="mem002-foto-slot">'
                '<table class="mem002-foto-box" cellspacing="0" cellpadding="0" width="100%" '
                'style="table-layout:fixed;width:100%;">'
                f"<tr><td {box_td}>&nbsp;</td></tr>"
                "</table>"
                '<div class="mem002-foto-caption">&nbsp;</div>'
                "</td>"
            )
        img_html = _memoria_media_img_html(url, media_prepared)
        obs_f = _descripcion_memoria_compacta((caption_obs or "")[:120])
        return f"""<td class="mem002-foto-slot">
<table class="mem002-foto-box" cellspacing="0" cellpadding="0" width="100%" style="table-layout:fixed;width:100%;">
<tr><td {box_td}>{img_html}</td></tr>
</table>
<div class="mem002-foto-caption">
<div class="foto-caption">{_h(caption_top)}</div>
<div class="mem002-foto-obs">{_h(obs_f)}</div>
</div>
</td>"""

    def _paginas_media_grid(
        chunks: List[List[dict]],
        *,
        section_title: str,
        caption_builder,
        url_key: str,
        obs_builder,
    ) -> str:
        parts = ""
        for chunk in chunks:
            slots: List[Optional[dict]] = list(chunk) + [None] * (FOTOS_PER_PAGE - len(chunk))
            parts += "<pdf:nextpage />"
            # Un solo bloque inseparable: encabezado + grilla (+ leyenda). Evita la
            # hoja huérfana con solo encabezado/firmas cuando la grilla no cabía.
            parts += '<div class="mem002-media-page">'
            parts += encabezado()
            parts += (
                f'<div class="section-bar mem002-section">{section_title} — ÍTEM '
                f'{_h(item_info.get("item_numero",""))} | {pie_foto}</div>'
            )
            parts += '<table class="w100 mem002-foto-grid" cellspacing="0" cellpadding="0">'
            for row_start in range(0, FOTOS_PER_PAGE, FOTOS_COLS):
                parts += "<tr>"
                for item in slots[row_start : row_start + FOTOS_COLS]:
                    if not item:
                        parts += _celda_media_slot(None, "", "")
                    else:
                        parts += _celda_media_slot(
                            (item.get(url_key) or "").strip() or None,
                            caption_builder(item),
                            obs_builder(item),
                        )
                parts += "</tr>"
            parts += "</table>"
            parts += _doc_footer_institucional_html(generado_display=generado_display)
            parts += "</div>"
        return parts

    body += _paginas_media_grid(
        chunks_foto,
        section_title="REGISTRO FOTOGRÁFICO",
        caption_builder=lambda r: _memoria_media_caption_top(
            "foto", r.get("foto_numero"), r.get("numeros_registro") or []
        ),
        url_key="foto_url",
        obs_builder=_memoria_media_caption_obs,
    )
    if chunks_graf:
        body += _paginas_media_grid(
            chunks_graf,
            section_title="REGISTRO GRÁFICO",
            caption_builder=lambda g: _memoria_media_caption_top(
                "grafico", g.get("grafico_numero"), g.get("numeros_registro") or []
            ),
            url_key="grafico_url",
            obs_builder=_memoria_media_caption_obs,
        )

    # CC-MES-002: firmas en franja fija (@frame) en cada página, criterio CC-MES-001.
    if emitir_firmas and firmas_pie:
        body += _html_mem002_bloque_firmas(
            sub,
            firma_cfg,
            elaboro_firma_data_uri,
            reviso_firma_data_uri,
            aprobo_firma_data_uri=aprobo_firma_data_uri,
            aprobo_interventoria_desde_config=aprobo_interventoria_desde_config,
            footer_frame=True,
            elaboro_marca=elaboro_marca,
            reviso_marca=reviso_marca,
            aprobo_marca=aprobo_marca,
        )

    return body

def _html_memoria_item(
    contrato,
    sub,
    corte,
    item_info,
    registros,
    usuario_nombre,
    usuario_cargo,
    firma_cfg: Optional[Dict[str, Any]] = None,
    elaboro_firma_data_uri: Optional[str] = None,
    reviso_firma_data_uri: Optional[str] = None,
    *,
    conc_meta: Optional[Dict[str, Any]] = None,
    aprobo_firma_data_uri: Optional[str] = None,
    aprobo_interventoria_desde_config: bool = False,
    pie_fotos_contexto: Optional[str] = None,
    estilo_formato_codigo: str = CODIGO_FORMATO_CCD_CC_SUB_002,
    firmas_pie: Optional[bool] = None,
    elaboro_marca: Optional[Tuple[str, str, str, str]] = None,
    reviso_marca: Optional[Tuple[str, str, str, str]] = None,
    aprobo_marca: Optional[Tuple[str, str, str, str]] = None,
    sin_validacion_sub: bool = False,
):
    fc = firma_cfg or {}
    est = _merge_estilo_pdf(fc.get("estilo_pdf"), estilo_formato_codigo)
    estilo_css = _memoria_pdf_estilo_css(est)
    codigo_hint = str((conc_meta or {}).get("codigo") or estilo_formato_codigo or "")
    if firmas_pie is None:
        firmas_pie = _memoria_es_banda_mes_3filas(conc_meta, codigo_hint)
    inner = _html_memoria_item_body(
        contrato,
        sub,
        corte,
        item_info,
        registros,
        usuario_nombre,
        usuario_cargo,
        firma_cfg,
        elaboro_firma_data_uri=elaboro_firma_data_uri,
        reviso_firma_data_uri=reviso_firma_data_uri,
        conc_meta=conc_meta,
        aprobo_firma_data_uri=aprobo_firma_data_uri,
        elaboro_marca=elaboro_marca,
        reviso_marca=reviso_marca,
        aprobo_marca=aprobo_marca,
        aprobo_interventoria_desde_config=aprobo_interventoria_desde_config,
        pie_fotos_contexto=pie_fotos_contexto,
        firmas_pie=bool(firmas_pie),
        emitir_firmas=True,
        sin_validacion_sub=sin_validacion_sub,
    )
    return _wrap_memoria_item_html(inner, estilo_css, firmas_pie=bool(firmas_pie))