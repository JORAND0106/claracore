/**
 * Cola de generación pesada del esquema (C-OUT-20).
 * Sobrevive al cierre del modal; si la pestaña sigue abierta completa PNG/PDF/DXF.
 * Si se cierra la ventana, el job de escena ya está en el servidor y se retoma.
 */

/** @type {Map<string, { id: string, status: string, startedAt: number, error?: string }>} */
const jobs = new Map()

let _apiBaseCache = null
async function apiBase() {
  if (_apiBaseCache != null) return _apiBaseCache
  try {
    const mod = await import('../../apiBase.js')
    _apiBaseCache = mod.API_BASE
  } catch {
    _apiBaseCache = 'https://claracore-backend.azurewebsites.net'
  }
  return _apiBaseCache
}

export function listEsquemaBgJobs() {
  return [...jobs.values()]
}

export function getEsquemaBgJob(id) {
  return jobs.get(String(id || '')) || null
}

export function hasEsquemaBgJobsRunning() {
  for (const j of jobs.values()) {
    if (j.status === 'running' || j.status === 'queued') return true
  }
  return false
}

/**
 * Registra y ejecuta un trabajo en segundo plano (no bloquea).
 * @param {string} id
 * @param {() => Promise<void>} run
 */
export function startEsquemaBgJob(id, run) {
  const key = String(id || `job-${Date.now()}`)
  const entry = {
    id: key,
    status: 'queued',
    startedAt: Date.now(),
  }
  jobs.set(key, entry)
  entry.status = 'running'
  const p = Promise.resolve()
    .then(() => run())
    .then(() => {
      entry.status = 'done'
      entry.finishedAt = Date.now()
    })
    .catch((err) => {
      entry.status = 'error'
      entry.error = err?.message || String(err)
      entry.finishedAt = Date.now()
      throw err
    })
    .finally(() => {
      // Conservar un rato para depuración; limpiar viejos.
      setTimeout(() => {
        const cur = jobs.get(key)
        if (cur && (cur.status === 'done' || cur.status === 'error')) jobs.delete(key)
      }, 120_000)
    })
  return { id: key, promise: p }
}

function authHeaders(token) {
  return token ? { Authorization: `Bearer ${token}` } : {}
}

/**
 * Encola en el servidor la escena a regenerar (sobrevive al cierre de la ventana).
 * @returns {Promise<{ ok: boolean, job_id?: string, error?: string }>}
 */
export async function enqueueEsquemaRenderJob({
  token,
  contratoId,
  modulo,
  reporteId = null,
  registroId = null,
  title = 'Esquema',
  scene,
  fingerprint = '',
  esquemaId = null,
} = {}) {
  if (!token || contratoId == null || !scene) {
    return { ok: false, error: 'faltan datos' }
  }
  try {
    const res = await fetch(`${await apiBase()}/esquema/assets/render-job`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify({
        contrato_id: Number(contratoId),
        modulo: String(modulo || 'esquema'),
        reporte_id: reporteId != null ? String(reporteId) : null,
        registro_id: registroId != null ? String(registroId) : null,
        title: String(title || 'Esquema'),
        scene,
        fingerprint: String(fingerprint || ''),
        esquema_id: esquemaId != null ? String(esquemaId) : null,
      }),
      keepalive: true,
    })
    if (!res.ok) {
      let detail = `HTTP ${res.status}`
      try {
        const j = await res.json()
        detail = j?.detail || detail
      } catch { /* ignore */ }
      return { ok: false, error: String(detail) }
    }
    const j = await res.json()
    return { ok: true, job_id: j?.job_id, ...(j || {}) }
  } catch (e) {
    return { ok: false, error: e?.message || 'enqueue falló' }
  }
}

/**
 * Marca el job del servidor como completado (tras subir PNG/PDF/DXF).
 */
export async function completeEsquemaRenderJob({
  token,
  jobId,
  contratoId,
  ok = true,
  error = null,
  pngPath = null,
} = {}) {
  if (!token || !jobId || contratoId == null) return { ok: false }
  try {
    const q = new URLSearchParams({ contrato_id: String(contratoId) })
    const res = await fetch(
      `${await apiBase()}/esquema/assets/render-job/${encodeURIComponent(jobId)}/complete?${q}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(token),
        },
        body: JSON.stringify({
          ok: !!ok,
          error: error ? String(error) : null,
          png_path: pngPath,
        }),
        keepalive: true,
      },
    )
    if (!res.ok) return { ok: false }
    return { ok: true, ...(await res.json()) }
  } catch {
    return { ok: false }
  }
}

/**
 * Lista jobs pendientes del contrato (para retomar tras reabrir).
 */
export async function listPendingEsquemaRenderJobs({
  token,
  contratoId,
  modulo = null,
  registroId = null,
} = {}) {
  if (!token || contratoId == null) return []
  const q = new URLSearchParams({ contrato_id: String(contratoId) })
  if (modulo) q.set('modulo', String(modulo))
  if (registroId != null) q.set('registro_id', String(registroId))
  try {
    const res = await fetch(`${await apiBase()}/esquema/assets/render-job/pending?${q}`, {
      headers: authHeaders(token),
    })
    if (!res.ok) return []
    const j = await res.json()
    return Array.isArray(j?.jobs) ? j.jobs : []
  } catch {
    return []
  }
}

/** Presupuesto de control al usuario (ms). */
export const ESQUEMA_SAVE_CONTROL_BUDGET_MS = 2000
