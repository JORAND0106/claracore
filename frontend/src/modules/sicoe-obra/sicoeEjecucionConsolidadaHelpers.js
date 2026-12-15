/**
 * Vista consolidada tipo informe mensual de ejecución.
 * Modos de agrupación (extensibles vía SICOE_EJEC_MODOS_AGRUPACION):
 *   - tramo_capitulo_item (default): Tramo → Capítulo → Ítem → registros
 *   - capitulo_item: Capítulo → Ítem → registros (suma todos los tramos)
 * Cantidad / costo: mismas reglas que CPI / informe / memorias
 *   (excelRound comercial: 5 aleja del cero; ROUND0(ROUND(Σcant)×VU)).
 * Capítulo de agrupación: capitulo_efectivo del ítem (listado), no el del reporte.
 */
import { excelRound, redondearCantidad } from './sicoeCantidadRedondeo.js'
import { costoDirectoDesdeListado, vuEfectivoFila } from './sicoeCantidadesPorItemHelpers.js'
import { chipValidacionNivel } from './sicoeCantidadesGrillaHelpers.js'
import {
  sicoeFmtAbscisasRegistro,
  sicoeFmtCostadoRegistro,
} from './sicoeLocalizacionHelpers.js'
import { calcularCantidadRegistro, sicoeEsVarillaRegistro } from './sicoeVarilla.js'

export { sicoeFmtAbscisasRegistro, sicoeFmtCostadoRegistro }

/** Catálogo de modos — agregar aquí nuevas agrupaciones futuras. */
export const SICOE_EJEC_MODO_TRAMO_CAP_ITEM = 'tramo_capitulo_item'
export const SICOE_EJEC_MODO_CAP_ITEM = 'capitulo_item'

export const SICOE_EJEC_MODOS_AGRUPACION = Object.freeze([
  Object.freeze({
    id: SICOE_EJEC_MODO_TRAMO_CAP_ITEM,
    label: 'Tramo › Capítulo › Ítem',
    defaultNivel: 3,
    niveles: Object.freeze([
      Object.freeze({ n: 1, title: 'Nivel 1 — Solo tramos (con subtotales)' }),
      Object.freeze({ n: 2, title: 'Nivel 2 — Tramos y capítulos' }),
      Object.freeze({ n: 3, title: 'Nivel 3 — Tramos, capítulos e ítems' }),
      Object.freeze({ n: 4, title: 'Nivel 4 — Todo, incluidos los registros' }),
    ]),
  }),
  Object.freeze({
    id: SICOE_EJEC_MODO_CAP_ITEM,
    label: 'Capítulo › Ítem',
    defaultNivel: 2,
    niveles: Object.freeze([
      Object.freeze({ n: 1, title: 'Nivel 1 — Solo capítulos (con subtotales)' }),
      Object.freeze({ n: 2, title: 'Nivel 2 — Capítulos e ítems' }),
      Object.freeze({ n: 3, title: 'Nivel 3 — Todo, incluidos los registros' }),
    ]),
  }),
])

export function sicoeEjecModoAgrupacion(id) {
  const found = SICOE_EJEC_MODOS_AGRUPACION.find((m) => m.id === id)
  return found || SICOE_EJEC_MODOS_AGRUPACION[0]
}

export function sicoeTramoLabel(tramo) {
  const s = String(tramo || '').trim()
  return s || 'Sin tramo'
}

/** Capítulo de agrupación: efectivo del listado si viene; si no, el guardado. */
export function sicoeCapituloEfectivoLabel(reg) {
  const eff = String(reg?.capitulo_efectivo || '').trim()
  if (eff) return eff
  const raw = String(reg?.capitulo || '').trim()
  return raw || 'Sin capítulo'
}

export function sicoeClaveItemEjecucion(reg, modo = SICOE_EJEC_MODO_TRAMO_CAP_ITEM) {
  const cap = sicoeCapituloEfectivoLabel(reg)
  const item = String(reg?.item_numero || '').trim() || 'Sin ítem'
  if (modo === SICOE_EJEC_MODO_CAP_ITEM) {
    return [cap, item].join('\u0001')
  }
  return [sicoeTramoLabel(reg?.tramo), cap, item].join('\u0001')
}

