"""Carga masiva matricial de horarios de personal (solo rol Desarrollador).

Escribe únicamente filas de asistencia/personal de la Bitácora de cada día.
Reutiliza el cálculo de horas extra y la clasificación de tipos de la Bitácora.
No altera las reglas de bloqueo del flujo normal.
"""
from __future__ import annotations

import logging
import time
import uuid
from datetime import date, timedelta
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from bitacora_he_clasificacion import clasificar_tiempo_extra
from bitacora_horario import (
    calcular_horas_extra,
    get_horario_contrato,
    normalize_horario,
)
from bitacora_novedades_personal import clave_persona_novedad, etiqueta_novedad

_log = logging.getLogger("claracore.bitacora.carga_horarios")

MSG_SOLO_DESARROLLADOR = "Solo el rol Desarrollador puede usar la carga masiva de horarios."
MAX_DIAS_PERIODO = 186
EMPRESA_SIN_NOMBRE = "Sin empresa"

_MIG = "20261222010000_bitacora_carga_horarios.sql"


def clave_empresa(nombre: Any) -> str:
    s = " ".join(str(nombre or "").strip().lower().split())
    return s or "__sin_empresa__"


def nombre_empresa(nombre: Any) -> str:
    s = str(nombre or "").strip()
    return s or EMPRESA_SIN_NOMBRE


def _parse_iso(val: Any) -> Optional[date]:
    s = str(val or "").strip()[:10]
    try:
        return date.fromisoformat(s)
    except ValueError:
        return None


def rango_fechas(fecha_desde: Any, fecha_hasta: Any) -> List[str]:
    d0 = _parse_iso(fecha_desde)
    d1 = _parse_iso(fecha_hasta)
    if not d0 or not d1:
        raise ValueError("Indique fecha de inicio y fecha de fin (AAAA-MM-DD).")
    if d1 < d0:
        raise ValueError("La fecha de fin no puede ser anterior a la de inicio.")
    n = (d1 - d0).days + 1
    if n > MAX_DIAS_PERIODO:
        raise ValueError(f"El periodo no puede superar {MAX_DIAS_PERIODO} días.")
    return [(d0 + timedelta(days=i)).isoformat() for i in range(n)]


def parse_hhmm(raw: Any) -> Optional[str]:
    s = str(raw or "").strip()
    if not s:
        return None
    s = s.replace(".", ":").replace(" ", "")
    if s.isdigit() and len(s) in (3, 4):
        s = s.zfill(4)
        s = f"{s[:2]}:{s[2:]}"
    parts = s.split(":")
    if len(parts) < 2:
        return None
    try:
        h = int(parts[0])
        m = int(parts[1][:2])
    except (TypeError, ValueError):
        return None
    if h > 23 or m > 59 or h < 0 or m < 0:
        return None
    return f"{h:02d}:{m:02d}"


def celda_vacia(celda: Optional[dict]) -> bool:
    if not isinstance(celda, dict):
        return True
    return not parse_hhmm(celda.get("hora_ingreso")) and not parse_hhmm(celda.get("hora_salida"))


def _tid(row: Any) -> Optional[int]:
    if not isinstance(row, dict):
        return None
    raw = row.get("rrhh_trabajador_id")
    if raw in (None, ""):
        return None
    try:
        return int(raw)
    except (TypeError, ValueError):
        return None


def _norm_tramo(value: Any) -> Optional[str]:
    from bitacora_service import _normalize_tramo

    return _normalize_tramo(value)


def horario_de_diario(diario: Optional[dict], horario_contrato: dict) -> dict:
    if isinstance(diario, dict) and diario.get("horario_aplicado"):
        return normalize_horario(diario.get("horario_aplicado"))
    return normalize_horario(horario_contrato)


def calcular_celda(
    *,
    hora_ingreso: Any,
    hora_salida: Any,
    fecha: str,
    horario: dict,
) -> dict:
    ingreso = parse_hhmm(hora_ingreso)
    salida = parse_hhmm(hora_salida)
    if not ingreso or not salida:
        return {
            "hora_ingreso": ingreso or "",
            "hora_salida": salida or "",
            "horas_extra": 0.0,
            "extra_diurna": 0.0,
            "extra_nocturna": 0.0,
            "extra_festiva_diurna": 0.0,
            "extra_festiva_nocturna": 0.0,
            "incompleta": True,
        }
    extra = calcular_horas_extra(
        hora_ingreso=ingreso,
        hora_salida=salida,
        horario=horario,
        fecha=fecha,
    )
    buckets = clasificar_tiempo_extra(
        hora_ingreso=ingreso,
        hora_salida=salida,
        fecha=fecha,
        horario=horario,
        total_extra=extra,
    )
    return {
        "hora_ingreso": ingreso,
        "hora_salida": salida,
        "horas_extra": extra,
        "incompleta": False,
        **buckets,
    }


def snapshot_horario_fila(row: Optional[dict]) -> Optional[dict]:
    if not isinstance(row, dict):
        return None
    ingreso = parse_hhmm(row.get("hora_ingreso")) or ""
    salida = parse_hhmm(row.get("hora_salida")) or ""
    if not ingreso and not salida:
        return None
    return {
        "hora_ingreso": ingreso,
        "hora_salida": salida,
        "tramo": _norm_tramo(row.get("tramo")) or "",
        "justificacion_horas_extra": str(row.get("justificacion_horas_extra") or "").strip(),
    }


