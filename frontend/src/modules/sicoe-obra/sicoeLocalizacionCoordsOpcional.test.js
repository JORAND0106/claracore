import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  validarLocalizacion,
  sicoeFmtAbscisasRegistro,
  sicoeFmtCostadoRegistro,
  fmtLocCorta,
} from './sicoeLocalizacionHelpers.js'

describe('sicoeFmtAbscisasRegistro / sicoeFmtCostadoRegistro', () => {
  it('formatea abscisas compactas y acepta snake/camel', () => {
    assert.equal(sicoeFmtAbscisasRegistro({ abs_inicio: 1265, abs_final: 1300 }), 'K1+265 – K1+300')
    assert.equal(sicoeFmtAbscisasRegistro({ absInicio: 100, absFinal: 100 }), 'K0+100')
    assert.equal(sicoeFmtAbscisasRegistro({}), '')
  })

  it('costado usa margen → calzada → costado; vacío sin error', () => {
    assert.equal(sicoeFmtCostadoRegistro({ margen: 'Izquierda' }), 'Izquierda')
    assert.equal(sicoeFmtCostadoRegistro({ calzada: 'Derecha' }), 'Derecha')
    assert.equal(sicoeFmtCostadoRegistro({ costado: 'Centro' }), 'Centro')
    assert.equal(sicoeFmtCostadoRegistro({ margen: '  ', calzada: '' }), '')
    assert.equal(sicoeFmtCostadoRegistro(null), '')
  })

  it('fmtLocCorta incluye costado', () => {
    const s = fmtLocCorta({
      pkSeleccionado: { pk_id: 'PK-1' },
      absInicio: 100,
      absFinal: 200,
      margen: 'Izquierda',
    })
    assert.match(s, /PK-1/)
    assert.match(s, /Izquierda/)
    assert.match(s, /K0\+100/)
  })
})

describe('validarLocalizacion — coordenadas no obligatorias al reportar', () => {
  it('acepta localización completa sin GPS ni vértices', () => {
    const { ok, errores } = validarLocalizacion({
      pkSeleccionado: { id: 1, civ: 'C1' },
      margen: 'Izquierda',
      absInicio: 100,
      absFinal: 120,
      nodoIni: 'N1',
      nodoFin: 'N2',
    })
    assert.equal(ok, true)
    assert.deepEqual(errores, {})
  })

  it('no exige coordLat/coordLng', () => {
    const { ok } = validarLocalizacion({
      pk_id_id: 9,
      margen: 'Derecha',
      absInicio: '0',
      absFinal: '10',
      nodoIni: 'A',
      nodoFin: 'B',
      coordLat: null,
      coordLng: null,
    })
    assert.equal(ok, true)
  })
})
