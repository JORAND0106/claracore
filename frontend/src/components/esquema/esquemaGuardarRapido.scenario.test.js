/**
 * C-OUT-20 · Guardar ≤2s; generación pesada por detrás; sin cambios no regenera.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  fingerprintEsquemaScene,
  shouldSkipEsquemaRegen,
} from './esquemaSceneFingerprint.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const read = (name) => readFileSync(join(__dirname, name), 'utf8')

describe('caso · Guardar rápido ≤2s (C-OUT-20)', () => {
  it('presupuesto de control es ≤2000 ms', () => {
    const bg = read('esquemaBackgroundSave.js')
    const m = bg.match(/ESQUEMA_SAVE_CONTROL_BUDGET_MS\s*=\s*(\d+)/)
    assert.ok(m, 'constante presupuesto')
    const ms = Number(m[1])
    assert.ok(ms <= 2000)
    assert.ok(ms >= 500)
  })

  it('modal: skip sin cambios + job bg + enqueue servidor + ámbar hasta terminar', () => {
    const modal = read('EsquemaEditorModal.jsx')
    assert.match(modal, /shouldSkipEsquemaRegen/)
    assert.match(modal, /fingerprintEsquemaScene/)
    assert.match(modal, /enqueueEsquemaRenderJob/)
    assert.match(modal, /startEsquemaBgJob/)
    assert.match(modal, /completeEsquemaRenderJob/)
    assert.match(modal, /ESQUEMA_SAVE_CONTROL_BUDGET_MS/)
    assert.match(modal, /assetsGeneratingRef/)
    assert.match(modal, /lastSavedFingerprintRef/)
    // Control se libera antes de composeEsquemaExport (compose solo en el job bg).
    const idxConfirm = modal.indexOf('const confirmarGuardar = async')
    const idxCompose = modal.indexOf('composeEsquemaExport({', idxConfirm)
    const idxStartBg = modal.indexOf('startEsquemaBgJob(', idxConfirm)
    assert.ok(idxConfirm > 0 && idxStartBg > idxConfirm)
    assert.ok(idxCompose > idxStartBg, 'composeEsquemaExport debe ir dentro del job en segundo plano')
  })

  it('sin cambios de contenido: shouldSkip evita regenerar', () => {
    const scene = {
      title: 'T',
      objects: [],
      solids3d: [],
      volumeCalcs: [],
      despieceSchedules: [],
    }
    const fp = fingerprintEsquemaScene(scene)
    assert.equal(shouldSkipEsquemaRegen(fp, fp), true)
    assert.equal(shouldSkipEsquemaRegen(fp, 'other'), false)
  })

  it('cola bg y API render-job en fuentes', () => {
    const bg = read('esquemaBackgroundSave.js')
    assert.match(bg, /function startEsquemaBgJob/)
    assert.match(bg, /enqueueEsquemaRenderJob/)
    assert.match(bg, /keepalive:\s*true/)
    const routes = readFileSync(
      join(__dirname, '../../../../backend/esquema_assets_routes.py'),
      'utf8',
    )
    assert.match(routes, /render-job/)
    assert.match(routes, /enqueue_render_job/)
    assert.match(routes, /complete_render_job/)
    assert.match(routes, /list_pending_render_jobs/)
  })

  it('hosts siguen actualizando registros asignados en onSave (valores al día)', () => {
    const sicoe = readFileSync(
      join(__dirname, '../../modules/sicoe-obra/SicoeEsquemasReporteModal.jsx'),
      'utf8',
    )
    assert.match(sicoe, /persistirNuevaVersion|planificarActualizacionVersionEsquema/)
    assert.match(sicoe, /aplicarPatches/)
    // El editor sigue llamando onSave con PNG+escena tras el job bg.
    const modal = read('EsquemaEditorModal.jsx')
    assert.match(modal, /saveFn\?\.\(composed/)
  })

  it('contrato C-OUT-20 actualizado + test:esquema', () => {
    const md = read('CONTRATO_ESQUEMA.md')
    assert.match(md, /C-OUT-20/)
    assert.match(md, /máximo 2 segundos|≤\s*2\s*s|2 segundos/i)
    assert.match(md, /por detrás|segundo plano/i)
    assert.match(md, /sin cambios/i)
    assert.match(md, /ámbar/)
    assert.match(md, /esquemaGuardarRapido/)
    assert.match(md, /fingerprintEsquemaScene|huella/)

    const pkg = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8'))
    assert.match(pkg.scripts['test:esquema'], /esquemaGuardarRapido\.scenario\.test\.js/)
  })
})
