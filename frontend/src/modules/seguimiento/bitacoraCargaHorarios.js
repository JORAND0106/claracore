/**
 * Matriz de carga masiva de horarios: celdas, pegado Excel y vista previa local.
 */
import { festivoEnFecha, isDomingoIso } from '../../utils/festivosColombia.js'
import { calcularHorasExtra, hhmmAMinutos } from './bitacoraHorario.js'
import { clasificarTiempoExtra } from './bitacoraHeClasificacion.js'

export function claveCelda(tid, fecha) {
  return `${tid}|${String(fecha || '').slice(0, 10)}`
}

export function parseHoraFlexible(raw) {
  let s = String(raw || '').trim()
  if (!s) return ''
  s = s.replace(/\./g, ':').replace(/\s+/g, '')
  if (/^\d{3,4}$/.test(s)) {
    s = s.padStart(4, '0')
    s = `${s.slice(0, 2)}:${s.slice(2)}`
  }
  const m = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/)
  if (!m) return ''
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return ''
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

/** Interpreta un bloque pegado: "07:30-16:30", "07:30 16:30" o columnas Excel. */
export function parseBloqueHorario(texto) {
  const raw = String(texto || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (!raw.trim()) return []
  const lines = raw.split('\n')
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  return lines.map((line) => {
    const cols = line.split('\t')
    if (cols.length >= 2 && (parseHoraFlexible(cols[0]) || parseHoraFlexible(cols[1]))) {
      return {
        hora_ingreso: parseHoraFlexible(cols[0]),
        hora_salida: parseHoraFlexible(cols[1]),
        tramo: String(cols[2] || '').trim(),
        justificacion_horas_extra: String(cols[3] || '').trim(),
      }
    }
    const one = String(cols[0] || '').trim()
    if (!one) return { hora_ingreso: '', hora_salida: '', tramo: '', justificacion_horas_extra: '' }
    const sep = one.split(/\s*[-–aA]\s*|\s+/)
    if (sep.length >= 2) {
      return {
        hora_ingreso: parseHoraFlexible(sep[0]),
        hora_salida: parseHoraFlexible(sep[1]),
        tramo: '',
        justificacion_horas_extra: '',
      }
    }
    return {
      hora_ingreso: parseHoraFlexible(one),
      hora_salida: '',
      tramo: '',
      justificacion_horas_extra: '',
    }
  })
}

export function celdaTieneHorario(celda) {
  return Boolean(parseHoraFlexible(celda?.hora_ingreso) && parseHoraFlexible(celda?.hora_salida))
}

export function snapshotCelda(celda) {
  if (!celdaTieneHorario(celda)) return null
  return {
    hora_ingreso: parseHoraFlexible(celda.hora_ingreso),
    hora_salida: parseHoraFlexible(celda.hora_salida),
    tramo: String(celda.tramo || '').trim(),
    justificacion_horas_extra: String(celda.justificacion_horas_extra || '').trim(),
  }
}

export function celdasIguales(a, b) {
  const sa = snapshotCelda(a)
  const sb = snapshotCelda(b)
  if (!sa && !sb) return true
  if (!sa || !sb) return false
  return sa.hora_ingreso === sb.hora_ingreso
    && sa.hora_salida === sb.hora_salida
    && sa.tramo === sb.tramo
    && sa.justificacion_horas_extra === sb.justificacion_horas_extra
}

export function estadoVisualCelda(actual, baseline) {
  const a = snapshotCelda(actual)
  const b = snapshotCelda(baseline)
  if (!a && !b) return 'vacia'
  if (a && !b) return 'nueva'
  if (!a && b) return 'modificada'
  if (!celdasIguales(actual, baseline)) return 'modificada'
  return 'existente'
}

export function calcularCeldaLocal(celda, { horario, fecha }) {
  if (!celdaTieneHorario(celda)) {
    return {
      horas_extra: 0,
      tiempo_extra: 0,
      extra_diurna: 0,
      extra_nocturna: 0,
      extra_festiva_diurna: 0,
      extra_festiva_nocturna: 0,
      incompleta: Boolean(celda?.hora_ingreso || celda?.hora_salida),
    }
  }
  const extra = calcularHorasExtra({
    hora_ingreso: celda.hora_ingreso,
    hora_salida: celda.hora_salida,
    horario,
    fechaISO: fecha,
  })
  const buckets = clasificarTiempoExtra({
    hora_ingreso: celda.hora_ingreso,
    hora_salida: celda.hora_salida,
    fecha,
    horario,
    total_extra: extra,
  })
  return { ...buckets, horas_extra: extra, incompleta: false }
}

export function pendienteCelda(celda, calc) {
  if (!celdaTieneHorario(celda)) {
    if (celda?.hora_ingreso || celda?.hora_salida) return 'horario'
    return ''
  }
  if (!String(celda.tramo || '').trim()) return 'tramo'
  if (Number(calc?.horas_extra) > 0 && !String(celda.justificacion_horas_extra || '').trim()) {
    return 'justificacion'
  }
  return ''
}

export function diaSombreado(fecha) {
  return Boolean(festivoEnFecha(fecha) || isDomingoIso(fecha))
}

export function rangoSeleccion(a, b) {
  if (!a || !b) return null
  return {
    r0: Math.min(a.r, b.r),
    r1: Math.max(a.r, b.r),
    c0: Math.min(a.c, b.c),
    c1: Math.max(a.c, b.c),
  }
}

export function celdaEnRango(r, c, rango) {
  if (!rango) return false
  return r >= rango.r0 && r <= rango.r1 && c >= rango.c0 && c <= rango.c1
}

/** Serializa la selección como TSV (una fila por colaborador). */
export function serializarSeleccion(filas, fechas, rango) {
  if (!rango) return ''
  const lines = []
  for (let r = rango.r0; r <= rango.r1; r += 1) {
    const fila = filas[r]
    const cols = []
    for (let c = rango.c0; c <= rango.c1; c += 1) {
      const cel = fila?.celdas?.[fechas[c]] || {}
      if (!celdaTieneHorario(cel)) cols.push('')
      else cols.push(`${cel.hora_ingreso}-${cel.hora_salida}`)
    }
    lines.push(cols.join('\t'))
  }
  return lines.join('\n')
}

export function celdasParaServidor(filas, fechas) {
  const out = []
  for (const fila of filas || []) {
    for (const fecha of fechas || []) {
      const cel = fila.celdas?.[fecha]
      if (!celdaTieneHorario(cel)) continue
      out.push({
        rrhh_trabajador_id: fila.rrhh_trabajador_id,
        fecha,
        hora_ingreso: parseHoraFlexible(cel.hora_ingreso),
        hora_salida: parseHoraFlexible(cel.hora_salida),
        tramo: String(cel.tramo || fila.tramo || '').trim(),
        justificacion_horas_extra: String(cel.justificacion_horas_extra || '').trim(),
      })
    }
  }
  return out
}

export function horaValidaOVacia(raw) {
  const s = String(raw || '').trim()
  if (!s) return true
  return hhmmAMinutos(parseHoraFlexible(s)) != null
}
