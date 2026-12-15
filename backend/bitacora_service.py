"""
Servicio Bitácora de Obra — Reporte Diario y Reporte de Evento.
Hilo cronológico compartido por contrato (Contratista + Interventoría).
"""
from __future__ import annotations

import base64
import hashlib
import json
import logging
import re
import threading
import time
import unicodedata
from contextlib import contextmanager
import uuid
from datetime import date, datetime, time as dt_time, timedelta, timezone
from typing import Any, Dict, List, Optional, Set, Tuple
from zoneinfo import ZoneInfo

BOGOTA = ZoneInfo("America/Bogota")
MAX_IMAGENES_BITACORA = 4
CARGOS_PERSONAL_PLANTILLA = (
    "Oficial",
    "Ayudante",
    "Maestro de obra",
    "Cadenero",
    "Topógrafo",
    "Conductor",
    "Boal",
    "Tráficos",
    "Insp. SST",
    "Insp. Tráfico",
    "Ing. Obra",
    "Ing. SST",
    "Ing. Ambiental",
    "Otro",
)
EVENTO_TIPOS = frozenset({
    "visita_terceros",
    "incidente_sst",
    "reporte_actividades",
    "novedades",
})

# Etiqueta UI para diarios legados / migrados sin tramo real (columna NULL).
TRAMO_NO_ESPECIFICADO_LABEL = "Sin tramo asignado"
SIN_TRAMO_ASIGNADO_LABEL = TRAMO_NO_ESPECIFICADO_LABEL

_log = logging.getLogger("claracore.bitacora")

# ROL de plataforma «Administrativo» (tabla ``roles`` / ``usuarios.rol_id``
# y, si existe, ``usuarios.rol_nombre``). No entra en Bitácora bajo ninguna
# circunstancia. La exclusión NO se basa en el nombre del cargo RRHH.
_ETIQUETA_ADMINISTRATIVO = "administrativo"
_USUARIOS_SELECT_CON_ROL = "id, email, nombre, apellidos, rol_id, rol_nombre, roles(nombre)"
_USUARIOS_SELECT_MIN = "id, email, nombre, apellidos, rol_id"


def _norm_etiqueta_bitacora(txt: Any) -> str:
    s = unicodedata.normalize("NFD", str(txt or ""))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return s.lower().strip().replace("  ", " ")


def es_etiqueta_administrativo_excluida(valor: Any) -> bool:
    """True solo si la etiqueta es exactamente «Administrativo»."""
    return _norm_etiqueta_bitacora(valor) == _ETIQUETA_ADMINISTRATIVO


def _norm_nombre_persona(*parts: Any) -> str:
    joined = " ".join(str(p or "").strip() for p in parts if str(p or "").strip())
    return _norm_etiqueta_bitacora(joined)


def _variantes_nombre_persona(*parts: Any) -> Set[str]:
    """Variantes normalizadas (orden nombres/apellidos) para cruce identidad."""
    full = _norm_nombre_persona(*parts)
    out: Set[str] = set()
    if not full:
        return out
    out.add(full)
    toks = full.split()
    if len(toks) >= 2:
        out.add(" ".join(toks[1:] + [toks[0]]))
        out.add(" ".join([toks[-1]] + toks[:-1]))
    return out


def _ids_rol_administrativo(sb) -> Set[int]:
    roles = sb.table("roles").select("id, nombre").execute().data or []
    out: Set[int] = set()
    for r in roles:
        if r.get("id") is None:
            continue
        if es_etiqueta_administrativo_excluida(r.get("nombre")):
            try:
                out.add(int(r["id"]))
            except (TypeError, ValueError):
                pass
    return out


def _usuario_es_rol_administrativo(u: dict, admin_ids: Set[int]) -> bool:
    """True si el usuario de plataforma tiene ROL Administrativo (fuente real)."""
    if not isinstance(u, dict):
        return False
    try:
        rid = int(u["rol_id"]) if u.get("rol_id") is not None else None
    except (TypeError, ValueError):
        rid = None
    if rid is not None and rid in admin_ids:
        return True
    if es_etiqueta_administrativo_excluida(u.get("rol_nombre") or u.get("rol")):
        return True
    roles = u.get("roles")
    if isinstance(roles, dict) and es_etiqueta_administrativo_excluida(roles.get("nombre")):
        return True
    if isinstance(roles, list):
        for r in roles:
            if isinstance(r, dict) and es_etiqueta_administrativo_excluida(r.get("nombre")):
                return True
    return False


def _fetch_usuarios_rows(sb, *, eq: Optional[Tuple[str, Any]] = None, in_: Optional[Tuple[str, List[Any]]] = None):
    """Select usuarios tolerando esquemas sin ``rol_nombre`` / embed ``roles``."""
    for cols in (_USUARIOS_SELECT_CON_ROL, _USUARIOS_SELECT_MIN):
        try:
            q = sb.table("usuarios").select(cols)
            if eq is not None:
                q = q.eq(eq[0], eq[1])
            if in_ is not None and in_[1]:
                q = q.in_(in_[0], list(in_[1]))
            return q.execute().data or []
        except Exception as exc:
            _log.debug("_fetch_usuarios_rows (%s): %s", cols, exc)
            continue
    return []


def _claves_usuarios_rol_administrativo(
    sb, contrato_id: int, trabajadores: Optional[List[dict]] = None,
) -> Dict[str, Set[str]]:
    """
    Claves de usuarios con ROL de plataforma Administrativo.

    Returns ``{"emails": set, "nombres": set}`` normalizados.
    Fuente: ``roles`` + ``usuarios.rol_id`` y, si existe, ``rol_nombre`` /
    embed ``roles(nombre)``. Incluye:
    - usuarios del contrato
    - usuarios con rol_id Administrativo
    - usuarios con rol_nombre Administrativo
    - usuarios cuyo email coincide con trabajadores del contrato (y son admin)
    """
    emails: Set[str] = set()
    nombres: Set[str] = set()
    try:
        admin_ids = _ids_rol_administrativo(sb)
        users_by_id: Dict[int, dict] = {}

        def _ingest(rows):
            for u in rows or []:
                if not isinstance(u, dict) or u.get("id") is None:
                    continue
                try:
                    uid = int(u["id"])
                except (TypeError, ValueError):
                    continue
                users_by_id[uid] = {**users_by_id.get(uid, {}), **u}

        uids: Set[int] = set()
        try:
            ucs = (
                sb.table("usuario_contratos")
                .select("usuario_id")
                .eq("contrato_id", int(contrato_id))
                .execute()
                .data
                or []
            )
            for u in ucs:
                if u.get("usuario_id") is not None:
                    try:
                        uids.add(int(u["usuario_id"]))
                    except (TypeError, ValueError):
                        pass
        except Exception as exc:
            _log.warning("_claves_usuarios_rol_administrativo usuario_contratos: %s", exc)

        _ingest(_fetch_usuarios_rows(sb, eq=("contrato_id", int(contrato_id))))
        for u in list(users_by_id.values()):
            try:
                uids.add(int(u["id"]))
            except (TypeError, ValueError):
                pass

        if uids:
            _ingest(_fetch_usuarios_rows(sb, in_=("id", list(uids))))

        if admin_ids:
            _ingest(_fetch_usuarios_rows(sb, in_=("rol_id", list(admin_ids))))

        # rol_nombre denormalizado (algunos despliegues lo usan sin rol_id fiable)
        for label in ("Administrativo", "administrativo", "ADMINISTRATIVO"):
            _ingest(_fetch_usuarios_rows(sb, eq=("rol_nombre", label)))

        # Invertido: usuarios con el mismo email que trabajadores del contrato
        trab_emails = []
        for t in trabajadores or []:
            if not isinstance(t, dict):
                continue
            em = str(t.get("email") or "").strip().lower()
            if em:
                trab_emails.append(em)
        if trab_emails:
            # PostgREST in_ es case-sensitive; probar tal cual + lower ya normalizado
            _ingest(_fetch_usuarios_rows(sb, in_=("email", list(set(trab_emails)))))

        for u in users_by_id.values():
            if not _usuario_es_rol_administrativo(u, admin_ids):
                continue
            em = str(u.get("email") or "").strip().lower()
            if em:
                emails.add(em)
            nombres |= _variantes_nombre_persona(u.get("nombre"), u.get("apellidos"))
            nombres |= _variantes_nombre_persona(u.get("nombre"))
    except Exception as exc:
        _log.warning("_claves_usuarios_rol_administrativo: %s", exc)
    return {"emails": emails, "nombres": nombres}


def trabajador_tiene_rol_administrativo(trab: dict, claves: Dict[str, Set[str]]) -> bool:
    """Cruce trabajador RRHH ↔ usuario plataforma con rol Administrativo."""
    if not isinstance(trab, dict) or not isinstance(claves, dict):
        return False
    emails = claves.get("emails") or set()
    nombres = claves.get("nombres") or set()
    email = str(trab.get("email") or "").strip().lower()
    if email and email in emails:
        return True
    variantes = _variantes_nombre_persona(
        trab.get("nombres") or trab.get("nombre"),
        trab.get("apellidos"),
    )
    if variantes & nombres:
        return True
    return False


def _emails_usuarios_rol_administrativo(sb, contrato_id: int) -> Set[str]:
    """Compat: solo emails."""
    return set(_claves_usuarios_rol_administrativo(sb, contrato_id).get("emails") or [])


def cargos_exclusivos_rol_administrativo(
    trabajadores: List[dict],
    claves: Dict[str, Set[str]],
) -> Set[str]:
    """Cargos (casefold) asociados ÚNICAMENTE a trabajadores con rol Administrativo."""
    stats: Dict[str, Dict[str, bool]] = {}
    for t in trabajadores or []:
        if not isinstance(t, dict):
            continue
        cargo = str(t.get("cargo_aspira") or t.get("cargo") or "").strip()
        if not cargo:
            continue
        key = cargo.casefold()
        st = stats.setdefault(key, {"admin": False, "obra": False})
        if trabajador_tiene_rol_administrativo(t, claves):
            st["admin"] = True
        else:
            st["obra"] = True
    return {k for k, st in stats.items() if st["admin"] and not st["obra"]}


def ids_rrhh_excluidos_rol_administrativo(
    sb, contrato_id: int, trabajadores: Optional[List[dict]] = None,
) -> List[int]:
    """IDs de ``rrhh_trabajadores`` con rol de plataforma Administrativo."""
    if trabajadores is None:
        try:
            from rrhh_service import list_trabajadores

            trabajadores = list_trabajadores(sb, int(contrato_id)) or []
        except Exception as exc:
            _log.warning("ids_rrhh_excluidos_rol_administrativo: %s", exc)
            return []
    claves = _claves_usuarios_rol_administrativo(sb, contrato_id, trabajadores)
    out: List[int] = []
    for t in trabajadores or []:
        if not isinstance(t, dict):
            continue
        if not trabajador_tiene_rol_administrativo(t, claves):
            continue
        try:
            out.append(int(t["id"]))
        except (TypeError, ValueError, KeyError):
            continue
    return out


def auditoria_exclusion_administrativo(
    sb, contrato_id: int,
) -> Dict[str, Any]:
    """
    Reporte verificable: incluidos / excluidos / cargos y violaciones.
    Evidencia de que ningún incluido tiene rol Administrativo.
    """
    try:
        from rrhh_service import list_trabajadores
        trabajadores = list_trabajadores(sb, int(contrato_id)) or []
    except Exception as exc:
        return {"ok": False, "error": str(exc), "incluidos": [], "excluidos": [], "cargos": []}

    claves = _claves_usuarios_rol_administrativo(sb, contrato_id, trabajadores)
    incluidos: List[dict] = []
    excluidos: List[dict] = []
    for t in trabajadores:
        if not isinstance(t, dict):
            continue
        try:
            tid = int(t["id"])
        except (TypeError, ValueError, KeyError):
            continue
        es_admin = trabajador_tiene_rol_administrativo(t, claves) or es_etiqueta_administrativo_excluida(
            t.get("cargo_aspira")
        )
        row = {
            "id": tid,
            "nombre": (
                str(t.get("nombre") or "").strip()
                or f"{t.get('nombres') or ''} {t.get('apellidos') or ''}".strip()
            ),
            "email": t.get("email"),
            "cargo_aspira": t.get("cargo_aspira"),
            "match_admin": bool(es_admin),
        }
        (excluidos if es_admin else incluidos).append(row)

    cargos = list_rrhh_cargos_para_bitacora(sb, contrato_id)
    violaciones = [r for r in incluidos if trabajador_tiene_rol_administrativo(
        next((t for t in trabajadores if str(t.get("id")) == str(r["id"])), {}),
        claves,
    )]
    return {
        "ok": len(violaciones) == 0,
        "claves_emails": sorted(claves.get("emails") or []),
        "claves_nombres_count": len(claves.get("nombres") or []),
        "incluidos": incluidos,
        "excluidos": excluidos,
        "cargos": cargos,
        "violaciones": violaciones,
    }


def _is_tramo_sentinel_invalido(value: Any) -> bool:
    """True para «0» / «Tramo 0» (nunca es un tramo real del contrato)."""
    s = str(value or "").strip()
    if not s:
        return False
    if re.fullmatch(r"0+", s):
        return True
    if re.fullmatch(r"(?i)tramo[\s_-]*0+", s):
        return True
    return False


def _normalize_tramo(value: Any) -> Optional[str]:
    """Trim; vacío o sentinel «Tramo 0» → None (sin tramo asignado)."""
    s = str(value or "").strip()
    if not s or _is_tramo_sentinel_invalido(s):
        return None
    return s


def _label_tramo(value: Any) -> str:
    n = _normalize_tramo(value)
    return n or SIN_TRAMO_ASIGNADO_LABEL


def _require_tramo_nuevo(value: Any) -> str:
    """
    Compat: validación de tramo no vacío.
    Tras la reversión a 1 diario/fecha, el tramo obligatorio es por fila
    (asistencia / maquinaria / materiales), no a nivel de documento.
    """
    n = _normalize_tramo(value)
    if not n:
        raise ValueError(
            "Debe seleccionar un Tramo para cada fila de Personal, Maquinaria o Materiales."
        )
    return n


def _require_tramo_fila(value: Any, *, contexto: str = "fila") -> str:
    """Tramo obligatorio a nivel de fila (Personal / Maquinaria / Materiales)."""
    n = _normalize_tramo(value)
    if not n:
        raise ValueError(
            f"Debe seleccionar un Tramo en cada {contexto}."
        )
    return n


@contextmanager
def _stage_timer(stages: Dict[str, float], name: str):
    """Registra duración ms de una etapa del flujo de guardado."""
    t0 = time.perf_counter()
    try:
        yield
    finally:
        stages[name] = round((time.perf_counter() - t0) * 1000.0, 1)

WMO_LABELS = {
    0: "Despejado",
    1: "Mayormente despejado",
    2: "Parcialmente nublado",
    3: "Nublado",
    45: "Niebla",
    48: "Niebla con escarcha",
    51: "Llovizna ligera",
    53: "Llovizna",
    55: "Llovizna intensa",
    61: "Lluvia ligera",
    63: "Lluvia",
    65: "Lluvia intensa",
    71: "Nieve ligera",
    73: "Nieve",
    75: "Nieve intensa",
    80: "Chubascos ligeros",
    81: "Chubascos",
    82: "Chubascos intensos",
    95: "Tormenta",
    96: "Tormenta con granizo",
    99: "Tormenta fuerte con granizo",
}


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def hoy_bogota() -> date:
    return datetime.now(BOGOTA).date()


def ahora_bogota() -> datetime:
    return datetime.now(BOGOTA)


def momento_cierre_diario(fecha: date) -> datetime:
    """
    Cierre automático: 23:59:59 (America/Bogota) del día siguiente a la fecha
    del reporte (ventana de gracia D+1). El diario de la fecha D permanece
    creable/editable hasta el final de D+1.
    """
    cierre_dia = fecha + timedelta(days=1)
    return datetime(
        cierre_dia.year, cierre_dia.month, cierre_dia.day,
        23, 59, 59, tzinfo=BOGOTA,
    )


def momento_cierre_dia_calendario(dia: date) -> datetime:
    """23:59:59 America/Bogota del día calendario indicado."""
    return datetime(dia.year, dia.month, dia.day, 23, 59, 59, tzinfo=BOGOTA)


def fecha_en_ventana_gracia(fecha: date, *, ahora: Optional[datetime] = None) -> bool:
    """True si la fecha del diario aún puede crearse/editarse (antes del cierre D+1)."""
    now = ahora or ahora_bogota()
    if now.tzinfo is None:
        now = now.replace(tzinfo=BOGOTA)
    if fecha > now.date():
        return False
    return now < momento_cierre_diario(fecha)


def es_reporte_atrasado(entrada: dict, *, ahora: Optional[datetime] = None) -> bool:
    """
    True si el diario se creó cuando su Fecha ya no estaba en la ventana D+1
    (creación más de un día calendario después de la Fecha del reporte).
    """
    del ahora  # reserved for symmetry / tests
    if str(entrada.get("tipo") or "diario") == "evento":
        return False
    try:
        f = _parse_fecha(entrada.get("fecha"))
    except ValueError:
        return False
    creacion = _fecha_creacion_bogota(entrada)
    if creacion is None:
        return False
    return creacion > (f + timedelta(days=1))


def momento_cierre_efectivo(
    entrada: dict,
    *,
    ahora: Optional[datetime] = None,
) -> Optional[datetime]:
    """
    Instantáneo de sellado:
    - Flujo normal: 23:59:59 del día siguiente a la Fecha del reporte.
    - Atrasado: 23:59:59 del mismo día calendario de creación (Bogotá).
    """
    del ahora
    try:
        f = _parse_fecha(entrada.get("fecha"))
    except ValueError:
        return None
    if es_reporte_atrasado(entrada):
        creacion = _fecha_creacion_bogota(entrada)
        if creacion is None:
            return momento_cierre_diario(f)
        return momento_cierre_dia_calendario(creacion)
    return momento_cierre_diario(f)


def es_desarrollador_bitacora(current_user: Optional[dict] = None) -> bool:
    if not current_user:
        return False
    try:
        from main import _es_desarrollador

        return bool(_es_desarrollador(current_user))
    except Exception:
        pass
    cargo = str(current_user.get("cargo_nombre") or current_user.get("cargo") or "").strip().lower()
    rol = str(current_user.get("rol_nombre") or current_user.get("rol") or "").strip().lower()
    return cargo == "desarrollador" or rol == "desarrollador"


