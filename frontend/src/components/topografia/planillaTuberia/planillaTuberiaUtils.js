/**
 * Helpers de presentación — Planillas de Tubería (solo UI; sin recálculo).
 */

import {
  usuarioPuedeCrearRegistrosSicoe,
  usuarioPuedeEditarRegistrosSicoe,
} from '../../../utils/permisosContrato.js'

/** Filas mínimas al crear planilla / plantilla vacía (alineado al backend). */
export const FILAS_INICIALES_CARTERA = 2

/** Escalas de altura vs. sheet base (td 32px / cellInp 28px / gráfico 220px). */
export const CARTERA_ROW_SCALE = 0.7
export const RESUMEN_ROW_SCALE = 0.5
export const SECCION_GRAFICO_SCALE = 1.6
export const CARTERA_ROW_HEIGHT = Math.round(32 * CARTERA_ROW_SCALE) // 22
export const CARTERA_INPUT_HEIGHT = Math.round(28 * CARTERA_ROW_SCALE) // 20
export const RESUMEN_ROW_HEIGHT = Math.round(32 * RESUMEN_ROW_SCALE) // 16
export const SECCION_MAX_HEIGHT = Math.round(220 * SECCION_GRAFICO_SCALE) // 352

export const TIPOS_PLANILLA = [
  { value: 'ALCANTARILLA', label: 'PLANILLA DE INSTALACIÓN DE TUBERÍA ALCANTARILLAS' },
  { value: 'FILTRO', label: 'PLANILLA DE INSTALACIÓN DE FILTROS' },
]

export const CODIGO_DOCUMENTO = 'INF-ING - TOP - 001 - V0'

export const RELACIONES_ATRAQUE = ['1:1', '1:2', '1:3', '1:4', '1:6']

export function fmtN(v, dec = 3) {
  if (v == null || v === '' || Number.isNaN(Number(v))) return ''
  return Number(v).toFixed(dec)
}

export function fmtNDash(v, dec = 3) {
  const s = fmtN(v, dec)
  return s === '' ? '—' : s
}

export { fmtNDash as fmtNOrDash }

/**
 * Presentación de Long/Ancho/Espesor/Desc./Cantidad en Resumen de Cantidades
 * y Descuentos Específicos (exactamente 2 decimales).
 * No altera el redondeo del payload SICOE (dims 3 / cantidad 2 / CD 0).
 */
export const DECIMALES_RESUMEN_CANTIDADES = 2

export function fmtResumenCantidades(v) {
  return fmtNDash(v, DECIMALES_RESUMEN_CANTIDADES)
}

/**
 * Normaliza un valor de celda pegado desde Excel (coma decimal, miles).
 * Devuelve string listo para inputs numéricos de la cartera.
 */
export function normalizarValorCeldaPaste(v) {
  let s = String(v ?? '').trim()
  if (!s) return ''
  // 1.234,56 (es-CO) → 1234.56
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) {
    s = s.replace(/\./g, '').replace(',', '.')
  } else if (s.includes(',') && !s.includes('.')) {
    // 10,5 → 10.5
    s = s.replace(',', '.')
  }
  return s
}

/**
 * Interpreta texto del portapapeles (Excel TSV) como una columna de valores.
 * Solo usa la primera columna de cada fila (mejora futura: multi-columna).
 * @param {string} text
 * @returns {string[]}
 */
export function parseClipboardColumn(text) {
  if (text == null || text === '') return []
  const raw = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = raw.split('\n')
  // Excel suele terminar el rango con un salto de línea final
  while (lines.length && lines[lines.length - 1] === '') lines.pop()
  if (!lines.length) return []
  return lines.map((line) => normalizarValorCeldaPaste((line.split('\t')[0] ?? '')))
}

/**
 * True si el pegado aporta más de un valor (columna Excel / varias filas).
 * Un solo valor sin saltos se deja al comportamiento nativo del input.
 */
export function esPasteMasivo(text) {
  const vals = parseClipboardColumn(text)
  if (vals.length > 1) return true
  if (vals.length === 1 && /[\n\r\t]/.test(String(text ?? ''))) return true
  return false
}

/**
 * Distribuye valores de una columna en `filas` desde `startIdx`,
 * creando filas vacías si el rango pegado excede las existentes.
 * @param {object[]} filas
 * @param {number} startIdx
 * @param {string} key
 * @param {string[]} values
 * @returns {object[]}
 */
export function aplicarPasteColumna(filas, startIdx, key, values) {
  const start = Math.max(0, Number(startIdx) || 0)
  const vals = Array.isArray(values) ? values : []
  if (!vals.length || !key) return filas || []
  const next = (filas || []).map((f) => ({ ...f }))
  const needed = start + vals.length
  while (next.length < needed) {
    next.push(filaCampoVacia(next.length + 1))
  }
  for (let i = 0; i < vals.length; i += 1) {
    const idx = start + i
    next[idx] = { ...next[idx], orden: idx + 1, [key]: vals[i] }
  }
  return next
}

/** Selectores focuseables para Enter→Tab (misma idea que Circuito de Nivelación). */
const ENTER_AS_TAB_SELECTOR = [
  'input:not([disabled]):not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
].join(',')

function esVisibleParaFoco(el) {
  if (!el || el.disabled) return false
  if (el.getAttribute?.('tabindex') === '-1') return false
  if (el.offsetParent != null) return true
  return el.getClientRects?.().length > 0
}

/**
 * Enter avanza al siguiente campo (como Tab); Shift+Enter al anterior.
 * Flechas navegan en la dirección correspondiente (hoja de cálculo).
 * Si el caret está editando texto (no en el borde / selección parcial),
 * ←/→ mueven caracteres y no saltan de celda.
 * No intercepta botones ni atajos con modificadores.
 * Misma semántica que `nivelacionUiShared.handleEnterAsTab` (+ flechas).
 */
