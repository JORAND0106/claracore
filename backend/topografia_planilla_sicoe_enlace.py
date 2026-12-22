"""Enlace planilla de tubería ↔ reporte de cantidades (SICOE Obra).

Reutiliza, sin estados nuevos ni cambios a la validación existente:

- Listado de ítems: ``GET /sicoe-obra/{contrato}/listado-precios-busqueda``
  (id, capitulo, item_numero, descripcion, unidad, precio_unitario).
- Pestaña Ítem/Registros: reporte ``estado = "No Revisados"`` cuando cada
  registro ya trae ``item_numero`` (la misma regla que asignar-ítem).
  ``"Sin Asignar Ítem"`` queda para registros creados a mano u otros orígenes.
- Sellado: niveles activos en ``Aprobado`` + ``_sicoe_aplicar_bloqueado_si_nivel_es_maximo``
  (``bloqueado``). El bloqueo de edición ya lo hace ``_registro_nivel_max_aprobado``.
- Reapertura de datos: la doble llave existente deja esos niveles en
  ``No Revisado`` y ``bloqueado`` en falso. Esta capa solo consulta ese resultado.
- Logs: ``campos_modificados`` ``{campo, anterior, nuevo}`` y snapshots
  ``valor_anterior`` / ``valor_nuevo`` (la trazabilidad ya arma Campo/Anterior/Nuevo).
- Permiso de asignar: crear o editar en «reporte de cantidades»
  (``_cargo_permiso_crear/editar_reporte_cantidades_user_id``). Desarrollador
  sigue el mismo atajo que la edición completa de SICOE.
- Alerta de ícono: ``IconoModuloConAlerta`` / ``cc-buzon-badge``.

El vínculo es el identificador del ítem de la línea (``item_listado_id``) junto
con el código estable ``cantidades:EXC`` / ``descuentos:DESC_A1``. No usa la
posición de la fila. Un registro creado a mano no entra en ``enlaces``.
"""
from __future__ import annotations

from typing import Any, Optional

from topografia_planilla_tuberia import (
    _meta_item_descuento,
    normalizar_origen_key_sicoe,
    origen_key_linea_sicoe,
    redondear_costo_directo_sicoe,
)

ESTADO_REPORTE_CON_ITEM = "No Revisados"
ESTADO_REPORTE_SIN_ITEM = "Sin Asignar Ítem"

CAMPOS_SYNC_REGISTRO = ("longitud", "ancho", "espesor", "cantidad_total")
META_ITEMS = "sicoe_items_por_linea"
META_DIMS = "sicoe_dims_por_linea"
META_LINKS = "sicoe_reportes"

_EPS = 0.001


def puede_asignar_item_cobro(
    *,
    es_desarrollador: bool = False,
    puede_crear: bool = False,
    puede_editar: bool = False,
) -> bool:
    """Quien crea o edita el reporte de cantidades (o Desarrollador)."""
    return bool(es_desarrollador or puede_crear or puede_editar)


