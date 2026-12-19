"""
OCR de recibos de caja menor vía Azure Document Intelligence.
Independiente del OCR de Contabilidad: no importa ese módulo.

Variables (las mismas de la plataforma, no un almacén de datos compartido):
  AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT
  AZURE_DOCUMENT_INTELLIGENCE_KEY
"""
from __future__ import annotations

import base64
import logging
import os
import re
from typing import Any, Optional

_log = logging.getLogger("claracore.caja_menor.ocr")

API_VERSION = "2024-11-30"
MODEL_ID = "prebuilt-invoice"
POLL_INTERVAL_SEC = 0.8
MAX_WAIT_SEC = 90.0


def ocr_configured() -> bool:
    return bool(_endpoint() and _key())


def _endpoint() -> str:
    return (os.getenv("AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT") or "").strip().rstrip("/")


def _key() -> str:
    return (os.getenv("AZURE_DOCUMENT_INTELLIGENCE_KEY") or "").strip()


def _compacto(texto: str) -> str:
    return re.sub(r"[\s\-–—·•|/]+", "", str(texto or "")).upper()


def _dehyphen_lineas(texto: str) -> str:
    limpio = str(texto or "").replace("\u00ad", "")
    return re.sub(r"-\s*[\r\n]+\s*", "", limpio)


def recuperar_razon_social(nombre: str, contenido: str = "") -> str:
    """Devuelve la razón social con las palabras de la factura, sin cortes de línea."""
    base = re.sub(r"\s+", " ", str(nombre or "")).strip()
    if not base:
        return ""
    clave = _compacto(base)
    texto = _dehyphen_lineas(contenido)
    for raw in texto.splitlines():
        tokens = raw.strip().split()
        acc = []
        for tok in tokens:
            acc.append(tok)
            junto = " ".join(acc)
            if _compacto(junto) == clave:
                return junto.strip()[:200]
            if len(_compacto(junto)) > len(clave):
                break
    return re.sub(r"\s+", " ", base).strip(" -·•")[:200]


def limpiar_item(texto: str) -> str:
    t = _dehyphen_lineas(texto)
    t = re.sub(r"[\s]*[·•|]+[\s]*", " ", t)
    t = re.sub(r"(?:^|\s)-\s+", " ", t)
    t = re.sub(r"\s+-\s*$", "", t)
    t = re.sub(r"\s+", " ", t).strip(" -·•|")
    return t


def limpiar_descripcion(partes) -> Optional[str]:
    limpios = []
    for parte in partes or []:
        item = limpiar_item(parte)
        if item:
            limpios.append(item)
    if not limpios:
        return None
    return "; ".join(limpios)[:500]


def _field(fields: dict, name: str) -> Any:
    f = fields.get(name) or {}
    if not isinstance(f, dict):
        return None
    if f.get("valueString") not in (None, ""):
        return str(f["valueString"]).strip()
    if f.get("valueDate"):
        return str(f["valueDate"]).strip()[:10]
    cur = f.get("valueCurrency")
    if isinstance(cur, dict) and cur.get("amount") is not None:
        return cur.get("amount")
    if f.get("valueNumber") is not None:
        return f.get("valueNumber")
    if f.get("content"):
        return str(f["content"]).strip()
    return None


def _parece_miles(texto: str) -> bool:
    limpio = re.sub(r"[^\d.,]", "", str(texto or ""))
    return bool(re.fullmatch(r"\d{1,3}(\.\d{3})+(,\d{1,2})?", limpio))


