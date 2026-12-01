import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  calcularAreaDescuentoCliente,
  floorArea2dec,
  floorAreaFiltro2dec,
  formatearExplicacionAreaCliente,
} from './sicoeAreasDescuentoTuberia.js'

describe('áreas descuento tubería', () => {
  it('floor 0,4752 → 0,47', () => {
    assert.equal(floorArea2dec(0.4752), 0.47)
  })

  it('filtro no queda en 0', () => {
    assert.equal(floorAreaFiltro2dec(0.004), 0.01)
  })

  it('medio tubo 36" radio 0,55 → 0,47', () => {
    const calc = calcularAreaDescuentoCliente(0.55, 'medio')
    assert.equal(calc.area_redondeada, 0.47)
    const exp = formatearExplicacionAreaCliente({
      diametroLabel: '36"',
      radioExteriorM: 0.55,
      tipo: 'medio',
      areaExacta: calc.area_exacta,
      areaRedondeada: calc.area_redondeada,
    })
    assert.match(exp, /0,47/)
    assert.match(exp, /medio tubo 36/)
  })
})
