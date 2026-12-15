-- Respaldo de cantidad_total / costo_directo antes de aplicar la regla Excel única.
-- Se llena al ejecutar corregir-cantidad-total-redondeo (dry_run=false).
-- No se pisa un valor de respaldo ya existente en corridas posteriores (el update
-- escribe el valor anterior solo en la primera aplicación del patch).

ALTER TABLE so_registros
  ADD COLUMN IF NOT EXISTS cantidad_total_backup_regla_excel numeric,
  ADD COLUMN IF NOT EXISTS costo_directo_backup_regla_excel numeric;

COMMENT ON COLUMN so_registros.cantidad_total_backup_regla_excel IS
  'cantidad_total previa al recálculo con regla ROUND Excel (HALF_UP)';
COMMENT ON COLUMN so_registros.costo_directo_backup_regla_excel IS
  'costo_directo previo al recálculo con regla ROUND Excel (HALF_UP)';