export function handleEnterAsTab(e, rootEl) {
  if (e.defaultPrevented) return
  if (e.ctrlKey || e.metaKey || e.altKey) return
  const target = e.target
  if (!target || !rootEl || typeof rootEl.contains !== 'function' || !rootEl.contains(target)) return
  const tag = String(target.tagName || '').toUpperCase()
  if (tag === 'BUTTON' || tag === 'A') return
  const typ = String(target.type || '').toLowerCase()
  if (typ === 'button' || typ === 'submit' || typ === 'reset' || typ === 'checkbox' || typ === 'radio') return

  const key = e.key
  const isEnter = key === 'Enter'
  const isArrow = key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight'
  if (!isEnter && !isArrow) return

  // En selects, flechas cambian la opción nativa — no interceptar.
  if (isArrow && tag === 'SELECT') return
  // En textarea, flechas/Enter son edición de texto.
  if (tag === 'TEXTAREA') return

  // ←/→ dentro del texto: no saltar de celda mientras se edita.
  if (
    (key === 'ArrowLeft' || key === 'ArrowRight')
    && tag === 'INPUT'
    && typ !== 'number'
    && caretPermiteEdicionTexto(target, key)
  ) {
    return
  }

  e.preventDefault()
  const nodes = [...rootEl.querySelectorAll(ENTER_AS_TAB_SELECTOR)].filter(esVisibleParaFoco)
  const idx = nodes.indexOf(target)
  if (idx < 0) return

  let nextIdx = idx
  if (isEnter) {
    nextIdx = e.shiftKey ? idx - 1 : idx + 1
  } else {
    const row = Number(target.getAttribute?.('data-cartera-row'))
    const col = Number(target.getAttribute?.('data-cartera-col'))
    if (Number.isFinite(row) && Number.isFinite(col) && target.hasAttribute?.('data-cartera-row')) {
      let nr = row
      let nc = col
      if (key === 'ArrowUp') nr -= 1
      else if (key === 'ArrowDown') nr += 1
      else if (key === 'ArrowLeft') nc -= 1
      else if (key === 'ArrowRight') nc += 1
      const found = nodes.find(
        (el) => Number(el.getAttribute?.('data-cartera-row')) === nr
          && Number(el.getAttribute?.('data-cartera-col')) === nc,
      )
      if (found) {
        found.focus()
        if (typeof found.select === 'function' && String(found.tagName).toUpperCase() === 'INPUT') {
          try { found.select() } catch { /* ignore */ }
        }
        return
      }
      // Fuera de la grilla cartera: caer al avance lineal.
    }
    if (key === 'ArrowLeft' || key === 'ArrowUp') nextIdx = idx - 1
    else nextIdx = idx + 1
  }

  const next = nodes[nextIdx]
  if (!next) return
  next.focus()
  if (typeof next.select === 'function' && String(next.tagName).toUpperCase() === 'INPUT') {
    try { next.select() } catch { /* ignore */ }
  }
}

/**
 * true → dejar que el navegador mueva el caret / ajuste la selección.
 * false → el caller puede navegar entre celdas (p. ej. texto todo seleccionado
 * tras foco, o caret en el borde en la dirección de la flecha).
 */
export function caretPermiteEdicionTexto(el, key) {
  if (!el || (key !== 'ArrowLeft' && key !== 'ArrowRight')) return false
  let start
  let end
  try {
    start = el.selectionStart
    end = el.selectionEnd
  } catch {
    return false
  }
  if (typeof start !== 'number' || typeof end !== 'number') return false
  const len = String(el.value ?? '').length
  // Selección parcial (no todo el valor): el usuario está editando.
  if (start !== end) {
    const todoSeleccionado = start === 0 && end === len
    return !todoSeleccionado
  }
  // Caret colapsado: ← solo navega celda si está al inicio; → al final.
  if (key === 'ArrowLeft') return start > 0
  return start < len
}

/**
 * Filtra links SICOE dejando solo reportes que siguen existiendo.
 * @param {Array<{reporte_id:*, numero_reporte?:*}>} links
 * @param {Set<number|string>|number[]} vigentesIds
 */
export function filtrarLinksSicoeVigentes(links, vigentesIds) {
  const set = vigentesIds instanceof Set
    ? vigentesIds
    : new Set((vigentesIds || []).map((x) => Number(x)).filter((n) => Number.isFinite(n)))
  return (links || []).filter((l) => {
    if (!l || l.reporte_id == null) return false
    const id = Number(l.reporte_id)
    return Number.isFinite(id) && set.has(id)
  })
}

export function filaCampoVacia(orden) {
  return {
    orden,
    abscisa: '',
    terreno_natural: '',
    subrasante_via: '',
    terminado_filtro: '',
    cota_lomo: '',
    cota_fondo_excavacion: '',
    norte: '',
    este: '',
    observacion: '',
  }
}

export function filasDesdeApi(filasApi, tipo, minRows = FILAS_INICIALES_CARTERA) {
  const tipoU = String(tipo || 'ALCANTARILLA').toUpperCase()
  const mapped = (filasApi || []).map((f, i) => {
    const cotaLomo = f.cota_lomo ?? (tipoU === 'ALCANTARILLA' ? f.terminado_filtro : null)
    return {
      orden: f.orden ?? i + 1,
      abscisa: f.abscisa ?? '',
      terreno_natural: f.terreno_natural ?? '',
      subrasante_via: f.subrasante_via ?? '',
      terminado_filtro: tipoU === 'FILTRO' ? (f.terminado_filtro ?? '') : '',
      cota_lomo: tipoU === 'ALCANTARILLA' ? (cotaLomo ?? '') : '',
      cota_fondo_excavacion: f.cota_fondo_excavacion ?? '',
      norte: f.norte ?? '',
      este: f.este ?? '',
      observacion: f.observacion ?? '',
    }
  })
  while (mapped.length < minRows) mapped.push(filaCampoVacia(mapped.length + 1))
  return mapped
}


