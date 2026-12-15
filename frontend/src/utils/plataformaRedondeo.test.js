import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  calcularCantidadConRedondeo,
  calcularCantidadVarillaConRedondeo,
  excelRound,
  floorArea2dec,
  formatearCantidadTotal,
  redondearCantidad,
  redondearCostoDirecto,
  redondearPesoKgM,
} from './plataformaRedondeo.js'

describe('regla única plataforma — casos fijos', () => {
  it('1,9 × 0,25 × 3 = 1,43 (no 1,42)', () => {
    assert.notEqual(1.9 * 0.25 * 3, 1.425) // precondición float
    assert.equal(calcularCantidadConRedondeo(1.9, 0.25, 3, null), 1.43)
    assert.equal(calcularCantidadConRedondeo('1.9', '0.25', '3', null), 1.43)
  })

  it('resultado entero', () => {
    assert.equal(calcularCantidadConRedondeo(2, 3, 4, 1), 24)
  })

  it('tercer decimal en 4 no sube', () => {
    assert.equal(redondearCantidad(1.424), 1.42)
    assert.equal(excelRound(1.424, 2), 1.42)
  })

  it('HA a 3 decimales', () => {
    assert.equal(redondearCantidad(1.4911, 'HA'), 1.491)
    assert.equal(calcularCantidadConRedondeo(0.335, 1, 1, null, 'HA'), 0.335)
  })

  it('menor a 0,01 anti-cero', () => {
    assert.equal(redondearCantidad(0.00375), 0.004)
    assert.equal(redondearCantidad(0.0004), 0.0004)
  })

  it('varilla peso 3dp', () => {
    assert.equal(redondearPesoKgM(0.9944), 0.994)
    assert.equal(calcularCantidadVarillaConRedondeo(6, 0.994, 4), 23.86)
  })

  it('área descuento tubería floor', () => {
    assert.equal(floorArea2dec(0.4752), 0.47)
    assert.equal(floorArea2dec(0.4799), 0.47)
  })

  it('costo directo un solo redondeo comercial', () => {
    assert.equal(redondearCostoDirecto(1.43, 1000), 1430)
    assert.equal(excelRound(2.5, 0), 3)
  })

  it('casos obligatorios HALF_UP (PDF=Excel)', () => {
    const casos = [
      [3.525, 2, 3.53],
      [-3.525, 2, -3.53],
      [4.935, 2, 4.94],
      [0.345, 2, 0.35],
      [0.015, 2, 0.02],
      [2.675, 2, 2.68],
      [1.005, 2, 1.01],
      [0.0045, 3, 0.005],
      [125.1, 2, 125.1],
      [84, 2, 84],
    ]
    for (const [v, n, exp] of casos) {
      assert.equal(excelRound(v, n), exp, String(v))
      assert.equal(excelRound(String(v), n), exp, `str ${v}`)
    }
    assert.equal(formatearCantidadTotal('3.525', { locale: false, siempre2Decimales: true }), '3.53')
    assert.equal(formatearCantidadTotal('4.935', { locale: false, siempre2Decimales: true }), '4.94')
    assert.equal(formatearCantidadTotal(84, { locale: false }), '84')
  })

  it('ticket pantallas: 5 aleja del cero en positivos y negativos', () => {
    // Math.round del navegador acerca −3,525 al cero (−3,52); comercial → −3,53
    assert.notEqual(Math.round(-3.525 * 100) / 100, -3.53)
    assert.equal(excelRound(-3.525, 2), -3.53)
    assert.equal(redondearCantidad(-3.525), -3.53)
    assert.equal(excelRound(3.525, 2), 3.53)
    assert.equal(redondearCantidad(3.525), 3.53)
    assert.equal(excelRound(1.425, 2), 1.43)
    assert.equal(redondearCantidad(1.425), 1.43)
    assert.equal(excelRound(-1.424, 2), -1.42)
    assert.equal(redondearCantidad(-1.424), -1.42)
    assert.equal(calcularCantidadConRedondeo(2, 3, 4, 1), 24)
    assert.equal(redondearCantidad(1.4911, 'HA'), 1.491)
    assert.equal(redondearCantidad(0.00375), 0.004)
    // Descuento área captura: 7,5 × 0,47 × −1 → −3,53; CD −$671.741
    assert.equal(calcularCantidadConRedondeo(7.5, 0.47, null, -1), -3.53)
    assert.equal(redondearCostoDirecto(-3.53, 190295), -671741)
    assert.notEqual(redondearCostoDirecto(-3.52, 190295), -671741)
  })
})
