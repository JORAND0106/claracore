/**
 * C-OUT-03 · Memoria: recorte de borde = una fila (altura promedio);
 * hueco interior conserva exterior/descuento/neto; fórmula = volumen.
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
  breakdownRowsForBooleanSolid,
  createCalcLine,
  createVolumeCalc,
  formulaMatchesRowVolume,
  freezeCalcSnapshot,
  isEdgeTrimBooleanSolid,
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

function frontTriWedge(id, pts, lengthM = 0.5) {
  const ent = {
    type: 'polilinea',
    closed: true,
    id,
    points: pts.map(([x, z]) => ({ x: m(x), y: cotaToWorldZ(z, 0) })),
  }
  const s = extrudeClosedEntity(ent, {
    viewId: 'front',
    lengthM,
    faceDepthWorld: -m(0.1),
  }).solid
  s.id = id
  return s
}

describe('memoria · recorte de borde vs hueco interior (C-OUT-03)', () => {
  it('a) aleta trapecio: una fila L·h/h·e; fórmula = volumen; sin exterior/descuento', () => {
    const aleta = rectTop('aleta', 0, 0, 1.25, 0.25, 2.43)
    aleta.nombre = 'Aleta muro'
    const wedge = frontTriWedge('wa', [[0, 2.43], [1.25, 2.43], [1.25, 0.8]])
    const cut = subtractSolids(aleta, [wedge])
    assert.equal(cut.ok, true, cut.error)
    cut.solid.id = 'aleta'
    assert.equal(isEdgeTrimBooleanSolid(cut.solid), true)
    assert.equal(
      breakdownRowsForBooleanSolid(cut.solid, { num: 1, nombre: 'Aleta muro', op: 'sum' }),
      null,
    )

    const calc = createVolumeCalc('Aletas')
    calc.lines = [createCalcLine({ solidId: 'aleta', nombre: 'Aleta muro', op: 'sum' })]
    const snap = freezeCalcSnapshot(calc, [cut.solid])
    const rows = memoriaDisplayRows(snap)
    assert.equal(rows.length, 1)
    const row = rows[0]
    assert.equal(row.nombre, 'Aleta muro')
    assert.match(String(row.detail?.dimensiones || ''), /L 1,25/)
    assert.match(String(row.detail?.dimensiones || ''), /h 2,43\s*\/\s*0,80/)
    assert.match(String(row.detail?.dimensiones || ''), /e 0,25/)
    assert.match(String(row.detail?.formula || ''), /\(\(2,43 \+ 0,80\) ÷ 2\)/)
    assert.equal(formulaMatchesRowVolume(row.detail.formula, row.volumeM3), true)
    assert.equal(round2(row.volumeM3), round2(solidVolumeM3(cut.solid)))
  })

  it('b) muro esquina 6×3×0,25: una fila; 4,31 m³; fórmula cuadra', () => {
    const wall = rectTop('muro', 0, 0, 6, 0.25, 3, 0, '#64748b')
    wall.nombre = 'Muro'
    const wedge = frontTriWedge('wg', [[0, 2], [0, 3], [1.5, 3]])
    const cut = subtractSolids(wall, [wedge])
    assert.equal(cut.ok, true, cut.error)
    cut.solid.id = 'muro'
    assert.equal(isEdgeTrimBooleanSolid(cut.solid), true)

    const calc = createVolumeCalc('Muro')
    calc.lines = [createCalcLine({ solidId: 'muro', nombre: 'Muro', op: 'sum' })]
    const snap = freezeCalcSnapshot(calc, [cut.solid])
    const rows = memoriaDisplayRows(snap)
    assert.equal(rows.length, 1)
    assert.ok(!String(rows[0].nombre).includes('(exterior)'))
    assert.ok(!String(rows[0].nombre).includes('(neto)'))
    assert.ok(Math.abs(rows[0].volumeM3 - 4.31) < 1e-6)
    assert.equal(formulaMatchesRowVolume(rows[0].detail.formula, rows[0].volumeM3), true)
    assert.match(String(rows[0].detail?.dimensiones || ''), /L 6,00|Área/)
  })

  it('c) poceta con vacío interior: conserva exterior / descuento / neto', () => {
    const box = rectTop('box', 0, 0, 1.5, 1.5, 1.5, 0, '#2563eb')
    box.nombre = 'Poceta'
    const inner = rectTop('inner', 0.2, 0.2, 1.1, 1.1, 1.5, 0.2, '#7c3aed')
    const poc = subtractSolids(box, [inner])
    assert.equal(poc.ok, true)
    poc.solid.id = 'poceta'
    assert.equal(isEdgeTrimBooleanSolid(poc.solid), false)
    const rows = breakdownRowsForBooleanSolid(poc.solid, { num: 1, nombre: 'Poceta', op: 'sum' })
    assert.ok(rows.length >= 3)
    assert.match(rows[0].nombre, /exterior/)
    assert.match(rows[rows.length - 1].nombre, /neto/)
    assert.equal(round2(rows[rows.length - 1].volumeM3), 1.81)
    for (const r of rows) {
      if (r.isNetRow) continue
      assert.equal(formulaMatchesRowVolume(r.detail.formula, r.volumeM3), true)
    }
  })

  it('d) aletas + cabezal con pase: aletas 1 fila c/u; cabezal desglose; fórmulas = vol', () => {
    const cabezal = rectTop('cab', 0, 0, 4, 0.25, 2.43, 0, '#64748b')
    cabezal.nombre = 'Muro cabezal'
    const pase = extrudeClosedEntity(
      {
        type: 'elipse',
        id: 'pase',
        x1: m(1.7),
        y1: m(-0.05),
        x2: m(2.3),
        y2: m(0.3),
      },
      { viewId: 'top', cotaSuperior: 1.5, cotaInferior: 0.5, color: '#94a3b8' },
    ).solid
    pase.id = 'pase'
    const cabCut = subtractSolids(cabezal, [pase])
    assert.equal(cabCut.ok, true, cabCut.error)
    cabCut.solid.id = 'cab'
    assert.equal(isEdgeTrimBooleanSolid(cabCut.solid), false)

    function makeAleta(id, x0) {
      const base = rectTop(id, x0, 0, 1.25, 0.25, 2.43, 0, '#0f766e')
      const wedge = frontTriWedge(`${id}-w`, [[x0, 2.43], [x0 + 1.25, 2.43], [x0 + 1.25, 0.8]])
      const r = subtractSolids(base, [wedge])
      assert.equal(r.ok, true, r.error)
      r.solid.id = id
      return r.solid
    }
    const a1 = makeAleta('a1', 0)
    const a2 = makeAleta('a2', 5)

    const calc = createVolumeCalc('Esquema 235')
    calc.lines = [
      createCalcLine({ solidId: 'a1', nombre: 'Aleta muro', op: 'sum' }),
      createCalcLine({ solidId: 'a2', nombre: 'Aleta muro', op: 'sum' }),
      createCalcLine({ solidId: 'cab', nombre: 'Muro cabezal', op: 'sum' }),
    ]
    const snap = freezeCalcSnapshot(calc, [a1, a2, cabCut.solid])
    const rows = memoriaDisplayRows(snap)

    const aletaRows = rows.filter((r) => r.solidId === 'a1' || r.solidId === 'a2')
    assert.equal(aletaRows.length, 2)
    for (const r of aletaRows) {
      assert.ok(!String(r.nombre).includes('(exterior)'))
      assert.ok(!String(r.nombre).includes('(neto)'))
      assert.match(String(r.detail?.dimensiones || ''), /h 2,43\s*\/\s*0,80/)
      assert.equal(formulaMatchesRowVolume(r.detail.formula, r.volumeM3), true)
    }

    const cabRows = rows.filter((r) => r.solidId === 'cab')
    assert.ok(cabRows.length >= 3)
    assert.match(cabRows[0].nombre, /exterior/)
    assert.match(cabRows[cabRows.length - 1].nombre, /neto/)

    let sum = 0
    for (const r of rows) {
      if (!r.countsInTotal) continue
      sum = round2(sum + (r.op === 'subtract' ? -round2(r.volumeM3) : round2(r.volumeM3)))
      if (!r.isNetRow) {
        assert.equal(
          formulaMatchesRowVolume(r.detail.formula, r.volumeM3),
          true,
          `${r.nombre}: ${r.detail?.formula} ≠ ${r.volumeM3}`,
        )
      }
    }
    assert.equal(round2(snap.totalM3), sum)
    assert.equal(round2(aletaRows[0].volumeM3 + aletaRows[1].volumeM3), 1.02)
  })

  it('e) poceta real + recorte borde: cada fórmula no-neto da el volumen de su fila', () => {
    const box = rectTop('box2', 0, 0, 1.5, 1.5, 1.5, 0, '#2563eb')
    const inner = rectTop('in2', 0.2, 0.2, 1.1, 1.1, 1.5, 0.2)
    const poc = subtractSolids(box, [inner])
    assert.equal(poc.ok, true)
    poc.solid.id = 'poc2'
    const aleta = rectTop('al2', 0, 0, 1.25, 0.25, 2.43)
    const wedge = frontTriWedge('w2', [[0, 2.43], [1.25, 2.43], [1.25, 0.8]])
    const edge = subtractSolids(aleta, [wedge])
    assert.equal(edge.ok, true)
    edge.solid.id = 'al2'
    const calc = createVolumeCalc('Mix')
    calc.lines = [
      createCalcLine({ solidId: 'al2', nombre: 'Aleta', op: 'sum' }),
      createCalcLine({ solidId: 'poc2', nombre: 'Poceta', op: 'sum' }),
    ]
    const snap = freezeCalcSnapshot(calc, [edge.solid, poc.solid])
    for (const r of memoriaDisplayRows(snap)) {
      if (r.isNetRow) continue
      assert.ok(r.detail?.formula, `${r.nombre} sin fórmula`)
      assert.equal(
        formulaMatchesRowVolume(r.detail.formula, r.volumeM3),
        true,
        `${r.nombre}: ${r.detail.formula} ≠ ${r.volumeM3}`,
      )
    }
  })

  it('contrato y referencias documentan memoria de recorte de borde', () => {
    const md = readFileSync(join(here, 'CONTRATO_ESQUEMA.md'), 'utf8')
    assert.match(md, /recorte de borde|altura promedio|trapecio/i)
    assert.match(md, /hueco interior/i)
    const ids = ESQUEMA_SALIDAS_REFERENCIAS.map((r) => r.id)
    assert.ok(ids.includes('memoria-recorte-borde'))
    assert.ok(ids.includes('memoria-hueco-interior'))
  })
})
