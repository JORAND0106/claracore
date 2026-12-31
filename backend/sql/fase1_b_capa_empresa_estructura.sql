-- =============================================================================
-- Fase 1 · Script B · SOLO AGREGA estructura
-- Capa Empresa por encima de los contratos.
--
-- Qué hace:
--   · Crea public.empresas
--   · Crea public.empresa_empleadores
--   · Agrega public.contratos.empresa_id, vacío en todos los contratos actuales
--
-- Qué no hace:
--   · No crea empresas
--   · No asigna ningún contrato a una empresa
--   · No modifica, mueve ni borra filas existentes
--   · No cambia usuarios, permisos, RRHH ni el comportamiento actual
--
-- Se puede ejecutar más de una vez. Si un objeto ya existe, lo deja como está.
--
-- Cómo ejecutarlo:
--   1. Ejecutar primero el Script A y pegar el resultado en el chat
--   2. Supabase → proyecto de ClaraCore → SQL Editor → New query
--   3. Pegar TODO este archivo
--   4. Run
--   5. El resultado esperado es la consulta final de verificación:
--      tablas empresas y empresa_empleadores presentes,
--      columna contratos.empresa_id presente,
--      contratos_con_empresa = 0
--
-- No pegar este script en el mismo editor junto con otro script.
-- =============================================================================

DO $$
DECLARE
  v_usuarios_id_type text;
  v_contratos_id_type text;
  v_empresas_id_type text;
