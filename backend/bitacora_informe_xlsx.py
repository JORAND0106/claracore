"""Excel (.xlsx) institucional — informes HE / asistencia / maquinaria.

Una hoja, mismos datos que la grilla/PDF, números reales y fórmulas vivas
en subtotales/totales. Congela encabezado + columnas de identificación.
"""
from __future__ import annotations

import io
import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Sequence, Tuple
from zoneinfo import ZoneInfo

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from bitacora_pdf import _palette

_log = logging.getLogger("claracore.bitacora.xlsx")

_XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
_FEST_FILL = "FED7AA"
_THIN = Border(
    left=Side(style="thin", color="94A3B8"),
    right=Side(style="thin", color="94A3B8"),
    top=Side(style="thin", color="94A3B8"),
    bottom=Side(style="thin", color="94A3B8"),
)


def _hex(color: Any, default: str = "0077B6") -> str:
    raw = str(color or default).strip().lstrip("#").upper()
    if re.fullmatch(r"[0-9A-F]{6}", raw):
        return raw
    if re.fullmatch(r"[0-9A-F]{3}", raw):
        return "".join(c * 2 for c in raw)
    return default


def _hoy_co() -> str:
    try:
        return datetime.now(ZoneInfo("America/Bogota")).strftime("%d/%m/%Y")
    except Exception:
        return datetime.now(timezone.utc).strftime("%d/%m/%Y")


def _fmt_fecha_es(iso: Any) -> str:
    s = str(iso or "")[:10]
    if len(s) == 10 and s[4] == "-" and s[7] == "-":
        return f"{s[8:10]}/{s[5:7]}/{s[0:4]}"
    return str(iso or "—")


def _num(v: Any) -> float:
    try:
        return float(v or 0)
    except (TypeError, ValueError):
        return 0.0


def _sum_formula(col: str, rows: Sequence[int]) -> str:
    """Fórmula SUM sobre filas (rango si son contiguas; lista si no)."""
    rs = [int(r) for r in rows if r]
    if not rs:
        return "=0"
    if len(rs) == 1:
        return f"={col}{rs[0]}"
    rs = sorted(rs)
    contiguous = rs[-1] - rs[0] + 1 == len(rs) and rs == list(range(rs[0], rs[-1] + 1))
    if contiguous:
        return f"=SUM({col}{rs[0]}:{col}{rs[-1]})"
    return "=SUM(" + ",".join(f"{col}{r}" for r in rs) + ")"


def _countif_x_formula(col: str, rows: Sequence[int]) -> str:
    rs = [int(r) for r in rows if r]
    if not rs:
        return "=0"
    rs = sorted(rs)
    contiguous = rs[-1] - rs[0] + 1 == len(rs) and rs == list(range(rs[0], rs[-1] + 1))
    if contiguous:
        return f'=COUNTIF({col}{rs[0]}:{col}{rs[-1]},"X")'
    parts = ",".join(f'COUNTIF({col}{r},"X")' for r in rs)
    return f"=SUM({parts})"


def _try_logo(ws, contrato: dict, *, row_h: float = 48, col_w: float = 14) -> bool:
    logo_url = str((contrato or {}).get("logo_contratista") or "").strip()
    if not logo_url:
        return False
    try:
        from main import _xlsx_fetch_image_bytes, _xlsx_fit_image_to_cell
        from openpyxl.drawing.image import Image as XLImage

        raw = _xlsx_fetch_image_bytes(logo_url)
        if not raw:
            return False
        img = XLImage(io.BytesIO(raw))
        _xlsx_fit_image_to_cell(img, row_h, col_w)
        ws.add_image(img, "A1")
        return True
    except Exception as exc:
        _log.debug("logo xlsx: %s", exc)
        return False


