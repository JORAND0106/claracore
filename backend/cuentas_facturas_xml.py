"""Lectura de la factura electrónica (UBL). Los datos salen del archivo, sin red."""
from __future__ import annotations

import xml.etree.ElementTree as ET
from typing import Optional


def _local(tag: str) -> str:
    if not tag:
        return ""
    return tag.rsplit("}", 1)[-1]


def _texto(nodo, nombre: str) -> str:
    if nodo is None:
        return ""
    for hijo in nodo.iter():
        if _local(hijo.tag) == nombre and (hijo.text or "").strip():
            return hijo.text.strip()
    return ""


def _primero(nodo, nombre: str):
    if nodo is None:
        return None
    for hijo in nodo.iter():
        if _local(hijo.tag) == nombre:
            return hijo
    return None


def _monto(texto: str) -> Optional[int]:
    limpio = (texto or "").strip().replace(",", "")
    if not limpio:
        return None
    try:
        return int(round(float(limpio)))
    except ValueError:
        return None


def leer_factura_xml(data: bytes) -> dict:
    try:
        raiz = ET.fromstring(data)
    except ET.ParseError:
        return {"ok": False, "mensaje": "El XML no se pudo leer.", "sugerencias": {}}
    if _local(raiz.tag) not in ("Invoice", "CreditNote", "DebitNote"):
        return {"ok": False, "mensaje": "El XML no es una factura electrónica.", "sugerencias": {}}

    numero = _texto(raiz, "ID")
    fecha = _texto(raiz, "IssueDate")[:10]
    proveedor = _primero(raiz, "AccountingSupplierParty")
    razon = _texto(proveedor, "RegistrationName")
    nit = _texto(proveedor, "CompanyID")
    total = _primero(raiz, "LegalMonetaryTotal")
    bruto = _monto(_texto(total, "LineExtensionAmount"))
    payable = _monto(_texto(total, "PayableAmount"))
    iva = _monto(_texto(_primero(raiz, "TaxTotal"), "TaxAmount"))
    descripciones = []
    for linea in raiz.iter():
        if _local(linea.tag) != "InvoiceLine":
            continue
        item = _primero(linea, "Item")
        desc = _texto(item, "Description")
        if desc:
            descripciones.append(desc)
    limite = ""
    for medio in raiz.iter():
        if _local(medio.tag) == "PaymentMeans":
            limite = _texto(medio, "PaymentDueDate")[:10]
            if limite:
                break
    sugerencias = {}
    if numero:
        sugerencias["numero_documento"] = numero[:80]
    if fecha:
        sugerencias["fecha_documento"] = fecha
    if razon:
        sugerencias["tercero_razon_social"] = razon[:200]
    if nit:
        sugerencias["tercero_documento"] = nit[:40]
    if descripciones:
        sugerencias["descripcion"] = " · ".join(descripciones)[:500]
    if bruto is not None:
        sugerencias["valor_bruto"] = bruto
    if iva is not None:
        sugerencias["iva"] = iva
    if payable is not None:
        sugerencias["total_leido"] = payable
    if limite:
        sugerencias["fecha_limite_pago"] = limite
    return {
        "ok": bool(sugerencias),
        "origen": "xml",
        "mensaje": "Datos leídos del XML. Revise antes de guardar." if sugerencias else "El XML no trae datos útiles.",
        "sugerencias": sugerencias,
    }
