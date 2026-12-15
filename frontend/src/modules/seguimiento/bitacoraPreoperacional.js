/**
 * Preoperacional diario de maquinaria — calificación y helpers de UI.
 * La checklist llega del API (config editable); aquí solo la lógica.
 */

export const MAX_FOTOS_PREOPERACIONAL = 6
export const UMBRAL_PONDERADO_DEFAULT = 90
export const MSG_MAX_FOTOS =
  `Ya se alcanzó el máximo de ${MAX_FOTOS_PREOPERACIONAL} fotos en este preoperacional.`

const PESOS = {
  bueno: 1,
  si: 1,
  regular: 0.5,
  malo: 0,
  no: 0,
  na: null,
}

export function emptyPreoperacional() {
  return {
    version: 1,
    diligenciado: false,
    horometro: '',
    respuestas: {},
    pct_criticos: 100,
    pct_ponderado: 100,
    resultado: null,
    motivo_rechazo: '',
    completo: false,
    actualizado_at: '',
  }
}

export function preoperacionalFromUso(uso) {
  const raw = uso?.preoperacional
  if (!raw || typeof raw !== 'object') return emptyPreoperacional()
  return {
    ...emptyPreoperacional(),
    ...raw,
    respuestas: raw.respuestas && typeof raw.respuestas === 'object' ? raw.respuestas : {},
  }
}

export function normEstado(raw, modo = 'estados') {
  let s = String(raw || '').trim().toLowerCase()
  const aliases = {
    b: 'bueno', good: 'bueno', ok: 'bueno',
    r: 'regular',
    m: 'malo', bad: 'malo',
    'n/a': 'na', 'no aplica': 'na', no_aplica: 'na',
    sí: 'si', yes: 'si',
  }
  s = aliases[s] || s
  if (modo === 'si_no') {
    if (s === 'si' || s === 'bueno') return 'si'
    if (s === 'no' || s === 'malo') return 'no'
    return ''
  }
  if (s === 'si') return 'bueno'
  if (s === 'no') return 'malo'
  return ['bueno', 'regular', 'malo', 'na'].includes(s) ? s : ''
}

export function flatItems(secciones = []) {
  const out = []
  for (const sec of secciones || []) {
    for (const it of sec.items || []) {
      if (it?.id) out.push(it)
    }
  }
  return out
}

export function contarFotos(respuestas = {}) {
  let n = 0
  for (const r of Object.values(respuestas || {})) {
    if (Array.isArray(r?.fotos)) n += r.fotos.length
  }
  return n
}

export function calificarPreoperacional(respuestas, {
  secciones = [],
  umbralPonderado = UMBRAL_PONDERADO_DEFAULT,
} = {}) {
  const items = flatItems(secciones)
  let critOk = 0
  let critTot = 0
  const critFallas = []
  let restSum = 0
  let restTot = 0
  let respondidos = 0

  for (const it of items) {
    const row = respuestas?.[it.id]
    const estado = normEstado(row?.estado, it.modo || 'estados')
    if (estado) respondidos += 1
    const peso = Object.prototype.hasOwnProperty.call(PESOS, estado) ? PESOS[estado] : null
    if (peso == null) continue
    if (it.critico) {
      critTot += 1
      if (peso >= 1) critOk += 1
      else critFallas.push(it.label || it.id)
    } else {
      restTot += 1
      restSum += peso
    }
  }

  const pctCriticos = critTot ? Math.round((1000 * critOk) / critTot) / 10 : 100
  const pctPonderado = restTot ? Math.round((1000 * restSum) / restTot) / 10 : 100
  const motivos = []
  if (critFallas.length) {
    motivos.push(`Crítico(s) en Regular/Malo/No: ${critFallas.slice(0, 5).join('; ')}${critFallas.length > 5 ? '…' : ''}`)
  }
  if (restTot && pctPonderado < Number(umbralPonderado)) {
    motivos.push(`Ponderado del resto ${pctPonderado}% < umbral ${Number(umbralPonderado)}%`)
  }

  let resultado = null
  let motivo = ''
  if (respondidos > 0) {
    if (motivos.length) {
      resultado = 'rechazado'
      motivo = motivos.join(' · ')
    } else {
      resultado = 'apto'
    }
  }

  const completo = respondidos > 0 && items.every((it) => (
    !!normEstado(respuestas?.[it.id]?.estado, it.modo || 'estados')
  ))

  return {
    pct_criticos: pctCriticos,
    pct_ponderado: pctPonderado,
    resultado,
    motivo_rechazo: motivo,
    respondidos,
    completo,
  }
}

export function alertaPreoperacionalFila(uso) {
  const p = preoperacionalFromUso(uso)
  const resultado = String(p.resultado || '').toLowerCase()
  const diligenciado = Boolean(
    p.diligenciado || resultado || (p.respuestas && Object.keys(p.respuestas).length),
  )
  if (resultado === 'apto') {
    return { estado: 'apto', label: 'Apto', tooltip: 'Preoperacional apto' }
  }
  if (resultado === 'rechazado') {
    return {
      estado: 'rechazado',
      label: 'Rechazado',
      tooltip: 'Equipo rechazado en el preoperacional',
    }
  }
  if (diligenciado) {
    return { estado: 'parcial', label: 'En curso', tooltip: 'Preoperacional incompleto' }
  }
  return {
    estado: 'sin',
    label: 'Sin preop.',
    tooltip: 'Sin preoperacional del día',
    tieneLegacy: Array.isArray(uso?.preoperacionales) && uso.preoperacionales.length > 0,
  }
}

export function conteoSinPreoperacional(usos = []) {
  return (usos || []).filter((u) => {
    if (!String(u?.equipo_nombre || '').trim()) return false
    return alertaPreoperacionalFila(u).estado === 'sin'
  }).length
}

/** Fusiona calificación en el objeto preoperacional para guardar. */
export function preoperacionalParaPayload(pre, { secciones = [], umbralPonderado = UMBRAL_PONDERADO_DEFAULT } = {}) {
  const base = pre && typeof pre === 'object' ? pre : emptyPreoperacional()
  const cal = calificarPreoperacional(base.respuestas || {}, { secciones, umbralPonderado })
  return {
    version: 1,
    diligenciado: cal.respondidos > 0,
    horometro: String(base.horometro || '').trim(),
    respuestas: base.respuestas || {},
    pct_criticos: cal.pct_criticos,
    pct_ponderado: cal.pct_ponderado,
    resultado: cal.resultado,
    motivo_rechazo: cal.motivo_rechazo,
    completo: cal.completo,
    actualizado_at: cal.respondidos > 0
      ? (base.actualizado_at || new Date().toISOString())
      : '',
  }
}
