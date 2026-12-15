"""CC-MES-002 «todos los ítems»: fetch único, agrupación y PDF por lotes."""
from __future__ import annotations

import sys
from types import ModuleType, SimpleNamespace
from unittest.mock import MagicMock, patch

from ccd_conciliacion import (
    _is_transient_supabase_disconnect,
    group_registros_memoria_por_item,
)


def test_group_registros_memoria_por_item_preserves_order_and_rows():
    regs = [
        {"item_numero": "2.01", "numero_registro": 1},
        {"item_numero": "1.10", "numero_registro": 2},
        {"item_numero": "2.01", "numero_registro": 3},
        {"item_numero": "  ", "numero_registro": 4},
        {"item_numero": "1.10", "numero_registro": 5},
    ]
    grouped = group_registros_memoria_por_item(regs)
    assert [k for k, _ in grouped] == ["2.01", "1.10"]
    assert [r["numero_registro"] for r in grouped[0][1]] == [1, 3]
    assert [r["numero_registro"] for r in grouped[1][1]] == [2, 5]


def test_is_transient_supabase_disconnect_detects_remote_protocol():
    class RemoteProtocolError(Exception):
        pass

    assert _is_transient_supabase_disconnect(RemoteProtocolError("Server disconnected")) is True
    assert _is_transient_supabase_disconnect(ValueError("dato inválido")) is False


def test_leer_paginado_retries_on_server_disconnected():
    from ccd_conciliacion import _leer_paginado

    class RemoteProtocolError(Exception):
        pass

    calls = {"n": 0}

    class _Q:
        def range(self, *_a, **_k):
            return self

        def execute(self):
            calls["n"] += 1
            if calls["n"] < 3:
                raise RemoteProtocolError("Server disconnected")
            return type("R", (), {"data": [{"id": 1}]})()

    rows = _leer_paginado(lambda: _Q())
    assert rows == [{"id": 1}]
    assert calls["n"] == 3


class _FakeQuery:
    """Cadena PostgREST mínima: `.not_.is_(...)` es propiedad, no método."""

    def __init__(self, rows):
        self._rows = rows

    def select(self, *_a, **_k):
        return self

    def eq(self, *_a, **_k):
        return self

    @property
    def not_(self):
        return self

    def is_(self, *_a, **_k):
        return self

    def neq(self, *_a, **_k):
        return self

    def in_(self, *_a, **_k):
        return self

    def order(self, *_a, **_k):
        return self

    def range(self, *_a, **_k):
        return self

    def execute(self):
        return SimpleNamespace(data=list(self._rows))


class _FakeSb:
    def __init__(self, rows):
        self._rows = rows

    def table(self, _name):
        return _FakeQuery(self._rows)


def test_fetch_registros_memoria_cc_mes_acta_todos_one_matriz_call():
    """El consolidado debe llamar matriz_params una sola vez (no N veces por ítem)."""
    from ccd_conciliacion import fetch_registros_memoria_cc_mes_acta_todos

    rows_data = [
        {
            "item_numero": "1.01",
            "item_descripcion": "A",
            "unidad": "m",
            "numero_registro": 1,
            "cantidad_total": 1,
            "nivel1_estado": "Aprobado",
            "nivel2_estado": "Aprobado",
            "nivel3_estado": "Aprobado",
            "capitulo": "1",
        },
        {
            "item_numero": "2.01",
            "item_descripcion": "B",
            "unidad": "m2",
            "numero_registro": 2,
            "cantidad_total": 2,
            "nivel1_estado": "Aprobado",
            "nivel2_estado": "Aprobado",
            "nivel3_estado": "Aprobado",
            "capitulo": "2",
        },
    ]
    matriz_calls = {"n": 0}

    def fake_matriz(_sb, _cid, **_kw):
        matriz_calls["n"] += 1
        return "nivel3_estado", [1, 2, 3]

    with patch("ccd_conciliacion.matriz_params_contrato", side_effect=fake_matriz), patch(
        "ccd_conciliacion._estados_aprob_sql", return_value=["Aprobado"]
    ):
        rows = fetch_registros_memoria_cc_mes_acta_todos(_FakeSb(rows_data), 2, 99)

    assert matriz_calls["n"] == 1
    assert len(rows) == 2
    assert {r["item_numero"] for r in rows} == {"1.01", "2.01"}


def _import_informes_with_stubs():
    """Evita arrancar main/mail al probar helpers de PDF consolidado."""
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

    # Dependencias pesadas / opcionales que main no necesita aquí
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


