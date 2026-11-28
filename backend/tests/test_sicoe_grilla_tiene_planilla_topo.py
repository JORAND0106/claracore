"""Enriquecimiento tiene_planilla_topografia en grilla SICOE."""
from unittest.mock import MagicMock

import main as m


def test_extract_sicoe_reportes_formas_postgrest():
    """Parser reconoce meta completa, alias corto y alias literal del path."""
    assert m._sicoe_sicoe_reportes_list_from_planilla_row({
        "meta_cabecera": {"sicoe_reportes": [{"reporte_id": 54}]},
    }) == [{"reporte_id": 54}]
    assert m._sicoe_sicoe_reportes_list_from_planilla_row({
        "sicoe_reportes": [{"reporte_id": 12}],
    }) == [{"reporte_id": 12}]
    assert m._sicoe_sicoe_reportes_list_from_planilla_row({
        "meta_cabecera->sicoe_reportes": [{"reporte_id": 7}],
    }) == [{"reporte_id": 7}]
    assert m._sicoe_sicoe_reportes_list_from_planilla_row({}) == []
    assert m._sicoe_sicoe_reportes_list_from_planilla_row(None) == []


def test_batch_planilla_topo_usa_meta_cabecera(monkeypatch):
    """Select estable meta_cabecera marca el reporte vinculado."""
    calls = []

    class _Q:
        def select(self, cols):
            calls.append(cols)
            self._cols = cols
            return self

        def eq(self, *_a, **_k):
            return self

        def execute(self):
            if self._cols == "meta_cabecera":
                return MagicMock(data=[
                    {"meta_cabecera": {"sicoe_reportes": [{"reporte_id": 54}]}},
                    {"meta_cabecera": {"sicoe_reportes": []}},
                ])
            return MagicMock(data=[])

    monkeypatch.setattr(m, "supabase", MagicMock(table=lambda _n: _Q()))
    monkeypatch.setattr(m, "supabase_execute", lambda fn: fn())

    found = m._sicoe_batch_reportes_con_planilla_topografia(3, [54, 99])
    assert found == {54}
    assert calls[0] == "meta_cabecera"


def test_batch_planilla_topo_fallback_alias_path(monkeypatch):
    """Si meta_cabecera falla, el path liviano con alias literal sigue funcionando."""
    class _Q:
        def select(self, cols):
            self._cols = cols
            return self

        def eq(self, *_a, **_k):
            return self

        def execute(self):
            if self._cols == "meta_cabecera":
                raise RuntimeError("simulado")
            if self._cols == "meta_cabecera->sicoe_reportes":
                return MagicMock(data=[
                    {"meta_cabecera->sicoe_reportes": [{"reporte_id": 88}]},
                ])
            return MagicMock(data=[])

    monkeypatch.setattr(m, "supabase", MagicMock(table=lambda _n: _Q()))
    monkeypatch.setattr(m, "supabase_execute", lambda fn: fn())

    found = m._sicoe_batch_reportes_con_planilla_topografia(1, [88, 1])
    assert found == {88}


def test_enriquecer_marca_tiene_planilla_topografia(monkeypatch):
    rows = [
        {"id": 54, "enlace_soporte": None},
        {"id": 10, "enlace_soporte": None},
    ]

    class _Q:
        def select(self, cols):
            self._cols = cols
            return self

        def eq(self, *_a, **_k):
            return self

        def in_(self, *_a, **_k):
            return self

        def execute(self):
            if getattr(self, "_cols", "") == "meta_cabecera":
                return MagicMock(data=[
                    {"meta_cabecera": {"sicoe_reportes": [{"reporte_id": 54}]}},
                ])
            return MagicMock(data=[])

        @property
        def not_(self):
            return self

        def is_(self, *_a, **_k):
            return self

    monkeypatch.setattr(m, "supabase", MagicMock(table=lambda _n: _Q()))
    monkeypatch.setattr(m, "supabase_execute", lambda fn: fn())

    m._sicoe_enriquecer_tiene_enlace_soporte(rows, contrato_id=3)
    assert rows[0]["tiene_planilla_topografia"] is True
    assert rows[1]["tiene_planilla_topografia"] is False
