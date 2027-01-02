-- ClaraCore — Código de acceso por empresa para crear cuentas.
-- Aditivo y re-ejecutable. No genera códigos, no asigna contratos
-- y no modifica usuarios ni datos ya cargados.

ALTER TABLE public.empresas
  ADD COLUMN IF NOT EXISTS codigo_acceso text;

CREATE UNIQUE INDEX IF NOT EXISTS empresas_codigo_acceso_uq
  ON public.empresas (codigo_acceso)
  WHERE codigo_acceso IS NOT NULL AND btrim(codigo_acceso) <> '';

COMMENT ON COLUMN public.empresas.codigo_acceso IS
  'Código de acceso para crear cuentas en esta empresa. Vacío hasta que el Desarrollador lo genere.';

DO $$
DECLARE
  v_empresas_id_type text;
BEGIN
  IF to_regclass('public.empresas') IS NULL THEN
    RAISE EXCEPTION 'No existe public.empresas. No se aplicó ningún cambio.';
  END IF;
  IF to_regclass('public.usuarios') IS NULL THEN
    RAISE EXCEPTION 'No existe public.usuarios. No se aplicó ningún cambio.';
  END IF;

  SELECT format_type(a.atttypid, a.atttypmod)
    INTO v_empresas_id_type
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'empresas'
    AND a.attname = 'id'
    AND a.attnum > 0
    AND NOT a.attisdropped;

  IF v_empresas_id_type IS NULL THEN
    RAISE EXCEPTION 'No se pudo leer el tipo de empresas.id. No se aplicó ningún cambio.';
  END IF;

  EXECUTE format(
    'ALTER TABLE public.usuarios ADD COLUMN IF NOT EXISTS empresa_id %s REFERENCES public.empresas(id) ON DELETE SET NULL',
    v_empresas_id_type
  );
END $$;

CREATE INDEX IF NOT EXISTS usuarios_empresa_id_idx
  ON public.usuarios (empresa_id)
  WHERE empresa_id IS NOT NULL;

COMMENT ON COLUMN public.usuarios.empresa_id IS
  'Empresa en la que se registró la cuenta. El contrato lo asigna quien aprueba. Los usuarios existentes quedan vacíos.';

CREATE TABLE IF NOT EXISTS public.registro_codigo_intentos (
  origen text PRIMARY KEY,
  fallos integer NOT NULL DEFAULT 0,
  bloqueado_hasta timestamptz,
  actualizado_en timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.registro_codigo_intentos IS
  'Intentos fallidos de código de acceso, por origen. No guarda el código escrito.';

NOTIFY pgrst, 'reload schema';