def test_cc_mes_002_pdf_completo_bytes_batch_when_volume_high():
    inf = _import_informes_with_stubs()
    fake_pdfs = [b"%PDF-1", b"%PDF-2", b"%PDF-3", b"%PDF-4", b"%PDF-5"]
    calls: list[str] = []

    def fake_to_pdf(html: str) -> bytes:
        calls.append("item" if "ITEM_MARK" in html else "joined")
        return fake_pdfs[len(calls) - 1]

    ctx = {
        "n_items": 5,
        "n_regs": 500,
        "html_joined": "<html>JOINED</html>",
        "item_htmls": [f"<html>ITEM_MARK {i}</html>" for i in range(5)],
    }
    with patch.object(inf, "_to_pdf", side_effect=fake_to_pdf), patch.object(
        inf, "_merge_pdf_bytes_tree", side_effect=lambda parts: b"".join(parts)
    ):
        out = inf._cc_mes_002_pdf_completo_bytes(ctx)
    assert out == b"".join(fake_pdfs)
    assert len(calls) == 5
    assert all(c == "item" for c in calls)


def test_cc_mes_002_pdf_completo_bytes_single_pass_when_small():
    inf = _import_informes_with_stubs()
    calls: list[str] = []

    def fake_to_pdf(html: str) -> bytes:
        calls.append(html)
        return b"%PDF-JOINED"

    ctx = {
        "n_items": 2,
        "n_regs": 10,
        "html_joined": "<html>JOINED_OK</html>",
        "item_htmls": ["<html>a</html>", "<html>b</html>"],
    }
    with patch.object(inf, "_to_pdf", side_effect=fake_to_pdf):
        out = inf._cc_mes_002_pdf_completo_bytes(ctx)
    assert out == b"%PDF-JOINED"
    assert calls == ["<html>JOINED_OK</html>"]


