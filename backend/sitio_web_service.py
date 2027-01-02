"""Contenido del sitio web institucional.

La lectura pública solo entrega elementos publicados y activos.
La edición queda en las rutas, protegidas para el cargo Desarrollador.
"""
from __future__ import annotations

import io
import logging
import uuid
from datetime import datetime, timezone
from typing import Any, Optional

_log = logging.getLogger("claracore.sitio_web")

MAX_UPLOAD_BYTES = 8 * 1024 * 1024
MAX_VIDEO_BYTES = 80 * 1024 * 1024
TIPOS_VIDEO = {
    "video/mp4": "mp4",
    "video/webm": "webm",
}
TIPOS_IMAGEN = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}
TIPOS_CONTACTO = ("correo", "telefono", "whatsapp", "direccion", "red")
ICONOS = ("obra", "presupuesto", "seguimiento", "topografia", "documentos", "generico")

CONFIG_CAMPOS = (
    "seo_titulo",
    "seo_descripcion",
    "portada_kicker",
    "portada_titulo",
    "portada_frase",
    "quienes_somos",
    "mision",
    "vision",
    "servicios_intro",
    "contacto_intro",
    "pie_texto",
    "clientes_activo",
    "video_url",
    "video_poster_url",
    "video_publicado",
    "og_image_url",
    "tipografia",
    "etiquetas",
)

NIVELES_TIPO = ("muy_pequeno", "pequeno", "mediano", "grande", "muy_grande")
CAMPOS_TIPO = ("marca", "titular", "frase", "seccion", "contenido", "tarjeta")
TIPOGRAFIA_DEFAULT = {
    "marca": "grande",
    "titular": "pequeno",
    "frase": "pequeno",
    "seccion": "mediano",
    "contenido": "mediano",
    "tarjeta": "mediano",
}

SEMILLA = {
    "config": {
        "seo_titulo": "ClaraCore | Gestión inteligente de contratos de construcción",
        "seo_descripcion": "ClaraCore Solutions S.A.S. es una empresa colombiana de tecnología para la construcción. Gestión inteligente de contratos de obra: control técnico, financiero y documental, con información confiable y trazable.",
        "portada_kicker": "ClaraCore Solutions S.A.S.",
        "portada_titulo": "Gestión inteligente de contratos de construcción",
        "portada_frase": "Control técnico, financiero y documental de cada contrato de obra, con información confiable y trazable.",
        "quienes_somos": "ClaraCore Solutions S.A.S. es una empresa colombiana de tecnología para la construcción. Nació en la obra, de la mano de profesionales con experiencia en topografía y control de costos en proyectos de infraestructura, para resolver una necesidad real: tener el control técnico, financiero y documental de cada contrato, con información confiable y trazable.",
        "mision": "Facilitar el control técnico, financiero y documental de los contratos de obra, entregando a contratistas, interventorías y entidades información confiable, trazable y oportuna para la toma de decisiones.",
        "vision": "Ser la plataforma de referencia en Colombia para la gestión y el control de contratos de obra, reconocida por su rigor, su trazabilidad y su facilidad de uso.",
        "servicios_intro": "Acompañamos el contrato de obra con una visión integral, desde el control técnico hasta el soporte documental.",
        "contacto_intro": "Para información institucional, escriba al correo de contacto de ClaraCore.",
        "pie_texto": "ClaraCore Solutions S.A.S. Todos los derechos reservados.",
        "clientes_activo": False,
        "video_url": "",
        "video_poster_url": "",
        "video_publicado": False,
        "og_image_url": "",
        "tipografia": dict(TIPOGRAFIA_DEFAULT),
        "etiquetas": {},
    },
    "slider": [],
    "servicios": [
        {"id": "semilla-1", "nombre": "Control de obra ejecutada", "resumen": "Seguimiento de lo ejecutado en obra, con validación por niveles para sostener un control ordenado del contrato.", "icono": "obra", "orden": 1, "lineas": [], "fotos": []},
        {"id": "semilla-2", "nombre": "Presupuesto y programación", "resumen": "Organización del presupuesto y de la programación de obra, para alinear el plan técnico con el avance del contrato.", "icono": "presupuesto", "orden": 2, "lineas": [], "fotos": []},
        {"id": "semilla-3", "nombre": "Seguimiento y reportes", "resumen": "Información de seguimiento y reportes oportunos, pensados para contratistas, interventorías y entidades.", "icono": "seguimiento", "orden": 3, "lineas": [], "fotos": []},
        {"id": "semilla-4", "nombre": "Topografía y campo", "resumen": "Herramientas de topografía y de campo que acompañan el trabajo técnico en el sitio de la obra.", "icono": "topografia", "orden": 4, "lineas": [], "fotos": []},
        {"id": "semilla-5", "nombre": "Documentos y almacén", "resumen": "Gestión documental y de almacén, para conservar el soporte del contrato con trazabilidad.", "icono": "documentos", "orden": 5, "lineas": [], "fotos": []},
    ],
    "contactos": [
        {"id": "semilla-correo", "tipo": "correo", "etiqueta": "Contacto", "valor": "contactenos@claracore.co", "orden": 1},
    ],
    "clientes": [],
}


