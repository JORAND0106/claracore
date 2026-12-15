/**
 * Cliente API — módulo Almacén.
 */
import { API_BASE } from '../apiBase'
import { openPosPdfBlob, printPosPdfBlob } from './almacenPosPrint'

function headers(token, extra = {}) {
  return {
    Authorization: `Bearer ${token}`,
    ...extra,
  }
}

async function parseJson(res) {
  let data = {}
  try {
    data = await res.json()
  } catch {
    data = {}
  }
  if (!res.ok) {
    const detail = data.detail
    if (detail && typeof detail === 'object' && detail.code === 'POSIBLE_DUPLICADO') {
      const err = new Error(detail.message || 'Posible entrada duplicada')
      err.code = 'POSIBLE_DUPLICADO'
      err.detalle = detail
      err.status = res.status
      throw err
    }
    const msg = detail || data.message || (res.statusText && res.statusText !== 'OK' ? res.statusText : null) || `Error ${res.status}`
    throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg))
  }
  return data
}

/** Envuelve fetch para mapear errores de red a mensajes claros. */
async function fetchJson(url, options) {
  try {
    const res = await fetch(url, options)
    return await parseJson(res)
  } catch (err) {
    const msg = String(err?.message || err || '')
    if (/failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(msg)) {
      throw new Error('Failed to fetch')
    }
    throw err
  }
}

/** Respuesta de listados: garantiza array aunque el proxy devuelva basura. */
async function parseJsonList(res) {
  const data = await parseJson(res)
  return Array.isArray(data) ? data : []
}

