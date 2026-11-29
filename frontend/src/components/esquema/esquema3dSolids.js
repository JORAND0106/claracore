/**
 * Sólidos 3D del esquema: extrusiones verticales/horizontales por cotas o longitud,
 * booleanos (unir / sustraer) y corte. Volumen en m³ exacto para prismas y cilindros.
 */
import polygonClipping from 'polygon-clipping'
import {
  PX_PER_METER,
  closedEntityAreaM2,
  ellipseCenterRadii,
  findPlantTrapezoidParallelBasesM,
  metersToWorld,
  objectLocalPoint,
  objectWorldPoint,
  polygonAreaM2,
  repairClosedDrawableObject,
  sanitizeClosedRingPoints,
  triangleLocalVertices,
  worldToMeters,
} from './esquemaGeometry.js'
import {
  canvasDeltaToWorldMove,
  cotaToWorldZ,
  depthAxisValueFromWorld,
  extrudeModeForView,
  isEsquema3dDrawView,
  normalizeViewId,
  projectWorld3dToCanvas,
  viewProfileMeta,
  worldZToCota,
} from './esquema3dViews.js'
import { resolveSolidTextureFillStyle } from './esquema3dTextures.js'
import {
  CIRCLE_SEGMENTS,
  buildEllipseProfileDraw,
  ellipseTubeHoleOutline,
  ellipseTubeMesh,
  translateProfileDraw,
} from './esquema3dCurves.js'

export { CIRCLE_SEGMENTS } from './esquema3dCurves.js'

