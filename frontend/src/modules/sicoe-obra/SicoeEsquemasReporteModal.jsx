/**
 * Lista Excel de esquemas del reporte + crear / editar / cambiar asignación.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import EsquemaEditorModal from '../../components/esquema/EsquemaEditorModal'
import { SICOE_POPUP_SOBRE_CARPETA_Z } from './sicoeZIndex'
import { presentEsquemaExportPopup } from '../../components/esquema/esquemaExportHost'
import { applyEsquemaSaveBundle } from '../../components/esquema/applyEsquemaSaveBundle'
import { dataUriEsquemaAFile, urlADataUriParaEsquema } from './sicoeGraficosHelpers.js'
import { prepararEsquemaParaUpload } from '../../comprimirImagen.js'
import SicoeEsquemaAsignarPopup from './SicoeEsquemaAsignarPopup'
import {
  buildEsquemaHistorialEntrada,
  listarEsquemasDelReporte,
  nombreEsquemaParaEditor,
  nuevoEsquemaId,
  planificarActualizacionVersionEsquema,
  planificarAsignacionEsquema,
} from './sicoeEsquemasReporte.js'
import { esFilaEsquemaDibujoReporte } from './sicoeDibujoComoGrafico.js'
import {
  listarEsquemasSinAsignar,
  mergeEsquemasLista,
  removeEsquemaSinAsignar,
  upsertEsquemaSinAsignar,
} from './sicoeEsquemasSinAsignar.js'
import {
  durablesToListRows,
  listarEsquemasDurablesReporte,
  listarVersionesEsquema,
  persistirEsquemaDurable,
  restaurarVersionEsquema,
} from './sicoeEsquemasDurables.js'
import {
  entradaDesdeFilaLista,
  escenaTieneContenido,
  mensajeErrorEsquemaUsuario,
  necesitaReuploadPng,
  resolverEscenaGuardado,
} from './sicoeEsquemasFlujo.js'
import { migrateEsquemaSceneToCurrent } from '../../components/esquema/esquemaScenePersist.js'

function logErrorTecnico(contexto, err) {
  try {
    console.error(`[SicoeEsquemas] ${contexto}`, err?.message || err, err)
  } catch { /* ignore */ }
}

async function nextGraficoNumero(API_URL, contratoId, hdrs) {
  const res = await fetch(`${API_URL}/sicoe-obra/${contratoId}/next-grafico`, {
    method: 'POST', headers: hdrs,
  })
  if (!res.ok) throw new Error(await res.text() || `HTTP ${res.status}`)
  const j = await res.json()
  if (typeof j === 'number') return j
  if (j?.numero != null) return Number(j.numero)
  if (Array.isArray(j) && j[0] != null) return Number(j[0]?.numero ?? j[0])
  throw new Error('No se obtuvo el consecutivo de gráfico')
}

async function uploadGraficoPng(API_URL, contratoId, hdrs, file, numero) {
  const prepared = await prepararEsquemaParaUpload(file)
  const fd = new FormData()
  fd.append('file', prepared)
  fd.append('numero', String(numero))
  fd.append('descripcion', '')
  const up = await fetch(`${API_URL}/sicoe-obra/${contratoId}/upload-grafico`, {
    method: 'POST',
    headers: { Authorization: hdrs.Authorization },
    body: fd,
  })
  if (!up.ok) throw new Error(await up.text() || `HTTP ${up.status}`)
  return up.json()
}

function putRegistroPersistioGrafico(body, row) {
  if (!row || typeof row !== 'object' || !Object.keys(row).length) return false
  if (!Object.prototype.hasOwnProperty.call(body, 'grafico_url')
    && !Object.prototype.hasOwnProperty.call(body, 'graficos_historial')) {
    return true
  }
  // Respuesta sin columnas de gráfico (select parcial): confiar si trae id.
  if (!('grafico_url' in row) && !('graficos_historial' in row)) {
    return row.id != null
  }
  if (body.grafico_url) {
    if (row.grafico_url && String(row.grafico_url) === String(body.grafico_url)) return true
    const hist = Array.isArray(row.graficos_historial) ? row.graficos_historial : []
    if (hist.some((g) => g?.url && String(g.url) === String(body.grafico_url))) return true
    return false
  }
  // Desasignación / primary null: historial debe coincidir en longitud aprox. o URL vacía.
  return true
}

