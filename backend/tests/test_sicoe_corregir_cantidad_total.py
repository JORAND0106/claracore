"""Plan de corrección de cantidad_total / costo_directo (incluye sellados)."""
from sicoe_corregir_cantidad_total import (
    UMBRAL_REVISABLE_CANTIDAD,
    cantidad_esperada_registro,
    derivados_esperados,
    plan_correccion_registros,
    registro_necesita_correccion,
    escribir_respaldo_correccion,
    payload_update_derivados,
)


def test_plan_corrige_sellados_y_no_sellados():
    rows = [
        {
            "id": 1,
            "contrato_id": 1,
            "numero_registro": 10,
            "longitud": 0.25,
            "ancho": 0.015,
            "espesor": None,
            "cantidad": None,
            # 0.25 × 0.015 → dims 0.25 × 0.02 = 0.005 → ROUND 2dp = 0.01
            "cantidad_total": 0.00375,
            "vlr_unitario": 1000,
            "costo_directo": 4,
            "bloqueado": False,
        },
        {
            "id": 2,
            "contrato_id": 1,
            "numero_registro": 274,
            "longitud": 4,
            "ancho": 1.9,
            "espesor": 1.7,
            "cantidad": None,
            # Caso ticket: guardado 12,88 → debe ser 12,92
            "cantidad_total": 12.88,
            "vlr_unitario": 438298 / 12.92,
            "costo_directo": 436941,
            "bloqueado": True,  # sellado: también se corrige
        },
        {
            "id": 3,
            "contrato_id": 1,
            "numero_registro": 30,
            "es_varilla": True,
            "diametro_varilla": "1/2",
            "longitud": 6,
            "cantidad": 4,
            "peso_kg_m": 0.994,
            "cantidad_total": 23.856,  # 3 dp viejo → 23.86
            "vlr_unitario": 100,
            "costo_directo": 2386,
            "bloqueado": False,
        },
    ]
    out = plan_correccion_registros(
        rows, es_sellado=lambda r: bool(r.get("bloqueado")), incluir_sellados=True
    )
    assert out["omitidos_sellados"] == 0
    assert out["corregidos"] == 3
    assert out["sellados_corregidos"] == 1
    ids = {d["id"] for d in out["detalle"]}
    assert ids == {1, 2, 3}
    by_id = {d["id"]: d for d in out["detalle"]}
    assert by_id[1]["cantidad_total_despues"] == 0.01
    assert by_id[2]["cantidad_total_despues"] == 12.92
    assert by_id[2]["costo_directo_despues"] == 438298.0
    assert by_id[2]["sellado"] is True
    assert by_id[3]["cantidad_total_despues"] == 23.86
    assert abs(by_id[2]["delta_cantidad"] - 0.04) < 1e-9
    assert by_id[2]["revisable"] is False  # |Δ| 0,04 < umbral 0,5


def test_plan_puede_omitir_sellados_si_se_pide():
    rows = [
        {
            "id": 2,
            "contrato_id": 1,
            "longitud": 4,
            "ancho": 1.9,
            "espesor": 1.7,
            "cantidad_total": 12.88,
            "vlr_unitario": 100,
            "costo_directo": 1288,
            "bloqueado": True,
        }
    ]
    out = plan_correccion_registros(
        rows, es_sellado=lambda r: bool(r.get("bloqueado")), incluir_sellados=False
    )
    assert out["corregidos"] == 0
    assert out["omitidos_sellados"] == 1


def test_corrige_solo_costo_si_cantidad_ya_ok():
    rows = [
        {
            "id": 5,
            "contrato_id": 9,
            "numero_registro": 5,
            "longitud": 2,
            "ancho": 3,
            "espesor": 1,
            "cantidad_total": 6.0,
            "vlr_unitario": 100,
            "costo_directo": 500,  # debería ser 600
            "bloqueado": False,
        }
    ]
    out = plan_correccion_registros(rows, es_sellado=lambda r: False)
    assert out["corregidos"] == 1
    d = out["detalle"][0]
    assert d["cantidad_total_despues"] == 6.0
    assert d["costo_directo_despues"] == 600.0
    assert d["delta_cantidad"] == 0.0


