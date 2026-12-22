/**
 * Clasificación de tiempo extra en 4 tipos.
 * Espejo de backend/bitacora_he_clasificacion.py — no cambia el total ya calculado.
 */
import { festivoEnFecha, isDomingoIso } from '../../utils/festivosColombia.js'
import {
  NOCTURNO_FIN_DEFAULT,
  NOCTURNO_INICIO_DEFAULT,
  diaHorarioParaFecha,
  hhmmAMinutos,
  normalizeHorario,
  tieneJornadaOrdinaria,
} from './bitacoraHorario.js'

const MIN_DIA = 24 * 60

function addDaysIso(iso, days) {
  const m = String(iso || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) return null
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + Number(days), 12, 0, 0))
  if (Number.isNaN(dt.getTime())) return null
  return dt.toISOString().slice(0, 10)
}

export function esDomingoOFestivoCo(fechaISO) {
  const f = String(fechaISO || '').slice(0, 10)
  if (isDomingoIso(f)) return true
  return Boolean(festivoEnFecha(f))
}

function limitesNocturno(horario) {
  const h = normalizeHorario(horario)
  let ini = hhmmAMinutos(h.nocturno_inicio || NOCTURNO_INICIO_DEFAULT)
  let fin = hhmmAMinutos(h.nocturno_fin || NOCTURNO_FIN_DEFAULT)
  if (ini == null) ini = hhmmAMinutos(NOCTURNO_INICIO_DEFAULT) ?? 19 * 60
  if (fin == null) fin = hhmmAMinutos(NOCTURNO_FIN_DEFAULT) ?? 6 * 60
  return [ini, fin]
}

function minutoNocturno(m, nocheIni, nocheFin) {
  const x = ((m % MIN_DIA) + MIN_DIA) % MIN_DIA
  if (nocheIni >= nocheFin) return x >= nocheIni || x < nocheFin
  return x >= nocheIni && x < nocheFin
}

function restarIntervalo(segs, cut0, cut1) {
  if (cut1 <= cut0) return segs
  const out = []
  for (const [a, b] of segs) {
    if (b <= cut0 || a >= cut1) {
      out.push([a, b])
      continue
    }
    if (a < cut0) out.push([a, cut0])
    if (b > cut1) out.push([cut1, b])
  }
  return out.filter(([a, b]) => b > a)
}

function workedAbsSegments(horaIngreso, horaSalida, almuerzoInicio = '', almuerzoFin = '') {
  const ini = hhmmAMinutos(horaIngreso)
  const fin = hhmmAMinutos(horaSalida)
  if (ini == null || fin == null) return []
  let segs
  if (fin > ini) segs = [[ini, fin]]
  else if (fin < ini) segs = [[ini, MIN_DIA], [MIN_DIA, MIN_DIA + fin]]
  else return []
  const a0 = hhmmAMinutos(almuerzoInicio)
  const a1 = hhmmAMinutos(almuerzoFin)
  if (a0 != null && a1 != null && a1 > a0) segs = restarIntervalo(segs, a0, a1)
  return segs
}

function ordinaryAbsSegments(horario, fechaISO) {
  if (!tieneJornadaOrdinaria(horario, fechaISO)) return []
  const dia = diaHorarioParaFecha(horario, fechaISO)
  if (!dia?.laborable) return []
  const e0 = hhmmAMinutos(dia.entrada)
  const e1 = hhmmAMinutos(dia.salida)
  if (e0 == null || e1 == null || e1 <= e0) return []
  let segs = [[e0, e1]]
  const a0 = hhmmAMinutos(dia.almuerzo_inicio)
  const a1 = hhmmAMinutos(dia.almuerzo_fin)
  if (a0 != null && a1 != null && a1 > a0) segs = restarIntervalo(segs, a0, a1)
  return segs
}

function extraSegmentsFromWorked(worked, ordinary) {
  let segs = worked.map((s) => [...s])
  for (const [o0, o1] of ordinary) segs = restarIntervalo(segs, o0, o1)
  return segs
}

function tomarUltimosMinutos(segs, minutos) {
  if (minutos <= 0 || !segs.length) return []
  const total = segs.reduce((n, [a, b]) => n + (b - a), 0)
  if (minutos >= total) return segs.map((s) => [...s])
  let need = minutos
  const outRev = []
  for (let i = segs.length - 1; i >= 0; i -= 1) {
    const [a, b] = segs[i]
    const leng = b - a
    if (leng <= need) {
      outRev.push([a, b])
      need -= leng
    } else {
      outRev.push([b - need, b])
      need = 0
    }
    if (need <= 0) break
  }
  return outRev.reverse()
}

