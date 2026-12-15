"""
Regla única de redondeo comercial de la plataforma ClaraCore.

Fuente de verdad para cantidades, costos, HA, varilla y (excepción) áreas A1/A2.

Reglas:
- Cantidades: 2 decimales, ROUND comercial (HALF_UP / mitad se aleja de cero).
  Enteros sin decimales en presentación.
- Unidad HA: 3 decimales comerciales.
- Resultado |x| < 0,01 que al redondear a 2 (o 3 HA) daría 0: se conservan
  los decimales necesarios (hasta 8) para no quedar en cero.
- Peso varilla (peso_kg_m): 3 decimales comerciales (dato de entrada).
- Áreas descuento tubería A1/A2: siempre floor a 2 decimales (única excepción).
- Costo directo: cant_total ya redondeada × VU listado, un solo redondeo
  comercial a 0 decimales.

Toda la aritmética usa Decimal a partir de representación textual (nunca
producto float intermedio: 1,9×0,25×3 → 1,425 → 1,43).
"""
from __future__ import annotations

from decimal import ROUND_FLOOR, ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any, Optional, Union

NumberLike = Union[int, float, str, Decimal, None]

_MAX_ANTI_CERO_DP = 8
_AREA_FILTRO_MIN = Decimal("0.01")


def _is_empty(v: Any) -> bool:
    return v is None or v == ""


def to_decimal(valor: Any, *, default: Optional[Decimal] = None) -> Optional[Decimal]:
    """Convierte a Decimal desde texto/número sin pasar por producto float."""
    if _is_empty(valor):
        return default
    if isinstance(valor, Decimal):
        return valor
    if isinstance(valor, bool):
        return Decimal(int(valor))
    if isinstance(valor, int):
        return Decimal(valor)
    try:
        if isinstance(valor, float):
            if valor != valor or valor in (float("inf"), float("-inf")):
                return default
            # str(float) conserva literales cortos (1.9 → '1.9'); evita binario crudo.
            return Decimal(str(valor))
        s = str(valor).strip().replace(" ", "").replace(",", ".")
        if not s or s.lower() in ("nan", "none", "null"):
            return default
        return Decimal(s)
    except (InvalidOperation, ValueError, TypeError):
        return default


def unidad_es_ha(unidad: Any) -> bool:
    u = str(unidad or "").strip().upper().replace("Á", "A")
    return u in ("HA", "HAS", "HECTAREA", "HECTAREAS")


def decimales_dimension(unidad: Any = None) -> int:
    return 3 if unidad_es_ha(unidad) else 2


def decimales_cantidad(unidad: Any = None) -> int:
    return 3 if unidad_es_ha(unidad) else 2


def excel_round(valor: Any, ndigits: int = 0) -> float:
    """ROUND comercial (mitad se aleja de cero), Decimal exacto."""
    d = to_decimal(valor, default=None)
    if d is None:
        return 0.0
    n = int(ndigits)
    if n >= 0:
        quant = Decimal(1).scaleb(-n)
    else:
        quant = Decimal(10) ** (-n)
    return float(d.quantize(quant, rounding=ROUND_HALF_UP))


def excel_round_decimal(valor: Any, ndigits: int = 0) -> Decimal:
    d = to_decimal(valor, default=Decimal("0"))
    assert d is not None
    n = int(ndigits)
    quant = Decimal(1).scaleb(-n) if n >= 0 else Decimal(10) ** (-n)
    return d.quantize(quant, rounding=ROUND_HALF_UP)


def redondear_comercial_anti_cero(valor: Any, ndigits: int) -> float:
    """
    Redondeo comercial a ``ndigits``. Si el resultado es 0 pero el exacto no,
    aumenta decimales (hasta 8) para no anular cantidades menores a 0,01.
    """
    d = to_decimal(valor, default=None)
    if d is None:
        return 0.0
    if d == 0:
        return 0.0
    base = int(ndigits)
    r = excel_round_decimal(d, base)
    if r != 0:
        return float(r)
    for extra in range(base + 1, _MAX_ANTI_CERO_DP + 1):
        r2 = excel_round_decimal(d, extra)
        if r2 != 0:
            return float(r2)
    return float(d)


def redondear_dimension(valor: Any, unidad: Any = None) -> Optional[float]:
    if _is_empty(valor):
        return None
    d = to_decimal(valor, default=None)
    if d is None:
        return None
    return float(excel_round_decimal(d, decimales_dimension(unidad)))


def redondear_peso_kg_m(valor: Any) -> Optional[float]:
    """Peso de varilla: entrada a 3 decimales comerciales."""
    if _is_empty(valor):
        return None
    d = to_decimal(valor, default=None)
    if d is None:
        return None
    return float(excel_round_decimal(d, 3))


def redondear_cantidad(valor_exacto: Any, unidad: Any = None) -> float:
    """Cantidad total: 2 dp (HA → 3) con anti-cero si |x|<0,01."""
    d = to_decimal(valor_exacto, default=None)
    if d is None:
        return 0.0
    if d == 0:
        return 0.0
    return redondear_comercial_anti_cero(d, decimales_cantidad(unidad))


# Alias histórico SICOE
def redondear_cantidad_total_dinamico(valor_exacto: Any, unidad: Any = None) -> float:
    return redondear_cantidad(valor_exacto, unidad)


def _factor_dim_decimal(v: Any, unidad: Any = None) -> Optional[Decimal]:
    if _is_empty(v):
        return Decimal("1")
    rd = redondear_dimension(v, unidad)
    if rd is None:
        return None
    return to_decimal(rd, default=None)


