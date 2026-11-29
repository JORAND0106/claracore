/**
 * C-DES-02 / C-DES-10 · popup ancho + tabla tipo Excel estandarizada.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  blankSegmentsForShape,
  getBuiltinShape,
} from './esquemaDespieceShapes.js'
import { computePositionMetrics, round2 } from './esquemaDespiece.js'
import {
  DESPIECE_SEG_KIND_GANCHO,
  DESPIECE_SEG_KIND_RECTO,
  VARILLA_SEGMENTOS_ID,
  buildSegmentedShapeGeometry,
} from './esquemaDespieceSegmented.js'
import {
  canMutateSegRows,
  fixedSegKind,
  isSegmentedShape,
  spiralTableRows,
} from './esquemaDespieceSegTable.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const read = (name) => readFileSync(join(__dirname, name), 'utf8')

function seg(lengthM, { angleDeg = '', kind = DESPIECE_SEG_KIND_RECTO, mode = 'unica', minM, maxM } = {}) {
  return {
    id: `s_${Math.random().toString(36).slice(2, 8)}`,
    name: kind === DESPIECE_SEG_KIND_GANCHO ? 'Gancho' : 'Segmento',
    kind,
    mode,
    units: 'm',
    lengthM: mode === 'variable' ? '' : String(lengthM ?? ''),
    minM: mode === 'variable' ? String(minM ?? '') : '',
    maxM: mode === 'variable' ? String(maxM ?? '') : '',
    contrib: 1,
    angleDeg: angleDeg === '' ? '' : String(angleDeg),
  }
}

describe('caso · popup ancho + tabla Excel (C-DES-10)', () => {
  it('a) layout ancho; dibujo+tabla; sin tarjetas apiladas', () => {
    const panel = read('esquemaDespiecePanel.jsx')
    assert.match(panel, /min\(1280px, 96vw\)/)
    assert.match(panel, /despiece-pos-header-row/)
    assert.match(panel, /despiece-draw-table-row/)
    assert.match(panel, /despiece-seg-table/)
    assert.doesNotMatch(panel, /despiece-seg-card-/)
    assert.doesNotMatch(panel, /min\(920px, 96vw\)/)
    // 10 segmentos: la tabla admite filas sin forzar scroll del popup por diseño (overflow en wrap)
    assert.match(panel, /despiece-seg-table-wrap/)
  })

  it('b) gancho 180 + rectos → 4,80 m', () => {
    const segments = [
      seg(0.20, { kind: DESPIECE_SEG_KIND_GANCHO, angleDeg: 180 }),
      seg(2.40, { angleDeg: 90 }),
      seg(1.90, { angleDeg: -90 }),
      seg(0.30, { angleDeg: -90 }),
    ]
    const m = computePositionMetrics({
      id: 'b', name: 'As', diameter: '1/2', pieces: 1,
      shapeId: VARILLA_SEGMENTOS_ID, segments,
      ubicacion: 'Longitudinal', parrilla: 'Sencilla',
    })
    assert.equal(m.ok, true)
    assert.equal(m.partialM, 4.8)
    assert.match(buildSegmentedShapeGeometry(segments).segments[0].path, /\bA\b/)
  })

  it('c) Doble gancho (U): 3 filas fijas; As1a variable → 1,19 m', () => {
    const shape = getBuiltinShape('doble_gancho')
    assert.equal(shape.segments.length, 3)
    assert.equal(canMutateSegRows(shape, 'doble_gancho'), false)
    assert.equal(isSegmentedShape(shape, 'doble_gancho'), false)
    assert.equal(fixedSegKind(shape.segments[0]), DESPIECE_SEG_KIND_GANCHO)
    assert.equal(fixedSegKind(shape.segments[1]), DESPIECE_SEG_KIND_RECTO)
    assert.equal(fixedSegKind(shape.segments[2]), DESPIECE_SEG_KIND_GANCHO)

    const blank = blankSegmentsForShape(shape)
    const segs = blank.map((s, i) => {
      if (i === 1) {
        return { ...s, mode: 'variable', units: 'm', minM: '0.40', maxM: '1.18', lengthM: '' }
      }
      return { ...s, mode: 'unica', units: 'm', lengthM: '0.20' }
    })
    const m = computePositionMetrics({
      id: 'As1a', name: 'As1a', diameter: '1/2', pieces: 8,
      shapeId: 'doble_gancho', segments: segs,
    })
    assert.equal(m.ok, true)
    assert.equal(m.partialM, 1.19)
    assert.equal(round2((0.40 + 1.18) / 2), 0.79)
  })

  it('d) resalte fila↔dibujo cableado; e) spiral en tabla', () => {
    const panel = read('esquemaDespiecePanel.jsx')
    assert.match(panel, /onClick=\{\(\) => setActiveSeg\(seg\.id\)\}/)
    assert.match(panel, /highlightId=\{activeSeg\}/)
    assert.match(panel, /despiece-seg-row-/)
    assert.equal(spiralTableRows().length, 3)
    assert.match(panel, /despiece-spiral-row-/)
    assert.match(panel, /despiece-spiral-\$\{row\.id\}/)
  })

  it('f) contrato C-DES-10 + test:esquema', () => {
    const md = read('CONTRATO_ESQUEMA.md')
    assert.match(md, /C-DES-10/)
    assert.match(md, /tabla tipo Excel|Tabla de segmentos/i)
    assert.match(md, /esquemaDespieceTablaExcel/)
    assert.match(md, /caso 63|63\./)

    const pkg = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8'))
    assert.match(pkg.scripts['test:esquema'], /esquemaDespieceTablaExcel\.scenario\.test\.js/)
  })

  it('10 segmentos: métricas y geometría OK (sin scroll forzado en diseño)', () => {
    const segments = []
    for (let i = 0; i < 10; i += 1) {
      if (i === 0) segments.push(seg(0.15, { kind: DESPIECE_SEG_KIND_GANCHO, angleDeg: 180 }))
      else if (i === 5) segments.push(seg(0, { mode: 'variable', minM: 0.4, maxM: 0.6, angleDeg: -45 }))
      else segments.push(seg(0.25 + i * 0.05, { angleDeg: i % 2 ? 90 : -90 }))
    }
    assert.equal(segments.length, 10)
    const geo = buildSegmentedShapeGeometry(segments)
    assert.equal(geo.ok, true)
    assert.equal(geo.segments.length, 10)
    const m = computePositionMetrics({
      id: 'ten', name: 'T10', diameter: '1/2', pieces: 1,
      shapeId: VARILLA_SEGMENTOS_ID, segments,
    })
    assert.equal(m.ok, true)
    assert.ok(m.partialM > 0)
  })
})
