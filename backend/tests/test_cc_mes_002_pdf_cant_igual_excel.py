"""CC-MES-002 PDF: CANT TOT = misma lógica Excel ROUND (no cantidad_total BD)."""
from __future__ import annotations

import sys
from types import ModuleType, SimpleNamespace

from sicoe_cantidad_redondeo import (
    cantidad_total_como_excel,
    excel_round,
    formatear_cantidad_total,
    redondear_cantidad_total_dinamico,
)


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


def test_excel_round_half_away_from_zero():
    """0.345 → 0.35 (Excel); Python round → 0.34 (banker)."""
    assert excel_round(0.345, 2) == 0.35
    assert round(0.345, 2) == 0.34
    assert excel_round(-0.125, 2) == -0.13
    assert redondear_cantidad_total_dinamico(0.345) == 0.35


def test_formatear_memoria_siempre_2_decimales():
    assert formatear_cantidad_total(84, siempre_2_decimales=True) == "84.00"
    assert formatear_cantidad_total(1.5, siempre_2_decimales=True) == "1.50"
    assert formatear_cantidad_total(0.005, siempre_2_decimales=True) == "0.005"


def test_casos_iccu_rpo1_pdf_igual_excel():
    """
    7 registros Acta RPO 1 donde PDF (BD) ≠ Excel.
    Con dims que producen el valor Excel vía ROUND, el PDF debe mostrar ese valor
    aunque cantidad_total persistido sea el incorrecto.
    """
    # (numero_registro, item, dims L/A/E/C, cant_bd_errada, cant_excel)
    # Producto elegido para que excel_round(prod,2) == cant_excel.
    casos = [
        # 12.92: 3.23 * 4 * 1
        (274, "1.1", (3.23, 4, 1, None), 12.88, 12.92),
        # 36.18
        (152, "1.1", (6.03, 6, 1, None), 36.16, 36.18),
        # 12.47
        (277, "3.4", (2.494, 5, 1, None), 12.43, 12.47),
        # 63.75
        (159, "3.7", (8.5, 7.5, 1, None), 63.83, 63.75),
        # -0.15
        (249, "3.7", (-0.5, 0.3, 1, None), -0.12, -0.15),
        # 0.35
        (358, "3.2", (0.7, 0.5, 1, None), 0.34, 0.35),
        # 0.005: ROUND(p,2)=0 y ROUND(p,3)=0.005 (p=0.0045)
        (2, "5", (0.09, 0.05, 1, None), 0.004, 0.005),
    ]
    for num, item, (L, A, E, C), bd, excel in casos:
        r = {
            "numero_registro": num,
            "item_numero": item,
            "longitud": L,
            "ancho": A,
            "espesor": E,
            "cantidad": C,
            "cantidad_total": bd,  # valor erróneo persistido
            "unidad": "m3",
            "capitulo": "1",
            "tramo": "1",
            "abs_inicio": 0,
            "abs_final": 10,
        }
        got = cantidad_total_como_excel(r)
        assert got == excel, (num, got, excel)
        assert got != bd


def test_html_memoria_usa_cant_excel_no_bd():
    inf = _import_informes_with_stubs()
    # BD dice 12.88; dims → 12.92 (Excel)
    regs = [
        {
            "numero_registro": 274,
            "item_numero": "1.1",
            "item_descripcion": "Item",
            "unidad": "m3",
            "capitulo": "1. PRELIMINARES",
            "longitud": 3.23,
            "ancho": 4,
            "espesor": 1,
            "cantidad": None,
            "cantidad_total": 12.88,
            "tramo": "1",
            "abs_inicio": 0,
            "abs_final": 10,
            "observacion": "",
        }
    ]
    item_info = inf._item_info_desde_registros(regs, "1.1")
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
    assert "12.92" in html
    assert "12.88" not in html
    # Enteros de total con 2 dp
    assert "12.92" in html
