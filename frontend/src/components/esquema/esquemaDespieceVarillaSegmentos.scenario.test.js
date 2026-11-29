/**
 * C-DES-09 / C-TX-14 · barra solo ícono + varilla por segmentos (ángulo firmado + ganchos).
 */
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  blankSegmentsForShape,
  getBuiltinShape,
  listBuiltinShapes,
} from './esquemaDespieceShapes.js'
import {
  listAllDespieceShapes,
  findDespieceShape,
  saveCustomDespieceShape,
  loadCustomDespieceShapes,
} from './esquemaDespieceLibrary.js'
import {
  computePositionMetrics,
  normalizeDespiecePosition,
  round2,
} from './esquemaDespiece.js'
import {
  buildCustomShapeFromSegmented,
  buildSegmentedShapeGeometry,
  DESPIECE_SEG_KIND_GANCHO,
  DESPIECE_SEG_KIND_RECTO,
  ESCALONADA_Z_ID,
  migrateSegmentedTurnToSigned,
  resolveShapeForDraw,
  VARILLA_SEGMENTOS_ID,
} from './esquemaDespieceSegmented.js'
import { drawShapeWithCotasOnSegments, shapeCotaOverlays } from './esquemaDespieceDraw.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const read = (name) => readFileSync(join(__dirname, name), 'utf8')