function uid() {
  return `s3d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
}

function ringAreaM2(ring) {
  return polygonAreaM2(sanitizeClosedRingPoints(ring || []))
}

function cellAreaM2(cell) {
  if (!cell) return 0
  if (cell.analytic?.type === 'rect') {
    const w = Math.abs(cell.analytic.wM)
    const h = Math.abs(cell.analytic.hM)
    return w * h
  }
  if (cell.analytic?.type === 'ellipse') {
    return Math.PI * Math.abs(cell.analytic.rxM) * Math.abs(cell.analytic.ryM)
  }
  if (cell.analytic?.type === 'triangle') {
    return 0.5 * Math.abs(cell.analytic.baseM) * Math.abs(cell.analytic.heightM)
  }
  let a = ringAreaM2(cell.ring)
  for (const hole of cell.holes || []) a -= ringAreaM2(hole)
  return Math.max(0, a)
}

function cellHeightM(cell) {
  return Math.abs((Number(cell?.z1) || 0) - (Number(cell?.z0) || 0))
}

/** Volumen de una celda prisma (m³). */
export function solidCellVolumeM3(cell) {
  return cellAreaM2(cell) * cellHeightM(cell)
}

/** Volumen geométrico crudo (suma de celdas), ignora volumeLocked. */
export function solidGeomVolumeM3(solid) {
  if (!solid?.cells?.length) return 0
  return solid.cells.reduce((s, c) => s + solidCellVolumeM3(c), 0)
}

/**
 * Volumen total de un sólido (m³).
 * Si el sólido tiene volumeLocked (p. ej. unión por contacto con expand),
 * se usa solid.volumeM3 para que panel, barra, cálculo y memoria coincidan.
 * Excepción: extrusión simple cuyo anillo está auto-solapado (shoelace crudo
 * ≫ contorno sanitizado) y el lock quedó inflado → área real × altura.
 */
export function solidVolumeM3(solid) {
  if (!solid?.cells?.length) return 0
  const trapVol = plantTrapezoidVolumeM3(solid)
  if (Number.isFinite(trapVol) && trapVol > 0) {
    // Planta trapezoidal medible: ((B+b)/2)×h⊥×e (acotado), no chaflanes/sectores.
    if (solid.volumeLocked && Number.isFinite(Number(solid.volumeM3))) {
      const locked = Number(solid.volumeM3)
      if (Math.abs(locked - trapVol) / trapVol > 0.02) return trapVol
      return locked
    }
    return trapVol
  }
  const geom = solidGeomVolumeM3(solid)
  if (solid.volumeLocked && Number.isFinite(Number(solid.volumeM3))) {
    const locked = Number(solid.volumeM3)
    // Anillo auto-solapado: preferir geom sanitizado.
    if (
      !solid.booleanMeta
      && !solid.formMeta
      && !solid.profileDraw
      && !solid.loftDraw
      && geom > 1e-12
      && locked > geom * 1.05
    ) {
      const cell = solid.cells.find((c) => (c.ring || []).length >= 3 && !c.analytic)
      if (cell) {
        const rawA = Math.abs(polygonAreaM2(cell.ring || []))
        const cleanA = Math.abs(polygonAreaM2(sanitizeClosedRingPoints(cell.ring || [])))
        if (cleanA > 1e-12 && rawA > cleanA * 1.12) {
          return geom
        }
      }
    }
    return locked
  }
  return geom
}

/** Volumen de prisma de planta trapezoidal medible, o null. */
function plantTrapezoidVolumeM3(solid) {
  if (
    !solid
    || solid.booleanMeta
    || solid.formMeta
    || solid.profileDraw
    || solid.loftDraw
    || (solid.cells || []).length !== 1
    || solid.cells[0].analytic
  ) return null
  const cell = solid.cells[0]
  const e = Math.abs((Number(cell.z1) || 0) - (Number(cell.z0) || 0))
  if (!(e > 1e-9)) return null
  const ptsM = sanitizeClosedRingPoints(cell.ring || []).map((p) => ({
    x: worldToMeters(p.x),
    y: worldToMeters(p.y),
  }))
  if (ptsM.length < 4) return null
  // Solo si no es ya un 4-gon clasificable como rect (evita forzar trap).
  const trap = findPlantTrapezoidParallelBasesM(ptsM)
  if (!trap || !(trap.h > 1e-6)) return null
  // 4-gon casi rectangular: dejar geom.
  if (ptsM.length === 4 && Math.abs(trap.B - trap.b) <= Math.max(0.02, trap.B * 0.02)) return null
  return ((trap.B + trap.b) / 2) * trap.h * e
}

/**
 * Repara anillos de celdas con tramos repetidos y rebloquea el volumen
 * de extrusiones simples (área del contorno real × altura).
 * No cambia la silueta externa visible.
 * @returns {boolean} true si mutó geometría o volumen
 */
export function repairSolidFootprint(solid) {
  if (!solid || solid.type !== 'solid3d' || !solid.cells?.length) return false
  let changed = false
  for (const cell of solid.cells) {
    if (cell.analytic?.type === 'ellipse' || cell.analytic?.type === 'rect' || cell.analytic?.type === 'triangle') {
      continue
    }
    const before = cell.ring || []
    const cleaned = sanitizeClosedRingPoints(before)
    if (cleaned.length >= 3 && cleaned.length < before.length) {
      cell.ring = cleaned
      changed = true
    }
    const holes = cell.holes || []
    for (let i = 0; i < holes.length; i += 1) {
      const h0 = holes[i] || []
      const hc = sanitizeClosedRingPoints(h0)
      if (hc.length >= 3 && hc.length < h0.length) {
        holes[i] = hc
        changed = true
      }
    }
  }
  if (solid.booleanMeta) {
    // Booleanos: no reescribir el neto acumulado; solo limpiar anillos de dibujo.
    return changed
  }
  // Planta trapezoidal medible (B, b, h⊥): volumen = ((B+b)/2)×h×e
  // aunque el anillo tenga chaflanes (evita sectores t1..tn engañosos).
  let vol = solidGeomVolumeM3(solid)
  if (
    !solid.formMeta
    && !solid.profileDraw
    && !solid.loftDraw
    && (solid.cells || []).length === 1
    && !solid.cells[0].analytic
  ) {
    const cell = solid.cells[0]
    const e = Math.abs((Number(cell.z1) || 0) - (Number(cell.z0) || 0))
    if (e > 1e-9) {
      const ptsM = sanitizeClosedRingPoints(cell.ring || []).map((p) => ({
        x: worldToMeters(p.x),
        y: worldToMeters(p.y),
      }))
      const trap = findPlantTrapezoidParallelBasesM(ptsM)
      if (trap && trap.h > 1e-6) {
        const trapVol = ((trap.B + trap.b) / 2) * trap.h * e
        if (Number.isFinite(trapVol) && trapVol > 0) vol = trapVol
      }
    }
  }
  if (Number.isFinite(vol) && vol >= 0) {
    const prev = Number(solid.volumeM3)
    if (!solid.volumeLocked || !Number.isFinite(prev) || Math.abs(prev - vol) > 1e-9) {
      lockSolidVolume(solid, vol)
      changed = true
    }
  }
  return changed
}

/** Repara todos los sólidos de una escena (in-place). */
export function repairSolids3dFootprints(solids) {
  let n = 0
  for (const s of solids || []) {
    if (repairSolidFootprint(s)) n += 1
  }
  return n
}

/** Repara polilíneas/strokes cerrados con tramos repetidos (in-place). */
export function repairClosedDrawableObjects(objects) {
  let n = 0
  for (const o of objects || []) {
    if (repairClosedDrawableObject(o)) n += 1
  }
  return n
}

/** Fija el volumen exacto y lo bloquea frente a recalculos por celdas infladas. */
export function lockSolidVolume(solid, volumeM3) {
  if (!solid) return solid
  const v = Number(volumeM3)
  solid.volumeM3 = Number.isFinite(v) ? v : solidGeomVolumeM3(solid)
  solid.volumeLocked = true
  return solid
}

export function formatVolumeM3(m3, digits = 2) {
  const n = Number(m3)
  if (!Number.isFinite(n)) return ''
  return `${n.toFixed(digits)} m³`
}

/**
 * Redondeo a 2 decimales (valores mostrados en memoria / panel).
 * Limpia antes a 6 decimales para absorber ruido de PX_PER_METER
 * (p. ej. 3,374999… → 3,375 → 3,38).
 */
export function round2(n) {
  const x = Number(n)
  if (!Number.isFinite(x)) return 0
  const cleaned = Math.round(x * 1e6) / 1e6
  return Math.round(cleaned * 100) / 100
}

function closeRing(pts) {
  const ring = (pts || []).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))
  if (ring.length < 3) return null
  const first = ring[0]
  const last = ring[ring.length - 1]
  if (Math.hypot(first.x - last.x, first.y - last.y) > 1e-6) {
    return [...ring, { x: first.x, y: first.y }]
  }
  return ring
}

function ringToClipping(ring) {
  const closed = closeRing(ring)
  if (!closed) return null
  // polygon-clipping: [ [ [x,y], ... ] ]  (outer); holes as extra rings
  return closed.map((p) => [p.x, p.y])
}

function clippingToRing(coords) {
  if (!Array.isArray(coords) || !coords.length) return []
  const out = []
  for (const pt of coords) {
    if (!Array.isArray(pt) || pt.length < 2) continue
    const x = Number(pt[0])
    const y = Number(pt[1])
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    out.push({ x, y })
  }
  return out
}

/** Sample elipse/círculo a polígono world (incluye rotación de la entidad). */
export function ellipseEntityToRing(obj, segments = CIRCLE_SEGMENTS) {
  const { cx, cy, rx, ry } = ellipseCenterRadii(obj)
  const n = Math.max(12, Math.floor(segments))
  const pts = []
  for (let i = 0; i < n; i += 1) {
    const t = (i / n) * Math.PI * 2
    const local = { x: cx + Math.cos(t) * rx, y: cy + Math.sin(t) * ry }
    pts.push(objectWorldPoint(obj, local))
  }
  return pts
}

export function rectEntityToRing(obj) {
  const corners = [
    { x: obj.x1, y: obj.y1 },
    { x: obj.x2, y: obj.y1 },
    { x: obj.x2, y: obj.y2 },
    { x: obj.x1, y: obj.y2 },
  ]
  return corners.map((c) => objectWorldPoint(obj, c))
}

export function triangleEntityToRing(obj) {
  return triangleLocalVertices(obj).map((c) => objectWorldPoint(obj, c))
}

export function polylineEntityToRing(obj) {
  const pts = (obj.points || []).map((p) => objectWorldPoint(obj, p))
  if (pts.length < 3) return null
  const cleaned = sanitizeClosedRingPoints(pts)
  return cleaned.length >= 3 ? cleaned : pts
}

/**
 * Contorno cerrado world XY desde una entidad 2D del lienzo.
 * @returns {{ ring: Array<{x,y}>, analytic: object|null } | null}
 */
export function closedEntityToContour(obj) {
  if (!obj) return null
  if (obj.type === 'rect') {
    const wM = worldToMeters(Math.abs(obj.x2 - obj.x1))
    const hM = worldToMeters(Math.abs(obj.y2 - obj.y1))
    return {
      ring: rectEntityToRing(obj),
      analytic: { type: 'rect', wM, hM },
    }
  }
  if (obj.type === 'elipse') {
    const { rx, ry } = ellipseCenterRadii(obj)
    return {
      ring: ellipseEntityToRing(obj),
      analytic: {
        type: 'ellipse',
        rxM: worldToMeters(rx),
        ryM: worldToMeters(ry),
      },
    }
  }
  if (obj.type === 'triangulo') {
    const baseM = worldToMeters(Math.abs(obj.x2 - obj.x1))
    const heightM = worldToMeters(Math.abs(obj.y2 - obj.y1))
    return {
      ring: triangleEntityToRing(obj),
      analytic: { type: 'triangle', baseM, heightM },
    }
  }
  if (obj.type === 'polilinea' || obj.type === 'stroke') {
    const ring = polylineEntityToRing(obj)
    if (!ring || ring.length < 3) return null
    return { ring, analytic: null }
  }
  return null
}

/**
 * Valida un par de cotas y las ordena: el sólido queda entre ambas
 * sin importar cuál se indicó primero (C-3D-05).
 * @returns {{ ok: true, z0: number, z1: number } | { ok: false, error: string }}
 */
export function validateCotas(cotaA, cotaB) {
  const parse = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : NaN
    const s = String(v ?? '').trim().replace(/\s/g, '').replace(',', '.')
    if (!s) return NaN
    const n = Number(s)
    return Number.isFinite(n) ? n : NaN
  }
  const a = parse(cotaA)
  const b = parse(cotaB)
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return { ok: false, error: 'Indique cotas numéricas.' }
  }
  if (a === b || Math.abs(a - b) < 1e-12) {
    return { ok: false, error: 'La altura no puede ser cero.' }
  }
  return { ok: true, z0: Math.min(a, b), z1: Math.max(a, b) }
}

export function validateExtrudeLengthM(lengthM) {
  const L = Number(lengthM)
  if (!Number.isFinite(L) || !(L > 0)) {
    return { ok: false, error: 'Indique una longitud de extrusión mayor que cero.' }
  }
  return { ok: true, lengthM: L }
}

/**
 * Extruir contorno cerrado → sólido canónico (anillo XY + cotas Z).
 * - Superior / inferior: entre cotaSuperior y cotaInferior.
 * - Frontal / posterior / laterales: longitud = profundidad perpendicular a la cara
 *   (la figura conserva posición, tamaño y cotas reales; no se “aplasta” a planta).
 * @param {number} [faceDepthWorld] coordenada world (px) del plano de apoyo a lo largo
 *   del eje de profundidad; si no hay sólido debajo, 0.
 */
export function extrudeClosedEntity(obj, {
  viewId = 'top',
  cotaSuperior,
  cotaInferior,
  lengthM,
  color,
  id,
  faceDepthWorld = null,
} = {}) {
  const contour = closedEntityToContour(obj)
  if (!contour?.ring?.length) return { ok: false, error: 'Seleccione un contorno cerrado.' }

  const vid = normalizeViewId(viewId)
  const mode = extrudeModeForView(vid)

  if (mode === 'cotas') {
    const v = validateCotas(cotaSuperior, cotaInferior)
    if (!v.ok) return v
    let ring = contour.ring
    if (vid === 'bottom') {
      // Vista inferior: el lienzo Y está invertido respecto a world Y.
      ring = ring.map((p) => ({ x: p.x, y: -p.y }))
    }
    const closed = closeRing(ring)?.slice(0, -1) || ring
    const solid = {
      type: 'solid3d',
      id: id || uid(),
      color: color || undefined,
      extrudeAxis: 'z',
      viewPlane: vid,
      sourceEntityId: obj.id || null,
      extrudeParams: {
        viewId: vid,
        cotaSuperior: v.z1,
        cotaInferior: v.z0,
      },
      cells: [{
        ring: closed,
        holes: [],
        z0: v.z0,
        z1: v.z1,
        analytic: contour.analytic,
      }],
    }
    lockSolidVolume(solid, solidGeomVolumeM3(solid))
    const hM = Math.abs(v.z1 - v.z0)
    if (contour.analytic?.type === 'ellipse') {
      const rx = Math.abs(contour.analytic.rxM)
      const ry = Math.abs(contour.analytic.ryM)
      const circ = Math.abs(rx - ry) < 1e-9
      solid.formMeta = {
        kind: circ ? 'cylinder' : 'elliptic_prism',
        rxM: rx,
        ryM: ry,
        lengthM: hM,
        diameterM: circ ? rx * 2 : null,
      }
      // Dibujo liso (sin generatrices densas): mismos anillos base/tapa.
      solid.loftDraw = {
        ringBase: closed.map((p) => ({ ...p })),
        ringTop: closed.map((p) => ({ ...p })),
        z0: v.z0,
        z1: v.z1,
        curved: true,
      }
    } else if (contour.analytic?.type === 'rect') {
      solid.formMeta = {
        kind: 'rect_prism',
        wM: Math.abs(contour.analytic.wM),
        hM: Math.abs(contour.analytic.hM),
        lengthM: hM,
      }
    }
    return { ok: true, solid }
  }

  const vLen = validateExtrudeLengthM(lengthM)
  if (!vLen.ok) return vLen
  const built = buildCanonicalFromProfile({
    ringCanvas: contour.ring,
    analytic: contour.analytic,
    viewId: vid,
    lengthM: vLen.lengthM,
    faceDepthWorld: faceDepthWorld == null ? 0 : Number(faceDepthWorld),
  })
  if (!built.ok) return built

  const solid = {
    type: 'solid3d',
    id: id || uid(),
    color: color || undefined,
    extrudeAxis: 'z',
    viewPlane: vid,
    sourceEntityId: obj.id || null,
    extrudeParams: {
      viewId: vid,
      lengthM: vLen.lengthM,
      faceDepthWorld: faceDepthWorld == null ? 0 : Number(faceDepthWorld),
    },
    cells: built.cells,
    profileDraw: built.profileDraw || null,
  }
  // Volumen exacto: área del perfil × longitud (no la suma de losas de teselación).
  const profileArea = profileAreaM2(contour.ring, contour.analytic)
  lockSolidVolume(solid, profileArea * vLen.lengthM)
  // Metadatos de forma para memoria (fórmulas naturales), también tras teselar.
  if (contour.analytic?.type === 'ellipse') {
    const rx = Math.abs(contour.analytic.rxM)
    const ry = Math.abs(contour.analytic.ryM)
    const circ = Math.abs(rx - ry) < 1e-9
    solid.formMeta = {
      kind: circ ? 'cylinder' : 'elliptic_prism',
      rxM: rx,
      ryM: ry,
      lengthM: vLen.lengthM,
      diameterM: circ ? rx * 2 : null,
    }
  } else if (contour.analytic?.type === 'rect') {
    solid.formMeta = {
      kind: 'rect_prism',
      wM: Math.abs(contour.analytic.wM),
      hM: Math.abs(contour.analytic.hM),
      lengthM: vLen.lengthM,
    }
  }
  return { ok: true, solid }
}

function profileAreaM2(ring, analytic) {
  if (analytic?.type === 'rect') {
    return Math.abs(analytic.wM) * Math.abs(analytic.hM)
  }
  if (analytic?.type === 'ellipse') {
    return Math.PI * Math.abs(analytic.rxM) * Math.abs(analytic.ryM)
  }
  if (analytic?.type === 'triangle') {
    return 0.5 * Math.abs(analytic.baseM) * Math.abs(analytic.heightM)
  }
  return Math.max(0, polygonAreaM2(ring || []))
}

/**
 * Contorno en vista de perfil (coords de lienzo) → celdas canónicas XY + cotas.
 * Rectángulo alineado → una celda. Círculo/elipse/polígono → losas Z.
 */
function buildCanonicalFromProfile({
  ringCanvas,
  analytic,
  viewId,
  lengthM,
  faceDepthWorld = 0,
}) {
  const meta = viewProfileMeta(viewId)
  const lengthPx = metersToWorld(lengthM)
  const d0 = Number(faceDepthWorld) || 0
  const d1 = d0 + meta.depthSign * lengthPx
  const depthMin = Math.min(d0, d1)
  const depthMax = Math.max(d0, d1)

  const profile = (ringCanvas || []).map((p) => {
    const along = meta.alongSign * (Number(p.x) || 0)
    const cota = worldZToCota(Number(p.y) || 0, 0)
    return { along, cota }
  })
  if (profile.length < 3) {
    return { ok: false, error: 'Contorno de perfil inválido.' }
  }

  const alongs = profile.map((p) => p.along)
  const cotas = profile.map((p) => p.cota)
  const alongMin = Math.min(...alongs)
  const alongMax = Math.max(...alongs)
  const z0 = Math.min(...cotas)
  const z1 = Math.max(...cotas)
  if (!(z1 > z0) || !(alongMax > alongMin)) {
    return { ok: false, error: 'El contorno debe tener área en la vista.' }
  }

  const xyRect = (a0, a1, dep0, dep1) => {
    // alongAxis × depthAxis → ring XY
    if (meta.alongAxis === 'x' && meta.depthAxis === 'y') {
      return [
        { x: a0, y: dep0 },
        { x: a1, y: dep0 },
        { x: a1, y: dep1 },
        { x: a0, y: dep1 },
      ]
    }
    // along = y, depth = x
    return [
      { x: dep0, y: a0 },
      { x: dep1, y: a0 },
      { x: dep1, y: a1 },
      { x: dep0, y: a1 },
    ]
  }

  // Rectángulo alineado a los ejes de la vista → un prisma vertical exacto.
  const isRect = analytic?.type === 'rect' || profileLooksAxisAlignedRect(profile)
  if (isRect) {
    const wAlongM = worldToMeters(alongMax - alongMin)
    const hCotaM = z1 - z0
    const cells = [{
      ring: xyRect(alongMin, alongMax, depthMin, depthMax),
      holes: [],
      z0,
      z1,
      analytic: {
        type: 'rect',
        wM: meta.depthAxis === 'x' ? lengthM : wAlongM,
        hM: meta.depthAxis === 'x' ? wAlongM : lengthM,
      },
    }]
    // analytic del footprint XY: long = eje X del ring, anch = eje Y
    if (meta.depthAxis === 'x') {
      cells[0].analytic = { type: 'rect', wM: lengthM, hM: wAlongM }
    } else {
      cells[0].analytic = { type: 'rect', wM: wAlongM, hM: lengthM }
    }
    void hCotaM
    return { ok: true, cells }
  }

  // Círculo / elipse / polígono: losas Z (compatible con booleanos).
  // El dibujo liso usa profileDraw; las losas no definen el contorno visible.
  const cells = tessellateProfileAlongZ(profile, meta, depthMin, depthMax, analytic)
  if (!cells.length) return { ok: false, error: 'No se pudo extruir el perfil.' }
  const profileDraw = analytic?.type === 'ellipse'
    ? buildEllipseProfileDraw({
      analytic,
      alongMin,
      alongMax,
      zMin: z0,
      zMax: z1,
      depthMin,
      depthMax,
      meta,
      viewId,
    })
    : null
  return { ok: true, cells, profileDraw }
}

function profileLooksAxisAlignedRect(profile) {
  if (!profile || profile.length < 4) return false
  const eps = metersToWorld(1e-4)
  const alongs = [...new Set(profile.map((p) => Math.round(p.along / eps) * eps))]
  const cotas = [...new Set(profile.map((p) => Math.round(p.cota * 1e6) / 1e6))]
  return alongs.length === 2 && cotas.length === 2
}

/**
 * Tesela un perfil (along, cota) extruido en profundidad como losas Z.
 * Para círculo/elipse usa cuerdas analíticas; para polígono, barrido por bands.
 */
function tessellateProfileAlongZ(profile, meta, depthMin, depthMax, analytic) {
  const zMin = Math.min(...profile.map((p) => p.cota))
  const zMax = Math.max(...profile.map((p) => p.cota))
  const alongMin = Math.min(...profile.map((p) => p.along))
  const alongMax = Math.max(...profile.map((p) => p.along))
  // Bandas densas para booleanos/huecos; el contorno visible usa profileDraw.
  const nBands = analytic?.type === 'ellipse' ? CIRCLE_SEGMENTS : CIRCLE_SEGMENTS
  const cells = []
  const xyRect = (a0, a1) => {
    if (meta.alongAxis === 'x' && meta.depthAxis === 'y') {
      return [
        { x: a0, y: depthMin },
        { x: a1, y: depthMin },
        { x: a1, y: depthMax },
        { x: a0, y: depthMax },
      ]
    }
    return [
      { x: depthMin, y: a0 },
      { x: depthMax, y: a0 },
      { x: depthMax, y: a1 },
      { x: depthMin, y: a1 },
    ]
  }

  if (analytic?.type === 'ellipse') {
    const cx = (alongMin + alongMax) / 2
    const cz = (zMin + zMax) / 2
    const rx = Math.abs(alongMax - alongMin) / 2
    const rz = Math.abs(zMax - zMin) / 2
    if (!(rx > 0) || !(rz > 0)) return []
    for (let i = 0; i < nBands; i += 1) {
      const t0 = -1 + (2 * i) / nBands
      const t1 = -1 + (2 * (i + 1)) / nBands
      const zA = cz + t0 * rz
      const zB = cz + t1 * rz
      const mid = (t0 + t1) / 2
      // Semiancho en along a la cota media de la banda
      const half = rx * Math.sqrt(Math.max(0, 1 - mid * mid))
      if (half < metersToWorld(1e-5)) continue
      cells.push({
        ring: xyRect(cx - half, cx + half),
        holes: [],
        z0: Math.min(zA, zB),
        z1: Math.max(zA, zB),
        analytic: null,
      })
    }
    return cells
  }

  // Polígono genérico: bandas uniformes + intersección 1D del perfil con cada cota.
  for (let i = 0; i < nBands; i += 1) {
    const zA = zMin + ((zMax - zMin) * i) / nBands
    const zB = zMin + ((zMax - zMin) * (i + 1)) / nBands
    const zMid = (zA + zB) / 2
    const xs = horizontalSpanAtCota(profile, zMid)
    if (!xs || !(xs.max > xs.min)) continue
    cells.push({
      ring: xyRect(xs.min, xs.max),
      holes: [],
      z0: zA,
      z1: zB,
      analytic: null,
    })
  }
  return cells
}

function horizontalSpanAtCota(profile, cota) {
  const pts = profile || []
  const hits = []
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    const dz = b.cota - a.cota
    if (Math.abs(dz) < 1e-12) continue
    const t = (cota - a.cota) / dz
    if (t < -1e-9 || t > 1 + 1e-9) continue
    hits.push(a.along + t * (b.along - a.along))
  }
  if (hits.length < 2) return null
  hits.sort((u, v) => u - v)
  return { min: hits[0], max: hits[hits.length - 1] }
}

/**
 * Reconstruye un sólido ligado a una entidad 2D (p. ej. tras mover / redimensionar).
 * Conserva id y parámetros de extrusión; actualiza geometría y volumen de inmediato.
 * Contorno + sólido = una sola entidad: el ring del sólido siempre refleja la entidad fuente.
 */
export function refreshSolidFromSourceEntity(solid, entity) {
  if (!solid || solid.type !== 'solid3d' || !entity) {
    return { ok: false, error: 'Sólido o entidad no válidos.' }
  }
  const params = solid.extrudeParams || {}
  const r = extrudeClosedEntity(entity, {
    viewId: params.viewId || solid.viewPlane || 'top',
    cotaSuperior: params.cotaSuperior,
    cotaInferior: params.cotaInferior,
    lengthM: params.lengthM,
    color: solid.color,
    id: solid.id,
    faceDepthWorld: params.faceDepthWorld,
  })
  if (!r.ok) return r
  r.solid.sourceEntityId = entity.id
  r.solid.extrudeParams = { ...params }
  // extrudeClosedEntity ya bloquea el volumen exacto (cotas o área×profundidad).
  return r
}

/**
 * Edita cotas o longitud de un sólido ya extruido (mismo id, volumen nuevo).
 * Si fue Sustraer/Cortar, re-extruye la base y vuelve a aplicar los operandos
 * guardados en booleanMeta.replay.
 */
export function updateExtrudedSolid(solid, entity, values = {}) {
  if (!solid || solid.type !== 'solid3d') {
    return { ok: false, error: 'Sólido no válido.' }
  }
  const replay = solid.booleanMeta?.replay
  const isBooleanEdit = !!(solid.booleanMeta && replay?.baseSolid)
  if (solid.booleanMeta && !isBooleanEdit) {
    return { ok: false, error: 'No se edita la extrusión de un resultado de Unir/Sustraer/Cortar.' }
  }
  const baseForExtrude = isBooleanEdit ? replay.baseSolid : solid
  const params = { ...(baseForExtrude.extrudeParams || solid.extrudeParams || {}) }
  const viewId = params.viewId || baseForExtrude.viewPlane || solid.viewPlane || 'top'
  const mode = (params.lengthM != null && Number(params.lengthM) > 0)
    ? 'length'
    : extrudeModeForView(viewId)
  let cotaSuperior = params.cotaSuperior
  let cotaInferior = params.cotaInferior
  let lengthM = params.lengthM
  if (mode === 'cotas') {
    const v = validateCotas(
      values.cotaSuperior ?? cotaSuperior,
      values.cotaInferior ?? cotaInferior,
    )
    if (!v.ok) return v
    cotaSuperior = v.z1
    cotaInferior = v.z0
    lengthM = undefined
  } else {
    const v = validateExtrudeLengthM(values.lengthM ?? lengthM)
    if (!v.ok) return v
    lengthM = v.lengthM
    cotaSuperior = undefined
    cotaInferior = undefined
  }

  // Preferir entidad viva; si se consumió tras Sustraer, reconstruir desde celdas base.
  let ent = entity
  if (!ent && isBooleanEdit) {
    const cell0 = (replay.baseSolid.cells || [])[0]
    if (cell0?.ring?.length >= 3) {
      ent = {
        id: replay.baseSolid.sourceEntityId || `replay-${solid.id}`,
        type: 'polilinea',
        closed: true,
        points: cell0.ring.map((p) => ({ x: p.x, y: p.y })),
      }
    }
  }
  if (!ent) {
    return { ok: false, error: 'No hay contorno fuente para reeditar la extrusión.' }
  }

  const r = extrudeClosedEntity(ent, {
    viewId,
    cotaSuperior,
    cotaInferior,
    lengthM,
    color: solid.color,
    id: isBooleanEdit ? undefined : solid.id,
    faceDepthWorld: params.faceDepthWorld ?? values.faceDepthWorld ?? 0,
  })
  if (!r.ok) return r
  r.solid.sourceEntityId = ent.id
  r.solid.nombre = solid.nombre || solid.name
  r.solid.name = solid.name || solid.nombre
  r.solid.extrudeParams = {
    ...(r.solid.extrudeParams || {}),
    viewId,
    faceDepthWorld: params.faceDepthWorld ?? values.faceDepthWorld ?? 0,
    ...(mode === 'cotas'
      ? { cotaSuperior, cotaInferior }
      : { lengthM }),
  }

  if (!isBooleanEdit) {
    r.solid.id = solid.id
    return r
  }

  // Reaplicar Sustraer sobre la base re-extruida (conserva huecos/recorte).
  const cutters = (replay.cutters || []).map((c) => cloneSolidForBoolean(c))
  // Ajustar Z de cortadores a la nueva extrusión cuando el corte era por cotas.
  if (mode === 'cotas' && Number.isFinite(cotaSuperior) && Number.isFinite(cotaInferior)) {
    const z0 = Math.min(cotaSuperior, cotaInferior)
    const z1 = Math.max(cotaSuperior, cotaInferior)
    for (const c of cutters) {
      for (const cell of c.cells || []) {
        // Conservar huecos que no cubren todo el espesor (pases); expandir si coincidían con la base.
        const cz0 = Math.min(Number(cell.z0) || 0, Number(cell.z1) || 0)
        const cz1 = Math.max(Number(cell.z0) || 0, Number(cell.z1) || 0)
        const oldParams = replay.baseSolid.extrudeParams || {}
        const oldZ0 = Math.min(Number(oldParams.cotaInferior) || cz0, Number(oldParams.cotaSuperior) || cz1)
        const oldZ1 = Math.max(Number(oldParams.cotaInferior) || cz0, Number(oldParams.cotaSuperior) || cz1)
        const coversOld = Math.abs(cz0 - oldZ0) < 1e-6 && Math.abs(cz1 - oldZ1) < 1e-6
        if (coversOld) {
          cell.z0 = z0
          cell.z1 = z1
        }
      }
    }
  }
  const sub = subtractSolids(r.solid, cutters)
  if (!sub.ok) return sub
  sub.solid.id = solid.id
  sub.solid.color = solid.color
  sub.solid.nombre = solid.nombre || solid.name
  return sub
}

/** ¿El sólido admite reedición de extrusión (cotas o longitud)? */
export function solidCanEditExtrusion(solid) {
  if (!solid || solid.type !== 'solid3d') return false
  if (solid.booleanMeta && !solid.booleanMeta.replay?.baseSolid) return false
  const p = solid.extrudeParams || solid.booleanMeta?.replay?.baseSolid?.extrudeParams
  if (!p) return false
  if (p.lengthM != null && Number(p.lengthM) > 0) return true
  if (p.cotaSuperior != null && p.cotaInferior != null) return true
  return false
}

/** Ids de entidades 2D que ya son base de un sólido (no deben dibujarse aparte en 3D). */
export function linkedSourceEntityIds(solids) {
  const ids = new Set()
  for (const s of solids || []) {
    if (s?.sourceEntityId) ids.add(s.sourceEntityId)
    for (const eid of s?.sourceEntityIds || []) {
      if (eid) ids.add(eid)
    }
  }
  return ids
}

/** Sólido ligado a una entidad 2D (si existe). */
export function solidForSourceEntity(solids, entityId) {
  if (!entityId) return null
  return (solids || []).find((s) => s?.sourceEntityId === entityId) || null
}

/** Traslada un sólido en planta (XY). No altera cotas (z0/z1) ni el volumen bloqueado. */
export function translateSolidXy(solid, dx, dy) {
  return translateSolid3d(solid, { dx, dy, dzCota: 0 })
}

/**
 * Traslada un sólido en world 3D (XY + cotas). Conserva volumen bloqueado y dimensiones.
 * `dzCota` se suma a z0/z1 de cada celda.
 */
export function translateSolid3d(solid, { dx = 0, dy = 0, dzCota = 0 } = {}) {
  if (!solid || solid.type !== 'solid3d') return solid
  const ddx = Number(dx) || 0
  const ddy = Number(dy) || 0
  const ddz = Number(dzCota) || 0
  if (!ddx && !ddy && !ddz) return solid
  const shiftLoftSeg = (seg) => (seg ? {
    ...seg,
    z0: (Number(seg.z0) || 0) + ddz,
    z1: (Number(seg.z1) || 0) + ddz,
    ringBase: (seg.ringBase || []).map((p) => ({ x: p.x + ddx, y: p.y + ddy })),
    ringTop: (seg.ringTop || []).map((p) => ({ x: p.x + ddx, y: p.y + ddy })),
  } : seg)
  const loftDraw = solid.loftDraw ? shiftLoftSeg(solid.loftDraw) : solid.loftDraw
  const cutDraw = solid.cutDraw?.segments?.length
    ? { ...solid.cutDraw, segments: solid.cutDraw.segments.map(shiftLoftSeg) }
    : solid.cutDraw
  const profileDraw = solid.profileDraw
    ? translateProfileDraw(solid.profileDraw, { dx: ddx, dy: ddy, dzCota: ddz })
    : solid.profileDraw
  const curveHoles = Array.isArray(solid.curveHoles)
    ? solid.curveHoles.map((h) => translateProfileDraw(h, { dx: ddx, dy: ddy, dzCota: ddz }))
    : solid.curveHoles
  return {
    ...solid,
    volumeM3: solid.volumeM3,
    volumeLocked: !!solid.volumeLocked,
    loftDraw,
    cutDraw,
    profileDraw,
    curveHoles,
    cells: (solid.cells || []).map((cell) => ({
      ...cell,
      z0: (Number(cell.z0) || 0) + ddz,
      z1: (Number(cell.z1) || 0) + ddz,
      ring: (cell.ring || []).map((p) => ({ x: p.x + ddx, y: p.y + ddy })),
      holes: (cell.holes || []).map((hole) => hole.map((p) => ({ x: p.x + ddx, y: p.y + ddy }))),
    })),
  }
}

/**
 * Traslada un sólido según un arrastre en el plano de la vista actual.
 * En caras frontales/laterales mueve along + cota; en superior/iso, en planta.
 */
export function translateSolidInView(solid, dxCanvas, dyCanvas, viewId) {
  const delta = canvasDeltaToWorldMove(dxCanvas, dyCanvas, viewId)
  return translateSolid3d(solid, delta)
}

/**
 * Sincroniza todos los sólidos ligados a entidades 2D.
 * @returns {{ solids: object[], changed: boolean }}
 */
export function syncSolidsWithEntities(solids, entities) {
  const objs = entities || []
  let changed = false
  const next = (solids || []).map((solid) => {
    if (!solid?.sourceEntityId || !solid.extrudeParams) return solid
    const ent = objs.find((o) => o.id === solid.sourceEntityId)
    if (!ent) return solid
    const r = refreshSolidFromSourceEntity(solid, ent)
    if (!r.ok) return solid
    changed = true
    return r.solid
  })
  return { solids: next, changed }
}

/** Elimina sólidos cuya entidad fuente está en entityIds. */
export function dropSolidsForEntities(solids, entityIds) {
  const drop = entityIds instanceof Set ? entityIds : new Set(entityIds || [])
  if (!drop.size) return solids || []
  return (solids || []).filter((s) => !s?.sourceEntityId || !drop.has(s.sourceEntityId))
}

/** Ids de entidades fuente de una lista de sólidos. */
export function sourceEntityIdsOfSolids(solids) {
  return (solids || []).map((s) => s?.sourceEntityId).filter(Boolean)
}

/** Recalcula volumeM3 en una copia del sólido. */
export function withUpdatedVolume(solid) {
  if (!solid || solid.type !== 'solid3d') return solid
  return { ...solid, volumeM3: solidVolumeM3(solid) }
}

/**
 * Profundidad (world px) de la cara del sólido que mira al usuario en la vista.
 * Usado para apoyar el dibujo / extrusión sobre esa cara.
 */
export function solidFaceDepthWorld(solid, viewId) {
  const id = normalizeViewId(viewId)
  if (!solid?.cells?.length) return 0
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const cell of solid.cells) {
    for (const p of cell.ring || []) {
      minX = Math.min(minX, p.x)
      maxX = Math.max(maxX, p.x)
      minY = Math.min(minY, p.y)
      maxY = Math.max(maxY, p.y)
    }
  }
  if (!Number.isFinite(minX)) return 0
  switch (id) {
    case 'front': return minY // cara hacia −Y
    case 'back': return maxY
    case 'left':
    case 'side': return minX // cara hacia −X
    case 'right': return maxX
    case 'top':
    case 'bottom':
    default: return 0
  }
}

/** Espesor del sólido a lo largo del eje de profundidad de la vista (m). */
export function solidThicknessAlongViewM(solid, viewId) {
  const id = normalizeViewId(viewId)
  if (!solid?.cells?.length) return 0
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const cell of solid.cells) {
    for (const p of cell.ring || []) {
      minX = Math.min(minX, p.x)
      maxX = Math.max(maxX, p.x)
      minY = Math.min(minY, p.y)
      maxY = Math.max(maxY, p.y)
    }
  }
  if (!Number.isFinite(minX)) return 0
  const meta = viewProfileMeta(id)
  if (meta.depthAxis === 'x') return worldToMeters(maxX - minX)
  if (meta.depthAxis === 'y') return worldToMeters(maxY - minY)
  return 0
}

/**
 * Empaqueta un punto world 3D como OSNAP de lienzo (con profundidad de cara).
 */
function osnapFromWorld(pt3d, viewId, cotaRefM, kind, solidId = null, orbit = null) {
  const canvas = projectWorld3dToCanvas(pt3d, viewId, cotaRefM, orbit)
  return {
    x: canvas.x,
    y: canvas.y,
    kind,
    solidId,
    world: { x: pt3d.x, y: pt3d.y, zCota: pt3d.zCota },
    faceDepthWorld: depthAxisValueFromWorld(pt3d, viewId),
  }
}

/**
 * Puntos de referencia de la cara visible (esquinas, medios de arista, centro)
 * en coordenadas de lienzo de la vista. Incluye `world` y `faceDepthWorld`.
 * @returns {Array<{ x: number, y: number, kind: string, world?: object, faceDepthWorld?: number }>}
 */
/** AABB world del sólido (XY px + cotas m). */
function solidAabbWorld(solid) {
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
  return { minX, maxX, minY, maxY, minZ, maxZ }
}

/**
 * Centros + esquinas + medios de las 6 caras AABB (siempre, no solo la vista actual).
 * Garantiza enganche al centro de cada cara también en resultados de booleanos.
 */
export function solidAllFacesSnapPoints(solid, viewId, cotaRefM = 0, orbit = null) {
  const id = normalizeViewId(viewId)
  const bb = solidAabbWorld(solid)
  if (!bb) return []
  const { minX, maxX, minY, maxY, minZ, maxZ } = bb
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const cz = (minZ + maxZ) / 2
  const faces = [
    { // front
      corners: [
        { x: minX, y: minY, zCota: minZ },
        { x: maxX, y: minY, zCota: minZ },
        { x: maxX, y: minY, zCota: maxZ },
        { x: minX, y: minY, zCota: maxZ },
      ],
      center: { x: cx, y: minY, zCota: cz },
    },
    { // back
      corners: [
        { x: minX, y: maxY, zCota: minZ },
        { x: maxX, y: maxY, zCota: minZ },
        { x: maxX, y: maxY, zCota: maxZ },
        { x: minX, y: maxY, zCota: maxZ },
      ],
      center: { x: cx, y: maxY, zCota: cz },
    },
    { // left
      corners: [
        { x: minX, y: minY, zCota: minZ },
        { x: minX, y: maxY, zCota: minZ },
        { x: minX, y: maxY, zCota: maxZ },
        { x: minX, y: minY, zCota: maxZ },
      ],
      center: { x: minX, y: cy, zCota: cz },
    },
    { // right
      corners: [
        { x: maxX, y: minY, zCota: minZ },
        { x: maxX, y: maxY, zCota: minZ },
        { x: maxX, y: maxY, zCota: maxZ },
        { x: maxX, y: minY, zCota: maxZ },
      ],
      center: { x: maxX, y: cy, zCota: cz },
    },
    { // top
      corners: [
        { x: minX, y: minY, zCota: maxZ },
        { x: maxX, y: minY, zCota: maxZ },
        { x: maxX, y: maxY, zCota: maxZ },
        { x: minX, y: maxY, zCota: maxZ },
      ],
      center: { x: cx, y: cy, zCota: maxZ },
    },
    { // bottom
      corners: [
        { x: minX, y: minY, zCota: minZ },
        { x: maxX, y: minY, zCota: minZ },
        { x: maxX, y: maxY, zCota: minZ },
        { x: minX, y: maxY, zCota: minZ },
      ],
      center: { x: cx, y: cy, zCota: minZ },
    },
  ]
  const out = []
  for (const face of faces) {
    for (const p of face.corners) {
      out.push(osnapFromWorld(p, id, cotaRefM, 'corner', solid.id, orbit))
    }
    for (let i = 0; i < face.corners.length; i += 1) {
      const a = face.corners[i]
      const b = face.corners[(i + 1) % face.corners.length]
      out.push(osnapFromWorld({
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
        zCota: (a.zCota + b.zCota) / 2,
      }, id, cotaRefM, 'mid', solid.id, orbit))
    }
    out.push(osnapFromWorld(face.center, id, cotaRefM, 'center', solid.id, orbit))
  }
  return out
}

export function solidFaceSnapPoints(solid, viewId, cotaRefM = 0, orbit = null) {
  const id = normalizeViewId(viewId)
  if (!solid?.cells?.length) return []
  const bb = solidAabbWorld(solid)
  if (!bb) return []
  const { minX, maxX, minY, maxY, minZ, maxZ } = bb

  const depth = solidFaceDepthWorld(solid, id)
  let corners3d = []
  switch (id) {
    case 'front':
    case 'back':
      corners3d = [
        { x: minX, y: depth, zCota: minZ },
        { x: maxX, y: depth, zCota: minZ },
        { x: maxX, y: depth, zCota: maxZ },
        { x: minX, y: depth, zCota: maxZ },
      ]
      break
    case 'left':
    case 'side':
    case 'right':
      corners3d = [
        { x: depth, y: minY, zCota: minZ },
        { x: depth, y: maxY, zCota: minZ },
        { x: depth, y: maxY, zCota: maxZ },
        { x: depth, y: minY, zCota: maxZ },
      ]
      break
    case 'bottom':
      corners3d = [
        { x: minX, y: minY, zCota: minZ },
        { x: maxX, y: minY, zCota: minZ },
        { x: maxX, y: maxY, zCota: minZ },
        { x: minX, y: maxY, zCota: minZ },
      ]
      break
    case 'top':
    default:
      corners3d = [
        { x: minX, y: minY, zCota: maxZ },
        { x: maxX, y: minY, zCota: maxZ },
        { x: maxX, y: maxY, zCota: maxZ },
        { x: minX, y: maxY, zCota: maxZ },
      ]
      break
  }

  const corners = corners3d.map((p) => osnapFromWorld(p, id, cotaRefM, 'corner', solid.id, orbit))
  const mids = []
  for (let i = 0; i < corners3d.length; i += 1) {
    const a = corners3d[i]
    const b = corners3d[(i + 1) % corners3d.length]
    const mid = {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      zCota: (a.zCota + b.zCota) / 2,
    }
    mids.push(osnapFromWorld(mid, id, cotaRefM, 'mid', solid.id, orbit))
  }
  const center3d = {
    x: corners3d.reduce((s, p) => s + p.x, 0) / corners3d.length,
    y: corners3d.reduce((s, p) => s + p.y, 0) / corners3d.length,
    zCota: corners3d.reduce((s, p) => s + p.zCota, 0) / corners3d.length,
  }
  return [...corners, ...mids, osnapFromWorld(center3d, id, cotaRefM, 'center', solid.id, orbit)]
}

/** ¿El anillo es casi circular? (centro de cilindro/círculo tras booleanos sin analytic). */
function ringCircleCenter(ring) {
  if (!ring || ring.length < 8) return null
  let sx = 0
  let sy = 0
  const n = ring.length
  for (const p of ring) {
    sx += p.x
    sy += p.y
  }
  const cx = sx / n
  const cy = sy / n
  let rMin = Infinity
  let rMax = 0
  for (const p of ring) {
    const r = Math.hypot(p.x - cx, p.y - cy)
    rMin = Math.min(rMin, r)
    rMax = Math.max(rMax, r)
  }
  if (!(rMax > 1e-6)) return null
  if ((rMax - rMin) / rMax > 0.12) return null
  return { x: cx, y: cy, r: (rMin + rMax) / 2 }
}

/**
 * OSNAP 3D completo: 6 caras + vértices reales + centros de círculo/cilindro.
 * Incluye sólidos resultantes de Unir/Sustraer/Cortar.
 * `orbit` alinea la proyección con la cámara (iso / giro libre).
 */
export function solidOsnapPoints(solid, viewId, cotaRefM = 0, orbit = null) {
  const id = normalizeViewId(viewId)
  if (!solid?.cells?.length) return []
  const out = [
    ...solidAllFacesSnapPoints(solid, id, cotaRefM, orbit),
  ]
  const seen = new Set(out.map((s) => `${s.kind}:${s.x.toFixed(1)},${s.y.toFixed(1)}`))
  const push = (pt3d, kind) => {
    const sp = osnapFromWorld(pt3d, id, cotaRefM, kind, solid.id, orbit)
    const key = `${kind}:${sp.x.toFixed(1)},${sp.y.toFixed(1)}`
    if (seen.has(key)) return
    seen.add(key)
    out.push(sp)
  }

  for (const cell of solid.cells) {
    const z0 = Math.min(Number(cell.z0) || 0, Number(cell.z1) || 0)
    const z1 = Math.max(Number(cell.z0) || 0, Number(cell.z1) || 0)
    const rings = [cell.ring || [], ...(cell.holes || [])]
    for (const ring of rings) {
      const n = ring.length
      for (let i = 0; i < n; i += 1) {
        const a = ring[i]
        const b = ring[(i + 1) % n]
        if (!a) continue
        push({ x: a.x, y: a.y, zCota: z0 }, 'end')
        push({ x: a.x, y: a.y, zCota: z1 }, 'end')
        if (b) {
          push({
            x: (a.x + b.x) / 2,
            y: (a.y + b.y) / 2,
            zCota: z0,
          }, 'mid')
          push({
            x: (a.x + b.x) / 2,
            y: (a.y + b.y) / 2,
            zCota: z1,
          }, 'mid')
          push({ x: a.x, y: a.y, zCota: (z0 + z1) / 2 }, 'mid')
        }
      }
      const circ = ringCircleCenter(ring)
      if (circ) {
        push({ x: circ.x, y: circ.y, zCota: (z0 + z1) / 2 }, 'center')
        push({ x: circ.x, y: circ.y, zCota: z0 }, 'center')
        push({ x: circ.x, y: circ.y, zCota: z1 }, 'center')
      }
    }
    // Centro de círculo / elipse analítica (huella en planta).
    if (cell.analytic?.type === 'ellipse' || cell.analytic?.type === 'rect') {
      let sx = 0
      let sy = 0
      const ring = cell.ring || []
      if (ring.length) {
        for (const p of ring) {
          sx += p.x
          sy += p.y
        }
        const cx = sx / ring.length
        const cy = sy / ring.length
        push({ x: cx, y: cy, zCota: (z0 + z1) / 2 }, 'center')
        if (cell.analytic?.type === 'ellipse') {
          push({ x: cx, y: cy, zCota: z0 }, 'center')
          push({ x: cx, y: cy, zCota: z1 }, 'center')
        }
      }
    }
  }
  return out
}

/** Todos los OSNAP 3D de una lista de sólidos (opcionalmente excluye uno). */
export function collectSolidsOsnap(solids, viewId, cotaRefM = 0, excludeSolidId = null, orbit = null) {
  const list = []
  for (const s of solids || []) {
    if (!s || s.id === excludeSolidId) continue
    list.push(...solidOsnapPoints(s, viewId, cotaRefM, orbit))
  }
  return list
}

/**
 * Profundidad de cara para extruir un contorno:
 * 1) sólido bajo el centro del contorno
 * 2) `entity.viewDepthWorld` si se dibujó con OSNAP/apoyo
 * 3) OSNAP 3D más cercano a los puntos del contorno
 * 4) 0 (plano de referencia de la vista)
 */
export function inferFaceDepthForExtrude(entity, solids, viewId, cotaRefM = 0) {
  const id = normalizeViewId(viewId)
  if (entity && Number.isFinite(Number(entity.viewDepthWorld))) {
    // Preferir hit de cara si el centro cae sobre un sólido (más fiable).
  }
  const pts = []
  if (Number.isFinite(entity?.x1) && Number.isFinite(entity?.y1)) {
    pts.push({ x: entity.x1, y: entity.y1 })
    if (Number.isFinite(entity.x2) && Number.isFinite(entity.y2)) {
      pts.push({ x: entity.x2, y: entity.y2 })
      pts.push({ x: (entity.x1 + entity.x2) / 2, y: (entity.y1 + entity.y2) / 2 })
    }
  }
  for (const p of entity?.points || []) {
    if (Number.isFinite(p?.x) && Number.isFinite(p?.y)) pts.push({ x: p.x, y: p.y })
  }
  const center = pts.length
    ? {
      x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
      y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
    }
    : null
  if (center) {
    const support = hitSolidFaceAtView(solids, center, id, cotaRefM)
    if (support) {
      return {
        faceDepthWorld: solidFaceDepthWorld(support, id),
        support,
        source: 'face',
      }
    }
  }
  if (Number.isFinite(Number(entity?.viewDepthWorld))) {
    return {
      faceDepthWorld: Number(entity.viewDepthWorld),
      support: null,
      source: 'entity',
    }
  }
  const thr = metersToWorld(0.35)
  let best = null
  let bestDist = thr
  const osnaps = collectSolidsOsnap(solids, id, cotaRefM)
  for (const pt of pts) {
    for (const sp of osnaps) {
      const d = Math.hypot(pt.x - sp.x, pt.y - sp.y)
      if (d < bestDist) {
        bestDist = d
        best = sp
      }
    }
  }
  if (best && Number.isFinite(best.faceDepthWorld)) {
    return {
      faceDepthWorld: best.faceDepthWorld,
      support: (solids || []).find((s) => s.id === best.solidId) || null,
      source: 'osnap',
    }
  }
  return { faceDepthWorld: 0, support: null, source: 'plane' }
}

/**
 * Al mover un sólido: engancha un vértice/OSNAP propio al OSNAP de otros.
 * `grabCanvas` = punto de agarre en lienzo (origen del drag).
 * Devuelve dx/dy de lienzo ya corregidos (listos para translateSolidInView).
 */
export function snapSolidMoveDelta({
  originSolid,
  solids,
  viewId,
  grabCanvas,
  cursorCanvas,
  threshold = 14,
  cotaRefM = 0,
  orbit = null,
} = {}) {
  const id = normalizeViewId(viewId)
  if (!originSolid || !grabCanvas || !cursorCanvas) {
    return {
      dx: (cursorCanvas?.x || 0) - (grabCanvas?.x || 0),
      dy: (cursorCanvas?.y || 0) - (grabCanvas?.y || 0),
      snap: null,
    }
  }
  const rawDx = cursorCanvas.x - grabCanvas.x
  const rawDy = cursorCanvas.y - grabCanvas.y
  const movedPreview = translateSolidInView(originSolid, rawDx, rawDy, id)
  const selfSnaps = solidOsnapPoints(movedPreview, id, cotaRefM, orbit)
  const others = collectSolidsOsnap(solids, id, cotaRefM, originSolid.id, orbit)
  let best = null
  let bestDist = threshold
  for (const a of selfSnaps) {
    for (const b of others) {
      const d = Math.hypot(a.x - b.x, a.y - b.y)
      if (d < bestDist) {
        bestDist = d
        best = { self: a, target: b, dist: d }
      }
    }
  }
  if (!best) {
    return { dx: rawDx, dy: rawDy, snap: null }
  }
  // Ajuste: desplazar el preview para que self coincida con target.
  const adjDx = rawDx + (best.target.x - best.self.x)
  const adjDy = rawDy + (best.target.y - best.self.y)
  return {
    dx: adjDx,
    dy: adjDy,
    snap: {
      x: best.target.x,
      y: best.target.y,
      kind: best.target.kind || 'end',
      faceDepthWorld: best.target.faceDepthWorld,
      solidId: best.target.solidId,
    },
  }
}

/**
 * Sólido bajo un punto de lienzo en la vista actual (cara visible).
 * Prefiere el de menor área de cara (elementos apoyados sobre muros).
 */
export function hitSolidFaceAtView(solids, canvasPt, viewId, cotaRefM = 0) {
  const list = solids || []
  let best = null
  let bestArea = Infinity
  for (const solid of list) {
    const snaps = solidFaceSnapPoints(solid, viewId, cotaRefM)
    if (snaps.length < 4) continue
    const xs = snaps.filter((s) => s.kind === 'corner').map((s) => s.x)
    const ys = snaps.filter((s) => s.kind === 'corner').map((s) => s.y)
    const minX = Math.min(...xs)
    const maxX = Math.max(...xs)
    const minY = Math.min(...ys)
    const maxY = Math.max(...ys)
    if (
      canvasPt.x < minX - 1
      || canvasPt.x > maxX + 1
      || canvasPt.y < minY - 1
      || canvasPt.y > maxY + 1
    ) continue
    const area = Math.abs((maxX - minX) * (maxY - minY))
    if (area < bestArea) {
      bestArea = area
      best = solid
    }
  }
  return best
}

function polygonsFromCell(cell) {
  const outer = ringToClipping(cell.ring)
  if (!outer) return null
  const poly = [outer]
  for (const hole of cell.holes || []) {
    const h = ringToClipping(hole)
    if (h) poly.push(h)
  }
  return poly
}

function cellsFromClippingPolys(polys, z0, z1) {
  const cells = []
  // polygon-clipping devuelve MultiPolygon: [ Polygon, ... ] ; Polygon = [ Ring, ... ]
  const list = Array.isArray(polys) ? polys : []
  for (const poly of list) {
    if (!Array.isArray(poly) || !poly.length) continue
    // Si accidentalmente llega un Ring suelto ([ [x,y], ... ]), normalizar.
    const rings = Array.isArray(poly[0]?.[0]) ? poly : [poly]
    const outer = clippingToRing(rings[0])
    if (outer.length < 3) continue
    const holes = []
    for (let i = 1; i < rings.length; i += 1) {
      const h = clippingToRing(rings[i])
      if (h.length >= 3) holes.push(h)
    }
    const trim = (ring) => {
      if (ring.length >= 2) {
        const a = ring[0]
        const b = ring[ring.length - 1]
        if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) return ring.slice(0, -1)
      }
      return ring
    }
    cells.push({
      ring: trim(outer),
      holes: holes.map(trim),
      z0,
      z1,
      analytic: null,
    })
  }
  return cells
}

/** Tolerancia de volumen (m³) para solape / vacío. */
const VOL_EPS = 1e-6
/** Holgura XY (~2 mm) para considerar que dos sólidos se tocan. */
const TOUCH_XY_EPS = metersToWorld(0.002)

/**
 * Descompone sólidos en losas Z y aplica boolean 2D por losa.
 * @param {'union'|'difference'|'intersection'} op
 */
function booleanSolids(solids, op) {
  const list = (solids || []).filter((s) => s?.cells?.length)
  if (!list.length) return null

  const zs = new Set()
  for (const s of list) {
    for (const c of s.cells) {
      zs.add(Number(c.z0))
      zs.add(Number(c.z1))
    }
  }
  const levels = [...zs].filter(Number.isFinite).sort((a, b) => a - b)
  if (levels.length < 2) return null

  const outCells = []
  for (let i = 0; i < levels.length - 1; i += 1) {
    const z0 = levels[i]
    const z1 = levels[i + 1]
    if (!(z1 > z0)) continue
    const mid = (z0 + z1) / 2
    const slices = []
    for (const s of list) {
      const parts = []
      for (const c of s.cells) {
        const a = Math.min(c.z0, c.z1)
        const b = Math.max(c.z0, c.z1)
        // Incluir celda si la losa se solapa con el intervalo Z (incluye tocar bordes).
        if (mid >= a - 1e-12 && mid <= b + 1e-12 && b > a + 1e-12) {
          const poly = polygonsFromCell(c)
          if (poly) parts.push(poly)
        }
      }
      if (parts.length) {
        // union within solid at this slab
        let acc = parts[0]
        for (let k = 1; k < parts.length; k += 1) {
          acc = polygonClipping.union(acc, parts[k])
        }
        slices.push(acc)
      } else if (op === 'difference' || op === 'intersection') {
        slices.push(null)
      }
    }

    if (op === 'union') {
      const present = slices.filter(Boolean)
      if (!present.length) continue
      let acc = present[0]
      for (let k = 1; k < present.length; k += 1) {
        acc = polygonClipping.union(acc, present[k])
      }
      outCells.push(...cellsFromClippingPolys(acc, z0, z1))
    } else if (op === 'difference') {
      // base = first solid, subtract the rest
      if (!slices[0]) continue
      let acc = slices[0]
      for (let k = 1; k < list.length; k += 1) {
        if (!slices[k]) continue
        acc = polygonClipping.difference(acc, slices[k])
      }
      outCells.push(...cellsFromClippingPolys(acc, z0, z1))
    } else if (op === 'intersection') {
      if (slices.some((s) => !s)) continue
      let acc = slices[0]
      for (let k = 1; k < slices.length; k += 1) {
        acc = polygonClipping.intersection(acc, slices[k])
      }
      outCells.push(...cellsFromClippingPolys(acc, z0, z1))
    }
  }

  if (!outCells.length) return null
  // Color: primer operando con color definido (unión/sustracción/corte).
  const color = list.map((s) => s.color).find((c) => !!c) || list[0].color
  return {
    type: 'solid3d',
    id: uid(),
    color,
    extrudeAxis: list[0].extrudeAxis || 'z',
    viewPlane: list[0].viewPlane || 'top',
    cells: coalesceStackedCells(outCells),
    volumeM3: 0,
  }
}

/** ¿Dos anillos XY coinciden (misma huella, para fusionar losas Z)? */
function ringsApproxEqual(a, b, eps = metersToWorld(0.0015)) {
  const ra = a || []
  const rb = b || []
  if (ra.length !== rb.length || ra.length < 3) return false
  let ax = 0
  let ay = 0
  let bx = 0
  let by = 0
  for (const p of ra) { ax += p.x; ay += p.y }
  for (const p of rb) { bx += p.x; by += p.y }
  ax /= ra.length
  ay /= ra.length
  bx /= rb.length
  by /= rb.length
  if (Math.hypot(ax - bx, ay - by) > eps) return false
  const da = ra.map((p) => Math.hypot(p.x - ax, p.y - ay)).sort((u, v) => u - v)
  const db = rb.map((p) => Math.hypot(p.x - bx, p.y - by)).sort((u, v) => u - v)
  for (let i = 0; i < da.length; i += 1) {
    if (Math.abs(da[i] - db[i]) > eps) return false
  }
  return true
}

function holesApproxEqual(ha, hb, eps = metersToWorld(0.0015)) {
  const a = ha || []
  const b = hb || []
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (!ringsApproxEqual(a[i], b[i], eps)) return false
  }
  return true
}

/**
 * Fusiona losas Z consecutivas con la misma huella XY (menos caras/aristas internas).
 * No altera el volumen (unión de intervalos Z).
 */
export function coalesceStackedCells(cells) {
  const list = (cells || []).map((c) => ({
    ...c,
    ring: (c.ring || []).map((p) => ({ ...p })),
    holes: (c.holes || []).map((h) => h.map((p) => ({ ...p }))),
    z0: Math.min(Number(c.z0) || 0, Number(c.z1) || 0),
    z1: Math.max(Number(c.z0) || 0, Number(c.z1) || 0),
  })).sort((a, b) => (a.z0 - b.z0) || (a.z1 - b.z1))
  if (list.length < 2) return list
  const out = []
  let cur = list[0]
  for (let i = 1; i < list.length; i += 1) {
    const n = list[i]
    const touch = Math.abs(cur.z1 - n.z0) < 1e-6
      || (n.z0 <= cur.z1 + 1e-6 && n.z1 >= cur.z0 - 1e-6)
    if (
      touch
      && ringsApproxEqual(cur.ring, n.ring)
      && holesApproxEqual(cur.holes, n.holes)
      && !cur.analytic
      && !n.analytic
    ) {
      cur = {
        ...cur,
        z0: Math.min(cur.z0, n.z0),
        z1: Math.max(cur.z1, n.z1),
      }
    } else {
      out.push(cur)
      cur = n
    }
  }
  out.push(cur)
  return out
}

/** Unión geométrica sin exigir contacto (p. ej. grupo de sumas en un cálculo). */
export function mergeSolidsUnion(solids) {
  const list = (solids || []).filter((s) => s?.type === 'solid3d' && s.cells?.length)
  if (!list.length) return null
  if (list.length === 1) {
    return {
      ...list[0],
      cells: list[0].cells,
      volumeM3: solidVolumeM3(list[0]),
    }
  }
  const solid = booleanSolids(list, 'union')
  if (!solid) return null
  solid.volumeM3 = solidVolumeM3(solid)
  return solid
}

/** Intersección de dos o más sólidos. */
export function intersectSolids(solids) {
  const list = (solids || []).filter((s) => s?.type === 'solid3d' && s.cells?.length)
  if (list.length < 2) return { ok: false, error: 'Se necesitan al menos dos sólidos.', solid: null }
  const solid = booleanSolids(list, 'intersection')
  if (!solid) return { ok: false, error: 'Sin volumen común.', solid: null }
  solid.volumeM3 = solidVolumeM3(solid)
  return { ok: true, solid }
}

/** Volumen de intersección (m³); 0 si no se solapan. */
export function intersectionVolumeM3(a, b) {
  if (!a || !b) return 0
  const r = intersectSolids([a, b])
  return r.ok ? r.solid.volumeM3 : 0
}

function solidZRange(solid) {
  let z0 = Infinity
  let z1 = -Infinity
  for (const c of solid?.cells || []) {
    z0 = Math.min(z0, Number(c.z0) || 0, Number(c.z1) || 0)
    z1 = Math.max(z1, Number(c.z0) || 0, Number(c.z1) || 0)
  }
  if (!Number.isFinite(z0)) return null
  return { z0, z1 }
}

function expandBounds(bb, eps) {
  if (!bb) return null
  return {
    x: bb.x - eps,
    y: bb.y - eps,
    w: bb.w + eps * 2,
    h: bb.h + eps * 2,
  }
}

function boundsOverlap(a, b) {
  if (!a || !b) return false
  return !(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y)
}

/** ¿Dos sólidos se tocan o se superponen (volumen común o contacto XY con Z solapado)? */
export function solidsTouchOrOverlap(solids, { xyEps = TOUCH_XY_EPS, volEps = VOL_EPS } = {}) {
  const list = (solids || []).filter((s) => s?.type === 'solid3d' && s.cells?.length)
  if (list.length < 2) return false
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const a = list[i]
      const b = list[j]
      const za = solidZRange(a)
      const zb = solidZRange(b)
      if (!za || !zb) continue
      if (za.z1 < zb.z0 - 1e-9 || zb.z1 < za.z0 - 1e-9) continue
      if (intersectionVolumeM3(a, b) > volEps) return true
      const ba = expandBounds(solidXyBounds(a), xyEps)
      const bb = expandBounds(solidXyBounds(b), xyEps)
      if (boundsOverlap(ba, bb)) {
        // Contacto / casi contacto en planta con Z solapado → se pueden unir.
        // Confirmar con unión: si el volumen unido ≈ suma, están disjuntos sin solape
        // pero "pegados"; si es menor, se solapan. Ambos casos permiten unir.
        return true
      }
    }
  }
  return false
}

/**
 * Expande ligeramente cada ring desde su centroide para fusionar bordes que se tocan
 * (tolerancia de dibujo / iPad).
 */
function expandSolidForUnite(solid, delta = TOUCH_XY_EPS) {
  if (!solid?.cells?.length || !(delta > 0)) return solid
  const expandRing = (ring) => {
    const pts = ring || []
    if (pts.length < 3) return pts
    let cx = 0
    let cy = 0
    for (const p of pts) {
      cx += p.x
      cy += p.y
    }
    cx /= pts.length
    cy /= pts.length
    return pts.map((p) => {
      const dx = p.x - cx
      const dy = p.y - cy
      const len = Math.hypot(dx, dy) || 1
      return { x: p.x + (dx / len) * delta, y: p.y + (dy / len) * delta }
    })
  }
  return {
    ...solid,
    cells: solid.cells.map((cell) => ({
      ...cell,
      analytic: null,
      ring: expandRing(cell.ring),
      holes: (cell.holes || []).map(expandRing),
    })),
  }
}

export function uniteSolids(solids) {
  const list = (solids || []).filter((s) => s?.type === 'solid3d')
  if (list.length < 2) return { ok: false, error: 'Seleccione dos o más sólidos para unir.' }
  if (!solidsTouchOrOverlap(list)) {
    return { ok: false, error: 'Los sólidos no se tocan ni se superponen.' }
  }
  let overlap = 0
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      overlap += intersectionVolumeM3(list[i], list[j])
    }
  }
  // Intentar unión exacta; si solo hay contacto/casi contacto, expandir para fusionar aristas.
  let solid = booleanSolids(list, 'union')
  if (!solid || (overlap <= VOL_EPS && (solid.cells || []).length >= list.length)) {
    solid = booleanSolids(list.map((s) => expandSolidForUnite(s, TOUCH_XY_EPS)), 'union')
  }
  if (!solid) return { ok: false, error: 'No se pudo unir los sólidos.' }
  const sumVol = list.reduce((s, x) => s + solidVolumeM3(x), 0)
  // Sin solape real: suma exacta de operandos (el expand solo fusiona topología).
  // Con solape: volumen del boolean (sin doble conteo).
  const exact = overlap > VOL_EPS ? solidGeomVolumeM3(solid) : sumVol
  lockSolidVolume(solid, exact)
  if (!solid.color) solid.color = list.map((s) => s.color).find((c) => !!c) || '#0f766e'
  return { ok: true, solid }
}

/**
 * Elige el sólido base para sustraer: el primero de la selección que deje
 * volumen residual al quitar los demás; si ninguno, el de mayor volumen.
 */
export function pickSubtractBase(solids, orderedIds = null) {
  const list = (solids || []).filter((s) => s?.type === 'solid3d' && s.cells?.length)
  if (!list.length) return null
  if (list.length === 1) return list[0]
  const byId = new Map(list.map((s) => [s.id, s]))
  const ordered = []
  for (const id of orderedIds || []) {
    const s = byId.get(id)
    if (s && !ordered.includes(s)) ordered.push(s)
  }
  for (const s of list) {
    if (!ordered.includes(s)) ordered.push(s)
  }
  const canBeBase = (base) => {
    const others = list.filter((s) => s.id !== base.id)
    if (!others.length) return false
    const united = others.length === 1 ? others[0] : mergeSolidsUnion(others)
    if (!united) return false
    const shared = intersectionVolumeM3(base, united)
    const baseVol = solidVolumeM3(base)
    return shared > VOL_EPS && shared < baseVol - VOL_EPS
  }
  for (const cand of ordered) {
    if (canBeBase(cand)) return cand
  }
  return [...list].sort((a, b) => solidVolumeM3(b) - solidVolumeM3(a))[0]
}

/** Longitud que hace coincidir área × L = volumen (p. ej. tramo dentro de la pared). */
export function lengthMatchingVolumeM3(areaM2, volumeM3, fallbackL = null) {
  const area = Number(areaM2)
  const vol = Number(volumeM3)
  if (!(area > VOL_EPS) || !Number.isFinite(vol) || !(vol >= 0)) {
    return fallbackL
  }
  const L = vol / area
  if (!(L > 0) || !Number.isFinite(L)) return fallbackL
  const fb = Number(fallbackL)
  if (Number.isFinite(fb) && fb > 0 && Math.abs(L - fb) / fb < 0.02) return fb
  return L
}

function operandSnapshot(solid, volumeM3) {
  const dims = solidFootprintDimsM(solid)
  const zr = solidZRange(solid)
  const cells = solid?.cells || []
  const analytic = cells.length === 1 ? (cells[0].analytic || null) : null
  let formMeta = solid?.formMeta || null
  const vol = Number(volumeM3)
  // Inferir cilindro/elipse desde analytic si no hay formMeta (p. ej. tras boolean).
  if (!formMeta && analytic?.type === 'ellipse') {
    const rx = Math.abs(analytic.rxM)
    const ry = Math.abs(analytic.ryM)
    const circ = Math.abs(rx - ry) < 1e-9
    formMeta = {
      kind: circ ? 'cylinder' : 'elliptic_prism',
      rxM: rx,
      ryM: ry,
      lengthM: dims?.heightM ?? (zr ? Math.abs(zr.z1 - zr.z0) : null),
      diameterM: circ ? rx * 2 : null,
    }
  }
  // Longitud efectiva siempre alineada al volumen descontado (V = área × L).
  let effectiveForm = formMeta
  if (formMeta && Number.isFinite(vol)) {
    if (formMeta.kind === 'cylinder' && formMeta.rxM > 0) {
      const area = Math.PI * formMeta.rxM * formMeta.rxM
      const lengthM = lengthMatchingVolumeM3(area, vol, formMeta.lengthM)
      effectiveForm = {
        ...formMeta,
        lengthM,
        diameterM: formMeta.rxM * 2,
        effectiveLengthM: lengthM,
      }
    } else if (formMeta.kind === 'elliptic_prism' && formMeta.rxM > 0 && formMeta.ryM > 0) {
      const area = Math.PI * formMeta.rxM * formMeta.ryM
      const lengthM = lengthMatchingVolumeM3(area, vol, formMeta.lengthM)
      effectiveForm = {
        ...formMeta,
        lengthM,
        effectiveLengthM: lengthM,
      }
    }
  }
  return {
    solidId: solid?.id || null,
    color: solid?.color || null,
    nombre: solid?.nombre || null,
    volumeM3: vol,
    longM: dims?.longM ?? null,
    anchM: dims?.anchM ?? null,
    espesorM: dims?.heightM ?? (zr ? Math.abs(zr.z1 - zr.z0) : null),
    cotaSuperior: zr ? zr.z1 : null,
    cotaInferior: zr ? zr.z0 : null,
    analytic,
    formMeta: effectiveForm,
  }
}

/**
 * Sustrae uno o varios sólidos del base.
 * Funciona en cadena sobre resultados previos de Unir/Sustraer/Cortar.
 * Varios operandos a la vez: se restan todos los que compartan volumen.
 */
export function subtractSolids(baseSolid, subtractList) {
  if (!baseSolid || baseSolid.type !== 'solid3d') {
    return { ok: false, error: 'Indique el sólido base.' }
  }
  const others = (subtractList || []).filter((s) => s && s.id !== baseSolid.id)
  if (!others.length) return { ok: false, error: 'Indique al menos un sólido a descontar.' }

  let sharedTotal = 0
  const subSnapshots = []
  const withShare = []
  for (const o of others) {
    let sh = intersectionVolumeM3(baseSolid, o)
    const full = solidVolumeM3(o)
    if (full > VOL_EPS && sh >= full * 0.98) sh = full
    if (sh > VOL_EPS) {
      sharedTotal += sh
      subSnapshots.push(operandSnapshot(o, sh))
      withShare.push(o)
    }
  }
  if (!(sharedTotal > VOL_EPS) || !withShare.length) {
    return { ok: false, error: 'Los sólidos no comparten volumen; no se sustrae.' }
  }

  // Intento único (varios a la vez); si falla (geometría compleja tras booleanos),
  // sustraer en cadena uno a uno.
  let solid = booleanSolids([baseSolid, ...withShare], 'difference')
  if (!solid) {
    let acc = {
      ...baseSolid,
      cells: (baseSolid.cells || []).map((c) => ({
        ...c,
        ring: (c.ring || []).map((p) => ({ ...p })),
        holes: (c.holes || []).map((h) => h.map((p) => ({ ...p }))),
      })),
      volumeLocked: false,
      volumeM3: undefined,
    }
    for (const o of withShare) {
      const next = booleanSolids([acc, o], 'difference')
      if (!next) {
        return { ok: false, error: 'No se pudo sustraer (resultado vacío).' }
      }
      acc = next
    }
    solid = acc
  }
  if (!solid) return { ok: false, error: 'No se pudo sustraer (resultado vacío).' }
  solid.color = baseSolid.color || solid.color
  if (baseSolid.nombre) solid.nombre = baseSolid.nombre
  if (baseSolid.formMeta) solid.formMeta = baseSolid.formMeta
  // Conservar params de extrusión (cotas/longitud) para reeditar desde el panel;
  // no copiar sourceEntityId: el contorno se consume (C-3D-04 / entidad única).
  if (baseSolid.extrudeParams) solid.extrudeParams = { ...baseSolid.extrudeParams }

  // Huecos curvos: conservar profileDraw de operandos (y previos) para dibujo liso.
  const prevHoles = Array.isArray(baseSolid.curveHoles) ? baseSolid.curveHoles : []
  const newHoles = withShare
    .map((o) => o?.profileDraw)
    .filter((pd) => pd && pd.kind === 'ellipse_tube')
  // Cilindros verticales (cota): sin profileDraw; marcar hueco desde formMeta + cell.
  for (const o of withShare) {
    if (o?.profileDraw) continue
    if (o?.formMeta?.kind !== 'cylinder' && o?.formMeta?.kind !== 'elliptic_prism') continue
    const cell = (o.cells || [])[0]
    if (!cell?.analytic || cell.analytic.type !== 'ellipse') continue
    const ring = cell.ring || []
    if (ring.length < 3) continue
    let cx = 0
    let cy = 0
    for (const p of ring) { cx += p.x; cy += p.y }
    cx /= ring.length
    cy /= ring.length
    const rx = metersToWorld(Math.abs(cell.analytic.rxM))
    const ry = metersToWorld(Math.abs(cell.analytic.ryM))
    newHoles.push({
      kind: 'ellipse_xy',
      cx,
      cy,
      rx,
      ry,
      z0: Math.min(Number(cell.z0) || 0, Number(cell.z1) || 0),
      z1: Math.max(Number(cell.z0) || 0, Number(cell.z1) || 0),
      circular: Math.abs(cell.analytic.rxM - cell.analytic.ryM) < 1e-9,
      segments: CIRCLE_SEGMENTS,
    })
  }
  if (prevHoles.length || newHoles.length) {
    solid.curveHoles = [...prevHoles, ...newHoles]
  }

  // Volumen mostrado = suma de valores redondeados (p. ej. 3,38 − 1,57 = 1,81).
  // En cadena: conservar el exterior original y acumular operandos descontados.
  const prevMeta = baseSolid.booleanMeta?.op === 'subtract' ? baseSolid.booleanMeta : null
  const exteriorBase = prevMeta?.base || null
  const baseVolForNet = solidVolumeM3(baseSolid)
  const baseR = round2(baseVolForNet)
  for (const snap of subSnapshots) {
    snap.volumeM3 = round2(snap.volumeM3)
  }
  const prevSubs = prevMeta?.subtracted || []
  const allSubs = [...prevSubs, ...subSnapshots]
  const exteriorVol = exteriorBase ? round2(exteriorBase.volumeM3) : baseR
  let allSubR = 0
  for (const s of allSubs) allSubR = round2(allSubR + round2(s.volumeM3))
  const absoluteNet = round2(exteriorVol - allSubR)
  lockSolidVolume(solid, Math.max(0, absoluteNet))

  const prevReplay = prevMeta?.replay || null
  const baseClone = cloneSolidForBoolean(prevReplay?.baseSolid || baseSolid)
  const cutterClones = [
    ...((prevReplay?.cutters || []).map((c) => cloneSolidForBoolean(c))),
    ...withShare.map((c) => cloneSolidForBoolean(c)),
  ]
  solid.booleanMeta = {
    op: 'subtract',
    base: exteriorBase || operandSnapshot(baseSolid, baseR),
    subtracted: allSubs,
    netVolumeM3: solid.volumeM3,
    // Receta para reeditar extrusión: re-extruir base y volver a sustraer.
    replay: {
      baseSolid: baseClone,
      cutters: cutterClones,
    },
  }
  return { ok: true, solid }
}

/** Mensajes de Cortar (C-3D-09). «Corte cancelado» solo por Escape / desactivar. */
export const CUT_SOLID_MSG = Object.freeze({
  pickSolid: 'Seleccione el sólido',
  pickCut: 'Marque dos puntos o seleccione una línea',
  firstPoint: 'Marque dos puntos o seleccione una línea',
  secondPoint: 'Segundo punto',
  cancelled: 'Corte cancelado.',
  noThrough: 'La línea no atraviesa el sólido',
  tooShort: 'La línea de corte es demasiado corta.',
})

/** Extremos de una línea/flecha del lienzo → puntos de corte (o null). */
export function cutLineEndpointsFromEntity(obj) {
  if (!obj) return null
  if (obj.type === 'linea' || obj.type === 'flecha') {
    const a = { x: Number(obj.x1), y: Number(obj.y1) }
    const b = { x: Number(obj.x2), y: Number(obj.y2) }
    if (![a.x, a.y, b.x, b.y].every(Number.isFinite)) return null
    if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-6) return null
    return { a, b }
  }
  return null
}

function ringsAlmostEqual(a, b, eps = 1e-6) {
  if (!a || !b || a.length < 3 || b.length < 3) return false
  if (a.length !== b.length) {
    // Comparar por bbox + área (prismas con distinto muestreo).
    const aa = Math.abs(ringAreaM2(a))
    const ab = Math.abs(ringAreaM2(b))
    if (Math.abs(aa - ab) > eps * (aa + ab + 1)) return false
  }
  let minXa = Infinity
  let minYa = Infinity
  let maxXa = -Infinity
  let maxYa = -Infinity
  let minXb = Infinity
  let minYb = Infinity
  let maxXb = -Infinity
  let maxYb = -Infinity
  for (const p of a) {
    minXa = Math.min(minXa, p.x); minYa = Math.min(minYa, p.y)
    maxXa = Math.max(maxXa, p.x); maxYa = Math.max(maxYa, p.y)
  }
  for (const p of b) {
    minXb = Math.min(minXb, p.x); minYb = Math.min(minYb, p.y)
    maxXb = Math.max(maxXb, p.x); maxYb = Math.max(maxYb, p.y)
  }
  return Math.abs(minXa - minXb) < eps
    && Math.abs(minYa - minYb) < eps
    && Math.abs(maxXa - maxXb) < eps
    && Math.abs(maxYa - maxYb) < eps
}

function isPrismSeg(s, eps = 1e-6) {
  return !!(s?.ringBase && s?.ringTop && ringsAlmostEqual(s.ringBase, s.ringTop, eps))
}

/**
 * Fusiona segmentos de dibujo de corte: evita que las losas Z internas
 * (hit-test) reaparezcan como abanico al encadenar cortes.
 * Queda prisma(s) + a lo sumo un loft por tramo continuo.
 */
function coalesceKnifeDrawSegs(segments) {
  const raw = (segments || []).filter((s) => (
    s?.ringBase?.length >= 3 && s?.ringTop?.length >= 3
    && Number.isFinite(Number(s.z0)) && Number.isFinite(Number(s.z1))
    && Math.abs(Number(s.z1) - Number(s.z0)) > 1e-12
  ))
  if (raw.length <= 1) return raw
  const sorted = [...raw].sort((a, b) => Number(a.z0) - Number(b.z0) || Number(a.z1) - Number(b.z1))
  const out = []
  for (const s of sorted) {
    const cur = {
      ringBase: s.ringBase.map((p) => ({ ...p })),
      ringTop: s.ringTop.map((p) => ({ ...p })),
      z0: Number(s.z0),
      z1: Number(s.z1),
    }
    const last = out[out.length - 1]
    if (!last) {
      out.push(cur)
      continue
    }
    const gap = Math.abs(last.z1 - cur.z0)
    if (gap > 1e-6) {
      out.push(cur)
      continue
    }
    const lastPrism = isPrismSeg(last)
    const curPrism = isPrismSeg(cur)
    if (lastPrism && curPrism && ringsAlmostEqual(last.ringBase, cur.ringBase)) {
      last.z1 = Math.max(last.z1, cur.z1)
      continue
    }
    if (!lastPrism && !curPrism) {
      // Tapers consecutivos (bandas): un solo loft base→tapa final.
      last.ringTop = cur.ringTop.map((p) => ({ ...p }))
      last.z1 = Math.max(last.z1, cur.z1)
      continue
    }
    out.push(cur)
  }
  return out
}

function attachCutDraw(solid, segments) {
  const segs = coalesceKnifeDrawSegs(segments)
  if (!segs.length) return solid
  if (segs.length === 1) {
    solid.loftDraw = {
      ringBase: segs[0].ringBase,
      ringTop: segs[0].ringTop,
      z0: segs[0].z0,
      z1: segs[0].z1,
      curved: false,
      knifeCut: true,
    }
    delete solid.cutDraw
  } else {
    solid.cutDraw = {
      segments: segs.map((s) => ({
        ringBase: s.ringBase,
        ringTop: s.ringTop,
        z0: s.z0,
        z1: s.z1,
        curved: false,
        knifeCut: true,
      })),
    }
    delete solid.loftDraw
  }
  return solid
}

/** Segmentos loft/cutDraw usados para pintar (sin recorrer celdas teseladas). */
export function knifeLoftSegments(solid) {
  if (solid?.cutDraw?.segments?.length) return solid.cutDraw.segments
  if (solid?.loftDraw?.ringBase?.length && solid?.loftDraw?.ringTop?.length) {
    return [solid.loftDraw]
  }
  return null
}

/** true en vértices con cambio de dirección (esquinas reales del anillo). */
function ringCornerFlags(ring, edgeCount, eps = 1e-9) {
  const n = edgeCount || (ring || []).length
  const flags = new Array(n).fill(true)
  if (!ring || n < 3) return flags
  for (let i = 0; i < n; i += 1) {
    const prev = ring[(i - 1 + n) % n]
    const cur = ring[i]
    const next = ring[(i + 1) % n]
    if (!prev || !cur || !next) continue
    const ax = cur.x - prev.x
    const ay = cur.y - prev.y
    const bx = next.x - cur.x
    const by = next.y - cur.y
    const cross = ax * by - ay * bx
    const scale = Math.hypot(ax, ay) + Math.hypot(bx, by) + eps
    flags[i] = Math.abs(cross) > eps * scale
  }
  return flags
}

/**
 * Estadística de aristas de dibujo de un sólido cortado (sin canvas).
 * Verifica cara de corte limpia: pocos verticales, sin abanico de bandas Z.
 */
export function solidKnifeCutDrawStats(solid) {
  const segs = knifeLoftSegments(solid) || []
  let verticalEdges = 0
  let ringEdges = 0
  let maxRingVerts = 0
  let knifeSegs = 0
  for (const seg of segs) {
    if (!seg?.ringBase?.length || !seg?.ringTop?.length) continue
    if (seg.knifeCut) knifeSegs += 1
    const n = Math.min(seg.ringBase.length, seg.ringTop.length)
    maxRingVerts = Math.max(maxRingVerts, n)
    ringEdges += n * 2
    if (seg.curved) continue
    if (seg.knifeCut) {
      const cb = ringCornerFlags(seg.ringBase, n)
      const ct = ringCornerFlags(seg.ringTop, n)
      for (let i = 0; i < n; i += 1) {
        if (cb[i] || ct[i]) verticalEdges += 1
      }
    } else {
      verticalEdges += n
    }
  }
  return {
    hasKnifeDraw: knifeSegs > 0 || segs.some((s) => s?.knifeCut),
    segmentCount: segs.length,
    knifeSegs,
    verticalEdges,
    ringEdges,
    maxRingVerts,
    /** Abanico típico: ≥32 losas × ≥4 verticales. Umbral de cara limpia. */
    cleanCutFace: segs.length > 0 && verticalEdges < 48 && maxRingVerts < 48,
  }
}

function solidsFromSplitCells(solid, leftCells, rightCells, exactVolumes = null) {
  if (!leftCells.length || !rightCells.length) {
    return { ok: false, error: CUT_SOLID_MSG.noThrough }
  }
  const s1 = finalizeCutPiece(solid, { cells: leftCells })
  const s2 = finalizeCutPiece(solid, { cells: rightCells })
  const vOrig = solidVolumeM3(solid)
  if (
    exactVolumes
    && Number.isFinite(exactVolumes[0])
    && Number.isFinite(exactVolumes[1])
  ) {
    lockSolidVolume(s1, exactVolumes[0])
    lockSolidVolume(s2, exactVolumes[1])
    return { ok: true, solids: [s1, s2] }
  }
  const g1 = solidGeomVolumeM3(s1)
  const g2 = solidGeomVolumeM3(s2)
  const gSum = g1 + g2
  if (gSum > 1e-12 && Number.isFinite(vOrig) && vOrig > 0) {
    const v1 = vOrig * (g1 / gSum)
    lockSolidVolume(s1, v1)
    lockSolidVolume(s2, vOrig - v1)
  } else {
    lockSolidVolume(s1, g1)
    lockSolidVolume(s2, g2)
  }
  return { ok: true, solids: [s1, s2] }
}

/** Copia geométrica para booleanos (solo celdas; sin loft/cutDraw que deforman el dibujo). */
function cloneSolidForBoolean(solid) {
  return {
    type: 'solid3d',
    id: solid?.id || uid(),
    color: solid?.color,
    nombre: solid?.nombre,
    extrudeAxis: solid?.extrudeAxis || 'z',
    viewPlane: solid?.viewPlane || 'top',
    sourceEntityId: solid?.sourceEntityId || null,
    extrudeParams: solid?.extrudeParams ? { ...solid.extrudeParams } : undefined,
    formMeta: solid?.formMeta ? { ...solid.formMeta } : undefined,
    profileDraw: solid?.profileDraw || undefined,
    cells: (solid?.cells || []).map((c) => ({
      ring: (c.ring || []).map((p) => ({ ...p })),
      holes: (c.holes || []).map((h) => h.map((p) => ({ ...p }))),
      z0: Number(c.z0) || 0,
      z1: Number(c.z1) || 0,
      analytic: c.analytic ? { ...c.analytic } : null,
    })),
  }
}

/** Pieza de corte = resultado de booleano tipo Sustraer (sin knifeCut/cutDraw). */
function finalizeCutPiece(base, piece) {
  return {
    type: 'solid3d',
    id: uid(),
    color: base.color,
    extrudeAxis: base.extrudeAxis || 'z',
    viewPlane: base.viewPlane || 'top',
    cells: coalesceStackedCells(piece?.cells || []),
  }
}

/** Clip 2D de un anillo por el semiplano de la línea a→b (sign ±1). */
function clipRingByHalfPlane(ring, a, b, sign) {
  const src = ring || []
  if (src.length < 3) return null
  const dx = b.x - a.x
  const dy = b.y - a.y
  if (Math.hypot(dx, dy) < 1e-12) return null
  const nx = -dy
  const ny = dx
  const len = Math.hypot(nx, ny) || 1
  const ux = (nx / len) * sign
  const uy = (ny / len) * sign
  const BIG = 1e7
  const hp = [[[
    [a.x - dx * BIG, a.y - dy * BIG],
    [b.x + dx * BIG, b.y + dy * BIG],
    [b.x + dx * BIG + ux * BIG, b.y + dy * BIG + uy * BIG],
    [a.x - dx * BIG + ux * BIG, a.y - dy * BIG + uy * BIG],
    [a.x - dx * BIG, a.y - dy * BIG],
  ]]]
  const poly = polygonsFromCell({ ring: src, holes: [] })
  if (!poly) return null
  const clipped = polygonClipping.intersection(poly, hp)
  const cells = cellsFromClippingPolys(clipped, 0, 1)
  if (!cells.length) return null
  let best = cells[0]
  let bestA = Math.abs(ringAreaM2(best.ring))
  for (let i = 1; i < cells.length; i += 1) {
    const ar = Math.abs(ringAreaM2(cells[i].ring))
    if (ar > bestA) {
      bestA = ar
      best = cells[i]
    }
  }
  return bestA > 1e-12 ? best.ring : null
}

/** AABB del sólido proyectada al lienzo de la vista plana. */
function solidCanvasAabb(solid, viewId) {
  const bb = solidAabbWorld(solid)
  if (!bb) return null
  const id = normalizeViewId(viewId)
  const corners = [
    { x: bb.minX, y: bb.minY, zCota: bb.minZ },
    { x: bb.maxX, y: bb.minY, zCota: bb.minZ },
    { x: bb.maxX, y: bb.maxY, zCota: bb.minZ },
    { x: bb.minX, y: bb.maxY, zCota: bb.minZ },
    { x: bb.minX, y: bb.minY, zCota: bb.maxZ },
    { x: bb.maxX, y: bb.minY, zCota: bb.maxZ },
    { x: bb.maxX, y: bb.maxY, zCota: bb.maxZ },
    { x: bb.minX, y: bb.maxY, zCota: bb.maxZ },
  ]
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const c of corners) {
    const p = projectWorld3dToCanvas(c, id, 0, null)
    if (!p) continue
    minX = Math.min(minX, p.x)
    maxX = Math.max(maxX, p.x)
    minY = Math.min(minY, p.y)
    maxY = Math.max(maxY, p.y)
  }
  if (!Number.isFinite(minX)) return null
  return { minX, maxX, minY, maxY, world: bb }
}

/**
 * Sólido-cortador = región de un lado del plano de corte, extruida a través
 * del sólido (mismo camino geométrico que usa Sustraer con un prisma/cuña).
 */
function buildCutHalfCutter(solid, a, b, viewId, sign) {
  const id = normalizeViewId(viewId)
  const margin = metersToWorld(0.05)
  const mode = extrudeModeForView(id)

  if (mode === 'cotas') {
    const bb = solidAabbWorld(solid)
    if (!bb) return null
    const rect = [
      { x: bb.minX - margin, y: bb.minY - margin },
      { x: bb.maxX + margin, y: bb.minY - margin },
      { x: bb.maxX + margin, y: bb.maxY + margin },
      { x: bb.minX - margin, y: bb.maxY + margin },
    ]
    const lineA = id === 'bottom' ? { x: a.x, y: -a.y } : a
    const lineB = id === 'bottom' ? { x: b.x, y: -b.y } : b
    const ring = clipRingByHalfPlane(rect, lineA, lineB, sign)
    if (!ring || ring.length < 3) return null
    return {
      type: 'solid3d',
      id: uid(),
      cells: [{
        ring,
        holes: [],
        z0: bb.minZ - 0.05,
        z1: bb.maxZ + 0.05,
      }],
    }
  }

  // Alzados: polígono en el plano de la vista → extruir en profundidad (> espesor).
  const cab = solidCanvasAabb(solid, id)
  if (!cab) return null
  const rect = [
    { x: cab.minX - margin, y: cab.minY - margin },
    { x: cab.maxX + margin, y: cab.minY - margin },
    { x: cab.maxX + margin, y: cab.maxY + margin },
    { x: cab.minX - margin, y: cab.maxY + margin },
  ]
  const ring = clipRingByHalfPlane(rect, a, b, sign)
  if (!ring || ring.length < 3) return null
  const meta = viewProfileMeta(id)
  const bb = cab.world
  let depthMin
  let depthMax
  if (meta.depthAxis === 'y') {
    depthMin = bb.minY
    depthMax = bb.maxY
  } else {
    depthMin = bb.minX
    depthMax = bb.maxX
  }
  const depthSpan = Math.abs(depthMax - depthMin) + margin * 2
  const lengthM = Math.max(worldToMeters(depthSpan), 0.05)
  // faceDepth: empezar antes del sólido en el eje de profundidad.
  const faceDepthWorld = meta.depthSign >= 0
    ? depthMin - margin
    : depthMax + margin
  const entity = {
    type: 'polilinea',
    id: `cut-half-${sign}`,
    closed: true,
    points: ring.map((p) => ({ x: p.x, y: p.y })),
  }
  const built = extrudeClosedEntity(entity, {
    viewId: id,
    lengthM,
    faceDepthWorld,
  })
  if (!built.ok || !built.solid?.cells?.length) return null
  // Cortador solo geométrico (sin volumeLocked / loft).
  return cloneSolidForBoolean(built.solid)
}

/**
 * Cortar ≡ sustraer del sólido, por separado, cada región del otro lado del plano.
 * Misma calidad/exactitud que Sustraer (booleanSolids difference).
 */
function sliceSolidViaSubtract(solid, a, b, viewId) {
  const id = normalizeViewId(viewId)
  const cutterL = buildCutHalfCutter(solid, a, b, id, 1)
  const cutterR = buildCutHalfCutter(solid, a, b, id, -1)
  if (!cutterL || !cutterR) {
    return { ok: false, error: CUT_SOLID_MSG.noThrough }
  }
  // Pieza de un lado = sólido − cortador del otro (igual que Sustraer).
  const leftRaw = booleanSolids([cloneSolidForBoolean(solid), cutterR], 'difference')
  const rightRaw = booleanSolids([cloneSolidForBoolean(solid), cutterL], 'difference')
  if (!leftRaw?.cells?.length || !rightRaw?.cells?.length) {
    return { ok: false, error: CUT_SOLID_MSG.noThrough }
  }
  const s1 = finalizeCutPiece(solid, leftRaw)
  const s2 = finalizeCutPiece(solid, rightRaw)
  const g1 = solidGeomVolumeM3(s1)
  const g2 = solidGeomVolumeM3(s2)
  if (!(g1 > VOL_EPS) || !(g2 > VOL_EPS)) {
    return { ok: false, error: CUT_SOLID_MSG.noThrough }
  }
  const vOrig = solidVolumeM3(solid)
  // En alzado con pendiente (diagonal/esquina): integración exacta del plano.
  // Horizontal (Δy≈0) o vertical: la geom. booleana ya es fiable → escalar.
  if (extrudeModeForView(id) === 'length') {
    const dy = b.y - a.y
    const dAlong = b.x - a.x
    const len = Math.hypot(dAlong, dy) || 1
    if (Math.abs(dy) > len * 1e-3 && Math.abs(dAlong) > len * 1e-3) {
      const alongAtCy = (cy) => {
        const t = (cy - a.y) / dy
        return a.x + (b.x - a.x) * t
      }
      const alongAtZ = (zM) => alongAtCy(cotaToWorldZ(zM, 0))
      const vL = integrateElevationSideVolume(solid, alongAtZ, id, 1)
      const vR2 = integrateElevationSideVolume(solid, alongAtZ, id, -1)
      const useL = Math.abs(vL + (vOrig - vL) - vOrig) <= Math.abs((vOrig - vR2) + vR2 - vOrig)
        ? vL
        : (vOrig - vR2)
      const vSideL = useL
      const vSideR = vOrig - useL
      const d1L = Math.abs(g1 - vSideL)
      const d1R = Math.abs(g1 - vSideR)
      if (d1L <= d1R) {
        lockSolidVolume(s1, vSideL)
        lockSolidVolume(s2, vSideR)
      } else {
        lockSolidVolume(s1, vSideR)
        lockSolidVolume(s2, vSideL)
      }
      return { ok: true, solids: [s1, s2] }
    }
  }
  const gSum = g1 + g2
  if (gSum > 1e-12 && Number.isFinite(vOrig) && vOrig > 0) {
    const v1 = vOrig * (g1 / gSum)
    lockSolidVolume(s1, v1)
    lockSolidVolume(s2, vOrig - v1)
  } else {
    lockSolidVolume(s1, g1)
    lockSolidVolume(s2, g2)
  }
  return { ok: true, solids: [s1, s2] }
}

/** Volumen exacto a un lado del plano de corte en alzado (integración en Z). */
function integrateElevationSideVolume(solid, alongAtZ, viewId, sign, steps = 80) {
  let v = 0
  for (const cell of solid.cells || []) {
    const lo = Math.min(Number(cell.z0) || 0, Number(cell.z1) || 0)
    const hi = Math.max(Number(cell.z0) || 0, Number(cell.z1) || 0)
    if (!(hi > lo + 1e-12)) continue
    const n = Math.max(steps, Math.ceil((hi - lo) / 0.02))
    const dz = (hi - lo) / n
    for (let i = 0; i < n; i += 1) {
      const z0 = lo + i * dz
      const z1 = i === n - 1 ? hi : lo + (i + 1) * dz
      const along = alongAtZ((z0 + z1) / 2)
      const parts = clipCellByAlong(cloneCellSlice(cell, z0, z1), along, viewId, sign)
      for (const p of parts) v += solidCellVolumeM3(p)
    }
  }
  return v
}

/**
 * Corta un sólido con una línea infinita en el plano XY (vista superior/inferior).
 * Devuelve dos sólidos.
 */
export function sliceSolidByLine(solid, a, b) {
  if (!solid?.cells?.length) return { ok: false, error: 'Seleccione un sólido.' }
  if (!a || !b) return { ok: false, error: 'Trace la línea de corte.' }
  const dx = b.x - a.x
  const dy = b.y - a.y
  if (Math.hypot(dx, dy) < 1e-6) return { ok: false, error: CUT_SOLID_MSG.tooShort }

  // Semiplanos: usar un rectángulo enorme a cada lado de la línea y intersectar.
  const nx = -dy
  const ny = dx
  const len = Math.hypot(nx, ny) || 1
  const ux = nx / len
  const uy = ny / len
  const BIG = 1e7

  function halfPlanePoly(sign) {
    const px = a.x + ux * sign * BIG
    const py = a.y + uy * sign * BIG
    const qx = b.x + ux * sign * BIG
    const qy = b.y + uy * sign * BIG
    return [[[
      [a.x - dx * BIG, a.y - dy * BIG],
      [b.x + dx * BIG, b.y + dy * BIG],
      [qx, qy],
      [px, py],
      [a.x - dx * BIG, a.y - dy * BIG],
    ]]]
  }

  const leftCells = []
  const rightCells = []
  const hpL = halfPlanePoly(1)
  const hpR = halfPlanePoly(-1)

  for (const cell of solid.cells) {
    const poly = polygonsFromCell(cell)
    if (!poly) continue
    const left = polygonClipping.intersection(poly, hpL)
    const right = polygonClipping.intersection(poly, hpR)
    leftCells.push(...cellsFromClippingPolys(left, cell.z0, cell.z1))
    rightCells.push(...cellsFromClippingPolys(right, cell.z0, cell.z1))
  }

  return solidsFromSplitCells(solid, leftCells, rightCells)
}

/** Parte celdas por un plano Z = zCut (m de cota). */
function splitCellsByZ(cells, zCut) {
  const left = []
  const right = []
  const zc = Number(zCut)
  for (const cell of cells || []) {
    const lo = Math.min(Number(cell.z0) || 0, Number(cell.z1) || 0)
    const hi = Math.max(Number(cell.z0) || 0, Number(cell.z1) || 0)
    if (!(hi > lo + 1e-12)) continue
    if (zc <= lo + 1e-9) {
      right.push({ ...cell, ring: (cell.ring || []).map((p) => ({ ...p })), holes: (cell.holes || []).map((h) => h.map((p) => ({ ...p }))) })
    } else if (zc >= hi - 1e-9) {
      left.push({ ...cell, ring: (cell.ring || []).map((p) => ({ ...p })), holes: (cell.holes || []).map((h) => h.map((p) => ({ ...p }))) })
    } else {
      const base = {
        ring: (cell.ring || []).map((p) => ({ ...p })),
        holes: (cell.holes || []).map((h) => h.map((p) => ({ ...p }))),
        analytic: undefined,
      }
      left.push({ ...base, z0: lo, z1: zc })
      right.push({ ...base, z0: zc, z1: hi })
    }
  }
  return { left, right }
}

/**
 * Línea vertical en vista de alzado → línea de corte en planta XY
 * (plano perpendicular a la vista).
 */
function elevationVerticalCutLineXy(alongCanvas, viewId) {
  const BIG = 1e7
  const t = Number(alongCanvas) || 0
  const id = normalizeViewId(viewId)
  switch (id) {
    case 'back':
      return [{ x: -t, y: -BIG }, { x: -t, y: BIG }]
    case 'left':
    case 'side':
      return [{ x: -BIG, y: t }, { x: BIG, y: t }]
    case 'right':
      return [{ x: -BIG, y: -t }, { x: BIG, y: -t }]
    case 'front':
    default:
      return [{ x: t, y: -BIG }, { x: t, y: BIG }]
  }
}

/** Clip XY de una celda por media-plano vertical (along canvas constante). */
function clipCellByAlong(cell, alongCut, viewId, sign) {
  const [a, b] = elevationVerticalCutLineXy(alongCut, viewId)
  const dx = b.x - a.x
  const dy = b.y - a.y
  const nx = -dy
  const ny = dx
  const len = Math.hypot(nx, ny) || 1
  const ux = (nx / len) * sign
  const uy = (ny / len) * sign
  const BIG = 1e7
  const hp = [[[
    [a.x - dx * BIG, a.y - dy * BIG],
    [b.x + dx * BIG, b.y + dy * BIG],
    [b.x + dx * BIG + ux * BIG, b.y + dy * BIG + uy * BIG],
    [a.x - dx * BIG + ux * BIG, a.y - dy * BIG + uy * BIG],
    [a.x - dx * BIG, a.y - dy * BIG],
  ]]]
  const poly = polygonsFromCell(cell)
  if (!poly) return []
  const clipped = polygonClipping.intersection(poly, hp)
  return cellsFromClippingPolys(clipped, cell.z0, cell.z1)
}

function cloneCellSlice(cell, z0, z1) {
  return {
    ring: (cell.ring || []).map((p) => ({ ...p })),
    holes: (cell.holes || []).map((h) => h.map((p) => ({ ...p }))),
    z0,
    z1,
    analytic: undefined,
  }
}

/** Anillo (sin huecos) clipado por along; null si vacío. */
function clipRingByAlong(cell, alongCut, viewId, sign) {
  const parts = clipCellByAlong(
    { ...cell, z0: 0, z1: 1, holes: cell.holes || [] },
    alongCut,
    viewId,
    sign,
  )
  if (!parts.length) return null
  // Unión de anillos resultantes (puede haber varios); tomar el de mayor área.
  let best = null
  let bestA = -1
  for (const c of parts) {
    const a = Math.abs(ringAreaM2(c.ring))
    if (a > bestA) {
      bestA = a
      best = c.ring
    }
  }
  return best && best.length >= 3 ? best.map((p) => ({ ...p })) : null
}

function ringCentroidSimple(ring) {
  let sx = 0
  let sy = 0
  const n = (ring || []).length || 1
  for (const p of ring || []) {
    sx += p.x
    sy += p.y
  }
  return { x: sx / n, y: sy / n }
}

/** Anillo degenerado en el plano de corte (cuña / esquina) dentro del bbox de la celda. */
function edgeRingAtAlong(cell, alongCut, viewId) {
  const eps = metersToWorld(1e-3)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of cell.ring || []) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  if (!(maxX > minX) || !(maxY > minY)) return null
  const t = Number(alongCut) || 0
  const id = normalizeViewId(viewId)
  if (id === 'left' || id === 'side' || id === 'right') {
    const y = id === 'right' ? -t : t
    const y0 = Math.max(minY, y - eps)
    const y1 = Math.min(maxY, y + eps)
    if (!(y1 > y0)) return null
    return [
      { x: minX, y: y0 }, { x: maxX, y: y0 },
      { x: maxX, y: y1 }, { x: minX, y: y1 },
    ]
  }
  const x = id === 'back' ? -t : t
  const x0 = Math.max(minX, x - eps)
  const x1 = Math.min(maxX, x + eps)
  if (!(x1 > x0)) return null
  return [
    { x: x0, y: minY }, { x: x1, y: minY },
    { x: x1, y: maxY }, { x: x0, y: maxY },
  ]
}

function clipRingByAlongOrEdge(cell, alongCut, viewId, sign) {
  const r = clipRingByAlong(cell, alongCut, viewId, sign)
  if (r && Math.abs(ringAreaM2(r)) > 1e-12) return r
  return edgeRingAtAlong(cell, alongCut, viewId)
}

/** Quita vértices colineales / duplicados (evita abanico en la cara de corte). */
function simplifyRingXY(ring, eps = 1e-9) {
  const src = (ring || []).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))
  if (src.length < 3) return src.length ? src.map((p) => ({ ...p })) : null
  const out = []
  const n = src.length
  for (let i = 0; i < n; i += 1) {
    const prev = src[(i - 1 + n) % n]
    const cur = src[i]
    const next = src[(i + 1) % n]
    const ax = cur.x - prev.x
    const ay = cur.y - prev.y
    const bx = next.x - cur.x
    const by = next.y - cur.y
    if (Math.hypot(ax, ay) < eps) continue
    if (Math.abs(ax * by - ay * bx) < eps * (Math.hypot(ax, ay) + Math.hypot(bx, by) + eps)) continue
    out.push({ x: cur.x, y: cur.y })
  }
  return out.length >= 3 ? out : src.map((p) => ({ x: p.x, y: p.y }))
}

/** Remuestrea un anillo a N vértices (correspondencia base↔tapa; solo geom. de celdas). */
function resampleRingN(ring, count) {
  const src = ring || []
  if (src.length < 3 || count < 3) return null
  const out = []
  for (let i = 0; i < count; i += 1) {
    const t = i / count
    const f = t * src.length
    const i0 = Math.floor(f) % src.length
    const i1 = (i0 + 1) % src.length
    const u = f - Math.floor(f)
    out.push({
      x: src[i0].x + (src[i1].x - src[i0].x) * u,
      y: src[i0].y + (src[i1].y - src[i0].y) * u,
    })
  }
  return out
}

function rotateRingBestMatch(ring, target) {
  const a = ring || []
  const b = target || []
  if (a.length < 3 || b.length < 3 || a.length !== b.length) return a.map((p) => ({ ...p }))
  let best = 0
  let bestScore = Infinity
  for (let rot = 0; rot < a.length; rot += 1) {
    let score = 0
    for (let i = 0; i < a.length; i += 1) {
      const p = a[(i + rot) % a.length]
      const q = b[i]
      score += (p.x - q.x) ** 2 + (p.y - q.y) ** 2
    }
    if (score < bestScore) {
      bestScore = score
      best = rot
    }
  }
  return a.map((_, i) => {
    const p = a[(i + best) % a.length]
    return { x: p.x, y: p.y }
  })
}

/**
 * Alinea anillos base/tapa para loft de corte tipo cuchillo.
 * Conserva esquinas reales (sin remuestreo denso → sin abanico).
 */
function alignCutRings(ringA, ringB) {
  const a0 = simplifyRingXY(ringA)
  const b0 = simplifyRingXY(ringB)
  if (!a0 && !b0) return null
  if (!a0) {
    return { ringBase: b0.map((p) => ({ ...p })), ringTop: b0.map((p) => ({ ...p })) }
  }
  if (!b0) {
    return { ringBase: a0.map((p) => ({ ...p })), ringTop: a0.map((p) => ({ ...p })) }
  }
  if (a0.length === b0.length) {
    return { ringBase: rotateRingBestMatch(a0, b0), ringTop: b0.map((p) => ({ ...p })) }
  }
  // Longitudes distintas (cuña→filo): remuestrear al máximo nativo, luego rotar.
  const n = Math.max(a0.length, b0.length)
  const ra = resampleRingN(a0, n)
  const rb = resampleRingN(b0, n)
  if (!ra || !rb) return null
  return { ringBase: rotateRingBestMatch(ra, rb), ringTop: rb }
}

/**
 * Losas Z solo para hit-test / booleanos. El dibujo usa cutDraw/loftDraw (sin abanico).
 */
function loftBandCells(ringA, ringB, z0, z1, bands = 32) {
  const cells = []
  if ((!ringA || ringA.length < 3) && (!ringB || ringB.length < 3)) return cells
  const zLo = Math.min(z0, z1)
  const zHi = Math.max(z0, z1)
  if (!(zHi > zLo + 1e-12)) return cells
  const a = ringA && ringA.length >= 3 ? ringA : ringB
  const b = ringB && ringB.length >= 3 ? ringB : ringA
  const n = Math.max(a.length, b.length, 4)
  const ra = resampleRingN(a, n)
  const rb = resampleRingN(b, n)
  if (!ra || !rb) return cells
  for (let i = 0; i < bands; i += 1) {
    const t0 = i / bands
    const t1 = (i + 1) / bands
    const mid = (t0 + t1) / 2
    const zA = zLo + (zHi - zLo) * t0
    const zB = zLo + (zHi - zLo) * t1
    const ring = ra.map((p, idx) => ({
      x: p.x + (rb[idx].x - p.x) * mid,
      y: p.y + (rb[idx].y - p.y) * mid,
    }))
    if (Math.abs(ringAreaM2(ring)) < 1e-12) continue
    cells.push({ ring, holes: [], z0: Math.min(zA, zB), z1: Math.max(zA, zB) })
  }
  return cells
}

/**
 * Celdas de trabajo para Cortar: si el sólido ya tiene cutDraw/loftDraw
 * tipo cuchillo, usar esos segmentos (pocos) en lugar de las losas Z densas.
 */
function cellsForKnifeCut(solid) {
  const knifeOnly = (knifeLoftSegments(solid) || []).filter((s) => s?.knifeCut)
  const segs = coalesceKnifeDrawSegs(knifeOnly)
  if (!segs.length) return solid.cells || []
  return segs.map((s) => ({
    ring: (s.ringBase || []).map((p) => ({ ...p })),
    ringLoftTop: (s.ringTop || []).map((p) => ({ ...p })),
    holes: [],
    z0: Number(s.z0),
    z1: Number(s.z1),
  }))
}

function cellRingAtZ(cell, z) {
  const lo = Math.min(Number(cell.z0) || 0, Number(cell.z1) || 0)
  const hi = Math.max(Number(cell.z0) || 0, Number(cell.z1) || 0)
  const top = cell.ringLoftTop
  if (!top || !cell.ring || ringsAlmostEqual(cell.ring, top)) {
    return (cell.ring || []).map((p) => ({ ...p }))
  }
  const t = hi > lo + 1e-12 ? (z - lo) / (hi - lo) : 0
  const aligned = alignCutRings(cell.ring, top)
  if (!aligned) return (cell.ring || []).map((p) => ({ ...p }))
  return aligned.ringBase.map((p, i) => ({
    x: p.x + (aligned.ringTop[i].x - p.x) * t,
    y: p.y + (aligned.ringTop[i].y - p.y) * t,
  }))
}

/**
 * Corte diagonal / en esquina en alzado — plano tipo cuchillo.
 * Fuera del tramo Z: prisma entero. En el tramo: un solo segmento loft (cara plana),
 * dibujado vía cutDraw/loftDraw; celdas en bandas solo para geom. interna.
 */
function sliceSolidDiagonalElevation(solid, a, b, viewId) {
  const leftCells = []
  const rightCells = []
  const leftSegs = []
  const rightSegs = []
  const dy = b.y - a.y
  const alongAtCy = (cy) => {
    if (Math.abs(dy) < 1e-12) return a.x
    const t = (cy - a.y) / dy
    return a.x + (b.x - a.x) * t
  }
  const alongAtZ = (zM) => alongAtCy(cotaToWorldZ(zM, 0))

  const zLineLo = Math.min(worldZToCota(a.y, 0), worldZToCota(b.y, 0))
  const zLineHi = Math.max(worldZToCota(a.y, 0), worldZToCota(b.y, 0))

  const workCells = cellsForKnifeCut(solid)
  for (const cell of workCells) {
    const lo = Math.min(Number(cell.z0) || 0, Number(cell.z1) || 0)
    const hi = Math.max(Number(cell.z0) || 0, Number(cell.z1) || 0)
    if (!(hi > lo + 1e-12)) continue

    const z1c = Math.min(Math.max(zLineLo, lo), hi)
    const z2c = Math.min(Math.max(zLineHi, lo), hi)

    const pushWhole = (z0, z1) => {
      if (!(z1 > z0 + 1e-12)) return
      const along = alongAtZ((z0 + z1) / 2)
      const ringAt = cellRingAtZ(cell, (z0 + z1) / 2)
      const probe = { ring: ringAt, holes: cell.holes || [], z0: 0, z1: 1 }
      const keepL = clipRingByAlong(probe, along, viewId, 1)
      const slab = {
        ring: ringAt.map((p) => ({ ...p })),
        holes: (cell.holes || []).map((h) => h.map((p) => ({ ...p }))),
        z0,
        z1,
      }
      const ring = simplifyRingXY(ringAt) || ringAt.map((p) => ({ ...p }))
      const seg = { ringBase: ring, ringTop: ring.map((p) => ({ ...p })), z0, z1 }
      if (keepL && Math.abs(ringAreaM2(keepL)) > 1e-10) {
        leftCells.push(slab)
        leftSegs.push(seg)
      } else {
        rightCells.push(slab)
        rightSegs.push({
          ringBase: ring.map((p) => ({ ...p })),
          ringTop: ring.map((p) => ({ ...p })),
          z0,
          z1,
        })
      }
    }

    if (z1c > lo + 1e-9) pushWhole(lo, z1c)
    if (hi > z2c + 1e-9) pushWhole(z2c, hi)

    // Tramo del corte: un segmento loft = una cara de corte plana (sin bandas en dibujo).
    if (z2c > z1c + 1e-9) {
      const along1 = alongAtZ(z1c)
      const along2 = alongAtZ(z2c)
      const probe1 = { ring: cellRingAtZ(cell, z1c), holes: cell.holes || [], z0: 0, z1: 1 }
      const probe2 = { ring: cellRingAtZ(cell, z2c), holes: cell.holes || [], z0: 0, z1: 1 }
      const ringL1 = clipRingByAlongOrEdge(probe1, along1, viewId, 1)
      const ringL2 = clipRingByAlongOrEdge(probe2, along2, viewId, 1)
      const ringR1 = clipRingByAlongOrEdge(probe1, along1, viewId, -1)
      const ringR2 = clipRingByAlongOrEdge(probe2, along2, viewId, -1)
      const alignedL = alignCutRings(ringL1, ringL2)
      const alignedR = alignCutRings(ringR1, ringR2)
      if (alignedL) {
        leftSegs.push({ ...alignedL, z0: z1c, z1: z2c })
        leftCells.push(...loftBandCells(ringL1, ringL2, z1c, z2c))
      }
      if (alignedR) {
        rightSegs.push({ ...alignedR, z0: z1c, z1: z2c })
        rightCells.push(...loftBandCells(ringR1, ringR2, z1c, z2c))
      }
    }
  }
  if (!leftCells.length || !rightCells.length) {
    return { ok: false, error: CUT_SOLID_MSG.noThrough }
  }
  const vOrig = solidVolumeM3(solid)
  const vL = integrateElevationSideVolume(solid, alongAtZ, viewId, 1)
  const vR2 = integrateElevationSideVolume(solid, alongAtZ, viewId, -1)
  const useL = Math.abs(vL + (vOrig - vL) - vOrig) <= Math.abs((vOrig - vR2) + vR2 - vOrig)
    ? vL
    : (vOrig - vR2)
  return solidsFromSplitCells(
    solid,
    leftCells,
    rightCells,
    [useL, vOrig - useL],
    leftSegs,
    rightSegs,
  )
}

/**
 * Corta un sólido con una línea en la vista activa (plano ⊥ a la vista).
 * Equivalente a Sustraer cada región del otro lado del plano (boolean difference).
 * a,b = puntos de lienzo (OSNAP o extremos de línea dibujada).
 */
export function sliceSolidByViewLine(solid, a, b, viewId = 'top') {
  if (!solid?.cells?.length) return { ok: false, error: 'Seleccione un sólido.' }
  if (!a || !b) return { ok: false, error: 'Trace la línea de corte.' }
  const id = normalizeViewId(viewId)
  if (!isEsquema3dDrawView(id)) {
    return { ok: false, error: 'Cambie a una vista plana para cortar.' }
  }
  if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-6) {
    return { ok: false, error: CUT_SOLID_MSG.tooShort }
  }
  return sliceSolidViaSubtract(solid, a, b, id)
}

/** AABB 2D de un sólido en XY (para hit-test simple en vista superior). */
export function solidXyBounds(solid) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const cell of solid?.cells || []) {
    for (const p of cell.ring || []) {
      minX = Math.min(minX, p.x)
      minY = Math.min(minY, p.y)
      maxX = Math.max(maxX, p.x)
      maxY = Math.max(maxY, p.y)
    }
  }
  if (!Number.isFinite(minX)) return null
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

export function pointInSolidXy(solid, x, y) {
  const bb = solidXyBounds(solid)
  if (!bb) return false
  if (x < bb.x || y < bb.y || x > bb.x + bb.w || y > bb.y + bb.h) return false
  // Ray cast against first cell rings (approx for selection)
  for (const cell of solid.cells || []) {
    if (pointInRing(x, y, cell.ring)) {
      let inHole = false
      for (const hole of cell.holes || []) {
        if (pointInRing(x, y, hole)) inHole = true
      }
      if (!inHole) return true
    }
  }
  return false
}

function pointInRing(x, y, ring) {
  const pts = ring || []
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const xi = pts[i].x
    const yi = pts[i].y
    const xj = pts[j].x
    const yj = pts[j].y
    const intersect = ((yi > y) !== (yj > y))
      && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi)
    if (intersect) inside = !inside
  }
  return inside
}

/** Hex #rgb/#rrggbb → rgba() con alpha. */
export function solidColorToRgba(color, alpha = 0.18, fallback = '#0f766e') {
  const raw = String(color || fallback).trim()
  const m3 = raw.match(/^#([0-9a-fA-F]{3})$/)
  const m6 = raw.match(/^#([0-9a-fA-F]{6})$/)
  let r = 15
  let g = 118
  let b = 110
  if (m6) {
    r = parseInt(m6[1].slice(0, 2), 16)
    g = parseInt(m6[1].slice(2, 4), 16)
    b = parseInt(m6[1].slice(4, 6), 16)
  } else if (m3) {
    r = parseInt(m3[1][0] + m3[1][0], 16)
    g = parseInt(m3[1][1] + m3[1][1], 16)
    b = parseInt(m3[1][2] + m3[1][2], 16)
  } else {
    const rgba = raw.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i)
    if (rgba) {
      r = Number(rgba[1])
      g = Number(rgba[2])
      b = Number(rgba[3])
    }
  }
  const a = Math.min(1, Math.max(0, Number(alpha) || 0))
  return `rgba(${r},${g},${b},${a})`
}

/** Centroide XY aproximado (bounds) de un sólido. */
export function solidCentroidXy(solid) {
  const bb = solidXyBounds(solid)
  if (!bb) return null
  return { x: bb.x + bb.w / 2, y: bb.y + bb.h / 2 }
}

/**
 * True si `inner` queda contenido en planta (y con solape de cotas) dentro de `outer`.
 * Usado para dibujar el interno con líneas ocultas.
 */
export function isSolidNestedIn(inner, outer) {
  if (!inner || !outer || inner.id === outer.id) return false
  const c = solidCentroidXy(inner)
  if (!c || !pointInSolidXy(outer, c.x, c.y)) return false
  const bbIn = solidXyBounds(inner)
  const bbOut = solidXyBounds(outer)
  if (!bbIn || !bbOut) return false
  if ((bbOut.w * bbOut.h) <= (bbIn.w * bbIn.h) * 1.001) return false
  let z0i = Infinity
  let z1i = -Infinity
  let z0o = Infinity
  let z1o = -Infinity
  for (const cell of inner.cells || []) {
    z0i = Math.min(z0i, Number(cell.z0) || 0, Number(cell.z1) || 0)
    z1i = Math.max(z1i, Number(cell.z0) || 0, Number(cell.z1) || 0)
  }
  for (const cell of outer.cells || []) {
    z0o = Math.min(z0o, Number(cell.z0) || 0, Number(cell.z1) || 0)
    z1o = Math.max(z1o, Number(cell.z0) || 0, Number(cell.z1) || 0)
  }
  return z1i > z0o - 1e-9 && z0i < z1o + 1e-9
}

/** True si el sólido está dentro de algún otro de la lista. */
export function solidIsInternal(solid, solids) {
  return (solids || []).some((o) => isSolidNestedIn(solid, o))
}

function signedProjectedArea(pts) {
  let a = 0
  const n = pts?.length || 0
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n
    a += pts[i].x * pts[j].y - pts[j].x * pts[i].y
  }
  return a
}

function edgeKey(a, b) {
  const ax = a.x.toFixed(2)
  const ay = a.y.toFixed(2)
  const bx = b.x.toFixed(2)
  const by = b.y.toFixed(2)
  return ax < bx || (ax === bx && ay <= by)
    ? `${ax},${ay}|${bx},${by}`
    : `${bx},${by}|${ax},${ay}`
}

/**
 * Estilo de dibujo técnico 3D (píxeles de pantalla fijos).
 * Independiente del zoom / escala de exportación.
 */
export const SOLID3D_STYLE = Object.freeze({
  visiblePx: 1.45,
  /** Punteado occulto: un poco más grueso y contraste para que se lea sobre el fill. */
  hiddenPx: 1.35,
  selectedPx: 2.6,
  /** Halo luminoso externo al contorno de selección (px pantalla). */
  selectedGlowPx: 7.5,
  dashOnPx: 5.0,
  dashOffPx: 3.2,
  fillAlpha: 0.30,
  fillAlphaNested: 0.24,
  labelRPx: 10,
  labelFontPx: 12,
})

function parseRgb(color, fallback = '#0f766e') {
  const raw = String(color || fallback).trim()
  const m6 = raw.match(/^#([0-9a-fA-F]{6})$/)
  const m3 = raw.match(/^#([0-9a-fA-F]{3})$/)
  let r = 15
  let g = 118
  let b = 110
  if (m6) {
    r = parseInt(m6[1].slice(0, 2), 16)
    g = parseInt(m6[1].slice(2, 4), 16)
    b = parseInt(m6[1].slice(4, 6), 16)
  } else if (m3) {
    r = parseInt(m3[1][0] + m3[1][0], 16)
    g = parseInt(m3[1][1] + m3[1][1], 16)
    b = parseInt(m3[1][2] + m3[1][2], 16)
  } else {
    const rgba = raw.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i)
    if (rgba) {
      r = Number(rgba[1])
      g = Number(rgba[2])
      b = Number(rgba[3])
    }
  }
  return { r, g, b }
}

function mixRgb({ r, g, b }, factor) {
  const f = Math.min(1, Math.max(0, factor))
  return {
    r: Math.round(r * f),
    g: Math.round(g * f),
    b: Math.round(b * f),
  }
}

function rgbCss({ r, g, b }) {
  return `rgb(${r},${g},${b})`
}

/**
 * Factores de tono por cara (misma asignación en todos los sólidos).
 * >1 aclara hacia blanco; <1 oscurece. Superior la más clara, inferior la más oscura.
 */
export const FACE_TONE_FACTOR = Object.freeze({
  top: 1.38,
  bottom: 0.48,
  front: 1.0,
  back: 0.72,
  left: 0.86,
  right: 1.14,
})

/**
 * Tono gradual según normal world (nx, ny, nz).
 * Caras curvas (cilindros): interpolación suave entre las 4 laterales + top/bottom.
 */
export function faceToneFactorFromNormal(nx, ny, nz) {
  const len = Math.hypot(nx, ny, nz) || 1
  const x = nx / len
  const y = ny / len
  const z = nz / len
  if (z > 0.85) return FACE_TONE_FACTOR.top
  if (z < -0.85) return FACE_TONE_FACTOR.bottom
  // Laterales: pesos por proyección sobre ejes de cara.
  const wFront = Math.max(0, -y)
  const wBack = Math.max(0, y)
  const wLeft = Math.max(0, -x)
  const wRight = Math.max(0, x)
  const sum = wFront + wBack + wLeft + wRight || 1
  let f = (
    FACE_TONE_FACTOR.front * wFront
    + FACE_TONE_FACTOR.back * wBack
    + FACE_TONE_FACTOR.left * wLeft
    + FACE_TONE_FACTOR.right * wRight
  ) / sum
  // Ligera influencia de la inclinación hacia top/bottom.
  if (z > 0) f = f + (FACE_TONE_FACTOR.top - f) * (z * z * 0.35)
  else if (z < 0) f = f + (FACE_TONE_FACTOR.bottom - f) * (z * z * 0.35)
  return f
}

/** Aclara (factor>1) u oscurece (factor<1) el color base del sólido. */
export function shadeSolidColorRgb(color, factor = 1) {
  const base = parseRgb(color)
  const f = Number(factor)
  if (!Number.isFinite(f) || Math.abs(f - 1) < 1e-6) return base
  if (f >= 1) {
    const lift = Math.min(1, Math.max(0, (f - 1) * 1.2))
    return {
      r: Math.round(base.r + (255 - base.r) * lift),
      g: Math.round(base.g + (255 - base.g) * lift),
      b: Math.round(base.b + (255 - base.b) * lift),
    }
  }
  return mixRgb(base, Math.max(0.15, f))
}

export function solidFaceFillRgba(color, faceTone, alpha) {
  const rgb = shadeSolidColorRgb(color, faceTone)
  const a = Math.min(1, Math.max(0, Number(alpha) || 0))
  return `rgba(${rgb.r},${rgb.g},${rgb.b},${a})`
}

export function solidFaceFillStyle(ctx, solid, faceTone, alpha, opts = {}) {
  const color = solid?.color || opts.baseColor || '#0f766e'
  if (opts.texturesEnabled !== false && solid?.textureId && ctx) {
    const pat = resolveSolidTextureFillStyle(ctx, solid, faceTone, opts)
    if (pat) return pat
  }
  return solidFaceFillRgba(color, faceTone, alpha)
}

/** Arista visible: tono oscuro del color del sólido. */
export function solidEdgeStrokeColor(color, selected = false) {
  if (selected) return '#38bdf8'
  return rgbCss(mixRgb(parseRgb(color), 0.42))
}

/** Contorno luminoso de selección (cálculo / clic en lista). */
export function solidSelectedGlowColor() {
  return 'rgba(56,189,248,0.45)'
}

/** Arista oculta: tono oscuro-medio del color del sólido (legible sobre fill translúcido). */
export function solidHiddenStrokeColor(color) {
  return rgbCss(mixRgb(parseRgb(color), 0.48))
}

/**
 * Grosor en unidades del ctx para obtener `px` píxeles de pantalla.
 * `pixelScale` = escala actual del transform (zoom del editor o scale del export).
 */
export function solidLineWidthWorld(px, pixelScale = 1) {
  const s = Math.max(Number(pixelScale) || 1, 0.05)
  return Math.max(0.35, (Number(px) || 1) / s)
}

/**
 * Ejes propios de la huella en planta (metros): L a lo largo de la arista
 * principal, e perpendicular. No usa la caja AABB alineada al plano.
 * @returns {{ L:number, e:number, dirL:{x:number,y:number}, dirE:{x:number,y:number}, minL:number, minE:number }|null}
 */
export function solidPlantLocalAxesM(solid) {
  const cells = solid?.cells || []
  if (!cells.length) return null
  let bestRing = null
  let bestA = 0
  const allPts = []
  for (const c of cells) {
    const ringRaw = c.ring || []
    const pts = []
    for (const p of ringRaw) {
      const x = worldToMeters(p.x)
      const y = worldToMeters(p.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue
      const cur = { x, y }
      allPts.push(cur)
      if (!pts.length || Math.hypot(x - pts[pts.length - 1].x, y - pts[pts.length - 1].y) > 1e-9) {
        pts.push(cur)
      }
    }
    if (pts.length >= 3) {
      const a0 = pts[0]
      const b0 = pts[pts.length - 1]
      if (Math.hypot(a0.x - b0.x, a0.y - b0.y) < 1e-9) pts.pop()
    }
    if ((c.holes || []).length) continue
    const a = Math.abs(polygonAreaM2(ringRaw))
    if (a > bestA && pts.length >= 3) {
      bestA = a
      bestRing = pts
    }
  }
  const edgePts = bestRing && bestRing.length >= 3 ? bestRing : allPts
  if (edgePts.length < 3 || allPts.length < 3) return null

  let bestLen = 0
  let ux = 1
  let uy = 0
  for (let i = 0; i < edgePts.length; i += 1) {
    const a = edgePts[i]
    const b = edgePts[(i + 1) % edgePts.length]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len = Math.hypot(dx, dy)
    if (len > bestLen) {
      bestLen = len
      const inv = len > 1e-12 ? 1 / len : 1
      ux = dx * inv
      uy = dy * inv
    }
  }
  const vx = -uy
  const vy = ux
  let minU = Infinity
  let maxU = -Infinity
  let minV = Infinity
  let maxV = -Infinity
  for (const p of allPts) {
    const u = p.x * ux + p.y * uy
    const v = p.x * vx + p.y * vy
    minU = Math.min(minU, u)
    maxU = Math.max(maxU, u)
    minV = Math.min(minV, v)
    maxV = Math.max(maxV, v)
  }
  let L = maxU - minU
  let e = maxV - minV
  if (!(L > 1e-9) || !(e > 1e-9)) return null
  let dirL = { x: ux, y: uy }
  let dirE = { x: vx, y: vy }
  let minL = minU
  let minE = minV
  // Convención: L = lado largo de la huella; e = el corto (espesor de muro).
  if (e > L) {
    const tmp = L
    L = e
    e = tmp
    dirL = { x: vx, y: vy }
    dirE = { x: ux, y: uy }
    minL = minV
    minE = minU
  }
  return { L, e, dirL, dirE, minL, minE }
}

/**
 * Medidas máximas en planta (m) y altura por cotas.
 * En ejes propios del sólido (no AABB del plano).
 * Cilindros (elipse circular analítica): long=anch=diámetro.
 */
export function solidFootprintDimsM(solid) {
  const cells = solid?.cells || []
  if (!cells.length) return { longM: 0, anchM: 0, heightM: 0, isCylinder: false }
  let z0 = Infinity
  let z1 = -Infinity
  for (const c of cells) {
    z0 = Math.min(z0, Number(c.z0) || 0, Number(c.z1) || 0)
    z1 = Math.max(z1, Number(c.z0) || 0, Number(c.z1) || 0)
  }
  const heightM = Math.max(0, z1 - z0)
  if (cells.length === 1 && cells[0].analytic?.type === 'ellipse') {
    const rx = Math.abs(cells[0].analytic.rxM)
    const ry = Math.abs(cells[0].analytic.ryM)
    const circ = Math.abs(rx - ry) < 1e-9
    if (circ) return { longM: rx * 2, anchM: rx * 2, heightM, isCylinder: true }
    return { longM: rx * 2, anchM: ry * 2, heightM, isCylinder: false }
  }
  if (cells.length === 1 && cells[0].analytic?.type === 'rect') {
    return {
      longM: Math.abs(cells[0].analytic.wM),
      anchM: Math.abs(cells[0].analytic.hM),
      heightM,
      isCylinder: false,
    }
  }
  const local = solidPlantLocalAxesM(solid)
  if (local) {
    return {
      longM: local.L,
      anchM: local.e,
      heightM,
      isCylinder: false,
    }
  }
  const bb = solidXyBounds(solid)
  if (!bb) return { longM: 0, anchM: 0, heightM, isCylinder: false }
  return {
    longM: worldToMeters(Math.abs(bb.w)),
    anchM: worldToMeters(Math.abs(bb.h)),
    heightM,
    isCylinder: false,
  }
}

/**
 * Cilindro / prisma elíptico extruido en perfil: caras y aristas lisas.
 */
function drawEllipseTubeSolid(ctx, solid, opts) {
  const pd = solid.profileDraw
  if (!pd || !ctx) return
  const {
    viewId, cotaRefM, orbit, base, fillAlpha, strokeVis, strokeHid,
    lwVis, lwHid, lwGlow, glowColor, dash,
    doFills, doEdgesVis, doEdgesHid, flatElev, elevTone,
  } = opts
  const mesh = ellipseTubeMesh(pd, { viewId, cotaRefM, orbit })
  if (doFills) {
    const faces = [...mesh.faces].sort((a, b) => a.depth - b.depth)
    const paint = flatElev ? faces.filter((f) => f.front) : faces
    for (const f of paint) {
      let tone = FACE_TONE_FACTOR.front
      if (flatElev) tone = elevTone
      else if (f.kind === 'cap') {
        tone = f.tone === 'capA' ? FACE_TONE_FACTOR.front : FACE_TONE_FACTOR.back
      } else if (f.toneCurved) {
        tone = faceToneFactorFromNormal(f.nx || 0, 0, f.nz || 0)
      }
      ctx.fillStyle = solidFaceFillStyle(ctx, solid, tone, fillAlpha, {
        baseColor: base,
        texturesEnabled: opts.texturesEnabled,
      })
      pathRing(ctx, f.pts)
      ctx.fill()
    }
  }
  const edgeVotes = new Map()
  for (const e of mesh.edges) {
    const k = edgeKey(e.a, e.b)
    let slot = edgeVotes.get(k)
    if (!slot) {
      slot = { a: e.a, b: e.b, frontVotes: 0, backVotes: 0 }
      edgeVotes.set(k, slot)
    }
    if (e.front) slot.frontVotes += 1
    else slot.backVotes += 1
  }
  if (doEdgesVis) {
    for (const e of edgeVotes.values()) {
      const hidden = e.frontVotes === 0 && e.backVotes > 0
      if (hidden) continue
      if (glowColor && lwGlow) {
        ctx.strokeStyle = glowColor
        ctx.lineWidth = lwGlow
        ctx.setLineDash([])
        ctx.beginPath()
        ctx.moveTo(e.a.x, e.a.y)
        ctx.lineTo(e.b.x, e.b.y)
        ctx.stroke()
      }
      ctx.strokeStyle = strokeVis
      ctx.lineWidth = lwVis
      ctx.setLineDash([])
      ctx.beginPath()
      ctx.moveTo(e.a.x, e.a.y)
      ctx.lineTo(e.b.x, e.b.y)
      ctx.stroke()
    }
  }
  if (doEdgesHid) {
    for (const e of edgeVotes.values()) {
      const hidden = e.frontVotes === 0 && e.backVotes > 0
      if (!hidden) continue
      ctx.strokeStyle = strokeHid
      ctx.lineWidth = lwHid
      ctx.setLineDash(dash)
      ctx.beginPath()
      ctx.moveTo(e.a.x, e.a.y)
      ctx.lineTo(e.b.x, e.b.y)
      ctx.stroke()
    }
  }
}

/** Contornos lisos de huecos curvos (sobre el sólido booleano). */
function strokeCurveHoles(ctx, solid, {
  viewId, cotaRefM, orbit, strokeVis, lwVis, doEdgesVis,
}) {
  const holes = solid?.curveHoles || []
  if (!holes.length || !doEdgesVis) return
  for (const h of holes) {
    let ring = null
    if (h.kind === 'ellipse_tube') {
      ring = ellipseTubeHoleOutline(h, { viewId, cotaRefM, orbit })
    } else if (h.kind === 'ellipse_xy') {
      const z = (Number(h.z0) + Number(h.z1)) / 2
      const n = Math.max(24, Math.floor(h.segments || CIRCLE_SEGMENTS))
      const pts = []
      for (let i = 0; i < n; i += 1) {
        const t = (i / n) * Math.PI * 2
        pts.push(projectPt(
          { x: h.cx + Math.cos(t) * h.rx, y: h.cy + Math.sin(t) * h.ry },
          z,
          viewId,
          cotaRefM,
          orbit,
        ))
      }
      ring = pts
    }
    if (!ring?.length) continue
    pathRing(ctx, ring)
    ctx.strokeStyle = strokeVis
    ctx.lineWidth = lwVis
    ctx.setLineDash([])
    ctx.stroke()
  }
}

/** Huecos lisos (proyección) para relleno evenodd en alzados. */
function smoothHolesForDraw(solid, viewId, cotaRefM, orbit) {
  const out = []
  for (const h of solid?.curveHoles || []) {
    if (h.kind === 'ellipse_tube') {
      const ring = ellipseTubeHoleOutline(h, { viewId, cotaRefM, orbit })
      if (ring?.length >= 3) out.push(ring)
    } else if (h.kind === 'ellipse_xy') {
      const z = (Number(h.z0) + Number(h.z1)) / 2
      const n = Math.max(24, Math.floor(h.segments || CIRCLE_SEGMENTS))
      const pts = []
      for (let i = 0; i < n; i += 1) {
        const t = (i / n) * Math.PI * 2
        pts.push(projectPt(
          { x: h.cx + Math.cos(t) * h.rx, y: h.cy + Math.sin(t) * h.ry },
          z,
          viewId,
          cotaRefM,
          orbit,
        ))
      }
      if (pts.length >= 3) out.push(pts)
    }
  }
  return out
}

/**
 * Dibuja un sólido con reglas de dibujo técnico:
 * - Caras con color + transparencia ligera (internos también, se leen a través).
 * - Aristas visibles: continua fina, tono oscuro del color.
 * - Aristas ocultas: punteada fina de trazos cortos, tono medio del color.
 * Grosores en píxeles de pantalla vía `pixelScale` (no dependen del zoom aparente).
 */
export function drawSolid3d(ctx, solid, {
  viewId = 'top',
  cotaRefM = 0,
  selected = false,
  zoom = 1,
  pixelScale = null,
  orbit = null,
  solids = null,
  nested = null,
  pass = 'all', // 'fills' | 'edges' | 'edges-visible' | 'edges-hidden' | 'all'
  texturesEnabled = true,
} = {}) {
  if (!ctx || !solid?.cells?.length) return
  const base = solid.color || '#0f766e'
  const strokeVis = solidEdgeStrokeColor(base, selected)
  const strokeHid = solidHiddenStrokeColor(base)
  const isNested = nested != null ? !!nested : solidIsInternal(solid, solids)
  const fillAlpha = isNested ? SOLID3D_STYLE.fillAlphaNested : SOLID3D_STYLE.fillAlpha
  const useOrbit = !!(orbit && Number.isFinite(orbit.yaw) && Number.isFinite(orbit.pitch))
  const flatTop = !useOrbit && viewId === 'top'
  const flatBottom = !useOrbit && viewId === 'bottom'
  const flatElevId = !useOrbit ? normalizeViewId(viewId) : null
  const flatElev = flatElevId === 'front' || flatElevId === 'back'
    || flatElevId === 'left' || flatElevId === 'side' || flatElevId === 'right'
  let elevTone = FACE_TONE_FACTOR.front
  if (flatElevId === 'back') elevTone = FACE_TONE_FACTOR.back
  else if (flatElevId === 'left' || flatElevId === 'side') elevTone = FACE_TONE_FACTOR.left
  else if (flatElevId === 'right') elevTone = FACE_TONE_FACTOR.right
  // pixelScale = escala del transform del ctx; si no viene, usar zoom del editor.
  const pScale = Math.max(Number(pixelScale != null ? pixelScale : zoom) || 1, 0.05)
  const lwVis = solidLineWidthWorld(
    selected ? SOLID3D_STYLE.selectedPx : SOLID3D_STYLE.visiblePx,
    pScale,
  )
  const lwGlow = selected
    ? solidLineWidthWorld(SOLID3D_STYLE.selectedGlowPx, pScale)
    : 0
  const glowColor = selected ? solidSelectedGlowColor() : null
  const lwHid = solidLineWidthWorld(SOLID3D_STYLE.hiddenPx, pScale)
  const dash = [
    solidLineWidthWorld(SOLID3D_STYLE.dashOnPx, pScale),
    solidLineWidthWorld(SOLID3D_STYLE.dashOffPx, pScale),
  ]
  const doFills = pass === 'all' || pass === 'fills'
  const doEdgesVis = pass === 'all' || pass === 'edges' || pass === 'edges-visible'
  const doEdgesHid = pass === 'all' || pass === 'edges' || pass === 'edges-hidden'
  const doEdges = doEdgesVis || doEdgesHid

  ctx.save()
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  // Tubo elíptico / cilindro de perfil: malla lisa (no losas Z escalonadas).
  if (solid.profileDraw?.kind === 'ellipse_tube') {
    drawEllipseTubeSolid(ctx, solid, {
      viewId,
      cotaRefM,
      selected,
      base,
      texturesEnabled,
      fillAlpha,
      strokeVis,
      strokeHid,
      lwVis,
      lwHid,
      lwGlow,
      glowColor,
      dash,
      doFills,
      doEdgesVis,
      doEdgesHid,
      flatElev,
      elevTone,
      orbit,
    })
    ctx.setLineDash([])
    ctx.restore()
    return
  }

  // Vista superior/inferior ortográfica: un solo plano → tono de esa cara.
  if (flatTop || flatBottom) {
    const planeTone = flatTop ? FACE_TONE_FACTOR.top : FACE_TONE_FACTOR.bottom
    const fill = solidFaceFillStyle(ctx, solid, planeTone, fillAlpha, { baseColor: base, texturesEnabled })
    // Solevado / corte cuchillo: anillos base/tapa (no bandas internas).
    const loftSegsFlat = knifeLoftSegments(solid)
    if (loftSegsFlat?.length) {
      for (const loftFlat of loftSegsFlat) {
        if (!loftFlat?.ringBase?.length) continue
        const ringsToDraw = [
          flatTop ? (loftFlat.ringTop || loftFlat.ringBase) : loftFlat.ringBase,
          flatTop ? loftFlat.ringBase : (loftFlat.ringTop || loftFlat.ringBase),
        ].filter((r, i, arr) => r && (i === 0 || r !== arr[0]))
        const zPlane = flatTop
          ? Math.max(Number(loftFlat.z0) || 0, Number(loftFlat.z1) || 0)
          : Math.min(Number(loftFlat.z0) || 0, Number(loftFlat.z1) || 0)
        for (const worldRing of ringsToDraw) {
          const ring = worldRing.map((p) => projectPt(p, zPlane, viewId, cotaRefM, orbit))
          if (doFills) {
            pathRing(ctx, ring)
            ctx.fillStyle = fill
            ctx.fill()
          }
          if (doEdgesVis) {
            if (glowColor && lwGlow) {
              pathRing(ctx, ring)
              ctx.strokeStyle = glowColor
              ctx.lineWidth = lwGlow
              ctx.setLineDash([])
              ctx.stroke()
            }
            pathRing(ctx, ring)
            ctx.strokeStyle = strokeVis
            ctx.lineWidth = lwVis
            ctx.setLineDash([])
            ctx.stroke()
          }
        }
      }
      ctx.setLineDash([])
      ctx.restore()
      return
    }
    for (const cell of solid.cells) {
      const zPlane = flatTop
        ? Math.max(cell.z0, cell.z1)
        : Math.min(cell.z0, cell.z1)
      const ring = (cell.ring || []).map((p) => projectPt(p, zPlane, viewId, cotaRefM, orbit))
      const holes = (cell.holes || []).map((hole) => (
        hole.map((p) => projectPt(p, zPlane, viewId, cotaRefM, orbit))
      ))
      if (doFills) {
        pathRingWithHoles(ctx, ring, holes)
        ctx.fillStyle = fill
        ctx.fill('evenodd')
      }
      if (doEdgesVis) {
        if (glowColor && lwGlow) {
          pathRing(ctx, ring)
          ctx.strokeStyle = glowColor
          ctx.lineWidth = lwGlow
          ctx.setLineDash([])
          ctx.stroke()
        }
        pathRing(ctx, ring)
        ctx.strokeStyle = strokeVis
        ctx.lineWidth = lwVis
        ctx.setLineDash([])
        ctx.stroke()
      }
      if (doEdgesHid) {
        for (const hole of holes) {
          pathRing(ctx, hole)
          ctx.strokeStyle = strokeHid
          ctx.lineWidth = lwHid
          ctx.setLineDash(dash)
          ctx.stroke()
        }
      }
    }
    ctx.setLineDash([])
    ctx.restore()
    return
  }

  // Alzados e iso: caras reales (con recortes/huecos de Sustraer), no AABB opaco.
  // flatElev / elevTone ya calculados arriba (también para profileDraw).

  const facePolys = []
  const faceWithHoles = []
  const edgeMap = new Map()
  const smoothHoleRings = smoothHolesForDraw(solid, viewId, cotaRefM, orbit)

  // Solevado / corte tipo cuchillo: prisma(s) base→tapa sin trama de bandas Z.
  const loftSegments = knifeLoftSegments(solid)
  if (loftSegments?.length) {
    const addEdgeLoft = (pa, pb, front) => {
      const k = edgeKey(pa, pb)
      let e = edgeMap.get(k)
      if (!e) {
        e = { a: pa, b: pb, frontVotes: 0, backVotes: 0 }
        edgeMap.set(k, e)
      }
      if (front) e.frontVotes += 1
      else e.backVotes += 1
    }
    for (const loftDraw of loftSegments) {
      if (!loftDraw?.ringBase?.length || !loftDraw?.ringTop?.length) continue
      const zBottom = Math.min(Number(loftDraw.z0) || 0, Number(loftDraw.z1) || 0)
      const zTop = Math.max(Number(loftDraw.z0) || 0, Number(loftDraw.z1) || 0)
      const ringBot = loftDraw.ringBase.map((p) => projectPt(p, zBottom, viewId, cotaRefM, orbit))
      const ringTop = loftDraw.ringTop.map((p) => projectPt(p, zTop, viewId, cotaRefM, orbit))
      const skipVert = !!loftDraw.curved
      const knife = !!loftDraw.knifeCut
      const n = ringBot.length
      const lastDup = n > 1
        && Math.hypot(ringBot[0].x - ringBot[n - 1].x, ringBot[0].y - ringBot[n - 1].y) < 1e-6
      const edgeCount = lastDup ? n - 1 : n
      const wr = loftDraw.ringBase
      const cornerBot = knife ? ringCornerFlags(wr, edgeCount) : null
      const cornerTop = knife ? ringCornerFlags(loftDraw.ringTop, edgeCount) : null
      for (let i = 0; i < edgeCount; i += 1) {
        const j = (i + 1) % edgeCount
        if (!ringBot[i] || !ringTop[i] || !ringBot[j] || !ringTop[j]) continue
        const pts = [ringBot[i], ringBot[j], ringTop[j], ringTop[i]]
        const depth = pts.reduce((s, q) => s + (q.depth || 0), 0) / 4
        const front = signedProjectedArea(pts) < 0
        let tone = FACE_TONE_FACTOR.front
        if (wr[i] && wr[j]) {
          const ax = wr[j].x - wr[i].x
          const ay = wr[j].y - wr[i].y
          tone = faceToneFactorFromNormal(ay, -ax, 0)
        }
        facePolys.push({ pts, depth, front, tone })
        addEdgeLoft(ringBot[i], ringBot[j], front)
        addEdgeLoft(ringTop[j], ringTop[i], front)
        if (!skipVert) {
          // Corte cuchillo: verticales solo en esquinas reales (no en puntos
          // colineales del filo → evita abanico en la cara de corte).
          if (!knife || cornerBot?.[i] || cornerTop?.[i]) {
            addEdgeLoft(ringBot[i], ringTop[i], front)
          }
          if (!knife || cornerBot?.[j] || cornerTop?.[j]) {
            addEdgeLoft(ringBot[j], ringTop[j], front)
          }
        }
      }
      const topPts = ringTop.slice(0, edgeCount)
      const botPts = ringBot.slice(0, edgeCount)
      if (topPts.length >= 3) {
        const depth = topPts.reduce((s, q) => s + (q.depth || 0), 0) / topPts.length
        const front = signedProjectedArea(topPts) < 0
        facePolys.push({ pts: topPts, depth, front, tone: FACE_TONE_FACTOR.top })
        for (let i = 0; i < edgeCount; i += 1) {
          addEdgeLoft(topPts[i], topPts[(i + 1) % edgeCount], front)
        }
      }
      if (botPts.length >= 3) {
        const depth = botPts.reduce((s, q) => s + (q.depth || 0), 0) / botPts.length
        const front = signedProjectedArea(botPts) < 0
        facePolys.push({ pts: botPts, depth, front, tone: FACE_TONE_FACTOR.bottom })
        for (let i = 0; i < edgeCount; i += 1) {
          addEdgeLoft(botPts[i], botPts[(i + 1) % edgeCount], front)
        }
      }
    }
    // Pintar y salir (no recorrer celdas teseladas → sin abanico).
    if (doFills) {
      const allFaces = facePolys
        .map((f) => ({ ...f, kind: 'solid' }))
        .sort((a, b) => a.depth - b.depth)
      const facesToPaint = flatElev ? allFaces.filter((f) => f.front) : allFaces
      for (const f of facesToPaint) {
        const tone = flatElev ? elevTone : (f.tone ?? 1)
        ctx.fillStyle = solidFaceFillStyle(ctx, solid, tone, fillAlpha, { baseColor: base, texturesEnabled })
        pathRing(ctx, f.pts)
        ctx.fill()
      }
    }
    if (doEdgesVis) {
      for (const e of edgeMap.values()) {
        const hidden = e.frontVotes === 0 && e.backVotes > 0
        if (hidden) continue
        if (glowColor && lwGlow) {
          ctx.strokeStyle = glowColor
          ctx.lineWidth = lwGlow
          ctx.setLineDash([])
          ctx.beginPath()
          ctx.moveTo(e.a.x, e.a.y)
          ctx.lineTo(e.b.x, e.b.y)
          ctx.stroke()
        }
        ctx.strokeStyle = strokeVis
        ctx.lineWidth = lwVis
        ctx.setLineDash([])
        ctx.beginPath()
        ctx.moveTo(e.a.x, e.a.y)
        ctx.lineTo(e.b.x, e.b.y)
        ctx.stroke()
      }
    }
    if (doEdgesHid) {
      for (const e of edgeMap.values()) {
        const hidden = e.frontVotes === 0 && e.backVotes > 0
        if (!hidden) continue
        ctx.strokeStyle = strokeHid
        ctx.lineWidth = lwHid
        ctx.setLineDash(dash)
        ctx.beginPath()
        ctx.moveTo(e.a.x, e.a.y)
        ctx.lineTo(e.b.x, e.b.y)
        ctx.stroke()
      }
    }
    ctx.setLineDash([])
    ctx.restore()
    return
  }

  const addEdge = (pa, pb, front, flags = {}) => {
    const k = edgeKey(pa, pb)
    let e = edgeMap.get(k)
    if (!e) {
      e = { a: pa, b: pb, frontVotes: 0, backVotes: 0, _fromHole: false }
      edgeMap.set(k, e)
    }
    if (front) e.frontVotes += 1
    else e.backVotes += 1
    // Huecos: marcar para omitir aristas facetadas cuando hay curveHoles lisos
    // (evita franja de rayas en el borde circular).
    if (flags.fromHole) e._fromHole = true
  }

  const emitPrismFaces = (
    ringBot,
    ringTop,
    holesBot = [],
    holesTop = [],
    worldRing = null,
    zBottom = 0,
    zTop = 0,
    { skipTop = false, skipBottom = false, skipVerticals = false } = {},
  ) => {
    const n = ringBot.length
    const lastDup = n > 1
      && Math.hypot(ringBot[0].x - ringBot[n - 1].x, ringBot[0].y - ringBot[n - 1].y) < 1e-6
    const edgeCount = lastDup ? n - 1 : n
    const wr = worldRing || []

    for (let i = 0; i < edgeCount; i += 1) {
      const j = (i + 1) % edgeCount
      const pts = [ringBot[i], ringBot[j], ringTop[j], ringTop[i]]
      const depth = pts.reduce((s, q) => s + (q.depth || 0), 0) / 4
      const front = signedProjectedArea(pts) < 0
      let tone = FACE_TONE_FACTOR.front
      if (wr[i] && wr[j]) {
        const ax = wr[j].x - wr[i].x
        const ay = wr[j].y - wr[i].y
        // Normal outward aproximada en planta (perpendicular a la arista, Z=0 para pared).
        const nx = ay
        const ny = -ax
        tone = faceToneFactorFromNormal(nx, ny, 0)
      }
      facePolys.push({ pts, depth, front, tone })
      // Omitir aristas horizontales internas entre losas apiladas (evita rayas densas).
      if (!skipBottom) addEdge(ringBot[i], ringBot[j], front)
      if (!skipTop) addEdge(ringTop[j], ringTop[i], front)
      // Cilindros / losas intermedias: sin generatrices de teselado (solo contornos reales).
      if (!skipVerticals) {
        addEdge(ringBot[i], ringTop[i], front)
        addEdge(ringBot[j], ringTop[j], front)
      }
    }
    const topPts = ringTop.slice(0, edgeCount)
    const botPts = ringBot.slice(0, edgeCount)
    const holeTops = holesTop.map((h) => {
      const hn = h.length
      const dup = hn > 1 && Math.hypot(h[0].x - h[hn - 1].x, h[0].y - h[hn - 1].y) < 1e-6
      return h.slice(0, dup ? hn - 1 : hn)
    }).filter((h) => h.length >= 3)
    const holeBots = holesBot.map((h) => {
      const hn = h.length
      const dup = hn > 1 && Math.hypot(h[0].x - h[hn - 1].x, h[0].y - h[hn - 1].y) < 1e-6
      return h.slice(0, dup ? hn - 1 : hn)
    }).filter((h) => h.length >= 3)

    if (topPts.length >= 3 && !skipTop) {
      const depth = topPts.reduce((s, q) => s + (q.depth || 0), 0) / topPts.length
      const front = signedProjectedArea(topPts) < 0
      const tone = FACE_TONE_FACTOR.top
      if (holeTops.length) {
        faceWithHoles.push({ outer: topPts, holes: holeTops, depth, front, tone })
      } else {
        facePolys.push({ pts: topPts, depth, front, tone })
      }
      for (let i = 0; i < edgeCount; i += 1) {
        addEdge(topPts[i], topPts[(i + 1) % edgeCount], front)
      }
      for (const hole of holeTops) {
        for (let i = 0; i < hole.length; i += 1) {
          addEdge(hole[i], hole[(i + 1) % hole.length], front, { fromHole: true })
        }
      }
    }
    if (botPts.length >= 3 && !skipBottom) {
      const depth = botPts.reduce((s, q) => s + (q.depth || 0), 0) / botPts.length
      const front = signedProjectedArea(botPts) < 0
      const tone = FACE_TONE_FACTOR.bottom
      if (holeBots.length) {
        faceWithHoles.push({ outer: botPts, holes: holeBots, depth, front, tone })
      } else {
        facePolys.push({ pts: botPts, depth, front, tone })
      }
      for (let i = 0; i < edgeCount; i += 1) {
        addEdge(botPts[i], botPts[(i + 1) % edgeCount], front)
      }
      for (const hole of holeBots) {
        for (let i = 0; i < hole.length; i += 1) {
          addEdge(hole[i], hole[(i + 1) % hole.length], front, { fromHole: true })
        }
      }
    }
    void zBottom
    void zTop
  }

  const cellsDraw = solid.cells || []
  const thinSlabMax = metersToWorld(0.07)
  const curvedSolid = !!(
    solid.formMeta?.kind === 'cylinder'
    || solid.formMeta?.kind === 'elliptic_prism'
    || cellsDraw.some((c) => c.analytic?.type === 'ellipse')
  )
  const neighborAtZ = (cell, zEdge, atTop) => cellsDraw.find((o) => {
    if (o === cell) return false
    const oz0 = Math.min(o.z0, o.z1)
    const oz1 = Math.max(o.z0, o.z1)
    return atTop
      ? Math.abs(oz0 - zEdge) < 1e-6
      : Math.abs(oz1 - zEdge) < 1e-6
  })

  for (let ci = 0; ci < cellsDraw.length; ci += 1) {
    const cell = cellsDraw[ci]
    const zBottom = Math.min(cell.z0, cell.z1)
    const zTop = Math.max(cell.z0, cell.z1)
    const slabH = zTop - zBottom
    const thin = slabH > 0 && slabH < thinSlabMax
    const aboveAny = neighborAtZ(cell, zTop, true)
    const belowAny = neighborAtZ(cell, zBottom, false)
    const midTess = thin && aboveAny && belowAny
    const worldRing = cell.ring || []
    const ringBot = worldRing.map((p) => projectPt(p, zBottom, viewId, cotaRefM, orbit))
    const ringTop = worldRing.map((p) => projectPt(p, zTop, viewId, cotaRefM, orbit))
    const holesBot = (cell.holes || []).map((hole) => (
      hole.map((p) => projectPt(p, zBottom, viewId, cotaRefM, orbit))
    ))
    const holesTop = (cell.holes || []).map((hole) => (
      hole.map((p) => projectPt(p, zTop, viewId, cotaRefM, orbit))
    ))
    // Capas internas / losas finas: sin caps horizontales (evita rayas).
    let skipTop = midTess
    let skipBottom = midTess
    // Cilindro/elipse o losa intermedia de teselado: sin generatrices densas.
    let skipVerticals = midTess || curvedSolid || cell.analytic?.type === 'ellipse'
    if (cellsDraw.length > 1) {
      const aboveSame = cellsDraw.find((o) => (
        o !== cell
        && Math.abs(Math.min(o.z0, o.z1) - zTop) < 1e-6
        && ringsApproxEqual(o.ring, cell.ring)
        && holesApproxEqual(o.holes, cell.holes)
      ))
      const belowSame = cellsDraw.find((o) => (
        o !== cell
        && Math.abs(Math.max(o.z0, o.z1) - zBottom) < 1e-6
        && ringsApproxEqual(o.ring, cell.ring)
        && holesApproxEqual(o.holes, cell.holes)
      ))
      if (aboveSame) skipTop = true
      if (belowSame) skipBottom = true
      // Contacto con otra losa (aunque la huella cambie): no dibujar el cap interno.
      if (aboveAny) skipTop = true
      if (belowAny) skipBottom = true
      // Entre losas apiladas del mismo sólido: no dibujar verticales de unión.
      if (aboveAny && belowAny) skipVerticals = true
    }
    emitPrismFaces(ringBot, ringTop, holesBot, holesTop, worldRing, zBottom, zTop, {
      skipTop,
      skipBottom,
      skipVerticals,
    })

    // Paredes interiores del vacío (fills siempre; aristas solo en extremos reales).
    for (let hi = 0; hi < holesBot.length; hi += 1) {
      const hb = holesBot[hi]
      const ht = holesTop[hi]
      const wh = (cell.holes || [])[hi] || []
      if (!hb?.length || !ht?.length) continue
      const hn = hb.length
      const lastDup = hn > 1
        && Math.hypot(hb[0].x - hb[hn - 1].x, hb[0].y - hb[hn - 1].y) < 1e-6
      const edgeCount = lastDup ? hn - 1 : hn
      // Hueco curvo (muchas cuerdas): solo contornos, sin generatrices.
      const holeSkipVert = skipVerticals || edgeCount > 8
      for (let i = 0; i < edgeCount; i += 1) {
        const j = (i + 1) % edgeCount
        const pts = [hb[i], ht[i], ht[j], hb[j]]
        const depth = pts.reduce((s, q) => s + (q.depth || 0), 0) / 4
        const front = signedProjectedArea(pts) < 0
        let tone = FACE_TONE_FACTOR.back
        if (wh[i] && wh[j]) {
          const ax = wh[j].x - wh[i].x
          const ay = wh[j].y - wh[i].y
          tone = faceToneFactorFromNormal(-ay, ax, 0)
        }
        facePolys.push({ pts, depth, front, tone })
        if (!skipBottom) addEdge(hb[i], hb[j], front, { fromHole: true })
        if (!skipTop) addEdge(ht[j], ht[i], front, { fromHole: true })
        if (!holeSkipVert) {
          addEdge(hb[i], ht[i], front, { fromHole: true })
          addEdge(hb[j], ht[j], front, { fromHole: true })
        }
      }
    }
  }

  if (doFills) {
    const allFaces = [
      ...facePolys.map((f) => ({ ...f, kind: 'solid' })),
      ...faceWithHoles.map((f) => ({ ...f, kind: 'holes' })),
    ].sort((a, b) => a.depth - b.depth)
    // Alzado: solo caras hacia la cámara (huecos no tapados por AABB).
    const facesToPaint = flatElev ? allFaces.filter((f) => f.front) : allFaces
    for (const f of facesToPaint) {
      const tone = flatElev ? elevTone : (f.tone ?? 1)
      ctx.fillStyle = solidFaceFillStyle(ctx, solid, tone, fillAlpha, { baseColor: base, texturesEnabled })
      if (f.kind === 'holes') {
        // Preferir contorno circular/elíptico exacto si hay curveHoles.
        const holes = smoothHoleRings.length ? smoothHoleRings : f.holes
        pathRingWithHoles(ctx, f.outer, holes)
        ctx.fill('evenodd')
      } else {
        pathRing(ctx, f.pts)
        ctx.fill()
      }
    }
  }

  if (doEdgesVis) {
    if (glowColor && lwGlow) {
      for (const e of edgeMap.values()) {
        const hidden = e.frontVotes === 0 && e.backVotes > 0
        if (hidden) continue
        ctx.strokeStyle = glowColor
        ctx.lineWidth = lwGlow
        ctx.setLineDash([])
        ctx.beginPath()
        ctx.moveTo(e.a.x, e.a.y)
        ctx.lineTo(e.b.x, e.b.y)
        ctx.stroke()
      }
    }
    for (const e of edgeMap.values()) {
      const hidden = e.frontVotes === 0 && e.backVotes > 0
      if (hidden) continue
      // Si hay huecos curvos, omitir aristas de hueco facetado (las redibuja strokeCurveHoles).
      if (smoothHoleRings.length && e._fromHole) continue
      ctx.strokeStyle = strokeVis
      ctx.lineWidth = lwVis
      ctx.setLineDash([])
      ctx.beginPath()
      ctx.moveTo(e.a.x, e.a.y)
      ctx.lineTo(e.b.x, e.b.y)
      ctx.stroke()
    }
  }
  if (doEdgesHid) {
    // Ocultas al final (sobre el fill) para que el punteado se lea con claridad.
    for (const e of edgeMap.values()) {
      const hidden = e.frontVotes === 0 && e.backVotes > 0
      if (!hidden) continue
      ctx.strokeStyle = strokeHid
      ctx.lineWidth = lwHid
      ctx.setLineDash(dash)
      ctx.beginPath()
      ctx.moveTo(e.a.x, e.a.y)
      ctx.lineTo(e.b.x, e.b.y)
      ctx.stroke()
    }
  }
  strokeCurveHoles(ctx, solid, {
    viewId, cotaRefM, orbit, strokeVis, lwVis, doEdgesVis,
  })
  ctx.setLineDash([])
  ctx.restore()
}

/** Centroide proyectado aproximado de un sólido (para etiquetas #). */
export function solidProjectedCentroid(solid, viewId = 'top', cotaRefM = 0, orbit = null) {
  const pts = []
  for (const cell of solid?.cells || []) {
    const z0 = Math.min(Number(cell.z0) || 0, Number(cell.z1) || 0)
    const z1 = Math.max(Number(cell.z0) || 0, Number(cell.z1) || 0)
    const zMid = (z0 + z1) / 2
    for (const p of cell.ring || []) {
      pts.push(projectPt(p, zMid, viewId, cotaRefM, orbit))
    }
  }
  if (!pts.length) return null
  let sx = 0
  let sy = 0
  let sd = 0
  for (const q of pts) {
    sx += q.x
    sy += q.y
    sd += q.depth || 0
  }
  return { x: sx / pts.length, y: sy / pts.length, depth: sd / pts.length }
}

/**
 * Dibuja etiquetas numeradas (círculo + #) sin solaparse.
 * `labels`: [{ solidId, num }]
 */
export function drawSolidNumberLabels(ctx, solids, {
  labels = [],
  viewId = 'top',
  cotaRefM = 0,
  orbit = null,
  pixelScale = 1,
  labelScale = 1,
} = {}) {
  if (!ctx || !labels?.length) return
  const list = solids || []
  const pScale = Math.max(Number(pixelScale) || 1, 0.05)
  const ls = Math.max(0.75, Math.min(2.5, Number(labelScale) || 1))
  const r = solidLineWidthWorld(SOLID3D_STYLE.labelRPx * ls, pScale)
  const fontPx = SOLID3D_STYLE.labelFontPx * ls
  const fontWorld = solidLineWidthWorld(fontPx, pScale)
  const placed = []
  const minDist = r * 2.4

  const anchors = labels.map((lb) => {
    const solid = list.find((s) => s.id === lb.solidId)
    const c = solid ? solidProjectedCentroid(solid, viewId, cotaRefM, orbit) : null
    return { ...lb, solid, c }
  }).filter((a) => a.c && a.solid)

  // Empuje simple para evitar solapes
  for (let iter = 0; iter < 8; iter += 1) {
    for (let i = 0; i < anchors.length; i += 1) {
      for (let j = i + 1; j < anchors.length; j += 1) {
        const a = anchors[i].c
        const b = anchors[j].c
        const dx = b.x - a.x
        const dy = b.y - a.y
        const d = Math.hypot(dx, dy) || 0.01
        if (d < minDist) {
          const push = (minDist - d) / 2
          const ux = dx / d
          const uy = dy / d
          a.x -= ux * push
          a.y -= uy * push
          b.x += ux * push
          b.y += uy * push
        }
      }
    }
  }

  ctx.save()
  for (const a of anchors) {
    const { x, y } = a.c
    const color = a.solid.color || '#0f766e'
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.strokeStyle = solidEdgeStrokeColor(color)
    ctx.lineWidth = solidLineWidthWorld(1.2, pScale)
    ctx.setLineDash([])
    ctx.stroke()
    ctx.fillStyle = solidEdgeStrokeColor(color)
    ctx.font = `bold ${fontWorld}px "Segoe UI", system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(a.num), x, y + fontWorld * 0.05)
    placed.push(a)
  }
  ctx.restore()
  return placed
}

