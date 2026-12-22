import { API_BASE, apiFetchSignal } from '../../apiBase'

function authHeaders(token, json = true) {
  const h = {}
  if (token) h.Authorization = `Bearer ${token}`
  if (json) h['Content-Type'] = 'application/json'
  return h
}

async function parseOrThrow(res) {
  if (res.ok) {
    if (res.status === 204) return null
    const ct = res.headers.get('content-type') || ''
    if (ct.includes('application/json')) return res.json()
    return res
  }
  let detail = `Error ${res.status}`
  try {
    const j = await res.json()
    detail = j.detail || j.message || detail
    if (Array.isArray(detail)) {
      detail = detail.map((d) => d.msg || JSON.stringify(d)).join('; ')
    } else if (detail && typeof detail === 'object') {
      detail = detail.msg || detail.message || JSON.stringify(detail)
    }
  } catch { /* ignore */ }
  const err = new Error(typeof detail === 'string' ? detail : String(detail))
  err.status = res.status
  throw err
}

function mapNetworkError(e) {
  if (!e) return new Error('Error de red')
  // Ya es error HTTP parseado
  if (e.status != null) return e
  const name = e.name || ''
  const msg = String(e.message || e || '')
  if (name === 'AbortError' || name === 'TimeoutError' || /aborted|timeout|signal is aborted/i.test(msg)) {
    const err = new Error('La solicitud tardó demasiado. Intente de nuevo.')
    err.name = 'TimeoutError'
    return err
  }
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(msg)) {
    return new Error('No se pudo conectar con el servidor. Verifique su conexión e intente de nuevo.')
  }
  return e instanceof Error ? e : new Error(msg || 'Error de red')
}

