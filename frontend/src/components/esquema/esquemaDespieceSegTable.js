/**
 * Metadatos de filas para la tabla tipo Excel del popup «Agregar posición» (C-DES-02/10).
 */
import {
  DESPIECE_SEG_KIND_GANCHO,
  DESPIECE_SEG_KIND_RECTO,
  VARILLA_SEGMENTOS_ID,
  needsAngleField,
} from './esquemaDespieceSegmented.js'

export function isSegmentedShape(shape, shapeId) {
  return shape?.kind === 'segmented' || shapeId === VARILLA_SEGMENTOS_ID || shape?.id === VARILLA_SEGMENTOS_ID
}

/** Tipo de fila para formas fijas (solo lectura en la tabla). */
export function fixedSegKind(seg) {
  if (!seg) return DESPIECE_SEG_KIND_RECTO
  if (seg.kind === DESPIECE_SEG_KIND_GANCHO || seg.kind === DESPIECE_SEG_KIND_RECTO) return seg.kind
  const n = String(seg.name || seg.id || '').toLowerCase()
  if (n.includes('gancho') || n.includes('hook') || seg.id === 'hook') return DESPIECE_SEG_KIND_GANCHO
  return DESPIECE_SEG_KIND_RECTO
}

/**
 * Ángulo mostrado (solo lectura en formas fijas).
 * Fila 1 / sin giro → "—". Ganchos 180 conocidos → 180.
 */
export function fixedSegAngleLabel(shape, seg, index) {
  if (index === 0 && fixedSegKind(seg) !== DESPIECE_SEG_KIND_GANCHO) return '—'
  if (seg?.tableAngleDeg != null && seg.tableAngleDeg !== '') return String(seg.tableAngleDeg)
  const sid = shape?.id
  if (sid === 'gancho_180' && seg?.id === 'hook') return '180'
  if (sid === 'doble_gancho_180' && (seg?.id === 'left' || seg?.id === 'right')) return '180'
  if (sid === 'fleje_135' && seg?.id === 'gancho') return '135'
  if (fixedSegKind(seg) === DESPIECE_SEG_KIND_GANCHO && index === 0) {
    if (sid === 'gancho_l' || sid === 'doble_gancho') return '—'
  }
  if (index === 0) return '—'
  return '—'
}

export function spiralTableRows() {
  return [
    { id: 'diametroM', name: 'Diámetro', units: 'm' },
    { id: 'pasoM', name: 'Paso', units: 'm' },
    { id: 'vueltas', name: 'N° de vueltas', units: '' },
  ]
}

export function canEditSegKind(shape, shapeId) {
  return isSegmentedShape(shape, shapeId)
}

export function canEditSegAngle(shape, shapeId, seg, index) {
  if (!isSegmentedShape(shape, shapeId)) return false
  return needsAngleField(seg, index)
}

export function canMutateSegRows(shape, shapeId) {
  return isSegmentedShape(shape, shapeId)
}

/** Id de celda para navegación tipo Excel. */
export function segCellTestId(kind, segId) {
  return `despiece-cell-${kind}-${segId}`
}