def _sb():
    from main import supabase

    return supabase


def _ahora() -> str:
    return datetime.now(timezone.utc).isoformat()


def _tabla_ausente(exc: Exception) -> bool:
    msg = str(exc).lower()
    return "sitio_web_" in msg or "schema cache" in msg or "does not exist" in msg or "pgrst" in msg


def _rows(table: str, order: str = "orden") -> list[dict]:
    q = _sb().table(table).select("*")
    if order:
        q = q.order(order).order("id")
    return q.execute().data or []


def _publicado(rows: list[dict], flag: str = "publicado") -> list[dict]:
    return [r for r in rows if r.get(flag) is True]


def contenido_publico() -> dict:
    try:
        config_rows = _sb().table("sitio_web_config").select("*").eq("id", 1).limit(1).execute().data or []
        if not config_rows:
            return SEMILLA
        config = {k: config_rows[0].get(k) for k in CONFIG_CAMPOS}
        if config.get("video_publicado") is not True:
            config["video_url"] = ""
            config["video_poster_url"] = ""
        config["video_publicado"] = bool(config.get("video_publicado"))
        config["tipografia"] = normalizar_tipografia(config_rows[0].get("tipografia"))
        config["etiquetas"] = normalizar_etiquetas(config_rows[0].get("etiquetas"))
        slider = [
            {"id": r["id"], "url": r.get("url"), "thumb_url": r.get("thumb_url"), "texto": r.get("texto") or "", "orden": r.get("orden") or 0}
            for r in _publicado(_rows("sitio_web_slider"))
            if r.get("activo") is True and r.get("url")
        ]
        servicios_rows = [r for r in _publicado(_rows("sitio_web_servicios")) if r.get("visible") is True]
        lineas = [r for r in _publicado(_rows("sitio_web_lineas")) if r.get("visible") is True]
        fotos = [r for r in _publicado(_rows("sitio_web_fotos")) if r.get("activo") is True]
        servicios = []
        for srv in servicios_rows:
            sid = srv["id"]
            servicios.append({
                "id": sid,
                "nombre": srv.get("nombre") or "",
                "resumen": srv.get("resumen") or "",
                "icono": srv.get("icono") or "generico",
                "orden": srv.get("orden") or 0,
                "fotos": [_foto_publica(f) for f in fotos if f.get("ambito") == "servicio" and f.get("ambito_id") == sid],
                "lineas": [
                    {
                        "id": ln["id"],
                        "nombre": ln.get("nombre") or "",
                        "descripcion": ln.get("descripcion") or "",
                        "orden": ln.get("orden") or 0,
                        "fotos": [_foto_publica(f) for f in fotos if f.get("ambito") == "linea" and f.get("ambito_id") == ln["id"]],
                    }
                    for ln in lineas
                    if ln.get("servicio_id") == sid
                ],
            })
        contactos = [
            {"id": r["id"], "tipo": r.get("tipo"), "etiqueta": r.get("etiqueta") or "", "valor": r.get("valor") or "", "orden": r.get("orden") or 0}
            for r in _publicado(_rows("sitio_web_contactos"))
            if r.get("visible") is True and (r.get("valor") or "").strip()
        ]
        clientes = []
        if config.get("clientes_activo") is True:
            clientes = [
                {"id": r["id"], "url": r.get("url"), "thumb_url": r.get("thumb_url"), "orden": r.get("orden") or 0}
                for r in _publicado(_rows("sitio_web_clientes"))
                if r.get("activo") is True and r.get("url")
            ]
        return {"config": config, "slider": slider, "servicios": servicios, "contactos": contactos, "clientes": clientes}
    except Exception as exc:
        _log.warning("sitio web no disponible; se entrega la semilla pública: %s", exc)
        return SEMILLA


