/** Ítem de cobro y dimensiones enlazadas (planilla ↔ reporte). Solo la planilla. */

export function padreDeDescuento(codigo, itemCantCodigo) {
  const explicito = String(itemCantCodigo || '').trim().toUpperCase()
  if (explicito) return `cantidades:${explicito}`
  const cod = String(codigo || '').trim().toUpperCase()
  if (cod === 'DESC_A1' || cod === 'DESC_TUB_FILT') return 'cantidades:TRI'
  if (cod === 'DESC_A2') return 'cantidades:REL'
  if (cod.startsWith('DESC_VOL_')) return null
  return 'cantidades:EXC'
}

export function lineasSinItem(lineas, items) {
  const map = items && typeof items === 'object' ? items : {}
  const faltan = []
  for (const l of lineas || []) {
    const codigo = String(l?.codigo || '').toUpperCase()
    const scope = String(l?.scope || 'cantidades').toLowerCase()
    const origen = `${scope}:${codigo}`
    const padre = scope === 'descuentos'
      ? padreDeDescuento(codigo, l?.item_cant_codigo)
      : origen
    const item = padre ? map[padre] : null
    if (!item?.item_numero) {
      faltan.push({ origen, nombre: l?.nombre || codigo })
    }
  }
  return faltan
}

function itemDeLineaPreview(linea, items) {
  const map = items && typeof items === 'object' ? items : {}
  const codigo = String(linea?.codigo || '').toUpperCase()
  const scope = String(linea?.scope || 'cantidades').toLowerCase()
  const origen = `${scope}:${codigo}`
  const padre = scope === 'descuentos'
    ? padreDeDescuento(codigo, linea?.item_cant_codigo)
    : origen
  return padre ? map[padre] : null
}

export function origenLineaPreview(linea) {
  const codigo = String(linea?.codigo || '').trim().toUpperCase()
  const scope = String(linea?.scope || 'cantidades').trim().toLowerCase() || 'cantidades'
  return codigo ? `${scope}:${codigo}` : ''
}

export function competenciaLimpia(valor) {
  const s = String(valor || '').trim()
  return s || ''
}

/** Descuento: misma competencia que la línea de cantidad de la que descuenta. */
export function competenciaDeLineaPreview(linea, compsPorOrigen, items) {
  const map = compsPorOrigen && typeof compsPorOrigen === 'object' ? compsPorOrigen : {}
  const scope = String(linea?.scope || 'cantidades').trim().toLowerCase()
  if (scope === 'descuentos') {
    const padre = padreDeDescuento(linea?.codigo, linea?.item_cant_codigo)
    return competenciaLimpia(padre ? map[padre] : '')
  }
  const origen = origenLineaPreview(linea)
  const propia = competenciaLimpia(origen ? map[origen] : '')
  if (propia) return propia
  const item = itemDeLineaPreview(linea, items)
  return competenciaLimpia(item?.competencia)
}

export function lineasSinCompetencia(lineas, compsPorOrigen, items) {
  const faltan = []
  for (const l of lineas || []) {
    if (competenciaDeLineaPreview(l, compsPorOrigen, items)) continue
    faltan.push({
      origen: origenLineaPreview(l),
      nombre: l?.nombre || l?.codigo || 'línea',
    })
  }
  return faltan
}

export function mensajeFaltanCompetencias(faltan) {
  const nombres = (faltan || []).map((f) => f?.nombre || f?.origen || 'línea')
  const lista = nombres.slice(0, 8).join(', ')
  const extra = nombres.length > 8 ? ` y ${nombres.length - 8} más` : ''
  return `Falta competencia en: ${lista}${extra}.`
}

/** Competencias a enviar: cantidades elegidas + descuentos heredados. */
export function competenciasPorLineaParaCrear(lineas, compsPorOrigen, items) {
  const out = {}
  for (const l of lineas || []) {
    const origen = origenLineaPreview(l)
    const comp = competenciaDeLineaPreview(l, compsPorOrigen, items)
    if (origen && comp) out[origen] = comp
  }
  return out
}

/**
 * Precarga la competencia del Listado de Precios por ítem asignado.
 * Si el mismo ítem aparece con competencias distintas, no elige ninguna.
 */