def mismo_horario(a: Optional[dict], b: Optional[dict]) -> bool:
    if not a and not b:
        return True
    if not a or not b:
        return False
    return (
        (parse_hhmm(a.get("hora_ingreso")) or "") == (parse_hhmm(b.get("hora_ingreso")) or "")
        and (parse_hhmm(a.get("hora_salida")) or "") == (parse_hhmm(b.get("hora_salida")) or "")
        and (_norm_tramo(a.get("tramo")) or "") == (_norm_tramo(b.get("tramo")) or "")
        and str(a.get("justificacion_horas_extra") or "").strip()
        == str(b.get("justificacion_horas_extra") or "").strip()
    )


def indexar_asistencia(asistencia: Any) -> Dict[int, List[dict]]:
    out: Dict[int, List[dict]] = {}
    for row in asistencia or []:
        tid = _tid(row)
        if tid is None:
            continue
        out.setdefault(tid, []).append(row)
    return out


def fila_matriz_existente(rows: Sequence[dict], tramo_pref: str = "") -> Optional[dict]:
    if not rows:
        return None
    pref = _norm_tramo(tramo_pref) or ""
    if pref:
        for r in rows:
            if (_norm_tramo(r.get("tramo")) or "") == pref:
                return r
    return rows[0]


def novedad_de(diario: Optional[dict], tid: int) -> Optional[dict]:
    if not isinstance(diario, dict):
        return None
    key = f"rrhh:{tid}"
    for n in diario.get("novedades_personal") or []:
        if clave_persona_novedad(n) == key:
            return n
    return None


def planificar_carga(
    *,
    colaboradores: Sequence[dict],
    diarios_por_fecha: Dict[str, dict],
    celdas: Sequence[dict],
    fechas: Sequence[str],
    horario_contrato: dict,
    hoy: date,
    confirmar_conflictos: bool = False,
) -> dict:
    """Arma vista previa y el plan de escritura. No toca la base."""
    by_id = {}
    for c in colaboradores or []:
        tid = _tid({"rrhh_trabajador_id": c.get("id")}) or _tid(c)
        if tid is None:
            try:
                tid = int(c.get("id"))
            except (TypeError, ValueError):
                continue
        by_id[tid] = c

    deseado: Dict[Tuple[int, str], dict] = {}
    errores: List[str] = []
    for raw in celdas or []:
        if not isinstance(raw, dict):
            continue
        try:
            tid = int(raw.get("rrhh_trabajador_id"))
        except (TypeError, ValueError):
            errores.append("Hay una celda sin colaborador válido.")
            continue
        fecha = str(raw.get("fecha") or "")[:10]
        if tid not in by_id:
            errores.append(f"El colaborador #{tid} no pertenece a la empresa o no está activo.")
            continue
        if fecha not in fechas:
            errores.append(f"La fecha {fecha} está fuera del periodo.")
            continue
        if celda_vacia(raw):
            continue
        ingreso = parse_hhmm(raw.get("hora_ingreso"))
        salida = parse_hhmm(raw.get("hora_salida"))
        if not ingreso or not salida:
            errores.append(
                f"{by_id[tid].get('nombre') or tid} · {fecha}: indique entrada y salida."
            )
            continue
        deseado[(tid, fecha)] = {
            "rrhh_trabajador_id": tid,
            "fecha": fecha,
            "hora_ingreso": ingreso,
            "hora_salida": salida,
            "tramo": _norm_tramo(raw.get("tramo")) or "",
            "justificacion_horas_extra": str(raw.get("justificacion_horas_extra") or "").strip(),
        }

    pendientes: List[dict] = []
    conflictos: List[dict] = []
    cambios: List[dict] = []
    he_tot = {
        "extra_diurna": 0.0,
        "extra_nocturna": 0.0,
        "extra_festiva_diurna": 0.0,
        "extra_festiva_nocturna": 0.0,
        "tiempo_extra": 0.0,
    }
    dias_crear: set = set()
    dias_modificar: set = set()
    filas_cambio = 0
    fechas_set = set(fechas)

    # Estado actual de cada colaborador × día del periodo.
    actual: Dict[Tuple[int, str], Optional[dict]] = {}
    for tid in by_id:
        for fecha in fechas:
            diario = diarios_por_fecha.get(fecha)
            rows = indexar_asistencia((diario or {}).get("asistencia_colaboradores")).get(tid) or []
            actual[(tid, fecha)] = snapshot_horario_fila(fila_matriz_existente(rows))

    claves = set(actual) | set(deseado)
    for tid, fecha in sorted(claves, key=lambda x: (x[1], x[0])):
        if fecha not in fechas_set or tid not in by_id:
            continue
        prev = actual.get((tid, fecha))
        nxt = deseado.get((tid, fecha))
        diario = diarios_por_fecha.get(fecha)
        persona = by_id[tid]
        nombre = str(persona.get("nombre") or f"#{tid}")

        if nxt is None:
            if prev is None:
                continue
            # Vaciar un día que sí estaba reportado.
            cambios.append({
                "accion": "quitar",
                "rrhh_trabajador_id": tid,
                "nombre": nombre,
                "fecha": fecha,
                "anterior": prev,
                "nuevo": None,
                "bloqueado": _diario_bloqueado(diario),
                "crea_dia": diario is None,
            })
            filas_cambio += 1
            if diario is None:
                dias_crear.add(fecha)
            else:
                dias_modificar.add(fecha)
            continue

        fecha_d = _parse_iso(fecha)
        if fecha_d and fecha_d > hoy:
            errores.append(f"{nombre} · {fecha}: no se puede cargar una fecha futura.")
            continue

        nov = novedad_de(diario, tid)
        if nov:
            conflictos.append({
                "rrhh_trabajador_id": tid,
                "nombre": nombre,
                "fecha": fecha,
                "tipo": nov.get("tipo"),
                "etiqueta": etiqueta_novedad(nov.get("tipo")),
                "anterior": prev,
                "nuevo": {
                    "hora_ingreso": nxt.get("hora_ingreso"),
                    "hora_salida": nxt.get("hora_salida"),
                    "tramo": nxt.get("tramo"),
                    "justificacion_horas_extra": nxt.get("justificacion_horas_extra") or "",
                },
            })
            if not confirmar_conflictos:
                continue

        if not nxt.get("tramo"):
            pendientes.append({
                "rrhh_trabajador_id": tid,
                "nombre": nombre,
                "fecha": fecha,
                "motivo": "tramo",
            })
            continue

        horario = horario_de_diario(diario, horario_contrato)
        calc = calcular_celda(
            hora_ingreso=nxt["hora_ingreso"],
            hora_salida=nxt["hora_salida"],
            fecha=fecha,
            horario=horario,
        )
        just = nxt.get("justificacion_horas_extra") or ""
        if calc["horas_extra"] > 0 and not just:
            pendientes.append({
                "rrhh_trabajador_id": tid,
                "nombre": nombre,
                "fecha": fecha,
                "motivo": "justificacion",
                "horas_extra": calc["horas_extra"],
            })
            continue
        if calc["horas_extra"] <= 0:
            just = ""
            nxt = {**nxt, "justificacion_horas_extra": ""}

        nuevo_snap = {
            "hora_ingreso": nxt["hora_ingreso"],
            "hora_salida": nxt["hora_salida"],
            "tramo": nxt["tramo"],
            "justificacion_horas_extra": just,
        }
        if mismo_horario(prev, nuevo_snap):
            for k in he_tot:
                he_tot[k] = round(he_tot[k] + float(calc.get(k) or 0), 2)
            continue

        for k in he_tot:
            he_tot[k] = round(he_tot[k] + float(calc.get(k) or 0), 2)
        accion = "crear" if prev is None else "modificar"
        cambios.append({
            "accion": accion,
            "rrhh_trabajador_id": tid,
            "nombre": nombre,
            "fecha": fecha,
            "anterior": prev,
            "nuevo": nuevo_snap,
            "calculo": calc,
            "bloqueado": _diario_bloqueado(diario),
            "crea_dia": diario is None,
            "colaborador": persona,
        })
        filas_cambio += 1
        if diario is None:
            dias_crear.add(fecha)
        else:
            dias_modificar.add(fecha)

    # Totales de HE solo de celdas que se van a escribir (incluye sin cambio ya sumadas).
    # Recalcular HE de las celdas deseadas aplicables, para la vista previa.
    he_prev = {
        "extra_diurna": 0.0,
        "extra_nocturna": 0.0,
        "extra_festiva_diurna": 0.0,
        "extra_festiva_nocturna": 0.0,
        "tiempo_extra": 0.0,
    }
    conflicto_keys = {(c["rrhh_trabajador_id"], c["fecha"]) for c in conflictos}
    pendiente_keys = {(p["rrhh_trabajador_id"], p["fecha"]) for p in pendientes}
    for (tid, fecha), nxt in deseado.items():
        if (tid, fecha) in pendiente_keys:
            continue
        if (tid, fecha) in conflicto_keys and not confirmar_conflictos:
            continue
        diario = diarios_por_fecha.get(fecha)
        calc = calcular_celda(
            hora_ingreso=nxt["hora_ingreso"],
            hora_salida=nxt["hora_salida"],
            fecha=fecha,
            horario=horario_de_diario(diario, horario_contrato),
        )
        for k in he_prev:
            he_prev[k] = round(he_prev[k] + float(calc.get(k) or 0), 2)

    puede = (
        not errores
        and not pendientes
        and (confirmar_conflictos or not conflictos)
        and filas_cambio > 0
    )
    return {
        "puede_aplicar": puede,
        "dias_crear": len(dias_crear),
        "dias_modificar": len(dias_modificar),
        "fechas_crear": sorted(dias_crear),
        "fechas_modificar": sorted(dias_modificar),
        "filas_personal": filas_cambio,
        "horas_extra": he_prev,
        "pendientes": pendientes,
        "conflictos": conflictos,
        "errores": errores,
        "cambios": cambios,
        "dias_bloqueados": sorted({
            c["fecha"] for c in cambios if c.get("bloqueado")
        }),
    }


