"""Dry-run Ancho = kg/m: cantidad_total no cambia."""
from sicoe_cantidad_redondeo import excel_formula_cantidad_total
from sicoe_varilla_ancho_backfill import plan_backfill_ancho_varilla, plan_fila_varilla_ancho


def test_plan_606_preserva_total():
    row = {
        "id": 61370,
        "numero_registro": 606,
        "contrato_id": 3,
        "item_numero": "3.8.",
        "unidad": "kg",
        "longitud": 2.05,
        "ancho": None,
        "cantidad": 4.0,
        "cantidad_total": 8.15,
        "peso_kg_m": 0.99,
        "diametro_varilla": "1/2",
        "es_varilla": True,
    }
    f = plan_fila_varilla_ancho(row)
    assert f["peso_asignado_ancho"] == 0.994
    assert f["cantidad_total_resultante"] == 8.15
    assert f["mismo_total"] is True
    assert f["necesita_update"] is True


def test_plan_batch_sin_cambio_total():
    regs = [
        {
            "id": i,
            "numero_registro": n,
            "longitud": L,
            "cantidad": C,
            "cantidad_total": tot,
            "peso_kg_m": 0.99,
            "diametro_varilla": "1/2",
            "ancho": None,
            "unidad": "kg",
        }
        for i, (n, L, C, tot) in enumerate(
            [
                (606, 2.05, 4, 8.15),
                (607, 7.0, 9, 62.62),
                (608, 7.1, 5, 35.29),
                (609, 5.55, 3, 16.55),
                (610, 6.0, 6, 35.78),
                (611, 1.7, 6, 10.14),
                (612, 7.25, 4, 28.83),
                (613, 4.4, 5, 21.87),
            ],
            start=1,
        )
    ]
    plan = plan_backfill_ancho_varilla(regs)
    assert plan["bloqueados_cambian_total"] == 0
    assert plan["a_aplicar"] == 8
    for f in plan["filas"]:
        assert f["mismo_total"] is True
        assert f["peso_asignado_ancho"] == 0.994


def test_excel_formula_varilla_usa_ancho_e():
    f = excel_formula_cantidad_total(12, es_varilla=True)
    assert "E12" in f and "D12" in f and "G12" in f
    assert "F12" not in f  # Espesor no entra
