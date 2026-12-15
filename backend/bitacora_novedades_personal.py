"""Novedades de personal en Bitácora (ausentismo, permisos, vacaciones, etc.).

Sin horario ni horas extra. Códigos cortos para el informe de asistencia.
"""
from __future__ import annotations

import re
import unicodedata
from typing import Any, Dict, List, Optional, Sequence, Tuple

# (clave, etiqueta, código informe)
TIPOS_NOVEDAD: Tuple[Tuple[str, str, str], ...] = (
    ("ausentismo_injustificado", "Ausentismo injustificado", "AI"),
    ("permiso_no_remunerado", "Permiso no remunerado", "PN"),
    ("permiso_remunerado", "Permiso remunerado", "PR"),
    ("vacaciones", "Vacaciones", "VA"),
    ("cita_medica", "Cita médica", "CM"),
    ("incapacidad_medica", "Incapacidad médica", "IM"),
    ("licencia_maternidad_paternidad", "Licencia de maternidad o paternidad", "LM"),
    ("licencia_luto", "Licencia por luto", "LL"),
    ("calamidad_domestica", "Calamidad doméstica", "CD"),
    ("dia_compensatorio", "Día compensatorio", "DC"),
    ("capacitacion_comision", "Capacitación o comisión fuera de obra", "CA"),
    ("suspension", "Suspensión", "SU"),
    ("otro", "Otro (¿cuál?)", "OT"),
)

TIPOS_NOVEDAD_KEYS = {t[0] for t in TIPOS_NOVEDAD}
CODIGO_POR_TIPO = {t[0]: t[2] for t in TIPOS_NOVEDAD}
ETIQUETA_POR_TIPO = {t[0]: t[1] for t in TIPOS_NOVEDAD}
TIPO_POR_CODIGO = {t[2]: t[0] for t in TIPOS_NOVEDAD}

MSG_DUPLICADO = (
    "Este colaborador ya está reportado como trabajando ese día. "
    "Quite la asistencia o la novedad para continuar."
)
MSG_DUPLICADO_ASISTENCIA = (
    "Este colaborador ya tiene una novedad ese día. "
    "Quite la novedad o no lo registre como presente."
)
MSG_OTRO_OBLIGATORIO = 'Indique el motivo en «Otro (¿cuál?)».'