def _diario_bloqueado(diario: Optional[dict]) -> bool:
    if not isinstance(diario, dict):
        return False
    if str(diario.get("estado") or "").strip().lower() == "cerrado":
        return True
    try:
        from bitacora_service import _debe_autocerrar

        return bool(_debe_autocerrar(diario))
    except Exception:
        return False


def aplicar_cambios_en_asistencia(
    asistencia: Sequence[dict],
    cambios_dia: Sequence[dict],
    *,
    horario: dict,
    fecha: str,
) -> List[dict]:
    """Devuelve la asistencia del día con solo las filas de la carga tocadas."""
    from bitacora_service import _normalizar_asistencia_colaboradores

    rows = [dict(r) for r in (asistencia or []) if isinstance(r, dict)]
    for cam in cambios_dia:
        tid = int(cam["rrhh_trabajador_id"])
        idxs = [i for i, r in enumerate(rows) if _tid(r) == tid]
        if cam["accion"] == "quitar":
            # Quita las filas de ese colaborador ese día (la matriz representa su jornada).
            rows = [r for r in rows if _tid(r) != tid]
            continue
        nuevo = cam.get("nuevo") or {}
        persona = cam.get("colaborador") or {}
        calc = cam.get("calculo") or calcular_celda(
            hora_ingreso=nuevo.get("hora_ingreso"),
            hora_salida=nuevo.get("hora_salida"),
            fecha=fecha,
            horario=horario,
        )
        base = dict(rows[idxs[0]]) if idxs else {}
        fila = {
            **base,
            "rrhh_trabajador_id": tid,
            "nombre": persona.get("nombre") or base.get("nombre") or cam.get("nombre") or "",
            "documento_tipo": persona.get("tipo_documento") or base.get("documento_tipo") or "CC",
            "documento_numero": persona.get("numero_documento") or base.get("documento_numero") or "",
            "cargo": persona.get("cargo_aspira") or base.get("cargo") or "",
            "subcontratista_id": persona.get("empresa_subcontratista_id", base.get("subcontratista_id")),
            "subcontratista_nombre": persona.get("empresa_nombre") or base.get("subcontratista_nombre") or "",
            "estado": str(persona.get("estado") or base.get("estado") or "activo").lower(),
            "hora_ingreso": nuevo.get("hora_ingreso"),
            "hora_salida": nuevo.get("hora_salida"),
            "tramo": nuevo.get("tramo"),
            "horas_extra": calc.get("horas_extra") or 0,
            "justificacion_horas_extra": (
                nuevo.get("justificacion_horas_extra") or ""
                if (calc.get("horas_extra") or 0) > 0
                else ""
            ),
            "origen": "rrhh",
        }
        if idxs:
            rows[idxs[0]] = fila
            # Si había filas extra del mismo colaborador (otro tramo), se conservan
            # salvo que la celda de la matriz sea la jornada única reportada.
            # La matriz muestra una fila por colaborador: al aplicar, queda una sola.
            extra = set(idxs[1:])
            if extra:
                rows = [r for i, r in enumerate(rows) if i not in extra]
        else:
            rows.append(fila)
    return _normalizar_asistencia_colaboradores(rows)


