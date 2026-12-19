"""
Cuentas y Facturas por contrato.

Usa la base única de terceros. No enlaza Subcontratistas, cortes,
órdenes de compra ni el módulo de Contabilidad.
"""
from __future__ import annotations

import io
import logging
import re
import threading
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

from caja_menor_calc import (
    dinero,
    documento_valido,
    es_cargo_administrador,
    hoy_colombia,
    normalizar_documento,
    parse_fecha,
    valor_neto,
)
from caja_menor_permissions import es_desarrollador_usuario
from contrato_numero_letras import valor_pesos_en_letras
from cuentas_facturas_calc import (
    ETIQUETA_ESTADO,
    alerta_pago,
    buscar_duplicado,
    mensaje_duplicado,
    norm,
    puede_aprobar,
    puede_devolver,
    visible,
)
from cuentas_facturas_export import build_autorizacion, build_excel
from cuentas_facturas_permissions import (
    acceso_cuentas_facturas,
    es_cargo_administrador_usuario,
    require_permiso_cuentas_facturas,
    tiene_permiso_cuentas_facturas,
)
from cuentas_facturas_xml import leer_factura_xml

_log = logging.getLogger("claracore.cuentas_facturas")
_MIMES = {
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "text/xml",
    "application/xml",
}
_MIMES_SOPORTE = {"application/pdf", "image/jpeg", "image/png"}
_MAX = 12_000_000
_LADO_IMAGEN = 2200
_CALIDAD_IMAGEN = 84


def _rows(res) -> list:
    data = getattr(res, "data", None) if res is not None else None
    return list(data or [])


def _first(res):
    filas = _rows(res)
    return filas[0] if filas else None


def _uid(user) -> int:
    try:
        return int((user or {}).get("sub") or (user or {}).get("id"))
    except (TypeError, ValueError) as exc:
        raise ValueError("Sesión no válida.") from exc


def _ahora() -> str:
    return datetime.now(timezone.utc).isoformat()


def _nombre_usuario(user) -> str:
    return str((user or {}).get("nombre") or "").strip() or "Sin nombre"


def _contrato(sb, contrato_id: int) -> dict:
    row = _first(
        sb.table("contratos")
        .select("id, numero, contratista, nit, logo_contratista")
        .eq("id", int(contrato_id))
        .limit(1)
        .execute()
    )
    if not row:
        raise ValueError("Contrato no encontrado.")
    return {
        "id": int(row["id"]),
        "numero": str(row.get("numero") or "").strip(),
        "contratista": str(row.get("contratista") or "").strip(),
        "nit": str(row.get("nit") or "").strip(),
        "logo_contratista": row.get("logo_contratista") or "",
    }


def _usuarios(sb, contrato_id: int) -> list:
    direct = _rows(
        sb.table("usuarios")
        .select("id, nombre, email, rol_id, cargo_id, contrato_id")
        .eq("contrato_id", int(contrato_id))
        .execute()
    )
    ids = {int(r["id"]) for r in direct if r.get("id") is not None}
    try:
        links = _rows(
            sb.table("usuario_contratos").select("usuario_id").eq("contrato_id", int(contrato_id)).execute()
        )
    except Exception:
        links = []
    faltan = [int(x["usuario_id"]) for x in links if x.get("usuario_id") is not None and int(x["usuario_id"]) not in ids]
    extra = []
    if faltan:
        extra = _rows(
            sb.table("usuarios").select("id, nombre, email, rol_id, cargo_id, contrato_id").in_("id", faltan).execute()
        )
    personas = direct + extra
    cargo_ids = sorted({int(p["cargo_id"]) for p in personas if p.get("cargo_id") is not None})
    cargos = {}
    if cargo_ids:
        for c in _rows(sb.table("cargos").select("id, nombre").in_("id", cargo_ids).execute()):
            cargos[int(c["id"])] = c.get("nombre") or ""
    out = []
    vistos = set()
    for p in personas:
        if p.get("id") is None or int(p["id"]) in vistos:
            continue
        vistos.add(int(p["id"]))
        out.append({
            "id": int(p["id"]),
            "nombre": str(p.get("nombre") or "").strip() or "Sin nombre",
            "email": str(p.get("email") or "").strip(),
            "cargo": cargos.get(int(p["cargo_id"])) if p.get("cargo_id") is not None else "",
        })
    out.sort(key=lambda x: x["nombre"].lower())
    return out


def _cargo_en_bd(sb, user) -> str:
    try:
        uid = _uid(user)
    except ValueError:
        return ""
    persona = _first(sb.table("usuarios").select("cargo_id").eq("id", uid).limit(1).execute())
    if not persona or persona.get("cargo_id") is None:
        return ""
    cargo = _first(sb.table("cargos").select("nombre").eq("id", int(persona["cargo_id"])).limit(1).execute())
    return str((cargo or {}).get("nombre") or "")


def _es_admin(sb, user) -> bool:
    if es_desarrollador_usuario(user):
        return False
    if es_cargo_administrador_usuario(user):
        return True
    return es_cargo_administrador(_cargo_en_bd(sb, user))


def _ctx(sb, user, contrato_id: int) -> dict:
    return {
        "desarrollador": es_desarrollador_usuario(user),
        "cargo_admin": _es_admin(sb, user),
        "puede_validar": tiene_permiso_cuentas_facturas(user, "validar", contrato_id),
        "uid": None if es_desarrollador_usuario(user) and not (user or {}).get("sub") else _uid_o_none(user),
    }


def _uid_o_none(user):
    try:
        return _uid(user)
    except ValueError:
        return None


def _radicados(sb, contrato_id: int) -> list:
    return _rows(sb.table("cuentas_facturas_radicado").select("*").eq("contrato_id", int(contrato_id)).execute())


def _destinos(sb, contrato_id: int) -> dict:
    filas = _rows(
        sb.table("cuentas_facturas_destinatario").select("*").eq("contrato_id", int(contrato_id)).execute()
    )
    out = {}
    for fila in filas:
        out.setdefault(int(fila["radicado_id"]), []).append(int(fila["usuario_id"]))
    return out


def _anexos(sb, contrato_id: int, radicado_id: int) -> list:
    return _rows(
        sb.table("cuentas_facturas_anexo")
        .select("*")
        .eq("contrato_id", int(contrato_id))
        .eq("radicado_id", int(radicado_id))
        .execute()
    )


def _soportes(sb, contrato_id: int, radicado_id: int) -> list:
    filas = _rows(
        sb.table("cuentas_facturas_soporte")
        .select("*")
        .eq("contrato_id", int(contrato_id))
        .eq("radicado_id", int(radicado_id))
        .execute()
    )
    filas.sort(key=lambda f: str(f.get("cargado_en") or ""))
    return filas


def _soportes_publicos(filas: list) -> list:
    out = []
    for fila in filas or []:
        limpio = dict(fila)
        limpio.pop("blob", None)
        out.append(limpio)
    return out


def _publico(doc: dict, destinos: list, hoy, duplicado: bool) -> dict:
    out = dict(doc)
    out.pop("archivo_blob", None)
    out.pop("autorizacion_blob", None)
    out["destinatarios"] = list(destinos or [])
    out["estado_etiqueta"] = ETIQUETA_ESTADO.get(doc.get("estado"), doc.get("estado"))
    out["alerta_pago"] = alerta_pago(doc.get("fecha_limite_pago"), doc.get("estado"), hoy)
    out["alerta_duplicado"] = duplicado
    anexos = []
    for anexo in out.get("anexos") or []:
        limpio = dict(anexo)
        limpio.pop("blob", None)
        anexos.append(limpio)
    out["anexos"] = anexos
    return out


def _visible_row(doc, destinos, user_ctx, consulta: bool) -> bool:
    return visible(
        {**doc, "destinatarios": destinos},
        uid=user_ctx["uid"],
        desarrollador=user_ctx["desarrollador"],
        cargo_admin=user_ctx["cargo_admin"],
        puede_validar=user_ctx["puede_validar"],
        consulta=consulta,
    )


def _exigir_visible(sb, user, contrato_id, doc, consulta=True) -> dict:
    ctx = _ctx(sb, user, contrato_id)
    dest = _destinos(sb, contrato_id).get(int(doc["id"]), [])
    if not _visible_row(doc, dest, ctx, consulta):
        raise ValueError("Documento no encontrado.")
    return ctx


