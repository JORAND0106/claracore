/**
 * Constructor «Varilla por segmentos»: geometría dinámica desde longitudes,
 * ángulos de giro y sentido (izquierda/derecha).
 *
 * Longitud desarrollada = Σ longitudes (promedio si variable); los ángulos
 * solo definen la forma dibujada, no alteran el cálculo de peso (C-DES-03).
 */
import { newDespieceId, segmentLengthM } from './esquemaDespiece.js'

export const VARILLA_SEGMENTOS_ID = 'varilla_segmentos'
export const ESCALONADA_Z_ID = 'escalonada_z'

/** Ángulos rápidos del popup (grados). */
export const DESPIECE_TURN_PRESETS = Object.freeze([45, 90, 135, 180])

/**
 * Segmento vacío del constructor.
 * El primero no tiene giro de entrada; los siguientes llevan angleDeg + turn.
 */
export function blankSegmentedSegment(index = 0) {
  const n = Math.max(0, Number(index) | 0)
  return {
    id: `seg_${n + 1}_${Math.random().toString(36).slice(2, 7)}`,
    name: `Segmento ${n + 1}`,
    mode: 'unica',
    units: 'm',
    lengthM: '',
    minM: '',
    maxM: '',
    contrib: 1,
    /** Giro respecto al segmento anterior (ignorado en el primero). */
    angleDeg: n === 0 ? '' : '90',
    turn: n === 0 ? 'right' : 'right',
  }
}

export function blankSegmentsForSegmented(count = 1) {
  const n = Math.max(1, Number(count) || 1)
  return Array.from({ length: n }, (_, i) => blankSegmentedSegment(i))
}

function parseAngle(seg) {
  if (!seg) return 0
  const raw = String(seg.angleDeg ?? '').replace(',', '.').trim()
  if (raw === '') return 0
  const v = Number(raw)
  return Number.isFinite(v) ? v : 0
}

/**
 * Construye paths SVG + viewBox a partir de los segmentos de la posición.
 * Escala: 1 m → 100 unidades SVG (cotas en cm ≈ valor × 100 en metros).
 *
 * @returns {{ viewBox: string, segments: Array<{id,name,path,labelAt}>, ok: boolean }}
 */
export function buildSegmentedShapeGeometry(posOrSegs, {
  /** Unidades SVG por metro. */
  scalePerM = 100,
  pad = 18,
} = {}) {
  const segs = Array.isArray(posOrSegs)
    ? posOrSegs
    : (posOrSegs?.segments || [])
  if (!segs.length) {
    return {
      ok: false,
      viewBox: '0 0 120 80',
      segments: [],
    }
  }

  // Heading en SVG (Y↓): 0 = +X (derecha); derecha = +ángulo (horario).
  let headingRad = -Math.PI / 2 // empieza hacia abajo (gancho típico)
  let x = 0
  let y = 0
  const pts = [{ x, y }]
  const built = []

  for (let i = 0; i < segs.length; i += 1) {
    const seg = segs[i]
    if (i > 0) {
      const ang = parseAngle(seg) * (Math.PI / 180)
      const sign = seg.turn === 'left' ? -1 : 1
      headingRad += sign * ang
    }
    let lenM = segmentLengthM(seg)
    if (!Number.isFinite(lenM) || lenM <= 0) {
      // Sin longitud aún: trazo placeholder corto para previsualizar el giro.
      lenM = 0.35
    }
    const len = lenM * scalePerM
    const x2 = x + Math.cos(headingRad) * len
    const y2 = y + Math.sin(headingRad) * len
    const mx = (x + x2) / 2
    const my = (y + y2) / 2
    const dx = x2 - x
    const dy = y2 - y
    const plen = Math.hypot(dx, dy) || 1
    const ox = (-dy / plen) * 10
    const oy = (dx / plen) * 10
    built.push({
      id: seg.id,
      name: seg.name || `Segmento ${i + 1}`,
      path: `M ${x.toFixed(2)} ${y.toFixed(2)} L ${x2.toFixed(2)} ${y2.toFixed(2)}`,
      labelAt: { x: mx + ox, y: my + oy },
    })
    x = x2
    y = y2
    pts.push({ x, y })
  }

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of pts) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  for (const b of built) {
    if (b.labelAt) {
      minX = Math.min(minX, b.labelAt.x)
      minY = Math.min(minY, b.labelAt.y)
      maxX = Math.max(maxX, b.labelAt.x)
      maxY = Math.max(maxY, b.labelAt.y)
    }
  }
  if (!Number.isFinite(minX)) {
    minX = 0; minY = 0; maxX = 100; maxY = 80
  }
  const w = Math.max(40, maxX - minX)
  const h = Math.max(30, maxY - minY)
  const shiftX = -minX + pad
  const shiftY = -minY + pad
  const shifted = built.map((b) => ({
    ...b,
    path: b.path.replace(
      /(-?\d+\.?\d*)\s+(-?\d+\.?\d*)/g,
      (_, px, py) => `${(Number(px) + shiftX).toFixed(2)} ${(Number(py) + shiftY).toFixed(2)}`,
    ),
    labelAt: b.labelAt
      ? { x: b.labelAt.x + shiftX, y: b.labelAt.y + shiftY }
      : undefined,
  }))

  return {
    ok: true,
    viewBox: `0 0 ${(w + pad * 2).toFixed(0)} ${(h + pad * 2).toFixed(0)}`,
    segments: shifted,
  }
}