def personal_desde_asistencia(asistencia: Sequence[dict]) -> List[dict]:
    from bitacora_service import _personal_desde_asistencia

    return _personal_desde_asistencia(list(asistencia or []))


# ── Persistencia ─────────────────────────────────────────────────────────────

def asegurar_esquema(sb) -> None:
    try:
        sb.table("seguimiento_bitacora_carga_horarios").select("id").limit(1).execute()
        return
    except Exception as exc:
        _log.info("carga horarios: esquema ausente, aplicando migración (%s)", exc)
    try:
        from schema_migrations_runner import ensure_critical_migrations

        ensure_critical_migrations(only=(_MIG,))
        try:
            sb.rpc("sicoe_reload_postgrest_schema").execute()
        except Exception:
            pass
    except Exception as exc:
        _log.warning("carga horarios: no se pudo asegurar migración: %s", exc)


def _tramos_contrato(sb, contrato_id: int) -> List[str]:
    nombres: List[str] = []
    try:
        rows = (
            sb.table("pk_ids")
            .select("tramo")
            .eq("contrato_id", int(contrato_id))
            .execute()
            .data
            or []
        )
        seen = set()
        for r in rows:
            t = _norm_tramo(r.get("tramo"))
            if t and t not in seen:
                seen.add(t)
                nombres.append(t)
        nombres.sort()
    except Exception as exc:
        _log.warning("carga horarios tramos: %s", exc)
    if nombres:
        return nombres
    try:
        from prog_obra_service import fetch_tramos_contrato

        for item in fetch_tramos_contrato(sb, int(contrato_id)) or []:
            t = _norm_tramo(item.get("tramo") if isinstance(item, dict) else item)
            if t and t not in nombres:
                nombres.append(t)
    except Exception as exc:
        _log.warning("carga horarios tramos prog: %s", exc)
    return nombres


def catalogo_activo(sb, contrato_id: int) -> List[dict]:
    from bitacora_service import list_rrhh_trabajadores_para_bitacora

    rows = list_rrhh_trabajadores_para_bitacora(sb, int(contrato_id)) or []
    out = []
    for r in rows:
        if str(r.get("estado") or "").strip().lower() != "activo":
            continue
        out.append(r)
    out.sort(key=lambda r: str(r.get("nombre") or "").lower())
    return out


def empresas_de_catalogo(catalogo: Sequence[dict]) -> List[dict]:
    seen: Dict[str, str] = {}
    for r in catalogo or []:
        nom = nombre_empresa(r.get("empresa_nombre"))
        key = clave_empresa(r.get("empresa_nombre"))
        if key not in seen:
            seen[key] = nom
    items = [{"key": k, "nombre": n} for k, n in seen.items()]
    items.sort(key=lambda x: (x["nombre"] == EMPRESA_SIN_NOMBRE, x["nombre"].lower()))
    return items


def colaboradores_empresa(catalogo: Sequence[dict], empresa_key: str) -> List[dict]:
    key = str(empresa_key or "").strip()
    if not key:
        return []
    return [r for r in catalogo or [] if clave_empresa(r.get("empresa_nombre")) == key]


_DIARIO_COLS = (
    "id,contrato_id,tipo,fecha,estado,asistencia_colaboradores,personal,"
    "novedades_personal,horario_aplicado,created_at,updated_at,cerrado_en,"
    "cierre_motivo,materiales,eventos,cuerpo_html,creada_por_carga_masiva"
)