def listar(sb, user, contrato_id: int, filtros: Optional[dict] = None) -> dict:
    require_permiso_cuentas_facturas(user, "ver", contrato_id)
    filtros = filtros or {}
    consulta = bool(filtros.get("consulta"))
    contrato = _contrato(sb, contrato_id)
    ctx = _ctx(sb, user, contrato_id)
    hoy = hoy_colombia()
    destinos = _destinos(sb, contrato_id)
    filas = _radicados(sb, contrato_id)
    universo = [f for f in filas if _visible_row(f, destinos.get(int(f["id"]), []), ctx, True)]
    tarjetas = []
    for estado in ("radicado", "validado", "aprobado", "devuelto"):
        grupo = [f for f in universo if f.get("estado") == estado]
        tarjetas.append({
            "estado": estado,
            "etiqueta": ETIQUETA_ESTADO[estado],
            "cantidad": len(grupo),
            "valor": sum(dinero(f.get("valor_neto")) for f in grupo),
        })
    vistos = universo if consulta else [
        f for f in filas if _visible_row(f, destinos.get(int(f["id"]), []), ctx, False)
    ]
    vistos = _filtrar(vistos, filtros)
    vistos.sort(key=lambda f: int(f.get("consecutivo") or 0), reverse=True)
    salida = []
    for fila in vistos:
        dup = buscar_duplicado(filas, fila.get("documento_norm"), fila.get("numero_documento"), excluir_id=fila.get("id"))
        salida.append(_publico(fila, destinos.get(int(fila["id"]), []), hoy, bool(dup)))
    return {
        "contrato": {k: contrato[k] for k in ("id", "numero", "contratista", "nit")},
        "radicados": salida,
        "tarjetas": tarjetas,
        "acceso": _acceso(sb, user, contrato_id),
    }


def _filtrar(filas: list, filtros: dict) -> list:
    estado = (filtros.get("estado") or "").strip()
    tipo = filtros.get("tipo_id")
    tercero = norm(filtros.get("tercero") or "")
    nit = "".join(c for c in str(filtros.get("nit") or "") if c.isdigit())
    numero = norm(filtros.get("numero") or "")
    radicado = str(filtros.get("radicado") or "").strip()
    desde = str(filtros.get("desde") or "")[:10]
    hasta = str(filtros.get("hasta") or "")[:10]
    out = []
    for fila in filas:
        if estado and fila.get("estado") != estado:
            continue
        if tipo not in (None, "") and str(fila.get("tipo_id")) != str(tipo):
            continue
        if tercero and tercero not in norm(fila.get("razon_social")):
            continue
        if nit and nit not in str(fila.get("documento_norm") or ""):
            continue
        if numero and numero not in norm(fila.get("numero_documento")):
            continue
        if radicado and str(fila.get("consecutivo")) != radicado:
            continue
        dia = str(fila.get("fecha_radicacion") or "")[:10]
        if desde and dia and dia < desde:
            continue
        if hasta and dia and dia > hasta:
            continue
        out.append(fila)
    return out


def _acceso(sb, user, contrato_id: int) -> dict:
    flags = acceso_cuentas_facturas(user, contrato_id)
    flags["cargo_administrador"] = flags["cargo_administrador"] or _es_admin(sb, user)
    return flags


def obtener(sb, user, contrato_id: int, radicado_id: int) -> dict:
    require_permiso_cuentas_facturas(user, "ver", contrato_id)
    doc = _doc(sb, contrato_id, radicado_id)
    _exigir_visible(sb, user, contrato_id, doc, True)
    doc["anexos"] = _anexos(sb, contrato_id, radicado_id)
    doc["soportes"] = _soportes(sb, contrato_id, radicado_id)
    doc["historial"] = _rows(
        sb.table("cuentas_facturas_historial")
        .select("*")
        .eq("contrato_id", int(contrato_id))
        .eq("radicado_id", int(radicado_id))
        .execute()
    )
    dest = _destinos(sb, contrato_id).get(int(radicado_id), [])
    dup = buscar_duplicado(_radicados(sb, contrato_id), doc.get("documento_norm"), doc.get("numero_documento"), excluir_id=doc.get("id"))
    publico = _publico(doc, dest, hoy_colombia(), bool(dup))
    publico["historial"] = doc["historial"]
    publico["soportes"] = _soportes_publicos(doc.get("soportes") or [])
    ctx = _ctx(sb, user, contrato_id)
    publico["puede_validar"] = ctx["puede_validar"] and doc.get("estado") == "radicado"
    publico["puede_editar"] = _puede_editar_doc(user, contrato_id, doc)
    publico["puede_eliminar"] = _puede_eliminar_doc(user, contrato_id, doc)
    publico["puede_aprobar"] = puede_aprobar(
        {**doc, "destinatarios": dest}, uid=ctx["uid"], desarrollador=ctx["desarrollador"], cargo_admin=ctx["cargo_admin"],
    )
    publico["puede_devolver"] = puede_devolver(
        {**doc, "destinatarios": dest},
        uid=ctx["uid"],
        desarrollador=ctx["desarrollador"],
        cargo_admin=ctx["cargo_admin"],
        puede_validar=ctx["puede_validar"],
    )
    return {"documento": publico, "acceso": _acceso(sb, user, contrato_id)}


def _doc(sb, contrato_id: int, radicado_id: int) -> dict:
    row = _first(
        sb.table("cuentas_facturas_radicado")
        .select("*")
        .eq("id", int(radicado_id))
        .eq("contrato_id", int(contrato_id))
        .limit(1)
        .execute()
    )
    if not row:
        raise ValueError("Documento no encontrado.")
    return row


def administradores(sb, user, contrato_id: int) -> list:
    require_permiso_cuentas_facturas(user, "validar", contrato_id)
    return [p for p in _usuarios(sb, contrato_id) if es_cargo_administrador(p.get("cargo"))]


def listar_tipos(sb, user, contrato_id: int) -> list:
    require_permiso_cuentas_facturas(user, "ver", contrato_id)
    tipos = _rows(sb.table("cuentas_facturas_tipo").select("*").eq("contrato_id", int(contrato_id)).execute())
    anexos = _rows(sb.table("cuentas_facturas_tipo_anexo").select("*").eq("contrato_id", int(contrato_id)).execute())
    out = []
    for tipo in tipos:
        items = [a for a in anexos if int(a.get("tipo_id") or 0) == int(tipo["id"])]
        items.sort(key=lambda a: int(a.get("orden") or 0))
        out.append({**tipo, "anexos": items})
    out.sort(key=lambda t: norm(t.get("nombre")))
    return out


def guardar_tipo(sb, user, contrato_id: int, datos: dict, tipo_id: Optional[int] = None) -> dict:
    accion = "editar" if tipo_id else "crear"
    require_permiso_cuentas_facturas(user, accion if accion == "crear" else "editar", contrato_id)
    nombre = str((datos or {}).get("nombre") or "").strip()
    if not nombre:
        raise ValueError("Indique el nombre del tipo.")
    existentes = _rows(sb.table("cuentas_facturas_tipo").select("*").eq("contrato_id", int(contrato_id)).execute())
    for otro in existentes:
        if norm(otro.get("nombre")) == norm(nombre) and (tipo_id is None or int(otro["id"]) != int(tipo_id)):
            raise ValueError("Ya existe un tipo con ese nombre.")
    anexos = _anexos_tipo(datos.get("anexos") or [])
    antes = None
    if tipo_id is None:
        if not tiene_permiso_cuentas_facturas(user, "crear", contrato_id):
            require_permiso_cuentas_facturas(user, "crear", contrato_id)
        creado = _first(sb.table("cuentas_facturas_tipo").insert({
            "contrato_id": int(contrato_id),
            "nombre": nombre[:80],
            "activo": True,
            "created_at": _ahora(),
            "created_by": _uid(user),
        }).execute())
        tipo_id = int(creado["id"])
        _log_cambio(user, _contrato(sb, contrato_id), "CREAR", "cuentas_facturas_tipo", tipo_id, f"Tipo {nombre}", {}, {"nombre": nombre})
    else:
        require_permiso_cuentas_facturas(user, "editar", contrato_id)
        antes = _first(
            sb.table("cuentas_facturas_tipo").select("*").eq("id", int(tipo_id)).eq("contrato_id", int(contrato_id)).limit(1).execute()
        )
        if not antes:
            raise ValueError("Tipo no encontrado.")
        sb.table("cuentas_facturas_tipo").update({
            "nombre": nombre[:80],
            "updated_at": _ahora(),
            "updated_by": _uid(user),
        }).eq("id", int(tipo_id)).eq("contrato_id", int(contrato_id)).execute()
        sb.table("cuentas_facturas_tipo_anexo").delete().eq("tipo_id", int(tipo_id)).eq("contrato_id", int(contrato_id)).execute()
        _log_cambio(
            user, _contrato(sb, contrato_id), "EDITAR", "cuentas_facturas_tipo", int(tipo_id),
            f"Tipo {nombre}", {"nombre": antes.get("nombre")}, {"nombre": nombre},
        )
    for i, anexo in enumerate(anexos):
        sb.table("cuentas_facturas_tipo_anexo").insert({
            "contrato_id": int(contrato_id),
            "tipo_id": int(tipo_id),
            "nombre": anexo["nombre"],
            "obligatorio": anexo["obligatorio"],
            "vigencia_dias": anexo["vigencia_dias"],
            "orden": i,
        }).execute()
    return {"ok": True, "id": int(tipo_id)}


