import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  calcularCantidadConRedondeo,
  decimalesCantidadTotal,
  formatearCantidadTotal,
  formatearDimension,
  redondearCantidadTotalDinamico,
  redondearDimension,
  totalizarCantidadRegistros,
} from './sicoeCantidadRedondeo.js'

describe('redondearCantidadTotalDinamico — regla única', () => {
  it('entero → sin decimales (valor entero)', () => {
    assert.equal(redondearCantidadTotalDinamico(24), 24)
    assert.equal(calcularCantidadConRedondeo(2, 3, 4, 1), 24)
  })

  it('no entero → 2 decimales', () => {
    assert.equal(calcularCantidadConRedondeo(5, 0.3, null, null), 1.5)
    assert.equal(redondearCantidadTotalDinamico(1.567), 1.57)
  })

  it('1,9 × 0,25 × 3 = 1,43 (ticket #795/#796)', () => {
    assert.equal(calcularCantidadConRedondeo(1.9, 0.25, 3, null), 1.43)
  })

  it('M3: espesor 0.809 → 0.81 y producto con dims redondeadas', () => {
    assert.equal(redondearDimension(0.809, 'M3'), 0.81)
    assert.equal(calcularCantidadConRedondeo(2, 0.809, 3, null, 'M3'), 4.86)
  })

  it('HA: cantidad a 3 decimales', () => {
    assert.equal(redondearCantidadTotalDinamico(1.4911, 'HA'), 1.491)
    assert.equal(calcularCantidadConRedondeo(0.335, 1, 1, null, 'HA'), 0.335)
    assert.equal(decimalesCantidadTotal(1.491, 'HA'), 3)
  })

  it('todos vacíos → 0; multiplica cantidad (× N)', () => {
    assert.equal(calcularCantidadConRedondeo(null, null, null, null), 0)
    assert.equal(calcularCantidadConRedondeo(1, 1, 1, 2), 2)
  })
})

describe('redondearDimension', () => {
  it('2 dp por defecto; HA 3 dp', () => {
    assert.equal(redondearDimension(0.015), 0.02)
    assert.equal(redondearDimension(0.015, 'HA'), 0.015)
    assert.equal(redondearDimension('1.2345'), 1.23)
    assert.equal(redondearDimension(''), null)
  })

  it('formatearDimension', () => {
    assert.equal(formatearDimension(0.81, { locale: false }), '0.81')
    assert.equal(formatearDimension(1.5, { locale: false }), '1.5')
  })
})

describe('formatearCantidadTotal y totales', () => {
  it('formato 2 dp / HA 3 dp', () => {
    assert.equal(decimalesCantidadTotal(24), 0)
    assert.equal(decimalesCantidadTotal(1.5), 2)
    assert.equal(formatearCantidadTotal(24, { locale: false }), '24')
    assert.equal(formatearCantidadTotal(1.5, { locale: false }), '1.50')
  })

  it('negativos .5 comercial en formato de pantalla', () => {
    assert.equal(formatearCantidadTotal(-3.525, { locale: false, siempre2Decimales: true }), '-3.53')
    assert.equal(formatearCantidadTotal(3.525, { locale: false, siempre2Decimales: true }), '3.53')
    assert.equal(formatearCantidadTotal(1.425, { locale: false, siempre2Decimales: true }), '1.43')
    assert.equal(formatearCantidadTotal(-1.424, { locale: false, siempre2Decimales: true }), '-1.42')
  })

  it('totalizar = suma de guardados', () => {
    const tot = totalizarCantidadRegistros([
      { cantidad_total: 0.34 },
      { cantidad_total: 0.15 },
    ])
    assert.ok(Math.abs(tot - 0.49) < 1e-9)
  })
})
