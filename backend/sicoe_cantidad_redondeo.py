"""
Redondeo de cantidades y dimensiones (SICOE Obra) — regla única de plataforma.

Delega en ``plataforma_redondeo`` (única fuente de verdad de la plataforma).
Conserva helpers de registro / memoria / Excel.
"""
from __future__ import annotations

from decimal import Decimal
from typing import Any, Optional

from plataforma_redondeo import (
    calcular_cantidad_con_redondeo,
    calcular_cantidad_varilla_con_redondeo,
    decimales_cantidad as decimales_cantidad_por_unidad,
    decimales_cantidad_total,
    decimales_dimension,
    excel_round,
    floor_area_2dec,
    floor_area_filtro_2dec,
    format_excel_number,
    formatear_cantidad_total,
    redondear_cantidad,
    redondear_cantidad_total_dinamico,
    redondear_costo_directo,
    redondear_dimension,
    redondear_peso_kg_m,
    to_decimal,
    unidad_es_ha,
)

__all__ = [
    "calcular_cantidad_con_redondeo",
    "calcular_cantidad_varilla_con_redondeo",
    "cantidad_fila_para_total",
    "cantidad_para_informe_memoria",
    "cantidad_producto_dims_redondeadas",
    "cantidad_producto_exacto",
    "cantidad_total_como_excel",
    "cantidad_total_cumple_regla",
    "decimales_cantidad_por_unidad",
    "decimales_cantidad_total",
    "decimales_dimension",
    "dimension_cumple_regla",
    "excel_expr_producto_exacto",
    "excel_formula_cantidad_total",
    "excel_formula_redondeo_producto",
    "excel_formula_sum_celdas_cantidad",
    "excel_formula_total_cantidad_filas",
    "excel_round",
    "floor_area_2dec",
    "floor_area_filtro_2dec",
    "format_excel_number",
    "formatear_cantidad_total",
    "redondear_cantidad",
    "redondear_cantidad_total_dinamico",
    "redondear_costo_directo",
    "redondear_dimension",
    "redondear_peso_kg_m",
    "registro_tiene_dims_producto",
    "to_decimal",
    "totalizar_cantidad_informe_memoria",
    "totalizar_cantidad_registros",
    "unidad_es_ha",
]


def _is_empty(v: Any) -> bool:
    return v is None or v == ""


def _factor_dim_redondeado(v: Any, unidad: Any = None) -> float:
    if _is_empty(v):
        return 1.0
    rd = redondear_dimension(v, unidad)
    if rd is None:
        return float("nan")
    return float(rd)


def _es_varilla_registro(registro: dict, es_varilla: Optional[bool] = None) -> bool:
    if es_varilla is not None:
        return bool(es_varilla)
    try:
        from sicoe_varilla import sicoe_es_varilla_registro

        return bool(sicoe_es_varilla_registro(registro or {}))
    except Exception:
        return False


def _unidad_registro(registro: dict) -> Any:
    r = registro or {}
    return r.get("unidad") or r.get("und") or r.get("unidad_item")


def _peso_factor_varilla_registro(r: dict) -> Any:
    """Ancho (kg/m) preferido; fallback peso_kg_m / catálogo Ø."""
    try:
        from sicoe_varilla import sicoe_peso_factor_varilla

        return sicoe_peso_factor_varilla(
            ancho=r.get("ancho"),
            peso_kg_m=r.get("peso_kg_m"),
            diametro_varilla=r.get("diametro_varilla"),
        )
    except Exception:
        if not _is_empty(r.get("ancho")):
            return r.get("ancho")
        return r.get("peso_kg_m")


def registro_tiene_dims_producto(registro: dict, *, es_varilla: Optional[bool] = None) -> bool:
    r = registro or {}
    if _es_varilla_registro(r, es_varilla):
        peso = _peso_factor_varilla_registro(r)
        return not (
            _is_empty(r.get("longitud"))
            and _is_empty(peso)
            and _is_empty(r.get("cantidad"))
        )
    return not (
        _is_empty(r.get("longitud"))
        and _is_empty(r.get("ancho"))
        and _is_empty(r.get("espesor"))
        and _is_empty(r.get("cantidad"))
    )


