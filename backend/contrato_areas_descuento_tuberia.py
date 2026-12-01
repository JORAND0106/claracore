"""
Catálogo por contrato de áreas de descuento de tubería.

Regla de área (concepto):
  exacta = π × radio_exterior²           (tipo completo)
  exacta = π × radio_exterior² / 2       (tipo medio)
  área canónica = floor decimal a 2 dp
  excepción filtro: si floor dejaría 0 con exacta > 0 → 0,01 m²

Todos los consumidores (SicoeObra, planillas, memorias) leen ``area_redondeada``.
"""
from __future__ import annotations

import logging
import math
import re
from decimal import Decimal, ROUND_FLOOR
from typing import Any, Dict, List, Optional, Tuple

_log = logging.getLogger("uvicorn.error")

TIPO_COMPLETO = "completo"
TIPO_MEDIO = "medio"
TIPOS = (TIPO_COMPLETO, TIPO_MEDIO)
AREA_FILTRO_MIN_M2 = Decimal("0.01")
_SEP_OBS_USUARIO = "\n---\n"


def floor_area_2dec(valor: Any) -> float:
    """Floor decimal exacto a 2 decimales (0,4752 → 0,47)."""
    if valor is None or valor == "":
        return 0.0
    try:
        d = Decimal(str(valor))
    except Exception:
        try:
            d = Decimal(str(float(valor)))
        except Exception:
            return 0.0
    return float(d.quantize(Decimal("0.01"), rounding=ROUND_FLOOR))


def floor_area_filtro_2dec(valor: Any) -> float:
    floored = floor_area_2dec(valor)
    try:
        raw = float(valor)
    except (TypeError, ValueError):
        return floored
    if raw > 0.0 and floored <= 0.0:
        return float(AREA_FILTRO_MIN_M2)
    return floored


def calcular_area_descuento(
    radio_exterior_m: Any,
    tipo: str,
    *,
    es_filtro: bool = False,
) -> Dict[str, float]:
    """Calcula área exacta y redondeada según el concepto."""
    try:
        r = Decimal(str(radio_exterior_m))
    except Exception:
        raise ValueError("radio_exterior_m inválido")
    if r <= 0:
        raise ValueError("radio_exterior_m debe ser > 0")
    t = str(tipo or "").strip().lower()
    if t not in TIPOS:
        raise ValueError(f"tipo debe ser {TIPOS}")
    # π con Decimal a partir de str(math.pi) no es ideal; usamos Decimal(str(pi*r*r)).
    exact_f = math.pi * float(r) * float(r)
    if t == TIPO_MEDIO:
        exact_f = exact_f / 2.0
    exact = Decimal(str(exact_f))
    if es_filtro:
        red = floor_area_filtro_2dec(exact)
    else:
        red = floor_area_2dec(exact)
    return {
        "area_exacta": float(exact),
        "area_redondeada": float(red),
    }


def formatear_explicacion_area(
    *,
    diametro_label: str,
    radio_exterior_m: Any,
    tipo: str,
    area_exacta: Any,
    area_redondeada: Any,
    es_filtro: bool = False,
) -> str:
    """
    Texto institucional coherente con el valor aplicado.
    Ej.: Descuento medio tubo 36": π × 0,55² = 0,9503 / 2 = 0,4752 → 0,47 m²
    """
    label = str(diametro_label or "").strip() or "—"
    try:
        r = float(radio_exterior_m)
    except (TypeError, ValueError):
        r = 0.0
    pi_r2 = float(math.pi * r * r)
    t = str(tipo or "").strip().lower()
    r_txt = _fmt_num(r, 2)
    pi_txt = _fmt_num(pi_r2, 4)
    exact_txt = _fmt_num(area_exacta, 4)
    red_txt = _fmt_num(area_redondeada, 2)
    if es_filtro:
        return (
            f'Descuento tubo filtro {label}: π × {r_txt}² = {pi_txt} '
            f"→ {red_txt} m²"
        )
    if t == TIPO_MEDIO:
        return (
            f'Descuento medio tubo {label}: π × {r_txt}² = {pi_txt} / 2 = {exact_txt} '
            f"→ {red_txt} m²"
        )
    return (
        f'Descuento tubo completo {label}: π × {r_txt}² = {exact_txt} '
        f"→ {red_txt} m²"
    )


def _fmt_num(v: Any, nd: int) -> str:
    try:
        n = float(v)
    except (TypeError, ValueError):
        return "—"
    s = f"{n:.{nd}f}".replace(".", ",")
    return s


def componer_observacion(explicacion: str, nota_usuario: Optional[str] = None) -> str:
    exp = str(explicacion or "").strip()
    nota = str(nota_usuario or "").strip()
    if not nota:
        return exp
    if not exp:
        return nota
    return f"{exp}{_SEP_OBS_USUARIO}{nota}"


