-- ClaraCore — Sitio web institucional (contenido editable).
-- Aditivo y re-ejecutable. No modifica tablas ni datos de otros módulos.
-- Semilla: solo inserta los textos y servicios que ya muestra la página pública,
-- y únicamente si la tabla correspondiente está vacía. No carga fotos.

CREATE TABLE IF NOT EXISTS public.sitio_web_config (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  seo_titulo text NOT NULL DEFAULT 'ClaraCore | Gestión inteligente de contratos de construcción',
  seo_descripcion text NOT NULL DEFAULT 'ClaraCore Solutions S.A.S. es una empresa colombiana de tecnología para la construcción. Gestión inteligente de contratos de obra: control técnico, financiero y documental, con información confiable y trazable.',
  portada_kicker text NOT NULL DEFAULT 'ClaraCore Solutions S.A.S.',
  portada_titulo text NOT NULL DEFAULT 'Gestión inteligente de contratos de construcción',
  portada_frase text NOT NULL DEFAULT 'Control técnico, financiero y documental de cada contrato de obra, con información confiable y trazable.',
  quienes_somos text NOT NULL DEFAULT 'ClaraCore Solutions S.A.S. es una empresa colombiana de tecnología para la construcción. Nació en la obra, de la mano de profesionales con experiencia en topografía y control de costos en proyectos de infraestructura, para resolver una necesidad real: tener el control técnico, financiero y documental de cada contrato, con información confiable y trazable.',
  mision text NOT NULL DEFAULT 'Facilitar el control técnico, financiero y documental de los contratos de obra, entregando a contratistas, interventorías y entidades información confiable, trazable y oportuna para la toma de decisiones.',
  vision text NOT NULL DEFAULT 'Ser la plataforma de referencia en Colombia para la gestión y el control de contratos de obra, reconocida por su rigor, su trazabilidad y su facilidad de uso.',
  servicios_intro text NOT NULL DEFAULT 'Acompañamos el contrato de obra con una visión integral, desde el control técnico hasta el soporte documental.',
  contacto_intro text NOT NULL DEFAULT 'Para información institucional, escriba al correo de contacto de ClaraCore.',
  pie_texto text NOT NULL DEFAULT 'ClaraCore Solutions S.A.S. Todos los derechos reservados.',
  clientes_activo boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sitio_web_slider (
  id bigserial PRIMARY KEY,
  blob_path text NOT NULL,
  url text NOT NULL,
  thumb_url text,
  texto text,
  orden integer NOT NULL DEFAULT 0,
  activo boolean NOT NULL DEFAULT true,
  publicado boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sitio_web_servicios (
  id bigserial PRIMARY KEY,
  nombre text NOT NULL,
  resumen text NOT NULL DEFAULT '',
  icono text NOT NULL DEFAULT 'generico',
  orden integer NOT NULL DEFAULT 0,
  visible boolean NOT NULL DEFAULT true,
  publicado boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sitio_web_lineas (
  id bigserial PRIMARY KEY,
  servicio_id bigint NOT NULL REFERENCES public.sitio_web_servicios(id) ON DELETE CASCADE,
  nombre text NOT NULL,
  descripcion text NOT NULL DEFAULT '',
  orden integer NOT NULL DEFAULT 0,
  visible boolean NOT NULL DEFAULT true,
  publicado boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sitio_web_fotos (
  id bigserial PRIMARY KEY,
  ambito text NOT NULL CHECK (ambito IN ('servicio', 'linea')),
  ambito_id bigint NOT NULL,
  blob_path text NOT NULL,
  url text NOT NULL,
  thumb_url text,
  orden integer NOT NULL DEFAULT 0,
  activo boolean NOT NULL DEFAULT true,
  publicado boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sitio_web_contactos (
  id bigserial PRIMARY KEY,
  tipo text NOT NULL CHECK (tipo IN ('correo', 'telefono', 'whatsapp', 'direccion', 'red')),
  etiqueta text NOT NULL DEFAULT '',
  valor text NOT NULL,
  orden integer NOT NULL DEFAULT 0,
  visible boolean NOT NULL DEFAULT true,
  publicado boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sitio_web_clientes (
  id bigserial PRIMARY KEY,
  blob_path text NOT NULL,
  url text NOT NULL,
  thumb_url text,
  orden integer NOT NULL DEFAULT 0,
  activo boolean NOT NULL DEFAULT true,
  publicado boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sitio_web_slider_orden_idx ON public.sitio_web_slider (orden, id);
CREATE INDEX IF NOT EXISTS sitio_web_servicios_orden_idx ON public.sitio_web_servicios (orden, id);
CREATE INDEX IF NOT EXISTS sitio_web_lineas_servicio_idx ON public.sitio_web_lineas (servicio_id, orden, id);
CREATE INDEX IF NOT EXISTS sitio_web_fotos_ambito_idx ON public.sitio_web_fotos (ambito, ambito_id, orden, id);
CREATE INDEX IF NOT EXISTS sitio_web_contactos_orden_idx ON public.sitio_web_contactos (orden, id);
CREATE INDEX IF NOT EXISTS sitio_web_clientes_orden_idx ON public.sitio_web_clientes (orden, id);

ALTER TABLE public.sitio_web_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sitio_web_slider ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sitio_web_servicios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sitio_web_lineas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sitio_web_fotos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sitio_web_contactos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sitio_web_clientes ENABLE ROW LEVEL SECURITY;

INSERT INTO public.sitio_web_config (id)
SELECT 1
WHERE NOT EXISTS (SELECT 1 FROM public.sitio_web_config WHERE id = 1);

INSERT INTO public.sitio_web_servicios (nombre, resumen, icono, orden, visible, publicado)
SELECT v.nombre, v.resumen, v.icono, v.orden, true, true
FROM (
  VALUES
    ('Control de obra ejecutada', 'Seguimiento de lo ejecutado en obra, con validación por niveles para sostener un control ordenado del contrato.', 'obra', 1),
    ('Presupuesto y programación', 'Organización del presupuesto y de la programación de obra, para alinear el plan técnico con el avance del contrato.', 'presupuesto', 2),
    ('Seguimiento y reportes', 'Información de seguimiento y reportes oportunos, pensados para contratistas, interventorías y entidades.', 'seguimiento', 3),
    ('Topografía y campo', 'Herramientas de topografía y de campo que acompañan el trabajo técnico en el sitio de la obra.', 'topografia', 4),
    ('Documentos y almacén', 'Gestión documental y de almacén, para conservar el soporte del contrato con trazabilidad.', 'documentos', 5)
) AS v(nombre, resumen, icono, orden)
WHERE NOT EXISTS (SELECT 1 FROM public.sitio_web_servicios);

INSERT INTO public.sitio_web_contactos (tipo, etiqueta, valor, orden, visible, publicado)
SELECT 'correo', 'Contacto', 'contactenos@claracore.co', 1, true, true
WHERE NOT EXISTS (SELECT 1 FROM public.sitio_web_contactos);

NOTIFY pgrst, 'reload schema';