BEGIN
  IF to_regclass('public.contratos') IS NULL THEN
    RAISE EXCEPTION 'No existe public.contratos. No se aplicó ningún cambio.';
  END IF;
  IF to_regclass('public.usuarios') IS NULL THEN
    RAISE EXCEPTION 'No existe public.usuarios. No se aplicó ningún cambio.';
  END IF;

  SELECT format_type(a.atttypid, a.atttypmod)
    INTO v_usuarios_id_type
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'usuarios'
    AND a.attname = 'id'
    AND a.attnum > 0
    AND NOT a.attisdropped;

  SELECT format_type(a.atttypid, a.atttypmod)
    INTO v_contratos_id_type
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'contratos'
    AND a.attname = 'id'
    AND a.attnum > 0
    AND NOT a.attisdropped;

  IF v_usuarios_id_type IS NULL OR v_contratos_id_type IS NULL THEN
    RAISE EXCEPTION 'No se pudo leer el tipo de usuarios.id o contratos.id. No se aplicó ningún cambio.';
  END IF;

  -- ── Empresas ──────────────────────────────────────────────────────────────
  IF to_regclass('public.empresas') IS NULL THEN
    EXECUTE format(
      'CREATE TABLE public.empresas (
         id bigserial PRIMARY KEY,
         nombre text NOT NULL,
         logo_url text,
         administrador_usuario_id %s REFERENCES public.usuarios(id) ON DELETE SET NULL,
         created_at timestamptz NOT NULL DEFAULT now(),
         created_by %s REFERENCES public.usuarios(id) ON DELETE SET NULL,
         updated_at timestamptz,
         CONSTRAINT empresas_nombre_chk CHECK (char_length(btrim(nombre)) >= 1)
       )',
      v_usuarios_id_type,
      v_usuarios_id_type
    );
  END IF;

  -- Si la tabla ya existía de una ejecución anterior, completar columnas faltantes.
  EXECUTE format(
    'ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS nombre text'
  );
  EXECUTE 'ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS logo_url text';
  EXECUTE format(
    'ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS administrador_usuario_id %s',
    v_usuarios_id_type
  );
  EXECUTE 'ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now()';
  EXECUTE format(
    'ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS created_by %s',
    v_usuarios_id_type
  );
  EXECUTE 'ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS updated_at timestamptz';

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'empresas_nombre_chk'
  ) THEN
    ALTER TABLE public.empresas
      ADD CONSTRAINT empresas_nombre_chk CHECK (char_length(btrim(nombre)) >= 1);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'empresas'
      AND con.contype = 'f'
      AND pg_get_constraintdef(con.oid) ILIKE '%administrador_usuario_id%'
  ) THEN
    EXECUTE format(
      'ALTER TABLE public.empresas
         ADD CONSTRAINT empresas_administrador_usuario_id_fkey
         FOREIGN KEY (administrador_usuario_id)
         REFERENCES public.usuarios(id)
         ON DELETE SET NULL'
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'empresas'
      AND con.contype = 'f'
      AND pg_get_constraintdef(con.oid) ILIKE '%created_by%'
  ) THEN
    EXECUTE format(
      'ALTER TABLE public.empresas
         ADD CONSTRAINT empresas_created_by_fkey
         FOREIGN KEY (created_by)
         REFERENCES public.usuarios(id)
         ON DELETE SET NULL'
    );
  END IF;

  CREATE UNIQUE INDEX IF NOT EXISTS empresas_nombre_uq
    ON public.empresas (lower(btrim(nombre)));

  CREATE INDEX IF NOT EXISTS empresas_administrador_idx
    ON public.empresas (administrador_usuario_id)
    WHERE administrador_usuario_id IS NOT NULL;

  COMMENT ON TABLE public.empresas IS
    'Capa Empresa por encima de los contratos. Distinta de usuarios.empresa_tipo (contratista, interventoría o subcontratista).';
  COMMENT ON COLUMN public.empresas.administrador_usuario_id IS
    'Usuario Administrador de la empresa. En la Fase 1 solo se registra; no cambia poderes actuales.';
  COMMENT ON COLUMN public.empresas.logo_url IS
    'Logo opcional de la empresa.';

  SELECT format_type(a.atttypid, a.atttypmod)
    INTO v_empresas_id_type
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'empresas'
    AND a.attname = 'id'
    AND a.attnum > 0
    AND NOT a.attisdropped;

  -- ── Empleadores de la empresa ─────────────────────────────────────────────
  IF to_regclass('public.empresa_empleadores') IS NULL THEN
    EXECUTE format(
      'CREATE TABLE public.empresa_empleadores (
         id bigserial PRIMARY KEY,
         empresa_id %s NOT NULL REFERENCES public.empresas(id) ON DELETE RESTRICT,
         nombre text NOT NULL,
         nit text NOT NULL,
         created_at timestamptz NOT NULL DEFAULT now(),
         created_by %s REFERENCES public.usuarios(id) ON DELETE SET NULL,
         updated_at timestamptz,
         CONSTRAINT empresa_empleadores_nombre_chk CHECK (char_length(btrim(nombre)) >= 1),
         CONSTRAINT empresa_empleadores_nit_chk CHECK (char_length(btrim(nit)) >= 1)
       )',
      v_empresas_id_type,
      v_usuarios_id_type
    );
  END IF;

  EXECUTE format(
    'ALTER TABLE public.empresa_empleadores ADD COLUMN IF NOT EXISTS empresa_id %s',
    v_empresas_id_type
  );
  EXECUTE 'ALTER TABLE public.empresa_empleadores ADD COLUMN IF NOT EXISTS nombre text';
  EXECUTE 'ALTER TABLE public.empresa_empleadores ADD COLUMN IF NOT EXISTS nit text';
  EXECUTE 'ALTER TABLE public.empresa_empleadores ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now()';
  EXECUTE format(
    'ALTER TABLE public.empresa_empleadores ADD COLUMN IF NOT EXISTS created_by %s',
    v_usuarios_id_type
  );
  EXECUTE 'ALTER TABLE public.empresa_empleadores ADD COLUMN IF NOT EXISTS updated_at timestamptz';

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'empresa_empleadores'
      AND con.contype = 'f'
      AND pg_get_constraintdef(con.oid) ILIKE '%empresa_id%'
  ) THEN
    EXECUTE format(
      'ALTER TABLE public.empresa_empleadores
         ADD CONSTRAINT empresa_empleadores_empresa_id_fkey
         FOREIGN KEY (empresa_id)
         REFERENCES public.empresas(id)
         ON DELETE RESTRICT'
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'empresa_empleadores'
      AND con.contype = 'f'
      AND pg_get_constraintdef(con.oid) ILIKE '%created_by%'
  ) THEN
    EXECUTE format(
      'ALTER TABLE public.empresa_empleadores
         ADD CONSTRAINT empresa_empleadores_created_by_fkey
         FOREIGN KEY (created_by)
         REFERENCES public.usuarios(id)
         ON DELETE SET NULL'
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'empresa_empleadores_nombre_chk'
  ) THEN
    ALTER TABLE public.empresa_empleadores
      ADD CONSTRAINT empresa_empleadores_nombre_chk CHECK (char_length(btrim(nombre)) >= 1);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'empresa_empleadores_nit_chk'
  ) THEN
    ALTER TABLE public.empresa_empleadores
      ADD CONSTRAINT empresa_empleadores_nit_chk CHECK (char_length(btrim(nit)) >= 1);
  END IF;

  CREATE UNIQUE INDEX IF NOT EXISTS empresa_empleadores_nit_uq
    ON public.empresa_empleadores (empresa_id, lower(btrim(nit)));

  CREATE INDEX IF NOT EXISTS empresa_empleadores_empresa_idx
    ON public.empresa_empleadores (empresa_id);

  COMMENT ON TABLE public.empresa_empleadores IS
    'Empleadores de una empresa. Cada uno tiene su propio NIT para nómina y certificados laborales.';
  COMMENT ON COLUMN public.empresa_empleadores.nit IS
    'NIT del empleador. Único dentro de la misma empresa.';

  -- ── Vínculo opcional contrato → empresa ───────────────────────────────────
  -- Columna nueva y vacía. Los contratos actuales quedan con empresa_id NULL.
  EXECUTE format(
    'ALTER TABLE public.contratos ADD COLUMN IF NOT EXISTS empresa_id %s',
    v_empresas_id_type
  );

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'contratos'
      AND con.contype = 'f'
      AND pg_get_constraintdef(con.oid) ILIKE '%empresa_id%'
  ) THEN
    EXECUTE format(
      'ALTER TABLE public.contratos
         ADD CONSTRAINT contratos_empresa_id_fkey
         FOREIGN KEY (empresa_id)
         REFERENCES public.empresas(id)
         ON DELETE RESTRICT'
    );
  END IF;

  CREATE INDEX IF NOT EXISTS contratos_empresa_id_idx
    ON public.contratos (empresa_id)
    WHERE empresa_id IS NOT NULL;

  COMMENT ON COLUMN public.contratos.empresa_id IS
    'Empresa a la que pertenece el contrato. NULL = contrato sin empresa; se comporta como hoy. Un contrato pertenece a una sola empresa.';

  -- ── Seguridad de las tablas nuevas ────────────────────────────────────────
  -- El backend entra con service_role. anon y authenticated no reciben acceso directo.
  ALTER TABLE public.empresas ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.empresa_empleadores ENABLE ROW LEVEL SECURITY;

  REVOKE ALL ON TABLE public.empresas FROM PUBLIC, anon, authenticated;
  REVOKE ALL ON TABLE public.empresa_empleadores FROM PUBLIC, anon, authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.empresas TO service_role;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.empresa_empleadores TO service_role;
  GRANT USAGE, SELECT ON SEQUENCE public.empresas_id_seq TO service_role;
  GRANT USAGE, SELECT ON SEQUENCE public.empresa_empleadores_id_seq TO service_role;
END $$;

NOTIFY pgrst, 'reload schema';

-- Verificación de solo lectura. No modifica nada.
SELECT
  to_regclass('public.empresas') IS NOT NULL AS tabla_empresas,
  to_regclass('public.empresa_empleadores') IS NOT NULL AS tabla_empresa_empleadores,
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'contratos'
      AND column_name = 'empresa_id'
  ) AS columna_contratos_empresa_id,
  (SELECT COUNT(*) FROM public.empresas) AS empresas_creadas,
  (SELECT COUNT(*) FROM public.empresa_empleadores) AS empleadores_creados,
  (SELECT COUNT(*) FROM public.contratos WHERE empresa_id IS NOT NULL) AS contratos_con_empresa,
  (SELECT COUNT(*) FROM public.contratos WHERE empresa_id IS NULL) AS contratos_sin_empresa;
