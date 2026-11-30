/**
 * node --test frontend/src/informesSubAprobacionFiltro.test.js
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  soloAprobadosFromFiltro,
  qsSoloAprobadosSub,
  qsSinValidacionSub,
  pathConFiltroSubAprobacion,
} from './informesSubAprobacionFiltro.js'

describe('informesSubAprobacionFiltro', () => {
  it('Aprobado (default) → solo_aprobados=true', () => {
    assert.equal(soloAprobadosFromFiltro('aprobado'), true)
    assert.equal(qsSoloAprobadosSub('aprobado'), '?solo_aprobados=true')
  })

  it('Todo → solo_aprobados=false', () => {
    assert.equal(soloAprobadosFromFiltro('todo'), false)
    assert.equal(qsSoloAprobadosSub('todo'), '?solo_aprobados=false')
  })

  it('pathConFiltroSubAprobacion conserva otros query params', () => {
    const p = pathConFiltroSubAprobacion(
      '/informes/1/pdf/memoria-item/9?item_numero=1.01',
      'todo',
    )
    assert.match(p, /solo_aprobados=false/)
    assert.match(p, /item_numero=1\.01/)
  })

  it('sin_validacion solo se agrega cuando es true', () => {
    assert.equal(qsSinValidacionSub(false), '')
    assert.equal(qsSinValidacionSub(true), '?sin_validacion=true')
    const p = pathConFiltroSubAprobacion('/informes/1/pdf/corte-subcontratista/2', 'aprobado', {
      sin_validacion: 'true',
    })
    assert.match(p, /solo_aprobados=true/)
    assert.match(p, /sin_validacion=true/)
  })
})