def _anexos_tipo(filas) -> list:
    out = []
    vistos = set()
    for fila in filas or []:
        nombre = str((fila or {}).get("nombre") or "").strip()
        if not nombre or norm(nombre) in vistos:
            continue
        vistos.add(norm(nombre))
        dias = fila.get("vigencia_dias")
        if dias in ("", None):
            dias = None
        else:
            try:
                dias = int(dias)
            except (TypeError, ValueError) as exc:
                raise ValueError("La vigencia debe ser un número de días.") from exc
            if dias <= 0:
                raise ValueError("La vigencia debe ser mayor que cero.")
        out.append({
            "nombre": nombre[:80],
            "obligatorio": bool(fila.get("obligatorio", True)),
            "vigencia_dias": dias,
        })
    return out


def eliminar_tipo(sb, user, contrato_id: int, tipo_id: int) -> dict:
    require_permiso_cuentas_facturas(user, "eliminar", contrato_id)
    tipo = _first(
        sb.table("cuentas_facturas_tipo").select("*").eq("id", int(tipo_id)).eq("contrato_id", int(contrato_id)).limit(1).execute()
    )
    if not tipo:
        raise ValueError("Tipo no encontrado.")
    usados = [r for r in _radicados(sb, contrato_id) if str(r.get("tipo_id")) == str(tipo_id)]
    if usados:
        sb.table("cuentas_facturas_tipo").update({"activo": False, "updated_at": _ahora()}).eq("id", int(tipo_id)).execute()
    else:
        sb.table("cuentas_facturas_tipo_anexo").delete().eq("tipo_id", int(tipo_id)).execute()
        sb.table("cuentas_facturas_tipo").delete().eq("id", int(tipo_id)).eq("contrato_id", int(contrato_id)).execute()
    _log_cambio(user, _contrato(sb, contrato_id), "ELIMINAR", "cuentas_facturas_tipo", int(tipo_id), f"Tipo {tipo.get('nombre')}", {"nombre": tipo.get("nombre")}, {})
    return {"ok": True}


def sugerir_terceros(sb, user, contrato_id: int, consulta: str) -> list:
    require_permiso_cuentas_facturas(user, "ver", contrato_id)
    from caja_menor_service import sugerir_terceros as sugerir

    return sugerir(sb, consulta)


def ficha(sb, user, contrato_id: int, documento: str, tipo_id: int) -> dict:
    require_permiso_cuentas_facturas(user, "ver", contrato_id)
    tipo = _tipo(sb, contrato_id, tipo_id)
    items = _checklist(sb, contrato_id, tipo_id)
    norm_doc = normalizar_documento(documento)
    guardados = []
    if documento_valido(norm_doc):
        guardados = _rows(
            sb.table("cuentas_facturas_ficha")
            .select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("documento_norm", norm_doc)
            .execute()
        )
    hoy = hoy_colombia()
    por_nombre = {norm(g.get("nombre")): g for g in guardados}
    salida = []
    for item in items:
        previo = por_nombre.get(norm(item.get("nombre")))
        estado = "pendiente"
        vence = None
        if previo and previo.get("blob"):
            vence = _vence(previo.get("cargado_en"), item.get("vigencia_dias"))
            estado = "vencido" if vence and parse_fecha(vence) < hoy else "cargado"
            if estado == "vencido":
                previo = dict(previo)
        salida.append({
            "tipo_anexo_id": int(item["id"]),
            "nombre": item.get("nombre"),
            "obligatorio": bool(item.get("obligatorio")),
            "vigencia_dias": item.get("vigencia_dias"),
            "estado": estado if previo else "pendiente",
            "archivo_nombre": (previo or {}).get("archivo_nombre") if estado == "cargado" else "",
            "vence_en": vence if estado == "cargado" else None,
        })
    tercero = None
    if documento_valido(norm_doc):
        tercero = _first(sb.table("caja_menor_tercero").select("documento_display, razon_social").eq("documento_norm", norm_doc).limit(1).execute())
    return {"tipo": tipo, "anexos": salida, "tercero": tercero}


def _tipo(sb, contrato_id, tipo_id) -> dict:
    row = _first(
        sb.table("cuentas_facturas_tipo").select("*").eq("id", int(tipo_id)).eq("contrato_id", int(contrato_id)).limit(1).execute()
    )
    if not row or row.get("activo") is False:
        raise ValueError("Elija un tipo de documento.")
    return row


def _checklist(sb, contrato_id, tipo_id) -> list:
    filas = _rows(
        sb.table("cuentas_facturas_tipo_anexo").select("*").eq("contrato_id", int(contrato_id)).eq("tipo_id", int(tipo_id)).execute()
    )
    filas.sort(key=lambda a: int(a.get("orden") or 0))
    return filas


def _vence(cargado_en, vigencia_dias):
    if not vigencia_dias:
        return None
    try:
        base = datetime.fromisoformat(str(cargado_en).replace("Z", "+00:00"))
    except ValueError:
        base = datetime.now(timezone.utc)
    return (base.date() + timedelta(days=int(vigencia_dias))).isoformat()


def leer_soporte(data: bytes, mime: str, nombre: str, *, contratista_nit: str = "", contratista_nombre: str = "", tipos=None, contenido_tipos: str = "") -> dict:
    if not data:
        raise ValueError("Falta el archivo.")
    mime = _mime(mime, nombre)
    from caja_menor_ocr import _mismo_documento, sugerir_tipo

    if _es_xml(mime, nombre):
        lectura = leer_factura_xml(data)
    else:
        from caja_menor_ocr import analyze_recibo_bytes

        lectura = analyze_recibo_bytes(
            data,
            mime if mime.startswith("image/") or mime == "application/pdf" else "application/pdf",
            contratista_nit,
            contratista_nombre,
        )
        lectura["origen"] = "ocr"
    sug = dict(lectura.get("sugerencias") or {})
    if sug.get("documento_no") and not sug.get("numero_documento"):
        sug["numero_documento"] = sug["documento_no"]
    if sug.get("fecha") and not sug.get("fecha_documento"):
        sug["fecha_documento"] = sug["fecha"]
    if contratista_nit and _mismo_documento(sug.get("tercero_documento"), contratista_nit):
        sug.pop("tercero_documento", None)
        sug.pop("tercero_razon_social", None)
    texto = contenido_tipos or str(lectura.get("texto") or "")
    if not texto and _es_xml(mime, nombre):
        texto = data.decode("utf-8", errors="ignore")
    tipo_id = sugerir_tipo(texto or nombre, tipos or [])
    if tipo_id:
        sug["tipo_id"] = tipo_id
    lectura["sugerencias"] = sug
    return lectura


def _es_xml(mime: str, nombre: str) -> bool:
    return "xml" in (mime or "") or str(nombre or "").lower().endswith(".xml")


def _mime(mime: str, nombre: str) -> str:
    limpio = (mime or "").split(";")[0].strip().lower()
    if limpio in _MIMES:
        return limpio
    bajo = str(nombre or "").lower()
    if bajo.endswith(".pdf"):
        return "application/pdf"
    if bajo.endswith(".xml"):
        return "application/xml"
    if bajo.endswith(".png"):
        return "image/png"
    if bajo.endswith(".webp"):
        return "image/webp"
    if bajo.endswith(".gif"):
        return "image/gif"
    return "image/jpeg"


