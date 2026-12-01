/**
 * Redondeo de Cant. Total / dimensiones (SICOE Obra) — regla única.
 *
 * - Dimensiones: 2 dp (HA → 3 dp hectómetros).
 * - cantidad_total: producto de dims ya redondeadas, redondeado una vez (2 dp; HA → 3).
 * - peso_kg_m varilla: 3 dp.
 */

function _isEmpty(v) {
  return v === '' || v === null || v === undefined
}

function _toFactor(v) {
  if (_isEmpty(v)) return 1
  const n = typeof v === 'number' ? v : parseFloat(v)
  return Number.isFinite(n) ? n : NaN
}

function _roundN(exact, dec) {
  const f = 10 ** dec
  // Mitad lejos de cero (como Excel ROUND), no banker's.
  return Math.round(Number(exact) * f + Number.EPSILON) / f
}

export function unidadEsHa(unidad) {
  const u = String(unidad || '').trim().toUpperCase().replace(/Á/g, 'A')
  return u === 'HA' || u === 'HAS' || u === 'HECTAREA' || u === 'HECTAREAS'
}

export function decimalesDimension(unidad) {
  return unidadEsHa(unidad) ? 3 : 2
}

export function decimalesCantidadPorUnidad(unidad) {
  return unidadEsHa(unidad) ? 3 : 2
}

/** Máximo de decimales dimensionales por defecto (no HA). */
export const SICOE_DIM_DECIMALES = 2

export function redondearDimension(valor, unidad) {
  if (_isEmpty(valor)) return null
  const n = typeof valor === 'number' ? valor : parseFloat(String(valor).replace(',', '.'))
  if (!Number.isFinite(n)) return null
  return _roundN(n, decimalesDimension(unidad))
}

export function redondearPesoKgM(valor) {
  if (_isEmpty(valor)) return null
  const n = typeof valor === 'number' ? valor : parseFloat(String(valor).replace(',', '.'))
  if (!Number.isFinite(n)) return null
  return _roundN(n, 3)
}

export function formatearDimension(valor, opts = {}) {
  const empty = opts.empty !== undefined ? opts.empty : '—'
  if (_isEmpty(valor)) return empty
  const n = redondearDimension(valor, opts.unidad)
  if (n == null) return String(valor)
  const maxDp = decimalesDimension(opts.unidad)
  if (opts.locale === false) return String(n)
  try {
    return n.toLocaleString('es-CO', { maximumFractionDigits: maxDp })
  } catch {
    return String(n)
  }
}

export function redondearCantidadTotalDinamico(valorExacto, unidad) {
  const exact = Number(valorExacto)
  if (!Number.isFinite(exact)) return 0
  if (exact === 0) return 0
  return _roundN(exact, decimalesCantidadPorUnidad(unidad))
}

function _factorDim(v, unidad) {
  if (_isEmpty(v)) return 1
  const rd = redondearDimension(v, unidad)
  return rd == null ? NaN : rd
}

export function calcularCantidadConRedondeo(longitud, ancho, espesor, cantidad, unidad) {
  if (
    _isEmpty(longitud)
    && _isEmpty(ancho)
    && _isEmpty(espesor)
    && _isEmpty(cantidad)
  ) {
    return 0
  }
  const lv = _factorDim(longitud, unidad)
  const av = _factorDim(ancho, unidad)
  const ev = _factorDim(espesor, unidad)
  const cv = _factorDim(cantidad, unidad)
  if ([lv, av, ev, cv].some((n) => Number.isNaN(n))) return 0
  return redondearCantidadTotalDinamico(lv * av * ev * cv, unidad)
}

export function decimalesCantidadTotal(valor, unidad) {
  if (unidadEsHa(unidad)) return 3
  const n = Number(valor)
  if (!Number.isFinite(n)) return 2
  if (n === 0) return 0
  const r2 = _roundN(n, 2)
  if (Number.isInteger(r2) || Math.abs(r2 - Math.round(r2)) < 1e-9) return 0
  return 2
}

export function formatearCantidadTotal(valor, opts = {}) {
  const empty = opts.empty !== undefined ? opts.empty : '—'
  if (valor == null || valor === '') return empty
  const n = Number(valor)
  if (!Number.isFinite(n)) return String(valor)
  const dec = decimalesCantidadTotal(n, opts.unidad)
  if (opts.locale === false) return n.toFixed(dec)
  try {
    return n.toLocaleString('es-CO', {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec,
    })
  } catch {
    return n.toFixed(dec)
  }
}

/** Totales = suma directa de valores de fila (sin redondeo intermedio). */
export function totalizarCantidadRegistros(regs) {
  let total = 0
  for (const r of regs || []) {
    if (!r || typeof r !== 'object') continue
    const v = r.cantidad_total != null && r.cantidad_total !== ''
      ? Number(r.cantidad_total)
      : (r.cant_total != null && r.cant_total !== '' ? Number(r.cant_total) : NaN)
    if (Number.isFinite(v)) total += v
    else {
      total += calcularCantidadConRedondeo(
        r.longitud, r.ancho, r.espesor, r.cantidad, r.unidad,
      )
    }
  }
  return total
}
