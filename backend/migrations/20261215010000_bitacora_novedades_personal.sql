-- Bitácora: novedades de personal (ausentismo, permisos, vacaciones, etc.) sin horario.

ALTER TABLE public.seguimiento_bitacora_entrada
  ADD COLUMN IF NOT EXISTS novedades_personal jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.seguimiento_bitacora_entrada.novedades_personal IS
  'Novedades del día (ausentismo/permisos/vacaciones/etc.) sin horario. No cuentan como presentes ni generan HE.';

NOTIFY pgrst, 'reload schema';
