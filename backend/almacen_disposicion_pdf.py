"""
PDF POS 80mm — Despachador (Disposición / Recibo de materiales), Almacén de Obra.
"""
from __future__ import annotations

import html
import io
import logging
from typing import Any, Dict, List, Optional, Sequence

from almacen_datetime import fmt_fecha_hora_entrada
from almacen_pos_pdf_common import (
    BODY_ANCHO_MM,
    PAGE_ANCHO_MM,
    estimate_copia_alto_mm,
    page_height_mm as _sum_copias_alto_mm,
    page_size_css,
)

_log = logging.getLogger(__name__)

# Reexport para tests legacy.
_PAGE_ANCHO_MM = PAGE_ANCHO_MM
_COPIA_ALTO_MM = 200  # solo referencia legacy; el alto real es dinámico

COPIAS_DISPOSICION: Sequence[str] = ("Transportador", "Escombrera", "Obra")
COPIAS_RECIBO: Sequence[str] = ("Transportador", "Obra")

COPY_ICON: Dict[str, str] = {
    # ASCII-friendly (fuentes térmicas / Helvetica no cubren ◆●▲✂).
    "Transportador": "*",
    "Escombrera": "#",
    "Obra": "+",
}


def _estimate_entrada_copia_alto_mm(contrato: Dict[str, Any]) -> int:
    admins = contrato.get("administradores") or []
    return estimate_copia_alto_mm(
        objeto=str(contrato.get("objeto") or ""),
        n_admins=len(admins),
    )


def _page_height_mm(num_copias: int, copia_alto_mm: Optional[int] = None) -> int:
    """Alto total del rollo. Si no se pasa alto por copia, usa estimación base."""
    per = int(copia_alto_mm) if copia_alto_mm else estimate_copia_alto_mm()
    return _sum_copias_alto_mm([per] * max(1, int(num_copias)))


def _page_size(num_copias: int, copia_alto_mm: Optional[int] = None) -> str:
    return page_size_css(PAGE_ANCHO_MM, _page_height_mm(num_copias, copia_alto_mm))


