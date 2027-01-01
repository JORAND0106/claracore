-- ClaraCore — Video de portada, imagen de portada del video e imagen para compartir.
-- Aditivo y re-ejecutable. No modifica textos, servicios, contactos ni fotos ya cargados.

ALTER TABLE public.sitio_web_config
  ADD COLUMN IF NOT EXISTS video_url text,
  ADD COLUMN IF NOT EXISTS video_blob text,
  ADD COLUMN IF NOT EXISTS video_poster_url text,
  ADD COLUMN IF NOT EXISTS video_poster_blob text,
  ADD COLUMN IF NOT EXISTS video_publicado boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS og_image_url text,
  ADD COLUMN IF NOT EXISTS og_image_blob text;

COMMENT ON COLUMN public.sitio_web_config.video_url IS
  'URL pública del video promocional. Solo se entrega al público si video_publicado es verdadero.';
COMMENT ON COLUMN public.sitio_web_config.og_image_url IS
  'Imagen de vista previa al compartir el enlace. Si está vacía se usa la imagen institucional por defecto.';

NOTIFY pgrst, 'reload schema';
