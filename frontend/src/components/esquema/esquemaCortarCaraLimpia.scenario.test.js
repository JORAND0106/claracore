/**
 * C-3D-09 · Cortar ≡ Sustraer de cada región del plano (sin deformar).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { metersToWorld } from './esquemaGeometry.js'
import { cotaToWorldZ } from './esquema3dViews.js'
import {
  CUT_SOLID_MSG,
  extrudeClosedEntity,
  sliceSolidByViewLine,
  solidGeomVolumeM3,
  solidVolumeM3,
  subtractSolids,
} from './esquema3dSolids.js'
import { ESQUEMA_SALIDAS_REFERENCIAS } from './esquemaSalidasReferencia.js'

const here = dirname(fileURLToPath(import.meta.url))
const m = (v) => metersToWorld(v)

function muro6x3x025() {
  return extrudeClosedEntity(
    { type: 'rect', id: 'muro', x1: 0, y1: 0, x2: m(6), y2: m(0.25) },
    { viewId: 'top', cotaSuperior: 3, cotaInferior: 0, color: '#64748b' },
  ).solid
}

function solidoUAletasOblicuas() {
  return extrudeClosedEntity(
    {
      type: 'polilinea',
      id: 'u-oblicua',
      closed: true,
      points: [
        { x: m(0), y: m(0) },
        { x: m(4), y: m(0) },
        { x: m(4.5), y: m(0.8) },
        { x: m(3.5), y: m(1.0) },
        { x: m(3.2), y: m(0.3) },
        { x: m(0.8), y: m(0.3) },
        { x: m(0.5), y: m(1.0) },
        { x: m(-0.5), y: m(0.8) },
      ],
    },
    { viewId: 'top', cotaSuperior: 3, cotaInferior: 0, color: '#0f766e' },
  ).solid
}

/** Pieza de corte limpia: sin knifeCut/cutDraw (mismo estilo que Sustraer). */
function assertCutLikeSubtract(solid) {
  assert.ok(solid?.cells?.length >= 1)
  assert.equal(!!solid.cutDraw, false)
  assert.equal(!!solid.loftDraw?.knifeCut, false)
}

