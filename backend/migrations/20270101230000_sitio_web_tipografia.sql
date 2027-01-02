-- ClaraCore — Tamaños de letra de la página institucional.
-- Aditivo y re-ejecutable. No modifica textos, fotos ni otros datos ya cargados.

ALTER TABLE public.sitio_web_config
  ADD COLUMN IF NOT EXISTS tipografia jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS tipografia_borrador jsonb;

COMMENT ON COLUMN public.sitio_web_config.tipografia IS
  'Niveles publicados de tamaño: marca, titular, frase, seccion, contenido, tarjeta.';
COMMENT ON COLUMN public.sitio_web_config.tipografia_borrador IS
  'Borrador de tipografía visible solo en la vista previa del Desarrollador.';

NOTIFY pgrst, 'reload schema';
