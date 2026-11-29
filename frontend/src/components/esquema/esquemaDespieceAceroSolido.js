/**
 * Acero dentro de sólidos 3D (C-DES-12): tomar del dibujo → repartir / longitudinales.
 */
import { parseNum, round2 } from './esquemaDespiece.js'
import {
  DESPIECE_SEG_KIND_RECTO,
  VARILLA_SEGMENTOS_ID,
} from './esquemaDespieceSegmented.js'
import { worldToMeters, metersToWorld } from './esquemaGeometry.js'
import {
  canvasToWorldOnViewPlane,
  normalizeViewId,
  projectWorld3dToCanvas,
  viewProfileMeta,
} from './esquema3dViews.js'
import { solidFaceDepthWorld, solidThicknessAlongViewM } from './esquema3dSolids.js'
import { PARRILLA_POS_COLORS } from './esquemaDespieceParrilla.js'

export const ACERO_SOLIDO_MSG = Object.freeze({
  takeFromDraw: 'Tomar del dibujo',
  pickBar: 'Seleccione la varilla (polilínea) o los puntos longitudinales',
  pickSolid: 'Seleccione el sólido donde va el acero',
  coverPrompt: 'Recubrimiento (m)',
  outside: 'La varilla sale del sólido',
  needSpacing: 'Indique el espaciamiento',
  needSolid: 'Seleccione un sólido',
  phoneOnly: 'Disponible en iPad y portátil',
})

export function aceroPosColor(index = 0) {
  return PARRILLA_POS_COLORS[Math.abs(Number(index) | 0) % PARRILLA_POS_COLORS.length]
}

/**
 * N° piezas repartidas: ceil((L − 2·c) / s) + 1.
 * Coincide con primera/última a recubrimiento y paso = espaciamiento.
 */
export function computeDistributedPieces(lengthM, coverM, spacingM) {
  const L = Number(lengthM)
  const c = Number(coverM)
  const s = Number(spacingM)
  if (!(L > 0) || !(s > 0) || !(c >= 0) || L <= 2 * c) return 0
  const span = L - 2 * c
  return Math.ceil(span / s) + 1
}

/**
 * Offsets (m) desde la cara cercana a lo largo del eje de profundidad.
 * Primera = cover; última = L − cover; intermedias cada spacing.
 */
export function distributedDepthOffsetsM(lengthM, coverM, spacingM) {
  const L = Number(lengthM)
  const c = Number(coverM)
  const s = Number(spacingM)
  if (!(L > 0) || !(s > 0) || !(c >= 0) || L <= 2 * c) return []
  const start = c
  const end = L - c
  const out = [round2(start)]
  let x = start + s
  while (x < end - 1e-9) {
    out.push(round2(x))
    x += s
  }
  if (out[out.length - 1] < end - 1e-9) {
    out.push(round2(end))
  }
  return out
}

/** Ángulo de tramo (°) desde la horizontal a la derecha; + horario (Y↓). */
export function segmentHeadingDeg(a, b) {
  const dx = (b?.x || 0) - (a?.x || 0)
  const dy = (b?.y || 0) - (a?.y || 0)
  return (Math.atan2(dy, dx) * 180) / Math.PI
}

function normalizeTurnDeg(deg) {
  let d = deg
  while (d > 180) d -= 360
  while (d <= -180) d += 360
  return d
}

/**
 * Polilínea del lienzo → segmentos de varilla por segmentos (ángulos firmados).
 */
export function polylineToSegmentedSegments(obj) {
  const pts = obj?.points
  if (!Array.isArray(pts) || pts.length < 2) return []
  const segs = []
  let prevHeading = null
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i]
    const b = pts[i + 1]
    const dx = (b.x || 0) - (a.x || 0)
    const dy = (b.y || 0) - (a.y || 0)
    const lenM = Math.hypot(worldToMeters(dx), worldToMeters(dy))
    const heading = segmentHeadingDeg(a, b)
    let angleDeg = ''
    if (i === 0) {
      angleDeg = String(round2(heading))
    } else if (prevHeading != null) {
      angleDeg = String(round2(normalizeTurnDeg(heading - prevHeading)))
    }
    segs.push({
      id: `seg_${i + 1}`,
      name: `Segmento ${i + 1}`,
      kind: DESPIECE_SEG_KIND_RECTO,
      mode: 'unica',
      units: 'm',
      lengthM: String(round2(lenM)),
      minM: '',
      maxM: '',
      contrib: 1,
      angleDeg,
      pathHint: { x1: a.x, y1: a.y, x2: b.x, y2: b.y },
    })
    prevHeading = heading
  }
  return segs
}