/**
 * ShapeDef efectiva para dibujo (preview / PNG / miniaturas).
 * Si la forma es varilla_segmentos (o custom con kind segmented), regenera paths.
 */
export function resolveShapeForDraw(shape, pos) {
  if (!shape) return null
  const isSeg = shape.id === VARILLA_SEGMENTOS_ID
    || shape.kind === 'segmented'
    || pos?.shapeId === VARILLA_SEGMENTOS_ID
  if (!isSeg) return shape
  const geo = buildSegmentedShapeGeometry(pos?.segments?.length ? pos : { segments: shape.segments })
  if (!geo.ok || !geo.segments.length) {
    return {
      ...shape,
      kind: 'segmented',
      viewBox: shape.viewBox || '0 0 120 80',
      segments: shape.segments?.length
        ? shape.segments
        : [{ id: 's1', name: 'Segmento 1', path: 'M 20 20 L 100 20', labelAt: { x: 60, y: 10 } }],
    }
  }
  return {
    ...shape,
    kind: 'segmented',
    viewBox: geo.viewBox,
    segments: geo.segments,
  }
}

/**
 * Congela la geometría actual como forma de biblioteca (disponible a todo el contrato).
 */
export function buildCustomShapeFromSegmented(pos, { nombre } = {}) {
  const segs = pos?.segments || []
  if (segs.length < 1) return null
  const geo = buildSegmentedShapeGeometry(segs)
  if (!geo.ok || !geo.segments.length) return null
  return {
    id: newDespieceId('forma'),
    nombre: String(nombre || 'Varilla por segmentos').trim() || 'Varilla por segmentos',
    builtin: false,
    kind: 'custom',
    viewBox: geo.viewBox,
    segments: geo.segments.map((s, i) => ({
      id: s.id || `s${i + 1}`,
      name: segs[i]?.name || s.name || `Segmento ${i + 1}`,
      path: s.path,
      labelAt: s.labelAt,
    })),
    /** Metadatos del constructor (solo referencia; el dibujo ya está congelado). */
    source: 'varilla_segmentos',
    createdAt: new Date().toISOString(),
  }
}

/** ¿La forma debe ocultarse al crear posiciones nuevas? */
export function isLegacyDespieceShape(shapeOrId) {
  const id = typeof shapeOrId === 'string' ? shapeOrId : shapeOrId?.id
  return id === ESCALONADA_Z_ID
}
