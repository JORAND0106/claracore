/** Contenido visible hoy en la página institucional. Se usa si el API aún no responde. */
export const SITIO_WEB_SEMILLA = {
  config: {
    seo_titulo: 'ClaraCore | Gestión inteligente de contratos de construcción',
    seo_descripcion: 'ClaraCore Solutions S.A.S. es una empresa colombiana de tecnología para la construcción. Gestión inteligente de contratos de obra: control técnico, financiero y documental, con información confiable y trazable.',
    portada_kicker: 'ClaraCore Solutions S.A.S.',
    portada_titulo: 'Gestión inteligente de contratos de construcción',
    portada_frase: 'Control técnico, financiero y documental de cada contrato de obra, con información confiable y trazable.',
    quienes_somos: 'ClaraCore Solutions S.A.S. es una empresa colombiana de tecnología para la construcción. Nació en la obra, de la mano de profesionales con experiencia en topografía y control de costos en proyectos de infraestructura, para resolver una necesidad real: tener el control técnico, financiero y documental de cada contrato, con información confiable y trazable.',
    mision: 'Facilitar el control técnico, financiero y documental de los contratos de obra, entregando a contratistas, interventorías y entidades información confiable, trazable y oportuna para la toma de decisiones.',
    vision: 'Ser la plataforma de referencia en Colombia para la gestión y el control de contratos de obra, reconocida por su rigor, su trazabilidad y su facilidad de uso.',
    servicios_intro: 'Acompañamos el contrato de obra con una visión integral, desde el control técnico hasta el soporte documental.',
    contacto_intro: 'Para información institucional, escriba al correo de contacto de ClaraCore.',
    pie_texto: 'ClaraCore Solutions S.A.S. Todos los derechos reservados.',
    clientes_activo: false,
    tipografia: {
      marca: 'grande',
      titular: 'pequeno',
      frase: 'pequeno',
      seccion: 'mediano',
      contenido: 'mediano',
      tarjeta: 'mediano',
    },
  },
  slider: [],
  servicios: [
    { id: 'semilla-1', nombre: 'Control de obra ejecutada', resumen: 'Seguimiento de lo ejecutado en obra, con validación por niveles para sostener un control ordenado del contrato.', icono: 'obra', lineas: [], fotos: [] },
    { id: 'semilla-2', nombre: 'Presupuesto y programación', resumen: 'Organización del presupuesto y de la programación de obra, para alinear el plan técnico con el avance del contrato.', icono: 'presupuesto', lineas: [], fotos: [] },
    { id: 'semilla-3', nombre: 'Seguimiento y reportes', resumen: 'Información de seguimiento y reportes oportunos, pensados para contratistas, interventorías y entidades.', icono: 'seguimiento', lineas: [], fotos: [] },
    { id: 'semilla-4', nombre: 'Topografía y campo', resumen: 'Herramientas de topografía y de campo que acompañan el trabajo técnico en el sitio de la obra.', icono: 'topografia', lineas: [], fotos: [] },
    { id: 'semilla-5', nombre: 'Documentos y almacén', resumen: 'Gestión documental y de almacén, para conservar el soporte del contrato con trazabilidad.', icono: 'documentos', lineas: [], fotos: [] },
  ],
  contactos: [
    { id: 'semilla-correo', tipo: 'correo', etiqueta: 'Contacto', valor: 'contactenos@claracore.co' },
  ],
  clientes: [],
}

export function normalizarSitioWeb(data) {
  const base = SITIO_WEB_SEMILLA
  if (!data || typeof data !== 'object') return base
  return {
    config: { ...base.config, ...(data.config || {}) },
    slider: Array.isArray(data.slider) ? data.slider : [],
    servicios: Array.isArray(data.servicios) && data.servicios.length ? data.servicios : base.servicios,
    contactos: Array.isArray(data.contactos) && data.contactos.length ? data.contactos : base.contactos,
    clientes: Array.isArray(data.clientes) ? data.clientes : [],
  }
}

export function hrefContacto(item) {
  const valor = String(item?.valor || '').trim()
  if (!valor) return ''
  if (item.tipo === 'correo') return `mailto:${valor}`
  if (item.tipo === 'telefono') return `tel:${valor.replace(/\s+/g, '')}`
  if (item.tipo === 'whatsapp') {
    const digits = valor.replace(/[^\d]/g, '')
    return digits ? `https://wa.me/${digits}` : ''
  }
  if (item.tipo === 'red') return /^https?:\/\//i.test(valor) ? valor : `https://${valor}`
  return ''
}