/** AABB del sólido en metros a lo largo de los 3 ejes. */
export function solidAabbMeters(solid) {
  if (!solid?.cells?.length) return null
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const cell of solid.cells) {
    minZ = Math.min(minZ, Number(cell.z0) || 0, Number(cell.z1) || 0)
    maxZ = Math.max(maxZ, Number(cell.z0) || 0, Number(cell.z1) || 0)
    for (const p of cell.ring || []) {
      minX = Math.min(minX, p.x)
      maxX = Math.max(maxX, p.x)
      minY = Math.min(minY, p.y)
      maxY = Math.max(maxY, p.y)
    }
  }
  if (!Number.isFinite(minX)) return null
  return {
    minX, maxX, minY, maxY, minZ, maxZ,
    sizeXM: worldToMeters(maxX - minX),
    sizeYM: worldToMeters(maxY - minY),
    sizeZM: maxZ - minZ,
  }
}

/**
 * Silueta AABB del sólido proyectada al lienzo de la vista (min/max canvas).
 */
export function solidCanvasAabb(solid, viewId, { cotaRefM = 0 } = {}) {
  const aabb = solidAabbMeters(solid)
  if (!aabb) return null
  const id = normalizeViewId(viewId)
  const corners = [
    { x: aabb.minX, y: aabb.minY, zCota: aabb.minZ },
    { x: aabb.maxX, y: aabb.minY, zCota: aabb.minZ },
    { x: aabb.minX, y: aabb.maxY, zCota: aabb.minZ },
    { x: aabb.maxX, y: aabb.maxY, zCota: aabb.minZ },
    { x: aabb.minX, y: aabb.minY, zCota: aabb.maxZ },
    { x: aabb.maxX, y: aabb.minY, zCota: aabb.maxZ },
    { x: aabb.minX, y: aabb.maxY, zCota: aabb.maxZ },
    { x: aabb.maxX, y: aabb.maxY, zCota: aabb.maxZ },
  ]
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const c of corners) {
    const p = projectWorld3dToCanvas(c, id, cotaRefM)
    minX = Math.min(minX, p.x)
    maxX = Math.max(maxX, p.x)
    minY = Math.min(minY, p.y)
    maxY = Math.max(maxY, p.y)
  }
  if (!Number.isFinite(minX)) return null
  return { minX, maxX, minY, maxY }
}

/**
 * ¿La polilínea (coords de vista) sale de la silueta AABB del sólido en esa vista?
 */
export function polylineOutsideSolid(polyline, solid, viewId, { cotaRefM = 0, epsM = 0.01 } = {}) {
  const pts = polyline?.points
  if (!Array.isArray(pts) || !pts.length || !solid) return true
  const box = solidCanvasAabb(solid, viewId, { cotaRefM })
  if (!box) return true
  const eps = metersToWorld(epsM)
  for (const pt of pts) {
    const x = Number(pt?.x) || 0
    const y = Number(pt?.y) || 0
    if (x < box.minX - eps || x > box.maxX + eps) return true
    if (y < box.minY - eps || y > box.maxY + eps) return true
  }
  return false
}

/**
 * Profundidades world (eje de vista) para cada pieza repartida.
 * Empieza en la cara cercana + cover, avanza hacia el fondo.
 */
export function distributedFaceDepthsWorld(solid, viewId, coverM, spacingM) {
  const L = solidThicknessAlongViewM(solid, viewId)
  const offsets = distributedDepthOffsetsM(L, coverM, spacingM)
  if (!offsets.length) return []
  const id = normalizeViewId(viewId)
  const face0 = solidFaceDepthWorld(solid, id)
  const meta = viewProfileMeta(id)
  // Cara cercana = face0; hacia el fondo = + depthSign * meters
  const sign = meta.depthSign || 1
  return offsets.map((offM) => face0 + sign * metersToWorld(offM))
}

