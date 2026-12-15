import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { sicoeBundleToReasignarPayload } from './sicoeMoverReasignarPayload.js'
import {
  ALCANCE_SOLO_FILTRADO,
  ALCANCE_TODA_ACTA,
  sicoeBundleToMoverActaFiltroPayload,
  sicoeFiltrosSoloActaActiva,
} from './sicoeMoverActaAlcance.js'

describe('sicoeBundleToReasignarPayload', () => {
  it('mapea filtros básicos sin costos', () => {
    const body = sicoeBundleToReasignarPayload({
      fSicoe: {
        numero_registro: '42',
        subcontratista_id: '7',
        capitulo: '01',
        item: '',
        items: [],
      },
      itemsChips: [],
      capasValidacion: [],
    })
    assert.equal(body.numero_registro, 42)
    assert.equal(body.subcontratista_id, 7)
    assert.equal(body.capitulo, '01')
    assert.equal(body.pendiente_item, false)
    assert.equal('costo_directo' in body, false)
  })

  it('serializa capas de validación', () => {
    const body = sicoeBundleToReasignarPayload({
      fSicoe: { semana: '3' },
      capasValidacion: [{ nivel: 2, estado: 'Pendiente' }],
      capasValidacionOp: 'and',
    })
    assert.equal(body.semana, 3)
    assert.ok(body.validacion_capas)
    const capas = JSON.parse(body.validacion_capas)
    assert.equal(capas[0].nivel, 2)
    assert.equal(capas[0].estado, 'Pendiente')
  })
})

describe('sicoeMoverActaAlcance', () => {
  it('detecta solo filtro de acta como equivalente', () => {
    assert.equal(sicoeFiltrosSoloActaActiva({ fSicoe: { acta_rpo: '12' } }), true)
    assert.equal(sicoeFiltrosSoloActaActiva({ fSicoe: { acta_rpo: '12', item: '8.07' } }), false)
    assert.equal(
      sicoeFiltrosSoloActaActiva({
        fSicoe: { acta_rpo: '12' },
        capasValidacion: [{ nivel: 2, estado: 'Aprobado' }],
      }),
      false,
    )
  })

  it('incluye competencia y editado_por en payload de mover acta', () => {
    const body = sicoeBundleToMoverActaFiltroPayload({
      fSicoe: {
        acta_rpo: '5',
        competencia: 'IDU',
        editados_por: ['12', '34'],
        item: '8.07',
      },
      itemsChips: ['8.07'],
      capasValidacion: [],
    })
    assert.equal(body.competencia, 'IDU')
    assert.equal(body.editado_por_filtro, JSON.stringify([12, 34]))
    assert.ok(body.items_filtro || body.item)
    assert.equal(ALCANCE_TODA_ACTA, 'toda_acta')
    assert.equal(ALCANCE_SOLO_FILTRADO, 'solo_filtrado')
  })
})