/**
 * Orden de pintado legible:
 * 1) externos (mayor área) fills → 2) internos fills → 3) todos edges → 4) etiquetas.
 * Cada sólido conserva su color en caras y aristas.
 */
export function drawSolids3dLayered(ctx, solids, opts = {}) {
  const list = (solids || []).filter((s) => s?.type === 'solid3d' && s.cells?.length)
  const areaOf = (s) => {
    const bb = solidXyBounds(s)
    return bb ? Math.abs(bb.w * bb.h) : 0
  }
  const outers = []
  const inners = []
  for (const s of list) {
    if (solidIsInternal(s, list)) inners.push(s)
    else outers.push(s)
  }
  outers.sort((a, b) => areaOf(b) - areaOf(a))
  inners.sort((a, b) => areaOf(b) - areaOf(a))

  const base = { ...opts, solids: list }
  // Capas: fills → aristas visibles → aristas ocultas (punteado legible sobre el fill).
  for (const s of outers) {
    drawSolid3d(ctx, s, { ...base, nested: false, pass: 'fills' })
  }
  for (const s of inners) {
    drawSolid3d(ctx, s, { ...base, nested: true, pass: 'fills' })
  }
  for (const s of outers) {
    drawSolid3d(ctx, s, { ...base, nested: false, pass: 'edges-visible' })
  }
  for (const s of inners) {
    drawSolid3d(ctx, s, { ...base, nested: true, pass: 'edges-visible' })
  }
  for (const s of outers) {
    drawSolid3d(ctx, s, { ...base, nested: false, pass: 'edges-hidden' })
  }
  for (const s of inners) {
    drawSolid3d(ctx, s, { ...base, nested: true, pass: 'edges-hidden' })
  }
  if (opts.labels?.length) {
    drawSolidNumberLabels(ctx, list, {
      labels: opts.labels,
      viewId: opts.viewId || 'top',
      cotaRefM: opts.cotaRefM || 0,
      orbit: opts.orbit || null,
      pixelScale: opts.pixelScale != null ? opts.pixelScale : opts.zoom,
      labelScale: opts.labelScale != null ? opts.labelScale : 1,
    })
  }
}

