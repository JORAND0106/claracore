/**
 * node --test src/modules/seguimiento/bitacoraHeClasificacion.test.js
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { calcularHorasExtra, horarioDefault } from './bitacoraHorario.js'
import { clasificarTiempoExtra } from './bitacoraHeClasificacion.js'

function suma(c) {
  return Math.round((
    c.extra_diurna + c.extra_nocturna + c.extra_festiva_diurna + c.extra_festiva_nocturna
  ) * 100) / 100
}

describe('bitacoraHeClasificacion', () => {
  it('extra diurna en día ordinario', () => {
    const h = horarioDefault()
    const total = calcularHorasExtra({
      hora_ingreso: '07:30',
      hora_salida: '18:30',
      horario: h,
      fechaISO: '2026-11-10',
    })
    assert.equal(total, 2)
    const c = clasificarTiempoExtra({
      hora_ingreso: '07:30',
      hora_salida: '18:30',
      fecha: '2026-11-10',
      horario: h,
      total_extra: total,
    })
    assert.equal(c.tiempo_extra, 2)
    assert.equal(suma(c), 2)
    assert.equal(c.extra_diurna, 2)
    assert.equal(c.extra_nocturna, 0)
  })

  it('domingo reparte en festiva', () => {
    const h = horarioDefault()
    const total = calcularHorasExtra({
      hora_ingreso: '07:30',
      hora_salida: '12:00',
      horario: h,
      fechaISO: '2026-11-15',
    })
    assert.ok(total > 0)
    const c = clasificarTiempoExtra({
      hora_ingreso: '07:30',
      hora_salida: '12:00',
      fecha: '2026-11-15',
      horario: h,
      total_extra: total,
    })
    assert.equal(suma(c), Math.round(total * 100) / 100)
    assert.equal(c.extra_diurna, 0)
    assert.equal(c.extra_festiva_diurna, c.tiempo_extra)
  })
})
