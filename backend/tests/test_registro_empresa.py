"""Código de acceso de empresa: formato, bloqueo y registro cerrado."""
from __future__ import annotations

import os

os.environ.setdefault("SUPABASE_URL", "https://xxxx.supabase.co")
os.environ.setdefault("SUPABASE_KEY", "eyJhbGciOiJIUzI1NiJ9.e30.x")
os.environ.setdefault("SECRET_KEY", "test-secret")
os.environ.setdefault("ALGORITHM", "HS256")

from registro_empresa import (
    ALFABETO,
    MAX_FALLOS,
    formatear_codigo,
    generar_codigo,
    normalizar_codigo,
    origen_bloqueado,
    siguiente_fallo,
)


def test_codigo_evita_caracteres_confusos_y_se_puede_dictar():
    codigo = generar_codigo()
    assert len(codigo) == 9 and codigo[4] == "-"
    limpio = normalizar_codigo(codigo)
    assert len(limpio) == 8
    assert all(ch in ALFABETO for ch in limpio)
    assert not any(ch in limpio for ch in "01OIL")
    assert formatear_codigo("k7mp 3qtw") == "K7MP-3QTW"
    assert normalizar_codigo("k7mp-3qtw") == "K7MP3QTW"


def test_bloqueo_tras_varios_fallos():
    fila = None
    for _ in range(MAX_FALLOS - 1):
        fila = siguiente_fallo(fila)
        assert not origen_bloqueado(fila)
    fila = siguiente_fallo(fila)
    assert origen_bloqueado(fila)


def test_registro_sin_codigo_no_crea_usuario(monkeypatch):
    import main
    from fastapi.testclient import TestClient

    creados = []

    class _Tabla:
        def select(self, *_a, **_k):
            return self

        def eq(self, *_a, **_k):
            return self

        def insert(self, payload):
            creados.append(payload)
            return self

        def execute(self):
            return type("R", (), {"data": []})()

    monkeypatch.setattr(main.supabase, "table", lambda _n: _Tabla())
    with TestClient(main._fastapi_app) as client:
        res = client.post(
            "/usuarios/registro",
            json={
                "nombre": "Ana",
                "apellidos": "Pérez",
                "email": "ana@example.com",
                "cargo_id": 2,
                "contrato_id": 1,
                "password": "clave-segura",
            },
        )
        assert res.status_code == 422
        lista = client.get("/contratos")
        assert lista.status_code == 401
    assert creados == []
