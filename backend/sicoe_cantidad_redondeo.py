"""
Redondeo de cantidades y dimensiones (SICOE Obra) — regla única de plataforma.

Reglas (servidor = pantalla = PDF = Excel):
- Dimensiones (L/A/E/cant): 2 decimales. Unidad HA: 3 decimales (hectómetros).
- peso_kg_m (varilla): 3 decimales (tabla NTC; no se redondea aquí a 2).
- cantidad_total: producto de dimensiones **ya redondeadas**, redondeado una sola
  vez (2 dp; HA → 3 dp). ROUND Excel (mitad se aleja de cero).
- costo_directo: round(cant × VU, 0) en el llamador.
- Totales (tramo / ítem / capítulo / acta): suma directa de cantidad_total
  guardadas (o de la CANT TOT de fila), **sin** redondeo intermedio del total.
"""
from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Optional


def _is_empty(v: Any) -> bool:
    return v is None or v == ""


def _to_factor(v: Any) -> float:
    if _is_empty(v):
        return 1.0
    try:
        return float(v)
    except (TypeError, ValueError):
        return float("nan")


def unidad_es_ha(unidad: Any) -> bool:
    u = str(unidad or "").strip().upper().replace("Á", "A")
    return u in ("HA", "HAS", "HECTAREA", "HECTAREAS")


def decimales_dimension(unidad: Any = None) -> int:
    """HA (hectómetros) conserva 3 dp; resto 2 dp."""
    return 3 if unidad_es_ha(unidad) else 2


def decimales_cantidad_por_unidad(unidad: Any = None) -> int:
    """Cantidad total: HA → 3 dp; resto → 2 dp."""
    return 3 if unidad_es_ha(unidad) else 2


def excel_round(valor: Any, ndigits: int = 0) -> float:
    """Equivalente a ROUND de Excel: mitad se aleja de cero."""
    try:
        x = float(valor)
    except (TypeError, ValueError):
        return 0.0
    if x != x or x in (float("inf"), float("-inf")):
        return 0.0
    n = int(ndigits)
    quant = Decimal(1).scaleb(-n) if n >= 0 else Decimal(10) ** (-n)
    return float(Decimal(str(x)).quantize(quant, rounding=ROUND_HALF_UP))


def redondear_dimension(valor: Any, unidad: Any = None) -> Optional[float]:
    """Redondea longitud/ancho/espesor/cantidad según unidad (2 ó 3 dp)."""
    if _is_empty(valor):
        return None
    try:
        return float(excel_round(float(valor), decimales_dimension(unidad)))
    except (TypeError, ValueError):
        return None


def redondear_peso_kg_m(valor: Any) -> Optional[float]:
    """Peso varilla: siempre 3 decimales."""
    if _is_empty(valor):
        return None
    try:
        return float(excel_round(float(valor), 3))
    except (TypeError, ValueError):
        return None


def redondear_cantidad_total_dinamico(valor_exacto: Any, unidad: Any = None) -> float:
    """
    Redondeo de cantidad_total según unidad (2 dp; HA → 3 dp).

    Nombre histórico «dinamico» conservado por compatibilidad de imports.
    """
    try:
        exact = float(valor_exacto)
    except (TypeError, ValueError):
        return 0.0
    if exact != exact:  # NaN
        return 0.0
    if exact == 0.0:
        return 0.0
    return float(excel_round(exact, decimales_cantidad_por_unidad(unidad)))


def _factor_dim_redondeado(v: Any, unidad: Any = None) -> float:
    """Factor para producto: vacío → 1; si no, dimensión ya redondeada."""
    if _is_empty(v):
        return 1.0
    rd = redondear_dimension(v, unidad)
    if rd is None:
        return float("nan")
    return float(rd)


def calcular_cantidad_con_redondeo(
    longitud: Any = None,
    ancho: Any = None,
    espesor: Any = None,
    cantidad: Any = None,
    unidad: Any = None,
) -> float:
    """
    Producto de dimensiones ya redondeadas × redondeo final de cantidad.
    Factores vacíos = 1. Si todos vacíos → 0.
    """
    if (
        _is_empty(longitud)
        and _is_empty(ancho)
        and _is_empty(espesor)
        and _is_empty(cantidad)
    ):
        return 0.0
    lv = _factor_dim_redondeado(longitud, unidad)
    av = _factor_dim_redondeado(ancho, unidad)
    ev = _factor_dim_redondeado(espesor, unidad)
    cv = _factor_dim_redondeado(cantidad, unidad)
    if any(x != x for x in (lv, av, ev, cv)):
        return 0.0
    return redondear_cantidad_total_dinamico(lv * av * ev * cv, unidad)


def calcular_cantidad_varilla_con_redondeo(
    longitud: Any = None,
    peso_kg_m: Any = None,
    cantidad: Any = None,
    unidad: Any = None,
) -> float:
    """L y cant a 2 dp; peso a 3 dp; producto + redondeo de cantidad."""
    if _is_empty(longitud) and _is_empty(peso_kg_m) and _is_empty(cantidad):
        return 0.0
    lv = _factor_dim_redondeado(longitud, unidad)
    pv = redondear_peso_kg_m(peso_kg_m)
    if pv is None:
        pv = 1.0 if _is_empty(peso_kg_m) else float("nan")
    cv = _factor_dim_redondeado(cantidad, unidad)
    if any(x != x for x in (lv, float(pv), cv)):
        return 0.0
    return redondear_cantidad_total_dinamico(lv * float(pv) * cv, unidad)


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


