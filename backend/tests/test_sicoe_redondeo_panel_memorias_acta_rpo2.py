"""
Acta RPO 2 — paridad memorias ↔ panel / KPI / consolidada (regla comercial).

Caso foco: cantidad_total guardada −3,52 (HALF_EVEN histórico) con dims
7,5 × 0,47 × −1 → comercial −3,53. El total del módulo debe salir de
``cantidad_efectiva_registro`` (misma cadena que memorias), no del valor stale.
"""
from __future__ import annotations

from collections import defaultdict

from plataforma_redondeo import excel_round
from sicoe_cantidad_redondeo import cantidad_para_informe_memoria
from sicoe_valor_canonico import (
    cantidad_efectiva_registro,
    cap_item_key,
    norm_capitulo,
    sum_valor_canonico,
    valor_cant_vu,
    valores_por_cap_item,
)

VU_37 = 190_295
# Referencia ticket: consolidada / memorias con Acta RPO 2 + N4 Aprobado.
TOTAL_MEMORIA_ACTA_RPO2_N4 = 166_478_665
# Panel/KPI previos (servidor con cant stale −3,52).
TOTAL_PANEL_STALE = 166_490_482


def _reg_descuento_37(*, rid: int, cant_stale: float = -3.52) -> dict:
    return {
        "id": rid,
        "capitulo": "3. PAVIMENTOS",
        "item_numero": "3.7.",
        "unidad": "M2",
        "longitud": 7.5,
        "ancho": 0.47,
        "espesor": None,
        "cantidad": -1,
        "cantidad_total": cant_stale,
        "vlr_unitario": VU_37,
        "costo_directo": -669_838,  # stale: −3,52 × VU
        "nivel1_estado": "Aprobado",
        "nivel2_estado": "Aprobado",
        "nivel3_estado": "Aprobado",
        "nivel4_estado": "Aprobado",
        "descuento_tuberia_catalogo_id": 1,
    }


def _reg_positivo(*, rid: int, cap: str, item: str, cant: float, vu: float) -> dict:
    return {
        "id": rid,
        "capitulo": cap,
        "item_numero": item,
        "unidad": "M2",
        "cantidad_total": cant,
        "vlr_unitario": vu,
        "costo_directo": float(excel_round(cant * vu, 0)),
        "nivel1_estado": "Aprobado",
        "nivel2_estado": "Aprobado",
        "nivel3_estado": "Aprobado",
        "nivel4_estado": "Aprobado",
    }


def test_cantidad_efectiva_negativo_3_525_igual_memorias():
    reg = _reg_descuento_37(rid=501)
    assert cantidad_para_informe_memoria(reg) == -3.53
    assert cantidad_efectiva_registro(reg) == -3.53
    assert cantidad_efectiva_registro(reg) != float(reg["cantidad_total"])


def test_valor_linea_usa_cant_efectiva_no_stale():
    listado = {cap_item_key("3. PAVIMENTOS", "3.7."): {"vlr_unitario": VU_37}}
    reg = _reg_descuento_37(rid=501)
    # Comercial: −3,53 × 190295 = −671741 (no −669838 de −3,52)
    assert valor_cant_vu(-3.53, VU_37) == -671_741
    assert valor_cant_vu(-3.52, VU_37) == -669_838
    from sicoe_valor_canonico import valor_linea_canonico

    assert valor_linea_canonico(reg, listado) == -671_741


def test_sum_valor_canonico_agrega_efectiva_antes_de_multiplicar():
    listado = {cap_item_key("3. PAVIMENTOS", "3.7."): {"vlr_unitario": VU_37}}
    regs = [_reg_descuento_37(rid=i) for i in (501, 483, 591)]
    # Σ cant_efectiva = 3 × −3,53 = −10,59 → ROUND2 → × VU
    esperado = valor_cant_vu(excel_round(3 * -3.53, 2), VU_37)
    assert sum_valor_canonico(regs, listado) == esperado
    # Con cant stale (−3,52) el total divergiría:
    stale = valor_cant_vu(excel_round(3 * -3.52, 2), VU_37)
    assert esperado != stale


