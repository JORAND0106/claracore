-- Catálogo por contrato: área única de descuento por diámetro de tubería.
-- Idempotente. La aplica schema_migrations_runner cuando existe SUPABASE_DB_URL.

CREATE TABLE IF NOT EXISTS public.contrato_areas_descuento_tuberia (
  id bigserial PRIMARY KEY,
  contrato_id integer NOT NULL,
  diametro_label text NOT NULL,
  diametro_m numeric(12, 6),
  radio_exterior_m numeric(12, 6) NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('completo', 'medio')),
  es_filtro boolean NOT NULL DEFAULT false,
  area_exacta numeric(18, 8) NOT NULL,
  area_redondeada numeric(12, 2) NOT NULL,
  activo boolean NOT NULL DEFAULT true,
  created_by integer,
  updated_by integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT contrato_areas_descuento_tuberia_uq
    UNIQUE (contrato_id, diametro_label, tipo, es_filtro)
);

CREATE INDEX IF NOT EXISTS contrato_areas_descuento_tuberia_contrato_idx
  ON public.contrato_areas_descuento_tuberia (contrato_id, activo);

COMMENT ON TABLE public.contrato_areas_descuento_tuberia IS
  'Área de descuento de tubería por contrato: π·r² (o /2 si medio), floor a 2 dp; filtro mínimo 0,01 m².';

COMMENT ON COLUMN public.contrato_areas_descuento_tuberia.area_redondeada IS
  'Valor canónico aplicado en planillas, SicoeObra y memorias (floor decimal a 2 dp).';

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.contrato_areas_descuento_tuberia TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.contrato_areas_descuento_tuberia_id_seq TO service_role;

-- Vínculo opcional en registros (no modifica datos existentes).
ALTER TABLE public.so_registros
  ADD COLUMN IF NOT EXISTS descuento_tuberia_catalogo_id bigint;

ALTER TABLE public.so_registros
  ADD COLUMN IF NOT EXISTS descuento_tuberia_explicacion text;

CREATE INDEX IF NOT EXISTS so_registros_descuento_tuberia_catalogo_idx
  ON public.so_registros (descuento_tuberia_catalogo_id)
  WHERE descuento_tuberia_catalogo_id IS NOT NULL;

COMMENT ON COLUMN public.so_registros.descuento_tuberia_catalogo_id IS
  'FK lógica al catálogo de área de descuento de tubería del contrato.';
COMMENT ON COLUMN public.so_registros.descuento_tuberia_explicacion IS
  'Explicación auto-generada del cálculo de área; el usuario no la edita.';

NOTIFY pgrst, 'reload schema';
