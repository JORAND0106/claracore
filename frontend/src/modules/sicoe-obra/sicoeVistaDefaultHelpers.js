/**
 * Preferencia de vista inicial de SicoeObra (por usuario, cross-device).
 * Valores permitidos como default: reportes | ejecucion_consolidada.
 * Auditoría / cantidades_item no se ofrece ni se fija.
 */

export const SICOE_VISTA_REPORTES = 'reportes'
export const SICOE_VISTA_EJECUCION_CONSOLIDADA = 'ejecucion_consolidada'
export const SICOE_VISTA_CANTIDADES_ITEM = 'cantidades_item'

export const SICOE_VISTAS_DEFAULT_PERMITIDAS = Object.freeze([
  SICOE_VISTA_REPORTES,
  SICOE_VISTA_EJECUCION_CONSOLIDADA,
])

export function sicoeVistaEsDefaultPermitida(vista) {
  return SICOE_VISTAS_DEFAULT_PERMITIDAS.includes(String(vista || '').trim())
}

/**
 * Resuelve con qué vista abrir el módulo.
 * - Si el prompt no se ha cerrado → null (mostrar pregunta).
 * - Si se cerró sin elegir → reportes.
 * - Si hay preferencia válida → esa vista.
 */
export function sicoeResolverVistaInicial({ promptDone, vistaDefault } = {}) {
  if (!promptDone) return null
  if (sicoeVistaEsDefaultPermitida(vistaDefault)) return vistaDefault
  return SICOE_VISTA_REPORTES
}

export function sicoeNormalizarVistaDefault(vista) {
  const v = String(vista || '').trim()
  return sicoeVistaEsDefaultPermitida(v) ? v : null
}

export function sicoeLabelVistaDefault(vista) {
  if (vista === SICOE_VISTA_EJECUCION_CONSOLIDADA) return 'Ejecución consolidada'
  if (vista === SICOE_VISTA_REPORTES) return 'Por reporte'
  return 'Por reporte'
}
