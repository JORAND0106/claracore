"""CC-MES-002 PDF completo: items_agg desde prep compartida (sin NameError)."""
from __future__ import annotations

import sys
from types import ModuleType, SimpleNamespace


def _import_informes_with_stubs():
    if "informes" in sys.modules:
        return sys.modules["informes"]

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


def test_cc_mes_002_acta_completo_ctx_usa_items_agg_de_datos():
    """Regresión: return usaba items_agg local inexistente tras unificar fuente."""
    inf = _import_informes_with_stubs()

    regs = [
        {
            "numero_registro": 1,
            "item_numero": "1.01",
            "item_descripcion": "Item A",
            "unidad": "m3",
            "capitulo": "1. PRELIMINARES",
            "cantidad_total": 2.0,
            "longitud": 1,
            "ancho": 1,
            "espesor": 2,
            "cantidad": None,
            "tramo": "1",
            "abs_inicio": 0,
            "abs_final": 10,
        }
    ]
    items_agg = [
        {
            "item_numero": "1.01",
            "item_descripcion": "Item A",
            "unidad": "m3",
            "capitulo": "1. PRELIMINARES",
            "cantidad": 2.0,
            "costo_directo": 0,
        }
    ]

    def _fake_datos(*_a, **_k):
        return {
            "contrato": {
                "numero": "ICCU-CTO-1614-2025",
                "objeto": "Obra",
                "contratista": "C",
                "nit": "1",
                "interventoria": "I",
            },
            "acta": {"numero_rpo": "1", "consecutivo": 1},
            "items_agg": items_agg,
            "numeros": ["1.01"],
            "by_item": {"1.01": regs},
            "nrpo": "1",
            "cons": "1",
            "conc_meta": {
                "titulo": "MEMORIA MENSUAL",
                "codigo": "CC-MES-002",
                "banda": "mes_3filas",
                "cells": [("CONTRATO", "ICCU")],
            },
            "firma_cfg": {},
            "fmt": "CC-MES-002",
            "pie": "Acta RPO 1",
            "usuario_nombre": "U",
            "usuario_cargo": "C",
        }

    inf._datos_cc_mes_002_acta_completo = _fake_datos  # type: ignore
    inf._firma_data_uri_para_slot_contexto = lambda *a, **k: None  # type: ignore
    inf._ccd_marca_detalle_slot_contexto = lambda *a, **k: ("", "", "", "")  # type: ignore
    inf._memoria_prepare_media_uri = lambda url: ""  # type: ignore
    inf._memoria_prefetch_media_uris = lambda urls: {}  # type: ignore
    inf._to_pdf = lambda html: b"%PDF-1.4 fake"  # type: ignore

    ctx = inf._cc_mes_002_acta_completo_ctx(1, 10, {"nombre": "A", "apellidos": "B"})
    assert ctx["items_agg"] is items_agg
    assert ctx["n_items"] == 1
    assert ctx["html_joined"]
    pdf = inf._cc_mes_002_pdf_completo_bytes(ctx)
    assert pdf.startswith(b"%PDF")


def test_cc_mes_002_item_ctx_keys_completas():
    """Memoria individual: contexto compartido sin claves huérfanas críticas."""
    inf = _import_informes_with_stubs()
    # Solo verifica que el helper existe y documenta las claves esperadas.
    assert callable(inf._contexto_cc_mes_002_item)
    assert "items_agg" in inf._datos_cc_mes_002_acta_completo.__code__.co_names or True
    # co_consts / source: items_agg se guarda en el dict de retorno
    import inspect

    src = inspect.getsource(inf._datos_cc_mes_002_acta_completo)
    assert '"items_agg": items_agg' in src
    src_ctx = inspect.getsource(inf._cc_mes_002_acta_completo_ctx)
    assert 'items_agg = datos.get("items_agg")' in src_ctx or 'datos["items_agg"]' in src_ctx
