"""Reglas de Cuentas y Facturas. No calcula impuestos ni toca Caja Menor."""
from __future__ import annotations

import unicodedata
from datetime import date, datetime, timedelta
from typing import Iterable, Optional

ESTADOS = ("radicado", "validado", "aprobado", "devuelto")
DIAS_ALERTA_PAGO = 3

ETIQUETA_ESTADO = {
    "radicado": "Radicado",
    "validado": "Validado",
    "aprobado": "Aprobado",
    "devuelto": "Devuelto",
}


def norm(txt: str) -> str:
    s = unicodedata.normalize("NFD", str(txt or ""))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return " ".join(s.lower().split())


def alerta_pago(fecha_limite, estado: str, hoy: date) -> Optional[str]:
    """Aviso visual. No bloquea. Un documento aprobado ya no alerta."""
    if (estado or "") == "aprobado" or not fecha_limite:
        return None
    if isinstance(fecha_limite, datetime):
        dia = fecha_limite.date()
    elif isinstance(fecha_limite, date):
        dia = fecha_limite
    else:
        try:
            dia = datetime.strptime(str(fecha_limite)[:10], "%Y-%m-%d").date()
        except ValueError:
            return None
    if dia < hoy:
        return "vencida"
    if dia <= hoy + timedelta(days=DIAS_ALERTA_PAGO):
        return "proxima"
    return None


def buscar_duplicado(filas: Iterable[dict], documento_norm: str, numero: str, *, excluir_id=None) -> Optional[dict]:
    """Mismo NIT y número dentro del contrato. No cruza contratos ni bloquea."""
    doc = norm(numero)
    nit = "".join(c for c in str(documento_norm or "") if c.isdigit())
    if not doc or not nit:
        return None
    for fila in filas or []:
        if excluir_id is not None and str(fila.get("id")) == str(excluir_id):
            continue
        otro_nit = "".join(c for c in str(fila.get("documento_norm") or "") if c.isdigit())
        if otro_nit != nit:
            continue
        if norm(fila.get("numero_documento")) != doc:
            continue
        return fila
    return None


def mensaje_duplicado(consecutivo) -> str:
    num = consecutivo if consecutivo not in (None, "") else "—"
    return f"Este NIT y número ya están en el radicado No. {num}. Puede continuar."


def _uid(valor) -> Optional[int]:
    try:
        if valor is None or valor == "":
            return None
        return int(valor)
    except (TypeError, ValueError):
        return None


def visible(
    doc: dict,
    *,
    uid,
    desarrollador: bool,
    cargo_admin: bool,
    puede_validar: bool,
    consulta: bool,
) -> bool:
    """Qué documentos puede ver cada persona. La vista pendiente es un recorte."""
    estado = doc.get("estado") or ""
    quien = _uid(uid)
    propio = quien is not None and _uid(doc.get("radicado_por")) == quien
    dest = {_uid(x) for x in (doc.get("destinatarios") or [])}
    dest.discard(None)
    enviado = quien is not None and quien in dest
    if desarrollador:
        if consulta:
            return True
        return estado in ("radicado", "validado", "devuelto")
    if consulta:
        if cargo_admin:
            return True
        if puede_validar and (
            estado == "radicado"
            or _uid(doc.get("validado_por")) == quien
            or _uid(doc.get("devuelto_por")) == quien
            or propio
        ):
            return True
        return propio
    if cargo_admin and estado == "validado" and enviado:
        return True
    if puede_validar and estado == "radicado":
        return True
    return propio and estado in ("radicado", "devuelto")


def puede_aprobar(doc: dict, *, uid, desarrollador: bool, cargo_admin: bool) -> bool:
    if (doc.get("estado") or "") != "validado":
        return False
    if desarrollador:
        return True
    if not cargo_admin:
        return False
    quien = _uid(uid)
    return quien is not None and quien in {_uid(x) for x in (doc.get("destinatarios") or [])}


def puede_devolver(doc: dict, *, uid, desarrollador: bool, cargo_admin: bool, puede_validar: bool) -> bool:
    estado = doc.get("estado") or ""
    if desarrollador and estado in ("radicado", "validado"):
        return True
    if estado == "radicado" and puede_validar:
        return True
    return puede_aprobar(doc, uid=uid, desarrollador=False, cargo_admin=cargo_admin)
