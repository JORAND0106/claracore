-- Preoperacional diario estructurado por equipo en Bitácora (checklist + calificación).
-- Conserva preoperacionales (adjuntos legacy/escáner).

ALTER TABLE public.seguimiento_bitacora_equipo_uso
  ADD COLUMN IF NOT EXISTS preoperacional jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.seguimiento_bitacora_equipo_uso.preoperacional IS
  'Checklist preoperacional del día: respuestas, fotos por ítem, calificación (apto/rechazado).';

NOTIFY pgrst, 'reload schema';
