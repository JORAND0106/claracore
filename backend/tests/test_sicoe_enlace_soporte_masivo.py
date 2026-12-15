"""Append / masivo de Biblioteca de soportes en so_reportes."""
from unittest.mock import MagicMock

import main as m


def test_parse_y_append_enlace_soporte():
    assert m._sicoe_parse_enlaces_soporte(None) == []
    assert m._sicoe_parse_enlaces_soporte('["https://a.com"]') == ["https://a.com"]
    assert m._sicoe_parse_enlaces_soporte("https://solo.com") == ["https://solo.com"]

    r = m._sicoe_append_enlace_soporte('["https://a.com"]', "https://b.com")
    assert r["added"] is True
    assert r["ya_existe"] is False
    assert r["enlaces"] == ["https://a.com", "https://b.com"]

    d = m._sicoe_append_enlace_soporte('["https://A.com/x"]', "  https://a.com/x  ")
    assert d["added"] is False
    assert d["ya_existe"] is True
    assert d["enlaces"] == ["https://A.com/x"]


def test_url_enlace_valida():
    assert m._sicoe_url_enlace_es_valida("https://drive.google.com/x") is True
    assert m._sicoe_url_enlace_es_valida("no-url") is False
    assert m._sicoe_url_enlace_es_valida("") is False


def test_asignar_enlace_soporte_masivo_flujo(monkeypatch):
    store = {
        1: {"id": 1, "numero_reporte": 10, "enlace_soporte": None, "contrato_id": 5},
        2: {
            "id": 2,
            "numero_reporte": 11,
            "enlace_soporte": '["https://ya.com"]',
            "contrato_id": 5,
        },
    }
    updates = []

    class Q:
        def __init__(self):
            self._op = None
            self._id = None
            self._payload = None

        def select(self, *_a, **_k):
            self._op = "select"
            return self

        def update(self, payload):
            self._op = "update"
            self._payload = payload
            return self

        def eq(self, col, val):
            if col == "id":
                self._id = int(val)
            return self

        def limit(self, *_a, **_k):
            return self

        def execute(self):
            if self._op == "select":
                row = store.get(self._id)
                return MagicMock(data=[dict(row)] if row else [])
            if self._op == "update":
                row = store.get(self._id)
                if not row:
                    return MagicMock(data=[])
                row = {**row, **(self._payload or {})}
                if row.get("updated_at") == "now()":
                    row["updated_at"] = "2026-01-01T00:00:00Z"
                store[self._id] = row
                updates.append({"id": self._id, **(self._payload or {})})
                return MagicMock(data=[dict(row)])
            return MagicMock(data=[])

    monkeypatch.setattr(m, "supabase", MagicMock(table=lambda *_a, **_k: Q()))
    monkeypatch.setattr(m, "supabase_execute", lambda fn: fn())
    monkeypatch.setattr(m, "_audit_user_contrato", lambda *_a, **_k: {})
    monkeypatch.setattr(m, "registrar_log", lambda *_a, **_k: None)

    body = m.EnlaceSoporteMasivoBody(
        reporte_ids=[1, 2, 99],
        url="https://ya.com",
    )
    out = m.asignar_enlace_soporte_masivo(5, body, current_user={"sub": 7})
    assert len(out["agregados"]) == 1
    assert out["agregados"][0]["id"] == 1
    assert out["agregados"][0]["tiene_enlace_soporte"] is True
    assert len(out["ya_tenian"]) == 1
    assert out["ya_tenian"][0]["id"] == 2
    assert len(out["fallidos"]) == 1
    assert out["fallidos"][0]["id"] == 99
    assert updates and updates[0]["id"] == 1
    assert "https://ya.com" in (updates[0].get("enlace_soporte") or "")