/**
 * Construye polilíneas 3D (puntos world) para varilla repartida.
 * @returns {{ pieces: number, lengthM: number, bars: Array<{ points: Array<{x,y,zCota}> }> }}
 */
export function buildDistributedBars3d({
  polyline,
  solid,
  viewId,
  coverM,
  spacingM,
  cotaRefM = 0,
} = {}) {
  const id = normalizeViewId(viewId)
  const L = solidThicknessAlongViewM(solid, id)
  const pieces = computeDistributedPieces(L, coverM, spacingM)
  const depths = distributedFaceDepthsWorld(solid, id, coverM, spacingM)
  const pts2 = polyline?.points || []
  const bars = depths.map((depth) => ({
    points: pts2.map((p) => canvasToWorldOnViewPlane(p, id, {
      faceDepthWorld: depth,
      cotaRefM,
    })),
  }))
  return { pieces, lengthM: round2(L), bars, coverM: Number(coverM), spacingM: Number(spacingM), viewId: id }
}

/**
 * Longitudinales desde puntos: N = nº puntos; L = espesor − 2·cover.
 * Cada barra es un segmento recto a lo largo de la profundidad, pasando por el punto.
 */
export function buildLongitudinalBarsFromPoints({
  points,
  solid,
  viewId,
  coverM,
  cotaRefM = 0,
} = {}) {
  const id = normalizeViewId(viewId)
  const L = solidThicknessAlongViewM(solid, id)
  const c = Number(coverM)
  const lenM = round2(Math.max(0, L - 2 * c))
  const pts = Array.isArray(points) ? points : []
  const pieces = pts.length
  const face0 = solidFaceDepthWorld(solid, id)
  const meta = viewProfileMeta(id)
  const sign = meta.depthSign || 1
  const d0 = face0 + sign * metersToWorld(c)
  const d1 = face0 + sign * metersToWorld(L - c)
  const bars = pts.map((p) => {
    // Anclar along+cota del punto; variar profundidad
    const w0 = canvasToWorldOnViewPlane(p, id, { faceDepthWorld: d0, cotaRefM })
    const w1 = canvasToWorldOnViewPlane(p, id, { faceDepthWorld: d1, cotaRefM })
    return { points: [w0, w1], sourcePoint: { x: p.x, y: p.y } }
  })
  const segments = [{
    id: `seg_long_${Math.random().toString(36).slice(2, 7)}`,
    name: 'Tramo',
    kind: DESPIECE_SEG_KIND_RECTO,
    mode: 'unica',
    units: 'm',
    lengthM: String(lenM),
    minM: '',
    maxM: '',
    contrib: 1,
    angleDeg: '',
  }]
  return {
    pieces,
    lengthM: lenM,
    solidLengthM: round2(L),
    bars,
    segments,
    ubicacion: 'Longitudinal',
    shapeId: VARILLA_SEGMENTOS_ID,
    headingFromHorizontal: true,
    viewId: id,
    coverM: c,
  }
}

/** Empaqueta vínculo acero↔sólido en la posición. */
export function buildAceroSolidoLink({
  solidId,
  viewId,
  coverM,
  sourceKind,
  sourceEntityIds = [],
  piecesCalculated = true,
  bars = [],
  templatePoints = null,
} = {}) {
  const link = {
    solidId,
    viewId: normalizeViewId(viewId),
    coverM: Number(coverM),
    sourceKind, // 'polyline' | 'points'
    sourceEntityIds: [...sourceEntityIds],
    piecesCalculated: !!piecesCalculated,
    bars: bars.map((b) => ({
      points: (b.points || []).map((p) => ({
        x: p.x, y: p.y, zCota: p.zCota,
      })),
      ...(b.sourcePoint ? { sourcePoint: { x: b.sourcePoint.x, y: b.sourcePoint.y } } : {}),
    })),
    updatedAt: new Date().toISOString(),
  }
  if (Array.isArray(templatePoints) && templatePoints.length) {
    link.templatePoints = templatePoints.map((p) => ({ x: p.x, y: p.y }))
  }
  return link
}