def _monto(valor):
    """Interpreta montos en formato colombiano: el punto separa miles y la coma, decimales."""
    if valor is None or valor == "":
        return None
    if isinstance(valor, (int, float)):
        n = float(valor)
        if n < 0:
            return None
        return int(n) if n == int(n) else round(n, 2)
    texto = str(valor).strip().replace("$", "").replace("COP", "").replace(" ", "")
    if not texto:
        return None
    if "," in texto:
        texto = texto.replace(".", "").replace(",", ".")
    elif _parece_miles(texto) or texto.count(".") > 1:
        texto = texto.replace(".", "")
    elif re.fullmatch(r"\d+\.\d{3}", texto):
        texto = texto.replace(".", "")
    texto = re.sub(r"[^\d.]", "", texto)
    if not texto:
        return None
    try:
        n = float(texto)
    except ValueError:
        return None
    if n < 0:
        return None
    return int(n) if n == int(n) else round(n, 2)


def _monto_campo(fields: dict, name: str):
    campo = fields.get(name) or {}
    if not isinstance(campo, dict):
        return _monto(campo)
    contenido = str(campo.get("content") or "")
    leido = _monto(contenido) if contenido else None
    if leido is not None and (_parece_miles(contenido) or "," in contenido):
        return leido
    cur = campo.get("valueCurrency")
    if isinstance(cur, dict) and cur.get("amount") is not None:
        numerico = _monto(cur.get("amount"))
        if leido is not None and numerico is not None and leido >= numerico * 100:
            return leido
        return numerico if numerico is not None else leido
    if campo.get("valueNumber") is not None:
        numerico = _monto(campo.get("valueNumber"))
        if leido is not None and numerico is not None and leido >= numerico * 100:
            return leido
        return numerico if numerico is not None else leido
    if campo.get("valueInteger") is not None:
        return _monto(campo.get("valueInteger"))
    if campo.get("valueString"):
        return _monto(campo.get("valueString"))
    return leido


def _buscar_etiqueta(texto: str, etiquetas: tuple) -> Optional[int]:
    if not texto:
        return None
    plano = texto.lower()
    for et in etiquetas:
        m = re.search(rf"{et}[^\d]{{0,40}}(\$?\s?[\d][\d.,]*)", plano, flags=re.I)
        if m:
            valor = _monto(m.group(1))
            if valor:
                return valor
    return None


_PAGO = (
    "nequi", "daviplata", "bancolombia", "davivienda", "bbva", "banco de bogota",
    "banco de bogotá", "davibank", "pse", "efectivo", "transferencia", "consignacion",
    "consignación", "tarjeta", "medio de pago", "forma de pago",
)


def _digitos(valor) -> str:
    return re.sub(r"\D", "", str(valor or ""))


def _mismo_documento(a, b) -> bool:
    na, nb = _digitos(a), _digitos(b)
    if len(na) < 5 or len(nb) < 5:
        return False
    if na == nb:
        return True
    corto, largo = (na, nb) if len(na) <= len(nb) else (nb, na)
    return len(corto) >= 8 and largo.startswith(corto)


def _es_pago(texto: str) -> bool:
    plano = re.sub(r"\s+", " ", str(texto or "")).strip().lower()
    if not plano:
        return True
    return any(plano == p or plano.startswith(p + " ") for p in _PAGO)


def _nits_en(texto: str) -> list:
    hallados = []
    for m in re.finditer(r"\b(?:NIT|C\.?C\.?|c[eé]dula)?[:\s]*(\d{1,3}(?:\.\d{3}){1,3}-?\d?|\d{6,12}-?\d?)\b", texto or "", flags=re.I):
        hallados.append(m.group(1))
    return hallados


def _razon_cerca(contenido: str, nit: str) -> str:
    digitos = _digitos(nit)
    if not digitos:
        return ""
    lineas = [ln.strip() for ln in str(contenido or "").splitlines() if ln.strip()]
    for i, linea in enumerate(lineas):
        if digitos[:8] not in _digitos(linea):
            continue
        for candidata in reversed(lineas[max(0, i - 3):i]):
            if _es_pago(candidata) or re.search(r"\d{5,}", candidata):
                continue
            if len(candidata) >= 4:
                return candidata[:200]
    return ""