def _foto_publica(row: dict) -> dict:
    return {
        "id": row.get("id"),
        "url": row.get("url"),
        "thumb_url": row.get("thumb_url") or row.get("url"),
        "orden": row.get("orden") or 0,
    }


def contenido_admin() -> dict:
    config_rows = _sb().table("sitio_web_config").select("*").eq("id", 1).limit(1).execute().data or []
    borrador = None
    if config_rows and isinstance(config_rows[0].get("borrador"), dict):
        borrador = config_rows[0].get("borrador")
    return {
        "config": _sin_borrador(config_rows[0]) if config_rows else {"id": 1, **SEMILLA["config"]},
        "borrador": borrador,
        "slider": _rows("sitio_web_slider"),
        "servicios": _rows("sitio_web_servicios"),
        "lineas": _rows("sitio_web_lineas"),
        "fotos": _rows("sitio_web_fotos"),
        "contactos": _rows("sitio_web_contactos"),
        "clientes": _rows("sitio_web_clientes"),
    }


def guardar_config(cambios: dict) -> dict:
    payload = {k: cambios[k] for k in CONFIG_CAMPOS if k in cambios}
    if "tipografia_borrador" in cambios:
        payload["tipografia_borrador"] = cambios["tipografia_borrador"]
    if "clientes_activo" in payload:
        payload["clientes_activo"] = bool(payload["clientes_activo"])
    if "video_publicado" in payload:
        payload["video_publicado"] = bool(payload["video_publicado"])
    if "tipografia" in payload:
        payload["tipografia"] = normalizar_tipografia(payload["tipografia"])
    if "tipografia_borrador" in cambios:
        payload["tipografia_borrador"] = normalizar_tipografia(cambios.get("tipografia_borrador"))
    if "etiquetas" in payload:
        payload["etiquetas"] = normalizar_etiquetas(payload.get("etiquetas"))
    for k, v in list(payload.items()):
        if k not in ("clientes_activo", "video_publicado", "tipografia", "tipografia_borrador", "etiquetas"):
            payload[k] = "" if v is None else str(v).strip()
    payload["updated_at"] = _ahora()
    existente = _sb().table("sitio_web_config").select("id").eq("id", 1).limit(1).execute().data or []
    if existente:
        _sb().table("sitio_web_config").update(payload).eq("id", 1).execute()
    else:
        _sb().table("sitio_web_config").insert({"id": 1, **SEMILLA["config"], **payload}).execute()
    rows = _sb().table("sitio_web_config").select("*").eq("id", 1).limit(1).execute().data or []
    return rows[0] if rows else payload


def _siguiente_orden(table: str, filtros: Optional[dict] = None) -> int:
    rows = _rows(table)
    if filtros:
        rows = [r for r in rows if all(r.get(k) == v for k, v in filtros.items())]
    if not rows:
        return 1
    return max(int(r.get("orden") or 0) for r in rows) + 1


def crear(table: str, data: dict) -> dict:
    data = dict(data)
    data.setdefault("orden", _siguiente_orden(table))
    data["updated_at"] = _ahora()
    rows = _sb().table(table).insert(data).execute().data or []
    if not rows:
        raise ValueError("No se pudo crear el registro.")
    return rows[0]


def actualizar(table: str, item_id: int, data: dict) -> dict:
    payload = dict(data)
    payload["updated_at"] = _ahora()
    rows = _sb().table(table).update(payload).eq("id", item_id).execute().data or []
    if not rows:
        raise ValueError("Registro no encontrado.")
    return rows[0]


def eliminar(table: str, item_id: int) -> None:
    rows = _sb().table(table).select("*").eq("id", item_id).limit(1).execute().data or []
    if not rows:
        raise ValueError("Registro no encontrado.")
    if table == "sitio_web_servicios":
        lineas = _sb().table("sitio_web_lineas").select("id").eq("servicio_id", item_id).execute().data or []
        for ln in lineas:
            _borrar_fotos("linea", ln["id"])
        _borrar_fotos("servicio", item_id)
    if table == "sitio_web_lineas":
        _borrar_fotos("linea", item_id)
    blob = rows[0].get("blob_path")
    _sb().table(table).delete().eq("id", item_id).execute()
    if blob:
        _borrar_blob(blob)


