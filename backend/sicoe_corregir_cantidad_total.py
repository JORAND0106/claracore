"""
Recálculo de cantidad_total y costo_directo según la regla única de plataforma.

Por defecto el plan omite sellados (`incluir_sellados=False`).
Solo actualiza cantidad_total y costo_directo derivados.

Antes de aplicar, el llamador debe persistir un respaldo JSON de las filas que cambian.
"""
from __future__ import annotations

import json
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from plataforma_redondeo import redondear_cantidad, redondear_costo_directo
from sicoe_varilla import sicoe_calcular_cantidad_registro

# Umbral de revisión manual: |Δ cantidad| > 0,5 no es solo redondeo.
UMBRAL_REVISABLE_CANTIDAD = 0.5


def _num(v: Any) -> Optional[float]:
    if v is None or v == "":
        return None
    try:
        n = float(v)
    except (TypeError, ValueError):
        return None
    if n != n:
        return None
    return n


def cantidad_esperada_registro(row: dict) -> Optional[float]:
    """Recalcula desde dims/varilla; si no hay dims, re-redondea cantidad_total."""
    has_dims = any(
        row.get(k) is not None and row.get(k) != ""
        for k in ("longitud", "ancho", "espesor", "cantidad", "peso_kg_m", "diametro_varilla")
    )
    unidad = row.get("unidad")
    if has_dims or row.get("es_varilla") is True:
        cant = float(
            sicoe_calcular_cantidad_registro(
                es_varilla=row.get("es_varilla"),
                longitud=row.get("longitud"),
                ancho=row.get("ancho"),
                espesor=row.get("espesor"),
                cantidad=row.get("cantidad"),
                peso_kg_m=row.get("peso_kg_m"),
                diametro_varilla=row.get("diametro_varilla"),
                unidad=unidad,
            )
        )
    else:
        cur = _num(row.get("cantidad_total"))
        if cur is None:
            return None
        cant = float(redondear_cantidad(cur, unidad))

    # Descuento tubería (catálogo): cantidad siempre negativa.
    if row.get("descuento_tuberia_catalogo_id"):
        try:
            cant = -abs(float(cant))
        except (TypeError, ValueError):
            pass
    return cant


def costo_esperado(cant: float, vlr_unitario: Any) -> Optional[float]:
    return redondear_costo_directo(cant, vlr_unitario)


def derivados_esperados(row: dict) -> Tuple[Optional[float], Optional[float]]:
    """(cantidad_total esperada, costo_directo esperado)."""
    cant = cantidad_esperada_registro(row)
    if cant is None:
        return None, None
    return cant, costo_esperado(cant, row.get("vlr_unitario"))


def registro_necesita_correccion(row: dict) -> bool:
    """True si cantidad_total o costo_directo no coinciden con la regla."""
    cant_exp, costo_exp = derivados_esperados(row)
    if cant_exp is None:
        return False
    cur = _num(row.get("cantidad_total"))
    if cur is None:
        return False
    if float(cur) != float(cant_exp):
        return True
    if costo_exp is None:
        return False
    cd = _num(row.get("costo_directo"))
    if cd is None:
        return True
    return abs(float(cd) - float(costo_exp)) > 0.01


