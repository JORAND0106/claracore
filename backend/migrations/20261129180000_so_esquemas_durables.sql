-- Esquemas SicoeObra durables: nunca se borran; solo se desasignan.
-- Idempotente. schema_migrations_runner / CRITICAL.

CREATE TABLE IF NOT EXISTS public.so_esquemas (
  id bigserial PRIMARY KEY,
  contrato_id bigint NOT NULL,
  reporte_id bigint,
  esquema_id text NOT NULL,
  numero integer,
  nombre text,
  url text,
  scene jsonb,
  asignaciones jsonb NOT NULL DEFAULT '[]'::jsonb,
  sin_asignar boolean NOT NULL DEFAULT true,
  version_actual integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by text,
  updated_by text,
  -- Nunca se purga; deleted_at solo marca "reporte eliminado" / archivo lógico.
  deleted_at timestamptz,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE UNIQUE INDEX IF NOT EXISTS so_esquemas_contrato_esquema_uidx
  ON public.so_esquemas (contrato_id, esquema_id);

CREATE INDEX IF NOT EXISTS so_esquemas_reporte_idx
  ON public.so_esquemas (contrato_id, reporte_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS so_esquemas_sin_asignar_idx
  ON public.so_esquemas (contrato_id, reporte_id)
  WHERE sin_asignar = true AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.so_esquema_versiones (
  id bigserial PRIMARY KEY,
  contrato_id bigint NOT NULL,
  esquema_id text NOT NULL,
  version integer NOT NULL,
  numero integer,
  nombre text,
  url text,
  scene jsonb,
  asignaciones jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text,
  motivo text,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE UNIQUE INDEX IF NOT EXISTS so_esquema_versiones_uidx
  ON public.so_esquema_versiones (contrato_id, esquema_id, version);

CREATE INDEX IF NOT EXISTS so_esquema_versiones_esquema_idx
  ON public.so_esquema_versiones (contrato_id, esquema_id, version DESC);

-- PostgREST schema reload
NOTIFY pgrst, 'reload schema';