def _pos_css(num_copias: int, copia_alto_mm: Optional[int] = None) -> str:
    page_size = _page_size(num_copias, copia_alto_mm)
    return f"""
@page {{ size: {page_size}; margin: 2mm 2.5mm; }}
body {{
  font-family: Arial, Helvetica, sans-serif;
  font-size: 11.5pt;
  line-height: 1.2;
  color: #111;
  margin: 0;
  padding: 0;
  width: {BODY_ANCHO_MM}mm;
}}
.copy-block {{
  page-break-inside: avoid;
  margin: 0;
  padding: 0 0 2px;
  border-bottom: 2px dashed #666;
}}
.copy-block-last {{
  border-bottom: none;
  padding-bottom: 0;
}}
.copy-label {{
  text-align: center;
  font-weight: 700;
  font-size: 12.5pt;
  border: 2px solid #111;
  padding: 4px 6px;
  margin-bottom: 5px;
  text-transform: uppercase;
}}
.copy-icon {{
  display: inline-block;
  font-size: 14pt;
  line-height: 1;
  margin-right: 4px;
  vertical-align: middle;
}}
.copy-icon-transportador {{ color: #111; }}
.copy-icon-escombrera {{ color: #333; }}
.copy-icon-obra {{ color: #000; }}
.hdr {{ text-align: center; margin-bottom: 5px; border-bottom: 1px dashed #333; padding-bottom: 4px; }}
.hdr h1 {{ font-size: 13.5pt; margin: 0 0 2px; font-weight: 700; }}
.hdr p {{ margin: 1px 0; font-size: 10.5pt; word-break: break-word; }}
.hdr p.objeto {{ font-size: 8pt; }}
.title {{ text-align: center; font-weight: 700; font-size: 14pt; margin: 5px 0 4px; text-transform: uppercase; }}
.cantidad-hero {{
  text-align: center;
  font-weight: 800;
  font-size: 18pt;
  line-height: 1.15;
  margin: 5px 0 6px;
  padding: 5px 3px;
  border: 2px solid #111;
}}
.cantidad-hero .lbl {{
  display: block;
  font-size: 9.5pt;
  font-weight: 700;
  margin-bottom: 2px;
  text-transform: uppercase;
}}
.row-tbl {{ width: 100%; margin: 1px 0; font-size: 10.5pt; border-collapse: collapse; border: none; }}
.row-tbl td {{ vertical-align: top; padding: 0; border: none; }}
.row-tbl .lbl {{ font-weight: 600; width: 38%; white-space: nowrap; }}
.row-tbl .val {{ text-align: right; width: 62%; word-break: break-word; }}
.row-stack {{ margin: 1px 0; font-size: 10.5pt; }}
.row-stack .lbl {{ font-weight: 600; display: block; }}
.row-stack .val {{ display: block; word-break: break-word; }}
.sep-line {{ border: none; border-top: 1px dashed #666; height: 1px; margin: 3px 0; line-height: 0; font-size: 0; overflow: hidden; }}
.cut-mark {{
  text-align: center;
  font-size: 8.5pt;
  color: #555;
  margin: 2px 0 0;
  letter-spacing: 1px;
}}
.admin-block {{
  margin-top: 4px;
  padding-top: 2px;
  border-top: 1px dashed #666;
  font-size: 9.25pt;
  line-height: 1.15;
}}
.admin-title {{
  font-weight: 700;
  font-size: 9.75pt;
  margin-bottom: 2px;
  text-align: center;
}}
.admin-line {{ margin: 1px 0; word-break: break-word; text-align: center; }}
.footer {{ text-align: center; font-size: 9.5pt; color: #444; margin-top: 2px; }}
"""


def _to_pdf_pos_bytes(html_doc: str) -> bytes:
    """Genera PDF térmico 80 mm con xhtml2pdf."""
    from xhtml2pdf import pisa

    buf = io.BytesIO()
    src = io.BytesIO(html_doc.encode("utf-8", errors="replace"))
    try:
        result = pisa.CreatePDF(src, dest=buf, encoding="utf-8")
    except RuntimeError as exc:
        _log.exception("PDF Despachador POS: %s", exc)
        raise ValueError(
            "No se pudo generar el PDF para impresora térmica. "
            "Intente de nuevo; si persiste, contacte al administrador."
        ) from exc
    except Exception as exc:
        _log.exception("PDF Despachador POS: %s", exc)
        raise ValueError(
            "No se pudo generar el PDF. Verifique los datos e intente nuevamente."
        ) from exc

    buf.seek(0)
    out = buf.read()
    if not out or getattr(result, "err", 0):
        raise ValueError(
            "No se pudo generar el PDF. El documento quedó vacío o con errores de formato."
        )
    return out


def _esc(val) -> str:
    return html.escape(str(val or ""))


def _fmt_fecha_hora(created_at, fecha_entrada, *, es_retroactivo: bool = False) -> str:
    return fmt_fecha_hora_entrada(created_at, fecha_entrada, es_retroactivo=es_retroactivo)


def _fmt_cant(v) -> str:
    try:
        n = float(v or 0)
    except (TypeError, ValueError):
        return "—"
    return f"{n:,.4f}".rstrip("0").rstrip(".").replace(",", ".")


def _copias_por_tipo(tipo: str) -> List[str]:
    t = (tipo or "disposicion").strip().lower()
    if t == "recibo":
        return list(COPIAS_RECIBO)
    return list(COPIAS_DISPOSICION)


def _titulo_documento(tipo: str) -> str:
    t = (tipo or "disposicion").strip().lower()
    if t == "recibo":
        return "Recibo de materiales"
    return "Disposición de material"