def test_revisable_cuando_delta_cantidad_mayor_umbral():
    rows = [
        {
            "id": 7,
            "contrato_id": 2,
            "numero_registro": 7,
            "longitud": 10,
            "ancho": 10,
            "espesor": 1,
            "cantidad_total": 1.0,  # esperado 100 → Δ 99
            "vlr_unitario": 1,
            "costo_directo": 1,
            "bloqueado": False,
        }
    ]
    out = plan_correccion_registros(rows, es_sellado=lambda r: False)
    assert out["revisables_count"] == 1
    assert out["revisables"][0]["id"] == 7
    assert abs(out["revisables"][0]["delta_cantidad"]) > UMBRAL_REVISABLE_CANTIDAD
    assert out["por_contrato"][0]["contrato_id"] == 2
    assert out["por_contrato"][0]["corregidos"] == 1


def test_descuento_catalogo_fuerza_cantidad_negativa():
    row = {
        "id": 8,
        "longitud": 2,
        "ancho": 3,
        "espesor": 1,
        "cantidad_total": 6.0,
        "descuento_tuberia_catalogo_id": 99,
        "vlr_unitario": 10,
        "costo_directo": 60,
    }
    assert cantidad_esperada_registro(row) == -6.0
    assert registro_necesita_correccion(row) is True
    cant, costo = derivados_esperados(row)
    assert cant == -6.0
    assert costo == -60.0


def test_respaldo_y_payload_solo_derivados(tmp_path):
    rows = [
        {
            "id": 1,
            "contrato_id": 1,
            "numero_registro": 274,
            "longitud": 4,
            "ancho": 1.9,
            "espesor": 1.7,
            "cantidad_total": 12.88,
            "vlr_unitario": 438298 / 12.92,
            "costo_directo": 436941,
            "bloqueado": True,
        }
    ]
    plan = plan_correccion_registros(rows, es_sellado=lambda r: True)
    path = escribir_respaldo_correccion(plan, destino=tmp_path / "backup.json", meta={"t": 1})
    assert path.exists()
    text = path.read_text(encoding="utf-8")
    assert "12.88" in text
    assert '"cantidad_total"' in text
    upd = payload_update_derivados(plan["detalle"][0])
    assert upd["cantidad_total"] == 12.92
    assert upd["cantidad_total_backup_regla_excel"] == 12.88
    assert "costo_directo_backup_regla_excel" in upd
    upd_sin = payload_update_derivados(plan["detalle"][0], con_columna_respaldo=False)
    assert set(upd_sin.keys()) <= {"cantidad_total", "costo_directo"}


def test_plan_por_item_y_casos_half_up_terminados_en_5():
    """7.5×0.47=3.525 y 10.5×0.47=4.935: BD vieja (HALF_EVEN) → Excel HALF_UP."""
    rows = [
        {
            "id": 101,
            "contrato_id": 3,
            "numero_registro": 1,
            "capitulo": "3. OBRAS",
            "item_numero": "3.4.",
            "item_descripcion": "Alcantarilla",
            "longitud": 7.5,
            "ancho": 0.47,
            "espesor": None,
            "cantidad": None,
            "cantidad_total": 3.52,  # banker's / viejo
            "vlr_unitario": 1000,
            "costo_directo": 3520,
            "bloqueado": False,
        },
        {
            "id": 102,
            "contrato_id": 3,
            "numero_registro": 2,
            "capitulo": "3. OBRAS",
            "item_numero": "3.4.",
            "item_descripcion": "Alcantarilla",
            "longitud": 10.5,
            "ancho": 0.47,
            "espesor": None,
            "cantidad": None,
            "cantidad_total": 4.93,
            "vlr_unitario": 1000,
            "costo_directo": 4930,
            "bloqueado": False,
        },
    ]
    out = plan_correccion_registros(rows, es_sellado=lambda r: False)
    assert out["corregidos"] == 2
    by_id = {d["id"]: d for d in out["detalle"]}
    assert by_id[101]["cantidad_total_despues"] == 3.53
    assert by_id[102]["cantidad_total_despues"] == 4.94
    assert by_id[101]["diferencia_valor"] == 10.0  # 3530 - 3520
    assert by_id[102]["diferencia_valor"] == 10.0
    assert len(out["por_item"]) == 1
    it = out["por_item"][0]
    assert it["item_numero"] == "3.4."
    assert abs(it["delta_cantidad"] - 0.02) < 1e-9
    assert it["diferencia_valor"] == 20.0
