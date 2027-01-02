export const ETIQUETAS_DEFAULT = {
  saltar: 'Saltar al contenido',
  btn_crear: 'Crear cuenta',
  btn_ingresar: 'Iniciar sesión',
  franja_kicker: 'Obra e infraestructura',
  empresa_kicker: 'La empresa',
  empresa_titulo: 'Quiénes somos',
  mision_kicker: 'Propósito',
  mision_titulo: 'Misión',
  vision_kicker: 'Horizonte',
  vision_titulo: 'Visión',
  servicios_kicker: 'Qué hacemos',
  servicios_titulo: 'Servicios',
  ver_detalle: 'Ver detalle',
  mosaico_kicker: 'Mirada de campo',
  mosaico_titulo: 'El trabajo, visto de cerca',
  clientes_kicker: 'Confianza',
  clientes_titulo: 'Clientes',
  contacto_kicker: 'Hablemos',
  contacto_titulo: 'Contacto',
  cierre_kicker: 'Plataforma',
  cierre_titulo: 'El contrato, con información a la mano',
  cierre_texto: 'Ingrese para continuar el trabajo diario, o cree una cuenta si aún no forma parte de un contrato.',
  video_vacio: 'El video institucional se publicará aquí.',
  detalle_kicker: 'Servicio',
}

export const SECCIONES = [
  { id: 'ocultar_franja', label: 'Franja de fotografías' },
  { id: 'ocultar_empresa', label: 'Quiénes somos' },
  { id: 'ocultar_proposito', label: 'Misión y visión' },
  { id: 'ocultar_servicios', label: 'Servicios' },
  { id: 'ocultar_mosaico', label: 'Mosaico' },
  { id: 'ocultar_contacto', label: 'Contacto' },
  { id: 'ocultar_cierre', label: 'Invitación a ingresar' },
]

export function normalizarEtiquetas(valor) {
  let src = valor
  if (typeof src === 'string') {
    try { src = JSON.parse(src) } catch { src = {} }
  }
  if (!src || typeof src !== 'object') src = {}
  const out = {}
  for (const clave of Object.keys(ETIQUETAS_DEFAULT)) {
    const texto = typeof src[clave] === 'string' ? src[clave].trim() : ''
    if (texto) out[clave] = texto
  }
  for (const seccion of SECCIONES) {
    if (src[seccion.id] === true) out[seccion.id] = true
  }
  return out
}

export function textoEtiqueta(etiquetas, clave) {
  const limpio = normalizarEtiquetas(etiquetas)
  return limpio[clave] || ETIQUETAS_DEFAULT[clave] || ''
}

export function seccionOculta(etiquetas, clave) {
  return normalizarEtiquetas(etiquetas)[clave] === true
}