def separar_observacion(observacion: Any) -> Tuple[str, str]:
    """Devuelve (explicacion_auto, nota_usuario)."""
    raw = str(observacion or "")
    if _SEP_OBS_USUARIO in raw:
        a, b = raw.split(_SEP_OBS_USUARIO, 1)
        return a.strip(), b.strip()
    # Si el registro ya trae explicacion en columna dedicada, observacion = nota.
    return "", raw.strip()


def _norm_label(s: Any) -> str:
    t = str(s or "").strip()
    t = re.sub(r"\s+", " ", t)
    return t


def _row_public(row: dict) -> dict:
    return {
        "id": row.get("id"),
        "contrato_id": row.get("contrato_id"),
        "diametro_label": row.get("diametro_label"),
        "diametro_m": _f_or_none(row.get("diametro_m")),
        "radio_exterior_m": _f_or_none(row.get("radio_exterior_m")),
        "tipo": row.get("tipo"),
        "es_filtro": bool(row.get("es_filtro")),
        "area_exacta": _f_or_none(row.get("area_exacta")),
        "area_redondeada": _f_or_none(row.get("area_redondeada")),
        "activo": bool(row.get("activo", True)),
        "explicacion": formatear_explicacion_area(
            diametro_label=row.get("diametro_label") or "",
            radio_exterior_m=row.get("radio_exterior_m"),
            tipo=row.get("tipo") or TIPO_COMPLETO,
            area_exacta=row.get("area_exacta"),
            area_redondeada=row.get("area_redondeada"),
            es_filtro=bool(row.get("es_filtro")),
        ),
    }


def _f_or_none(v: Any) -> Optional[float]:
    if v is None or v == "":
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def listar_areas(sb, contrato_id: int, *, solo_activos: bool = True) -> List[dict]:
    q = (
        sb.table("contrato_areas_descuento_tuberia")
        .select("*")
        .eq("contrato_id", int(contrato_id))
        .order("diametro_label")
        .order("tipo")
    )
    if solo_activos:
        q = q.eq("activo", True)
    try:
        rows = q.execute().data or []
    except Exception as exc:
        _log.warning("listar areas descuento tuberia: %s", exc)
        return []
    return [_row_public(r) for r in rows if isinstance(r, dict)]


