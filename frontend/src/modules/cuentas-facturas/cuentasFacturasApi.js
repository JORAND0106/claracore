import { API_BASE } from '../../apiBase'

function mensajeDe(data, status) {
  const detail = data?.detail
  if (typeof detail === 'string' && detail.trim()) return detail
  if (status === 403) return 'No tiene permiso para esta acción.'
  return 'No se pudo completar la operación.'
}

export function createCuentasFacturasApi(token) {
  const auth = () => ({ Authorization: `Bearer ${token || ''}` })

  async function leer(res) {
    const text = await res.text()
    let data = null
    try { data = text ? JSON.parse(text) : null } catch { data = null }
    if (!res.ok) {
      const err = new Error(mensajeDe(data, res.status))
      err.status = res.status
      throw err
    }
    return data
  }

  async function json(path, method, body) {
    const res = await fetch(`${API_BASE}/cuentas-facturas${path}`, {
      method,
      headers: { ...auth(), 'Content-Type': 'application/json' },
      body: body == null ? undefined : JSON.stringify(body),
    })
    return leer(res)
  }

  function qs(filtros) {
    const p = new URLSearchParams()
    Object.entries(filtros || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v) !== '') p.set(k, String(v))
    })
    const s = p.toString()
    return s ? `?${s}` : ''
  }

  async function descargar(path, nombre) {
    const res = await fetch(`${API_BASE}/cuentas-facturas${path}`, { headers: auth() })
    if (!res.ok) {
      const text = await res.text()
      let data = null
      try { data = JSON.parse(text) } catch { data = null }
      throw new Error(mensajeDe(data, res.status))
    }
    const file = await res.blob()
    const url = URL.createObjectURL(file)
    const a = document.createElement('a')
    a.href = url
    a.download = nombre
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1500)
  }

  return {
    listar: (contratoId, filtros) => json(`/${contratoId}/radicados${qs(filtros)}`, 'GET'),
    detalle: (contratoId, id) => json(`/${contratoId}/radicados/${id}`, 'GET'),
    tipos: (contratoId) => json(`/${contratoId}/tipos`, 'GET'),
    guardarTipo: (contratoId, body, id) => json(
      id ? `/${contratoId}/tipos/${id}` : `/${contratoId}/tipos`,
      id ? 'PUT' : 'POST',
      body,
    ),
    borrarTipo: (contratoId, id) => json(`/${contratoId}/tipos/${id}`, 'DELETE'),
    administradores: (contratoId) => json(`/${contratoId}/administradores`, 'GET'),
    terceros: (contratoId, q) => json(
      `/${contratoId}/terceros?q=${encodeURIComponent(q || '')}`,
      'GET',
    ),
    ficha: (contratoId, documento, tipoId) => json(
      `/${contratoId}/ficha?documento=${encodeURIComponent(documento || '')}&tipo_id=${tipoId || 0}`,
      'GET',
    ),
    leer: (contratoId, archivo) => {
      const fd = new FormData()
      fd.append('archivo', archivo)
      return fetch(`${API_BASE}/cuentas-facturas/${contratoId}/leer`, { method: 'POST', headers: auth(), body: fd }).then(leer)
    },
    subirArchivo: (contratoId, archivo, clase = 'principal') => {
      const fd = new FormData()
      fd.append('archivo', archivo)
      fd.append('clase', clase)
      return fetch(`${API_BASE}/cuentas-facturas/${contratoId}/archivos`, { method: 'POST', headers: auth(), body: fd }).then(leer)
    },
    radicar: (contratoId, fd, id) => fetch(
      `${API_BASE}/cuentas-facturas/${contratoId}/radicados${id ? `/${id}` : ''}`,
      { method: id ? 'PUT' : 'POST', headers: auth(), body: fd },
    ).then(leer),
    radicarDatos: (contratoId, body, id) => json(
      `/${contratoId}/radicados${id ? `/${id}` : ''}`,
      id ? 'PUT' : 'POST',
      body,
    ),
    radicarLote: (contratoId, filas) => json(`/${contratoId}/radicados-lote`, 'POST', { filas }),
    validar: (contratoId, id, destinatarios) => json(
      `/${contratoId}/radicados/${id}/validar`, 'POST', { destinatarios },
    ),
    validarBloque: (contratoId, ids, destinatarios) => json(
      `/${contratoId}/validar-bloque`, 'POST', { ids, destinatarios },
    ),
    aprobar: (contratoId, id) => json(`/${contratoId}/radicados/${id}/aprobar`, 'POST', {}),
    devolver: (contratoId, id, observacion) => json(
      `/${contratoId}/radicados/${id}/devolver`, 'POST', { observacion },
    ),
    eliminar: (contratoId, id) => json(`/${contratoId}/radicados/${id}`, 'DELETE'),
    excel: (contratoId, filtros) => descargar(`/${contratoId}/exportar${qs(filtros)}`, 'cuentas-facturas.xlsx'),
    autorizacion: (contratoId, id, numero) => descargar(
      `/${contratoId}/radicados/${id}/autorizacion`,
      `autorizacion-${numero || id}.pdf`,
    ),
    soporte: (contratoId, id, archivo) => {
      const fd = new FormData()
      fd.append('soporte', archivo)
      return fetch(`${API_BASE}/cuentas-facturas/${contratoId}/radicados/${id}/soportes`, {
        method: 'POST', headers: auth(), body: fd,
      }).then(leer)
    },
    archivoBlob: async (contratoId, id, anexoId, soporteId) => {
      const path = soporteId
        ? `/${contratoId}/radicados/${id}/soportes/${soporteId}`
        : anexoId
          ? `/${contratoId}/radicados/${id}/anexos/${anexoId}`
          : `/${contratoId}/radicados/${id}/archivo`
      const res = await fetch(`${API_BASE}/cuentas-facturas${path}`, { headers: auth() })
      if (!res.ok) throw new Error('No se pudo abrir el archivo.')
      const blob = await res.blob()
      return { url: URL.createObjectURL(blob), mime: blob.type || res.headers.get('content-type') || '' }
    },
    abrir: async (contratoId, id, anexoId, soporteId) => {
      const path = soporteId
        ? `/${contratoId}/radicados/${id}/soportes/${soporteId}`
        : anexoId
          ? `/${contratoId}/radicados/${id}/anexos/${anexoId}`
          : `/${contratoId}/radicados/${id}/archivo`
      const res = await fetch(`${API_BASE}/cuentas-facturas${path}`, { headers: auth() })
      if (!res.ok) throw new Error('No se pudo abrir el archivo.')
      const url = URL.createObjectURL(await res.blob())
      window.open(url, '_blank', 'noopener')
      setTimeout(() => URL.revokeObjectURL(url), 60000)
    },
  }
}