/**
 * Al cambiar ALCANTARILLA ↔ FILTRO, copia el nivel de referencia entre columnas
 * para que no queden cotas huérfanas del tipo anterior.
 */
export function migrarFilasAlCambiarTipo(filas, tipoNuevo) {
  const tipo = String(tipoNuevo || 'ALCANTARILLA').toUpperCase()
  return (filas || []).map((f) => {
    const row = { ...f }
    const sub = row.subrasante_via
    const term = row.terminado_filtro
    if (tipo === 'FILTRO') {
      if ((term === '' || term == null) && sub !== '' && sub != null) {
        row.terminado_filtro = sub
      }
    } else if ((sub === '' || sub == null) && term !== '' && term != null) {
      row.subrasante_via = term
    }
    return row
  })
}

export function payloadFilas(filas, tipo) {
  return (filas || []).map((f, i) => {
    const base = {
      orden: i + 1,
      abscisa: numOrNull(f.abscisa),
      terreno_natural: numOrNull(f.terreno_natural),
      cota_fondo_excavacion: numOrNull(f.cota_fondo_excavacion),
      norte: numOrNull(f.norte),
      este: numOrNull(f.este),
      observacion: f.observacion || null,
      subrasante_via: null,
      terminado_filtro: null,
      cota_lomo: null,
    }
    if (tipo === 'FILTRO') {
      base.terminado_filtro = numOrNull(f.terminado_filtro)
    } else {
      base.subrasante_via = numOrNull(f.subrasante_via)
      // Cota Lomo: API + persistencia dual en terminado_filtro
      const cl = numOrNull(f.cota_lomo)
      base.cota_lomo = cl
      base.terminado_filtro = cl
    }
    return base
  }).filter((f) => (
    f.abscisa != null || f.terreno_natural != null || f.cota_fondo_excavacion != null
    || f.subrasante_via != null || f.terminado_filtro != null || f.cota_lomo != null
  ))
}

/** Huella estable de filas de cartera (alineada al backend). */
export function fingerprintFilasCartera(filas) {
  const num = (v) => {
    if (v == null || v === '') return ''
    const n = Number(v)
    if (!Number.isFinite(n)) return String(v).trim()
    const s = n.toFixed(6).replace(/\.?0+$/, '')
    return s === '-0' ? '0' : s
  }
  return (filas || [])
    .map((f) => (
      `${Number(f?.orden) || 0}|${num(f?.abscisa)}|${num(f?.terreno_natural)}|`
      + `${num(f?.cota_fondo_excavacion)}|${num(f?.subrasante_via)}|`
      + `${num(f?.cota_lomo != null && f?.cota_lomo !== '' ? f.cota_lomo : f?.terminado_filtro)}`
    ))
    .sort()
}

/** Confirma guardado solo si el backend devolvió verified + count (+ huella si viene). */
export function confirmarGuardadoCartera(res, expectedCount, payloadEnviado = null) {
  const expected = Number(expectedCount)
  if (!Number.isFinite(expected) || expected <= 0) {
    return { ok: false, error: 'No hay filas con datos para guardar.', reason: 'empty_payload' }
  }
  if (!res || typeof res !== 'object') {
    return { ok: false, error: 'Sin respuesta del servidor.', reason: 'empty_response' }
  }
  if (!res.verified) {
    return { ok: false, error: 'El servidor no confirmó la persistencia (verified).', reason: 'not_verified' }
  }
  const got = Number(res.count)
  if (!Number.isFinite(got) || got <= 0) {
    return { ok: false, error: 'El servidor no confirmó el guardado (sin conteo de filas).', reason: 'missing_count' }
  }
  if (got !== expected) {
    return {
      ok: false,
      error: `Conteo inconsistente: enviado ${expected}, confirmado ${got}.`,
      reason: 'count_mismatch',
    }
  }
  const echo = Array.isArray(res.filas_campo) ? res.filas_campo : null
  if (echo && echo.length !== expected) {
    return {
      ok: false,
      error: `El servidor devolvió ${echo.length} filas pero se enviaron ${expected}.`,
      reason: 'echo_mismatch',
    }
  }
  if (Array.isArray(res.fingerprint_orden) && res.fingerprint_orden.length && payloadEnviado) {
    const expectedFp = fingerprintFilasCartera(payloadEnviado)
    const gotFp = res.fingerprint_orden.map(String)
    if (expectedFp.join('|') !== gotFp.join('|')) {
      return {
        ok: false,
        error: 'La huella de filas guardadas no coincide con lo enviado.',
        reason: 'fingerprint_mismatch',
      }
    }
  }
  return { ok: true, count: got, version: res.version }
}

/** True si hay al menos un dato de campo diligenciado (exportable). */
export function tieneDatosExportables(filas, detalle) {
  for (const f of filas || []) {
    if ([f.abscisa, f.terreno_natural, f.subrasante_via, f.terminado_filtro, f.cota_lomo, f.cota_fondo_excavacion]
      .some((v) => v !== '' && v != null)) {
      return true
    }
  }
  const calcFilas = (detalle?.calculo?.cartera?.filas) || []
  for (const f of calcFilas) {
    if (!f?.vacio) return true
  }
  for (const f of detalle?.filas_campo || []) {
    if ([f.abscisa, f.terreno_natural, f.subrasante_via, f.terminado_filtro, f.cota_lomo, f.cota_fondo_excavacion]
      .some((v) => v != null)) {
      return true
    }
  }
  return false
}

/** Claves de georreferenciación en meta_cabecera (bloque B12:G13 del XLSM). */
export const GEO_META_KEYS = [
  'norte_abs_inicial',
  'este_abs_inicial',
  'norte_abs_final',
  'este_abs_final',
]

/**
 * Lee Norte/Este inicio y fin desde planilla + meta_cabecera.
 * Compat: si no hay meta de inicio, usa norte_ref / este_ref.
 */