def _leer_binario(archivo) -> tuple:
    if not archivo:
        raise ValueError("Falta el archivo principal.")
    data, mime, nombre = archivo
    if not data:
        raise ValueError("Falta el archivo principal.")
    if len(data) > _MAX:
        raise ValueError("El archivo supera el tamaño permitido.")
    mime = _mime(mime, nombre)
    if mime not in _MIMES and not _es_xml(mime, nombre):
        raise ValueError("El archivo debe ser PDF, imagen o XML.")
    return data, mime, nombre or "documento"


def optimizar_imagen(data: bytes, mime: str, nombre: str) -> tuple:
    """Reduce fotos grandes. PDF y XML se dejan iguales."""
    mime = _mime(mime, nombre)
    if not str(mime).startswith("image/") or not data:
        return data, mime, nombre or "documento"
    try:
        from PIL import Image
    except ImportError:
        return data, mime, nombre or "documento"
    try:
        imagen = Image.open(io.BytesIO(data))
        imagen.load()
    except Exception:
        return data, mime, nombre or "documento"
    ancho, alto = imagen.size
    if max(ancho, alto) <= _LADO_IMAGEN and len(data) <= 900_000 and mime in ("image/jpeg", "image/png"):
        return data, mime, nombre or "documento"
    if imagen.mode not in ("RGB", "L"):
        fondo = Image.new("RGB", imagen.size, (255, 255, 255))
        if imagen.mode == "RGBA":
            fondo.paste(imagen, mask=imagen.split()[-1])
        else:
            fondo.paste(imagen.convert("RGBA"), mask=imagen.convert("RGBA").split()[-1])
        imagen = fondo
    elif imagen.mode != "RGB":
        imagen = imagen.convert("RGB")
    imagen.thumbnail((_LADO_IMAGEN, _LADO_IMAGEN))
    salida = io.BytesIO()
    imagen.save(salida, format="JPEG", quality=_CALIDAD_IMAGEN, optimize=True)
    reducido = salida.getvalue()
    if len(reducido) >= len(data) and max(ancho, alto) <= _LADO_IMAGEN:
        return data, mime, nombre or "documento"
    base = re.sub(r"\.[^.]+$", "", str(nombre or "imagen")) or "imagen"
    return reducido, "image/jpeg", f"{base}.jpg"


def _en_fondo(fn) -> None:
    threading.Thread(target=fn, daemon=True).start()


def _exigir_temporal(blob: str, contrato_id: int, user) -> str:
    ruta = str(blob or "").strip().lstrip("/")
    prefijo = f"cuentas-facturas/{int(contrato_id)}/staging/{_uid(user)}/"
    if not ruta.startswith(prefijo) or ".." in ruta or ruta.count("/") < 4:
        raise ValueError("El archivo no está disponible. Vuelva a cargarlo.")
    return ruta


def _es_ref(archivo) -> bool:
    return isinstance(archivo, dict) and bool(archivo.get("blob"))


class AzureStorage:
    def save(self, contrato_id, radicado_id, kind, data, mime, nombre) -> str:
        from azure_blob_storage import upload_blob_private

        ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        safe = re.sub(r"[^\w.\-]", "_", (nombre or "archivo").strip())[:80] or "archivo"
        path = f"cuentas-facturas/{int(contrato_id)}/{int(radicado_id)}/{kind}/{ts}_{safe}"
        upload_blob_private(
            path, data, content_type=mime or "application/octet-stream",
            contrato_id=int(contrato_id), overwrite=True, skip_pdf_prepare=True,
        )
        return path

    def save_staging(self, contrato_id, user_id, data, mime, nombre) -> str:
        from azure_blob_storage import upload_blob_private

        safe = re.sub(r"[^\w.\-]", "_", (nombre or "archivo").strip())[:80] or "archivo"
        path = f"cuentas-facturas/{int(contrato_id)}/staging/{int(user_id)}/{uuid.uuid4().hex}_{safe}"
        upload_blob_private(
            path, data, content_type=mime or "application/octet-stream",
            contrato_id=int(contrato_id), overwrite=True, skip_pdf_prepare=True,
        )
        return path

    def exists(self, path: str) -> bool:
        from azure_blob_storage import blob_exists_private

        return blob_exists_private(path)

    def read(self, path: str) -> bytes:
        from azure_blob_storage import download_blob_bytes_private

        return download_blob_bytes_private(path)


def _storage(storage):
    return storage or AzureStorage()


def _upsert_tercero(sb, user, documento: str, razon: str) -> tuple:
    nit = normalizar_documento(documento)
    if not documento_valido(nit):
        raise ValueError("Indique el NIT o la cédula.")
    razon = str(razon or "").strip()
    if not razon:
        raise ValueError("Indique la razón social.")
    display = str(documento or "").strip()[:40]
    previo = _first(sb.table("caja_menor_tercero").select("*").eq("documento_norm", nit).limit(1).execute())
    if previo:
        if str(previo.get("razon_social") or "").strip() != razon or previo.get("documento_display") != display:
            sb.table("caja_menor_tercero").update({
                "razon_social": razon[:200],
                "documento_display": display,
                "updated_at": _ahora(),
                "updated_by": _uid(user),
            }).eq("id", int(previo["id"])).execute()
        return int(previo["id"]), nit, display, razon[:200]
    creado = _first(sb.table("caja_menor_tercero").insert({
        "documento_norm": nit,
        "documento_display": display,
        "razon_social": razon[:200],
        "created_at": _ahora(),
        "created_by": _uid(user),
    }).execute())
    return int(creado["id"]), nit, display, razon[:200]


def subir_temporal(sb, user, contrato_id, archivo, *, storage=None, soporte=False) -> dict:
    if not (
        tiene_permiso_cuentas_facturas(user, "crear", contrato_id)
        or tiene_permiso_cuentas_facturas(user, "editar", contrato_id)
    ):
        require_permiso_cuentas_facturas(user, "crear", contrato_id)
    if soporte:
        data, mime, nombre = _leer_soporte_extra(archivo)
    else:
        data, mime, nombre = _leer_binario(archivo)
    data, mime, nombre = optimizar_imagen(data, mime, nombre)
    store = _storage(storage)
    if not hasattr(store, "save_staging"):
        raise ValueError("No se pudo guardar el archivo.")
    blob = store.save_staging(contrato_id, _uid(user), data, mime, nombre)
    return {"blob": blob, "mime": mime, "nombre": nombre, "tamano": len(data)}


def crear(sb, user, contrato_id, campos, archivo, anexos_archivo: dict, *, storage=None, soportes=None) -> dict:
    require_permiso_cuentas_facturas(user, "crear", contrato_id)
    return _guardar(
        sb, user, contrato_id, None, campos, archivo, anexos_archivo or {},
        storage=storage, soportes=soportes or [],
    )


def crear_lote(sb, user, contrato_id, filas, *, storage=None) -> dict:
    require_permiso_cuentas_facturas(user, "crear", contrato_id)
    salida = []
    for fila in filas or []:
        clave = (fila or {}).get("clave")
        try:
            det = _guardar(
                sb, user, contrato_id, None,
                (fila or {}).get("campos") or fila or {},
                (fila or {}).get("archivo"),
                (fila or {}).get("anexos") or {},
                storage=storage,
                soportes=(fila or {}).get("soportes") or [],
            )
            salida.append({"ok": True, "clave": clave, "documento": det.get("documento")})
        except ValueError as exc:
            salida.append({"ok": False, "clave": clave, "error": str(exc)})
    return {"filas": salida}


def actualizar(sb, user, contrato_id, radicado_id, campos, archivo, anexos_archivo: dict, *, storage=None, soportes=None) -> dict:
    if not (
        tiene_permiso_cuentas_facturas(user, "editar", contrato_id)
        or tiene_permiso_cuentas_facturas(user, "crear", contrato_id)
    ):
        require_permiso_cuentas_facturas(user, "editar", contrato_id)
    return _guardar(
        sb, user, contrato_id, int(radicado_id), campos, archivo, anexos_archivo or {},
        storage=storage, soportes=soportes or [],
    )


