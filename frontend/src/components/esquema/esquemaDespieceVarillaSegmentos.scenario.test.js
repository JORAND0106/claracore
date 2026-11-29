/**
 * C-DES-09 / C-TX-14 · barra solo ícono + varilla por segmentos + avisos sin overlay.
 * Casos a–h del Concepto (cuadro de despiece).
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
  round2,
} from './esquemaDespiece.js'
import {
  buildCustomShapeFromSegmented,
  buildSegmentedShapeGeometry,
  ESCALONADA_Z_ID,
  resolveShapeForDraw,
  VARILLA_SEGMENTOS_ID,
} from './esquemaDespieceSegmented.js'
import { drawShapeWithCotasOnSegments, shapeCotaOverlays } from './esquemaDespieceDraw.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const read = (name) => readFileSync(join(__dirname, name), 'utf8')

function seg(lengthM, { angleDeg = '', turn = 'right', mode = 'unica' } = {}) {
  return {
    id: `s_${Math.random().toString(36).slice(2, 8)}`,
    name: 'Segmento',
    mode,
    units: 'm',
    lengthM: String(lengthM),
    minM: '',
    maxM: '',
    contrib: 1,
    angleDeg: angleDeg === '' ? '' : String(angleDeg),
    turn,
  }
}

/** Caso c: 0,20 + 90° der + 2,40 + 90° izq + 1,90 + 90° izq + 0,30 → 4,80 m */
function casoCSegments() {
  return [
    seg(0.20),
    seg(2.40, { angleDeg: 90, turn: 'right' }),
    seg(1.90, { angleDeg: 90, turn: 'left' }),
    seg(0.30, { angleDeg: 90, turn: 'left' }),
  ]
}

/** Caso d: 0,50 + 45° der + 1,90 + 45° izq + 0,50 → 2,90 m */
function casoDSegments() {
  return [
    seg(0.50),
    seg(1.90, { angleDeg: 45, turn: 'right' }),
    seg(0.50, { angleDeg: 45, turn: 'left' }),
  ]
}

describe('caso · barra solo ícono + avisos despiece (a/b)', () => {
  it('a) barra: solo ícono + tooltip; sin texto encimado', () => {
    const modal = read('EsquemaEditorModal.jsx')
    assert.doesNotMatch(modal, /<span>Tubería y accesorios<\/span>/)
    assert.doesNotMatch(modal, /<span>\{realisticView \? 'Vista realista' : 'Vista técnica'\}<\/span>/)
    assert.doesNotMatch(modal, /<span>Solevar<\/span>/)
    assert.doesNotMatch(modal, /Cuadro de<br \/>despiece/)
    assert.match(modal, /aria-label="Tubería y accesorios"/)
    assert.match(modal, /aria-label=\{realisticView \? 'Vista realista' : 'Vista técnica'\}/)
    assert.match(modal, /aria-label="Solevar"/)
    assert.match(modal, /aria-label="Cuadro de despiece"/)
  })

  it('b) sin texto permanente en panel; hint oculto con popup abierto', () => {
    const panel = read('esquemaDespiecePanel.jsx')
    assert.doesNotMatch(panel, /Cree un cuadro de despiece e indique su nombre\. Luego agregue posiciones\./)
    assert.match(panel, /onPopupOpenChange/)
    assert.match(panel, /data-cc-tooltip="Cree un cuadro, indique su nombre y agregue posiciones"/)

    const modal = read('EsquemaEditorModal.jsx')
    assert.match(modal, /despiecePopupOpen/)
    assert.match(modal, /canvasHint && !despiecePopupOpen/)
    assert.doesNotMatch(
      modal.slice(modal.indexOf('esquema-despiece-btn'), modal.indexOf('esquema-despiece-btn') + 900),
      /setToolHint\('Cree un cuadro y agregue posiciones'\)/,
    )
  })
})