def plan_correccion_registros(
    rows: List[dict],
    *,
    es_sellado: Optional[Callable[[dict], bool]] = None,
    incluir_sellados: bool = True,
) -> Dict[str, Any]:
    """
    Devuelve resumen + patches sin escribir en BD.

    Por defecto incluye sellados (solo campos derivados). Si ``incluir_sellados``
    es False, se omite el sellado como en la versión histórica.
    """
    corregidos: List[dict] = []
    omitidos_sellados = 0
    delta_cant = 0.0
    delta_costo = 0.0
    por_contrato: Dict[Any, dict] = defaultdict(
        lambda: {
            "corregidos": 0,
            "sellados_corregidos": 0,
            "delta_cantidad": 0.0,
            "delta_costo": 0.0,
            "revisables": 0,
        }
    )

    for row in rows or []:
        sellado = bool(es_sellado(row)) if es_sellado else bool(row.get("bloqueado"))
        if sellado and not incluir_sellados:
            omitidos_sellados += 1
            continue

        cur = _num(row.get("cantidad_total"))
        if cur is None:
            continue

        nueva = cantidad_esperada_registro(row)
        if nueva is None:
            continue

        vu = row.get("vlr_unitario")
        costo_old = _num(row.get("costo_directo"))
        costo_new = costo_esperado(nueva, vu)

        cant_igual = float(cur) == float(nueva)
        costo_igual = True
        if costo_new is not None:
            if costo_old is None:
                costo_igual = False
            else:
                costo_igual = abs(float(costo_old) - float(costo_new)) <= 0.01

        if cant_igual and costo_igual:
            continue

        delta_c = float(nueva) - float(cur)
        delta_cd = None
        if costo_new is not None and costo_old is not None:
            delta_cd = float(costo_new) - float(costo_old)
        elif costo_new is not None and costo_old is None:
            delta_cd = float(costo_new)

        patch = {
            "id": row.get("id"),
            "contrato_id": row.get("contrato_id"),
            "numero_registro": row.get("numero_registro"),
            "acta_rpo_id": row.get("acta_rpo_id"),
            "capitulo": row.get("capitulo"),
            "item_numero": row.get("item_numero"),
            "item_descripcion": row.get("item_descripcion"),
            "sellado": sellado,
            "unidad": row.get("unidad"),
            "longitud": row.get("longitud"),
            "ancho": row.get("ancho"),
            "espesor": row.get("espesor"),
            "cantidad": row.get("cantidad"),
            "peso_kg_m": row.get("peso_kg_m"),
            "vlr_unitario": vu,
            "cantidad_total_antes": cur,
            "cantidad_total_despues": nueva,
            "costo_directo_antes": costo_old,
            "costo_directo_despues": costo_new,
            "delta_cantidad": delta_c,
            "delta_costo": delta_cd,
            "diferencia_valor": delta_cd,
            "revisable": abs(delta_c) > UMBRAL_REVISABLE_CANTIDAD,
            # Snapshot mínimo para respaldo / restauración
            "backup": {
                "id": row.get("id"),
                "contrato_id": row.get("contrato_id"),
                "numero_registro": row.get("numero_registro"),
                "cantidad_total": cur,
                "costo_directo": costo_old,
                "bloqueado": row.get("bloqueado"),
                "unidad": row.get("unidad"),
                "longitud": row.get("longitud"),
                "ancho": row.get("ancho"),
                "espesor": row.get("espesor"),
                "cantidad": row.get("cantidad"),
                "peso_kg_m": row.get("peso_kg_m"),
                "vlr_unitario": vu,
                "es_varilla": row.get("es_varilla"),
                "descuento_tuberia_catalogo_id": row.get("descuento_tuberia_catalogo_id"),
                "capitulo": row.get("capitulo"),
                "item_numero": row.get("item_numero"),
                "acta_rpo_id": row.get("acta_rpo_id"),
            },
        }
        delta_cant += delta_c
        if delta_cd is not None:
            delta_costo += delta_cd
        corregidos.append(patch)

        cid = row.get("contrato_id")
        pc = por_contrato[cid]
        pc["corregidos"] += 1
        if sellado:
            pc["sellados_corregidos"] += 1
        pc["delta_cantidad"] += delta_c
        if delta_cd is not None:
            pc["delta_costo"] += delta_cd
        if patch["revisable"]:
            pc["revisables"] += 1

    revisables = [p for p in corregidos if p["revisable"]]
    por_contrato_out = []
    for cid, pc in sorted(por_contrato.items(), key=lambda x: (x[0] is None, x[0])):
        por_contrato_out.append(
            {
                "contrato_id": cid,
                "corregidos": pc["corregidos"],
                "sellados_corregidos": pc["sellados_corregidos"],
                "delta_cantidad_total": round(pc["delta_cantidad"], 6),
                "delta_costo_directo_total": round(pc["delta_costo"], 2),
                "revisables": pc["revisables"],
            }
        )

    plan_out = {
        "corregidos": len(corregidos),
        "sellados_corregidos": sum(1 for p in corregidos if p["sellado"]),
        "omitidos_sellados": omitidos_sellados,
        "delta_cantidad_total": round(delta_cant, 6),
        "delta_costo_directo_total": round(delta_costo, 2),
        "revisables_count": len(revisables),
        "umbral_revisable": UMBRAL_REVISABLE_CANTIDAD,
        "por_contrato": por_contrato_out,
        "revisables": [
            {
                "id": p["id"],
                "contrato_id": p["contrato_id"],
                "numero_registro": p["numero_registro"],
                "capitulo": p.get("capitulo"),
                "item_numero": p.get("item_numero"),
                "sellado": p["sellado"],
                "cantidad_total_antes": p["cantidad_total_antes"],
                "cantidad_total_despues": p["cantidad_total_despues"],
                "delta_cantidad": p["delta_cantidad"],
                "delta_costo": p["delta_costo"],
                "diferencia_valor": p.get("diferencia_valor"),
            }
            for p in revisables
        ],
        "detalle": corregidos,
    }
    return agregar_resumen_por_item(plan_out)