def _copy_icon_html(copy_label: str) -> str:
    sym = COPY_ICON.get(copy_label, "&#9671;")
    slug = copy_label.strip().lower().replace(" ", "-")
    return f'<span class="copy-icon copy-icon-{slug}">{sym}</span>'


def _hdr_contrato_html(contrato: Dict[str, Any]) -> str:
    return f"""
  <div class="hdr">
    <h1>{_esc(contrato.get("numero") or contrato.get("id"))}</h1>
    <p><strong>{_esc(contrato.get("contratista"))}</strong></p>
    <p>NIT: {_esc(contrato.get("nit"))}</p>
    <p class="objeto">{_esc(contrato.get("objeto"))}</p>
  </div>"""


def _administradores_html(contrato: Dict[str, Any]) -> str:
    admins = contrato.get("administradores") or []
    if not admins:
        return ""
    lines = []
    for adm in admins:
        nom = _esc(adm.get("nombre"))
        email = _esc(adm.get("email"))
        lines.append(f'<p class="admin-line">{nom} · {email}</p>')
    return (
        f'<div class="admin-block">'
        f'<div class="admin-title">Contacto administradores del contrato</div>'
        f'{"".join(lines)}</div>'
    )


def _is_empty_val(val: Any) -> bool:
    s = str(val or "").strip()
    return (not s) or s in ("—", "-", "— → —", "- → -")


def _row(lbl: str, val: str, *, omit_empty: bool = False, stack: bool = False) -> str:
    if omit_empty and _is_empty_val(val):
        return ""
    if stack:
        return (
            f'<div class="row-stack"><span class="lbl">{_esc(lbl)}</span>'
            f'<span class="val">{val}</span></div>'
        )
    return (
        f'<table class="row-tbl" width="100%" cellpadding="0" cellspacing="0">'
        f"<tr><td class=\"lbl\">{_esc(lbl)}</td><td class=\"val\">{val}</td></tr></table>"
    )


def _cantidad_hero(cant: str, unidad: str) -> str:
    return (
        f'<div class="cantidad-hero">'
        f'<span class="lbl">Cantidad</span>'
        f"{cant} {_esc(unidad)}"
        f"</div>"
    )


def _sep() -> str:
    return '<div class="sep-line">&nbsp;</div>'