def _puede_editar_doc(user, contrato_id, doc) -> bool:
    if (doc or {}).get("estado") not in ("radicado", "devuelto"):
        return False
    if es_desarrollador_usuario(user) or tiene_permiso_cuentas_facturas(user, "editar", contrato_id):
        return True
    if not tiene_permiso_cuentas_facturas(user, "crear", contrato_id):
        return False
    try:
        return int((doc or {}).get("radicado_por") or 0) == _uid(user)
    except ValueError:
        return False


def _puede_eliminar_doc(user, contrato_id, doc) -> bool:
    if not tiene_permiso_cuentas_facturas(user, "eliminar", contrato_id):
        return False
    if es_desarrollador_usuario(user):
        return True
    return (doc or {}).get("estado") in ("radicado", "devuelto")


def _datos_documento(doc) -> dict:
    doc = doc or {}
    return {
        "consecutivo": doc.get("consecutivo"),
        "estado": doc.get("estado"),
        "tipo_nombre": doc.get("tipo_nombre"),
        "fecha_documento": str(doc.get("fecha_documento") or "")[:10],
        "numero_documento": doc.get("numero_documento"),
        "documento": doc.get("documento_display") or doc.get("documento_norm"),
        "razon_social": doc.get("razon_social"),
        "descripcion": doc.get("descripcion"),
        "observaciones": doc.get("observaciones"),
        "valor_bruto": doc.get("valor_bruto"),
        "iva": doc.get("iva"),
        "retenciones": doc.get("retenciones"),
        "impuesto_consumo": doc.get("impuesto_consumo"),
        "otros_deducibles": doc.get("otros_deducibles"),
        "valor_neto": doc.get("valor_neto"),
        "fecha_limite_pago": str(doc.get("fecha_limite_pago") or "")[:10],
        "archivo_nombre": doc.get("archivo_nombre"),
    }


def _anexos_faltantes(sb, contrato_id, doc) -> list:
    checklist = _checklist(sb, contrato_id, doc.get("tipo_id"))
    presentes = {
        int(anexo.get("tipo_anexo_id") or 0)
        for anexo in _anexos(sb, contrato_id, int(doc["id"]))
        if anexo.get("blob")
    }
    return [
        item.get("nombre") or "Anexo"
        for item in checklist
        if item.get("obligatorio") and int(item.get("id") or 0) not in presentes
    ]


def _guardar(sb, user, contrato_id, radicado_id, campos, archivo, anexos_archivo, *, storage=None, soportes=None) -> dict:
    campos = campos or {}
    tipo = _tipo(sb, contrato_id, campos.get("tipo_id"))
    checklist = _checklist(sb, contrato_id, tipo["id"])
    fecha = parse_fecha(campos.get("fecha_documento"))
    numero = str(campos.get("numero_documento") or "").strip()
    if not numero:
        raise ValueError("Indique el número del documento.")
    descripcion = str(campos.get("descripcion") or "").strip()
    if not descripcion:
        raise ValueError("Indique la descripción.")
    neto = valor_neto(
        campos.get("valor_bruto"),
        campos.get("iva"),
        campos.get("retenciones"),
        campos.get("impuesto_consumo"),
        campos.get("otros_deducibles"),
    )
    limite = None
    if campos.get("fecha_limite_pago"):
        limite = parse_fecha(campos.get("fecha_limite_pago")).isoformat()
    tercero_id, nit, display, razon = _upsert_tercero(sb, user, campos.get("tercero_documento"), campos.get("tercero_razon_social"))
    previo = None
    if radicado_id is not None:
        previo = _doc(sb, contrato_id, radicado_id)
        _exigir_visible(sb, user, contrato_id, previo, True)
        if not _puede_editar_doc(user, contrato_id, previo):
            if previo.get("estado") not in ("radicado", "devuelto"):
                raise ValueError("El documento ya no se puede corregir.")
            raise ValueError("No puede editar este documento.")
    else:
        data, mime, nombre, blob_previo = _pieza_principal(archivo, user, contrato_id, storage)
    store = _storage(storage)
    piezas = _resolver_anexos(sb, user, contrato_id, nit, checklist, anexos_archivo, previo, store)
    ahora = _ahora()
    base = {
        "tipo_id": int(tipo["id"]),
        "tipo_nombre": tipo.get("nombre"),
        "fecha_documento": fecha.isoformat(),
        "numero_documento": numero[:80],
        "documento_norm": nit,
        "documento_display": display,
        "tercero_id": tercero_id,
        "razon_social": razon,
        "descripcion": descripcion[:500],
        "observaciones": str(campos.get("observaciones") or "").strip()[:1000],
        "valor_bruto": dinero(campos.get("valor_bruto")),
        "iva": dinero(campos.get("iva")),
        "retenciones": dinero(campos.get("retenciones")),
        "impuesto_consumo": dinero(campos.get("impuesto_consumo")),
        "otros_deducibles": dinero(campos.get("otros_deducibles")),
        "valor_neto": neto,
        "fecha_limite_pago": limite,
        "estado": "radicado",
        "fecha_radicacion": ahora,
        "radicado_por": _uid(user),
        "radicado_nombre": _nombre_usuario(user),
        "validado_por": None,
        "validado_en": None,
        "validado_nombre": None,
        "aprobado_por": None,
        "aprobado_en": None,
        "aprobado_nombre": None,
        "devuelto_por": None,
        "devuelto_en": None,
        "observacion_devolucion": "",
        "updated_at": ahora,
        "updated_by": _uid(user),
    }
    if previo is None:
        nums = [int(r.get("consecutivo") or 0) for r in _radicados(sb, contrato_id)]
        consecutivo = (max(nums) if nums else 0) + 1
        creado = _first(sb.table("cuentas_facturas_radicado").insert({
            **base,
            "contrato_id": int(contrato_id),
            "consecutivo": consecutivo,
            "created_at": ahora,
        }).execute())
        rid = int(creado["id"])
        path = blob_previo or store.save(contrato_id, rid, "principal", data, mime, nombre)
        sb.table("cuentas_facturas_radicado").update({
            "archivo_blob": path,
            "archivo_mime": mime,
            "archivo_nombre": nombre,
        }).eq("id", rid).execute()
        accion = "CREAR"
        antes = {}
    else:
        rid = int(previo["id"])
        consecutivo = int(previo.get("consecutivo") or 0)
        if archivo:
            data, mime, nombre, blob_edit = _pieza_principal(archivo, user, contrato_id, store)
            path = blob_edit or store.save(contrato_id, rid, "principal", data, mime, nombre)
            base["archivo_blob"] = path
            base["archivo_mime"] = mime
            base["archivo_nombre"] = nombre
        sb.table("cuentas_facturas_radicado").update(base).eq("id", rid).eq("contrato_id", int(contrato_id)).execute()
        sb.table("cuentas_facturas_anexo").delete().eq("radicado_id", rid).eq("contrato_id", int(contrato_id)).execute()
        sb.table("cuentas_facturas_destinatario").delete().eq("radicado_id", rid).eq("contrato_id", int(contrato_id)).execute()
        accion = "EDITAR"
        antes = {"estado": previo.get("estado"), "numero_documento": previo.get("numero_documento")}
    for pieza in piezas:
        blob = pieza.get("blob")
        if not blob and pieza.get("data"):
            blob = store.save(contrato_id, rid, "anexo", pieza["data"], pieza["mime"], pieza["archivo_nombre"])
            pieza["temporal"] = True
        if blob and pieza.get("temporal"):
            _guardar_ficha(sb, user, contrato_id, nit, pieza, blob)
        sb.table("cuentas_facturas_anexo").insert({
            "contrato_id": int(contrato_id),
            "radicado_id": rid,
            "tipo_anexo_id": pieza["tipo_anexo_id"],
            "nombre": pieza["nombre"],
            "obligatorio": pieza["obligatorio"],
            "blob": blob,
            "mime": pieza.get("mime"),
            "archivo_nombre": pieza.get("archivo_nombre"),
            "vence_en": pieza.get("vence_en"),
            "desde_ficha": bool(pieza.get("desde_ficha")),
        }).execute()
    for soporte in soportes or []:
        _insertar_soporte(sb, user, contrato_id, rid, soporte, store)
    _historial(sb, user, contrato_id, rid, "RADICAR" if previo is None else "EDITAR", antes.get("estado"), "radicado", "")
    despues = _datos_documento({**base, "consecutivo": consecutivo, "archivo_nombre": base.get("archivo_nombre") or (previo or {}).get("archivo_nombre")})
    _log_cambio(
        user, _contrato(sb, contrato_id), accion, "cuentas_facturas_radicado", rid,
        f"Radicado {consecutivo}", _datos_documento(previo) if previo else {}, despues,
    )
    det = obtener(sb, user, contrato_id, rid)
    dup = buscar_duplicado(_radicados(sb, contrato_id), nit, numero, excluir_id=rid)
    if dup:
        det["alerta_duplicado"] = {"mensaje": mensaje_duplicado(dup.get("consecutivo")), "radicado": dup.get("consecutivo")}
    return det


