"""Filtro de capítulos efectivos (Listado) para CPI / Ejecución consolidada."""
from unittest.mock import MagicMock

from sicoe_capitulos_efectivos import (
    apply_capitulos_efectivos_to_q,
    expand_capitulos_filtro_via_listado,
    pg_in_list_quoted,
)


def _norm_cap(s):
    return str(s or "").strip().lower()


def test_pg_in_list_quoted_escapa_comillas():
    assert pg_in_list_quoted(['a"b', "c"]) == '"a\\"b","c"'


def test_expand_capitulos_filtro_via_listado_incluye_items_del_capitulo():
    idx = {
        ("cap a", "1.1"): {"capitulo": "CAP A", "item_numero": "1.1"},
        ("cap a", "1.2"): {"capitulo": "CAP A", "item_numero": "1.2"},
        ("cap b", "2.1"): {"capitulo": "CAP B", "item_numero": "2.1"},
    }
    aliases, items = expand_capitulos_filtro_via_listado(
        2,
        ["CAP A"],
        load_listado_idx=lambda _cid: idx,
        norm_cap=_norm_cap,
    )
    assert "CAP A" in aliases
    assert set(items) == {"1.1", "1.2"}


def test_expand_capitulos_filtro_sin_contrato_no_consulta_listado():
    called = {"n": 0}

    def _load(_cid):
        called["n"] += 1
        return {}

    aliases, items = expand_capitulos_filtro_via_listado(
        None,
        ["CAP A"],
        load_listado_idx=_load,
        norm_cap=_norm_cap,
    )
    assert called["n"] == 0
    assert aliases == ["CAP A"]
    assert items == []


def test_apply_capitulos_efectivos_usa_or_capitulo_o_item():
    q = MagicMock()
    q.or_ = MagicMock(return_value="OR_Q")
    idx = {
        ("cap a", "10"): {"capitulo": "CAP A", "item_numero": "10"},
    }
    out = apply_capitulos_efectivos_to_q(
        q,
        ["CAP A"],
        contrato_id=2,
        load_listado_idx=lambda _cid: idx,
        norm_cap=_norm_cap,
    )
    assert out == "OR_Q"
    args, _kwargs = q.or_.call_args
    expr = args[0]
    assert "capitulo.in." in expr
    assert "item_numero.in." in expr
    assert "10" in expr


def test_apply_capitulos_efectivos_sin_items_cae_a_exacto():
    q = MagicMock()
    q.eq = MagicMock(return_value="EXACT")
    out = apply_capitulos_efectivos_to_q(
        q,
        ["CAP X"],
        contrato_id=2,
        load_listado_idx=lambda _cid: {},
        norm_cap=_norm_cap,
    )
    q.eq.assert_called_once_with("capitulo", "CAP X")
    assert out == "EXACT"


def test_expand_normaliza_capitulo_listado_vs_filtro():
    """Mismo capítulo con distinta capitalización sigue expandiendo ítems."""
    idx = {
        ("pavimento", "3.1"): {"capitulo": "Pavimento", "item_numero": "3.1"},
    }
    aliases, items = expand_capitulos_filtro_via_listado(
        2,
        ["PAVIMENTO"],
        load_listado_idx=lambda _cid: idx,
        norm_cap=_norm_cap,
    )
    assert "Pavimento" in aliases
    assert items == ["3.1"]
