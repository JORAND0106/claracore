-- Carga masiva matricial de horarios (solo Desarrollador).
-- Marca diarios creados por la herramienta y guarda el respaldo para deshacer.

ALTER TABLE public.seguimiento_bitacora_entrada
  ADD COLUMN IF NOT EXISTS creada_por_carga_masiva boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.seguimiento_bitacora_entrada.creada_por_carga_masiva IS
  'True si el Reporte Diario fue creado por la carga masiva de horarios (rol Desarrollador).';

CREATE TABLE IF NOT EXISTS public.seguimiento_bitacora_carga_horarios (
  id               bigserial PRIMARY KEY,
  contrato_id      integer NOT NULL REFERENCES public.contratos(id) ON DELETE CASCADE,
  usuario_id       integer REFERENCES public.usuarios(id) ON DELETE SET NULL,
  usuario_nombre   text,
  empresa_key      text NOT NULL DEFAULT '',
  empresa_nombre   text NOT NULL DEFAULT '',
  fecha_desde      date NOT NULL,
  fecha_hasta      date NOT NULL,
  carga_id         text NOT NULL,
  respaldo         jsonb NOT NULL DEFAULT '{}'::jsonb,
  aplicado         jsonb NOT NULL DEFAULT '{}'::jsonb,
  resumen          jsonb NOT NULL DEFAULT '{}'::jsonb,
  deshecho         boolean NOT NULL DEFAULT false,
  deshecho_en      timestamptz,
  deshecho_por     integer,
  created_at       timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.seguimiento_bitacora_carga_horarios IS
  'Respaldo de la última carga masiva de horarios de Bitácora, para deshacer.';

CREATE INDEX IF NOT EXISTS idx_seg_bitacora_carga_horarios_contrato
  ON public.seguimiento_bitacora_carga_horarios (contrato_id, created_at DESC);

NOTIFY pgrst, 'reload schema';