async function putRegistro(API_URL, contratoId, hdrs, registroId, body) {
  const res = await fetch(`${API_URL}/sicoe-obra/${contratoId}/registros/${registroId}`, {
    method: 'PUT',
    headers: { ...hdrs, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(await res.text() || `HTTP ${res.status}`)
  const data = await res.json().catch(() => null)
  const row = Array.isArray(data) ? data[0] : data
  // PostgREST/RLS a veces responde 200 con {} (sin write): el gráfico no llegó al registro.
  if (!putRegistroPersistioGrafico(body, row)) {
    throw new Error('No se pudo asignar el esquema')
  }
  return row
}

/**
 * @param {{
 *   t: object,
 *   open: boolean,
 *   onClose: Function,
 *   API_URL: string,
 *   contratoId: number|string,
 *   hdrs: object,
 *   token?: string|null,
 *   reporte: object,
 *   registros: object[],
 *   isSellado: (reg: object) => boolean,
 *   onRegistrosPatched?: (patches: object[]) => void,
 *   onEditarDibujo?: () => void,
 * }} props
 */
export default function SicoeEsquemasReporteModal({
  t,
  open,
  onClose,
  API_URL,
  contratoId,
  hdrs,
  token = null,
  reporte,
  registros = [],
  isSellado = () => false,
  onRegistrosPatched,
  onEditarDibujo,
}) {
  const [localRegs, setLocalRegs] = useState(registros)
  const [sinAsignarRows, setSinAsignarRows] = useState([])
  const [durablesRows, setDurablesRows] = useState([])
  const esquemas = useMemo(
    () => mergeEsquemasLista(
      listarEsquemasDelReporte(localRegs, isSellado),
      sinAsignarRows,
      durablesRows,
    ),
    [localRegs, isSellado, sinAsignarRows, durablesRows],
  )

  const [editorOpen, setEditorOpen] = useState(false)
  const [editTarget, setEditTarget] = useState(null) // esquema row or null=nuevo
  const editTargetRef = useRef(null)
  const [editInitialDataUri, setEditInitialDataUri] = useState(null)
  const [pendingSave, setPendingSave] = useState(null) // { dataUrl, extras, entrada, editTarget }
  useEffect(() => { editTargetRef.current = editTarget }, [editTarget])
  const [assignOpen, setAssignOpen] = useState(false)
  const [assignMode, setAssignMode] = useState('nuevo') // nuevo | editar | reasignar
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  /** Error de asignación visible DENTRO del popup (nunca tapado). */
  const [assignErr, setAssignErr] = useState('')
  /** PDF/DXF generados en segundo plano tras Guardar (no bloquean). */
  const exportsReadyRef = useRef({ pdf: null, dxf: null, title: '' })
  const [historialTarget, setHistorialTarget] = useState(null)
  const [historialVersiones, setHistorialVersiones] = useState([])
  const [historialBusy, setHistorialBusy] = useState(false)

  const syncDurable = useCallback(async (entrada, { sinAsignar = true, asignaciones = [], motivo = 'guardar' } = {}) => {
    if (!entrada?.esquema_id) return null
    const r = await persistirEsquemaDurable(API_URL, contratoId, hdrs, {
      reporteId: reporte?.id,
      entrada,
      asignaciones,
      sinAsignar,
      motivo,
    })
    if (!r?.ok) {
      const err = new Error(r?.error || 'No se pudo guardar el esquema')
      logErrorTecnico('persistirEsquemaDurable', err)
      throw err
    }
    // Optimistic: la lista no debe seguir mostrando la escena stale del durable.
    setDurablesRows((prev) => {
      const next = durablesToListRows([{
        ...(r.esquema || {}),
        esquema_id: entrada.esquema_id,
        numero: entrada.numero ?? r.esquema?.numero,
        nombre: entrada.nombre || r.esquema?.nombre,
        url: entrada.url || r.esquema?.url,
        scene: entrada.scene || entrada.esquema_scene || r.esquema?.scene,
        sin_asignar: !!sinAsignar,
        asignaciones,
        updated_at: new Date().toISOString(),
        version_actual: r.esquema?.version_actual,
      }])
      const row = next[0]
      if (!row) return prev
      const k = String(row.esquema_id)
      const rest = (prev || []).filter((x) => String(x.esquema_id) !== k
        && !(row.numero != null && Number(x.numero) === Number(row.numero)))
      return [...rest, row]
    })
    return r
  }, [API_URL, contratoId, hdrs, reporte?.id])

  const abrirHistorial = useCallback(async (fila) => {
    if (!fila?.esquema_id) return
    setHistorialBusy(true)
    setHistorialTarget(fila)
    setHistorialVersiones([])
    try {
      const vers = await listarVersionesEsquema(API_URL, contratoId, hdrs, fila.esquema_id)
      setHistorialVersiones(vers)
    } catch (e) {
      logErrorTecnico('historial', e)
      setErr(mensajeErrorEsquemaUsuario(e, 'historial'))
    } finally {
      setHistorialBusy(false)
    }
  }, [API_URL, contratoId, hdrs])

  const restaurarHistorial = useCallback(async (version) => {
    if (!historialTarget?.esquema_id || version == null) return
    setHistorialBusy(true)
    try {
      await restaurarVersionEsquema(API_URL, contratoId, hdrs, historialTarget.esquema_id, version)
      const vers = await listarVersionesEsquema(API_URL, contratoId, hdrs, historialTarget.esquema_id)
      setHistorialVersiones(vers)
      // Reabrir editor con la versión restaurada (queda como nueva versión).
      setEditTarget({ ...historialTarget })
      setEditorOpen(true)
      setHistorialTarget(null)
    } catch (e) {
      logErrorTecnico('restaurarHistorial', e)
      setErr(mensajeErrorEsquemaUsuario(e, 'restaurar'))
    } finally {
      setHistorialBusy(false)
    }
  }, [API_URL, contratoId, hdrs, historialTarget])

  const ofrecerExportar = useCallback((title, extras) => {
    const ready = exportsReadyRef.current || {}
    const pdf = ready.pdf || extras?.exports?.pdf || null
    const dxf = ready.dxf || extras?.exports?.dxf || null
    void presentEsquemaExportPopup({
      t,
      title: title || ready.title || extras?.title || 'Esquema',
      pdf,
      dxf,
    }).catch((e) => logErrorTecnico('Exportar popup', e))
  }, [t])

  const onExportsReady = useCallback((payload) => {
    exportsReadyRef.current = {
      pdf: payload?.pdf || null,
      dxf: payload?.dxf || null,
      title: payload?.title || '',
    }
  }, [])

  const reloadSinAsignar = useCallback(async () => {
    const rows = await listarEsquemasSinAsignar({
      contratoId,
      reporteId: reporte?.id,
    })
    setSinAsignarRows(rows)
  }, [contratoId, reporte?.id])

  const reloadDurables = useCallback(async () => {
    if (reporte?.id == null || contratoId == null) {
      setDurablesRows([])
      return
    }
    try {
      const rows = await listarEsquemasDurablesReporte(API_URL, contratoId, hdrs, reporte.id)
      setDurablesRows(durablesToListRows(rows))
    } catch (e) {
      logErrorTecnico('listarEsquemasDurablesReporte', e)
      // No vaciar si ya había filas (red intermitente).
    }
  }, [API_URL, contratoId, hdrs, reporte?.id])

  useEffect(() => { setLocalRegs(registros) }, [registros])
  useEffect(() => {
    if (!open) return undefined
    void reloadSinAsignar()
    void reloadDurables()
    return undefined
  }, [reloadSinAsignar, reloadDurables, open])

  const abrirNuevo = () => {
    setEditTarget(null)
    setEditInitialDataUri(null)
    setEditorOpen(true)
    setErr('')
    setAssignErr('')
  }

  const abrirEditar = (row) => {
    // C-OUT-23: gráfico nacido del dibujo → reabre «Editar dibujo».
    if (esFilaEsquemaDibujoReporte(row) && typeof onEditarDibujo === 'function') {
      onEditarDibujo(row)
      return
    }
    setEditTarget(row)
    setEditInitialDataUri(null)
    setEditorOpen(true)
    setErr('')
    setAssignErr('')
    // Legacy / cualquier edición: cargar PNG de fondo como el wizard (C-OUT-10).
    const url = row?.url || row?.miniatura || null
    if (url) {
      void urlADataUriParaEsquema(url).then((dataUri) => {
        if (dataUri) setEditInitialDataUri(dataUri)
      }).catch(() => { /* fondo opcional */ })
    }
  }

  const abrirReasignar = (row) => {
    setEditTarget(row)
    setAssignMode('reasignar')
    setAssignOpen(true)
    setErr('')
    setAssignErr('')
  }

  const aplicarPatches = useCallback(async (patches) => {
    const applied = []
    for (const p of patches) {
      const rid = p.registro?.id
      if (rid == null || String(rid).startsWith('local_')) continue
      const saved = await putRegistro(API_URL, contratoId, hdrs, rid, p.body)
      // Preferir lo que devolvió el servidor; completar con el body enviado.
      applied.push({
        id: rid,
        ...p.body,
        ...(saved?.grafico_url != null ? { grafico_url: saved.grafico_url } : {}),
        ...(saved?.grafico_numero != null ? { grafico_numero: saved.grafico_numero } : {}),
        ...(saved?.grafico_descripcion != null ? { grafico_descripcion: saved.grafico_descripcion } : {}),
        ...(Array.isArray(saved?.graficos_historial)
          ? { graficos_historial: saved.graficos_historial }
          : {}),
      })
    }
    if (!applied.length && patches.length) {
      throw new Error('No se pudo asignar el esquema')
    }
    setLocalRegs((prev) => prev.map((r) => {
      const hit = applied.find((a) => String(a.id) === String(r.id))
      return hit ? { ...r, ...hit } : r
    }))
    onRegistrosPatched?.(applied)
    return applied
  }, [API_URL, contratoId, hdrs, onRegistrosPatched])

  const uploadYEntrada = async (dataUrl, extras, {
    esquemaId,
    numero: numeroIn,
    nombreIn,
    sceneFallback = null,
  } = {}) => {
    if (!dataUrl) throw new Error('No se pudo guardar el esquema')
    const file = await dataUriEsquemaAFile(dataUrl, 'esquema-reporte')
    if (!file) throw new Error('No se pudo guardar el esquema')
    const nombre = String(nombreIn || extras?.title || 'Esquema').trim() || 'Esquema'
    const eid = esquemaId || nuevoEsquemaId()
    let numero = numeroIn
    if (numero == null) {
      numero = await nextGraficoNumero(API_URL, contratoId, hdrs)
    }
    const up = await uploadGraficoPng(API_URL, contratoId, hdrs, file, numero)
    if (!up?.url) throw new Error('No se pudo guardar el esquema')
    // Escena del editor (extras) siempre gana sobre la stale del target.
    const scene = resolverEscenaGuardado(extras, sceneFallback)
    const entrada = buildEsquemaHistorialEntrada({
      url: up.url,
      numero: up.numero ?? numero,
      nombre,
      esquemaId: eid,
      scene,
      reporteId: reporte?.id,
    })
    // Nube (PDF/DXF/carpeta): segundo plano — no bloquea Guardar ni Asignar.
    const tok = token || (hdrs?.Authorization || '').replace(/^Bearer\s+/i, '')
    if (tok && contratoId != null) {
      void applyEsquemaSaveBundle(dataUrl, extras, {
        commitImage: async () => {},
        uploadToCloud: true,
        token: tok,
        folder: {
          contratoId,
          modulo: 'sicoe-obra',
          reporteId: reporte?.id ?? reporte?.numero_reporte,
          reporteNombre: `reporte-${reporte?.numero_reporte ?? reporte?.id ?? ''}`,
          registroId: `esquema-${entrada.numero}`,
          registroNombre: nombre,
        },
      }).catch((cloudErr) => {
        logErrorTecnico('nube tras Guardar (bg)', cloudErr)
      })
    }
    return { entrada, nombre }
  }

  const persistirNuevaVersion = async (dataUrl, extras, target) => {
    setBusy(true)
    setErr('')
    try {
      // C-OUT-18: no sobrescribir un esquema con contenido por una escena vacía.
      const prevScene = target?.scene || null
      const editorScene = extras?.scene || extras?.esquema_scene || null
      if (escenaTieneContenido(prevScene) && !escenaTieneContenido(editorScene)) {
        throw new Error('No se pudo guardar el esquema')
      }
      const { entrada, nombre } = await uploadYEntrada(dataUrl, extras, {
        esquemaId: target?.esquema_id,
        numero: target?.numero,
        // El título del popup (extras.title) prevalece sobre el nombre anterior.
        nombreIn: extras?.title || target?.nombre,
        // Fallback solo si el editor no envió escena; NUNCA pisar extras.scene.
        sceneFallback: target?.scene || null,
      })
      if (target?.sinAsignar || !(target?.registros || []).length) {
        const up =         await upsertEsquemaSinAsignar({
          contratoId,
          reporteId: reporte?.id,
          entrada,
        })
        if (!up?.ok) throw new Error(up?.error || 'No se pudo guardar el esquema')
        await syncDurable(entrada, { sinAsignar: true, motivo: 'editar_sin_asignar' })
        await reloadSinAsignar()
        await reloadDurables()
      } else {
        // Editar asignado: SIEMPRE propagar PNG+escena(+cálculos) a los registros.
        let { patches } = planificarActualizacionVersionEsquema({
          registros: localRegs,
          entradaNueva: entrada,
          isSellado,
        })
        // Si localRegs está desfasado y no encuentra el esquema, forzar por ids del target.
        if (!patches.length && (target.registros || []).length) {
          ;({ patches } = planificarAsignacionEsquema({
            registros: localRegs,
            entrada,
            idsDeseados: target.registros.map((r) => r.id),
            isSellado,
          }))
        }
        if (!patches.length) {
          // Nunca dar por guardado un upload huérfano: conservar como Sin asignar.
          const up = await upsertEsquemaSinAsignar({
            contratoId,
            reporteId: reporte?.id,
            entrada,
          })
          if (!up?.ok) throw new Error(up?.error || 'No se pudo guardar el esquema')
          await reloadSinAsignar()
          await reloadDurables()
          throw new Error('No se pudo guardar el esquema')
        }
        await aplicarPatches(patches)
        await syncDurable(entrada, {
          sinAsignar: false,
          asignaciones: (target.registros || []).map((r) => ({ registro_id: r.id, numero_registro: r.numero_registro })),
          motivo: 'editar_asignado',
        })
        await reloadDurables()
        // Mantener copia Sin asignar sincronizada no aplica: está asignado.
      }
      // Exportar no bloquea: PDF/DXF pueden llegar después (onExportsReady).
      ofrecerExportar(nombre, extras)
      setEditTarget(null)
      setPendingSave(null)
    } catch (e) {
      logErrorTecnico('persistirNuevaVersion', e)
      setErr(mensajeErrorEsquemaUsuario(e, 'editar'))
      throw e
    } finally {
      setBusy(false)
    }
  }

  /**
   * Guardar siempre persiste PNG+escena (C-OUT-14 / C-OUT-18).
   * Nuevo: queda «Sin asignar» y luego se ofrece el popup de casillas.
   * Cancelar asignación no pierde el esquema.
   */
  const onSaveEditor = async (dataUrl, extras) => {
    if (!dataUrl) return { keepDraft: true }
    exportsReadyRef.current = {
      pdf: extras?.exports?.pdf || null,
      dxf: extras?.exports?.dxf || null,
      title: extras?.title || '',
    }
    // Ref: el guardado por detrás (C-OUT-20) puede correr tras cerrar el modal.
    const target = editTargetRef.current || editTarget
    if (target) {
      try {
        await persistirNuevaVersion(dataUrl, extras, target)
        setEditorOpen(false)
        return { keepDraft: false }
      } catch (e) {
        logErrorTecnico('onSaveEditor editar', e)
        setErr(mensajeErrorEsquemaUsuario(e, 'editar'))
        return { keepDraft: true }
      }
    }
    // Nuevo: persistir YA (Sin asignar), luego pedir asignación.
    setBusy(true)
    setErr('')
    setAssignErr('')
    try {
      const { entrada, nombre } = await uploadYEntrada(dataUrl, extras, {})
      const up = await upsertEsquemaSinAsignar({
        contratoId,
        reporteId: reporte?.id,
        entrada,
      })
      if (!up?.ok) throw new Error(up?.error || 'No se pudo guardar el esquema')
      await syncDurable(entrada, { sinAsignar: true, motivo: 'guardar_nuevo' })
      await reloadSinAsignar()
      await reloadDurables()
      setPendingSave({
        dataUrl, extras, entrada, nombre, editTarget: null,
      })
      setAssignMode('nuevo')
      setEditorOpen(false)
      setAssignOpen(true)
      return { keepDraft: false }
    } catch (e) {
      logErrorTecnico('onSaveEditor nuevo', e)
      setErr(mensajeErrorEsquemaUsuario(e, 'guardar'))
      return { keepDraft: true }
    } finally {
      setBusy(false)
    }
  }

  const confirmarAsignacion = async (ids) => {
    if (!pendingSave && assignMode !== 'reasignar') return
    // Nuevo: exige ≥1. Reasignar: 0 ids = desasignar todos → Sin asignar (no borra).
    if (assignMode !== 'reasignar' && !ids?.length) {
      setAssignErr('Seleccione al menos un registro')
      return
    }
    setBusy(true)
    setErr('')
    setAssignErr('')
    try {
      // Cambiar asignación: NUNCA re-sube PNG ni convierte data URI. NUNCA borra el esquema.
      if (assignMode === 'reasignar' && editTarget) {
        const entrada = entradaDesdeFilaLista(editTarget, reporte?.id)
        if (!entrada?.url) {
          throw new Error('No se pudo asignar el esquema')
        }
        const { patches } = planificarAsignacionEsquema({
          registros: localRegs,
          entrada,
          idsDeseados: ids || [],
          isSellado,
        })
        if (!patches.length) {
          if ((ids || []).length === 0 && (editTarget.sinAsignar || !(editTarget.registros || []).length)) {
            // Ya estaba Sin asignar y sin casillas: cerrar.
            setAssignOpen(false)
            setEditTarget(null)
            setPendingSave(null)
            return
          }
          if (editTarget.sinAsignar || !(editTarget.registros || []).length) {
            throw new Error('No se pudo asignar el esquema')
          }
          // Misma selección ya asignada: cerrar sin error.
          setAssignOpen(false)
          setEditTarget(null)
          setPendingSave(null)
          return
        }
        await aplicarPatches(patches)
        if ((ids || []).length) {
          await removeEsquemaSinAsignar({
            contratoId,
            reporteId: reporte?.id,
            esquemaId: editTarget.esquema_id,
          })
        } else {
          // Desasignado de todos: el esquema sigue en la lista como Sin asignar.
          const up = await upsertEsquemaSinAsignar({
            contratoId,
            reporteId: reporte?.id,
            entrada,
          })
          if (!up?.ok) throw new Error(up?.error || 'No se pudo guardar el esquema')
        }
        await reloadSinAsignar()
        await reloadDurables()
        setAssignOpen(false)
        setEditTarget(null)
        setPendingSave(null)
        return
      }

      // Nuevo: PNG+escena ya persistidos como Sin asignar en onSaveEditor.
      const { dataUrl, extras, entrada: entradaSaved, nombre: nombreSaved } = pendingSave || {}
      let entrada = entradaSaved
      let nombre = nombreSaved || extras?.title || 'Esquema'
      // Solo re-sube si falta URL; si dataUrl es http ya subido, arma entrada sin convertir.
      if (necesitaReuploadPng(entrada)) {
        if (dataUrl && String(dataUrl).startsWith('http')) {
          entrada = buildEsquemaHistorialEntrada({
            url: dataUrl,
            numero: entrada?.numero,
            nombre,
            esquemaId: entrada?.esquema_id,
            scene: resolverEscenaGuardado(extras, entrada?.scene),
            reporteId: reporte?.id,
          })
        } else if (dataUrl && String(dataUrl).startsWith('data:')) {
          const uploaded = await uploadYEntrada(dataUrl, extras, {
            esquemaId: entrada?.esquema_id,
            numero: entrada?.numero,
            nombreIn: nombre,
          })
          entrada = uploaded.entrada
          nombre = uploaded.nombre
        } else {
          throw new Error('No se pudo asignar el esquema')
        }
      }

      const { patches } = planificarAsignacionEsquema({
        registros: localRegs,
        entrada,
        idsDeseados: ids,
        isSellado,
      })

      if (!patches.length) throw new Error('Seleccione al menos un registro')
      await aplicarPatches(patches)
      await removeEsquemaSinAsignar({
        contratoId,
        reporteId: reporte?.id,
        esquemaId: entrada.esquema_id,
      })
      await syncDurable(entrada, {
        sinAsignar: false,
        asignaciones: (ids || []).map((id) => {
          const reg = (localRegs || []).find((r) => String(r.id) === String(id))
          return { registro_id: id, numero_registro: reg?.numero_registro }
        }),
        motivo: 'asignar_nuevo',
      })
      await reloadSinAsignar()
      await reloadDurables()

      ofrecerExportar(nombre, extras)

      setAssignOpen(false)
      setPendingSave(null)
      setEditTarget(null)
    } catch (e) {
      logErrorTecnico('confirmarAsignacion', e)
      const msg = mensajeErrorEsquemaUsuario(e, 'asignar')
      setAssignErr(msg)
      setErr(msg)
    } finally {
      setBusy(false)
    }
  }

  const cancelarAsignacion = () => {
    if (busy) return
    // El esquema ya está guardado como Sin asignar (o reasignar sin cambios).
    const pending = pendingSave
    setAssignOpen(false)
    setPendingSave(null)
    setAssignErr('')
    if (assignMode === 'reasignar') setEditTarget(null)
    void reloadSinAsignar()
    void reloadDurables()
    // Guardar ya ocurrió: ofrecer Exportar aunque se cancele la asignación.
    if (assignMode === 'nuevo' && pending) {
      ofrecerExportar(pending.nombre || pending.extras?.title || 'Esquema', pending.extras)
    }
  }

  if (!open) return null

  const ui = {
    text: t?.text || '#0f172a',
    muted: t?.textMuted || '#64748b',
    border: t?.border || '#e2e8f0',
    primary: t?.primary || '#0f766e',
    bg: t?.bgCard || '#fff',
    bgSoft: t?.bg || '#f8fafc',
  }

  // Nuevo: ninguna casilla marcada. Reasignar: las actuales.
  const initialAssignIds = (assignMode === 'reasignar' && editTarget)
    ? (editTarget.registros || []).map((r) => r.id)
    : []

  const modal = (
    <>
      <div
        role="dialog"
        aria-modal="true"
        data-testid="sicoe-esquemas-reporte-modal"
        style={{
          position: 'fixed', inset: 0, zIndex: SICOE_POPUP_SOBRE_CARPETA_Z,
          background: 'rgba(15,23,42,0.55)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: 16,
        }}
      >
        <div
          style={{
            width: 'min(920px, 98vw)',
            maxHeight: '90vh',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            background: ui.bg,
            borderRadius: 14,
            border: `1px solid ${ui.border}`,
            boxShadow: '0 20px 50px rgba(15,23,42,0.28)',
          }}
        >
          <div style={{
            padding: '14px 16px', borderBottom: `1px solid ${ui.border}`,
            display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'space-between',
          }}
          >
            <div style={{ fontWeight: 800, color: ui.text, fontSize: 16 }}>
              Esquemas · Reporte #{reporte?.numero_reporte ?? '—'}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                data-testid="sicoe-esquema-nuevo"
                onClick={abrirNuevo}
                style={{
                  background: ui.primary, color: '#fff', border: 'none', borderRadius: 8,
                  padding: '8px 12px', fontWeight: 700, cursor: 'pointer', fontSize: 13,
                }}
              >
                + Nuevo esquema
              </button>
              <button
                type="button"
                onClick={onClose}
                style={{
                  background: 'transparent', border: `1px solid ${ui.border}`, borderRadius: 8,
                  padding: '8px 12px', fontWeight: 700, cursor: 'pointer', color: ui.text,
                }}
              >
                Cerrar
              </button>
            </div>
          </div>

          {err && !assignOpen && (
            <div
              role="alert"
              data-testid="sicoe-esquemas-error"
              style={{
                margin: '8px 16px',
                padding: '10px 12px',
                color: '#991b1b',
                background: '#fef2f2',
                border: '1px solid #fecaca',
                borderRadius: 8,
                fontSize: 13,
                fontWeight: 700,
              }}
            >
              {err}
            </div>
          )}

          <div style={{ flex: 1, overflow: 'auto', padding: 12 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: ui.bgSoft, textAlign: 'left' }}>
                  <th style={th}>Nº gráfico</th>
                  <th style={th}>Nombre</th>
                  <th style={th}>Registros asignados</th>
                  <th style={th}>Miniatura</th>
                  <th style={th}> </th>
                </tr>
              </thead>
              <tbody>
                {esquemas.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ ...td, color: ui.muted, textAlign: 'center', padding: 24 }}>
                      Aún no hay esquemas en este reporte. Use «Nuevo esquema».
                    </td>
                  </tr>
                )}
                {esquemas.map((row) => (
                  <tr key={row.esquema_id} style={{ borderTop: `1px solid ${ui.border}` }}>
                    <td style={td}>#{row.numero ?? '—'}</td>
                    <td style={{ ...td, fontWeight: 700 }}>{row.nombre}</td>
                    <td style={td}>
                      {row.sinAsignar || !(row.registros || []).length
                        ? <span style={{ color: ui.muted, fontWeight: 700 }}>Sin asignar</span>
                        : row.registros.map((r) => `#${r.numero_registro}`).join(', ')}
                    </td>
                    <td style={td}>
                      {row.thumb ? (
                        <img
                          src={row.thumb}
                          alt=""
                          style={{ width: 56, height: 40, objectFit: 'cover', borderRadius: 4, border: `1px solid ${ui.border}` }}
                        />
                      ) : '—'}
                    </td>
                    <td style={td}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button type="button" onClick={() => abrirEditar(row)} style={btnLink(ui)}>
                          Editar
                        </button>
                        <button type="button" onClick={() => abrirReasignar(row)} style={btnLink(ui)}>
                          Cambiar asignación
                        </button>
                        <button
                          type="button"
                          data-testid="sicoe-esquema-historial"
                          onClick={() => abrirHistorial(row)}
                          style={btnLink(ui)}
                        >
                          Historial
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {historialTarget && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="sicoe-esquema-historial-modal"
          style={{
            position: 'fixed', inset: 0, zIndex: SICOE_POPUP_SOBRE_CARPETA_Z + 2,
            background: 'rgba(15,23,42,0.45)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
          }}
        >
          <div style={{
            width: 'min(520px, 96vw)', maxHeight: '80vh', overflow: 'auto',
            background: ui.bg, borderRadius: 12, border: `1px solid ${ui.border}`, padding: 16,
          }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div style={{ fontWeight: 800, color: ui.text }}>
                Historial · {historialTarget.nombre || 'Esquema'}
              </div>
              <button type="button" onClick={() => setHistorialTarget(null)} style={btnLink(ui)}>Cerrar</button>
            </div>
            {historialBusy && <div style={{ color: ui.muted }}>Cargando…</div>}
            {!historialBusy && historialVersiones.length === 0 && (
              <div style={{ color: ui.muted }}>Aún no hay versiones guardadas en el servidor.</div>
            )}
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {historialVersiones.map((v) => (
                <li
                  key={`${v.esquema_id}-${v.version}`}
                  style={{
                    display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center',
                    padding: '8px 0', borderTop: `1px solid ${ui.border}`,
                  }}
                >
                  <div style={{ color: ui.text, fontSize: 13 }}>
                    <div style={{ fontWeight: 700 }}>v{v.version} · {v.motivo || 'guardar'}</div>
                    <div style={{ color: ui.muted }}>
                      {v.created_at ? new Date(v.created_at).toLocaleString() : '—'}
                      {v.created_by ? ` · ${v.created_by}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={historialBusy}
                    onClick={() => restaurarHistorial(v.version)}
                    style={btnLink(ui)}
                  >
                    Restaurar
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {editorOpen && (
        <EsquemaEditorModal
          t={t}
          title={editTarget
            ? `Editar esquema · ${nombreEsquemaParaEditor(editTarget) || editTarget.nombre || ''}`
            : `Nuevo esquema · Reporte #${reporte?.numero_reporte ?? ''}`}
          esquemaNombre={nombreEsquemaParaEditor(editTarget)}
          contratoId={contratoId}
          draftModule="sicoe_reporte_esquema"
          draftEntityId={`${reporte?.id || 'rep'}-${editTarget?.esquema_id || 'nuevo'}`}
          initialSceneSnapshot={migrateEsquemaSceneToCurrent(
            editTarget?.scene || null,
            { nombre: nombreEsquemaParaEditor(editTarget) },
          )}
          initialDataUri={editInitialDataUri}
          deferExportPopup
          onExportsReady={onExportsReady}
          iaDoc={{
            ambito: 'sicoe_reporte_esquema',
            docKey: `sicoe-rep-${reporte?.id || 'x'}-${editTarget?.esquema_id || 'nuevo'}`,
          }}
          onClose={() => {
            setEditorOpen(false)
            setEditInitialDataUri(null)
          }}
          onSave={onSaveEditor}
        />
      )}

      {assignOpen && (
        <SicoeEsquemaAsignarPopup
          key={`assign-${assignMode}-${editTarget?.esquema_id || 'nuevo'}-${pendingSave ? 'save' : 're'}`}
          t={t}
          registros={localRegs}
          isSellado={isSellado}
          initialIds={initialAssignIds}
          titulo={assignMode === 'reasignar'
            ? `Cambiar asignación · ${editTarget?.nombre || 'Esquema'}`
            : 'Asignar esquema a registros'}
          mode={assignMode === 'reasignar' ? 'reasignar' : 'nuevo'}
          busy={busy}
          hostError={assignErr}
          onCancel={cancelarAsignacion}
          onConfirm={(ids) => void confirmarAsignacion(ids)}
        />
      )}
    </>
  )

  if (typeof document === 'undefined') return modal
  return createPortal(modal, document.body)
}

const th = { padding: '10px 8px', fontSize: 11, fontWeight: 800, color: '#475569', textTransform: 'uppercase' }
const td = { padding: '10px 8px', verticalAlign: 'middle', color: '#0f172a' }
function btnLink(ui) {
  return {
    background: 'transparent', border: `1px solid ${ui.border}`, borderRadius: 6,
    padding: '4px 8px', fontSize: 12, fontWeight: 700, color: ui.primary, cursor: 'pointer',
  }
}