def _usuario_row(sb, user_id: int) -> Optional[dict]:
    rows = (
        sb.table("usuarios")
        .select("id, nombre, apellidos, rol_id, cargo_id")
        .eq("id", int(user_id))
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _nombre_usuario(u: Optional[dict]) -> str:
    if not u:
        return ""
    parts = [str(u.get("nombre") or "").strip(), str(u.get("apellidos") or "").strip()]
    return " ".join(p for p in parts if p).strip()


def _rol_nombre(sb, u: Optional[dict], current_user: Optional[dict] = None) -> str:
    if current_user and (current_user.get("rol_nombre") or current_user.get("rol")):
        return str(current_user.get("rol_nombre") or current_user.get("rol") or "").strip()
    if not u or u.get("rol_id") is None:
        return ""
    try:
        rows = sb.table("roles").select("nombre").eq("id", int(u["rol_id"])).limit(1).execute().data or []
        return str((rows[0] or {}).get("nombre") or "").strip() if rows else ""
    except Exception:
        return ""


def _parse_fecha(val) -> date:
    if isinstance(val, date) and not isinstance(val, datetime):
        return val
    s = str(val or "").strip()[:10]
    if not s:
        raise ValueError("La fecha es obligatoria")
    try:
        return date.fromisoformat(s)
    except ValueError as exc:
        raise ValueError(f"Fecha inválida: {s}") from exc


def _parse_hora(val) -> Optional[str]:
    if val is None or val == "":
        return None
    if isinstance(val, dt_time):
        return val.strftime("%H:%M:%S")
    s = str(val).strip()
    if not s:
        return None
    # Placeholders de <input type="time"> / UI ("--:--", "——", etc.): opcionales → vacío.
    if re.match(r"^[\-–—_:.\s]+$", s) or s.lower() in {"seleccione", "seleccione…", "seleccione..."}:
        return None
    # Postgres / drivers a veces devuelven "HH:MM:SS.mmm" o con tz.
    s = re.sub(r"([+-]\d{2}:?\d{2}|Z)$", "", s, flags=re.I).strip()
    if "." in s:
        s = s.split(".", 1)[0]
    # HH:MM or HH:MM:SS
    m = re.match(r"^(\d{1,2}):(\d{2})(?::(\d{2}))?$", s)
    if not m:
        raise ValueError(f"Hora inválida: {val}")
    hh, mm, ss = int(m.group(1)), int(m.group(2)), int(m.group(3) or 0)
    if hh > 23 or mm > 59 or ss > 59:
        raise ValueError(f"Hora inválida: {val}")
    return f"{hh:02d}:{mm:02d}:{ss:02d}"


def _parse_hora_opcional(val) -> Optional[str]:
    """Como ``_parse_hora`` pero nunca revienta: basura → None (campos opcionales)."""
    try:
        return _parse_hora(val)
    except ValueError:
        return None


def _norm_nombre_equipo(nombre: str) -> str:
    s = str(nombre or "").strip().lower()
    s = re.sub(r"\s+", " ", s)
    return s


def clima_label(codigo: Optional[int]) -> str:
    if codigo is None:
        return ""
    try:
        c = int(codigo)
    except (TypeError, ValueError):
        return ""
    if c in WMO_LABELS:
        return WMO_LABELS[c]
    # nearest known
    for k in sorted(WMO_LABELS.keys(), key=lambda x: abs(x - c)):
        return WMO_LABELS[k]
    return f"Código {c}"


def _normalizar_nombre_cargo_propio(raw) -> str:
    """Delegado a RRHH: formato Nombre Propio (siglas SST, partículas de/del, …)."""
    try:
        from rrhh_service import normalizar_cargo_nombre_propio
        return normalizar_cargo_nombre_propio(raw)
    except Exception:
        s = re.sub(r"\s+", " ", str(raw or "").strip())
        if not s:
            return ""
        return " ".join(
            (p[:1].upper() + p[1:].lower() if len(p) > 1 else p.upper())
            for p in s.split(" ")
            if p
        )


def _normalizar_personal(raw) -> List[dict]:
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        cargo = _normalizar_nombre_cargo_propio(item.get("cargo") or "")
        if not cargo:
            continue
        try:
            cantidad = float(item.get("cantidad") or 0)
        except (TypeError, ValueError):
            cantidad = 0
        if cantidad < 0:
            cantidad = 0
        row = {"cargo": cargo, "cantidad": cantidad}
        otro = _normalizar_nombre_cargo_propio(item.get("cargo_otro") or "")
        if cargo.lower().startswith("otro") and otro:
            row["cargo_otro"] = otro
        out.append(row)
    return out


def _expandir_personal_otro(personal: List[dict]) -> List[dict]:
    """Convierte filas «Otro + cargo_otro» en el nombre custom definitivo."""
    out = []
    for item in personal or []:
        if not isinstance(item, dict):
            continue
        cargo = _normalizar_nombre_cargo_propio(item.get("cargo") or "")
        otro = _normalizar_nombre_cargo_propio(item.get("cargo_otro") or "")
        if cargo.lower().startswith("otro") and otro:
            out.append({"cargo": otro, "cantidad": item.get("cantidad") or 0})
        else:
            row = {"cargo": cargo, "cantidad": item.get("cantidad") or 0}
            out.append(row)
    return out


def _merge_personal_por_cargo(*listas: List[dict]) -> List[dict]:
    """Suma cantidades por cargo (case-insensitive) para Resumen / PDF."""
    counts: Dict[str, float] = {}
    labels: Dict[str, str] = {}
    for lista in listas:
        for item in lista or []:
            if not isinstance(item, dict):
                continue
            cargo = _normalizar_nombre_cargo_propio(item.get("cargo") or "")
            if not cargo:
                continue
            key = cargo.lower()
            try:
                n = float(item.get("cantidad") or 0)
            except (TypeError, ValueError):
                n = 0.0
            if n <= 0:
                continue
            counts[key] = counts.get(key, 0.0) + n
            labels[key] = cargo
    return [
        {"cargo": labels[k], "cantidad": counts[k]}
        for k in sorted(counts.keys(), key=lambda x: labels[x].lower())
    ]


# Contrato con botón temporal cargo/cantidad (Desarrollador). Por número único.
BITACORA_CARGO_CANTIDAD_TEMP_CONTRATO_NUMERO = "ICCU-CTO-1574-2025"

# Cache breve: columna bitacora_asistencia_rrhh_activa disponible en PostgREST.
_FLAG_ASISTENCIA_RRHH_SCHEMA: Dict[str, Any] = {"ok": None, "ts": 0.0}

# Fallback JSON en contratos.ccd_firma_config cuando la columna DDL aún no
# existe en PostgREST. Clave reservada (no es un código FO-* de firmas CCD).
_FLAG_ASISTENCIA_RRHH_FALLBACK_KEY = "_claracore_bitacora_asistencia_rrhh_activa"
_FLAG_ASISTENCIA_RRHH_META_KEY = "_claracore_bitacora_asistencia_rrhh_meta"
_FLAG_ASISTENCIA_RRHH_COL = "bitacora_asistencia_rrhh_activa"
_FLAG_ASISTENCIA_RRHH_EN_COL = "bitacora_asistencia_rrhh_activa_en"
_FLAG_ASISTENCIA_RRHH_POR_COL = "bitacora_asistencia_rrhh_activa_por"
_FLAG_ASISTENCIA_RRHH_APAGADA_COL = "bitacora_asistencia_rrhh_apagada_en"
_FLAG_ASISTENCIA_RRHH_COLS = (
    f"{_FLAG_ASISTENCIA_RRHH_COL},"
    f"{_FLAG_ASISTENCIA_RRHH_EN_COL},"
    f"{_FLAG_ASISTENCIA_RRHH_POR_COL},"
    f"{_FLAG_ASISTENCIA_RRHH_APAGADA_COL}"
)


def _is_missing_asistencia_rrhh_col(exc: BaseException) -> bool:
    text = str(exc or "")
    low = text.lower()
    if _FLAG_ASISTENCIA_RRHH_COL not in low:
        return False
    return "pgrst204" in low or "schema cache" in low or "could not find" in low or "42703" in low


def _try_reload_postgrest_schema(sb) -> bool:
    try:
        sb.rpc("sicoe_reload_postgrest_schema").execute()
        return True
    except Exception:
        pass
    try:
        sb.rpc("pg_notify", {"channel": "pgrst", "payload": "reload schema"}).execute()
        return True
    except Exception:
        return False


def _ensure_asistencia_rrhh_column(sb) -> bool:
    """
    Asegura contratos.bitacora_asistencia_rrhh_activa (+ columnas de auditoría).
    1) Si PostgREST ya la ve → True.
    2) Si hay SUPABASE_DB_URL → aplica la migración SQL + reload + re-chequeo.
    3) Si no → False (usar fallback JSON).
    """
    cached = _FLAG_ASISTENCIA_RRHH_SCHEMA.get("ok")
    ts = float(_FLAG_ASISTENCIA_RRHH_SCHEMA.get("ts") or 0)
    if cached is True and (time.monotonic() - ts) < 300:
        return True
    if cached is False and (time.monotonic() - ts) < 30:
        return False
    try:
        sb.table("contratos").select(_FLAG_ASISTENCIA_RRHH_COL).limit(1).execute()
        _FLAG_ASISTENCIA_RRHH_SCHEMA["ok"] = True
        _FLAG_ASISTENCIA_RRHH_SCHEMA["ts"] = time.monotonic()
        # Intentar DDL de auditoría en segundo plano (no tumba el flag si falla).
        try:
            from schema_migrations_runner import ensure_critical_migrations

            ensure_critical_migrations(
                only=("20261021220000_bitacora_asistencia_rrhh_toggle_audit.sql",),
            )
        except Exception:
            pass
        return True
    except Exception as exc:
        if not _is_missing_asistencia_rrhh_col(exc):
            _log.warning("_ensure_asistencia_rrhh_column probe: %s", exc)
            return False

    # Columna ausente: intentar DDL si hay conexión Postgres.
    try:
        from schema_migrations_runner import ensure_critical_migrations

        result = ensure_critical_migrations(
            only=(
                "20260925120000_bitacora_asistencia_rrhh_activa.sql",
                "20261021220000_bitacora_asistencia_rrhh_toggle_audit.sql",
            ),
        )
        if result.get("ok"):
            _try_reload_postgrest_schema(sb)
            time.sleep(0.6)
            try:
                sb.table("contratos").select(_FLAG_ASISTENCIA_RRHH_COL).limit(1).execute()
                _FLAG_ASISTENCIA_RRHH_SCHEMA["ok"] = True
                _FLAG_ASISTENCIA_RRHH_SCHEMA["ts"] = time.monotonic()
                _log.info(
                    "columna bitacora_asistencia_rrhh_activa disponible tras migración (%s)",
                    result.get("applied"),
                )
                return True
            except Exception as exc2:
                _log.warning("columna aún no visible tras DDL: %s", exc2)
        else:
            _log.info(
                "DDL bitacora_asistencia_rrhh_activa no aplicado: %s",
                result.get("reason"),
            )
    except Exception as exc:
        _log.warning("ensure_critical_migrations: %s", exc)

    _FLAG_ASISTENCIA_RRHH_SCHEMA["ok"] = False
    _FLAG_ASISTENCIA_RRHH_SCHEMA["ts"] = time.monotonic()
    return False


def _parse_ccd_firma_config(raw: Any) -> dict:
    if isinstance(raw, str):
        try:
            raw = json.loads(raw) if raw.strip() else {}
        except Exception:
            raw = {}
    return dict(raw) if isinstance(raw, dict) else {}


def _leer_meta_asistencia_rrhh_fallback(sb, contrato_id: int) -> dict:
    """Lee flag + meta de auditoría desde ccd_firma_config."""
    out = {
        "activa": False,
        "activa_en": None,
        "activa_por": None,
        "apagada_en": None,
    }
    try:
        rows = (
            sb.table("contratos")
            .select("ccd_firma_config")
            .eq("id", int(contrato_id))
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _log.warning("_leer_meta_asistencia_rrhh_fallback: %s", exc)
        return out
    if not rows:
        return out
    cfg = _parse_ccd_firma_config(rows[0].get("ccd_firma_config"))
    out["activa"] = bool(cfg.get(_FLAG_ASISTENCIA_RRHH_FALLBACK_KEY))
    meta = cfg.get(_FLAG_ASISTENCIA_RRHH_META_KEY)
    if isinstance(meta, dict):
        out["activa_en"] = meta.get("activa_en")
        out["activa_por"] = meta.get("activa_por")
        out["apagada_en"] = meta.get("apagada_en")
    return out


def _leer_flag_asistencia_rrhh_fallback(sb, contrato_id: int) -> bool:
    """Lee el flag desde ccd_firma_config (reservado) si la columna DDL falta."""
    return bool(_leer_meta_asistencia_rrhh_fallback(sb, contrato_id).get("activa"))


def _guardar_flag_asistencia_rrhh_fallback(
    sb,
    contrato_id: int,
    activa: bool,
    *,
    user_id: Optional[int] = None,
    ahora_iso: Optional[str] = None,
) -> bool:
    """Persiste el flag + meta en ccd_firma_config sin tocar claves FO-* de firmas."""
    from rrhh_timezone import now_iso_bogota

    cid = int(contrato_id)
    rows = (
        sb.table("contratos")
        .select("ccd_firma_config")
        .eq("id", cid)
        .limit(1)
        .execute()
        .data
        or []
    )
    cfg = _parse_ccd_firma_config(rows[0].get("ccd_firma_config") if rows else {})
    prev_meta = cfg.get(_FLAG_ASISTENCIA_RRHH_META_KEY)
    if not isinstance(prev_meta, dict):
        prev_meta = {}
    stamp = ahora_iso or now_iso_bogota()
    meta = {
        "activa_en": stamp,
        "activa_por": user_id,
        "apagada_en": prev_meta.get("apagada_en"),
    }
    if not activa:
        meta["apagada_en"] = stamp
    cfg[_FLAG_ASISTENCIA_RRHH_FALLBACK_KEY] = bool(activa)
    cfg[_FLAG_ASISTENCIA_RRHH_META_KEY] = meta
    sb.table("contratos").update({"ccd_firma_config": cfg}).eq("id", cid).execute()
    return bool(activa)


def _contrato_numero(sb, contrato_id: int) -> str:
    try:
        rows = (
            sb.table("contratos")
            .select("numero")
            .eq("id", int(contrato_id))
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            return str(rows[0].get("numero") or "").strip()
    except Exception as exc:
        _log.debug("_contrato_numero: %s", exc)
    return ""


def _leer_meta_asistencia_rrhh_activa(sb, contrato_id: int) -> dict:
    """
    Lee flag + auditoría del interruptor.
    Retorna {activa, activa_en, activa_por, apagada_en}.
    """
    cid = int(contrato_id)
    empty = {
        "activa": False,
        "activa_en": None,
        "activa_por": None,
        "apagada_en": None,
    }
    if _ensure_asistencia_rrhh_column(sb):
        try:
            rows = (
                sb.table("contratos")
                .select(_FLAG_ASISTENCIA_RRHH_COLS)
                .eq("id", cid)
                .limit(1)
                .execute()
                .data
                or []
            )
            if not rows:
                return empty
            row = rows[0]
            return {
                "activa": bool(row.get(_FLAG_ASISTENCIA_RRHH_COL)),
                "activa_en": row.get(_FLAG_ASISTENCIA_RRHH_EN_COL),
                "activa_por": row.get(_FLAG_ASISTENCIA_RRHH_POR_COL),
                "apagada_en": row.get(_FLAG_ASISTENCIA_RRHH_APAGADA_COL),
            }
        except Exception as exc:
            # Columnas de auditoría pueden faltar: intentar solo el flag.
            if _FLAG_ASISTENCIA_RRHH_EN_COL in str(exc).lower() or _FLAG_ASISTENCIA_RRHH_APAGADA_COL in str(exc).lower():
                try:
                    rows = (
                        sb.table("contratos")
                        .select(_FLAG_ASISTENCIA_RRHH_COL)
                        .eq("id", cid)
                        .limit(1)
                        .execute()
                        .data
                        or []
                    )
                    if rows:
                        empty["activa"] = bool(rows[0].get(_FLAG_ASISTENCIA_RRHH_COL))
                    return empty
                except Exception:
                    pass
            if _is_missing_asistencia_rrhh_col(exc):
                _FLAG_ASISTENCIA_RRHH_SCHEMA["ok"] = False
                _FLAG_ASISTENCIA_RRHH_SCHEMA["ts"] = time.monotonic()
                return _leer_meta_asistencia_rrhh_fallback(sb, cid)
            _log.warning("_leer_meta_asistencia_rrhh_activa: %s", exc)
            return empty
    return _leer_meta_asistencia_rrhh_fallback(sb, cid)


def _leer_flag_asistencia_rrhh_activa(sb, contrato_id: int) -> bool:
    """Lee el flag del contrato exento (columna DDL o fallback JSON)."""
    return bool(_leer_meta_asistencia_rrhh_activa(sb, contrato_id).get("activa"))


def set_asistencia_rrhh_activa(
    sb,
    contrato_id: int,
    activa: bool,
    *,
    current_user=None,
) -> bool:
    """
    Persiste el toggle del contrato exento + auditoría (fecha Colombia, usuario).

    Intenta la columna DDL (creándola vía SUPABASE_DB_URL si hace falta).
    Si PostgREST aún no la ve, guarda en ccd_firma_config (fallback) para que
    el interruptor Desarrollador no dependa de un SQL manual en el editor.
    """
    from rrhh_timezone import now_iso_bogota

    cid = int(contrato_id)
    val = bool(activa)
    stamp = now_iso_bogota()
    uid = None
    if current_user is not None:
        try:
            uid = int(current_user.get("id") or current_user.get("user_id") or 0) or None
        except (TypeError, ValueError, AttributeError):
            uid = None

    payload = {
        _FLAG_ASISTENCIA_RRHH_COL: val,
        _FLAG_ASISTENCIA_RRHH_EN_COL: stamp,
        _FLAG_ASISTENCIA_RRHH_POR_COL: uid,
    }
    if not val:
        payload[_FLAG_ASISTENCIA_RRHH_APAGADA_COL] = stamp

    if _ensure_asistencia_rrhh_column(sb):
        try:
            sb.table("contratos").update(payload).eq("id", cid).execute()
            _FLAG_ASISTENCIA_RRHH_SCHEMA["ok"] = True
            _FLAG_ASISTENCIA_RRHH_SCHEMA["ts"] = time.monotonic()
            return val
        except Exception as exc:
            # Si fallan columnas de auditoría, intentar solo el flag booleano.
            text = str(exc).lower()
            if (
                _FLAG_ASISTENCIA_RRHH_EN_COL in text
                or _FLAG_ASISTENCIA_RRHH_APAGADA_COL in text
                or _FLAG_ASISTENCIA_RRHH_POR_COL in text
            ):
                try:
                    sb.table("contratos").update(
                        {_FLAG_ASISTENCIA_RRHH_COL: val}
                    ).eq("id", cid).execute()
                    _guardar_flag_asistencia_rrhh_fallback(
                        sb, cid, val, user_id=uid, ahora_iso=stamp,
                    )
                    return val
                except Exception as exc2:
                    exc = exc2
            if not _is_missing_asistencia_rrhh_col(exc):
                raise ValueError(
                    f"No se pudo guardar {_FLAG_ASISTENCIA_RRHH_COL}. Detalle: {exc}"
                ) from exc
            _FLAG_ASISTENCIA_RRHH_SCHEMA["ok"] = False
            _FLAG_ASISTENCIA_RRHH_SCHEMA["ts"] = time.monotonic()
            _try_reload_postgrest_schema(sb)

    try:
        return _guardar_flag_asistencia_rrhh_fallback(
            sb, cid, val, user_id=uid, ahora_iso=stamp,
        )
    except Exception as exc:
        raise ValueError(
            f"No se pudo guardar {_FLAG_ASISTENCIA_RRHH_COL} "
            f"(ni columna ni fallback). Detalle: {exc}"
        ) from exc


def get_asistencia_rrhh_policy(sb, contrato_id: int) -> dict:
    from bitacora_asistencia_rrhh_policy import policy_snapshot

    meta = _leer_meta_asistencia_rrhh_activa(sb, contrato_id)
    return policy_snapshot(
        contrato_id,
        activa_en_exento=bool(meta.get("activa")),
        activa_en=meta.get("activa_en"),
        activa_por=meta.get("activa_por"),
        apagada_en=meta.get("apagada_en"),
    )


def get_apagada_en_asistencia_rrhh(sb, contrato_id: int):
    """Cutoff: personal creado después solo se aprueba individualmente."""
    return _leer_meta_asistencia_rrhh_activa(sb, contrato_id).get("apagada_en")


def _puede_personal_manual(sb, current_user, contrato_id: int) -> bool:
    """
    Cargo/cantidad manual permitido si:
    - Desarrollador + contrato ICCU-CTO-1574-2025, o
    - Contrato exento (ID 3) con gate RRHH aún no activo (periodo legado / no activado).
    """
    from bitacora_asistencia_rrhh_policy import (
        es_contrato_exento_asistencia_rrhh,
        requiere_asistencia_rrhh_aprobado,
    )
    from bitacora_permissions import _es_desarrollador_seguro

    if es_contrato_exento_asistencia_rrhh(contrato_id):
        flag = _leer_flag_asistencia_rrhh_activa(sb, contrato_id)
        if not requiere_asistencia_rrhh_aprobado(contrato_id, activa_en_exento=flag):
            return True

    if not _es_desarrollador_seguro(current_user):
        return False
    num = _contrato_numero(sb, contrato_id).upper()
    return num == BITACORA_CARGO_CANTIDAD_TEMP_CONTRATO_NUMERO.upper()


def _normalizar_adjuntos_flex(raw, *, max_n: int = 20) -> List[dict]:
    """Adjuntos genéricos (vales, preoperacionales) sin tope de fotos de bitácora."""
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw:
        ref = _normalizar_imagen_ref(item) if isinstance(item, dict) else None
        if ref:
            out.append(ref)
        if len(out) >= max_n:
            break
    return out


def _normalizar_materiales(raw) -> List[dict]:
    """
    Materiales de obra (ingreso/salida).
    Shape:
      movimiento: ingreso|salida
      tipo_material, proveedor, cantidad, placa (legacy; UI oculta placa)
      numeros_vale: texto libre (números de vale del día)
      adjuntos: máx. 2 (foto remisión / soporte)
      ubicacion_pk / ubicacion_pk_id: PK del plano (Cantidades/Presupuesto)
      ubicacion_lat / ubicacion_lng: opcional (meta del clic en mapa)
    Compat: si vienen `vales` como lista de adjuntos (diseño anterior), se migran a adjuntos.
    """
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        mov = str(item.get("movimiento") or item.get("tipo_movimiento") or "ingreso").strip().lower()
        if mov not in ("ingreso", "salida"):
            mov = "ingreso"
        tipo = str(item.get("tipo_material") or item.get("tipo") or "").strip()
        proveedor = str(item.get("proveedor") or "").strip()
        placa = str(item.get("placa") or item.get("placa_vehiculo") or "").strip()
        numeros_vale = str(item.get("numeros_vale") or item.get("numero_vale") or "").strip()
        try:
            cantidad = float(item.get("cantidad") or 0)
        except (TypeError, ValueError):
            cantidad = 0.0
        if cantidad < 0:
            cantidad = 0.0

        adjuntos_raw = item.get("adjuntos")
        if not isinstance(adjuntos_raw, list):
            legacy = item.get("vales")
            if isinstance(legacy, list) and legacy and isinstance(legacy[0], dict):
                adjuntos_raw = legacy
            else:
                adjuntos_raw = []
        if not numeros_vale and isinstance(item.get("vales"), str):
            numeros_vale = str(item.get("vales") or "").strip()

        adjuntos = _normalizar_adjuntos_flex(adjuntos_raw, max_n=2)

        ubicacion_pk = str(
            item.get("ubicacion_pk") or item.get("pk_label") or item.get("pk") or ""
        ).strip() or None
        ubicacion_pk_id = item.get("ubicacion_pk_id") or item.get("pk_id_id") or item.get("pk_id")
        if ubicacion_pk_id is not None and ubicacion_pk_id != "":
            try:
                ubicacion_pk_id = int(ubicacion_pk_id)
            except (TypeError, ValueError):
                ubicacion_pk_id = str(ubicacion_pk_id).strip() or None
        else:
            ubicacion_pk_id = None

        ubicacion_tramo = str(
            item.get("ubicacion_tramo") or ""
        ).strip() or None
        # Tramo operativo por fila (maestro contrato) — distinto de ubicacion_tramo del mapa.
        tramo_fila = _normalize_tramo(item.get("tramo"))
        ubicacion_costado = str(
            item.get("ubicacion_costado") or item.get("costado") or item.get("calzada") or ""
        ).strip() or None
        ubicacion_infraestructura = str(
            item.get("ubicacion_infraestructura") or item.get("infraestructura") or ""
        ).strip() or None

        ubicacion_lat = None
        ubicacion_lng = None
        for key_lat, key_lng in (
            ("ubicacion_lat", "ubicacion_lng"),
            ("lat", "lng"),
            ("coord_lat", "coord_lng"),
        ):
            raw_lat = item.get(key_lat)
            raw_lng = item.get(key_lng)
            if raw_lat is None or raw_lng is None or raw_lat == "" or raw_lng == "":
                continue
            try:
                ubicacion_lat = float(raw_lat)
                ubicacion_lng = float(raw_lng)
            except (TypeError, ValueError):
                ubicacion_lat = None
                ubicacion_lng = None
                continue
            if not (-90.0 <= ubicacion_lat <= 90.0 and -180.0 <= ubicacion_lng <= 180.0):
                ubicacion_lat = None
                ubicacion_lng = None
                continue
            break

        if not any([
            tipo, proveedor, placa, numeros_vale, adjuntos, cantidad,
            ubicacion_pk, ubicacion_pk_id is not None, ubicacion_lat is not None,
            ubicacion_tramo, ubicacion_costado, ubicacion_infraestructura, tramo_fila,
        ]):
            continue
        row = {
            "movimiento": mov,
            "tipo_material": tipo,
            "proveedor": proveedor,
            "cantidad": cantidad,
            "placa": placa,
            "numeros_vale": numeros_vale,
            "adjuntos": adjuntos,
        }
        if tramo_fila:
            row["tramo"] = tramo_fila
        if ubicacion_pk:
            row["ubicacion_pk"] = ubicacion_pk
        if ubicacion_pk_id is not None:
            row["ubicacion_pk_id"] = ubicacion_pk_id
        if ubicacion_tramo:
            row["ubicacion_tramo"] = ubicacion_tramo
        if ubicacion_costado:
            row["ubicacion_costado"] = ubicacion_costado
        if ubicacion_infraestructura:
            row["ubicacion_infraestructura"] = ubicacion_infraestructura
        if ubicacion_lat is not None and ubicacion_lng is not None:
            row["ubicacion_lat"] = round(ubicacion_lat, 7)
            row["ubicacion_lng"] = round(ubicacion_lng, 7)
        out.append(row)
    return out


def _validar_tramos_filas_diario(
    *,
    asistencia: Optional[List[dict]] = None,
    materiales: Optional[List[dict]] = None,
    equipos_uso: Optional[List[dict]] = None,
) -> None:
    """Exige Tramo en cada fila con contenido (Personal / Maquinaria / Materiales)."""
    for row in asistencia or []:
        if not isinstance(row, dict):
            continue
        if not str(row.get("nombre") or "").strip():
            continue
        _require_tramo_fila(row.get("tramo"), contexto="fila de Personal en obra")
    for row in materiales or []:
        if not isinstance(row, dict):
            continue
        # Misma regla que Personal/Maquinaria: solo filas con contenido.
        # Antes se exigía tramo también en filas vacías → 400 engañoso.
        tiene = any([
            str(row.get("tipo_material") or "").strip(),
            str(row.get("proveedor") or "").strip(),
            str(row.get("placa") or "").strip(),
            str(row.get("numeros_vale") or row.get("numero_vale") or "").strip(),
            (isinstance(row.get("adjuntos"), list) and len(row.get("adjuntos") or []) > 0),
            float(row.get("cantidad") or 0) > 0,
            str(row.get("ubicacion_pk") or "").strip(),
            row.get("ubicacion_pk_id") not in (None, ""),
            row.get("ubicacion_lat") not in (None, ""),
            str(row.get("ubicacion_tramo") or "").strip(),
            str(row.get("ubicacion_costado") or "").strip(),
            str(row.get("ubicacion_infraestructura") or "").strip(),
        ])
        if not tiene:
            continue
        _require_tramo_fila(row.get("tramo"), contexto="fila de Materiales")
    for row in equipos_uso or []:
        if not isinstance(row, dict):
            continue
        if not str(row.get("equipo_nombre") or row.get("nombre") or "").strip():
            continue
        _require_tramo_fila(row.get("tramo"), contexto="fila de Maquinaria")


def _persist_materiales(mats: List[dict]) -> List[dict]:
    return [
        {
            **{k: v for k, v in m.items() if k != "adjuntos"},
            "adjuntos": _persist_adjuntos_sin_data_uri(m.get("adjuntos") or []),
        }
        for m in mats
    ]


def _persist_adjuntos_sin_data_uri(refs: List[dict]) -> List[dict]:
    store = []
    for im in refs:
        if not isinstance(im, dict):
            continue
        row = {
            "nombre": im.get("nombre"),
            "blob_path": im.get("blob_path"),
            "mime_type": im.get("mime_type"),
            "created_at": im.get("created_at"),
            "origen": im.get("origen"),
            "kind": im.get("kind") or "adjunto",
        }
        if im.get("content_hash"):
            row["content_hash"] = im["content_hash"]
        if not row.get("blob_path") and im.get("data_uri"):
            row["data_uri"] = im["data_uri"]
        if im.get("url") and not row.get("blob_path"):
            row["url"] = im["url"]
        store.append(row)
    return store


def _persist_preoperacional_fotos(
    preop: Any,
    *,
    contrato_id: int,
    entrada_id: int,
) -> dict:
    """Sube data_uri de fotos del preoperacional a blob y deja jsonb liviano."""
    if not isinstance(preop, dict):
        return {}
    out = dict(preop)
    respuestas = out.get("respuestas") if isinstance(out.get("respuestas"), dict) else {}
    next_resp: Dict[str, Any] = {}
    prefix = f"seguimiento-bitacora/{int(contrato_id)}/preoperacional"
    for iid, row in respuestas.items():
        if not isinstance(row, dict):
            continue
        rr = dict(row)
        fotos_in = rr.get("fotos") if isinstance(rr.get("fotos"), list) else []
        fotos_out: List[dict] = []
        for im in fotos_in:
            if not isinstance(im, dict):
                continue
            foto = {
                "nombre": im.get("nombre") or "foto.jpg",
                "mime_type": im.get("mime_type") or "image/jpeg",
                "blob_path": im.get("blob_path") or None,
                "item_id": im.get("item_id") or iid,
                "created_at": im.get("created_at"),
            }
            data_uri = im.get("data_uri") or im.get("data_base64")
            if not foto.get("blob_path") and data_uri:
                try:
                    uploaded = _upload_data_uri_imagen(
                        int(entrada_id),
                        str(foto["nombre"]),
                        str(data_uri),
                        str(foto["mime_type"]),
                        prefix=prefix,
                    )
                    if uploaded.get("blob_path"):
                        foto["blob_path"] = uploaded["blob_path"]
                        foto["mime_type"] = uploaded.get("mime_type") or foto["mime_type"]
                        if uploaded.get("nombre"):
                            foto["nombre"] = uploaded["nombre"]
                    else:
                        # Fallback: conservar data_uri si Azure no está disponible.
                        foto["data_uri"] = data_uri
                except Exception as exc:
                    _log.warning("preoperacional foto upload: %s", exc)
                    foto["data_uri"] = data_uri
            elif not foto.get("blob_path") and im.get("url"):
                foto["url"] = im["url"]
            fotos_out.append({k: v for k, v in foto.items() if v is not None})
        rr["fotos"] = fotos_out
        next_resp[str(iid)] = rr
    out["respuestas"] = next_resp
    return out


def _normalizar_horas_intermedias(raw) -> List[dict]:
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        # Opcional: placeholder "--:--" u hora basura no debe tumbar el PUT (400).
        hora = _parse_hora_opcional(item.get("hora"))
        if not hora:
            continue
        nota = str(item.get("nota") or "").strip()
        row = {"hora": hora[:5]}  # HH:MM
        if nota:
            row["nota"] = nota
        out.append(row)
    return out


def _normalizar_imagen_ref(raw: dict) -> Optional[dict]:
    if not isinstance(raw, dict):
        return None
    blob_path = raw.get("blob_path") or None
    data_uri = raw.get("data_uri") or None
    url = raw.get("url") or None
    if not blob_path and not data_uri and not url:
        return None
    out = {
        "nombre": str(raw.get("nombre") or "foto.png")[:200],
        "blob_path": blob_path,
        "mime_type": str(raw.get("mime_type") or "image/png"),
        "created_at": raw.get("created_at") or _now_utc().isoformat(),
        "origen": str(raw.get("origen") or "archivo")[:40],
        "kind": str(raw.get("kind") or "foto")[:40],
    }
    if raw.get("content_hash"):
        out["content_hash"] = str(raw["content_hash"]).lower()
    pie = str(raw.get("pie") or raw.get("caption") or "").strip()
    if pie:
        out["pie"] = pie[:300]
    if url and not blob_path and not data_uri:
        out["url"] = url
    if data_uri and not blob_path:
        out["data_uri"] = data_uri
    return out


def _normalizar_imagenes(raw) -> List[dict]:
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw:
        ref = _normalizar_imagen_ref(item) if isinstance(item, dict) else None
        if ref:
            out.append(ref)
        if len(out) >= MAX_IMAGENES_BITACORA:
            break
    return out


def _enrich_imagen_preview(ref: dict) -> Optional[dict]:
    """
    Metadatos de imagen para la API.

    No descarga blobs de Azure ni embebe data_uri: eso multiplicaba segundos
    (o decenas de segundos) en cada get/list/guardado. La UI obtiene bytes
    bajo demanda vía GET .../bitacora/media?path=...
    """
    if not isinstance(ref, dict):
        return None
    return dict(ref)


def assert_blob_path_del_contrato(contrato_id: int, blob_path: str) -> str:
    """Valida que el path pertenezca al prefijo de bitácora del contrato."""
    path = str(blob_path or "").strip().lstrip("/")
    if not path or ".." in path or path.startswith("/"):
        raise ValueError("Ruta de archivo no válida")
    prefix = f"seguimiento-bitacora/{int(contrato_id)}/"
    if not path.startswith(prefix):
        raise ValueError("Ruta de archivo no válida para este contrato")
    return path


def leer_media_bitacora(contrato_id: int, blob_path: str) -> Tuple[bytes, str]:
    """Lee bytes de un adjunto privado de bitácora (auth en la ruta HTTP)."""
    path = assert_blob_path_del_contrato(contrato_id, blob_path)
    from azure_blob_storage import download_blob_bytes_private

    data = download_blob_bytes_private(path)
    if not data:
        raise ValueError("Archivo no encontrado")
    lower = path.lower()
    if lower.endswith(".jpg") or lower.endswith(".jpeg"):
        mime = "image/jpeg"
    elif lower.endswith(".webp"):
        mime = "image/webp"
    elif lower.endswith(".gif"):
        mime = "image/gif"
    else:
        mime = "image/png"
    return data, mime


def _store_imagen_bytes(entrada_id: int, nombre: str, content: bytes, mime: str, prefix: str) -> dict:
    from azure_blob_storage import upload_blob_private

    safe = re.sub(r"[^\w.\-]+", "_", nombre or "foto.png")[:80]
    ts = int(_now_utc().timestamp() * 1000)
    blob_path = f"{prefix}/{int(entrada_id)}/{ts}_{safe}"
    stored_path = None
    try:
        upload_blob_private(blob_path, content, content_type=mime or "image/png", overwrite=True)
        stored_path = blob_path
    except Exception as exc:
        _log.warning("bitacora upload blob falló, data_uri fallback: %s", exc)
    digest = hashlib.sha256(content).hexdigest()
    b64 = base64.b64encode(content).decode("ascii")
    data_uri = f"data:{mime or 'image/png'};base64,{b64}"
    return {
        "nombre": nombre or "foto.png",
        "blob_path": stored_path,
        "mime_type": mime or "image/png",
        "created_at": _now_utc().isoformat(),
        "content_hash": digest,
        "data_uri": data_uri,
        "kind": "foto",
    }


def entrada_esta_cerrada(entrada: Optional[dict]) -> bool:
    if not entrada:
        return True
    return str(entrada.get("estado") or "").strip().lower() == "cerrado"


def _debe_autocerrar(entrada: dict, ahora: Optional[datetime] = None) -> bool:
    """True cuando ya venció la ventana de edición efectiva (normal D+1 o atrasado=día creación)."""
    if str(entrada.get("tipo") or "") != "diario":
        return False
    if entrada_esta_cerrada(entrada):
        return False
    cierre = momento_cierre_efectivo(entrada)
    if cierre is None:
        return False
    now = ahora or ahora_bogota()
    if now.tzinfo is None:
        now = now.replace(tzinfo=BOGOTA)
    return now >= cierre


# Motivos que la plataforma escribe en cierre_motivo (deben coincidir con el CHECK).
CIERRE_MOTIVOS_VALIDOS = frozenset({
    "manual",
    "automatico_dia",
    "automatico_atrasado",
    "creacion_evento",
})


def _is_cierre_motivo_check_violation(exc: BaseException) -> bool:
    text = str(exc or "")
    low = text.lower()
    return (
        "cierre_motivo" in low
        and (
            "23514" in low
            or "check constraint" in low
            or "seguimiento_bitacora_entrada_cierre_motivo_check" in low
        )
    )


def _ensure_cierre_motivo_constraint(sb) -> bool:
    """Best-effort: amplia el CHECK vía SUPABASE_DB_URL si está disponible."""
    try:
        from schema_migrations_runner import ensure_critical_migrations

        result = ensure_critical_migrations(
            only=("20261009010000_bitacora_cierre_motivo_automatico_atrasado.sql",),
        )
        if result.get("ok"):
            try:
                sb.rpc("sicoe_reload_postgrest_schema").execute()
            except Exception:
                try:
                    sb.rpc("pg_notify", {"channel": "pgrst", "payload": "reload schema"}).execute()
                except Exception:
                    pass
            return True
    except Exception as exc:
        _log.debug("_ensure_cierre_motivo_constraint: %s", exc)
    return False


def _aplicar_cierre(sb, entrada_id: int, user_id: Optional[int], motivo: str) -> dict:
    payload = {
        "estado": "cerrado",
        "cerrado_en": _now_utc().isoformat(),
        "cierre_motivo": motivo,
        "updated_at": _now_utc().isoformat(),
    }
    if user_id is not None:
        payload["cerrado_por"] = int(user_id)
    sb.table("seguimiento_bitacora_entrada").update(payload).eq("id", int(entrada_id)).execute()
    rows = (
        sb.table("seguimiento_bitacora_entrada")
        .select("*")
        .eq("id", int(entrada_id))
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else payload


def asegurar_autocierre_entrada(sb, entrada: dict, *, user_id: Optional[int] = None) -> dict:
    """Cierra el Reporte Diario al vencer su ventana de edición efectiva (lazy ensure)."""
    if not _debe_autocerrar(entrada):
        return entrada
    motivo = "automatico_atrasado" if es_reporte_atrasado(entrada) else "automatico_dia"
    try:
        closed = _aplicar_cierre(sb, int(entrada["id"]), user_id, motivo)
        return {**entrada, **closed}
    except Exception as exc:
        if motivo != "automatico_atrasado" or not _is_cierre_motivo_check_violation(exc):
            raise
        # CHECK antiguo sin automatico_atrasado: ampliar constraint y reintentar.
        _log.warning(
            "cierre_motivo automatico_atrasado rechazado (CHECK); intentando migración DDL: %s",
            exc,
        )
        _ensure_cierre_motivo_constraint(sb)
        try:
            closed = _aplicar_cierre(sb, int(entrada["id"]), user_id, "automatico_atrasado")
            return {**entrada, **closed}
        except Exception as exc2:
            if not _is_cierre_motivo_check_violation(exc2):
                raise
            # Último recurso: cerrar con automatico_dia para no tumbar el Libro digital.
            _log.warning(
                "reintento automatico_atrasado falló; cierre degradado a automatico_dia: %s",
                exc2,
            )
            closed = _aplicar_cierre(sb, int(entrada["id"]), user_id, "automatico_dia")
            return {**entrada, **closed}


def _fecha_creacion_bogota(entrada: dict) -> Optional[date]:
    """Día calendario (Bogotá) de creación del reporte; fallback a cerrado_en."""
    raw = entrada.get("created_at") or entrada.get("cerrado_en")
    if not raw:
        return None
    try:
        if isinstance(raw, datetime):
            dt = raw
        else:
            s = str(raw).strip().replace("Z", "+00:00")
            dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(BOGOTA).date()
    except (TypeError, ValueError):
        return None


def evento_editable_mismo_dia(
    entrada: dict,
    *,
    hoy: Optional[date] = None,
) -> bool:
    """True si el Evento aún es del día calendario de su creación (Bogotá)."""
    if str(entrada.get("tipo") or "") != "evento":
        return False
    creacion = _fecha_creacion_bogota(entrada)
    if creacion is None:
        return False
    return creacion == (hoy or hoy_bogota())


def assert_puede_editar_entrada(
    entrada: dict,
    current_user: Optional[dict] = None,
) -> None:
    """
    Diario abierto dentro de ventana efectiva: editable con permiso Editar (caller).
    - Flujo normal: hasta 23:59:59 del día siguiente a la Fecha.
    - Atrasado: hasta 23:59:59 del día de creación.
    Diario cerrado / vencido: inmutable salvo Desarrollador.
    Evento legacy independiente: ya no se edita (usar bloques en el Diario);
    Desarrollador puede intervenir.
    """
    es_dev = es_desarrollador_bitacora(current_user)
    tipo = str(entrada.get("tipo") or "")
    if tipo == "evento":
        if es_dev:
            return
        raise ValueError(
            "Los Reportes de Evento independientes ya no se editan. "
            "Los eventos viven dentro del Reporte Diario (ventana de gracia de un día). "
            "Solo el rol Desarrollador puede modificar entradas legacy."
        )
    # diario
    if _debe_autocerrar(entrada) and not es_dev:
        if es_reporte_atrasado(entrada):
            raise ValueError(
                "El Reporte Diario atrasado se cerró automáticamente al final del día "
                "en que fue creado (23:59:59) y es inmutable. "
                "Solo el rol Desarrollador puede modificarlo."
            )
        raise ValueError(
            "El Reporte Diario se cerró automáticamente al vencer su ventana de gracia "
            "(23:59:59 del día siguiente a su fecha) y es inmutable. "
            "Solo el rol Desarrollador puede modificarlo."
        )
    if entrada_esta_cerrada(entrada) and not es_dev:
        raise ValueError(
            "El Reporte Diario está cerrado y es inmutable. "
            "Solo el rol Desarrollador puede modificarlo."
        )


# ── Bloques de evento embebidos en Diario ─────────────────────────────────────

def _nuevo_evento_bloque_id() -> str:
    return str(uuid.uuid4())


def _detalle_evento_para_bloque(
    sb,
    contrato_id: int,
    evento_tipo: str,
    detalle_in: Any,
    *,
    user_id: Optional[int] = None,
) -> dict:
    detalle = detalle_in if isinstance(detalle_in, dict) else {}
    actividades = _normalizar_actividades_evento(detalle.get("actividades"))
    if evento_tipo == "incidente_sst":
        return {
            "descripcion_incidente": str(detalle.get("descripcion_incidente") or "").strip(),
            "lugar": str(detalle.get("lugar") or "").strip(),
            "personas_involucradas": str(detalle.get("personas_involucradas") or "").strip(),
            "acciones_inmediatas": str(detalle.get("acciones_inmediatas") or "").strip(),
            "gravedad": str(detalle.get("gravedad") or "leve").strip() or "leve",
            "requiere_seguimiento": bool(detalle.get("requiere_seguimiento")),
            "actividades": actividades,
        }
    if evento_tipo == "visita_terceros":
        lista_in = detalle.get("visitantes_lista")
        if lista_in is None and detalle.get("visitantes") is not None:
            lista_in = detalle.get("visitantes")
        lista = _normalizar_visitantes_lista(lista_in)
        synced = sync_visitantes_catalogo(sb, contrato_id, lista, user_id=user_id)
        return {
            "visitantes_lista": synced,
            "visitantes": _fmt_visitantes_texto(synced) or str(detalle.get("visitantes") or "").strip(),
            "entidad": str(detalle.get("entidad") or "").strip(),
            "motivo": str(detalle.get("motivo") or "").strip(),
            "actividades": actividades,
        }
    out = {k: v for k, v in detalle.items() if v is not None}
    if isinstance(detalle.get("visitantes_lista"), list):
        lista = _normalizar_visitantes_lista(detalle.get("visitantes_lista"))
        synced = sync_visitantes_catalogo(sb, contrato_id, lista, user_id=user_id)
        out["visitantes_lista"] = synced
        out["visitantes"] = _fmt_visitantes_texto(synced) or str(detalle.get("visitantes") or "").strip()
    out["actividades"] = actividades
    return out


def _persist_imagenes_bloque(imgs_in: Any, *, contrato_id: int, entrada_id: Optional[int] = None) -> List[dict]:
    imgs = _normalizar_imagenes(imgs_in)
    if len(imgs) > MAX_IMAGENES_BITACORA:
        raise ValueError(f"Máximo {MAX_IMAGENES_BITACORA} fotografías por evento")
    store: List[dict] = []
    for im in imgs:
        row = {
            "nombre": im.get("nombre"),
            "blob_path": im.get("blob_path"),
            "mime_type": im.get("mime_type"),
            "created_at": im.get("created_at"),
            "origen": im.get("origen"),
            "kind": im.get("kind"),
        }
        if im.get("content_hash"):
            row["content_hash"] = im["content_hash"]
        if im.get("pie"):
            row["pie"] = im["pie"]
        data_uri = im.get("data_uri") or im.get("data_base64")
        if not row.get("blob_path") and data_uri and entrada_id is not None:
            try:
                uploaded = _upload_data_uri_imagen(
                    int(entrada_id),
                    str(im.get("nombre") or f"evento-{_nuevo_evento_bloque_id()[:8]}.png"),
                    str(data_uri),
                    str(im.get("mime_type") or "image/png"),
                    prefix=f"seguimiento-bitacora/{int(contrato_id)}/eventos",
                )
                row.update({k: v for k, v in uploaded.items() if k in (
                    "nombre", "blob_path", "mime_type", "content_hash", "data_uri",
                )})
            except Exception as exc:
                _log.warning("eventos bloque imagen upload: %s", exc)
                row["data_uri"] = data_uri
        elif not row.get("blob_path") and data_uri:
            row["data_uri"] = data_uri
        if im.get("url") and not row.get("blob_path"):
            row["url"] = im["url"]
        store.append({k: v for k, v in row.items() if v is not None})
    return store


def _upload_data_uri_imagen(
    entrada_id: int,
    nombre: str,
    data_uri: str,
    mime: str,
    *,
    prefix: str,
) -> dict:
    """Decodifica data_uri/base64 y reutiliza almacenamiento privado de bitácora."""
    raw = str(data_uri or "")
    if "," in raw and raw.strip().lower().startswith("data:"):
        b64 = raw.split(",", 1)[1]
    else:
        b64 = raw
    content = base64.b64decode(b64)
    return _store_imagen_bytes(entrada_id, nombre, content, mime, prefix)


def _normalizar_eventos_bloques(
    sb,
    contrato_id: int,
    raw,
    *,
    user_id: Optional[int] = None,
    entrada_id: Optional[int] = None,
) -> List[dict]:
    if not isinstance(raw, list):
        return []
    out: List[dict] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        evento_tipo = str(item.get("evento_tipo") or "").strip()
        if evento_tipo not in EVENTO_TIPOS:
            continue
        bloque_id = str(item.get("id") or "").strip() or _nuevo_evento_bloque_id()
        detalle = _detalle_evento_para_bloque(
            sb, contrato_id, evento_tipo, item.get("evento_detalle"), user_id=user_id,
        )
        imagenes = _persist_imagenes_bloque(
            item.get("imagenes"), contrato_id=contrato_id, entrada_id=entrada_id,
        )
        out.append({
            "id": bloque_id,
            "evento_tipo": evento_tipo,
            "dirigido_a": str(item.get("dirigido_a") or "").strip() or None,
            "cuerpo_html": str(item.get("cuerpo_html") or ""),
            "evento_detalle": detalle,
            "imagenes": imagenes,
            "created_at": str(item.get("created_at") or _now_utc().isoformat()),
            "created_by": item.get("created_by"),
            "created_by_nombre": str(item.get("created_by_nombre") or "").strip() or None,
            "legacy_entrada_id": item.get("legacy_entrada_id"),
        })
    return out


def _evento_entrada_a_bloque(entrada: dict) -> dict:
    """Convierte una fila tipo=evento legacy en bloque embebido."""
    return {
        "id": f"legacy-{entrada.get('id')}",
        "evento_tipo": str(entrada.get("evento_tipo") or "").strip(),
        "dirigido_a": entrada.get("dirigido_a"),
        "cuerpo_html": str(entrada.get("cuerpo_html") or ""),
        "evento_detalle": entrada.get("evento_detalle") if isinstance(entrada.get("evento_detalle"), dict) else {},
        "imagenes": list(entrada.get("imagenes") or []) if isinstance(entrada.get("imagenes"), list) else [],
        "created_at": str(entrada.get("created_at") or _now_utc().isoformat()),
        "created_by": entrada.get("created_by"),
        "created_by_nombre": entrada.get("created_by_nombre"),
        "legacy_entrada_id": entrada.get("id"),
    }


def _ensure_diario_shell_for_fecha(
    sb,
    contrato_id: int,
    fecha: date,
    *,
    user_id: Optional[int] = None,
    meta: Optional[dict] = None,
) -> dict:
    """Obtiene o crea un diario mínimo para consolidar eventos legacy."""
    f = fecha.isoformat()
    rows = (
        sb.table("seguimiento_bitacora_entrada")
        .select("*")
        .eq("contrato_id", int(contrato_id))
        .eq("tipo", "diario")
        .eq("fecha", f)
        .limit(1)
        .execute()
        .data
        or []
    )
    if rows:
        return rows[0]
    ahora = ahora_bogota()
    abierto = fecha_en_ventana_gracia(fecha, ahora=ahora)
    meta = meta or {}
    payload = {
        "contrato_id": int(contrato_id),
        "tipo": "diario",
        "fecha": f,
        "estado": "abierto" if abierto else "cerrado",
        "hora_inicio_labores": "07:00:00",
        "personal": [],
        "asistencia_colaboradores": [],
        "novedades_personal": [],
        "materiales": [],
        "cuerpo_html": "",
        "imagenes": [],
        "eventos": [],
        "created_by": int(user_id) if user_id is not None else meta.get("created_by"),
        "created_by_nombre": meta.get("created_by_nombre") or "Migración eventos",
        "created_by_rol": meta.get("created_by_rol"),
        "created_at": _now_utc().isoformat(),
        "updated_at": _now_utc().isoformat(),
    }
    if not abierto:
        payload["cerrado_en"] = _now_utc().isoformat()
        payload["cierre_motivo"] = "automatico_dia"
    try:
        inserted = sb.table("seguimiento_bitacora_entrada").insert(payload).execute().data or []
        if inserted:
            return inserted[0]
    except Exception as exc:
        _log.warning("ensure_diario_shell insert: %s", exc)
        payload.pop("eventos", None)
        payload.pop("asistencia_colaboradores", None)
        payload.pop("novedades_personal", None)
        inserted = sb.table("seguimiento_bitacora_entrada").insert(payload).execute().data or []
        if inserted:
            return inserted[0]
    raise ValueError(f"No se pudo crear diario shell para {f}")


_SCHEMA_EVENTOS_CACHE: Dict[str, Any] = {"ts": 0.0, "flags": None}


def bitacora_schema_eventos_disponible(sb) -> Dict[str, bool]:
    """
    Detecta si el esquema remoto ya tiene columnas de unificación.
    Sin ellas la migración no puede embeber eventos y list_entradas debe
    seguir exponiendo filas tipo=evento para no perder visibilidad.
    """
    now = time.time()
    cached = _SCHEMA_EVENTOS_CACHE.get("flags")
    if cached is not None and (now - float(_SCHEMA_EVENTOS_CACHE.get("ts") or 0)) < 60.0:
        return dict(cached)

    flags = {"eventos": False, "consolidado_en_diario_id": False}
    try:
        sb.table("seguimiento_bitacora_entrada").select("eventos").limit(0).execute()
        flags["eventos"] = True
    except Exception as exc:
        _log.warning("bitacora schema sin columna eventos: %s", exc)
    try:
        sb.table("seguimiento_bitacora_entrada").select("consolidado_en_diario_id").limit(0).execute()
        flags["consolidado_en_diario_id"] = True
    except Exception as exc:
        _log.warning("bitacora schema sin columna consolidado_en_diario_id: %s", exc)
    _SCHEMA_EVENTOS_CACHE["flags"] = dict(flags)
    _SCHEMA_EVENTOS_CACHE["ts"] = now
    return flags


def _evento_no_consolidado(row: dict, *, schema_tiene_consolidado: bool) -> bool:
    """True si la fila tipo=evento debe seguir visible como documento independiente."""
    if str(row.get("tipo") or "") != "evento":
        return False
    if not schema_tiene_consolidado:
        return True
    return row.get("consolidado_en_diario_id") in (None, "")


def auditar_integridad_eventos(sb, contrato_id: int) -> dict:
    """
    Evidencia de integridad / visibilidad de eventos (legacy + embebidos).
    No modifica datos.
    """
    schema = bitacora_schema_eventos_disponible(sb)
    out: Dict[str, Any] = {
        "contrato_id": int(contrato_id),
        "schema": schema,
        "eventos_independientes": 0,
        "eventos_consolidados": 0,
        "diarios": 0,
        "diarios_con_bloques_evento": 0,
        "bloques_evento_embebidos": 0,
        "por_tipo_independiente": {},
        "muestra_independientes": [],
        "alerta": None,
    }
    try:
        rows = (
            sb.table("seguimiento_bitacora_entrada")
            .select(
                "id,tipo,fecha,evento_tipo,consolidado_en_diario_id,eventos"
                if schema["eventos"] and schema["consolidado_en_diario_id"]
                else (
                    "id,tipo,fecha,evento_tipo,eventos"
                    if schema["eventos"]
                    else (
                        "id,tipo,fecha,evento_tipo,consolidado_en_diario_id"
                        if schema["consolidado_en_diario_id"]
                        else "id,tipo,fecha,evento_tipo,cuerpo_html,evento_detalle,imagenes"
                    )
                )
            )
            .eq("contrato_id", int(contrato_id))
            .execute()
            .data
            or []
        )
    except Exception as exc:
        # Fallback mínimo si el select compuesto falla.
        try:
            rows = (
                sb.table("seguimiento_bitacora_entrada")
                .select("id,tipo,fecha,evento_tipo")
                .eq("contrato_id", int(contrato_id))
                .execute()
                .data
                or []
            )
        except Exception as exc2:
            out["alerta"] = f"No se pudo leer entradas: {exc2 or exc}"
            return out

    indep: List[dict] = []
    for r in rows:
        tipo = str(r.get("tipo") or "")
        if tipo == "diario":
            out["diarios"] += 1
            evs = r.get("eventos") if isinstance(r.get("eventos"), list) else []
            if evs:
                out["diarios_con_bloques_evento"] += 1
                out["bloques_evento_embebidos"] += len(evs)
        elif tipo == "evento":
            if _evento_no_consolidado(r, schema_tiene_consolidado=schema["consolidado_en_diario_id"]):
                out["eventos_independientes"] += 1
                indep.append(r)
                et = str(r.get("evento_tipo") or "sin_tipo") or "sin_tipo"
                out["por_tipo_independiente"][et] = int(out["por_tipo_independiente"].get(et) or 0) + 1
            else:
                out["eventos_consolidados"] += 1

    for r in indep[:12]:
        out["muestra_independientes"].append({
            "id": r.get("id"),
            "fecha": str(r.get("fecha") or "")[:10],
            "evento_tipo": r.get("evento_tipo"),
            "tiene_cuerpo": bool(str(r.get("cuerpo_html") or "").strip()),
            "tiene_detalle": isinstance(r.get("evento_detalle"), dict) and bool(r.get("evento_detalle")),
            "imagenes": len(r.get("imagenes") or []) if isinstance(r.get("imagenes"), list) else None,
        })

    if not schema["eventos"] or not schema["consolidado_en_diario_id"]:
        out["alerta"] = (
            "Esquema incompleto: faltan columnas de unificación "
            f"(eventos={schema['eventos']}, consolidado_en_diario_id={schema['consolidado_en_diario_id']}). "
            "Los Reportes de Evento siguen como filas independientes; la UI unificada "
            "debe listarlos explícitamente hasta aplicar la migración SQL."
        )
    elif out["eventos_independientes"] > 0 and out["bloques_evento_embebidos"] == 0:
        out["alerta"] = (
            f"Hay {out['eventos_independientes']} eventos independientes sin consolidar "
            "y ningún bloque embebido en diarios. Ejecutar migrar_eventos_legacy_contrato."
        )
    return out


def migrar_eventos_legacy_contrato(sb, contrato_id: int) -> int:
    """
    Idempotente: mueve eventos independientes no consolidados a bloques del
    diario de la misma fecha. Devuelve cantidad migrada.
    """
    schema = bitacora_schema_eventos_disponible(sb)
    if not schema["eventos"] or not schema["consolidado_en_diario_id"]:
        _log.error(
            "migrar_eventos_legacy bloqueada: esquema incompleto contrato=%s schema=%s. "
            "Aplicar backend/migrations/20260827220000_seguimiento_bitacora_eventos_en_diario.sql",
            contrato_id, schema,
        )
        return 0
    try:
        eventos = (
            sb.table("seguimiento_bitacora_entrada")
            .select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("tipo", "evento")
            .is_("consolidado_en_diario_id", "null")
            .order("fecha")
            .order("created_at")
            .execute()
            .data
            or []
        )
    except Exception as exc:
        # Columna aún no migrada en el esquema remoto.
        _log.error("migrar_eventos_legacy select falló contrato=%s: %s", contrato_id, exc)
        return 0
    if not eventos:
        return 0
    migrados = 0
    by_fecha: Dict[str, List[dict]] = {}
    for ev in eventos:
        f = str(ev.get("fecha") or "")[:10]
        if not f:
            continue
        by_fecha.setdefault(f, []).append(ev)
    for f, lista in by_fecha.items():
        try:
            fecha = _parse_fecha(f)
        except ValueError:
            continue
        meta0 = lista[0] if lista else {}
        try:
            diario = _ensure_diario_shell_for_fecha(
                sb, contrato_id, fecha,
                user_id=meta0.get("created_by"),
                meta=meta0,
            )
        except Exception as exc:
            _log.warning("migrar ensure diario %s: %s", f, exc)
            continue
        existentes = diario.get("eventos") if isinstance(diario.get("eventos"), list) else []
        legacy_ids = {
            b.get("legacy_entrada_id")
            for b in existentes
            if isinstance(b, dict) and b.get("legacy_entrada_id") is not None
        }
        nuevos = list(existentes)
        ids_marcados: List[int] = []
        for ev in lista:
            eid = ev.get("id")
            if eid in legacy_ids:
                ids_marcados.append(int(eid))
                continue
            bloque = _evento_entrada_a_bloque(ev)
            if bloque.get("evento_tipo") not in EVENTO_TIPOS:
                continue
            nuevos.append(bloque)
            if eid is not None:
                ids_marcados.append(int(eid))
                legacy_ids.add(eid)
        if not ids_marcados:
            continue
        try:
            sb.table("seguimiento_bitacora_entrada").update({
                "eventos": nuevos,
                "updated_at": _now_utc().isoformat(),
            }).eq("id", int(diario["id"])).execute()
            for eid in ids_marcados:
                sb.table("seguimiento_bitacora_entrada").update({
                    "consolidado_en_diario_id": int(diario["id"]),
                    "updated_at": _now_utc().isoformat(),
                }).eq("id", int(eid)).execute()
            migrados += len(ids_marcados)
        except Exception as exc:
            _log.warning("migrar_eventos_legacy update fecha=%s: %s", f, exc)
    return migrados


# ── Catálogo de cargos personalizados ─────────────────────────────────────────

def _norm_nombre_cargo(nombre: str) -> str:
    s = str(nombre or "").strip().lower()
    s = re.sub(r"\s+", " ", s)
    return s


def list_cargos_custom(sb, contrato_id: int) -> List[dict]:
    try:
        return (
            sb.table("seguimiento_bitacora_cargo")
            .select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("activo", True)
            .order("nombre")
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _log.debug("list_cargos_custom: %s", exc)
        return []


def upsert_cargo_custom(
    sb,
    contrato_id: int,
    nombre: str,
    *,
    user_id: Optional[int] = None,
) -> Optional[dict]:
    nombre_limpio = _normalizar_nombre_cargo_propio(nombre)
    if not nombre_limpio:
        return None
    # No duplicar plantilla fija
    plantilla_norm = {_norm_nombre_cargo(c) for c in CARGOS_PERSONAL_PLANTILLA if c != "Otro"}
    nombre_norm = _norm_nombre_cargo(nombre_limpio)
    if nombre_norm in plantilla_norm or nombre_norm == "otro":
        return None
    try:
        existentes = (
            sb.table("seguimiento_bitacora_cargo")
            .select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("nombre_norm", nombre_norm)
            .limit(5)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _log.warning("upsert_cargo_custom select: %s", exc)
        return None
    for row in existentes:
        if row.get("activo"):
            return row
        updated = (
            sb.table("seguimiento_bitacora_cargo")
            .update({
                "activo": True,
                "nombre": nombre_limpio,
                "updated_at": _now_utc().isoformat(),
            })
            .eq("id", int(row["id"]))
            .execute()
            .data
            or []
        )
        return updated[0] if updated else {**row, "activo": True, "nombre": nombre_limpio}
    payload = {
        "contrato_id": int(contrato_id),
        "nombre": nombre_limpio,
        "nombre_norm": nombre_norm,
        "activo": True,
        "created_by": int(user_id) if user_id is not None else None,
        "created_at": _now_utc().isoformat(),
        "updated_at": _now_utc().isoformat(),
    }
    try:
        inserted = sb.table("seguimiento_bitacora_cargo").insert(payload).execute().data or []
        return inserted[0] if inserted else None
    except Exception as exc:
        _log.warning("upsert_cargo_custom insert: %s", exc)
        return None


def sync_cargos_desde_personal(
    sb,
    contrato_id: int,
    personal: List[dict],
    *,
    user_id: Optional[int] = None,
) -> None:
    """Persiste cargos escritos en «Otro: ¿Cuál?» al catálogo del contrato."""
    for item in personal or []:
        if not isinstance(item, dict):
            continue
        cargo = str(item.get("cargo") or "").strip()
        otro = str(item.get("cargo_otro") or "").strip()
        if cargo.lower().startswith("otro") and otro:
            upsert_cargo_custom(sb, contrato_id, otro, user_id=user_id)
        elif cargo and _norm_nombre_cargo(cargo) not in {
            _norm_nombre_cargo(c) for c in CARGOS_PERSONAL_PLANTILLA
        }:
            # Cargo ya persistido como fila propia (no plantilla)
            upsert_cargo_custom(sb, contrato_id, cargo, user_id=user_id)


def plantilla_personal_contrato(sb, contrato_id: int) -> List[dict]:
    """Plantilla fija + cargos custom del contrato (sin «Otro» al final de los custom)."""
    base = list(CARGOS_PERSONAL_PLANTILLA)
    # Insertar custom antes de «Otro»
    custom = list_cargos_custom(sb, contrato_id)
    nombres_base = {_norm_nombre_cargo(c) for c in base}
    extras = []
    for row in custom:
        n = str(row.get("nombre") or "").strip()
        if n and _norm_nombre_cargo(n) not in nombres_base:
            extras.append(n)
            nombres_base.add(_norm_nombre_cargo(n))
    if "Otro" in base:
        idx = base.index("Otro")
        merged = base[:idx] + extras + base[idx:]
    else:
        merged = base + extras
    return [{"cargo": c, "cantidad": 0, "cargo_otro": ""} for c in merged]


# ── Catálogo de tipo de material (Bitácora de Obra, independiente de Almacén) ──
#
# Fuente de verdad exclusiva: public.seguimiento_bitacora_tipo_material
# (por contrato). Nunca consultar, referenciar ni mezclar el catálogo de
# insumos del módulo Almacén.

TABLA_TIPO_MATERIAL_BITACORA = "seguimiento_bitacora_tipo_material"


def _norm_nombre_tipo_material(nombre: str) -> str:
    s = str(nombre or "").strip().lower()
    s = re.sub(r"\s+", " ", s)
    return s


def _norm_nombre_visitante(nombre: str) -> str:
    s = str(nombre or "").strip().lower()
    s = re.sub(r"\s+", " ", s)
    return s


def _extraer_tipos_material_de_filas(materiales) -> List[str]:
    """Extrae nombres de tipo_material desde JSON de Bitácora (no Almacén)."""
    if isinstance(materiales, str):
        try:
            import json
            materiales = json.loads(materiales)
        except Exception:
            return []
    if not isinstance(materiales, list):
        return []
    out: List[str] = []
    for item in materiales:
        if not isinstance(item, dict):
            continue
        tipo = str(item.get("tipo_material") or item.get("tipo") or "").strip()
        if tipo:
            out.append(tipo)
    return out


def backfill_tipos_material_desde_entradas(
    sb,
    contrato_id: int,
    *,
    user_id: Optional[int] = None,
) -> int:
    """
    Rellena el catálogo Bitácora con tipos ya guardados en Reportes Diario
    del mismo contrato (columna materiales). No toca Almacén.
    """
    try:
        rows = (
            sb.table("seguimiento_bitacora_entrada")
            .select("materiales")
            .eq("contrato_id", int(contrato_id))
            .eq("tipo", "diario")
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _log.warning(
            "backfill_tipos_material_desde_entradas contrato=%s: %s",
            contrato_id, exc,
        )
        return 0
    seen: set = set()
    guardados = 0
    for row in rows:
        for tipo in _extraer_tipos_material_de_filas(row.get("materiales")):
            nn = _norm_nombre_tipo_material(tipo)
            if not nn or nn in seen:
                continue
            seen.add(nn)
            if upsert_tipo_material(sb, contrato_id, tipo, user_id=user_id):
                guardados += 1
    return guardados


def list_tipos_material(
    sb,
    contrato_id: int,
    q: str = "",
    *,
    backfill: bool = True,
    user_id: Optional[int] = None,
) -> List[dict]:
    """
    Lista el catálogo propio de Bitácora por contrato.
    Si está vacío (o se pide backfill), rellena desde materiales de diarios
    previos del mismo contrato — nunca desde Almacén.
    """
    if backfill:
        try:
            existentes_prev = (
                sb.table(TABLA_TIPO_MATERIAL_BITACORA)
                .select("id")
                .eq("contrato_id", int(contrato_id))
                .eq("activo", True)
                .limit(1)
                .execute()
                .data
                or []
            )
            if not existentes_prev:
                backfill_tipos_material_desde_entradas(
                    sb, contrato_id, user_id=user_id,
                )
        except Exception as exc:
            _log.warning(
                "list_tipos_material backfill contrato=%s (¿migración aplicada?): %s",
                contrato_id, exc,
            )
    try:
        rows = (
            sb.table(TABLA_TIPO_MATERIAL_BITACORA)
            .select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("activo", True)
            .order("nombre")
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _log.warning(
            "list_tipos_material contrato=%s (¿migración aplicada?): %s",
            contrato_id, exc,
        )
        return []
    needle = _norm_nombre_tipo_material(q)
    if not needle:
        return rows
    return [r for r in rows if needle in _norm_nombre_tipo_material(r.get("nombre") or "")]


def upsert_tipo_material(
    sb,
    contrato_id: int,
    nombre: str,
    *,
    user_id: Optional[int] = None,
) -> Optional[dict]:
    """Inserta/reactiva un tipo en el catálogo Bitácora (no Almacén)."""
    nombre_limpio = str(nombre or "").strip()
    if not nombre_limpio:
        return None
    nombre_norm = _norm_nombre_tipo_material(nombre_limpio)
    try:
        existentes = (
            sb.table(TABLA_TIPO_MATERIAL_BITACORA)
            .select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("nombre_norm", nombre_norm)
            .limit(5)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _log.warning(
            "upsert_tipo_material select contrato=%s (¿migración aplicada?): %s",
            contrato_id, exc,
        )
        return None
    for row in existentes:
        if row.get("activo"):
            return row
        updated = (
            sb.table(TABLA_TIPO_MATERIAL_BITACORA)
            .update({
                "activo": True,
                "nombre": nombre_limpio,
                "updated_at": _now_utc().isoformat(),
            })
            .eq("id", int(row["id"]))
            .execute()
            .data
            or []
        )
        return updated[0] if updated else {**row, "activo": True, "nombre": nombre_limpio}
    payload = {
        "contrato_id": int(contrato_id),
        "nombre": nombre_limpio,
        "nombre_norm": nombre_norm,
        "activo": True,
        "created_by": int(user_id) if user_id is not None else None,
        "created_at": _now_utc().isoformat(),
        "updated_at": _now_utc().isoformat(),
    }
    try:
        inserted = (
            sb.table(TABLA_TIPO_MATERIAL_BITACORA).insert(payload).execute().data or []
        )
        return inserted[0] if inserted else None
    except Exception as exc:
        _log.warning(
            "upsert_tipo_material insert contrato=%s (¿migración aplicada?): %s",
            contrato_id, exc,
        )
        return None


def sync_tipos_material_desde_materiales(
    sb,
    contrato_id: int,
    materiales: List[dict],
    *,
    user_id: Optional[int] = None,
) -> None:
    """Persiste tipos nuevos del Reporte Diario en el catálogo Bitácora (no Almacén)."""
    for item in materiales or []:
        if not isinstance(item, dict):
            continue
        tipo = str(item.get("tipo_material") or item.get("tipo") or "").strip()
        if tipo:
            upsert_tipo_material(sb, contrato_id, tipo, user_id=user_id)


def list_visitantes(sb, contrato_id: int, q: str = "") -> List[dict]:
    try:
        rows = (
            sb.table("seguimiento_bitacora_visitante")
            .select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("activo", True)
            .order("nombre")
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _log.debug("list_visitantes: %s", exc)
        return []
    needle = _norm_nombre_visitante(q)
    if not needle:
        return rows
    return [
        r for r in rows
        if needle in _norm_nombre_visitante(r.get("nombre") or "")
        or needle in _norm_nombre_visitante(r.get("cargo") or "")
    ]


def upsert_visitante(
    sb,
    contrato_id: int,
    nombre: str,
    *,
    cargo: str = "",
    user_id: Optional[int] = None,
) -> Optional[dict]:
    nombre_limpio = str(nombre or "").strip()
    if not nombre_limpio:
        return None
    nombre_norm = _norm_nombre_visitante(nombre_limpio)
    cargo_limpio = str(cargo or "").strip()
    try:
        existentes = (
            sb.table("seguimiento_bitacora_visitante")
            .select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("nombre_norm", nombre_norm)
            .limit(5)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _log.warning("upsert_visitante select: %s", exc)
        return None
    for row in existentes:
        patch = {
            "activo": True,
            "nombre": nombre_limpio,
            "updated_at": _now_utc().isoformat(),
        }
        if cargo_limpio:
            patch["cargo"] = cargo_limpio
        if row.get("activo") and (
            not cargo_limpio or str(row.get("cargo") or "").strip() == cargo_limpio
        ) and str(row.get("nombre") or "") == nombre_limpio:
            return row
        try:
            updated = (
                sb.table("seguimiento_bitacora_visitante")
                .update(patch)
                .eq("id", int(row["id"]))
                .execute()
                .data
                or []
            )
            return updated[0] if updated else {**row, **patch}
        except Exception as exc:
            _log.warning("upsert_visitante update: %s", exc)
            return {**row, **patch}
    payload = {
        "contrato_id": int(contrato_id),
        "nombre": nombre_limpio,
        "nombre_norm": nombre_norm,
        "cargo": cargo_limpio,
        "activo": True,
        "created_by": int(user_id) if user_id is not None else None,
        "created_at": _now_utc().isoformat(),
        "updated_at": _now_utc().isoformat(),
    }
    try:
        inserted = sb.table("seguimiento_bitacora_visitante").insert(payload).execute().data or []
        return inserted[0] if inserted else None
    except Exception as exc:
        _log.warning("upsert_visitante insert: %s", exc)
        return None


def _normalizar_visitantes_lista(raw) -> List[dict]:
    out: List[dict] = []
    if isinstance(raw, list):
        for item in raw:
            if not isinstance(item, dict):
                continue
            nombre = str(item.get("nombre") or "").strip()
            if not nombre:
                continue
            cargo = str(item.get("cargo") or "").strip()
            vid = item.get("visitante_id")
            uid = item.get("usuario_id")
            try:
                vid_i = int(vid) if vid is not None and vid != "" else None
            except (TypeError, ValueError):
                vid_i = None
            try:
                uid_i = int(uid) if uid is not None and uid != "" else None
            except (TypeError, ValueError):
                uid_i = None
            # Ids de usuario de plataforma son positivos; no confundir con visitante_id.
            if uid_i is not None and uid_i <= 0:
                uid_i = None
            origen = str(item.get("origen") or "").strip() or (
                "plataforma" if uid_i is not None else ("catalogo" if vid_i is not None else None)
            )
            out.append({
                "visitante_id": vid_i,
                "usuario_id": uid_i,
                "nombre": nombre,
                "cargo": cargo,
                "origen": origen,
            })
        return out
    # Legacy: texto libre "Ana (Auditora), Luis"
    texto = str(raw or "").strip()
    if not texto:
        return out
    for part in re.split(r"[,;\n]+", texto):
        part = part.strip()
        if not part:
            continue
        m = re.match(r"^(.+?)\s*\(([^)]*)\)\s*$", part)
        if m:
            out.append({
                "visitante_id": None, "usuario_id": None,
                "nombre": m.group(1).strip(), "cargo": m.group(2).strip(),
                "origen": None,
            })
        else:
            out.append({
                "visitante_id": None, "usuario_id": None,
                "nombre": part, "cargo": "", "origen": None,
            })
    return out


def _normalizar_actividades_evento(raw) -> List[dict]:
    """
    Tabla estructurada de Actividades del Reporte de Evento (evento_detalle.actividades).
    Independiente del cuerpo_html / tabla libre TipTap.
    """
    if not isinstance(raw, list):
        return []
    out: List[dict] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        actividad = str(item.get("actividad") or "").strip()
        abs_inicio = str(item.get("abs_inicio") or item.get("abs_ini") or "").strip()
        abs_fin = str(item.get("abs_fin") or "").strip()
        cantidad = str(item.get("cantidad") or "").strip()
        observacion = str(
            item.get("observacion") or item.get("observaciones") or ""
        ).strip()

        ubicacion_pk = str(
            item.get("ubicacion_pk") or item.get("pk_label") or item.get("pk") or ""
        ).strip() or None
        ubicacion_pk_id = item.get("ubicacion_pk_id") or item.get("pk_id_id") or item.get("pk_id")
        if ubicacion_pk_id is not None and ubicacion_pk_id != "":
            try:
                ubicacion_pk_id = int(ubicacion_pk_id)
            except (TypeError, ValueError):
                ubicacion_pk_id = str(ubicacion_pk_id).strip() or None
        else:
            ubicacion_pk_id = None

        ubicacion_tramo = str(
            item.get("ubicacion_tramo") or item.get("tramo") or ""
        ).strip() or None
        ubicacion_costado = str(
            item.get("ubicacion_costado") or item.get("costado") or item.get("calzada") or ""
        ).strip() or None
        ubicacion_infraestructura = str(
            item.get("ubicacion_infraestructura") or item.get("infraestructura") or ""
        ).strip() or None

        ubicacion_lat = None
        ubicacion_lng = None
        for key_lat, key_lng in (
            ("ubicacion_lat", "ubicacion_lng"),
            ("lat", "lng"),
        ):
            raw_lat = item.get(key_lat)
            raw_lng = item.get(key_lng)
            if raw_lat is None or raw_lng is None or raw_lat == "" or raw_lng == "":
                continue
            try:
                ubicacion_lat = float(raw_lat)
                ubicacion_lng = float(raw_lng)
            except (TypeError, ValueError):
                ubicacion_lat = ubicacion_lng = None
                continue
            break

        if not any([
            actividad, abs_inicio, abs_fin, ubicacion_pk, ubicacion_pk_id is not None,
            cantidad, observacion,
        ]):
            continue

        out.append({
            "actividad": actividad,
            "abs_inicio": abs_inicio,
            "abs_fin": abs_fin,
            "ubicacion_pk": ubicacion_pk,
            "ubicacion_pk_id": ubicacion_pk_id,
            "ubicacion_tramo": ubicacion_tramo,
            "ubicacion_costado": ubicacion_costado,
            "ubicacion_infraestructura": ubicacion_infraestructura,
            "ubicacion_lat": ubicacion_lat,
            "ubicacion_lng": ubicacion_lng,
            "cantidad": cantidad,
            "observacion": observacion,
        })
    return out


def _fmt_visitantes_texto(lista: List[dict]) -> str:
    parts = []
    for v in lista or []:
        nombre = str(v.get("nombre") or "").strip()
        if not nombre:
            continue
        cargo = str(v.get("cargo") or "").strip()
        parts.append(f"{nombre} ({cargo})" if cargo else nombre)
    return ", ".join(parts)


def sync_visitantes_catalogo(
    sb,
    contrato_id: int,
    visitantes: List[dict],
    *,
    user_id: Optional[int] = None,
) -> List[dict]:
    """Upsert catálogo (solo no-plataforma) y snapshot inmutable para evento_detalle."""
    synced: List[dict] = []
    for item in visitantes or []:
        if not isinstance(item, dict):
            continue
        nombre = str(item.get("nombre") or "").strip()
        if not nombre:
            continue
        cargo = str(item.get("cargo") or "").strip()
        uid = item.get("usuario_id")
        try:
            uid_i = int(uid) if uid is not None and uid != "" else None
        except (TypeError, ValueError):
            uid_i = None
        if uid_i is not None and uid_i > 0:
            # Usuario ClaraCore: no se duplica en catálogo de visitantes.
            if not cargo:
                raise ValueError(
                    f"El asistente «{nombre}» es usuario de la plataforma y requiere cargo."
                )
            synced.append({
                "usuario_id": uid_i,
                "visitante_id": None,
                "nombre": nombre,
                "cargo": cargo,
                "origen": "plataforma",
            })
            continue
        cat = upsert_visitante(
            sb, contrato_id, nombre, cargo=cargo, user_id=user_id,
        )
        synced.append({
            "visitante_id": int(cat["id"]) if cat and cat.get("id") is not None else item.get("visitante_id"),
            "usuario_id": None,
            "nombre": str((cat or {}).get("nombre") or nombre),
            "cargo": cargo or str((cat or {}).get("cargo") or "").strip(),
            "origen": "catalogo",
        })
    return synced


ESTADOS_COLABORADOR = ("activo", "incapacitado", "inactivo", "retirado")
DOCUMENTO_TIPOS_COLABORADOR = ("CC", "CE", "TI", "PA", "NIT", "OTRO")
HORA_INGRESO_DEFAULT = "07:30"
HORA_SALIDA_DEFAULT = "16:30"
# Solo Activo (RRHH) cuenta en el Resumen por cargo.
ESTADOS_CUENTAN_RESUMEN = frozenset({"activo"})


def _norm_documento_numero(raw) -> str:
    return re.sub(r"\D+", "", str(raw or ""))


def _parse_fecha_iso(raw) -> Optional[str]:
    """Normaliza a YYYY-MM-DD o None."""
    if raw is None:
        return None
    if hasattr(raw, "isoformat"):
        try:
            return raw.isoformat()[:10]
        except Exception:
            return None
    s = str(raw).strip()
    if not s:
        return None
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", s)
    if not m:
        return None
    y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if mo < 1 or mo > 12 or d < 1 or d > 31:
        return None
    return f"{y:04d}-{mo:02d}-{d:02d}"


def _capitalizar_nombre_propio(nombre: str) -> str:
    parts = re.split(r"\s+", str(nombre or "").strip())
    out = []
    for p in parts:
        if not p:
            continue
        out.append(p[:1].upper() + p[1:].lower() if len(p) > 1 else p.upper())
    return " ".join(out)


def list_colaboradores(sb, contrato_id: int, q: str = "") -> List[dict]:
    try:
        rows = (
            sb.table("seguimiento_bitacora_colaborador")
            .select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("activo", True)
            .order("nombre")
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _log.debug("list_colaboradores: %s", exc)
        return []
    needle = _norm_nombre_visitante(q)
    doc_needle = _norm_documento_numero(q)
    if not needle and not doc_needle:
        return rows
    out = []
    for r in rows:
        if needle and (
            needle in _norm_nombre_visitante(r.get("nombre") or "")
            or needle in _norm_nombre_visitante(r.get("cargo") or "")
            or needle in _norm_nombre_visitante(r.get("subcontratista_nombre") or "")
        ):
            out.append(r)
            continue
        if doc_needle and doc_needle in _norm_documento_numero(r.get("documento_numero") or ""):
            out.append(r)
    return out


def upsert_colaborador(
    sb,
    contrato_id: int,
    nombre: str,
    *,
    documento_tipo: str = "CC",
    documento_numero: str = "",
    cargo: str = "",
    subcontratista_id=None,
    subcontratista_nombre: str = "",
    fecha_ingreso=None,
    fecha_retiro=None,
    user_id: Optional[int] = None,
) -> Optional[dict]:
    nombre_limpio = _capitalizar_nombre_propio(nombre)
    if not nombre_limpio:
        return None
    nombre_norm = _norm_nombre_visitante(nombre_limpio)
    doc_tipo = str(documento_tipo or "CC").strip().upper() or "CC"
    if doc_tipo not in DOCUMENTO_TIPOS_COLABORADOR:
        doc_tipo = "OTRO"
    doc_num = _norm_documento_numero(documento_numero)
    cargo_limpio = _normalizar_nombre_cargo_propio(cargo)
    sub_nombre = str(subcontratista_nombre or "").strip()
    f_ingreso = _parse_fecha_iso(fecha_ingreso)
    f_retiro = _parse_fecha_iso(fecha_retiro)
    try:
        sub_id = int(subcontratista_id) if subcontratista_id not in (None, "") else None
    except (TypeError, ValueError):
        sub_id = None

    try:
        existentes = (
            sb.table("seguimiento_bitacora_colaborador")
            .select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("nombre_norm", nombre_norm)
            .limit(5)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _log.warning("upsert_colaborador select: %s", exc)
        return None

    patch_base = {
        "activo": True,
        "nombre": nombre_limpio,
        "documento_tipo": doc_tipo,
        "documento_numero": doc_num,
        "documento_norm": doc_num,
        "updated_at": _now_utc().isoformat(),
    }
    if cargo_limpio:
        patch_base["cargo"] = cargo_limpio
    if sub_id is not None:
        patch_base["subcontratista_id"] = sub_id
    if sub_nombre:
        patch_base["subcontratista_nombre"] = sub_nombre
    # Fechas históricas: actualizar solo si vienen en el payload (None = no tocar).
    if fecha_ingreso is not None:
        patch_base["fecha_ingreso"] = f_ingreso
    if fecha_retiro is not None:
        patch_base["fecha_retiro"] = f_retiro

    for row in existentes:
        try:
            updated = (
                sb.table("seguimiento_bitacora_colaborador")
                .update(patch_base)
                .eq("id", int(row["id"]))
                .execute()
                .data
                or []
            )
            return updated[0] if updated else {**row, **patch_base}
        except Exception as exc:
            _log.warning("upsert_colaborador update: %s", exc)
            return {**row, **patch_base}

    payload = {
        "contrato_id": int(contrato_id),
        "nombre": nombre_limpio,
        "nombre_norm": nombre_norm,
        "documento_tipo": doc_tipo,
        "documento_numero": doc_num,
        "documento_norm": doc_num,
        "cargo": cargo_limpio,
        "subcontratista_id": sub_id,
        "subcontratista_nombre": sub_nombre,
        "fecha_ingreso": f_ingreso,
        "fecha_retiro": f_retiro,
        "activo": True,
        "created_by": int(user_id) if user_id is not None else None,
        "created_at": _now_utc().isoformat(),
        "updated_at": _now_utc().isoformat(),
    }
    try:
        inserted = sb.table("seguimiento_bitacora_colaborador").insert(payload).execute().data or []
        return inserted[0] if inserted else None
    except Exception as exc:
        _log.warning("upsert_colaborador insert: %s", exc)
        return None


def _parse_hora_hhmm(raw, *, default: Optional[str] = None) -> Optional[str]:
    s = str(raw or "").strip()
    if not s:
        return default
    m = re.match(r"^(\d{1,2}):(\d{2})(?::\d{2})?$", s)
    if not m:
        return default
    h, mi = int(m.group(1)), int(m.group(2))
    if h > 23 or mi > 59:
        return default
    return f"{h:02d}:{mi:02d}"


def _normalizar_asistencia_colaboradores(raw) -> List[dict]:
    if not isinstance(raw, list):
        return []
    out: List[dict] = []
    seen = set()
    for item in raw:
        if not isinstance(item, dict):
            continue
        nombre = _capitalizar_nombre_propio(item.get("nombre") or "")
        if not nombre:
            continue
        cargo = _normalizar_nombre_cargo_propio(item.get("cargo") or "")
        estado = str(item.get("estado") or "activo").strip().lower()
        if estado not in ESTADOS_COLABORADOR:
            estado = "activo"
        doc_tipo = str(item.get("documento_tipo") or "CC").strip().upper() or "CC"
        if doc_tipo not in DOCUMENTO_TIPOS_COLABORADOR:
            doc_tipo = "OTRO"
        doc_num = _norm_documento_numero(item.get("documento_numero"))
        try:
            cid = int(item["colaborador_id"]) if item.get("colaborador_id") not in (None, "") else None
        except (TypeError, ValueError):
            cid = None
        try:
            rrhh_id = (
                int(item["rrhh_trabajador_id"])
                if item.get("rrhh_trabajador_id") not in (None, "")
                else None
            )
        except (TypeError, ValueError):
            rrhh_id = None
        try:
            sub_id = int(item["subcontratista_id"]) if item.get("subcontratista_id") not in (None, "") else None
        except (TypeError, ValueError):
            sub_id = None
        tramo_fila = _normalize_tramo(item.get("tramo"))
        key = (
            rrhh_id,
            cid,
            _norm_nombre_visitante(nombre),
            doc_num,
            # Misma persona en distinto tramo = filas distintas (modelo tramo-por-fila).
            tramo_fila or "",
        )
        if key in seen:
            continue
        seen.add(key)
        # Horario = dato operativo del día (siempre se conserva; no depende del estado RRHH).
        hora_ingreso = _parse_hora_hhmm(item.get("hora_ingreso"), default=HORA_INGRESO_DEFAULT)
        hora_salida = _parse_hora_hhmm(item.get("hora_salida"), default=HORA_SALIDA_DEFAULT)
        origen = str(item.get("origen") or ("rrhh" if rrhh_id is not None else "legado")).strip() or "legado"
        just_extra = str(
            item.get("justificacion_horas_extra")
            or item.get("justificacion_extra")
            or "",
        ).strip()
        try:
            horas_extra_in = float(item.get("horas_extra")) if item.get("horas_extra") not in (None, "") else 0.0
        except (TypeError, ValueError):
            horas_extra_in = 0.0
        if horas_extra_in < 0:
            horas_extra_in = 0.0
        out.append({
            "rrhh_trabajador_id": rrhh_id,
            "colaborador_id": cid,
            "nombre": nombre,
            "documento_tipo": doc_tipo,
            "documento_numero": doc_num,
            "cargo": cargo,
            "subcontratista_id": sub_id,
            "subcontratista_nombre": str(item.get("subcontratista_nombre") or "").strip(),
            "estado": estado,
            "hora_ingreso": hora_ingreso,
            "hora_salida": hora_salida,
            "fecha_ingreso": _parse_fecha_iso(item.get("fecha_ingreso")),
            "fecha_retiro": _parse_fecha_iso(item.get("fecha_retiro")),
            "observacion": str(item.get("observacion") or item.get("observaciones") or "").strip(),
            "horas_extra": round(horas_extra_in, 2),
            "justificacion_horas_extra": just_extra,
            "origen": origen,
            **({"tramo": tramo_fila} if tramo_fila else {}),
        })
    return out


def _resolver_horario_aplicado(
    sb,
    contrato_id: int,
    data: Optional[dict] = None,
    *,
    entrada_existente: Optional[dict] = None,
) -> dict:
    """Snapshot de horario: conserva el ya aplicado; si no, usa payload o contrato."""
    from bitacora_horario import get_horario_contrato, normalize_horario

    if isinstance(entrada_existente, dict) and entrada_existente.get("horario_aplicado"):
        return normalize_horario(entrada_existente.get("horario_aplicado"))
    raw = (data or {}).get("horario_aplicado") if isinstance(data, dict) else None
    if raw:
        return normalize_horario(raw)
    return get_horario_contrato(sb, contrato_id)


def _enriquecer_y_validar_horas_extra(
    asistencia: Optional[List[dict]],
    *,
    horario: Optional[dict],
    fecha,
) -> List[dict]:
    """Recalcula horas extra y exige justificación cuando hay overtime."""
    from bitacora_horario import calcular_horas_extra

    if not asistencia:
        return []
    out: List[dict] = []
    faltantes: List[str] = []
    for row in asistencia:
        if not isinstance(row, dict):
            continue
        r = dict(row)
        extra = calcular_horas_extra(
            hora_ingreso=r.get("hora_ingreso"),
            hora_salida=r.get("hora_salida"),
            horario=horario,
            fecha=fecha,
        )
        r["horas_extra"] = extra
        just = str(r.get("justificacion_horas_extra") or "").strip()
        if extra > 0:
            r["justificacion_horas_extra"] = just
            if not just:
                faltantes.append(str(r.get("nombre") or "sin nombre"))
        else:
            r["justificacion_horas_extra"] = ""
        out.append(r)
    if faltantes:
        nombres = ", ".join(faltantes[:5])
        mas = f" (+{len(faltantes) - 5})" if len(faltantes) > 5 else ""
        raise ValueError(
            "Hay trabajadores con horas extra sin justificación: "
            f"{nombres}{mas}. Complétela para guardar."
        )
    return out


def _personal_desde_asistencia(asistencia: List[dict]) -> List[dict]:
    """Agrega cantidades por cargo solo para colaboradores con estado Activo (RRHH)."""
    counts: Dict[str, float] = {}
    labels: Dict[str, str] = {}
    for row in asistencia or []:
        if str(row.get("estado") or "").lower() not in ESTADOS_CUENTAN_RESUMEN:
            continue
        cargo = _normalizar_nombre_cargo_propio(row.get("cargo") or "")
        if not cargo:
            continue
        key = cargo.lower()
        counts[key] = counts.get(key, 0.0) + 1.0
        labels[key] = cargo
    return [
        {"cargo": labels[k], "cantidad": n}
        for k, n in sorted(counts.items(), key=lambda x: labels[x[0]].lower())
    ]


def _nombre_completo_rrhh(trab: dict) -> str:
    if not isinstance(trab, dict):
        return ""
    if trab.get("nombre"):
        return _capitalizar_nombre_propio(trab.get("nombre"))
    return _capitalizar_nombre_propio(
        f"{trab.get('nombres') or ''} {trab.get('apellidos') or ''}".strip()
    )


def enrich_asistencia_desde_rrhh(
    sb,
    contrato_id: int,
    asistencia: List[dict],
    *,
    exigir_aprobado: bool = False,
) -> List[dict]:
    """
    Enlaza filas con RRHH: snapshot de cargo/empresa/estado al guardar.
    Filas sin rrhh_trabajador_id (legado) se conservan tal cual.
    Si exigir_aprobado=True, rechaza colaboradores sin documentación Aprobada.
    """
    try:
        from rrhh_service import list_trabajadores
    except Exception as exc:  # pragma: no cover
        _log.warning("enrich_asistencia_desde_rrhh import: %s", exc)
        return list(asistencia or [])

    try:
        todos = list_trabajadores(sb, int(contrato_id)) or []
    except Exception as exc:
        _log.warning("enrich_asistencia_desde_rrhh list: %s", exc)
        todos = []
    by_id: Dict[int, dict] = {}
    for t in todos:
        try:
            by_id[int(t["id"])] = t
        except (TypeError, ValueError, KeyError):
            continue

    from bitacora_asistencia_rrhh_policy import doc_validacion_es_aprobado

    claves_admin = _claves_usuarios_rol_administrativo(sb, contrato_id, todos)

    out: List[dict] = []
    for item in asistencia or []:
        tid = item.get("rrhh_trabajador_id")
        if tid is None:
            if exigir_aprobado and str(item.get("origen") or "").lower() != "legado":
                nombre = str(item.get("nombre") or "").strip()
                if nombre:
                    raise ValueError(
                        "Debe identificar a cada trabajador desde el catálogo de RRHH "
                        "(documentación Aprobada)."
                    )
            out.append({**item, "origen": item.get("origen") or "legado"})
            continue
        try:
            tid_i = int(tid)
        except (TypeError, ValueError):
            raise ValueError(
                "Colaborador inválido. Selecciónelo desde el catálogo de RRHH."
            ) from None
        trab = by_id.get(tid_i)
        if not trab:
            raise ValueError(
                f"El colaborador RRHH #{tid_i} no existe o fue eliminado. "
                "Regístrelo primero en el módulo de Recursos Humanos."
            )
        if trabajador_tiene_rol_administrativo(trab, claves_admin) or es_etiqueta_administrativo_excluida(
            trab.get("cargo_aspira")
        ):
            # No registrar ni conservar en Bitácora personal con rol Administrativo.
            continue
        if exigir_aprobado and not doc_validacion_es_aprobado(trab.get("doc_validacion_estado")):
            nom = _nombre_completo_rrhh(trab) or f"#{tid_i}"
            raise ValueError(
                f"«{nom}» no tiene documentación Aprobada en RRHH. "
                "Solo colaboradores Aprobados pueden registrarse en Bitácora."
            )
        estado = str(trab.get("estado") or "activo").strip().lower()
        if estado not in ESTADOS_COLABORADOR:
            estado = "activo"
        try:
            sub_id = (
                int(trab["empresa_subcontratista_id"])
                if trab.get("empresa_subcontratista_id") not in (None, "")
                else None
            )
        except (TypeError, ValueError):
            sub_id = None
        out.append({
            **item,
            "rrhh_trabajador_id": tid_i,
            "nombre": _nombre_completo_rrhh(trab),
            "documento_tipo": str(trab.get("tipo_documento") or item.get("documento_tipo") or "CC").upper(),
            "documento_numero": _norm_documento_numero(
                trab.get("numero_documento") or item.get("documento_numero")
            ),
            "cargo": _normalizar_nombre_cargo_propio(
                trab.get("cargo_aspira") or item.get("cargo") or ""
            ),
            "subcontratista_id": sub_id,
            "subcontratista_nombre": str(
                trab.get("empresa_nombre") or item.get("subcontratista_nombre") or ""
            ).strip(),
            "estado": estado,  # snapshot al guardar → congela resumen al cerrar
            "origen": "rrhh",
            "doc_validacion_estado": str(trab.get("doc_validacion_estado") or "pendiente").lower(),
        })
    return out


def list_rrhh_trabajadores_para_bitacora(
    sb, contrato_id: int, q: str = "", *, solo_aprobados: Optional[bool] = None,
    trabajadores: Optional[List[dict]] = None,
) -> List[dict]:
    """Catálogo RRHH reducido para autocompletado de Personal en obra.

    Excluye colaboradores con ROL de plataforma Administrativo (cruce por
    email o nombre completo contra ``usuarios`` / ``roles``).

    Si ``trabajadores`` viene precargado, no vuelve a consultar RRHH
    (evita round-trip duplicado cuando el caller también pide excluidos).
    """
    payload = catalogo_rrhh_para_bitacora(
        sb,
        contrato_id,
        q=q,
        solo_aprobados=solo_aprobados,
        trabajadores=trabajadores,
    )
    return list(payload.get("items") or [])


def catalogo_rrhh_para_bitacora(
    sb,
    contrato_id: int,
    q: str = "",
    *,
    solo_aprobados: Optional[bool] = None,
    trabajadores: Optional[List[dict]] = None,
) -> Dict[str, Any]:
    """
    Una sola pasada: items visibles + IDs excluidos por rol Administrativo.
    Evita reconsultar trabajadores y recomputar claves de admin.
    """
    if trabajadores is None:
        try:
            from rrhh_service import list_trabajadores, _TRAB_COLS_BITACORA
        except Exception as exc:  # pragma: no cover
            _log.warning("catalogo_rrhh_para_bitacora import: %s", exc)
            return {"items": [], "excluidos_rrhh_ids": []}
        try:
            rows = list_trabajadores(
                sb, int(contrato_id), q=q or None, columns=_TRAB_COLS_BITACORA,
            ) or []
        except Exception as exc:
            _log.warning("catalogo_rrhh_para_bitacora trabajadores: %s", exc)
            return {"items": [], "excluidos_rrhh_ids": []}
    else:
        rows = list(trabajadores or [])
        needle = (q or "").strip().lower()
        if needle:
            rows = [
                r for r in rows
                if isinstance(r, dict) and (
                    needle in f"{r.get('nombres') or ''} {r.get('apellidos') or ''}".lower()
                    or needle in str(r.get("numero_documento") or "").lower()
                    or needle in str(r.get("cargo_aspira") or "").lower()
                    or needle in str(r.get("empresa_nombre") or "").lower()
                )
            ]

    if solo_aprobados is None:
        from bitacora_asistencia_rrhh_policy import requiere_asistencia_rrhh_aprobado

        flag = _leer_flag_asistencia_rrhh_activa(sb, contrato_id)
        solo_aprobados = requiere_asistencia_rrhh_aprobado(
            contrato_id, activa_en_exento=flag,
        )

    from bitacora_asistencia_rrhh_policy import doc_validacion_es_aprobado

    claves_admin = _claves_usuarios_rol_administrativo(sb, contrato_id, rows)

    out: List[dict] = []
    excluidos: List[int] = []
    for t in rows:
        if not isinstance(t, dict):
            continue
        try:
            tid = int(t["id"])
        except (TypeError, ValueError, KeyError):
            continue
        if trabajador_tiene_rol_administrativo(t, claves_admin):
            excluidos.append(tid)
            continue
        cargo_asp = _normalizar_nombre_cargo_propio(t.get("cargo_aspira") or "")
        if es_etiqueta_administrativo_excluida(cargo_asp):
            excluidos.append(tid)
            continue
        doc_est = str(t.get("doc_validacion_estado") or "pendiente").lower()
        if solo_aprobados and not doc_validacion_es_aprobado(doc_est):
            continue
        out.append({
            "id": tid,
            "nombres": t.get("nombres"),
            "apellidos": t.get("apellidos"),
            "nombre": _nombre_completo_rrhh(t),
            "tipo_documento": t.get("tipo_documento") or "CC",
            "numero_documento": t.get("numero_documento") or "",
            "cargo_aspira": cargo_asp,
            "empresa_nombre": t.get("empresa_nombre") or "",
            "empresa_subcontratista_id": t.get("empresa_subcontratista_id"),
            "estado": str(t.get("estado") or "activo").lower(),
            "doc_validacion_estado": doc_est,
        })
    return {"items": out, "excluidos_rrhh_ids": excluidos}


def list_rrhh_cargos_para_bitacora(sb, contrato_id: int) -> List[str]:
    """
    Cargos visibles en Bitácora (consolidado / por empresa / registrar cargo).

    Solo cargos con al menos un colaborador **sin** rol Administrativo, más
    la plantilla de obra. Se excluyen cargos exclusivos de personal con ese
    rol y la etiqueta exacta «Administrativo».

    No consulta el catálogo de opciones RRHH (evita ensure-on-read y un
    round-trip extra): la fuente es trabajadores + plantilla.
    """
    try:
        from rrhh_service import list_trabajadores, _TRAB_COLS_BITACORA
    except Exception as exc:  # pragma: no cover
        _log.warning("list_rrhh_cargos_para_bitacora import: %s", exc)
        return []
    try:
        trabajadores = list_trabajadores(
            sb, int(contrato_id), columns=_TRAB_COLS_BITACORA,
        ) or []
    except Exception as exc:
        _log.warning("list_rrhh_cargos_para_bitacora trabajadores: %s", exc)
        return []

    claves_admin = _claves_usuarios_rol_administrativo(sb, contrato_id, trabajadores)
    excluidos = cargos_exclusivos_rol_administrativo(trabajadores, claves_admin)
    plantilla = {c.casefold(): c for c in CARGOS_PERSONAL_PLANTILLA}

    obra_labels: Dict[str, str] = {}
    for t in trabajadores:
        if not isinstance(t, dict):
            continue
        if trabajador_tiene_rol_administrativo(t, claves_admin):
            continue
        cargo = _normalizar_nombre_cargo_propio(t.get("cargo_aspira") or "")
        if not cargo or es_etiqueta_administrativo_excluida(cargo):
            continue
        obra_labels[cargo.casefold()] = cargo

    out: List[str] = []
    seen = set()

    def _add(val: str):
        key = val.casefold()
        if not val or key in seen:
            return
        if es_etiqueta_administrativo_excluida(val) or key in excluidos:
            return
        seen.add(key)
        out.append(val)

    for key, label in obra_labels.items():
        _add(label)
    for key, label in plantilla.items():
        if key not in excluidos:
            _add(label)

    out.sort(key=lambda s: s.casefold())
    return out


def sync_colaboradores_catalogo(
    sb,
    contrato_id: int,
    asistencia: List[dict],
    *,
    user_id: Optional[int] = None,
) -> List[dict]:
    """
    Compat legado: ya no crea colaboradores nuevos en Bitácora.
    El alta maestra vive en RRHH; aquí solo se enriquecen filas con snapshot.
    """
    return enrich_asistencia_desde_rrhh(sb, contrato_id, asistencia)


def _resolver_personal_y_asistencia(
    sb,
    contrato_id: int,
    data: dict,
    *,
    user_id: Optional[int] = None,
    current_user: Optional[dict] = None,
) -> Tuple[List[dict], Optional[List[dict]]]:
    """
    Si viene asistencia_colaboradores, enriquece desde RRHH (snapshot de estado)
    y deriva personal. Combina con personal_manual (temporal Dev+contrato /
    contrato exento) cuando está autorizado. Si no hay asistencia, usa personal legacy.
    Returns (personal, asistencia|None).
    """
    from bitacora_asistencia_rrhh_policy import requiere_asistencia_rrhh_aprobado

    flag = _leer_flag_asistencia_rrhh_activa(sb, contrato_id)
    exigir_aprobado = requiere_asistencia_rrhh_aprobado(
        contrato_id, activa_en_exento=flag,
    )

    manual: List[dict] = []
    if current_user is not None and _puede_personal_manual(sb, current_user, contrato_id):
        manual = _expandir_personal_otro(
            _normalizar_personal(data.get("personal_manual") or [])
        )

    if "asistencia_colaboradores" in data:
        lista = _normalizar_asistencia_colaboradores(data.get("asistencia_colaboradores"))
        synced = enrich_asistencia_desde_rrhh(
            sb, contrato_id, lista, exigir_aprobado=exigir_aprobado,
        )
        from_rrhh = _expandir_personal_otro(_personal_desde_asistencia(synced))
        personal = _merge_personal_por_cargo(from_rrhh, manual)
        return personal, synced
    personal = _expandir_personal_otro(_normalizar_personal(data.get("personal")))
    if manual:
        personal = _merge_personal_por_cargo(personal, manual)
    return personal, None


def _strip_para_autocompletar(entrada: dict) -> dict:
    """Personal + asistencia + maquinaria del día anterior. Materiales nunca se autocompletan."""
    personal = _normalizar_personal(entrada.get("personal"))
    asistencia = _normalizar_asistencia_colaboradores(entrada.get("asistencia_colaboradores"))
    # Aporte manual = personal − RRHH (para botón temporal / legado).
    from_rrhh = {
        str(r.get("cargo") or "").strip().lower(): float(r.get("cantidad") or 0)
        for r in _personal_desde_asistencia(asistencia)
        if str(r.get("cargo") or "").strip()
    }
    personal_manual: List[dict] = []
    for item in _expandir_personal_otro(personal):
        cargo = str(item.get("cargo") or "").strip()
        if not cargo:
            continue
        try:
            cant = float(item.get("cantidad") or 0)
        except (TypeError, ValueError):
            cant = 0.0
        diff = cant - from_rrhh.get(cargo.lower(), 0.0)
        if diff > 0:
            personal_manual.append({"cargo": cargo, "cantidad": diff})
    usos = []
    for u in entrada.get("equipos_uso") or []:
        if not isinstance(u, dict):
            continue
        nombre = str(u.get("equipo_nombre") or "").strip()
        if not nombre:
            continue
        usos.append({
            "equipo_id": u.get("equipo_id"),
            "equipo_nombre": nombre,
            "operador": str(u.get("operador") or "").strip() or None,
            "operador_rrhh_id": u.get("operador_rrhh_id"),
            "cantidad": u.get("cantidad") if u.get("cantidad") is not None else 1,
            "hora_inicio": u.get("hora_inicio"),
            "hora_fin": u.get("hora_fin"),
            "horas_intermedias": _normalizar_horas_intermedias(u.get("horas_intermedias")),
            "preoperacionales": [],  # no arrastrar escáneres
            "preoperacional": {},  # checklist del día: nunca autocompletar
            "orden": u.get("orden"),
            # Tramo NUNCA se autocompleta desde el día anterior.
            "tramo": None,
        })
    # Limpiar tramo en asistencia (obligatorio seleccionar el día)
    asistencia_limpia = []
    for a in asistencia:
        if not isinstance(a, dict):
            continue
        row = {**a}
        row.pop("tramo", None)
        asistencia_limpia.append(row)
    return {
        "fuente_id": entrada.get("id"),
        "fuente_fecha": entrada.get("fecha"),
        "fuente_tramo": entrada.get("tramo"),
        "personal": personal,
        "personal_manual": personal_manual,
        "asistencia_colaboradores": asistencia_limpia,
        # Novedades son del día: nunca se autocompletan desde el anterior.
        "novedades_personal": [],
        "equipos_uso": usos,
        "materiales": [],  # siempre vacío: movimientos son del día
    }


def _diario_esta_diligenciado(entrada: Optional[dict]) -> bool:
    """
    True si el diario tiene Personal/asistencia o Maquinaria con datos.
    Días vacíos (solo fecha/clima/cáscara) no sirven de referencia.
    """
    if not isinstance(entrada, dict):
        return False
    for a in entrada.get("asistencia_colaboradores") or []:
        if isinstance(a, dict) and str(a.get("nombre") or "").strip():
            return True
    for p in entrada.get("personal") or []:
        if not isinstance(p, dict):
            continue
        if not str(p.get("cargo") or "").strip():
            continue
        try:
            cant = float(p.get("cantidad") or 0)
        except (TypeError, ValueError):
            cant = 0.0
        if cant > 0:
            return True
    for u in entrada.get("equipos_uso") or []:
        if isinstance(u, dict) and str(u.get("equipo_nombre") or "").strip():
            return True
    return False


def _elegir_diario_autocompletar(
    candidatos: List[dict],
    *,
    antes_de: Optional[str] = None,
) -> Optional[dict]:
    """
    Último diario diligenciado con fecha estrictamente anterior a `antes_de`.
    Omite eventos, vacíos y fechas >= antes_de. No depende de la semana.
    """
    corte = str(antes_de or "").strip()[:10] or None
    elegibles: List[dict] = []
    for row in candidatos or []:
        if not isinstance(row, dict):
            continue
        if str(row.get("tipo") or "").strip().lower() != "diario":
            continue
        fecha = str(row.get("fecha") or "").strip()[:10]
        if not fecha:
            continue
        if corte and fecha >= corte:
            continue
        if not _diario_esta_diligenciado(row):
            continue
        elegibles.append(row)
    if not elegibles:
        return None
    elegibles.sort(
        key=lambda r: (
            str(r.get("fecha") or "")[:10],
            str(r.get("created_at") or ""),
            int(r.get("id") or 0),
        ),
        reverse=True,
    )
    return elegibles[0]


def plantilla_autocompletar_diario(
    sb,
    contrato_id: int,
    *,
    tramo: Optional[str] = None,
    antes_de: Optional[str] = None,
) -> Optional[dict]:
    """
    Último Reporte Diario diligenciado del contrato con fecha < `antes_de`.
    Omite días sin reporte y reportes vacíos. Ignora semana calendario.
    `tramo` se ignora (compat API). Tramo por fila queda vacío a propósito.
    """
    void_tramo = tramo  # compat firma API
    del void_tramo

    corte = str(antes_de or "").strip()[:10] or None
    # Pedir un lote amplio: puede haber varios vacíos entre el día actual
    # y el último diligenciado (huecos de varios días / semanas).
    q = (
        sb.table("seguimiento_bitacora_entrada")
        .select("*")
        .eq("contrato_id", int(contrato_id))
        .eq("tipo", "diario")
        .order("fecha", desc=True)
        .order("created_at", desc=True)
        .limit(60)
    )
    if corte:
        q = q.lt("fecha", corte)
    rows = q.execute().data or []

    elegido = _elegir_diario_autocompletar(rows, antes_de=corte)
    if not elegido:
        return None
    enriched = _enrich_entrada(sb, elegido)
    if not _diario_esta_diligenciado(enriched):
        # Enrichment a veces rellena listas vacías; revalidar.
        return None
    return _strip_para_autocompletar(enriched)


# ── Catálogo de equipos ───────────────────────────────────────────────────────

def list_equipos(sb, contrato_id: int, q: str = "") -> List[dict]:
    query = (
        sb.table("seguimiento_bitacora_equipo")
        .select("*")
        .eq("contrato_id", int(contrato_id))
        .eq("activo", True)
        .order("nombre")
    )
    rows = query.execute().data or []
    needle = _norm_nombre_equipo(q)
    if needle:
        rows = [r for r in rows if needle in _norm_nombre_equipo(r.get("nombre") or "")]
    return rows


def upsert_equipo(
    sb,
    contrato_id: int,
    nombre: str,
    *,
    tipo: str = "equipo",
    user_id: Optional[int] = None,
) -> dict:
    nombre_limpio = str(nombre or "").strip()
    if not nombre_limpio:
        raise ValueError("El nombre del equipo/máquina es obligatorio")
    nombre_norm = _norm_nombre_equipo(nombre_limpio)
    tipo_ok = str(tipo or "equipo").strip().lower()
    if tipo_ok not in ("maquina", "equipo", "volqueta", "otro"):
        tipo_ok = "equipo"

    existentes = (
        sb.table("seguimiento_bitacora_equipo")
        .select("*")
        .eq("contrato_id", int(contrato_id))
        .eq("nombre_norm", nombre_norm)
        .limit(5)
        .execute()
        .data
        or []
    )
    for row in existentes:
        if row.get("activo"):
            return row
        # reactivar
        updated = (
            sb.table("seguimiento_bitacora_equipo")
            .update({
                "activo": True,
                "nombre": nombre_limpio,
                "tipo": tipo_ok,
                "updated_at": _now_utc().isoformat(),
            })
            .eq("id", int(row["id"]))
            .execute()
            .data
            or []
        )
        return updated[0] if updated else {**row, "activo": True, "nombre": nombre_limpio}

    payload = {
        "contrato_id": int(contrato_id),
        "nombre": nombre_limpio,
        "nombre_norm": nombre_norm,
        "tipo": tipo_ok,
        "activo": True,
        "created_by": int(user_id) if user_id is not None else None,
        "created_at": _now_utc().isoformat(),
        "updated_at": _now_utc().isoformat(),
    }
    inserted = sb.table("seguimiento_bitacora_equipo").insert(payload).execute().data or []
    if not inserted:
        raise ValueError("No se pudo registrar el equipo")
    return inserted[0]


def desactivar_equipo(
    sb,
    contrato_id: int,
    equipo_id: int,
) -> dict:
    """Soft-delete del catálogo: deja de sugerirse en autocompletado.

    No modifica filas históricas de ``seguimiento_bitacora_equipo_uso``
    (``equipo_id`` queda en SET NULL solo si se borrara en duro; aquí solo
    marcamos ``activo=False``).
    """
    eid = int(equipo_id)
    cid = int(contrato_id)
    rows = (
        sb.table("seguimiento_bitacora_equipo")
        .select("*")
        .eq("id", eid)
        .eq("contrato_id", cid)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise ValueError("Equipo no encontrado en el catálogo de este contrato")
    row = rows[0]
    if row.get("activo") is False:
        return row
    updated = (
        sb.table("seguimiento_bitacora_equipo")
        .update({
            "activo": False,
            "updated_at": _now_utc().isoformat(),
        })
        .eq("id", eid)
        .eq("contrato_id", cid)
        .execute()
        .data
        or []
    )
    return updated[0] if updated else {**row, "activo": False}


# ── Usos de equipo ────────────────────────────────────────────────────────────

def _list_usos(sb, entrada_id: int) -> List[dict]:
    return (
        sb.table("seguimiento_bitacora_equipo_uso")
        .select("*")
        .eq("entrada_id", int(entrada_id))
        .order("orden")
        .execute()
        .data
        or []
    )


def _list_usos_batch(sb, entrada_ids: List[int]) -> Dict[int, List[dict]]:
    """Una sola query para usos de muchas entradas (evita N+1 en listados)."""
    ids = sorted({int(x) for x in entrada_ids if x is not None})
    out: Dict[int, List[dict]] = {i: [] for i in ids}
    if not ids:
        return out
    # PostgREST .in_ con listas grandes: trocear por seguridad
    chunk = 80
    for i in range(0, len(ids), chunk):
        part = ids[i : i + chunk]
        rows = (
            sb.table("seguimiento_bitacora_equipo_uso")
            .select("*")
            .in_("entrada_id", part)
            .order("orden")
            .execute()
            .data
            or []
        )
        for r in rows:
            eid = int(r.get("entrada_id") or 0)
            if eid in out:
                out[eid].append(r)
    return out


def _missing_column_from_exc(exc: BaseException) -> Optional[str]:
    """Detecta columna ausente en error PostgREST/Postgres (PGRST204 / 42703)."""
    msg = str(exc or "")
    m = re.search(
        r"Could not find the '([^']+)' column|column \"([^\"]+)\" does not exist|"
        r"column ([a-zA-Z0-9_]+) does not exist",
        msg,
        re.I,
    )
    if not m:
        return None
    return next((g for g in m.groups() if g), None)


def _insert_uso_con_reintentos_columna(sb, payload: dict) -> List[dict]:
    """
    Inserta una fila de equipo_uso. Si falla por columna inexistente, quita
    SOLO esa columna y reintenta. Nunca descarta `tramo` salvo que el error
    diga explícitamente que la columna `tramo` no existe.
    """
    attempt = dict(payload)
    last_exc: Optional[BaseException] = None
    for _ in range(6):
        try:
            return sb.table("seguimiento_bitacora_equipo_uso").insert(attempt).execute().data or []
        except Exception as exc:
            last_exc = exc
            col = _missing_column_from_exc(exc)
            if not col or col not in attempt:
                # Error no relacionado con columna opcional → no enmascarar.
                raise
            if col == "tramo":
                _log.error(
                    "bitacora._sync_usos: columna tramo ausente en esquema; "
                    "no se puede persistir el Tramo de Maquinaria. %s",
                    exc,
                )
                raise ValueError(
                    "No se pudo guardar el Tramo de Maquinaria: la columna "
                    "`tramo` no existe aún en la base. Aplique la migración."
                ) from exc
            _log.warning(
                "bitacora._sync_usos: omitiendo columna ausente %s (%s)",
                col, exc,
            )
            attempt.pop(col, None)
    if last_exc:
        raise last_exc
    return []


def _sync_usos(
    sb,
    contrato_id: int,
    entrada_id: int,
    usos: List[dict],
    *,
    user_id: Optional[int] = None,
) -> List[dict]:
    """
    Reemplaza los usos de la entrada.

    Inserta primero y borra lo viejo después: si el insert falla, se conservan
    los usos existentes y se responde 400 con el motivo (no wipe silencioso).
    """
    existentes = _list_usos(sb, int(entrada_id))
    if not isinstance(usos, list) or not usos:
        if existentes:
            sb.table("seguimiento_bitacora_equipo_uso").delete().eq(
                "entrada_id", int(entrada_id),
            ).execute()
        return []

    rows_out: List[dict] = []
    errores: List[str] = []
    n_con_equipo = 0

    for i, item in enumerate(usos):
        if not isinstance(item, dict):
            continue
        nombre = str(item.get("equipo_nombre") or item.get("nombre") or "").strip()
        if not nombre:
            continue
        n_con_equipo += 1
        equipo_id = item.get("equipo_id")
        if equipo_id is None:
            cat = upsert_equipo(
                sb,
                contrato_id,
                nombre,
                tipo=str(item.get("tipo") or "equipo"),
                user_id=user_id,
            )
            equipo_id = cat.get("id")
            nombre = cat.get("nombre") or nombre
        else:
            try:
                upsert_equipo(
                    sb, contrato_id, nombre,
                    tipo=str(item.get("tipo") or "equipo"), user_id=user_id,
                )
            except Exception:
                pass
        try:
            cantidad = float(item.get("cantidad") or 1)
        except (TypeError, ValueError):
            cantidad = 1.0
        if cantidad <= 0:
            cantidad = 1.0
        payload: Dict[str, Any] = {
            "entrada_id": int(entrada_id),
            "equipo_id": int(equipo_id) if equipo_id is not None else None,
            "equipo_nombre": nombre,
            "operador": str(item.get("operador") or "").strip() or None,
            "cantidad": cantidad,
            # Horas opcionales: placeholder "--:--" no debe tumbar el guardado (400).
            "hora_inicio": _parse_hora_opcional(item.get("hora_inicio")),
            "hora_fin": _parse_hora_opcional(item.get("hora_fin")),
            "horas_intermedias": _normalizar_horas_intermedias(item.get("horas_intermedias")),
            "preoperacionales": _persist_adjuntos_sin_data_uri(
                _normalizar_adjuntos_flex(item.get("preoperacionales") or [])
            ),
            "orden": int(item.get("orden") if item.get("orden") is not None else i),
            "created_at": _now_utc().isoformat(),
        }
        try:
            from bitacora_preoperacional import normalizar_preoperacional
            pre_norm = normalizar_preoperacional(
                item.get("preoperacional"),
                equipo_nombre=nombre,
                tipo=str(item.get("tipo") or "equipo"),
            )
            payload["preoperacional"] = _persist_preoperacional_fotos(
                pre_norm,
                contrato_id=int(contrato_id),
                entrada_id=int(entrada_id),
            )
        except Exception as exc:
            _log.warning("bitacora preoperacional normalize: %s", exc)
        tramo_fila = _normalize_tramo(item.get("tramo"))
        if tramo_fila:
            payload["tramo"] = tramo_fila
        try:
            op_rrhh = item.get("operador_rrhh_id")
            if op_rrhh not in (None, ""):
                payload["operador_rrhh_id"] = int(op_rrhh)
        except (TypeError, ValueError):
            pass

        try:
            inserted = _insert_uso_con_reintentos_columna(sb, payload)
        except Exception as exc:
            _log.error(
                "bitacora._sync_usos insert falló entrada=%s equipo=%s: %s",
                entrada_id, nombre, exc,
            )
            errores.append(f"{nombre}: {exc}")
            continue
        if inserted:
            rows_out.append(inserted[0])
        else:
            errores.append(
                f"{nombre}: el servidor no confirmó el insert (RETURNING vacío)"
            )

    if n_con_equipo > 0 and not rows_out:
        raise ValueError(
            "No se pudo guardar Maquinaria. " + "; ".join(errores[:3])
        )

    old_ids = [int(r["id"]) for r in existentes if r.get("id") is not None]
    if old_ids and rows_out:
        try:
            sb.table("seguimiento_bitacora_equipo_uso").delete().in_(
                "id", old_ids,
            ).execute()
        except Exception as exc:
            _log.warning(
                "bitacora._sync_usos cleanup batch falló: %s — uno a uno",
                exc,
            )
            for rid in old_ids:
                try:
                    sb.table("seguimiento_bitacora_equipo_uso").delete().eq(
                        "id", rid,
                    ).execute()
                except Exception:
                    pass

    if errores:
        _log.warning(
            "bitacora._sync_usos parcial entrada=%s ok=%s err=%s",
            entrada_id, len(rows_out), errores,
        )
    return rows_out


def _enrich_entrada(
    sb,
    row: dict,
    *,
    usos: Optional[List[dict]] = None,
    include_usos: bool = True,
) -> dict:
    """
    Normaliza JSON embebido y adjunta usos de equipo.

    No descarga blobs: las miniaturas van por endpoint /bitacora/media.
    """
    out = dict(row)
    # Sentinel «Tramo 0» / «0» → null (sin tramo asignado) en respuestas API.
    out["tramo"] = _normalize_tramo(out.get("tramo"))
    out["personal"] = _normalizar_personal(out.get("personal"))
    out["asistencia_colaboradores"] = _normalizar_asistencia_colaboradores(
        out.get("asistencia_colaboradores"),
    )
    try:
        from bitacora_novedades_personal import normalizar_novedades_personal
        out["novedades_personal"] = normalizar_novedades_personal(
            out.get("novedades_personal"),
        )
    except Exception:
        out["novedades_personal"] = list(out.get("novedades_personal") or []) if isinstance(out.get("novedades_personal"), list) else []
    out["imagenes"] = [
        _enrich_imagen_preview(x) or x
        for x in _normalizar_imagenes(out.get("imagenes"))
    ]
    mats = _normalizar_materiales(out.get("materiales"))
    for m in mats:
        m["adjuntos"] = [_enrich_imagen_preview(v) or v for v in (m.get("adjuntos") or [])]
    out["materiales"] = mats
    out["dirigido_a"] = str(out.get("dirigido_a") or "").strip()
    ed_raw = out.get("evento_detalle")
    if isinstance(ed_raw, str):
        try:
            ed_raw = json.loads(ed_raw) if ed_raw.strip() else {}
        except Exception:
            ed_raw = {}
    if not isinstance(ed_raw, dict):
        out["evento_detalle"] = {}
    else:
        ed = dict(ed_raw)
        ed["actividades"] = _normalizar_actividades_evento(ed.get("actividades"))
        out["evento_detalle"] = ed
    if include_usos:
        if usos is not None:
            usos_list = list(usos)
        elif out.get("id") is not None:
            usos_list = _list_usos(sb, int(out["id"]))
        else:
            usos_list = []
    else:
        usos_list = []
    for u in usos_list:
        pre = u.get("preoperacionales") if isinstance(u.get("preoperacionales"), list) else []
        u["preoperacionales"] = [
            _enrich_imagen_preview(x) or x for x in _normalizar_adjuntos_flex(pre)
        ]
    out["equipos_uso"] = usos_list
    tipo_e = str(out.get("tipo") or "")
    # Bloques de evento embebidos (diario) o vacío.
    ev_raw = out.get("eventos")
    if isinstance(ev_raw, str):
        try:
            ev_raw = json.loads(ev_raw)
        except Exception:
            ev_raw = []
    if not isinstance(ev_raw, list):
        ev_raw = []
    eventos_norm: List[dict] = []
    for b in ev_raw:
        if not isinstance(b, dict):
            continue
        bb = dict(b)
        ed = bb.get("evento_detalle") if isinstance(bb.get("evento_detalle"), dict) else {}
        ed = dict(ed)
        ed["actividades"] = _normalizar_actividades_evento(ed.get("actividades"))
        bb["evento_detalle"] = ed
        imgs = bb.get("imagenes") if isinstance(bb.get("imagenes"), list) else []
        bb["imagenes"] = [
            _enrich_imagen_preview(x) or x for x in _normalizar_imagenes(imgs)
        ]
        eventos_norm.append(bb)
    out["eventos"] = eventos_norm
    out["eventos_count"] = len(eventos_norm)
    if tipo_e == "evento":
        out["evento_editable_hoy"] = False
        out["inmutable"] = not es_desarrollador_bitacora(None)
        # Legacy: inmutable para no-dev (assert lo refuerza).
        out["inmutable"] = True
    else:
        out["evento_editable_hoy"] = False
        out["inmutable"] = entrada_esta_cerrada(out) or _debe_autocerrar(out)
    out["puede_autocerrar"] = _debe_autocerrar(out)
    out["es_atrasado"] = bool(es_reporte_atrasado(out))
    if out.get("clima_codigo") is not None and not out.get("clima_descripcion"):
        out["clima_descripcion"] = clima_label(out.get("clima_codigo"))
    return out


# ── CRUD entradas ─────────────────────────────────────────────────────────────

def _entrada_resumen_calendario(row: dict) -> dict:
    """Campos mínimos para pintar bitácora en el calendario (sin usos ni media)."""
    out = dict(row)
    out["tramo"] = _normalize_tramo(out.get("tramo"))
    ev_raw = out.get("eventos")
    if isinstance(ev_raw, str):
        try:
            ev_raw = json.loads(ev_raw)
        except Exception:
            ev_raw = []
    if not isinstance(ev_raw, list):
        ev_raw = []
    eventos_norm = [b for b in ev_raw if isinstance(b, dict)]
    out["eventos"] = eventos_norm
    out["eventos_count"] = len(eventos_norm)
    out["puede_autocerrar"] = _debe_autocerrar(out)
    out["es_atrasado"] = bool(es_reporte_atrasado(out))
    return out


def list_entradas(
    sb,
    contrato_id: int,
    *,
    fecha_desde: Optional[str] = None,
    fecha_hasta: Optional[str] = None,
    tipo: Optional[str] = None,
    q: Optional[str] = None,
    para_calendario: bool = False,
) -> List[dict]:
    """
    Lista entradas del contrato. Visibilidad: cualquier usuario con permiso
    «Ver» de Bitácora (o Desarrollador) ve todas las entradas del contrato;
    no hay filtro adicional por elaborador, asistencia ni asignación.

    Unificación:
    - Por defecto: diarios + eventos independientes aún no consolidados
      (si el esquema aún no tiene consolidado_en_diario_id, todos los tipo=evento).
    - tipo=diario: solo diarios.
    - tipo=evento: solo eventos independientes (no consolidados).

    para_calendario=True: respuesta ligera (sin usos/media) para no timeoutar
    el GET del calendario cuando hay muchos diarios en el rango.
    """
    t0 = time.perf_counter()
    schema = bitacora_schema_eventos_disponible(sb)
    # No migrar legacy en cada listado: la migración es costosa y, al
    # timeoutar el GET del calendario, el frontend traga el error y deja
    # la bitácora vacía (solo se ven actas). Los eventos independientes
    # siguen visibles vía _evento_no_consolidado; migrar con el endpoint
    # dedicado POST .../bitacora/migrar-eventos-legacy.

    query = (
        sb.table("seguimiento_bitacora_entrada")
        .select("*")
        .eq("contrato_id", int(contrato_id))
        .order("fecha", desc=True)
        .order("created_at", desc=True)
    )
    if fecha_desde:
        query = query.gte("fecha", str(fecha_desde)[:10])
    if fecha_hasta:
        query = query.lte("fecha", str(fecha_hasta)[:10])
    if tipo == "diario":
        query = query.eq("tipo", "diario")
    elif tipo == "evento":
        query = query.eq("tipo", "evento")
    # else: sin filtro de tipo → diarios + eventos; filtramos consolidados abajo.
    rows = query.execute().data or []

    if tipo in (None, "", "evento"):
        rows = [
            r for r in rows
            if str(r.get("tipo") or "") == "diario"
            or _evento_no_consolidado(
                r, schema_tiene_consolidado=schema["consolidado_en_diario_id"],
            )
        ]
        if tipo == "evento":
            rows = [r for r in rows if str(r.get("tipo") or "") == "evento"]
    elif tipo == "diario":
        rows = [r for r in rows if str(r.get("tipo") or "") == "diario"]

    # Autocierre lazy. En modo calendario no cargamos usos (N+1 / payload).
    closed_rows = []
    for row in rows:
        try:
            closed_rows.append(asegurar_autocierre_entrada(sb, row))
        except Exception as exc:
            # No tumbar el listado del calendario por un cierre puntual.
            _log.warning("bitacora.list autocierre id=%s: %s", row.get("id"), exc)
            closed_rows.append(row)

    usos_map: Dict[int, List[dict]] = {}
    if not para_calendario:
        usos_map = _list_usos_batch(
            sb,
            [int(r["id"]) for r in closed_rows if r.get("id") is not None],
        )

    out = []
    for row in closed_rows:
        eid = int(row["id"]) if row.get("id") is not None else None
        if para_calendario:
            enriched = _entrada_resumen_calendario(row)
        else:
            enriched = _enrich_entrada(
                sb,
                row,
                usos=usos_map.get(eid, []) if eid is not None else [],
            )
        if q:
            needle = str(q).strip().lower()
            eventos_blob = " ".join(
                str((b or {}).get("cuerpo_html") or "") + " " + str((b or {}).get("evento_tipo") or "")
                for b in (enriched.get("eventos") or [])
                if isinstance(b, dict)
            )
            blob = " ".join([
                str(enriched.get("cuerpo_html") or ""),
                str(enriched.get("evento_tipo") or ""),
                str(enriched.get("created_by_nombre") or ""),
                str(enriched.get("clima_descripcion") or ""),
                str(enriched.get("dirigido_a") or ""),
                eventos_blob,
            ]).lower()
            if needle and needle not in blob:
                continue
        out.append(enriched)
    _log.info(
        "bitacora.list contrato=%s rows=%s calendario=%s ms=%.1f",
        contrato_id, len(out), bool(para_calendario), (time.perf_counter() - t0) * 1000.0,
    )
    return out



def _fetch_entrada_row(sb, contrato_id: int, entrada_id: int) -> dict:
    """SELECT + autocierre, sin enriquecer usos/media."""
    rows = (
        sb.table("seguimiento_bitacora_entrada")
        .select("*")
        .eq("id", int(entrada_id))
        .eq("contrato_id", int(contrato_id))
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise ValueError("Entrada de bitácora no encontrada")
    return asegurar_autocierre_entrada(sb, rows[0])


def get_entrada(sb, contrato_id: int, entrada_id: int) -> dict:
    row = _fetch_entrada_row(sb, contrato_id, entrada_id)
    return _enrich_entrada(sb, row)


def _diario_existe_fecha_tramo(
    sb, contrato_id: int, fecha_iso: str, tramo: Optional[str],
) -> bool:
    """¿Ya hay un diario para (fecha, tramo)? tramo None = legado no especificado."""
    tramo_n = _normalize_tramo(tramo)
    q = (
        sb.table("seguimiento_bitacora_entrada")
        .select("id")
        .eq("contrato_id", int(contrato_id))
        .eq("tipo", "diario")
        .eq("fecha", str(fecha_iso)[:10])
    )
    if tramo_n is None:
        q = q.is_("tramo", "null")
    else:
        q = q.eq("tramo", tramo_n)
    rows = q.limit(1).execute().data or []
    return bool(rows)


def _diario_existe_fecha(sb, contrato_id: int, fecha_iso: str) -> bool:
    """Compat: ¿hay algún diario en esa fecha (cualquier tramo)?"""
    rows = (
        sb.table("seguimiento_bitacora_entrada")
        .select("id")
        .eq("contrato_id", int(contrato_id))
        .eq("tipo", "diario")
        .eq("fecha", str(fecha_iso)[:10])
        .limit(1)
        .execute()
        .data
        or []
    )
    return bool(rows)


def list_diarios_por_fecha(sb, contrato_id: int, fecha: str) -> List[dict]:
    """Todos los Reportes Diarios del contrato en una fecha (uno por tramo)."""
    f = _parse_fecha(fecha).isoformat()
    rows = (
        sb.table("seguimiento_bitacora_entrada")
        .select("*")
        .eq("contrato_id", int(contrato_id))
        .eq("tipo", "diario")
        .eq("fecha", f)
        .order("tramo")
        .order("id")
        .execute()
        .data
        or []
    )
    out = []
    for row in rows:
        row = asegurar_autocierre_entrada(sb, row)
        out.append(_enrich_entrada(sb, row))
    return out


def get_diario_por_fecha_tramo(
    sb, contrato_id: int, fecha: str, tramo: Optional[str],
) -> Optional[dict]:
    f = _parse_fecha(fecha)
    tramo_n = _normalize_tramo(tramo)
    q = (
        sb.table("seguimiento_bitacora_entrada")
        .select("*")
        .eq("contrato_id", int(contrato_id))
        .eq("tipo", "diario")
        .eq("fecha", f.isoformat())
    )
    if tramo_n is None:
        q = q.is_("tramo", "null")
    else:
        q = q.eq("tramo", tramo_n)
    rows = q.limit(1).execute().data or []
    if not rows:
        return None
    row = asegurar_autocierre_entrada(sb, rows[0])
    return _enrich_entrada(sb, row)


def get_diario_por_fecha(sb, contrato_id: int, fecha: str) -> Optional[dict]:
    """Compat: primer diario de la fecha (preferir con tramo, luego legado)."""
    items = list_diarios_por_fecha(sb, contrato_id, fecha)
    return items[0] if items else None


def crear_reporte_diario(
    sb,
    contrato_id: int,
    data: dict,
    user_id: int,
    *,
    current_user: Optional[dict] = None,
) -> dict:
    stages: Dict[str, float] = {}
    t_all = time.perf_counter()

    with _stage_timer(stages, "validar_fecha"):
        fecha = _parse_fecha(data.get("fecha") or hoy_bogota().isoformat())
        ahora = ahora_bogota()
        hoy = ahora.date()
        if fecha > hoy:
            raise ValueError("No se puede crear un Reporte Diario con fecha futura")
        # Fechas pasadas (incl. atrasadas fuera de D+1) se permiten crear; el sellado
        # del atrasado ocurre a las 23:59:59 del día de creación (ver momento_cierre_efectivo).
        if _diario_existe_fecha(sb, contrato_id, fecha.isoformat()):
            raise ValueError(
                f"Ya existe un Reporte Diario para el {fecha.isoformat()}. "
                "Ábralo para complementar mientras esté dentro de la ventana de gracia."
            )

    with _stage_timer(stages, "usuario_meta"):
        u = _usuario_row(sb, user_id)
        hora_inicio = _parse_hora(data.get("hora_inicio_labores"))
        if not hora_inicio:
            hora_inicio = datetime.now(BOGOTA).strftime("%H:%M:%S")

        clima_codigo = data.get("clima_codigo")
        try:
            clima_codigo = int(clima_codigo) if clima_codigo is not None and clima_codigo != "" else None
        except (TypeError, ValueError):
            clima_codigo = None
        clima_temp = data.get("clima_temp_c")
        try:
            clima_temp = float(clima_temp) if clima_temp is not None and clima_temp != "" else None
        except (TypeError, ValueError):
            clima_temp = None
        clima_desc = str(data.get("clima_descripcion") or "").strip() or clima_label(clima_codigo)

        payload = {
            "contrato_id": int(contrato_id),
            "tipo": "diario",
            "fecha": fecha.isoformat(),
            "tramo": None,  # tramo vive por fila; documento = 1 por fecha
            "estado": "abierto",
            "hora_inicio_labores": hora_inicio,
            "clima_codigo": clima_codigo,
            "clima_temp_c": clima_temp,
            "clima_descripcion": clima_desc or None,
            "clima_editado_manual": bool(data.get("clima_editado_manual")),
            "materiales": _persist_materiales(_normalizar_materiales(data.get("materiales"))),
            "cuerpo_html": str(data.get("cuerpo_html") or ""),
            "imagenes": [],
            "eventos": [],
            "created_by": int(user_id),
            "created_by_nombre": _nombre_usuario(u) or str(current_user.get("nombre") or "") if current_user else _nombre_usuario(u),
            "created_by_rol": _rol_nombre(sb, u, current_user),
            "created_at": _now_utc().isoformat(),
            "updated_at": _now_utc().isoformat(),
        }
        personal, asistencia = _resolver_personal_y_asistencia(
            sb, contrato_id, data, user_id=user_id, current_user=current_user,
        )
        horario_aplicado = _resolver_horario_aplicado(sb, contrato_id, data)
        if asistencia is not None:
            asistencia = _enriquecer_y_validar_horas_extra(
                asistencia, horario=horario_aplicado, fecha=fecha,
            )
        from bitacora_novedades_personal import (
            enrich_novedades_desde_rrhh,
            normalizar_novedades_personal,
            validar_conflicto_asistencia_novedades,
        )
        novedades = normalizar_novedades_personal(data.get("novedades_personal"))
        novedades = enrich_novedades_desde_rrhh(sb, contrato_id, novedades)
        validar_conflicto_asistencia_novedades(asistencia, novedades)
        usos_raw = data.get("equipos_uso") if isinstance(data.get("equipos_uso"), list) else []
        _validar_tramos_filas_diario(
            asistencia=asistencia,
            materiales=payload.get("materiales") or [],
            equipos_uso=usos_raw,
        )
        payload["personal"] = personal
        payload["horario_aplicado"] = horario_aplicado
        if asistencia is not None:
            payload["asistencia_colaboradores"] = asistencia
        payload["novedades_personal"] = novedades
        if "eventos" in data:
            payload["eventos"] = _normalizar_eventos_bloques(
                sb, contrato_id, data.get("eventos"), user_id=user_id,
            )

    with _stage_timer(stages, "sync_cargos"):
        sync_cargos_desde_personal(sb, contrato_id, payload["personal"], user_id=user_id)

    with _stage_timer(stages, "sync_tipos_material"):
        sync_tipos_material_desde_materiales(
            sb, contrato_id, payload.get("materiales") or [], user_id=user_id,
        )

    with _stage_timer(stages, "insert_db"):
        try:
            inserted = sb.table("seguimiento_bitacora_entrada").insert(payload).execute().data or []
        except Exception as exc:
            # Columnas nuevas pueden faltar en esquemas antiguos: reintentar sin ellas.
            _log.warning("bitacora.crear_diario insert falló: %s", exc)
            payload.pop("asistencia_colaboradores", None)
            payload.pop("novedades_personal", None)
            payload.pop("eventos", None)
            payload.pop("horario_aplicado", None)
            try:
                inserted = sb.table("seguimiento_bitacora_entrada").insert(payload).execute().data or []
            except Exception as exc2:
                _log.warning("bitacora.crear_diario insert sin asistencia falló: %s", exc2)
                payload.pop("materiales", None)
                # Si la columna tramo aún no existe en el esquema remoto, reintentar sin ella
                # (migración pendiente) — la unicidad antigua por fecha puede fallar.
                try:
                    inserted = sb.table("seguimiento_bitacora_entrada").insert(payload).execute().data or []
                except Exception as exc3:
                    _log.warning("bitacora.crear_diario insert sin materiales: %s", exc3)
                    payload.pop("tramo", None)
                    inserted = sb.table("seguimiento_bitacora_entrada").insert(payload).execute().data or []
        if not inserted:
            raise ValueError("No se pudo crear el Reporte Diario")
        entrada = inserted[0]
        # Si el insert omitió eventos por esquema antiguo, intentar patch.
        if "eventos" in data and entrada.get("id") and "eventos" not in entrada:
            try:
                evs = _normalizar_eventos_bloques(
                    sb, contrato_id, data.get("eventos"),
                    user_id=user_id, entrada_id=int(entrada["id"]),
                )
                updated = (
                    sb.table("seguimiento_bitacora_entrada")
                    .update({"eventos": evs, "updated_at": _now_utc().isoformat()})
                    .eq("id", int(entrada["id"]))
                    .execute()
                    .data
                    or []
                )
                if updated:
                    entrada = updated[0]
            except Exception as exc3:
                _log.warning("bitacora.crear_diario patch eventos: %s", exc3)

    with _stage_timer(stages, "sync_usos"):
        usos = data.get("equipos_uso") or data.get("maquinaria") or []
        usos_rows: List[dict] = []
        if usos:
            usos_rows = _sync_usos(sb, contrato_id, int(entrada["id"]), usos, user_id=user_id)

    with _stage_timer(stages, "enrich_respuesta"):
        # Respuesta desde la fila insertada + usos ya sincronizados (sin re-SELECT ni Azure).
        out = _enrich_entrada(sb, entrada, usos=usos_rows)

    stages["total"] = round((time.perf_counter() - t_all) * 1000.0, 1)
    _log.info(
        "bitacora.crear_diario contrato=%s id=%s stages_ms=%s",
        contrato_id, out.get("id"), stages,
    )
    out["_perf_ms"] = stages
    return out


def crear_reporte_evento(
    sb,
    contrato_id: int,
    data: dict,
    user_id: int,
    *,
    current_user: Optional[dict] = None,
) -> dict:
    """
    Compatibilidad: ya no crea un documento independiente.
    Agrega un bloque de evento al Reporte Diario de la fecha (creándolo si falta)
    dentro de la ventana de gracia D+1.
    """
    fecha = _parse_fecha(data.get("fecha") or hoy_bogota().isoformat())
    ahora = ahora_bogota()
    if not fecha_en_ventana_gracia(fecha, ahora=ahora) and not es_desarrollador_bitacora(current_user):
        raise ValueError(
            "No se puede registrar un evento fuera de la ventana de gracia del Reporte Diario "
            "(fecha del reporte o el día siguiente, hasta las 23:59:59)."
        )
    evento_tipo = str(data.get("evento_tipo") or "").strip()
    if evento_tipo not in EVENTO_TIPOS:
        raise ValueError(
            "Tipo de evento inválido. Use: visita_terceros, incidente_sst, "
            "reporte_actividades o novedades."
        )
    u = _usuario_row(sb, user_id)
    nombre = _nombre_usuario(u) or (str(current_user.get("nombre") or "") if current_user else "")
    diario = _ensure_diario_shell_for_fecha(
        sb, contrato_id, fecha, user_id=user_id,
        meta={
            "created_by": user_id,
            "created_by_nombre": nombre,
            "created_by_rol": _rol_nombre(sb, u, current_user),
        },
    )
    assert_puede_editar_entrada(diario, current_user)
    bloque = {
        "id": _nuevo_evento_bloque_id(),
        "evento_tipo": evento_tipo,
        "dirigido_a": str(data.get("dirigido_a") or "").strip() or None,
        "cuerpo_html": str(data.get("cuerpo_html") or ""),
        "evento_detalle": data.get("evento_detalle") if isinstance(data.get("evento_detalle"), dict) else {},
        "imagenes": data.get("imagenes") if isinstance(data.get("imagenes"), list) else [],
        "created_at": _now_utc().isoformat(),
        "created_by": int(user_id),
        "created_by_nombre": nombre or None,
    }
    existentes = diario.get("eventos") if isinstance(diario.get("eventos"), list) else []
    normalizados = _normalizar_eventos_bloques(
        sb, contrato_id, list(existentes) + [bloque],
        user_id=user_id, entrada_id=int(diario["id"]),
    )
    updated = (
        sb.table("seguimiento_bitacora_entrada")
        .update({"eventos": normalizados, "updated_at": _now_utc().isoformat()})
        .eq("id", int(diario["id"]))
        .execute()
        .data
        or []
    )
    row = updated[0] if updated else {**diario, "eventos": normalizados}
    out = _enrich_entrada(sb, row)
    out["_evento_bloque_id"] = bloque["id"]
    return out


def update_entrada(
    sb,
    contrato_id: int,
    entrada_id: int,
    data: dict,
    user_id: int,
    *,
    current_user: Optional[dict] = None,
) -> dict:
    stages: Dict[str, float] = {}
    t_all = time.perf_counter()

    with _stage_timer(stages, "cargar_entrada"):
        # Sin re-enrich de media/Azure: solo fila + autocierre.
        entrada = _fetch_entrada_row(sb, contrato_id, entrada_id)
        assert_puede_editar_entrada(entrada, current_user)

    patch: Dict[str, Any] = {"updated_at": _now_utc().isoformat()}
    tipo = str(entrada.get("tipo") or "")
    usos_rows: Optional[List[dict]] = None

    if "cuerpo_html" in data:
        patch["cuerpo_html"] = str(data.get("cuerpo_html") or "")

    if tipo == "diario":
        # Tramo a nivel de documento ya no se actualiza (vive por fila).
        if "tramo" in data:
            patch["tramo"] = None
        if "hora_inicio_labores" in data:
            patch["hora_inicio_labores"] = _parse_hora(data.get("hora_inicio_labores"))
        if "clima_codigo" in data:
            try:
                patch["clima_codigo"] = (
                    int(data["clima_codigo"])
                    if data.get("clima_codigo") is not None and data.get("clima_codigo") != ""
                    else None
                )
            except (TypeError, ValueError):
                patch["clima_codigo"] = None
        if "clima_temp_c" in data:
            try:
                patch["clima_temp_c"] = (
                    float(data["clima_temp_c"])
                    if data.get("clima_temp_c") is not None and data.get("clima_temp_c") != ""
                    else None
                )
            except (TypeError, ValueError):
                patch["clima_temp_c"] = None
        if "clima_descripcion" in data:
            patch["clima_descripcion"] = str(data.get("clima_descripcion") or "").strip() or None
        if "clima_editado_manual" in data:
            patch["clima_editado_manual"] = bool(data.get("clima_editado_manual"))
        horario_aplicado = _resolver_horario_aplicado(
            sb, contrato_id, data, entrada_existente=entrada,
        )
        # Conservar snapshot: no reescribir si ya existe; fijarlo si faltaba.
        if not entrada.get("horario_aplicado"):
            patch["horario_aplicado"] = horario_aplicado
        if "personal" in data or "asistencia_colaboradores" in data:
            with _stage_timer(stages, "sync_cargos"):
                pers, asist = _resolver_personal_y_asistencia(
                    sb, contrato_id, data, user_id=user_id, current_user=current_user,
                )
                if asist is not None:
                    fecha_asist = _parse_fecha(entrada.get("fecha"))
                    asist = _enriquecer_y_validar_horas_extra(
                        asist, horario=horario_aplicado, fecha=fecha_asist,
                    )
                patch["personal"] = pers
                if asist is not None:
                    patch["asistencia_colaboradores"] = asist
                sync_cargos_desde_personal(sb, contrato_id, pers, user_id=user_id)
        if "novedades_personal" in data:
            from bitacora_novedades_personal import (
                enrich_novedades_desde_rrhh,
                normalizar_novedades_personal,
                validar_conflicto_asistencia_novedades,
            )
            novedades = normalizar_novedades_personal(data.get("novedades_personal"))
            novedades = enrich_novedades_desde_rrhh(sb, contrato_id, novedades)
            asist_cmp = (
                patch.get("asistencia_colaboradores")
                if "asistencia_colaboradores" in patch
                else entrada.get("asistencia_colaboradores")
            )
            validar_conflicto_asistencia_novedades(asist_cmp, novedades)
            patch["novedades_personal"] = novedades
        elif "asistencia_colaboradores" in patch:
            # Si solo cambia asistencia, validar contra novedades ya guardadas.
            from bitacora_novedades_personal import validar_conflicto_asistencia_novedades
            validar_conflicto_asistencia_novedades(
                patch.get("asistencia_colaboradores"),
                entrada.get("novedades_personal"),
                desde_novedad=False,
            )
        if "materiales" in data:
            mats = _persist_materiales(_normalizar_materiales(data.get("materiales")))
            patch["materiales"] = mats
            with _stage_timer(stages, "sync_tipos_material"):
                sync_tipos_material_desde_materiales(
                    sb, contrato_id, mats, user_id=user_id,
                )
        # Validar ANTES de sync_usos: el sync muta BD; si validamos después y
        # fallamos, Personal/Materiales no se actualizan pero Maquinaria sí
        # (o queda inconsistente).
        _validar_tramos_filas_diario(
            asistencia=patch.get("asistencia_colaboradores")
            if "asistencia_colaboradores" in patch
            else None,
            materiales=patch.get("materiales") if "materiales" in patch else None,
            equipos_uso=(
                (data.get("equipos_uso") if "equipos_uso" in data else data.get("maquinaria"))
                if ("equipos_uso" in data or "maquinaria" in data)
                else None
            ),
        )
        if "equipos_uso" in data or "maquinaria" in data:
            with _stage_timer(stages, "sync_usos"):
                usos = data.get("equipos_uso") if "equipos_uso" in data else data.get("maquinaria")
                usos_list = usos or []
                # Evitar DELETE+vacío cuando no hay usos nuevos ni existentes.
                if not usos_list:
                    existentes = _list_usos(sb, entrada_id)
                    if existentes:
                        usos_rows = _sync_usos(sb, contrato_id, entrada_id, [], user_id=user_id)
                    else:
                        usos_rows = []
                else:
                    usos_rows = _sync_usos(sb, contrato_id, entrada_id, usos_list, user_id=user_id)
        if "eventos" in data:
            patch["eventos"] = _normalizar_eventos_bloques(
                sb, contrato_id, data.get("eventos"),
                user_id=user_id, entrada_id=entrada_id,
            )
    else:
        # evento legacy — solo Desarrollador (assert_puede_editar); se mantiene por compat.
        if "evento_tipo" in data:
            et = str(data.get("evento_tipo") or "").strip()
            if et in EVENTO_TIPOS:
                patch["evento_tipo"] = et
        if "dirigido_a" in data:
            patch["dirigido_a"] = str(data.get("dirigido_a") or "").strip() or None
        if "evento_detalle" in data and isinstance(data.get("evento_detalle"), dict):
            detalle = dict(data["evento_detalle"])
            et = str(patch.get("evento_tipo") or entrada.get("evento_tipo") or "").strip()
            detalle = _detalle_evento_para_bloque(
                sb, contrato_id, et, detalle, user_id=user_id,
            )
            patch["evento_detalle"] = detalle
    if "imagenes" in data:
        imgs = _normalizar_imagenes(data.get("imagenes"))
        if len(imgs) > MAX_IMAGENES_BITACORA:
            raise ValueError(f"Máximo {MAX_IMAGENES_BITACORA} fotografías por entrada de bitácora")
        store = []
        for im in imgs:
            row = {
                "nombre": im.get("nombre"),
                "blob_path": im.get("blob_path"),
                "mime_type": im.get("mime_type"),
                "created_at": im.get("created_at"),
                "origen": im.get("origen"),
                "kind": im.get("kind"),
            }
            if im.get("content_hash"):
                row["content_hash"] = im["content_hash"]
            if not row.get("blob_path") and im.get("data_uri"):
                row["data_uri"] = im["data_uri"]
            if im.get("url") and not row.get("blob_path"):
                row["url"] = im["url"]
            store.append(row)
        patch["imagenes"] = store

    with _stage_timer(stages, "update_db"):
        updated = (
            sb.table("seguimiento_bitacora_entrada")
            .update(patch)
            .eq("id", int(entrada_id))
            .execute()
            .data
            or []
        )
        row_out = updated[0] if updated else {**entrada, **patch}

    with _stage_timer(stages, "enrich_respuesta"):
        if usos_rows is None:
            out = _enrich_entrada(sb, row_out)
        else:
            out = _enrich_entrada(sb, row_out, usos=usos_rows)

    stages["total"] = round((time.perf_counter() - t_all) * 1000.0, 1)
    _log.info(
        "bitacora.update_entrada contrato=%s id=%s stages_ms=%s",
        contrato_id, entrada_id, stages,
    )
    out["_perf_ms"] = stages
    return out


def cerrar_reporte_diario(
    sb,
    contrato_id: int,
    entrada_id: int,
    user_id: int,
    *,
    current_user: Optional[dict] = None,
) -> dict:
    """Cierre manual deshabilitado: solo aplica el cierre automático al vencer D+1."""
    raise ValueError(
        "El cierre manual del Reporte Diario fue deshabilitado. "
        "El reporte permanece editable hasta las 23:59:59 del día siguiente a su fecha "
        "(ventana de gracia), momento en el que se cierra automáticamente de forma permanente."
    )


def revertir_cierre_diario(
    sb,
    contrato_id: int,
    entrada_id: int,
    user_id: int,
    *,
    current_user: Optional[dict] = None,
) -> dict:
    """Excepción Desarrollador: reabre un Reporte Diario cerrado."""
    if not es_desarrollador_bitacora(current_user):
        raise ValueError("Solo el rol Desarrollador puede reabrir un Reporte Diario cerrado")
    entrada = get_entrada(sb, contrato_id, entrada_id)
    if str(entrada.get("tipo") or "") != "diario":
        raise ValueError("Solo aplica a Reportes Diarios")
    sb.table("seguimiento_bitacora_entrada").update({
        "estado": "abierto",
        "cerrado_en": None,
        "cerrado_por": None,
        "cierre_motivo": None,
        "updated_at": _now_utc().isoformat(),
    }).eq("id", int(entrada_id)).execute()
    return get_entrada(sb, contrato_id, entrada_id)


def eliminar_entrada(
    sb,
    contrato_id: int,
    entrada_id: int,
    *,
    current_user: Optional[dict] = None,
) -> None:
    if not es_desarrollador_bitacora(current_user):
        raise ValueError("Solo el rol Desarrollador puede eliminar entradas de bitácora")
    get_entrada(sb, contrato_id, entrada_id)  # 404 if missing
    sb.table("seguimiento_bitacora_entrada").delete().eq("id", int(entrada_id)).eq(
        "contrato_id", int(contrato_id)
    ).execute()


def adjuntar_imagen_entrada(
    sb,
    contrato_id: int,
    entrada_id: int,
    user_id: int,
    nombre: str,
    data_b64: str,
    mime: str = "image/png",
    *,
    origen: str = "archivo",
    pie: Optional[str] = None,
    current_user: Optional[dict] = None,
    force_during_create: bool = False,
) -> dict:
    entrada = _fetch_entrada_row(sb, contrato_id, entrada_id)
    if not force_during_create:
        assert_puede_editar_entrada(entrada, current_user)

    raw = data_b64 or ""
    if "," in raw and raw.strip().startswith("data:"):
        header, raw = raw.split(",", 1)
        m = re.search(r"data:([^;]+)", header)
        if m:
            mime = m.group(1)
    try:
        content = base64.b64decode(raw)
    except Exception as exc:
        raise ValueError("Imagen inválida") from exc
    if len(content) > 8_000_000:
        raise ValueError("La imagen supera 8 MB")
    if not (mime or "").startswith("image/"):
        raise ValueError("Solo se permiten archivos de imagen")

    actuales = entrada.get("imagenes") if isinstance(entrada.get("imagenes"), list) else []
    # Strip enrich-only fields for count of stored
    if len(actuales) >= MAX_IMAGENES_BITACORA:
        raise ValueError(f"Máximo {MAX_IMAGENES_BITACORA} fotografías por entrada de bitácora")

    digest = hashlib.sha256(content).hexdigest()
    # Duplicate detection within contract bitácora
    dups = (
        sb.table("seguimiento_bitacora_foto_hash")
        .select("*")
        .eq("contrato_id", int(contrato_id))
        .eq("content_hash", digest)
        .limit(1)
        .execute()
        .data
        or []
    )
    if dups:
        raise ValueError(
            "Esta fotografía ya fue cargada en la Bitácora de este contrato. "
            "Úsala desde la galería en lugar de subirla de nuevo."
        )

    ref = _store_imagen_bytes(
        int(entrada_id),
        nombre or "foto.png",
        content,
        mime or "image/png",
        prefix=f"seguimiento-bitacora/{int(contrato_id)}",
    )
    ref["origen"] = str(origen or "archivo")[:40]
    persist = {
        "nombre": ref.get("nombre") or "foto.png",
        "blob_path": ref.get("blob_path"),
        "mime_type": ref.get("mime_type") or "image/png",
        "created_at": ref.get("created_at") or _now_utc().isoformat(),
        "origen": ref["origen"],
        "kind": "foto",
        "content_hash": digest,
    }
    pie_txt = str(pie or "").strip()
    if pie_txt:
        persist["pie"] = pie_txt[:300]
    if not persist.get("blob_path") and ref.get("data_uri"):
        persist["data_uri"] = ref["data_uri"]

    nuevos = list(_normalizar_imagenes([
        {k: v for k, v in im.items() if k != "data_uri" or not im.get("blob_path")}
        for im in actuales
        if isinstance(im, dict)
    ])) + [persist]
    if len(nuevos) > MAX_IMAGENES_BITACORA:
        raise ValueError(f"Máximo {MAX_IMAGENES_BITACORA} fotografías por entrada de bitácora")

    updated = (
        sb.table("seguimiento_bitacora_entrada")
        .update({
            "imagenes": [
                {k: v for k, v in im.items() if k != "data_uri" or not im.get("blob_path")}
                for im in nuevos
            ],
            "updated_at": _now_utc().isoformat(),
        })
        .eq("id", int(entrada_id))
        .execute()
        .data
        or []
    )

    try:
        sb.table("seguimiento_bitacora_foto_hash").insert({
            "contrato_id": int(contrato_id),
            "content_hash": digest,
            "blob_path": persist.get("blob_path"),
            "entrada_id": int(entrada_id),
            "created_at": _now_utc().isoformat(),
        }).execute()
    except Exception as exc:
        _log.debug("bitacora foto hash insert: %s", exc)

    row_out = updated[0] if updated else {**entrada, "imagenes": nuevos}
    out = _enrich_entrada(sb, row_out)
    # Preview inmediata de la última subida (ya en memoria; sin re-descargar Azure).
    if ref.get("data_uri") and out.get("imagenes"):
        last = out["imagenes"][-1]
        if isinstance(last, dict) and not last.get("data_uri"):
            last["data_uri"] = ref["data_uri"]
    return out


def list_galeria(sb, contrato_id: int, q: str = "") -> List[dict]:
    """Galería de fotos ya usadas en bitácora del contrato (para reutilizar)."""
    rows = (
        sb.table("seguimiento_bitacora_entrada")
        .select("id, fecha, tipo, imagenes, created_at")
        .eq("contrato_id", int(contrato_id))
        .order("fecha", desc=True)
        .limit(80)
        .execute()
        .data
        or []
    )
    out = []
    needle = str(q or "").strip().lower()
    for row in rows:
        imgs = row.get("imagenes") if isinstance(row.get("imagenes"), list) else []
        for im in imgs:
            if not isinstance(im, dict):
                continue
            # Sin descarga Azure: solo metadatos + blob_path (preview bajo demanda).
            enriched = _enrich_imagen_preview(im) or im
            item = {
                **enriched,
                "entrada_id": row.get("id"),
                "fecha": row.get("fecha"),
                "tipo_entrada": row.get("tipo"),
            }
            if needle:
                blob = f"{item.get('nombre') or ''} {item.get('fecha') or ''}".lower()
                if needle not in blob:
                    continue
            out.append(item)
    return out


def cerrar_diarios_vencidos(sb, contrato_id: Optional[int] = None) -> dict:
    """Cierre automático a las 23:59:59 de la fecha del reporte (cron o lazy batch)."""
    ahora = ahora_bogota()
    hoy = ahora.date().isoformat()
    query = (
        sb.table("seguimiento_bitacora_entrada")
        .select("id, contrato_id, fecha, estado, tipo")
        .eq("tipo", "diario")
        .eq("estado", "abierto")
        .lte("fecha", hoy)
    )
    if contrato_id is not None:
        query = query.eq("contrato_id", int(contrato_id))
    rows = query.execute().data or []
    cerrados = 0
    for row in rows:
        if not _debe_autocerrar(row, ahora=ahora):
            continue
        try:
            _aplicar_cierre(sb, int(row["id"]), None, "automatico_dia")
            cerrados += 1
        except Exception as exc:
            _log.warning("autocierre bitacora %s: %s", row.get("id"), exc)
    return {
        "cerrados": cerrados,
        "revisados": len(rows),
        "fecha_corte": hoy,
        "cierre_hora": "23:59:59",
        "ahora": ahora.isoformat(),
    }


# ── Exportación PDF / clima histórico ─────────────────────────────────────────

CLIMA_SLOTS_3H = (0, 3, 6, 9, 12, 15, 18, 21)
_CLIMA_SLOTS_CACHE: Dict[tuple, Tuple[float, List[dict]]] = {}
_CLIMA_SLOTS_CACHE_LOCK = threading.Lock()
_CLIMA_SLOTS_CACHE_TTL = 3600.0
_CLIMA_HTTP_TIMEOUT = 5.0


def _centroide_desde_geojson(geo) -> Optional[Tuple[float, float]]:
    try:
        import json

        g = json.loads(geo) if isinstance(geo, str) else geo
    except Exception:
        return None
    if not isinstance(g, dict):
        return None
    coords: List[Tuple[float, float]] = []

    def walk(obj):
        if obj is None:
            return
        if isinstance(obj, (list, tuple)) and len(obj) >= 2 and all(
            isinstance(x, (int, float)) for x in obj[:2]
        ):
            coords.append((float(obj[0]), float(obj[1])))
            return
        if isinstance(obj, list):
            for x in obj:
                walk(x)
        elif isinstance(obj, dict):
            if "coordinates" in obj:
                walk(obj["coordinates"])
            if "features" in obj:
                walk(obj["features"])
            if "geometry" in obj:
                walk(obj["geometry"])

    walk(g)
    if not coords:
        return None
    lng = sum(c[0] for c in coords) / len(coords)
    lat = sum(c[1] for c in coords) / len(coords)
    return lat, lng


def contrato_meta_bitacora(sb, contrato_id: int) -> dict:
    """Metadatos de contrato + logos + paleta + centroide para PDF/clima."""
    select_full = (
        "id, numero, objeto, contratista, interventoria, entidad, entidad_otra, "
        "logo_entidad, logo_contratista, logo_interventoria, "
        "centro_lat, centro_lng, plano_geojson, numero_interventoria, "
        "export_palette, ccd_firma_config"
    )
    select_basic = (
        "id, numero, objeto, contratista, interventoria, entidad, entidad_otra, "
        "logo_entidad, logo_contratista, logo_interventoria, "
        "centro_lat, centro_lng, plano_geojson, numero_interventoria"
    )
    rows = []
    try:
        rows = (
            sb.table("contratos")
            .select(select_full)
            .eq("id", int(contrato_id))
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _log.debug("contrato_meta_bitacora palette select: %s", exc)
        rows = (
            sb.table("contratos")
            .select(select_basic)
            .eq("id", int(contrato_id))
            .limit(1)
            .execute()
            .data
            or []
        )
    if not rows:
        raise ValueError("Contrato no encontrado")
    c = dict(rows[0])
    lat = c.get("centro_lat")
    lng = c.get("centro_lng")
    try:
        lat_f = float(lat) if lat is not None and lat != "" else None
        lng_f = float(lng) if lng is not None and lng != "" else None
    except (TypeError, ValueError):
        lat_f, lng_f = None, None
    if lat_f is None or lng_f is None:
        centro = _centroide_desde_geojson(c.get("plano_geojson"))
        if centro:
            lat_f, lng_f = centro
    if lat_f is None or lng_f is None:
        lat_f, lng_f = 4.711, -74.0721
    c["geo_lat"] = lat_f
    c["geo_lng"] = lng_f
    c["export_palette"] = _export_palette_contrato(c)
    return c


def _export_palette_contrato(row: dict) -> dict:
    """Paleta de exportación del contrato (misma forma que Contratos / Excel)."""
    defaults = {
        "encabezado": {"bg": "#DDEFF8", "text": "#0F2942"},
        "titulo_1": {"bg": "#EEF7FB", "text": "#0F2942"},
        "titulo_2": {"bg": "#E5F4FA", "text": "#1F4E70"},
        "linea_principal": {"bg": "#FFFFFF", "text": "#0F2942"},
        "linea_secundaria": {"bg": "#F8FAFC", "text": "#0F2942"},
    }

    def _hex(v) -> Optional[str]:
        if v is None:
            return None
        s = str(v).strip()
        if not s:
            return None
        if not s.startswith("#"):
            s = f"#{s}"
        if re.match(r"^#[0-9A-Fa-f]{6}$", s):
            return s.upper()
        return None

    raw: dict = {}
    if isinstance(row.get("export_palette"), dict):
        raw = row["export_palette"]
    else:
        cfg = row.get("ccd_firma_config")
        if isinstance(cfg, dict) and isinstance(cfg.get("export_palette"), dict):
            raw = cfg["export_palette"]

    out = {}
    legacy_bg = {
        "encabezado": "encabezado",
        "titulo_1": "subtitulos",
        "titulo_2": "cuerpo_principal",
        "linea_principal": "cuerpo_principal",
        "linea_secundaria": "cuerpo_secundario",
    }
    for tier, def_t in defaults.items():
        block = raw.get(tier) if isinstance(raw, dict) else None
        bg = text = None
        if isinstance(block, dict):
            bg = _hex(block.get("bg"))
            text = _hex(block.get("text"))
        elif isinstance(block, str):
            bg = _hex(block)
        if not bg:
            bg = _hex(raw.get(legacy_bg.get(tier, "")))
        if not text:
            text = _hex(raw.get(f"{tier}_text"))
        out[tier] = {"bg": bg or def_t["bg"], "text": text or def_t["text"]}
    return out


def _slot_3h_desde_hora(hora_val) -> int:
    """Tramo de 3 h (0,3,…,21) que contiene la hora dada."""
    parsed = _parse_hora(hora_val)
    if not parsed:
        return 12
    hh = int(parsed.split(":")[0])
    return max(0, min(21, (hh // 3) * 3))


def consultar_clima_slots_3h(
    lat: float,
    lng: float,
    fecha_iso: str,
    *,
    manual: Optional[dict] = None,
) -> List[dict]:
    """
    Tabla de clima cada 3 h desde Open-Meteo (ubicación del contrato).
    Si `manual` trae clima_editado_manual + codigo/temp, sobrescribe el slot
    de hora_inicio_labores.

    Cache in-process por (lat, lng, fecha) para que vista previa / export PDF
    no reconsulten Open-Meteo en cada click (~segundos → milisegundos).
    """
    import copy
    import httpx

    fecha = str(fecha_iso)[:10]
    cache_key = (round(float(lat), 4), round(float(lng), 4), fecha)

    with _CLIMA_SLOTS_CACHE_LOCK:
        hit = _CLIMA_SLOTS_CACHE.get(cache_key)
        if hit is not None:
            exp, cached_slots = hit
            if exp > time.time():
                slots = copy.deepcopy(cached_slots)
            else:
                _CLIMA_SLOTS_CACHE.pop(cache_key, None)
                slots = None
        else:
            slots = None

    if slots is None:
        params = {
            "latitude": str(lat),
            "longitude": str(lng),
            "start_date": fecha,
            "end_date": fecha,
            "hourly": "temperature_2m,weather_code",
            "timezone": "America/Bogota",
        }
        hourly: dict = {}
        hoy = hoy_bogota().isoformat()
        urls = []
        if fecha >= hoy:
            urls.append("https://api.open-meteo.com/v1/forecast")
            urls.append("https://archive-api.open-meteo.com/v1/archive")
        else:
            urls.append("https://archive-api.open-meteo.com/v1/archive")
            urls.append("https://api.open-meteo.com/v1/forecast")

        timeout = httpx.Timeout(_CLIMA_HTTP_TIMEOUT, connect=min(3.0, _CLIMA_HTTP_TIMEOUT))
        try:
            with httpx.Client(timeout=timeout, follow_redirects=True) as client:
                for url in urls:
                    try:
                        res = client.get(url, params=params)
                        if res.status_code >= 400:
                            continue
                        data = res.json() or {}
                        hourly = data.get("hourly") or {}
                        if hourly.get("time"):
                            break
                    except Exception as exc:
                        _log.warning("open-meteo clima bitácora %s: %s", url, exc)
        except Exception as exc:
            _log.warning("open-meteo cliente bitácora: %s", exc)

        by_hour: Dict[int, dict] = {}
        times = hourly.get("time") or []
        temps = hourly.get("temperature_2m") or []
        codes = hourly.get("weather_code") or []
        for i, ts in enumerate(times):
            try:
                hh = int(str(ts)[11:13])
            except (TypeError, ValueError):
                continue
            if hh not in CLIMA_SLOTS_3H:
                continue
            code = codes[i] if i < len(codes) else None
            temp = temps[i] if i < len(temps) else None
            try:
                code_i = int(code) if code is not None and code != "" else None
            except (TypeError, ValueError):
                code_i = None
            try:
                temp_f = float(temp) if temp is not None and temp != "" else None
            except (TypeError, ValueError):
                temp_f = None
            by_hour[hh] = {
                "hora": f"{hh:02d}:00",
                "hora_num": hh,
                "clima_codigo": code_i,
                "clima_temp_c": temp_f,
                "clima_descripcion": clima_label(code_i) if code_i is not None else "",
                "fuente": "open-meteo",
                "manual": False,
            }

        slots = []
        for hh in CLIMA_SLOTS_3H:
            row = by_hour.get(hh) or {
                "hora": f"{hh:02d}:00",
                "hora_num": hh,
                "clima_codigo": None,
                "clima_temp_c": None,
                "clima_descripcion": "—",
                "fuente": "sin-dato",
                "manual": False,
            }
            slots.append(row)

        with _CLIMA_SLOTS_CACHE_LOCK:
            _CLIMA_SLOTS_CACHE[cache_key] = (
                time.time() + _CLIMA_SLOTS_CACHE_TTL,
                copy.deepcopy(slots),
            )
            if len(_CLIMA_SLOTS_CACHE) > 256:
                now = time.time()
                dead = [k for k, (e, _) in _CLIMA_SLOTS_CACHE.items() if e < now]
                for k in dead:
                    _CLIMA_SLOTS_CACHE.pop(k, None)

    if manual and bool(manual.get("clima_editado_manual")):
        slot_h = _slot_3h_desde_hora(manual.get("hora_inicio_labores"))
        try:
            code_m = (
                int(manual["clima_codigo"])
                if manual.get("clima_codigo") is not None and manual.get("clima_codigo") != ""
                else None
            )
        except (TypeError, ValueError):
            code_m = None
        try:
            temp_m = (
                float(manual["clima_temp_c"])
                if manual.get("clima_temp_c") is not None and manual.get("clima_temp_c") != ""
                else None
            )
        except (TypeError, ValueError):
            temp_m = None
        desc_m = str(manual.get("clima_descripcion") or "").strip() or (
            clima_label(code_m) if code_m is not None else ""
        )
        for row in slots:
            if row["hora_num"] == slot_h:
                row.update({
                    "clima_codigo": code_m if code_m is not None else row.get("clima_codigo"),
                    "clima_temp_c": temp_m if temp_m is not None else row.get("clima_temp_c"),
                    "clima_descripcion": desc_m or row.get("clima_descripcion") or "—",
                    "fuente": "manual",
                    "manual": True,
                })
                break
    return slots


def clear_clima_slots_cache_for_tests() -> None:
    """Limpia caché de clima (solo tests)."""
    with _CLIMA_SLOTS_CACHE_LOCK:
        _CLIMA_SLOTS_CACHE.clear()


def _stamp_tramo_en_filas(rows: Any, tramo: Optional[str]) -> List[dict]:
    """Asegura tramo de origen en cada fila dict (para merge PDF / transición)."""
    tramo_n = _normalize_tramo(tramo)
    out: List[dict] = []
    if not isinstance(rows, list):
        return out
    for item in rows:
        if not isinstance(item, dict):
            continue
        row = dict(item)
        if tramo_n and not _normalize_tramo(row.get("tramo")):
            row["tramo"] = tramo_n
        out.append(row)
    return out


def _merge_diarios_mismo_dia(rows: List[dict]) -> Optional[dict]:
    """
    Consolida en memoria varios diarios de la misma fecha (transición post-tramo).
    Keeper = menor id; estampa tramo de origen en filas sin tramo.
    """
    if not rows:
        return None
    ordered = sorted(rows, key=lambda r: int(r.get("id") or 0))
    if len(ordered) == 1:
        return ordered[0]
    base = dict(ordered[0])
    asist: List[dict] = []
    mats: List[dict] = []
    personal: List[dict] = []
    eventos: List[dict] = []
    imagenes: List[dict] = []
    usos: List[dict] = []
    for src in ordered:
        tramo_src = src.get("tramo")
        asist.extend(_stamp_tramo_en_filas(src.get("asistencia_colaboradores"), tramo_src))
        mats.extend(_stamp_tramo_en_filas(src.get("materiales"), tramo_src))
        personal.extend(src.get("personal") or [] if isinstance(src.get("personal"), list) else [])
        eventos.extend(src.get("eventos") or [] if isinstance(src.get("eventos"), list) else [])
        imagenes.extend(src.get("imagenes") or [] if isinstance(src.get("imagenes"), list) else [])
        for u in (src.get("equipos_uso") or []):
            if not isinstance(u, dict):
                continue
            uu = dict(u)
            if _normalize_tramo(tramo_src) and not _normalize_tramo(uu.get("tramo")):
                uu["tramo"] = _normalize_tramo(tramo_src)
            usos.append(uu)
    base["asistencia_colaboradores"] = asist
    base["materiales"] = mats
    base["personal"] = personal
    base["eventos"] = eventos
    base["imagenes"] = imagenes
    base["equipos_uso"] = usos
    base["tramo"] = None
    base["_merged_from_ids"] = [int(r.get("id") or 0) for r in ordered]
    return base


def list_entradas_del_dia(
    sb,
    contrato_id: int,
    fecha: str,
    *,
    tramo: Optional[str] = None,
    entrada_id: Optional[int] = None,
    skip_legacy_migracion: bool = False,
) -> Dict[str, Any]:
    """Diario del día (con eventos embebidos) para exportación PDF — un documento por fecha."""
    f = _parse_fecha(fecha).isoformat()
    if not skip_legacy_migracion:
        try:
            migrar_eventos_legacy_contrato(sb, contrato_id)
        except Exception:
            pass

    # Fast-path PDF/vista previa: una sola entrada por id (evita list+merge del día).
    if entrada_id is not None:
        diario = get_entrada(sb, contrato_id, int(entrada_id))
        if str(diario.get("tipo") or "") != "diario":
            raise ValueError("La entrada indicada no es un Reporte Diario")
        if str(diario.get("fecha") or "")[:10] != f:
            raise ValueError("El Reporte Diario no corresponde a la fecha solicitada")
        eventos = []
        if isinstance(diario.get("eventos"), list):
            for b in diario["eventos"]:
                if not isinstance(b, dict):
                    continue
                eventos.append({
                    **b,
                    "fecha": f,
                    "tipo": "evento",
                    "created_by_nombre": b.get("created_by_nombre") or diario.get("created_by_nombre"),
                })
        return {"fecha": f, "diario": diario, "eventos": eventos, "todas": [diario]}

    rows = list_entradas(sb, contrato_id, fecha_desde=f, fecha_hasta=f, tipo="diario")
    diario = None
    if tramo is not None and str(tramo).strip() != "":
        tramo_n = _normalize_tramo(tramo)
        diario = next(
            (r for r in rows if _normalize_tramo(r.get("tramo")) == tramo_n),
            None,
        )
        if diario is None and rows:
            # Compat: si ya se consolidó, devolver el único diario del día.
            diario = _merge_diarios_mismo_dia(rows)
        elif diario is None:
            raise ValueError(
                f"No hay Reporte Diario del tramo «{tramo_n}» para el {f}"
            )
    else:
        # Un diario por fecha (o merge en memoria si aún hay multi-tramo pendientes).
        diario = _merge_diarios_mismo_dia(rows)
    eventos = []
    if diario and isinstance(diario.get("eventos"), list):
        for b in diario["eventos"]:
            if not isinstance(b, dict):
                continue
            eventos.append({
                **b,
                "fecha": f,
                "tipo": "evento",
                "created_by_nombre": b.get("created_by_nombre") or diario.get("created_by_nombre"),
            })
    return {"fecha": f, "diario": diario, "eventos": eventos, "todas": rows}

