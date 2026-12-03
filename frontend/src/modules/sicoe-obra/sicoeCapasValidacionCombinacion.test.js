import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  sicoeAgruparCapasPorCampo,
  sicoeRegistroCumpleCapasAgrupadas,
  sicoeResumenCapasValidacion,
} from './sicoeCapasValidacionCombinacion.js'

describe('sicoeCapasValidacionCombinacion', () => {
  it('resume mismo nivel con o', () => {
    const txt = sicoeResumenCapasValidacion(
      [
        { nivel: 4, estado: 'Aprobado' },
        { nivel: 4, estado: 'No Revisado' },
      ],
      { 4: 'Nivel 4 · Interventoría' },
    )
    assert.equal(txt, 'Nivel 4 · Interventoría: Aprobado o No Revisado')
  })

  it('resume niveles distintos con punto medio (AND)', () => {
    const txt = sicoeResumenCapasValidacion(
      [
        { nivel: 1, estado: 'Aprobado' },
        { nivel: 4, estado: 'Pendiente' },
      ],
      { 1: 'Nivel 1', 4: 'Nivel 4' },
    )
    assert.equal(txt, 'Nivel 1: Aprobado · Nivel 4: Pendiente')
  })

  it('agrupa por campo de nivel', () => {
    const g = sicoeAgruparCapasPorCampo([
      { nivel: 4, estado: 'Aprobado' },
      { nivel: 4, estado: 'No Revisado' },
      { nivel: 2, estado: 'Pendiente' },
    ])
    assert.equal(g.length, 2)
    assert.equal(g[0][0], 'nivel4_estado')
    assert.equal(g[0][1].length, 2)
    assert.equal(g[1][0], 'nivel2_estado')
  })

  it('cumple OR mismo nivel', () => {
    const capas = [
      { nivel: 4, estado: 'Aprobado' },
      { nivel: 4, estado: 'No Revisado' },
    ]
    const cumple = (reg, c) => String(reg.nivel4_estado || '') === String(c.estado)
    assert.equal(
      sicoeRegistroCumpleCapasAgrupadas({ nivel4_estado: 'Aprobado' }, capas, cumple),
      true,
    )
    assert.equal(
      sicoeRegistroCumpleCapasAgrupadas({ nivel4_estado: 'No Revisado' }, capas, cumple),
      true,
    )
    assert.equal(
      sicoeRegistroCumpleCapasAgrupadas({ nivel4_estado: 'Pendiente' }, capas, cumple),
      false,
    )
  })

  it('exige AND entre niveles', () => {
    const capas = [
      { nivel: 1, estado: 'Aprobado' },
      { nivel: 4, estado: 'Aprobado' },
      { nivel: 4, estado: 'No Revisado' },
    ]
    const cumple = (reg, c) => {
      const fld = c.nivel === 1 ? 'nivel1_estado' : 'nivel4_estado'
      return String(reg[fld] || '') === String(c.estado)
    }
    assert.equal(
      sicoeRegistroCumpleCapasAgrupadas(
        { nivel1_estado: 'Aprobado', nivel4_estado: 'No Revisado' },
        capas,
        cumple,
      ),
      true,
    )
    assert.equal(
      sicoeRegistroCumpleCapasAgrupadas(
        { nivel1_estado: 'Pendiente', nivel4_estado: 'Aprobado' },
        capas,
        cumple,
      ),
      false,
    )
  })
})
