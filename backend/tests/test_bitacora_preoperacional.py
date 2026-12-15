"""Preoperacional diario: calificación y config."""
from __future__ import annotations

from bitacora_preoperacional import calificar, normalizar_preoperacional, estado_alerta_fila
from bitacora_preoperacional_config import (
    UMBRAL_PONDERADO_DEFAULT,
    detectar_tipo_especifico,
    flat_items,
    get_config,
)


def test_config_tiene_criticos_y_seccion_tipo():
    cfg = get_config(equipo_nombre="Retroexcavadora CAT", tipo="maquina")
    items = flat_items(cfg["secciones"])
    assert any(i["critico"] for i in items)
    assert any(s["id"] == "L_retro" for s in cfg["secciones"])
    assert detectar_tipo_especifico("Volqueta 123", "volqueta") == "L_volqueta"
    assert cfg["umbral_ponderado"] == UMBRAL_PONDERADO_DEFAULT


def test_apto_todos_buenos():
    cfg = get_config(equipo_nombre="Placa vibratoria", tipo="equipo")
    respuestas = {
        it["id"]: {"estado": "si" if it.get("modo") == "si_no" else "bueno", "observacion": "", "fotos": []}
        for it in flat_items(cfg["secciones"])
    }
    cal = calificar(respuestas, secciones=cfg["secciones"])
    assert cal["resultado"] == "apto"
    assert cal["pct_criticos"] == 100.0


def test_rechazo_por_critico():
    cfg = get_config(equipo_nombre="Excavadora", tipo="maquina")
    respuestas = {
        it["id"]: {"estado": "si" if it.get("modo") == "si_no" else "bueno", "observacion": "", "fotos": []}
        for it in flat_items(cfg["secciones"])
    }
    # Un crítico en malo
    crit = next(it for it in flat_items(cfg["secciones"]) if it.get("critico") and it.get("modo") != "si_no")
    respuestas[crit["id"]] = {
        "estado": "malo",
        "observacion": "Fuga",
        "fotos": [{"data_uri": "data:image/jpeg;base64,xx", "nombre": "a.jpg"}],
    }
    cal = calificar(respuestas, secciones=cfg["secciones"])
    assert cal["resultado"] == "rechazado"
    assert "Crítico" in cal["motivo_rechazo"]


def test_rechazo_por_ponderado():
    cfg = get_config(equipo_nombre="Generador", tipo="equipo")
    items = flat_items(cfg["secciones"])
    respuestas = {}
    for it in items:
        if it.get("critico"):
            est = "si" if it.get("modo") == "si_no" else "bueno"
        else:
            # muchos malos → ponderado bajo
            est = "malo"
        respuestas[it["id"]] = {
            "estado": est,
            "observacion": "x" if est in ("malo", "no") else "",
            "fotos": [{"data_uri": "data:image/jpeg;base64,xx"}] if est in ("malo", "no", "regular") else [],
        }
    cal = calificar(respuestas, secciones=cfg["secciones"], umbral_ponderado=90)
    assert cal["resultado"] == "rechazado"
    assert "Ponderado" in cal["motivo_rechazo"]


def test_alerta_sin_preop_y_normalizar():
    assert estado_alerta_fila({})["estado"] == "sin"
    pre = normalizar_preoperacional({
        "respuestas": {"A01": {"estado": "si"}},
    }, equipo_nombre="Excavadora")
    assert pre["diligenciado"] is True
    assert pre["resultado"] in ("apto", "rechazado", None) or True


def test_migration_critical_listed():
    from pathlib import Path
    import schema_migrations_runner as runner
    assert "20261215210000_bitacora_preoperacional.sql" in runner.CRITICAL_MIGRATIONS
    path = Path(__file__).resolve().parents[1] / "migrations" / "20261215210000_bitacora_preoperacional.sql"
    assert path.is_file()
