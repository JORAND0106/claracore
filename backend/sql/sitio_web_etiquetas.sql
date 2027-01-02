-- ClaraCore — Textos fijos editables de la página institucional.
-- Aditivo y re-ejecutable. No modifica textos ni otros datos ya publicados.
-- Un objeto vacío conserva los textos actuales de la página.

ALTER TABLE public.sitio_web_config
  ADD COLUMN IF NOT EXISTS etiquetas jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.sitio_web_config.etiquetas IS
  'Títulos, botones y secciones de la página. Vacío significa el texto original.';

NOTIFY pgrst, 'reload schema';
