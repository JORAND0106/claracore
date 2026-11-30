import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  sicoeCorteNumeroDeRegistro,
  sicoeCorteTooltipPeriodo,
  sicoeElegirCortePorFecha,
  sicoeFmtCorteNo,
} from './sicoeCorteEtiqueta.js'

describe('sicoeCorteEtiqueta', () => {
  it('formatea Corte No. X sin usar id', () => {
    assert.equal(sicoeFmtCorteNo(2), 'Corte No. 2')
    assert.equal(sicoeFmtCorteNo(null), 'Sin Corte')
    assert.equal(sicoeFmtCorteNo(0), 'Sin Corte')
  })

  it('tooltip de período', () => {
    assert.equal(
      sicoeCorteTooltipPeriodo({ fecha_inicio: '2026-01-01', fecha_fin: '2026-01-15' }),
      '2026-01-01 – 2026-01-15',
    )
  })

  it('numero de registro nunca cae al id interno', () => {
    assert.equal(
      sicoeCorteNumeroDeRegistro({
        registro: { corte_id: 16 },
        listaCortes: [{ id: 16, consecutivo: 2 }],
      }),
      2,
    )
    assert.equal(
      sicoeCorteNumeroDeRegistro({
        registro: { corte_id: 16 },
        listaCortes: [],
      }),
      null,
    )
    assert.equal(
      sicoeCorteNumeroDeRegistro({
        registro: { corte_id: 16, corte_numero: 2 },
        listaCortes: [],
      }),
      2,
    )
  })

  it('elige por fecha; solape → menor consecutivo', () => {
    const cortes = [
      { id: 10, consecutivo: 1, fecha_inicio: '2026-01-01', fecha_fin: '2026-01-15' },
      { id: 16, consecutivo: 2, fecha_inicio: '2026-01-15', fecha_fin: '2026-01-31' },
    ]
    assert.equal(sicoeElegirCortePorFecha(cortes, '2026-01-10').consecutivo, 1)
    assert.equal(sicoeElegirCortePorFecha(cortes, '2026-01-15').consecutivo, 1)
    assert.equal(sicoeElegirCortePorFecha(cortes, '2026-01-20').consecutivo, 2)
    assert.equal(sicoeElegirCortePorFecha(cortes, '2025-12-01'), null)
  })
})