def elegir_emisor(fields: dict, content: str, contratista_nit: str = "", contratista_nombre: str = "") -> tuple:
    """NIT y razón social de quien emite. Descarta al contratista y los medios de pago."""
    vendor_nit = _field(fields, "VendorTaxId")
    customer_nit = _field(fields, "CustomerTaxId")
    vendor_nombre = _field(fields, "VendorName") or _field(fields, "MerchantName") or ""
    customer_nombre = _field(fields, "CustomerName") or ""
    candidatos = []
    for nit in (vendor_nit, customer_nit, *_nits_en(content)):
        if nit and re.search(r"\d", str(nit)) and not any(_mismo_documento(nit, visto) for visto in candidatos):
            candidatos.append(str(nit))
    emisor = ""
    for nit in candidatos:
        if contratista_nit and _mismo_documento(nit, contratista_nit):
            continue
        emisor = nit
        break
    nombre = ""
    if emisor and vendor_nit and _mismo_documento(emisor, vendor_nit):
        nombre = vendor_nombre
    elif emisor and customer_nit and _mismo_documento(emisor, customer_nit):
        nombre = customer_nombre
    if not nombre:
        nombre = vendor_nombre if not (contratista_nombre and contratista_nombre.lower() in str(vendor_nombre).lower()) else customer_nombre
    nombre = recuperar_razon_social(nombre or "", content)
    if _es_pago(nombre) or (contratista_nombre and contratista_nombre.strip().lower() == str(nombre).strip().lower()):
        nombre = _razon_cerca(content, emisor)
    if _es_pago(nombre):
        nombre = ""
    if not emisor:
        nombre = "" if (contratista_nit or _es_pago(vendor_nombre)) else nombre
    return emisor, nombre


def numero_documento(fields: dict, content: str) -> str:
    directo = _field(fields, "InvoiceId") or _field(fields, "ReceiptNumber")
    if directo:
        return str(directo)[:80]
    patrones = (
        r"cuenta de cobro\s*(?:n[o°º.]|n[uú]mero)?\s*[:.#-]?\s*([A-Z0-9][A-Z0-9\-]{0,20})",
        r"factura(?:\s+electr[oó]nica)?(?:\s+de\s+venta)?\s*(?:n[o°º.]|n[uú]mero)?\s*[:.#-]?\s*([A-Z0-9][A-Z0-9\-]{1,20})",
        r"\b(?:no\.|n[°º]|n[uú]mero)\s*[:.#-]?\s*([A-Z]{0,6}-?\d{1,12})\b",
    )
    for patron in patrones:
        m = re.search(patron, content or "", flags=re.I)
        if m:
            return m.group(1)[:80]
    return ""


def sugerir_tipo(content: str, tipos) -> Optional[int]:
    plano = re.sub(r"\s+", " ", str(content or "")).lower()
    if not plano or not tipos:
        return None
    for tipo in tipos:
        nombre = str((tipo or {}).get("nombre") or "").strip().lower()
        if nombre and nombre in plano:
            return int(tipo["id"])
    if "cuenta de cobro" in plano:
        for tipo in tipos:
            if "cuenta de cobro" in str(tipo.get("nombre") or "").lower():
                return int(tipo["id"])
    if "factura" in plano:
        for tipo in tipos:
            if "factura" in str(tipo.get("nombre") or "").lower():
                return int(tipo["id"])
    return None


