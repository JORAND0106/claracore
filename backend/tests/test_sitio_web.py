"""Sitio web: lectura pública y escritura solo para Desarrollador."""
from __future__ import annotations

import io
import os

os.environ.setdefault("SUPABASE_URL", "https://xxxx.supabase.co")
os.environ.setdefault("SUPABASE_KEY", "eyJhbGciOiJIUzI1NiJ9.e30.x")
os.environ.setdefault("SECRET_KEY", "test-secret")
os.environ.setdefault("ALGORITHM", "HS256")

from sitio_web_service import (
    SEMILLA,
    mensaje_error_redaccion,
    normalizar_etiquetas,
    normalizar_tipografia,
    optimizar_imagen,
    texto_desde_respuesta_redaccion,
    validar_video,
)


def _jpeg_bytes():
    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (40, 30), (0, 119, 182)).save(buf, format="JPEG")
    return buf.getvalue()


def test_optimizar_rechaza_tipo_y_tamano():
    try:
        optimizar_imagen(b"no-es-imagen", "application/pdf")
        assert False, "debía rechazar el tipo"
    except ValueError as exc:
        assert "Formato" in str(exc)
    grande = b"x" * (8 * 1024 * 1024 + 1)
    try:
        optimizar_imagen(grande, "image/jpeg")
        assert False, "debía rechazar el tamaño"
    except ValueError as exc:
        assert "8 MB" in str(exc)


def test_optimizar_jpeg_liviano():
    principal, mini, ct = optimizar_imagen(_jpeg_bytes(), "image/jpeg")
    assert ct == "image/jpeg"
    assert principal[:2] == b"\xff\xd8"
    assert mini[:2] == b"\xff\xd8"
    assert len(mini) <= len(principal)


def test_video_rechaza_tipo_y_tamano():
    try:
        validar_video(b"abc", "video/quicktime")
        assert False, "debía rechazar el tipo"
    except ValueError as exc:
        assert "MP4" in str(exc)
    try:
        validar_video(b"x" * (80 * 1024 * 1024 + 1), "video/mp4")
        assert False, "debía rechazar el tamaño"
    except ValueError as exc:
        assert "80 MB" in str(exc)
    assert validar_video(b"mp4", "video/mp4") == "video/mp4"


def test_tipografia_rechaza_niveles_fuera_de_rango():
    limpia = normalizar_tipografia({"marca": "gigante", "titular": "pequeno", "extra": "grande"})
    assert limpia["marca"] == "grande"
    assert limpia["titular"] == "pequeno"
    assert "extra" not in limpia


def test_redaccion_sin_llave_no_devuelve_el_texto_original(monkeypatch):
    import sitio_web_service as svc

    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    try:
        svc.redactar_texto("Texto original de la portada.", "mejorar")
        assert False, "debía fallar sin llave"
    except ValueError as exc:
        assert "llave" in str(exc).lower()
        assert "Texto original de la portada." not in str(exc)


def test_error_redaccion_nombra_la_causa_sin_devolver_el_original():
    assert "saldo" in mensaje_error_redaccion(400, {"error": {"type": "invalid_request_error", "message": "Your credit balance is too low"}})
    assert "llave" in mensaje_error_redaccion(401, {"error": {"type": "authentication_error", "message": "invalid x-api-key"}})
    assert "modelo" in mensaje_error_redaccion(404, {"error": {"type": "not_found_error", "message": "model: claude-haiku-4-5"}})
    assert "límite" in mensaje_error_redaccion(429, {"error": {"type": "rate_limit_error", "message": "rate limited"}})
    assert "conexión" in mensaje_error_redaccion(None, None, ConnectionError("dns"))
    assert texto_desde_respuesta_redaccion({"content": [{"type": "thinking", "thinking": "x"}, {"type": "text", "text": "Frase nueva."}]}) == "Frase nueva."
    assert texto_desde_respuesta_redaccion({"content": []}) == ""