function partirPorNocturno(segs, nocheIni, nocheFin) {
  const cuts = new Set([0, MIN_DIA, 2 * MIN_DIA])
  for (const base of [0, MIN_DIA]) {
    cuts.add(base + nocheIni)
    cuts.add(base + nocheFin)
  }
  const cutList = [...cuts].sort((a, b) => a - b)
  const out = []
  for (const [a, b] of segs) {
    let cur = a
    for (const c of cutList) {
      if (c <= a) continue
      if (c >= b) break
      if (c > cur) {
        const mid = Math.floor((cur + c) / 2)
        out.push([cur, c, minutoNocturno(mid % MIN_DIA, nocheIni, nocheFin)])
        cur = c
      }
    }
    if (b > cur) {
      const mid = Math.floor((cur + b) / 2)
      out.push([cur, b, minutoNocturno(mid % MIN_DIA, nocheIni, nocheFin)])
    }
  }
  return out.filter(([a, b]) => b > a)
}

const EMPTY = {
  extra_diurna: 0,
  extra_nocturna: 0,
  extra_festiva_diurna: 0,
  extra_festiva_nocturna: 0,
  tiempo_extra: 0,
}

/**
 * @returns {{ extra_diurna, extra_nocturna, extra_festiva_diurna, extra_festiva_nocturna, tiempo_extra }}
 */
export function clasificarTiempoExtra({
  hora_ingreso,
  hora_salida,
  fecha,
  horario,
  total_extra,
} = {}) {
  const totalNum = Number(total_extra || 0)
  if (!Number.isFinite(totalNum) || totalNum <= 0) return { ...EMPTY }
  const total = Math.round(totalNum * 100) / 100
  const d0 = String(fecha || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d0)) {
    return { ...EMPTY, extra_diurna: total, tiempo_extra: total }
  }
  const h = normalizeHorario(horario)
  const dia = diaHorarioParaFecha(h, d0)
  const worked = workedAbsSegments(
    hora_ingreso,
    hora_salida,
    dia?.almuerzo_inicio,
    dia?.almuerzo_fin,
  )
  const ordinary = ordinaryAbsSegments(h, d0)
  let extraSegs = extraSegmentsFromWorked(worked, ordinary)
  const needMin = Math.round(total * 60)
  if (needMin <= 0) return { ...EMPTY, tiempo_extra: total }

  const sumExtra = extraSegs.reduce((n, [a, b]) => n + (b - a), 0)
  if (sumExtra <= 0) extraSegs = tomarUltimosMinutos(worked, needMin)
  else if (Math.abs(sumExtra - needMin) > 1) {
    extraSegs = sumExtra > needMin
      ? tomarUltimosMinutos(extraSegs, needMin)
      : tomarUltimosMinutos(worked, needMin)
  }

  const [nocheIni, nocheFin] = limitesNocturno(h)
  const pieces = partirPorNocturno(extraSegs, nocheIni, nocheFin)
  const buckets = {
    extra_diurna: 0,
    extra_nocturna: 0,
    extra_festiva_diurna: 0,
    extra_festiva_nocturna: 0,
  }
  for (const [a, b, noc] of pieces) {
    const mid = Math.floor((a + b) / 2)
    const dayOff = Math.floor(mid / MIN_DIA)
    const d = addDaysIso(d0, dayOff)
    const fest = esDomingoOFestivoCo(d)
    const mins = b - a
    if (fest && noc) buckets.extra_festiva_nocturna += mins
    else if (fest) buckets.extra_festiva_diurna += mins
    else if (noc) buckets.extra_nocturna += mins
    else buckets.extra_diurna += mins
  }
  const asH = {}
  for (const k of Object.keys(buckets)) asH[k] = Math.round((buckets[k] / 60) * 100) / 100
  const suma = Math.round(Object.values(asH).reduce((n, v) => n + v, 0) * 100) / 100
  const diff = Math.round((total - suma) * 100) / 100
  if (Math.abs(diff) >= 0.01) {
    const keyMax = Object.keys(asH).reduce((best, k) => (asH[k] > asH[best] ? k : best), 'extra_diurna')
    asH[keyMax] = Math.round((asH[keyMax] + diff) * 100) / 100
    if (asH[keyMax] < 0) asH[keyMax] = 0
  }
  asH.tiempo_extra = total
  return asH
}

export function etiquetaTiposExtra(calc) {
  if (!calc || !(Number(calc.tiempo_extra) > 0)) return ''
  const parts = []
  if (calc.extra_diurna > 0) parts.push(`ED ${fmt(calc.extra_diurna)}`)
  if (calc.extra_nocturna > 0) parts.push(`EN ${fmt(calc.extra_nocturna)}`)
  if (calc.extra_festiva_diurna > 0) parts.push(`EFD ${fmt(calc.extra_festiva_diurna)}`)
  if (calc.extra_festiva_nocturna > 0) parts.push(`EFN ${fmt(calc.extra_festiva_nocturna)}`)
  return parts.join(' · ')
}

function fmt(n) {
  const v = Number(n) || 0
  return Number.isInteger(v) ? String(v) : v.toFixed(2)
}
