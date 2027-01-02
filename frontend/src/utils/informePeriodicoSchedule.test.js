import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  getActiveInformePeriodicoSlotId,
  INFORME_PERIODICO_SLOTS_PROD,
  isInformePeriodicoWeekday,
  minutesOfDay,
} from './informePeriodicoSchedule.js'

/** Instantánea UTC que en Colombia (UTC−5) cae en la fecha/hora indicada. */
function bogota(y, m, day, h, min) {
  return new Date(Date.UTC(y, m - 1, day, h + 5, min, 0, 0))
}

describe('informePeriodicoSchedule', () => {
  it('lunes 9:00 Colombia activa ventana 0900 aunque el dispositivo esté en UTC', () => {
    const dt = bogota(2026, 8, 3, 9, 0)
    assert.equal(getActiveInformePeriodicoSlotId(dt), '2026-08-03_0900')
  })

  it('lunes 8:59 Colombia fuera de horario', () => {
    assert.equal(getActiveInformePeriodicoSlotId(bogota(2026, 8, 3, 8, 59)), null)
  })

  it('lunes 15:30 Colombia sigue en la única ventana 0900 del día', () => {
    assert.equal(getActiveInformePeriodicoSlotId(bogota(2026, 8, 3, 15, 30)), '2026-08-03_0900')
  })

  it('sábado Colombia fuera de horario', () => {
    const sabado = bogota(2026, 8, 1, 10, 0)
    assert.equal(isInformePeriodicoWeekday(sabado), false)
    assert.equal(getActiveInformePeriodicoSlotId(sabado), null)
  })

  it('medianoche Colombia del martes no usa el día UTC', () => {
    // 2026-08-04 04:30 UTC = 2026-08-03 23:30 Colombia (lunes)
    const dt = new Date(Date.UTC(2026, 7, 4, 4, 30, 0))
    assert.equal(isInformePeriodicoWeekday(dt), true)
    assert.equal(minutesOfDay(dt), 23 * 60 + 30)
    assert.equal(getActiveInformePeriodicoSlotId(dt), '2026-08-03_0900')
  })

  it('horario de producción: una sola franja a las 9:00', () => {
    assert.equal(INFORME_PERIODICO_SLOTS_PROD.length, 1)
    assert.deepEqual(
      INFORME_PERIODICO_SLOTS_PROD.map((s) => s.key),
      ['0900'],
    )
  })

  it('el día siguiente después de las 9 vuelve a tener ventana propia', () => {
    assert.equal(getActiveInformePeriodicoSlotId(bogota(2026, 8, 4, 9, 0)), '2026-08-04_0900')
  })
})
