"""
PDF Bitácora de Obra — landscape compacto con paleta del contrato.
Hoja Diario: encabezado + panel 3 cols + Materiales (ancho completo)
  + Observaciones | Registro Fotográfico (dos mitades, fotos 2×2).
Hoja Eventos (solo si hay): cada evento con fotos inmediatamente después.
"""
from __future__ import annotations

import base64
import html
import json
import logging
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any, Dict, List, Optional, Tuple

from bitacora_service import (
    consultar_clima_slots_3h,
    contrato_meta_bitacora,
    list_entradas_del_dia,
    leer_media_bitacora,
)
from seguimiento_richtext import render_tema_html_for_pdf
from topografia_utils import to_pdf_bytes

_log = logging.getLogger("claracore.bitacora.pdf")

# Compactación: ~40% menos altura de logos vs. 36pt previos.
_LOGO_H = 22
_LOGO_W = 72.0
# Caja landscape más grande (sigue ~1.5:1) para mejor lectura en Registro Fotográfico.
# Cabe en mitad de página landscape con grilla 2×2 (celdas ~50% de la mitad).
_FOTO_BOX_W = 170.0
_FOTO_BOX_H = 112.0
_FOTO_MAX_DIARIO = 4
# Resolución baja para PDF: xhtml2pdf escala mal con JPEG grandes embebidos.
_FOTO_MAX_PX_W = 360
_FOTO_MAX_PX_H = 240
# Tablas de esquema (memoria / despiece / gráfico+coords): ancho útil de página.
# «Compacto» ≠ achicar la letra: ocupan todo el ancho para texto ≥ cuerpo.
# Resolución completa en PDF: PNG sin pérdida (sin JPEG ni thumbnail agresivo).
_TABLA_BOX_W = 700.0
_TABLA_BOX_H = 520.0
_TABLA_MAX_PX_W = 4800
_TABLA_MAX_PX_H = 6400
_TABLA_JPEG_QUALITY = 85  # solo fotos; tablas usan PNG lossless
_LOGO_MAX_PX_W = 220
_LOGO_MAX_PX_H = 80
# Tope duro de bytes descargados/decodificados por foto (PDF no necesita multi-MB).
_FOTO_BLOB_MAX_BYTES = 2_000_000
# Tablas PNG hi-res (líneas/texto): caben más bytes; se embeben sin recomprimir a JPEG.
_TABLA_BLOB_MAX_BYTES = 12_000_000
_TABLA_DATA_URI_MAX_RAW = 9_000_000
_FOTO_DATA_URI_MAX_RAW = 800_000
# Azure sin timeout propio: acotar descarga o la generación cuelga minutos.
_FOTO_BLOB_DOWNLOAD_TIMEOUT_S = 4.0
_HTTP_IMG_TIMEOUT = 2.5
# Pocos workers: demasiadas descargas Azure en paralelo empeoran el wall-clock.
_PDF_ASSET_WORKERS = 3

_LOGO_URI_CACHE: Dict[str, Tuple[float, str]] = {}
_LOGO_URI_CACHE_LOCK = threading.Lock()
_LOGO_URI_CACHE_TTL = 600.0
_PDF_BYTES_CACHE: Dict[tuple, Tuple[float, bytes]] = {}
_PDF_BYTES_CACHE_LOCK = threading.Lock()
_PDF_BYTES_CACHE_TTL = 90.0
_PDF_BYTES_CACHE_MAX = 24

_EVENTO_LABELS = {
    "visita_terceros": "Recorrido de obra",
    "incidente_sst": "Incidente de seguridad SST",
    "reporte_actividades": "Reporte de actividades",
    "novedades": "Novedades",
}

_DEFAULT_PALETTE = {
    "encabezado": {"bg": "#DDEFF8", "text": "#0F2942"},
    "titulo_1": {"bg": "#EEF7FB", "text": "#0F2942"},
    "titulo_2": {"bg": "#E5F4FA", "text": "#1F4E70"},
    "linea_principal": {"bg": "#FFFFFF", "text": "#0F2942"},
    "linea_secundaria": {"bg": "#F8FAFC", "text": "#0F2942"},
}


def _label_evento(value) -> str:
    return _EVENTO_LABELS.get(str(value or "").strip(), str(value or "Evento"))


def _esc(val) -> str:
    return html.escape(str(val or ""))