function seg(lengthM, {
  angleDeg = '',
  kind = DESPIECE_SEG_KIND_RECTO,
  turn,
  mode = 'unica',
} = {}) {
  const o = {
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
  if (turn) o.turn = turn
  return o
}

/** Caso a: gancho 0,20 ∠180; recto 2,40 ∠90; recto 1,90 ∠−90; recto 0,30 ∠−90 → 4,80 m */
function casoASegments() {
  return [
    seg(0.20, { kind: DESPIECE_SEG_KIND_GANCHO, angleDeg: 180 }),
    seg(2.40, { angleDeg: 90 }),
    seg(1.90, { angleDeg: -90 }),
    seg(0.30, { angleDeg: -90 }),
  ]
}

/** Caso b: recto 0,50; recto 1,90 ∠45; recto 0,50 ∠−45 → 2,90 m */
function casoBSegments() {
  return [
    seg(0.50),
    seg(1.90, { angleDeg: 45 }),
    seg(0.50, { angleDeg: -45 }),
  ]
}

describe('caso · barra solo ícono + avisos despiece', () => {
  it('barra: solo ícono + tooltip; sin texto encimado', () => {
    const modal = read('EsquemaEditorModal.jsx')
    assert.doesNotMatch(modal, /<span>Tubería y accesorios<\/span>/)
    assert.doesNotMatch(modal, /<span>\{realisticView \? 'Vista realista' : 'Vista técnica'\}<\/span>/)
    assert.doesNotMatch(modal, /<span>Solevar<\/span>/)
    assert.doesNotMatch(modal, /Cuadro de<br \/>despiece/)
    assert.match(modal, /aria-label="Tubería y accesorios"/)
    assert.match(modal, /aria-label="Cuadro de despiece"/)
  })

  it('sin presets ni Derecha/Izquierda; ángulo firmado + tipo Recto/Gancho', () => {
    const panel = read('esquemaDespiecePanel.jsx')
    assert.doesNotMatch(panel, /DESPIECE_TURN_PRESETS/)
    assert.doesNotMatch(panel, /despiece-turn-preset/)
    assert.doesNotMatch(panel, /turn: 'right'/)
    assert.doesNotMatch(panel, /turn: 'left'/)
    assert.doesNotMatch(panel, /\{\s*' '\s*\}Derecha/)
    assert.doesNotMatch(panel, /\{\s*' '\s*\}Izquierda/)
    assert.match(panel, /90 o −45/)
    assert.match(panel, /Positivo = horario|Ángulo inicial/)
    assert.match(panel, /DESPIECE_SEG_KIND_GANCHO/)
    assert.match(panel, /despiece-seg-table/)
    assert.match(panel, /option value=\{DESPIECE_SEG_KIND_RECTO\}>Recto/)
    assert.match(panel, /option value=\{DESPIECE_SEG_KIND_GANCHO\}>Gancho/)
    assert.match(panel, /headingFromHorizontal/)
  })
})

describe('caso · varilla por segmentos ángulo + gancho (a–e)', () => {
  const mem = new Map()
  before(() => {
    globalThis.localStorage = {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => { mem.set(k, String(v)) },
      removeItem: (k) => { mem.delete(k) },
    }
  })
  after(() => {
    delete globalThis.localStorage
  })

  it('catálogo: varilla_segmentos; escalonada_z legado', () => {
    const ids = listBuiltinShapes().map((s) => s.id)
    assert.ok(ids.includes(VARILLA_SEGMENTOS_ID))
    assert.ok(ids.includes(ESCALONADA_Z_ID))
    const forNew = listAllDespieceShapes('cto-seg', { includeLegacy: false }).map((s) => s.id)
    assert.ok(forNew.includes(VARILLA_SEGMENTOS_ID))
    assert.ok(!forNew.includes(ESCALONADA_Z_ID))
  })

  it('a) gancho 180 + rectos → parcial 4,80 m; path con arco A', () => {
    const segments = casoASegments()
    const pos = {
      id: 'a1',
      name: 'As-a',
      diameter: '1/2',
      pieces: 1,
      shapeId: VARILLA_SEGMENTOS_ID,
      segments,
      ubicacion: 'Longitudinal',
      parrilla: 'Sencilla',
    }
    const m = computePositionMetrics(pos)
    assert.equal(m.ok, true)
    assert.equal(m.partialM, 4.8)
    const geo = buildSegmentedShapeGeometry(segments)
    assert.equal(geo.ok, true)
    assert.equal(geo.segments.length, 4)
    assert.match(geo.segments[0].path, /\bA\b/)
    assert.match(geo.segments[1].path, /\bL\b/)
    const shape = resolveShapeForDraw(getBuiltinShape(VARILLA_SEGMENTOS_ID), pos)
    const overlays = shapeCotaOverlays(shape, pos)
    assert.equal(overlays.length, 4)
    const vals = overlays.flatMap((o) => o.lines)
    assert.ok(vals.includes('20'))
    assert.ok(vals.includes('240'))
    assert.ok(vals.includes('190'))
    assert.ok(vals.includes('30'))
  })

  it('b) 0,50 / 45 / −45 → 2,90 m', () => {
    const pos = {
      id: 'b1',
      name: 'As-b',
      diameter: '1/2',
      pieces: 10,
      shapeId: VARILLA_SEGMENTOS_ID,
      segments: casoBSegments(),
      ubicacion: 'Longitudinal',
      parrilla: 'Sencilla',
    }
    const m = computePositionMetrics(pos)
    assert.equal(m.ok, true)
    assert.equal(m.partialM, 2.9)
    assert.equal(m.totalM, 29)
    assert.equal(m.pesoKg, 28.83)
  })

  it('c) ángulos 37,5 y −120 dibujan paths finitos', () => {
    const segments = [
      seg(0.40),
      seg(1.00, { angleDeg: 37.5 }),
      seg(0.80, { angleDeg: -120 }),
      seg(0.25, { kind: DESPIECE_SEG_KIND_GANCHO, angleDeg: -135 }),
    ]
    const geo = buildSegmentedShapeGeometry(segments)
    assert.equal(geo.ok, true)
    assert.equal(geo.segments.length, 4)
    for (const s of geo.segments) {
      assert.ok(s.path && !s.path.includes('NaN'))
      assert.ok(Number.isFinite(s.labelAt.x) && Number.isFinite(s.labelAt.y))
    }
    assert.match(geo.segments[3].path, /\bA\b/)
    const m = computePositionMetrics({
      id: 'c1', name: 'x', diameter: '1/2', pieces: 1,
      shapeId: VARILLA_SEGMENTOS_ID, segments,
    })
    assert.equal(m.ok, true)
    assert.equal(m.partialM, round2(0.4 + 1 + 0.8 + 0.25))
  })

  it('d) legado turn left/right → signo; mismo dibujo/valores', () => {
    const legacy = [
      seg(0.50, { turn: 'right' }),
      seg(1.90, { angleDeg: 45, turn: 'right' }),
      seg(0.50, { angleDeg: 45, turn: 'left' }),
    ]
    const migrated = legacy.map(migrateSegmentedTurnToSigned)
    assert.equal(migrated[1].angleDeg, '45')
    assert.equal(migrated[2].angleDeg, '-45')
    assert.equal(migrated[1].turn, undefined)
    assert.equal(migrated[2].turn, undefined)

    const legacyPos = {
      id: 'leg1',
      name: 'Leg',
      diameter: '1/2',
      pieces: 1,
      shapeId: VARILLA_SEGMENTOS_ID,
      segments: legacy,
    }
    const norm = normalizeDespiecePosition(legacyPos)
    assert.equal(norm.segments[2].angleDeg, '-45')
    assert.ok(!('turn' in (norm.segments[2] || {})))

    const geoLegacy = buildSegmentedShapeGeometry(legacy)
    const geoNew = buildSegmentedShapeGeometry(migrated)
    assert.equal(geoLegacy.segments.length, geoNew.segments.length)
    // Paths equivalentes (misma forma)
    for (let i = 0; i < geoLegacy.segments.length; i += 1) {
      assert.equal(geoLegacy.segments[i].path, geoNew.segments[i].path)
    }
    const m = computePositionMetrics(legacyPos)
    assert.equal(m.partialM, 2.9)
  })

  it('e) PNG/canvas dibuja ganchos (A) y cotas', () => {
    const segments = casoASegments()
    const pos = { shapeId: VARILLA_SEGMENTOS_ID, segments }
    const shape = resolveShapeForDraw(getBuiltinShape(VARILLA_SEGMENTOS_ID), pos)
    assert.match(shape.segments[0].path, /\bA\b/)
    const calls = { stroke: 0, fillText: [] }
    const ctx = {
      save() {},
      restore() {},
      translate() {},
      scale() {},
      stroke() { calls.stroke += 1 },
      fillText(t) { calls.fillText.push(String(t)) },
      strokeText() {},
      set strokeStyle(_) {},
      set fillStyle(_) {},
      set lineWidth(_) {},
      set lineCap(_) {},
      set lineJoin(_) {},
      set font(_) {},
      set textAlign(_) {},
      set textBaseline(_) {},
    }
    if (typeof globalThis.Path2D === 'undefined') {
      globalThis.Path2D = class { constructor() {} }
    }
    const r = drawShapeWithCotasOnSegments(ctx, shape, pos, 0, 0, 200, 120, { fontPx: 12 })
    assert.equal(r.used, true)
    assert.ok(calls.stroke >= 4)
    assert.ok(calls.fillText.includes('20'))
    assert.ok(calls.fillText.includes('240'))
  })

  it('guardar forma nueva sigue disponible en biblioteca', () => {
    const built = buildCustomShapeFromSegmented(
      { shapeId: VARILLA_SEGMENTOS_ID, segments: casoASegments() },
      { nombre: 'Gancho 180 obra' },
    )
    assert.ok(built)
    assert.match(built.segments[0].path, /\bA\b/)
    saveCustomDespieceShape('contrato-gancho', built)
    assert.ok(listAllDespieceShapes('contrato-gancho').some((s) => s.id === built.id))
    assert.equal(loadCustomDespieceShapes('contrato-gancho').length >= 1, true)
    assert.equal(findDespieceShape('contrato-gancho', built.id)?.builtin, false)
  })
})

describe('contrato C-DES-09 ángulo/gancho + test:esquema', () => {
  it('documento y UI reflejan la regla del signo', () => {
    const md = read('CONTRATO_ESQUEMA.md')
    assert.match(md, /C-DES-09/)
    assert.match(md, /horario|antihorario|signo/i)
    assert.match(md, /Gancho/i)
    assert.match(md, /esquemaDespieceVarillaSegmentos/)

    const panel = read('esquemaDespiecePanel.jsx')
    assert.match(panel, /despiece-add-segment/)
    assert.match(panel, /despiece-seg-angle/)

    const segJs = read('esquemaDespieceSegmented.js')
    assert.doesNotMatch(segJs, /DESPIECE_TURN_PRESETS/)
    assert.match(segJs, /migrateSegmentedTurnToSigned/)
    assert.match(segJs, /DESPIECE_SEG_KIND_GANCHO/)

    const pkg = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8'))
    assert.match(pkg.scripts['test:esquema'], /esquemaDespieceVarillaSegmentos\.scenario\.test\.js/)
  })
})