export async function fetchCompetenciasListadoPorItems({
  contratoId,
  token,
  items,
  apiBase,
  capituloFallback = '',
}) {
  const map = items && typeof items === 'object' ? items : {}
  const out = {}
  if (!contratoId) return out
  const base = String(apiBase || '').replace(/\/$/, '')
  const jobs = []
  for (const [origen, it] of Object.entries(map)) {
    const numero = String(it?.item_numero || '').trim()
    if (!numero) continue
    const cap = capituloParaPrecioItem(it, capituloFallback)
    jobs.push((async () => {
      try {
        const p = new URLSearchParams({ q: numero })
        if (cap) p.set('capitulo', cap)
        const res = await fetch(
          `${base}/sicoe-obra/${contratoId}/listado-precios-busqueda?${p.toString()}`,
          { headers: token ? { Authorization: `Bearer ${token}` } : {} },
        )
        const data = res.ok ? await res.json() : []
        const rows = Array.isArray(data) ? data : []
        const lid = it?.item_listado_id
        let candidatos = rows
        if (lid != null && String(lid).trim() !== '') {
          const porId = rows.filter((r) => String(r?.id) === String(lid))
          if (porId.length) candidatos = porId
        }
        if (candidatos === rows) {
          candidatos = rows.filter((r) => {
            const n = String(r?.item_numero || '').trim()
            const same = n === numero || n.replace(/\.$/, '') === numero.replace(/\.$/, '')
            if (!same) return false
            if (!cap) return true
            return String(r?.capitulo || '').trim() === cap
          })
        }
        const comps = []
        const seen = new Set()
        for (const r of candidatos) {
          const c = competenciaLimpia(r?.competencia)
          if (!c || seen.has(c)) continue
          seen.add(c)
          comps.push(c)
        }
        if (comps.length === 1) out[origen] = comps[0]
      } catch {
        /* el usuario puede elegirla; el backend vuelve a validar */
      }
    })())
  }
  await Promise.all(jobs)
  return out
}

/** True si el V.U. del listado es usable (> 0). */
export function precioListadoUsable(precio) {
  if (precio == null || precio === '') return false
  const n = Number(precio)
  return Number.isFinite(n) && n > 0
}

/** Clave capítulo+ítem para el mapa de precios (mismo código en otro cap ≠ mismo precio). */
export function clavePrecioCapItem(capitulo, itemNumero) {
  return `${String(capitulo || '').trim()}\0${String(itemNumero || '').trim()}`
}

/**
 * Capítulo con el que se busca el precio del ítem: el propio; si falta, el del reporte.
 */
export function capituloParaPrecioItem(item, capituloReporteFallback = '') {
  const capItem = String(item?.capitulo || '').trim()
  if (capItem) return capItem
  return String(capituloReporteFallback || '').trim()
}

/**
 * Líneas con ítem cuyo (capítulo del ítem, ítem) no tiene precio en el mapa
 * `preciosPorCapItem` (clave `capitulo\\0item` → precio_unitario).
 * Un aviso por (capítulo, ítem); descuentos heredan el del padre.
 * Acepta mapa legacy plano item_numero → precio solo si no hay clave compuesta.
 */
export function lineasSinPrecio(lineas, items, preciosPorCapItem, capituloReporteFallback = '') {
  const precios = preciosPorCapItem && typeof preciosPorCapItem === 'object' ? preciosPorCapItem : {}
  const faltan = []
  const vistos = new Set()
  for (const l of lineas || []) {
    const item = itemDeLineaPreview(l, items)
    const numero = String(item?.item_numero || '').trim()
    if (!numero) continue
    const cap = capituloParaPrecioItem(item, capituloReporteFallback)
    const clave = clavePrecioCapItem(cap, numero)
    if (vistos.has(clave)) continue
    const precio = Object.prototype.hasOwnProperty.call(precios, clave)
      ? precios[clave]
      : precios[numero]
    if (precioListadoUsable(precio)) continue
    vistos.add(clave)
    const codigo = String(l?.codigo || '').toUpperCase()
    const scope = String(l?.scope || 'cantidades').toLowerCase()
    faltan.push({
      origen: `${scope}:${codigo}`,
      nombre: l?.nombre || codigo,
      item_numero: numero,
      capitulo: cap,
    })
  }
  return faltan
}

