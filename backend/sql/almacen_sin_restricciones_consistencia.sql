-- Almacén sin restricciones de consistencia (por contrato).
-- Activa excepciones de entrada↔salida; default false en todos.
-- Seed: solo contrato_id = 3 (Silvania / ICCU-CTO-1614-2025).

ALTER TABLE public.almacen_config
  ADD COLUMN IF NOT EXISTS sin_restricciones_consistencia boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.almacen_config.sin_restricciones_consistencia IS
  'Si true, permite salidas sin entrada / sobre stock y entradas sobre saldo OC; marca Por regularizar.';

ALTER TABLE public.almacen_entrada
  ADD COLUMN IF NOT EXISTS por_regularizar boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS por_regularizar_motivos text,
  ADD COLUMN IF NOT EXISTS regularizado_at timestamptz,
  ADD COLUMN IF NOT EXISTS regularizado_por bigint;

COMMENT ON COLUMN public.almacen_entrada.por_regularizar IS
  'Registro que saltó una regla de consistencia (entrada sin OC / supera saldo OC).';

CREATE INDEX IF NOT EXISTS idx_almacen_entrada_por_regularizar
  ON public.almacen_entrada (contrato_id)
  WHERE por_regularizar = true;

ALTER TABLE public.almacen_salida
  ADD COLUMN IF NOT EXISTS por_regularizar boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS por_regularizar_motivos text,
  ADD COLUMN IF NOT EXISTS regularizado_at timestamptz,
  ADD COLUMN IF NOT EXISTS regularizado_por bigint,
  ADD COLUMN IF NOT EXISTS material_descripcion text,
  ADD COLUMN IF NOT EXISTS unidad text,
  ADD COLUMN IF NOT EXISTS insumo_id bigint,
  ADD COLUMN IF NOT EXISTS presupuesto_id bigint;

-- Permitir salida sin línea de entrada (solo con flag de contrato activo en la app).
ALTER TABLE public.almacen_salida
  ALTER COLUMN entrada_item_id DROP NOT NULL;

COMMENT ON COLUMN public.almacen_salida.por_regularizar IS
  'Salida sin entrada previa o que supera lo recibido/stock.';
COMMENT ON COLUMN public.almacen_salida.material_descripcion IS
  'Material denormalizado cuando la salida no tiene entrada_item_id.';

CREATE INDEX IF NOT EXISTS idx_almacen_salida_por_regularizar
  ON public.almacen_salida (contrato_id)
  WHERE por_regularizar = true;

-- Activar solo en contrato 3 (no hardcode en lógica de negocio).
INSERT INTO public.almacen_config (contrato_id, cotizaciones_minimas, dias_alerta_vencimiento, sin_restricciones_consistencia)
VALUES (3, 3, 30, true)
ON CONFLICT (contrato_id) DO UPDATE
  SET sin_restricciones_consistencia = true;

NOTIFY pgrst, 'reload schema';