def cantidad_producto_dims_redondeadas(
    registro: dict, *, es_varilla: Optional[bool] = None
) -> float:
    """Producto Decimal de dims ya redondeadas (sin redondeo final de cantidad)."""
    r = registro or {}
    unidad = _unidad_registro(r)
    if _es_varilla_registro(r, es_varilla):
        peso = _peso_factor_varilla_registro(r)
        if (
            _is_empty(r.get("longitud"))
            and _is_empty(peso)
            and _is_empty(r.get("cantidad"))
        ):
            return 0.0
        lv = to_decimal(redondear_dimension(r.get("longitud"), unidad) if not _is_empty(r.get("longitud")) else 1)
        if _is_empty(peso):
            pv = Decimal("1")
        else:
            pv = to_decimal(redondear_peso_kg_m(peso))
        cv = to_decimal(redondear_dimension(r.get("cantidad"), unidad) if not _is_empty(r.get("cantidad")) else 1)
        if None in (lv, pv, cv):
            return 0.0
        return float(lv * pv * cv)
    if (
        _is_empty(r.get("longitud"))
        and _is_empty(r.get("ancho"))
        and _is_empty(r.get("espesor"))
        and _is_empty(r.get("cantidad"))
    ):
        return 0.0
    factors = []
    for key in ("longitud", "ancho", "espesor", "cantidad"):
        if _is_empty(r.get(key)):
            factors.append(Decimal("1"))
        else:
            rd = redondear_dimension(r.get(key), unidad)
            d = to_decimal(rd)
            if d is None:
                return 0.0
            factors.append(d)
    acc = Decimal("1")
    for f in factors:
        acc *= f
    return float(acc)


def cantidad_producto_exacto(registro: dict, *, es_varilla: Optional[bool] = None) -> float:
    return cantidad_producto_dims_redondeadas(registro, es_varilla=es_varilla)


def cantidad_fila_para_total(registro: dict, *, es_varilla: Optional[bool] = None) -> float:
    r = registro or {}
    for key in ("cantidad_total", "cant_total"):
        v = r.get(key)
        if v is not None and v != "":
            d = to_decimal(v)
            if d is not None:
                return float(d)
            break
    return float(cantidad_total_como_excel(r, es_varilla=es_varilla))


def cantidad_para_informe_memoria(registro: dict, *, es_varilla: Optional[bool] = None) -> float:
    """CANT TOT de memoria/PDF: misma cadena que Excel (ROUND producto dims).

    Con dimensiones: ``cantidad_total_como_excel`` (HALF_UP, igual a fórmula H).
    Sin dimensiones: cae a ``cantidad_total`` guardada.
    Descuento tubería: fuerza signo negativo (idempotente si ya viene negativo).
    """
    r = registro or {}
    if registro_tiene_dims_producto(r, es_varilla=es_varilla):
        cant = float(cantidad_total_como_excel(r, es_varilla=es_varilla))
    else:
        cant = float(cantidad_fila_para_total(r, es_varilla=es_varilla))
    if r.get("descuento_tuberia_catalogo_id"):
        try:
            cant = -abs(cant)
        except (TypeError, ValueError):
            pass
    return cant


def totalizar_cantidad_informe_memoria(registros: Any) -> float:
    total = Decimal("0")
    for r in registros or []:
        if not isinstance(r, dict):
            continue
        total += to_decimal(cantidad_para_informe_memoria(r), default=Decimal("0")) or Decimal("0")
    return float(total)


def totalizar_cantidad_registros(
    registros: Any,
    *,
    ndigits: Optional[int] = None,
) -> float:
    del ndigits
    total = Decimal("0")
    for r in registros or []:
        if not isinstance(r, dict):
            continue
        total += to_decimal(cantidad_fila_para_total(r), default=Decimal("0")) or Decimal("0")
    return float(total)


