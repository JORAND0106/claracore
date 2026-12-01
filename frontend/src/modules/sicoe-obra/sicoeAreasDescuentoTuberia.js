/**
 * Catálogo de áreas de descuento de tubería (cliente).
 * Área = floor(π·r² [/2]) a 2 dp; filtro mínimo 0,01.
 */

function _toNum(v) {
  if (v === '' || v == null) return NaN
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'))
  return Number.isFinite(n) ? n : NaN
}

/** Floor decimal a 2 dp (evita sesgo float). */
export function floorArea2dec(valor) {
  const n = _toNum(valor)
  if (!Number.isFinite(n)) return 0
  // Misma idea que backend Decimal ROUND_FLOOR
  const scaled = n * 100
  const floored = Math.floor(scaled + 1e-9)
  return floored / 100
}

export function floorAreaFiltro2dec(valor) {
  const floored = floorArea2dec(valor)
  const raw = _toNum(valor)
  if (Number.isFinite(raw) && raw > 0 && floored <= 0) return 0.01
  return floored
}

export function calcularAreaDescuentoCliente(radioExteriorM, tipo, { esFiltro = false } = {}) {
  const r = _toNum(radioExteriorM)
  if (!(r > 0)) throw new Error('radio_exterior_m inválido')
  const t = String(tipo || '').toLowerCase()
  let exact = Math.PI * r * r
  if (t === 'medio') exact /= 2
  const area_redondeada = esFiltro ? floorAreaFiltro2dec(exact) : floorArea2dec(exact)
  return { area_exacta: exact, area_redondeada }
}

export function formatearExplicacionAreaCliente({
  diametroLabel,
  radioExteriorM,
  tipo,
  areaExacta,
  areaRedondeada,
  esFiltro = false,
}) {
  const label = String(diametroLabel || '—').trim() || '—'
  const r = _toNum(radioExteriorM)
  const piR2 = Math.PI * r * r
  const fmt = (v, nd) => {
    const n = _toNum(v)
    if (!Number.isFinite(n)) return '—'
    return n.toFixed(nd).replace('.', ',')
  }
  if (esFiltro) {
    return `Descuento tubo filtro ${label}: π × ${fmt(r, 2)}² = ${fmt(piR2, 4)} → ${fmt(areaRedondeada, 2)} m²`
  }
  if (String(tipo).toLowerCase() === 'medio') {
    return (
      `Descuento medio tubo ${label}: π × ${fmt(r, 2)}² = ${fmt(piR2, 4)} / 2 = ${fmt(areaExacta, 4)} `
      + `→ ${fmt(areaRedondeada, 2)} m²`
    )
  }
  return (
    `Descuento tubo completo ${label}: π × ${fmt(r, 2)}² = ${fmt(areaExacta, 4)} `
    + `→ ${fmt(areaRedondeada, 2)} m²`
  )
}

export const SEP_OBS_DESCUENTO_TUBERIA = '\n---\n'

export function componerObservacionDescuento(explicacion, notaUsuario) {
  const exp = String(explicacion || '').trim()
  const nota = String(notaUsuario || '').trim()
  if (!nota) return exp
  if (!exp) return nota
  return `${exp}${SEP_OBS_DESCUENTO_TUBERIA}${nota}`
}

export function separarObservacionDescuento(observacion) {
  const raw = String(observacion || '')
  if (raw.includes(SEP_OBS_DESCUENTO_TUBERIA)) {
    const [a, b] = raw.split(SEP_OBS_DESCUENTO_TUBERIA, 2)
    return { explicacion: a.trim(), nota: (b || '').trim() }
  }
  return { explicacion: '', nota: raw.trim() }
}

export function esUsuarioAdminCatalogoTuberia(usuario) {
  const norm = (txt) => String(txt || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')
  const cargo = norm(usuario?.cargo_nombre || usuario?.cargo)
  const rol = norm(usuario?.rol_nombre || usuario?.rol)
  if (cargo === 'desarrollador' || rol === 'desarrollador') return true
  if (usuario?.es_desarrollador === true || usuario?.acceso_total === true) return true
  if (rol.includes('contratista gerencial') || rol.includes('gerencia contratista')) return true
  if (Number(usuario?.rol_id) === 7) return true
  return false
}

export async function fetchAreasDescuentoTuberia(apiFetch, contratoId, { todos = false } = {}) {
  const q = todos ? '?todos=1' : ''
  const r = await apiFetch(`/sicoe-obra/${contratoId}/areas-descuento-tuberia${q}`)
  if (!r || !r.ok) {
    const msg = r ? await r.text() : 'Sin respuesta'
    throw new Error(msg || 'No se pudo cargar el catálogo')
  }
  return r.json()
}

export async function upsertAreaDescuentoTuberia(apiFetch, contratoId, body) {
  const r = await apiFetch(`/sicoe-obra/${contratoId}/areas-descuento-tuberia`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!r || !r.ok) {
    let msg = 'No se pudo guardar'
    try {
      const j = await r.json()
      msg = j.detail || j.message || msg
    } catch { /* noop */ }
    throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg))
  }
  return r.json()
}

export async function aplicarAreaDescuentoTuberia(apiFetch, contratoId, areaId) {
  const r = await apiFetch(
    `/sicoe-obra/${contratoId}/areas-descuento-tuberia/${areaId}/aplicar`,
    { method: 'POST' },
  )
  if (!r || !r.ok) {
    throw new Error('No se pudieron actualizar los registros')
  }
  return r.json()
}