export function coordsGeoDesdePlanilla(planilla) {
  const p = planilla || {}
  const meta = (p.meta_cabecera && typeof p.meta_cabecera === 'object') ? p.meta_cabecera : {}
  const pick = (metaKey, fallback) => {
    const v = meta[metaKey]
    if (v !== undefined && v !== null && v !== '') return String(v)
    if (fallback !== undefined && fallback !== null && fallback !== '') return String(fallback)
    return ''
  }
  return {
    norte_abs_inicial: pick('norte_abs_inicial', p.norte_ref),
    este_abs_inicial: pick('este_abs_inicial', p.este_ref),
    norte_abs_final: pick('norte_abs_final'),
    este_abs_final: pick('este_abs_final'),
  }
}

/** Número o null para payload API ('' → null). */
export function numOrNull(v) {
  if (v === '' || v == null) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * Payload de params para georref: meta_cabecera con 4 coords +
 * norte_ref/este_ref = inicio (WGS84 sin cambiar transform).
 */
export function payloadCoordsGeo(params) {
  const nIni = numOrNull(params?.norte_abs_inicial)
  const eIni = numOrNull(params?.este_abs_inicial)
  return {
    norte_ref: nIni,
    este_ref: eIni,
    meta_cabecera: {
      norte_abs_inicial: nIni,
      este_abs_inicial: eIni,
      norte_abs_final: numOrNull(params?.norte_abs_final),
      este_abs_final: numOrNull(params?.este_abs_final),
    },
  }
}

/** Fondo distintivo de columnas calculadas (mismo criterio Excel/PDF). */
export const CALC_CELL_BG = '#F2F2F2'

/**
 * Agrupa avisos de validación en tablas tipo Excel (Abscisa | Diferencia).
 * Evita repetir el mismo párrafo una vez por fila.
 * @param {Array<object>} avisos
 * @returns {Array<{ key: string, msg: string, detalle?: string, prioridad: string, filas: Array<{abscisa: *, diferencia: *}> }>}
 */
export function agruparAlertasValidacion(avisos) {
  const map = new Map()
  for (const a of avisos || []) {
    if (!a) continue
    const key = `${a.prioridad || 'info'}|${a.msg || ''}|${a.campo || ''}`
    if (!map.has(key)) {
      map.set(key, {
        key,
        msg: a.msg || 'Alerta',
        detalle: a.detalle || '',
        prioridad: a.prioridad || 'info',
        campo: a.campo || '',
        filas: [],
      })
    }
    const g = map.get(key)
    const abs = a.abscisa != null ? a.abscisa : null
    const dif = a.diferencia != null ? a.diferencia : null
    if (!g.filas.some((r) => r.abscisa === abs && r.diferencia === dif && r.orden === a.orden)) {
      g.filas.push({ abscisa: abs, diferencia: dif, orden: a.orden })
    }
  }
  return [...map.values()]
}

/** Validación local (espejo liviano del backend) para banner reactivo. */
export function validarFilasCarteraLocal(filas, tipo = 'ALCANTARILLA') {
  const tipoU = String(tipo || 'ALCANTARILLA').toUpperCase()
  const avisos = []
  const num = (v) => {
    if (v === '' || v == null) return null
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }
  const nivelRef = (f) => {
    const keys = tipoU === 'FILTRO'
      ? ['terminado_filtro', 'nivel_referencia', 'subrasante_via']
      : ['subrasante_via', 'nivel_referencia', 'terminado_filtro']
    for (const k of keys) {
      const v = num(f?.[k])
      if (v != null) return v
    }
    return null
  }
  ;(filas || []).forEach((f, i) => {
    const abscisa = num(f?.abscisa)
    const tn = num(f?.terreno_natural)
    const cfe = num(f?.cota_fondo_excavacion)
    const nivel = nivelRef(f)
    if ([abscisa, tn, cfe, nivel].every((v) => v == null)) return
    const orden = f?.orden ?? i + 1
    if (tn != null && cfe != null && cfe > tn) {
      avisos.push({
        prioridad: 'error', msg: 'CFE > TN', campo: 'cota_fondo_excavacion',
        detalle: 'La cota fondo no puede superar el terreno natural.',
        abscisa, diferencia: Math.round((cfe - tn) * 10000) / 10000, orden,
      })
    }
    if (nivel != null && cfe != null && nivel < cfe) {
      avisos.push({
        prioridad: 'error', msg: 'Nivel < CFE', campo: 'nivel_referencia',
        detalle: 'El nivel de referencia debe quedar sobre el fondo de excavación.',
        abscisa, diferencia: Math.round((cfe - nivel) * 10000) / 10000, orden,
      })
    }
  })
  return avisos
}

/**
 * Evidencias fotográficas por línea (Resumen / Descuentos).
 * Estructura: { cantidades: { CODIGO: [foto…] }, descuentos: {…} }
 */
export function normalizarEvidenciasFotograficas(raw) {
  const out = { cantidades: {}, descuentos: {} }
  if (!raw || typeof raw !== 'object') return out
  for (const scope of ['cantidades', 'descuentos']) {
    const bucket = raw[scope]
    if (!bucket || typeof bucket !== 'object') continue
    for (const [codigo, fotos] of Object.entries(bucket)) {
      if (!codigo || !Array.isArray(fotos)) continue
      const limpios = fotos.filter((f) => f && (f.blob_path || f.data_uri || f.url))
      if (limpios.length) out[scope][codigo] = limpios
    }
  }
  return out
}

export function fotosLineaEvidencia(evidencias, scope, codigo) {
  const ev = normalizarEvidenciasFotograficas(evidencias)
  return (ev[scope] && ev[scope][codigo]) || []
}

function _cantNoCero(v) {
  if (v == null || v === '') return false
  const n = Number(v)
  return Number.isFinite(n) && Math.abs(n) > 1e-9
}

/** Líneas de Resumen/Descuentos con cantidad ≠ 0 que exigen foto. */
export function lineasConCantidadCalculada(calculo, opts = {}) {
  const displayNeto = typeof opts.displayNeto === 'function' ? opts.displayNeto : null
  const lineas = []
  for (const n of calculo?.netos || []) {
    if (!n?.codigo) continue
    const cant = displayNeto ? displayNeto(n) : (n.neto ?? n.cantidad)
    if (!_cantNoCero(cant)) continue
    lineas.push({
      scope: 'cantidades',
      codigo: n.codigo,
      nombre: n.nombre || n.codigo,
      cantidad: cant,
    })
  }
  for (const d of calculo?.descuentos || []) {
    if (!d?.nombre || !d?.codigo) continue
    if (!_cantNoCero(d.cantidad)) continue
    lineas.push({
      scope: 'descuentos',
      codigo: d.codigo,
      nombre: d.nombre || d.codigo,
      cantidad: d.cantidad,
    })
  }
  return lineas
}

/**
 * Restrictivo: toda línea con cantidad ≠ 0 debe tener ≥1 foto.
 * @returns {{ ok: boolean, faltantes: Array, mensaje: string }}
 */
export function validarEvidenciasFotograficas(calculo, evidencias, opts = {}) {
  const ev = normalizarEvidenciasFotograficas(evidencias)
  const faltantes = []
  for (const linea of lineasConCantidadCalculada(calculo, opts)) {
    const fotos = (ev[linea.scope] && ev[linea.scope][linea.codigo]) || []
    if (!fotos.length) faltantes.push(linea)
  }
  if (!faltantes.length) return { ok: true, faltantes: [], mensaje: '' }
  const partes = faltantes.map((f) => {
    const scopeLbl = f.scope === 'cantidades' ? 'Resumen de Cantidades' : 'Descuentos Específicos'
    return `${f.nombre} (${scopeLbl})`
  })
  return {
    ok: false,
    faltantes,
    mensaje: `No se puede guardar la cartera: falta registro fotográfico en: ${partes.join('; ')}.`,
  }
}

/**
 * Nombre de planilla: obligatorio y único en el contrato (case-insensitive).
 * @param {string} nombre
 * @param {Array<{id?: string, nombre?: string}>} lista
 * @param {string|null} excludeId
 */
export function validarNombrePlanilla(nombre, lista = [], excludeId = null) {
  const nom = String(nombre ?? '').trim()
  if (!nom) {
    return { ok: false, error: 'El nombre de la planilla es obligatorio.' }
  }
  const low = nom.toLocaleLowerCase('es')
  const dup = (lista || []).find((p) => {
    if (!p) return false
    if (excludeId != null && String(p.id) === String(excludeId)) return false
    const other = String(p.nombre ?? '').trim()
    return other && other.toLocaleLowerCase('es') === low
  })
  if (dup) {
    return {
      ok: false,
      error: `Ya existe una planilla con el nombre «${nom}» en este contrato.`,
    }
  }
  return { ok: true, nombre: nom }
}

/** Extremos de abscisa desde cálculo local o filas. */
export function abscisasExtremosPlanilla(calculo, filas = []) {
  // Preferir filas de cartera (preview en vivo); totales del cálculo como respaldo.
  const vals = (filas || [])
    .map((f) => {
      const raw = f?.abscisa
      if (raw == null || raw === '') return NaN
      if (typeof raw === 'number') return raw
      const s = String(raw).trim().replace(',', '.')
      return Number(s)
    })
    .filter((n) => Number.isFinite(n))
  if (vals.length) return { absInicio: Math.min(...vals), absFinal: Math.max(...vals) }
  const tot = calculo?.cartera?.totales || {}
  const a0 = tot.abscisa_inicial
  const a1 = tot.abscisa_final
  if (a0 != null && a1 != null && Number.isFinite(Number(a0)) && Number.isFinite(Number(a1))) {
    return { absInicio: Number(a0), absFinal: Number(a1) }
  }
  return { absInicio: null, absFinal: null }
}

/**
 * Preview de líneas que se convertirán en so_registros (cantidad ≠ 0).
 * @param {object} calculo
 * @param {{ displayNeto?: Function }} [opts]
 */
export function lineasPlanillaParaReporteSicoe(calculo, opts = {}) {
  const displayNeto = typeof opts.displayNeto === 'function' ? opts.displayNeto : null
  const out = []
  const push = (scope, codigo, nombre, unidad, cantidad, itemCant) => {
    const n = Number(cantidad)
    if (!Number.isFinite(n) || Math.abs(n) <= 1e-9) return
    out.push({
      scope: String(scope || 'cantidades').trim().toLowerCase() || 'cantidades',
      codigo: String(codigo || '').trim().toUpperCase(),
      nombre: nombre || codigo,
      unidad: unidad || '',
      cantidad: Math.round(n * 100) / 100,
      item_cant_codigo: itemCant ? String(itemCant).trim().toUpperCase() : null,
    })
  }
  for (const n of calculo?.netos || []) {
    if (!n?.codigo) continue
    // Misma base que el backend (bruto); displayNeto solo si no hay bruto.
    let cant = n.bruto
    if (cant == null && displayNeto) cant = displayNeto(n)
    if (cant == null) cant = n.neto ?? n.cantidad
    push('cantidades', n.codigo, n.nombre, n.unidad, cant)
  }
  for (const d of calculo?.descuentos || []) {
    if (!d?.nombre || !d?.codigo) continue
    const cant = displayNeto && d.editable_dims
      ? (typeof opts.displayCantDesc === 'function' ? opts.displayCantDesc(d) : d.cantidad)
      : d.cantidad
    push('descuentos', d.codigo, d.nombre, d.unidad || 'm³', cant, d.item_cant_codigo)
  }
  // Descuentos de volumen (mismo origen que backend → descuentos:CODIGO).
  for (const d of calculo?.descuentos_volumen_detalle || calculo?.descuentos_altura_detalle || []) {
    if (!d?.codigo) continue
    push('descuentos', d.codigo, d.nombre || d.codigo, d.unidad || 'm³', d.cantidad, d.item_cant_codigo || d.campo)
  }
  return out
}

/** Clave estable scope:codigo para checks de asociar → so_registros. */
export function origenKeyLineaAsociarSicoe(linea) {
  const scope = String(linea?.scope || linea?._origen_tabla || 'cantidades').trim().toLowerCase() || 'cantidades'
  const codigo = String(linea?.codigo || linea?._origen_codigo || '').trim().toUpperCase()
  return `${scope}:${codigo}`
}

  /** Token de numero_reporte seguro para el nombre del archivo (mismo criterio que el backend). */
export function tokenNumeroReporteArchivo(raw) {
  if (raw == null || raw === '' || typeof raw === 'boolean') return ''
  let txt
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    txt = Number.isInteger(raw) ? String(raw) : String(raw).trim()
  } else {
    txt = String(raw).trim()
  }
  return txt.replace(/[^0-9A-Za-z._-]+/g, '')
}