def registro_tiene_dims_producto(registro: dict, *, es_varilla: Optional[bool] = None) -> bool:
    r = registro or {}
    if _es_varilla_registro(r, es_varilla):
        return not (
            _is_empty(r.get("longitud"))
            and _is_empty(r.get("peso_kg_m"))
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
    """Producto de dims ya redondeadas (sin redondeo final de cantidad)."""
    r = registro or {}
    unidad = _unidad_registro(r)
    if _es_varilla_registro(r, es_varilla):
        if (
            _is_empty(r.get("longitud"))
            and _is_empty(r.get("peso_kg_m"))
            and _is_empty(r.get("cantidad"))
        ):
            return 0.0
        lv = _factor_dim_redondeado(r.get("longitud"), unidad)
        pv = redondear_peso_kg_m(r.get("peso_kg_m"))
        if pv is None:
            pv = 1.0 if _is_empty(r.get("peso_kg_m")) else float("nan")
        cv = _factor_dim_redondeado(r.get("cantidad"), unidad)
        if any(x != x for x in (lv, float(pv), cv)):
            return 0.0
        return float(lv * float(pv) * cv)
    if (
        _is_empty(r.get("longitud"))
        and _is_empty(r.get("ancho"))
        and _is_empty(r.get("espesor"))
        and _is_empty(r.get("cantidad"))
    ):
        return 0.0
    lv = _factor_dim_redondeado(r.get("longitud"), unidad)
    av = _factor_dim_redondeado(r.get("ancho"), unidad)
    ev = _factor_dim_redondeado(r.get("espesor"), unidad)
    cv = _factor_dim_redondeado(r.get("cantidad"), unidad)
    if any(x != x for x in (lv, av, ev, cv)):
        return 0.0
    return float(lv * av * ev * cv)


# Alias histórico: ya no es «exacto sin redondear dims», sino dims redondeadas.
def cantidad_producto_exacto(registro: dict, *, es_varilla: Optional[bool] = None) -> float:
    return cantidad_producto_dims_redondeadas(registro, es_varilla=es_varilla)


def cantidad_fila_para_total(registro: dict, *, es_varilla: Optional[bool] = None) -> float:
    """
    Cantidad de una fila para sumar totales = valor guardado (cantidad_total),
    o CANT TOT calculada con la regla si no hay guardado.
    """
    r = registro or {}
    for key in ("cantidad_total", "cant_total"):
        v = r.get(key)
        if v is not None and v != "":
            try:
                return float(v)
            except (TypeError, ValueError):
                break
    return float(cantidad_total_como_excel(r, es_varilla=es_varilla))


def cantidad_para_informe_memoria(registro: dict, *, es_varilla: Optional[bool] = None) -> float:
    """
    CANT TOT para memoria PDF/Excel: si hay dims, producto de dims redondeadas
    (regla única); si no, valor guardado. Catálogo descuento tubería → negativo.

    Garantiza que lo impreso cierre con calculadora (4×1,9×1,7 → 12,92)
    aunque `cantidad_total` en BD aún esté desfasado.
    """
    r = registro or {}
    if registro_tiene_dims_producto(r, es_varilla=es_varilla):
        cant = float(cantidad_total_como_excel(r, es_varilla=es_varilla))
        if r.get("descuento_tuberia_catalogo_id"):
            try:
                cant = -abs(cant)
            except (TypeError, ValueError):
                pass
        return cant
    return float(cantidad_fila_para_total(r, es_varilla=es_varilla))


def totalizar_cantidad_informe_memoria(registros: Any) -> float:
    """Suma directa de CANT TOT de informe (producto dims / guardado)."""
    total = Decimal("0")
    for r in registros or []:
        if not isinstance(r, dict):
            continue
        total += Decimal(str(cantidad_para_informe_memoria(r)))
    return float(total)


def totalizar_cantidad_registros(
    registros: Any,
    *,
    ndigits: Optional[int] = None,
) -> float:
    """
    Suma directa de cantidades de fila (valores guardados / CANT TOT).

    Sin redondeo intermedio del acumulado. ``ndigits`` se ignora (compat).
    """
    del ndigits  # compat firma histórica
    total = Decimal("0")
    for r in registros or []:
        if not isinstance(r, dict):
            continue
        total += Decimal(str(cantidad_fila_para_total(r)))
    # Suma exacta decimal; sin redondeo de negocio del acumulado.
    return float(total)


def cantidad_total_como_excel(registro: dict, *, es_varilla: Optional[bool] = None) -> float:
    """CANT TOT de fila = producto de dims redondeadas + redondeo de cantidad."""
    r = registro or {}
    unidad = _unidad_registro(r)
    if _es_varilla_registro(r, es_varilla):
        return calcular_cantidad_varilla_con_redondeo(
            r.get("longitud"), r.get("peso_kg_m"), r.get("cantidad"), unidad
        )
    return calcular_cantidad_con_redondeo(
        r.get("longitud"), r.get("ancho"), r.get("espesor"), r.get("cantidad"), unidad
    )


def decimales_cantidad_total(valor: Any, unidad: Any = None) -> int:
    """Decimales a mostrar para un cantidad_total ya redondeado."""
    if unidad_es_ha(unidad):
        return 3
    try:
        n = float(valor)
    except (TypeError, ValueError):
        return 2
    if n != n:
        return 2
    if n == 0.0:
        return 0
    r2 = excel_round(n, 2)
    if float(r2).is_integer():
        return 0
    return 2


def formatear_cantidad_total(
    valor: Any,
    *,
    empty: str = "—",
    siempre_2_decimales: bool = False,
    unidad: Any = None,
) -> str:
    """Formato de visualización para PDF/Excel/HTML de informes."""
    if valor is None or valor == "":
        return empty
    try:
        n = float(valor)
    except (TypeError, ValueError):
        return str(valor)
    if n != n:
        return empty
    if unidad_es_ha(unidad):
        return f"{n:,.3f}"
    if siempre_2_decimales:
        return f"{n:,.2f}"
    dec = decimales_cantidad_total(n, unidad)
    return f"{n:,.{dec}f}"


def cantidad_total_cumple_regla(valor: Any, unidad: Any = None) -> bool:
    """True si el valor ya coincide con el redondeo de cantidad para la unidad."""
    try:
        n = float(valor)
    except (TypeError, ValueError):
        return False
    if n != n:
        return False
    return float(n) == redondear_cantidad_total_dinamico(n, unidad)


def dimension_cumple_regla(valor: Any, unidad: Any = None) -> bool:
    if _is_empty(valor):
        return True
    try:
        n = float(valor)
    except (TypeError, ValueError):
        return False
    if n != n:
        return False
    return float(n) == float(redondear_dimension(n, unidad))


def excel_formula_redondeo_producto(
    prod_expr: str,
    *,
    empty_predicate: Optional[str] = None,
    leading_eq: bool = True,
    ndigits: int = 2,
) -> str:
    """
    Fórmula Excel = ROUND(producto, ndigits).

    Las celdas de dimensión ya deben contener el valor redondeado (2/3 dp).
    """
    p = f"({prod_expr})"
    body = f"ROUND({p},{int(ndigits)})"
    if empty_predicate:
        body = f"IF({empty_predicate},0,{body})"
    if leading_eq:
        return f"={body}"
    return body


def excel_expr_producto_exacto(row: int, *, es_varilla: bool = False) -> str:
    """Expresión Excel del producto (dims ya redondeadas en celdas)."""
    d, e, f, g = f"D{row}", f"E{row}", f"F{row}", f"G{row}"
    if es_varilla:
        prod = f'IF({d}="",1,{d})*IF({f}="",1,{f})*IF({g}="",1,{g})'
        empty = f'AND({d}="",{f}="",{g}="")'
    else:
        prod = f'IF({d}="",1,{d})*IF({e}="",1,{e})*IF({f}="",1,{f})*IF({g}="",1,{g})'
        empty = f'AND({d}="",{e}="",{f}="",{g}="")'
    return f"IF({empty},0,{prod})"


def excel_formula_cantidad_total(
    row: int, *, es_varilla: bool = False, ndigits: int = 2
) -> str:
    """CANT TOT fila: ROUND(producto dims, ndigits). Preferir valor literal en exports."""
    d, e, f, g = f"D{row}", f"E{row}", f"F{row}", f"G{row}"
    if es_varilla:
        prod = f'IF({d}="",1,{d})*IF({f}="",1,{f})*IF({g}="",1,{g})'
        empty = f'AND({d}="",{f}="",{g}="")'
    else:
        prod = f'IF({d}="",1,{d})*IF({e}="",1,{e})*IF({f}="",1,{f})*IF({g}="",1,{g})'
        empty = f'AND({d}="",{e}="",{f}="",{g}="")'
    return excel_formula_redondeo_producto(
        prod, empty_predicate=empty, leading_eq=True, ndigits=ndigits
    )


def excel_formula_sum_celdas_cantidad(rows: Any) -> Any:
    """Subtotal Excel = SUM de celdas H con CANT TOT ya redondeada."""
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
    # Rango contiguo → SUM(Hini:Hfin); si no, suma explícita.
    lo, hi = min(row_nums), max(row_nums)
    if hi - lo + 1 == len(set(row_nums)):
        return f"=SUM(H{lo}:H{hi})"
    return "=" + "+".join(f"H{r}" for r in sorted(row_nums))


def excel_formula_total_cantidad_filas(
    rows_meta: Any,
    *,
    ndigits: int = 2,
) -> Any:
    """
    Total Excel = SUM de CANT TOT de fila (celdas H), no ROUND(suma productos).

    ``ndigits`` se ignora (compat).
    """
    del ndigits
    return excel_formula_sum_celdas_cantidad(rows_meta)