def cantidad_total_como_excel(registro: dict, *, es_varilla: Optional[bool] = None) -> float:
    r = registro or {}
    unidad = _unidad_registro(r)
    if _es_varilla_registro(r, es_varilla):
        peso = _peso_factor_varilla_registro(r)
        return calcular_cantidad_varilla_con_redondeo(
            r.get("longitud"), peso, r.get("cantidad"), unidad
        )
    return calcular_cantidad_con_redondeo(
        r.get("longitud"), r.get("ancho"), r.get("espesor"), r.get("cantidad"), unidad
    )


def cantidad_total_cumple_regla(valor: Any, unidad: Any = None) -> bool:
    d = to_decimal(valor, default=None)
    if d is None:
        return False
    return float(d) == redondear_cantidad(d, unidad)


def dimension_cumple_regla(valor: Any, unidad: Any = None) -> bool:
    if _is_empty(valor):
        return True
    d = to_decimal(valor, default=None)
    if d is None:
        return False
    rd = redondear_dimension(d, unidad)
    return rd is not None and float(d) == float(rd)


def excel_formula_redondeo_producto(
    prod_expr: str,
    *,
    empty_predicate: Optional[str] = None,
    leading_eq: bool = True,
    ndigits: int = 2,
) -> str:
    p = f"({prod_expr})"
    body = f"ROUND({p},{int(ndigits)})"
    if empty_predicate:
        body = f"IF({empty_predicate},0,{body})"
    if leading_eq:
        return f"={body}"
    return body


def excel_expr_producto_exacto(row: int, *, es_varilla: bool = False) -> str:
    d, e, f, g = f"D{row}", f"E{row}", f"F{row}", f"G{row}"
    if es_varilla:
        # Long × Ancho(kg/m) × Cant — Espesor (F) no entra.
        prod = f'IF({d}="",1,{d})*IF({e}="",1,{e})*IF({g}="",1,{g})'
        empty = f'AND({d}="",{e}="",{g}="")'
    else:
        prod = f'IF({d}="",1,{d})*IF({e}="",1,{e})*IF({f}="",1,{f})*IF({g}="",1,{g})'
        empty = f'AND({d}="",{e}="",{f}="",{g}="")'
    return f"IF({empty},0,{prod})"


def excel_formula_cantidad_total(
    row: int, *, es_varilla: bool = False, ndigits: int = 2
) -> str:
    d, e, f, g = f"D{row}", f"E{row}", f"F{row}", f"G{row}"
    if es_varilla:
        # Long × Ancho(kg/m) × Cant — mismo producto visible que SicoeObra/PDF.
        prod = f'IF({d}="",1,{d})*IF({e}="",1,{e})*IF({g}="",1,{g})'
        empty = f'AND({d}="",{e}="",{g}="")'
    else:
        prod = f'IF({d}="",1,{d})*IF({e}="",1,{e})*IF({f}="",1,{f})*IF({g}="",1,{g})'
        empty = f'AND({d}="",{e}="",{f}="",{g}="")'
    return excel_formula_redondeo_producto(
        prod, empty_predicate=empty, leading_eq=True, ndigits=ndigits
    )


def excel_formula_sum_celdas_cantidad(rows: Any) -> Any:
    row_nums: list[int] = []
    for entry in rows or []:
        if isinstance(entry, (tuple, list)) and len(entry) >= 1:
            row_nums.append(int(entry[0]))
        else:
            row_nums.append(int(entry))
    if not row_nums:
        return 0
    if len(row_nums) == 1:
        return f"=H{row_nums[0]}"
    lo, hi = min(row_nums), max(row_nums)
    if hi - lo + 1 == len(set(row_nums)):
        return f"=SUM(H{lo}:H{hi})"
    return "=" + "+".join(f"H{r}" for r in sorted(row_nums))


def excel_formula_total_cantidad_filas(
    rows_meta: Any,
    *,
    ndigits: int = 2,
) -> Any:
    del ndigits
    return excel_formula_sum_celdas_cantidad(rows_meta)