def _borrar_fotos(ambito: str, ambito_id: int) -> None:
    fotos = (
        _sb().table("sitio_web_fotos").select("*").eq("ambito", ambito).eq("ambito_id", ambito_id).execute().data or []
    )
    for foto in fotos:
        _sb().table("sitio_web_fotos").delete().eq("id", foto["id"]).execute()
        if foto.get("blob_path"):
            _borrar_blob(foto["blob_path"])


def _borrar_blob(path: str) -> None:
    try:
        from azure_blob_storage import delete_blob

        delete_blob(path, account_storage=False)
    except Exception as exc:
        _log.warning("no se pudo borrar blob del sitio web %s: %s", path, exc)


def reordenar(table: str, ids: list[int]) -> list[dict]:
    for i, item_id in enumerate(ids, start=1):
        _sb().table(table).update({"orden": i, "updated_at": _ahora()}).eq("id", int(item_id)).execute()
    return _rows(table)


def optimizar_imagen(data: bytes, content_type: str) -> tuple[bytes, bytes, str]:
    """Valida tipo y tamaño, y devuelve JPEG principal, miniatura y content-type."""
    ct = (content_type or "").split(";")[0].strip().lower()
    if ct not in TIPOS_IMAGEN:
        raise ValueError("Formato no permitido. Use JPG, PNG o WEBP.")
    if not data:
        raise ValueError("El archivo está vacío.")
    if len(data) > MAX_UPLOAD_BYTES:
        raise ValueError("La imagen supera el tamaño máximo de 8 MB.")
    try:
        from PIL import Image, ImageOps
    except Exception as exc:
        raise ValueError("No se pudo procesar la imagen.") from exc
    try:
        img = Image.open(io.BytesIO(data))
        img = ImageOps.exif_transpose(img)
        img.load()
    except Exception as exc:
        raise ValueError("El archivo no es una imagen válida.") from exc
    if img.mode not in ("RGB", "L"):
        img = img.convert("RGB")
    elif img.mode == "L":
        img = img.convert("RGB")

    def _jpeg(im, max_lado: int, calidad: int) -> bytes:
        copia = im.copy()
        copia.thumbnail((max_lado, max_lado))
        out = io.BytesIO()
        copia.save(out, format="JPEG", quality=calidad, optimize=True)
        return out.getvalue()

    return _jpeg(img, 1920, 82), _jpeg(img, 480, 74), "image/jpeg"


def subir_imagen(data: bytes, content_type: str, carpeta: str) -> dict:
    principal, mini, ct = optimizar_imagen(data, content_type)
    from azure_blob_storage import upload_blob

    clave = uuid.uuid4().hex
    base = f"sitio-web/{carpeta}/{clave}"
    url = upload_blob(f"{base}.jpg", principal, ct, account_storage=False)
    thumb = upload_blob(f"{base}-thumb.jpg", mini, ct, account_storage=False)
    return {"blob_path": f"{base}.jpg", "url": url, "thumb_url": thumb}


def validar_video(data: bytes, content_type: str) -> str:
    ct = (content_type or "").split(";")[0].strip().lower()
    if ct not in TIPOS_VIDEO:
        raise ValueError("Formato de video no permitido. Use MP4 o WEBM.")
    if not data:
        raise ValueError("El archivo de video está vacío.")
    if len(data) > MAX_VIDEO_BYTES:
        raise ValueError("El video supera el tamaño máximo de 80 MB.")
    return ct


def subir_video(data: bytes, content_type: str) -> dict:
    ct = validar_video(data, content_type)
    from azure_blob_storage import upload_blob

    ext = TIPOS_VIDEO[ct]
    path = f"sitio-web/video/{uuid.uuid4().hex}.{ext}"
    url = upload_blob(path, data, ct, account_storage=False)
    return {"video_blob": path, "video_url": url}


def reemplazar_medio_config(campo_url: str, campo_blob: str, data: bytes, content_type: str, carpeta: str) -> dict:
    imagen = subir_imagen(data, content_type, carpeta)
    rows = _sb().table("sitio_web_config").select("*").eq("id", 1).limit(1).execute().data or []
    anterior = (rows[0].get(campo_blob) or "") if rows else ""
    if not rows:
        guardar_config({})
    _sb().table("sitio_web_config").update({
        campo_url: imagen["url"],
        campo_blob: imagen["blob_path"],
        "updated_at": _ahora(),
    }).eq("id", 1).execute()
    if anterior and anterior != imagen["blob_path"]:
        _borrar_blob(anterior)
    actual = _sb().table("sitio_web_config").select("*").eq("id", 1).limit(1).execute().data or []
    return actual[0] if actual else imagen


