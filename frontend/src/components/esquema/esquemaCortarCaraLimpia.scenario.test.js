/**
 * C-3D-09 · Cortar tipo cuchillo: cara de corte plana y limpia (sin abanico).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCanvas } from 'canvas'
import { metersToWorld } from './esquemaGeometry.js'
import { cotaToWorldZ } from './esquema3dViews.js'
import {
  CUT_SOLID_MSG,
  drawSolid3d,
  extrudeClosedEntity,
  knifeLoftSegments,
  sliceSolidByViewLine,
  solidKnifeCutDrawStats,
  solidVolumeM3,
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

/** Sólido en U con aletas oblicuas (planta poligonal extruida). */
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

describe('caso · cortar cara limpia tipo cuchillo (C-3D-09)', () => {
  it('a) U oblicua · dos cortes frontales → cara limpia, sin abanico, volumen exacto', () => {
    const u = solidoUAletasOblicuas()
    const v0 = solidVolumeM3(u)
    const c1 = sliceSolidByViewLine(
      u,
      { x: m(-0.5), y: cotaToWorldZ(2, 0) },
      { x: m(0.5), y: cotaToWorldZ(3, 0) },
      'front',
    )
    assert.equal(c1.ok, true, c1.error)
    for (const s of c1.solids) {
      const st = solidKnifeCutDrawStats(s)
      assert.equal(st.hasKnifeDraw, true)
      assert.equal(st.cleanCutFace, true, JSON.stringify(st))
      assert.ok(st.segmentCount <= 4, `segs=${st.segmentCount}`)
      assert.ok(st.verticalEdges < 48, `verts=${st.verticalEdges}`)
    }
    assert.ok(Math.abs(c1.solids[0].volumeM3 + c1.solids[1].volumeM3 - v0) < 1e-9)

    const main = [...c1.solids].sort((a, b) => b.volumeM3 - a.volumeM3)[0]
    const c2 = sliceSolidByViewLine(
      main,
      { x: m(4.5), y: cotaToWorldZ(2, 0) },
      { x: m(3.5), y: cotaToWorldZ(3, 0) },
      'front',
    )
    assert.equal(c2.ok, true, c2.error)
    for (const s of c2.solids) {
      const st = solidKnifeCutDrawStats(s)
      assert.equal(st.cleanCutFace, true, JSON.stringify(st))
      assert.ok((knifeLoftSegments(s) || []).length <= 4)
    }
    assert.ok(Math.abs(c2.solids[0].volumeM3 + c2.solids[1].volumeM3 - main.volumeM3) < 1e-6)
  })

  it('b) muro 6×3×0,25 frontal esquina → 4,3125 + 0,1875 y cara limpia', () => {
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
    for (const s of cut.solids) {
      assert.equal(solidKnifeCutDrawStats(s).cleanCutFace, true)
    }
  })

  it('c) lateral y superior: caras planas limpias; suma = original', () => {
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
    for (const s of lat.solids) assert.equal(solidKnifeCutDrawStats(s).cleanCutFace, true)

    const top = sliceSolidByViewLine(
      wall,
      { x: m(0), y: m(0) },
      { x: m(6), y: m(0.25) },
      'top',
    )
    assert.equal(top.ok, true, top.error)
    assert.ok(Math.abs(top.solids[0].volumeM3 + top.solids[1].volumeM3 - v0) < 1e-6)
  })

  it('d) imagen iso-ne del sólido cortado: dibuja cutDraw sin recorrer bandas Z', () => {
    const wall = muro6x3x025()
    const cut = sliceSolidByViewLine(
      wall,
      { x: 0, y: cotaToWorldZ(2, 0) },
      { x: m(1.5), y: cotaToWorldZ(3, 0) },
      'front',
    )
    const piece = [...cut.solids].sort((a, b) => a.volumeM3 - b.volumeM3)[0]
    assert.ok(knifeLoftSegments(piece)?.length >= 1)
    assert.equal(solidKnifeCutDrawStats(piece).cleanCutFace, true)

    const canvas = createCanvas(640, 480)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#f8fafc'
    ctx.fillRect(0, 0, 640, 480)
    ctx.save()
    ctx.translate(320, 280)
    ctx.scale(0.35, 0.35)
    drawSolid3d(ctx, piece, {
      viewId: 'iso-ne',
      cotaRefM: 0,
      zoom: 1,
      pixelScale: 0.35,
      texturesEnabled: false,
    })
    ctx.restore()
    const png = canvas.toBuffer('image/png')
    assert.ok(png.length > 500)
    // Fixture aprobada en disco (referencia visual).
    const fixture = join(here, 'fixtures', 'esquema-corte-cara-limpia.png')
    assert.ok(existsSync(fixture), 'falta fixtures/esquema-corte-cara-limpia.png')
    const ref = readFileSync(fixture)
    assert.ok(ref.length > 500)
    assert.equal(ref[0], 0x89) // PNG magic
  })

  it('e) Deshacer / mensajes; sin tocar otras herramientas', () => {
    assert.equal(CUT_SOLID_MSG.noThrough, 'La línea no atraviesa el sólido')
    const modal = readFileSync(join(here, 'EsquemaEditorModal.jsx'), 'utf8')
    assert.match(modal, /finishCut3d[\s\S]*?pushHistory\(\)/)
    assert.match(modal, /sliceSolidByViewLine/)
    // Solo Cortar: no alterar Solevar/Unir/Sustraer en este cambio de cara limpia.
    const solids = readFileSync(join(here, 'esquema3dSolids.js'), 'utf8')
    assert.match(solids, /knifeCut/)
    assert.match(solids, /coalesceKnifeDrawSegs|cleanCutFace|cutDraw/)
  })

  it('contrato + refs + test:esquema incluyen cara limpia', () => {
    const md = readFileSync(join(here, 'CONTRATO_ESQUEMA.md'), 'utf8')
    assert.match(md, /cara de corte limpia|tipo cuchillo|sin abanico/i)
    assert.match(md, /esquemaCortarCaraLimpia/)
    const ids = ESQUEMA_SALIDAS_REFERENCIAS.map((r) => r.id)
    assert.ok(ids.includes('esquema-corte-cara-limpia'))
    const pkg = JSON.parse(readFileSync(join(here, '../../../package.json'), 'utf8'))
    assert.match(pkg.scripts['test:esquema'], /esquemaCortarCaraLimpia\.scenario\.test\.js/)
  })
})
