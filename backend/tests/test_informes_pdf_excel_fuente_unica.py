"""PDF↔Excel: fuente única de datos/estructura y paridad de encabezados."""
from __future__ import annotations

import sys
from io import BytesIO
from types import ModuleType, SimpleNamespace

from openpyxl import load_workbook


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


def test_cc_sem_001_thead_pdf_coincide_excel():
    """Antes: PDF usaba thead 12-col SUB; Excel 7-col. Ahora misma definición."""
    inf = _import_informes_with_stubs()
    thead = inf._html_cc_conc_001_thead_items("border:1px solid #999", "#1e3a5f")
    assert "CAPÍTULO" in thead
    assert "COSTO DIRECTO" in thead
    assert "ACTUALIZADAS" not in thead  # no thead SUB-001
    assert thead.count("<th ") == 7

    html = inf._html_cc_conciliacion_informe_v1(
        {"numero": "ICCU-CTO-1614-2025", "contratista": "C", "nit": "1", "interventoria": "I"},
        [
            {
                "capitulo": "1. PRELIMINARES CON NOMBRE MUY LARGO PARA VERIFICAR QUE NO SE TRUNCA",
                "item_numero": "1.01",
                "item_descripcion": "Item",
                "unidad": "m3",
                "vlr_unitario": 1000,
                "cantidad": 2,
                "costo_directo": 2000,
            }
        ],
        2000.0,
        "Usuario",
        "Cargo",
        codigo_ccd="CC-SEM-001",
        titulo_documento="INFORME EJECUCIÓN SEMANAL",
        c3_label="SEMANA",
        c3_value="N° 1",
        c4_label="VIGENCIA",
        c4_value="a — b",
        pie_contexto="pie",
        firma_cfg=None,
        elaboro_firma_data_uri=None,
        reviso_firma_data_uri=None,
        aprobo_firma_data_uri=None,
        estilo_formato_codigo="CC-SEM-001",
    )
    assert "CAPÍTULO" in html and "COSTO DIRECTO" in html
    assert "ACTUALIZADAS" not in html
    assert "PRELIMINARES CON NOMBRE MUY LARGO" in html  # sin truncar a 56


def test_cc_ger_001_excel_incluye_estructura_pdf():
    """Excel GER debe reflejar bloques/AIU/IVA/VALOR TOTAL ACTA del mismo ``datos``."""
    inf = _import_informes_with_stubs()
    datos = {
        "aiu_pactado": 0.25,
        "iva_pactado": 0.19,
        "filas_por_bloque": [
            {
                "id": "obra",
                "titulo": "OBRA",
                "filas": [{"capitulo": "1. PRELIMINARES", "c1": 10, "c2": 20, "c3": 0, "c4": 0}],
                "subtotal": {"c1": 10, "c2": 20, "c3": 0, "c4": 0},
                "fila_aiu": {"c1": 2.5, "c2": 5, "c3": 0, "c4": 0},
                "fila_costo_directo_mas_aiu": {"c1": 12.5, "c2": 25, "c3": 0, "c4": 0},
                "filas_tras_costo_directo_mas_aiu": [],
            },
            {
                "id": "ensayos",
                "titulo": "ENSAYOS",
                "filas": [{"capitulo": "9. ENSAYOS", "c1": 1, "c2": 2, "c3": 0, "c4": 0}],
                "subtotal": {"c1": 1, "c2": 2, "c3": 0, "c4": 0},
                "fila_iva": {"c1": 0.19, "c2": 0.38, "c3": 0, "c4": 0},
                "fila_valor_total_obra_iva": {"c1": 1.19, "c2": 2.38, "c3": 0, "c4": 0},
            },
        ],
        "valor_total_acta": {"c1": 13.69, "c2": 27.38, "c3": 0, "c4": 0},
        "verificacion_total": {
            "total_reportado_plataforma": 33,
            "registros_no_valorizables": 0,
            "totales_cd_columnas": {"c1": 11, "c2": 22, "c3": 0, "c4": 0},
        },
        "acta_presente": {"numero_rpo": "1", "consecutivo": 1},
    }
    xbytes = inf._excel_cc_ger_001_bytes(datos, {"numero": "ICCU-CTO-1614-2025"})
    ws = load_workbook(BytesIO(xbytes)).active
    labels = [ws.cell(r, 1).value for r in range(1, ws.max_row + 1) if ws.cell(r, 1).value]
    assert "OBRA" in labels
    assert "ENSAYOS" in labels
    assert any(isinstance(x, str) and x.startswith("AIU") for x in labels)
    assert "Costo Directo + AIU" in labels
    assert any(isinstance(x, str) and x.startswith("IVA") for x in labels)
    assert "VALOR TOTAL OBRA CON IVA" in labels
    assert "VALOR TOTAL ACTA" in labels
    assert "TOTAL GENERAL (costo directo)" in labels


def test_inventario_fuentes_compartidas_documentado():
    """Contratos de fuente única: helpers existen y se usan en ambos caminos."""
    inf = _import_informes_with_stubs()
    assert callable(inf._contexto_cc_sem_001)
    assert callable(inf._contexto_cc_sem_002_item)
    assert callable(inf._contexto_cc_mes_002_item)
    assert callable(inf._datos_cc_mes_002_acta_completo)
    # Excel SEM-001 y PDF SEM-001 referencian el mismo helper
    assert "_contexto_cc_sem_001" in inf._cc_sem_001_excel_bytes.__code__.co_names
    assert "_contexto_cc_sem_002_item" in inf._cc_sem_002_item_excel_bytes.__code__.co_names
    assert "_contexto_cc_mes_002_item" in inf._cc_mes_002_item_excel_bytes.__code__.co_names
    assert "_datos_cc_mes_002_acta_completo" in inf._cc_mes_002_acta_completo_excel_bytes.__code__.co_names
    assert "_datos_cc_mes_002_acta_completo" in inf._cc_mes_002_acta_completo_ctx.__code__.co_names
