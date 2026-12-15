"""
Formatos numéricos únicos CC-SUB / CC-MES (PDF y Excel).

- Dimensiones: 2 decimales (HA → 3). ROUND Excel.
- Cantidades memorias PDF: 2 dp (HA → 3).
- Valores: Round0 mostrado con 2 decimales (p. ej. $ 13,239,136.00).

Presentación alineada a sicoe_cantidad_redondeo.
"""
from __future__ import annotations

import math
from typing import Any, Optional

# ── Constantes Excel (number_format openpyxl) ────────────────────────────────
EXCEL_FMT_DIM = "0.00"
EXCEL_FMT_DIM_HA = "0.000"
EXCEL_FMT_CANT = "0.00"
EXCEL_FMT_CANT_HA = "0.000"
EXCEL_FMT_MONEY = '"$"#,##0.00'


def _to_float(n: Any) -> Optional[float]:
    if n is None or n == "":
        return None
    try:
        x = float(n)
    except (TypeError, ValueError):
        try:
            x = float(str(n).replace(",", "").replace(" ", "").strip())
        except Exception:
            return None
    if math.isnan(x) or math.isinf(x):
        return None
    return x


def fmt_dim_informe(n: Any, *, empty: str = "—", unidad: Any = None) -> str:
    """Dimensión PDF: 2 dp (HA → 3) con ROUND Excel (sin format float)."""
    from sicoe_cantidad_redondeo import decimales_dimension, format_excel_number

    if n is None or n == "":
        return empty
    # Validación numérica (incluye strings con coma).
    if _to_float(n) is None:
        return empty
    dp = decimales_dimension(unidad)
    return format_excel_number(n, dp, thousands=True, empty=empty)


def fmt_cant_informe(n: Any, *, empty: str = "—", unidad: Any = None) -> str:
    """Cantidad PDF memorias: 2 dp (HA → 3) — ROUND Excel, nunca float :,.Nf."""
    from sicoe_cantidad_redondeo import formatear_cantidad_total, unidad_es_ha

    if n is None or n == "":
        return empty
    if _to_float(n) is None:
        return empty
    if unidad_es_ha(unidad):
        return formatear_cantidad_total(n, empty=empty, unidad=unidad)
    return formatear_cantidad_total(
        n, empty=empty, siempre_2_decimales=True, unidad=unidad
    )


def fmt_money_informe(n: Any, *, empty: str = "—") -> str:
    """
    Valor PDF: Round0 Excel del importe, mostrado siempre con 2 decimales
    ($ 13,239,136.00) — idéntico al formato Excel ``$"#,##0.00``.
    """
    from sicoe_cantidad_redondeo import format_excel_number

    if n is None or n == "":
        return empty
    if _to_float(n) is None:
        return empty
    entero = format_excel_number(n, 0, thousands=True, empty=empty)
    if entero == empty:
        return empty
    return f"$ {entero}.00"