def consolidar_lineas_insumos(lineas: Optional[Sequence[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    """Agrupa por material+unidad sumando cantidades (solo presentación)."""
    buckets: Dict[str, Dict[str, Any]] = {}
    order: List[str] = []
    for ln in lineas or []:
        if not ln:
            continue
        mat = (ln.get("material_descripcion") or ln.get("insumo_label") or "—").strip() or "—"
        und = (ln.get("unidad") or "").strip()
        key = f"{mat.casefold()}|{und.casefold()}"
        if key not in buckets:
            buckets[key] = {
                "material_descripcion": mat,
                "unidad": und,
                "cantidad_recibida": 0.0,
            }
            order.append(key)
        try:
            buckets[key]["cantidad_recibida"] += float(ln.get("cantidad_recibida") or 0)
        except (TypeError, ValueError):
            pass
    return [buckets[k] for k in order]


def _lineas_insumos_html(
    lineas: Optional[Sequence[Dict[str, Any]]],
    *,
    insumo_label: str,
    unidad: str,
    cantidad: Any,
) -> str:
    """Una o varias líneas de insumo en el recibo térmico (consolidadas)."""
    rows = consolidar_lineas_insumos(lineas)
    if len(rows) > 1:
        parts = ['<div style="margin:4px 0 2px;font-weight:700;">Insumos:</div>']
        for ln in rows:
            mat = ln.get("material_descripcion") or "—"
            und = ln.get("unidad") or ""
            cant = _fmt_cant(ln.get("cantidad_recibida"))
            parts.append(
                f'<div style="margin:2px 0;font-size:10.5pt;">'
                f'• {_esc(mat)}: <b>{cant}{_esc((" " + und) if und else "")}</b>'
                f"</div>"
            )
        return "".join(parts)
    if rows:
        mat = rows[0].get("material_descripcion") or insumo_label or "—"
        und = rows[0].get("unidad") or unidad or ""
        cant = _fmt_cant(
            rows[0].get("cantidad_recibida")
            if rows[0].get("cantidad_recibida") is not None
            else cantidad
        )
        return f'{_row("Insumo:", _esc(mat), stack=True)}{_cantidad_hero(cant, und)}'
    return f'{_row("Insumo:", _esc(insumo_label or "—"), stack=True)}{_cantidad_hero(_fmt_cant(cantidad), unidad)}'


def _render_copia_html(
    *,
    copy_label: str,
    is_last: bool,
    doc_title: str,
    contrato: Dict[str, Any],
    entrada: Dict[str, Any],
    oc: Dict[str, Any],
    insumo_label: str,
    proveedor_nombre: str,
    usuario_nombre: str,
    unidad: str,
    lineas: Optional[Sequence[Dict[str, Any]]] = None,
    tipo: str = "disposicion",
) -> str:
    tipo_n = (tipo or "disposicion").strip().lower()
    es_recibo = tipo_n == "recibo" or "recibo" in (doc_title or "").lower()
    numero_doc = (entrada.get("numero_documento") or "").strip()
    codigo_ent = (
        (entrada.get("codigo") or entrada.get("codigo_entrada") or "").strip()
    )
    oc_num = oc.get("numero_oc")
    pk = (entrada.get("pk_id") or "").strip()
    tramo = (entrada.get("tramo") or "").strip()
    costado = (entrada.get("costado") or "").strip()
    abs_ini = (entrada.get("abscisa_inicial") or "").strip()
    abs_fin = (entrada.get("abscisa_final") or "").strip()
    domicilio = bool(entrada.get("llegada_domicilio"))
    placa_raw = (entrada.get("placa") or "").strip()
    trans_raw = (entrada.get("transportador") or "").strip()
    if domicilio:
        placa = placa_raw or "Domicilio"
        transportador = trans_raw or "Domicilio"
    else:
        placa = placa_raw
        transportador = trans_raw
    block_cls = "copy-block copy-block-last" if is_last else "copy-block"
    hdr_html = _hdr_contrato_html(contrato)
    icon_html = _copy_icon_html(copy_label)
    admin_html = _administradores_html(contrato)
    es_retro = bool(entrada.get("es_retroactivo"))
    fecha_hora = _fmt_fecha_hora(
        entrada.get("created_at"), entrada.get("fecha_entrada"), es_retroactivo=es_retro,
    )
    from almacen_retroactivo import leyenda_pdf_retroactivo
    from almacen_sin_restricciones import leyenda_pdf_por_regularizar
    leyenda_retro = leyenda_pdf_retroactivo(entrada)
    leyenda_reg = leyenda_pdf_por_regularizar(entrada)
    insumos_html = _lineas_insumos_html(
        lineas,
        insumo_label=insumo_label,
        unidad=unidad,
        cantidad=entrada.get("cantidad_recibida"),
    )

    if es_recibo:
        doc_rows = ""
        if codigo_ent:
            doc_rows += _row("N.º entrada:", _esc(codigo_ent))
        if numero_doc:
            doc_rows += _row("N.º de remisión:", _esc(numero_doc))
        if not doc_rows:
            doc_rows = _row("N.º de remisión:", "—")
    else:
        doc_rows = _row("No. documento:", _esc(numero_doc or "—"))

    ubic_rows = ""
    ubic_rows += _row("PK:", _esc(pk), omit_empty=True)
    ubic_rows += _row("Tramo:", _esc(tramo), omit_empty=True)
    ubic_rows += _row("Costado:", _esc(costado), omit_empty=True)
    if abs_ini or abs_fin:
        ubic_rows += _row("Abscisas:", f"{_esc(abs_ini or '—')} -&gt; {_esc(abs_fin or '—')}")

    corte = "" if is_last else '<div class="cut-mark">- - - corte - - -</div>'
    notas = []
    if leyenda_reg:
        notas.append(leyenda_reg)
    if leyenda_retro:
        notas.append(leyenda_retro)
    nota_txt = " · ".join(notas) if notas else ""
    retro_row = _row("Nota:", _esc(nota_txt)) if nota_txt else ""

    return f"""
<div class="{block_cls}">
  <div class="copy-label">{icon_html}Copia: {_esc(copy_label)}</div>{hdr_html}
  <div class="title">{_esc(doc_title)}</div>
  {doc_rows}
  {_row("Fecha del hecho:", fecha_hora)}
  {retro_row}
  {_sep()}
  {_row("OC:", f"#{_esc(oc_num)}" if oc_num not in (None, "") else "—", omit_empty=False)}
  {_row("Proveedor:", _esc(proveedor_nombre), stack=len(str(proveedor_nombre or "")) > 28)}
  {insumos_html}
  {_sep()}
  {ubic_rows or _row("PK:", "—")}
  {_sep()}
  {_row("Placa:", _esc(placa or "—"))}
  {_row("Transportador:", _esc(transportador or "—"), stack=len(str(transportador or "")) > 22)}
  {_sep()}
  {_row("Registrado por:", _esc(usuario_nombre))}
  {admin_html}
  <div class="footer">ClaraCore · Almacén de Obra</div>
  {corte}
</div>"""


def generar_pdf_despachador_pos(
    tipo: str,
    contrato: Dict[str, Any],
    entrada: Dict[str, Any],
    oc: Dict[str, Any],
    insumo_label: str,
    proveedor_nombre: str,
    usuario_nombre: str,
    unidad: str = "",
    lineas: Optional[Sequence[Dict[str, Any]]] = None,
) -> bytes:
    """Genera PDF térmico 80 mm continuo: alto dinámico según contenido × N copias."""
    copias = _copias_por_tipo(tipo)
    doc_title = _titulo_documento(tipo)
    consolidadas = consolidar_lineas_insumos(lineas)
    n_lineas = max(1, len(consolidadas) if consolidadas else 1)
    # Alto por copia según contenido consolidado (crece con líneas; sin hoja fija).
    copia_alto = _estimate_entrada_copia_alto_mm(contrato) + max(0, n_lineas - 1) * 8
    blocks = [
        _render_copia_html(
            copy_label=label,
            is_last=(idx == len(copias) - 1),
            doc_title=doc_title,
            contrato=contrato,
            entrada=entrada,
            oc=oc,
            insumo_label=insumo_label,
            proveedor_nombre=proveedor_nombre,
            usuario_nombre=usuario_nombre,
            unidad=unidad,
            lineas=consolidadas,
            tipo=tipo,
        )
        for idx, label in enumerate(copias)
    ]
    html_doc = (
        f'<!DOCTYPE html><html><head><meta charset="utf-8"/>'
        f"<style>{_pos_css(len(copias), copia_alto)}</style></head>"
        f"<body>{''.join(blocks)}</body></html>"
    )
    return _to_pdf_pos_bytes(html_doc)


def generar_pdf_disposicion_pos(
    contrato: Dict[str, Any],
    entrada: Dict[str, Any],
    oc: Dict[str, Any],
    insumo_label: str,
    proveedor_nombre: str,
    usuario_nombre: str,
    unidad: str = "",
) -> bytes:
    """Alias retrocompatible — genera PDF de Disposición con 3 copias."""
    return generar_pdf_despachador_pos(
        "disposicion",
        contrato,
        entrada,
        oc,
        insumo_label,
        proveedor_nombre,
        usuario_nombre,
        unidad,
    )
