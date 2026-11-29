/**
 * Navegación de teclado del popup «Agregar posición» (C-DES-02/10/11).
 * Tab/Shift+Tab nativos; Enter = siguiente; flechas en la tabla de segmentos.
 */
import {
  canEditSegAngle,
  canEditSegKind,
  canMutateSegRows,
} from './esquemaDespieceSegTable.js'

/** Columnas editables de izquierda a derecha. */
export const SEG_NAV_COLS = Object.freeze(['kind', 'angle', 'length', 'var', 'min', 'max'])

export function segNavTestId(col, segId) {
  if (col === 'kind') return `despiece-seg-kind-${segId}`
  if (col === 'angle') return `despiece-seg-angle-${segId}`
  if (col === 'length') return `despiece-seg-${segId}`
  if (col === 'var') return `despiece-seg-var-${segId}`
  if (col === 'min') return `despiece-seg-min-${segId}`
  if (col === 'max') return `despiece-seg-max-${segId}`
  return null
}

export function isSegNavCellEditable(col, seg, rowIdx, { shape, shapeId } = {}) {
  if (!seg) return false
  if (col === 'kind') return canEditSegKind(shape, shapeId)
  if (col === 'angle') return canEditSegAngle(shape, shapeId, seg, rowIdx)
  if (col === 'length') return seg.mode !== 'variable'
  if (col === 'var') return true
  if (col === 'min' || col === 'max') return seg.mode === 'variable'
  return false
}

/**
 * Siguiente/anterior celda editable.
 * @returns {{ row: number, col: string } | { addRow: true } | null}
 */
export function findSegNavTarget(segs, rowIdx, col, {
  direction = 'next',
  shape = null,
  shapeId = null,
  allowAddRow = false,
} = {}) {
  const list = Array.isArray(segs) ? segs : []
  if (!list.length) return null
  const cols = SEG_NAV_COLS
  let r = Math.max(0, Math.min(rowIdx, list.length - 1))
  let c = cols.indexOf(col)
  if (c < 0) c = 0
  const step = direction === 'prev' || direction === 'left' || direction === 'up' ? -1 : 1
  const vertical = direction === 'up' || direction === 'down'

  if (vertical) {
    for (let n = 1; n <= list.length + 1; n += 1) {
      const nr = r + step * n
      if (nr < 0 || nr >= list.length) return null
      if (isSegNavCellEditable(col, list[nr], nr, { shape, shapeId })) {
        return { row: nr, col }
      }
    }
    return null
  }

  for (let n = 0; n < cols.length * list.length + 2; n += 1) {
    c += step
    if (c >= cols.length) {
      c = 0
      r += 1
      if (r >= list.length) {
        if (allowAddRow && (direction === 'next' || direction === 'right') && canMutateSegRows(shape, shapeId)) {
          return { addRow: true }
        }
        return null
      }
    } else if (c < 0) {
      c = cols.length - 1
      r -= 1
      if (r < 0) return null
    }
    if (isSegNavCellEditable(cols[c], list[r], r, { shape, shapeId })) {
      return { row: r, col: cols[c] }
    }
  }
  return null
}

/** Orden de campos del encabezado del popup (Enter avanza). */
export const POPUP_HEADER_TESTIDS = Object.freeze([
  'despiece-pos-name',
  'despiece-pos-diametro',
  'despiece-pos-piezas',
  'despiece-pos-espaciamiento',
  'despiece-pos-ubicacion',
  'despiece-pos-parrilla',
  'despiece-pos-angulo',
  'despiece-pos-parrilla-cara',
])

export function focusDomByTestId(testId) {
  if (!testId || typeof document === 'undefined') return false
  const el = document.querySelector(`[data-testid="${testId}"]`)
  if (!el || typeof el.focus !== 'function') return false
  el.focus()
  if (typeof el.select === 'function' && el.tagName === 'INPUT' && el.type !== 'checkbox') {
    try { el.select() } catch { /* ignore */ }
  }
  return true
}

export function focusNextHeaderField(currentTestId) {
  const ids = POPUP_HEADER_TESTIDS
  const i = ids.indexOf(currentTestId)
  for (let j = i + 1; j < ids.length; j += 1) {
    if (focusDomByTestId(ids[j])) return true
  }
  // Tras el encabezado → primera celda de la tabla si existe
  const first = typeof document !== 'undefined'
    ? document.querySelector('[data-testid^="despiece-seg-kind-"], [data-testid^="despiece-seg-"]:not([data-testid*="kind"]):not([data-testid*="angle"]):not([data-testid*="var"]):not([data-testid*="min"]):not([data-testid*="max"]):not([data-testid*="row"]):not([data-testid*="table"]):not([data-testid*="prom"])')
    : null
  // Más fiable: primer length o spiral
  const spiral = typeof document !== 'undefined'
    ? document.querySelector('[data-testid="despiece-spiral-diametroM"]')
    : null
  if (spiral && typeof spiral.focus === 'function') {
    spiral.focus()
    return true
  }
  const lengthInputs = typeof document !== 'undefined'
    ? document.querySelectorAll('[data-testid^="despiece-seg-"]')
    : []
  for (const el of lengthInputs) {
    const tid = el.getAttribute('data-testid') || ''
    if (/^despiece-seg-[^-]+$/.test(tid) || tid.startsWith('despiece-seg-kind-') || tid.startsWith('despiece-seg-angle-')) {
      if (typeof el.focus === 'function') {
        el.focus()
        if (typeof el.select === 'function' && el.tagName === 'INPUT') {
          try { el.select() } catch { /* ignore */ }
        }
        return true
      }
    }
  }
  return false
}
