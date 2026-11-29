/**
 * Constructor «Varilla por segmentos»: longitudes, ángulo con signo y tipo
 * Recto | Gancho (arco). Longitud desarrollada = Σ longitudes (C-DES-03/09).
 *
 * Ángulo fila 1 (recto): dirección inicial desde la horizontal a la derecha
 * (+ horario, − antihorario; vacío = horizontal si headingFromHorizontal).
 * Demás segmentos / ganchos: giro o barrido respecto al anterior.
 * Posiciones legado sin headingFromHorizontal: vacío en fila 1 → arranque hacia arriba.
 */
import { newDespieceId, segmentLengthM } from './esquemaDespiece.js'

export const VARILLA_SEGMENTOS_ID = 'varilla_segmentos'
export const ESCALONADA_Z_ID = 'escalonada_z'

export const DESPIECE_SEG_KIND_RECTO = 'recto'
export const DESPIECE_SEG_KIND_GANCHO = 'gancho'

/**
 * Migra legado turn left|right → ángulo con signo.
 * Derecha → positivo; Izquierda → negativo. No altera magnitudes.
 */
export function migrateSegmentedTurnToSigned(seg) {
  if (!seg || typeof seg !== 'object') return seg
  const next = { ...seg }
  if (next.kind !== DESPIECE_SEG_KIND_GANCHO && next.kind !== DESPIECE_SEG_KIND_RECTO) {
    next.kind = DESPIECE_SEG_KIND_RECTO
  }
  if (next.turn === 'left' || next.turn === 'right') {
    const raw = String(next.angleDeg ?? '').replace(',', '.').trim()
    if (raw !== '') {
      const v = Number(raw)
      if (Number.isFinite(v)) {
        const signed = next.turn === 'left' ? -Math.abs(v) : Math.abs(v)
        // Conservar formato decimales del usuario cuando sea entero simple
        next.angleDeg = String(signed)
      }
    }
    delete next.turn
  } else if ('turn' in next) {
    delete next.turn
  }
  return next
}

export function migrateSegmentedSegments(segs) {
  if (!Array.isArray(segs)) return segs
  return segs.map(migrateSegmentedTurnToSigned)
}

/**
 * Segmento vacío del constructor.
 * Fila 1: ángulo = dirección inicial (editable). Resto: giro/barrido firmado.
 */
export function blankSegmentedSegment(index = 0, { kind = DESPIECE_SEG_KIND_RECTO } = {}) {
  const n = Math.max(0, Number(index) | 0)
  const isHook = kind === DESPIECE_SEG_KIND_GANCHO
  return {
    id: `seg_${n + 1}_${Math.random().toString(36).slice(2, 7)}`,
    name: isHook ? `Gancho ${n + 1}` : `Segmento ${n + 1}`,
    kind: isHook ? DESPIECE_SEG_KIND_GANCHO : DESPIECE_SEG_KIND_RECTO,
    mode: 'unica',
    units: 'm',
    lengthM: '',
    minM: '',
    maxM: '',
    contrib: 1,
    /** Grados con signo; vacío hasta que el usuario escriba. */
    angleDeg: '',
  }
}

export function blankSegmentsForSegmented(count = 1) {
  const n = Math.max(1, Number(count) || 1)
  return Array.from({ length: n }, (_, i) => blankSegmentedSegment(i))
}

/** Parsea ángulo firmado (acepta − unicode y coma decimal). */
export function parseSignedAngleDeg(segOrRaw) {
  const raw0 = typeof segOrRaw === 'object' && segOrRaw
    ? segOrRaw.angleDeg
    : segOrRaw
  const raw = String(raw0 ?? '')
    .replace(/−/g, '-')
    .replace(',', '.')
    .trim()
  if (raw === '' || raw === '-' || raw === '+') return NaN
  const v = Number(raw)
  return Number.isFinite(v) ? v : NaN
}

/** Ángulo editable en toda fila de varilla por segmentos (incl. fila 1). */
function needsAngleField(seg, _index) {
  return !!seg
}

/**
 * Dirección inicial (rad, SVG Y↓): 0 = derecha; + = horario.
 * Fila 1 recta con ángulo → ese valor desde la horizontal.
 * Vacío + headingFromHorizontal → horizontal; vacío legado → arriba (−π/2).
 * Fila 1 gancho: el ángulo sigue siendo el barrido; solo cambia el arranque.
 */