describe('caso · cortar vía sustraer (C-3D-09)', () => {
  it('a) muro esquina frontal: 4,3125+0,1875 y coincide con Sustraer del triángulo', () => {
    const wall = muro6x3x025()
    const cut = sliceSolidByViewLine(
      wall,
      { x: 0, y: cotaToWorldZ(2, 0) },
      { x: m(1.5), y: cotaToWorldZ(3, 0) },
      'front',
    )
    assert.equal(cut.ok, true, cut.error)
    const vs = cut.solids.map((s) => s.volumeM3).sort((a, b) => a - b)
    assert.ok(Math.abs(vs[0] - 0.1875) < 1e-6)
    assert.ok(Math.abs(vs[1] - 4.3125) < 1e-6)
    for (const s of cut.solids) assertCutLikeSubtract(s)

    const tri = {
      type: 'polilinea',
      closed: true,
      id: 'tri-esquina',
      points: [
        { x: 0, y: cotaToWorldZ(2, 0) },
        { x: 0, y: cotaToWorldZ(3, 0) },
        { x: m(1.5), y: cotaToWorldZ(3, 0) },
      ],
    }
    const wedge = extrudeClosedEntity(tri, {
      viewId: 'front',
      lengthM: 0.5,
      faceDepthWorld: -m(0.1),
    }).solid
    const sub = subtractSolids(wall, [wedge])
    assert.equal(sub.ok, true, sub.error)
    const mainCut = [...cut.solids].sort((a, b) => b.volumeM3 - a.volumeM3)[0]
    assert.ok(
      Math.abs(solidGeomVolumeM3(sub.solid) - solidGeomVolumeM3(mainCut)) < 1e-4,
      `geom sub=${solidGeomVolumeM3(sub.solid)} cut=${solidGeomVolumeM3(mainCut)}`,
    )
    assert.ok(Math.abs(solidVolumeM3(sub.solid) - 4.31) < 1e-6 || Math.abs(solidGeomVolumeM3(sub.solid) - 4.3125) < 1e-4)
  })

  it('b) U oblicua · dos cortes frontales: suma exacta, sin knifeCut', () => {
    const u = solidoUAletasOblicuas()
    const v0 = solidVolumeM3(u)
    const c1 = sliceSolidByViewLine(
      u,
      { x: m(-0.5), y: cotaToWorldZ(2, 0) },
      { x: m(0.5), y: cotaToWorldZ(3, 0) },
      'front',
    )
    assert.equal(c1.ok, true, c1.error)
    assert.ok(Math.abs(c1.solids[0].volumeM3 + c1.solids[1].volumeM3 - v0) < 1e-9)
    for (const s of c1.solids) assertCutLikeSubtract(s)

    const main = [...c1.solids].sort((a, b) => b.volumeM3 - a.volumeM3)[0]
    const c2 = sliceSolidByViewLine(
      main,
      { x: m(4.5), y: cotaToWorldZ(2, 0) },
      { x: m(3.5), y: cotaToWorldZ(3, 0) },
      'front',
    )
    assert.equal(c2.ok, true, c2.error)
    assert.ok(Math.abs(c2.solids[0].volumeM3 + c2.solids[1].volumeM3 - main.volumeM3) < 1e-6)
    for (const s of c2.solids) assertCutLikeSubtract(s)
  })

  it('c) lateral y superior: caras tipo sustraer; suma = original', () => {
    const wall = muro6x3x025()
    const v0 = solidVolumeM3(wall)
    const lat = sliceSolidByViewLine(
      wall,
      { x: 0, y: cotaToWorldZ(2, 0) },
      { x: m(0.25), y: cotaToWorldZ(3, 0) },
      'left',
    )
    assert.equal(lat.ok, true, lat.error)
    assert.ok(Math.abs(lat.solids[0].volumeM3 + lat.solids[1].volumeM3 - v0) < 1e-6)
    for (const s of lat.solids) assertCutLikeSubtract(s)

    const top = sliceSolidByViewLine(
      wall,
      { x: m(0), y: m(0) },
      { x: m(6), y: m(0.25) },
      'top',
    )
    assert.equal(top.ok, true, top.error)
    assert.ok(Math.abs(top.solids[0].volumeM3 + top.solids[1].volumeM3 - v0) < 1e-6)
  })

  it('d) fixture PNG + código usa boolean difference (no loft diagonal)', () => {
    const fixture = join(here, 'fixtures', 'esquema-corte-cara-limpia.png')
    assert.ok(existsSync(fixture))
    const ref = readFileSync(fixture)
    assert.ok(ref.length > 500)
    assert.equal(ref[0], 0x89)
    const solids = readFileSync(join(here, 'esquema3dSolids.js'), 'utf8')
    assert.match(solids, /sliceSolidViaSubtract/)
    assert.match(solids, /buildCutHalfCutter/)
    assert.match(solids, /booleanSolids\(\[cloneSolidForBoolean\(solid\), cutter/)
  })

  it('e) Deshacer / mensajes; Cortar no altera Sustraer', () => {
    assert.equal(CUT_SOLID_MSG.noThrough, 'La línea no atraviesa el sólido')
    const modal = readFileSync(join(here, 'EsquemaEditorModal.jsx'), 'utf8')
    assert.match(modal, /finishCut3d[\s\S]*?pushHistory\(\)/)
    assert.match(modal, /sliceSolidByViewLine/)
    const solids = readFileSync(join(here, 'esquema3dSolids.js'), 'utf8')
    assert.match(solids, /export function subtractSolids/)
  })

  it('contrato + refs + test:esquema incluyen cortar vía sustraer', () => {
    const md = readFileSync(join(here, 'CONTRATO_ESQUEMA.md'), 'utf8')
    assert.match(md, /vía Sustraer|equivalente a Sustraer|booleanSolids|sliceSolidViaSubtract/i)
    assert.match(md, /esquemaCortarCaraLimpia/)
    const ids = ESQUEMA_SALIDAS_REFERENCIAS.map((r) => r.id)
    assert.ok(ids.includes('esquema-corte-cara-limpia'))
    assert.ok(ids.includes('esquema-corte-u-oblicua') || ids.includes('esquema-corte-cara-limpia'))
    const pkg = JSON.parse(readFileSync(join(here, '../../../package.json'), 'utf8'))
    assert.match(pkg.scripts['test:esquema'], /esquemaCortarCaraLimpia\.scenario\.test\.js/)
  })
})
