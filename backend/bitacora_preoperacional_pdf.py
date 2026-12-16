"""PDF del preoperacional diario de maquinaria (Bitácora)."""
from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from bitacora_preoperacional import normalizar_preoperacional
from bitacora_preoperacional_config import (
    CODIGO_FORMATO,
    TITULO_FORMATO,
    VERSION_FORMATO,
    get_config,
)

_log = logging.getLogger("claracore.bitacora.preoperacional_pdf")


def _esc(s: Any) -> str:
    t = str(s if s is not None else "")
    return (
        t.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def _mark(estado: str, want: str) -> str:
    # Helvetica (xhtml2pdf default) no trae ●/★; usar ASCII.
    return "X" if estado == want else ""


def _prepare_img(im: dict, contrato_id: int) -> str:
    """Resuelve data_uri / blob_path / url a data-URI compacto para xhtml2pdf."""
    if not isinstance(im, dict):
        return ""
    # Reusar la misma estrategia de Bitácora (timeout + tope de bytes).
    try:
        from bitacora_pdf import _prepare_img_asset
        got = _prepare_img_asset(im, int(contrato_id or 0))
        if got and got[0]:
            return str(got[0])
    except Exception as exc:
        _log.debug("prepare img asset: %s", exc)
    raw = str(im.get("data_uri") or im.get("url") or "").strip()
    if not raw:
        return ""
    try:
        from pdf_institucional import prepare_image_for_pdf
        return prepare_image_for_pdf(
            raw, max_px_w=280, max_px_h=200, allow_http=True,
        ) or ""
    except Exception as exc:
        _log.debug("prepare img fallback: %s", exc)
        return raw if raw.startswith("data:") else ""


def generar_pdf_preoperacional(
    *,
    contrato: dict,
    fecha: str,
    uso: dict,
    preoperacional: Optional[dict] = None,
) -> bytes:
    """Genera PDF bytes. Máx. ~10s en condiciones normales."""
    from xhtml2pdf import pisa
    from io import BytesIO

    equipo_nombre = str(uso.get("equipo_nombre") or uso.get("nombre") or "").strip()
    tipo = str(uso.get("tipo") or "").strip()
    cfg = get_config(equipo_nombre=equipo_nombre, tipo=tipo)
    pre = normalizar_preoperacional(
        preoperacional if preoperacional is not None else uso.get("preoperacional"),
        equipo_nombre=equipo_nombre,
        tipo=tipo,
        umbral_ponderado=cfg["umbral_ponderado"],
        max_fotos=cfg["max_fotos"],
    )

    cid = int(contrato.get("id") or 0)
    logo_html = ""
    try:
        from pdf_institucional import prepare_image_for_pdf
        raw_logo = str(contrato.get("logo_contratista") or "").strip()
        if raw_logo:
            logo_uri = prepare_image_for_pdf(
                raw_logo, max_px_w=120, max_px_h=56, allow_http=True,
            )
            if logo_uri:
                logo_html = (
                    f'<img src="{_esc(logo_uri)}" width="90" height="42" '
                    f'style="object-fit:contain;" />'
                )
    except Exception as exc:
        _log.debug("logo: %s", exc)
    if not logo_html:
        logo_html = '<div style="font-size:8pt;font-weight:bold;">ClaraCore</div>'

    # Firmas dinámicas (mismo patrón Bitácora)
    try:
        from informes import (
            CODIGO_FORMATO_CCD_CC_BIT_001,
            FORMATOS_CCD,
            _get_firma_cfg_para_documento,
        )
        meta = FORMATOS_CCD.get(CODIGO_FORMATO_CCD_CC_BIT_001) or {}
        slot_labels = {
            str(s.get("id") or ""): str(s.get("label") or "").strip()
            for s in (meta.get("slots_firma") or [])
            if isinstance(s, dict)
        }
        fc = _get_firma_cfg_para_documento(cid, CODIGO_FORMATO_CCD_CC_BIT_001) or {}
        op_nombre = str(uso.get("operador") or fc.get("elaboro_nombre") or "—").strip() or "—"
        op_cargo = "Operador"
        insp_nombre = str(fc.get("reviso_nombre") or "—").strip() or "—"
        insp_cargo = str(fc.get("reviso_cargo") or slot_labels.get("reviso") or "Inspector responsable").strip()
    except Exception:
        op_nombre = str(uso.get("operador") or "—").strip() or "—"
        op_cargo = "Operador"
        insp_nombre = "—"
        insp_cargo = "Inspector responsable"

    resultado = str(pre.get("resultado") or "—").upper()
    color_res = "#15803d" if resultado == "APTO" else (
        "#b91c1c" if resultado == "RECHAZADO" else "#475569"
    )

    # Checklist HTML (mismas columnas que la ventana matricial)
    rows_html: List[str] = []
    n_item = 0
    for sec in cfg["secciones"]:
        rows_html.append(
            f'<tr class="sec"><td colspan="8"><strong>{_esc(sec.get("titulo"))}</strong></td></tr>'
        )
        for it in sec.get("items") or []:
            n_item += 1
            iid = it["id"]
            r = (pre.get("respuestas") or {}).get(iid) or {}
            est = str(r.get("estado") or "")
            modo = str(it.get("modo") or "estados")
            if modo == "si_no":
                b = _mark(est, "si")
                rg = "—"
                m = _mark(est, "no")
                na = "—"
            else:
                b = _mark(est, "bueno")
                rg = _mark(est, "regular")
                m = _mark(est, "malo")
                na = _mark(est, "na")
            crit = "C" if it.get("critico") else ""
            obs = str(r.get("observacion") or "").strip()
            rows_html.append(
                "<tr>"
                f'<td class="n">{n_item}</td>'
                f'<td class="item">{_esc(it.get("label"))}</td>'
                f'<td class="c crit">{crit}</td>'
                f'<td class="c">{b}</td><td class="c">{rg}</td>'
                f'<td class="c">{m}</td><td class="c">{na}</td>'
                f'<td class="obs">{_esc(obs)}</td>'
                "</tr>"
            )

    # Fotos: hasta 6 casillas fijas homogéneas (2 filas x 3)
    fotos: List[dict] = []
    label_by_id = {}
    n_map = {}
    _n = 0
    for sec in cfg["secciones"]:
        for it in sec.get("items") or []:
            _n += 1
            label_by_id[it["id"]] = it.get("label")
            n_map[it["id"]] = _n
    for iid, r in (pre.get("respuestas") or {}).items():
        if not isinstance(r, dict):
            continue
        for f in r.get("fotos") or []:
            if not isinstance(f, dict):
                continue
            prep = _prepare_img(f, cid)
            if not prep:
                continue
            fotos.append({
                "src": prep,
                "item": label_by_id.get(iid) or iid,
                "n": n_map.get(iid) or "",
                "obs": str(r.get("observacion") or "").strip(),
            })
            if len(fotos) >= int(cfg["max_fotos"]):
                break
        if len(fotos) >= int(cfg["max_fotos"]):
            break

    cells = []
    for i in range(int(cfg["max_fotos"])):
        if i < len(fotos):
            f = fotos[i]
            cells.append(
                '<td class="foto-cell">'
                f'<div class="foto-cap">{f["n"]}. {_esc(f["item"])}</div>'
                f'<img src="{_esc(f["src"])}" />'
                f'<div class="foto-obs">{_esc(f["obs"] or "—")}</div>'
                "</td>"
            )
        else:
            cells.append(
                f'<td class="foto-cell empty"><div class="foto-cap">Casilla {i + 1}</div></td>'
            )
    chunks = []
    for i in range(0, len(cells), 3):
        chunks.append("<tr>" + "".join(cells[i:i + 3]) + "</tr>")
    fotos_html = (
        '<div class="fotos-wrap">'
        '<div class="block-title">Registro fotográfico</div>'
        f'<table class="fotos">{"".join(chunks)}</table>'
        '</div>'
    )

    html = f"""<!DOCTYPE html>
<html><head><meta charset="utf-8"/>
<style>
@page {{ size: letter portrait; margin: 0; }}
html, body {{
  margin: 0; padding: 0;
  font-family: Helvetica, Arial, sans-serif;
  font-size: 7.5pt; color: #0F2942;
}}
.pad {{ padding: 6mm 7mm 8mm 7mm; }}
.hdr {{ width: 100%; border-collapse: collapse; margin: 0 0 4pt 0; }}
.hdr td {{
  border: 1pt solid #1F4E70; vertical-align: middle; padding: 6pt;
}}
.hdr .logo {{ width: 18%; text-align: center; background: #fff; }}
.hdr .title {{ width: 52%; text-align: center; font-size: 11pt; font-weight: bold; background: #1F4E70; color: #fff; }}
.hdr .calidad {{ width: 30%; text-align: center; font-size: 8pt; background: #1F4E70; color: #fff; white-space: pre-line; }}
.meta {{ width: 100%; border-collapse: collapse; margin: 0 0 5pt 0; font-size: 7.5pt; }}
.meta td {{ border: 0.6pt solid #94A3B8; padding: 3pt 5pt; }}
.meta .lbl {{ font-weight: bold; background: #E8F1F8; width: 16%; }}
.resumen {{
  width: 100%; border-collapse: collapse; margin: 4pt 0 6pt 0;
  border: 1.2pt solid #1F4E70;
}}
.resumen td {{ padding: 5pt 6pt; vertical-align: middle; }}
.resumen .big {{ font-size: 12pt; font-weight: bold; color: {color_res}; }}
table.grid {{ width: 100%; border-collapse: collapse; font-size: 6.5pt; margin: 0 0 4pt 0; }}
table.grid th, table.grid td {{
  border: 0.55pt solid #64748B; padding: 2pt 3pt; vertical-align: top;
}}
table.grid th {{ background: #1F4E70; color: #fff; font-weight: bold; }}
table.grid tr.sec td {{ background: #E8F1F8; font-weight: bold; }}
table.grid td.c {{ text-align: center; width: 6%; }}
table.grid td.n {{ text-align: center; width: 4%; font-weight: bold; }}
table.grid td.crit {{ color: #b91c1c; font-weight: bold; width: 5%; }}
table.grid td.item {{ width: 34%; }}
table.grid td.obs {{ width: 25%; }}
.block-title {{ font-size: 9pt; font-weight: bold; margin: 6pt 0 3pt 0; color: #1F4E70; }}
table.fotos {{ width: 100%; border-collapse: collapse; }}
td.foto-cell {{
  width: 33%; border: 0.6pt solid #94A3B8; padding: 3pt; vertical-align: top;
  height: 78pt;
}}
td.foto-cell.empty {{ background: #f8fafc; color: #94A3B8; }}
td.foto-cell img {{
  width: 100%; height: 52pt; object-fit: contain; display: block;
  background: #f8fafc;
}}
.foto-cap {{ font-size: 6.5pt; font-weight: bold; margin: 0 0 2pt 0; }}
.foto-obs {{ font-size: 6pt; color: #475569; margin: 2pt 0 0 0; }}
.cierrefinal {{ page-break-inside: avoid; }}
table.firmas {{ width: 100%; border-collapse: collapse; margin-top: 4pt; }}
table.firmas td {{
  width: 50%; border: 0.6pt solid #94A3B8; padding: 6pt 8pt; vertical-align: top;
}}
.firma-lbl {{ font-size: 7.5pt; font-weight: bold; color: #1F4E70; }}
.firma-sp {{ font-size: 16pt; line-height: 18pt; color: #fff; }}
.firma-line {{ border-bottom: 0.8pt solid #64748B; margin: 0 0 2pt 0; }}
.firma-nom {{ font-size: 8pt; font-weight: bold; }}
.firma-cargo {{ font-size: 7pt; color: #475569; }}
.leyenda {{ font-size: 6pt; color: #64748B; margin: 2pt 0 4pt 0; }}
</style></head><body><div class="pad">
<table class="hdr"><tr>
  <td class="logo">{logo_html}</td>
  <td class="title">{_esc(TITULO_FORMATO)}</td>
  <td class="calidad">{_esc(CODIGO_FORMATO)}
Versión {_esc(VERSION_FORMATO)}
{_esc(fecha)}</td>
</tr></table>

<table class="meta">
<tr>
  <td class="lbl">Contrato</td><td>{_esc(contrato.get("numero") or "—")}</td>
  <td class="lbl">Fecha</td><td>{_esc(fecha)}</td>
  <td class="lbl">Tramo</td><td>{_esc(uso.get("tramo") or "—")}</td>
</tr>
<tr>
  <td class="lbl">Equipo</td><td>{_esc(equipo_nombre)}</td>
  <td class="lbl">Tipo</td><td>{_esc(tipo or "—")}</td>
  <td class="lbl">Placa/código</td><td>{_esc(uso.get("placa") or uso.get("codigo") or equipo_nombre or "—")}</td>
</tr>
<tr>
  <td class="lbl">Operador</td><td colspan="3">{_esc(uso.get("operador") or "—")}</td>
  <td class="lbl">Horómetro/km</td><td>{_esc(pre.get("horometro") or "—")}</td>
</tr>
</table>

<div class="leyenda">C = ítem crítico. Bueno / Sí · Regular · Malo / No · No aplica</div>

<table class="grid">
<thead>
<tr>
  <th>No</th><th>Ítem</th><th>Crítico</th><th>Bueno</th><th>Regular</th><th>Malo</th><th>No aplica</th><th>Observación</th>
</tr>
</thead>
<tbody>
{''.join(rows_html)}
</tbody>
</table>

{fotos_html}

<div class="cierrefinal">
<table class="resumen"><tr>
  <td>Críticos aplicables: <strong>{pre.get("pct_criticos")}%</strong></td>
  <td>Ponderado resto: <strong>{pre.get("pct_ponderado")}%</strong>
      (umbral {cfg["umbral_ponderado"]:.0f}%)</td>
  <td class="big">Resultado: {_esc(resultado)}</td>
</tr>
{"<tr><td colspan='3'>" + _esc(pre.get("motivo_rechazo") or "") + "</td></tr>" if pre.get("motivo_rechazo") else ""}
</table>

<table class="firmas"><tr>
  <td>
    <div class="firma-lbl">Operador</div>
    <div class="firma-sp">_</div>
    <div class="firma-line">&nbsp;</div>
    <div class="firma-nom">{_esc(op_nombre)}</div>
    <div class="firma-cargo">{_esc(op_cargo)}</div>
  </td>
  <td>
    <div class="firma-lbl">Inspector responsable</div>
    <div class="firma-sp">_</div>
    <div class="firma-line">&nbsp;</div>
    <div class="firma-nom">{_esc(insp_nombre)}</div>
    <div class="firma-cargo">{_esc(insp_cargo)}</div>
  </td>
</tr></table>
</div>

</div></body></html>"""

    buf = BytesIO()
    pisa.CreatePDF(html, dest=buf, encoding="utf-8")
    return buf.getvalue()
