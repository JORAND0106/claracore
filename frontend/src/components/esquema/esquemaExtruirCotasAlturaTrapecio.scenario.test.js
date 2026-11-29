/**
 * C-3D-05 / C-OUT-03 · Edición de cotas al seleccionar sólido;
 * h del trapecio = distancia perpendicular entre bases (igual al acotado).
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
  solidCanEditExtrusion,
  solidVolumeM3,
  subtractSolids,
  updateExtrudedSolid,
} from './esquema3dSolids.js'
import {
  classifyTrapezoidRingM,
  describeSolidForMemoria,
  formulaMatchesRowVolume,
  freezeCalcSnapshot,
  syncExtrudeCotasFields,
  resolveExtrudeCotasPair,
  createCalcLine,
  createVolumeCalc,
} from './esquema3dCalc.js'
import { memoriaDisplayRows } from './esquema3dCalcExport.js'
import { ESQUEMA_SALIDAS_REFERENCIAS } from './esquemaSalidasReferencia.js'
import { initialCotasFromSolid } from './esquemaExtrudeSelection.js'

const here = dirname(fileURLToPath(import.meta.url))
const m = (v) => metersToWorld(v)

function rectTop(id, x0, y0, w, h, z1, z0 = 0) {
  const s = extrudeClosedEntity(
    { type: 'rect', id, x1: m(x0), y1: m(y0), x2: m(x0 + w), y2: m(y0 + h) },
    { viewId: 'top', cotaSuperior: z1, cotaInferior: z0, color: '#0f766e' },
  ).solid
  s.id = id
  return s
}

describe('extruir cotas + trapecio h perpendicular (C-3D-05 / C-OUT-03)', () => {
  it('a) cotas 100|2|98 → altura 1,5 recalcula inferior 98,5 y volumen', () => {
    const ent = {
      type: 'rect', id: 'r1',
      x1: m(0), y1: m(0), x2: m(2), y2: m(1),
    }
    const created = extrudeClosedEntity(ent, {
      viewId: 'top', cotaSuperior: 100, cotaInferior: 98,
    })
    assert.equal(created.ok, true)
    assert.ok(solidCanEditExtrusion(created.solid))
    assert.ok(Math.abs(solidVolumeM3(created.solid) - 4) < 1e-6)

    let fields = {
      superior: '100', inferior: '98', altura: '2', lastKept: 'altura',
    }
    fields = syncExtrudeCotasFields(fields, 'altura', '1.5')
    assert.equal(fields.inferior, '98.500')
    const pair = resolveExtrudeCotasPair(fields)
    assert.equal(pair.ok, true)
    const upd = updateExtrudedSolid(created.solid, ent, {
      cotaSuperior: pair.cotaSuperior,
      cotaInferior: pair.cotaInferior,
    })
    assert.equal(upd.ok, true, upd.error)
    assert.ok(Math.abs(solidVolumeM3(upd.solid) - 3) < 1e-6)
    assert.equal(Number(upd.solid.extrudeParams.cotaInferior), 98.5)
  })

  it('b) sólido con Sustraer: editar cota superior conserva el recorte', () => {
    const base = rectTop('base', 0, 0, 4, 2, 3, 0)
    const hole = rectTop('hole', 1, 0.5, 1, 1, 3, 0)
    const sub = subtractSolids(base, [hole])
    assert.equal(sub.ok, true, sub.error)
    assert.ok(sub.solid.booleanMeta?.replay?.baseSolid, 'replay guardado')
    assert.equal(solidCanEditExtrusion(sub.solid), true)
    // 4×2×3 − 1×1×3 = 24 − 3 = 21
    assert.equal(round2(solidVolumeM3(sub.solid)), 21)

    const ent = {
      type: 'rect', id: 'base',
      x1: m(0), y1: m(0), x2: m(4), y2: m(2),
    }
    const upd = updateExtrudedSolid(sub.solid, ent, {
      cotaSuperior: 2,
      cotaInferior: 0,
    })
    assert.equal(upd.ok, true, upd.error)
    assert.ok(upd.solid.booleanMeta?.op === 'subtract')
    assert.equal(round2(solidVolumeM3(upd.solid)), 14) // 4×2×2 − 1×1×2 = 16−2 = 14
  })

  it('c) trapecio B=3 b=2 h⊥=1,32 e=0,20 → memoria h 1,32 y V 0,66', () => {
    // Trapecio isósceles: bases y = 0 y y = 1.32
    const ent = {
      type: 'polilinea', closed: true, id: 'trap',
      points: [
        { x: m(0), y: m(0) },
        { x: m(3), y: m(0) },
        { x: m(2.5), y: m(1.32) },
        { x: m(0.5), y: m(1.32) },
      ],
    }
    const created = extrudeClosedEntity(ent, {
      viewId: 'top', cotaSuperior: 0.20, cotaInferior: 0, color: '#a16207',
    })
    assert.equal(created.ok, true, created.error)
    created.solid.id = 'trap'
    const d = describeSolidForMemoria(created.solid)
    assert.match(String(d.dimensiones || ''), /h 1,32/)
    assert.match(String(d.formula || ''), /1,32/)
    assert.equal(formulaMatchesRowVolume(d.formula, d.volumeM3 ?? solidVolumeM3(created.solid)), true)
    assert.equal(round2(d.volumeM3Override ?? solidVolumeM3(created.solid)), 0.66)

    const calc = createVolumeCalc('Trapecio')
    calc.lines = [createCalcLine({ solidId: 'trap', nombre: 'Placa trapecio', op: 'sum' })]
    const snap = freezeCalcSnapshot(calc, [created.solid])
    const row = memoriaDisplayRows(snap)[0]
    assert.match(String(row.detail?.dimensiones || ''), /h 1,32/)
    assert.equal(round2(row.volumeM3), 0.66)
    assert.equal(formulaMatchesRowVolume(row.detail.formula, row.volumeM3), true)
  })

  it('d) esquema #235 placa: h ≈ 1,30 (perpendicular), no 1,84; calculadora cuadra', () => {
    const fixture = JSON.parse(
      readFileSync(join(here, 'fixtures/esquema235-cabezal-descole.json'), 'utf8'),
    )
    const rows = []
    for (const calc of fixture.volumeCalcs || []) {
      rows.push(...memoriaDisplayRows(freezeCalcSnapshot(calc, fixture.solids3d)))
    }
    const placa = rows.find((r) => /placa|fondo/i.test(r.nombre) && !r.isNetRow)
    assert.ok(placa)
    const dims = String(placa.detail?.dimensiones || '')
    assert.match(dims, /h 1,3/)
    assert.doesNotMatch(dims, /h 1,84/)
    // Acotado del usuario ≈ 1,32; geometría del anillo da 1,30 (±0,03).
    const hMatch = dims.match(/h\s+(\d+,\d+)/)
    assert.ok(hMatch)
    const h = Number(hMatch[1].replace(',', '.'))
    assert.ok(Math.abs(h - 1.32) <= 0.03, `h=${h} vs acotado 1,32`)
    assert.equal(formulaMatchesRowVolume(placa.detail.formula, placa.volumeM3), true)
  })

  it('classifyTrapezoidRingM usa h perpendicular', () => {
    const verts = [
      { x: 0, y: 0 }, { x: 3, y: 0 }, { x: 2.5, y: 1.32 }, { x: 0.5, y: 1.32 },
    ]
    const t = classifyTrapezoidRingM(verts)
    assert.equal(t.kind, 'trapezoid')
    assert.ok(Math.abs(t.h - 1.32) < 1e-9)
    assert.ok(Math.abs(t.B - 3) < 1e-9)
    assert.ok(Math.abs(t.b - 2) < 1e-9)
  })

  it('panel propiedades expone fila editable; contrato y refs', () => {
    const modal = readFileSync(join(here, 'EsquemaEditorModal.jsx'), 'utf8')
    assert.match(modal, /EsquemaSolidExtrudeFields/)
    assert.match(modal, /onApplyExtrude/)
    assert.match(modal, /applyExtrudeToSolid/)
    const ui = readFileSync(join(here, 'esquema3dUi.jsx'), 'utf8')
    assert.match(ui, /esquema-props-cotas-fila/)
    const solids = readFileSync(join(here, 'esquema3dSolids.js'), 'utf8')
    assert.match(solids, /booleanMeta\.replay|replay:\s*\{/)
    const md = readFileSync(join(here, 'CONTRATO_ESQUEMA.md'), 'utf8')
    assert.match(md, /perpendicular|h del trapecio|distancia perpendicular/i)
    const ids = ESQUEMA_SALIDAS_REFERENCIAS.map((r) => r.id)
    assert.ok(ids.includes('memoria-trapecio-h-perpendicular') || ids.includes('memoria-placa-trapecio'))
  })

  it('test:esquema incluye esta prueba', () => {
    const pkg = JSON.parse(readFileSync(join(here, '../../../package.json'), 'utf8'))
    assert.match(pkg.scripts['test:esquema'], /esquemaExtruirCotasAlturaTrapecio\.scenario\.test\.js/)
  })
})