def producto_decimal(factores: list) -> Decimal:
    """Producto exacto de factores (Decimal / texto / número). Vacío → 1."""
    acc = Decimal("1")
    for f in factores:
        d = to_decimal(f, default=None)
        if d is None:
            return Decimal("NaN")
        acc *= d
    return acc


def calcular_cantidad_con_redondeo(
    longitud: Any = None,
    ancho: Any = None,
    espesor: Any = None,
    cantidad: Any = None,
    unidad: Any = None,
) -> float:
    """Producto Decimal de dims ya redondeadas + redondeo comercial de cantidad."""
    if (
        _is_empty(longitud)
        and _is_empty(ancho)
        and _is_empty(espesor)
        and _is_empty(cantidad)
    ):
        return 0.0
    lv = _factor_dim_decimal(longitud, unidad)
    av = _factor_dim_decimal(ancho, unidad)
    ev = _factor_dim_decimal(espesor, unidad)
    cv = _factor_dim_decimal(cantidad, unidad)
    if None in (lv, av, ev, cv):
        return 0.0
    prod = lv * av * ev * cv
    return redondear_cantidad(prod, unidad)


def calcular_cantidad_varilla_con_redondeo(
    longitud: Any = None,
    peso_kg_m: Any = None,
    cantidad: Any = None,
    unidad: Any = None,
) -> float:
    if _is_empty(longitud) and _is_empty(peso_kg_m) and _is_empty(cantidad):
        return 0.0
    lv = _factor_dim_decimal(longitud, unidad)
    if _is_empty(peso_kg_m):
        pv = Decimal("1")
    else:
        rp = redondear_peso_kg_m(peso_kg_m)
        pv = to_decimal(rp, default=None)
    cv = _factor_dim_decimal(cantidad, unidad)
    if None in (lv, pv, cv):
        return 0.0
    return redondear_cantidad(lv * pv * cv, unidad)


def redondear_costo_directo(cantidad_total: Any, vlr_unitario: Any) -> Optional[float]:
    """
    Un solo redondeo comercial a pesos enteros:
    ROUND0(cant_total_ya_redondeada × VU_listado).
    """
    cant = to_decimal(cantidad_total, default=None)
    vu = to_decimal(vlr_unitario, default=None)
    if cant is None or vu is None:
        return None
    return float(excel_round_decimal(cant * vu, 0))


def floor_area_2dec(valor: Any) -> float:
    """Excepción tubería A1/A2: siempre hacia abajo a 2 decimales."""
    d = to_decimal(valor, default=None)
    if d is None:
        return 0.0
    return float(d.quantize(Decimal("0.01"), rounding=ROUND_FLOOR))


def floor_area_filtro_2dec(valor: Any) -> float:
    floored = floor_area_2dec(valor)
    raw = to_decimal(valor, default=Decimal("0"))
    assert raw is not None
    if raw > 0 and floored <= 0:
        return float(_AREA_FILTRO_MIN)
    return floored


def decimales_cantidad_total(valor: Any, unidad: Any = None) -> int:
    if unidad_es_ha(unidad):
        return 3
    d = to_decimal(valor, default=None)
    if d is None:
        return 2
    if d == 0:
        return 0
    # Anti-cero: si el valor guardado tiene >2 dp y |x|<0.01, mostrar los necesarios.
    abs_d = abs(d)
    if abs_d < Decimal("0.01") and abs_d != 0:
        s = format(d.normalize(), "f")
        if "." in s:
            frac = s.split(".")[1].rstrip("0")
            return max(len(frac), 2) if frac else 0
        return 0
    r2 = excel_round_decimal(d, 2)
    if r2 == r2.to_integral_value():
        return 0
    return 2


def format_excel_number(
    valor: Any,
    ndigits: int,
    *,
    thousands: bool = True,
    empty: str = "—",
) -> str:
    """Formatea tras ROUND Excel; nunca usa ``float``/``format`` binario (HALF_EVEN)."""
    d = to_decimal(valor, default=None)
    if d is None:
        return empty
    n = int(ndigits)
    q = excel_round_decimal(d, n)
    # Cadena desde Decimal ya cuantizado (sin pasar por float).
    if n <= 0:
        plain = format(q.to_integral_value(rounding=ROUND_HALF_UP), "f")
        if plain.endswith(".0"):
            plain = plain[:-2]
    else:
        plain = format(q, f".{n}f")
    if not thousands:
        return plain
    neg = plain.startswith("-")
    body = plain[1:] if neg else plain
    if "." in body:
        intp, frac = body.split(".", 1)
    else:
        intp, frac = body, None
    try:
        intp_fmt = f"{int(intp):,}"
    except ValueError:
        intp_fmt = intp
    out = intp_fmt if frac is None else f"{intp_fmt}.{frac}"
    return f"-{out}" if neg else out


def formatear_cantidad_total(
    valor: Any,
    *,
    empty: str = "—",
    siempre_2_decimales: bool = False,
    unidad: Any = None,
) -> str:
    """Presentación de cantidad: ROUND Excel + formato Decimal (nunca float :,.Nf)."""
    if valor is None or valor == "":
        return empty
    d = to_decimal(valor, default=None)
    if d is None:
        return str(valor)
    if unidad_es_ha(unidad):
        return format_excel_number(d, 3, thousands=True, empty=empty)
    if siempre_2_decimales:
        return format_excel_number(d, 2, thousands=True, empty=empty)
    dec = decimales_cantidad_total(d, unidad)
    if dec <= 0:
        # Entero sin decimales (p. ej. 84 → "84").
        return format_excel_number(d, 0, thousands=True, empty=empty)
    return format_excel_number(d, dec, thousands=True, empty=empty)