/**
 * Hit-test de sólido en coordenadas de lienzo según la vista / cámara activa.
 * @param {object|null} orbit misma cámara que drawSolid3d (ángulos + centro).
 */
export function hitSolidAtView(solid, canvasPt, viewId = 'top', cotaRefM = 0, orbit = null) {
  if (!solid?.cells?.length || !canvasPt) return false
  // Planta sin órbita: hit en XY world (coincide con el contorno fuente).
  if (!orbit && viewId === 'top') return pointInSolidXy(solid, canvasPt.x, canvasPt.y)
  for (const cell of solid.cells) {
    const z0 = Math.min(cell.z0, cell.z1)
    const z1 = Math.max(cell.z0, cell.z1)
    const pts = []
    for (const p of cell.ring || []) {
      pts.push(projectPt(p, z0, viewId, cotaRefM, orbit))
      pts.push(projectPt(p, z1, viewId, cotaRefM, orbit))
    }
    if (pts.length < 3) continue
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const q of pts) {
      minX = Math.min(minX, q.x)
      minY = Math.min(minY, q.y)
      maxX = Math.max(maxX, q.x)
      maxY = Math.max(maxY, q.y)
    }
    if (canvasPt.x >= minX && canvasPt.x <= maxX && canvasPt.y >= minY && canvasPt.y <= maxY) {
      return true
    }
  }
  return false
}

