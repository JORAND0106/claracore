/**
 * Logos autorizados para la sección pública «Clientes».
 * Mientras la lista esté vacía, la sección no se muestra.
 *
 * Cuando existan archivos autorizados, agregar objetos:
 *   { src: '/clientes/logo.png', alt: 'Nombre autorizado' }
 * No publicar nombres ni logos sin autorización.
 */
export const CLIENTES_PUBLICOS = []

export function clientesPublicosVisibles(lista = CLIENTES_PUBLICOS) {
  return Array.isArray(lista) && lista.some((item) => item && item.src)
}