def listar_diarios_periodo(sb, contrato_id: int, fecha_desde: str, fecha_hasta: str) -> List[dict]:
    from bitacora_service import asegurar_autocierre_entrada

    try:
        rows = (
            sb.table("seguimiento_bitacora_entrada")
            .select(_DIARIO_COLS)
            .eq("contrato_id", int(contrato_id))
            .eq("tipo", "diario")
            .gte("fecha", str(fecha_desde)[:10])
            .lte("fecha", str(fecha_hasta)[:10])
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _log.warning("carga horarios listar diarios (reintento sin columna nueva): %s", exc)
        rows = (
            sb.table("seguimiento_bitacora_entrada")
            .select(
                "id,contrato_id,tipo,fecha,estado,asistencia_colaboradores,personal,"
                "novedades_personal,horario_aplicado,created_at,updated_at,cerrado_en,"
                "cierre_motivo,materiales,eventos,cuerpo_html"
            )
            .eq("contrato_id", int(contrato_id))
            .eq("tipo", "diario")
            .gte("fecha", str(fecha_desde)[:10])
            .lte("fecha", str(fecha_hasta)[:10])
            .execute()
            .data
            or []
        )
    out = []
    for row in rows:
        try:
            out.append(asegurar_autocierre_entrada(sb, row))
        except Exception:
            out.append(row)
    return out


def _ultimo_tramo(diarios: Sequence[dict], tid: int) -> str:
    best = ""
    best_fecha = ""
    for d in diarios or []:
        fecha = str(d.get("fecha") or "")[:10]
        for row in d.get("asistencia_colaboradores") or []:
            if _tid(row) != tid:
                continue
            tr = _norm_tramo(row.get("tramo")) or ""
            if tr and fecha >= best_fecha:
                best = tr
                best_fecha = fecha
    return best


def opciones_carga(sb, contrato_id: int) -> dict:
    asegurar_esquema(sb)
    catalogo = catalogo_activo(sb, contrato_id)
    horario = get_horario_contrato(sb, int(contrato_id))
    ultima = ultima_carga(sb, contrato_id)
    return {
        "empresas": empresas_de_catalogo(catalogo),
        "tramos": _tramos_contrato(sb, contrato_id),
        "horario": horario,
        "ultima_carga": ultima,
    }


def matriz_periodo(
    sb,
    contrato_id: int,
    *,
    empresa_key: str,
    fecha_desde: str,
    fecha_hasta: str,
) -> dict:
    asegurar_esquema(sb)
    fechas = rango_fechas(fecha_desde, fecha_hasta)
    catalogo = catalogo_activo(sb, contrato_id)
    empresas = empresas_de_catalogo(catalogo)
    key = str(empresa_key or "").strip()
    if not key:
        raise ValueError("Seleccione una empresa.")
    if key not in {e["key"] for e in empresas}:
        raise ValueError("La empresa no tiene colaboradores activos en RRHH.")
    personas = colaboradores_empresa(catalogo, key)
    horario = get_horario_contrato(sb, int(contrato_id))
    diarios = listar_diarios_periodo(sb, contrato_id, fechas[0], fechas[-1])
    por_fecha = {str(d.get("fecha") or "")[:10]: d for d in diarios}
    tramos = _tramos_contrato(sb, contrato_id)
    tramo_default_contrato = tramos[0] if tramos else ""

    from bitacora_horario import etiqueta_dia_especial
    from prog_obra_calendar import festivos_colombia_año

    dias_meta = []
    for f in fechas:
        d = date.fromisoformat(f)
        fest = d in festivos_colombia_año(d.year)
        domingo = d.weekday() == 6
        dias_meta.append({
            "fecha": f,
            "domingo": domingo,
            "festivo": fest,
            "etiqueta": etiqueta_dia_especial(f, horario),
            "tiene_bitacora": f in por_fecha,
            "bloqueado": _diario_bloqueado(por_fecha.get(f)),
            "entrada_id": (por_fecha.get(f) or {}).get("id"),
        })

    filas = []
    for p in personas:
        tid = int(p["id"])
        tramo_def = _ultimo_tramo(diarios, tid) or tramo_default_contrato
        celdas = {}
        for f in fechas:
            diario = por_fecha.get(f)
            rows = indexar_asistencia((diario or {}).get("asistencia_colaboradores")).get(tid) or []
            row = fila_matriz_existente(rows, tramo_def)
            snap = snapshot_horario_fila(row)
            nov = novedad_de(diario, tid)
            calc = None
            if snap:
                calc = calcular_celda(
                    hora_ingreso=snap["hora_ingreso"],
                    hora_salida=snap["hora_salida"],
                    fecha=f,
                    horario=horario_de_diario(diario, horario),
                )
            celdas[f] = {
                "existente": bool(snap),
                "hora_ingreso": (snap or {}).get("hora_ingreso") or "",
                "hora_salida": (snap or {}).get("hora_salida") or "",
                "tramo": (snap or {}).get("tramo") or tramo_def,
                "justificacion_horas_extra": (snap or {}).get("justificacion_horas_extra") or "",
                "calculo": calc,
                "novedad": (
                    {
                        "tipo": nov.get("tipo"),
                        "etiqueta": etiqueta_novedad(nov.get("tipo")),
                    }
                    if nov
                    else None
                ),
            }
        filas.append({
            "rrhh_trabajador_id": tid,
            "nombre": p.get("nombre") or "",
            "documento_tipo": p.get("tipo_documento") or "CC",
            "documento_numero": p.get("numero_documento") or "",
            "cargo": p.get("cargo_aspira") or "",
            "empresa_nombre": nombre_empresa(p.get("empresa_nombre")),
            "tramo": tramo_def,
            "celdas": celdas,
        })

    emp_nombre = next((e["nombre"] for e in empresas if e["key"] == key), key)
    return {
        "empresa_key": key,
        "empresa_nombre": emp_nombre,
        "fecha_desde": fechas[0],
        "fecha_hasta": fechas[-1],
        "fechas": fechas,
        "dias": dias_meta,
        "tramos": tramos,
        "horario": horario,
        "filas": filas,
        "ultima_carga": ultima_carga(sb, contrato_id),
    }


def _contexto_plan(sb, contrato_id: int, body: dict) -> Tuple[dict, List[dict], Dict[str, dict], List[str], dict]:
    fechas = rango_fechas(body.get("fecha_desde"), body.get("fecha_hasta"))
    catalogo = catalogo_activo(sb, contrato_id)
    key = str(body.get("empresa_key") or body.get("empresa") or "").strip()
    personas = colaboradores_empresa(catalogo, key)
    if not key or not personas:
        raise ValueError("Seleccione una empresa con colaboradores activos.")
    horario = get_horario_contrato(sb, int(contrato_id))
    diarios = listar_diarios_periodo(sb, contrato_id, fechas[0], fechas[-1])
    por_fecha = {str(d.get("fecha") or "")[:10]: d for d in diarios}
    from bitacora_service import hoy_bogota

    plan = planificar_carga(
        colaboradores=personas,
        diarios_por_fecha=por_fecha,
        celdas=body.get("celdas") or [],
        fechas=fechas,
        horario_contrato=horario,
        hoy=hoy_bogota(),
        confirmar_conflictos=bool(body.get("confirmar_conflictos")),
    )
    return plan, personas, por_fecha, fechas, horario


def preview_carga(sb, contrato_id: int, body: dict) -> dict:
    asegurar_esquema(sb)
    plan, _personas, _por, _fechas, _h = _contexto_plan(sb, contrato_id, body)
    # La vista previa no expone el plan interno completo de escritura.
    out = {k: v for k, v in plan.items() if k != "cambios"}
    out["cambios_muestra"] = [
        {
            "accion": c["accion"],
            "nombre": c["nombre"],
            "fecha": c["fecha"],
            "bloqueado": c.get("bloqueado"),
            "crea_dia": c.get("crea_dia"),
            "anterior": c.get("anterior"),
            "nuevo": c.get("nuevo"),
        }
        for c in (plan.get("cambios") or [])[:80]
    ]
    return out


def _registrar_logs_carga(
    current_user: Optional[dict],
    *,
    contrato_id: int,
    carga_id: str,
    cambios: Sequence[dict],
    deshacer: bool = False,
) -> None:
    if not current_user:
        return
    try:
        from main import registrar_log
    except Exception:
        return
    accion = "CARGA_MASIVA_HORARIOS_DESHACER" if deshacer else "CARGA_MASIVA_HORARIOS"
    for cam in cambios or []:
        try:
            registrar_log(
                current_user,
                accion,
                "BITACORA",
                "seguimiento_bitacora_entrada",
                f"{cam.get('fecha')}:{cam.get('rrhh_trabajador_id')}",
                {
                    "carga_masiva": True,
                    "carga_id": carga_id,
                    "fecha": cam.get("fecha"),
                    "colaborador": cam.get("nombre"),
                    "rrhh_trabajador_id": cam.get("rrhh_trabajador_id"),
                    "accion_fila": cam.get("accion"),
                    "contrato_id": int(contrato_id),
                },
                valor_anterior=cam.get("anterior"),
                valor_nuevo=cam.get("nuevo"),
                categoria="datos",
            )
        except Exception as exc:
            _log.warning("log carga horarios: %s", exc)


def _crear_diario_carga(
    sb,
    contrato_id: int,
    fecha: str,
    asistencia: List[dict],
    personal: List[dict],
    horario: dict,
    user_id: int,
    current_user: Optional[dict],
) -> dict:
    from bitacora_service import _nombre_usuario, _now_utc, _rol_nombre, _usuario_row

    u = _usuario_row(sb, user_id) if user_id else None
    payload = {
        "contrato_id": int(contrato_id),
        "tipo": "diario",
        "fecha": fecha,
        "tramo": None,
        "estado": "abierto",
        "personal": personal,
        "asistencia_colaboradores": asistencia,
        "novedades_personal": [],
        "horario_aplicado": horario,
        "materiales": [],
        "cuerpo_html": "",
        "imagenes": [],
        "eventos": [],
        "created_by": int(user_id) if user_id else None,
        "created_by_nombre": _nombre_usuario(u) or str((current_user or {}).get("nombre") or ""),
        "created_by_rol": _rol_nombre(sb, u, current_user),
        "created_at": _now_utc().isoformat(),
        "updated_at": _now_utc().isoformat(),
        "creada_por_carga_masiva": True,
    }
    try:
        inserted = sb.table("seguimiento_bitacora_entrada").insert(payload).execute().data or []
    except Exception as exc:
        _log.warning("crear diario carga: %s", exc)
        payload.pop("creada_por_carga_masiva", None)
        inserted = sb.table("seguimiento_bitacora_entrada").insert(payload).execute().data or []
    if not inserted:
        raise ValueError(f"No se pudo crear la Bitácora del {fecha}.")
    return inserted[0]


def iter_aplicar_carga(
    sb,
    contrato_id: int,
    body: dict,
    user_id: int,
    *,
    current_user: Optional[dict] = None,
):
    """Aplica la carga y emite avance. El último evento trae fase=listo."""
    yield from _aplicar_carga_eventos(
        sb, contrato_id, body, user_id, current_user=current_user,
    )


def aplicar_carga(
    sb,
    contrato_id: int,
    body: dict,
    user_id: int,
    *,
    current_user: Optional[dict] = None,
    on_progress: Optional[Callable[[dict], None]] = None,
) -> dict:
    result = None
    for ev in iter_aplicar_carga(
        sb, contrato_id, body, user_id, current_user=current_user,
    ):
        if on_progress:
            on_progress(ev)
        if ev.get("fase") == "listo":
            result = ev
    if not result:
        raise ValueError("La carga no terminó.")
    return {k: v for k, v in result.items() if k != "fase"}


def _aplicar_carga_eventos(
    sb,
    contrato_id: int,
    body: dict,
    user_id: int,
    *,
    current_user: Optional[dict] = None,
):
    t0 = time.perf_counter()
    asegurar_esquema(sb)
    plan, _personas, por_fecha, fechas, horario_contrato = _contexto_plan(sb, contrato_id, body)
    if plan.get("errores"):
        raise ValueError(plan["errores"][0])
    if plan.get("pendientes"):
        raise ValueError(
            "Hay celdas con tiempo extra sin justificación o sin tramo. Complételas antes de aplicar."
        )
    if plan.get("conflictos") and not body.get("confirmar_conflictos"):
        raise ValueError(
            "Hay colaboradores con novedad en días de la carga. Confirme el conflicto para sobrescribir esas celdas."
        )
    cambios = plan.get("cambios") or []
    if not cambios:
        raise ValueError("No hay cambios para aplicar.")

    carga_id = str(uuid.uuid4())
    fechas_afectadas = sorted({c["fecha"] for c in cambios})
    yield {"fase": "respaldo", "i": 0, "n": len(fechas_afectadas)}

    respaldo_dias = []
    for fecha in fechas_afectadas:
        diario = por_fecha.get(fecha)
        respaldo_dias.append({
            "fecha": fecha,
            "entrada_id": (diario or {}).get("id"),
            "existia": diario is not None,
            "estado": (diario or {}).get("estado"),
            "updated_at": (diario or {}).get("updated_at"),
            "asistencia_colaboradores": (diario or {}).get("asistencia_colaboradores") or [],
            "personal": (diario or {}).get("personal") or [],
            "creada_por_carga_masiva": bool((diario or {}).get("creada_por_carga_masiva")),
        })

    resumen = {k: v for k, v in plan.items() if k != "cambios"}
    key = str(body.get("empresa_key") or body.get("empresa") or "").strip()
    backup_row = {
        "contrato_id": int(contrato_id),
        "usuario_id": int(user_id) if user_id else None,
        "usuario_nombre": str((current_user or {}).get("nombre") or ""),
        "empresa_key": key,
        "empresa_nombre": str(body.get("empresa_nombre") or ""),
        "fecha_desde": fechas[0],
        "fecha_hasta": fechas[-1],
        "carga_id": carga_id,
        "respaldo": {"dias": respaldo_dias},
        "aplicado": {},
        "resumen": resumen,
        "deshecho": False,
    }
    inserted = (
        sb.table("seguimiento_bitacora_carga_horarios").insert(backup_row).execute().data or []
    )
    if not inserted:
        raise ValueError("No se pudo guardar el respaldo de la carga.")
    backup_id = inserted[0].get("id")

    por_cambio: Dict[str, List[dict]] = {}
    for c in cambios:
        por_cambio.setdefault(c["fecha"], []).append(c)

    aplicado_dias = []
    escritos = 0
    try:
        n = len(fechas_afectadas)
        for i, fecha in enumerate(fechas_afectadas, start=1):
            yield {"fase": "escritura", "fecha": fecha, "i": i, "n": n}
            diario = por_fecha.get(fecha)
            horario = horario_de_diario(diario, horario_contrato)
            asist0 = list((diario or {}).get("asistencia_colaboradores") or [])
            asist1 = aplicar_cambios_en_asistencia(
                asist0, por_cambio[fecha], horario=horario, fecha=fecha,
            )
            pers1 = personal_desde_asistencia(asist1)
            if diario is None:
                creado = _crear_diario_carga(
                    sb, contrato_id, fecha, asist1, pers1, horario_contrato,
                    user_id, current_user,
                )
                entrada_id = creado.get("id")
                aplicado_dias.append({
                    "fecha": fecha,
                    "entrada_id": entrada_id,
                    "creada": True,
                    "updated_at": creado.get("updated_at"),
                    "asistencia_colaboradores": asist1,
                    "personal": pers1,
                })
            else:
                from bitacora_service import _now_utc

                updated = (
                    sb.table("seguimiento_bitacora_entrada")
                    .update({
                        "asistencia_colaboradores": asist1,
                        "personal": pers1,
                        "updated_at": _now_utc().isoformat(),
                    })
                    .eq("id", int(diario["id"]))
                    .execute()
                    .data
                    or []
                )
                row_u = updated[0] if updated else diario
                aplicado_dias.append({
                    "fecha": fecha,
                    "entrada_id": diario.get("id"),
                    "creada": False,
                    "updated_at": row_u.get("updated_at"),
                    "asistencia_colaboradores": asist1,
                    "personal": pers1,
                })
            escritos += 1
    except Exception:
        _log.exception("carga horarios falló; restaurando respaldo")
        _restaurar_respaldo(sb, contrato_id, {"dias": respaldo_dias}, aplicado_dias)
        raise

    sb.table("seguimiento_bitacora_carga_horarios").update({
        "aplicado": {"dias": aplicado_dias},
    }).eq("id", int(backup_id)).execute()

    _registrar_logs_carga(
        current_user, contrato_id=contrato_id, carga_id=carga_id, cambios=cambios,
    )
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    yield {
        "fase": "listo",
        "ok": True,
        "carga_id": carga_id,
        "backup_id": backup_id,
        "dias_escritos": escritos,
        "resumen": resumen,
        "elapsed_ms": elapsed_ms,
        "puede_deshacer": True,
        "i": escritos,
        "n": escritos,
    }


def _restaurar_respaldo(
    sb,
    contrato_id: int,
    respaldo: dict,
    aplicado_dias: Optional[Sequence[dict]] = None,
) -> None:
    from bitacora_service import _now_utc

    aplicados = {str(d.get("fecha")): d for d in (aplicado_dias or [])}
    for dia in respaldo.get("dias") or []:
        fecha = str(dia.get("fecha") or "")[:10]
        if not dia.get("existia"):
            eid = (aplicados.get(fecha) or {}).get("entrada_id") or dia.get("entrada_id")
            if eid:
                try:
                    actuales = (
                        sb.table("seguimiento_bitacora_entrada")
                        .select("id,materiales,eventos,cuerpo_html,imagenes")
                        .eq("id", int(eid))
                        .limit(1)
                        .execute()
                        .data
                        or []
                    )
                    row = actuales[0] if actuales else None
                    tiene_otro = bool(row) and (
                        (row.get("materiales") or [])
                        or (row.get("eventos") or [])
                        or str(row.get("cuerpo_html") or "").strip()
                        or (row.get("imagenes") or [])
                    )
                    if tiene_otro:
                        # El día ya tiene contenido posterior: solo se restaura el personal.
                        sb.table("seguimiento_bitacora_entrada").update({
                            "asistencia_colaboradores": [],
                            "personal": [],
                            "updated_at": _now_utc().isoformat(),
                        }).eq("id", int(eid)).execute()
                    else:
                        sb.table("seguimiento_bitacora_entrada").delete().eq("id", int(eid)).eq(
                            "contrato_id", int(contrato_id)
                        ).execute()
                except Exception as exc:
                    _log.warning("restaurar: no se revirtió diario creado %s: %s", fecha, exc)
            continue
        eid = dia.get("entrada_id")
        if not eid:
            continue
        sb.table("seguimiento_bitacora_entrada").update({
            "asistencia_colaboradores": dia.get("asistencia_colaboradores") or [],
            "personal": dia.get("personal") or [],
            "updated_at": _now_utc().isoformat(),
        }).eq("id", int(eid)).execute()


def ultima_carga(sb, contrato_id: int) -> Optional[dict]:
    try:
        rows = (
            sb.table("seguimiento_bitacora_carga_horarios")
            .select("id,carga_id,empresa_nombre,fecha_desde,fecha_hasta,resumen,deshecho,created_at,usuario_nombre")
            .eq("contrato_id", int(contrato_id))
            .eq("deshecho", False)
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        return None
    return rows[0] if rows else None


def deshacer_ultima_carga(
    sb,
    contrato_id: int,
    user_id: int,
    *,
    current_user: Optional[dict] = None,
) -> dict:
    asegurar_esquema(sb)
    rows = (
        sb.table("seguimiento_bitacora_carga_horarios")
        .select("*")
        .eq("contrato_id", int(contrato_id))
        .eq("deshecho", False)
        .order("created_at", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise ValueError("No hay una carga masiva reciente para deshacer.")
    carga = rows[0]
    respaldo = carga.get("respaldo") or {}
    aplicado = carga.get("aplicado") or {}
    aplicados = {str(d.get("fecha")): d for d in (aplicado.get("dias") or [])}

    # Si un día cambió después de la carga, no pisar ese trabajo.
    for fecha, ap in aplicados.items():
        eid = ap.get("entrada_id")
        if not eid:
            continue
        actuales = (
            sb.table("seguimiento_bitacora_entrada")
            .select("id,updated_at,asistencia_colaboradores,personal")
            .eq("id", int(eid))
            .limit(1)
            .execute()
            .data
            or []
        )
        if not actuales:
            if ap.get("creada"):
                continue
            raise ValueError(f"La Bitácora del {fecha} ya no existe; no se puede deshacer.")
        # Comparar asistencia aplicada vs actual (updated_at puede variar por autocierre).
        if (actuales[0].get("asistencia_colaboradores") or []) != (ap.get("asistencia_colaboradores") or []):
            raise ValueError(
                f"La Bitácora del {fecha} cambió después de la carga. Deshacer restauraría un estado distinto."
            )

    cambios_log = []
    for dia in respaldo.get("dias") or []:
        fecha = str(dia.get("fecha") or "")[:10]
        cambios_log.append({
            "accion": "deshacer",
            "fecha": fecha,
            "rrhh_trabajador_id": None,
            "nombre": "",
            "anterior": {
                "asistencia_colaboradores": (aplicados.get(fecha) or {}).get("asistencia_colaboradores"),
            },
            "nuevo": {
                "asistencia_colaboradores": dia.get("asistencia_colaboradores") or [],
                "existia": dia.get("existia"),
            },
        })

    _restaurar_respaldo(sb, contrato_id, respaldo, list(aplicados.values()))

    from bitacora_service import _now_utc

    sb.table("seguimiento_bitacora_carga_horarios").update({
        "deshecho": True,
        "deshecho_en": _now_utc().isoformat(),
        "deshecho_por": int(user_id) if user_id else None,
    }).eq("id", int(carga["id"])).execute()

    _registrar_logs_carga(
        current_user,
        contrato_id=contrato_id,
        carga_id=str(carga.get("carga_id") or ""),
        cambios=cambios_log,
        deshacer=True,
    )
    return {
        "ok": True,
        "carga_id": carga.get("carga_id"),
        "dias_restaurados": len(respaldo.get("dias") or []),
    }


def require_desarrollador_carga(current_user) -> None:
    from bitacora_service import es_desarrollador_bitacora

    if not es_desarrollador_bitacora(current_user):
        raise PermissionError(MSG_SOLO_DESARROLLADOR)