/** Números vigentes, en orden y sin repetir. */
export function numerosReporteParaArchivo(links) {
  const nums = []
  const seen = new Set()
  for (const lk of links || []) {
    const token = tokenNumeroReporteArchivo(lk?.numero_reporte)
    if (!token || seen.has(token)) continue
    seen.add(token)
    nums.push(token)
  }
  return nums
}

/**
 * Nombre de descarga. Incluye "reporte" + Nº vigente antes de la extensión.
 * Sin reporte: planilla_tuberia.pdf / .xlsx (sin el código interno).
 */
export function nombreArchivoPlanillaTuberia(links, { extension = 'pdf', plantilla = false } = {}) {
  const ext = String(extension || 'pdf').trim().replace(/^\./, '') || 'pdf'
  let base = 'planilla_tuberia'
  if (plantilla) base += '_plantilla'
  const nums = numerosReporteParaArchivo(links)
  if (nums.length) base += `_reporte_${nums.join('_')}`
  return `${base}.${ext}`
}

/** Pausa entre descargas en masa para no disparar el bloqueo de múltiples archivos del navegador. */
export const PAUSA_DESCARGA_MASA_MS = 400

export function pausaDescargaMasa(ms = PAUSA_DESCARGA_MASA_MS) {
  const n = Number(ms)
  const wait = Number.isFinite(n) && n > 0 ? n : PAUSA_DESCARGA_MASA_MS
  return new Promise((resolve) => setTimeout(resolve, wait))
}

