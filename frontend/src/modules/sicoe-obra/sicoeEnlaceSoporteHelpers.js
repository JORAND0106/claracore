/**
 * Biblioteca de soportes (enlace_soporte en so_reportes).
 * Misma semántica que Portada: JSON array o string suelto.
 */

/** @param {unknown} raw */
export function parseEnlacesSoporteReporte(raw) {
  if (raw == null || raw === '') return []
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean)
  try {
    const p = JSON.parse(raw)
    if (Array.isArray(p)) return p.map(String).filter(Boolean)
    if (p == null || p === '') return []
    return [String(p)]
  } catch {
    return [String(raw)]
  }
}

/** @param {unknown} raw */
export function sicoeTieneEnlaceSoporte(raw) {
  return parseEnlacesSoporteReporte(raw).length > 0
}

/**
 * Valida URL como en Portada (+ Agregar).
 * @param {string} url
 * @returns {boolean}
 */
export function sicoeUrlEnlaceEsValida(url) {
  const s = String(url || '').trim()
  if (!s) return false
  try {
    // eslint-disable-next-line no-new
    new URL(s)
    return true
  } catch {
    return false
  }
}

/**
 * Compara dos URLs de soporte sin distinguir mayúsculas/espacios extremos.
 * @param {string} a
 * @param {string} b
 */
export function sicoeUrlsEnlaceEquivalentes(a, b) {
  return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()
}

/**
 * Agrega un link a la biblioteca sin duplicar ni reemplazar los existentes.
 * @param {unknown} raw
 * @param {string} urlNueva
 * @returns {{
 *   enlaces: string[],
 *   enlaceRaw: string|null,
 *   added: boolean,
 *   yaExiste: boolean,
 * }}
 */
export function sicoeAppendEnlaceSoporte(raw, urlNueva) {
  const url = String(urlNueva || '').trim()
  const prev = parseEnlacesSoporteReporte(raw)
  if (!url) {
    return {
      enlaces: prev,
      enlaceRaw: prev.length ? JSON.stringify(prev) : null,
      added: false,
      yaExiste: false,
    }
  }
  const yaExiste = prev.some((u) => sicoeUrlsEnlaceEquivalentes(u, url))
  if (yaExiste) {
    return {
      enlaces: prev,
      enlaceRaw: prev.length ? JSON.stringify(prev) : null,
      added: false,
      yaExiste: true,
    }
  }
  const enlaces = [...prev, url]
  return {
    enlaces,
    enlaceRaw: JSON.stringify(enlaces),
    added: true,
    yaExiste: false,
  }
}

/**
 * Mensaje breve de resultado para asignación masiva.
 * @param {{
 *   agregados?: Array<{ id?: number|string, numero_reporte?: number|string }>,
 *   yaTenian?: Array<{ id?: number|string, numero_reporte?: number|string }>,
 *   fallidos?: Array<{ id?: number|string, numero_reporte?: number|string, motivo?: string }>,
 * }} r
 */
export function sicoeMensajeResultadoEnlaceMasivo(r = {}) {
  const agregados = r.agregados || []
  const yaTenian = r.yaTenian || []
  const fallidos = r.fallidos || []
  const parts = []
  if (agregados.length) {
    parts.push(
      agregados.length === 1
        ? 'Link agregado a 1 reporte.'
        : `Link agregado a ${agregados.length} reportes.`,
    )
  }
  if (yaTenian.length) {
    parts.push(
      yaTenian.length === 1
        ? '1 ya lo tenía (sin duplicar).'
        : `${yaTenian.length} ya lo tenían (sin duplicar).`,
    )
  }
  if (!agregados.length && !yaTenian.length && !fallidos.length) {
    parts.push('Ningún reporte actualizado.')
  }
  if (fallidos.length) {
    const detalle = fallidos
      .slice(0, 8)
      .map((f) => {
        const num = f.numero_reporte != null ? `#${f.numero_reporte}` : (f.id != null ? `id ${f.id}` : 'reporte')
        const mot = String(f.motivo || 'Error').trim() || 'Error'
        return `${num}: ${mot}`
      })
      .join('\n')
    const extra = fallidos.length > 8 ? `\n… y ${fallidos.length - 8} más` : ''
    parts.push(
      fallidos.length === 1
        ? `No se pudo actualizar 1 reporte:\n${detalle}${extra}`
        : `No se pudieron actualizar ${fallidos.length} reportes:\n${detalle}${extra}`,
    )
  }
  return parts.join('\n')
}
