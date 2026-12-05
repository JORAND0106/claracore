"""Excel del listado y PDF de autorización de pago."""
from __future__ import annotations

import io
from typing import Optional

from cuentas_facturas_calc import ETIQUETA_ESTADO

FORMATO = {
    "codigo": "CC-CF-001",
    "version": "1.0",
    "nombre": "Autorización de pago",
    "nombre_mayus": "AUTORIZACIÓN DE PAGO",
}

_NAVY = (15 / 255, 41 / 255, 66 / 255)
_TEAL = (14 / 255, 116 / 255, 144 / 255)


def fmt_cop(valor: int) -> str:
    n = int(valor or 0)
    signo = "-" if n < 0 else ""
    return signo + "$ " + f"{abs(n):,}".replace(",", ".")


def build_excel(filas: list, contrato: dict) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    wb = Workbook()
    ws = wb.active
    ws.title = "Cuentas y facturas"
    ws.sheet_view.showGridLines = False
    columnas = [
        "Radicado", "Estado", "Tipo", "Radicación", "Número", "Razón social",
        "NIT", "Descripción", "Valor neto", "Límite de pago",
    ]
    n = len(columnas)
    thin = Border(
        left=Side(style="thin", color="0F2942"),
        right=Side(style="thin", color="0F2942"),
        top=Side(style="thin", color="0F2942"),
        bottom=Side(style="thin", color="0F2942"),
    )
    fill = PatternFill("solid", fgColor="0E7490")
    center = Alignment(horizontal="center", vertical="center", wrap_text=True)
    blanco = Font(name="Calibri", bold=True, size=12, color="FFFFFF")
    for col in range(1, n + 1):
        cell = ws.cell(1, col, "")
        cell.fill = fill
        cell.border = thin
        cell.alignment = center
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=n - 2)
    ws.merge_cells(start_row=1, start_column=n - 1, end_row=1, end_column=n)
    titulo = ws.cell(1, 1, FORMATO["nombre_mayus"])
    titulo.font = blanco
    titulo.alignment = center
    calidad = ws.cell(1, n - 1, f"Formato {FORMATO['codigo']}\nVersión {FORMATO['version']}")
    calidad.font = Font(name="Calibri", bold=True, size=9, color="FFFFFF")
    calidad.alignment = center
    ws.row_dimensions[1].height = 32
    sub = ws.cell(2, 1, f"{contrato.get('numero') or ''} · {contrato.get('contratista') or ''}".strip(" ·"))
    sub.font = Font(name="Calibri", bold=True, size=11, color="0F2942")
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=n)
    for i, nombre in enumerate(columnas, 1):
        cell = ws.cell(3, i, nombre)
        cell.font = Font(name="Calibri", bold=True, size=9, color="0F2942")
        cell.alignment = Alignment(horizontal="center", wrap_text=True)
        cell.border = thin
    for fila_i, fila in enumerate(filas or [], 4):
        valores = [
            fila.get("consecutivo"),
            ETIQUETA_ESTADO.get(fila.get("estado"), fila.get("estado")),
            fila.get("tipo_nombre"),
            str(fila.get("fecha_radicacion") or "")[:10],
            fila.get("numero_documento"),
            fila.get("razon_social"),
            fila.get("documento_display") or fila.get("documento_norm"),
            fila.get("descripcion"),
            int(fila.get("valor_neto") or 0),
            str(fila.get("fecha_limite_pago") or "")[:10],
        ]
        for col, valor in enumerate(valores, 1):
            cell = ws.cell(fila_i, col, valor)
            cell.font = Font(name="Calibri", size=9)
            cell.border = thin
            cell.alignment = Alignment(wrap_text=True, vertical="center")
    anchos = [12, 14, 18, 14, 16, 28, 16, 36, 16, 14]
    for i, ancho in enumerate(anchos, 1):
        ws.column_dimensions[get_column_letter(i)].width = ancho
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.oddHeader.center.text = FORMATO["nombre_mayus"]
    ws.oddFooter.right.text = f"{FORMATO['codigo']}  Versión {FORMATO['version']}"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _hora(texto: str) -> str:
    return (texto or "").replace("T", " ")[:16]


