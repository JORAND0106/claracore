-- Vista predeterminada de SicoeObra por usuario (Por reporte | Ejecución consolidada).
-- Idempotente. Cruza dispositivos vía /usuarios/me.

ALTER TABLE public.usuarios
  ADD COLUMN IF NOT EXISTS sicoe_obra_vista_default text;

ALTER TABLE public.usuarios
  ADD COLUMN IF NOT EXISTS sicoe_obra_vista_prompt_done boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'usuarios_sicoe_obra_vista_default_check'
  ) THEN
    ALTER TABLE public.usuarios
      ADD CONSTRAINT usuarios_sicoe_obra_vista_default_check
      CHECK (
        sicoe_obra_vista_default IS NULL
        OR sicoe_obra_vista_default IN ('reportes', 'ejecucion_consolidada')
      );
  END IF;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

COMMENT ON COLUMN public.usuarios.sicoe_obra_vista_default IS
  'Vista inicial de SicoeObra: reportes | ejecucion_consolidada. NULL = Por reporte si el prompt ya se cerró.';

COMMENT ON COLUMN public.usuarios.sicoe_obra_vista_prompt_done IS
  'true cuando el usuario ya eligió o cerró la pregunta de vista predeterminada.';