def normalizar_tipografia(valor: Any) -> dict:
    base = dict(TIPOGRAFIA_DEFAULT)
    if isinstance(valor, str):
        try:
            import json
            valor = json.loads(valor)
        except Exception:
            valor = {}
    if not isinstance(valor, dict):
        return base
    for campo in CAMPOS_TIPO:
        nivel = str(valor.get(campo) or "").strip().lower()
        if nivel in NIVELES_TIPO:
            base[campo] = nivel
    return base


def _sin_borrador(config: dict) -> dict:
    limpio = dict(config or {})
    limpio.pop("borrador", None)
    return limpio


def leer_borrador() -> Optional[dict]:
    rows = _sb().table("sitio_web_config").select("borrador").eq("id", 1).limit(1).execute().data or []
    if not rows:
        return None
    valor = rows[0].get("borrador")
    return valor if isinstance(valor, dict) else None


def guardar_borrador(borrador: dict) -> dict:
    if not isinstance(borrador, dict):
        raise ValueError("El borrador no es válido.")
    existente = _sb().table("sitio_web_config").select("id").eq("id", 1).limit(1).execute().data or []
    if existente:
        _sb().table("sitio_web_config").update({"borrador": borrador, "updated_at": _ahora()}).eq("id", 1).execute()
    else:
        _sb().table("sitio_web_config").insert({"id": 1, **SEMILLA["config"], "borrador": borrador}).execute()
    return borrador


def descartar_borrador() -> None:
    _sb().table("sitio_web_config").update({"borrador": None, "updated_at": _ahora()}).eq("id", 1).execute()


def _ids(rows: list[dict]) -> set[int]:
    out = set()
    for row in rows or []:
        try:
            out.add(int(row.get("id")))
        except (TypeError, ValueError):
            continue
    return out


def _publicar_lista(table: str, actuales: list[dict], nuevos: list[dict], campos: tuple[str, ...]) -> dict[int, int]:
    mapa: dict[int, int] = {}
    vistos = set()
    for indice, item in enumerate(nuevos or []):
        payload = {campo: item.get(campo) for campo in campos if campo in item}
        payload["orden"] = indice + 1
        try:
            item_id = int(item.get("id"))
        except (TypeError, ValueError):
            item_id = 0
        if item_id > 0 and item_id in _ids(actuales):
            actualizar(table, item_id, payload)
            mapa[item_id] = item_id
            vistos.add(item_id)
        else:
            creado = crear(table, payload)
            nuevo_id = int(creado["id"])
            mapa[item_id or -nuevo_id] = nuevo_id
            if item_id:
                mapa[item_id] = nuevo_id
    for row in actuales:
        rid = int(row["id"])
        if rid not in vistos:
            eliminar(table, rid)
    return mapa


