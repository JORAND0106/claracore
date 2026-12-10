/**
 * Esquemas del reporte guardados pero aún sin registros asignados («Sin asignar»).
 * Persistencia local (IndexedDB) + metadatos suficientes para reabrir y asignar después.
 * C-OUT-18 / C-OUT-14: Guardar nunca depende de la asignación.
 */
import Dexie from 'dexie'

const DB_NAME = 'ClaraCore_sicoe_esquemas_sin_asignar_v1'

function escenaTieneContenidoLocal(scene) {
  if (!scene || typeof scene !== 'object') return false
  const nO = Array.isArray(scene.objects) ? scene.objects.length : 0
  const nS = Array.isArray(scene.solids3d) ? scene.solids3d.length : 0
  const nSold = Array.isArray(scene.solids) ? scene.solids.length : 0
  const nC = Array.isArray(scene.volumeCalcs) ? scene.volumeCalcs.length : 0
  const nD = Array.isArray(scene.despieceSchedules) ? scene.despieceSchedules.length : 0
  return (nO + nS + nSold + nC + nD) > 0
}

function scoreEscenaLocal(scene) {
  if (!scene || typeof scene !== 'object') return 0
  const nO = Array.isArray(scene.objects) ? scene.objects.length : 0
  const nS = Array.isArray(scene.solids3d) ? scene.solids3d.length : 0
  const nSold = Array.isArray(scene.solids) ? scene.solids.length : 0
  const nC = Array.isArray(scene.volumeCalcs) ? scene.volumeCalcs.length : 0
  const nD = Array.isArray(scene.despieceSchedules) ? scene.despieceSchedules.length : 0
  return nO + nS * 10 + nSold * 10 + nC * 5 + nD * 3 + (String(scene.title || '').trim() ? 1 : 0)
}

function tsFrescuraLocal(row) {
  if (!row || typeof row !== 'object') return 0
  for (const c of [row.updatedAt, row.updated_at, row.creado_en, row.created_at]) {
    if (typeof c === 'number' && Number.isFinite(c) && c > 0) return c
    const t = Date.parse(c || '')
    if (Number.isFinite(t) && t > 0) return t
  }
  const ver = Number(row.version_actual)
  if (Number.isFinite(ver) && ver > 0) return ver
  return 0
}

/** @returns {{ scene: object|null, from: 'a'|'b'|null }} */
export function pickEscenaMasFresca(sceneA, metaA, sceneB, metaB) {
  const aOk = escenaTieneContenidoLocal(sceneA)
  const bOk = escenaTieneContenidoLocal(sceneB)
  if (aOk && !bOk) return { scene: sceneA, from: 'a' }
  if (bOk && !aOk) return { scene: sceneB, from: 'b' }
  if (!aOk && !bOk) {
    if (sceneA) return { scene: sceneA, from: 'a' }
    if (sceneB) return { scene: sceneB, from: 'b' }
    return { scene: null, from: null }
  }
  const ta = tsFrescuraLocal(metaA)
  const tb = tsFrescuraLocal(metaB)
  if (tb > ta) return { scene: sceneB, from: 'b' }
  if (ta > tb) return { scene: sceneA, from: 'a' }
  if (scoreEscenaLocal(sceneB) > scoreEscenaLocal(sceneA)) return { scene: sceneB, from: 'b' }
  return { scene: sceneA, from: 'a' }
}

const db = new Dexie(DB_NAME)
db.version(1).stores({
  items: 'id, reporteId, contratoId, updatedAt, esquema_id, numero',
})

function rowId(contratoId, reporteId, esquemaId) {
  return `${contratoId || 'x'}:${reporteId || 'x'}:${esquemaId}`
}

/**
 * @param {{
 *   contratoId: string|number,
 *   reporteId: string|number,
 *   entrada: object, // buildEsquemaHistorialEntrada + scene/url/numero
 * }} args
 */
export async function upsertEsquemaSinAsignar({ contratoId, reporteId, entrada } = {}) {
  if (!entrada?.esquema_id || !entrada?.url) {
    return { ok: false, error: 'Entrada de esquema incompleta.' }
  }
  const id = rowId(contratoId, reporteId, entrada.esquema_id)
  const row = {
    id,
    contratoId: contratoId == null ? null : String(contratoId),
    reporteId: reporteId == null ? null : String(reporteId),
    esquema_id: String(entrada.esquema_id),
    numero: entrada.numero ?? null,
    nombre: String(entrada.nombre || 'Esquema').trim() || 'Esquema',
    url: entrada.url,
    scene: entrada.scene || entrada.esquema_scene || null,
    creado_en: entrada.creado_en || new Date().toISOString(),
    updatedAt: Date.now(),
    entrada: { ...entrada },
  }
  try {
    await db.items.put(row)
    return { ok: true, row }
  } catch (e) {
    return { ok: false, error: e?.message || 'No se pudo guardar Sin asignar' }
  }
}

