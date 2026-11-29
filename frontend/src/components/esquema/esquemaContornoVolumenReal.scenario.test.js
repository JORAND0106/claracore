/**
 * C-3D / C-OUT · Volumen = área del contorno real × altura;
 * perímetro = perímetro del contorno sanitizado (sin tramos repetidos).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  closedPathLengthWorld,
  metersToWorld,
  sanitizeClosedRingPoints,
  worldToMeters,
  PX_PER_METER,
} from './esquemaGeometry.js'
import {
  extrudeClosedEntity,
  repairSolidFootprint,
  round2,
  solidGeomVolumeM3,
  solidVolumeM3,
} from './esquema3dSolids.js'
import {
  describeSolidForMemoria,
  freezeCalcSnapshot,
  formulaMatchesRowVolume,
  createCalcLine,
  createVolumeCalc,
} from './esquema3dCalc.js'
import { memoriaDisplayRows } from './esquema3dCalcExport.js'
import { ESQUEMA_SALIDAS_REFERENCIAS } from './esquemaSalidasReferencia.js'
import { normalizeEsquemaScene } from './esquemaScenePersist.js'

const here = dirname(fileURLToPath(import.meta.url))

function shoelaceM2(ptsM) {
  let a = 0
  for (let i = 0; i < ptsM.length; i += 1) {
    const j = (i + 1) % ptsM.length
    a += ptsM[i].x * ptsM[j].y - ptsM[j].x * ptsM[i].y
  }
  return Math.abs(a) / 2
}

function periM(ptsM) {
  let p = 0
  for (let i = 0; i < ptsM.length; i += 1) {
    const j = (i + 1) % ptsM.length
    p += Math.hypot(ptsM[j].x - ptsM[i].x, ptsM[j].y - ptsM[i].y)
  }
  return p
}

describe('contorno real · volumen = área × altura (C-OUT / C-3D)', () => {
  it('Placa Fondo #235: 25 verts → 11; peri ~9,9 m; V = área × e', () => {
    const fixture = JSON.parse(
      readFileSync(join(here, 'fixtures/esquema235-cabezal-descole.json'), 'utf8'),
    )
    const placa = JSON.parse(JSON.stringify(
      fixture.solids3d.find((s) => s.id === 's3dmx21x23hnxtyr'),
    ))
    // Cotas del usuario: 0 | 0,25 | −0,25
    for (const c of placa.cells) {
      c.z0 = -0.25
      c.z1 = 0
    }
    placa.extrudeParams = {
      ...(placa.extrudeParams || {}),
      cotaSuperior: 0,
      cotaInferior: -0.25,
    }
    placa.volumeLocked = true
    placa.volumeM3 = 1.43 // valor incorrecto observado en prod

    const before = (placa.cells[0].ring || []).map((p) => ({
      x: worldToMeters(p.x),
      y: worldToMeters(p.y),
    }))
    assert.equal(before.length, 25)
    assert.ok(Math.abs(periM(before) - 20.66) < 0.05, `peri before ${periM(before)}`)
    const areaInflated = shoelaceM2(before)
    assert.ok(Math.abs(areaInflated * 0.25 - 1.43) < 0.02)

    assert.equal(repairSolidFootprint(placa), true)
    const after = (placa.cells[0].ring || []).map((p) => ({
      x: worldToMeters(p.x),
      y: worldToMeters(p.y),
    }))
    assert.equal(after.length, 11)
    const peri = periM(after)
    assert.ok(peri < 12 && peri > 8, `peri after ${peri}`)
    // Trapecio medible (acotado): B 4,07 · b 2,12 · h⊥ 1,30 · e 0,25 → 1,01 m³
    // (no 1,43 del anillo inflado ni 1,11 de chaflanes/sectores t1..tn).
    assert.equal(round2(solidVolumeM3(placa)), 1.01)
    assert.ok(Math.abs(solidVolumeM3(placa) - 1.43) > 0.2)
    const d = describeSolidForMemoria(placa)
    assert.match(String(d.forma || ''), /trapezoidal/i)
    assert.match(String(d.dimensiones || ''), /h 1,3/)
    assert.doesNotMatch(String(d.dimensiones || ''), /t1 b/)
    assert.equal(formulaMatchesRowVolume(d.formula, d.volumeM3 ?? solidVolumeM3(placa)), true)
  })

  it('trapecio B3 b2 h1,32 e0,25 → peri coherente y V 0,825', () => {
    const ent = {
      type: 'polilinea',
      closed: true,
      id: 'trap',
      points: [
        { x: metersToWorld(0), y: metersToWorld(0) },
        { x: metersToWorld(3), y: metersToWorld(0) },
        { x: metersToWorld(2.5), y: metersToWorld(1.32) },
        { x: metersToWorld(0.5), y: metersToWorld(1.32) },
      ],
    }
    const peri = closedPathLengthWorld(ent) / PX_PER_METER
    // 3 + 2 + 2 lados inclinados ≈ 3+2+2×√(0.5²+1.32²) ≈ 5 + 2×1.411 ≈ 7.82
    assert.ok(peri > 7.5 && peri < 8.2, `peri=${peri}`)
    const created = extrudeClosedEntity(ent, {
      viewId: 'top', cotaSuperior: 0.25, cotaInferior: 0,
    })
    assert.equal(created.ok, true, created.error)
    assert.ok(Math.abs(solidVolumeM3(created.solid) - 0.825) < 1e-6)
    created.solid.id = 'trap'
    const calc = createVolumeCalc('Trap')
    calc.lines = [createCalcLine({ solidId: 'trap', nombre: 'Placa', op: 'sum' })]
    const row = memoriaDisplayRows(freezeCalcSnapshot(calc, [created.solid]))[0]
    assert.equal(round2(row.volumeM3), 0.83)
    assert.equal(formulaMatchesRowVolume(row.detail.formula, row.volumeM3), true)
  })

  it('sanitizeClosedRingPoints elige el bucle mayor; normalize repara escena', () => {
    const dup = [
      { x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 0, y: 1 },
      { x: 0, y: 0 }, // cierre a mitad
      { x: 1, y: 0.2 }, { x: 1.5, y: 0.2 }, { x: 1.5, y: 0.8 }, { x: 1, y: 0.8 },
    ]
    const clean = sanitizeClosedRingPoints(dup.map((p) => ({
      x: metersToWorld(p.x), y: metersToWorld(p.y),
    })))
    assert.equal(clean.length, 4)
    const fixture = JSON.parse(
      readFileSync(join(here, 'fixtures/esquema235-cabezal-descole.json'), 'utf8'),
    )
    const snap = normalizeEsquemaScene({
      ...fixture,
      objects: fixture.objects || [],
      solids3d: fixture.solids3d,
      title: 'Cabezal',
      mode3d: true,
    })
    const placa = snap.solids3d.find((s) => s.id === 's3dmx21x23hnxtyr')
    assert.ok(placa.cells[0].ring.length < 25)
    assert.equal(round2(solidVolumeM3(placa)), 0.81)
  })

  it('refs + contrato + test:esquema', () => {
    const ids = ESQUEMA_SALIDAS_REFERENCIAS.map((r) => r.id)
    assert.ok(ids.includes('memoria-contorno-volumen-real'))
    const md = readFileSync(join(here, 'CONTRATO_ESQUEMA.md'), 'utf8')
    assert.match(md, /contorno real|área del contorno|sin tramos repetidos/i)
    const pkg = JSON.parse(readFileSync(join(here, '../../../package.json'), 'utf8'))
    assert.match(pkg.scripts['test:esquema'], /esquemaContornoVolumenReal\.scenario\.test\.js/)
  })
})
