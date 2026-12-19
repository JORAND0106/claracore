-- ClaraCore — Cuentas y Facturas: soportes adicionales por radicado.
-- Idempotente. Ejecutar en Supabase SQL Editor si la migración no corre sola.

CREATE TABLE IF NOT EXISTS public.cuentas_facturas_soporte (
  id              bigserial PRIMARY KEY,
  contrato_id     integer NOT NULL REFERENCES public.contratos(id) ON DELETE CASCADE,
  radicado_id     bigint NOT NULL REFERENCES public.cuentas_facturas_radicado(id) ON DELETE CASCADE,
  nombre          text NOT NULL,
  blob            text,
  mime            text,
  archivo_nombre  text,
  cargado_en      timestamptz NOT NULL DEFAULT now(),
  cargado_por     integer REFERENCES public.usuarios(id) ON DELETE SET NULL,
  cargado_nombre  text
);

CREATE INDEX IF NOT EXISTS idx_cf_soporte_radicado
  ON public.cuentas_facturas_soporte (contrato_id, radicado_id);

DO $$
DECLARE
  s text;
BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.cuentas_facturas_soporte TO service_role;
  FOR s IN
    SELECT c.relname FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'S' AND c.relname LIKE 'cuentas_facturas_soporte%'
  LOOP
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE public.%I TO service_role', s);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