def escribir_respaldo_correccion(
    plan: dict,
    *,
    destino: Optional[Path] = None,
    meta: Optional[dict] = None,
) -> Path:
    """Escribe JSON de respaldo con los valores anteriores de las filas que cambian."""
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    path = destino or Path(f"/tmp/backup_sicoe_cant_total_fuente_unica_{stamp}.json")
    payload = {
        "created_at": stamp,
        "tipo": "sicoe_cantidad_total_fuente_unica",
        "meta": meta or {},
        "resumen": {
            "corregidos": plan.get("corregidos"),
            "sellados_corregidos": plan.get("sellados_corregidos"),
            "delta_cantidad_total": plan.get("delta_cantidad_total"),
            "delta_costo_directo_total": plan.get("delta_costo_directo_total"),
            "revisables_count": plan.get("revisables_count"),
            "por_contrato": plan.get("por_contrato"),
        },
        "registros": [p.get("backup") for p in (plan.get("detalle") or []) if p.get("backup")],
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return path


def payload_update_derivados(patch: dict, *, con_columna_respaldo: bool = True) -> dict:
    """Campos derivados + respaldo del valor anterior (si la columna existe en BD)."""
    upd: Dict[str, Any] = {"cantidad_total": patch["cantidad_total_despues"]}
    if patch.get("costo_directo_despues") is not None:
        upd["costo_directo"] = patch["costo_directo_despues"]
    if con_columna_respaldo:
        # Columnas de respaldo (migración): no pisan un respaldo ya escrito.
        if patch.get("cantidad_total_antes") is not None:
            upd["cantidad_total_backup_regla_excel"] = patch["cantidad_total_antes"]
        if patch.get("costo_directo_antes") is not None:
            upd["costo_directo_backup_regla_excel"] = patch["costo_directo_antes"]
    return upd


def agregar_resumen_por_item(plan: dict) -> dict:
    """Agrega ``por_item``: delta cantidad/valor agrupado por capítulo+ítem."""
    por: Dict[Tuple[str, str], dict] = {}
    for p in plan.get("detalle") or []:
        cap = str(p.get("capitulo") or "").strip() or "—"
        num = str(p.get("item_numero") or "").strip() or "—"
        key = (cap, num)
        slot = por.get(key)
        if slot is None:
            slot = {
                "capitulo": cap,
                "item_numero": num,
                "item_descripcion": p.get("item_descripcion"),
                "registros": 0,
                "cantidad_antes": 0.0,
                "cantidad_despues": 0.0,
                "delta_cantidad": 0.0,
                "valor_antes": 0.0,
                "valor_despues": 0.0,
                "diferencia_valor": 0.0,
            }
            por[key] = slot
        slot["registros"] += 1
        slot["cantidad_antes"] += float(p.get("cantidad_total_antes") or 0)
        slot["cantidad_despues"] += float(p.get("cantidad_total_despues") or 0)
        slot["delta_cantidad"] += float(p.get("delta_cantidad") or 0)
        va = p.get("costo_directo_antes")
        vd = p.get("costo_directo_despues")
        if va is not None:
            slot["valor_antes"] += float(va)
        if vd is not None:
            slot["valor_despues"] += float(vd)
        if p.get("delta_costo") is not None:
            slot["diferencia_valor"] += float(p["delta_costo"])
    items = sorted(por.values(), key=lambda x: (x["capitulo"], x["item_numero"]))
    for it in items:
        for k in (
            "cantidad_antes",
            "cantidad_despues",
            "delta_cantidad",
            "valor_antes",
            "valor_despues",
            "diferencia_valor",
        ):
            it[k] = round(float(it[k]), 6 if "cantidad" in k else 2)
    plan["por_item"] = items
    return plan