_UNIDADES = {
    "cero": 0, "un": 1, "uno": 1, "una": 1, "dos": 2, "tres": 3, "cuatro": 4, "cinco": 5,
    "seis": 6, "siete": 7, "ocho": 8, "nueve": 9, "diez": 10, "once": 11, "doce": 12,
    "trece": 13, "catorce": 14, "quince": 15, "dieciseis": 16, "diecisiete": 17,
    "dieciocho": 18, "diecinueve": 19, "veinte": 20, "veintiun": 21, "veintiuno": 21,
    "veintidos": 22, "veintitres": 23, "veinticuatro": 24, "veinticinco": 25,
    "veintiseis": 26, "veintisiete": 27, "veintiocho": 28, "veintinueve": 29,
    "treinta": 30, "cuarenta": 40, "cincuenta": 50, "sesenta": 60, "setenta": 70,
    "ochenta": 80, "noventa": 90, "cien": 100, "ciento": 100, "doscientos": 200,
    "doscientas": 200, "trescientos": 300, "trescientas": 300, "cuatrocientos": 400,
    "cuatrocientas": 400, "quinientos": 500, "quinientas": 500, "seiscientos": 600,
    "seiscientas": 600, "setecientos": 700, "setecientas": 700, "ochocientos": 800,
    "ochocientas": 800, "novecientos": 900, "novecientas": 900,
}


def _sin_tildes(texto: str) -> str:
    tabla = str.maketrans("áéíóúüñ", "aeiouun")
    return str(texto or "").lower().translate(tabla)


def monto_en_letras(texto: str):
    """Lee un valor escrito en letras, por ejemplo cuatrocientos cincuenta mil pesos."""
    plano = _sin_tildes(texto)
    m = re.search(r"([a-z\s]{8,80}?)\s+pesos", plano)
    if not m:
        return None
    palabras = [p for p in re.split(r"\s+", m.group(1).strip()) if p and p not in ("de", "con", "y", "son", "la", "suma")]
    if not palabras or not any(p in _UNIDADES or p in ("mil", "millon", "millones") for p in palabras):
        return None
    total = 0
    actual = 0
    visto = False
    for palabra in palabras:
        if palabra in _UNIDADES:
            actual += _UNIDADES[palabra]
            visto = True
        elif palabra == "mil":
            actual = (actual or 1) * 1000
            total += actual
            actual = 0
            visto = True
        elif palabra in ("millon", "millones"):
            actual = (actual or 1) * 1000000
            total += actual
            actual = 0
            visto = True
        else:
            if visto:
                break
    if not visto:
        return None
    return total + actual


def _montos_etiquetados(texto: str, etiquetas: tuple):
    plano = texto or ""
    for et in etiquetas:
        m = re.search(rf"{et}[^\d$]{{0,40}}((?:\$|COP)?\s*\d[\d.,]*)", plano, flags=re.I)
        if m:
            valor = _monto(m.group(1))
            if valor:
                return valor
    return None


def _corregir_miles(valor, content: str):
    if valor is None or not content:
        return valor
    try:
        base = float(valor)
    except (TypeError, ValueError):
        return valor
    if base <= 0:
        return valor
    esperado = base * 1000
    for m in re.finditer(r"\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?", content):
        leido = _monto(m.group(0))
        if leido is not None and abs(float(leido) - esperado) < 1:
            return leido
    return valor


def descripcion_desde_texto(content: str) -> str:
    m = re.search(
        r"(?:por concepto de|concepto|descripci[oó]n|detalle)\s*[:\-]?\s*([^\n]{4,180})",
        content or "",
        flags=re.I,
    )
    if not m:
        return ""
    texto = re.sub(r"\s+", " ", m.group(1)).strip(" .:-")
    if not texto or _monto(texto):
        return ""
    return texto[:1].upper() + texto[1:]


def fecha_desde_texto(content: str) -> str:
    m = re.search(r"\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b", content or "")
    if not m:
        return ""
    dia, mes, anio = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if anio < 100:
        anio += 2000
    if not (1 <= mes <= 12 and 1 <= dia <= 31):
        return ""
    return f"{anio:04d}-{mes:02d}-{dia:02d}"


def texto_pdf(data: bytes) -> str:
    if not data or not data.startswith(b"%PDF"):
        return ""
    try:
        import fitz
    except ImportError:
        return ""
    try:
        doc = fitz.open(stream=data, filetype="pdf")
        partes = [page.get_text() or "" for page in doc]
        doc.close()
        return "\n".join(partes).strip()
    except Exception:
        return ""