/** Avisa al ícono de Topografía que el conjunto de planillas sin reporte pudo cambiar. */
export const PLANILLA_TUBERIA_ALERTA_EVENT = 'topo-planilla-tuberia-alerta'
export const SICOE_ALERTA_SYNC_EVENT = 'sicoe-planilla-sync-alerta'

export function notifyAlertaSyncCantidades(contratoId) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return
  try {
    window.dispatchEvent(new CustomEvent(SICOE_ALERTA_SYNC_EVENT, {
      detail: { contratoId: contratoId != null && contratoId !== '' ? Number(contratoId) : null },
    }))
  } catch {
    /* noop */
  }
}

export function notifyPlanillaTuberiaAlerta(contratoId) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return
  try {
    window.dispatchEvent(new CustomEvent(PLANILLA_TUBERIA_ALERTA_EVENT, {
      detail: { contratoId: contratoId != null && contratoId !== '' ? Number(contratoId) : null },
    }))
  } catch {
    /* noop */
  }
}

/** Links SICOE guardados en meta_cabecera.sicoe_reportes */
export function linksSicoeDesdeMeta(meta) {
  const raw = meta && typeof meta === 'object' ? meta.sicoe_reportes : null
  if (!Array.isArray(raw)) return []
  return raw.filter((x) => x && x.reporte_id != null)
}

/**
 * Etiqueta compacta de reportes asociados en el listado.
 * Acepta `reportes_sicoe` del API de listado o links de meta.
 */
/** La grilla ya trae `reportes_sicoe` filtrado a reportes que existen hoy. */
export function planillaListaSinReporteVigente(planilla) {
  const links = Array.isArray(planilla?.reportes_sicoe) ? planilla.reportes_sicoe : []
  return !links.some((lk) => lk && lk.reporte_id != null)
}

export function etiquetaReportesAsociadosLista(planillaOLinks) {
  const links = Array.isArray(planillaOLinks)
    ? planillaOLinks
    : (
      Array.isArray(planillaOLinks?.reportes_sicoe)
        ? planillaOLinks.reportes_sicoe
        : linksSicoeDesdeMeta(planillaOLinks?.meta_cabecera)
    )
  const nums = []
  const seen = new Set()
  for (const lk of links || []) {
    const n = lk?.numero_reporte
    if (n == null || n === '') continue
    const key = String(n)
    if (seen.has(key)) continue
    seen.add(key)
    nums.push(`#${n}`)
  }
  return nums.length ? nums.join(', ') : '—'
}

/**
 * Acta(s) RPO del listado: vienen de los registros de los reportes vigentes.
 * Varias actas → todas; ninguna → guion.
 */
export function etiquetaActasRpoLista(planilla) {
  const actas = Array.isArray(planilla?.actas_rpo) ? planilla.actas_rpo : []
  const nums = []
  const seen = new Set()
  for (const a of actas) {
    const n = a?.numero_rpo
    if (n == null || n === '') continue
    const key = String(n)
    if (seen.has(key)) continue
    seen.add(key)
    nums.push(`#${n}`)
  }
  return nums.length ? nums.join(', ') : '—'
}

/**
 * Abscisado para la grilla de planillas: prioriza el del reporte SICOE
 * (abs_inicio/abs_final); si no hay, usa los extremos que ya trae el listado
 * (derivados de la cartera del reporte/planilla).
 */
