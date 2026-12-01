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
    """Dimensión PDF: 2 dp (HA → 3) con ROUND Excel."""
    from sicoe_cantidad_redondeo import (
        decimales_dimension,
        excel_round,
        unidad_es_ha,
    )

    x = _to_float(n)
    if x is None:
        return empty
    dp = decimales_dimension(unidad)
    return f"{excel_round(x, dp):,.{dp}f}"


def fmt_cant_informe(n: Any, *, empty: str = "—", unidad: Any = None) -> str:
    """Cantidad PDF memorias: 2 dp (HA → 3)."""
    from sicoe_cantidad_redondeo import formatear_cantidad_total, unidad_es_ha

    x = _to_float(n)
    if x is None:
        return empty
    if unidad_es_ha(unidad):
        return formatear_cantidad_total(x, empty=empty, unidad=unidad)
    return formatear_cantidad_total(x, empty=empty, siempre_2_decimales=True, unidad=unidad)


def fmt_money_informe(n: Any, *, empty: str = "—") -> str:
    """
    Valor PDF: Round0 del importe, mostrado siempre con 2 decimales
    ($ 13,239,136.00) — idéntico al formato Excel ``$"#,##0.00``.
    """
    x = _to_float(n)
    if x is None:
        return empty
    return f"$ {round(x, 0):,.2f}"
