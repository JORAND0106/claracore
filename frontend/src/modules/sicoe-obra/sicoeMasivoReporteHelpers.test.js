import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  sicoeClasificarMasivoReporte,
  sicoeResumenOmitidosMasivo,
  SICOE_MASIVO_REPORTE_MAX,
} from './sicoeMasivoReporteHelpers.js'

describe('sicoeClasificarMasivoReporte', () => {
  it('separa elegibles y omitidos con motivo', () => {
    const regs = [
      { id: 1, item_numero: '1.1', bloqueado: false },
      { id: 2, item_numero: '', bloqueado: false },
      { id: 3, item_numero: '2.1', bloqueado: true },
      { id: 4, item_numero: '3.1', bloqueado: false },
    ]
    const { elegibles, omitidos, total } = sicoeClasificarMasivoReporte(regs, {
      esElegible: (r) => !!String(r.item_numero || '').trim() && !r.bloqueado && r.id !== 4,
      motivoOmitido: (r) => {
        if (!String(r.item_numero || '').trim()) return 'Sin ítem asignado'
        if (r.bloqueado) return 'Registro sellado'
        return 'No cumple prerrequisitos de nivel'
      },
    })
    assert.equal(total, 4)
    assert.deepEqual(elegibles.map((r) => r.id), [1])
    assert.equal(omitidos.length, 3)
    assert.equal(omitidos.find((o) => o.id === 2)?.motivo, 'Sin ítem asignado')
    assert.equal(omitidos.find((o) => o.id === 3)?.motivo, 'Registro sellado')
    assert.equal(omitidos.find((o) => o.id === 4)?.motivo, 'No cumple prerrequisitos de nivel')
  })

  it('respeta tope por clic', () => {
    const regs = Array.from({ length: SICOE_MASIVO_REPORTE_MAX + 3 }, (_, i) => ({
      id: i + 1,
      item_numero: '1.1',
    }))
    const { elegibles, truncado, tope } = sicoeClasificarMasivoReporte(regs, {
      esElegible: () => true,
    })
    assert.equal(truncado, true)
    assert.equal(elegibles.length, tope)
    assert.equal(tope, SICOE_MASIVO_REPORTE_MAX)
  })
})

describe('sicoeResumenOmitidosMasivo', () => {
  it('agrupa por motivo', () => {
    const r = sicoeResumenOmitidosMasivo([
      { motivo: 'Registro sellado' },
      { motivo: 'Sin ítem asignado' },
      { motivo: 'Registro sellado' },
    ])
    assert.deepEqual(
      r.sort((a, b) => a.motivo.localeCompare(b.motivo)),
      [
        { motivo: 'Registro sellado', cantidad: 2 },
        { motivo: 'Sin ítem asignado', cantidad: 1 },
      ].sort((a, b) => a.motivo.localeCompare(b.motivo)),
    )
  })
})
