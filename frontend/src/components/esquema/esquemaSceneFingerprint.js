/**
 * Huella estable del contenido editable del esquema (C-OUT-20).
 * Ignora vista/cámara (pan, zoom, view3d, mode3d, mapa) para no regenerar
 * PNG/PDF/DXF cuando el dibujo no cambió.
 */
import { normalizeEsquemaScene } from './esquemaScenePersist.js'

/** @param {unknown} v */
function sortKeysDeep(v) {
  if (Array.isArray(v)) return v.map(sortKeysDeep)
  if (v && typeof v === 'object') {
    const out = {}
    for (const k of Object.keys(v).sort()) {
      out[k] = sortKeysDeep(v[k])
    }
    return out
  }
  return v
}

/**
 * Contenido que afecta imagen/memoria/despiece/valores (no la cámara).
 * @param {object|null|undefined} scene
 */
export function esquemaContentForFingerprint(scene) {
  const n = normalizeEsquemaScene(scene)
  if (!n) return null
  return sortKeysDeep({
    title: n.title || '',
    dibujoTipo: n.dibujoTipo || null,
    objects: n.objects || [],
    solids3d: n.solids3d || [],
    volumeCalcs: n.volumeCalcs || [],
    despieceSchedules: n.despieceSchedules || [],
    coordRows: n.coordRows || [],
    activeCalcId: n.activeCalcId || null,
    activeDespieceId: n.activeDespieceId || null,
  })
}

/** FNV-1a 32-bit → hex (rápido, suficiente para skip de regeneración). */
export function hashStableString(str) {
  let h = 0x811c9dc5
  const s = String(str || '')
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/**
 * @param {object|null|undefined} scene
 * @returns {string} vacío si no hay contenido
 */
export function fingerprintEsquemaScene(scene) {
  const content = esquemaContentForFingerprint(scene)
  if (!content) return ''
  try {
    return hashStableString(JSON.stringify(content))
  } catch {
    return ''
  }
}

/**
 * ¿Se puede omitir regenerar salidas pesadas?
 * @param {string} nextFp
 * @param {string} lastFp
 */
export function shouldSkipEsquemaRegen(nextFp, lastFp) {
  const a = String(nextFp || '')
  const b = String(lastFp || '')
  return !!a && !!b && a === b
}
