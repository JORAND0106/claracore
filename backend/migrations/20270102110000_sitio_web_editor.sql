-- ClaraCore — Borrador del editor visual del sitio web.
-- Aditivo y re-ejecutable. No copia ni modifica el contenido ya publicado.

ALTER TABLE public.sitio_web_config
  ADD COLUMN IF NOT EXISTS borrador jsonb;

COMMENT ON COLUMN public.sitio_web_config.borrador IS
  'Borrador del editor visual. El público no lo lee. Se aplica solo al publicar.';

NOTIFY pgrst, 'reload schema';
