"""Totales memoria/acta: sumar exacto y redondear solo al final (caso rocería)."""
from __future__ import annotations

import sys
from types import ModuleType, SimpleNamespace

from sicoe_cantidad_redondeo import (
    cantidad_producto_exacto,
    cantidad_total_como_excel,
    excel_round,
    totalizar_cantidad_registros,
)
from sicoe_valor_canonico import valor_cant_vu


def _reg(num, tramo, L, A, E=1, C=None, **extra):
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
        "cantidad_total": 0,  # BD irrelevante para el total agregado
        "abs_inicio": num,
        "abs_final": num + 1,
        "observacion": "",
    }
    r.update(extra)
    return r


def test_totalizar_suma_exacta_redondea_una_vez():
    """Exacto 1,4911 → total 1,49; sumar CANT TOT por fila da otra cifra."""
    # Productos: 0.335×4 + 0.1511 = 1.4911
    regs = [
        _reg(1, "A", 0.335, 1, 1, None),
        _reg(2, "A", 0.335, 1, 1, None),
        _reg(3, "B", 0.335, 1, 1, None),
        _reg(4, "B", 0.335, 1, 1, None),
        _reg(5, "B", 0.1511, 1, 1, None),
    ]
    exact = sum(cantidad_producto_exacto(r) for r in regs)
    assert abs(exact - 1.4911) < 1e-9
    assert totalizar_cantidad_registros(regs) == 1.49

    # Vieja regla (sumar filas ya redondeadas) ≠ total correcto
    sum_rounded_rows = sum(cantidad_total_como_excel(r) for r in regs)
    assert sum_rounded_rows == excel_round(0.34, 2) * 4 + excel_round(0.15, 2)
    assert sum_rounded_rows == 1.51
    assert sum_rounded_rows != 1.49


def test_item_total_no_es_suma_de_subtotales_tramo_redondeados():
    """Subtotales por tramo redondeados pueden sumar distinto al total del ítem."""
    regs = [
        _reg(1, "A", 0.745, 1, 1, None),
        _reg(2, "B", 0.7461, 1, 1, None),
    ]
    t_a = totalizar_cantidad_registros([regs[0]])
    t_b = totalizar_cantidad_registros([regs[1]])
    assert t_a == 0.75
    assert t_b == 0.75
    assert t_a + t_b == 1.50
    assert totalizar_cantidad_registros(regs) == 1.49


def test_valor_roceria_acta_rpo1():
    """1,49 × 942.073 = 1.403.689 (ROUND0)."""
    assert valor_cant_vu(1.49, 942073) == 1403689


def test_acta_y_memoria_mismo_total_por_clave():
    from informe_mes_items import construir_cuadro_mensual, sumar_cantidad_por_clave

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
    assert abs(presente[clave] - 1.4911) < 1e-9

    listado = [
        {
            "id": 1,
            "capitulo": "1. PRELIMINARES",
            "item_numero": "5.",
            "descripcion": "ROCERÍA (INV801.1-07)",
            "unidad": "HA",
            "precio_unitario": 942073,
            "especificacion_tecnica": "INV801.1-07",
            "estado_precio": "Aprobado",
        }
    ]
    cuadro = construir_cuadro_mensual(
        listado,
        cant_presente=presente,
        claves_con_registros_acta=presente.keys(),
    )
    items = { (it["capitulo"], it["item_numero"]): it for it in cuadro["items"] }
    it = items[clave]
    assert it["cant_presente"] == mem_tot == 1.49
    assert it["valor_presente"] == 1403689


def _import_informes_with_stubs():
    if "informes" in sys.modules:
        return sys.modules["informes"]
    stubs = {
        "main": SimpleNamespace(
            get_current_user=lambda: None,
            get_current_user_optional=lambda: None,
        ),
        "mail_smtp": SimpleNamespace(try_send_text_email=lambda *a, **k: None),
    }
    saved = {}
    for name, mod in stubs.items():
        saved[name] = sys.modules.get(name)
        fake = ModuleType(name)
        for k, v in vars(mod).items():
            if not k.startswith("_"):
                setattr(fake, k, v)
        sys.modules[name] = fake
    for extra in ("passlib", "passlib.context", "jose", "python_jose"):
        if extra not in sys.modules:
            sys.modules[extra] = ModuleType(extra)
    try:
        import informes as inf  # noqa: WPS433
    finally:
        for name, prev in saved.items():
            if prev is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = prev
    inf._memoria_prepare_media_uri = lambda url: ""  # type: ignore
    inf._memoria_prefetch_media_uris = lambda urls: {}  # type: ignore
    return inf


def test_html_memoria_muestra_total_1_49_no_suma_filas_redondeadas():
    inf = _import_informes_with_stubs()
    regs = [
        _reg(1, "A", 0.335, 1, 1, None),
        _reg(2, "A", 0.335, 1, 1, None),
        _reg(3, "B", 0.335, 1, 1, None),
        _reg(4, "B", 0.335, 1, 1, None),
        _reg(5, "B", 0.1511, 1, 1, None),
    ]
    item_info = inf._item_info_desde_registros(regs, "5.")
    html = inf._html_memoria_item_body(
        {"numero": "ICCU-CTO-1614-2025"},
        {"razon_social": "—"},
        {"consecutivo": 1},
        item_info,
        regs,
        "U",
        "C",
        conc_meta={
            "titulo": "MEMORIA",
            "codigo": "CC-MES-002",
            "banda": "mes_3filas",
            "cells": [
                ("CONTRATO", "ICCU"),
                ("OBJETO", "Obra"),
                ("ACTA RPO", "1"),
                ("PERÍODO", "a — b"),
            ],
        },
        emitir_firmas=False,
    )
    # Total ítem correcto
    assert "1.49" in html or "1,49" in html
    # Filas siguen con CANT TOT redondeada (0.34 / 0.15)
    assert "0.34" in html or "0,34" in html