export function etiquetaAbscisadoLista(planilla) {
  const toNum = (v) => {
    if (v == null || v === '') return null
    const n = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'))
    return Number.isFinite(n) ? n : null
  }
  let a0 = null
  let a1 = null
  const links = Array.isArray(planilla?.reportes_sicoe) ? planilla.reportes_sicoe : []
  for (const lk of links) {
    const n0 = toNum(lk?.abs_inicio)
    const n1 = toNum(lk?.abs_final)
    if (n0 != null || n1 != null) {
      a0 = n0
      a1 = n1
      break
    }
  }
  if (a0 == null && a1 == null) {
    a0 = toNum(planilla?.abs_inicio)
    a1 = toNum(planilla?.abs_final)
  }
  if (a0 == null && a1 == null) return '—'
  const s0 = a0 != null ? Number(a0).toFixed(2) : '—'
  const s1 = a1 != null ? Number(a1).toFixed(2) : '—'
  return `${s0} → ${s1}`
}

/** Celda de validación N1/N2 en listado: estado (+ fecha corta si hay). */
export function etiquetaValidacionLista(estado, fechaIso) {
  const est = String(estado || '').trim() || 'No Revisado'
  if (!fechaIso || est === 'No Revisado') return est
  try {
    const d = new Date(fechaIso)
    if (Number.isNaN(d.getTime())) return est
    const f = d.toLocaleDateString('es-CO', { dateStyle: 'short' })
    return `${est} · ${f}`
  } catch {
    return est
  }
}

/** Formato preview autocomplete: «Nº & Descripción & AbsIni - AbsFin». */
export function formatoPreviewReporteSicoe(reporte) {
  if (!reporte || typeof reporte !== 'object') return ''
  const num = reporte.numero_reporte != null ? String(reporte.numero_reporte) : '—'
  const desc = String(reporte.descripcion_actividad || '').trim() || '(sin descripción)'
  const a0 = reporte.abs_inicio
  const a1 = reporte.abs_final
  const absTxt = (a0 != null && a0 !== '') || (a1 != null && a1 !== '')
    ? `${a0 != null && a0 !== '' ? a0 : '—'} - ${a1 != null && a1 !== '' ? a1 : '—'}`
    : '— - —'
  return `${num} & ${desc} & ${absTxt}`
}

/**
 * Filtra reportes SICOE para autocomplete (número, descripción, abscisas).
 * @param {Array<object>} reportes
 * @param {string} query
 * @param {number} [limit=40]
 */
export function filtrarReportesSicoeAutocomplete(reportes, query, limit = 40) {
  const list = Array.isArray(reportes) ? reportes : []
  const s = String(query || '').trim().toLowerCase()
  const max = Math.max(1, Number(limit) || 40)
  if (!s) return list.slice(0, max)
  const out = []
  for (const r of list) {
    if (!r) continue
    const hay = [
      r.numero_reporte,
      r.descripcion_actividad,
      r.abs_inicio,
      r.abs_final,
      formatoPreviewReporteSicoe(r),
    ].map((x) => String(x ?? '').toLowerCase()).join(' ')
    if (hay.includes(s)) {
      out.push(r)
      if (out.length >= max) break
    }
  }
  return out
}

/**
 * ¿Puede el usuario pulsar «Crear reporte» o «Asociar a reporte»?
 * Tras el primer vínculo (crear o asociar) ambos quedan bloqueados,
 * excepto Desarrollador (reenvío / re-asociación de prueba).
 */
export function puedeCrearReporteSicoe({ esDesarrollador = false, linksSicoe = [] } = {}) {
  if (esDesarrollador) return true
  return !(Array.isArray(linksSicoe) && linksSicoe.length > 0)
}

/** Misma regla que crear: un solo vínculo SICOE por planilla (salvo Dev). */
export function puedeAsociarReporteSicoe(opts = {}) {
  return puedeCrearReporteSicoe(opts)
}

/**
 * Visibilidad del botón «Crear reporte»: mismo criterio que crear/editar
 * so_registros en SICOE Obra («Reporte de Cantidades»).
 * Sin crear ni editar → no se muestra el botón (oculto, no solo deshabilitado).
 */
export function puedeVerBotonCrearReporteSicoe(usuario, contratoId) {
  return (
    usuarioPuedeCrearRegistrosSicoe(usuario, contratoId)
    || usuarioPuedeEditarRegistrosSicoe(usuario, contratoId)
  )
}

/** Normaliza cantidades_manuales: OTROS → OTROS_1; garantiza EXC_ROC + ≥1 Otros.
 * Conserva `grupo` (presentación del Resumen agrupado); no altera dims ni fórmulas.
 */
export function normalizarCantidadesManuales(raw) {
  const out = []
  const seen = new Set()
  for (const d of raw || []) {
    if (!d || typeof d !== 'object') continue
    let cod = String(d.codigo || '').trim().toUpperCase()
    if (!cod) continue
    if (cod === 'OTROS') cod = 'OTROS_1'
    if (seen.has(cod)) continue
    if (cod !== 'EXC_ROC' && !(cod === 'OTROS' || cod.startsWith('OTROS_'))) continue
    seen.add(cod)
    const entry = { ...d, codigo: cod }
    const legacy = {
      prom_altura_excavacion: 'EXC',
      prom_altura_triturado: 'TRI',
      prom_altura_relleno: 'REL',
    }
    if (entry.descontar_de != null && entry.descontar_de !== '') {
      const rawDe = String(entry.descontar_de).trim()
      entry.descontar_de = legacy[rawDe] || rawDe.toUpperCase()
    }
    if (entry.grupo != null && String(entry.grupo).trim() !== '') {
      entry.grupo = String(entry.grupo).trim().toLowerCase()
    } else {
      delete entry.grupo
    }
    out.push(entry)
  }
  if (!seen.has('EXC_ROC')) out.unshift({ codigo: 'EXC_ROC' })
  if (![...seen].some((c) => c === 'OTROS' || c.startsWith('OTROS_'))) {
    out.push({ codigo: 'OTROS_1' })
  }
  return out
}

