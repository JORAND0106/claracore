/**
 * C-OUT-03 · Memoria con medidas reales:
 * - aleta (altura variable): L × ((h1+h2)÷2) × e
 * - placa/solado (planta trapezoidal): ((B+b)÷2) × h × e
 * - hueco interior: exterior / descuento / neto
 * Sin áreas sueltas ni restas de volúmenes (salvo neto).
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

function assertNoLooseAreaOrVolSubtract(row) {
  const dims = String(row.detail?.dimensiones || '')
  const formula = String(row.detail?.formula || '')
  assert.ok(!/Área\s*base/i.test(dims), `${row.nombre}: área suelta en dimensiones`)
  assert.ok(!/Área\s+\d/i.test(dims), `${row.nombre}: área suelta`)
  if (!row.isNetRow) {
    assert.ok(
      !/^\s*[\d.,]+\s*[−-]\s*[\d.,]+\s*$/.test(formula),
      `${row.nombre}: resta de volúmenes en fórmula (${formula})`,
    )
  }
}

describe('memoria · medidas reales (C-OUT-03)', () => {
  it('a) muro aleta e=0,25: una fila L·h/h·e; espesor real (no AABB 0,31)', () => {
    // Espesor real del sólido = 0,25 m (ejes propios); no 0,25/cos(θ)≈0,31
    const e = 0.25
    const aleta = rectTop('aleta', 0, 0, 1.25, e, 2.43)
    aleta.nombre = 'Muro aleta'
    const h2 = 1.80
    const wedge = frontTriWedge('wa', [[0, 2.43], [1.25, 2.43], [1.25, h2]], 0.5, -m(0.05))
    const cut = subtractSolids(aleta, [wedge])
    assert.equal(cut.ok, true, cut.error)
    cut.solid.id = 'aleta'
    assert.equal(isEdgeTrimBooleanSolid(cut.solid), true)
    assert.equal(
      breakdownRowsForBooleanSolid(cut.solid, { num: 1, nombre: 'Muro aleta', op: 'sum' }),
      null,
    )

    const calc = createVolumeCalc('Aletas')
    calc.lines = [createCalcLine({ solidId: 'aleta', nombre: 'Muro aleta', op: 'sum' })]
    const snap = freezeCalcSnapshot(calc, [cut.solid])
    const rows = memoriaDisplayRows(snap)
    assert.equal(rows.length, 1)
    const row = rows[0]
    assert.equal(row.nombre, 'Muro aleta')
    assert.match(String(row.detail?.dimensiones || ''), /L 1,25/)
    assert.match(String(row.detail?.dimensiones || ''), /e 0,25/)
    assert.match(String(row.detail?.dimensiones || ''), /h 2,43\s*\//)
    assert.match(String(row.detail?.formula || ''), /\(\(2,43 \+ .+\) ÷ 2\).+0,25/)
    assert.ok(!/0,3[0-9]/.test(String(row.detail?.dimensiones || '')))
    assertNoLooseAreaOrVolSubtract(row)
    assert.equal(formulaMatchesRowVolume(row.detail.formula, row.volumeM3), true)
  })

  it('b) muro esquina 6×3×0,25: una fila; fórmula cuadra; sin resta de volúmenes', () => {
    const wall = rectTop('muro', 0, 0, 6, 0.25, 3, 0, '#64748b')
    const wedge = frontTriWedge('wg', [[0, 2], [0, 3], [1.5, 3]])
    const cut = subtractSolids(wall, [wedge])
    assert.equal(cut.ok, true, cut.error)
    cut.solid.id = 'muro'
    const calc = createVolumeCalc('Muro')
    calc.lines = [createCalcLine({ solidId: 'muro', nombre: 'Muro', op: 'sum' })]
    const snap = freezeCalcSnapshot(calc, [cut.solid])
    const rows = memoriaDisplayRows(snap)
    assert.equal(rows.length, 1)
    assertNoLooseAreaOrVolSubtract(rows[0])
    assert.equal(formulaMatchesRowVolume(rows[0].detail.formula, rows[0].volumeM3), true)
  })

  it('c) placa planta trapezoidal: B·b·h·e; ((B+b)÷2)×h×e; sin Área base', () => {
    const poly = {
      type: 'polilinea',
      closed: true,
      id: 'placa',
      points: [
        { x: m(0), y: m(0) },
        { x: m(3.5), y: m(0) },
        { x: m(3.0), y: m(1.8) },
        { x: m(0.2), y: m(1.8) },
      ],
    }
    const placa = extrudeClosedEntity(poly, {
      viewId: 'top', cotaSuperior: 0.20, cotaInferior: 0, color: '#a16207',
    }).solid
    placa.id = 'placa'
    const calc = createVolumeCalc('Placa')
    calc.lines = [createCalcLine({ solidId: 'placa', nombre: 'Concreto placa fondo', op: 'sum' })]
    const snap = freezeCalcSnapshot(calc, [placa])
    const row = memoriaDisplayRows(snap)[0]
    assert.match(String(row.detail?.dimensiones || ''), /B \d/)
    assert.match(String(row.detail?.dimensiones || ''), /b \d/)
    assert.match(String(row.detail?.formula || ''), /\(\(.+ \+ .+\) ÷ 2\)/)
    assertNoLooseAreaOrVolSubtract(row)
    assert.equal(formulaMatchesRowVolume(row.detail.formula, row.volumeM3), true)
  })

  it('d) solado trapezoidal + poceta: desglose interior; fórmulas = vol', () => {
    const sol = extrudeClosedEntity({
      type: 'polilinea', closed: true, id: 'sol',
      points: [
        { x: m(0), y: m(0) }, { x: m(4), y: m(0) },
        { x: m(3.5), y: m(1.5) }, { x: m(0.5), y: m(1.5) },
      ],
    }, { viewId: 'top', cotaSuperior: 0.10, cotaInferior: 0 }).solid
    sol.id = 'sol'
    const box = rectTop('box', 0, 0, 1.5, 1.5, 1.5, 0, '#2563eb')
    const inner = rectTop('inner', 0.2, 0.2, 1.1, 1.1, 1.5, 0.2)
    const poc = subtractSolids(box, [inner])
    assert.equal(poc.ok, true)
    poc.solid.id = 'poceta'
    assert.equal(isEdgeTrimBooleanSolid(poc.solid), false)

    const calc = createVolumeCalc('Mix')
    calc.lines = [
      createCalcLine({ solidId: 'sol', nombre: 'Concreto de limpieza', op: 'sum' }),
      createCalcLine({ solidId: 'poceta', nombre: 'Poceta', op: 'sum' }),
    ]
    const snap = freezeCalcSnapshot(calc, [sol, poc.solid])
    for (const r of memoriaDisplayRows(snap)) {
      assertNoLooseAreaOrVolSubtract(r)
      if (!r.isNetRow) {
        assert.equal(formulaMatchesRowVolume(r.detail.formula, r.volumeM3), true)
      }
    }
    const pocRows = memoriaDisplayRows(snap).filter((r) => r.solidId === 'poceta')
    assert.ok(pocRows.length >= 3)
    assert.match(pocRows[0].nombre, /exterior/)
  })

  it('e) esquema #235: aletas e=0,25 + placa trapecio + cabezal con pase; totales estables', () => {
    const e = 0.25
    const h2 = 1.80
    function makeAleta(id, x0) {
      const base = rectTop(id, x0, 0, 1.25, e, 2.43)
      const wedge = frontTriWedge(`${id}-w`, [[x0, 2.43], [x0 + 1.25, 2.43], [x0 + 1.25, h2]], 0.5, -m(0.05))
      const r = subtractSolids(base, [wedge])
      assert.equal(r.ok, true, r.error)
      r.solid.id = id
      return r.solid
    }
    const a1 = makeAleta('a1', 0)
    const a2 = makeAleta('a2', 5)

    const placa = extrudeClosedEntity({
      type: 'polilinea', closed: true, id: 'placa',
      points: [
        { x: m(0), y: m(0) }, { x: m(3.5), y: m(0) },
        { x: m(3.0), y: m(1.8) }, { x: m(0.2), y: m(1.8) },
      ],
    }, { viewId: 'top', cotaSuperior: 0.20, cotaInferior: 0 }).solid
    placa.id = 'placa'

    const cabezal = rectTop('cab', 0, 0, 4, 0.25, 2.43, 0, '#64748b')
    const pase = extrudeClosedEntity({
      type: 'elipse', id: 'pase',
      x1: m(1.7), y1: m(-0.05), x2: m(2.3), y2: m(0.3),
    }, { viewId: 'top', cotaSuperior: 1.5, cotaInferior: 0.5 }).solid
    pase.id = 'pase'
    const cabCut = subtractSolids(cabezal, [pase])
    assert.equal(cabCut.ok, true)
    cabCut.solid.id = 'cab'

    const calc = createVolumeCalc('Esquema 235')
    calc.lines = [
      createCalcLine({ solidId: 'a1', nombre: 'Muro aleta', op: 'sum' }),
      createCalcLine({ solidId: 'a2', nombre: 'Muro aleta', op: 'sum' }),
      createCalcLine({ solidId: 'placa', nombre: 'Concreto placa fondo', op: 'sum' }),
      createCalcLine({ solidId: 'cab', nombre: 'Muro cabezal', op: 'sum' }),
    ]
    const solids = [a1, a2, placa, cabCut.solid]
    const snap = freezeCalcSnapshot(calc, solids)
    const rows = memoriaDisplayRows(snap)

    const aletaRows = rows.filter((r) => r.solidId === 'a1' || r.solidId === 'a2')
    assert.equal(aletaRows.length, 2)
    for (const r of aletaRows) {
      assert.match(String(r.detail?.dimensiones || ''), /e 0,25/)
      assert.match(String(r.detail?.formula || ''), /÷ 2/)
      assertNoLooseAreaOrVolSubtract(r)
      assert.equal(formulaMatchesRowVolume(r.detail.formula, r.volumeM3), true)
    }

    const placaRow = rows.find((r) => r.solidId === 'placa')
    assert.ok(placaRow)
    assert.match(String(placaRow.detail?.dimensiones || ''), /B /)
    assertNoLooseAreaOrVolSubtract(placaRow)
    assert.equal(formulaMatchesRowVolume(placaRow.detail.formula, placaRow.volumeM3), true)

    const cabRows = rows.filter((r) => r.solidId === 'cab')
    assert.ok(cabRows.length >= 3)
    assert.match(cabRows[0].nombre, /exterior/)
    assert.match(cabRows[cabRows.length - 1].nombre, /neto/)

    let sum = 0
    for (const r of rows) {
      if (!r.countsInTotal) continue
      sum = round2(sum + (r.op === 'subtract' ? -round2(r.volumeM3) : round2(r.volumeM3)))
      if (!r.isNetRow) {
        assert.equal(formulaMatchesRowVolume(r.detail.formula, r.volumeM3), true)
        assertNoLooseAreaOrVolSubtract(r)
      }
    }
    assert.equal(round2(snap.totalM3), sum)
    // Totales no cambian respecto a la suma de volúmenes de sólidos netos
    const expected = round2(
      solidVolumeM3(a1) + solidVolumeM3(a2) + solidVolumeM3(placa) + solidVolumeM3(cabCut.solid),
    )
    assert.equal(round2(snap.totalM3), expected)
  })

  it('contrato y referencias documentan medidas reales / ejes propios / trapecio planta', () => {
    const md = readFileSync(join(here, 'CONTRATO_ESQUEMA.md'), 'utf8')
    assert.match(md, /medidas reales/i)
    assert.match(md, /ejes propios/i)
    assert.match(md, /trapecio|altura promedio|\(\(B \+ b\)/i)
    assert.match(md, /sin áreas sueltas|nunca un área|no.*área suelta/i)
    const ids = ESQUEMA_SALIDAS_REFERENCIAS.map((r) => r.id)
    assert.ok(ids.includes('memoria-recorte-borde'))
    assert.ok(ids.includes('memoria-muros-girados'))
    assert.ok(ids.includes('memoria-placa-trapecio') || ids.includes('memoria-hueco-interior'))
  })
})