def test_etiquetas_vacias_no_inventan_textos():
    assert normalizar_etiquetas({}) == {}
    assert normalizar_etiquetas({"empresa_titulo": "  Nuestra empresa  ", "ocultar_mosaico": True, "extra": "x"}) == {
        "empresa_titulo": "Nuestra empresa",
        "ocultar_mosaico": True,
    }


def test_semilla_conserva_textos_publicos():
    assert "ClaraCore Solutions S.A.S." in SEMILLA["config"]["quienes_somos"]
    assert SEMILLA["contactos"][0]["valor"] == "contactenos@claracore.co"
    assert len(SEMILLA["servicios"]) == 5
    assert SEMILLA["slider"] == []
    assert SEMILLA["clientes"] == []


def test_escritura_exige_desarrollador(monkeypatch):
    import main
    import sitio_web_service as svc
    from fastapi.testclient import TestClient

    app = main._fastapi_app
    monkeypatch.setattr(svc, "contenido_publico", lambda: SEMILLA)
    monkeypatch.setattr(svc, "guardar_config", lambda cambios: {"ok": True, **cambios})

    with TestClient(app) as client:
        publico = client.get("/sitio-web")
        assert publico.status_code == 200
        assert publico.json()["config"]["portada_titulo"]

        sin_token = client.put("/sitio-web/admin/config", json={"mision": "x"})
        assert sin_token.status_code == 401

        app.dependency_overrides[main.get_current_user] = lambda: {
            "sub": "9",
            "cargo_nombre": "Administrador",
            "rol_nombre": "Administrador",
        }
        monkeypatch.setattr(main, "_es_desarrollador", lambda _u: False)
        prohibido = client.put("/sitio-web/admin/config", json={"mision": "x"})
        assert prohibido.status_code == 403

        app.dependency_overrides[main.get_current_user] = lambda: {
            "sub": "1",
            "cargo_nombre": "Desarrollador",
            "rol_nombre": "Desarrollador",
        }
        monkeypatch.setattr(main, "_es_desarrollador", lambda _u: True)
        ok = client.put("/sitio-web/admin/config", json={"mision": "Texto de prueba"})
        assert ok.status_code == 200

        app.dependency_overrides[main.get_current_user] = lambda: {
            "sub": "9",
            "cargo_nombre": "Administrador",
            "rol_nombre": "Administrador",
        }
        monkeypatch.setattr(main, "_es_desarrollador", lambda _u: False)
        prohibido_tipo = client.put("/sitio-web/admin/config", json={"tipografia": {"marca": "muy_grande"}})
        assert prohibido_tipo.status_code == 403

        app.dependency_overrides[main.get_current_user] = lambda: {
            "sub": "1",
            "cargo_nombre": "Desarrollador",
            "rol_nombre": "Desarrollador",
        }
        monkeypatch.setattr(main, "_es_desarrollador", lambda _u: True)
        ok_tipo = client.put("/sitio-web/admin/config", json={"tipografia": {"marca": "gigante", "titular": "pequeno"}})
        assert ok_tipo.status_code == 200
        assert ok_tipo.json()["tipografia"]["marca"] == "grande"
        assert ok_tipo.json()["tipografia"]["titular"] == "pequeno"
        app.dependency_overrides[main.get_current_user] = lambda: {
            "sub": "9",
            "cargo_nombre": "Administrador",
            "rol_nombre": "Administrador",
        }
        monkeypatch.setattr(main, "_es_desarrollador", lambda _u: False)
        prohibido_editor = client.put("/sitio-web/admin/borrador", json={"borrador": {"config": {}}})
        assert prohibido_editor.status_code == 403
        prohibido_publicar = client.post("/sitio-web/admin/publicar", json={"borrador": {"config": {}}})
        assert prohibido_publicar.status_code == 403
        prohibido_ia = client.post("/sitio-web/admin/redactar", json={"texto": "Hola", "modo": "mejorar"})
        assert prohibido_ia.status_code == 403
        app.dependency_overrides.clear()
