-- Varilla KG: Ancho almacena peso kg/m (3 dp). Respaldo antes de backfill.
-- peso_kg_m pasa a numeric(10,3) para no truncar 0.994 → 0.99.

ALTER TABLE public.so_registros
  ALTER COLUMN peso_kg_m TYPE numeric(10, 3)
  USING ROUND(peso_kg_m::numeric, 3);

ALTER TABLE public.so_registros
  ADD COLUMN IF NOT EXISTS ancho_backup_varilla_kg numeric;

COMMENT ON COLUMN public.so_registros.peso_kg_m IS
  'Peso kg/m lineal NTC 2289 (3 dp), derivado de diametro_varilla. También en ancho.';
COMMENT ON COLUMN public.so_registros.ancho_backup_varilla_kg IS
  'Respaldo de ancho antes de asignar kg/m en registros es_varilla.';