def publicar_borrador(borrador: dict) -> dict:
    if not isinstance(borrador, dict):
        raise ValueError("No hay un borrador para publicar.")
    actual = contenido_admin()
    config = dict(borrador.get("config") or {})
    cambios = {k: config.get(k) for k in CONFIG_CAMPOS if k in config}
    if "tipografia" in config:
        cambios["tipografia"] = normalizar_tipografia(config.get("tipografia"))
        cambios["tipografia_borrador"] = cambios["tipografia"]
    guardar_config(cambios)
    if config.get("video_url") is not None or config.get("video_poster_url") is not None or config.get("og_image_url") is not None:
        _sb().table("sitio_web_config").update({
            "video_url": config.get("video_url") or "",
            "video_poster_url": config.get("video_poster_url") or "",
            "og_image_url": config.get("og_image_url") or "",
            "video_publicado": bool(config.get("video_publicado")),
            "updated_at": _ahora(),
        }).eq("id", 1).execute()

    _publicar_lista(
        "sitio_web_slider",
        actual.get("slider") or [],
        borrador.get("slider") or [],
        ("url", "thumb_url", "blob_path", "texto", "activo", "publicado"),
    )
    mapa_serv = _publicar_lista(
        "sitio_web_servicios",
        actual.get("servicios") or [],
        borrador.get("servicios") or [],
        ("nombre", "resumen", "icono", "visible", "publicado"),
    )
    lineas = []
    for linea in borrador.get("lineas") or []:
        copia = dict(linea)
        sid = copia.get("servicio_id")
        try:
            sid_n = int(sid)
        except (TypeError, ValueError):
            sid_n = 0
        copia["servicio_id"] = mapa_serv.get(sid_n, sid_n)
        lineas.append(copia)
    mapa_lin = _publicar_lista(
        "sitio_web_lineas",
        actual.get("lineas") or [],
        lineas,
        ("servicio_id", "nombre", "descripcion", "visible", "publicado"),
    )
    fotos = []
    for foto in borrador.get("fotos") or []:
        copia = dict(foto)
        try:
            ambito_id = int(copia.get("ambito_id"))
        except (TypeError, ValueError):
            ambito_id = 0
        if copia.get("ambito") == "servicio":
            copia["ambito_id"] = mapa_serv.get(ambito_id, ambito_id)
        elif copia.get("ambito") == "linea":
            copia["ambito_id"] = mapa_lin.get(ambito_id, ambito_id)
        fotos.append(copia)
    _publicar_lista(
        "sitio_web_fotos",
        actual.get("fotos") or [],
        fotos,
        ("ambito", "ambito_id", "url", "thumb_url", "blob_path", "activo", "publicado"),
    )
    _publicar_lista(
        "sitio_web_contactos",
        actual.get("contactos") or [],
        borrador.get("contactos") or [],
        ("tipo", "etiqueta", "valor", "visible", "publicado"),
    )
    _publicar_lista(
        "sitio_web_clientes",
        actual.get("clientes") or [],
        borrador.get("clientes") or [],
        ("url", "thumb_url", "blob_path", "activo", "publicado"),
    )
    descartar_borrador()
    return contenido_admin()


ETIQUETAS_TEXTO = (
    "saltar", "btn_crear", "btn_ingresar", "franja_kicker", "empresa_kicker", "empresa_titulo",
    "mision_kicker", "mision_titulo", "vision_kicker", "vision_titulo", "servicios_kicker",
    "servicios_titulo", "ver_detalle", "mosaico_kicker", "mosaico_titulo", "clientes_kicker",
    "clientes_titulo", "contacto_kicker", "contacto_titulo", "cierre_kicker", "cierre_titulo",
    "cierre_texto", "video_vacio", "detalle_kicker",
)
SECCIONES_OCULTAS = (
    "ocultar_franja", "ocultar_empresa", "ocultar_proposito", "ocultar_servicios",
    "ocultar_mosaico", "ocultar_contacto", "ocultar_cierre",
)


def normalizar_etiquetas(valor: Any) -> dict:
    src = valor
    if isinstance(src, str):
        try:
            import json
            src = json.loads(src)
        except Exception:
            src = {}
    if not isinstance(src, dict):
        return {}
    out = {}
    for clave in ETIQUETAS_TEXTO:
        texto = str(src.get(clave) or "").strip()
        if texto:
            out[clave] = texto[:4000]
    for clave in SECCIONES_OCULTAS:
        if src.get(clave) is True:
            out[clave] = True
    return out


MODELO_REDACCION = "claude-haiku-4-5"


def _sin_secretos(texto: str) -> str:
    limpio = " ".join(str(texto or "").split())
    for marca in ("sk-ant-", "x-api-key", "ANTHROPIC_API_KEY"):
        if marca.lower() in limpio.lower():
            return "detalle omitido porque podía incluir una clave"
    return limpio[:400]


def mensaje_error_redaccion(status: int | None, payload: Any, exc: Exception | None = None) -> str:
    """Traduce el fallo de Claude a un mensaje para el Desarrollador. No incluye claves."""
    error = payload.get("error") if isinstance(payload, dict) else None
    tipo = ""
    detalle = ""
    if isinstance(error, dict):
        tipo = str(error.get("type") or "")
        detalle = str(error.get("message") or "")
    elif isinstance(payload, dict):
        detalle = str(payload.get("detail") or payload.get("message") or "")
    blob = f"{tipo} {detalle} {exc or ''}".lower()
    if status in (401, 403) or "authentication" in blob or "invalid x-api-key" in blob or "api key" in blob:
        return "La llave de Claude no es válida. El texto original se conserva."
    if "credit" in blob or "balance" in blob or "billing" in blob or status == 402:
        return "La cuenta de Claude no tiene saldo suficiente. El texto original se conserva."
    if status == 404 or "not_found" in blob or "model:" in blob:
        return "El modelo de Claude no está disponible. El texto original se conserva."
    if status == 429 or "rate_limit" in blob or "overloaded" in blob:
        return "Claude alcanzó el límite de uso. El texto original se conserva. Intente de nuevo en unos minutos."
    if exc is not None and status is None:
        nombre = type(exc).__name__.lower()
        if "timeout" in nombre or "timeout" in blob:
            return "Claude no respondió a tiempo. El texto original se conserva."
        return "No hubo conexión con el servicio de Claude. El texto original se conserva."
    seguro = _sin_secretos(detalle or tipo or (str(exc) if exc else ""))
    if seguro:
        return f"Claude no pudo redactar el texto: {seguro}. El texto original se conserva."
    return "Claude no pudo redactar el texto. El texto original se conserva."