def _norm_nombre(s: Any) -> str:
    raw = str(s or "").strip().lower()
    raw = unicodedata.normalize("NFKD", raw)
    raw = "".join(c for c in raw if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", raw).strip()


def _norm_doc(s: Any) -> str:
    return re.sub(r"\D+", "", str(s or ""))


def _capitalizar(s: Any) -> str:
    text = str(s or "").strip()
    if not text:
        return ""
    return " ".join(
        w[:1].upper() + w[1:].lower() if w else ""
        for w in text.split()
    )


def clave_persona_novedad(row: Optional[dict]) -> str:
    """Clave estable para detectar duplicados asistencia ↔ novedad."""
    if not isinstance(row, dict):
        return ""
    try:
        tid = int(row["rrhh_trabajador_id"]) if row.get("rrhh_trabajador_id") not in (None, "") else None
    except (TypeError, ValueError):
        tid = None
    if tid is not None:
        return f"rrhh:{tid}"
    doc = _norm_doc(row.get("documento_numero"))
    if doc:
        return f"doc:{doc}"
    nom = _norm_nombre(row.get("nombre"))
    return f"nom:{nom}" if nom else ""


def codigo_novedad(tipo: Any) -> str:
    key = str(tipo or "").strip().lower()
    return CODIGO_POR_TIPO.get(key) or (key.upper()[:2] if key else "")


def etiqueta_novedad(tipo: Any) -> str:
    key = str(tipo or "").strip().lower()
    return ETIQUETA_POR_TIPO.get(key) or str(tipo or "").strip() or "—"


def leyenda_codigos_novedad() -> List[dict]:
    return [{"codigo": c, "tipo": k, "etiqueta": e} for k, e, c in TIPOS_NOVEDAD]


def normalizar_novedades_personal(raw) -> List[dict]:
    if not isinstance(raw, list):
        return []
    out: List[dict] = []
    seen = set()
    for item in raw:
        if not isinstance(item, dict):
            continue
        nombre = _capitalizar(item.get("nombre") or "")
        if not nombre:
            continue
        tipo = str(item.get("tipo") or item.get("tipo_novedad") or "").strip().lower()
        if tipo not in TIPOS_NOVEDAD_KEYS:
            continue
        observacion = str(
            item.get("observacion")
            or item.get("observaciones")
            or item.get("motivo")
            or "",
        ).strip()
        if tipo == "otro" and not observacion:
            raise ValueError(MSG_OTRO_OBLIGATORIO)
        try:
            rrhh_id = (
                int(item["rrhh_trabajador_id"])
                if item.get("rrhh_trabajador_id") not in (None, "")
                else None
            )
        except (TypeError, ValueError):
            rrhh_id = None
        try:
            sub_id = (
                int(item["subcontratista_id"])
                if item.get("subcontratista_id") not in (None, "")
                else None
            )
        except (TypeError, ValueError):
            sub_id = None
        doc_tipo = str(item.get("documento_tipo") or "CC").strip().upper() or "CC"
        doc_num = _norm_doc(item.get("documento_numero"))
        cargo = _capitalizar(item.get("cargo") or "")
        key = clave_persona_novedad({
            "rrhh_trabajador_id": rrhh_id,
            "documento_numero": doc_num,
            "nombre": nombre,
        })
        if not key or key in seen:
            continue
        seen.add(key)
        origen = str(item.get("origen") or ("rrhh" if rrhh_id is not None else "legado")).strip() or "legado"
        out.append({
            "rrhh_trabajador_id": rrhh_id,
            "nombre": nombre,
            "documento_tipo": doc_tipo,
            "documento_numero": doc_num,
            "cargo": cargo,
            "subcontratista_id": sub_id,
            "subcontratista_nombre": str(item.get("subcontratista_nombre") or "").strip(),
            "estado": str(item.get("estado") or "activo").strip().lower() or "activo",
            "tipo": tipo,
            "codigo": CODIGO_POR_TIPO[tipo],
            "observacion": observacion,
            "origen": origen,
        })
    return out


def validar_conflicto_asistencia_novedades(
    asistencia: Optional[Sequence[dict]],
    novedades: Optional[Sequence[dict]],
    *,
    desde_novedad: bool = True,
) -> None:
    """Impide que la misma persona figure como presente y con novedad el mismo día."""
    keys_asist = set()
    for a in asistencia or []:
        if not isinstance(a, dict):
            continue
        if not str(a.get("nombre") or "").strip():
            continue
        k = clave_persona_novedad(a)
        if k:
            keys_asist.add(k)
    for n in novedades or []:
        if not isinstance(n, dict):
            continue
        if not str(n.get("nombre") or "").strip():
            continue
        k = clave_persona_novedad(n)
        if k and k in keys_asist:
            raise ValueError(MSG_DUPLICADO if desde_novedad else MSG_DUPLICADO_ASISTENCIA)


def enrich_novedades_desde_rrhh(sb, contrato_id: int, novedades: List[dict]) -> List[dict]:
    """Snapshot cargo/empresa/estado desde RRHH (misma idea que asistencia)."""
    if not novedades:
        return []
    try:
        from rrhh_service import list_trabajadores
        todos = list_trabajadores(sb, int(contrato_id)) or []
    except Exception:
        return list(novedades or [])
    by_id: Dict[int, dict] = {}
    for t in todos:
        try:
            by_id[int(t["id"])] = t
        except (TypeError, ValueError, KeyError):
            continue
    out: List[dict] = []
    for row in novedades:
        r = dict(row)
        tid = r.get("rrhh_trabajador_id")
        try:
            tid_i = int(tid) if tid not in (None, "") else None
        except (TypeError, ValueError):
            tid_i = None
        t = by_id.get(tid_i) if tid_i is not None else None
        if t:
            nom = str(t.get("nombre") or "").strip()
            if not nom:
                nom = f"{t.get('nombres') or ''} {t.get('apellidos') or ''}".strip()
            if nom:
                r["nombre"] = _capitalizar(nom)
            r["documento_tipo"] = str(t.get("tipo_documento") or r.get("documento_tipo") or "CC").upper()
            r["documento_numero"] = _norm_doc(t.get("numero_documento") or r.get("documento_numero"))
            cargo = str(t.get("cargo_aspira") or t.get("cargo") or r.get("cargo") or "").strip()
            if cargo:
                r["cargo"] = _capitalizar(cargo)
            if t.get("empresa_subcontratista_id") is not None:
                try:
                    r["subcontratista_id"] = int(t["empresa_subcontratista_id"])
                except (TypeError, ValueError):
                    pass
            emp = str(t.get("empresa_nombre") or "").strip()
            if emp:
                r["subcontratista_nombre"] = emp
            est = str(t.get("estado") or "").strip().lower()
            if est:
                r["estado"] = est
            r["origen"] = "rrhh"
        out.append(r)
    return out
