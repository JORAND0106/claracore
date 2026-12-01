"""
Control de integridad de redondeo / cantidades / áreas de descuento.

Solo reporta; no corrige datos. Uso exclusivo Desarrollador.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import asdict, dataclass
from typing import Any, Dict, Iterable, List, Optional

from sicoe_cantidad_redondeo import (
    cantidad_total_como_excel,
    cantidad_total_cumple_regla,
    dimension_cumple_regla,
    redondear_cantidad_total_dinamico,
    redondear_peso_kg_m,
)
from sicoe_varilla import sicoe_es_varilla_registro


@dataclass
class HallazgoIntegridad:
    tipo: str
    registro_id: Any = None
    numero_registro: Any = None
    detalle: str = ""
    esperado: Any = None
    actual: Any = None
    extra: Optional[dict] = None

    def to_dict(self) -> dict:
        return asdict(self)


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


def auditar_registro_redondeo(row: dict) -> List[HallazgoIntegridad]:
    """Incumplimientos de un so_registro (dims, cant, costo)."""
    out: List[HallazgoIntegridad] = []
    if not isinstance(row, dict):
        return out
    rid = row.get("id")
    nro = row.get("numero_registro")
    unidad = row.get("unidad")
    es_var = sicoe_es_varilla_registro(row)

    for dk in ("longitud", "ancho", "espesor", "cantidad"):
        v = row.get(dk)
        if v is None or v == "":
            continue
        if not dimension_cumple_regla(v, unidad):
            out.append(
                HallazgoIntegridad(
                    tipo="dimension_decimales",
                    registro_id=rid,
                    numero_registro=nro,
                    detalle=f"{dk} tiene más decimales de los permitidos para unidad {unidad or '—'}",
                    actual=v,
                    esperado=None,
                    extra={"campo": dk, "unidad": unidad},
                )
            )

    if es_var and row.get("peso_kg_m") not in (None, ""):
        pw = _num(row.get("peso_kg_m"))
        exp = redondear_peso_kg_m(pw)
        if pw is not None and exp is not None and float(pw) != float(exp):
            out.append(
                HallazgoIntegridad(
                    tipo="peso_kg_m_decimales",
                    registro_id=rid,
                    numero_registro=nro,
                    detalle="peso_kg_m debe tener 3 decimales",
                    actual=pw,
                    esperado=exp,
                )
            )

    cant = _num(row.get("cantidad_total"))
    if cant is not None:
        if not cantidad_total_cumple_regla(cant, unidad):
            out.append(
                HallazgoIntegridad(
                    tipo="cantidad_decimales",
                    registro_id=rid,
                    numero_registro=nro,
                    detalle=f"cantidad_total incumple redondeo para unidad {unidad or '—'}",
                    actual=cant,
                    esperado=redondear_cantidad_total_dinamico(cant, unidad),
                )
            )
        esperado_prod = cantidad_total_como_excel(row)
        if abs(float(cant) - float(esperado_prod)) > 1e-9:
            # Solo si hay dims para armar producto
            has_dims = any(
                row.get(k) not in (None, "")
                for k in ("longitud", "ancho", "espesor", "cantidad", "peso_kg_m")
            )
            if has_dims or es_var:
                out.append(
                    HallazgoIntegridad(
                        tipo="cantidad_vs_producto",
                        registro_id=rid,
                        numero_registro=nro,
                        detalle="cantidad_total distinta al producto de dimensiones redondeadas",
                        actual=cant,
                        esperado=esperado_prod,
                    )
                )

        vu = _num(row.get("vlr_unitario"))
        cd = _num(row.get("costo_directo"))
        if vu is not None and vu > 0 and cd is not None:
            cd_exp = float(round(float(cant) * float(vu), 0))
            if abs(float(cd) - cd_exp) > 0.01:
                out.append(
                    HallazgoIntegridad(
                        tipo="costo_vs_cant_vu",
                        registro_id=rid,
                        numero_registro=nro,
                        detalle="costo_directo distinto a cantidad_total × vlr_unitario (pesos)",
                        actual=cd,
                        esperado=cd_exp,
                    )
                )
    return out


def auditar_areas_descuento_planillas(
    planillas: Iterable[dict],
) -> List[HallazgoIntegridad]:
    """
    Áreas de descuento: mismo diámetro+contrato debe tener un único valor floored.
    También valida que la explicación cite el mismo valor aplicado (si viene en texto).
    """
    from topografia_planilla_tuberia import _floor_area_2dec, _floor_area_tubo_filtro_2dec

    by_key: Dict[tuple, List[dict]] = defaultdict(list)
    out: List[HallazgoIntegridad] = []
    for p in planillas or []:
        if not isinstance(p, dict):
            continue
        st = p.get("seccion_tipica") or p.get("seccion") or {}
        if not isinstance(st, dict):
            continue
        diam = _num(st.get("diametro_m") or p.get("diametro_m"))
        if diam is None:
            continue
        cid = p.get("contrato_id")
        tipo = str(st.get("tipo") or p.get("tipo") or "").upper()
        diam_k = round(float(diam), 4)
        for campo, is_filtro in (
            ("area_1_m2", False),
            ("area_2_m2", False),
            ("area_tuberia_m2", tipo == "FILTRO"),
        ):
            raw = _num(st.get(campo))
            if raw is None:
                continue
            floored = (
                _floor_area_tubo_filtro_2dec(raw)
                if is_filtro
                else _floor_area_2dec(raw)
            )
            if floored is None:
                continue
            if abs(float(raw) - float(floored)) > 1e-9:
                out.append(
                    HallazgoIntegridad(
                        tipo="area_descuento_no_floor",
                        detalle=f"Planilla {p.get('id')}: {campo} no está floored a 2 dp",
                        actual=raw,
                        esperado=floored,
                        extra={"planilla_id": p.get("id"), "diametro_m": diam, "campo": campo},
                    )
                )
            by_key[(cid, diam_k, campo)].append(
                {"planilla_id": p.get("id"), "valor": float(floored), "raw": float(raw)}
            )

        # Explicación vs valor aplicado (si el texto incluye un número distinto)
        expl = str(p.get("explicacion_descuento") or st.get("explicacion") or "")
        a1 = _floor_area_2dec(_num(st.get("area_1_m2")))
        if expl and a1 is not None:
            # Busca menciones tipo 0,475 / 0.475 distintas de 0,47
            import re

            nums = re.findall(r"0[.,]\d{2,4}", expl.replace(" ", ""))
            for ns in nums:
                try:
                    nv = float(ns.replace(",", "."))
                except ValueError:
                    continue
                if abs(nv - float(a1)) > 0.001 and abs(nv - float(a1)) < 0.05:
                    out.append(
                        HallazgoIntegridad(
                            tipo="explicacion_vs_area",
                            detalle=(
                                f"Planilla {p.get('id')}: explicación cita {ns} "
                                f"pero área aplicada es {a1}"
                            ),
                            actual=ns,
                            esperado=a1,
                            extra={"planilla_id": p.get("id")},
                        )
                    )

    for (cid, diam_k, campo), vals in by_key.items():
        uniques = sorted({round(v["valor"], 2) for v in vals})
        if len(uniques) > 1:
            out.append(
                HallazgoIntegridad(
                    tipo="area_descuento_inconsistente",
                    detalle=(
                        f"Diámetro {diam_k} m / {campo}: {len(uniques)} valores distintos "
                        f"en el contrato ({uniques})"
                    ),
                    actual=uniques,
                    esperado=uniques[0],
                    extra={"contrato_id": cid, "diametro_m": diam_k, "campo": campo, "muestra": vals[:8]},
                )
            )
    return out


def construir_informe_integridad(
    *,
    contrato_id: int,
    registros: Iterable[dict],
    planillas: Optional[Iterable[dict]] = None,
) -> dict:
    regs = [r for r in (registros or []) if isinstance(r, dict)]
    hallazgos: List[HallazgoIntegridad] = []
    for r in regs:
        hallazgos.extend(auditar_registro_redondeo(r))
    if planillas is not None:
        hallazgos.extend(auditar_areas_descuento_planillas(planillas))

    por_tipo: Dict[str, int] = defaultdict(int)
    for h in hallazgos:
        por_tipo[h.tipo] += 1

    conforme = len(hallazgos) == 0
    return {
        "ok": True,
        "contrato_id": int(contrato_id),
        "conforme": conforme,
        "mensaje": (
            "Conformidad: no se detectaron incumplimientos de redondeo, "
            "cantidades, costos ni áreas de descuento."
            if conforme
            else f"Se detectaron {len(hallazgos)} incumplimiento(s)."
        ),
        "totales": {
            "registros_revisados": len(regs),
            "hallazgos": len(hallazgos),
            "por_tipo": dict(por_tipo),
        },
        "hallazgos": [h.to_dict() for h in hallazgos[:500]],
    }