def test_cc_mes_002_disk_cache_put_get_and_reuse(tmp_path, monkeypatch):
    """Tras vista previa, el sello reutiliza el PDF solo si la huella de datos coincide."""
    inf = _import_informes_with_stubs()
    monkeypatch.setattr(inf, "_CCD_MES_002_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(inf, "_CCD_MES_002_CACHE_TTL_SEC", 1800)

    fp = "abc123fingerprint0001"
    pdf = b"%PDF-1.4 cache-body"
    key = inf._cc_mes_002_cache_put(
        7,
        55,
        pdf,
        nrpo="RPO-9",
        fname="CC-MES-002_acta_RPO-9_todos-items.pdf",
        contrato_numero="IDU-1",
        n_items=40,
        n_regs=900,
        content_fp=fp,
        generado_iso="2026-03-30T12:00:00-05:00",
        generado_display="30/03/2026 12:00:00 -05",
    )
    assert key
    hit = inf._cc_mes_002_cache_get(7, 55, content_fp=fp)
    assert hit is not None
    data, meta = hit
    assert data == pdf
    assert meta["nrpo"] == "RPO-9"
    assert meta["n_items"] == 40
    assert meta["content_fp"] == fp

    # Sin fingerprint o con otra huella → no reutiliza (evita PDF obsoleto).
    assert inf._cc_mes_002_cache_get(7, 55) is None
    assert inf._cc_mes_002_cache_get(7, 55, content_fp="otra-huella") is None

    with patch.object(inf, "_cc_mes_002_live_content_fingerprint", return_value=fp), patch.object(
        inf, "_cc_mes_002_acta_completo_ctx"
    ) as mock_ctx:
        out, info = inf._cc_mes_002_pdf_completo_bytes_cached(7, 55, {"sub": "1"})
    assert out == pdf
    assert info["from_cache"] is True
    assert info["fname"].endswith(".pdf")
    assert info["generado_iso"]
    mock_ctx.assert_not_called()


def test_cc_mes_002_cache_miss_when_content_fingerprint_changes(tmp_path, monkeypatch):
    """Si cambian dims/registros, la huella cambia y se regenera el PDF."""
    inf = _import_informes_with_stubs()
    monkeypatch.setattr(inf, "_CCD_MES_002_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(inf, "_CCD_MES_002_CACHE_TTL_SEC", 1800)

    regs_a = [
        {
            "id": 1,
            "numero_registro": 1,
            "item_numero": "1.01",
            "longitud": 10,
            "ancho": 2,
            "espesor": 0.1,
            "cantidad": 1,
            "cantidad_total": 2,
        }
    ]
    regs_b = [
        {
            "id": 1,
            "numero_registro": 1,
            "item_numero": "1.01",
            "longitud": 12,
            "ancho": 2,
            "espesor": 0.1,
            "cantidad": 1,
            "cantidad_total": 2.4,
        }
    ]
    fp_a = inf._cc_mes_002_fingerprint_from_regs(regs_a)
    fp_b = inf._cc_mes_002_fingerprint_from_regs(regs_b)
    assert fp_a != fp_b

    old_pdf = b"%PDF-old"
    inf._cc_mes_002_cache_put(7, 55, old_pdf, content_fp=fp_a, nrpo="9", fname="x.pdf")

    new_pdf = b"%PDF-new-regenerated"
    ctx = {
        "nrpo": "9",
        "contrato": {"numero": "C-1"},
        "n_items": 1,
        "n_regs": 1,
        "html_joined": "<html>Documento institucional de control interno.</html>",
        "item_htmls": [],
        "by_item": {},
        "firma_cfg": {},
        "cons": "1",
    }

    with patch.object(inf, "_cc_mes_002_live_content_fingerprint", return_value=fp_b), patch.object(
        inf, "_cc_mes_002_acta_completo_ctx", return_value=ctx
    ), patch.object(inf, "_cc_mes_002_pdf_completo_bytes", return_value=new_pdf):
        out, info = inf._cc_mes_002_pdf_completo_bytes_cached(7, 55, {"sub": "1"})

    assert out == new_pdf
    assert info["from_cache"] is False
    assert info["content_fp"] == fp_b
    assert "Generado:" in (info.get("generado_display") or "") or info.get("generado_iso")


def test_cc_mes_002_force_refresh_ignores_valid_cache(tmp_path, monkeypatch):
    inf = _import_informes_with_stubs()
    monkeypatch.setattr(inf, "_CCD_MES_002_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(inf, "_CCD_MES_002_CACHE_TTL_SEC", 1800)

    fp = "same-fp"
    inf._cc_mes_002_cache_put(3, 8, b"%PDF-cached", content_fp=fp, nrpo="1", fname="a.pdf")
    ctx = {
        "nrpo": "1",
        "contrato": {"numero": "N"},
        "n_items": 1,
        "n_regs": 1,
        "html_joined": "<html>Documento institucional de control interno.</html>",
        "item_htmls": ["<html>Documento institucional de control interno.</html>"],
        "by_item": {},
        "firma_cfg": {},
        "cons": "1",
    }
    with patch.object(inf, "_cc_mes_002_live_content_fingerprint", return_value=fp), patch.object(
        inf, "_cc_mes_002_acta_completo_ctx", return_value=ctx
    ), patch.object(inf, "_cc_mes_002_pdf_completo_bytes", return_value=b"%PDF-forced") as mock_pdf:
        out, info = inf._cc_mes_002_pdf_completo_bytes_cached(
            3, 8, {"sub": "1"}, force_refresh=True
        )
    assert out == b"%PDF-forced"
    assert info["from_cache"] is False
    mock_pdf.assert_called_once()


def test_stamp_html_informe_generado_inserts_datetime():
    inf = _import_informes_with_stubs()
    html = '<div class="doc-footer">Documento institucional de control interno. X</div>'
    out = inf._stamp_html_informe_generado(html, generado_display="30/03/2026 19:40:00 -05")
    assert "Generado: 30/03/2026 19:40:00 -05" in out
    assert "Documento institucional de control interno." in out


def test_stamp_html_informe_generado_no_duplica_marca():
    """Pie que ya trae Generado: no debe concatenar otra marca con otra hora."""
    inf = _import_informes_with_stubs()
    html = (
        '<div class="doc-footer">Generado: 15/12/2026 11:49:12 -05. '
        "Documento institucional de control interno. "
        "Prohibida su reproduccion parcial o total sin autorizacion escrita.</div>"
    )
    out = inf._stamp_html_informe_generado(html, generado_display="15/12/2026 11:49:42 -05")
    assert out.count("Generado:") == 1
    assert "Generado: 15/12/2026 11:49:42 -05." in out
    assert "11:49:12" not in out
    assert "Documento institucional de control interno." in out


def test_safe_filename_pdf_preserves_extension_when_truncated():
    """Nombres largos no deben perder .pdf (causa típica de «archivo no se puede abrir»)."""
    inf = _import_informes_with_stubs()
    long_nrpo = "RPO-" + ("X" * 120)
    fname = inf._safe_filename_pdf(f"CC-MES-002_acta_{long_nrpo}_todos-items.pdf")
    assert fname.lower().endswith(".pdf")
    assert len(fname) <= 80
    assert "CC-MES-002" in fname
    # Truncación antigua [:80] sobre el nombre completo cortaba la extensión:
    legacy = inf._safe_filename_part(f"CC-MES-002_acta_{long_nrpo}_todos-items.pdf")
    assert not legacy.lower().endswith(".pdf")