describe('caso · varilla por segmentos (c–h)', () => {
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

  it('catálogo: varilla_segmentos visible; escalonada_z solo legado', () => {
    const ids = listBuiltinShapes().map((s) => s.id)
    assert.ok(ids.includes(VARILLA_SEGMENTOS_ID))
    assert.ok(ids.includes(ESCALONADA_Z_ID))
    const forNew = listAllDespieceShapes('cto-seg', { includeLegacy: false }).map((s) => s.id)
    assert.ok(forNew.includes(VARILLA_SEGMENTOS_ID))
    assert.ok(!forNew.includes(ESCALONADA_Z_ID))
    const keep = listAllDespieceShapes('cto-seg', {
      includeLegacy: false,
      keepShapeId: ESCALONADA_Z_ID,
    }).map((s) => s.id)
    assert.ok(keep.includes(ESCALONADA_Z_ID))
    const shape = getBuiltinShape(VARILLA_SEGMENTOS_ID)
    assert.equal(shape.kind, 'segmented')
    assert.equal(blankSegmentsForShape(shape).length, 1)
  })

  it('c) 0,20 / 90° der / 2,40 / 90° izq / 1,90 / 90° izq / 0,30 → parcial 4,80 m + cotas', () => {
    const segments = casoCSegments()
    const pos = {
      id: 'c1',
      name: 'As-c',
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
    const shape = resolveShapeForDraw(getBuiltinShape(VARILLA_SEGMENTOS_ID), pos)
    const overlays = shapeCotaOverlays(shape, pos)
    assert.equal(overlays.length, 4)
    const vals = overlays.flatMap((o) => o.lines)
    assert.ok(vals.includes('20'))
    assert.ok(vals.includes('240'))
    assert.ok(vals.includes('190'))
    assert.ok(vals.includes('30'))
  })

  it('d/e) 0,50 / 45° der / 1,90 / 45° izq / 0,50 → 2,90 m; #4×10 → 29,00 m / 28,83 kg', () => {
    const segments = casoDSegments()
    const pos = {
      id: 'd1',
      name: 'As-d',
      diameter: '1/2', // #4
      pieces: 10,
      shapeId: VARILLA_SEGMENTOS_ID,
      segments,
      ubicacion: 'Longitudinal',
      parrilla: 'Sencilla',
    }
    const m = computePositionMetrics(pos)
    assert.equal(m.ok, true)
    assert.equal(m.partialM, 2.9)
    assert.equal(m.totalM, 29)
    assert.equal(m.pesoKgM, 0.994)
    assert.equal(m.pesoKg, round2(29 * 0.994))
    assert.equal(m.pesoKg, 28.83)
  })

  it('f) guardar caso c como forma nueva → visible a otro usuario del contrato', () => {
    const pos = {
      shapeId: VARILLA_SEGMENTOS_ID,
      segments: casoCSegments(),
    }
    const built = buildCustomShapeFromSegmented(pos, { nombre: 'Gancho obra K1+320' })
    assert.ok(built)
    assert.equal(built.builtin, false)
    assert.ok(built.segments.length >= 4)
    const saved = saveCustomDespieceShape('contrato-varilla-seg', built)
    assert.ok(saved)
    const all = listAllDespieceShapes('contrato-varilla-seg', { includeLegacy: false })
    assert.ok(all.some((s) => s.id === built.id && s.nombre === 'Gancho obra K1+320'))
    assert.equal(findDespieceShape('contrato-varilla-seg', built.id)?.builtin, false)
    assert.equal(loadCustomDespieceShapes('contrato-varilla-seg').length >= 1, true)
  })

  it('g) posición existente con Varilla escalonada (Z) se abre intacta', () => {
    const z = getBuiltinShape(ESCALONADA_Z_ID)
    assert.ok(z)
    const segs = blankSegmentsForShape(z).map((s, i) => ({
      ...s,
      lengthM: String([0.5, 0.3, 0.4][i]),
      units: 'm',
    }))
    const pos = {
      id: 'z1',
      name: 'As-Z',
      diameter: '1/2',
      pieces: 10,
      shapeId: ESCALONADA_Z_ID,
      segments: segs,
      ubicacion: 'Longitudinal',
      parrilla: 'Sencilla',
    }
    const m = computePositionMetrics(pos)
    assert.equal(m.ok, true)
    assert.equal(m.partialM, 1.2)
    assert.equal(findDespieceShape('cto', ESCALONADA_Z_ID)?.id, ESCALONADA_Z_ID)
    const draw = resolveShapeForDraw(z, pos)
    assert.equal(draw.segments.length, 3)
    assert.ok(draw.segments.every((s) => s.path))
  })

  it('h) PNG / canvas dibuja cotas de varilla por segmentos', () => {
    const segments = casoCSegments()
    const pos = { shapeId: VARILLA_SEGMENTOS_ID, segments }
    const shape = resolveShapeForDraw(getBuiltinShape(VARILLA_SEGMENTOS_ID), pos)
    // Canvas stub mínimo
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
    // Path2D may not exist in node — stub
    if (typeof globalThis.Path2D === 'undefined') {
      globalThis.Path2D = class { constructor() {} }
    }
    const r = drawShapeWithCotasOnSegments(ctx, shape, pos, 0, 0, 200, 120, { fontPx: 12 })
    assert.equal(r.used, true)
    assert.ok(calls.stroke >= 4)
    assert.ok(calls.fillText.includes('20'))
    assert.ok(calls.fillText.includes('240'))
  })
})

describe('contrato C-DES-09 / C-TX-14 + test:esquema', () => {
  it('documento y script incluyen la entrega', () => {
    const md = read('CONTRATO_ESQUEMA.md')
    assert.match(md, /C-DES-09/)
    assert.match(md, /C-TX-14/)
    assert.match(md, /Varilla por segmentos/)
    assert.match(md, /solo ícono/)
    assert.match(md, /esquemaDespieceVarillaSegmentos/)

    const panel = read('esquemaDespiecePanel.jsx')
    assert.match(panel, /despiece-shape-varilla_segmentos|VARILLA_SEGMENTOS_ID/)
    assert.match(panel, /despiece-add-segment/)
    assert.match(panel, /despiece-save-segmented-shape/)

    const pkg = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8'))
    assert.match(pkg.scripts['test:esquema'], /esquemaDespieceVarillaSegmentos\.scenario\.test\.js/)
  })
})
