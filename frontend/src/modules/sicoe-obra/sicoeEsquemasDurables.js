/**
 * Cliente de esquemas durables (C-OUT-18): nunca se borran.
 * El servidor archiva en so_esquemas / so_esquema_versiones.
 */
import { esEntradaEsquema } from './sicoeEsquemasReporte.js'
import { upsertEsquemaSinAsignar } from './sicoeEsquemasSinAsignar.js'

export async function persistirEsquemaDurable(API_URL, contratoId, hdrs, {
  reporteId,
  entrada,
  asignaciones = [],
  sinAsignar = true,
  motivo = 'guardar',
} = {}) {
  if (!entrada?.esquema_id && entrada?.numero == null) {
    return { ok: false, error: 'sin esquema_id' }
  }
  const body = {
    reporte_id: reporteId ?? entrada.reporte_id ?? null,
    esquema_id: String(entrada.esquema_id || `num:${entrada.numero}`),
    numero: entrada.numero ?? null,
    nombre: entrada.nombre || entrada.descripcion || 'Esquema',
    url: entrada.url || null,
    scene: entrada.scene || entrada.esquema_scene || null,
    asignaciones,
    sin_asignar: !!sinAsignar,
    motivo,
  }
  try {
    const res = await fetch(`${API_URL}/sicoe-obra/${contratoId}/esquemas/upsert`, {
      method: 'POST',
      headers: { ...hdrs, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!res.ok) {
      const t = await res.text().catch(() => '')
      return { ok: false, error: t || `HTTP ${res.status}` }
    }
    const j = await res.json().catch(() => ({}))
    return { ok: true, esquema: j?.esquema || j }
  } catch (e) {
    return { ok: false, error: e?.message || String(e) }
  }
}

export async function listarVersionesEsquema(API_URL, contratoId, hdrs, esquemaId) {
  const res = await fetch(`${API_URL}/sicoe-obra/${contratoId}/esquemas/${encodeURIComponent(esquemaId)}/versiones`, {
    headers: hdrs,
  })
  if (!res.ok) throw new Error(await res.text() || `HTTP ${res.status}`)
  const j = await res.json()
  return j?.versiones || []
}

export async function restaurarVersionEsquema(API_URL, contratoId, hdrs, esquemaId, version) {
  const res = await fetch(
    `${API_URL}/sicoe-obra/${contratoId}/esquemas/${encodeURIComponent(esquemaId)}/versiones/${version}/restaurar`,
    { method: 'POST', headers: hdrs },
  )
  if (!res.ok) throw new Error(await res.text() || `HTTP ${res.status}`)
  return res.json()
}

export async function listarEsquemasDurablesReporte(API_URL, contratoId, hdrs, reporteId) {
  const res = await fetch(
    `${API_URL}/sicoe-obra/${contratoId}/reportes/${reporteId}/esquemas-durables`,
    { headers: hdrs },
  )
  if (!res.ok) throw new Error(await res.text() || `HTTP ${res.status}`)
  const j = await res.json()
  return j?.esquemas || []
}

/**
 * Quitar gráfico de un registro: si es esquema → desasignar + durable Sin asignar.
 * Nunca borra el esquema.
 */
export async function quitarGraficoDeRegistro({
  API_URL,
  contratoId,
  hdrs,
  registro,
  graficosLista,
  graficoIdx,
  apiCallSicoe,
  onOptimisticRegistroPatch,
} = {}) {
  const actual = graficosLista?.[graficoIdx]
  if (!actual) return { ok: false, error: 'sin gráfico' }
  const nuevoHist = graficosLista.filter((_, i) => i !== graficoIdx)
  const ultimo = nuevoHist[nuevoHist.length - 1] || null
  const rid = registro?.id
  const body = {
    reporte_id: registro.reporte_id,
    numero_registro: registro.numero_registro,
    graficos_historial: nuevoHist,
    grafico_url: ultimo?.url ?? null,
    grafico_numero: ultimo?.numero ?? null,
    grafico_descripcion: ultimo?.nombre || ultimo?.descripcion || null,
  }

  if (esEntradaEsquema(actual)) {
    // IndexedDB local + servidor durable
    const entradaLocal = {
      ...actual,
      esquema_id: actual.esquema_id || `num:${actual.numero}`,
      nombre: actual.nombre || actual.descripcion || 'Esquema',
      scene: actual.scene || actual.esquema_scene || null,
    }
    if (entradaLocal.url) {
      await upsertEsquemaSinAsignar({
        contratoId,
        reporteId: registro.reporte_id,
        entrada: entradaLocal,
      }).catch(() => {})
    }
    await persistirEsquemaDurable(API_URL, contratoId, hdrs, {
      reporteId: registro.reporte_id,
      entrada: entradaLocal,
      asignaciones: [],
      sinAsignar: true,
      motivo: 'quitar_de_registro',
    })
  }

  if (rid != null && String(rid).length && !String(rid).startsWith('local_')) {
    if (typeof apiCallSicoe === 'function') {
      await apiCallSicoe('PUT', `/sicoe-obra/${contratoId}/registros/${rid}`, body)
    } else {
      const res = await fetch(`${API_URL}/sicoe-obra/${contratoId}/registros/${rid}`, {
        method: 'PUT',
        headers: { ...hdrs, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error(await res.text() || `HTTP ${res.status}`)
    }
    onOptimisticRegistroPatch?.(rid, body)
  }
  return { ok: true, nuevoHist, ultimo, eraEsquema: esEntradaEsquema(actual) }
}

/** Texto UI: nunca «Eliminar» para gráficos de esquema. */
export function etiquetaQuitarGraficoDeRegistro(entrada) {
  if (esEntradaEsquema(entrada)) return 'Quitar de este registro'
  return 'Quitar gráfico'
}