def _resolver_anexos(sb, user, contrato_id, nit, checklist, archivos, previo, store) -> list:
    hoy = hoy_colombia()
    previos = {}
    if previo:
        for anexo in _anexos(sb, contrato_id, int(previo["id"])):
            previos[int(anexo.get("tipo_anexo_id") or 0)] = anexo
    ficha_rows = _rows(
        sb.table("cuentas_facturas_ficha").select("*").eq("contrato_id", int(contrato_id)).eq("documento_norm", nit).execute()
    )
    por_nombre = {norm(f.get("nombre")): f for f in ficha_rows}
    piezas = []
    for item in checklist:
        aid = int(item["id"])
        nuevo = (archivos or {}).get(aid) or (archivos or {}).get(str(aid))
        obligatorio = bool(item.get("obligatorio"))
        if nuevo:
            vence = None
            if item.get("vigencia_dias"):
                vence = (hoy + timedelta(days=int(item["vigencia_dias"]))).isoformat()
            if _es_ref(nuevo):
                blob = _exigir_temporal(nuevo.get("blob"), contrato_id, user)
                if hasattr(store, "exists") and not store.exists(blob):
                    raise ValueError("El anexo todavía no está disponible. Vuelva a cargarlo.")
                piezas.append({
                    "tipo_anexo_id": aid,
                    "nombre": item.get("nombre"),
                    "obligatorio": obligatorio,
                    "blob": blob,
                    "mime": _mime(nuevo.get("mime"), nuevo.get("nombre")),
                    "archivo_nombre": nuevo.get("nombre") or "anexo",
                    "vence_en": vence,
                    "desde_ficha": False,
                    "temporal": True,
                    "vigencia_dias": item.get("vigencia_dias"),
                })
                continue
            data, mime, nombre = _leer_binario(nuevo)
            data, mime, nombre = optimizar_imagen(data, mime, nombre)
            piezas.append({
                "tipo_anexo_id": aid,
                "nombre": item.get("nombre"),
                "obligatorio": obligatorio,
                "data": data,
                "mime": mime,
                "archivo_nombre": nombre,
                "vence_en": vence,
                "desde_ficha": False,
                "vigencia_dias": item.get("vigencia_dias"),
            })
            continue
        origen = previos.get(aid) or por_nombre.get(norm(item.get("nombre")))
        vence = None
        if origen and origen.get("blob"):
            if origen.get("vence_en"):
                vence = str(origen.get("vence_en"))[:10]
            else:
                vence = _vence(origen.get("cargado_en") or _ahora(), item.get("vigencia_dias"))
            vencido = bool(vence and parse_fecha(vence) < hoy)
            if not vencido:
                piezas.append({
                    "tipo_anexo_id": aid,
                    "nombre": item.get("nombre"),
                    "obligatorio": obligatorio,
                    "blob": origen.get("blob"),
                    "mime": origen.get("mime"),
                    "archivo_nombre": origen.get("archivo_nombre"),
                    "vence_en": vence,
                    "desde_ficha": aid not in previos,
                })
                continue
            if obligatorio:
                raise ValueError(f"El anexo {item.get('nombre')} está vencido. Cárguelo de nuevo.")
            continue
        if obligatorio:
            raise ValueError(f"Falta el anexo {item.get('nombre')}.")
    return piezas


def _guardar_ficha(sb, user, contrato_id, nit, pieza, blob) -> None:
    clave = norm(pieza.get("nombre"))
    previo = _first(
        sb.table("cuentas_facturas_ficha")
        .select("id")
        .eq("contrato_id", int(contrato_id))
        .eq("documento_norm", nit)
        .eq("nombre_norm", clave)
        .limit(1)
        .execute()
    )
    datos = {
        "nombre": pieza.get("nombre"),
        "blob": blob,
        "mime": pieza.get("mime"),
        "archivo_nombre": pieza.get("archivo_nombre"),
        "cargado_en": _ahora(),
        "vigencia_dias": pieza.get("vigencia_dias"),
        "created_by": _uid(user),
    }
    if previo:
        sb.table("cuentas_facturas_ficha").update(datos).eq("id", int(previo["id"])).execute()
        return
    sb.table("cuentas_facturas_ficha").insert({
        **datos,
        "contrato_id": int(contrato_id),
        "documento_norm": nit,
        "nombre_norm": clave,
    }).execute()


def validar(sb, user, contrato_id, radicado_id, destinatarios: list, detalle: bool = True) -> dict:
    require_permiso_cuentas_facturas(user, "validar", contrato_id)
    doc = _doc(sb, contrato_id, radicado_id)
    _exigir_visible(sb, user, contrato_id, doc, True)
    if doc.get("estado") != "radicado":
        raise ValueError("El documento no está pendiente de validación.")
    personas = {p["id"]: p for p in administradores(sb, user, contrato_id)}
    ids = []
    for raw in destinatarios or []:
        try:
            pid = int(raw)
        except (TypeError, ValueError):
            continue
        if pid not in personas:
            raise ValueError("Solo se envía a usuarios con cargo Administrador del contrato.")
        if pid not in ids:
            ids.append(pid)
    if not ids:
        raise ValueError("Elija al menos un administrador.")
    ahora = _ahora()
    sb.table("cuentas_facturas_radicado").update({
        "estado": "validado",
        "validado_por": _uid(user),
        "validado_en": ahora,
        "validado_nombre": _nombre_usuario(user),
        "updated_at": ahora,
        "updated_by": _uid(user),
    }).eq("id", int(radicado_id)).eq("contrato_id", int(contrato_id)).execute()
    for pid in ids:
        sb.table("cuentas_facturas_destinatario").insert({
            "contrato_id": int(contrato_id),
            "radicado_id": int(radicado_id),
            "usuario_id": pid,
            "enviado_en": ahora,
            "enviado_por": _uid(user),
        }).execute()
        _en_fondo(lambda pid=pid, doc=doc: _avisar(sb, user, contrato_id, pid, doc))
    _historial(sb, user, contrato_id, int(radicado_id), "VALIDAR", "radicado", "validado", "")
    nombres = ", ".join(personas[pid]["nombre"] for pid in ids)
    _log_cambio(
        user, _contrato(sb, contrato_id), "ENVIAR", "cuentas_facturas_radicado", int(radicado_id),
        f"Radicado {doc.get('consecutivo')}", {}, {"destinatarios": nombres},
    )
    _log_cambio(
        user, _contrato(sb, contrato_id), "VALIDAR", "cuentas_facturas_radicado", int(radicado_id),
        f"Radicado {doc.get('consecutivo')}", {"estado": "Radicado"}, {"estado": "Validado"},
    )
    if not detalle:
        return {"documento": {"id": int(radicado_id), "consecutivo": doc.get("consecutivo"), "estado": "validado"}}
    return obtener(sb, user, contrato_id, radicado_id)


def validar_bloque(sb, user, contrato_id, ids, destinatarios: list) -> dict:
    require_permiso_cuentas_facturas(user, "validar", contrato_id)
    validados = []
    omitidos = []
    vistos = []
    for raw in ids or []:
        try:
            rid = int(raw)
        except (TypeError, ValueError):
            continue
        if rid in vistos:
            continue
        vistos.append(rid)
        try:
            doc = _doc(sb, contrato_id, rid)
            _exigir_visible(sb, user, contrato_id, doc, True)
            faltan = _anexos_faltantes(sb, contrato_id, doc)
            if faltan:
                omitidos.append({
                    "id": rid,
                    "consecutivo": doc.get("consecutivo"),
                    "motivo": f"faltan anexos obligatorios: {', '.join(faltan)}",
                })
                continue
            validar(sb, user, contrato_id, rid, destinatarios, detalle=False)
            validados.append({"id": rid, "consecutivo": doc.get("consecutivo")})
        except ValueError as exc:
            omitidos.append({"id": rid, "consecutivo": None, "motivo": str(exc)})
    return {"validados": validados, "omitidos": omitidos}


