import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { sicoeAplicarFiltrosCombinados } from './sicoeFiltrosCombinacion.js'

const ETB = '8.ETB REDES SECAS'
const CODENSA = '8.CODENSA REDES SECAS'

const UNIVERSO = [
  { id: 35106, capitulo_efectivo: CODENSA, item_numero: '8.07', acta_rpo_id: 76, editado_por_id: 5, corte_id: 10, nivel4_estado: 'Aprobado', nivel1_estado: 'Aprobado' },
  { id: 99, capitulo_efectivo: ETB, item_numero: '8.07', acta_rpo_id: 76, editado_por_id: 5, corte_id: 11, nivel4_estado: 'No Revisado', nivel1_estado: 'Aprobado' },
  { id: 100, capitulo_efectivo: ETB, item_numero: '8.01', acta_rpo_id: 10, editado_por_id: 9, corte_id: 11, nivel4_estado: 'Pendiente', nivel1_estado: 'Pendiente' },
  { id: 101, capitulo_efectivo: ETB, item_numero: '8.07', acta_rpo_id: 76, editado_por_id: 5, corte_id: 12, nivel4_estado: 'Aprobado', nivel1_estado: 'Aprobado' },
]

function ids(regs) {
  return regs.map((r) => r.id)
}

function cumpleCapa(reg, capa) {
  const fld = `nivel${capa.nivel}_estado`
  return String(reg[fld] || '') === String(capa.estado || '')
}

describe('sicoeFiltrosCombinacion', () => {
  it('sin filtros conserva el universo', () => {
    assert.deepEqual(ids(sicoeAplicarFiltrosCombinados(UNIVERSO, {})), [35106, 99, 100, 101])
  })

  it('solo capítulo efectivo', () => {
    assert.deepEqual(
      ids(sicoeAplicarFiltrosCombinados(UNIVERSO, { capitulo: ETB })),
      [99, 100, 101],
    )
  })

  it('solo ítem deja homónimos de varios capítulos', () => {
    assert.deepEqual(
      ids(sicoeAplicarFiltrosCombinados(UNIVERSO, { item: '8.07' })),
      [35106, 99, 101],
    )
  })

  it('capítulo + ítem (caso captura): no CODENSA', () => {
    const out = sicoeAplicarFiltrosCombinados(UNIVERSO, {
      capitulo: ETB,
      item: '8.07',
    })
    assert.deepEqual(ids(out), [99, 101])
    assert.ok(!out.some((r) => r.capitulo_efectivo === CODENSA))
  })

  it('Acta RPO + capítulo', () => {
    assert.deepEqual(
      ids(sicoeAplicarFiltrosCombinados(UNIVERSO, { acta_rpo_id: 76, capitulo: ETB })),
      [99, 101],
    )
  })

  it('validación dos estados mismo nivel (OR)', () => {
    const out = sicoeAplicarFiltrosCombinados(
      UNIVERSO,
      {
        capas: [
          { nivel: 4, estado: 'Aprobado' },
          { nivel: 4, estado: 'No Revisado' },
        ],
      },
      { cumpleCapa },
    )
    assert.deepEqual(ids(out), [35106, 99, 101])
  })

  it('validación dos niveles (AND) + capítulo', () => {
    const out = sicoeAplicarFiltrosCombinados(
      UNIVERSO,
      {
        capitulo: ETB,
        capas: [
          { nivel: 1, estado: 'Aprobado' },
          { nivel: 4, estado: 'Aprobado' },
          { nivel: 4, estado: 'No Revisado' },
        ],
      },
      { cumpleCapa },
    )
    assert.deepEqual(ids(out), [99, 101])
  })

  it('editado por + capítulo', () => {
    assert.deepEqual(
      ids(sicoeAplicarFiltrosCombinados(UNIVERSO, { editado_por_id: 5, capitulo: ETB })),
      [99, 101],
    )
  })

  it('un corte', () => {
    assert.deepEqual(
      ids(sicoeAplicarFiltrosCombinados(UNIVERSO, { corte_id: 11 })),
      [99, 100],
    )
  })

  it('varios cortes', () => {
    assert.deepEqual(
      ids(sicoeAplicarFiltrosCombinados(UNIVERSO, { corte_ids: [10, 12] })),
      [35106, 101],
    )
  })

  it('corte + ítem', () => {
    assert.deepEqual(
      ids(sicoeAplicarFiltrosCombinados(UNIVERSO, { corte_ids: [11, 12], item: '8.07' })),
      [99, 101],
    )
  })
})