def _apply_print(ws, *, freeze: str, header_row: int) -> None:
    ws.freeze_panes = freeze
    ws.page_setup.orientation = "landscape"
    try:
        ws.page_setup.paperSize = ws.PAPERSIZE_LETTER
    except Exception:
        pass
    ws.page_setup.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.print_title_rows = f"1:{header_row}"
    ws.page_margins.left = 0.35
    ws.page_margins.right = 0.35
    ws.page_margins.top = 0.4
    ws.page_margins.bottom = 0.4


def _write_cabecera_institucional(
    ws,
    *,
    n_cols: int,
    contrato: dict,
    fmt: dict,
    meta_rows: List[Tuple[str, str]],
    pal: dict,
) -> int:
    """Fila 1: logo | título | código. Luego meta. Retorna fila del thead."""
    t1 = pal.get("titulo_1") or {"bg": "#0077B6", "text": "#FFFFFF"}
    t2 = pal.get("titulo_2") or {"bg": "#E5F4FA", "text": "#1F4E70"}
    bg1, fg1 = _hex(t1.get("bg"), "0077B6"), _hex(t1.get("text"), "FFFFFF")
    bg2, fg2 = _hex(t2.get("bg"), "E5F4FA"), _hex(t2.get("text"), "1F4E70")

    fill_title = PatternFill("solid", fgColor=bg1)
    font_title = Font(name="Calibri", bold=True, size=13, color=fg1)
    font_calidad = Font(name="Calibri", bold=True, size=9, color=fg1)
    font_lbl = Font(name="Calibri", bold=True, size=9, color=fg2)
    font_val = Font(name="Calibri", size=9, color="0F2942")
    center = Alignment(horizontal="center", vertical="center", wrap_text=True)
    left = Alignment(horizontal="left", vertical="center", wrap_text=True)

    n_cols = max(int(n_cols), 6)
    # Paneles: logo | título | calidad  (~18% / 52% / 30%)
    logo_end = 1
    title_end = max(3, int(round(n_cols * 0.7)))
    if title_end <= logo_end:
        title_end = logo_end + 1
    right_start = title_end + 1
    if right_start > n_cols:
        right_start = n_cols
        title_end = max(logo_end + 1, n_cols - 1)

    for c in range(1, n_cols + 1):
        cell = ws.cell(1, c, "")
        cell.fill = fill_title
        cell.border = _THIN
        cell.alignment = center

    if title_end > logo_end + 1:
        ws.merge_cells(start_row=1, start_column=2, end_row=1, end_column=title_end)
    if right_start <= n_cols and right_start > title_end:
        ws.merge_cells(start_row=1, start_column=right_start, end_row=1, end_column=n_cols)

    logo_ok = _try_logo(ws, contrato)
    logo_cell = ws.cell(1, 1)
    logo_cell.alignment = center
    if not logo_ok:
        logo_cell.value = str(contrato.get("contratista") or "ClaraCore")
        logo_cell.font = font_calidad
        logo_cell.fill = PatternFill("solid", fgColor="FFFFFF")

    titulo = ws.cell(1, 2 if n_cols >= 2 else 1)
    titulo.value = str(fmt.get("titulo") or "INFORME")
    titulo.font = font_title
    titulo.alignment = center

    if right_start <= n_cols:
        cal = ws.cell(1, right_start)
        cal.value = (
            f"{fmt.get('codigo') or '—'}\n"
            f"Versión {fmt.get('version') or '1.0'}\n"
            f"{_hoy_co()}"
        )
        cal.font = font_calidad
        cal.alignment = center
    ws.row_dimensions[1].height = 52

    # Meta: pares etiqueta|valor en 2 columnas lógicas
    row = 2
    fill_lbl = PatternFill("solid", fgColor=bg2)
    for i in range(0, len(meta_rows), 2):
        pairs = meta_rows[i:i + 2]
        # layout: lbl | val | lbl | val … expandiendo
        col = 1
        for lbl, val in pairs:
            cell_l = ws.cell(row, col, lbl)
            cell_l.font = font_lbl
            cell_l.fill = fill_lbl
            cell_l.border = _THIN
            cell_l.alignment = left
            val_start = col + 1
            # valor ocupa hasta la mitad / resto
            if len(pairs) == 1:
                val_end = n_cols
            elif col == 1:
                val_end = max(val_start, n_cols // 2)
            else:
                val_end = n_cols
            if val_end > val_start:
                ws.merge_cells(
                    start_row=row, start_column=val_start,
                    end_row=row, end_column=val_end,
                )
            cell_v = ws.cell(row, val_start, val if val not in (None, "") else "—")
            cell_v.font = font_val
            cell_v.border = _THIN
            cell_v.alignment = left
            for c in range(val_start, val_end + 1):
                ws.cell(row, c).border = _THIN
            col = val_end + 1
        ws.row_dimensions[row].height = 18
        row += 1

    return row  # fila libre = thead


def _style_header_cell(cell, *, fill_hex: str, font_hex: str = "1F4E70") -> None:
    cell.fill = PatternFill("solid", fgColor=fill_hex)
    cell.font = Font(name="Calibri", bold=True, size=9, color=font_hex)
    cell.border = _THIN
    cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)