def aprobar(sb, user, contrato_id, radicado_id, *, storage=None) -> dict:
    require_permiso_cuentas_facturas(user, "ver", contrato_id)
    doc = _doc(sb, contrato_id, radicado_id)
    ctx = _exigir_visible(sb, user, contrato_id, doc, True)
    dest = _destinos(sb, contrato_id).get(int(radicado_id), [])
    if not puede_aprobar({**doc, "destinatarios": dest}, uid=ctx["uid"], desarrollador=ctx["desarrollador"], cargo_admin=ctx["cargo_admin"]):
        raise ValueError("Solo el cargo Administrador destinatario puede aprobar.")
    ahora = _ahora()
    doc = {
        **doc,
        "estado": "aprobado",
        "aprobado_por": _uid(user),
        "aprobado_en": ahora,
        "aprobado_nombre": _nombre_usuario(user),
        "anexos": _anexos(sb, contrato_id, radicado_id),
    }
    store = _storage(storage)
    principal = None
    if doc.get("archivo_blob"):
        try:
            principal = (store.read(doc["archivo_blob"]), doc.get("archivo_mime") or "", doc.get("archivo_nombre") or "")
        except Exception:
            principal = None
    anexos_bin = []
    for anexo in list(doc["anexos"]) + _soportes(sb, contrato_id, radicado_id):
        if not anexo.get("blob"):
            continue
        try:
            anexos_bin.append({
                "data": store.read(anexo["blob"]),
                "mime": anexo.get("mime") or "",
                "nombre": anexo.get("nombre") or anexo.get("archivo_nombre") or "",
            })
        except Exception:
            continue
    pdf = build_autorizacion(
        doc,
        _contrato(sb, contrato_id),
        letras=valor_pesos_en_letras(doc.get("valor_neto")),
        principal=principal,
        anexos=anexos_bin,
    )
    path = store.save(contrato_id, int(radicado_id), "autorizacion", pdf, "application/pdf", f"autorizacion-{doc.get('consecutivo')}.pdf")
    sb.table("cuentas_facturas_radicado").update({
        "estado": "aprobado",
        "aprobado_por": _uid(user),
        "aprobado_en": ahora,
        "aprobado_nombre": _nombre_usuario(user),
        "autorizacion_blob": path,
        "updated_at": ahora,
        "updated_by": _uid(user),
    }).eq("id", int(radicado_id)).eq("contrato_id", int(contrato_id)).execute()
    _historial(sb, user, contrato_id, int(radicado_id), "APROBAR", "validado", "aprobado", "")
    _log_cambio(
        user, _contrato(sb, contrato_id), "APROBAR", "cuentas_facturas_radicado", int(radicado_id),
        f"Radicado {doc.get('consecutivo')}", {"estado": "Validado"}, {"estado": "Aprobado"},
    )
    return obtener(sb, user, contrato_id, radicado_id)


def devolver(sb, user, contrato_id, radicado_id, observacion: str) -> dict:
    nota = str(observacion or "").strip()
    if not nota:
        raise ValueError("Indique la observación de la devolución.")
    doc = _doc(sb, contrato_id, radicado_id)
    ctx = _exigir_visible(sb, user, contrato_id, doc, True)
    dest = _destinos(sb, contrato_id).get(int(radicado_id), [])
    if not puede_devolver(
        {**doc, "destinatarios": dest},
        uid=ctx["uid"],
        desarrollador=ctx["desarrollador"],
        cargo_admin=ctx["cargo_admin"],
        puede_validar=ctx["puede_validar"],
    ):
        raise ValueError("No puede devolver este documento.")
    if doc.get("estado") == "radicado":
        require_permiso_cuentas_facturas(user, "validar", contrato_id)
    else:
        require_permiso_cuentas_facturas(user, "ver", contrato_id)
    antes = doc.get("estado")
    ahora = _ahora()
    sb.table("cuentas_facturas_radicado").update({
        "estado": "devuelto",
        "devuelto_por": _uid(user),
        "devuelto_en": ahora,
        "observacion_devolucion": nota[:1000],
        "updated_at": ahora,
        "updated_by": _uid(user),
    }).eq("id", int(radicado_id)).eq("contrato_id", int(contrato_id)).execute()
    _historial(sb, user, contrato_id, int(radicado_id), "DEVOLVER", antes, "devuelto", nota)
    _log_cambio(
        user, _contrato(sb, contrato_id), "DEVOLVER", "cuentas_facturas_radicado", int(radicado_id),
        f"Radicado {doc.get('consecutivo')}",
        {"estado": ETIQUETA_ESTADO.get(antes, antes)},
        {"estado": "Devuelto", "observacion": nota},
    )
    if doc.get("radicado_por"):
        _avisar(sb, user, contrato_id, int(doc["radicado_por"]), doc, devuelto=nota)
    return obtener(sb, user, contrato_id, radicado_id)


def eliminar(sb, user, contrato_id, radicado_id) -> dict:
    require_permiso_cuentas_facturas(user, "eliminar", contrato_id)
    doc = _doc(sb, contrato_id, radicado_id)
    _exigir_visible(sb, user, contrato_id, doc, True)
    if not _puede_eliminar_doc(user, contrato_id, doc):
        raise ValueError("Solo se eliminan documentos radicados o devueltos.")
    datos = _datos_documento(doc)
    datos["anexos"] = ", ".join(a.get("nombre") or "" for a in _anexos(sb, contrato_id, int(radicado_id)))
    datos["soportes"] = ", ".join(s.get("nombre") or "" for s in _soportes(sb, contrato_id, int(radicado_id)))
    sb.table("cuentas_facturas_anexo").delete().eq("radicado_id", int(radicado_id)).eq("contrato_id", int(contrato_id)).execute()
    sb.table("cuentas_facturas_soporte").delete().eq("radicado_id", int(radicado_id)).eq("contrato_id", int(contrato_id)).execute()
    sb.table("cuentas_facturas_destinatario").delete().eq("radicado_id", int(radicado_id)).eq("contrato_id", int(contrato_id)).execute()
    sb.table("cuentas_facturas_historial").delete().eq("radicado_id", int(radicado_id)).eq("contrato_id", int(contrato_id)).execute()
    sb.table("cuentas_facturas_radicado").delete().eq("id", int(radicado_id)).eq("contrato_id", int(contrato_id)).execute()
    _log_cambio(
        user, _contrato(sb, contrato_id), "ELIMINAR", "cuentas_facturas_radicado", int(radicado_id),
        f"Radicado {doc.get('consecutivo')}",
        datos,
        {},
    )
    return {"ok": True}


def archivo(sb, user, contrato_id, radicado_id, *, storage=None):
    require_permiso_cuentas_facturas(user, "ver", contrato_id)
    doc = _doc(sb, contrato_id, radicado_id)
    _exigir_visible(sb, user, contrato_id, doc, True)
    if not doc.get("archivo_blob"):
        raise ValueError("Archivo no encontrado.")
    data = _storage(storage).read(doc["archivo_blob"])
    return data, doc.get("archivo_mime") or "application/octet-stream", doc.get("archivo_nombre") or "documento"


def _leer_soporte_extra(archivo) -> tuple:
    if not archivo:
        raise ValueError("Falta el soporte.")
    data, mime, nombre = archivo
    if not data:
        raise ValueError("Falta el soporte.")
    if len(data) > _MAX:
        raise ValueError("El archivo supera el tamaño permitido.")
    mime = _mime(mime, nombre)
    bajo = str(nombre or "").lower()
    if mime not in _MIMES_SOPORTE and not bajo.endswith((".pdf", ".png", ".jpg", ".jpeg")):
        raise ValueError("El soporte debe ser PNG, JPG o PDF.")
    if mime not in _MIMES_SOPORTE:
        mime = "application/pdf" if bajo.endswith(".pdf") else ("image/png" if bajo.endswith(".png") else "image/jpeg")
    return data, mime, nombre or "soporte"


