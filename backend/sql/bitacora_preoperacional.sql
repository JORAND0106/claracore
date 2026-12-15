-- Mirror: preoperacional jsonb en seguimiento_bitacora_equipo_uso
ALTER TABLE public.seguimiento_bitacora_equipo_uso
  ADD COLUMN IF NOT EXISTS preoperacional jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.seguimiento_bitacora_equipo_uso.preoperacional IS
  'Checklist preoperacional del día: respuestas, fotos por ítem, calificación (apto/rechazado).';

NOTIFY pgrst, 'reload schema';
