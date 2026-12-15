"""Dry-run / plan: poner peso kg/m en Ancho de registros es_varilla sin cambiar cantidad_total."""
from __future__ import annotations

from typing import Any, Dict, List, Optional

from sicoe_cantidad_redondeo import redondear_peso_kg_m
from sicoe_varilla import (
    sicoe_calcular_cantidad_varilla,
    sicoe_peso_kg_m_por_diametro,
)


def _sf(v: Any) -> Optional[float]:
    if v is None or v == "":
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def peso_asignado_para_registro(row: dict) -> Optional[float]:
    """Peso a escribir en Ancho: catálogo Ø (3 dp) o peso_kg_m / Ancho existente."""
    diam = row.get("diametro_varilla")
    cat = sicoe_peso_kg_m_por_diametro(diam)
    if cat is not None:
        return float(redondear_peso_kg_m(cat))
    for key in ("ancho", "peso_kg_m"):
        v = _sf(row.get(key))
        if v is not None and abs(v) > 1e-12:
            return float(redondear_peso_kg_m(v))
    return None


def plan_fila_varilla_ancho(row: dict) -> dict:
    """Una fila del listado dry-run. cantidad_total no debe cambiar."""
    long_v = _sf(row.get("longitud"))
    cant_v = _sf(row.get("cantidad"))
    tot_actual = _sf(row.get("cantidad_total"))
    ancho_prev = row.get("ancho")
    peso = peso_asignado_para_registro(row)
    tot_nuevo = None
    ok_mismo_total = False
    if peso is not None and long_v is not None and cant_v is not None:
        tot_nuevo = float(
            sicoe_calcular_cantidad_varilla(long_v, peso, cant_v, row.get("unidad"))
        )
        if tot_actual is not None:
            ok_mismo_total = abs(tot_nuevo - tot_actual) < 1e-9
        else:
            ok_mismo_total = True
    necesita = False
    if peso is not None:
        prev = _sf(ancho_prev)
        necesita = prev is None or abs(prev - peso) > 1e-9
    return {
        "id": row.get("id"),
        "numero_registro": row.get("numero_registro"),
        "contrato_id": row.get("contrato_id"),
        "capitulo": row.get("capitulo"),
        "item_numero": row.get("item_numero"),
        "unidad": row.get("unidad"),
        "diametro_varilla": row.get("diametro_varilla"),
        "longitud": long_v,
        "cantidad": cant_v,
        "ancho_actual": ancho_prev,
        "peso_kg_m_bd": row.get("peso_kg_m"),
        "peso_asignado_ancho": peso,
        "cantidad_total_actual": tot_actual,
        "cantidad_total_resultante": tot_nuevo,
        "mismo_total": ok_mismo_total,
        "necesita_update": bool(necesita and ok_mismo_total),
        "bloqueado_cambia_total": bool(peso is not None and not ok_mismo_total),
    }


def plan_backfill_ancho_varilla(registros: List[dict]) -> Dict[str, Any]:
    filas = [plan_fila_varilla_ancho(r) for r in (registros or []) if isinstance(r, dict)]
    a_aplicar = [f for f in filas if f["necesita_update"]]
    bloqueados = [f for f in filas if f["bloqueado_cambia_total"]]
    return {
        "total_varilla": len(filas),
        "a_aplicar": len(a_aplicar),
        "bloqueados_cambian_total": len(bloqueados),
        "ya_ok": len(filas) - len(a_aplicar) - len(bloqueados),
        "filas": filas,
        "updates": [
            {
                "id": f["id"],
                "ancho": f["peso_asignado_ancho"],
                "peso_kg_m": f["peso_asignado_ancho"],
                "ancho_backup_varilla_kg": f["ancho_actual"],
            }
            for f in a_aplicar
            if f.get("id") is not None
        ],
    }