export function resolveSegmentedStartHeadingRad(firstSeg, {
  headingFromHorizontal = false,
} = {}) {
  const kind = firstSeg?.kind === DESPIECE_SEG_KIND_GANCHO
    ? DESPIECE_SEG_KIND_GANCHO
    : DESPIECE_SEG_KIND_RECTO
  const angDeg = parseSignedAngleDeg(firstSeg)
  if (kind === DESPIECE_SEG_KIND_RECTO && Number.isFinite(angDeg)) {
    return angDeg * (Math.PI / 180)
  }
  if (headingFromHorizontal) return 0
  return -Math.PI / 2
}

/**
 * Construye paths SVG + viewBox (recto = L; gancho = arco A).
 * Escala: 1 m → 100 u SVG.
 */
export function buildSegmentedShapeGeometry(posOrSegs, {
  scalePerM = 100,
  pad = 18,
  headingFromHorizontal,
  /** Escala del offset de cotas (crece con tipografía de plataforma). */
  cotaOffset = 10,
} = {}) {
  const rawSegs = Array.isArray(posOrSegs)
    ? posOrSegs
    : (posOrSegs?.segments || [])
  const fromPos = !Array.isArray(posOrSegs) && posOrSegs
    ? posOrSegs.headingFromHorizontal === true
    : false
  const startFromH = headingFromHorizontal === true || fromPos
  const segs = migrateSegmentedSegments(rawSegs)
  if (!segs.length) {
    return { ok: false, viewBox: '0 0 120 80', segments: [] }
  }

  const labelOff = Number.isFinite(cotaOffset) && cotaOffset > 0 ? cotaOffset : 10

  // Heading SVG (Y↓): 0 = +X; positivo += horario.
  let headingRad = resolveSegmentedStartHeadingRad(segs[0], {
    headingFromHorizontal: startFromH,
  })
  let x = 0
  let y = 0
  const samplePts = [{ x, y }]
  const built = []

  for (let i = 0; i < segs.length; i += 1) {
    const seg = segs[i]
    const kind = seg.kind === DESPIECE_SEG_KIND_GANCHO
      ? DESPIECE_SEG_KIND_GANCHO
      : DESPIECE_SEG_KIND_RECTO
    let lenM = segmentLengthM(seg)
    if (!Number.isFinite(lenM) || lenM <= 0) lenM = 0.35
    const len = lenM * scalePerM
    const angDeg = parseSignedAngleDeg(seg)

    if (kind === DESPIECE_SEG_KIND_RECTO) {
      if (i > 0 && Number.isFinite(angDeg)) {
        headingRad += angDeg * (Math.PI / 180)
      } else if (i > 0 && !Number.isFinite(angDeg)) {
        // Placeholder: sin ángulo aún, no gira
      }
      // i===0: heading ya fijado por resolveSegmentedStartHeadingRad (no sumar de nuevo)
      const x2 = x + Math.cos(headingRad) * len
      const y2 = y + Math.sin(headingRad) * len
      const mx = (x + x2) / 2
      const my = (y + y2) / 2
      const dx = x2 - x
      const dy = y2 - y
      const plen = Math.hypot(dx, dy) || 1
      built.push({
        id: seg.id,
        name: seg.name || `Segmento ${i + 1}`,
        kind,
        path: `M ${x.toFixed(2)} ${y.toFixed(2)} L ${x2.toFixed(2)} ${y2.toFixed(2)}`,
        labelAt: { x: mx + (-dy / plen) * labelOff, y: my + (dx / plen) * labelOff },
      })
      x = x2
      y = y2
      samplePts.push({ x, y })
    } else {
      // Gancho: arco de barrido = ángulo firmado; L = longitud desarrollada.
      const phiDeg = Number.isFinite(angDeg) ? angDeg : 90
      const phi = phiDeg * (Math.PI / 180)
      let path
      let x2
      let y2
      let labelAt
      if (Math.abs(phi) < 1e-8) {
        x2 = x + Math.cos(headingRad) * len
        y2 = y + Math.sin(headingRad) * len
        path = `M ${x.toFixed(2)} ${y.toFixed(2)} L ${x2.toFixed(2)} ${y2.toFixed(2)}`
        labelAt = { x: (x + x2) / 2, y: (y + y2) / 2 - labelOff }
        headingRad += 0
      } else {
        const R = len / Math.abs(phi)
        const side = phi >= 0 ? 1 : -1
        // Centro hacia el interior del giro horario (Y↓): CW_perp = (-sin, cos)
        const cx = x + side * R * (-Math.sin(headingRad))
        const cy = y + side * R * (Math.cos(headingRad))
        const heading2 = headingRad + phi
        x2 = cx - side * R * (-Math.sin(heading2))
        y2 = cy - side * R * (Math.cos(heading2))
        const large = Math.abs(phiDeg) > 180 ? 1 : 0
        const sweep = phi >= 0 ? 1 : 0
        path = `M ${x.toFixed(2)} ${y.toFixed(2)} A ${R.toFixed(3)} ${R.toFixed(3)} 0 ${large} ${sweep} ${x2.toFixed(2)} ${y2.toFixed(2)}`
        // Punto medio del arco para la cota
        const midH = headingRad + phi / 2
        const mx = cx - side * R * (-Math.sin(midH))
        const my = cy - side * R * (Math.cos(midH))
        const ox = side * (-Math.sin(midH)) * (labelOff + 2)
        const oy = side * (Math.cos(midH)) * (labelOff + 2)
        labelAt = { x: mx + ox, y: my + oy }
        // Muestrear arco para bbox
        const steps = Math.max(4, Math.ceil(Math.abs(phiDeg) / 20))
        for (let s = 1; s < steps; s += 1) {
          const h = headingRad + (phi * s) / steps
          samplePts.push({
            x: cx - side * R * (-Math.sin(h)),
            y: cy - side * R * (Math.cos(h)),
          })
        }
        headingRad = heading2
      }
      built.push({
        id: seg.id,
        name: seg.name || `Gancho ${i + 1}`,
        kind,
        path,
        labelAt,
      })
      x = x2
      y = y2
      samplePts.push({ x, y })
    }
  }

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of samplePts) {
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

  const shiftPath = (pathStr) => {
    // Desplaza comandos M/L/A conservando radios de A (rx ry no se desplazan).
    return String(pathStr).replace(
      /([ML])\s*(-?\d+\.?\d*)\s+(-?\d+\.?\d*)|A\s*(-?\d+\.?\d*)\s+(-?\d+\.?\d*)\s+(-?\d+\.?\d*)\s+(\d)\s+(\d)\s+(-?\d+\.?\d*)\s+(-?\d+\.?\d*)/gi,
      (m, ml, mx, my, arx, ary, arot, large, sweep, ax, ay) => {
        if (ml) {
          return `${ml} ${(Number(mx) + shiftX).toFixed(2)} ${(Number(my) + shiftY).toFixed(2)}`
        }
        return `A ${arx} ${ary} ${arot} ${large} ${sweep} ${(Number(ax) + shiftX).toFixed(2)} ${(Number(ay) + shiftY).toFixed(2)}`
      },
    )
  }

  const shifted = built.map((b) => ({
    ...b,
    path: shiftPath(b.path),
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

export function resolveShapeForDraw(shape, pos) {
  if (!shape) return null
  const isSeg = shape.id === VARILLA_SEGMENTOS_ID
    || shape.kind === 'segmented'
    || pos?.shapeId === VARILLA_SEGMENTOS_ID
  if (!isSeg) return shape
  const segs = pos?.segments?.length
    ? migrateSegmentedSegments(pos.segments)
    : shape.segments
  const geo = buildSegmentedShapeGeometry({
    segments: segs,
    headingFromHorizontal: pos?.headingFromHorizontal === true,
  })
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

export function buildCustomShapeFromSegmented(pos, { nombre } = {}) {
  const segs = migrateSegmentedSegments(pos?.segments || [])
  if (segs.length < 1) return null
  const geo = buildSegmentedShapeGeometry({
    segments: segs,
    headingFromHorizontal: pos?.headingFromHorizontal === true,
  })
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
    source: 'varilla_segmentos',
    createdAt: new Date().toISOString(),
  }
}

export function isLegacyDespieceShape(shapeOrId) {
  const id = typeof shapeOrId === 'string' ? shapeOrId : shapeOrId?.id
  return id === ESCALONADA_Z_ID
}

export { needsAngleField }
