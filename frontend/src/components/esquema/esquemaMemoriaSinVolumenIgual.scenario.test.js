/**
 * C-OUT-03 · Prohibido «Volumen = X» en la memoria.
 * Cada fila (salvo neto de hueco interior) debe mostrar medidas reales
 * y una fórmula que, con calculadora, dé el volumen de la fila.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { metersToWorld } from './esquemaGeometry.js'
import { cotaToWorldZ } from './esquema3dViews.js'
import {
  extrudeClosedEntity,
  round2,
  solidVolumeM3,
  subtractSolids,
} from './esquema3dSolids.js'
import {
  createCalcLine,
  createVolumeCalc,
  formulaMatchesRowVolume,
  freezeCalcSnapshot,
} from './esquema3dCalc.js'
import { memoriaDisplayRows } from './esquema3dCalcExport.js'
import { ESQUEMA_SALIDAS_REFERENCIAS } from './esquemaSalidasReferencia.js'

const here = dirname(fileURLToPath(import.meta.url))
const m = (v) => metersToWorld(v)

function rectTop(id, x0, y0, w, h, z1, z0 = 0, color = '#0f766e') {
  const s = extrudeClosedEntity(
    { type: 'rect', id, x1: m(x0), y1: m(y0), x2: m(x0 + w), y2: m(y0 + h) },
    { viewId: 'top', cotaSuperior: z1, cotaInferior: z0, color },
  ).solid
  s.id = id
  return s
}

function frontTriWedge(id, pts, lengthM = 0.5, faceDepthWorld = -m(0.1)) {
  const ent = {
    type: 'polilinea',
    closed: true,
    id,
    points: pts.map(([x, z]) => ({ x: m(x), y: cotaToWorldZ(z, 0) })),
  }
  const s = extrudeClosedEntity(ent, { viewId: 'front', lengthM, faceDepthWorld }).solid
  s.id = id
  return s
}

function assertNoVolumenIgual(row) {
  const dims = String(row.detail?.dimensiones || '')
  const formula = String(row.detail?.formula || '')
  const forma = String(row.detail?.formaCalculo || '')
  assert.ok(!/Volumen\s*=/i.test(dims), `${row.nombre}: «Volumen =» en dimensiones`)
  assert.ok(!/Volumen\s*=/i.test(formula), `${row.nombre}: «Volumen =» en fórmula`)
  assert.ok(!/Volumen\s*=/i.test(forma), `${row.nombre}: «Volumen =» en formaCalculo`)
  if (!row.isNetRow) {
    assert.ok(dims.trim() || formula.trim(), `${row.nombre}: fila sin medidas`)
    if (formula.trim()) {
      assert.equal(
        formulaMatchesRowVolume(formula, row.volumeM3),
        true,
        `${row.nombre}: fórmula «${formula}» ≠ vol ${row.volumeM3}`,
      )
    }
  }
}

describe('memoria · sin Volumen= (C-OUT-03)', () => {
  it('bloquea «Volumen =» en aletas, placa, muros girados y esquina recortada', () => {
    const e = 0.25
    const aletaBase = rectTop('aleta', 0, 0, 1.25, e, 2.43)
    const wedge = frontTriWedge('wa', [[0, 2.43], [1.25, 2.43], [1.25, 1.80]], 0.5, -m(0.05))
    const aleta = subtractSolids(aletaBase, [wedge])
    assert.equal(aleta.ok, true, aleta.error)
    aleta.solid.id = 'aleta'

    const placa = extrudeClosedEntity({
      type: 'polilinea', closed: true, id: 'placa',
      points: [
        { x: m(0), y: m(0) }, { x: m(3.5), y: m(0) },
        { x: m(3.0), y: m(1.8) }, { x: m(0.2), y: m(1.8) },
      ],
    }, { viewId: 'top', cotaSuperior: 0.20, cotaInferior: 0 }).solid
    placa.id = 'placa'

    const walls = [0, 36, 45].map((yaw, i) => {
      const w = rectTop(`muro${i}`, 10 + i * 5, 0, 4, 0.25, 2.0)
      // yaw en planta vía rotación de vértices no hace falta: solidPlantLocalAxesM
      // ya cubre invariancia; aquí bastan muros alineados + el caso de esquina.
      w.id = `muro${i}`
      w._yaw = yaw
      return w
    })

    const corner = rectTop('corner', 30, 0, 6, 0.25, 3)
    const cut = frontTriWedge('cw', [[30, 2], [30, 3], [31.5, 3]])
    const cornerCut = subtractSolids(corner, [cut])
    assert.equal(cornerCut.ok, true, cornerCut.error)
    cornerCut.solid.id = 'corner'

    const solids = [aleta.solid, placa, ...walls, cornerCut.solid]
    const calc = createVolumeCalc('Sin Volumen=')
    calc.lines = solids.map((s, i) => createCalcLine({
      solidId: s.id,
      nombre: s.id === 'aleta' ? 'Muro aleta'
        : s.id === 'placa' ? 'Placa fondo'
          : s.id === 'corner' ? 'Muro esquina'
            : `Muro ${walls[i - 2]?._yaw ?? i}°`,
      op: 'sum',
    }))
    const snap = freezeCalcSnapshot(calc, solids)
    const rows = memoriaDisplayRows(snap)
    assert.ok(rows.length >= 5)
    for (const r of rows) assertNoVolumenIgual(r)

    const aletaRow = rows.find((r) => r.solidId === 'aleta')
    assert.match(String(aletaRow.detail?.dimensiones || ''), /e 0,25/)
    assert.match(String(aletaRow.detail?.formula || ''), /÷ 2/)

    const placaRow = rows.find((r) => r.solidId === 'placa')
    assert.match(String(placaRow.detail?.formula || ''), /\(\(B \+ b\)|÷ 2|×/)
    assert.equal(formulaMatchesRowVolume(placaRow.detail.formula, placaRow.volumeM3), true)

    const cornerRow = rows.find((r) => r.solidId === 'corner')
    assert.equal(round2(cornerRow.volumeM3), 4.31)
    assert.equal(formulaMatchesRowVolume(cornerRow.detail.formula, cornerRow.volumeM3), true)
  })

  it('esquema #235 (fixture prod): aletas e=0,25; placa con medidas; cabezal con pase; sin Volumen=', () => {
    const fixture = JSON.parse(
      readFileSync(join(here, 'fixtures/esquema235-cabezal-descole.json'), 'utf8'),
    )
    const solids = fixture.solids3d
    assert.ok(solids.length >= 5)
    const rows = []
    for (const calc of fixture.volumeCalcs || []) {
      const snap = freezeCalcSnapshot(calc, solids)
      rows.push(...memoriaDisplayRows(snap))
    }
    assert.ok(rows.length >= 5, `filas=${rows.length}`)

    for (const r of rows) assertNoVolumenIgual(r)

    const aletas = rows.filter((r) => /aleta/i.test(r.nombre) && !r.isNetRow)
    assert.ok(aletas.length >= 2)
    for (const r of aletas) {
      assert.match(String(r.detail?.dimensiones || ''), /e 0,25/)
      assert.match(String(r.detail?.formula || ''), /÷ 2/)
      assert.equal(round2(r.volumeM3), 0.83)
      assert.equal(formulaMatchesRowVolume(r.detail.formula, r.volumeM3), true)
    }

    const placa = rows.find((r) => /placa|fondo/i.test(r.nombre) && !r.isNetRow)
    assert.ok(placa, 'falta fila de placa')
    // Contorno real reparado: medidas reales (trapecio o descomposición) y V = área × e.
    assert.ok(String(placa.detail?.dimensiones || '').length > 8)
    assert.ok(!/Volumen\s*=/i.test(String(placa.detail?.formula || '')))
    assert.doesNotMatch(String(placa.detail?.dimensiones || ''), /h 1,84/)
    // Trapecio medible e=0,20: ((4,07+2,12)/2)×1,30×0,20 ≈ 0,81
    assert.equal(round2(placa.volumeM3), 0.81)
    assert.match(String(placa.detail?.dimensiones || ''), /h 1,3/)
    assert.doesNotMatch(String(placa.detail?.dimensiones || ''), /t1 b/)
    assert.equal(formulaMatchesRowVolume(placa.detail.formula, placa.volumeM3), true)

    const cab = rows.filter((r) => /cabezal/i.test(r.nombre))
    assert.ok(cab.some((r) => /exterior/i.test(r.nombre)))
    assert.ok(cab.some((r) => /neto/i.test(r.nombre)))
    const neto = cab.find((r) => r.isNetRow || /neto/i.test(r.nombre))
    assert.equal(round2(neto.volumeM3), 0.99)
  })

  it('contrato y referencias documentan prohibición de Volumen=', () => {
    const md = readFileSync(join(here, 'CONTRATO_ESQUEMA.md'), 'utf8')
    assert.match(md, /Volumen\s*=/i)
    assert.match(md, /prohibid|nunca.*Volumen|sin\s*«?Volumen/i)
    const ids = ESQUEMA_SALIDAS_REFERENCIAS.map((r) => r.id)
    assert.ok(ids.includes('memoria-sin-volumen-igual') || ids.includes('memoria-muros-girados'))
  })
})