def _pieza_principal(archivo, user, contrato_id, storage):
    store = _storage(storage)
    if _es_ref(archivo):
        blob = _exigir_temporal(archivo.get("blob"), contrato_id, user)
        if hasattr(store, "exists") and not store.exists(blob):
            raise ValueError("El archivo todavía no está disponible. Vuelva a cargarlo.")
        mime = _mime(archivo.get("mime"), archivo.get("nombre"))
        nombre = archivo.get("nombre") or "documento"
        if mime not in _MIMES and not _es_xml(mime, nombre):
            raise ValueError("El archivo debe ser PDF, imagen o XML.")
        return None, mime, nombre, blob
    data, mime, nombre = _leer_binario(archivo)
    data, mime, nombre = optimizar_imagen(data, mime, nombre)
    return data, mime, nombre, None


def _insertar_soporte(sb, user, contrato_id, radicado_id, archivo, store) -> dict:
    if _es_ref(archivo):
        path = _exigir_temporal(archivo.get("blob"), contrato_id, user)
        if hasattr(store, "exists") and not store.exists(path):
            raise ValueError("El soporte todavía no está disponible. Vuelva a cargarlo.")
        mime = _mime(archivo.get("mime"), archivo.get("nombre"))
        nombre = archivo.get("nombre") or "soporte"
        data = b"ref"
    else:
        data, mime, nombre = _leer_soporte_extra(archivo)
        data, mime, nombre = optimizar_imagen(data, mime, nombre)
        path = store.save(contrato_id, radicado_id, "soporte", data, mime, nombre)
    ahora = _ahora()
    creado = _first(sb.table("cuentas_facturas_soporte").insert({
        "contrato_id": int(contrato_id),
        "radicado_id": int(radicado_id),
        "nombre": str(nombre or "soporte")[:120],
        "blob": path,
        "mime": mime,
        "archivo_nombre": nombre,
        "cargado_en": ahora,
        "cargado_por": _uid(user),
        "cargado_nombre": _nombre_usuario(user),
    }).execute())
    _log_cambio(
        user, _contrato(sb, contrato_id), "CREAR", "cuentas_facturas_soporte", int(creado["id"]),
        f"Soporte {nombre}", {}, {"nombre": nombre, "radicado_id": int(radicado_id)},
    )
    return creado


def agregar_soporte(sb, user, contrato_id, radicado_id, archivo, *, storage=None) -> dict:
    require_permiso_cuentas_facturas(user, "ver", contrato_id)
    doc = _doc(sb, contrato_id, radicado_id)
    _exigir_visible(sb, user, contrato_id, doc, True)
    if doc.get("estado") == "aprobado":
        raise ValueError("El documento aprobado no admite soportes nuevos.")
    _insertar_soporte(sb, user, contrato_id, int(radicado_id), archivo, _storage(storage))
    return obtener(sb, user, contrato_id, radicado_id)


def soporte_archivo(sb, user, contrato_id, radicado_id, soporte_id, *, storage=None):
    require_permiso_cuentas_facturas(user, "ver", contrato_id)
    doc = _doc(sb, contrato_id, radicado_id)
    _exigir_visible(sb, user, contrato_id, doc, True)
    row = _first(
        sb.table("cuentas_facturas_soporte")
        .select("*")
        .eq("id", int(soporte_id))
        .eq("radicado_id", int(radicado_id))
        .eq("contrato_id", int(contrato_id))
        .limit(1)
        .execute()
    )
    if not row or not row.get("blob"):
        raise ValueError("Soporte no encontrado.")
    return _storage(storage).read(row["blob"]), row.get("mime") or "application/octet-stream", row.get("archivo_nombre") or "soporte"


def anexo_archivo(sb, user, contrato_id, radicado_id, anexo_id, *, storage=None):
    require_permiso_cuentas_facturas(user, "ver", contrato_id)
    doc = _doc(sb, contrato_id, radicado_id)
    _exigir_visible(sb, user, contrato_id, doc, True)
    row = _first(
        sb.table("cuentas_facturas_anexo")
        .select("*")
        .eq("id", int(anexo_id))
        .eq("radicado_id", int(radicado_id))
        .eq("contrato_id", int(contrato_id))
        .limit(1)
        .execute()
    )
    if not row or not row.get("blob"):
        raise ValueError("Anexo no encontrado.")
    return _storage(storage).read(row["blob"]), row.get("mime") or "application/octet-stream", row.get("archivo_nombre") or "anexo"


def autorizacion(sb, user, contrato_id, radicado_id, *, storage=None):
    require_permiso_cuentas_facturas(user, "ver", contrato_id)
    doc = _doc(sb, contrato_id, radicado_id)
    _exigir_visible(sb, user, contrato_id, doc, True)
    if doc.get("estado") != "aprobado" or not doc.get("autorizacion_blob"):
        raise ValueError("La autorización aún no está generada.")
    data = _storage(storage).read(doc["autorizacion_blob"])
    return data, "application/pdf", f"autorizacion-{doc.get('consecutivo')}.pdf"


def exportar(sb, user, contrato_id: int, filtros: Optional[dict] = None) -> bytes:
    require_permiso_cuentas_facturas(user, "exportar", contrato_id)
    filtros = dict(filtros or {})
    filtros["consulta"] = True
    lista = listar(sb, user, contrato_id, filtros)
    return build_excel(lista["radicados"], lista["contrato"])


def _historial(sb, user, contrato_id, radicado_id, accion, antes, despues, nota) -> None:
    sb.table("cuentas_facturas_historial").insert({
        "contrato_id": int(contrato_id),
        "radicado_id": int(radicado_id),
        "accion": accion,
        "estado_anterior": antes or "",
        "estado_nuevo": despues or "",
        "observacion": nota or "",
        "usuario_id": _uid_o_none(user),
        "usuario_nombre": _nombre_usuario(user),
        "created_at": _ahora(),
    }).execute()


def _avisar(sb, user, contrato_id, destinatario_id, doc, devuelto: str = "") -> None:
    try:
        uid = _uid(user)
    except ValueError:
        uid = None
    asunto = "Documento devuelto" if devuelto else "Documento por aprobar"
    mensaje = (
        f"Radicado {doc.get('consecutivo')} · {doc.get('razon_social') or ''}. {devuelto}".strip()
    )
    try:
        sb.table("notificaciones").insert({
            "destinatario_id": int(destinatario_id),
            "remitente_id": uid,
            "remitente_nombre": _nombre_usuario(user),
            "contrato_id": int(contrato_id),
            "tipo": "SISTEMA",
            "modulo": "Cuentas y Facturas",
            "entidad_tipo": "cuentas_facturas_radicado",
            "entidad_id": str(doc.get("id")),
            "asunto": asunto,
            "mensaje": mensaje[:500],
            "leido": False,
        }).execute()
    except Exception:
        _log.debug("aviso cuentas y facturas", exc_info=True)


def _log_cambio(user, contrato, accion, entidad, entidad_id, registro, antes, despues) -> None:
    if not getattr(_log_cambio, "_directo", False):
        _en_fondo(lambda: _log_cambio_ahora(user, contrato, accion, entidad, entidad_id, registro, antes, despues))
        return
    _log_cambio_ahora(user, contrato, accion, entidad, entidad_id, registro, antes, despues)


def _log_cambio_ahora(user, contrato, accion, entidad, entidad_id, registro, antes, despues) -> None:
    campos = []
    llaves = sorted(set(antes) | set(despues))
    for clave in llaves:
        if str(antes.get(clave) or "") == str(despues.get(clave) or ""):
            continue
        campos.append({
            "campo": clave,
            "etiqueta": clave.replace("_", " ").capitalize(),
            "anterior": antes.get(clave) if antes.get(clave) not in (None, "") else "—",
            "nuevo": despues.get(clave) if despues.get(clave) not in (None, "") else "—",
        })
    actor = dict(user or {})
    actor["contrato_id"] = int(contrato["id"])
    actor["contrato_numero"] = contrato.get("numero")
    try:
        from main import registrar_log

        registrar_log(
            actor,
            accion,
            "Cuentas y Facturas",
            entidad,
            str(entidad_id),
            {
                "tipo": "modificacion_datos",
                "registro": registro,
                "operacion": accion,
                "campos": campos,
            },
            categoria="datos",
            valor_anterior={c["etiqueta"]: c["anterior"] for c in campos},
            valor_nuevo={c["etiqueta"]: c["nuevo"] for c in campos},
        )
    except Exception:
        _log.debug("log cuentas y facturas", exc_info=True)
