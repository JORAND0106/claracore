/**
 * C-DES-02/09/10/11 · popup Agregar posición: teclado, parcial en vivo,
 * ángulo inicial editable, tipografía sincronizada (M1).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  computePositionMetrics,
  round2,
} from './esquemaDespiece.js'
import {
  buildSegmentedShapeGeometry,
  DESPIECE_SEG_KIND_GANCHO,
  DESPIECE_SEG_KIND_RECTO,
  needsAngleField,
  resolveSegmentedStartHeadingRad,
  VARILLA_SEGMENTOS_ID,
} from './esquemaDespieceSegmented.js'
import { canEditSegAngle } from './esquemaDespieceSegTable.js'
import {
  findSegNavTarget,
  SEG_NAV_COLS,
  isSegNavCellEditable,
} from './esquemaDespieceKeyboard.js'
import { ESQUEMA_UI_FS } from './esquemaUiTypography.js'
import { getBuiltinShape } from './esquemaDespieceShapes.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const read = (name) => readFileSync(join(__dirname, name), 'utf8')

function seg(lengthM, {
  angleDeg = '',
  kind = DESPIECE_SEG_KIND_RECTO,
  mode = 'unica',
} = {}) {
  return {
    id: `s_${Math.random().toString(36).slice(2, 8)}`,
    name: kind === DESPIECE_SEG_KIND_GANCHO ? 'Gancho' : 'Segmento',
    kind,
    mode,
    units: 'm',
    lengthM: String(lengthM),
    minM: '',
    maxM: '',
    contrib: 1,
    angleDeg: angleDeg === '' ? '' : String(angleDeg),
  }
}

/** M1: recto 0,20; gancho 0,20 ∠−180; recto 2,40; recto 1,90 ∠−90; recto 0,35 ∠−90 */
function m1Segments() {
  return [
    seg(0.20),
    seg(0.20, { kind: DESPIECE_SEG_KIND_GANCHO, angleDeg: -180 }),
    seg(2.40),
    seg(1.90, { angleDeg: -90 }),
    seg(0.35, { angleDeg: -90 }),
  ]
}

