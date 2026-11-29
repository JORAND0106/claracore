/**
 * C-OUT-03 · Medidas de memoria en ejes propios del sólido (no AABB del plano).
 * Muro 4,00 × 0,25 × 2,00 girado 0°/30°/36°/45°/90° → mismas medidas y 2,00 m³.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { metersToWorld } from './esquemaGeometry.js'
import {
  extrudeClosedEntity,
  round2,
  solidFootprintDimsM,
  solidPlantLocalAxesM,
  solidVolumeM3,
  subtractSolids,
} from './esquema3dSolids.js'
import {
  createCalcLine,
  createVolumeCalc,
  describeSolidForMemoria,
  formulaMatchesRowVolume,
  freezeCalcSnapshot,
  isEdgeTrimBooleanSolid,
} from './esquema3dCalc.js'
import { memoriaDisplayRows } from './esquema3dCalcExport.js'
import { ESQUEMA_SALIDAS_REFERENCIAS } from './esquemaSalidasReferencia.js'

const here = dirname(fileURLToPath(import.meta.url))
const m = (v) => metersToWorld(v)
const YAWS = [0, 30, 36, 45, 90]

function rotatedWallPolilinea(yawDeg, L = 4, e = 0.25, H = 2, id = 'muro') {
  const rad = (yawDeg * Math.PI) / 180
  const c = Math.cos(rad)
  const s = Math.sin(rad)
  const rot = (x, y) => ({ x: m(x * c - y * s), y: m(x * s + y * c) })
  const ent = {
    type: 'polilinea',
    closed: true,
    id,
    points: [rot(0, 0), rot(L, 0), rot(L, e), rot(0, e)],
  }
  const solid = extrudeClosedEntity(ent, {
    viewId: 'top',
    cotaSuperior: H,
    cotaInferior: 0,
    color: '#0f766e',
  }).solid
  solid.id = id
  solid.nombre = 'Muro'
  return solid
}

function rotatedAleta(yawDeg, L = 1.25, e = 0.25, H = 2.43, h2 = 1.8, id = 'aleta') {
  const rad = (yawDeg * Math.PI) / 180
  const c = Math.cos(rad)
  const s = Math.sin(rad)
  const rot = (x, y) => ({ x: m(x * c - y * s), y: m(x * s + y * c) })
  const wall = extrudeClosedEntity({
    type: 'polilinea',
    closed: true,
    id,
    points: [rot(0, 0), rot(L, 0), rot(L, e), rot(0, e)],
  }, { viewId: 'top', cotaSuperior: H, cotaInferior: 0, color: '#0f766e' }).solid
  wall.id = id
  const cells = []
  const n = 16
  for (let i = 0; i < n; i += 1) {
    const t0 = i / n
    const t1 = (i + 1) / n
    const x0 = t0 * L
    const x1 = t1 * L
    const zBot = H - (H - h2) * t1
    const loc = [[x0, -0.02], [x1, -0.02], [x1, e + 0.02], [x0, e + 0.02]]
    cells.push({
      ring: loc.map(([x, y]) => rot(x, y)),
      holes: [],
      z0: zBot,
      z1: H,
    })
  }
  const wedge = { type: 'solid3d', id: `${id}-w`, cells }
  const cut = subtractSolids(wall, [wedge])
  assert.equal(cut.ok, true, cut.error)
  cut.solid.id = id
  return cut.solid
}

describe('memoria · ejes propios del sólido (C-OUT-03)', () => {
  it('muros 4×0,25×2 girados: siempre 4,00 × 0,25 × 2,00 y 2,00 m³', () => {
    for (const yaw of YAWS) {
      const solid = rotatedWallPolilinea(yaw)
      assert.equal(round2(solidVolumeM3(solid)), 2)
      const loc = solidPlantLocalAxesM(solid)
      assert.ok(loc, `yaw ${yaw}: local axes`)
      assert.ok(Math.abs(loc.L - 4) < 0.02, `yaw ${yaw}: L=${loc.L}`)
      assert.ok(Math.abs(loc.e - 0.25) < 0.02, `yaw ${yaw}: e=${loc.e}`)
      const fp = solidFootprintDimsM(solid)
      assert.ok(Math.abs(fp.longM - 4) < 0.02, `yaw ${yaw}: footprint L`)
      assert.ok(Math.abs(fp.anchM - 0.25) < 0.02, `yaw ${yaw}: footprint e`)
      const d = describeSolidForMemoria(solid)
      assert.match(String(d?.dimensiones || ''), /4,00/)
      assert.match(String(d?.dimensiones || ''), /0,25/)
      assert.match(String(d?.dimensiones || ''), /2,00/)
      assert.equal(formulaMatchesRowVolume(d.formula, solidVolumeM3(solid)), true)
      assert.ok(!/0,31/.test(String(d?.dimensiones || '')), `yaw ${yaw}: no AABB 0,31`)
    }
  })

  it('espesor de aleta no cambia al girar (e = 0,25 en ejes propios)', () => {
    for (const yaw of YAWS) {
      const solid = rotatedAleta(yaw)
      assert.equal(isEdgeTrimBooleanSolid(solid), true)
      const loc = solidPlantLocalAxesM(solid)
      assert.ok(Math.abs(loc.e - 0.25) < 0.02, `yaw ${yaw}: loc.e=${loc.e}`)
      const d = describeSolidForMemoria(solid)
      assert.match(String(d?.dimensiones || ''), /e 0,25/)
      assert.match(String(d?.formula || ''), /0,25/)
      assert.equal(formulaMatchesRowVolume(d.formula, solidVolumeM3(solid)), true)
      assert.ok(!/0,3[0-9]/.test(String(d?.dimensiones || '')), `yaw ${yaw}: sin espesor AABB`)
    }
  })

  it('tabla de memoria: mismas medidas en todos los yaw del muro de preliminares', () => {
    const dims = []
    const formulas = []
    for (const yaw of YAWS) {
      const solid = rotatedWallPolilinea(yaw, 4, 0.25, 2, `m${yaw}`)
      const calc = createVolumeCalc('Preliminares')
      calc.lines = [createCalcLine({ solidId: solid.id, nombre: 'Muro', op: 'sum' })]
      const snap = freezeCalcSnapshot(calc, [solid])
      const rows = memoriaDisplayRows(snap)
      assert.equal(rows.length, 1)
      dims.push(String(rows[0].detail?.dimensiones || ''))
      formulas.push(String(rows[0].detail?.formula || ''))
      assert.equal(round2(rows[0].volumeM3), 2)
      assert.equal(formulaMatchesRowVolume(rows[0].detail.formula, rows[0].volumeM3), true)
    }
    for (let i = 1; i < dims.length; i += 1) {
      assert.equal(dims[i], dims[0], `dimensiones yaw[${i}] vs 0°`)
      assert.equal(formulas[i], formulas[0], `fórmula yaw[${i}] vs 0°`)
    }
  })

  it('contrato y referencias documentan ejes propios / muros girados', () => {
    const md = readFileSync(join(here, 'CONTRATO_ESQUEMA.md'), 'utf8')
    assert.match(md, /ejes propios/i)
    const ids = ESQUEMA_SALIDAS_REFERENCIAS.map((r) => r.id)
    assert.ok(ids.includes('memoria-muros-girados'))
  })
})
