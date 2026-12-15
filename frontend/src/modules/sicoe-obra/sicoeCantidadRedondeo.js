/**
 * Redondeo SICOE Obra — delega en la regla única de plataforma.
 */
export {
  SICOE_DIM_DECIMALES,
  calcularCantidadConRedondeo,
  calcularCantidadVarillaConRedondeo,
  decimalesCantidad as decimalesCantidadPorUnidad,
  decimalesCantidadTotal,
  decimalesDimension,
  excelRound,
  floorArea2dec,
  floorAreaFiltro2dec,
  formatearCantidadTotal,
  redondearCantidad,
  redondearCantidadTotalDinamico,
  redondearCostoDirecto,
  redondearDimension,
  redondearPesoKgM,
  unidadEsHa,
} from '../../utils/plataformaRedondeo.js'

import {
  calcularCantidadConRedondeo,
  redondearDimension,
  decimalesDimension,
} from '../../utils/plataformaRedondeo.js'

function _isEmpty(v) {
  return v === '' || v === null || v === undefined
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