def normalizar_item_asignado(raw: Any) -> Optional[dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    numero = str(raw.get("item_numero") or "").strip()
    if not numero:
        return None
    lid = raw.get("item_listado_id", raw.get("id"))
    item_id: Optional[int]
    try:
        item_id = int(lid) if lid is not None and str(lid).strip() != "" else None
    except (TypeError, ValueError):
        item_id = None
    vlr_raw = raw.get("precio_unitario", raw.get("vlr_unitario"))
    try:
        vlr = float(vlr_raw) if vlr_raw is not None and vlr_raw != "" else None
    except (TypeError, ValueError):
        vlr = None
    capitulo = str(raw.get("capitulo") or "").strip() or None
    descripcion = str(raw.get("descripcion") or raw.get("item_descripcion") or "").strip()
    unidad = str(raw.get("unidad") or "").strip() or None
    competencia = str(raw.get("competencia") or "").strip() or None
    return {
        "item_listado_id": item_id,
        "item_numero": numero,
        "descripcion": descripcion,
        "unidad": unidad,
        "precio_unitario": vlr,
        "capitulo": capitulo,
        "competencia": competencia,
    }


def normalizar_items_por_linea(raw: Any) -> dict[str, dict[str, Any]]:
    if not isinstance(raw, dict):
        return {}
    out: dict[str, dict[str, Any]] = {}
    for key, val in raw.items():
        origen = normalizar_origen_key_sicoe(key)
        item = normalizar_item_asignado(val)
        if origen and item:
            out[origen] = item
    return out


def items_desde_meta(meta: Any) -> dict[str, dict[str, Any]]:
    if not isinstance(meta, dict):
        return {}
    return normalizar_items_por_linea(meta.get(META_ITEMS))


def origen_padre_item(linea: dict[str, Any], tipo: Optional[str] = None) -> str:
    """Clave ``cantidades:CODIGO`` de la que sale el ítem de cobro de la línea."""
    tabla = str(linea.get("_origen_tabla") or "cantidades").strip().lower()
    codigo = str(linea.get("_origen_codigo") or "").strip().upper()
    if tabla != "descuentos":
        return f"cantidades:{codigo}" if codigo else ""
    padre = str(linea.get("_item_cant_codigo") or "").strip().upper()
    if not padre:
        padre = str(
            (_meta_item_descuento(codigo, str(tipo or "")) or {}).get("item_cant_codigo") or ""
        ).strip().upper()
    return f"cantidades:{padre}" if padre else ""


def item_de_linea(
    linea: dict[str, Any],
    items: dict[str, dict[str, Any]],
    tipo: Optional[str] = None,
) -> Optional[dict[str, Any]]:
    key = origen_padre_item(linea, tipo)
    if not key:
        return None
    return items.get(key)


def lineas_sin_item(
    lineas: list[dict[str, Any]],
    items: dict[str, dict[str, Any]],
    tipo: Optional[str] = None,
) -> list[dict[str, str]]:
    """Líneas con cantidad (las que ya vienen filtradas) sin ítem resuelto."""
    faltan: list[dict[str, str]] = []
    for linea in lineas or []:
        if not isinstance(linea, dict):
            continue
        if item_de_linea(linea, items, tipo):
            continue
        faltan.append({
            "origen": origen_key_linea_sicoe(linea),
            "nombre": str(linea.get("nombre") or linea.get("_origen_codigo") or "").strip(),
        })
    return faltan


def mensaje_faltan_items(faltan: list[dict[str, str]]) -> str:
    nombres = [f.get("nombre") or f.get("origen") or "línea" for f in faltan]
    lista = ", ".join(nombres[:8])
    extra = f" y {len(nombres) - 8} más" if len(nombres) > 8 else ""
    return (
        "Asigne el ítem de cobro en cada línea con cantidad antes de crear el reporte: "
        f"{lista}{extra}."
    )


def precio_listado_cap_item(
    listado_idx: Any,
    capitulo: Any,
    item_numero: Any,
) -> Optional[float]:
    """V.U. del listado para (capítulo, ítem). None si no hay fila o precio ≤ 0."""
    if not listado_idx or not item_numero:
        return None
    try:
        from sicoe_valor_canonico import cap_item_key, vu_listado_para_registro
    except ImportError:
        return None
    # Preferir el helper canónico (misma clave cap+ítem que el resto de SICOE).
    vu = vu_listado_para_registro(
        {"capitulo": capitulo, "item_numero": item_numero},
        listado_idx,
    )
    if vu is not None and float(vu) > 0:
        return float(vu)
    # Fallback si el índice usa precio_unitario crudo (main._listado_precios_vu_by_cap_item).
    k = cap_item_key(capitulo, item_numero)
    meta = listado_idx.get(k) if isinstance(listado_idx, dict) else None
    if not isinstance(meta, dict):
        return None
    for key in ("vlr_unitario", "precio_unitario"):
        raw = meta.get(key)
        try:
            val = float(raw) if raw is not None and raw != "" else None
        except (TypeError, ValueError):
            val = None
        if val is not None and val > 0:
            return val
    return None


def capitulo_para_precio_item(item: Optional[dict[str, Any]], capitulo_reporte: Any = None) -> str:
    """Capítulo con el que se busca el precio: el del ítem; si falta, el del reporte (legacy)."""
    if isinstance(item, dict):
        cap_item = str(item.get("capitulo") or "").strip()
        if cap_item:
            return cap_item
    return str(capitulo_reporte or "").strip()


def lineas_sin_precio(
    lineas: list[dict[str, Any]],
    items: dict[str, dict[str, Any]],
    capitulo_reporte: Any,
    listado_idx: Any,
    tipo: Optional[str] = None,
) -> list[dict[str, str]]:
    """Líneas con ítem cuyo (capítulo del ítem, ítem) no tiene precio en listado.

    La búsqueda usa el capítulo propio del ítem asignado (no el del reporte).
    El mismo código en otro capítulo no cuenta. Sin capítulo en el ítem, se
    usa el del reporte solo como respaldo de datos legacy.
    """
    faltan: list[dict[str, str]] = []
    # Un aviso por (capítulo, ítem): el mismo código en dos capítulos son dos precios.
    vistos: set[tuple[str, str]] = set()
    for linea in lineas or []:
        if not isinstance(linea, dict):
            continue
        item = item_de_linea(linea, items, tipo)
        if not item:
            continue
        numero = str(item.get("item_numero") or "").strip()
        if not numero:
            continue
        cap = capitulo_para_precio_item(item, capitulo_reporte)
        clave = (cap, numero)
        if clave in vistos:
            continue
        if precio_listado_cap_item(listado_idx, cap, numero) is not None:
            continue
        vistos.add(clave)
        faltan.append({
            "origen": origen_key_linea_sicoe(linea),
            "nombre": str(linea.get("nombre") or linea.get("_origen_codigo") or "").strip(),
            "item_numero": numero,
            "capitulo": cap,
        })
    return faltan


def mensaje_faltan_precios(faltan: list[dict[str, str]]) -> str:
    partes: list[str] = []
    for f in faltan:
        nom = f.get("nombre") or f.get("origen") or "línea"
        num = str(f.get("item_numero") or "").strip()
        partes.append(f"{nom} ({num})" if num else str(nom))
    lista = ", ".join(partes[:8])
    extra = f" y {len(partes) - 8} más" if len(partes) > 8 else ""
    return (
        "No se puede crear el reporte: faltan precios en el listado para "
        f"{lista}{extra}."
    )


def item_capitulo_distinto(item: dict[str, Any], capitulo_reporte: str) -> bool:
    cap_item = str(item.get("capitulo") or "").strip()
    cap_rep = str(capitulo_reporte or "").strip()
    if not cap_item or not cap_rep:
        return False
    return cap_item != cap_rep


def mensaje_item_capitulo_distinto(item: dict[str, Any], capitulo_reporte: str) -> str:
    """Mismo texto de siempre. Vacío cuando la regla no detecta diferencia."""
    if not isinstance(item, dict) or not item_capitulo_distinto(item, capitulo_reporte):
        return ""
    capitulo = str(capitulo_reporte or "").strip()
    return (
        f"El ítem {item.get('item_numero')} pertenece al capítulo "
        f"«{item.get('capitulo')}» y el reporte usa «{capitulo}»."
    )


def campos_item_en_registro(linea: dict[str, Any], item: dict[str, Any]) -> dict[str, Any]:
    """Campos de ítem para ``so_registros``. No toca niveles ni ``bloqueado``."""
    from sicoe_competencia_obligatoria import (
        MSG_COMPETENCIA_AL_ASIGNAR,
        sicoe_competencia_limpia,
    )

    comp = sicoe_competencia_limpia(item.get("competencia"))
    if not comp:
        raise ValueError(MSG_COMPETENCIA_AL_ASIGNAR)
    vlr = item.get("precio_unitario")
    data: dict[str, Any] = {
        "item_numero": item.get("item_numero"),
        "item_descripcion": item.get("descripcion") or None,
        "competencia": comp,
        "vlr_unitario": vlr,
    }
    cant = linea.get("cantidad_total")
    if cant is not None and vlr is not None:
        try:
            data["costo_directo"] = redondear_costo_directo_sicoe(float(cant) * float(vlr))
        except (TypeError, ValueError):
            pass
    return data


def _competencia_limpia(valor: Any) -> Optional[str]:
    from sicoe_competencia_obligatoria import sicoe_competencia_limpia

    return sicoe_competencia_limpia(valor)


def competencias_elegidas_limpias(raw: Any) -> dict[str, str]:
    """Mapa origen → competencia no vacía. Claves normalizadas «scope:CODIGO»."""
    if not isinstance(raw, dict):
        return {}
    out: dict[str, str] = {}
    for key, val in raw.items():
        origen = normalizar_origen_key_sicoe(key)
        comp = _competencia_limpia(val)
        if origen and comp:
            out[origen] = comp
    return out


def competencia_unica_listado(filas: Any, item: Optional[dict]) -> Optional[str]:
    """Competencia del Listado de Precios si hay un solo valor para ese ítem.

    Varias filas con competencias distintas no inventan ni eligen una.
    """
    if not isinstance(item, dict):
        return None
    rows = [r for r in (filas or []) if isinstance(r, dict)]
    lid = item.get("item_listado_id")
    candidatos = rows
    if lid is not None and str(lid).strip() != "":
        try:
            lid_i = int(lid)
        except (TypeError, ValueError):
            lid_i = None
        if lid_i is not None:
            por_id = [r for r in rows if _int_or_none(r.get("id")) == lid_i]
            if por_id:
                candidatos = por_id
    if candidatos is rows:
        numero = str(item.get("item_numero") or "").strip()
        cap = str(item.get("capitulo") or "").strip()
        if numero:
            candidatos = [
                r for r in rows
                if str(r.get("item_numero") or "").strip() == numero
                and (not cap or str(r.get("capitulo") or "").strip() == cap)
            ]
    comps: list[str] = []
    seen: set[str] = set()
    for r in candidatos:
        c = _competencia_limpia(r.get("competencia"))
        if not c or c in seen:
            continue
        seen.add(c)
        comps.append(c)
    if len(comps) == 1:
        return comps[0]
    return None


def _int_or_none(raw: Any) -> Optional[int]:
    try:
        if raw is None or str(raw).strip() == "":
            return None
        return int(raw)
    except (TypeError, ValueError):
        return None


def resolver_competencias_por_linea(
    lineas: list[dict[str, Any]],
    items: dict[str, dict[str, Any]],
    *,
    tipo: Optional[str] = None,
    elegidas: Optional[dict[str, str]] = None,
    listado_por_item_id: Optional[dict[int, Optional[str]]] = None,
) -> tuple[dict[str, str], list[dict[str, str]]]:
    """Competencia de cada línea. El descuento hereda la de su línea padre.

    Orden: elección del usuario; si no hay, la del Listado de Precios del ítem.
    """
    elegidas = elegidas or {}
    listado_por_item_id = listado_por_item_id or {}
    resueltas: dict[str, str] = {}
    faltan: list[dict[str, str]] = []

    def _propia(origen: str, item: Optional[dict]) -> Optional[str]:
        if origen in elegidas:
            return elegidas[origen]
        if isinstance(item, dict):
            lid = _int_or_none(item.get("item_listado_id"))
            if lid is not None and lid in listado_por_item_id:
                return _competencia_limpia(listado_por_item_id.get(lid))
            return _competencia_limpia(item.get("competencia"))
        return None

    # Primero las líneas de cantidad (origen de la herencia).
    for linea in lineas or []:
        if not isinstance(linea, dict):
            continue
        origen = origen_key_linea_sicoe(linea)
        tabla = str(linea.get("_origen_tabla") or "cantidades").strip().lower()
        if tabla == "descuentos":
            continue
        item = item_de_linea(linea, items, tipo)
        comp = _propia(origen, item)
        if comp:
            resueltas[origen] = comp
        else:
            faltan.append({
                "origen": origen,
                "nombre": str(linea.get("nombre") or linea.get("_origen_codigo") or origen).strip(),
            })

    for linea in lineas or []:
        if not isinstance(linea, dict):
            continue
        tabla = str(linea.get("_origen_tabla") or "cantidades").strip().lower()
        if tabla != "descuentos":
            continue
        origen = origen_key_linea_sicoe(linea)
        padre = origen_padre_item(linea, tipo)
        comp = resueltas.get(padre) if padre else None
        if not comp and padre:
            # El padre puede no estar en `lineas` si su cantidad quedó en 0.
            item_padre = items.get(padre) if isinstance(items, dict) else None
            comp = _propia(padre, item_padre)
        if comp:
            resueltas[origen] = comp
        else:
            faltan.append({
                "origen": origen,
                "nombre": str(linea.get("nombre") or linea.get("_origen_codigo") or origen).strip(),
            })
    return resueltas, faltan


def mensaje_faltan_competencias(faltan: list[dict[str, str]]) -> str:
    nombres = [f.get("nombre") or f.get("origen") or "línea" for f in (faltan or [])]
    lista = ", ".join(nombres[:8])
    extra = f" y {len(nombres) - 8} más" if len(nombres) > 8 else ""
    return f"Falta competencia en: {lista}{extra}."


def signo_linea(linea: dict[str, Any]) -> int:
    try:
        cant = float(linea.get("cantidad_total"))
    except (TypeError, ValueError):
        return 1
    return -1 if cant < 0 else 1


def construir_enlace(
    linea: dict[str, Any],
    item: dict[str, Any],
    *,
    registro_id: Optional[int] = None,
    numero_registro: Optional[int] = None,
) -> dict[str, Any]:
    """Identidad del vínculo: ítem de la línea + origen estable, no la posición."""
    return {
        "origen": origen_key_linea_sicoe(linea),
        "item_listado_id": item.get("item_listado_id"),
        "item_numero": item.get("item_numero"),
        "registro_id": registro_id,
        "numero_registro": numero_registro,
        "signo": signo_linea(linea),
    }


def registro_esta_enlazado(enlaces: Any, registro_id: Any) -> bool:
    try:
        rid = int(registro_id)
    except (TypeError, ValueError):
        return False
    for en in enlaces or []:
        if not isinstance(en, dict):
            continue
        try:
            if int(en.get("registro_id")) == rid:
                return True
        except (TypeError, ValueError):
            continue
    return False


def enlaces_de_meta(meta: Any) -> list[dict[str, Any]]:
    if not isinstance(meta, dict):
        return []
    raw = meta.get(META_LINKS)
    if not isinstance(raw, list):
        return []
    out: list[dict[str, Any]] = []
    for link in raw:
        if not isinstance(link, dict):
            continue
        for en in link.get("enlaces") or []:
            if isinstance(en, dict) and en.get("registro_id") is not None:
                out.append(dict(en))
    return out


def _num(v: Any, ndigits: int) -> Optional[float]:
    if v is None or v == "":
        return None
    try:
        return round(float(v), ndigits)
    except (TypeError, ValueError):
        return None


def _igual(a: Any, b: Any, ndigits: int = 2) -> bool:
    aa, bb = _num(a, ndigits), _num(b, ndigits)
    if aa is None and bb is None:
        return True
    if aa is None or bb is None:
        return False
    return abs(aa - bb) <= _EPS


def diff_campos_sync(anterior: dict[str, Any], nuevo: dict[str, Any]) -> list[dict[str, Any]]:
    """Solo dimensiones y cantidad. Misma forma Campo/Anterior/Nuevo de SICOE."""
    cambios: list[dict[str, Any]] = []
    for campo in CAMPOS_SYNC_REGISTRO:
        nd = 2 if campo == "cantidad_total" else 3
        if campo not in nuevo:
            continue
        if _igual(anterior.get(campo), nuevo.get(campo), nd):
            continue
        cambios.append({
            "campo": campo,
            "anterior": anterior.get(campo),
            "nuevo": nuevo.get(campo),
        })
    return cambios


def snapshots_de_diff(cambios: list[dict[str, Any]]) -> tuple[dict[str, Any], dict[str, Any]]:
    antes: dict[str, Any] = {}
    despues: dict[str, Any] = {}
    for c in cambios or []:
        campo = str(c.get("campo") or "")
        if not campo:
            continue
        antes[campo] = c.get("anterior")
        despues[campo] = c.get("nuevo")
    return antes, despues


def detalle_sync_log(
    cambios: list[dict[str, Any]],
    *,
    origen_cambio: str,
    planilla_id: Any = None,
    reporte_id: Any = None,
    registro_id: Any = None,
    item_numero: Any = None,
) -> dict[str, Any]:
    return {
        "origen_cambio": origen_cambio,
        "planilla_id": planilla_id,
        "reporte_id": reporte_id,
        "registro_id": registro_id,
        "item_numero": item_numero,
        "campos_modificados": cambios,
    }


def registro_esta_sellado(row: Optional[dict], campo_nivel_max: str) -> bool:
    """Nivel máximo en Aprobado. Misma lectura que ``_registro_nivel_max_aprobado``."""
    if not isinstance(row, dict) or not campo_nivel_max:
        return False
    return str(row.get(campo_nivel_max) or "").strip() == "Aprobado"


def payload_sellado_registro(
    niveles: list[int],
    uid: Optional[int],
    now: str,
) -> dict[str, Any]:
    """Niveles activos en Aprobado. ``bloqueado`` lo confirma el helper de SICOE."""
    update: dict[str, Any] = {}
    for n in niveles or []:
        try:
            ni = int(n)
        except (TypeError, ValueError):
            continue
        if not 1 <= ni <= 6:
            continue
        update[f"nivel{ni}_estado"] = "Aprobado"
        update[f"nivel{ni}_usuario_id"] = uid
        update[f"nivel{ni}_fecha"] = now
    update["bloqueado"] = True
    return update


def puede_reabrir_para_editar(
    registros: list[Optional[dict]],
    campo_nivel_max: str,
) -> tuple[bool, str]:
    """True solo si ningún registro enlazado sigue sellado en el nivel máximo."""
    for row in registros or []:
        if registro_esta_sellado(row, campo_nivel_max):
            return False, (
                "Para reabrir la planilla, revierta primero los registros enlazados "
                "con la doble llave de SICOE Obra. Mientras estén sellados en el "
                "nivel máximo de validación no se pueden modificar."
            )
    return True, ""


def fusionar_meta_cliente(db_meta: Any, client_meta: Any) -> dict[str, Any]:
    """El formulario actualiza ítems y el resto de la cabecera.

    Vínculos, alertas y dimensiones empujadas desde el reporte quedan en el
    servidor: un guardado con la meta que tenía abierta la pantalla no los pisa.
    """
    base = dict(db_meta) if isinstance(db_meta, dict) else {}
    incoming = dict(client_meta) if isinstance(client_meta, dict) else {}
    merged = {**base, **incoming}
    if META_LINKS in base:
        merged[META_LINKS] = base[META_LINKS]
    if META_DIMS in base:
        merged[META_DIMS] = base[META_DIMS]
    if META_ITEMS in incoming:
        merged[META_ITEMS] = normalizar_items_por_linea(incoming.get(META_ITEMS))
    return merged


def items_cambiaron(antes: Any, despues: Any) -> bool:
    return normalizar_items_por_linea(antes) != normalizar_items_por_linea(despues)


def _natural_de(calculo: dict, origen: str) -> dict[str, Any]:
    tabla, _, codigo = str(origen or "").partition(":")
    codigo = codigo.upper()
    if tabla == "cantidades":
        for n in calculo.get("netos") or []:
            if str(n.get("codigo") or "").upper() == codigo:
                return {
                    "long": n.get("long"),
                    "ancho": n.get("ancho"),
                    "espesor": n.get("espesor"),
                    "cantidad": n.get("bruto"),
                }
        return {}
    fuentes = list(calculo.get("descuentos") or [])
    fuentes += list(calculo.get("descuentos_volumen_detalle") or [])
    for d in fuentes:
        if str(d.get("codigo") or "").upper() == codigo:
            return {
                "long": d.get("long"),
                "ancho": d.get("ancho"),
                "espesor": d.get("espesor"),
                "cantidad": d.get("cantidad"),
            }
    return {}


def override_vigente(ov: Any, natural: dict[str, Any]) -> bool:
    """El empuje del reporte sigue vigente mientras la planilla no cambie la base."""
    if not isinstance(ov, dict):
        return False
    base = ov.get("base")
    if not isinstance(base, dict):
        return True
    for k in ("long", "ancho", "espesor", "cantidad"):
        if k not in base:
            continue
        if not _igual(base.get(k), natural.get(k), 2):
            return False
    return True


def _aplicar_neto(row: dict[str, Any], ov: dict[str, Any]) -> dict[str, Any]:
    nuevo = dict(row)
    for k in ("long", "ancho", "espesor"):
        if ov.get(k) is not None:
            nuevo[k] = _num(ov.get(k), 2)
    if ov.get("cantidad") is None:
        return nuevo
    nuevo_bruto = _num(ov.get("cantidad"), 2)
    viejo_bruto = _num(row.get("bruto"), 2)
    viejo_neto = _num(row.get("neto"), 2)
    if viejo_bruto is None:
        viejo_bruto = viejo_neto if viejo_neto is not None else 0.0
    if viejo_neto is None:
        viejo_neto = viejo_bruto
    delta = float(nuevo_bruto or 0) - float(viejo_bruto or 0)
    nuevo["bruto"] = nuevo_bruto
    nuevo["neto"] = round(float(viejo_neto or 0) + delta, 2)
    return nuevo


def _aplicar_descuento(row: dict[str, Any], ov: dict[str, Any]) -> dict[str, Any]:
    nuevo = dict(row)
    for k in ("long", "ancho", "espesor"):
        if ov.get(k) is not None:
            nuevo[k] = _num(ov.get(k), 2)
    if ov.get("cantidad") is not None:
        cant = _num(ov.get("cantidad"), 2)
        nuevo["cantidad"] = abs(cant) if cant is not None else cant
    return nuevo


def aplicar_dims_enlace(calculo: Optional[dict], dims: Any) -> dict[str, Any]:
    """Aplica overrides solo donde la base de la planilla no cambió.

    Sin mapa, o con claves cuya base ya no coincide, el cálculo queda igual.
    """
    if not isinstance(calculo, dict):
        return {}
    if not isinstance(dims, dict) or not dims:
        return calculo
    netos = []
    for n in calculo.get("netos") or []:
        if not isinstance(n, dict):
            netos.append(n)
            continue
        key = f"cantidades:{str(n.get('codigo') or '').upper()}"
        ov = dims.get(key)
        natural = _natural_de(calculo, key)
        if isinstance(ov, dict) and override_vigente(ov, natural):
            netos.append(_aplicar_neto(n, ov))
        else:
            netos.append(n)
    descuentos = []
    for d in calculo.get("descuentos") or []:
        if not isinstance(d, dict):
            descuentos.append(d)
            continue
        key = f"descuentos:{str(d.get('codigo') or '').upper()}"
        ov = dims.get(key)
        natural = _natural_de(calculo, key)
        if isinstance(ov, dict) and override_vigente(ov, natural):
            descuentos.append(_aplicar_descuento(d, ov))
        else:
            descuentos.append(d)
    volumen = []
    for d in calculo.get("descuentos_volumen_detalle") or []:
        if not isinstance(d, dict):
            volumen.append(d)
            continue
        key = f"descuentos:{str(d.get('codigo') or '').upper()}"
        ov = dims.get(key)
        natural = _natural_de(calculo, key)
        if isinstance(ov, dict) and override_vigente(ov, natural):
            volumen.append(_aplicar_descuento(d, ov))
        else:
            volumen.append(d)
    out = dict(calculo)
    out["netos"] = netos
    out["descuentos"] = descuentos
    out["descuentos_volumen_detalle"] = volumen
    out["descuentos_altura_detalle"] = volumen
    return out


def override_desde_registro(
    registro: dict[str, Any],
    *,
    signo: int,
    natural: dict[str, Any],
) -> dict[str, Any]:
    """Dimensiones y cantidad del registro → fila de la planilla, con base natural."""
    cant = registro.get("cantidad_total")
    try:
        cant_f = float(cant) if cant is not None and cant != "" else None
    except (TypeError, ValueError):
        cant_f = None
    if cant_f is not None and int(signo) < 0:
        cant_f = abs(cant_f)
    return {
        "long": registro.get("longitud"),
        "ancho": registro.get("ancho"),
        "espesor": registro.get("espesor"),
        "cantidad": None if cant_f is None else round(cant_f, 2),
        "base": {
            "long": natural.get("long"),
            "ancho": natural.get("ancho"),
            "espesor": natural.get("espesor"),
            "cantidad": natural.get("cantidad"),
        },
    }


def codigo_manual_de_origen(origen: str) -> Optional[str]:
    """EXC_ROC / OTROS / DESC_OTROS / origen de DESC_VOL_* viven en overrides manuales."""
    tabla, _, codigo = str(origen or "").partition(":")
    codigo = codigo.upper()
    if codigo.startswith("DESC_VOL_"):
        return codigo[len("DESC_VOL_"):]
    if tabla == "cantidades" and (codigo == "EXC_ROC" or codigo.startswith("OTROS")):
        return codigo
    if tabla == "descuentos" and codigo.startswith("DESC_OTROS"):
        return codigo
    return None


def patch_manual_desde_override(
    manuales: Any,
    codigo: str,
    ov: dict[str, Any],
) -> list[dict[str, Any]]:
    """Escribe Long/Ancho/Espesor en la lista manual, conservando el resto."""
    cod = str(codigo or "").upper()
    lista = [dict(x) for x in (manuales or []) if isinstance(x, dict)]
    idx = next(
        (i for i, x in enumerate(lista) if str(x.get("codigo") or "").upper() == cod),
        -1,
    )
    base = dict(lista[idx]) if idx >= 0 else {"codigo": cod}
    for k in ("long", "ancho", "espesor"):
        if ov.get(k) is not None:
            base[k] = ov.get(k)
    base["codigo"] = cod
    if idx >= 0:
        lista[idx] = base
    else:
        lista.append(base)
    return lista


def enlace_coincide_item(enlace: dict[str, Any], item: Optional[dict[str, Any]]) -> bool:
    """El vínculo sigue al ítem asignado, no a la fila."""
    if not isinstance(enlace, dict):
        return False
    eid = enlace.get("item_listado_id")
    if eid is None or item is None:
        return True
    try:
        return int(eid) == int(item.get("item_listado_id"))
    except (TypeError, ValueError):
        return str(eid) == str(item.get("item_listado_id") or "")


def marcar_alerta_link(link: dict[str, Any], now: str) -> dict[str, Any]:
    out = dict(link)
    out["alerta_sync_at"] = now
    return out


def limpiar_alerta_link(link: dict[str, Any]) -> dict[str, Any]:
    out = dict(link)
    out.pop("alerta_sync_at", None)
    return out


def planilla_tiene_alerta_sync(planilla: Optional[dict]) -> bool:
    if not isinstance(planilla, dict):
        return False
    meta = planilla.get("meta_cabecera") if isinstance(planilla.get("meta_cabecera"), dict) else {}
    links = meta.get(META_LINKS)
    if not isinstance(links, list):
        return False
    return any(isinstance(lk, dict) and lk.get("alerta_sync_at") for lk in links)


def contar_planillas_con_alerta_sync(planillas: list[dict]) -> int:
    return sum(1 for p in planillas or [] if planilla_tiene_alerta_sync(p))
