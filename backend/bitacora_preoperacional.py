"""Preoperacional diario: normalización, calificación y validaciones."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from bitacora_preoperacional_config import (
    MAX_FOTOS_PREOPERACIONAL,
    PESOS_ESTADO,
    UMBRAL_PONDERADO_DEFAULT,
    flat_items,
    get_config,
)

ESTADOS_OK = frozenset(PESOS_ESTADO.keys())
MSG_MAX_FOTOS = (
    f"Ya se alcanzó el máximo de {MAX_FOTOS_PREOPERACIONAL} fotos en este preoperacional."
)


def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _norm_estado(raw: Any, *, modo: str = "estados") -> str:
    s = str(raw or "").strip().lower()
    aliases = {
        "b": "bueno", "good": "bueno", "ok": "bueno",
        "r": "regular",
        "m": "malo", "bad": "malo",
        "n/a": "na", "n.a.": "na", "no aplica": "na", "no_aplica": "na",
        "sí": "si", "yes": "si", "true": "si",
        "false": "no",
    }
    s = aliases.get(s, s)
    if modo == "si_no":
        if s in ("si", "bueno"):
            return "si"
        if s in ("no", "malo"):
            return "no"
        return ""
    if s in ("si",):
        return "bueno"
    if s in ("no",):
        return "malo"
    return s if s in ("bueno", "regular", "malo", "na") else ""


def _norm_foto(f: Any) -> Optional[dict]:
    if not isinstance(f, dict):
        return None
    data_uri = str(f.get("data_uri") or "").strip()
    blob = str(f.get("blob_path") or f.get("url") or "").strip()
    if not data_uri and not blob:
        return None
    return {
        "nombre": str(f.get("nombre") or "foto").strip() or "foto",
        "mime_type": str(f.get("mime_type") or "image/jpeg").strip() or "image/jpeg",
        "data_uri": data_uri or None,
        "blob_path": blob or None,
        "url": str(f.get("url") or "").strip() or None,
        "item_id": str(f.get("item_id") or "").strip() or None,
        "created_at": str(f.get("created_at") or "").strip() or None,
    }


def contar_fotos(respuestas: dict) -> int:
    n = 0
    for r in (respuestas or {}).values():
        if not isinstance(r, dict):
            continue
        fotos = r.get("fotos")
        if isinstance(fotos, list):
            n += len(fotos)
    return n


def calificar(
    respuestas: dict,
    *,
    secciones: Optional[List[dict]] = None,
    umbral_ponderado: float = UMBRAL_PONDERADO_DEFAULT,
    equipo_nombre: str = "",
    tipo: str = "",
) -> dict:
    """Calcula pct críticos, pct ponderado resto y resultado apto/rechazado."""
    if secciones is None:
        secciones = get_config(equipo_nombre=equipo_nombre, tipo=tipo)["secciones"]
    items = flat_items(secciones)
    crit_ok = 0
    crit_tot = 0
    crit_fallas: List[str] = []
    rest_sum = 0.0
    rest_tot = 0

    for it in items:
        iid = it["id"]
        row = respuestas.get(iid) if isinstance(respuestas, dict) else None
        estado = _norm_estado(
            (row or {}).get("estado") if isinstance(row, dict) else "",
            modo=str(it.get("modo") or "estados"),
        )
        peso = PESOS_ESTADO.get(estado)
        if peso is None:  # NA o vacío: no cuenta
            continue
        if it.get("critico"):
            crit_tot += 1
            if peso >= 1.0:
                crit_ok += 1
            else:
                crit_fallas.append(str(it.get("label") or iid))
        else:
            rest_tot += 1
            rest_sum += float(peso)

    pct_criticos = round(100.0 * crit_ok / crit_tot, 1) if crit_tot else 100.0
    pct_ponderado = round(100.0 * rest_sum / rest_tot, 1) if rest_tot else 100.0

    motivos: List[str] = []
    if crit_fallas:
        motivos.append(
            "Crítico(s) en Regular/Malo/No: " + "; ".join(crit_fallas[:5])
            + ("…" if len(crit_fallas) > 5 else "")
        )
    if rest_tot and pct_ponderado < float(umbral_ponderado):
        motivos.append(
            f"Ponderado del resto {pct_ponderado:.1f}% < umbral {float(umbral_ponderado):.0f}%"
        )

    # Sin ninguna respuesta aplicable → no hay resultado aún
    respondidos = 0
    for it in items:
        row = respuestas.get(it["id"]) if isinstance(respuestas, dict) else None
        if isinstance(row, dict) and _norm_estado(row.get("estado"), modo=str(it.get("modo") or "estados")):
            respondidos += 1

    if respondidos == 0:
        resultado = None
        motivo = ""
    elif motivos:
        resultado = "rechazado"
        motivo = " · ".join(motivos)
    else:
        resultado = "apto"
        motivo = ""

    completo = respondidos > 0 and all(
        _norm_estado(
            (respuestas.get(it["id"]) or {}).get("estado")
            if isinstance(respuestas.get(it["id"]), dict) else "",
            modo=str(it.get("modo") or "estados"),
        )
        for it in items
    )

    return {
        "pct_criticos": pct_criticos,
        "pct_ponderado": pct_ponderado,
        "resultado": resultado,
        "motivo_rechazo": motivo,
        "criticos_ok": crit_ok,
        "criticos_total": crit_tot,
        "resto_items": rest_tot,
        "respondidos": respondidos,
        "completo": completo,
    }


def validar_respuestas_para_guardar(
    respuestas: dict,
    *,
    secciones: List[dict],
    max_fotos: int = MAX_FOTOS_PREOPERACIONAL,
) -> Optional[str]:
    """Errores de negocio: obs/foto obligatorias en Regular/Malo; tope de fotos."""
    if contar_fotos(respuestas) > int(max_fotos):
        return MSG_MAX_FOTOS
    by_id = {it["id"]: it for it in flat_items(secciones)}
    for iid, row in (respuestas or {}).items():
        if not isinstance(row, dict):
            continue
        meta = by_id.get(iid) or {}
        estado = _norm_estado(row.get("estado"), modo=str(meta.get("modo") or "estados"))
        if estado in ("regular", "malo", "no"):
            obs = str(row.get("observacion") or "").strip()
            if not obs:
                return f"La observación es obligatoria cuando el ítem está en Regular/Malo ({meta.get('label') or iid})."
            fotos = row.get("fotos") if isinstance(row.get("fotos"), list) else []
            if not fotos:
                label = meta.get("label") or iid
                return f"Se requiere al menos una foto de soporte para «{label}»."
    return None


def normalizar_preoperacional(
    raw: Any,
    *,
    equipo_nombre: str = "",
    tipo: str = "",
    umbral_ponderado: Optional[float] = None,
    max_fotos: int = MAX_FOTOS_PREOPERACIONAL,
) -> dict:
    """Normaliza el jsonb `preoperacional` de un uso."""
    if not isinstance(raw, dict):
        raw = {}
    cfg = get_config(equipo_nombre=equipo_nombre, tipo=tipo)
    if umbral_ponderado is not None:
        try:
            cfg["umbral_ponderado"] = float(umbral_ponderado)
        except (TypeError, ValueError):
            pass
    secciones = cfg["secciones"]
    by_id = {it["id"]: it for it in flat_items(secciones)}

    respuestas: Dict[str, dict] = {}
    src = raw.get("respuestas") if isinstance(raw.get("respuestas"), dict) else {}
    for iid, row in src.items():
        if iid not in by_id or not isinstance(row, dict):
            continue
        modo = str(by_id[iid].get("modo") or "estados")
        estado = _norm_estado(row.get("estado"), modo=modo)
        fotos_in = row.get("fotos") if isinstance(row.get("fotos"), list) else []
        fotos: List[dict] = []
        for f in fotos_in:
            nf = _norm_foto(f)
            if nf:
                nf["item_id"] = iid
                fotos.append(nf)
        respuestas[iid] = {
            "estado": estado,
            "observacion": str(row.get("observacion") or "").strip(),
            "fotos": fotos,
        }

    # Recortar fotos globales al máximo (conservar orden por ítem)
    total = contar_fotos(respuestas)
    if total > max_fotos:
        keep = max_fotos
        for iid in list(respuestas.keys()):
            fotos = respuestas[iid]["fotos"]
            if keep <= 0:
                respuestas[iid]["fotos"] = []
                continue
            if len(fotos) > keep:
                respuestas[iid]["fotos"] = fotos[:keep]
                keep = 0
            else:
                keep -= len(fotos)

    cal = calificar(
        respuestas,
        secciones=secciones,
        umbral_ponderado=float(cfg["umbral_ponderado"]),
    )
    diligenciado = bool(cal.get("respondidos"))
    return {
        "version": 1,
        "diligenciado": diligenciado,
        "horometro": str(raw.get("horometro") or raw.get("kilometraje") or "").strip(),
        "respuestas": respuestas,
        "pct_criticos": cal["pct_criticos"],
        "pct_ponderado": cal["pct_ponderado"],
        "resultado": cal["resultado"],
        "motivo_rechazo": cal["motivo_rechazo"],
        "completo": bool(cal.get("completo")),
        "actualizado_at": str(raw.get("actualizado_at") or "").strip() or (
            _now_iso() if diligenciado else ""
        ),
    }


def estado_alerta_fila(preop: Any, *, legacy_adjuntos: Any = None) -> dict:
    """Indicador de fila PREOP: sin / apto / rechazado / parcial."""
    p = preop if isinstance(preop, dict) else {}
    resultado = str(p.get("resultado") or "").strip().lower()
    diligenciado = bool(p.get("diligenciado") or p.get("respondidos") or resultado)
    if not diligenciado and isinstance(p.get("respuestas"), dict) and p["respuestas"]:
        diligenciado = True
    if resultado == "apto":
        return {
            "estado": "apto",
            "label": "Apto",
            "tooltip": "Preoperacional apto",
            "diligenciado": True,
        }
    if resultado == "rechazado":
        return {
            "estado": "rechazado",
            "label": "Rechazado",
            "tooltip": "Equipo rechazado en el preoperacional",
            "diligenciado": True,
        }
    if diligenciado:
        return {
            "estado": "parcial",
            "label": "En curso",
            "tooltip": "Preoperacional incompleto",
            "diligenciado": True,
        }
    return {
        "estado": "sin",
        "label": "Sin preop.",
        "tooltip": "Sin preoperacional del día",
        "diligenciado": False,
        "tiene_adjuntos_legacy": bool(
            isinstance(legacy_adjuntos, list) and len(legacy_adjuntos) > 0
        ),
    }
