/**
 * Regla única de redondeo comercial (plataforma ClaraCore).
 *
 * Misma semántica que backend/plataforma_redondeo.py:
 * - Cantidades: 2 dp HALF_UP; HA → 3 dp; enteros sin decimales en UI.
 * - |x| < 0.01 que redondearía a 0: conservar decimales necesarios (hasta 8).
 * - Peso varilla: 3 dp.
 * - Áreas A1/A2 tubería: floor a 2 dp (única excepción).
 * - Costo directo: ROUND0(cant × VU) comercial.
 *
 * Aritmética con Decimal textual (nunca producto float intermedio).
 */

const MAX_ANTI_CERO_DP = 8

function _isEmpty(v) {
  return v === '' || v === null || v === undefined
}

/** @returns {string|null} decimal como string normalizado */
export function toDecimalString(valor) {
  if (_isEmpty(valor)) return null
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) return null
    // String(1.9) → '1.9'; evita binario crudo en literales cortos.
    return String(valor)
  }
  const s = String(valor).trim().replace(/\s/g, '').replace(',', '.')
  if (!s || /^nan$/i.test(s) || /^null$/i.test(s) || /^none$/i.test(s)) return null
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(s)) return null
  return s
}

export function unidadEsHa(unidad) {
  const u = String(unidad || '').trim().toUpperCase().replace(/Á/g, 'A')
  return u === 'HA' || u === 'HAS' || u === 'HECTAREA' || u === 'HECTAREAS'
}

export function decimalesDimension(unidad) {
  return unidadEsHa(unidad) ? 3 : 2
}

export function decimalesCantidad(unidad) {
  return unidadEsHa(unidad) ? 3 : 2
}

/**
 * Multiplica decimales en string vía BigInt escalado.
 * @param {string[]} factors
 * @returns {string}
 */