function projectPt(p, zCota, viewId, cotaRefM, orbit = null) {
  return projectWorld3dToCanvas(
    { x: p.x, y: p.y, zCota },
    viewId,
    cotaRefM,
    orbit,
  )
}

function pathRing(ctx, ring) {
  if (!ring?.length) return
  ctx.beginPath()
  ctx.moveTo(ring[0].x, ring[0].y)
  for (let i = 1; i < ring.length; i += 1) ctx.lineTo(ring[i].x, ring[i].y)
  ctx.closePath()
}

/** Contorno + huecos en un solo path (relleno evenodd = cavidad visible). */
function pathRingWithHoles(ctx, outer, holes = []) {
  if (!outer?.length) return
  ctx.beginPath()
  ctx.moveTo(outer[0].x, outer[0].y)
  for (let i = 1; i < outer.length; i += 1) ctx.lineTo(outer[i].x, outer[i].y)
  ctx.closePath()
  for (const hole of holes || []) {
    if (!hole?.length) continue
    ctx.moveTo(hole[0].x, hole[0].y)
    for (let i = 1; i < hole.length; i += 1) ctx.lineTo(hole[i].x, hole[i].y)
    ctx.closePath()
  }
}

export function isClosedDrawableEntity(obj) {
  if (!obj) return false
  return obj.type === 'rect'
    || obj.type === 'elipse'
    || obj.type === 'triangulo'
    || obj.type === 'polilinea'
    || obj.type === 'stroke'
}

// re-export helpers used by tests
export { closedEntityAreaM2, metersToWorld }
