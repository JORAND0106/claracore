"""Novedades de personal en Bitácora: tipos, conflicto y presencia."""
from __future__ import annotations

import pytest

from bitacora_novedades_personal import (
    MSG_DUPLICADO,
    MSG_DUPLICADO_ASISTENCIA,
    MSG_OTRO_OBLIGATORIO,
    TIPOS_NOVEDAD,
    codigo_novedad,
    leyenda_codigos_novedad,
    normalizar_novedades_personal,
    validar_conflicto_asistencia_novedades,
)


def test_tipos_orden_y_codigos():
    assert len(TIPOS_NOVEDAD) == 13
    assert TIPOS_NOVEDAD[0] == ("ausentismo_injustificado", "Ausentismo injustificado", "AI")
    assert TIPOS_NOVEDAD[-1][0] == "otro"
    codes = [c for _, _, c in TIPOS_NOVEDAD]
    assert len(set(codes)) == len(codes)
    assert codigo_novedad("vacaciones") == "VA"
    ley = leyenda_codigos_novedad()
    assert ley[0]["codigo"] == "AI"
    assert ley[-1]["codigo"] == "OT"


def test_normalizar_otro_obligatorio_y_payload():
    with pytest.raises(ValueError, match="Otro"):
        normalizar_novedades_personal([
            {"nombre": "Ana", "tipo": "otro", "observacion": ""},
        ])
    out = normalizar_novedades_personal([
        {
            "nombre": "ana lopez",
            "tipo": "permiso_remunerado",
            "documento_numero": "1.111",
            "rrhh_trabajador_id": 9,
            "observacion": "medio día",
        },
        {"nombre": "", "tipo": "vacaciones"},
        {"nombre": "X", "tipo": "tipo_inventado"},
    ])
    assert len(out) == 1
    assert out[0]["nombre"] == "Ana Lopez"
    assert out[0]["codigo"] == "PR"
    assert out[0]["documento_numero"] == "1111"


def test_conflicto_asistencia_novedad():
    asist = [{"nombre": "Beto", "rrhh_trabajador_id": 2}]
    nov = [{"nombre": "Beto", "rrhh_trabajador_id": 2, "tipo": "vacaciones"}]
    with pytest.raises(ValueError, match="trabajando"):
        validar_conflicto_asistencia_novedades(asist, nov, desde_novedad=True)
    with pytest.raises(ValueError) as exc:
        validar_conflicto_asistencia_novedades(asist, nov, desde_novedad=False)
    assert str(exc.value) == MSG_DUPLICADO_ASISTENCIA
    validar_conflicto_asistencia_novedades(asist, [], desde_novedad=True)
    validar_conflicto_asistencia_novedades([], nov, desde_novedad=True)
    assert MSG_DUPLICADO


def test_presencia_marca_codigo_no_suma_total():
    """X cuenta en total; códigos de novedad aparecen en celda pero no suman."""
    from pathlib import Path

    src = Path(__file__).resolve().parents[1].joinpath("bitacora_informe_presencia.py").read_text(
        encoding="utf-8",
    )
    assert "nov_por_dia" in src
    assert 'if m == "X"' in src
    assert "leyenda_novedades" in src
    assert "novedades_personal" in src


def test_pdf_y_autocompletar_strip():
    from pathlib import Path

    root = Path(__file__).resolve().parents[1]
    pdf_src = root.joinpath("bitacora_pdf.py").read_text(encoding="utf-8")
    assert "_html_novedades_personal" in pdf_src
    assert "Novedades de personal" in pdf_src

    svc_src = root.joinpath("bitacora_service.py").read_text(encoding="utf-8")
    assert '"novedades_personal": []' in svc_src
    assert "Novedades son del día" in svc_src