export function multiplyDecimalStrings(factors) {
  let num = 1n
  let scale = 0
  for (const raw of factors) {
    const s0 = toDecimalString(raw)
    if (s0 == null) return 'NaN'
    let s = s0
    let neg = false
    if (s[0] === '+') s = s.slice(1)
    if (s[0] === '-') {
      neg = true
      s = s.slice(1)
    }
    // Expandir notación científica simple
    const eMatch = s.match(/^(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/)
    if (eMatch) {
      const intp = eMatch[1]
      const frac = eMatch[2] || ''
      const exp = parseInt(eMatch[3], 10)
      const digits = intp + frac
      const fracLen = frac.length
      const newExp = exp - fracLen
      if (newExp >= 0) {
        s = digits + '0'.repeat(newExp)
      } else {
        const pad = -newExp
        if (digits.length <= pad) {
          s = '0.' + '0'.repeat(pad - digits.length) + digits
        } else {
          const cut = digits.length - pad
          s = digits.slice(0, cut) + '.' + digits.slice(cut)
        }
      }
    }
    const parts = s.split('.')
    const intPart = parts[0] || '0'
    const fracPart = parts[1] || ''
    const digits = (intPart + fracPart).replace(/^0+(?=\d)/, '') || '0'
    let bi = BigInt(digits)
    if (neg) bi = -bi
    num *= bi
    scale += fracPart.length
  }
  const neg = num < 0n
  let abs = neg ? -num : num
  let str = abs.toString()
  if (scale === 0) return (neg ? '-' : '') + str
  if (str.length <= scale) str = str.padStart(scale + 1, '0')
  const cut = str.length - scale
  let out = `${str.slice(0, cut)}.${str.slice(cut)}`.replace(/\.?0+$/, '')
  if (out === '' || out === '.') out = '0'
  if (neg && out !== '0') out = `-${out}`
  return out
}

/**
 * ROUND HALF_UP comercial sobre string/número.
 * @returns {number}
 */
export function excelRound(valor, ndigits = 0) {
  const s = toDecimalString(valor)
  if (s == null) return 0
  const n = Math.trunc(Number(ndigits)) || 0
  const neg = s[0] === '-'
  const abs = neg ? s.slice(1) : s
  const parts = abs.split('.')
  const intPart = parts[0] || '0'
  let frac = parts[1] || ''
  if (n <= 0) {
    // Redondeo a entero
    const firstFrac = frac[0] ? parseInt(frac[0], 10) : 0
    let bi = BigInt(intPart || '0')
    if (firstFrac >= 5) bi += 1n
    const out = Number(bi)
    return neg ? -out : out
  }
  while (frac.length < n + 1) frac += '0'
  const keep = frac.slice(0, n)
  const next = parseInt(frac[n] || '0', 10)
  let digits = BigInt(intPart + keep)
  if (next >= 5) digits += 1n
  let str = digits.toString().padStart(n + 1, '0')
  const cut = str.length - n
  let outStr = `${str.slice(0, cut)}.${str.slice(cut)}`
  // Normalizar
  outStr = outStr.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
  const out = Number(outStr)
  return neg ? -out : out
}

export function redondearComercialAntiCero(valor, ndigits) {
  const s = toDecimalString(valor)
  if (s == null) return 0
  if (Number(s) === 0) return 0
  const base = Math.trunc(Number(ndigits)) || 0
  let r = excelRound(s, base)
  if (r !== 0) return r
  for (let extra = base + 1; extra <= MAX_ANTI_CERO_DP; extra += 1) {
    r = excelRound(s, extra)
    if (r !== 0) return r
  }
  return Number(s)
}

export function redondearDimension(valor, unidad) {
  if (_isEmpty(valor)) return null
  const s = toDecimalString(typeof valor === 'string' ? String(valor).replace(',', '.') : valor)
  if (s == null) return null
  return excelRound(s, decimalesDimension(unidad))
}

export function redondearPesoKgM(valor) {
  if (_isEmpty(valor)) return null
  const s = toDecimalString(typeof valor === 'string' ? String(valor).replace(',', '.') : valor)
  if (s == null) return null
  return excelRound(s, 3)
}

export function redondearCantidad(valorExacto, unidad) {
  const s = toDecimalString(valorExacto)
  if (s == null) return 0
  if (Number(s) === 0) return 0
  return redondearComercialAntiCero(s, decimalesCantidad(unidad))
}

export function redondearCantidadTotalDinamico(valorExacto, unidad) {
  return redondearCantidad(valorExacto, unidad)
}

function _factorDimStr(v, unidad) {
  if (_isEmpty(v)) return '1'
  const rd = redondearDimension(v, unidad)
  if (rd == null) return null
  return toDecimalString(rd)
}

export function calcularCantidadConRedondeo(longitud, ancho, espesor, cantidad, unidad) {
  if (_isEmpty(longitud) && _isEmpty(ancho) && _isEmpty(espesor) && _isEmpty(cantidad)) {
    return 0
  }
  const factors = [
    _factorDimStr(longitud, unidad),
    _factorDimStr(ancho, unidad),
    _factorDimStr(espesor, unidad),
    _factorDimStr(cantidad, unidad),
  ]
  if (factors.some((f) => f == null)) return 0
  const prod = multiplyDecimalStrings(factors)
  if (prod === 'NaN') return 0
  return redondearCantidad(prod, unidad)
}

export function calcularCantidadVarillaConRedondeo(longitud, pesoKgM, cantidad, unidad) {
  if (_isEmpty(longitud) && _isEmpty(pesoKgM) && _isEmpty(cantidad)) return 0
  const lv = _factorDimStr(longitud, unidad)
  let pv
  if (_isEmpty(pesoKgM)) pv = '1'
  else {
    const rp = redondearPesoKgM(pesoKgM)
    pv = rp == null ? null : toDecimalString(rp)
  }
  const cv = _factorDimStr(cantidad, unidad)
  if (lv == null || pv == null || cv == null) return 0
  const prod = multiplyDecimalStrings([lv, pv, cv])
  if (prod === 'NaN') return 0
  return redondearCantidad(prod, unidad)
}

export function redondearCostoDirecto(cantidadTotal, vlrUnitario) {
  const c = toDecimalString(cantidadTotal)
  const vu = toDecimalString(vlrUnitario)
  if (c == null || vu == null) return null
  const prod = multiplyDecimalStrings([c, vu])
  if (prod === 'NaN') return null
  return excelRound(prod, 0)
}

export function floorArea2dec(valor) {
  const s = toDecimalString(valor)
  if (s == null) return 0
  const neg = s[0] === '-'
  const abs = neg ? s.slice(1) : s
  const parts = abs.split('.')
  const intPart = parts[0] || '0'
  const frac = (parts[1] || '').padEnd(2, '0').slice(0, 2)
  // Floor hacia -∞: para positivos truncar; para negativos, si hay resto subir abs.
  const rest = (parts[1] || '').slice(2)
  let outStr = `${intPart}.${frac}`
  if (neg && rest && /[1-9]/.test(rest)) {
    // floor de negativo: más negativo
    const bi = BigInt(intPart + frac) + 1n
    let t = bi.toString().padStart(3, '0')
    outStr = `${t.slice(0, -2)}.${t.slice(-2)}`
  }
  const n = Number(outStr)
  return neg ? -n : n
}

export function floorAreaFiltro2dec(valor) {
  const floored = floorArea2dec(valor)
  const raw = Number(toDecimalString(valor) || 0)
  if (raw > 0 && floored <= 0) return 0.01
  return floored
}

export function decimalesCantidadTotal(valor, unidad) {
  if (unidadEsHa(unidad)) return 3
  const s = toDecimalString(valor)
  if (s == null) return 2
  const n = Number(s)
  if (n === 0) return 0
  const abs = Math.abs(n)
  if (abs < 0.01) {
    const frac = (s.split('.')[1] || '').replace(/0+$/, '')
    return frac ? Math.max(frac.length, 2) : 0
  }
  const r2 = excelRound(s, 2)
  if (Number.isInteger(r2) || Math.abs(r2 - Math.round(r2)) < 1e-9) return 0
  return 2
}

/**
 * Formatea cantidad con ROUND Excel previo (nunca Number#toFixed sobre el crudo:
 * toFixed / toLocaleString usan redondeo binario HALF_EVEN).
 */
export function formatearCantidadTotal(valor, opts = {}) {
  const empty = opts.empty !== undefined ? opts.empty : '—'
  if (valor == null || valor === '') return empty
  const s = toDecimalString(valor)
  if (s == null) return String(valor)
  let dec = decimalesCantidadTotal(s, opts.unidad)
  if (opts.siempre2Decimales) dec = 2
  if (unidadEsHa(opts.unidad)) dec = 3
  const rounded = excelRound(s, dec)
  // Reconstruir string decimal desde el número redondeado vía toDecimalString
  // del resultado de excelRound (ya HALF_UP).
  const rs = toDecimalString(rounded)
  if (rs == null) return empty
  if (dec <= 0) {
    const entero = String(Math.trunc(rounded))
    if (opts.locale === false) return entero
    try {
      return Number(entero).toLocaleString('es-CO', { maximumFractionDigits: 0 })
    } catch {
      return entero
    }
  }
  // Asegurar exactamente `dec` decimales sin re-redondear: pad/truncate del string.
  let neg = rs[0] === '-'
  let abs = neg ? rs.slice(1) : rs
  const parts = abs.split('.')
  let intp = parts[0] || '0'
  let frac = (parts[1] || '').slice(0, dec).padEnd(dec, '0')
  const fixed = `${intp}.${frac}`
  if (opts.locale === false) return (neg ? '-' : '') + fixed
  try {
    return Number((neg ? '-' : '') + fixed).toLocaleString('es-CO', {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec,
    })
  } catch {
    return (neg ? '-' : '') + fixed
  }
}

export const SICOE_DIM_DECIMALES = 2