def mapear_analisis(analyze: dict, contratista_nit: str = "", contratista_nombre: str = "") -> dict:
    """Traduce el JSON de Document Intelligence a campos del gasto. No guarda nada."""
    docs = (analyze or {}).get("documents") or []
    fields = (docs[0].get("fields") if docs else None) or {}
    content = (analyze or {}).get("content") or ""

    nit, tercero = elegir_emisor(fields, content, contratista_nit, contratista_nombre)

    fecha = _field(fields, "InvoiceDate") or _field(fields, "TransactionDate")
    documento = numero_documento(fields, content)
    bruto = _monto_campo(fields, "SubTotal")
    iva = _monto_campo(fields, "TotalTax")
    total = _monto_campo(fields, "InvoiceTotal")
    if total is None:
        total = _monto_campo(fields, "AmountDue")
    if total is None:
        total = _monto_campo(fields, "Total")

    if iva is None:
        iva = _buscar_etiqueta(content, ("iva", "i\\.v\\.a"))
    retenciones = None
    for nombre in ("WithholdingTax", "TaxWithheld"):
        retenciones = _monto(_field(fields, nombre))
        if retenciones is not None:
            break
    if retenciones is None:
        retenciones = _buscar_etiqueta(content, ("retenci[oó]n", "retefuente", "reteica", "reteiva"))
    impoconsumo = _buscar_etiqueta(content, ("impoconsumo", "impuesto al consumo", "impoconsumo"))
    otros = _buscar_etiqueta(content, ("otros deducibles", "otras deducciones", "descuento"))

    items = []
    arr = fields.get("Items") or {}
    for item in (arr.get("valueArray") or []) if isinstance(arr, dict) else []:
        obj = (item or {}).get("valueObject") or {}
        desc = _field(obj, "Description") or _field(obj, "ProductCode")
        if desc:
            items.append(str(desc))
    descripcion = limpiar_descripcion(items)

    if bruto is None and total is not None:
        bruto = total - (iva or 0) - (impoconsumo or 0) + (retenciones or 0) + (otros or 0)
        if bruto < 0:
            bruto = total
    if bruto is None:
        bruto = _montos_etiquetados(content, ("valor bruto", "subtotal", "sub total", "valor a pagar", "valor"))
    if total is None:
        total = _montos_etiquetados(content, ("valor total", "total a pagar", "neto a pagar", "total", "valor"))
    if bruto is None and total is None:
        letras = monto_en_letras(content)
        if letras:
            bruto = letras
            total = letras
    bruto = _corregir_miles(bruto, content)
    total = _corregir_miles(total, content)
    iva = _corregir_miles(iva, content)
    retenciones = _corregir_miles(retenciones, content)
    impoconsumo = _corregir_miles(impoconsumo, content)
    otros = _corregir_miles(otros, content)
    if bruto is None and total is not None and not iva and not retenciones and not impoconsumo and not otros:
        bruto = total
    if total is None and bruto is not None and not iva and not retenciones and not impoconsumo and not otros:
        total = bruto
    if not descripcion:
        descripcion = descripcion_desde_texto(content) or None
    elif descripcion:
        descripcion = descripcion[:1].upper() + descripcion[1:]
    if not fecha:
        fecha = fecha_desde_texto(content) or None
    if not documento:
        documento = numero_documento({}, content)

    sugerencias = {}
    if fecha:
        sugerencias["fecha"] = str(fecha)[:10]
    if tercero:
        sugerencias["tercero_razon_social"] = str(tercero)[:200]
    if nit:
        sugerencias["tercero_documento"] = str(nit)[:40]
    if descripcion:
        sugerencias["descripcion"] = descripcion
    if documento:
        sugerencias["documento_no"] = str(documento)[:80]
    if bruto is not None:
        sugerencias["valor_bruto"] = bruto
    if iva is not None:
        sugerencias["iva"] = iva
    if retenciones is not None:
        sugerencias["retenciones"] = retenciones
    if impoconsumo is not None:
        sugerencias["impuesto_consumo"] = impoconsumo
    if otros is not None:
        sugerencias["otros_deducibles"] = otros
    if total is not None:
        sugerencias["total_leido"] = total

    return {
        "ok": bool(sugerencias),
        "configured": True,
        "mensaje": "Revise los datos antes de guardar." if sugerencias else "No se leyeron datos. Complételos.",
        "sugerencias": sugerencias,
        "campos_detectados": [k for k in sugerencias.keys() if k != "total_leido"],
        "texto": content,
    }