describe('caso · teclado + parcial vivo + ángulo inicial + tipografía (M1)', () => {
  it('a) navegación: columnas, flechas, Enter al final agrega fila; fila 1 ángulo editable', () => {
    const shape = getBuiltinShape(VARILLA_SEGMENTOS_ID)
    const segs = m1Segments()
    assert.equal(needsAngleField(segs[0], 0), true)
    assert.equal(canEditSegAngle(shape, VARILLA_SEGMENTOS_ID, segs[0], 0), true)

    assert.ok(isSegNavCellEditable('kind', segs[0], 0, { shape, shapeId: VARILLA_SEGMENTOS_ID }))
    assert.ok(isSegNavCellEditable('angle', segs[0], 0, { shape, shapeId: VARILLA_SEGMENTOS_ID }))
    assert.ok(isSegNavCellEditable('length', segs[0], 0, { shape, shapeId: VARILLA_SEGMENTOS_ID }))

    const right = findSegNavTarget(segs, 0, 'kind', {
      direction: 'right', shape, shapeId: VARILLA_SEGMENTOS_ID,
    })
    assert.deepEqual(right, { row: 0, col: 'angle' })

    const down = findSegNavTarget(segs, 0, 'length', {
      direction: 'down', shape, shapeId: VARILLA_SEGMENTOS_ID,
    })
    assert.deepEqual(down, { row: 1, col: 'length' })

    const lastCol = SEG_NAV_COLS[SEG_NAV_COLS.length - 1]
    // última fila, última editable (var, pues min/max no editables sin variable)
    const atEnd = findSegNavTarget(segs, segs.length - 1, 'var', {
      direction: 'next',
      shape,
      shapeId: VARILLA_SEGMENTOS_ID,
      allowAddRow: true,
    })
    assert.deepEqual(atEnd, { addRow: true })

    const panel = read('esquemaDespiecePanel.jsx')
    assert.match(panel, /onSegCellKeyDown/)
    assert.match(panel, /ArrowRight|ArrowLeft|ArrowDown|ArrowUp/)
    assert.match(panel, /allowAddRow:\s*true/)
    assert.match(panel, /onHeaderFieldKeyDown/)
  })

  it('b) sin N° piezas: parcial en vivo hasta 5,05 m; total y peso «—»', () => {
    const segments = m1Segments()
    // parcial crece al escribir segmentos
    let acc = []
    const expected = [0.2, 0.4, 2.8, 4.7, 5.05]
    for (let i = 0; i < segments.length; i += 1) {
      acc = segments.slice(0, i + 1)
      const m = computePositionMetrics({
        id: 'm1', name: 'M1', diameter: '1/2', pieces: '',
        shapeId: VARILLA_SEGMENTOS_ID, segments: acc,
        headingFromHorizontal: true,
      })
      assert.equal(m.partialOk, true)
      assert.equal(m.ok, false)
      assert.equal(m.partialM, expected[i])
      assert.equal(m.totalM, null)
      assert.equal(m.pesoKg, null)
    }
  })

  it('c) con 20 piezas: total 101,00 m y peso 100,39 kg (0,994 kg/m)', () => {
    const m = computePositionMetrics({
      id: 'm1', name: 'M1', diameter: '1/2', pieces: 20,
      shapeId: VARILLA_SEGMENTOS_ID, segments: m1Segments(),
      headingFromHorizontal: true,
    })
    assert.equal(m.ok, true)
    assert.equal(m.partialM, 5.05)
    assert.equal(m.totalM, 101)
    assert.equal(m.pesoKgM, 0.994)
    assert.equal(m.pesoKg, round2(101 * 0.994))
    assert.equal(m.pesoKg, 100.39)
  })

  it('d) ángulo inicial: vacío→horizontal; 90→abajo; −90→arriba; 45→diagonal', () => {
    const empty = resolveSegmentedStartHeadingRad(seg(1), { headingFromHorizontal: true })
    assert.equal(empty, 0)

    const down = resolveSegmentedStartHeadingRad(seg(1, { angleDeg: 90 }), { headingFromHorizontal: true })
    assert.ok(Math.abs(down - Math.PI / 2) < 1e-9)

    const up = resolveSegmentedStartHeadingRad(seg(1, { angleDeg: -90 }), { headingFromHorizontal: true })
    assert.ok(Math.abs(up - (-Math.PI / 2)) < 1e-9)

    const diag = resolveSegmentedStartHeadingRad(seg(1, { angleDeg: 45 }), { headingFromHorizontal: true })
    assert.ok(Math.abs(diag - Math.PI / 4) < 1e-9)

    const geoH = buildSegmentedShapeGeometry([seg(1)], { headingFromHorizontal: true })
    const geo90 = buildSegmentedShapeGeometry([seg(1, { angleDeg: 90 })], { headingFromHorizontal: true })
    const geoM45 = buildSegmentedShapeGeometry([seg(1, { angleDeg: -90 })], { headingFromHorizontal: true })
    const geo45 = buildSegmentedShapeGeometry([seg(1, { angleDeg: 45 })], { headingFromHorizontal: true })
    assert.notEqual(geoH.segments[0].path, geo90.segments[0].path)
    assert.notEqual(geoH.segments[0].path, geoM45.segments[0].path)
    assert.notEqual(geoH.segments[0].path, geo45.segments[0].path)
  })

  it('e) legado sin headingFromHorizontal: mismo arranque hacia arriba', () => {
    const legacy = [seg(1.0), seg(0.5, { angleDeg: 90 })]
    const geoLegacy = buildSegmentedShapeGeometry(legacy)
    const geoFlagFalse = buildSegmentedShapeGeometry(legacy, { headingFromHorizontal: false })
    assert.equal(geoLegacy.segments[0].path, geoFlagFalse.segments[0].path)

    const startLegacy = resolveSegmentedStartHeadingRad(legacy[0], { headingFromHorizontal: false })
    assert.ok(Math.abs(startLegacy - (-Math.PI / 2)) < 1e-9)

    const geoNew = buildSegmentedShapeGeometry(legacy, { headingFromHorizontal: true })
    assert.notEqual(geoLegacy.segments[0].path, geoNew.segments[0].path)

    // −90 desde horizontal ≡ arranque legado hacia arriba
    const geoNeg90 = buildSegmentedShapeGeometry(
      [seg(1.0, { angleDeg: -90 }), seg(0.5, { angleDeg: 90 })],
      { headingFromHorizontal: true },
    )
    assert.equal(geoNeg90.segments[0].path, geoLegacy.segments[0].path)
  })

  it('f) tipografía: cotas y Tipo usan --cc-*; sin ellipsis en Tipo', () => {
    const panel = read('esquemaDespiecePanel.jsx')
    assert.match(panel, /ESQUEMA_UI_FS/)
    assert.match(panel, /style=\{\{\s*fontSize:\s*ESQUEMA_UI_FS\.caption/)
    assert.match(panel, /tdTipoStyle/)
    assert.match(panel, /minWidth:\s*'calc\(var\(--cc-body\) \* 5\.5\)'/)
    assert.match(panel, /whiteSpace:\s*'nowrap'/)
    assert.match(panel, /option value=\{DESPIECE_SEG_KIND_RECTO\}>Recto/)
    assert.match(panel, /option value=\{DESPIECE_SEG_KIND_GANCHO\}>Gancho/)
    assert.doesNotMatch(panel, /fontSize="9"/)
    assert.equal(ESQUEMA_UI_FS.caption, 'var(--cc-caption)')
    assert.equal(ESQUEMA_UI_FS.input, 'var(--cc-input)')
    assert.equal(ESQUEMA_UI_FS.body, 'var(--cc-body)')
  })

  it('contrato C-DES-11 + test:esquema', () => {
    const md = read('CONTRATO_ESQUEMA.md')
    assert.match(md, /C-DES-11/)
    assert.match(md, /esquemaDespieceTecladoTipografia/)
    assert.match(md, /caso 64|64\./)

    const pkg = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8'))
    assert.match(pkg.scripts['test:esquema'], /esquemaDespieceTecladoTipografia\.scenario\.test\.js/)
  })
})
