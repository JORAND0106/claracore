/**
 * Inactividad de sesión compartida entre pestañas del mismo navegador.
 * Solo la interacción real del usuario actualiza la marca. Las peticiones
 * automáticas no escriben aquí.
 */

export const SESSION_INACTIVITY_MS = 60 * 60 * 1000
export const SESSION_WARN_BEFORE_MS = 5 * 60 * 1000
export const SESSION_REFRESH_AFTER_MS = 50 * 60 * 1000
export const SESSION_LAST_ACTIVITY_KEY = 'cc_last_activity'
export const SESSION_LOGOUT_KEY = 'cc_session_logout'
export const SESSION_REFRESH_LOCK_KEY = 'cc_auth_refresh_lock'
export const SESSION_ACTIVITY_CHANNEL = 'cc_session_activity'

export const SESSION_INACTIVITY_LOGOUT_MSG =
  '🔒 Sesión cerrada por inactividad. Si tenías un reporte en captura, se guardó como borrador: retómelo desde la lista de reportes (estado Borrador). «+ Nuevo reporte» abre siempre uno vacío.'

export function inactivityWarningMessage(mins) {
  const n = Math.max(1, Number(mins) || 1)
  return `⚠️ Tu sesión expirará en ${n} minuto${n !== 1 ? 's' : ''} por inactividad. Guarde el reporte ahora; hay autoguardado local en este dispositivo.`
}

export function isInactivityWarningMessage(msg) {
  return typeof msg === 'string' && msg.startsWith('⚠️ Tu sesión expirará en ')
}

function safeGet(storage, key) {
  try {
    return storage?.getItem(key) ?? null
  } catch {
    return null
  }
}

function safeSet(storage, key, value) {
  try {
    storage?.setItem(key, value)
  } catch { /* quota / private */ }
}

function safeRemove(storage, key) {
  try {
    storage?.removeItem(key)
  } catch { /* ignore */ }
}

export function readSharedLastActivityMs() {
  const raw =
    safeGet(typeof localStorage !== 'undefined' ? localStorage : null, SESSION_LAST_ACTIVITY_KEY) ||
    safeGet(typeof sessionStorage !== 'undefined' ? sessionStorage : null, SESSION_LAST_ACTIVITY_KEY)
  const n = raw != null ? Number(raw) : NaN
  return Number.isFinite(n) ? n : null
}

/** Escribe la marca compartida. No retrocede un valor más reciente de otra pestaña. */
export function writeSharedLastActivityMs(ts = Date.now()) {
  const next = Number(ts)
  if (!Number.isFinite(next)) return readSharedLastActivityMs()
  const prev = readSharedLastActivityMs()
  const value = prev != null && prev > next ? prev : next
  safeSet(typeof localStorage !== 'undefined' ? localStorage : null, SESSION_LAST_ACTIVITY_KEY, String(value))
  safeSet(typeof sessionStorage !== 'undefined' ? sessionStorage : null, SESSION_LAST_ACTIVITY_KEY, String(value))
  return value
}

export function clearSharedLastActivity() {
  safeRemove(typeof localStorage !== 'undefined' ? localStorage : null, SESSION_LAST_ACTIVITY_KEY)
  safeRemove(typeof sessionStorage !== 'undefined' ? sessionStorage : null, SESSION_LAST_ACTIVITY_KEY)
}

export function sharedInactiveMs(now = Date.now()) {
  const last = readSharedLastActivityMs()
  if (last == null) return 0
  return Math.max(0, now - last)
}

export function inactivityPhase(inactiveMs, limitMs = SESSION_INACTIVITY_MS, warnBeforeMs = SESSION_WARN_BEFORE_MS) {
  if (inactiveMs >= limitMs) return 'expired'
  if (inactiveMs >= limitMs - warnBeforeMs) return 'warn'
  return 'active'
}

export function publishSessionActivity(ts = Date.now()) {
  const value = writeSharedLastActivityMs(ts)
  try {
    const ch = new BroadcastChannel(SESSION_ACTIVITY_CHANNEL)
    ch.postMessage({ type: 'activity', ts: value })
    ch.close()
  } catch { /* BroadcastChannel no disponible */ }
  return value
}

export function publishSessionLogout(reason = 'inactivity') {
  const payload = JSON.stringify({ reason, at: Date.now() })
  safeSet(typeof localStorage !== 'undefined' ? localStorage : null, SESSION_LOGOUT_KEY, payload)
  try {
    const ch = new BroadcastChannel(SESSION_ACTIVITY_CHANNEL)
    ch.postMessage({ type: 'logout', reason })
    ch.close()
  } catch { /* ignore */ }
}

/**
 * Una sola pestaña renueva el token a la vez. Las demás reutilizan el token
 * ya guardado y no pisan la renovación.
 */
export async function withSessionRefreshLock(fn) {
  const run = async () => fn()
  try {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return await navigator.locks.request('cc_auth_refresh', run)
    }
  } catch { /* fallback */ }

  const now = Date.now()
  const raw = safeGet(typeof localStorage !== 'undefined' ? localStorage : null, SESSION_REFRESH_LOCK_KEY)
  const held = raw != null ? Number(raw) : 0
  if (Number.isFinite(held) && now - held < 15000) {
    return { skipped: true }
  }
  safeSet(typeof localStorage !== 'undefined' ? localStorage : null, SESSION_REFRESH_LOCK_KEY, String(now))
  try {
    return await run()
  } finally {
    const current = safeGet(typeof localStorage !== 'undefined' ? localStorage : null, SESSION_REFRESH_LOCK_KEY)
    if (current === String(now)) {
      safeRemove(typeof localStorage !== 'undefined' ? localStorage : null, SESSION_REFRESH_LOCK_KEY)
    }
  }
}
