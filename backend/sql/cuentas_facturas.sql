-- ClaraCore — Cuentas y Facturas (submódulo de Caja Menor, por contrato)
-- Idempotente. Ejecutar en Supabase SQL Editor si la migración no corre sola.
-- No comparte lógica con contabilidad_*. Sí usa la base única caja_menor_tercero.

INSERT INTO public.funciones (codigo, nombre, modulo)
SELECT 'CTAFAC', 'Cuentas y Facturas', 'Caja Menor'
WHERE NOT EXISTS (
  SELECT 1 FROM public.funciones f
  WHERE upper(trim(coalesce(f.codigo, ''))) = 'CTAFAC'
     OR lower(trim(coalesce(f.nombre, ''))) = 'cuentas y facturas'
);

DO $$
DECLARE
  fid integer;
  cid integer;
  nombre text;
BEGIN
  SELECT f.id INTO fid
  FROM public.funciones f
  WHERE upper(trim(coalesce(f.codigo, ''))) = 'CTAFAC'
     OR lower(trim(coalesce(f.nombre, ''))) = 'cuentas y facturas'
  ORDER BY f.id
  LIMIT 1;
  IF fid IS NULL THEN
    RETURN;
  END IF;

  FOR cid, nombre IN
    SELECT c.id, lower(regexp_replace(
      translate(trim(coalesce(c.nombre, '')), 'ÁÉÍÓÚÜáéíóúü', 'AEIOUUaeiouu'),
      '\s+', ' ', 'g'
    ))
    FROM public.cargos c
  LOOP
    IF nombre = 'desarrollador' THEN
      INSERT INTO public.permisos (cargo_id, funcion_id, contrato_id, ver, crear, editar, eliminar, validar, exportar)
      SELECT cid, fid, NULL, true, true, true, true, true, true
      WHERE NOT EXISTS (
        SELECT 1 FROM public.permisos p
        WHERE p.cargo_id = cid AND p.funcion_id = fid AND p.contrato_id IS NULL
      );
    ELSIF nombre = 'administrador' THEN
      UPDATE public.permisos SET ver = true
      WHERE cargo_id = cid AND funcion_id = fid;
      INSERT INTO public.permisos (cargo_id, funcion_id, contrato_id, ver, crear, editar, eliminar, validar, exportar)
      SELECT cid, fid, NULL, true, false, false, false, false, false
      WHERE NOT EXISTS (
        SELECT 1 FROM public.permisos p
        WHERE p.cargo_id = cid AND p.funcion_id = fid AND p.contrato_id IS NULL
      );
    END IF;
  END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS public.cuentas_facturas_tipo (
  id          bigserial PRIMARY KEY,
  contrato_id integer NOT NULL REFERENCES public.contratos(id) ON DELETE CASCADE,
  nombre      text NOT NULL,
  activo      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  integer REFERENCES public.usuarios(id) ON DELETE SET NULL,
  updated_at  timestamptz,
  updated_by  integer REFERENCES public.usuarios(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.cuentas_facturas_tipo_anexo (
  id             bigserial PRIMARY KEY,
  contrato_id    integer NOT NULL REFERENCES public.contratos(id) ON DELETE CASCADE,
  tipo_id        bigint NOT NULL REFERENCES public.cuentas_facturas_tipo(id) ON DELETE CASCADE,
  nombre         text NOT NULL,
  obligatorio    boolean NOT NULL DEFAULT true,
  vigencia_dias  integer,
  orden          integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.cuentas_facturas_ficha (
  id              bigserial PRIMARY KEY,
  contrato_id     integer NOT NULL REFERENCES public.contratos(id) ON DELETE CASCADE,
  documento_norm  text NOT NULL,
  nombre_norm     text NOT NULL,
  nombre          text NOT NULL,
  blob            text,
  mime            text,
  archivo_nombre  text,
  cargado_en      timestamptz,
  vigencia_dias   integer,
  created_by      integer REFERENCES public.usuarios(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cf_ficha
  ON public.cuentas_facturas_ficha (contrato_id, documento_norm, nombre_norm);

CREATE TABLE IF NOT EXISTS public.cuentas_facturas_radicado (
  id                      bigserial PRIMARY KEY,
  contrato_id             integer NOT NULL REFERENCES public.contratos(id) ON DELETE CASCADE,
  consecutivo             integer NOT NULL CHECK (consecutivo > 0),
  estado                  text NOT NULL DEFAULT 'radicado'
                          CHECK (estado IN ('radicado', 'validado', 'aprobado', 'devuelto')),
  tipo_id                 bigint REFERENCES public.cuentas_facturas_tipo(id) ON DELETE SET NULL,
  tipo_nombre             text NOT NULL,
  fecha_radicacion        timestamptz NOT NULL DEFAULT now(),
  fecha_documento         date NOT NULL,
  numero_documento        text NOT NULL,
  documento_norm          text NOT NULL,
  documento_display       text,
  tercero_id              bigint REFERENCES public.caja_menor_tercero(id) ON DELETE SET NULL,
  razon_social            text NOT NULL,
  descripcion             text NOT NULL,
  observaciones           text,
  valor_bruto             numeric(18,2) NOT NULL DEFAULT 0,
  iva                     numeric(18,2) NOT NULL DEFAULT 0,
  retenciones             numeric(18,2) NOT NULL DEFAULT 0,
  impuesto_consumo        numeric(18,2) NOT NULL DEFAULT 0,
  otros_deducibles        numeric(18,2) NOT NULL DEFAULT 0,
  valor_neto              numeric(18,2) NOT NULL,
  fecha_limite_pago       date,
  archivo_blob            text,
  archivo_mime            text,
  archivo_nombre          text,
  autorizacion_blob       text,
  radicado_por            integer REFERENCES public.usuarios(id) ON DELETE SET NULL,
  radicado_nombre         text,
  validado_por            integer REFERENCES public.usuarios(id) ON DELETE SET NULL,
  validado_en             timestamptz,
  validado_nombre         text,
  aprobado_por            integer REFERENCES public.usuarios(id) ON DELETE SET NULL,
  aprobado_en             timestamptz,
  aprobado_nombre         text,
  devuelto_por            integer REFERENCES public.usuarios(id) ON DELETE SET NULL,
  devuelto_en             timestamptz,
  observacion_devolucion  text,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz,
  updated_by              integer REFERENCES public.usuarios(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cf_radicado_consecutivo
  ON public.cuentas_facturas_radicado (contrato_id, consecutivo);

CREATE INDEX IF NOT EXISTS idx_cf_radicado_contrato
  ON public.cuentas_facturas_radicado (contrato_id, estado);

CREATE TABLE IF NOT EXISTS public.cuentas_facturas_anexo (
  id              bigserial PRIMARY KEY,
  contrato_id     integer NOT NULL REFERENCES public.contratos(id) ON DELETE CASCADE,
  radicado_id     bigint NOT NULL REFERENCES public.cuentas_facturas_radicado(id) ON DELETE CASCADE,
  tipo_anexo_id   bigint,
  nombre          text NOT NULL,
  obligatorio     boolean NOT NULL DEFAULT true,
  blob            text,
  mime            text,
  archivo_nombre  text,
  vence_en        date,
  desde_ficha     boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.cuentas_facturas_destinatario (
  id            bigserial PRIMARY KEY,
  contrato_id   integer NOT NULL REFERENCES public.contratos(id) ON DELETE CASCADE,
  radicado_id   bigint NOT NULL REFERENCES public.cuentas_facturas_radicado(id) ON DELETE CASCADE,
  usuario_id    integer NOT NULL REFERENCES public.usuarios(id) ON DELETE CASCADE,
  enviado_en    timestamptz NOT NULL DEFAULT now(),
  enviado_por   integer REFERENCES public.usuarios(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cf_destinatario
  ON public.cuentas_facturas_destinatario (radicado_id, usuario_id);

CREATE TABLE IF NOT EXISTS public.cuentas_facturas_soporte (
  id              bigserial PRIMARY KEY,
  contrato_id     integer NOT NULL REFERENCES public.contratos(id) ON DELETE CASCADE,
  radicado_id     bigint NOT NULL REFERENCES public.cuentas_facturas_radicado(id) ON DELETE CASCADE,
  nombre          text NOT NULL,
  blob            text,
  mime            text,
  archivo_nombre  text,
  cargado_en      timestamptz NOT NULL DEFAULT now(),
  cargado_por     integer REFERENCES public.usuarios(id) ON DELETE SET NULL,
  cargado_nombre  text
);

CREATE INDEX IF NOT EXISTS idx_cf_soporte_radicado
  ON public.cuentas_facturas_soporte (contrato_id, radicado_id);

CREATE TABLE IF NOT EXISTS public.cuentas_facturas_historial (
  id               bigserial PRIMARY KEY,
  contrato_id      integer NOT NULL REFERENCES public.contratos(id) ON DELETE CASCADE,
  radicado_id      bigint NOT NULL REFERENCES public.cuentas_facturas_radicado(id) ON DELETE CASCADE,
  accion           text NOT NULL,
  estado_anterior  text,
  estado_nuevo     text,
  observacion      text,
  usuario_id       integer,
  usuario_nombre   text,
  created_at       timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE
  t text;
  s text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'cuentas_facturas_tipo',
    'cuentas_facturas_tipo_anexo',
    'cuentas_facturas_ficha',
    'cuentas_facturas_radicado',
    'cuentas_facturas_anexo',
    'cuentas_facturas_destinatario',
    'cuentas_facturas_soporte',
    'cuentas_facturas_historial'
  ]
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', t);
  END LOOP;
  FOR s IN
    SELECT c.relname FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'S' AND c.relname LIKE 'cuentas_facturas%'
  LOOP
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE public.%I TO service_role', s);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