export function createAlmacenApi(contratoId, tokenOrGetter) {
  const resolveToken = () => {
    if (typeof tokenOrGetter === 'function') {
      try {
        return String(tokenOrGetter() || '')
      } catch {
        return ''
      }
    }
    return String(tokenOrGetter || '')
  }
  const authHeaders = (extra = {}) => headers(resolveToken(), extra)
  const base = `${API_BASE}/almacen/${contratoId}`

  return {
    getConfig: () =>
      fetch(`${base}/config`, { headers: authHeaders() }).then(parseJson),

    updateConfig: (body) =>
      fetch(`${base}/config`, {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }).then(parseJson),

    getPresupuestoItems: () =>
      fetch(`${base}/presupuesto-items`, { headers: authHeaders() }).then(parseJsonList),

    getListadoCapitulos: () =>
      fetch(`${base}/listado-capitulos`, { headers: authHeaders() }).then(parseJsonList),

    getListadoItems: (capitulo) =>
      fetch(`${base}/listado-items?capitulo=${encodeURIComponent(capitulo)}`, { headers: authHeaders() }).then(parseJsonList),

    searchInsumos: (q = '') =>
      fetch(`${base}/insumos/search?q=${encodeURIComponent(q)}`, { headers: authHeaders() }).then(parseJsonList),

    searchInsumosCatalog: (q = '', limit = 50, offset = 0) =>
      fetch(`${base}/insumos/catalog?q=${encodeURIComponent(q)}&limit=${limit}&offset=${offset}`, { headers: authHeaders() }).then(parseJson),

    createInsumoForm: (formData) =>
      fetch(`${base}/insumos`, {
        method: 'POST',
        headers: authHeaders(),
        body: formData,
      }).then(parseJson),

    createInsumo: (body) =>
      fetch(`${base}/insumos/json`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }).then(parseJson),

    deleteInsumo: (insumoId) =>
      fetch(`${base}/insumos/${insumoId}`, {
        method: 'DELETE',
        headers: authHeaders(),
      }).then(parseJson),

    listPreciosInsumoProveedor: (insumoId) =>
      fetch(`${base}/insumos/${insumoId}/precios-proveedor`, { headers: authHeaders() }).then(parseJsonList),

    listOfertasProveedorInsumo: (insumoId) =>
      fetch(`${base}/insumos/${insumoId}/ofertas-proveedor`, { headers: authHeaders() }).then(parseJson),

    searchProveedores: (q = '') =>
      fetch(`${base}/proveedores/search?q=${encodeURIComponent(q)}`, { headers: authHeaders() }).then(parseJsonList),

    createProveedor: (body) =>
      fetch(`${base}/proveedores`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }).then(parseJson),

    getTransportadorPorPlaca: (placa) =>
      fetch(`${base}/transportadores/por-placa?placa=${encodeURIComponent(placa)}`, {
        headers: authHeaders(),
      }).then(parseJson),

    searchTransportadores: (q = '') =>
      fetch(`${base}/transportadores/search?q=${encodeURIComponent(q)}`, {
        headers: authHeaders(),
      }).then(parseJsonList),

    getPresupuestoRegistros: (capitulo, item, pkId, excludeSolicitudId, insumoId) => {
      const params = new URLSearchParams({
        capitulo,
        item,
        pk_id: pkId,
      })
      if (excludeSolicitudId) params.set('exclude_solicitud_id', String(excludeSolicitudId))
      if (insumoId) params.set('insumo_id', String(insumoId))
      return fetch(`${base}/presupuesto-registros?${params}`, { headers: authHeaders() }).then(parseJson)
    },

    getPresupuestoTramos: (capitulo, item, excludeSolicitudId, insumoId) => {
      const params = new URLSearchParams({
        capitulo: capitulo || '',
        item: item || '',
      })
      if (excludeSolicitudId) params.set('exclude_solicitud_id', String(excludeSolicitudId))
      if (insumoId) params.set('insumo_id', String(insumoId))
      return fetch(`${base}/presupuesto-tramos?${params}`, { headers: authHeaders() }).then(parseJson)
    },

    getPresupuestoTramoPks: (capitulo, item, tramo, excludeSolicitudId, insumoId) => {
      const params = new URLSearchParams({
        capitulo: capitulo || '',
        item: item || '',
        tramo: tramo == null ? '' : String(tramo),
      })
      if (excludeSolicitudId) params.set('exclude_solicitud_id', String(excludeSolicitudId))
      if (insumoId) params.set('insumo_id', String(insumoId))
      return fetch(`${base}/presupuesto-tramo-pks?${params}`, { headers: authHeaders() }).then(parseJson)
    },

    getPresupuestoTramoDetalle: (capitulo, item, tramo, excludeSolicitudId, insumoId) => {
      const params = new URLSearchParams({
        capitulo: capitulo || '',
        item: item || '',
        tramo: tramo == null ? '' : String(tramo),
      })
      if (excludeSolicitudId) params.set('exclude_solicitud_id', String(excludeSolicitudId))
      if (insumoId) params.set('insumo_id', String(insumoId))
      return fetch(`${base}/presupuesto-tramo-detalle?${params}`, { headers: authHeaders() }).then(parseJson)
    },

    getPresupuestoContext: (presupuestoId, pkId, cantidad, excludeSolicitudId, insumoId) => {
      const params = new URLSearchParams({
        presupuesto_id: String(presupuestoId),
        pk_id: pkId,
        cantidad: String(cantidad || 0),
      })
      if (excludeSolicitudId) params.set('exclude_solicitud_id', String(excludeSolicitudId))
      if (insumoId) params.set('insumo_id', String(insumoId))
      return fetch(`${base}/presupuesto-context?${params}`, { headers: authHeaders() }).then(parseJson)
    },

    previewInsumoLine: (body) =>
      fetch(`${base}/insumos/preview-line`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }).then(parseJson),

    listSolicitudes: (estado, {
      resumen = true,
      limit = 80,
      offset = 0,
      q = '',
      estados = [],
      con_oc,
      oc_parcial,
    } = {}) => {
      const params = new URLSearchParams()
      if (estado) params.set('estado', estado)
      const estadosList = Array.isArray(estados) ? estados.filter(Boolean) : []
      if (estadosList.length) params.set('estados', estadosList.join(','))
      if (con_oc) params.set('con_oc', 'true')
      if (oc_parcial) params.set('oc_parcial', 'true')
      params.set('resumen', resumen ? 'true' : 'false')
      params.set('limit', String(limit))
      params.set('offset', String(offset))
      const texto = String(q || '').trim()
      if (texto) params.set('q', texto)
      const qs = `?${params.toString()}`
      return fetch(`${base}/solicitudes${qs}`, { headers: authHeaders() })
        .then(parseJson)
        .then((data) => {
          // Compat: array legado o { items, total, has_more }
          if (Array.isArray(data)) {
            return { items: data, total: data.length, limit, offset, has_more: false }
          }
          return {
            items: Array.isArray(data?.items) ? data.items : [],
            total: Number(data?.total) || 0,
            limit: Number(data?.limit) || limit,
            offset: Number(data?.offset) || offset,
            has_more: Boolean(data?.has_more),
          }
        })
    },

    solicitudesEstadoCounts: () =>
      fetch(`${base}/solicitudes-estado-counts`, { headers: authHeaders() })
        .then(parseJson)
        .then((r) => ({
          todas: Number(r?.todas) || 0,
          borrador: Number(r?.borrador) || 0,
          enviada: Number(r?.enviada) || 0,
          aprobada: Number(r?.aprobada) || 0,
          rechazada: Number(r?.rechazada) || 0,
          oc_parcial: Number(r?.oc_parcial) || 0,
          con_oc: Number(r?.con_oc) || 0,
        })),

    resumenProveedores: () =>
      fetchJson(`${base}/resumen-proveedores`, { headers: authHeaders() }),

    cambiarProveedorResumen: (solicitudId, itemId, body) =>
      fetch(`${base}/solicitudes/${solicitudId}/items/${itemId}/proveedor-resumen`, {
        method: 'PATCH',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }).then(parseJson),

    countSolicitudes: (estado) => {
      const q = estado ? `?estado=${encodeURIComponent(estado)}` : ''
      return fetch(`${base}/solicitudes-count${q}`, { headers: authHeaders() })
        .then(parseJson)
        .then((r) => Number(r?.count) || 0)
    },

    getProximoConsecutivoSolicitud: () =>
      fetch(`${base}/solicitudes/proximo-consecutivo`, { headers: authHeaders() })
        .then(parseJson)
        .then((r) => Number(r?.proximo) || null),

    vistaPreviaAgruparSolicitudes: () =>
      fetchJson(`${base}/solicitudes/agrupar/vista-previa`, {
        method: 'POST',
        headers: authHeaders(),
      }),

    agruparSolicitudes: (body) =>
      fetchJson(`${base}/solicitudes/agrupar`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }),

    vistaPreviaDeshacerAgrupar: () =>
      fetchJson(`${base}/solicitudes/agrupar/deshacer/vista-previa`, {
        method: 'POST',
        headers: authHeaders(),
      }),

    deshacerAgrupar: () =>
      fetchJson(`${base}/solicitudes/agrupar/deshacer`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ confirmar: true }),
      }),

    getSolicitud: (id, { ligera = false } = {}) => {
      const q = ligera ? '?ligera=1' : ''
      return fetchJson(`${base}/solicitudes/${id}${q}`, { headers: authHeaders() })
    },

    createSolicitud: (body) =>
      fetchJson(`${base}/solicitudes`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }),

    updateSolicitud: (id, body) =>
      fetchJson(`${base}/solicitudes/${id}`, {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }),

    reintentarTareasSolicitud: (id) =>
      fetchJson(`${base}/solicitudes/${id}/tareas-fondo`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({}),
      }),

    /** Reabrir OC: solo líneas nuevas (sin id); no altera ítems ya en la OC. */
    agregarLineasPostOc: (id, body) =>
      fetchJson(`${base}/solicitudes/${id}/agregar-lineas-post-oc`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }),

    enviarSolicitud: (id) =>
      fetchJson(`${base}/solicitudes/${id}/enviar`, {
        method: 'POST',
        headers: authHeaders(),
      }),

    listMensajesSolicitud: (id) =>
      fetchJson(`${base}/solicitudes/${id}/mensajes`, { headers: authHeaders() }),

    enviarMensajeSolicitud: (id, body) =>
      fetchJson(`${base}/solicitudes/${id}/mensajes`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }),

    reintentarAvisoMensaje: (solicitudId, mensajeId, body = {}) =>
      fetchJson(`${base}/solicitudes/${solicitudId}/mensajes/${mensajeId}/reintentar-aviso`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }),

    cambiarProveedorLinea: (solicitudId, itemId, body) =>
      fetch(`${base}/solicitudes/${solicitudId}/items/${itemId}/proveedor`, {
        method: 'PATCH',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }).then(parseJson),

    vistaPreviaProveedorBloque: (solicitudId, body) =>
      fetch(`${base}/solicitudes/${solicitudId}/items/proveedor-bloque/vista-previa`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }).then(parseJson),

    cambiarProveedorBloque: (solicitudId, body) =>
      fetch(`${base}/solicitudes/${solicitudId}/items/proveedor-bloque`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }).then(parseJson),

    vistaPreviaDeshacerProveedorBloque: (solicitudId) =>
      fetch(`${base}/solicitudes/${solicitudId}/items/proveedor-bloque/deshacer/vista-previa`, {
        method: 'POST',
        headers: authHeaders(),
      }).then(parseJson),

    deshacerProveedorBloque: (solicitudId, body = {}) =>
      fetch(`${base}/solicitudes/${solicitudId}/items/proveedor-bloque/deshacer`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }).then(parseJson),

    revocarAprobacionLineas: (solicitudId, body) =>
      fetch(`${base}/solicitudes/${solicitudId}/items/revocar-aprobacion`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }).then(parseJson),

    buscarDestinatariosMensaje: (q) => {
      const params = new URLSearchParams()
      if (q) params.set('q', q)
      const qs = params.toString()
      return fetchJson(`${base}/solicitudes/mensajes/destinatarios${qs ? `?${qs}` : ''}`, {
        headers: authHeaders(),
      })
    },

    correosNotificarOc: (solicitudId, itemIds) =>
      fetch(`${base}/solicitudes/${solicitudId}/correos-notificar-oc`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ item_ids: itemIds || [] }),
      }).then(parseJson),

    aprobarSolicitud: (id, body = {}) =>
      fetch(`${base}/solicitudes/${id}/aprobar`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }).then(parseJson),

    aprobarTodosItemsSolicitud: (id) =>
      fetch(`${base}/solicitudes/${id}/aprobar-todos-items`, {
        method: 'POST',
        headers: authHeaders(),
      }).then(parseJson),

    validarItemSolicitud: (solicitudId, itemId, body) =>
      fetch(`${base}/solicitudes/${solicitudId}/items/${itemId}/validar`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }).then(parseJson),

    mapearItemSolicitud: (solicitudId, itemId, body) =>
      fetch(`${base}/solicitudes/${solicitudId}/items/${itemId}/mapear`, {
        method: 'PATCH',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }).then(parseJson),

    mapearItemsBloque: (solicitudId, body) =>
      fetch(`${base}/solicitudes/${solicitudId}/items/mapear-bloque`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }).then(parseJson),

    aprobarItemsBloque: (solicitudId, itemIds) =>
      fetch(`${base}/solicitudes/${solicitudId}/items/aprobar-bloque`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ item_ids: itemIds || [] }),
      }).then(parseJson),

    corregirInsumoItemPostOc: (solicitudId, itemId, body) =>
      fetch(`${base}/solicitudes/${solicitudId}/items/${itemId}/corregir-insumo`, {
        method: 'PATCH',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }).then(parseJson),

    rechazarSolicitud: (id, motivo) =>
      fetch(`${base}/solicitudes/${id}/rechazar`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ motivo }),
      }).then(parseJson),

    rechazarLineasSolicitud: (id, itemIds, motivo) =>
      fetch(`${base}/solicitudes/${id}/rechazar-lineas`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ item_ids: itemIds || [], motivo }),
      }).then(parseJson),

    reporteAutoriaLineas: () =>
      fetchJson(`${base}/solicitudes/autoria-lineas`, { headers: authHeaders() }),

    anularSolicitud: (id) =>
      fetch(`${base}/solicitudes/${id}/anular`, {
        method: 'POST',
        headers: authHeaders(),
      }).then(parseJson),

    eliminarSolicitudDesarrollador: (id) =>
      fetch(`${base}/solicitudes/${id}/desarrollador`, {
        method: 'DELETE',
        headers: authHeaders(),
      }).then(parseJson),

    eliminarSolicitud: (id) =>
      fetch(`${base}/solicitudes/${id}`, {
        method: 'DELETE',
        headers: authHeaders(),
      }).then(parseJson),

    eliminarLineaSolicitud: (itemId) =>
      fetch(`${base}/solicitudes/items/${itemId}`, {
        method: 'DELETE',
        headers: authHeaders(),
      }).then(parseJson),

    addCotizacion: (itemId, body) =>
      fetch(`${base}/solicitudes/items/${itemId}/cotizaciones`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }).then(parseJson),

    deleteCotizacion: (cotId) =>
      fetch(`${base}/cotizaciones/${cotId}`, {
        method: 'DELETE',
        headers: authHeaders(),
      }).then(parseJson),

    listOrdenesCompra: () =>
      fetch(`${base}/ordenes-compra`, { headers: authHeaders() }).then(parseJsonList),

    getOrdenCompra: (ocId) =>
      fetch(`${base}/ordenes-compra/${ocId}`, { headers: authHeaders() }).then(parseJson),

    uploadFactura: (ocId, file) => {
      const fd = new FormData()
      fd.append('archivo', file)
      return fetch(`${base}/ordenes-compra/${ocId}/factura`, {
        method: 'POST',
        headers: authHeaders(),
        body: fd,
      }).then(parseJson)
    },

    facturaDownloadUrl: (ocId) => `${base}/ordenes-compra/${ocId}/factura/download`,

    ocPdfDownloadUrl: (ocId) => `${base}/ordenes-compra/${ocId}/pdf/download`,

    async openOcPdf(ocId) {
      const res = await fetch(`${base}/ordenes-compra/${ocId}/pdf/download`, {
        headers: authHeaders(),
      })
      if (!res.ok) {
        let msg = `Error ${res.status}`
        try {
          const data = await res.json()
          const d = data.detail
          msg = typeof d === 'string' ? d : JSON.stringify(d)
        } catch {
          const txt = await res.text().catch(() => '')
          if (txt) msg = txt.slice(0, 240)
        }
        throw new Error(msg)
      }
      const blob = await res.blob()
      if (!blob?.size) throw new Error('El PDF está vacío o no está disponible.')
      const url = URL.createObjectURL(blob)
      const opened = window.open(url, '_blank', 'noopener,noreferrer')
      if (!opened) {
        const a = document.createElement('a')
        a.href = url
        a.download = `OC-${ocId}.pdf`
        a.click()
      }
      setTimeout(() => URL.revokeObjectURL(url), 120000)
    },

    async openSolicitudOcsPdf(solicitudId) {
      const res = await fetch(`${base}/solicitudes/${solicitudId}/ordenes-compra/pdf`, {
        headers: authHeaders(),
      })
      if (!res.ok) {
        let msg = `Error ${res.status}`
        try {
          const data = await res.json()
          const d = data.detail
          msg = typeof d === 'string' ? d : JSON.stringify(d)
        } catch {
          const txt = await res.text().catch(() => '')
          if (txt) msg = txt.slice(0, 240)
        }
        throw new Error(msg)
      }
      const blob = await res.blob()
      if (!blob?.size) throw new Error('El PDF está vacío o no está disponible.')
      const url = URL.createObjectURL(blob)
      const opened = window.open(url, '_blank', 'noopener,noreferrer')
      if (!opened) {
        const a = document.createElement('a')
        a.href = url
        a.download = `OC-solicitud-${solicitudId}.pdf`
        a.click()
      }
      setTimeout(() => URL.revokeObjectURL(url), 120000)
    },

    listEntradas: () =>
      fetch(`${base}/entradas`, { headers: authHeaders() }).then(parseJsonList),

    listPorRegularizar: () =>
      fetch(`${base}/por-regularizar`, { headers: authHeaders() }).then(parseJson),

    regularizarEntrada: (entradaId, body = {}) =>
      fetch(`${base}/entradas/${entradaId}/regularizar`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }).then(parseJson),

    regularizarSalida: (salidaId, body = {}) =>
      fetch(`${base}/salidas/${salidaId}/regularizar`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }).then(parseJson),

    listOcsPendientesEntrada: async () => {
      const data = await fetchJson(`${base}/entradas/ocs-pendientes`, { headers: authHeaders() })
      if (Array.isArray(data)) {
        return { items: data, timing_ms: null }
      }
      return {
        items: Array.isArray(data?.items) ? data.items : [],
        timing_ms: data?.timing_ms || null,
      }
    },

    searchMaterialesSolicitados: (q = '', { proveedorId, limit = 40 } = {}) => {
      const params = new URLSearchParams()
      if (q) params.set('q', q)
      if (proveedorId) params.set('proveedor_id', String(proveedorId))
      params.set('limit', String(limit))
      return fetchJson(`${base}/entradas/materiales-solicitados?${params}`, { headers: authHeaders() })
        .then((data) => (Array.isArray(data) ? data : []))
    },

    searchProveedoresSolicitados: (q = '', { insumoId, limit = 40 } = {}) => {
      const params = new URLSearchParams()
      if (q) params.set('q', q)
      if (insumoId) params.set('insumo_id', String(insumoId))
      params.set('limit', String(limit))
      return fetchJson(`${base}/entradas/proveedores-solicitados?${params}`, { headers: authHeaders() })
        .then((data) => (Array.isArray(data) ? data : []))
    },

    completarRevisionEntrada: (entradaId, body) =>
      fetch(`${base}/entradas/${entradaId}/completar-revision`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }).then(parseJson),

    getEntrada: (entradaId) =>
      fetch(`${base}/entradas/${entradaId}`, { headers: authHeaders() }).then(parseJson),

    deleteEntrada: (entradaId) =>
      fetch(`${base}/entradas/${entradaId}`, {
        method: 'DELETE',
        headers: authHeaders(),
      }).then(parseJson),

    createEntrada: (formData) =>
      fetch(`${base}/entradas`, {
        method: 'POST',
        headers: authHeaders(),
        body: formData,
      }).then(parseJson),

    clearSalidaInmediataPendiente: (entradaId) =>
      fetch(`${base}/entradas/${entradaId}/salida-inmediata/completar`, {
        method: 'POST',
        headers: authHeaders(),
      }).then(parseJson),

    checkEntradaSoporteHash: async (contentHash) => {
      const fd = new FormData()
      fd.append('content_hash', contentHash)
      const res = await fetch(`${base}/entradas/check-soporte-hash`, {
        method: 'POST',
        headers: authHeaders(),
        body: fd,
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const d = data?.detail
        throw new Error(typeof d === 'string' ? d : (d?.message || `Error ${res.status}`))
      }
      return data
    },

    listEntradaSoportesGaleria: (tipo = 'remision') => {
      const q = new URLSearchParams({ tipo: String(tipo || 'remision') })
      return fetch(`${base}/entradas/soportes-galeria?${q}`, { headers: authHeaders() }).then(parseJson)
    },

    checkEntradaNumeroRemision: async ({ numeroDocumento, proveedorId, proveedorNombre } = {}) => {
      const fd = new FormData()
      fd.append('numero_documento', String(numeroDocumento || '').trim())
      if (proveedorId != null && proveedorId !== '') fd.append('proveedor_id', String(proveedorId))
      if (proveedorNombre) fd.append('proveedor_nombre_texto', String(proveedorNombre))
      const res = await fetch(`${base}/entradas/check-numero-remision`, {
        method: 'POST',
        headers: authHeaders(),
        body: fd,
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const d = data?.detail
        throw new Error(typeof d === 'string' ? d : (d?.message || `Error ${res.status}`))
      }
      return data
    },

    checkEntradaSimilarReciente: async ({ ordenCompraId, items } = {}) => {
      const fd = new FormData()
      if (ordenCompraId != null && ordenCompraId !== '') {
        fd.append('orden_compra_id', String(ordenCompraId))
      }
      fd.append('items_json', JSON.stringify(Array.isArray(items) ? items : []))
      const res = await fetch(`${base}/entradas/check-similar-reciente`, {
        method: 'POST',
        headers: authHeaders(),
        body: fd,
      })
      return parseJson(res)
    },

    remisionDownloadUrl: (entradaId) => `${base}/entradas/${entradaId}/remision/download`,

    materialFotoDownloadUrl: (entradaId) => `${base}/entradas/${entradaId}/material-foto/download`,

    listInventario: () =>
      fetch(`${base}/inventario`, { headers: authHeaders() }).then(parseJsonList),

    getInventarioArbol: () =>
      fetch(`${base}/inventario/arbol`, { headers: authHeaders() }).then(parseJson),

    getInventarioGraficos: (capitulo, item) => {
      const params = new URLSearchParams()
      if (capitulo) params.set('capitulo', capitulo)
      if (item) params.set('item', item)
      const q = params.toString() ? `?${params.toString()}` : ''
      return fetch(`${base}/inventario/graficos${q}`, { headers: authHeaders() }).then(parseJson)
    },

    listMovimientos: (presupuestoId, material) => {
      const q = material ? `?material=${encodeURIComponent(material)}` : ''
      return fetch(`${base}/inventario/${presupuestoId}/movimientos${q}`, {
        headers: authHeaders(),
      }).then(parseJsonList)
    },

    exportInventarioExcel: async () => {
      const res = await fetch(`${base}/inventario/export/excel`, { headers: authHeaders() })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.detail || 'Error al exportar')
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `inventario_almacen_${contratoId}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    },

    getAlertasVencimiento: () =>
      fetch(`${base}/alertas-vencimiento`, { headers: authHeaders() }).then(parseJsonList),

    getExpediente: (ocId) =>
      fetch(`${base}/expedientes/${ocId}`, { headers: authHeaders() }).then(parseJson),

    reenviarOcCorreo: (ocId, body = {}) =>
      fetch(`${base}/ordenes-compra/${ocId}/enviar-correo`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }).then(parseJson),

    regenerarPdfsOc: (solicitudId, ordenCompraIds) =>
      fetch(`${base}/solicitudes/${solicitudId}/ordenes-compra/regenerar-pdf`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ orden_compra_ids: ordenCompraIds }),
      }).then(parseJson),

    resolverReenvioPdfOc: (ocId, body = {}) =>
      fetch(`${base}/ordenes-compra/${ocId}/pdf/reenvio-regenerado`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }).then(parseJson),

    listarVersionesPdfOc: (ocId) =>
      fetch(`${base}/ordenes-compra/${ocId}/pdf/versiones`, { headers: authHeaders() }).then(parseJson),

    async openVersionPdfOc(ocId, version) {
      const res = await fetch(`${base}/ordenes-compra/${ocId}/pdf/versiones/${version}/download`, {
        headers: authHeaders(),
      })
      if (!res.ok) {
        let msg = `Error ${res.status}`
        try {
          const data = await res.json()
          const d = data.detail
          msg = typeof d === 'string' ? d : JSON.stringify(d)
        } catch {
          const txt = await res.text().catch(() => '')
          if (txt) msg = txt.slice(0, 240)
        }
        throw new Error(msg)
      }
      const blob = await res.blob()
      if (!blob?.size) throw new Error('El PDF está vacío o no está disponible.')
      const url = URL.createObjectURL(blob)
      const opened = window.open(url, '_blank', 'noopener,noreferrer')
      if (!opened) {
        const a = document.createElement('a')
        a.href = url
        a.download = `OC-${ocId}-v${version}.pdf`
        a.click()
      }
      setTimeout(() => URL.revokeObjectURL(url), 120000)
    },

    listInsumosPorProveedor: (proveedorId, q = '') =>
      fetch(`${base}/proveedores/${proveedorId}/insumos?q=${encodeURIComponent(q)}`, {
        headers: authHeaders(),
      }).then(parseJsonList),

    buscarOrdenesCompraVigentes: (proveedorId, insumoId) =>
      fetch(`${base}/ordenes-compra/buscar-vigentes?proveedor_id=${proveedorId}&insumo_id=${insumoId}`, {
        headers: authHeaders(),
      }).then(parseJsonList),

    buscarOrdenesCompraPorPk: (pkId) =>
      fetch(`${base}/ordenes-compra/contexto-por-pk?pk_id=${encodeURIComponent(pkId)}`, {
        headers: authHeaders(),
      }).then(parseJson),

    getProximoNumeroDisposicion: () =>
      fetch(`${base}/entradas/proximo-numero-disposicion`, {
        headers: authHeaders(),
      }).then(parseJson),

    ocrRemisionEntrada: (file) => {
      const fd = new FormData()
      fd.append('archivo', file)
      return fetch(`${base}/entradas/ocr-remision`, {
        method: 'POST',
        headers: authHeaders(),
        body: fd,
      }).then(parseJson)
    },

    disposicionDownloadUrl: (entradaId) => `${base}/entradas/${entradaId}/disposicion/download`,

    async _fetchDisposicionPdfBlob(entradaId, { retries = 1, retryDelayMs = 400 } = {}) {
      let lastErr = null
      const tries = Math.max(1, Number(retries) || 1)
      for (let i = 0; i < tries; i += 1) {
        try {
          const res = await fetch(`${base}/entradas/${entradaId}/disposicion/download`, {
            headers: authHeaders(),
          })
          if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            const detail = data.detail
            const msg = typeof detail === 'string'
              ? detail
              : (detail?.message || `Error ${res.status}`)
            throw new Error(msg)
          }
          return await res.blob()
        } catch (err) {
          lastErr = err
          if (i < tries - 1) {
            await new Promise((r) => setTimeout(r, retryDelayMs))
          }
        }
      }
      throw lastErr || new Error('No se pudo descargar el recibo PDF.')
    },

    async openDisposicionPdf(entradaId, opts = {}) {
      const blob = await this._fetchDisposicionPdfBlob(entradaId, opts)
      await openPosPdfBlob(blob, { filename: `disposicion-${entradaId}.pdf` })
    },

    async printDisposicionPdf(entradaId, opts = {}) {
      const blob = await this._fetchDisposicionPdfBlob(entradaId, {
        retries: opts.retries ?? 8,
        retryDelayMs: opts.retryDelayMs ?? 450,
      })
      await printPosPdfBlob(blob, { filename: `disposicion-${entradaId}.pdf` })
    },

    listSalidas: () =>
      fetch(`${base}/salidas`, { headers: authHeaders() }).then(parseJsonList),

    countSalidasPorRevisar: () =>
      fetch(`${base}/salidas/por-revisar/count`, { headers: authHeaders() })
        .then(parseJson)
        .then((d) => Number(d?.count) || 0),

    getSalida: (salidaId) =>
      fetch(`${base}/salidas/${salidaId}`, { headers: authHeaders() }).then(parseJson),

    createSalida: (body) =>
      fetch(`${base}/salidas`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }).then(parseJson),

    completarRevisionSalida: (salidaId, body) =>
      fetch(`${base}/salidas/${salidaId}/completar-revision`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }).then(parseJson),

    updateSalidaCantidad: (salidaId, cantidad_salida) =>
      fetch(`${base}/salidas/${salidaId}/cantidad`, {
        method: 'PATCH',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ cantidad_salida }),
      }).then(parseJson),

    deleteSalida: (salidaId) =>
      fetch(`${base}/salidas/${salidaId}`, {
        method: 'DELETE',
        headers: authHeaders(),
      }).then(parseJson),

    searchUsuariosReceptorObra: (q = '') =>
      fetch(`${base}/usuarios-receptor-obra?q=${encodeURIComponent(q)}`, {
        headers: authHeaders(),
      }).then(parseJsonList),

    listEntradasDisponibles: () =>
      fetch(`${base}/entradas/disponibles`, { headers: authHeaders() }).then(parseJsonList),

    listEntradasDisponiblesPorPk: (pkId) =>
      fetch(`${base}/entradas/disponibles-por-pk?pk_id=${encodeURIComponent(pkId)}`, {
        headers: authHeaders(),
      }).then(parseJsonList),

    listSalidasDevolviblesPorPk: (pkId) =>
      fetch(`${base}/salidas/devolvibles-por-pk?pk_id=${encodeURIComponent(pkId)}`, {
        headers: authHeaders(),
      }).then(parseJsonList),

    listDevoluciones: () =>
      fetch(`${base}/devoluciones`, { headers: authHeaders() }).then(parseJsonList),

    createDevolucion: (body) =>
      fetch(`${base}/devoluciones`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      }).then(parseJson),

    deleteDevolucion: (devolucionId) =>
      fetch(`${base}/devoluciones/${devolucionId}`, {
        method: 'DELETE',
        headers: authHeaders(),
      }).then(parseJson),

    salidaPdfDownloadUrl: (salidaId) => `${base}/salidas/${salidaId}/recibo/download`,

    async openSalidaPdf(salidaId) {
      const res = await fetch(`${base}/salidas/${salidaId}/recibo/download`, {
        headers: authHeaders(),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.detail || `Error ${res.status}`)
      }
      const blob = await res.blob()
      await openPosPdfBlob(blob, { filename: `salida-${salidaId}.pdf` })
    },

    async printSalidaPdf(salidaId) {
      const res = await fetch(`${base}/salidas/${salidaId}/recibo/download`, {
        headers: authHeaders(),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.detail || `Error ${res.status}`)
      }
      const blob = await res.blob()
      await printPosPdfBlob(blob, { filename: `salida-${salidaId}.pdf` })
    },

    getRetroactivoEstado: () =>
      fetch(`${base}/retroactivo/estado`, { headers: authHeaders() }).then(parseJson),

    listHabilitacionesRetroactivo: (incluirVencidas = true) =>
      fetch(
        `${base}/retroactivo/habilitaciones?incluir_vencidas=${incluirVencidas ? 'true' : 'false'}`,
        { headers: authHeaders() },
      ).then(parseJsonList),

    crearHabilitacionRetroactivo: (body) =>
      fetch(`${base}/retroactivo/habilitaciones`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }).then(parseJson),

    ampliarHabilitacionRetroactivo: (habId, body) =>
      fetch(`${base}/retroactivo/habilitaciones/${habId}`, {
        method: 'PATCH',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }).then(parseJson),

    revocarHabilitacionRetroactivo: (habId) =>
      fetch(`${base}/retroactivo/habilitaciones/${habId}`, {
        method: 'DELETE',
        headers: authHeaders(),
      }).then(parseJson),

    getRetroactivoPendientesCount: () =>
      fetch(`${base}/retroactivo/pendientes-count`, { headers: authHeaders() }).then(parseJson),

    validarRetroactivo: (body) =>
      fetch(`${base}/retroactivo/validar`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}),
      }).then(parseJson),
  }
}