export function mensajeFaltanPrecios(faltan) {
  const partes = (faltan || []).map((f) => {
    const nom = f?.nombre || f?.origen || 'línea'
    const num = String(f?.item_numero || '').trim()
    return num ? `${nom} (${num})` : String(nom)
  })
  const lista = partes.slice(0, 8).join(', ')
  const extra = partes.length > 8 ? ` y ${partes.length - 8} más` : ''
  return `No se puede crear el reporte: faltan precios en el listado para ${lista}${extra}.`
}

/**
 * Consulta el listado de precios del contrato filtrado por capítulo e ítem.
 * Devuelve mapa item_numero → precio_unitario (solo filas del capítulo pedido).
 */
export async function fetchPreciosPorItemCapitulo({
  contratoId,
  token,
  capitulo,
  itemNumeros,
  apiBase,
}) {
  const cap = String(capitulo || '').trim()
  const nums = [...new Set(
    (itemNumeros || []).map((n) => String(n || '').trim()).filter(Boolean),
  )]
  const out = {}
  if (!contratoId || !cap || !nums.length) return out
  const base = String(apiBase || '').replace(/\/$/, '')
  await Promise.all(nums.map(async (numero) => {
    try {
      const p = new URLSearchParams({ q: numero, capitulo: cap })
      const res = await fetch(
        `${base}/sicoe-obra/${contratoId}/listado-precios-busqueda?${p.toString()}`,
        { headers: token ? { Authorization: `Bearer ${token}` } : {} },
      )
      const data = res.ok ? await res.json() : []
      const rows = Array.isArray(data) ? data : []
      const match = rows.find((r) => String(r?.item_numero || '').trim() === numero)
        || rows.find((r) => String(r?.item_numero || '').trim().replace(/\.$/, '')
          === numero.replace(/\.$/, ''))
      if (match && precioListadoUsable(match.precio_unitario)) {
        out[numero] = Number(match.precio_unitario)
      }
    } catch {
      /* el backend vuelve a validar al crear */
    }
  }))
  return out
}

/**
 * Precio por (capítulo del ítem, ítem). Agrupa los ítems asignados por su propio
 * capítulo (no el del reporte) y consulta el listado en cada uno.
 * `capituloFallback` solo aplica a ítems legacy sin capítulo guardado.
 */
export async function fetchPreciosPorItemsAsignados({
  contratoId,
  token,
  items,
  apiBase,
  capituloFallback = '',
}) {
  const map = items && typeof items === 'object' ? items : {}
  const byCap = new Map()
  for (const it of Object.values(map)) {
    const numero = String(it?.item_numero || '').trim()
    if (!numero) continue
    const cap = capituloParaPrecioItem(it, capituloFallback)
    if (!cap) continue
    if (!byCap.has(cap)) byCap.set(cap, new Set())
    byCap.get(cap).add(numero)
  }
  const out = {}
  await Promise.all([...byCap.entries()].map(async ([cap, nums]) => {
    const parcial = await fetchPreciosPorItemCapitulo({
      contratoId,
      token,
      capitulo: cap,
      itemNumeros: [...nums],
      apiBase,
    })
    for (const [numero, precio] of Object.entries(parcial)) {
      out[clavePrecioCapItem(cap, numero)] = precio
    }
  }))
  return out
}

/** Misma regla que `item_capitulo_distinto`: vacío en cualquiera de los dos no es diferencia. */
export function capituloItemDistinto(item, capituloReporte) {
  const capItem = String(item?.capitulo || '').trim()
  const capRep = String(capituloReporte || '').trim()
  if (!capItem || !capRep) return false
  return capItem !== capRep
}

/** Primer ítem de otro capítulo, con el texto que ya mostraba el formulario. */
export function mensajeCapituloDistinto(lineas, items, capituloReporte) {
  const map = items && typeof items === 'object' ? items : {}
  const capRep = String(capituloReporte || '').trim()
  for (const l of lineas || []) {
    const codigo = String(l?.codigo || '').toUpperCase()
    const scope = String(l?.scope || 'cantidades').toLowerCase()
    const origen = `${scope}:${codigo}`
    const padre = scope === 'descuentos'
      ? padreDeDescuento(codigo, l?.item_cant_codigo)
      : origen
    const item = padre ? map[padre] : null
    if (!item || !capituloItemDistinto(item, capRep)) continue
    const numero = item.item_numero
    const cap = item.capitulo
    return `El ítem ${numero} pertenece al capítulo «${cap}» y el reporte usa «${capRep}».`
  }
  return ''
}