def test_panel_total_igual_suma_filas_capitulo():
    """Simula cierre del panel: total = Σ costo_directo de filas de capítulo."""
    listado = {
        cap_item_key("1. PRELIMINARES", "1.1"): {"vlr_unitario": 1000},
        cap_item_key("2. ESTRUCTURA", "2.1"): {"vlr_unitario": 2000},
        cap_item_key("3. PAVIMENTOS", "3.7."): {"vlr_unitario": VU_37},
    }
    regs = [
        _reg_positivo(rid=1, cap="1. PRELIMINARES", item="1.1", cant=10.004, vu=1000),
        _reg_positivo(rid=2, cap="2. ESTRUCTURA", item="2.1", cant=5, vu=2000),
        _reg_descuento_37(rid=501),
        _reg_descuento_37(rid=483),
    ]
    vals = valores_por_cap_item(regs, listado)
    by_cap: dict = defaultdict(float)
    for (ck, _ik), slot in vals.items():
        by_cap[ck] += float(slot["valor"])
    filas = [
        {"label": "1. PRELIMINARES", "costo_directo": float(excel_round(by_cap[norm_capitulo("1. PRELIMINARES")], 0))},
        {"label": "2. ESTRUCTURA", "costo_directo": float(excel_round(by_cap[norm_capitulo("2. ESTRUCTURA")], 0))},
        {"label": "3. PAVIMENTOS", "costo_directo": float(excel_round(by_cap[norm_capitulo("3. PAVIMENTOS")], 0))},
    ]
    total_panel = float(sum(f["costo_directo"] for f in filas))
    total_canon = sum_valor_canonico(regs, listado)
    assert total_panel == total_canon
    assert total_panel == sum(f["costo_directo"] for f in filas)


def test_acta_rpo2_memorias_vs_vistas_misma_regla():
    """
    Compara total Acta RPO 2 entre memorias y cada vista del módulo.

    Fixture mínima del delta conocido (−3,52 stale vs −3,53 comercial) más
    un tramo positivo. Memorias, panel (cap-ítem), KPI (scan) y consolidada
    deben coincidir; el camino stale no.
    """
    listado = {
        cap_item_key("3. PAVIMENTOS", "3.4."): {"vlr_unitario": VU_37},
        cap_item_key("3. PAVIMENTOS", "3.7."): {"vlr_unitario": VU_37},
        cap_item_key("1. PRELIMINARES", "1.1"): {"vlr_unitario": 50_000},
    }
    # Varias filas de descuento con cant stale (como en acta 625).
    descuentos = [_reg_descuento_37(rid=r) for r in (501, 483, 591, 493)]
    for r in descuentos:
        r["item_numero"] = "3.7."
    positivos = [
        {
            **_reg_descuento_37(rid=502, cant_stale=3.52),
            "cantidad": 1,
            "descuento_tuberia_catalogo_id": None,
            "item_numero": "3.4.",
            "costo_directo": 669_838,
        },
        _reg_positivo(rid=10, cap="1. PRELIMINARES", item="1.1", cant=100, vu=50_000),
    ]
    regs = descuentos + positivos

    # 1) Memorias: Σ cant_efectiva por ítem × VU
    total_memorias = sum_valor_canonico(regs, listado)
    assert all(cantidad_efectiva_registro(r) == cantidad_para_informe_memoria(r) for r in regs)

    # 2) Panel / consolidada (mismo agregado canónico)
    total_panel = sum_valor_canonico(regs, listado)
    total_consolidada = total_panel

    # 3) KPI / encabezado: Σ ap_c por (cap,ítem) con cant_efectiva
    from sicoe_costo_aprobado_nivel import sum_costo_aprobado_nivel_max

    na = [1, 2, 3, 4]
    total_kpi = sum_costo_aprobado_nivel_max(regs, na, listado_idx=listado)

    assert total_memorias == total_panel == total_consolidada == total_kpi

    # Camino stale (cantidad_total guardada) diverge — publicación no debe usarlo.
    stale_sum = 0.0
    by_item: dict = defaultdict(float)
    for r in regs:
        k = cap_item_key(r["capitulo"], r["item_numero"])
        by_item[k] += float(r["cantidad_total"])
    for k, q in by_item.items():
        vu = float(listado[k]["vlr_unitario"])
        stale_sum += valor_cant_vu(excel_round(q, 2), vu)
    assert stale_sum != total_memorias
    # Gap monetario por HALF_UP en negativos (orden 10³–10⁴ COP en el fixture).
    assert abs(total_memorias - stale_sum) >= 1_000

    # Ancla ticket: panel stale vs memorias (contrato vivo) = 11.817 COP.
    gap_ticket = TOTAL_PANEL_STALE - TOTAL_MEMORIA_ACTA_RPO2_N4
    assert gap_ticket == 11_817

    # Cierre de columnas: Σ capítulos == total
    vals = valores_por_cap_item(regs, listado)
    by_cap: dict = defaultdict(float)
    for (ck, _ik), slot in vals.items():
        by_cap[ck] += float(slot["valor"])
    assert float(excel_round(sum(by_cap.values()), 0)) == total_memorias


def test_referencia_totales_ticket_documentada():
    """Documenta totales de referencia del ticket (memorias = consolidada)."""
    assert TOTAL_MEMORIA_ACTA_RPO2_N4 == 166_478_665
    assert TOTAL_PANEL_STALE == 166_490_482
    assert TOTAL_PANEL_STALE - TOTAL_MEMORIA_ACTA_RPO2_N4 == 11_817
