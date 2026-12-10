"""C-OUT-18 · no borrado + historial de versiones (unitario, sin Supabase)."""
from __future__ import annotations

import sicoe_esquemas_durables as m


class FakeTable:
    def __init__(self, store, name):
        self.store = store
        self.name = name
        self._filters = {}
        self._payload = None
        self._op = None

    def select(self, *_a, **_k):
        self._op = "select"
        return self

    def eq(self, k, v):
        self._filters[k] = v
        return self

    def is_(self, k, v):
        self._filters[k] = ("is", v)
        return self

    def order(self, *_a, **_k):
        return self

    def limit(self, *_a, **_k):
        return self

    def upsert(self, payload, on_conflict=None):
        self._op = "upsert"
        self._payload = payload
        key = (payload.get("contrato_id"), payload.get("esquema_id"))
        if self.name == "so_esquema_versiones":
            key = (payload.get("contrato_id"), payload.get("esquema_id"), payload.get("version"))
        self.store[self.name][key] = dict(payload)
        return self

    def update(self, payload):
        self._op = "update"
        self._payload = payload
        return self

    def execute(self):
        class R:
            pass

        r = R()
        if self._op == "select":
            rows = []
            for row in self.store[self.name].values():
                ok = True
                for k, v in self._filters.items():
                    if isinstance(v, tuple) and v[0] == "is":
                        if row.get(k) is not None:
                            ok = False
                    elif row.get(k) != v:
                        ok = False
                if ok:
                    rows.append(dict(row))
            r.data = rows
        else:
            r.data = [dict(self._payload)] if self._payload else []
        return r


class FakeSB:
    def __init__(self):
        self.store = {"so_esquemas": {}, "so_esquema_versiones": {}}

    def table(self, name):
        return FakeTable(self.store, name)


def test_proteger_put_archiva_esquema_quitado():
    sb = FakeSB()
    prev = {
        "id": 10,
        "reporte_id": 115,
        "numero_registro": 1,
        "graficos_historial": [{
            "origen": "esquema",
            "kind": "esquema",
            "esquema_id": "esq-1",
            "numero": 5,
            "nombre": "Aleta",
            "url": "https://x/a.png",
            "scene": {"volumeCalcs": [{"lines": [1]}]},
        }],
    }
    data = {"graficos_historial": []}
    out, archived = m.proteger_put_graficos_historial(
        sb, contrato_id=3, prev_row=prev, data=data, user_label="u"
    )
    assert out["graficos_historial"] == []
    assert archived == ["esq-1"]
    assert (3, "esq-1") in sb.store["so_esquemas"]
    assert sb.store["so_esquemas"][(3, "esq-1")]["sin_asignar"] is True
    assert any(k[1] == "esq-1" for k in sb.store["so_esquema_versiones"])


def test_upsert_crea_versiones_append_only():
    sb = FakeSB()
    entrada = {
        "esquema_id": "esq-v",
        "numero": 1,
        "nombre": "v1",
        "url": "https://x/1.png",
        "scene": {"a": 1},
    }
    m.upsert_esquema(sb, contrato_id=3, reporte_id=1, entrada=entrada, sin_asignar=True, motivo="guardar")
    entrada2 = {**entrada, "nombre": "v2", "scene": {"a": 2}}
    m.upsert_esquema(sb, contrato_id=3, reporte_id=1, entrada=entrada2, sin_asignar=True, motivo="guardar")
    vers = [k for k in sb.store["so_esquema_versiones"] if k[1] == "esq-v"]
    assert len(vers) == 2
    assert sb.store["so_esquemas"][(3, "esq-v")]["version_actual"] == 2


def test_restaurar_version_crea_nueva():
    sb = FakeSB()
    entrada = {
        "esquema_id": "esq-r",
        "numero": 2,
        "nombre": "old",
        "url": "https://x/o.png",
        "scene": {"n": 1},
    }
    m.upsert_esquema(sb, contrato_id=3, reporte_id=9, entrada=entrada, motivo="guardar")
    m.upsert_esquema(
        sb,
        contrato_id=3,
        reporte_id=9,
        entrada={**entrada, "nombre": "new", "scene": {"n": 2}},
        motivo="guardar",
    )
    row = m.restaurar_version(sb, contrato_id=3, esquema_id="esq-r", version=1, user_label="u")
    assert row is not None
    assert row["version_actual"] == 3
    assert row["nombre"] == "old"


def test_listar_esquemas_reporte_incluye_soft_deleted():
    """C-OUT-18: listar nunca oculta por deleted_at — la UI debe poder mostrarlos."""
    sb = FakeSB()
    sb.store["so_esquemas"][(3, "esq-vivo")] = {
        "contrato_id": 3,
        "reporte_id": 83,
        "esquema_id": "esq-vivo",
        "numero": 1,
        "deleted_at": None,
    }
    sb.store["so_esquemas"][(3, "esq-soft")] = {
        "contrato_id": 3,
        "reporte_id": 83,
        "esquema_id": "esq-soft",
        "numero": 164,
        "deleted_at": "2026-12-01T00:00:00Z",
    }
    rows = m.listar_esquemas_reporte(sb, contrato_id=3, reporte_id=83)
    ids = {r["esquema_id"] for r in rows}
    assert ids == {"esq-vivo", "esq-soft"}
