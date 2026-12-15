"""Runner de migraciones críticas."""
from __future__ import annotations

import schema_migrations_runner as runner


def test_critical_includes_cierre_motivo_and_rrhh_flag():
    names = set(runner.CRITICAL_MIGRATIONS)
    assert "20261009010000_bitacora_cierre_motivo_automatico_atrasado.sql" in names
    assert "20261009140000_almacen_solicitud_proveedor_seleccionado.sql" in names
    assert "20261009160000_almacen_oc_envio.sql" in names
    assert "20261009190000_almacen_agrupacion_bloqueo.sql" in names
    assert "20261009203000_almacen_agrupar_mover_lineas.sql" in names
    assert "20261009204000_almacen_mensaje_aviso.sql" in names
    assert "20261010012000_almacen_agrupar_mover_sin_choque.sql" in names
    assert "20260925120000_bitacora_asistencia_rrhh_activa.sql" in names
    assert "20261015220000_rrhh_auditoria_informes.sql" in names
    assert "20261021220000_almacen_oc_pdf_version.sql" in names
    assert "20261026200000_almacen_oc_multi_proveedor_unique.sql" in names
    assert "20261215010000_bitacora_novedades_personal.sql" in names
    assert "20261215210000_bitacora_preoperacional.sql" in names
    assert "20261215140000_so_registros_backup_regla_excel.sql" in names
    paths = runner.list_migration_files(only=runner.CRITICAL_MIGRATIONS)
    assert {p.name for p in paths} == names


def test_ensure_without_db_url(monkeypatch):
    monkeypatch.delenv("SUPABASE_DB_URL", raising=False)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    out = runner.ensure_critical_migrations()
    assert out["ok"] is False
    assert out["reason"] == "missing_SUPABASE_DB_URL"
    assert out["applied"] == []