def url_analisis() -> str:
    return (
        f"{_endpoint()}/documentintelligence/documentModels/{MODEL_ID}:analyze"
        f"?api-version={API_VERSION}&locale=es-ES"
    )


def cuerpo_analisis(data: bytes) -> dict:
    return {"base64Source": base64.b64encode(data).decode("ascii")}


def analyze_recibo_bytes(data: bytes, content_type: str = "image/jpeg", contratista_nit: str = "", contratista_nombre: str = "") -> dict:
    if not data:
        return {"ok": False, "configured": ocr_configured(), "mensaje": "Falta la imagen.", "sugerencias": {}, "campos_detectados": []}
    if not ocr_configured():
        local = _lectura_o_texto({}, data, contratista_nit, contratista_nombre)
        if local.get("sugerencias"):
            local["configured"] = False
            return local
        return {
            "ok": False,
            "configured": False,
            "mensaje": "El lector no está disponible. Complete los datos.",
            "sugerencias": {},
            "campos_detectados": [],
        }
    try:
        import time

        import httpx
    except ImportError:
        return {
            "ok": False,
            "configured": False,
            "mensaje": "El lector no está disponible. Complete los datos.",
            "sugerencias": {},
            "campos_detectados": [],
        }

    _ = content_type
    url = url_analisis()
    headers = {
        "Ocp-Apim-Subscription-Key": _key(),
        "Content-Type": "application/json",
    }
    try:
        with httpx.Client(timeout=MAX_WAIT_SEC + 5) as client:
            res = client.post(url, json=cuerpo_analisis(data), headers=headers)
            if res.status_code not in (200, 202):
                _log.warning("ocr caja menor status %s", res.status_code)
                return _lectura_o_texto({}, data, contratista_nit, contratista_nombre)
            op = res.headers.get("operation-location") or res.headers.get("Operation-Location")
            if not op:
                body = res.json() if res.content else {}
                return _lectura_o_texto(body.get("analyzeResult") or body, data, contratista_nit, contratista_nombre)
            deadline = time.time() + MAX_WAIT_SEC
            while time.time() < deadline:
                time.sleep(POLL_INTERVAL_SEC)
                poll = client.get(op, headers={"Ocp-Apim-Subscription-Key": _key()})
                body = poll.json() if poll.content else {}
                status = (body.get("status") or "").lower()
                if status == "succeeded":
                    return _lectura_o_texto(body.get("analyzeResult") or {}, data, contratista_nit, contratista_nombre)
                if status in ("failed", "canceled"):
                    break
    except Exception as exc:
        _log.warning("ocr caja menor: %s", exc)
    return _lectura_o_texto({}, data, contratista_nit, contratista_nombre)


def _lectura_o_texto(analyze: dict, data: bytes, contratista_nit: str, contratista_nombre: str) -> dict:
    lectura = mapear_analisis(analyze or {}, contratista_nit, contratista_nombre)
    if lectura.get("sugerencias"):
        return lectura
    texto = texto_pdf(data)
    if not texto:
        lectura["mensaje"] = "No se pudo leer el documento"
        return lectura
    local = mapear_analisis({"content": texto, "documents": []}, contratista_nit, contratista_nombre)
    if local.get("sugerencias"):
        return local
    local["mensaje"] = "No se pudo leer el documento"
    return local