export function createSeguimientoApi(contratoId, token) {
  const cid = contratoId
  const t = token

  /** Expuestos para modales anidados (p. ej. Almacén desde Gestión de obra). */
  const apiMeta = { contratoId: cid, token: t }

  async function get(path, timeout = 30000) {
    const sig = apiFetchSignal(timeout)
    try {
      const res = await fetch(`${API_BASE}${path}`, {
        headers: authHeaders(t, false),
        ...(sig ? { signal: sig } : {}),
      })
      return parseOrThrow(res)
    } catch (e) {
      throw mapNetworkError(e)
    }
  }

  async function send(method, path, body, timeout = 60000) {
    const sig = apiFetchSignal(timeout)
    try {
      const res = await fetch(`${API_BASE}${path}`, {
        method,
        headers: authHeaders(t, true),
        body: body != null ? JSON.stringify(body) : undefined,
        ...(sig ? { signal: sig } : {}),
      })
      return parseOrThrow(res)
    } catch (e) {
      throw mapNetworkError(e)
    }
  }

  return {
    ...apiMeta,
    listActas: (params = {}) => {
      const q = new URLSearchParams()
      Object.entries(params).forEach(([k, v]) => {
        if (v != null && v !== '') q.set(k, String(v))
      })
      const qs = q.toString()
      return get(`/seguimiento/${cid}/actas${qs ? `?${qs}` : ''}`)
    },
    listUsuarios: () => get(`/seguimiento/${cid}/usuarios`),
    listExternosDepuracion: () => get(`/seguimiento/${cid}/externos-depuracion`),
    reemplazarExterno: (body) => send('POST', `/seguimiento/${cid}/externos-depuracion/reemplazar`, body),
    repararCompromisosExternosHuerfanos: () =>
      send('POST', `/seguimiento/${cid}/externos-depuracion/reparar-compromisos`, {}),
    proximoConsecutivo: () => get(`/seguimiento/${cid}/actas/proximo-consecutivo`),
    compromisosAbiertos: (excluirActaId, tipoActa, convocadoIds) => {
      const q = new URLSearchParams()
      if (excluirActaId != null && excluirActaId !== '') q.set('excluir_acta_id', String(excluirActaId))
      if (tipoActa) q.set('tipo_acta', String(tipoActa))
      const ids = Array.isArray(convocadoIds)
        ? convocadoIds.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0)
        : []
      if (ids.length) q.set('convocado_ids', ids.join(','))
      const qs = q.toString()
      return get(`/seguimiento/${cid}/compromisos-abiertos${qs ? `?${qs}` : ''}`)
    },
    getActa: (actaId) => get(`/seguimiento/${cid}/actas/${actaId}`),
    listTiposActa: () => get(`/seguimiento/${cid}/actas/tipos`),
    upsertTipoActa: (nombre) => send('POST', `/seguimiento/${cid}/actas/tipos`, { nombre }),
    createActa: (body) => send('POST', `/seguimiento/${cid}/actas`, body),
    updateActa: (actaId, body) => send('PUT', `/seguimiento/${cid}/actas/${actaId}`, body),
    recalcularGestionObra: (actaId, body = {}) =>
      send('POST', `/seguimiento/${cid}/actas/${actaId}/gestion-obra/recalcular`, body),
    deleteActa: (actaId) => send('DELETE', `/seguimiento/${cid}/actas/${actaId}`),
    addIdea: (actaId, texto = '') => send('POST', `/seguimiento/${cid}/actas/${actaId}/ideas`, { texto }),
    updateIdea: (ideaId, texto) => send('PUT', `/seguimiento/${cid}/ideas/${ideaId}`, { texto }),
    pegarImagenIdea: (ideaId, body) =>
      send('POST', `/seguimiento/${cid}/ideas/${ideaId}/imagen`, body),
    crearCompromiso: (actaId, ideaId, body) =>
      send('POST', `/seguimiento/${cid}/actas/${actaId}/ideas/${ideaId}/compromiso`, body),
    /** Compromiso libre (sin idea_id): punto de entrada independiente en Ideas y compromisos. */
    crearCompromisoLibre: (actaId, body) =>
      send('POST', `/seguimiento/${cid}/actas/${actaId}/compromisos`, body),
    firmarActa: (actaId, asistenteId) =>
      send('POST', `/seguimiento/${cid}/actas/${actaId}/firmar`, { asistente_id: asistenteId }),
    async pdfActaBlob(actaId, { force = true } = {}) {
      // force=true en vista previa: regenera con la plantilla actual (no sirve Blob obsoleto).
      const sig = apiFetchSignal(90000)
      const qs = force ? '?force=1' : ''
      const res = await fetch(`${API_BASE}/seguimiento/${cid}/actas/${actaId}/pdf${qs}`, {
        headers: {
          ...authHeaders(t, false),
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
        },
        cache: 'no-store',
        ...(sig ? { signal: sig } : {}),
      })
      if (!res.ok) {
        // Mensaje breve para el usuario; no reenviar jerga técnica del backend.
        let detail = 'No se pudo generar el PDF del acta. Intente de nuevo.'
        try {
          const j = await res.json()
          const raw = typeof j?.detail === 'string' ? j.detail : ''
          // Solo aceptar avisos cortos institucionales (sin stack / LayoutError / etc.).
          if (
            raw
            && raw.length <= 160
            && !/LayoutError|Splitting|BlockBox|Traceback|Exception|xhtml2pdf|reportlab/i.test(raw)
          ) {
            detail = raw
          }
        } catch { /* ignore */ }
        const err = new Error(detail)
        err.status = res.status
        throw err
      }
      const buf = await res.arrayBuffer()
      if (!buf || buf.byteLength < 20) {
        throw new Error('No se pudo generar el PDF del acta. Intente de nuevo.')
      }
      return new Blob([buf], { type: 'application/pdf' })
    },
    listBandeja: (params = {}) => {
      const q = new URLSearchParams()
      Object.entries(params).forEach(([k, v]) => {
        if (v != null && v !== '') q.set(k, String(v))
      })
      if (cid != null && params.contrato_id == null) q.set('contrato_id', cid)
      const qs = q.toString()
      return get(`/seguimiento/bandeja${qs ? `?${qs}` : ''}`)
    },
    listWidget: () => get(`/seguimiento/bandeja/widget${cid != null ? `?contrato_id=${cid}` : ''}`),
    getItem: (itemId) => get(`/seguimiento/items/${itemId}`),
    patchEstado: (itemId, estado_gestion, extra = {}) =>
      send('PATCH', `/seguimiento/items/${itemId}/estado`, { estado_gestion, ...extra }),
    patchAsignacionEstado: (itemId, body) =>
      send('PATCH', `/seguimiento/items/${itemId}/asignacion-estado`, body),
    destinarItem: (itemId, body) => send('POST', `/seguimiento/items/${itemId}/destinar`, body),
    reasignarResponsable: (itemId, body) =>
      send('POST', `/seguimiento/items/${itemId}/reasignar-responsable`, body),
    updateCompromiso: (itemId, body) =>
      send('PATCH', `/seguimiento/items/${itemId}/compromiso`, body),
    crearParte: (padreId, body) => send('POST', `/seguimiento/tareas/${padreId}/partes`, body),
    migrarPartes: (itemId) => send('POST', `/seguimiento/tareas/${itemId}/migrar-partes`, {}),
    calificacionConfig: () => get('/seguimiento/calificacion/config'),
    cumplimientoPersona: (usuarioId = null) => {
      const q = new URLSearchParams()
      if (usuarioId != null) q.set('usuario_id', String(usuarioId))
      const qs = q.toString()
      return get(`/seguimiento/${cid}/cumplimiento${qs ? `?${qs}` : ''}`)
    },
    solicitarExcepcionTercero: (itemId, body) =>
      send('POST', `/seguimiento/items/${itemId}/excepcion-tercero`, body),
    decidirExcepcion: (excepcionId, body) =>
      send('POST', `/seguimiento/excepciones/${excepcionId}/decidir`, body),
    deleteItem: (itemId) => send('DELETE', `/seguimiento/items/${itemId}`),
    comentar: (itemId, mensaje) => send('POST', `/seguimiento/items/${itemId}/comentarios`, { mensaje }),
    patchFechaCompromiso: (itemId, body) =>
      send('PATCH', `/seguimiento/items/${itemId}/fecha-compromiso`, body),
    revertirActa: (actaId) => send('POST', `/seguimiento/${cid}/actas/${actaId}/revertir`),
    async uploadEvidencia(itemId, file, notas = '') {
      const fd = new FormData()
      fd.append('archivo', file)
      if (notas) fd.append('notas', notas)
      const sig = apiFetchSignal(120000)
      const res = await fetch(`${API_BASE}/seguimiento/items/${itemId}/evidencia`, {
        method: 'POST',
        headers: authHeaders(t, false),
        body: fd,
        ...(sig ? { signal: sig } : {}),
      })
      return parseOrThrow(res)
    },
    solicitarJustificacion: (itemId, body) =>
      send('POST', `/seguimiento/items/${itemId}/justificacion`, body),
    revisarJustificacion: (justId, body) =>
      send('POST', `/seguimiento/justificaciones/${justId}/revisar`, body),
    crearTarea: (body) => send('POST', '/seguimiento/tareas', {
      ...body,
      contrato_id: body?.contrato_id ?? cid,
    }),
    updateTarea: (itemId, body) => send('PUT', `/seguimiento/tareas/${itemId}`, body),
    pegarImagenTarea: (itemId, body) => send('POST', `/seguimiento/tareas/${itemId}/imagen`, body),
    // Textos largos de tema (~varios miles de caracteres) pueden tardar >2 min.
    redaccionClara: (body) => send('POST', '/seguimiento/redaccion-clara', body, 180000),

    // ── Grabación de reuniones (cupo diario / contrato) ─────────────────────
    grabacionCupo: () => get(`/seguimiento/${cid}/grabacion/cupo`),
    iniciarGrabacion: () => send('POST', `/seguimiento/${cid}/grabacion/sesiones`, {}),
    reclamarGrabacion: (sesionId, segundos) =>
      send('POST', `/seguimiento/${cid}/grabacion/sesiones/${sesionId}/reclamar`, {
        segundos: Math.max(0, Math.min(120, Number(segundos) || 0)),
      }),
    finalizarGrabacion: (sesionId, body = {}) =>
      send('POST', `/seguimiento/${cid}/grabacion/sesiones/${sesionId}/finalizar`, {
        segundos_adicionales: Math.max(0, Math.min(120, Number(body.segundos_adicionales) || 0)),
        motivo: body.motivo || undefined,
      }),
    grabacionLiveStatus: () => get(`/seguimiento/${cid}/grabacion/live-status`),
    grabacionEstadoVivo: (sesionId) =>
      get(`/seguimiento/${cid}/grabacion/sesiones/${sesionId}/vivo`),
    grabacionTranscripcion: (sesionId, body = {}) =>
      send('POST', `/seguimiento/${cid}/grabacion/sesiones/${sesionId}/transcripcion`, {
        texto_delta: String(body.texto_delta || '').slice(0, 8000),
        forzar_sintesis: !!body.forzar_sintesis,
      }, 120000),
    grabacionCheckpointTemas: (sesionId, body = {}) =>
      send('POST', `/seguimiento/${cid}/grabacion/sesiones/${sesionId}/checkpoint-temas`, {
        tema_clave_activa: body.tema_clave_activa || null,
        temas_base: Array.isArray(body.temas_base) ? body.temas_base : undefined,
      }),
    grabacionActualizarTemas: (sesionId, body = {}) =>
      send('POST', `/seguimiento/${cid}/grabacion/sesiones/${sesionId}/actualizar-temas`, {
        origen: body.origen || 'manual',
        tema_clave_activa: body.tema_clave_activa || null,
        temas_base: Array.isArray(body.temas_base) ? body.temas_base : undefined,
      }, 120000),
    grabacionReintentarTramo: (sesionId, tramoId = null) => {
      const q = tramoId != null ? `?tramo_id=${encodeURIComponent(String(tramoId))}` : ''
      return send(
        'POST',
        `/seguimiento/${cid}/grabacion/sesiones/${sesionId}/reintentar-tramo${q}`,
        {},
        120000,
      )
    },
    async grabacionChunk(sesionId, blob, { forzarSintesis = false, rms = null, samples = null } = {}) {
      const fd = new FormData()
      const type = String(blob?.type || '').toLowerCase()
      const isWav = type.includes('wav') || type.includes('pcm')
      // Azure Speech REST short-audio: WAV/PCM 16 kHz (preferido) u OGG/Opus — no WebM.
      fd.append('archivo', blob, isWav ? 'chunk.wav' : 'chunk.bin')
      if (forzarSintesis) fd.append('forzar_sintesis', 'true')
      if (rms != null && Number.isFinite(Number(rms))) fd.append('rms', String(Number(rms)))
      if (samples != null && Number.isFinite(Number(samples))) {
        fd.append('samples', String(Math.floor(Number(samples))))
      }
      const sig = apiFetchSignal(120000)
      const res = await fetch(
        `${API_BASE}/seguimiento/${cid}/grabacion/sesiones/${sesionId}/chunk`,
        {
          method: 'POST',
          headers: authHeaders(t, false),
          body: fd,
          ...(sig ? { signal: sig } : {}),
        },
      )
      return parseOrThrow(res)
    },

    // ── Bitácora de Obra ────────────────────────────────────────────────────
    listBitacora: (params = {}) => {
      const q = new URLSearchParams()
      Object.entries(params).forEach(([k, v]) => {
        if (v == null || v === '') return
        if (typeof v === 'boolean') {
          q.set(k, v ? 'true' : 'false')
          return
        }
        q.set(k, String(v))
      })
      const qs = q.toString()
      // Calendario: timeout mayor — listado enriquecido puede superar 30s.
      const timeout = params.para_calendario ? 90000 : 45000
      return get(`/seguimiento/${cid}/bitacora${qs ? `?${qs}` : ''}`, timeout)
    },
    getBitacoraEntrada: (entradaId) => get(`/seguimiento/${cid}/bitacora/${entradaId}`),
    /**
     * Listado de diarios de una fecha (uno por tramo).
     * Respuesta: { fecha, diarios: [...] }
     */
    getBitacoraDiariosFecha: (fecha) =>
      get(`/seguimiento/${cid}/bitacora/diario?fecha=${encodeURIComponent(fecha)}`),
    /** Un diario concreto por fecha+tramo (o {} si no existe). */
    getBitacoraDiario: (fecha, tramo) => {
      const q = new URLSearchParams({ fecha: String(fecha).slice(0, 10) })
      if (tramo != null && String(tramo).trim() !== '') q.set('tramo', String(tramo).trim())
      return get(`/seguimiento/${cid}/bitacora/diario?${q.toString()}`)
    },
    createBitacoraDiario: (body) => send('POST', `/seguimiento/${cid}/bitacora/diario`, body),
    createBitacoraEvento: (body) => send('POST', `/seguimiento/${cid}/bitacora/evento`, body),
    updateBitacoraEntrada: (entradaId, body) =>
      send('PUT', `/seguimiento/${cid}/bitacora/${entradaId}`, body),
    cerrarBitacoraDiario: (entradaId) =>
      send('POST', `/seguimiento/${cid}/bitacora/${entradaId}/cerrar`, {}),
    revertirBitacoraDiario: (entradaId) =>
      send('POST', `/seguimiento/${cid}/bitacora/${entradaId}/revertir`, {}),
    deleteBitacoraEntrada: (entradaId) =>
      send('DELETE', `/seguimiento/${cid}/bitacora/${entradaId}`),
    pegarImagenBitacora: (entradaId, body) =>
      send('POST', `/seguimiento/${cid}/bitacora/${entradaId}/imagen`, body),
    listBitacoraEquipos: (q = '') => {
      const qs = q ? `?q=${encodeURIComponent(q)}` : ''
      return get(`/seguimiento/${cid}/bitacora/equipos${qs}`)
    },
    upsertBitacoraEquipo: (body) => send('POST', `/seguimiento/${cid}/bitacora/equipos`, body),
    deleteBitacoraEquipo: (equipoId) =>
      send('DELETE', `/seguimiento/${cid}/bitacora/equipos/${equipoId}`),
    listBitacoraCargos: () => get(`/seguimiento/${cid}/bitacora/cargos`),
    upsertBitacoraCargo: (body) => send('POST', `/seguimiento/${cid}/bitacora/cargos`, body),
    listBitacoraTiposMaterial: (q = '') => {
      const qs = q ? `?q=${encodeURIComponent(q)}` : ''
      return get(`/seguimiento/${cid}/bitacora/tipos-material${qs}`)
    },
    upsertBitacoraTipoMaterial: (body) =>
      send('POST', `/seguimiento/${cid}/bitacora/tipos-material`, body),
    listBitacoraVisitantes: (q = '') => {
      const qs = q ? `?q=${encodeURIComponent(q)}` : ''
      return get(`/seguimiento/${cid}/bitacora/visitantes${qs}`)
    },
    upsertBitacoraVisitante: (body) =>
      send('POST', `/seguimiento/${cid}/bitacora/visitantes`, body),
    listBitacoraColaboradores: (q = '') => {
      const qs = q ? `?q=${encodeURIComponent(q)}` : ''
      return get(`/seguimiento/${cid}/bitacora/colaboradores${qs}`)
    },
    upsertBitacoraColaborador: (body) =>
      send('POST', `/seguimiento/${cid}/bitacora/colaboradores`, body),
    /** Catálogo RRHH para Personal en obra (permiso Bitácora, no exige permiso RRHH). */
    listBitacoraRrhhTrabajadores: (q = '') => {
      const qs = q ? `?q=${encodeURIComponent(q)}` : ''
      return get(`/seguimiento/${cid}/bitacora/rrhh-trabajadores${qs}`)
    },
    /** Catálogo completo de cargos RRHH para el resumen por cargo. */
    listBitacoraRrhhCargos: () => get(`/seguimiento/${cid}/bitacora/rrhh-cargos`),
    /** Política corte / contrato exento ID 3 / gate documentación Aprobada. */
    getBitacoraAsistenciaRrhhPolicy: () =>
      get(`/seguimiento/${cid}/bitacora/asistencia-rrhh-policy`),
    /** Toggle Desarrollador (solo contrato ID 3). */
    setBitacoraAsistenciaRrhhActiva: (activa) =>
      send('PUT', `/seguimiento/${cid}/bitacora/asistencia-rrhh-activa`, {
        activa: Boolean(activa),
      }),
    listSubcontratistasActivos: () => get(`/sicoe-obra/${cid}/subcontratistas-activos`),
    /**
     * Plantilla del último diario diligenciado anterior a `antesDe` (YYYY-MM-DD).
     * `tramo` se conserva por compat pero el backend lo ignora.
     */
    plantillaAutocompletarDiario: (tramoOrOpts, maybeAntesDe) => {
      const opts = tramoOrOpts && typeof tramoOrOpts === 'object' && !Array.isArray(tramoOrOpts)
        ? tramoOrOpts
        : { tramo: tramoOrOpts, antesDe: maybeAntesDe }
      const q = new URLSearchParams()
      const tramo = opts.tramo != null && String(opts.tramo).trim() !== ''
        ? String(opts.tramo).trim()
        : ''
      const antesDe = opts.antesDe != null && String(opts.antesDe).trim() !== ''
        ? String(opts.antesDe).trim().slice(0, 10)
        : (opts.antes_de != null ? String(opts.antes_de).trim().slice(0, 10) : '')
      if (tramo) q.set('tramo', tramo)
      if (antesDe) q.set('antes_de', antesDe)
      const qs = q.toString()
      return get(`/seguimiento/${cid}/bitacora/plantilla-autocompletar${qs ? `?${qs}` : ''}`)
    },
    listBitacoraGaleria: (q = '') => {
      const qs = q ? `?q=${encodeURIComponent(q)}` : ''
      return get(`/seguimiento/${cid}/bitacora/galeria${qs}`)
    },
    /** Descarga bytes de un adjunto privado (preview bajo demanda). */
    getBitacoraMediaBlob: async (blobPath) => {
      const path = String(blobPath || '').trim()
      if (!path) throw new Error('Ruta de archivo vacía')
      const sig = apiFetchSignal(30000)
      try {
        const res = await fetch(
          `${API_BASE}/seguimiento/${cid}/bitacora/media?path=${encodeURIComponent(path)}`,
          {
            headers: authHeaders(t, false),
            ...(sig ? { signal: sig } : {}),
          },
        )
        if (!res.ok) {
          await parseOrThrow(res)
        }
        return res.blob()
      } catch (e) {
        throw mapNetworkError(e)
      }
    },
    /** Config checklist preoperacional (por equipo/tipo). */
    preoperacionalConfig: ({ equipoNombre = '', tipo = '' } = {}) => {
      const q = new URLSearchParams()
      if (equipoNombre) q.set('equipo_nombre', String(equipoNombre))
      if (tipo) q.set('tipo', String(tipo))
      const qs = q.toString()
      return get(
        `/seguimiento/${cid}/bitacora/preoperacional/config${qs ? `?${qs}` : ''}`,
        30000,
      )
    },

    /** PDF preoperacional de un equipo/día. */
    exportPreoperacionalPdfBlob: async ({ fecha, uso, preoperacional } = {}) => {
      const f = String(fecha || '').slice(0, 10)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) throw new Error('Fecha inválida para exportar')
      const sig = apiFetchSignal(45000)
      try {
        const res = await fetch(
          `${API_BASE}/seguimiento/${cid}/bitacora/preoperacional/pdf`,
          {
            method: 'POST',
            headers: { ...authHeaders(t, false), 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fecha: f,
              uso: uso || {},
              preoperacional: preoperacional || uso?.preoperacional || {},
            }),
            ...(sig ? { signal: sig } : {}),
          },
        )
        if (!res.ok) await parseOrThrow(res)
        const buf = await res.arrayBuffer()
        if (!buf || buf.byteLength < 20) throw new Error('El PDF generado está vacío')
        const cd = res.headers.get('Content-Disposition') || ''
        const m = /filename="?([^";]+)"?/i.exec(cd)
        return {
          blob: new Blob([buf], { type: 'application/pdf' }),
          filename: m?.[1] || `preoperacional_${f}.pdf`,
        }
      } catch (e) {
        throw mapNetworkError(e)
      }
    },

    /** PDF de un Reporte Diario (fecha + tramo o entrada_id). */
    exportBitacoraPdfBlob: async (fecha, opts = {}) => {
      const f = String(fecha || '').slice(0, 10)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) throw new Error('Fecha inválida para exportar')
      const q = new URLSearchParams({ fecha: f })
      if (opts?.tramo != null && String(opts.tramo).trim() !== '') {
        q.set('tramo', String(opts.tramo).trim())
      }
      if (opts?.entradaId != null && Number(opts.entradaId) > 0) {
        q.set('entrada_id', String(Number(opts.entradaId)))
      }
      const sig = apiFetchSignal(45000)
      try {
        const res = await fetch(
          `${API_BASE}/seguimiento/${cid}/bitacora/export/pdf?${q.toString()}`,
          {
            headers: authHeaders(t, false),
            ...(sig ? { signal: sig } : {}),
          },
        )
        if (!res.ok) {
          await parseOrThrow(res)
        }
        const buf = await res.arrayBuffer()
        if (!buf || buf.byteLength < 20) throw new Error('El PDF generado está vacío')
        return new Blob([buf], { type: 'application/pdf' })
      } catch (e) {
        throw mapNetworkError(e)
      }
    },
    /**
     * Exportación consolidada por rango: pdf | docx | md.
     * @returns {{ blob: Blob, filename: string }}
     */
    // ── Plan de actividades (acceso solo por permisos PLANACT) ──────────────
    listPlanGrupos: () => get(`/seguimiento/${cid}/plan-actividades/grupos`),
    listPlanColaboradores: () => get(`/seguimiento/${cid}/plan-actividades/colaboradores`),
    listPlanActividades: (params = {}) => {
      const q = new URLSearchParams()
      Object.entries(params).forEach(([k, v]) => {
        if (v != null && v !== '') q.set(k, String(v))
      })
      const qs = q.toString()
      return get(`/seguimiento/${cid}/plan-actividades${qs ? `?${qs}` : ''}`)
    },
    createPlanActividad: (body) => send('POST', `/seguimiento/${cid}/plan-actividades`, body),
    getPlanActividad: (itemId) => get(`/seguimiento/${cid}/plan-actividades/${itemId}`),
    updatePlanActividad: (itemId, body) =>
      send('PUT', `/seguimiento/${cid}/plan-actividades/${itemId}`, body),
    deletePlanActividad: (itemId) => send('DELETE', `/seguimiento/${cid}/plan-actividades/${itemId}`),
    comentarPlanActividad: (itemId, mensaje) =>
      send('POST', `/seguimiento/${cid}/plan-actividades/${itemId}/comentarios`, { mensaje }),
    editarComentarioPlan: (comentarioId, mensaje) =>
      send('PATCH', `/seguimiento/${cid}/plan-actividades/comentarios/${comentarioId}`, { mensaje }),
    patchPlanActividadEstado: (itemId, estado_gestion) =>
      send('PATCH', `/seguimiento/${cid}/plan-actividades/${itemId}/estado`, { estado_gestion }),
    exportPlanActividadesBlob: async (params = {}) => {
      const q = new URLSearchParams()
      Object.entries(params).forEach(([k, v]) => {
        if (v == null || v === '') return
        if (Array.isArray(v)) {
          if (v.length) q.set(k, v.join(','))
          return
        }
        if (typeof v === 'boolean') {
          q.set(k, v ? 'true' : 'false')
          return
        }
        q.set(k, String(v))
      })
      const qs = q.toString()
      const sig = apiFetchSignal(120000)
      try {
        const res = await fetch(
          `${API_BASE}/seguimiento/${cid}/plan-actividades/export.xlsx${qs ? `?${qs}` : ''}`,
          {
            headers: authHeaders(t, false),
            ...(sig ? { signal: sig } : {}),
          },
        )
        if (!res.ok) await parseOrThrow(res)
        const buf = await res.arrayBuffer()
        if (!buf || buf.byteLength < 8) throw new Error('El Excel exportado está vacío')
        const cd = res.headers.get('Content-Disposition') || ''
        const m = /filename="?([^";]+)"?/i.exec(cd)
        const filename = (m && m[1]) ? m[1].trim() : 'plan_actividades.xlsx'
        return {
          blob: new Blob([buf], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          }),
          filename,
        }
      } catch (e) {
        throw mapNetworkError(e)
      }
    },

    opcionesBitacoraHorasExtra: (fechaDesde, fechaHasta, empresa) => {
      const d0 = String(fechaDesde || '').slice(0, 10)
      const d1 = String(fechaHasta || '').slice(0, 10)
      const q = new URLSearchParams({ fecha_desde: d0, fecha_hasta: d1 })
      const emp = String(empresa || '').trim()
      if (emp) q.set('empresa', emp)
      return get(`/seguimiento/${cid}/bitacora/export/horas-extra/opciones?${q.toString()}`, 60000)
    },

    opcionesBitacoraPresencia: ({ tipo = 'personal', fechaDesde, fechaHasta, empresa } = {}) => {
      const d0 = String(fechaDesde || '').slice(0, 10)
      const d1 = String(fechaHasta || '').slice(0, 10)
      const tip = String(tipo || 'personal').toLowerCase() === 'maquinaria' ? 'maquinaria' : 'personal'
      const q = new URLSearchParams({ tipo: tip, fecha_desde: d0, fecha_hasta: d1 })
      const emp = String(empresa || '').trim()
      if (emp) q.set('empresa', emp)
      return get(`/seguimiento/${cid}/bitacora/export/presencia/opciones?${q.toString()}`, 60000)
    },

    /**
     * Informe consolidado asistencia personal / presencia maquinaria (PDF / Excel).
     * @returns {{ blob: Blob, filename: string }}
     */
    exportBitacoraPresenciaBlob: async ({
      tipo = 'personal',
      fechaDesde,
      fechaHasta,
      empresa,
      formato = 'pdf',
    } = {}) => {
      const d0 = String(fechaDesde || '').slice(0, 10)
      const d1 = String(fechaHasta || '').slice(0, 10)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d0) || !/^\d{4}-\d{2}-\d{2}$/.test(d1)) {
        throw new Error('Indique un rango de fechas válido (desde / hasta)')
      }
      const emp = String(empresa || '').trim()
      if (!emp) throw new Error('Seleccione la empresa.')
      const tip = String(tipo || 'personal').toLowerCase() === 'maquinaria' ? 'maquinaria' : 'personal'
      const fmt = String(formato || 'pdf').toLowerCase()
      if (!['pdf', 'xlsx', 'excel'].includes(fmt)) {
        throw new Error('Formato inválido (use PDF o Excel)')
      }
      const fmtOut = fmt === 'excel' ? 'xlsx' : fmt
      const q = new URLSearchParams({
        tipo: tip,
        fecha_desde: d0,
        fecha_hasta: d1,
        empresa: emp,
        formato: fmtOut,
      })
      const sig = apiFetchSignal(120000)
      try {
        const res = await fetch(
          `${API_BASE}/seguimiento/${cid}/bitacora/export/presencia?${q.toString()}`,
          {
            headers: authHeaders(t, false),
            ...(sig ? { signal: sig } : {}),
          },
        )
        if (!res.ok) {
          await parseOrThrow(res)
        }
        const buf = await res.arrayBuffer()
        if (!buf || buf.byteLength < 20) throw new Error('El archivo generado está vacío')
        const cd = res.headers.get('Content-Disposition') || ''
        const m = /filename="?([^";]+)"?/i.exec(cd)
        const slug = tip === 'maquinaria' ? 'maquinaria' : 'asistencia'
        const filename = (m && m[1]) || `${slug}_${d0}_${d1}.${fmtOut}`
        const mime = res.headers.get('Content-Type')
          || (fmtOut === 'xlsx'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/pdf')
        return { blob: new Blob([buf], { type: mime }), filename }
      } catch (e) {
        throw mapNetworkError(e)
      }
    },

    /**
     * Informe de horas extras del personal (PDF / Excel).
     * @returns {{ blob: Blob, filename: string }}
     */
    exportBitacoraHorasExtraBlob: async ({
      fechaDesde,
      fechaHasta,
      empresa,
      formato = 'pdf',
      responsableId,
      elaboradorId,
      aprobadorId,
    } = {}) => {
      const d0 = String(fechaDesde || '').slice(0, 10)
      const d1 = String(fechaHasta || '').slice(0, 10)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d0) || !/^\d{4}-\d{2}-\d{2}$/.test(d1)) {
        throw new Error('Indique un rango de fechas válido (desde / hasta)')
      }
      const emp = String(empresa || '').trim()
      if (!emp) throw new Error('Seleccione la empresa a la cual se genera el tiempo extra.')
      const fmt = String(formato || 'pdf').toLowerCase()
      if (!['pdf', 'xlsx', 'excel'].includes(fmt)) {
        throw new Error('Formato inválido (use PDF o Excel)')
      }
      const fmtOut = fmt === 'excel' ? 'xlsx' : fmt
      const q = new URLSearchParams({
        fecha_desde: d0,
        fecha_hasta: d1,
        empresa: emp,
        formato: fmtOut,
      })
      if (responsableId != null && String(responsableId) !== '') q.set('responsable_id', String(responsableId))
      if (elaboradorId != null && String(elaboradorId) !== '') q.set('elaborador_id', String(elaboradorId))
      if (aprobadorId != null && String(aprobadorId) !== '') q.set('aprobador_id', String(aprobadorId))
      const sig = apiFetchSignal(120000)
      try {
        const res = await fetch(
          `${API_BASE}/seguimiento/${cid}/bitacora/export/horas-extra?${q.toString()}`,
          {
            headers: authHeaders(t, false),
            ...(sig ? { signal: sig } : {}),
          },
        )
        if (!res.ok) {
          await parseOrThrow(res)
        }
        const buf = await res.arrayBuffer()
        if (!buf || buf.byteLength < 20) throw new Error('El archivo generado está vacío')
        const cd = res.headers.get('Content-Disposition') || ''
        const m = /filename="?([^";]+)"?/i.exec(cd)
        const filename = (m && m[1]) || `horas_extra_${d0}_${d1}.${fmtOut}`
        const mime = res.headers.get('Content-Type')
          || (fmtOut === 'xlsx'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/pdf')
        return { blob: new Blob([buf], { type: mime }), filename }
      } catch (e) {
        throw mapNetworkError(e)
      }
    },

    exportBitacoraRangoBlob: async (fechaDesde, fechaHasta, formato = 'pdf') => {
      const d0 = String(fechaDesde || '').slice(0, 10)
      const d1 = String(fechaHasta || '').slice(0, 10)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d0) || !/^\d{4}-\d{2}-\d{2}$/.test(d1)) {
        throw new Error('Indique un rango de fechas válido (desde / hasta)')
      }
      const fmt = String(formato || 'pdf').toLowerCase()
      if (!['pdf', 'docx', 'md', 'markdown'].includes(fmt)) {
        throw new Error('Formato inválido (use PDF, Word o Markdown)')
      }
      const q = new URLSearchParams({
        fecha_desde: d0,
        fecha_hasta: d1,
        formato: fmt === 'markdown' ? 'md' : fmt,
      })
      const sig = apiFetchSignal(180000)
      try {
        const res = await fetch(
          `${API_BASE}/seguimiento/${cid}/bitacora/export/rango?${q.toString()}`,
          {
            headers: authHeaders(t, false),
            ...(sig ? { signal: sig } : {}),
          },
        )
        if (!res.ok) {
          await parseOrThrow(res)
        }
        const buf = await res.arrayBuffer()
        if (!buf || buf.byteLength < 8) throw new Error('El archivo exportado está vacío')
        const cd = res.headers.get('Content-Disposition') || ''
        const m = /filename="?([^";]+)"?/i.exec(cd)
        const filename = (m && m[1]) || `bitacora_${cid}_${d0}_${d1}.${fmt === 'markdown' ? 'md' : fmt}`
        const mime = res.headers.get('Content-Type')
          || (fmt === 'pdf'
            ? 'application/pdf'
            : fmt === 'docx'
              ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
              : 'text/markdown;charset=utf-8')
        return { blob: new Blob([buf], { type: mime }), filename }
      } catch (e) {
        throw mapNetworkError(e)
      }
    },
    getCargaHorariosOpciones: () =>
      get(`/seguimiento/${cid}/bitacora/carga-masiva-horarios/opciones`),
    getCargaHorariosMatriz: ({ empresa, fecha_desde, fecha_hasta }) => {
      const q = new URLSearchParams({
        empresa: String(empresa || ''),
        fecha_desde: String(fecha_desde || ''),
        fecha_hasta: String(fecha_hasta || ''),
      })
      return get(`/seguimiento/${cid}/bitacora/carga-masiva-horarios/matriz?${q.toString()}`, 60000)
    },
    previewCargaHorarios: (body) =>
      send('POST', `/seguimiento/${cid}/bitacora/carga-masiva-horarios/preview`, body, 60000),
    aplicarCargaHorarios: async (body, onProgress) => {
      const sig = apiFetchSignal(20000)
      try {
        const res = await fetch(
          `${API_BASE}/seguimiento/${cid}/bitacora/carga-masiva-horarios/aplicar`,
          {
            method: 'POST',
            headers: authHeaders(t, true),
            body: JSON.stringify(body || {}),
            ...(sig ? { signal: sig } : {}),
          },
        )
        if (!res.ok) await parseOrThrow(res)
        const reader = res.body?.getReader?.()
        if (!reader) {
          const text = await res.text()
          const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
          const last = lines.length ? JSON.parse(lines[lines.length - 1]) : null
          if (last?.fase === 'error') throw new Error(last.detail || 'No se pudo aplicar la carga')
          return last
        }
        const dec = new TextDecoder()
        let buf = ''
        let last = null
        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          const parts = buf.split('\n')
          buf = parts.pop() || ''
          for (const line of parts) {
            const s = line.trim()
            if (!s) continue
            const ev = JSON.parse(s)
            if (ev?.fase === 'error') throw new Error(ev.detail || 'No se pudo aplicar la carga')
            last = ev
            onProgress?.(ev)
          }
        }
        if (buf.trim()) {
          const ev = JSON.parse(buf.trim())
          if (ev?.fase === 'error') throw new Error(ev.detail || 'No se pudo aplicar la carga')
          last = ev
          onProgress?.(ev)
        }
        return last
      } catch (e) {
        throw mapNetworkError(e)
      }
    },
    deshacerCargaHorarios: () =>
      send('POST', `/seguimiento/${cid}/bitacora/carga-masiva-horarios/deshacer`, {}, 20000),
  }
}
