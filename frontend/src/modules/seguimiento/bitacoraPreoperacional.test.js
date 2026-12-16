/**
 * node --test src/modules/seguimiento/bitacoraPreoperacional.test.js
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  alertaPreoperacionalFila,
  calificarPreoperacional,
  conteoSinPreoperacional,
  emptyPreoperacional,
} from './bitacoraPreoperacional.js'

const dir = dirname(fileURLToPath(import.meta.url))

describe('bitacoraPreoperacional', () => {
  it('califica apto / rechazo por crítico', () => {
    const secciones = [{
      id: 'T',
      titulo: 'Test',
      items: [
        { id: 'C1', label: 'Crit', critico: true, modo: 'estados' },
        { id: 'N1', label: 'Norm', critico: false, modo: 'estados' },
      ],
    }]
    const apto = calificarPreoperacional(
      { C1: { estado: 'bueno' }, N1: { estado: 'bueno' } },
      { secciones, umbralPonderado: 90 },
    )
    assert.equal(apto.resultado, 'apto')
    const mal = calificarPreoperacional(
      { C1: { estado: 'malo' }, N1: { estado: 'bueno' } },
      { secciones, umbralPonderado: 90 },
    )
    assert.equal(mal.resultado, 'rechazado')
  })

  it('alerta fila y conteo sin preop', () => {
    assert.equal(alertaPreoperacionalFila({ equipo_nombre: 'A' }).estado, 'sin')
    assert.equal(
      alertaPreoperacionalFila({
        equipo_nombre: 'A',
        preoperacional: { ...emptyPreoperacional(), resultado: 'apto', diligenciado: true, respuestas: { x: 1 } },
      }).estado,
      'apto',
    )
    assert.equal(conteoSinPreoperacional([
      { equipo_nombre: 'A' },
      { equipo_nombre: 'B', preoperacional: { resultado: 'apto', diligenciado: true, respuestas: { a: {} } } },
    ]), 1)
  })

  it('UI cableada en editor y modal matricial', () => {
    const editor = readFileSync(join(dir, 'BitacoraEntradaEditor.jsx'), 'utf8')
    const modal = readFileSync(join(dir, 'BitacoraPreoperacionalModal.jsx'), 'utf8')
    assert.match(editor, /BitacoraPreoperacionalModal/)
    assert.match(editor, /bitacora-preop-aviso-faltantes/)
    assert.match(editor, /bitacora-preop-pdf-/)
    assert.match(modal, /bitacora-preoperacional-modal/)
    assert.match(modal, /bitacora-preop-matriz/)
    assert.match(modal, /bitacora-preop-fotos-grid/)
    assert.match(modal, /Descargar PDF/)
  })
})