def _style_body(cell, *, fill_hex: Optional[str] = None, bold: bool = False,
                font_hex: str = "0F2942", center: bool = False) -> None:
    if fill_hex:
        cell.fill = PatternFill("solid", fgColor=fill_hex)
    cell.font = Font(name="Calibri", bold=bold, size=9, color=font_hex)
    cell.border = _THIN
    cell.alignment = Alignment(
        horizontal="center" if center else "left",
        vertical="center",
        wrap_text=True,
    )


def generar_xlsx_horas_extra(payload: dict) -> bytes:
    contrato = payload.get("contrato") or {}
    pal = _palette(contrato)
    t1 = pal.get("titulo_1") or {"bg": "#0077B6", "text": "#FFFFFF"}
    t2 = pal.get("titulo_2") or {"bg": "#E5F4FA", "text": "#1F4E70"}
    bg1, fg1 = _hex(t1.get("bg")), _hex(t1.get("text"), "FFFFFF")
    bg2, fg2 = _hex(t2.get("bg"), "E5F4FA"), _hex(t2.get("text"), "1F4E70")
    fmt = payload.get("formato") or {}
    filas: List[dict] = list(payload.get("filas") or [])

    headers = [
        "No",
        "Nombre colaborador",
        "No. Documento",
        "Fecha",
        "Hora inicio",
        "Hora fin",
        "Extra diurna",
        "Extra nocturna",
        "Extra festiva diurna",
        "Extra festiva nocturna",
        "Total tiempo extra",
        "Observación",
    ]
    n_cols = len(headers)
    extra_cols = ["G", "H", "I", "J"]  # tipos
    total_col = "K"

    wb = Workbook()
    ws = wb.active
    ws.title = "Horas extras"

    resp = (payload.get("responsable") or {}).get("nombre") or "—"
    meta = [
        ("Contrato", str(contrato.get("numero") or "—")),
        ("Objeto", str(contrato.get("objeto") or "—")),
        ("Empresa (tiempo extra)", str(payload.get("empresa") or "—")),
        ("Responsable de obra", str(resp)),
        (
            "Periodo",
            f"{_fmt_fecha_es(payload.get('fecha_desde'))} – {_fmt_fecha_es(payload.get('fecha_hasta'))}",
        ),
    ]
    header_row = _write_cabecera_institucional(
        ws, n_cols=n_cols, contrato=contrato, fmt=fmt, meta_rows=meta, pal=pal,
    )

    for i, h in enumerate(headers, 1):
        cell = ws.cell(header_row, i, h)
        _style_header_cell(cell, fill_hex=bg2, font_hex=fg2)
    ws.row_dimensions[header_row].height = 28

    # Tracking filas Excel de detalle / subtotales
    all_detalle: List[int] = []
    colab_detalle: List[int] = []
    emp_detalle: List[int] = []
    colab_sub_rows: List[int] = []
    emp_sub_rows: List[int] = []

    row = header_row + 1
    for r in filas:
        tipo = str(r.get("tipo") or "detalle")
        if tipo == "empresa":
            ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=n_cols)
            cell = ws.cell(row, 1, str(r.get("nombre") or "Sin empresa"))
            _style_body(cell, fill_hex=bg1, bold=True, font_hex=fg1)
            for c in range(2, n_cols + 1):
                _style_body(ws.cell(row, c), fill_hex=bg1, font_hex=fg1)
            emp_detalle = []
            colab_detalle = []
            row += 1
            continue

        if tipo == "subtotal":
            # cierra colaborador
            ws.cell(row, 1, "")
            ws.cell(row, 2, f"Subtotal · {r.get('nombre') or ''}")
            ws.merge_cells(start_row=row, start_column=2, end_row=row, end_column=6)
            for c in range(1, 7):
                _style_body(ws.cell(row, c), fill_hex=bg2, bold=True, font_hex=fg2)
            for letter in extra_cols:
                cell = ws.cell(row, ord(letter) - 64)
                cell.value = _sum_formula(letter, colab_detalle)
                cell.number_format = "0.00"
                _style_body(cell, fill_hex=bg2, bold=True, font_hex=fg2, center=True)
            cell_t = ws.cell(row, 11)
            cell_t.value = _sum_formula(total_col, colab_detalle)
            cell_t.number_format = "0.00"
            _style_body(cell_t, fill_hex=bg2, bold=True, font_hex=fg2, center=True)
            _style_body(ws.cell(row, 12, ""), fill_hex=bg2, bold=True, font_hex=fg2)
            colab_sub_rows.append(row)
            colab_detalle = []
            row += 1
            continue

        if tipo == "subtotal_empresa":
            ws.cell(row, 1, "")
            ws.cell(row, 2, f"Subtotal empresa · {r.get('nombre') or ''}")
            ws.merge_cells(start_row=row, start_column=2, end_row=row, end_column=6)
            for c in range(1, 7):
                _style_body(ws.cell(row, c), fill_hex=bg2, bold=True, font_hex=fg2)
            for letter in extra_cols:
                cell = ws.cell(row, ord(letter) - 64)
                cell.value = _sum_formula(letter, emp_detalle)
                cell.number_format = "0.00"
                _style_body(cell, fill_hex=bg2, bold=True, font_hex=fg2, center=True)
            cell_t = ws.cell(row, 11)
            cell_t.value = _sum_formula(total_col, emp_detalle)
            cell_t.number_format = "0.00"
            _style_body(cell_t, fill_hex=bg2, bold=True, font_hex=fg2, center=True)
            _style_body(ws.cell(row, 12, ""), fill_hex=bg2, bold=True, font_hex=fg2)
            emp_sub_rows.append(row)
            emp_detalle = []
            row += 1
            continue

        if tipo == "total":
            src = emp_sub_rows if emp_sub_rows else (
                colab_sub_rows if colab_sub_rows else all_detalle
            )
            ws.cell(row, 1, "")
            ws.cell(row, 2, "Total general")
            ws.merge_cells(start_row=row, start_column=2, end_row=row, end_column=6)
            for c in range(1, 7):
                _style_body(ws.cell(row, c), fill_hex=bg1, bold=True, font_hex=fg1)
            for letter in extra_cols:
                cell = ws.cell(row, ord(letter) - 64)
                # Si sumamos subtotales (fórmulas), SUM de esas filas; si detalle, de detalle
                cell.value = _sum_formula(letter, src if src else all_detalle)
                cell.number_format = "0.00"
                _style_body(cell, fill_hex=bg1, bold=True, font_hex=fg1, center=True)
            cell_t = ws.cell(row, 11)
            cell_t.value = _sum_formula(total_col, src if src else all_detalle)
            cell_t.number_format = "0.00"
            _style_body(cell_t, fill_hex=bg1, bold=True, font_hex=fg1, center=True)
            _style_body(ws.cell(row, 12, ""), fill_hex=bg1, bold=True, font_hex=fg1)
            row += 1
            continue

        # detalle
        fill = "FFFFFF" if len(all_detalle) % 2 == 0 else "F8FAFC"
        vals_txt = [
            r.get("no") if r.get("no") not in (None, "") else "",
            r.get("nombre") or "",
            r.get("documento") or "",
            _fmt_fecha_es(r.get("fecha")) if r.get("fecha") else "",
            r.get("hora_inicio") or "",
            r.get("hora_fin") or "",
        ]
        for i, v in enumerate(vals_txt, 1):
            cell = ws.cell(row, i, v)
            _style_body(cell, fill_hex=fill, center=(i != 2 and i != 12))

        extras = [
            _num(r.get("extra_diurna")),
            _num(r.get("extra_nocturna")),
            _num(r.get("extra_festiva_diurna")),
            _num(r.get("extra_festiva_nocturna")),
        ]
        for i, v in enumerate(extras):
            cell = ws.cell(row, 7 + i, v)
            cell.number_format = "0.00"
            _style_body(cell, fill_hex=fill, center=True)

        cell_t = ws.cell(row, 11)
        cell_t.value = f"=SUM(G{row}:J{row})"
        cell_t.number_format = "0.00"
        _style_body(cell_t, fill_hex=fill, bold=True, center=True)

        cell_o = ws.cell(row, 12, r.get("observacion") or "—")
        _style_body(cell_o, fill_hex=fill)

        all_detalle.append(row)
        colab_detalle.append(row)
        emp_detalle.append(row)
        row += 1

    # Firmas Elaboró / Aprobó
    row += 1
    elaboro = payload.get("elaboro") or {}
    aprobo = payload.get("aprobo") or {}
    firmas = [
        ("Elaboró", elaboro),
        ("Aprobó", aprobo),
    ]
    for label, info in firmas:
        ws.cell(row, 2, label).font = Font(name="Calibri", bold=True, size=9, color=fg2)
        ws.cell(row, 3, str(info.get("nombre") or "—")).font = Font(
            name="Calibri", size=9, color="0F2942",
        )
        ws.cell(row, 5, str(info.get("cargo") or "")).font = Font(
            name="Calibri", size=8, color="64748B",
        )
        row += 1

    widths = [5, 22, 12, 11, 10, 10, 11, 11, 12, 12, 12, 22]
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w

    # Congela encabezado + No/Nombre/Documento/Fecha
    _apply_print(ws, freeze=f"E{header_row + 1}", header_row=header_row)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def generar_xlsx_presencia(payload: dict) -> bytes:
    contrato = payload.get("contrato") or {}
    pal = _palette(contrato)
    t1 = pal.get("titulo_1") or {"bg": "#0077B6", "text": "#FFFFFF"}
    t2 = pal.get("titulo_2") or {"bg": "#E5F4FA", "text": "#1F4E70"}
    bg1, fg1 = _hex(t1.get("bg")), _hex(t1.get("text"), "FFFFFF")
    bg2, fg2 = _hex(t2.get("bg"), "E5F4FA"), _hex(t2.get("text"), "1F4E70")
    fmt = payload.get("formato") or {}
    filas: List[dict] = list(payload.get("filas") or [])
    dias: List[dict] = list(payload.get("dias") or [])
    tipo = str(payload.get("tipo") or "personal")
    es_personal = tipo == "personal"

    fijas = (
        ["No", "Nombre", "Documento", "Cargo"]
        if es_personal
        else ["No", "Equipo o máquina", "Placa o identificación", "Tipo"]
    )
    n_fijas = len(fijas)
    n_cols = n_fijas + len(dias) + 1  # + Total
    total_col_idx = n_cols
    total_col_letter = get_column_letter(total_col_idx)
    day_letters = [get_column_letter(n_fijas + 1 + i) for i in range(len(dias))]

    wb = Workbook()
    ws = wb.active
    ws.title = "Asistencia" if es_personal else "Maquinaria"

    meta = [
        ("Contrato", str(contrato.get("numero") or "—")),
        ("Objeto", str(contrato.get("objeto") or "—")),
        ("Empresa", str(payload.get("empresa") or "—")),
        (
            "Periodo",
            f"{_fmt_fecha_es(payload.get('fecha_desde'))} – {_fmt_fecha_es(payload.get('fecha_hasta'))}",
        ),
    ]
    header_row = _write_cabecera_institucional(
        ws, n_cols=n_cols, contrato=contrato, fmt=fmt, meta_rows=meta, pal=pal,
    )

    for i, h in enumerate(fijas, 1):
        cell = ws.cell(header_row, i, h)
        _style_header_cell(cell, fill_hex=bg2, font_hex=fg2)
    for i, md in enumerate(dias):
        cell = ws.cell(header_row, n_fijas + 1 + i, str(md.get("label") or md.get("iso") or ""))
        fill = _FEST_FILL if md.get("especial") else bg2
        _style_header_cell(cell, fill_hex=fill, font_hex=fg2)
    cell_tot = ws.cell(header_row, total_col_idx, "Total")
    _style_header_cell(cell_tot, fill_hex=bg2, font_hex=fg2)
    ws.row_dimensions[header_row].height = 26

    all_detalle: List[int] = []
    emp_detalle: List[int] = []
    emp_sub_rows: List[int] = []

    def _row_kind(r: dict) -> str:
        k = str(r.get("tipo") or "detalle")
        if k in ("empresa", "subtotal_empresa", "total", "detalle"):
            return k
        return "detalle"  # tipo de equipo en maquinaria simple

    row = header_row + 1
    for r in filas:
        kind = _row_kind(r)
        marcas = list(r.get("marcas") or [])
        while len(marcas) < len(dias):
            marcas.append("")

        if kind == "empresa":
            ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=n_cols)
            cell = ws.cell(row, 1, str(r.get("nombre") or "Sin empresa"))
            _style_body(cell, fill_hex=bg1, bold=True, font_hex=fg1)
            for c in range(2, n_cols + 1):
                _style_body(ws.cell(row, c), fill_hex=bg1, font_hex=fg1)
            emp_detalle = []
            row += 1
            continue

        if kind == "subtotal_empresa":
            ws.cell(row, 1, "")
            ws.cell(row, 2, f"Subtotal empresa · {r.get('nombre') or ''}")
            ws.merge_cells(start_row=row, start_column=2, end_row=row, end_column=n_fijas)
            for c in range(1, n_fijas + 1):
                _style_body(ws.cell(row, c), fill_hex=bg2, bold=True, font_hex=fg2)
            for di, letter in enumerate(day_letters):
                cell = ws.cell(row, n_fijas + 1 + di)
                cell.value = _countif_x_formula(letter, emp_detalle)
                cell.number_format = "0"
                fill = _FEST_FILL if dias[di].get("especial") else bg2
                _style_body(cell, fill_hex=fill, bold=True, font_hex=fg2, center=True)
            cell_t = ws.cell(row, total_col_idx)
            # Suma de totales de detalle (fórmulas COUNTIF) o de días del subtotal
            if day_letters:
                cell_t.value = f"=SUM({day_letters[0]}{row}:{day_letters[-1]}{row})"
            else:
                cell_t.value = _sum_formula(total_col_letter, emp_detalle)
            cell_t.number_format = "0"
            _style_body(cell_t, fill_hex=bg2, bold=True, font_hex=fg2, center=True)
            emp_sub_rows.append(row)
            emp_detalle = []
            row += 1
            continue

        if kind == "total":
            src_days = emp_sub_rows if emp_sub_rows else all_detalle
            ws.cell(row, 1, "")
            ws.cell(row, 2, "Total general")
            ws.merge_cells(start_row=row, start_column=2, end_row=row, end_column=n_fijas)
            for c in range(1, n_fijas + 1):
                _style_body(ws.cell(row, c), fill_hex=bg1, bold=True, font_hex=fg1)
            for di, letter in enumerate(day_letters):
                cell = ws.cell(row, n_fijas + 1 + di)
                if emp_sub_rows:
                    cell.value = _sum_formula(letter, emp_sub_rows)
                else:
                    cell.value = _countif_x_formula(letter, all_detalle)
                cell.number_format = "0"
                _style_body(cell, fill_hex=bg1, bold=True, font_hex=fg1, center=True)
            cell_t = ws.cell(row, total_col_idx)
            if emp_sub_rows:
                cell_t.value = _sum_formula(total_col_letter, emp_sub_rows)
            elif day_letters:
                cell_t.value = f"=SUM({day_letters[0]}{row}:{day_letters[-1]}{row})"
            else:
                cell_t.value = "=0"
            cell_t.number_format = "0"
            _style_body(cell_t, fill_hex=bg1, bold=True, font_hex=fg1, center=True)
            row += 1
            continue

        # detalle
        fill = "FFFFFF" if len(all_detalle) % 2 == 0 else "F8FAFC"
        if es_personal:
            fijos_vals = [
                r.get("no") if r.get("no") not in (None, "") else "",
                r.get("nombre") or "",
                r.get("documento") or "",
                r.get("cargo") or "",
            ]
        else:
            tipo_eq = r.get("tipo_equipo") if r.get("tipo_equipo") is not None else r.get("tipo")
            fijos_vals = [
                r.get("no") if r.get("no") not in (None, "") else "",
                r.get("nombre") or "",
                r.get("identificacion") or "",
                tipo_eq or "",
            ]
        for i, v in enumerate(fijos_vals, 1):
            cell = ws.cell(row, i, v)
            _style_body(cell, fill_hex=fill, center=(i != 2))

        for di, md in enumerate(dias):
            mark = marcas[di]
            mark_s = "X" if str(mark).strip().upper() == "X" else (str(mark).strip() if mark else "")
            # Solo "X" o vacío en detalle (números van en subtotales vía fórmula)
            if mark_s and mark_s != "X":
                # compat: si viniera conteo raro, no lo escribimos como texto de marca
                mark_s = "X" if _num(mark_s) > 0 else ""
            cell = ws.cell(row, n_fijas + 1 + di, mark_s)
            cell_fill = _FEST_FILL if md.get("especial") else fill
            _style_body(cell, fill_hex=cell_fill, bold=bool(mark_s), center=True)

        cell_t = ws.cell(row, total_col_idx)
        if day_letters:
            cell_t.value = f'=COUNTIF({day_letters[0]}{row}:{day_letters[-1]}{row},"X")'
        else:
            cell_t.value = 0
        cell_t.number_format = "0"
        _style_body(cell_t, fill_hex=fill, bold=True, center=True)

        all_detalle.append(row)
        emp_detalle.append(row)
        row += 1

    for i, w in enumerate([5, 22, 12, 14], 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    for i in range(len(dias)):
        ws.column_dimensions[get_column_letter(n_fijas + 1 + i)].width = 3.4
    ws.column_dimensions[total_col_letter].width = 7

    if es_personal:
        leyenda = payload.get("leyenda_novedades") or []
        if leyenda:
            row += 1
            parts = " · ".join(
                f"{it.get('codigo')}: {it.get('etiqueta')}"
                for it in leyenda if isinstance(it, dict)
            )
            ws.cell(
                row, 1,
                f"Leyenda novedades: X = Asistió. Celda vacía = sin reporte. {parts}",
            ).font = Font(name="Calibri", size=8, color=fg2)
            if n_cols > 1:
                ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=n_cols)

    # Congela encabezado + 4 columnas fijas
    _apply_print(ws, freeze=f"E{header_row + 1}", header_row=header_row)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
