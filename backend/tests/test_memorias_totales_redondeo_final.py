"""Totales memoria/acta: suma directa de valores guardados (filas visibles)."""
from __future__ import annotations

from sicoe_cantidad_redondeo import (
    cantidad_total_como_excel,
    totalizar_cantidad_registros,
)
from sicoe_valor_canonico import valor_cant_vu


def _reg(num, tramo, L, A, E=1, C=None, cant_tot=None, **extra):
    r = {
        "id": num,
        "numero_registro": num,
        "item_numero": "5.",
        "item_descripcion": "ROCERÍA (INV801.1-07)",
        "unidad": "HA",
        "capitulo": "1. PRELIMINARES",
        "tramo": str(tramo),
        "longitud": L,
        "ancho": A,
        "espesor": E,
        "cantidad": C,
        "cantidad_total": cant_tot if cant_tot is not None else cantidad_total_como_excel(
            {"longitud": L, "ancho": A, "espesor": E, "cantidad": C, "unidad": "HA"}
        ),
        "abs_inicio": num,
        "abs_final": num + 1,
        "observacion": "",
    }
    r.update(extra)
    return r


def test_totalizar_suma_filas_visibles():
    """Suma de CANT TOT de fila = subtotal (sin redondeo intermedio del acumulado)."""
    regs = [
        _reg(1, "A", 0.335, 1, 1, None),
        _reg(2, "A", 0.335, 1, 1, None),
        _reg(3, "B", 0.335, 1, 1, None),
        _reg(4, "B", 0.335, 1, 1, None),
        _reg(5, "B", 0.1511, 1, 1, None),
    ]
    # Cada fila HA redondea cantidad a 3 dp: 0.335 / 0.151
    assert regs[0]["cantidad_total"] == 0.335
    assert regs[4]["cantidad_total"] == 0.151
    tot = totalizar_cantidad_registros(regs)
    assert tot == 0.335 * 4 + 0.151
    assert abs(tot - 1.491) < 1e-9


def test_subtotal_tramo_igual_suma_filas():
    regs_a = [_reg(1, "A", 0.745, 1, 1, None)]
    regs_b = [_reg(2, "B", 0.7461, 1, 1, None)]
    t_a = totalizar_cantidad_registros(regs_a)
    t_b = totalizar_cantidad_registros(regs_b)
    assert t_a == regs_a[0]["cantidad_total"]
    assert t_b == regs_b[0]["cantidad_total"]
    assert totalizar_cantidad_registros(regs_a + regs_b) == t_a + t_b


def test_valor_roceria_acta():
    """Valor canónico: ROUND0(ROUND(cant,2)×VU). 1,491 → 1,49 × 942.073."""
    assert valor_cant_vu(1.491, 942073) == 1403689


def test_acta_y_memoria_mismo_total_por_clave():
    from informe_mes_items import sumar_cantidad_por_clave

    regs = [
        _reg(1, "A", 0.335, 1, 1, None),
        _reg(2, "A", 0.335, 1, 1, None),
        _reg(3, "B", 0.335, 1, 1, None),
        _reg(4, "B", 0.335, 1, 1, None),
        _reg(5, "B", 0.1511, 1, 1, None),
    ]
    mem_tot = totalizar_cantidad_registros(regs)
    presente = sumar_cantidad_por_clave(regs)
    clave = ("1. PRELIMINARES", "5.")
    assert clave in presente
    # Memoria y acta leen la misma suma de valores guardados.
    assert abs(presente[clave] - mem_tot) < 1e-9
    assert abs(mem_tot - 1.491) < 1e-9
