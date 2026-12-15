import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  calcularCantidadConRedondeo,
  calcularCantidadVarillaConRedondeo,
  excelRound,
  floorArea2dec,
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
})
