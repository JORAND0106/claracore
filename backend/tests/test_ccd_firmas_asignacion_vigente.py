"""Firmas PDF: roles abiertos usan Biblioteca CCD vigente; vigentes conservan snapshot."""
from __future__ import annotations

import sys
from types import ModuleType, SimpleNamespace
from unittest.mock import patch


def _import_informes_with_stubs():
    if "informes" in sys.modules:
        del sys.modules["informes"]
    stubs = {
        "main": SimpleNamespace(
            get_current_user=lambda: None,
            get_current_user_optional=lambda: None,
        ),
        "mail_smtp": SimpleNamespace(try_send_text_email=lambda *a, **k: None),
    }
    saved = {}
    for name, mod in stubs.items():
        saved[name] = sys.modules.get(name)
        fake = ModuleType(name)
        for k, v in vars(mod).items():
            if not k.startswith("_"):
                setattr(fake, k, v)
        sys.modules[name] = fake
    for extra in ("passlib", "passlib.context", "jose", "python_jose"):
        if extra not in sys.modules:
            sys.modules[extra] = ModuleType(extra)
    try:
        import informes as inf  # noqa: WPS433
    finally:
        for name, prev in saved.items():
            if prev is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = prev
    return inf


def test_fusion_pendiente_toma_biblioteca():
    inf = _import_informes_with_stubs()
    snap = {
        "elaboro_nombre": "Persona Vieja",
        "elaboro_cargo": "Cargo Viejo",
        "elaboro_usuario_id": 10,
        "reviso_nombre": "Revisor Viejo",
        "reviso_cargo": "R1",
        "reviso_usuario_id": 11,
        "aprobo_nombre": "Aprobador Viejo",
        "aprobo_cargo": "A1",
        "aprobo_usuario_id": 12,
    }
    lib = {
        "elaboro_nombre": "Persona Nueva",
        "elaboro_cargo": "Cargo Nuevo",
        "elaboro_usuario_id": 99,
        "reviso_nombre": "Revisor Nuevo",
        "reviso_cargo": "R2",
        "reviso_usuario_id": 98,
        "aprobo_nombre": "Aprobador Nuevo",
        "aprobo_cargo": "A2",
        "aprobo_usuario_id": 97,
        "estilo_pdf": {"x": 1},
    }
    with patch.object(inf, "_ccd_slot_tiene_firma_vigente", return_value=False):
        out = inf._fusionar_firma_cfg_asignacion_vigente(
            snap,
            lib,
            contrato_id=3,
            formato_codigo="CC-MES-002",
            contexto_tipo="acta_rpo",
            contexto_id=2,
        )
    assert out["elaboro_nombre"] == "Persona Nueva"
    assert out["elaboro_cargo"] == "Cargo Nuevo"
    assert out["elaboro_usuario_id"] == 99
    assert out["reviso_nombre"] == "Revisor Nuevo"
    assert out["aprobo_nombre"] == "Aprobador Nuevo"
    assert out["estilo_pdf"] == {"x": 1}


def test_fusion_vigente_conserva_snapshot():
    inf = _import_informes_with_stubs()
    snap = {
        "elaboro_nombre": "Firmante Original",
        "elaboro_cargo": "Elaboró",
        "elaboro_usuario_id": 10,
        "reviso_nombre": "Pendiente Viejo",
        "reviso_cargo": "R",
        "reviso_usuario_id": 11,
        "aprobo_nombre": "",
        "aprobo_cargo": "",
        "aprobo_usuario_id": None,
    }
    lib = {
        "elaboro_nombre": "Otro",
        "elaboro_cargo": "X",
        "elaboro_usuario_id": 99,
        "reviso_nombre": "Revisor Nuevo",
        "reviso_cargo": "RN",
        "reviso_usuario_id": 98,
        "aprobo_nombre": "Aprob Nuevo",
        "aprobo_cargo": "AN",
        "aprobo_usuario_id": 97,
        "estilo_pdf": {},
    }

    def _vigente(_cid, _fmt, slot, **_kw):
        return slot == "elaboro"

    with patch.object(inf, "_ccd_slot_tiene_firma_vigente", side_effect=_vigente):
        out = inf._fusionar_firma_cfg_asignacion_vigente(
            snap,
            lib,
            contrato_id=3,
            formato_codigo="CC-MES-002",
            contexto_tipo="acta_rpo",
            contexto_id=2,
        )
    assert out["elaboro_nombre"] == "Firmante Original"
    assert out["elaboro_usuario_id"] == 10
    assert out["reviso_nombre"] == "Revisor Nuevo"
    assert out["aprobo_nombre"] == "Aprob Nuevo"


def test_get_firma_cfg_fusiona_cuando_hay_snapshot_acta_rpo_2():
    """Acta RPO 2: rol modificado pendiente muestra persona nueva de Biblioteca."""
    inf = _import_informes_with_stubs()
    snap_row = {
        "elaboro_nombre": "Asignado Anterior",
        "elaboro_cargo": "Residente",
        "elaboro_usuario_id": 1,
        "reviso_nombre": "Revisor Snap",
        "reviso_cargo": "Rc",
        "reviso_usuario_id": 2,
        "aprobo_nombre": "Aprob Snap",
        "aprobo_cargo": "Ac",
        "aprobo_usuario_id": 3,
    }
    lib = {
        "elaboro_nombre": "Asignado Actual Biblioteca",
        "elaboro_cargo": "Director de obra",
        "elaboro_usuario_id": 55,
        "reviso_nombre": "Revisor Snap",
        "reviso_cargo": "Rc",
        "reviso_usuario_id": 2,
        "aprobo_nombre": "Aprob Snap",
        "aprobo_cargo": "Ac",
        "aprobo_usuario_id": 3,
        "estilo_pdf": {"ok": True},
    }
    with (
        patch.object(inf, "_snapshot_key_contexto", return_value=snap_row),
        patch.object(inf, "_get_ccd_firma_config", return_value=lib),
        patch.object(inf, "_ccd_slot_tiene_firma_vigente", return_value=False),
    ):
        out = inf._get_firma_cfg_para_documento(
            3, "CC-MES-002", contexto_tipo="acta_rpo", contexto_id=2
        )
    assert out["elaboro_nombre"] == "Asignado Actual Biblioteca"
    assert out["elaboro_cargo"] == "Director de obra"
    assert out["elaboro_usuario_id"] == 55
    assert out["estilo_pdf"] == {"ok": True}


def test_slot_vigente_false_si_invalidada():
    inf = _import_informes_with_stubs()
    with (
        patch.object(
            inf,
            "_ccd_firma_registro_contexto_get",
            return_value={"firma_imagen_url": "https://x/f.png", "usuario_id": 1},
        ),
        patch.object(inf, "_firma_contenido_modificado", return_value=True),
    ):
        assert (
            inf._ccd_slot_tiene_firma_vigente(
                3, "CC-MES-002", "elaboro", contexto_tipo="acta_rpo", contexto_id=2
            )
            is False
        )