export async function listarEsquemasSinAsignar({ contratoId, reporteId } = {}) {
  try {
    const rid = reporteId == null ? null : String(reporteId)
    const cid = contratoId == null ? null : String(contratoId)
    let rows = await db.items.toArray()
    rows = rows.filter((r) => {
      if (rid != null && String(r.reporteId) !== rid) return false
      if (cid != null && String(r.contratoId) !== cid) return false
      return true
    })
    return rows.sort((a, b) => {
      const na = Number(a.numero)
      const nb = Number(b.numero)
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb
      return (b.updatedAt || 0) - (a.updatedAt || 0)
    })
  } catch {
    return []
  }
}

export async function removeEsquemaSinAsignar({ contratoId, reporteId, esquemaId } = {}) {
  if (!esquemaId) return false
  try {
    await db.items.delete(rowId(contratoId, reporteId, esquemaId))
    return true
  } catch {
    return false
  }
}

/** Filas de lista UI (mismo shape que listarEsquemasDelReporte). */
export function sinAsignarToListRows(rows) {
  return (rows || []).map((r) => ({
    esquema_id: r.esquema_id,
    numero: r.numero ?? null,
    nombre: r.nombre || 'Esquema',
    url: r.url,
    scene: r.scene || r.entrada?.scene || null,
    creado_en: r.creado_en || null,
    updatedAt: r.updatedAt || null,
    registros: [],
    thumb: r.url,
    sinAsignar: true,
  }))
}

function nombreLegible(a, b) {
  const pick = (n) => {
    const s = String(n || '').trim()
    if (!s) return null
    if (/\.(png|jpe?g|webp|gif)$/i.test(s)) return null
    if (/^esquema[_-][0-9]+/i.test(s)) return null
    return s
  }
  return pick(a) || pick(b) || String(a || b || 'Esquema').trim() || 'Esquema'
}

/**
 * Une dos filas de la misma clave prefiriendo la escena/url más fresca.
 * C-OUT-09/10: la edición guardada no puede perderse al mezclar durables stale.
 */
export function fusionarFilasEsquema(base, other) {
  if (!base) return other ? { ...other } : null
  if (!other) return { ...base }
  const picked = pickEscenaMasFresca(base.scene, base, other.scene, other)
  const fromOther = picked.from === 'b'
  const scene = picked.scene
  const url = fromOther
    ? (other.url || base.url || null)
    : (base.url || other.url || null)
  const nombre = fromOther
    ? nombreLegible(other.nombre || scene?.title, base.nombre)
    : nombreLegible(base.nombre || scene?.title, other.nombre)
  return {
    ...other,
    ...base,
    scene,
    url,
    thumb: url || base.thumb || other.thumb || null,
    nombre,
    numero: base.numero ?? other.numero,
    esquema_id: base.esquema_id || other.esquema_id,
    registros: (base.registros || []).length ? base.registros : (other.registros || []),
    sinAsignar: (base.registros || []).length
      ? false
      : !!(base.sinAsignar || other.sinAsignar),
    fuente: base.fuente || other.fuente,
    version_actual: Math.max(
      Number(base.version_actual) || 0,
      Number(other.version_actual) || 0,
    ) || (base.version_actual ?? other.version_actual),
    updatedAt: Math.max(Number(base.updatedAt) || 0, Number(other.updatedAt) || 0) || undefined,
    updated_at: fromOther
      ? (other.updated_at || base.updated_at || null)
      : (base.updated_at || other.updated_at || null),
    creado_en: base.creado_en || other.creado_en || null,
  }
}

/**
 * Une esquemas de registros + sin asignar local + durables servidor
 * (sin duplicar por esquema_id/numero). C-OUT-18: nada se pierde al reabrir.
 *
 * Precedencia al fusionar la misma clave (por frescura de escena/url):
 * 1) historial (asignados en registros)
 * 2) durables servidor
 * 3) IndexedDB local Sin asignar — también enriquece si el durable está stale
 */
export function mergeEsquemasLista(asignados, sinAsignarRows, durablesRows = []) {
  const map = new Map()
  const keyOf = (row) => String(
    row?.esquema_id || (row?.numero != null ? `num:${row.numero}` : row?.url || ''),
  )

  for (const row of asignados || []) {
    const k = keyOf(row)
    if (!k) continue
    map.set(k, {
      ...row,
      sinAsignar: !!(row.sinAsignar) || !(row.registros || []).length,
    })
  }

  for (const row of durablesRows || []) {
    const k = keyOf(row)
    if (!k) continue
    const prev = map.get(k)
    if (!prev) {
      map.set(k, { ...row })
      continue
    }
    map.set(k, fusionarFilasEsquema(prev, row))
  }

  for (const row of sinAsignarToListRows(sinAsignarRows)) {
    const k = keyOf(row)
    if (!k) continue
    const prev = map.get(k)
    if (!prev) {
      map.set(k, row)
      continue
    }
    // Antes se hacía `continue` si ya había durable → la edición en IDB se perdía.
    map.set(k, fusionarFilasEsquema(prev, row))
  }

  return [...map.values()].sort((a, b) => {
    const na = Number(a.numero)
    const nb = Number(b.numero)
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb
    if (Number.isFinite(na)) return -1
    if (Number.isFinite(nb)) return 1
    return String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es')
  })
}
