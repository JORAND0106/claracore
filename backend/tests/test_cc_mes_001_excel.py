"""CC-MES-001 Excel: ruta y builder equivalentes a CC-SEM-001 / PDF mensual."""
from __future__ import annotations

import sys
from io import BytesIO
from types import ModuleType, SimpleNamespace
from unittest.mock import patch

from openpyxl import load_workbook

from corte_sub_conciliacion import build_resumen_conciliacion_4cols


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


def test_cc_mes_001_excel_bytes_builds_workbook_with_items():
    """El Excel mensual usa layout 4 bloques con encabezado de Acta RPO."""
    inf = _import_informes_with_stubs()

    contrato = {
        "numero": "C-1",
        "contratista": "Ctor",
        "nit": "900",
        "interventoria": "Int",
    }
    items = [
        {
            "capitulo": "1. PRELIMINARES",
            "item_numero": "1.01",
            "item_descripcion": "Excavación",
            "unidad": "m3",
            "vlr_unitario": 1000.0,
            "vlr_unitario_sub": 1000.0,
            "cantidad": 2.0,
            "cant_presente": 2.0,
            "cant_actualizadas": 2.0,
            "cant_acum_anterior": 0.0,
            "cant_acumulado": 2.0,
            "cant_saldo": 0.0,
            "valor_presente": 2000.0,
            "valor_actualizadas": 2000.0,
            "valor_acumulado": 2000.0,
            "valor_saldo": 0.0,
            "costo_directo": 2000.0,
        }
    ]
    user = {"nombre": "Ana", "apellidos": "Pérez", "cargo_nombre": "Residente"}
    ctx = {
        "contrato": contrato,
        "acta": {
            "numero_rpo": "7",
            "consecutivo": 3,
            "fecha_inicio": "2026-01-01",
            "fecha_fin": "2026-01-31",
        },
        "items": items,
        "total_costo": 2000.0,
        "resumen_4cols": build_resumen_conciliacion_4cols(items=items),
        "otros_conceptos": [],
        "usuario_nombre": "Ana Pérez",
        "usuario_cargo": "Residente",
    }

    with (
        patch.object(inf, "_acta_pertenece_contrato", return_value=True),
        patch.object(inf, "_contexto_acta_mes_conciliacion", return_value=ctx),
        patch.object(inf, "_get_firma_cfg_para_documento", return_value={}),
    ):
        raw = inf._cc_mes_001_excel_bytes(1, 10, user, nivel_aprobacion=3)

    assert isinstance(raw, (bytes, bytearray))
    assert len(raw) > 100
    wb = load_workbook(BytesIO(raw))
    ws = wb.active
    assert ws.title == "CC-MES-001"
    # Título en fila 1 col 4; código CCD en fila 1 col 9 (layout SUB reutilizado).
    assert "MENSUAL" in str(ws.cell(1, 4).value or "").upper()
    assert "CC-MES-001" in str(ws.cell(1, 9).value or "")
    texto = " | ".join(
        str(c.value)
        for row in ws.iter_rows(min_row=1, max_row=5, max_col=12)
        for c in row
        if c.value is not None
    )
    assert "ACTA RPO" in texto
    assert "SUBCONTRATISTA" not in texto
    assert "PERÍODO DEL ACTA" in texto


def test_excel_cc_mes_001_route_registered():
    """La ruta Excel mensual debe existir (antes solo estaba el botón disabled en UI)."""
    inf = _import_informes_with_stubs()
    paths = [getattr(r, "path", "") for r in inf.router.routes]
    assert any(
        "excel/cc-mes-001/acta" in p for p in paths
    ), f"Falta ruta excel/cc-mes-001; rutas: {[p for p in paths if 'cc-mes' in p]}"


def test_formatos_ccd_sem_mes_001_acceso_interventoria():
    """SEM/MES-001 quedan habilitados para interventoría en el catálogo CCD."""
    inf = _import_informes_with_stubs()
    sem = inf.FORMATOS_CCD[inf.CODIGO_FORMATO_CCD_CC_SEM_001]
    mes = inf.FORMATOS_CCD[inf.CODIGO_FORMATO_CCD_CC_MES_001]
    assert sem.get("acceso_interventoria") is True
    assert mes.get("acceso_interventoria") is True
    assert "ejecución semanal" in (sem.get("titulo") or "").lower()
    assert "ejecución mensual" in (mes.get("titulo") or "").lower()


def test_ui_no_longer_hard_disables_mes_001_excel():
    """Regresión: el botón Excel de CC-MES-001 no debe quedar disabled permanente."""
    from pathlib import Path

    src = Path(__file__).resolve().parents[2] / "frontend" / "src" / "ModuloInformes.jsx"
    text = src.read_text(encoding="utf-8")
    assert "Exportación Excel aún no disponible para el informe mensual" not in text
    assert "descargarExcelCcMes001" in text
    assert "excel/cc-mes-001/acta" in text
    assert "Informe ejecución semanal (CC-SEM-001)" in text
