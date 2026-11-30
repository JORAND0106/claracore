/**
 * Escenario: etiqueta/selector/delete usan «Corte No. X», nunca el id interno.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sicoeFmtCorteNo, sicoeElegirCortePorFecha } from './sicoeCorteEtiqueta.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '../../..')

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8')
}

describe('sicoe corte número real (escenario)', () => {
  it('formato canónico Corte No. X', () => {
    assert.equal(sicoeFmtCorteNo(2), 'Corte No. 2')
    assert.equal(sicoeFmtCorteNo(16), 'Corte No. 16')
  })

  it('auto-asignación por período; solape → menor número', () => {
    const cortes = [
      { id: 16, consecutivo: 2, fecha_inicio: '2026-01-15', fecha_fin: '2026-01-31' },
      { id: 10, consecutivo: 1, fecha_inicio: '2026-01-01', fecha_fin: '2026-01-15' },
    ]
    assert.equal(sicoeElegirCortePorFecha(cortes, '2026-01-15').id, 10)
    assert.equal(sicoeElegirCortePorFecha(cortes, '2026-01-20').id, 16)
    assert.equal(sicoeElegirCortePorFecha(cortes, '2025-12-01'), null)
  })

  it('UI SicoeObra no usa Corte # ni consecutivo ?? id', () => {
    const app = read('src/App.jsx')
    assert.doesNotMatch(app, /Corte #\$\{/)
    assert.doesNotMatch(app, /consecutivo \?\? c\.id/)
    assert.doesNotMatch(app, /consecutivo \?\? corteMasivo/)
    assert.match(app, /sicoeFmtCorteNo/)
    assert.match(app, /corteMasivoLista/)
  })

  it('Subcontratistas: etiqueta Corte No. + delete con CcConfirmModal', () => {
    const sec = read('src/modules/subcontratistas/SeccionSubcontratistas.jsx')
    assert.match(sec, /sicoeFmtCorteNo/)
    assert.match(sec, /CcConfirmModal/)
    assert.match(sec, /registros-count/)
    assert.match(sec, /DELETE.*cortes|call\('DELETE'/)
    assert.doesNotMatch(sec, /Corte #\$\{/)
  })

  it('backend bloquea delete con registros y no crea cortes desde Sicoe', () => {
    const main = fs.readFileSync(path.join(root, '../backend/main.py'), 'utf8')
    assert.match(main, /registros-count/)
    assert.match(main, /status_code=409/)
    assert.match(main, /_sicoe_corte_para_sub_fecha/)
    assert.match(main, /label_corte_no/)
  })
})
