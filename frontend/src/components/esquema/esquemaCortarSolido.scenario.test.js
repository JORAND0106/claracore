/**
 * C-3D-09 · Cortar: dos puntos, plano ⊥ a la vista, volúmenes exactos, avisos y Deshacer.
 * Casos a–g del concepto de corrección «Corte cancelado».
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { metersToWorld } from './esquemaGeometry.js'
import {
  CUT_SOLID_MSG,
  extrudeClosedEntity,
  sliceSolidByLine,
  sliceSolidByViewLine,
  solidVolumeM3,
  subtractSolids,
} from './esquema3dSolids.js'
import { loftBetweenContours } from './esquema3dLoft.js'
import { cotaToWorldZ } from './esquema3dViews.js'

const here = dirname(fileURLToPath(import.meta.url))
const m = (v) => metersToWorld(v)

function box2x1x1() {
  return extrudeClosedEntity(
    { type: 'rect', id: 'box', x1: 0, y1: 0, x2: m(2), y2: m(1) },
    { viewId: 'top', cotaSuperior: 1, cotaInferior: 0, color: '#3b82f6' },
  ).solid
}

describe('caso · cortar sólido (C-3D-09)', () => {
  it('a) caja 2×1×1 · vista superior · corte vertical al medio → 1,00 + 1,00 m³', () => {
    const box = box2x1x1()
    assert.ok(Math.abs(solidVolumeM3(box) - 2) < 1e-6)
    const cut = sliceSolidByViewLine(
      box,
      { x: m(1), y: -10 },
      { x: m(1), y: m(10) },
      'top',
    )
    assert.equal(cut.ok, true, cut.error)
    assert.equal(cut.solids.length, 2)
    assert.ok(Math.abs(cut.solids[0].volumeM3 - 1) < 1e-4, `v0=${cut.solids[0].volumeM3}`)
    assert.ok(Math.abs(cut.solids[1].volumeM3 - 1) < 1e-4, `v1=${cut.solids[1].volumeM3}`)
    assert.equal(cut.solids[0].color, box.color)
    assert.equal(cut.solids[1].color, box.color)
  })

  it('b) misma caja · vista frontal · línea horizontal a media altura → 1,00 + 1,00 m³', () => {
    const box = box2x1x1()
    const cy = cotaToWorldZ(0.5, 0)
    const cut = sliceSolidByViewLine(
      box,
      { x: -10, y: cy },
      { x: m(10), y: cy },
      'front',
    )
    assert.equal(cut.ok, true, cut.error)
    assert.equal(cut.solids.length, 2)
    assert.ok(Math.abs(cut.solids[0].volumeM3 - 1) < 1e-4, `v0=${cut.solids[0].volumeM3}`)
    assert.ok(Math.abs(cut.solids[1].volumeM3 - 1) < 1e-4, `v1=${cut.solids[1].volumeM3}`)
    const sum = cut.solids[0].volumeM3 + cut.solids[1].volumeM3
    assert.ok(Math.abs(sum - 2) < 1e-4)
  })

  it('c) corte diagonal en vista superior → suma 2,00 m³', () => {
    const box = box2x1x1()
    const cut = sliceSolidByViewLine(
      box,
      { x: 0, y: 0 },
      { x: m(2), y: m(1) },
      'top',
    )
    assert.equal(cut.ok, true, cut.error)
    const sum = cut.solids[0].volumeM3 + cut.solids[1].volumeM3
    assert.ok(Math.abs(sum - 2) < 1e-3, `sum=${sum}`)
  })

  it('d) poceta con vacío + tronco Solevar: suma = volumen original', () => {
    const outer = extrudeClosedEntity(
      { type: 'rect', id: 'poc', x1: 0, y1: 0, x2: m(1.5), y2: m(1.5) },
      { viewId: 'top', cotaSuperior: 1.5, cotaInferior: 0 },
    ).solid
    const hole = extrudeClosedEntity(
      { type: 'rect', id: 'hole', x1: m(0.2), y1: m(0.2), x2: m(1.3), y2: m(1.3) },
      { viewId: 'top', cotaSuperior: 1.3, cotaInferior: 0 },
    ).solid
    const poc = subtractSolids(outer, [hole])
    assert.equal(poc.ok, true, poc.error)
    const vPoc = solidVolumeM3(poc.solid)
    const cutPoc = sliceSolidByViewLine(
      poc.solid,
      { x: m(0.75), y: -10 },
      { x: m(0.75), y: m(10) },
      'top',
    )
    assert.equal(cutPoc.ok, true, cutPoc.error)
    const sumPoc = cutPoc.solids[0].volumeM3 + cutPoc.solids[1].volumeM3
    assert.ok(Math.abs(sumPoc - vPoc) < 1e-3, `poc sum=${sumPoc} orig=${vPoc}`)

    const base = {
      type: 'rect', id: 'lb', x1: 0, y1: 0, x2: m(2), y2: m(2),
    }
    const tapa = {
      type: 'rect', id: 'lt', x1: m(0.25), y1: m(0.25), x2: m(1.75), y2: m(1.75),
    }
    const loft = loftBetweenContours(base, tapa, {
      cotaBase: 0, cotaTapa: 2, color: '#22c55e',
    })
    assert.equal(loft.ok, true, loft.error)
    const vLoft = solidVolumeM3(loft.solid)
    const cutLoft = sliceSolidByViewLine(
      loft.solid,
      { x: m(1), y: -10 },
      { x: m(1), y: m(10) },
      'top',
    )
    assert.equal(cutLoft.ok, true, cutLoft.error)
    const sumLoft = cutLoft.solids[0].volumeM3 + cutLoft.solids[1].volumeM3
    assert.ok(Math.abs(sumLoft - vLoft) < 0.05, `loft sum=${sumLoft} orig=${vLoft}`)
  })

  it('e) línea que no atraviesa → aviso; Escape → Corte cancelado', () => {
    const box = box2x1x1()
    const miss = sliceSolidByViewLine(
      box,
      { x: m(5), y: 0 },
      { x: m(5), y: m(1) },
      'top',
    )
    assert.equal(miss.ok, false)
    assert.equal(miss.error, CUT_SOLID_MSG.noThrough)

    const modal = readFileSync(join(here, 'EsquemaEditorModal.jsx'), 'utf8')
    assert.match(modal, /CUT_SOLID_MSG\.cancelled|Corte cancelado/)
    assert.match(modal, /cancelCut3d/)
    assert.match(modal, /phase:\s*'pick-solid'|phase:\s*"pick-solid"/)
    assert.match(modal, /phase:\s*'pick-a'|phase:\s*"pick-a"/)
    assert.match(modal, /phase:\s*'pick-b'|phase:\s*"pick-b"/)
    // «Corte cancelado» solo vía cancel (Escape / 2.º clic), no al marcar dos puntos.
    assert.match(modal, /escapeActionRef[\s\S]*cancelCut3d\(CUT_SOLID_MSG\.cancelled\)/)
    assert.doesNotMatch(
      modal,
      /finishCut3d[\s\S]{0,200}setToolHint\('Corte cancelado/,
    )
    assert.equal(CUT_SOLID_MSG.cancelled, 'Corte cancelado.')
    assert.equal(CUT_SOLID_MSG.noThrough, 'La línea no atraviesa el sólido')
    assert.equal(CUT_SOLID_MSG.pickSolid, 'Seleccione el sólido')
    assert.equal(CUT_SOLID_MSG.pickCut, 'Marque dos puntos o seleccione una línea')
    assert.equal(CUT_SOLID_MSG.firstPoint, CUT_SOLID_MSG.pickCut)
    assert.equal(CUT_SOLID_MSG.secondPoint, 'Segundo punto')
  })

  it('f) Deshacer: pushHistory antes del corte (restituye el original)', () => {
    const modal = readFileSync(join(here, 'EsquemaEditorModal.jsx'), 'utf8')
    assert.match(modal, /finishCut3d[\s\S]*?pushHistory\(\)/)
    assert.match(modal, /const undo = \(\) =>/)
  })

  it('g) volúmenes exactos usables en cálculo (lockSolidVolume)', () => {
    const box = box2x1x1()
    const cut = sliceSolidByViewLine(
      box,
      { x: m(1), y: -10 },
      { x: m(1), y: m(10) },
      'top',
    )
    assert.equal(cut.ok, true)
    for (const s of cut.solids) {
      assert.ok(Number.isFinite(s.volumeM3))
      assert.ok(Math.abs(solidVolumeM3(s) - s.volumeM3) < 1e-9)
      assert.ok(Math.abs(s.volumeM3 - 1) < 1e-4)
    }
  })

  it('regresión: sliceSolidByLine (planta) sigue OK; mensaje no atraviesa', () => {
    const box = box2x1x1()
    const ok = sliceSolidByLine(box, { x: m(1), y: -10 }, { x: m(1), y: m(10) })
    assert.equal(ok.ok, true)
    const miss = sliceSolidByLine(box, { x: m(9), y: 0 }, { x: m(9), y: m(1) })
    assert.equal(miss.ok, false)
    assert.equal(miss.error, CUT_SOLID_MSG.noThrough)
  })

  it('contrato C-3D-09 + test:esquema incluye este escenario', () => {
    const md = readFileSync(join(here, 'CONTRATO_ESQUEMA.md'), 'utf8')
    assert.match(md, /C-3D-09/)
    assert.match(md, /esquemaCortarSolido/)
    const pkg = JSON.parse(readFileSync(join(here, '../../../package.json'), 'utf8'))
    assert.match(pkg.scripts['test:esquema'], /esquemaCortarSolido\.scenario\.test\.js/)
  })
})
