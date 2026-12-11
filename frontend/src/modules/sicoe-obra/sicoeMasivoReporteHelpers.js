/**
 * Clasificación de registros para validación masiva «todo el reporte».
 * No cambia reglas: solo resume elegibles vs omitidos con motivo.
 */

export const SICOE_MASIVO_REPORTE_MAX = 500

/**
 * @param {object[]} registros
 * @param {{
 *   esElegible: (reg: object) => boolean,
 *   motivoOmitido?: (reg: object) => string,
 *   maxIds?: number,
 * }} opts
 */
export function sicoeClasificarMasivoReporte(registros, opts = {}) {
  const {
    esElegible,
    motivoOmitido = defaultMotivoOmitido,
    maxIds = SICOE_MASIVO_REPORTE_MAX,
  } = opts
  const elegibles = []
  const omitidos = []
  for (const reg of registros || []) {
    if (!reg || reg.id == null) continue
    if (typeof esElegible === 'function' ? esElegible(reg) : false) {
      elegibles.push(reg)
    } else {
      omitidos.push({
        id: reg.id,
        numero_registro: reg.numero_registro ?? reg.id,
        item_numero: String(reg.item_numero || '').trim(),
        motivo: motivoOmitido(reg),
      })
    }
  }
  const truncado = elegibles.length > maxIds
  return {
    elegibles: truncado ? elegibles.slice(0, maxIds) : elegibles,
    omitidos,
    truncado,
    total: (registros || []).filter((r) => r?.id != null).length,
    tope: maxIds,
  }
}

function defaultMotivoOmitido(reg) {
  if (!String(reg?.item_numero || '').trim()) return 'Sin ítem asignado'
  if (reg?.bloqueado) return 'Registro sellado'
  return 'No cumple prerrequisitos de nivel, exclusiones o reglas vigentes'
}

/** Agrupa omitidos por motivo para el resumen institucional. */
export function sicoeResumenOmitidosMasivo(omitidos = []) {
  const map = new Map()
  for (const o of omitidos) {
    const m = String(o?.motivo || 'Omitido').trim() || 'Omitido'
    map.set(m, (map.get(m) || 0) + 1)
  }
  return [...map.entries()].map(([motivo, cantidad]) => ({ motivo, cantidad }))
}