export function etiquetaItem(item) {
  if (!item?.item_numero) return ''
  const desc = String(item.descripcion || '').trim()
  return desc ? `${item.item_numero} · ${desc}` : String(item.item_numero)
}

function num(v) {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}

function igual(a, b) {
  const aa = num(a)
  const bb = num(b)
  if (aa == null && bb == null) return true
  if (aa == null || bb == null) return false
  return Math.abs(aa - bb) <= 0.001
}

function overrideVigente(ov, natural) {
  if (!ov || typeof ov !== 'object') return false
  const base = ov.base
  if (!base || typeof base !== 'object') return true
  for (const k of ['long', 'ancho', 'espesor', 'cantidad']) {
    if (!Object.prototype.hasOwnProperty.call(base, k)) continue
    if (!igual(base[k], natural?.[k])) return false
  }
  return true
}

function naturalDe(calculo, origen) {
  const [tabla, codigoRaw] = String(origen || '').split(':')
  const codigo = String(codigoRaw || '').toUpperCase()
  if (tabla === 'cantidades') {
    const n = (calculo?.netos || []).find((x) => String(x?.codigo || '').toUpperCase() === codigo)
    if (!n) return {}
    return { long: n.long, ancho: n.ancho, espesor: n.espesor, cantidad: n.bruto }
  }
  const fuentes = [
    ...(calculo?.descuentos || []),
    ...(calculo?.descuentos_volumen_detalle || []),
  ]
  const d = fuentes.find((x) => String(x?.codigo || '').toUpperCase() === codigo)
  if (!d) return {}
  return { long: d.long, ancho: d.ancho, espesor: d.espesor, cantidad: d.cantidad }
}

function aplicarNeto(row, ov) {
  const nuevo = { ...row }
  for (const k of ['long', 'ancho', 'espesor']) {
    if (ov[k] != null && ov[k] !== '') nuevo[k] = num(ov[k])
  }
  if (ov.cantidad == null || ov.cantidad === '') return nuevo
  const nuevoBruto = num(ov.cantidad)
  const viejoBruto = num(row.bruto)
  const viejoNeto = num(row.neto)
  const baseBruto = viejoBruto == null ? (viejoNeto ?? 0) : viejoBruto
  const baseNeto = viejoNeto == null ? baseBruto : viejoNeto
  nuevo.bruto = nuevoBruto
  nuevo.neto = Math.round(((baseNeto || 0) + (nuevoBruto || 0) - (baseBruto || 0)) * 100) / 100
  return nuevo
}

function aplicarDesc(row, ov) {
  const nuevo = { ...row }
  for (const k of ['long', 'ancho', 'espesor']) {
    if (ov[k] != null && ov[k] !== '') nuevo[k] = num(ov[k])
  }
  if (ov.cantidad != null && ov.cantidad !== '') nuevo.cantidad = Math.abs(num(ov.cantidad) || 0)
  return nuevo
}

/** Muestra en la planilla las dimensiones empujadas desde el reporte, si la base no cambió. */
export function aplicarDimsEnlace(calculo, dims) {
  if (!calculo) return calculo
  if (!dims || typeof dims !== 'object' || !Object.keys(dims).length) return calculo
  const netos = (calculo.netos || []).map((n) => {
    const key = `cantidades:${String(n?.codigo || '').toUpperCase()}`
    const ov = dims[key]
    if (ov && overrideVigente(ov, naturalDe(calculo, key))) return aplicarNeto(n, ov)
    return n
  })
  const descuentos = (calculo.descuentos || []).map((d) => {
    const key = `descuentos:${String(d?.codigo || '').toUpperCase()}`
    const ov = dims[key]
    if (ov && overrideVigente(ov, naturalDe(calculo, key))) return aplicarDesc(d, ov)
    return d
  })
  return { ...calculo, netos, descuentos }
}