/** Siguiente código OTROS_n libre. */
export function siguienteCodigoOtros(cantManuales) {
  let max = 0
  for (const c of cantManuales || []) {
    const cod = String(c?.codigo || '').toUpperCase()
    const m = /^OTROS_(\d+)$/.exec(cod)
    if (m) max = Math.max(max, Number(m[1]))
    else if (cod === 'OTROS') max = Math.max(max, 1)
  }
  return `OTROS_${max + 1}`
}

/** Normaliza descuentos_manuales Otros: DESC_OTROS → DESC_OTROS_1; ≥1 línea. */
export function normalizarDescuentosManuales(raw) {
  const out = []
  const seen = new Set()
  for (const d of raw || []) {
    if (!d || typeof d !== 'object') continue
    let cod = String(d.codigo || '').trim().toUpperCase()
    if (!cod) continue
    if (cod === 'DESC_OTROS') cod = 'DESC_OTROS_1'
    if (!(cod === 'DESC_OTROS' || cod.startsWith('DESC_OTROS_'))) continue
    if (seen.has(cod)) continue
    seen.add(cod)
    const entry = { ...d, codigo: cod }
    if (entry.nombre == null && entry.nota != null) entry.nombre = entry.nota
    out.push(entry)
  }
  if (![...seen].some((c) => c === 'DESC_OTROS' || c.startsWith('DESC_OTROS_'))) {
    out.push({ codigo: 'DESC_OTROS_1' })
  }
  return out
}

/** Siguiente código DESC_OTROS_n libre. */
export function siguienteCodigoDescOtros(descManuales) {
  let max = 0
  for (const c of descManuales || []) {
    const cod = String(c?.codigo || '').toUpperCase()
    const m = /^DESC_OTROS_(\d+)$/.exec(cod)
    if (m) max = Math.max(max, Number(m[1]))
    else if (cod === 'DESC_OTROS') max = Math.max(max, 1)
  }
  return `DESC_OTROS_${max + 1}`
}

/**
 * Desglose visible del cálculo de atraque (solo ALCANTARILLA).
 * h = 2·r / N; sección = (h + cama)·B − Area1.
 */
export function desgloseAtraqueAlcantarilla(seccion) {
  if (!seccion || String(seccion.tipo || '').toUpperCase() !== 'ALCANTARILLA') return null
  const rel = String(seccion.relacion_atraque || '1:3')
  const den = Number(String(rel).split(':')[1]) || 3
  const r = Number(seccion.radio_externo_m)
  const h = Number(seccion.altura_relleno_m)
  const cama = Number(seccion.cama_triturado_m || 0)
  const b = Number(seccion.ancho_excavacion_m)
  const a1 = Number(seccion.area_1_m2)
  const a2 = Number(seccion.area_2_m2)
  const aTub = Number(seccion.area_tuberia_m2)
  if (![h, b, a1].every((v) => Number.isFinite(v))) return null
  const hTrit = h + (Number.isFinite(cama) ? cama : 0)
  const seccionAtraque = hTrit * b - a1
  return {
    relacion: rel,
    denominador: den,
    radio_externo_m: Number.isFinite(r) ? r : null,
    altura_atraque_m: h,
    cama_triturado_m: Number.isFinite(cama) ? cama : 0,
    ancho_excavacion_m: b,
    altura_triturado_m: hTrit,
    area_1_m2: a1,
    area_2_m2: Number.isFinite(a2) ? a2 : null,
    area_tuberia_m2: Number.isFinite(aTub) ? aTub : null,
    seccion_atraque_m2: Math.round(seccionAtraque * 1000) / 1000,
  }
}

/**
 * Pasos del desglose de atraque para UI en recuadros (sin cambiar el cálculo).
 * Cada paso: título arriba + operación completa con resultado abajo.
 * @returns {Array<{ key: string, titulo: string, operacion: string, formula: string, valor: string, unidad: string }>}
 */
export function pasosDesgloseAtraque(desglose, fmt = fmtNDash) {
  if (!desglose) return []
  const hAtr = fmt(desglose.altura_atraque_m, 3)
  const cama = fmt(desglose.cama_triturado_m, 3)
  const hTrit = fmt(desglose.altura_triturado_m, 3)
  const b = fmt(desglose.ancho_excavacion_m, 3)
  const a1 = fmt(desglose.area_1_m2, 2)
  const a2 = fmt(desglose.area_2_m2, 2)
  const sec = fmt(desglose.seccion_atraque_m2, 3)
  const formulaHatr = desglose.radio_externo_m != null
    ? `2·r/${desglose.denominador}`
    : `h_atr(${desglose.relacion})`
  return [
    {
      key: 'hatr',
      titulo: 'h_atr',
      formula: formulaHatr,
      valor: hAtr,
      unidad: 'm',
      operacion: `${formulaHatr} = ${hAtr} m`,
    },
    {
      key: 'htrit',
      titulo: 'h_trit',
      formula: `h_atr+cama`,
      valor: hTrit,
      unidad: 'm',
      operacion: `h_atr+cama = ${hAtr}+${cama} = ${hTrit} m`,
    },
    {
      key: 'seccion',
      titulo: '(h_trit×B)−A1',
      formula: `${hTrit}×${b}−${a1}`,
      valor: sec,
      unidad: 'm²',
      operacion: `${hTrit}×${b}−${a1} = ${sec} m²`,
    },
    {
      key: 'a1',
      titulo: 'A1',
      formula: 'Área 1',
      valor: a1,
      unidad: 'm²',
      operacion: `Área 1 = ${a1} m²`,
    },
    {
      key: 'a2',
      titulo: 'A2',
      formula: 'Área 2',
      valor: a2,
      unidad: 'm²',
      operacion: `Área 2 = ${a2} m²`,
    },
  ]
}
