"""
Redondeo de cantidad_total (SICOE Obra) — regla única alineada a Excel ROUND.

- ROUND de Excel: la mitad se aleja de cero (no el banker's rounding de Python).
- Si el resultado (tras ROUND a 2 dp) es entero → valor entero (p. ej. 24).
- Si no → 2 decimales.
- Si |p|<0,01 y ROUND(p,2)=0 → más decimales (3…6) hasta no quedar en cero.

Aplica al resultado. Datos de entrada (p. ej. peso varilla a 3 dp) conservan
sus propios decimales. costo_directo no se trata aquí (round 0 en el llamador).

Filas (CANT TOT visible): ``cantidad_total_como_excel`` /
``excel_formula_cantidad_total`` (redondeo por fila).

Totales (tramo / ítem / acta): ``totalizar_cantidad_registros`` /
``excel_formula_total_cantidad_filas`` — suman el producto exacto y aplican
ROUND a 2 dp **una sola vez** al final (no suman CANT TOT ya redondeadas).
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


def excel_round(valor: Any, ndigits: int = 0) -> float:
    """
    Equivalente a ROUND de Excel: mitad se aleja de cero.

    Python ``round`` usa banker's rounding (0.345 → 0.34); Excel ROUND → 0.35.
    """
    try:
        x = float(valor)
    except (TypeError, ValueError):
        return 0.0
    if x != x or x in (float("inf"), float("-inf")):
        return 0.0
    n = int(ndigits)
    quant = Decimal(1).scaleb(-n) if n >= 0 else Decimal(10) ** (-n)
    # str(x) evita artefactos binarios tipicos al construir Decimal desde float.
    return float(Decimal(str(x)).quantize(quant, rounding=ROUND_HALF_UP))


def redondear_dimension(valor: Any) -> Optional[float]:
    """Redondea longitud/ancho/espesor/cantidad a 3 decimales (None si vacío)."""
    if _is_empty(valor):
        return None
    try:
        return float(excel_round(float(valor), 3))
    except (TypeError, ValueError):
        return None


def redondear_cantidad_total_dinamico(valor_exacto: Any) -> float:
    """Aplica la regla única (Excel ROUND) a un producto ya calculado."""
    try:
        exact = float(valor_exacto)
    except (TypeError, ValueError):
        return 0.0
    if exact != exact:  # NaN
        return 0.0
    if exact == 0.0:
        return 0.0

    abs_e = abs(exact)
    r2 = excel_round(exact, 2)

    if abs_e < 0.01:
        if r2 != 0.0:
            return float(r2)
        for d in range(3, 13):
            rd = excel_round(exact, d)
            if rd != 0.0:
                return float(rd)
        return float(exact)

    if float(r2).is_integer():
        return float(int(r2))
    return float(r2)


def calcular_cantidad_con_redondeo(
    longitud: Any = None,
    ancho: Any = None,
    espesor: Any = None,
    cantidad: Any = None,
) -> float:
    """
    Producto longitud × ancho × espesor [× cantidad] con redondeo Excel.
    Factores vacíos cuentan como 1. Si todos vacíos → 0.
    """
    if (
        _is_empty(longitud)
        and _is_empty(ancho)
        and _is_empty(espesor)
        and _is_empty(cantidad)
    ):
        return 0.0
    lv = _to_factor(longitud)
    av = _to_factor(ancho)
    ev = _to_factor(espesor)
    cv = _to_factor(cantidad)
    if any(x != x for x in (lv, av, ev, cv)):  # NaN
        return 0.0
    return redondear_cantidad_total_dinamico(lv * av * ev * cv)


def calcular_cantidad_varilla_con_redondeo(
    longitud: Any = None,
    peso_kg_m: Any = None,
    cantidad: Any = None,
) -> float:
    """Producto L × peso × cant (varilla) — misma regla que la fórmula Excel."""
    if _is_empty(longitud) and _is_empty(peso_kg_m) and _is_empty(cantidad):
        return 0.0
    lv = _to_factor(longitud)
    pv = _to_factor(peso_kg_m)
    cv = _to_factor(cantidad)
    if any(x != x for x in (lv, pv, cv)):
        return 0.0
    return redondear_cantidad_total_dinamico(lv * pv * cv)


def _es_varilla_registro(registro: dict, es_varilla: Optional[bool] = None) -> bool:
    if es_varilla is not None:
        return bool(es_varilla)
    try:
        from sicoe_varilla import sicoe_es_varilla_registro

        return bool(sicoe_es_varilla_registro(registro or {}))
    except Exception:
        return False


def registro_tiene_dims_producto(registro: dict, *, es_varilla: Optional[bool] = None) -> bool:
    """True si la fila tiene al menos un factor dimensional para armar el producto."""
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


def cantidad_producto_exacto(registro: dict, *, es_varilla: Optional[bool] = None) -> float:
    """
    Producto de dimensiones **sin** redondeo intermedio.

    Usar solo para totalizar (tramo / ítem / acta). Las filas visibles siguen
    mostrando ``cantidad_total_como_excel`` (redondeo por fila).
    """
    r = registro or {}
    if _es_varilla_registro(r, es_varilla):
        if (
            _is_empty(r.get("longitud"))
            and _is_empty(r.get("peso_kg_m"))
            and _is_empty(r.get("cantidad"))
        ):
            return 0.0
        lv = _to_factor(r.get("longitud"))
        pv = _to_factor(r.get("peso_kg_m"))
        cv = _to_factor(r.get("cantidad"))
        if any(x != x for x in (lv, pv, cv)):
            return 0.0
        return float(lv * pv * cv)
    if (
        _is_empty(r.get("longitud"))
        and _is_empty(r.get("ancho"))
        and _is_empty(r.get("espesor"))
        and _is_empty(r.get("cantidad"))
    ):
        return 0.0
    lv = _to_factor(r.get("longitud"))
    av = _to_factor(r.get("ancho"))
    ev = _to_factor(r.get("espesor"))
    cv = _to_factor(r.get("cantidad"))
    if any(x != x for x in (lv, av, ev, cv)):
        return 0.0
    return float(lv * av * ev * cv)


def cantidad_fila_para_total(registro: dict, *, es_varilla: Optional[bool] = None) -> float:
    """Cantidad exacta de una fila para sumar totales (dims si hay; si no, BD)."""
    r = registro or {}
    if registro_tiene_dims_producto(r, es_varilla=es_varilla):
        return cantidad_producto_exacto(r, es_varilla=es_varilla)
    try:
        v = r.get("cantidad_total")
        if v is None or v == "":
            v = r.get("cant_total")
        return float(v or 0)
    except (TypeError, ValueError):
        return 0.0


def totalizar_cantidad_registros(
    registros: Any,
    *,
    ndigits: int = 2,
) -> float:
    """
    Suma productos exactos de las filas y redondea **una sola vez** al final.

    No suma subtotales ya redondeados. Regla única memoria / acta / PDF / Excel.
    """
    total = 0.0
    for r in registros or []:
        if not isinstance(r, dict):
            continue
        total += cantidad_fila_para_total(r)
    return float(excel_round(total, ndigits))


def cantidad_total_como_excel(registro: dict, *, es_varilla: Optional[bool] = None) -> float:
    """
    Cantidad total de un registro de memoria = evaluación de la fórmula Excel
    sobre las mismas dimensiones que se escriben en las celdas (valores crudos).
    """
    r = registro or {}
    if _es_varilla_registro(r, es_varilla):
        return calcular_cantidad_varilla_con_redondeo(
            r.get("longitud"), r.get("peso_kg_m"), r.get("cantidad")
        )
    return calcular_cantidad_con_redondeo(
        r.get("longitud"), r.get("ancho"), r.get("espesor"), r.get("cantidad")
    )


def decimales_cantidad_total(valor: Any) -> int:
    """Decimales a mostrar para un cantidad_total ya redondeado (regla dinámica)."""
    try:
        n = float(valor)
    except (TypeError, ValueError):
        return 2
    if n != n:
        return 2
    if n == 0.0:
        return 0
    abs_n = abs(n)
    if abs_n < 0.01:
        # Decimales necesarios para representar el valor ya redondeado (p. ej. 0.005 → 3).
        for d in range(2, 13):
            if abs(excel_round(n, d) - n) < 1e-12:
                return d
        return 12
    r2 = excel_round(n, 2)
    if float(r2).is_integer():
        return 0
    return 2


def formatear_cantidad_total(
    valor: Any,
    *,
    empty: str = "—",
    siempre_2_decimales: bool = False,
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
    if siempre_2_decimales:
        abs_n = abs(n)
        if abs_n < 0.01 and n != 0.0:
            # Conservar dp de la regla <0.01 (p. ej. 0.005), mínimo 2.
            dec = max(2, decimales_cantidad_total(n))
            return f"{n:,.{dec}f}"
        return f"{n:,.2f}"
    dec = decimales_cantidad_total(n)
    return f"{n:,.{dec}f}"


def cantidad_total_cumple_regla(valor: Any) -> bool:
    """True si el valor ya coincide con redondear_cantidad_total_dinamico(valor)."""
    try:
        n = float(valor)
    except (TypeError, ValueError):
        return False
    if n != n:
        return False
    return float(n) == redondear_cantidad_total_dinamico(n)


def excel_formula_redondeo_producto(
    prod_expr: str,
    *,
    empty_predicate: Optional[str] = None,
    leading_eq: bool = True,
) -> str:
    """
    Fórmula Excel equivalente a ``redondear_cantidad_total_dinamico`` sobre un
    producto de dimensiones.

    Solo usa IF / ABS / ROUND (nombres OOXML en inglés). **Sin LET ni INT**,
    para que Excel 2016/2019 y builds localizados no muestren ``#¿NOMBRE?``.
    Definición única para memorias CC-MES-002 y CC-SUB-002.
    """
    p = f"({prod_expr})"
    small = (
        f"IF(ROUND({p},2)<>0,ROUND({p},2),"
        f"IF(ROUND({p},3)<>0,ROUND({p},3),"
        f"IF(ROUND({p},4)<>0,ROUND({p},4),"
        f"IF(ROUND({p},5)<>0,ROUND({p},5),ROUND({p},6)))))"
    )
    r2 = f"ROUND({p},2)"
    # Entero sin INT: ROUND(r2,0) cuando r2 ya es entero.
    normal = f"IF({r2}=ROUND({r2},0),ROUND({r2},0),{r2})"
    body = f"IF(ABS({p})<0.01,{small},{normal})"
    if empty_predicate:
        body = f"IF({empty_predicate},0,{body})"
    if leading_eq:
        return f"={body}"
    return body


def excel_expr_producto_exacto(row: int, *, es_varilla: bool = False) -> str:
    """Expresión Excel del producto exacto (sin ROUND) para fila ``row``."""
    d, e, f, g = f"D{row}", f"E{row}", f"F{row}", f"G{row}"
    if es_varilla:
        prod = f'IF({d}="",1,{d})*IF({f}="",1,{f})*IF({g}="",1,{g})'
        empty = f'AND({d}="",{f}="",{g}="")'
    else:
        prod = f'IF({d}="",1,{d})*IF({e}="",1,{e})*IF({f}="",1,{f})*IF({g}="",1,{g})'
        empty = f'AND({d}="",{e}="",{f}="",{g}="")'
    return f"IF({empty},0,{prod})"


def excel_formula_cantidad_total(row: int, *, es_varilla: bool = False) -> str:
    """CANT TOT fila ``row``: producto D–G (o L×peso×cant en varilla) + redondeo único."""
    d, e, f, g = f"D{row}", f"E{row}", f"F{row}", f"G{row}"
    if es_varilla:
        prod = f'IF({d}="",1,{d})*IF({f}="",1,{f})*IF({g}="",1,{g})'
        empty = f'AND({d}="",{f}="",{g}="")'
    else:
        prod = f'IF({d}="",1,{d})*IF({e}="",1,{e})*IF({f}="",1,{f})*IF({g}="",1,{g})'
        empty = f'AND({d}="",{e}="",{f}="",{g}="")'
    return excel_formula_redondeo_producto(prod, empty_predicate=empty, leading_eq=True)


def excel_formula_total_cantidad_filas(
    rows_meta: Any,
    *,
    ndigits: int = 2,
) -> Any:
    """
    Total Excel = ROUND(suma de productos exactos de las filas, ndigits).

    ``rows_meta``: iterable de ``row`` (int) o ``(row, es_varilla)``.
    No suma celdas H ya redondeadas (evita 1,52 vs 1,49).
    """
    exprs: list[str] = []
    for entry in rows_meta or []:
        if isinstance(entry, (tuple, list)) and len(entry) >= 1:
            row = int(entry[0])
            es_var = bool(entry[1]) if len(entry) > 1 else False
        else:
            row = int(entry)
            es_var = False
        exprs.append(excel_expr_producto_exacto(row, es_varilla=es_var))
    if not exprs:
        return 0
    if len(exprs) == 1:
        body = exprs[0]
    else:
        body = "+".join(f"({e})" for e in exprs)
    return f"=ROUND({body},{int(ndigits)})"
