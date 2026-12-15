/**
 * Regla única: dims 2dp (HA 3), cant = producto redondeado, totales = suma guardada.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  calcularCantidadConRedondeo,
  formatearCantidadTotal,
  redondearCantidadTotalDinamico,
  redondearDimension,
  totalizarCantidadRegistros,
} from './sicoeCantidadRedondeo.js'
import { calcularCantidadVarilla } from './sicoeVarilla.js'

const here = dirname(fileURLToPath(import.meta.url))
const py = readFileSync(join(here, '../../../../backend/sicoe_cantidad_redondeo.py'), 'utf8')
const main = readFileSync(join(here, '../../../../backend/main.py'), 'utf8')

describe('Sicoe — regla única Cant. Total / blindaje', () => {
  it('ejemplos: M3 2dp, HA 3dp, varilla, totales', () => {
    assert.equal(redondearDimension(0.809, 'M3'), 0.81)
    assert.equal(calcularCantidadConRedondeo(2, 0.809, 3, null, 'M3'), 4.86)
    assert.equal(redondearCantidadTotalDinamico(1.4911, 'HA'), 1.491)
    assert.equal(calcularCantidadVarilla(6, 0.994, 4), 23.86)
    assert.equal(formatearCantidadTotal(1.5, { locale: false }), '1.50')
    assert.ok(
      Math.abs(
        totalizarCantidadRegistros([{ cantidad_total: 0.34 }, { cantidad_total: 0.15 }]) - 0.49,
      ) < 1e-9,
    )
  })

  it('backend: regla única + integridad + corrección (sellados omitidos por defecto)', () => {
    assert.match(py, /regla única/)
    assert.match(main, /corregir-cantidad-total-redondeo/)
    assert.match(main, /corregir-cantidad-total-fuente-unica/)
    assert.match(main, /integridad-redondeo/)
    assert.match(main, /incluir_sellados=bool\(incluir_sellados\)/)
    assert.match(main, /incluir_sellados: bool = False/)
  })

  it('1,9 × 0,25 × 3 = 1,43 (Decimal exacto)', () => {
    assert.equal(calcularCantidadConRedondeo(1.9, 0.25, 3, null), 1.43)
  })

  it('registro 274: 4 × 1,9 × 1,7 = 12,92', () => {
    assert.equal(calcularCantidadConRedondeo(4, 1.9, 1.7, null, 'M3'), 12.92)
  })

  it('backend memoria: CANT TOT informe = producto (no valor viejo)', () => {
    const red = readFileSync(join(here, '../../../../backend/sicoe_cantidad_redondeo.py'), 'utf8')
    const informes = readFileSync(join(here, '../../../../backend/informes.py'), 'utf8')
    assert.match(red, /cantidad_para_informe_memoria/)
    assert.match(informes, /_excel_formula_cantidad_total\(/)
    assert.match(informes, /negativo=neg_desc/)
  })
})