def texto_desde_respuesta_redaccion(payload: Any) -> str:
    partes = payload.get("content") if isinstance(payload, dict) else None
    if not isinstance(partes, list):
        return ""
    textos = []
    for parte in partes:
        if isinstance(parte, dict) and parte.get("type") in (None, "text") and parte.get("text"):
            textos.append(str(parte.get("text")))
    return "\n".join(textos).strip()


def redactar_texto(texto: str, modo: str, indicacion: str = "") -> str:
    import os
    import httpx

    original = (texto or "").strip()
    if not original:
        raise ValueError("No hay texto para redactar.")
    if len(original) > 8000:
        raise ValueError("El texto es demasiado largo para redactarlo.")
    api_key = (os.getenv("ANTHROPIC_API_KEY") or "").strip()
    if not api_key:
        _log.warning("sitio web redacción: ANTHROPIC_API_KEY ausente")
        raise ValueError("La llave de Claude no está cargada en el servidor. El texto original se conserva.")
    instrucciones = {
        "mejorar": "Mejora la redacción sin cambiar el sentido.",
        "corto": "Haz el texto más corto, sin perder el sentido.",
        "formal": "Haz el texto más formal, sin cambiar el sentido.",
    }
    pedido = instrucciones.get(modo) or instrucciones["mejorar"]
    extra = (indicacion or "").strip()
    prompt = (
        "Eres editor en español de la página institucional de ClaraCore, una empresa de tecnología para contratos de construcción. "
        "Conserva el tono institucional, el idioma español y el sentido. No inventes datos, cifras, clientes ni servicios. "
        "Devuelve solo el texto propuesto, sin comillas ni explicaciones.\n"
        f"Pedido: {pedido}\n"
    )
    if extra:
        prompt += f"Indicación adicional: {extra[:400]}\n"
    prompt += "\nTexto original:\n" + original
    try:
        res = httpx.post(
            "https://api.anthropic.com/v1/messages",
            headers={
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
            },
            json={
                "model": MODELO_REDACCION,
                "max_tokens": 1200,
                "messages": [{"role": "user", "content": prompt}],
            },
            timeout=40,
        )
    except Exception as exc:
        _log.warning(
            "sitio web redacción: sin respuesta de Claude modelo=%s llave_cargada=si error=%s",
            MODELO_REDACCION,
            type(exc).__name__,
        )
        raise ValueError(mensaje_error_redaccion(None, None, exc)) from exc
    try:
        payload = res.json()
    except Exception:
        payload = {}
    if res.status_code >= 400:
        mensaje = mensaje_error_redaccion(res.status_code, payload)
        error = payload.get("error") if isinstance(payload, dict) else None
        tipo = error.get("type") if isinstance(error, dict) else ""
        detalle = error.get("message") if isinstance(error, dict) else ""
        _log.warning(
            "sitio web redacción: Claude HTTP %s tipo=%s modelo=%s llave_cargada=si detalle=%s",
            res.status_code,
            tipo or "-",
            MODELO_REDACCION,
            _sin_secretos(detalle),
        )
        raise ValueError(mensaje)
    propuesto = texto_desde_respuesta_redaccion(payload)
    if not propuesto:
        _log.warning("sitio web redacción: respuesta vacía modelo=%s", MODELO_REDACCION)
        raise ValueError("Claude respondió sin texto. El texto original se conserva.")
    return propuesto


def texto_limpio(valor: Any, max_len: int = 4000) -> str:
    texto = "" if valor is None else str(valor).strip()
    if len(texto) > max_len:
        raise ValueError(f"El texto supera {max_len} caracteres.")
    return texto