def build_autorizacion(
    doc: dict,
    contrato: dict,
    *,
    letras: str,
    logo: Optional[bytes] = None,
    principal: Optional[tuple] = None,
    anexos: Optional[list] = None,
) -> bytes:
    import fitz

    pdf = fitz.open()
    pagina = pdf.new_page(width=612, height=792)
    y = 0
    pagina.draw_rect(fitz.Rect(0, 0, 612, 78), color=None, fill=_NAVY)
    if logo:
        try:
            pagina.insert_image(fitz.Rect(16, 12, 76, 66), stream=logo)
        except Exception:
            pass
    pagina.insert_text((92, 34), FORMATO["nombre_mayus"], fontsize=16, fontname="helv", color=(1, 1, 1))
    pagina.insert_text(
        (92, 54),
        f"{contrato.get('contratista') or ''}  ·  {contrato.get('numero') or ''}",
        fontsize=9,
        fontname="helv",
        color=(0.85, 0.93, 0.96),
    )
    pagina.insert_textbox(
        fitz.Rect(430, 16, 596, 68),
        f"Formato {FORMATO['codigo']}\nVersión {FORMATO['version']}",
        fontsize=9,
        fontname="helv",
        color=(1, 1, 1),
        align=fitz.TEXT_ALIGN_RIGHT,
    )
    y = 98

    def linea(etiqueta, valor):
        nonlocal y, pagina
        if y > 730:
            pagina = pdf.new_page(width=612, height=792)
            y = 48
        pagina.insert_text((36, y), etiqueta, fontsize=9, fontname="helv", color=_TEAL)
        pagina.insert_textbox(fitz.Rect(160, y - 10, 576, y + 28), str(valor or "—"), fontsize=10, fontname="helv", color=_NAVY)
        y += 22

    linea("Radicado No.", doc.get("consecutivo"))
    linea("Tipo", doc.get("tipo_nombre"))
    linea("Número", doc.get("numero_documento"))
    linea("Fecha del documento", str(doc.get("fecha_documento") or "")[:10])
    linea("Razón social", doc.get("razon_social"))
    linea("NIT", doc.get("documento_display") or doc.get("documento_norm"))
    linea("Descripción", doc.get("descripcion"))
    linea("Valor bruto", fmt_cop(doc.get("valor_bruto")))
    linea("IVA", fmt_cop(doc.get("iva")))
    linea("Retenciones", fmt_cop(doc.get("retenciones")))
    linea("Impuesto al consumo", fmt_cop(doc.get("impuesto_consumo")))
    linea("Otros deducibles", fmt_cop(doc.get("otros_deducibles")))
    linea("Valor neto", fmt_cop(doc.get("valor_neto")))
    linea("En letras", letras)
    linea("Límite de pago", str(doc.get("fecha_limite_pago") or "")[:10] or "—")
    nombres = [a.get("nombre") for a in (doc.get("anexos") or []) if a.get("archivo_nombre") or a.get("blob")]
    linea("Anexos", ", ".join(nombres) if nombres else "Sin anexos")
    linea("Radicó", f"{doc.get('radicado_nombre') or '—'}  {_hora(doc.get('fecha_radicacion'))}")
    linea("Validó", f"{doc.get('validado_nombre') or '—'}  {_hora(doc.get('validado_en'))}")
    linea("Aprobó", f"{doc.get('aprobado_nombre') or '—'}  {_hora(doc.get('aprobado_en'))}")
    y += 18
    pagina.insert_text((36, y), "Firmas", fontsize=10, fontname="helv", color=_NAVY)
    y += 36
    for i, etiqueta in enumerate(("Radicó", "Validó", "Aprobó")):
        x = 36 + i * 180
        pagina.draw_line(fitz.Point(x, y), fitz.Point(x + 140, y), color=_NAVY, width=0.6)
        pagina.insert_text((x, y + 14), etiqueta, fontsize=8, fontname="helv", color=_TEAL)

    def anexar(data: bytes, mime: str, titulo: str) -> None:
        if not data:
            return
        tipo = (mime or "").lower()
        if "pdf" in tipo:
            try:
                origen = fitz.open(stream=data, filetype="pdf")
                pdf.insert_pdf(origen)
                origen.close()
                return
            except Exception:
                pass
        hoja = pdf.new_page(width=612, height=792)
        hoja.insert_text((36, 36), titulo or "Anexo", fontsize=11, fontname="helv", color=_NAVY)
        if tipo.startswith("image/"):
            try:
                hoja.insert_image(fitz.Rect(36, 52, 576, 760), stream=data)
                return
            except Exception:
                pass
        try:
            texto = data.decode("utf-8", errors="replace")[:6000]
        except Exception:
            texto = "No se pudo mostrar este archivo."
        hoja.insert_textbox(fitz.Rect(36, 52, 576, 760), texto, fontsize=8, fontname="cour", color=_NAVY)

    if principal and principal[0]:
        anexar(principal[0], principal[1], "Documento original")
    for anexo in anexos or []:
        data = anexo.get("data")
        if data:
            anexar(data, anexo.get("mime") or "", anexo.get("nombre") or "Anexo")

    total = pdf.page_count
    for i, hoja in enumerate(pdf, 1):
        hoja.insert_text((470, 780), f"Página {i} de {total}", fontsize=8, fontname="helv", color=_TEAL)
    out = pdf.tobytes()
    pdf.close()
    return out