def _plain_from_html(raw) -> str:
    s = str(raw or "")
    s = re.sub(r"(?is)<br\s*/?>", "\n", s)
    s = re.sub(r"(?is)</p>", "\n", s)
    s = re.sub(r"(?is)<[^>]+>", " ", s)
    s = re.sub(r"[ \t]+\n", "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    s = re.sub(r"[ \t]{2,}", " ", s)
    return s.strip()


def _palette(contrato: dict) -> dict:
    raw = contrato.get("export_palette") if isinstance(contrato, dict) else None
    if not isinstance(raw, dict):
        return {k: dict(v) for k, v in _DEFAULT_PALETTE.items()}
    out = {}
    for key, def_t in _DEFAULT_PALETTE.items():
        block = raw.get(key)
        if isinstance(block, dict):
            out[key] = {
                "bg": str(block.get("bg") or def_t["bg"]),
                "text": str(block.get("text") or def_t["text"]),
            }
        else:
            out[key] = dict(def_t)
    return out


def _logo_uri(url: Optional[str]) -> str:
    """Delega al util compartido (aplana alpha → evita fondo negro en xhtml2pdf)."""
    from pdf_institucional import prepare_image_for_pdf

    return prepare_image_for_pdf(
        url,
        max_px_w=_LOGO_MAX_PX_W,
        max_px_h=_LOGO_MAX_PX_H,
        allow_http=True,
    )


def _http_or_data_to_uri(
    src: str,
    max_px_w: int,
    max_px_h: int,
    *,
    jpeg_quality: int = 70,
    lossless: bool = False,
) -> str:
    """URL/data-URI → data-URI opaco, opcionalmente redimensionado."""
    u = str(src or "").strip()
    if not u:
        return ""
    if u.startswith("data:image"):
        m = re.match(r"data:image/[^;]+;base64,(.+)$", u, re.I | re.S)
        if not m:
            return u
        try:
            raw = base64.b64decode(m.group(1))
        except Exception:
            return u
        return _bytes_to_pdf_data_uri(
            raw, max_px_w, max_px_h, jpeg_quality=jpeg_quality, lossless=lossless,
        )
    try:
        import httpx

        timeout = httpx.Timeout(_HTTP_IMG_TIMEOUT, connect=min(3.0, _HTTP_IMG_TIMEOUT))
        with httpx.Client(timeout=timeout, follow_redirects=True) as client:
            r = client.get(u)
            r.raise_for_status()
            return _bytes_to_pdf_data_uri(
                r.content, max_px_w, max_px_h,
                jpeg_quality=jpeg_quality, lossless=lossless,
            )
    except Exception:
        return ""


def _is_esquema_tabla_img(im: Optional[dict]) -> bool:
    """Memoria de volúmenes, cuadro de despiece o gráfico de esquema (coords)."""
    if not isinstance(im, dict):
        return False
    kind = str(im.get("kind") or "").strip().lower()
    origen = str(im.get("origen") or "").strip().lower()
    nombre = str(im.get("nombre") or "").strip().lower()
    if kind in ("memoria-calculo", "despiece-acero", "esquema-calculo", "grafico-isometrico"):
        return True
    if origen in ("esquema", "esquema-calculo", "esquema-despiece"):
        return True
    if "memoria_calculo" in nombre or "cuadro_despiece" in nombre:
        return True
    return False


def _bytes_to_pdf_data_uri(
    raw: bytes,
    max_px_w: int,
    max_px_h: int,
    *,
    jpeg_quality: int = 70,
    lossless: bool = False,
) -> str:
    """Aplana alpha. Fotos → JPEG compacto; tablas de esquema → PNG sin pérdida.

    ``lossless=True`` conserva la resolución completa (solo recorta si supera el
    tope de seguridad) para que al ampliar el PDF al 400 % textos y líneas
    sigan nítidos.
    """
    try:
        from PIL import Image
        import io
        from almacen_firma_pdf import _flatten_image_bytes_on_white

        flat, _mime = _flatten_image_bytes_on_white(raw)
        im = Image.open(io.BytesIO(flat))
        im.load()
        if im.mode != "RGB":
            im = im.convert("RGB")
        # Solo limitar tamaños absurdos; las tablas hi-res caben en el tope.
        if max_px_w > 0 and max_px_h > 0 and (
            im.width > max_px_w or im.height > max_px_h
        ):
            im.thumbnail((max_px_w, max_px_h), getattr(Image, "Resampling", Image).LANCZOS)
        out = io.BytesIO()
        if lossless:
            im.save(out, format="PNG", optimize=True)
            return f"data:image/png;base64,{base64.b64encode(out.getvalue()).decode('ascii')}"
        q = max(55, min(92, int(jpeg_quality or 70)))
        im.save(out, format="JPEG", quality=q, optimize=True)
        return f"data:image/jpeg;base64,{base64.b64encode(out.getvalue()).decode('ascii')}"
    except Exception:
        from almacen_firma_pdf import _data_uri_from_bytes
        return _data_uri_from_bytes(raw)


def _fit_pt(uri: str, max_w: float, max_h: float) -> Tuple[float, float]:
    try:
        from PIL import Image
        import io

        m = re.match(r"data:image/[^;]+;base64,(.+)$", uri, re.I | re.S)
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


def _leer_blob_con_timeout(contrato_id: int, path: str) -> Tuple[bytes, str]:
    """Descarga Azure con tope de tiempo; sin esto PDF puede colgar minutos.

    Importante: ``shutdown(wait=False)`` — si usamos el context manager con
    wait=True, un download colgado sigue bloqueando al salir del ``with``.
    """
    pool = ThreadPoolExecutor(max_workers=1)
    try:
        fut = pool.submit(leer_media_bitacora, contrato_id, path)
        return fut.result(timeout=_FOTO_BLOB_DOWNLOAD_TIMEOUT_S)
    finally:
        try:
            pool.shutdown(wait=False, cancel_futures=True)
        except TypeError:
            pool.shutdown(wait=False)


def _prepare_img_asset(im: dict, contrato_id: int) -> Optional[Tuple[str, float, float]]:
    """Resuelve imagen a data-URI redimensionada + tamaño en pt (una pasada).

    Estrategia (producción real):
    1. Si hay ``data_uri`` compacto (p. ej. preview), usarlo — evita Azure.
    2. Si hay ``blob_path``, descargar con timeout corto y tope de bytes.
    3. Si Azure falla/timeout/excede tope, NO reintentar data_uri multi-MB
       (eso era el camino de minutos en xhtml2pdf).

    Tablas de esquema (memoria/despiece/gráfico) usan caja a ancho de página
    y PNG sin pérdida a resolución completa (nitidez al ampliar el PDF).
    """
    if not isinstance(im, dict):
        return None
    es_tabla = _is_esquema_tabla_img(im)
    max_px_w = _TABLA_MAX_PX_W if es_tabla else _FOTO_MAX_PX_W
    max_px_h = _TABLA_MAX_PX_H if es_tabla else _FOTO_MAX_PX_H
    box_w = _TABLA_BOX_W if es_tabla else _FOTO_BOX_W
    box_h = _TABLA_BOX_H if es_tabla else _FOTO_BOX_H
    jpeg_q = _TABLA_JPEG_QUALITY if es_tabla else 70
    lossless = bool(es_tabla)
    data_uri_max = _TABLA_DATA_URI_MAX_RAW if es_tabla else _FOTO_DATA_URI_MAX_RAW
    blob_max = _TABLA_BLOB_MAX_BYTES if es_tabla else _FOTO_BLOB_MAX_BYTES

    uri = ""
    path = str(im.get("blob_path") or "").strip()
    raw_data_uri = str(im.get("data_uri") or "").strip()

    # 1) data_uri ya compacto (preview / pending) — sin red.
    if raw_data_uri.startswith("data:image"):
        m = re.match(r"data:image/[^;]+;base64,(.+)$", raw_data_uri, re.I | re.S)
        b64_len = len(m.group(1)) if m else len(raw_data_uri)
        if b64_len <= data_uri_max:
            try:
                uri = _http_or_data_to_uri(
                    raw_data_uri, max_px_w, max_px_h,
                    jpeg_quality=jpeg_q, lossless=lossless,
                )
            except Exception:
                uri = ""

    # 2) blob Azure con timeout — fotos persistidas típicas solo traen path.
    if not uri and path:
        try:
            data, _mime = _leer_blob_con_timeout(int(contrato_id), path)
            if data and len(data) <= blob_max:
                uri = _bytes_to_pdf_data_uri(
                    data, max_px_w, max_px_h,
                    jpeg_quality=jpeg_q, lossless=lossless,
                )
            elif data:
                _log.warning(
                    "bitacora pdf: blob demasiado grande (%s bytes) path=%s — omitida",
                    len(data), path,
                )
        except Exception as exc:
            _log.warning(
                "bitacora pdf: blob timeout/error path=%s: %s — foto omitida",
                path, exc,
            )
            uri = ""

    # 3) URL HTTP (no data:)
    if not uri:
        url = str(im.get("url") or "").strip()
        if url and not url.startswith("data:"):
            uri = _http_or_data_to_uri(
                url, max_px_w, max_px_h,
                jpeg_quality=jpeg_q, lossless=lossless,
            )

    if not uri:
        return None
    w, h = _fit_pt(uri, box_w, box_h)
    return uri, w, h


def _resolve_img_uri(im: dict, contrato_id: int) -> str:
    prepared = _prepare_img_asset(im, contrato_id)
    return prepared[0] if prepared else ""


def _logo_cell(url: Optional[str], placeholder: str, pal: dict, *, uri: Optional[str] = None) -> str:
    resolved = uri if uri is not None else _logo_uri(url)
    muted = pal["titulo_2"]["text"]
    if resolved:
        w, h = _fit_pt(resolved, _LOGO_W, float(_LOGO_H))
        return (
            f'<div style="text-align:center;line-height:0;">'
            f'<img src="{resolved}" style="width:{w}pt;height:{h}pt;border:0;"/>'
            f"</div>"
        )
    return (
        f'<div style="border:0.3pt dashed {muted};min-height:{_LOGO_H}pt;'
        f'text-align:center;padding:1pt;font-size:4.5pt;color:{muted};">{_esc(placeholder)}</div>'
    )


def _prefetch_logos(contrato: dict) -> Dict[str, str]:
    from pdf_institucional import prepare_logos_contrato

    return prepare_logos_contrato(
        contrato,
        allow_http=True,
        max_px_w=_LOGO_MAX_PX_W,
        max_px_h=_LOGO_MAX_PX_H,
    )


def _prefetch_fotos(fotos: List[dict], contrato_id: int) -> Dict[int, Tuple[str, float, float]]:
    out: Dict[int, Tuple[str, float, float]] = {}
    if not fotos:
        return out
    with ThreadPoolExecutor(max_workers=min(_PDF_ASSET_WORKERS, max(1, len(fotos)))) as pool:
        futs = {
            pool.submit(_prepare_img_asset, im, contrato_id): i
            for i, im in enumerate(fotos)
            if isinstance(im, dict)
        }
        for fut in as_completed(futs):
            prepared = fut.result()
            if prepared:
                out[futs[fut]] = prepared
    return out


def _section_title(text: str, pal: dict) -> str:
    t2 = pal["titulo_2"]
    return (
        f'<div style="background:{t2["bg"]};color:{t2["text"]};font-size:7pt;font-weight:bold;'
        f'padding:2pt 5pt;margin:3pt 0 2pt;">{_esc(text)}</div>'
    )


def _mini_table(
    headers: List[str],
    rows: List[List[str]],
    pal: dict,
    col_widths: Optional[List[str]] = None,
    compact: bool = False,
) -> str:
    t2 = pal["titulo_2"]
    lp = pal["linea_principal"]
    ls = pal["linea_secundaria"]
    pad = "1pt 2pt" if compact else "1.5pt 2.5pt"
    fs = "5.5pt" if compact else "6pt"
    ths = []
    for i, h in enumerate(headers):
        w = f' width="{col_widths[i]}"' if col_widths and i < len(col_widths) else ""
        ths.append(
            f'<th{w} style="background:{t2["bg"]};color:{t2["text"]};font-size:{fs};padding:{pad};'
            f'border:0.25pt solid {t2["text"]};text-align:left;">{_esc(h)}</th>'
        )
    body = []
    for ri, r in enumerate(rows):
        tier = ls if ri % 2 else lp
        tds = []
        for i, cell in enumerate(r):
            w = f' width="{col_widths[i]}"' if col_widths and i < len(col_widths) else ""
            tds.append(
                f'<td{w} style="font-size:{fs};padding:{pad};border:0.2pt solid {t2["bg"]};'
                f'color:{tier["text"]};background:{tier["bg"]};vertical-align:top;">{cell}</td>'
            )
        body.append(f"<tr>{''.join(tds)}</tr>")
    if not body:
        body.append(
            f'<tr><td colspan="{len(headers)}" style="font-size:{fs};padding:3pt;color:{t2["text"]};'
            f'border:0.2pt solid {t2["bg"]};">Sin registros</td></tr>'
        )
    return (
        f'<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">'
        f'<thead><tr>{"".join(ths)}</tr></thead><tbody>{"".join(body)}</tbody></table>'
    )


def _encabezado(
    contrato: dict,
    fecha: Optional[str],
    pal: dict,
    *,
    mostrar_fecha: bool = True,
    logo_uris: Optional[Dict[str, str]] = None,
) -> str:
    """Encabezado institucional compacto (~40% menos altura)."""
    enc = pal["encabezado"]
    t1 = pal["titulo_1"]
    entidad = contrato.get("entidad_otra") or contrato.get("entidad") or "Entidad"
    titulo = "Bitácora de Obra"
    if mostrar_fecha and fecha:
        titulo = f"Bitácora de Obra · {_esc(fecha)}"
    uris = logo_uris or {}
    return f"""
<table width="100%" cellspacing="0" cellpadding="0"
  style="border-collapse:collapse;border:0.6pt solid {enc['text']};margin:0 0 3pt;background:{enc['bg']};">
  <tr>
    <td width="16%" style="padding:2pt;border-right:0.3pt solid {t1['bg']};vertical-align:middle;">
      {_logo_cell(contrato.get("logo_contratista"), "Contratista", pal, uri=uris.get("logo_contratista"))}
    </td>
    <td width="16%" style="padding:2pt;border-right:0.3pt solid {t1['bg']};vertical-align:middle;">
      {_logo_cell(contrato.get("logo_interventoria"), "Interventoría", pal, uri=uris.get("logo_interventoria"))}
    </td>
    <td width="52%" style="padding:2pt 5pt;vertical-align:middle;background:{t1['bg']};">
      <div style="font-size:8pt;font-weight:bold;color:{enc['text']};line-height:1.15;">{titulo}</div>
      <div style="font-size:5.5pt;color:{t1['text']};margin-top:1pt;line-height:1.2;">
        Contrato {_esc(contrato.get("numero"))}
        {(" · " + _esc(contrato.get("numero_interventoria"))) if contrato.get("numero_interventoria") else ""}
      </div>
      <div style="font-size:5pt;color:{t1['text']};margin-top:0.5pt;line-height:1.15;">
        {_esc(contrato.get("contratista") or "—")} · {_esc(contrato.get("interventoria") or "—")} · {_esc(entidad)}
      </div>
    </td>
    <td width="16%" style="padding:2pt;border-left:0.3pt solid {t1['bg']};vertical-align:middle;">
      {_logo_cell(contrato.get("logo_entidad"), "Entidad", pal, uri=uris.get("logo_entidad"))}
    </td>
  </tr>
</table>
"""


def _html_panel_superior(diario: Optional[dict], slots: List[dict], pal: dict) -> str:
    """Clima | Personal | Maquinaria en 3 columnas; filas ~30% más compactas."""
    clima_rows = []
    for s in slots:
        marca = " ★" if s.get("manual") else ""
        temp = s.get("clima_temp_c")
        temp_s = f"{temp:.0f}°" if isinstance(temp, (int, float)) else "—"
        clima_rows.append([
            _esc(s.get("hora")),
            _esc((s.get("clima_descripcion") or "—") + marca),
            _esc(temp_s),
        ])
    personal = (diario or {}).get("personal") or []
    pers_rows = [
        [_esc(p.get("cargo")), _esc(p.get("cantidad"))]
        for p in personal if isinstance(p, dict) and (p.get("cantidad") or 0)
    ]
    usos = (diario or {}).get("equipos_uso") or []
    uso_rows = []
    for u in usos:
        if not isinstance(u, dict):
            continue
        n_pre = len(u.get("preoperacionales") or []) if isinstance(u.get("preoperacionales"), list) else 0
        uso_rows.append([
            _esc(u.get("equipo_nombre")),
            _esc(u.get("operador") or "—"),
            _esc(f"{n_pre}" if n_pre else "—"),
        ])
    left = _section_title("Clima", pal) + _mini_table(
        ["Hora", "Condición", "T"], clima_rows, pal, ["22%", "58%", "20%"], compact=True,
    )
    mid = _section_title("Personal", pal) + _mini_table(
        ["Cargo", "Cant."], pers_rows, pal, ["75%", "25%"], compact=True,
    )
    right = _section_title("Maquinaria", pal) + _mini_table(
        ["Equipo", "Operador", "Pre."], uso_rows, pal, ["48%", "36%", "16%"], compact=True,
    )
    t1 = pal["titulo_1"]
    hora = ""
    if diario and diario.get("hora_inicio_labores"):
        hora = f" · Inicio {_esc(str(diario.get('hora_inicio_labores') or '')[:5])}"
    return f"""
<div style="font-size:6pt;color:{t1['text']};margin:0 0 2pt;">
  <b>Reporte Diario</b>{hora}
</div>
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:0.4pt solid {t1['bg']};">
  <tr>
    <td width="34%" style="vertical-align:top;padding:2pt;border-right:0.3pt solid {t1['bg']};">{left}</td>
    <td width="28%" style="vertical-align:top;padding:2pt;border-right:0.3pt solid {t1['bg']};">{mid}</td>
    <td width="38%" style="vertical-align:top;padding:2pt;">{right}</td>
  </tr>
</table>
"""


def _ubicacion_material(m: dict) -> str:
    """Ubicación de material: PK + tramo/costado/infra; lat/lng solo como respaldo."""
    pk = str(m.get("ubicacion_pk") or m.get("pk_label") or m.get("pk") or "").strip()
    if pk:
        partes = [f"PK {pk}" if not pk.upper().startswith("PK ") else pk]
        tramo = str(m.get("ubicacion_tramo") or "").strip()
        costado = str(m.get("ubicacion_costado") or "").strip()
        infra = str(m.get("ubicacion_infraestructura") or "").strip()
        if tramo:
            partes.append(tramo)
        if costado:
            partes.append(costado)
        if infra:
            partes.append(infra)
        return " · ".join(partes)
    lat, lng = m.get("ubicacion_lat"), m.get("ubicacion_lng")
    if lat is not None and lng is not None:
        return f"{lat}, {lng}"
    return "—"


def _ubicacion_actividad(a: dict) -> str:
    """Ubicación visible de Actividad: Tramo · Infraestructura (pk_id solo interno)."""
    tramo = str(a.get("ubicacion_tramo") or a.get("tramo") or "").strip()
    infra = str(
        a.get("ubicacion_infraestructura") or a.get("infraestructura") or ""
    ).strip()
    if tramo or infra:
        return " · ".join(p for p in (tramo, infra) if p)
    return "—"


def _html_actividades_evento(ev: dict, pal: dict) -> str:
    """Tabla estructurada de Actividades del Reporte de Evento (si hay filas)."""
    detalle = ev.get("evento_detalle")
    if isinstance(detalle, str):
        try:
            detalle = json.loads(detalle)
        except Exception:
            detalle = {}
    if not isinstance(detalle, dict):
        detalle = {}
    acts = detalle.get("actividades")
    if not isinstance(acts, list) or not acts:
        return ""
    rows = []
    for a in acts:
        if not isinstance(a, dict):
            continue
        actividad = str(a.get("actividad") or "").strip()
        abs_inicio = str(a.get("abs_inicio") or "").strip()
        abs_fin = str(a.get("abs_fin") or "").strip()
        cantidad = str(a.get("cantidad") or "").strip()
        observacion = str(a.get("observacion") or a.get("observaciones") or "").strip()
        ubi = _ubicacion_actividad(a)
        if not any([actividad, abs_inicio, abs_fin, cantidad, observacion, ubi and ubi != "—"]):
            continue
        rows.append([
            _esc(actividad or "—"),
            _esc(abs_inicio or "—"),
            _esc(abs_fin or "—"),
            _esc(ubi),
            _esc(cantidad or "—"),
            _esc(observacion or "—"),
        ])
    if not rows:
        return ""
    return (
        f'<div style="margin-top:3pt;">'
        + _section_title("Actividades", pal)
        + _mini_table(
            ["Actividad", "Abs Ini", "Abs Fin", "Ubicación", "Cant.", "Obs."],
            rows,
            pal,
            ["22%", "12%", "12%", "22%", "10%", "22%"],
            compact=True,
        )
        + "</div>"
    )


def _html_materiales(diario: Optional[dict], pal: dict) -> str:
    mats = (diario or {}).get("materiales") or []
    rows = []
    for m in mats:
        if not isinstance(m, dict):
            continue
        n_adj = len(m.get("adjuntos") or []) if isinstance(m.get("adjuntos"), list) else 0
        rows.append([
            _esc((m.get("movimiento") or "").capitalize()),
            _esc(m.get("tipo_material")),
            _esc(m.get("proveedor") or "—"),
            _esc(m.get("cantidad")),
            _esc(m.get("numeros_vale") or "—"),
            _esc(_ubicacion_material(m)),
            _esc(str(n_adj) if n_adj else "—"),
        ])
    return _section_title("Materiales", pal) + _mini_table(
        ["Mov.", "Tipo", "Proveedor", "Cant.", "Vale(s)", "PK", "Adj."],
        rows,
        pal,
        ["8%", "20%", "16%", "8%", "18%", "18%", "7%"],
        compact=True,
    )


def _html_observaciones(diario: Optional[dict], pal: dict) -> str:
    cuerpo = (diario or {}).get("cuerpo_html")
    rich = render_tema_html_for_pdf(cuerpo)
    elaborador = (diario or {}).get("created_by_nombre") or "—"
    lp = pal["linea_principal"]
    t2 = pal["titulo_2"]
    return (
        _section_title("Observaciones", pal)
        + f'<div style="font-size:6pt;color:{lp["text"]};border:0.25pt solid {t2["bg"]};'
        f'padding:3pt 4pt;min-height:28pt;background:{lp["bg"]};">{rich}</div>'
        + f'<div style="font-size:5pt;color:{t2["text"]};margin-top:1pt;">Elaborado por: {_esc(elaborador)}</div>'
    )


def _pie_foto_label(im: dict, default: str) -> str:
    """Pie mostrado bajo la foto: tipo de reporte + pie de usuario (opcional)."""
    base = str(default or "").strip() or "Foto"
    user = ""
    if isinstance(im, dict):
        user = str(im.get("pie") or im.get("caption") or "").strip()
    if user:
        return f"{base} — {user}"
    return base


def _foto_cell(
    im: dict,
    contrato_id: int,
    pie: str,
    pal: dict,
    *,
    prepared: Optional[Tuple[str, float, float]] = None,
) -> str:
    asset = prepared if prepared is not None else _prepare_img_asset(im, contrato_id)
    t2 = pal["titulo_2"]
    pie_txt = _pie_foto_label(im if isinstance(im, dict) else {}, pie)
    if not asset:
        return (
            f'<td width="50%" style="padding:2pt;vertical-align:top;">'
            f'<div style="width:{_FOTO_BOX_W}pt;height:{_FOTO_BOX_H}pt;border:0.25pt dashed {t2["bg"]};'
            f'margin:0 auto;"></div>'
            f'<div style="font-size:5.5pt;color:{t2["text"]};text-align:center;margin-top:1pt;">{_esc(pie_txt)}</div>'
            f"</td>"
        )
    uri, w, h = asset
    return (
        f'<td width="50%" style="padding:2pt;vertical-align:top;page-break-inside:avoid;">'
        f'<div style="width:{_FOTO_BOX_W}pt;height:{_FOTO_BOX_H}pt;border:0.25pt solid {t2["bg"]};'
        f'margin:0 auto;text-align:center;line-height:{_FOTO_BOX_H}pt;overflow:hidden;">'
        f'<img src="{uri}" style="width:{w}pt;height:{h}pt;border:0;vertical-align:middle;"/>'
        f"</div>"
        f'<div style="font-size:5.5pt;color:{t2["text"]};text-align:center;margin-top:1pt;">{_esc(pie_txt)}</div>'
        f"</td>"
    )


def _tabla_esquema_block(
    im: dict,
    contrato_id: int,
    pie: str,
    pal: dict,
    *,
    prepared: Optional[Tuple[str, float, float]] = None,
) -> str:
    """Bloque a ancho de página para memoria / despiece / gráfico con coords."""
    asset = prepared if prepared is not None else _prepare_img_asset(im, contrato_id)
    t2 = pal["titulo_2"]
    pie_txt = _pie_foto_label(im if isinstance(im, dict) else {}, pie)
    if not asset:
        return (
            f'<div style="margin:3pt 0;page-break-inside:avoid;">'
            f'<div style="width:100%;max-width:{_TABLA_BOX_W}pt;height:40pt;'
            f'border:0.25pt dashed {t2["bg"]};"></div>'
            f'<div style="font-size:6pt;color:{t2["text"]};margin-top:1pt;">{_esc(pie_txt)}</div>'
            f"</div>"
        )
    uri, w, h = asset
    return (
        f'<div style="margin:4pt 0;page-break-inside:avoid;text-align:center;">'
        f'<div style="width:100%;max-width:{_TABLA_BOX_W}pt;margin:0 auto;'
        f'border:0.25pt solid {t2["bg"]};padding:2pt;background:#fff;">'
        f'<img src="{uri}" style="width:{w}pt;height:{h}pt;border:0;max-width:100%;"/>'
        f"</div>"
        f'<div style="font-size:6.5pt;color:{t2["text"]};margin-top:2pt;">{_esc(pie_txt)}</div>'
        f"</div>"
    )


def _split_fotos_y_tablas(items: List[dict]) -> Tuple[List[dict], List[dict]]:
    fotos: List[dict] = []
    tablas: List[dict] = []
    for im in items or []:
        if not isinstance(im, dict):
            continue
        if _is_esquema_tabla_img(im):
            tablas.append(im)
        else:
            fotos.append(im)
    return fotos, tablas


def _html_registro_fotografico(
    fotos: List[dict],
    contrato_id: int,
    pal: dict,
    max_n: int = _FOTO_MAX_DIARIO,
    *,
    prepared_map: Optional[Dict[int, Tuple[str, float, float]]] = None,
    section_title: str = "Registro Fotográfico",
) -> str:
    todos = [f for f in (fotos or []) if isinstance(f, dict)]
    fotos_solo, tablas = _split_fotos_y_tablas(todos)
    seleccion = fotos_solo[:max_n]
    title = _section_title(section_title, pal) if section_title else ""
    parts: List[str] = [title]

    # Tablas de esquema: una debajo de otra a ancho útil (texto legible).
    if tablas:
        # Prefetch por índice en la lista original si no hay mapa.
        for ti, im in enumerate(tablas):
            prepared = None
            if prepared_map is not None:
                # prepared_map indexa la lista original `todos`
                try:
                    oi = todos.index(im)
                    prepared = prepared_map.get(oi)
                except ValueError:
                    prepared = None
            parts.append(
                _tabla_esquema_block(
                    im,
                    contrato_id,
                    im.get("_pie") or im.get("pie") or "Esquema",
                    pal,
                    prepared=prepared,
                )
            )

    if not seleccion and not tablas:
        t2 = pal["titulo_2"]
        return title + f'<div style="font-size:6pt;color:{t2["text"]};padding:4pt;">Sin fotografías.</div>'

    if seleccion:
        # Prefetch: si el mapa es de `todos`, remapear a índices de seleccion.
        assets: Dict[int, Tuple[str, float, float]] = {}
        if prepared_map is not None:
            for i, im in enumerate(seleccion):
                try:
                    oi = todos.index(im)
                    if oi in prepared_map:
                        assets[i] = prepared_map[oi]
                except ValueError:
                    pass
        else:
            assets = _prefetch_fotos(seleccion, contrato_id)
        cells = [
            _foto_cell(
                im,
                contrato_id,
                im.get("_pie") or "Reporte Diario",
                pal,
                prepared=assets.get(i),
            )
            for i, im in enumerate(seleccion)
        ]
        rows_html = []
        for i in range(0, max(len(cells), 1), 2):
            pair = cells[i:i + 2]
            if len(pair) == 1:
                pair.append('<td width="50%"></td>')
            rows_html.append(f"<tr>{''.join(pair)}</tr>")
        parts.append(
            f'<table width="100%" cellspacing="0" cellpadding="0">{"".join(rows_html)}</table>'
        )
    return "".join(parts)


def _fotos_diario(diario: Optional[dict]) -> List[dict]:
    out: List[dict] = []
    if not diario:
        return out
    for im in diario.get("imagenes") or []:
        if isinstance(im, dict):
            out.append({**im, "_pie": "Reporte Diario"})
    for m in diario.get("materiales") or []:
        if not isinstance(m, dict):
            continue
        for im in m.get("adjuntos") or []:
            if isinstance(im, dict):
                out.append({**im, "_pie": "Reporte Diario"})
    for u in diario.get("equipos_uso") or []:
        if not isinstance(u, dict):
            continue
        for im in u.get("preoperacionales") or []:
            if isinstance(im, dict):
                out.append({**im, "_pie": "Reporte Diario"})
    return out


def _formato_horas_extra_pdf(val: float) -> str:
    v = float(val or 0)
    if v <= 0:
        return "—"
    return str(int(v)) if v == int(v) else f"{v:.2f}"


def _justificacion_asistencia_pdf(a: dict, *, extra_h: float) -> str:
    if extra_h <= 0:
        return "—"
    raw = (
        a.get("justificacion_horas_extra")
        or a.get("justificacion_extra")
        or a.get("justificacion")
        or a.get("observacion")
        or a.get("observaciones")
        or ""
    )
    txt = str(raw or "").strip()
    return txt or "—"


def _html_asistencia_colaboradores(
    diario: Optional[dict],
    pal: dict,
    *,
    horario: Optional[dict] = None,
    fecha_iso: Optional[str] = None,
) -> str:
    """Listado de asistencia diaria (si hay filas)."""
    rows_in = (diario or {}).get("asistencia_colaboradores") or []
    if not isinstance(rows_in, list) or not rows_in:
        return ""
    from bitacora_horario import calcular_horas_extra, etiqueta_dia_especial

    rows = []
    total_extra = 0.0
    fecha_calc = str(fecha_iso or (diario or {}).get("fecha") or "")[:10]
    for a in rows_in:
        if not isinstance(a, dict):
            continue
        nombre = str(a.get("nombre") or "").strip()
        if not nombre:
            continue
        cargo = str(a.get("cargo") or "").strip() or "—"
        empresa = str(a.get("subcontratista_nombre") or "").strip() or "—"
        ini = str(a.get("hora_ingreso") or "").strip()[:5]
        fin = str(a.get("hora_salida") or "").strip()[:5]
        extra_h = calcular_horas_extra(
            hora_ingreso=ini,
            hora_salida=fin,
            horario=horario,
            fecha=fecha_calc,
        )
        total_extra += extra_h
        justif = _justificacion_asistencia_pdf(a, extra_h=extra_h)
        extra_txt = _formato_horas_extra_pdf(extra_h)
        if extra_h > 0:
            etiq = etiqueta_dia_especial(fecha_calc, horario)
            if etiq:
                extra_txt = f"{extra_txt} ({etiq})"
        rows.append([
            _esc(nombre),
            _esc(cargo),
            _esc(empresa),
            _esc(ini or "—"),
            _esc(fin or "—"),
            _esc(extra_txt),
            _esc(justif),
        ])
    if not rows:
        return ""
    t2 = pal["titulo_2"]
    tabla = _mini_table(
        ["Nombre", "Cargo", "Empresa", "Entrada", "Salida", "Hrs extra", "Justificación"],
        rows,
        pal,
        ["20%", "16%", "18%", "10%", "10%", "10%", "16%"],
        compact=True,
    )
    total_txt = (
        f'<div style="font-size:5.5pt;color:{t2["text"]};margin-top:2pt;text-align:right;">'
        f'<b>Total horas extra del día:</b> {_esc(_formato_horas_extra_pdf(total_extra))}'
        f"</div>"
    )
    return (
        f'<div style="margin-top:3pt;">'
        + _section_title("Asistencia", pal)
        + tabla
        + total_txt
        + "</div>"
    )


def _html_novedades_personal(diario: Optional[dict], pal: dict) -> str:
    """Tabla de novedades del día (sin horario)."""
    rows_in = (diario or {}).get("novedades_personal") or []
    if not isinstance(rows_in, list) or not rows_in:
        return ""
    from bitacora_novedades_personal import etiqueta_novedad

    rows = []
    for n in rows_in:
        if not isinstance(n, dict):
            continue
        nombre = str(n.get("nombre") or "").strip()
        if not nombre:
            continue
        tipo = str(n.get("tipo") or "")
        codigo = str(n.get("codigo") or "").strip().upper()
        etiq = etiqueta_novedad(tipo)
        if codigo:
            etiq = f"{codigo} · {etiq}"
        obs = str(n.get("observacion") or "").strip() or "—"
        rows.append([
            _esc(nombre),
            _esc(str(n.get("cargo") or "").strip() or "—"),
            _esc(str(n.get("subcontratista_nombre") or "").strip() or "—"),
            _esc(etiq),
            _esc(obs),
        ])
    if not rows:
        return ""
    tabla = _mini_table(
        ["Nombre", "Cargo", "Empresa", "Novedad", "Observación"],
        rows,
        pal,
        ["22%", "16%", "18%", "24%", "20%"],
        compact=True,
    )
    return (
        f'<div style="margin-top:3pt;">'
        + _section_title("Novedades de personal", pal)
        + tabla
        + "</div>"
    )


def _html_bitacora_bloque_firmas(contrato_id: int) -> str:
    """Dos firmas: Residente de obra / Director de obra (biblioteca CCD CC-BIT-001)."""
    try:
        from informes import (
            CODIGO_FORMATO_CCD_CC_BIT_001,
            FORMATOS_CCD,
            _get_firma_cfg_para_documento,
            _html_cc_sub_td_firma_columna,
        )
    except Exception as exc:
        _log.warning("bitacora pdf firmas: import informes: %s", exc)
        return _html_bitacora_firmas_fallback(pal_t2=None)

    meta = FORMATOS_CCD.get(CODIGO_FORMATO_CCD_CC_BIT_001) or {}
    slot_labels = {
        str(s.get("id") or ""): str(s.get("label") or "").strip()
        for s in (meta.get("slots_firma") or [])
        if isinstance(s, dict)
    }
    label_elaboro = slot_labels.get("elaboro") or "Residente de obra"
    label_reviso = slot_labels.get("reviso") or "Director de obra"

    fc = _get_firma_cfg_para_documento(int(contrato_id), CODIGO_FORMATO_CCD_CC_BIT_001) or {}
    elaboro_n = _esc(str(fc.get("elaboro_nombre") or "").strip() or "—")
    elaboro_c = _esc(str(fc.get("elaboro_cargo") or "").strip() or label_elaboro)
    reviso_n = _esc(str(fc.get("reviso_nombre") or "").strip() or "—")
    reviso_c = _esc(str(fc.get("reviso_cargo") or "").strip() or label_reviso)
    bd = "border:0.25pt solid #9ca3af"
    elaboro_td = _html_cc_sub_td_firma_columna(
        bd, f"{_esc(label_elaboro)}:", elaboro_n, elaboro_c, None, memoria_compact=True,
    )
    reviso_td = _html_cc_sub_td_firma_columna(
        bd, f"{_esc(label_reviso)}:", reviso_n, reviso_c, None, memoria_compact=True,
    )
    return (
        f'<div style="margin-top:10pt;page-break-inside:avoid;">'
        f'<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">'
        f"<tr>{elaboro_td}{reviso_td}</tr></table></div>"
    )


def _html_bitacora_firmas_fallback(*, pal_t2: Optional[dict] = None) -> str:
    t2 = pal_t2 or {"text": "#1F4E70", "bg": "#E5F4FA"}
    bd = f'border:0.25pt dashed {t2["bg"]}'

    def _celda(lbl: str) -> str:
        return (
            f'<td width="50%" style="vertical-align:top;padding:4pt;">'
            f'<div style="font-size:6pt;font-weight:bold;color:{t2["text"]};margin-bottom:2pt;">'
            f"{_esc(lbl)}</div>"
            f'<div style="min-height:36pt;{bd};"></div></td>'
        )

    return (
        '<div style="margin-top:10pt;"><table width="100%" cellspacing="0" cellpadding="0">'
        f"<tr>{_celda('Residente de obra')}{_celda('Director de obra')}</tr>"
        "</table></div>"
    )


def _html_cuerpo_diario(
    diario: Optional[dict],
    contrato_id: int,
    pal: dict,
    *,
    prepared_fotos: Optional[Dict[int, Tuple[str, float, float]]] = None,
    horario: Optional[dict] = None,
    fecha_iso: Optional[str] = None,
) -> str:
    """Materiales a ancho completo; debajo, Observaciones | Registro Fotográfico."""
    mats = _html_materiales(diario, pal)
    asist = _html_asistencia_colaboradores(
        diario, pal, horario=horario, fecha_iso=fecha_iso,
    )
    novedades = _html_novedades_personal(diario, pal)
    left = _html_observaciones(diario, pal)
    fotos = _fotos_diario(diario)
    prepared = prepared_fotos
    if prepared is None:
        prepared = _prefetch_fotos(fotos[:_FOTO_MAX_DIARIO], contrato_id)
    right = _html_registro_fotografico(
        fotos, contrato_id, pal, prepared_map=prepared,
    )
    return f"""
<div style="margin-top:3pt;">{mats}</div>
{asist}
{novedades}
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-top:3pt;">
  <tr>
    <td width="50%" style="vertical-align:top;padding-right:4pt;">{left}</td>
    <td width="50%" style="vertical-align:top;">{right}</td>
  </tr>
</table>
"""


def _html_eventos_con_fotos(
    eventos: List[dict],
    contrato_id: int,
    pal: dict,
    *,
    prepared_by_evento: Optional[Dict[int, Dict[int, Tuple[str, float, float]]]] = None,
) -> str:
    parts = [_section_title("Eventos del día", pal)]
    t2 = pal["titulo_2"]
    lp = pal["linea_principal"]
    for ei, ev in enumerate(eventos or []):
        if not isinstance(ev, dict):
            continue
        tipo = _label_evento(ev.get("evento_tipo"))
        desc_html = render_tema_html_for_pdf(ev.get("cuerpo_html"))
        dest = ev.get("dirigido_a") or "—"
        elab = ev.get("created_by_nombre") or "—"
        acts_html = _html_actividades_evento(ev, pal)
        parts.append(
            f'<div style="border:0.3pt solid {t2["bg"]};padding:3pt 4pt;margin:3pt 0;page-break-inside:avoid;">'
            f'<div style="font-size:7pt;font-weight:bold;color:{t2["text"]};">{_esc(tipo)}</div>'
            f'<div style="font-size:5.5pt;color:{lp["text"]};margin-top:1pt;">'
            f'{_esc(ev.get("fecha") or "")} · {_esc(elab)} · Dirigido a: {_esc(dest)}</div>'
            f'<div style="font-size:6pt;color:{lp["text"]};margin-top:2pt;">'
            f'{desc_html}</div>'
            f'{acts_html}'
            f"</div>"
        )
        imgs = [im for im in (ev.get("imagenes") or []) if isinstance(im, dict)]
        if imgs:
            prepared = None
            if prepared_by_evento is not None:
                prepared = prepared_by_evento.get(ei)
            if prepared is None:
                prepared = _prefetch_fotos(imgs[:8], contrato_id)
            parts.append(
                f'<div style="margin:0 0 4pt 8pt;">'
                + _html_registro_fotografico(
                    imgs,
                    contrato_id,
                    pal,
                    max_n=4,
                    prepared_map=prepared,
                    section_title="Registro Fotográfico del evento",
                )
                + "</div>"
            )
    return "".join(parts)


def _fingerprint_dia(dia: dict) -> str:
    parts: List[str] = []
    d = dia.get("diario") if isinstance(dia.get("diario"), dict) else {}
    parts.append(f"d:{d.get('id')}:{d.get('updated_at')}:{len(d.get('imagenes') or [])}")
    for e in dia.get("eventos") or []:
        if isinstance(e, dict):
            detalle = e.get("evento_detalle") if isinstance(e.get("evento_detalle"), dict) else {}
            n_acts = len(detalle.get("actividades") or []) if isinstance(detalle, dict) else 0
            parts.append(
                f"e:{e.get('id')}:{e.get('updated_at')}:{len(e.get('imagenes') or [])}:a{n_acts}"
            )
    return "|".join(parts)


def _pdf_cache_get(key: tuple) -> Optional[bytes]:
    now = time.time()
    with _PDF_BYTES_CACHE_LOCK:
        hit = _PDF_BYTES_CACHE.get(key)
        if not hit:
            return None
        exp, data = hit
        if exp < now:
            _PDF_BYTES_CACHE.pop(key, None)
            return None
        return data


def _pdf_cache_set(key: tuple, data: bytes) -> None:
    with _PDF_BYTES_CACHE_LOCK:
        _PDF_BYTES_CACHE[key] = (time.time() + _PDF_BYTES_CACHE_TTL, data)
        if len(_PDF_BYTES_CACHE) > _PDF_BYTES_CACHE_MAX:
            oldest = sorted(_PDF_BYTES_CACHE.items(), key=lambda kv: kv[1][0])
            for k, _ in oldest[: max(1, len(oldest) // 4)]:
                _PDF_BYTES_CACHE.pop(k, None)


def clear_pdf_caches_for_tests() -> None:
    with _LOGO_URI_CACHE_LOCK:
        _LOGO_URI_CACHE.clear()
    with _PDF_BYTES_CACHE_LOCK:
        _PDF_BYTES_CACHE.clear()


def generar_pdf_bitacora_dia(
    sb,
    contrato_id: int,
    fecha: str,
    *,
    tramo: Optional[str] = None,
    entrada_id: Optional[int] = None,
) -> bytes:
    """Genera PDF landscape de un Reporte Diario (un tramo / una fecha)."""
    t0 = time.perf_counter()
    contrato = contrato_meta_bitacora(sb, contrato_id)
    pal = _palette(contrato)
    dia = list_entradas_del_dia(
        sb, contrato_id, fecha, tramo=tramo, entrada_id=entrada_id,
        skip_legacy_migracion=True,
    )
    diario = dia.get("diario")
    eventos = [e for e in (dia.get("eventos") or []) if isinstance(e, dict)]
    fecha_iso = dia.get("fecha") or str(fecha)[:10]
    try:
        from bitacora_horario import get_horario_contrato, normalize_horario

        if isinstance(diario, dict) and diario.get("horario_aplicado"):
            horario_contrato = normalize_horario(diario.get("horario_aplicado"))
        else:
            horario_contrato = get_horario_contrato(sb, int(contrato_id))
    except Exception:
        horario_contrato = None
    t_data = time.perf_counter()

    cache_key = (int(contrato_id), fecha_iso, _fingerprint_dia(dia))
    cached = _pdf_cache_get(cache_key)
    if cached:
        _log.info(
            "bitacora pdf cache-hit contrato=%s fecha=%s bytes=%s ms=%.0f",
            contrato_id, fecha_iso, len(cached), (time.perf_counter() - t0) * 1000,
        )
        return cached

    manual = None
    if diario and diario.get("clima_editado_manual"):
        manual = {
            "clima_editado_manual": True,
            "clima_codigo": diario.get("clima_codigo"),
            "clima_temp_c": diario.get("clima_temp_c"),
            "clima_descripcion": diario.get("clima_descripcion"),
            "hora_inicio_labores": diario.get("hora_inicio_labores"),
        }

    fotos_diario = _fotos_diario(diario)[:_FOTO_MAX_DIARIO]
    # Jobs: ('d', idx) | ('e', evento_idx, img_idx)
    foto_jobs: List[Tuple[tuple, dict]] = [
        (("d", i), im) for i, im in enumerate(fotos_diario) if isinstance(im, dict)
    ]
    for ei, ev in enumerate(eventos):
        imgs = [im for im in (ev.get("imagenes") or []) if isinstance(im, dict)][:4]
        for ii, im in enumerate(imgs):
            foto_jobs.append((("e", ei, ii), im))

    prepared_diario: Dict[int, Tuple[str, float, float]] = {}
    prepared_by_evento: Dict[int, Dict[int, Tuple[str, float, float]]] = {}

    # Clima + logos + fotos en paralelo acotado (workers bajos: Azure se satura).
    n_workers = min(_PDF_ASSET_WORKERS + 2, max(3, 2 + min(len(foto_jobs), _PDF_ASSET_WORKERS)))
    with ThreadPoolExecutor(max_workers=n_workers) as pool:
        fut_clima = pool.submit(
            consultar_clima_slots_3h,
            float(contrato["geo_lat"]),
            float(contrato["geo_lng"]),
            fecha_iso,
            manual=manual,
        )
        fut_logos = pool.submit(_prefetch_logos, contrato)
        fut_fotos = {
            pool.submit(_prepare_img_asset, im, int(contrato_id)): key
            for key, im in foto_jobs
        }
        slots = fut_clima.result()
        logo_uris = fut_logos.result()
        for fut in as_completed(fut_fotos):
            key = fut_fotos[fut]
            prepared = fut.result()
            if not prepared:
                continue
            if key[0] == "d":
                prepared_diario[int(key[1])] = prepared
            else:
                ei, ii = int(key[1]), int(key[2])
                prepared_by_evento.setdefault(ei, {})[ii] = prepared
    t_assets = time.perf_counter()

    hdr = _encabezado(contrato, fecha_iso, pal, mostrar_fecha=True, logo_uris=logo_uris)
    hoja1 = (
        hdr
        + _html_panel_superior(diario, slots, pal)
        + _html_cuerpo_diario(
            diario,
            int(contrato_id),
            pal,
            prepared_fotos=prepared_diario,
            horario=horario_contrato,
            fecha_iso=fecha_iso,
        )
    )
    if eventos:
        hoja1 += _html_eventos_con_fotos(
            eventos, int(contrato_id), pal, prepared_by_evento=prepared_by_evento,
        )
    hoja1 += _html_bitacora_bloque_firmas(int(contrato_id))

    body_parts = [hoja1]
    t_html = time.perf_counter()

    text_color = pal["linea_principal"]["text"]
    doc = f"""<!DOCTYPE html>
<html><head><meta charset="utf-8"/>
<title>Bitácora {_esc(fecha_iso)}</title>
<style>
  @page {{ size: letter landscape; margin: 7mm 7mm; }}
  body {{ font-family: Helvetica, Arial, sans-serif; color: {text_color}; font-size: 7pt; }}
</style>
</head><body>
{''.join(body_parts)}
</body></html>"""
    pdf = to_pdf_bytes(doc, landscape=True)
    t_end = time.perf_counter()
    _pdf_cache_set(cache_key, pdf)
    _log.info(
        "bitacora pdf contrato=%s fecha=%s bytes=%s fotos=%s data_ms=%.0f "
        "assets_ms=%.0f html_ms=%.0f pisa_ms=%.0f total_ms=%.0f",
        contrato_id,
        fecha_iso,
        len(pdf or b""),
        len(foto_jobs),
        (t_data - t0) * 1000,
        (t_assets - t_data) * 1000,
        (t_html - t_assets) * 1000,
        (t_end - t_html) * 1000,
        (t_end - t0) * 1000,
    )
    return pdf
