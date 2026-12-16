"""Filtro SicoeObra «Corte del subcontratista»."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sicoe_filtro_corte import (  # noqa: E402
    label_corte_no,
    normalize_corte_ids,
    normalize_subcontratista_ids,
    opciones_cortes_para_subs,
    podar_corte_ids_por_subs,
)


def test_normalize_corte_ids_json_y_legacy():
    assert normalize_corte_ids('[10, 11, 11, "12"]') == [10, 11, 12]
    assert normalize_corte_ids(None, 7) == [7]
    assert normalize_corte_ids("", 7) == [7]
    assert normalize_corte_ids('[0, -1, "x", 4]') == [4]
    assert normalize_corte_ids("no-json") == []


def test_normalize_subcontratista_ids():
    assert normalize_subcontratista_ids('[1, 2]', None) == [1, 2]
    assert normalize_subcontratista_ids(None, 9) == [9]


def test_label_corte_no():
    assert label_corte_no(3) == "Corte No. 3"
    assert label_corte_no(0) == "Sin Corte"
    assert label_corte_no(None) == "Sin Corte"


def test_opciones_un_sub_orden_asc():
    rows = [
        {"id": 2, "subcontratista_id": 5, "consecutivo": 3},
        {"id": 1, "subcontratista_id": 5, "consecutivo": 1},
        {"id": 3, "subcontratista_id": 5, "consecutivo": 2},
    ]
    opts = opciones_cortes_para_subs(rows, multi_sub=False, nombre_por_sub={5: "ACME"})
    assert [o["consecutivo"] for o in opts] == [1, 2, 3]
    assert opts[0]["label"] == "Corte No. 1"
    assert "ACME" not in opts[0]["label"]


def test_opciones_multi_sub_identifica_sub():
    rows = [
        {"id": 10, "subcontratista_id": 1, "consecutivo": 2},
        {"id": 20, "subcontratista_id": 2, "consecutivo": 1},
    ]
    opts = opciones_cortes_para_subs(
        rows,
        multi_sub=True,
        nombre_por_sub={1: "Alpha", 2: "Beta"},
    )
    labels = {o["id"]: o["label"] for o in opts}
    assert "Alpha" in labels[10] and "Corte No. 2" in labels[10]
    assert "Beta" in labels[20] and "Corte No. 1" in labels[20]


def test_podar_cortes_al_quitar_sub():
    meta = [
        {"id": 10, "subcontratista_id": 1},
        {"id": 20, "subcontratista_id": 2},
        {"id": 30, "subcontratista_id": 1},
    ]
    assert podar_corte_ids_por_subs([10, 20, 30], meta, [1]) == [10, 30]
    assert podar_corte_ids_por_subs([10, 20], meta, []) == []
