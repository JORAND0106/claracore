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
 * Filas de lista UI desde so_esquemas (C-OUT-18).
 * Incluye asignados y «Sin asignar» para que no desaparezcan al reabrir.
 */
export function durablesToListRows(rows) {
  return (rows || [])
    .filter((r) => r && (r.url || r.scene || r.esquema_id))
    .map((r) => {
      const asignaciones = Array.isArray(r.asignaciones) ? r.asignaciones : []
      const registros = asignaciones
        .map((a) => ({
          id: a?.registro_id ?? a?.id ?? null,
          numero_registro: a?.numero_registro ?? null,
          sellado: false,
          url: r.url || '',
        }))
        .filter((x) => x.id != null)
      const sinAsignar = r.sin_asignar !== false && registros.length === 0
      return {
        esquema_id: String(r.esquema_id || (r.numero != null ? `num:${r.numero}` : '')),
        numero: r.numero ?? null,
        nombre: String(r.nombre || r.descripcion || `Esquema ${r.numero ?? ''}`).trim() || 'Esquema',
        url: r.url || null,
        scene: r.scene || r.esquema_scene || null,
        creado_en: r.created_at || r.updated_at || null,
        updated_at: r.updated_at || r.created_at || null,
        registros,
        thumb: r.url || null,
        sinAsignar,
        fuente: 'so_esquemas',
        version_actual: r.version_actual ?? null,
      }
    })
    .filter((r) => r.esquema_id)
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
