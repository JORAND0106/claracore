-- Confirmación del aviso diario del informe de validaciones.
-- Una fila por usuario, contrato y ventana (día Colombia 09:00).
-- Aditivo y re-ejecutable. No modifica informe_periodico_copia (registro de copia).

CREATE TABLE IF NOT EXISTS public.informe_periodico_aviso (
  id            bigserial PRIMARY KEY,
  usuario_id    integer NOT NULL REFERENCES public.usuarios(id) ON DELETE CASCADE,
  contrato_id   integer NOT NULL REFERENCES public.contratos(id) ON DELETE CASCADE,
  slot_id       text NOT NULL,
  slot_fecha    date NOT NULL,
  slot_hora     text NOT NULL,
  confirmado_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT informe_periodico_aviso_slot_id_fmt
    CHECK (slot_id ~ '^\d{4}-\d{2}-\d{2}_[0-9]{4}$'),
  CONSTRAINT informe_periodico_aviso_usuario_contrato_slot_unique
    UNIQUE (usuario_id, contrato_id, slot_id)
);

CREATE INDEX IF NOT EXISTS idx_informe_periodico_aviso_usuario
  ON public.informe_periodico_aviso (usuario_id, contrato_id, slot_id);

COMMENT ON TABLE public.informe_periodico_aviso IS
  'Aviso diario del informe de validaciones confirmado por el usuario (OK o cierre). Una vez por contrato y día Colombia.';

COMMENT ON COLUMN public.informe_periodico_aviso.slot_id IS
  'Ventana del día en hora Colombia, p. ej. 2027-01-04_0900.';

ALTER TABLE public.informe_periodico_aviso ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS informe_periodico_aviso_service_all ON public.informe_periodico_aviso;
-- Sin políticas para anon/authenticated: acceso vía backend (service_role).

NOTIFY pgrst, 'reload schema';