function _num(v) {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/** Redondeo comercial por ítem (2 dp; HA → 3 dp; anti-cero). */
function _roundCantItem(v, unidad = null) {
  return redondearCantidad(v, unidad)
}

/** Totales de capítulo/tramo: comercial a 3 dp (cubre HA sin perder milésimas). */
function _roundCantAgregada(v) {
  return excelRound(v, 3)
}

/** Redondeo comercial de costos/totales enteros (pesos). */
function _roundCosto(v) {
  return excelRound(v, 0)
}

function _tieneDimsMedicion(reg) {
  return [reg?.longitud, reg?.ancho, reg?.espesor, reg?.cantidad].some(
    (x) => x !== '' && x != null,
  )
}

function _cmpStr(a, b) {
  return String(a || '').localeCompare(String(b || ''), 'es', { numeric: true, sensitivity: 'base' })
}

/**
 * Conteos de validación por estado+nivel (chip consolidado de cada registro).
 * @returns {{ chips: Array<{label:string,estado:string,nivel:number|null,count:number}>, total: number }}
 */
export function sicoeContarValidacionItem(registros, nivelesActivos = [1, 2, 3]) {
  const map = new Map()
  for (const r of registros || []) {
    const chip = chipValidacionNivel(r, nivelesActivos)
    const k = `${chip.estado}|${chip.nivel ?? ''}|${chip.label}`
    const prev = map.get(k)
    if (prev) prev.count += 1
    else map.set(k, { label: chip.label, estado: chip.estado, nivel: chip.nivel, count: 1 })
  }
  const chips = [...map.values()].sort((a, b) => {
    const ea = String(a.estado).localeCompare(String(b.estado), 'es')
    if (ea) return ea
    return (Number(a.nivel) || 0) - (Number(b.nivel) || 0)
  })
  return { chips, total: (registros || []).length }
}

/**
 * Enriquece un registro con VU / costo efectivos (paridad CPI / memorias).
 * Con dimensiones: recalcula L×A×E×C con redondeo comercial (evita −3,525 → −3,52).
 * Sin dimensiones: usa cantidad_total guardada; el CD siempre sale de cant×VU comercial.
 */
export function sicoeRegistroCostoEfectivo(reg, payloadVu = null) {
  const vu = vuEfectivoFila(reg, payloadVu)
  let cant
  if (_tieneDimsMedicion(reg)) {
    cant = calcularCantidadRegistro({
      longitud: reg.longitud,
      ancho: reg.ancho,
      espesor: reg.espesor,
      cantidad: reg.cantidad,
      unidad: reg.unidad,
      es_varilla: sicoeEsVarillaRegistro(reg),
      peso_kg_m: reg.peso_kg_m,
      diametro_varilla: reg.diametro_varilla,
    })
  } else {
    cant = _num(reg?.cantidad_total ?? reg?.cantidad)
  }
  const costo = costoDirectoDesdeListado(cant, vu)
  return { vu, cant, costo }
}

function _enriquecerRegistro(raw, payloadVu) {
  const { vu, cant, costo } = sicoeRegistroCostoEfectivo(raw, payloadVu)
  const capitulo = sicoeCapituloEfectivoLabel(raw)
  const item = String(raw?.item_numero || '').trim() || 'Sin ítem'
  const sinPrecio = !!raw?.sin_precio_listado || (item !== 'Sin ítem' && !(vu > 0))
  return {
    ...raw,
    _vu_efectivo: vu,
    _cant_efectiva: cant,
    _costo_efectivo: costo,
    _capitulo_efectivo: capitulo,
    _sin_precio_listado: sinPrecio,
    _item_numero: item,
  }
}

function _finalizarItem(it, key) {
  const regs = [...it.registros].sort((a, b) => {
    const nr = (Number(a.numero_reporte) || 0) - (Number(b.numero_reporte) || 0)
    if (nr) return nr
    const nreg = (Number(a.numero_registro) || 0) - (Number(b.numero_registro) || 0)
    if (nreg) return nreg
    return _cmpStr(sicoeTramoLabel(a.tramo), sicoeTramoLabel(b.tramo))
  })
  // Canónico panel /analisis: ROUND0(ROUND comercial(Σcant)×VU) por ítem.
  const cantSum = regs.reduce((s, r) => s + _num(r._cant_efectiva), 0)
  const cant = _roundCantItem(cantSum, it.unidad)
  const vu = it.vlr_unitario > 0 ? it.vlr_unitario : 0
  const costo = it.sin_precio_listado || !(vu > 0)
    ? 0
    : costoDirectoDesdeListado(cant, vu)
  return {
    ...it,
    key,
    registros: regs,
    cantidad: cant,
    costo,
  }
}

function _sortItems(items) {
  return items.sort((a, b) => {
    if (a.item_numero === 'Sin ítem') return 1
    if (b.item_numero === 'Sin ítem') return -1
    return _cmpStr(a.item_numero, b.item_numero)
  })
}

function _pushEnItemMap(itemsMap, reg) {
  const itemKey = reg._item_numero
  if (!itemsMap.has(itemKey)) {
    itemsMap.set(itemKey, {
      item_numero: itemKey,
      descripcion: String(reg.item_descripcion || '').trim(),
      unidad: String(reg.unidad || '').trim(),
      vlr_unitario: reg._vu_efectivo,
      sin_precio_listado: reg._sin_precio_listado,
      cantidad: 0,
      costo: 0,
      registros: [],
    })
  }
  const iNode = itemsMap.get(itemKey)
  iNode.registros.push(reg)
  if (!iNode.descripcion && reg.item_descripcion) {
    iNode.descripcion = String(reg.item_descripcion).trim()
  }
  if (!iNode.unidad && reg.unidad) iNode.unidad = String(reg.unidad).trim()
  if (!(iNode.vlr_unitario > 0) && reg._vu_efectivo > 0) iNode.vlr_unitario = reg._vu_efectivo
  if (reg._sin_precio_listado) iNode.sin_precio_listado = true
}

function _totalesYSinPrecioDesdeCaps(capitulos, registrosLen) {
  let totalCantidad = 0
  let totalCosto = 0
  const itemsSinPrecio = []
  let totalItems = 0
  for (const c of capitulos) {
    totalCantidad += c.cantidad
    totalCosto += c.costo
    totalItems += c.items.length
    for (const it of c.items) {
      if (it.sin_precio_listado && it.item_numero !== 'Sin ítem') {
        itemsSinPrecio.push({
          tramo: null,
          capitulo: c.capitulo,
          item: it.item_numero,
          nRegs: (it.registros || []).length,
        })
      }
    }
  }
  return {
    totalCantidad: _roundCantAgregada(totalCantidad),
    totalCosto: _roundCosto(totalCosto),
    totalRegistros: registrosLen,
    totalItems,
    itemsSinPrecio,
  }
}

function _construirTramoCapituloItem(registros, { nivelesActivos, payloadVu }) {
  const byTramo = new Map()

  for (const raw of registros || []) {
    const reg = _enriquecerRegistro(raw, payloadVu)
    const tramo = sicoeTramoLabel(reg.tramo)
    const capitulo = reg._capitulo_efectivo

    if (!byTramo.has(tramo)) {
      byTramo.set(tramo, { tramo, cantidad: 0, costo: 0, capitulos: new Map() })
    }
    const tNode = byTramo.get(tramo)

    if (!tNode.capitulos.has(capitulo)) {
      tNode.capitulos.set(capitulo, { capitulo, cantidad: 0, costo: 0, items: new Map() })
    }
    const cNode = tNode.capitulos.get(capitulo)
    _pushEnItemMap(cNode.items, reg)
  }

  const tramos = [...byTramo.values()]
    .map((t) => {
      const capitulos = [...t.capitulos.values()]
        .map((c) => {
          const items = _sortItems(
            [...c.items.values()].map((it) => {
              const finalized = _finalizarItem(it, `${t.tramo}\u0001${c.capitulo}\u0001${it.item_numero}`)
              return {
                ...finalized,
                validacion: sicoeContarValidacionItem(finalized.registros, nivelesActivos),
              }
            }),
          )
          const cantidad = _roundCantAgregada(items.reduce((s, it) => s + it.cantidad, 0))
          const costo = _roundCosto(items.reduce((s, it) => s + it.costo, 0))
          return {
            key: `${t.tramo}\u0001${c.capitulo}`,
            capitulo: c.capitulo,
            cantidad,
            costo,
            items,
          }
        })
        .sort((a, b) => _cmpStr(a.capitulo, b.capitulo))
      const cantidad = _roundCantAgregada(capitulos.reduce((s, c) => s + c.cantidad, 0))
      const costo = _roundCosto(capitulos.reduce((s, c) => s + c.costo, 0))
      return {
        key: t.tramo,
        tramo: t.tramo,
        cantidad,
        costo,
        capitulos,
      }
    })
    .sort((a, b) => _cmpStr(a.tramo, b.tramo))

  const itemsSinPrecio = []
  for (const t of tramos) {
    for (const c of t.capitulos) {
      for (const it of c.items) {
        if (it.sin_precio_listado && it.item_numero !== 'Sin ítem') {
          itemsSinPrecio.push({
            tramo: t.tramo,
            capitulo: c.capitulo,
            item: it.item_numero,
            nRegs: (it.registros || []).length,
          })
        }
      }
    }
  }

  let totalCantidad = 0
  let totalCosto = 0
  for (const t of tramos) {
    totalCantidad += t.cantidad
    totalCosto += t.costo
  }

  return {
    modo: SICOE_EJEC_MODO_TRAMO_CAP_ITEM,
    tramos,
    capitulos: [],
    totalCantidad: _roundCantAgregada(totalCantidad),
    totalCosto: _roundCosto(totalCosto),
    totalRegistros: (registros || []).length,
    totalItems: tramos.reduce((n, t) => n + t.capitulos.reduce((m, c) => m + c.items.length, 0), 0),
    itemsSinPrecio,
  }
}

function _construirCapituloItem(registros, { nivelesActivos, payloadVu }) {
  const byCap = new Map()

  for (const raw of registros || []) {
    const reg = _enriquecerRegistro(raw, payloadVu)
    const capitulo = reg._capitulo_efectivo
    if (!byCap.has(capitulo)) {
      byCap.set(capitulo, { capitulo, items: new Map() })
    }
    _pushEnItemMap(byCap.get(capitulo).items, reg)
  }

  const capitulos = [...byCap.values()]
    .map((c) => {
      const items = _sortItems(
        [...c.items.values()].map((it) => {
          const finalized = _finalizarItem(it, `${c.capitulo}\u0001${it.item_numero}`)
          return {
            ...finalized,
            validacion: sicoeContarValidacionItem(finalized.registros, nivelesActivos),
          }
        }),
      )
      const cantidad = _roundCantAgregada(items.reduce((s, it) => s + it.cantidad, 0))
      const costo = _roundCosto(items.reduce((s, it) => s + it.costo, 0))
      return {
        key: c.capitulo,
        capitulo: c.capitulo,
        cantidad,
        costo,
        items,
      }
    })
    .sort((a, b) => _cmpStr(a.capitulo, b.capitulo))

  return {
    modo: SICOE_EJEC_MODO_CAP_ITEM,
    tramos: [],
    capitulos,
    ..._totalesYSinPrecioDesdeCaps(capitulos, (registros || []).length),
  }
}

/**
 * Construye el árbol según modo de agrupación.
 * @param {object[]} registros
 * @param {{ nivelesActivos?: number[], payloadVu?: any, modoAgrupacion?: string }} [opts]
 */
export function sicoeConstruirArbolEjecucion(registros, {
  nivelesActivos = [1, 2, 3],
  payloadVu = null,
  modoAgrupacion = SICOE_EJEC_MODO_TRAMO_CAP_ITEM,
} = {}) {
  const modo = sicoeEjecModoAgrupacion(modoAgrupacion).id
  if (modo === SICOE_EJEC_MODO_CAP_ITEM) {
    return _construirCapituloItem(registros, { nivelesActivos, payloadVu })
  }
  return _construirTramoCapituloItem(registros, { nivelesActivos, payloadVu })
}

/** Raíces visibles del árbol (tramos o capítulos según modo). */
export function sicoeEjecRaices(arbol) {
  if (arbol?.modo === SICOE_EJEC_MODO_CAP_ITEM) return arbol.capitulos || []
  return arbol?.tramos || []
}

export function sicoeEjecTieneDatos(arbol) {
  return sicoeEjecRaices(arbol).length > 0
}

/**
 * Filas planas para Excel: subtotales según modo + opcional detalle de registros.
 * `incluirRegistros=false` → solo niveles agregados (como vista recogida).
 */
export function sicoeFilasExcelEjecucion(arbol, { verEco = true, incluirRegistros = true } = {}) {
  const headers = [
    'Nivel',
    'Tramo',
    'Capítulo',
    'Ítem',
    'Descripción',
    'Und',
    ...(verEco ? ['Vlr unitario'] : []),
    'Cantidad',
    ...(verEco ? ['Costo Directo'] : []),
    'Validación',
    'N° Reporte',
    'N° Registro',
    'Abscisas',
    'Costado',
    ...(verEco ? ['Sin precio listado'] : []),
  ]
  const rows = []
  const modo = arbol?.modo || SICOE_EJEC_MODO_TRAMO_CAP_ITEM
  const celdasVaciasUbicacion = ['', '']

  const pushItemYRegs = (it, { tramoLabel, capitulo }) => {
    const valTxt = (it.validacion?.chips || [])
      .map((ch) => `${ch.count}× ${ch.estado}${ch.nivel != null ? ` N${ch.nivel}` : ''}`)
      .join('; ')
    rows.push([
      'Ítem',
      tramoLabel,
      capitulo,
      it.item_numero,
      it.descripcion,
      it.unidad,
      ...(verEco ? [it.sin_precio_listado ? '' : (it.vlr_unitario || '')] : []),
      it.cantidad,
      ...(verEco ? [it.sin_precio_listado ? '' : it.costo] : []),
      valTxt,
      '',
      '',
      ...celdasVaciasUbicacion,
      ...(verEco ? [it.sin_precio_listado ? 'Sí' : ''] : []),
    ])
    if (incluirRegistros) {
      for (const r of it.registros || []) {
        const chip = chipValidacionNivel(r)
        rows.push([
          'Registro',
          sicoeTramoLabel(r.tramo),
          capitulo,
          it.item_numero,
          it.descripcion,
          it.unidad,
          ...(verEco ? [r._sin_precio_listado ? '' : (r._vu_efectivo ?? it.vlr_unitario ?? '')] : []),
          r._cant_efectiva ?? r.cantidad_total ?? '',
          ...(verEco ? [r._sin_precio_listado ? '' : (r._costo_efectivo ?? '')] : []),
          `${chip.estado}${chip.nivel != null ? ` N${chip.nivel}` : ''}`,
          r.numero_reporte ?? '',
          r.numero_registro ?? '',
          sicoeFmtAbscisasRegistro(r),
          sicoeFmtCostadoRegistro(r),
          ...(verEco ? [r._sin_precio_listado ? 'Sí' : ''] : []),
        ])
      }
    }
  }

  if (modo === SICOE_EJEC_MODO_CAP_ITEM) {
    for (const c of arbol?.capitulos || []) {
      rows.push([
        'Capítulo',
        '',
        c.capitulo,
        '',
        '',
        '',
        ...(verEco ? [''] : []),
        c.cantidad,
        ...(verEco ? [c.costo] : []),
        '',
        '',
        '',
        ...celdasVaciasUbicacion,
        ...(verEco ? [''] : []),
      ])
      for (const it of c.items || []) {
        pushItemYRegs(it, { tramoLabel: '', capitulo: c.capitulo })
      }
    }
  } else {
    for (const t of arbol?.tramos || []) {
      rows.push([
        'Tramo',
        t.tramo,
        '',
        '',
        '',
        '',
        ...(verEco ? [''] : []),
        t.cantidad,
        ...(verEco ? [t.costo] : []),
        '',
        '',
        '',
        ...celdasVaciasUbicacion,
        ...(verEco ? [''] : []),
      ])
      for (const c of t.capitulos || []) {
        rows.push([
          'Capítulo',
          t.tramo,
          c.capitulo,
          '',
          '',
          '',
          ...(verEco ? [''] : []),
          c.cantidad,
          ...(verEco ? [c.costo] : []),
          '',
          '',
          '',
          ...celdasVaciasUbicacion,
          ...(verEco ? [''] : []),
        ])
        for (const it of c.items || []) {
          pushItemYRegs(it, { tramoLabel: t.tramo, capitulo: c.capitulo })
        }
      }
    }
  }

  rows.push([
    'TOTAL',
    '',
    '',
    '',
    '',
    '',
    ...(verEco ? [''] : []),
    arbol?.totalCantidad ?? 0,
    ...(verEco ? [arbol?.totalCosto ?? 0] : []),
    '',
    '',
    '',
    ...celdasVaciasUbicacion,
    ...(verEco ? [''] : []),
  ])
  return { headers, rows }
}
