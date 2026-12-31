-- =============================================================================
-- Fase 1 · Script C · SOLO AGREGA el NIT de la empresa
--
-- Qué hace:
--   · Agrega public.empresas.nit, vacío en las empresas ya creadas
--
-- Qué no hace:
--   · No modifica nombre, logo, administrador ni contratos
--   · No crea ni borra empresas
--   · No toca empleadores
--
-- Se puede ejecutar más de una vez.
--
-- Cómo ejecutarlo:
--   Supabase → proyecto de ClaraCore → SQL Editor → New query
--   Pegar TODO este archivo → Run
--   La consulta final debe mostrar columna_empresas_nit = true
--   y empresas_con_nit = 0 si todavía nadie ha guardado un NIT.
-- =============================================================================

ALTER TABLE public.empresas
  ADD COLUMN IF NOT EXISTS nit text;

COMMENT ON COLUMN public.empresas.nit IS
  'NIT de la empresa, con dígito de verificación. Un solo NIT por empresa. Vacío hasta que el Desarrollador lo complete.';

NOTIFY pgrst, 'reload schema';

SELECT
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'empresas'
      AND column_name = 'nit'
  ) AS columna_empresas_nit,
  (SELECT COUNT(*) FROM public.empresas) AS empresas,
  (SELECT COUNT(*) FROM public.empresas WHERE nit IS NOT NULL AND btrim(nit) <> '') AS empresas_con_nit;
