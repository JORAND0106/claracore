/** Horario del popup de informe de validación (lun–vie). Una sola ventana diaria a las 9:00 hora Colombia. */
import { TZ_COLOMBIA } from './fechaColombia.js'

export const INFORME_PERIODICO_SLOTS_PROD = [
  { key: '0900', startMinutes: 9 * 60 + 0 },
]

/** Slots activos (producción). Ordenados por hora. */
export const INFORME_PERIODICO_SLOTS = [...INFORME_PERIODICO_SLOTS_PROD].sort(
  (a, b) => a.startMinutes - b.startMinutes,
)

const WEEKDAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

/** Partes de calendario en America/Bogota, independientes de la zona del dispositivo. */
export function partesColombia(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ_COLOMBIA,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]))
  const hour = Number(parts.hour === '24' ? '0' : parts.hour)
  const minute = Number(parts.minute)
  return {
    weekday: WEEKDAY_INDEX[parts.weekday] ?? 0,
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour,
    minute,
    minutes: hour * 60 + minute,
  }
}

export function isInformePeriodicoWeekday(date = new Date()) {
  const d = partesColombia(date).weekday
  return d >= 1 && d <= 5
}

/** Minutos desde medianoche en hora Colombia. */
export function minutesOfDay(date = new Date()) {
  return partesColombia(date).minutes
}

function formatSlotId(date, slot) {
  const p = partesColombia(date)
  return `${p.year}-${p.month}-${p.day}_${slot.key}`
}

/**
 * Identificador estable de la ventana horaria activa, p. ej. "2026-08-03_0900".
 * null si fuera de horario o fin de semana (hora Colombia).
 */
export function getActiveInformePeriodicoSlotId(date = new Date()) {
  if (!isInformePeriodicoWeekday(date)) return null

  const mins = minutesOfDay(date)
  const first = INFORME_PERIODICO_SLOTS[0].startMinutes
  if (mins < first) return null
  let active = INFORME_PERIODICO_SLOTS[0]
  for (const slot of INFORME_PERIODICO_SLOTS) {
    if (mins >= slot.startMinutes) active = slot
  }
  return formatSlotId(date, active)
}