def obtener_area(sb, contrato_id: int, area_id: int) -> Optional[dict]:
    try:
        rows = (
            sb.table("contrato_areas_descuento_tuberia")
            .select("*")
            .eq("contrato_id", int(contrato_id))
            .eq("id", int(area_id))
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _log.warning("obtener area descuento: %s", exc)
        return None
    if not rows:
        return None
    return _row_public(rows[0])


def upsert_area(
    sb,
    contrato_id: int,
    payload: dict,
    *,
    user_id: Optional[int] = None,
) -> dict:
    """Crea o actualiza una fila; recalcula área siempre desde radio+tipo."""
    cid = int(contrato_id)
    label = _norm_label(payload.get("diametro_label"))
    if not label:
        raise ValueError("diametro_label es obligatorio")
    tipo = str(payload.get("tipo") or "").strip().lower()
    if tipo not in TIPOS:
        raise ValueError(f"tipo debe ser {TIPOS}")
    es_filtro = bool(payload.get("es_filtro"))
    radio = payload.get("radio_exterior_m")
    calc = calcular_area_descuento(radio, tipo, es_filtro=es_filtro)
    diam_m = payload.get("diametro_m")
    activo = payload.get("activo")
    if activo is None:
        activo = True
    row = {
        "contrato_id": cid,
        "diametro_label": label,
        "diametro_m": _f_or_none(diam_m),
        "radio_exterior_m": float(radio),
        "tipo": tipo,
        "es_filtro": es_filtro,
        "area_exacta": calc["area_exacta"],
        "area_redondeada": calc["area_redondeada"],
        "activo": bool(activo),
        "updated_by": user_id,
    }
    area_id = payload.get("id")
    if area_id:
        row.pop("contrato_id", None)
        sb.table("contrato_areas_descuento_tuberia").update(row).eq("id", int(area_id)).eq(
            "contrato_id", cid
        ).execute()
        out = obtener_area(sb, cid, int(area_id))
        if not out:
            raise RuntimeError("No se pudo releer el área actualizada")
        return out
    row["created_by"] = user_id
    ins = sb.table("contrato_areas_descuento_tuberia").insert(row).execute()
    data = (ins.data or [None])[0]
    if not data:
        # Releer por unique key
        rows = (
            sb.table("contrato_areas_descuento_tuberia")
            .select("*")
            .eq("contrato_id", cid)
            .eq("diametro_label", label)
            .eq("tipo", tipo)
            .eq("es_filtro", es_filtro)
            .limit(1)
            .execute()
            .data
            or []
        )
        if not rows:
            raise RuntimeError("Insert de área de descuento no devolvió fila")
        return _row_public(rows[0])
    return _row_public(data)


def buscar_por_radio(
    areas: List[dict],
    radio_exterior_m: Any,
    *,
    tipo: Optional[str] = None,
    es_filtro: Optional[bool] = None,
    tol: float = 0.0005,
) -> Optional[dict]:
    try:
        r = float(radio_exterior_m)
    except (TypeError, ValueError):
        return None
    best = None
    best_d = 1e9
    for a in areas or []:
        if tipo and str(a.get("tipo")) != str(tipo):
            continue
        if es_filtro is not None and bool(a.get("es_filtro")) != bool(es_filtro):
            continue
        if not a.get("activo", True):
            continue
        try:
            ar = float(a.get("radio_exterior_m"))
        except (TypeError, ValueError):
            continue
        d = abs(ar - r)
        if d <= tol and d < best_d:
            best = a
            best_d = d
    return best


def aplicar_catalogo_a_seccion(
    seccion: dict,
    areas: List[dict],
) -> dict:
    """
    Sobrescribe A1 / área tubo / A2 con el catálogo cuando hay match por radio.
    - medio → Area 1
    - completo → área de tubería; A2 = floor(tubo − A1) si aplica
    - filtro → área tubería (mín. 0,01)
    """
    out = dict(seccion or {})
    r = out.get("radio_externo_m")
    tipo_plan = str(out.get("tipo") or "").upper()
    if tipo_plan == "FILTRO":
        cat = buscar_por_radio(areas, r, tipo=TIPO_COMPLETO, es_filtro=True) or buscar_por_radio(
            areas, r, es_filtro=True
        )
        if cat and cat.get("area_redondeada") is not None:
            out["area_tuberia_m2"] = float(cat["area_redondeada"])
            out["area_2_m2"] = 0.0
            out["area_descuento_catalogo_id"] = cat.get("id")
            out["area_tubo_explicacion"] = cat.get("explicacion")
        return out

    cat_medio = buscar_por_radio(areas, r, tipo=TIPO_MEDIO, es_filtro=False)
    cat_comp = buscar_por_radio(areas, r, tipo=TIPO_COMPLETO, es_filtro=False)
    if cat_medio and cat_medio.get("area_redondeada") is not None:
        out["area_1_m2"] = float(cat_medio["area_redondeada"])
        out["area_1_catalogo_id"] = cat_medio.get("id")
        out["area_1_explicacion"] = cat_medio.get("explicacion")
    if cat_comp and cat_comp.get("area_redondeada") is not None:
        out["area_tuberia_m2"] = float(cat_comp["area_redondeada"])
        out["area_tubo_catalogo_id"] = cat_comp.get("id")
        out["area_tubo_explicacion"] = cat_comp.get("explicacion")
    # Recalcular A2 coherente si tenemos tubo canónico
    try:
        a_tub = float(out.get("area_tuberia_m2") or 0)
        a1 = float(out.get("area_1_m2") or 0)
        out["area_2_m2"] = floor_area_2dec(max(0.0, a_tub - a1))
    except (TypeError, ValueError):
        pass
    return out


def _registro_sellado(row: dict) -> bool:
    if bool(row.get("bloqueado")):
        return True
    for n in range(1, 7):
        est = str(row.get(f"nivel{n}_estado") or "").strip().lower()
        if est in ("aprobado", "aprobada"):
            return True
    return False


def contar_impacto_registros(sb, contrato_id: int, area_id: int) -> Dict[str, Any]:
    """Cuenta registros no sellados vinculados al área del catálogo."""
    cid = int(contrato_id)
    aid = int(area_id)
    try:
        rows = (
            sb.table("so_registros")
            .select(
                "id,bloqueado,nivel1_estado,nivel2_estado,nivel3_estado,"
                "nivel4_estado,nivel5_estado,nivel6_estado"
            )
            .eq("contrato_id", cid)
            .eq("descuento_tuberia_catalogo_id", aid)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        # Columna aún no migrada → sin impacto rastreable
        _log.warning("contar impacto descuento tuberia: %s", exc)
        return {"total_vinculados": 0, "no_sellados": 0, "sellados": 0, "ids_no_sellados": []}
    sellados = 0
    no_sellados: List[int] = []
    for r in rows:
        if not isinstance(r, dict):
            continue
        if _registro_sellado(r):
            sellados += 1
        else:
            try:
                no_sellados.append(int(r["id"]))
            except (TypeError, ValueError, KeyError):
                pass
    return {
        "total_vinculados": len(rows),
        "no_sellados": len(no_sellados),
        "sellados": sellados,
        "ids_no_sellados": no_sellados[:200],
    }


def aplicar_area_a_registros_no_sellados(
    sb,
    contrato_id: int,
    area: dict,
    *,
    ids: Optional[List[int]] = None,
) -> Dict[str, Any]:
    """Actualiza espesor, cantidad_total, explicación y observación en no sellados."""
    from sicoe_cantidad_redondeo import redondear_cantidad_total_dinamico

    cid = int(contrato_id)
    aid = int(area["id"])
    impacto = contar_impacto_registros(sb, cid, aid)
    target_ids = ids if ids is not None else impacto.get("ids_no_sellados") or []
    if not target_ids:
        return {"actualizados": 0, "omitidos_sellados": impacto.get("sellados", 0)}

    area_val = float(area["area_redondeada"])
    explicacion = formatear_explicacion_area(
        diametro_label=area.get("diametro_label") or "",
        radio_exterior_m=area.get("radio_exterior_m"),
        tipo=area.get("tipo") or TIPO_COMPLETO,
        area_exacta=area.get("area_exacta"),
        area_redondeada=area_val,
        es_filtro=bool(area.get("es_filtro")),
    )
    actualizados = 0
    for rid in target_ids:
        try:
            cur = (
                sb.table("so_registros")
                .select(
                    "id,longitud,ancho,espesor,cantidad,cantidad_total,observacion,"
                    "bloqueado,nivel1_estado,nivel2_estado,nivel3_estado,"
                    "nivel4_estado,nivel5_estado,nivel6_estado,descuento_tuberia_explicacion"
                )
                .eq("id", int(rid))
                .eq("contrato_id", cid)
                .limit(1)
                .execute()
                .data
                or []
            )
        except Exception:
            continue
        if not cur:
            continue
        row = cur[0]
        if _registro_sellado(row):
            continue
        _, nota = separar_observacion(row.get("observacion"))
        # Si había explicación en columna, la nota es toda la observacion vieja sin auto.
        if row.get("descuento_tuberia_explicacion"):
            nota = str(row.get("observacion") or "").strip()
            if nota.startswith(str(row.get("descuento_tuberia_explicacion"))):
                nota = nota[len(str(row.get("descuento_tuberia_explicacion"))) :].lstrip("\n- ").strip()
        long_v = row.get("longitud")
        try:
            L = float(long_v) if long_v not in (None, "") else 0.0
        except (TypeError, ValueError):
            L = 0.0
        # Cantidad con signo del registro original (descuento → negativo)
        prod = L * area_val
        prev_ct = row.get("cantidad_total")
        try:
            prev_f = float(prev_ct) if prev_ct not in (None, "") else -abs(prod)
        except (TypeError, ValueError):
            prev_f = -abs(prod)
        signed = -abs(prod) if prev_f < 0 else abs(prod)
        cant_tot = float(redondear_cantidad_total_dinamico(signed))
        patch = {
            "espesor": area_val,
            "ancho": None,
            "cantidad_total": cant_tot,
            "descuento_tuberia_catalogo_id": aid,
            "descuento_tuberia_explicacion": explicacion,
            "observacion": componer_observacion(explicacion, nota),
        }
        try:
            sb.table("so_registros").update(patch).eq("id", int(rid)).eq("contrato_id", cid).execute()
            actualizados += 1
        except Exception as exc:
            _log.warning("aplicar area id=%s: %s", rid, exc)
    return {
        "actualizados": actualizados,
        "omitidos_sellados": impacto.get("sellados", 0),
    }


def payload_registro_desde_catalogo(
    area: dict,
    *,
    longitud: Any,
    nota_usuario: Optional[str] = None,
    forzar_descuento: bool = True,
) -> Dict[str, Any]:
    """Dims + cantidad + explicación para un registro SicoeObra desde el catálogo."""
    from sicoe_cantidad_redondeo import redondear_cantidad_total_dinamico

    area_val = float(area["area_redondeada"])
    try:
        L = float(longitud) if longitud not in (None, "") else 0.0
    except (TypeError, ValueError):
        L = 0.0
    prod = L * area_val
    signed = -abs(prod) if forzar_descuento else abs(prod)
    cant_tot = float(redondear_cantidad_total_dinamico(signed))
    explicacion = formatear_explicacion_area(
        diametro_label=area.get("diametro_label") or "",
        radio_exterior_m=area.get("radio_exterior_m"),
        tipo=area.get("tipo") or TIPO_COMPLETO,
        area_exacta=area.get("area_exacta"),
        area_redondeada=area_val,
        es_filtro=bool(area.get("es_filtro")),
    )
    return {
        "espesor": area_val,
        "ancho": None,
        "cantidad_total": cant_tot,
        "descuento_tuberia_catalogo_id": area.get("id"),
        "descuento_tuberia_explicacion": explicacion,
        "observacion": componer_observacion(explicacion, nota_usuario),
        "area_redondeada": area_val,
        "explicacion": explicacion,
    }
