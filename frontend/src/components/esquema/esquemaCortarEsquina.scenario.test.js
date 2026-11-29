/**
 * C-3D-09 · Cortar en esquina / cualquier vista / línea dibujada.
 * Muro 6×3×0,25 m; casos a–g del concepto.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { metersToWorld } from './esquemaGeometry.js'
import {
  CUT_SOLID_MSG,
  cutLineEndpointsFromEntity,
  extrudeClosedEntity,
  sliceSolidByViewLine,
  solidVolumeM3,
} from './esquema3dSolids.js'
import { cotaToWorldZ } from './esquema3dViews.js'

const here = dirname(fileURLToPath(import.meta.url))
const m = (v) => metersToWorld(v)

function muro6x3x025() {
  return extrudeClosedEntity(
    { type: 'rect', id: 'muro', x1: 0, y1: 0, x2: m(6), y2: m(0.25) },
    { viewId: 'top', cotaSuperior: 3, cotaInferior: 0, color: '#64748b' },
  ).solid
}

describe('caso · cortar esquina y línea dibujada (C-3D-09)', () => {
  it('a) frontal · esquina izq. costado@2,00 → superior@1,50 → 4,3125 + 0,1875', () => {
    const wall = muro6x3x025()
    assert.ok(Math.abs(solidVolumeM3(wall) - 4.5) < 1e-9)
    const cut = sliceSolidByViewLine(
      wall,
      { x: 0, y: cotaToWorldZ(2, 0) },
      { x: m(1.5), y: cotaToWorldZ(3, 0) },
      'front',
    )
    assert.equal(cut.ok, true, cut.error)
    const vs = cut.solids.map((s) => s.volumeM3).sort((a, b) => a - b)
    assert.ok(Math.abs(vs[0] - 0.1875) < 1e-6, `pieza=${vs[0]}`)
    assert.ok(Math.abs(vs[1] - 4.3125) < 1e-6, `muro=${vs[1]}`)
    assert.ok(Math.abs(vs[0] + vs[1] - 4.5) < 1e-9)
    assert.equal(cut.solids[0].color, wall.color)
  })

  it('b) frontal · esquina der. vía línea ya dibujada (cutLineEndpointsFromEntity)', () => {
    const line = {
      type: 'linea',
      x1: m(6),
      y1: cotaToWorldZ(2, 0),
      x2: m(4.5),
      y2: cotaToWorldZ(3, 0),
    }
    const pts = cutLineEndpointsFromEntity(line)
    assert.ok(pts)
    const wall = muro6x3x025()
    const cut = sliceSolidByViewLine(wall, pts.a, pts.b, 'front')
    assert.equal(cut.ok, true, cut.error)
    const vs = cut.solids.map((s) => s.volumeM3).sort((a, b) => a - b)
    assert.ok(Math.abs(vs[0] - 0.1875) < 1e-6, `pieza=${vs[0]}`)
    assert.ok(Math.abs(vs[1] - 4.3125) < 1e-6, `muro=${vs[1]}`)
  })

  it('c) ambos cortes seguidos sobre el mismo sólido', () => {
    const wall = muro6x3x025()
    const c1 = sliceSolidByViewLine(
      wall,
      { x: 0, y: cotaToWorldZ(2, 0) },
      { x: m(1.5), y: cotaToWorldZ(3, 0) },
      'front',
    )
    assert.equal(c1.ok, true)
    const main = [...c1.solids].sort((a, b) => b.volumeM3 - a.volumeM3)[0]
    assert.ok(Math.abs(main.volumeM3 - 4.3125) < 1e-6)
    const c2 = sliceSolidByViewLine(
      main,
      { x: m(6), y: cotaToWorldZ(2, 0) },
      { x: m(4.5), y: cotaToWorldZ(3, 0) },
      'front',
    )
    assert.equal(c2.ok, true, c2.error)
    const vs = c2.solids.map((s) => s.volumeM3).sort((a, b) => a - b)
    assert.ok(Math.abs(vs[0] - 0.1875) < 1e-5, `2ª pieza=${vs[0]}`)
    assert.ok(Math.abs(vs[1] - (4.3125 - 0.1875)) < 1e-4, `resto=${vs[1]}`)
    assert.ok(Math.abs(vs[0] + vs[1] - 4.3125) < 1e-6)
  })

  it('d) vista lateral · corte en esquina: suma = volumen previo', () => {
    const wall = muro6x3x025()
    const v0 = solidVolumeM3(wall)
    // Lateral izq.: canvas X = world Y (espesor 0–0,25); de costado a tapa.
    const cut = sliceSolidByViewLine(
      wall,
      { x: 0, y: cotaToWorldZ(2, 0) },
      { x: m(0.25), y: cotaToWorldZ(3, 0) },
      'left',
    )
    assert.equal(cut.ok, true, cut.error)
    const sum = cut.solids[0].volumeM3 + cut.solids[1].volumeM3
    assert.ok(Math.abs(sum - v0) < 1e-6, `sum=${sum} v0=${v0}`)
  })

  it('e) vista superior · diagonal entre caras opuestas: suma = original', () => {
    const wall = muro6x3x025()
    const v0 = solidVolumeM3(wall)
    const cut = sliceSolidByViewLine(
      wall,
      { x: m(0), y: m(0) },
      { x: m(6), y: m(0.25) },
      'top',
    )
    assert.equal(cut.ok, true, cut.error)
    const sum = cut.solids[0].volumeM3 + cut.solids[1].volumeM3
    assert.ok(Math.abs(sum - v0) < 1e-6)
  })

  it('f) volúmenes listos para cálculo; modal selecciona línea dibujada', () => {
    const wall = muro6x3x025()
    const cut = sliceSolidByViewLine(
      wall,
      { x: 0, y: cotaToWorldZ(2, 0) },
      { x: m(1.5), y: cotaToWorldZ(3, 0) },
      'front',
    )
    for (const s of cut.solids) {
      assert.ok(Math.abs(solidVolumeM3(s) - s.volumeM3) < 1e-12)
    }
    const modal = readFileSync(join(here, 'EsquemaEditorModal.jsx'), 'utf8')
    assert.match(modal, /cutLineEndpointsFromEntity/)
    assert.match(modal, /CUT_SOLID_MSG\.pickCut/)
    assert.match(modal, /varios cortes seguidos|pickCut/)
  })

  it('g) Deshacer: pushHistory antes del corte; Escape → Corte cancelado', () => {
    const modal = readFileSync(join(here, 'EsquemaEditorModal.jsx'), 'utf8')
    assert.match(modal, /finishCut3d[\s\S]*?pushHistory\(\)/)
    assert.match(modal, /cancelCut3d\(CUT_SOLID_MSG\.cancelled\)/)
    assert.equal(CUT_SOLID_MSG.pickCut, 'Marque dos puntos o seleccione una línea')
    assert.equal(CUT_SOLID_MSG.noThrough, 'La línea no atraviesa el sólido')
  })

  it('contrato + test:esquema incluye este escenario', () => {
    const md = readFileSync(join(here, 'CONTRATO_ESQUEMA.md'), 'utf8')
    assert.match(md, /esquemaCortarEsquina/)
    assert.match(md, /esquina|línea ya dibujada|pickCut/i)
    const pkg = JSON.parse(readFileSync(join(here, '../../../package.json'), 'utf8'))
    assert.match(pkg.scripts['test:esquema'], /esquemaCortarEsquina\.scenario\.test\.js/)
  })
})