/**
 * Recalcula barras 3D y N° piezas / longitud al cambiar sólido o datos.
 */
export function recalcAceroSolidoPosition(pos, solid, {
  polyline = null,
  points = null,
  cotaRefM = 0,
} = {}) {
  const link = pos?.aceroSolido
  if (!link || !solid) return pos
  const cover = parseNum(link.coverM)
  const viewId = link.viewId || 'front'
  if (link.sourceKind === 'points') {
    const pts = points || (link.bars || []).map((b) => b.sourcePoint).filter(Boolean)
    // Si no hay puntos fuente, usar proyección del primer punto de cada barra
    const usePts = pts.length
      ? pts
      : (link.bars || []).map((b) => {
        const p0 = b.points?.[0]
        if (!p0) return null
        const c = projectWorld3dToCanvas(p0, viewId, cotaRefM)
        return { x: c.x, y: c.y }
      }).filter(Boolean)
    const built = buildLongitudinalBarsFromPoints({
      points: usePts,
      solid,
      viewId,
      coverM: cover,
      cotaRefM,
    })
    const segs = Array.isArray(pos.segments) && pos.segments.length > 1
      ? pos.segments.map((s, i) => (i === 0 ? { ...s, lengthM: String(built.lengthM) } : s))
      : built.segments
    return {
      ...pos,
      pieces: built.pieces,
      piecesCalculated: true,
      ubicacion: 'Longitudinal',
      shapeId: VARILLA_SEGMENTOS_ID,
      segments: segs,
      headingFromHorizontal: true,
      aceroSolido: buildAceroSolidoLink({
        ...link,
        coverM: cover,
        sourceKind: 'points',
        piecesCalculated: true,
        bars: built.bars.map((b, i) => ({
          ...b,
          sourcePoint: usePts[i] || b.sourcePoint,
        })),
      }),
    }
  }

  // polyline / distributed
  const spacing = parseNum(pos.spacingM)
  const poly = polyline || {
    points: (link.templatePoints || link.bars?.[0]?.points || []).map((p) => {
      if (p && 'zCota' in p) {
        const c = projectWorld3dToCanvas(p, viewId, cotaRefM)
        return { x: c.x, y: c.y }
      }
      return p
    }),
  }
  // Prefer stored template in view coords
  if (Array.isArray(link.templatePoints) && link.templatePoints.length >= 2) {
    poly.points = link.templatePoints
  }
  const built = buildDistributedBars3d({
    polyline: poly,
    solid,
    viewId,
    coverM: cover,
    spacingM: spacing,
    cotaRefM,
  })
  return {
    ...pos,
    pieces: built.pieces,
    piecesCalculated: true,
    aceroSolido: buildAceroSolidoLink({
      ...link,
      coverM: cover,
      sourceKind: 'polyline',
      piecesCalculated: true,
      bars: built.bars,
      templatePoints: link.templatePoints || poly.points,
    }),
  }
}

/** Dibuja barras 3D en el ctx actual (líneas gruesas). */
export function drawAceroSolidoBars(ctx, bars, {
  viewId,
  cotaRefM = 0,
  orbit = null,
  color = '#0f766e',
  lineWidth = 3.5,
} = {}) {
  if (!ctx || !Array.isArray(bars)) return
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = lineWidth
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const bar of bars) {
    const pts = bar?.points || []
    if (pts.length < 2) continue
    ctx.beginPath()
    pts.forEach((p, i) => {
      const c = projectWorld3dToCanvas(p, viewId, cotaRefM, orbit)
      if (i === 0) ctx.moveTo(c.x, c.y)
      else ctx.lineTo(c.x, c.y)
    })
    ctx.stroke()
  }
  ctx.restore()
}

export function collectAceroBarsFromSchedules(schedules) {
  const out = []
  ;(schedules || []).forEach((sch, si) => {
    ;(sch?.positions || []).forEach((pos, pi) => {
      const link = pos?.aceroSolido
      if (!link?.bars?.length) return
      out.push({
        scheduleId: sch.id,
        positionId: pos.id,
        name: pos.name,
        color: aceroPosColor(pi + si * 17),
        colorIndex: pi,
        bars: link.bars,
        solidId: link.solidId,
      })
    })
  })
  return out
}
