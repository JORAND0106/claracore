import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useClaraViewport } from '../../useClaraViewport'
import CcModalBrandHeader from '../../components/CcModalBrandHeader'
import { downloadSicoeRegistrosExcel } from './sicoeExportExcel.js'
import {
  chipValidacionNivel,
  nivelMaximoAprobado,
} from './sicoeCantidadesGrillaHelpers.js'
import {
  pastelDeEstadoValidacion,
  estadoNivelRegistro,
} from './sicoeReporteItemsTablaHelpers.js'
import { sicoeMedicionCeldasDisplay } from './sicoeVarilla.js'
import { formatearCantidadTotal, formatearDimension } from './sicoeCantidadRedondeo.js'
import {
  SICOE_EJEC_MODOS_AGRUPACION,
  SICOE_EJEC_MODO_CAP_ITEM,
  SICOE_EJEC_MODO_TRAMO_CAP_ITEM,
  sicoeConstruirArbolEjecucion,
  sicoeEjecModoAgrupacion,
  sicoeEjecTieneDatos,
  sicoeFilasExcelEjecucion,
  sicoeTramoLabel,
} from './sicoeEjecucionConsolidadaHelpers.js'

const SHEET_CELL_BORDER = '#94a3b8'

function fmtCant(v) {
  if (v == null || v === '') return '—'
  const n = Number(v)
  if (!Number.isFinite(n)) return '—'
  return formatearCantidadTotal(n, { locale: true })
}

function fmtDim(v) {
  if (v == null || v === '' || v === '—') return '—'
  if (typeof v === 'string' && Number.isNaN(Number(v))) return v
  return formatearDimension(v) ?? '—'
}

function fmtPesos(v) {
  if (v == null || v === '') return '—'
  const n = Number(v)
  if (!Number.isFinite(n)) return '—'
  return `$ ${Math.round(n).toLocaleString('es-CO')}`
}

function fmtVu(v) {
  if (v == null || v === '') return '—'
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return '—'
  return `$ ${n.toLocaleString('es-CO', { maximumFractionDigits: 2 })}`
}

function IconBtn({ title, onClick, disabled, t, children }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      style={{
        background: 'transparent',
        color: t.text,
        border: `1px solid ${t.border}`,
        borderRadius: 8,
        width: 36,
        height: 36,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.45 : 1,
        padding: 0,
        lineHeight: 1,
      }}
    >
      {children}
    </button>
  )
}

/**
 * Vista consolidada tipo informe mensual de ejecución (Tramo → Capítulo → Ítem → registros).
 */
function inicialEstadoValidacion(estado) {
  const e = String(estado || '').trim()
  if (e === 'Aprobado') return 'A'
  if (e === 'Pendiente') return 'P'
  if (e === 'Rechazado') return 'R'
  if (e === 'No Objeto de Cobro') return 'NOC'
  return '—'
}

function textoObservacionRegistro(reg) {
  return String(reg?.observacion || reg?.observaciones || '').trim()
}

export default function SicoeEjecucionConsolidadaVista({
  t,
  contratoId,
  token,
  API_URL,
  nivelInfo,
  nivelesContrato,
  busquedaActiva = false,
  buildFiltrosParams,
  onAbrirRegistro,
  onValidarRapido,
  onValidarMasivo,
  puedeMasivaNivel = false,
  ejecutandoValidacion = false,
  ejecutandoMasivo = false,
  nivelMasivoLabel = '',
  nivelesMasivoOpciones = null,
  nivelMasivo = null,
  onNivelMasivoChange = null,
  refreshNonce = 0,
  filtrosVersion = 0,
  exportMeta = {},
}) {
  const { isMobile: vpMobile, isLandscapeMobile } = useClaraViewport()
  const vistaCompacta = vpMobile || isLandscapeMobile
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState(null)
  const [payload, setPayload] = useState(null)
  const [expandTramos, setExpandTramos] = useState(() => new Set())
  const [expandCaps, setExpandCaps] = useState(() => new Set())
  const [expandItems, setExpandItems] = useState(() => new Set())
  /** Nivel de agrupación tipo Excel. null = mezcla manual. */
  const [nivelAgrupacion, setNivelAgrupacion] = useState(3)
  /** Modo de agrupación (extensible vía SICOE_EJEC_MODOS_AGRUPACION). */
  const [modoAgrupacion, setModoAgrupacion] = useState(SICOE_EJEC_MODO_TRAMO_CAP_ITEM)
  const [confirmReg, setConfirmReg] = useState(null)
  const [exportando, setExportando] = useState(false)
  const [validandoId, setValidandoId] = useState(null)
  const [validandoMasivoLocal, setValidandoMasivoLocal] = useState(false)
  const [comentarioMasivo, setComentarioMasivo] = useState(null) // { estado, ids }
  const [comentarioTexto, setComentarioTexto] = useState('')
  const [limpiarSeleccionNonce, setLimpiarSeleccionNonce] = useState(0)
  const expandInitRef = useRef(false)
  const scrollRef = useRef(null)

  const nivelesActivos = Array.isArray(nivelesContrato?.niveles_activos)
    ? nivelesContrato.niveles_activos
    : [1, 2, 3]
  const nvUsuario = Number(nivelInfo?.nivelValidacion) || null
  const metaModo = useMemo(() => sicoeEjecModoAgrupacion(modoAgrupacion), [modoAgrupacion])
  const esModoCapItem = modoAgrupacion === SICOE_EJEC_MODO_CAP_ITEM

  const aplicarExpandDefault = useCallback((regs, modo = modoAgrupacion) => {
    const arbolTmp = sicoeConstruirArbolEjecucion(regs || [], { modoAgrupacion: modo })
    const meta = sicoeEjecModoAgrupacion(modo)
    if (modo === SICOE_EJEC_MODO_CAP_ITEM) {
      // Default: capítulos abiertos, ítems cerrados (nivel 2).
      setExpandTramos(new Set())
      setExpandCaps(new Set((arbolTmp.capitulos || []).map((c) => c.key)))
      setExpandItems(new Set())
    } else {
      setExpandTramos(new Set((arbolTmp.tramos || []).map((x) => x.key)))
      setExpandCaps(new Set(
        (arbolTmp.tramos || []).flatMap((tr) => (tr.capitulos || []).map((c) => c.key)),
      ))
      setExpandItems(new Set())
    }
    setNivelAgrupacion(meta.defaultNivel)
  }, [modoAgrupacion])

  const abortRef = useRef(null)
  const loadGenRef = useRef(0)
  const [ultimaCargaMs, setUltimaCargaMs] = useState(null)

  const avisoConsultaFallida = (razon) => {
    const detalle = String(razon || '').trim()
    if (!detalle) {
      return 'No se pudo completar la consulta de Ejecución consolidada. Intente de nuevo.'
    }
    return `No se pudo completar la consulta de Ejecución consolidada. ${detalle}`
  }

  const cargar = useCallback(async (opts = {}) => {
    const silencioso = !!opts?.silencioso
    if (!contratoId || !token || !busquedaActiva) {
      loadGenRef.current += 1
      setPayload(null)
      setError(null)
      expandInitRef.current = false
      setUltimaCargaMs(null)
      return
    }
    if (typeof buildFiltrosParams !== 'function') return
    if (abortRef.current) abortRef.current.abort()
    const ac = new AbortController()
    const myGen = ++loadGenRef.current
    abortRef.current = ac
    if (!silencioso) setCargando(true)
    setError(null)
    const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()
    try {
      const params = buildFiltrosParams()
      if (!params || ![...params.keys()].length) {
        if (myGen !== loadGenRef.current) return
        setPayload({ ok: true, total: 0, registros: [], ocultar_costo_directo: false })
        setUltimaCargaMs(0)
        return
      }
      const res = await fetch(`${API_URL}/sicoe-obra/${contratoId}/cantidades-por-item?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: ac.signal,
        cache: 'no-store',
      })
      const rawText = await res.text()
      if (myGen !== loadGenRef.current) return
      let data = {}
      try {
        data = rawText ? JSON.parse(rawText) : {}
      } catch {
        throw new Error(
          res.ok
            ? 'La respuesta del servidor está incompleta o no es válida.'
            : `Error ${res.status}`,
        )
      }
      if (!res.ok) {
        const d = data?.detail
        const msg = typeof d === 'string'
          ? d
          : Array.isArray(d)
            ? d.map((x) => x?.msg || x).filter(Boolean).join('; ')
            : (d && typeof d === 'object' && d.msg)
              ? String(d.msg)
              : `Error ${res.status}`
        throw new Error(msg || `Error ${res.status}`)
      }
      if (data && data.ok === false) {
        throw new Error(data.detail || data.error || 'La consulta no se completó.')
      }
      setPayload(data)
      setError(null)
      const ms = Math.round(((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - t0)
      setUltimaCargaMs(ms)
      if (typeof window !== 'undefined') {
        console.info(`[SicoeObra] Ejecución consolidada cargada en ${ms} ms`)
      }
      if (!expandInitRef.current) {
        aplicarExpandDefault(data?.registros || [])
        expandInitRef.current = true
      }
    } catch (e) {
      if (myGen !== loadGenRef.current) return
      if (e?.name === 'AbortError') {
        // Abort por una carga más nueva: no avisar. Abort “huérfano”: sí avisar.
        if (abortRef.current && abortRef.current !== ac) return
        setPayload(null)
        setError(avisoConsultaFallida('La petición se interrumpió antes de terminar.'))
        setUltimaCargaMs(null)
        return
      }
      setPayload(null)
      setError(avisoConsultaFallida(e?.message || String(e)))
      setUltimaCargaMs(null)
    } finally {
      if (abortRef.current === ac) abortRef.current = null
      if (myGen === loadGenRef.current) setCargando(false)
    }
  }, [API_URL, contratoId, token, busquedaActiva, buildFiltrosParams, aplicarExpandDefault])

  useEffect(() => {
    // Cambio de filtros → reiniciar expansión por defecto.
    expandInitRef.current = false
  }, [filtrosVersion])

  useEffect(() => {
    void cargar()
    return () => {
      loadGenRef.current += 1
      if (abortRef.current) abortRef.current.abort()
    }
  }, [cargar, refreshNonce, filtrosVersion])

  const arbol = useMemo(
    () =>
      sicoeConstruirArbolEjecucion(payload?.registros || [], {
        nivelesActivos,
        payloadVu: payload?.vlr_unitario_listado,
        modoAgrupacion,
      }),
    [payload, nivelesActivos, modoAgrupacion],
  )
  const tieneDatos = sicoeEjecTieneDatos(arbol)

  const verEco = !!nivelInfo?.verValoresEconomicos && !payload?.ocultar_costo_directo
  const sheetGrid = t.sheetGridBorder || SHEET_CELL_BORDER

  const th = {
    padding: vistaCompacta ? '4px 5px' : '6px 7px',
    fontSize: 'var(--cc-caption)',
    fontWeight: 800,
    color: t.textMuted,
    textTransform: 'uppercase',
    letterSpacing: '0.03em',
    whiteSpace: 'nowrap',
    border: `1px solid ${sheetGrid}`,
    background: t.headerBg || t.bg,
    position: 'sticky',
    top: 0,
    zIndex: 2,
  }
  const td = {
    padding: vistaCompacta ? '4px 5px' : '5px 7px',
    fontSize: 'var(--cc-sm)',
    color: t.text,
    border: `1px solid ${sheetGrid}`,
    verticalAlign: 'middle',
    lineHeight: 1.25,
  }

  const toggleSet = (setter, key) => {
    setNivelAgrupacion(null)
    setter((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const keysArbol = useMemo(() => {
    if (esModoCapItem) {
      const caps = (arbol.capitulos || []).map((c) => c.key)
      const items = (arbol.capitulos || []).flatMap((c) => (c.items || []).map((it) => it.key))
      return { tramos: [], caps, items }
    }
    const tramos = (arbol.tramos || []).map((x) => x.key)
    const caps = (arbol.tramos || []).flatMap((tr) => (tr.capitulos || []).map((c) => c.key))
    const items = (arbol.tramos || []).flatMap((tr) =>
      (tr.capitulos || []).flatMap((c) => (c.items || []).map((it) => it.key)),
    )
    return { tramos, caps, items }
  }, [arbol, esModoCapItem])

  const aplicarNivelAgrupacion = useCallback((nivel) => {
    const n = Number(nivel)
    const maxN = metaModo.niveles.length
    if (!(n >= 1 && n <= maxN)) return
    if (esModoCapItem) {
      // 1=caps cerrados · 2=caps abiertos · 3=caps+ítems(+registros)
      if (n === 1) {
        setExpandTramos(new Set())
        setExpandCaps(new Set())
        setExpandItems(new Set())
      } else if (n === 2) {
        setExpandTramos(new Set())
        setExpandCaps(new Set(keysArbol.caps))
        setExpandItems(new Set())
      } else if (n === 3) {
        setExpandTramos(new Set())
        setExpandCaps(new Set(keysArbol.caps))
        setExpandItems(new Set(keysArbol.items))
      }
    } else if (n === 1) {
      setExpandTramos(new Set())
      setExpandCaps(new Set())
      setExpandItems(new Set())
    } else if (n === 2) {
      setExpandTramos(new Set(keysArbol.tramos))
      setExpandCaps(new Set())
      setExpandItems(new Set())
    } else if (n === 3) {
      setExpandTramos(new Set(keysArbol.tramos))
      setExpandCaps(new Set(keysArbol.caps))
      setExpandItems(new Set())
    } else if (n === 4) {
      setExpandTramos(new Set(keysArbol.tramos))
      setExpandCaps(new Set(keysArbol.caps))
      setExpandItems(new Set(keysArbol.items))
    } else {
      return
    }
    setNivelAgrupacion(n)
  }, [keysArbol, esModoCapItem, metaModo.niveles.length])

  const expandirTodo = () => {
    aplicarNivelAgrupacion(metaModo.niveles.length)
  }
  const contraerTodo = () => {
    aplicarNivelAgrupacion(1)
  }
  const restablecerVista = () => {
    setModoAgrupacion(SICOE_EJEC_MODO_TRAMO_CAP_ITEM)
    aplicarExpandDefault(payload?.registros || [], SICOE_EJEC_MODO_TRAMO_CAP_ITEM)
  }

  const cambiarModoAgrupacion = (nuevoModo) => {
    const id = sicoeEjecModoAgrupacion(nuevoModo).id
    setModoAgrupacion(id)
    aplicarExpandDefault(payload?.registros || [], id)
  }

  const colSpanMain = 6 + (verEco ? 2 : 0)

  const NIVELES_AGRUPACION = metaModo.niveles

  const descargarExcel = async () => {
    if (!tieneDatos) return
    setExportando(true)
    try {
      const { headers, rows } = sicoeFilasExcelEjecucion(arbol, {
        verEco,
        incluirRegistros: true,
      })
      await downloadSicoeRegistrosExcel({
        meta: exportMeta || {},
        headers,
        bodyRows: rows,
        filename: `sicoe_ejecucion_consolidada_${contratoId || ''}.xlsx`,
      })
    } catch (e) {
      window.alert(e?.message || String(e))
    } finally {
      setExportando(false)
    }
  }

  const patchRegistroLocal = useCallback((regId, patch) => {
    setPayload((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        registros: (prev.registros || []).map((r) =>
          String(r.id) === String(regId) ? { ...r, ...patch } : r,
        ),
      }
    })
  }, [])

  const validarDesdeSubtabla = async (reg, estado) => {
    if (!reg?.id || !onValidarRapido) return
    setValidandoId(reg.id)
    try {
      const ok = await onValidarRapido(reg, estado, { sinRefreshVista: true })
      if (ok && nvUsuario >= 1 && nvUsuario <= 6) {
        patchRegistroLocal(reg.id, { [`nivel${nvUsuario}_estado`]: estado })
      }
    } finally {
      setValidandoId(null)
    }
  }

  const informarResultadoMasivo = (result, ids) => {
    if (!result) return
    const parts = []
    const nOk = Number(result.actualizados) || 0
    parts.push(`${nOk} actualizado(s)`)
    if (result.omitidos_precondicion) {
      parts.push(`${result.omitidos_precondicion} omitido(s) (nivel previo / reglas)`)
    }
    if (result.omitidos_topografia) {
      parts.push(`${result.omitidos_topografia} sin topografía (N2)`)
    }
    if (result.omitidos_item_no_aprobado) {
      parts.push(`${result.omitidos_item_no_aprobado} ítem no aprobado (último nivel)`)
    }
    if (result.excluidos_objeto_pago_sub) {
      parts.push(`${result.excluidos_objeto_pago_sub} objeto pago sub`)
    }
    if (result.truncado_mas_de_500 || result.alerta_tope) {
      parts.push(result.alerta_tope || 'tope 500 por clic')
    }
    const detalleItem = Array.isArray(result.omitidos_item_detalle)
      ? result.omitidos_item_detalle
      : []
    if (detalleItem.length) {
      const lineas = detalleItem.slice(0, 8).map((d) => {
        const rid = d?.registro_id ?? d?.id ?? '?'
        const item = d?.item_numero ? ` ítem ${d.item_numero}` : ''
        const por = d?.estado_precio || d?.motivo || d?.razon || 'ítem no aprobado'
        return `Reg. ${rid}${item}: ${por}`
      })
      parts.push(`Detalle:\n${lineas.join('\n')}${detalleItem.length > 8 ? '\n…' : ''}`)
    }
    const omitTotal =
      (Number(result.omitidos_precondicion) || 0) +
      (Number(result.omitidos_topografia) || 0) +
      (Number(result.omitidos_item_no_aprobado) || 0) +
      (Number(result.excluidos_objeto_pago_sub) || 0)
    if (omitTotal > 0 || result.alerta_item_no_aprobado || result.alerta_topografia || result.alerta_tope) {
      window.alert(`Validación masiva: ${parts.join('. ')}`)
    }
    void ids
  }

  const aplicarPatchMasivoLocal = (ids, estado, nivelUsado, omitidosDetalle) => {
    const omitSet = new Set(
      (omitidosDetalle || [])
        .map((d) => {
          const v = d?.registro_id ?? d?.id
          return v != null ? String(v) : null
        })
        .filter(Boolean),
    )
    const nv = Number(nivelUsado)
    if (!(nv >= 1 && nv <= 6)) return
    const campo = `nivel${nv}_estado`
    ;(ids || []).forEach((id) => {
      if (omitSet.has(String(id))) return
      patchRegistroLocal(id, { [campo]: estado })
    })
  }

  const ejecutarValidacionMasiva = async (ids, estado, comentarioData = null) => {
    if (!onValidarMasivo || !Array.isArray(ids) || ids.length === 0) return
    setValidandoMasivoLocal(true)
    try {
      const result = await onValidarMasivo(estado, ids, comentarioData)
      if (!result || result.ok === false) {
        if (result?.error) window.alert(`Validación masiva: ${result.error}`)
        return
      }
      informarResultadoMasivo(result, ids)
      const omitTotal =
        (Number(result.omitidos_precondicion) || 0) +
        (Number(result.omitidos_topografia) || 0) +
        (Number(result.omitidos_item_no_aprobado) || 0) +
        (Number(result.excluidos_objeto_pago_sub) || 0)
      if ((Number(result.actualizados) || 0) > 0 && omitTotal === 0) {
        aplicarPatchMasivoLocal(ids, estado, result.nivel, [])
      } else if ((Number(result.actualizados) || 0) > 0 || omitTotal > 0) {
        // Recarga silenciosa: mantiene lo desplegado y alinea chips/subtotales con el servidor.
        void cargar({ silencioso: true })
      }
      if ((Number(result.actualizados) || 0) > 0) {
        setLimpiarSeleccionNonce((n) => n + 1)
      }
    } finally {
      setValidandoMasivoLocal(false)
    }
  }

  const pedirValidacionMasiva = (ids, estado) => {
    const clean = (ids || []).map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0)
    if (!clean.length) return
    if (estado === 'Aprobado') {
      void ejecutarValidacionMasiva(clean, estado, null)
      return
    }
    setComentarioTexto('')
    setComentarioMasivo({ estado, ids: clean })
  }

  const confirmarComentarioMasivo = () => {
    if (!comentarioMasivo) return
    const msg = String(comentarioTexto || '').trim()
    if (!msg) {
      window.alert('Escriba un comentario para Pendiente o Rechazado.')
      return
    }
    const { estado, ids } = comentarioMasivo
    setComentarioMasivo(null)
    void ejecutarValidacionMasiva(ids, estado, { mensaje: msg })
  }

  const puedeValidarFila = (reg) =>
    !!nivelInfo?.puedeValidar &&
    nvUsuario >= 1 &&
    nvUsuario <= 6 &&
    !reg?.bloqueado &&
    !!String(reg?.item_numero || '').trim()

  const masivoBusy = ejecutandoMasivo || validandoMasivoLocal || ejecutandoValidacion || validandoId != null

  const chipValidacionUi = (chip) => {
    const pastel = pastelDeEstadoValidacion(chip.estado)
    return (
      <span
        key={`${chip.estado}-${chip.nivel}-${chip.label}`}
        title={`${chip.count} registro(s): ${chip.estado}${chip.nivel != null ? ` en N${chip.nivel}` : ''}`}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 3,
          padding: '1px 6px',
          borderRadius: 10,
          fontSize: 'var(--cc-caption)',
          fontWeight: 800,
          background: pastel.bg,
          color: pastel.color || t.text,
          border: `1px solid ${pastel.border || 'transparent'}`,
          whiteSpace: 'nowrap',
        }}
      >
        {chip.count}·{chip.label}
        {chip.estado !== 'Aprobado' && chip.estado !== 'No Revisado' ? ` ${chip.estado.slice(0, 4)}` : ''}
      </span>
    )
  }

  const rowOpenStyle = (open) => ({
    cursor: 'pointer',
    background: open
      ? `color-mix(in srgb, ${t.primary || '#0077B6'} 12%, ${t.bgCard || '#fff'})`
      : undefined,
    boxShadow: open ? `inset 3px 0 0 ${t.primary || '#0077B6'}` : undefined,
  })

  if (!busquedaActiva) {
    return (
      <div style={{ background: t.bgCard, border: `1px solid ${t.border}`, borderRadius: 12, padding: 20 }}>
        <div style={{ fontWeight: 800, color: t.text, marginBottom: 6 }}>Ejecución consolidada</div>
        <div style={{ color: t.textMuted, fontSize: 'var(--cc-sm)' }}>
          Defina criterios en <strong style={{ color: t.text }}>Filtros</strong> y ejecute la búsqueda
          para ver la consolidación por tramo, capítulo e ítem.
        </div>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} ref={scrollRef}>
      <div
        style={{
          background: t.bgCard,
          border: `1px solid ${t.border}`,
          borderRadius: 12,
          padding: '12px 14px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 'var(--cc-md)', fontWeight: 800, color: t.text }}>
            Ejecución consolidada
          </div>
          <div style={{ marginTop: 4, fontSize: 'var(--cc-sm)', color: t.textMuted }}>
            Clic en la fila para desplegar · {metaModo.label} · capítulo efectivo del ítem.
            {arbol.totalItems > 0 && (
              <> · {arbol.totalItems} ítem(s) · {arbol.totalRegistros} registro(s)</>
            )}
            {(arbol.itemsSinPrecio || []).length > 0 && (
              <span style={{ color: '#b45309', fontWeight: 700 }}>
                {' '}· {(arbol.itemsSinPrecio || []).length} ítem(s) sin precio en Listado
              </span>
            )}
          </div>
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 'var(--cc-caption)',
              color: t.textMuted,
              fontWeight: 700,
            }}
          >
            Agrupar por
            <select
              value={modoAgrupacion}
              onChange={(e) => cambiarModoAgrupacion(e.target.value)}
              disabled={!tieneDatos && !payload}
              aria-label="Agrupar por"
              title="Agrupación de la vista consolidada"
              style={{
                background: t.inputBg || t.bg || t.bgCard,
                color: t.text,
                border: `1px solid ${t.border}`,
                borderRadius: 8,
                padding: vistaCompacta ? '8px 10px' : '6px 8px',
                fontSize: 'var(--cc-sm)',
                fontWeight: 700,
                minHeight: 36,
                maxWidth: vistaCompacta ? 180 : 220,
              }}
            >
              {SICOE_EJEC_MODOS_AGRUPACION.map((m) => (
                <option key={m.id} value={m.id}>{m.label}</option>
              ))}
            </select>
          </label>
          <div
            role="group"
            aria-label="Niveles de agrupación"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              border: `1px solid ${t.border}`,
              borderRadius: 8,
              overflow: 'hidden',
              background: t.bg || t.bgCard,
            }}
          >
            {NIVELES_AGRUPACION.map(({ n, title }, idx) => {
              const activo = nivelAgrupacion === n
              const last = idx === NIVELES_AGRUPACION.length - 1
              return (
                <button
                  key={n}
                  type="button"
                  title={title}
                  aria-label={title}
                  aria-pressed={activo}
                  disabled={!tieneDatos}
                  onClick={() => aplicarNivelAgrupacion(n)}
                  style={{
                    width: vistaCompacta ? 36 : 32,
                    height: vistaCompacta ? 36 : 32,
                    margin: 0,
                    padding: 0,
                    border: 'none',
                    borderRight: last ? 'none' : `1px solid ${t.border}`,
                    background: activo ? (t.primary || '#0077B6') : 'transparent',
                    color: activo ? '#fff' : t.text,
                    fontWeight: 800,
                    fontSize: 'var(--cc-sm)',
                    cursor: !tieneDatos ? 'not-allowed' : 'pointer',
                    opacity: !tieneDatos ? 0.45 : 1,
                    lineHeight: 1,
                  }}
                >
                  {n}
                </button>
              )
            })}
          </div>
          <IconBtn t={t} title="Desplegar todos los niveles" onClick={expandirTodo} disabled={!tieneDatos}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
              <path d="M2 4h12M2 8h12M2 12h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              <path d="M12 6.5L14 8l-2 1.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </IconBtn>
          <IconBtn t={t} title="Contraer todos los niveles" onClick={contraerTodo} disabled={!tieneDatos}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
              <path d="M2 4h12M2 8h8M2 12h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              <path d="M14 6.5L12 8l2 1.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </IconBtn>
          <IconBtn
            t={t}
            title="Restablecer vista (agrupación y niveles por defecto)"
            onClick={restablecerVista}
            disabled={!tieneDatos}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
              <path
                d="M3.5 8a4.5 4.5 0 1 0 1.2-3.1"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
              <path d="M3 3.5v3h3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </IconBtn>
          <button
            type="button"
            disabled={exportando || !tieneDatos}
            onClick={() => void descargarExcel()}
            title="Descargar Excel de la vista consolidada (filtros activos)"
            style={{
              background: t.primary,
              color: '#fff',
              border: 'none',
              borderRadius: 8,
              padding: vistaCompacta ? '8px 12px' : '7px 12px',
              fontWeight: 800,
              fontSize: 'var(--cc-sm)',
              cursor: exportando || !tieneDatos ? 'not-allowed' : 'pointer',
              opacity: exportando || !tieneDatos ? 0.55 : 1,
              minHeight: 36,
            }}
          >
            {exportando ? '…' : '⬇ Excel'}
          </button>
        </div>
      </div>

      {cargando && (
        <div style={{ padding: '10px 14px', color: t.textMuted, fontSize: 'var(--cc-sm)' }} aria-live="polite">
          Cargando consolidada…
        </div>
      )}
      {!cargando && ultimaCargaMs != null && (
        <div style={{ padding: '0 4px 4px', color: t.textMuted, fontSize: 'var(--cc-sm)' }} aria-hidden>
          {ultimaCargaMs} ms
        </div>
      )}
      {error && (
        <div
          role="alert"
          style={{
            padding: 14,
            color: t.text || '#1f2937',
            background: `color-mix(in srgb, ${t.primary || '#0077B6'} 8%, ${t.bgCard || '#fff'})`,
            border: `1px solid ${t.border || '#e5e7eb'}`,
            borderLeft: `4px solid ${t.primary || '#0077B6'}`,
            borderRadius: 8,
            fontSize: 'var(--cc-sm)',
            lineHeight: 1.45,
          }}
        >
          {error}
        </div>
      )}

      {!cargando && !error && !tieneDatos && (
        <div style={{ background: t.bgCard, border: `1px solid ${t.border}`, borderRadius: 12, padding: 20, color: t.textMuted }}>
          No hay registros para los filtros activos.
        </div>
      )}

      {!cargando && tieneDatos && (
        <div
          style={{
            background: t.bgCard,
            border: `1px solid ${t.border}`,
            borderRadius: 12,
            overflow: 'auto',
            maxHeight: vistaCompacta ? '70vh' : '75vh',
          }}
        >
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              minWidth: vistaCompacta ? 680 : 820,
              tableLayout: 'fixed',
            }}
          >
            <thead>
              <tr>
                <th style={{ ...th, width: vistaCompacta ? '14%' : '13%', textAlign: 'left' }}>Tramo</th>
                <th style={{ ...th, width: vistaCompacta ? '12%' : '12%', textAlign: 'left' }}>Capítulo</th>
                <th style={{ ...th, width: '7%', textAlign: 'left' }}>Ítem</th>
                <th style={{ ...th, width: vistaCompacta ? '18%' : '16%', textAlign: 'left' }}>Descripción</th>
                <th style={{ ...th, width: '6%', textAlign: 'center' }}>Und</th>
                {verEco && (
                  <th style={{ ...th, width: '12%', textAlign: 'right' }}>Vlr unitario</th>
                )}
                <th style={{ ...th, width: '11%', textAlign: 'right' }}>Cantidad</th>
                {verEco && (
                  <th style={{ ...th, width: '13%', textAlign: 'right' }}>Costo Directo</th>
                )}
              </tr>
            </thead>
            <tbody>
              {esModoCapItem
                ? (arbol.capitulos || []).map((cap) => {
                  const capOpen = expandCaps.has(cap.key)
                  return (
                    <FragmentCapitulo
                      key={cap.key}
                      tr={null}
                      cap={cap}
                      capOpen={capOpen}
                      expandItems={expandItems}
                      toggleCap={() => toggleSet(setExpandCaps, cap.key)}
                      toggleItem={(k) => toggleSet(setExpandItems, k)}
                      verEco={verEco}
                      td={td}
                      th={th}
                      sheetGrid={sheetGrid}
                      t={t}
                      colSpanMain={colSpanMain}
                      chipValidacionUi={chipValidacionUi}
                      nivelesActivos={nivelesActivos}
                      rowOpenStyle={rowOpenStyle}
                      puedeValidarFila={puedeValidarFila}
                      nvUsuario={nvUsuario}
                      validandoId={validandoId}
                      ejecutandoValidacion={ejecutandoValidacion || validandoId != null}
                      onValidar={validarDesdeSubtabla}
                      onClickRegistro={(reg) => setConfirmReg(reg)}
                      vistaCompacta={vistaCompacta}
                      mostrarTramoEnSubtabla
                      puedeMasivaNivel={puedeMasivaNivel}
                      ejecutandoMasivo={masivoBusy}
                      onValidarMasivo={pedirValidacionMasiva}
                      nivelMasivoLabel={nivelMasivoLabel}
                      nivelesMasivoOpciones={nivelesMasivoOpciones}
                      nivelMasivo={nivelMasivo}
                      onNivelMasivoChange={onNivelMasivoChange}
                      limpiarSeleccionNonce={limpiarSeleccionNonce}
                    />
                  )
                })
                : arbol.tramos.map((tr) => {
                const trOpen = expandTramos.has(tr.key)
                return (
                  <FragmentTramo
                    key={tr.key}
                    tr={tr}
                    trOpen={trOpen}
                    expandCaps={expandCaps}
                    expandItems={expandItems}
                    toggleTramo={() => toggleSet(setExpandTramos, tr.key)}
                    toggleCap={(k) => toggleSet(setExpandCaps, k)}
                    toggleItem={(k) => toggleSet(setExpandItems, k)}
                    verEco={verEco}
                    td={td}
                    th={th}
                    sheetGrid={sheetGrid}
                    t={t}
                    colSpanMain={colSpanMain}
                    chipValidacionUi={chipValidacionUi}
                    nivelesActivos={nivelesActivos}
                    rowOpenStyle={rowOpenStyle}
                    puedeValidarFila={puedeValidarFila}
                    nvUsuario={nvUsuario}
                    validandoId={validandoId}
                    ejecutandoValidacion={ejecutandoValidacion || validandoId != null}
                    onValidar={validarDesdeSubtabla}
                    onClickRegistro={(reg) => setConfirmReg(reg)}
                    vistaCompacta={vistaCompacta}
                    puedeMasivaNivel={puedeMasivaNivel}
                    ejecutandoMasivo={masivoBusy}
                    onValidarMasivo={pedirValidacionMasiva}
                    nivelMasivoLabel={nivelMasivoLabel}
                    nivelesMasivoOpciones={nivelesMasivoOpciones}
                    nivelMasivo={nivelMasivo}
                    onNivelMasivoChange={onNivelMasivoChange}
                    limpiarSeleccionNonce={limpiarSeleccionNonce}
                  />
                )
              })}
              <tr>
                <td
                  colSpan={colSpanMain - (verEco ? 2 : 1)}
                  style={{
                    ...td,
                    fontWeight: 900,
                    background: t.headerBg || t.bg,
                    textAlign: 'right',
                  }}
                >
                  TOTAL GENERAL
                </td>
                <td style={{ ...td, fontWeight: 900, textAlign: 'right', background: t.headerBg || t.bg }}>
                  {fmtCant(arbol.totalCantidad)}
                </td>
                {verEco && (
                  <td style={{ ...td, fontWeight: 900, textAlign: 'right', background: t.headerBg || t.bg, color: '#0F6E56' }}>
                    {fmtPesos(arbol.totalCosto)}
                  </td>
                )}
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {confirmReg && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 10800,
            background: t.overlay || 'rgba(15, 23, 42, 0.48)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={() => setConfirmReg(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="sicoe-ejec-abrir-title"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: 420,
              background: t.bgCard || t.bg || '#fff',
              border: `1px solid ${t.border || SHEET_CELL_BORDER}`,
              borderRadius: 14,
              boxShadow: '0 24px 64px rgba(0,0,0,0.28)',
              overflow: 'hidden',
              color: t.text,
            }}
          >
            <CcModalBrandHeader theme={t} />
            <div style={{ padding: '16px 20px 8px' }}>
              <div id="sicoe-ejec-abrir-title" style={{ fontSize: 'var(--cc-title)', fontWeight: 700, marginBottom: 8 }}>
                Abrir
              </div>
              <p style={{ margin: 0, fontSize: 'var(--cc-sm)', color: t.textMuted, lineHeight: 1.45 }}>
                Reporte #{confirmReg.numero_reporte ?? '—'} · Registro #{confirmReg.numero_registro ?? confirmReg.id}
                {' · '}
                Ítem {confirmReg.item_numero || '—'}
              </p>
            </div>
            <div
              style={{
                padding: '12px 20px 16px',
                display: 'flex',
                justifyContent: vistaCompacta ? 'stretch' : 'flex-end',
                gap: 8,
                flexWrap: 'wrap',
                flexDirection: vistaCompacta ? 'column-reverse' : 'row',
              }}
            >
              <button
                type="button"
                onClick={() => setConfirmReg(null)}
                style={{
                  background: 'transparent',
                  border: `1px solid ${t.border}`,
                  borderRadius: 8,
                  padding: vistaCompacta ? '12px 14px' : '8px 14px',
                  minHeight: vistaCompacta ? 44 : undefined,
                  cursor: 'pointer',
                  color: t.textMuted,
                  fontWeight: 600,
                  fontSize: 'var(--cc-sm)',
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                title="Abre solo este registro (datos, fotos, gráfico, planilla y adjuntos)"
                onClick={() => {
                  const reg = confirmReg
                  setConfirmReg(null)
                  onAbrirRegistro?.(reg, { soloRegistro: true })
                }}
                style={{
                  background: 'transparent',
                  border: `1px solid ${t.primary}`,
                  borderRadius: 8,
                  padding: vistaCompacta ? '12px 14px' : '8px 14px',
                  minHeight: vistaCompacta ? 44 : undefined,
                  cursor: 'pointer',
                  color: t.primary,
                  fontWeight: 800,
                  fontSize: 'var(--cc-sm)',
                }}
              >
                Registro
              </button>
              <button
                type="button"
                title="Abre el reporte completo con todos sus registros"
                onClick={() => {
                  const reg = confirmReg
                  setConfirmReg(null)
                  onAbrirRegistro?.(reg, { soloRegistro: false })
                }}
                style={{
                  background: t.primary,
                  border: 'none',
                  borderRadius: 8,
                  padding: vistaCompacta ? '12px 14px' : '8px 14px',
                  minHeight: vistaCompacta ? 44 : undefined,
                  cursor: 'pointer',
                  color: '#fff',
                  fontWeight: 800,
                  fontSize: 'var(--cc-sm)',
                }}
              >
                Reporte
              </button>
            </div>
          </div>
        </div>
      )}

      {comentarioMasivo && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 10820,
            background: t.overlay || 'rgba(15, 23, 42, 0.48)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={() => setComentarioMasivo(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="sicoe-ejec-masivo-com-title"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: 440,
              background: t.bgCard || t.bg || '#fff',
              border: `1px solid ${t.border || SHEET_CELL_BORDER}`,
              borderRadius: 14,
              boxShadow: '0 24px 64px rgba(0,0,0,0.28)',
              overflow: 'hidden',
              color: t.text,
            }}
          >
            <CcModalBrandHeader theme={t} />
            <div style={{ padding: '16px 20px 8px' }}>
              <div id="sicoe-ejec-masivo-com-title" style={{ fontSize: 'var(--cc-title)', fontWeight: 700, marginBottom: 8 }}>
                Comentario · {comentarioMasivo.estado}
              </div>
              <p style={{ margin: '0 0 10px', fontSize: 'var(--cc-sm)', color: t.textMuted, lineHeight: 1.45 }}>
                {comentarioMasivo.ids.length} registro(s) seleccionado(s)
                {nivelMasivoLabel ? ` · ${nivelMasivoLabel}` : ''}
              </p>
              <textarea
                value={comentarioTexto}
                onChange={(e) => setComentarioTexto(e.target.value)}
                rows={4}
                placeholder="Motivo de la validación…"
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  borderRadius: 8,
                  border: `1px solid ${t.border}`,
                  padding: 10,
                  fontSize: 'var(--cc-body)',
                  color: t.text,
                  background: t.bg || t.bgCard,
                  resize: 'vertical',
                }}
              />
            </div>
            <div
              style={{
                padding: '12px 20px 16px',
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <button
                type="button"
                onClick={() => setComentarioMasivo(null)}
                style={{
                  background: 'transparent',
                  border: `1px solid ${t.border}`,
                  borderRadius: 8,
                  padding: '8px 14px',
                  cursor: 'pointer',
                  color: t.textMuted,
                  fontWeight: 700,
                  fontSize: 'var(--cc-sm)',
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmarComentarioMasivo}
                style={{
                  background: comentarioMasivo.estado === 'Rechazado' ? '#dc2626' : '#d97706',
                  color: '#fff',
                  border: 'none',
                  borderRadius: 8,
                  padding: '8px 14px',
                  cursor: 'pointer',
                  fontWeight: 800,
                  fontSize: 'var(--cc-sm)',
                }}
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function FragmentTramo({
  tr,
  trOpen,
  expandCaps,
  expandItems,
  toggleTramo,
  toggleCap,
  toggleItem,
  verEco,
  td,
  th,
  sheetGrid,
  t,
  colSpanMain,
  chipValidacionUi,
  nivelesActivos,
  rowOpenStyle,
  puedeValidarFila,
  nvUsuario,
  validandoId,
  ejecutandoValidacion,
  onValidar,
  onClickRegistro,
  vistaCompacta,
  puedeMasivaNivel = false,
  ejecutandoMasivo = false,
  onValidarMasivo = null,
  nivelMasivoLabel = '',
  nivelesMasivoOpciones = null,
  nivelMasivo = null,
  onNivelMasivoChange = null,
  limpiarSeleccionNonce = 0,
}) {
  return (
    <>
      <tr
        onClick={toggleTramo}
        style={rowOpenStyle(trOpen)}
        title={trOpen ? 'Contraer tramo' : 'Desplegar tramo'}
        aria-expanded={trOpen}
      >
        <td style={{ ...td, fontWeight: 900 }} colSpan={4}>
          {tr.tramo}
          <span style={{ marginLeft: 8, fontSize: 'var(--cc-caption)', fontWeight: 600, color: t.textMuted }}>
            {trOpen ? 'desplegado' : 'clic para desplegar'}
          </span>
        </td>
        <td style={{ ...td, textAlign: 'center', color: t.textMuted }}>—</td>
        {verEco && <td style={{ ...td, textAlign: 'right', color: t.textMuted }}>—</td>}
        <td style={{ ...td, textAlign: 'right', fontWeight: 800 }}>{fmtCant(tr.cantidad)}</td>
        {verEco && (
          <td style={{ ...td, textAlign: 'right', fontWeight: 800 }}>{fmtPesos(tr.costo)}</td>
        )}
      </tr>
      {trOpen &&
        tr.capitulos.map((cap) => {
          const capOpen = expandCaps.has(cap.key)
          return (
            <FragmentCapitulo
              key={cap.key}
              tr={tr}
              cap={cap}
              capOpen={capOpen}
              expandItems={expandItems}
              toggleCap={() => toggleCap(cap.key)}
              toggleItem={toggleItem}
              verEco={verEco}
              td={td}
              th={th}
              sheetGrid={sheetGrid}
              t={t}
              colSpanMain={colSpanMain}
              chipValidacionUi={chipValidacionUi}
              nivelesActivos={nivelesActivos}
              rowOpenStyle={rowOpenStyle}
              puedeValidarFila={puedeValidarFila}
              nvUsuario={nvUsuario}
              validandoId={validandoId}
              ejecutandoValidacion={ejecutandoValidacion}
              onValidar={onValidar}
              onClickRegistro={onClickRegistro}
              vistaCompacta={vistaCompacta}
              mostrarTramoEnSubtabla={false}
              puedeMasivaNivel={puedeMasivaNivel}
              ejecutandoMasivo={ejecutandoMasivo}
              onValidarMasivo={onValidarMasivo}
              nivelMasivoLabel={nivelMasivoLabel}
              nivelesMasivoOpciones={nivelesMasivoOpciones}
              nivelMasivo={nivelMasivo}
              onNivelMasivoChange={onNivelMasivoChange}
              limpiarSeleccionNonce={limpiarSeleccionNonce}
            />
          )
        })}
    </>
  )
}

function FragmentCapitulo({
  tr,
  cap,
  capOpen,
  expandItems,
  toggleCap,
  toggleItem,
  verEco,
  td,
  th,
  sheetGrid,
  t,
  colSpanMain,
  chipValidacionUi,
  nivelesActivos,
  rowOpenStyle,
  puedeValidarFila,
  nvUsuario,
  validandoId,
  ejecutandoValidacion,
  onValidar,
  onClickRegistro,
  vistaCompacta,
  mostrarTramoEnSubtabla = false,
  puedeMasivaNivel = false,
  ejecutandoMasivo = false,
  onValidarMasivo = null,
  nivelMasivoLabel = '',
  nivelesMasivoOpciones = null,
  nivelMasivo = null,
  onNivelMasivoChange = null,
  limpiarSeleccionNonce = 0,
}) {
  const sinTramoPadre = !tr
  return (
    <>
      <tr
        onClick={toggleCap}
        style={rowOpenStyle(capOpen)}
        title={capOpen ? 'Contraer capítulo' : 'Desplegar capítulo'}
        aria-expanded={capOpen}
      >
        {sinTramoPadre ? (
          <td style={{ ...td, fontWeight: 900 }} colSpan={4}>
            {cap.capitulo}
            <span style={{ marginLeft: 8, fontSize: 'var(--cc-caption)', fontWeight: 600, color: t.textMuted }}>
              {capOpen ? 'desplegado' : 'clic para desplegar'}
            </span>
          </td>
        ) : (
          <>
            <td style={{ ...td, color: t.textMuted, fontSize: 'var(--cc-sm)' }}>{tr.tramo}</td>
            <td style={{ ...td, fontWeight: 800 }} colSpan={3}>
              {cap.capitulo}
              <span style={{ marginLeft: 8, fontSize: 'var(--cc-caption)', fontWeight: 600, color: t.textMuted }}>
                {capOpen ? 'desplegado' : 'clic para desplegar'}
              </span>
            </td>
          </>
        )}
        <td style={{ ...td, textAlign: 'center', color: t.textMuted }}>—</td>
        {verEco && <td style={{ ...td, textAlign: 'right', color: t.textMuted }}>—</td>}
        <td style={{ ...td, textAlign: 'right', fontWeight: sinTramoPadre ? 800 : 700 }}>{fmtCant(cap.cantidad)}</td>
        {verEco && (
          <td style={{ ...td, textAlign: 'right', fontWeight: sinTramoPadre ? 800 : 700 }}>{fmtPesos(cap.costo)}</td>
        )}
      </tr>
      {capOpen &&
        cap.items.map((it) => {
          const itOpen = expandItems.has(it.key)
          return (
            <FragmentItem
              key={it.key}
              tr={tr}
              cap={cap}
              it={it}
              itOpen={itOpen}
              toggleItem={() => toggleItem(it.key)}
              verEco={verEco}
              td={td}
              th={th}
              sheetGrid={sheetGrid}
              t={t}
              colSpanMain={colSpanMain}
              chipValidacionUi={chipValidacionUi}
              nivelesActivos={nivelesActivos}
              rowOpenStyle={rowOpenStyle}
              puedeValidarFila={puedeValidarFila}
              nvUsuario={nvUsuario}
              validandoId={validandoId}
              ejecutandoValidacion={ejecutandoValidacion}
              onValidar={onValidar}
              onClickRegistro={onClickRegistro}
              vistaCompacta={vistaCompacta}
              mostrarTramoEnSubtabla={mostrarTramoEnSubtabla}
              puedeMasivaNivel={puedeMasivaNivel}
              ejecutandoMasivo={ejecutandoMasivo}
              onValidarMasivo={onValidarMasivo}
              nivelMasivoLabel={nivelMasivoLabel}
              nivelesMasivoOpciones={nivelesMasivoOpciones}
              nivelMasivo={nivelMasivo}
              onNivelMasivoChange={onNivelMasivoChange}
              limpiarSeleccionNonce={limpiarSeleccionNonce}
            />
          )
        })}
    </>
  )
}

function FragmentItem({
  tr,
  cap,
  it,
  itOpen,
  toggleItem,
  verEco,
  td,
  th,
  sheetGrid,
  t,
  colSpanMain,
  chipValidacionUi,
  nivelesActivos,
  rowOpenStyle,
  puedeValidarFila,
  nvUsuario,
  validandoId,
  ejecutandoValidacion,
  onValidar,
  onClickRegistro,
  vistaCompacta,
  mostrarTramoEnSubtabla = false,
  puedeMasivaNivel = false,
  ejecutandoMasivo = false,
  onValidarMasivo = null,
  nivelMasivoLabel = '',
  nivelesMasivoOpciones = null,
  nivelMasivo = null,
  onNivelMasivoChange = null,
  limpiarSeleccionNonce = 0,
}) {
  return (
    <>
      <tr
        onClick={toggleItem}
        style={rowOpenStyle(itOpen)}
        title={itOpen ? 'Ocultar registros' : 'Ver registros del ítem'}
        aria-expanded={itOpen}
      >
        <td style={{ ...td, color: t.textMuted, fontSize: 'var(--cc-sm)' }}>{tr?.tramo || '—'}</td>
        <td style={{ ...td, color: t.textMuted, fontSize: 'var(--cc-sm)' }}>{cap.capitulo}</td>
        <td style={{ ...td, fontWeight: 800 }}>{it.item_numero}</td>
        <td style={{ ...td, paddingTop: 4, paddingBottom: 4 }}>
          <div
            title={it.descripcion || undefined}
            style={{
              fontSize: 'var(--cc-sm)',
              lineHeight: 1.3,
              whiteSpace: 'normal',
              wordBreak: 'break-word',
              color: t.text,
            }}
          >
            {it.descripcion || '—'}
          </div>
          {it.sin_precio_listado && (
            <div
              title="Sin precio en Listado de Precios para este capítulo e ítem"
              style={{ marginTop: 3, fontSize: 'var(--cc-caption)', fontWeight: 800, color: '#b45309' }}
            >
              ⚠ Sin precio en Listado
            </div>
          )}
          {(it.validacion?.chips || []).length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3, marginTop: 3 }}>
              {it.validacion.chips.map((ch) => chipValidacionUi(ch))}
            </div>
          )}
        </td>
        <td style={{ ...td, textAlign: 'center' }}>{it.unidad || '—'}</td>
        {verEco && (
          <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
            {it.sin_precio_listado ? (
              <span
                title="Sin precio en Listado de Precios para este capítulo e ítem"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  color: '#b45309',
                  fontWeight: 800,
                  fontSize: 'var(--cc-sm)',
                }}
              >
                <span aria-hidden>⚠</span> Sin precio
              </span>
            ) : (
              fmtVu(it.vlr_unitario)
            )}
          </td>
        )}
        <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
          {fmtCant(it.cantidad)}
        </td>
        {verEco && (
          <td
            style={{
              ...td,
              textAlign: 'right',
              fontWeight: 700,
              fontVariantNumeric: 'tabular-nums',
              color: it.sin_precio_listado ? '#b45309' : undefined,
            }}
            title={it.sin_precio_listado ? 'Sin precio en Listado de Precios — no se valora como $0 normal' : undefined}
          >
            {it.sin_precio_listado ? '—' : fmtPesos(it.costo)}
          </td>
        )}
      </tr>
      {itOpen && (
        <tr>
          <td colSpan={colSpanMain} style={{ padding: 0, border: `1px solid ${sheetGrid}`, background: t.bg || t.bgCard }}>
            <SubtablaRegistros
              registros={it.registros}
              verEco={verEco}
              t={t}
              th={th}
              sheetGrid={sheetGrid}
              nivelesActivos={nivelesActivos}
              puedeValidarFila={puedeValidarFila}
              nvUsuario={nvUsuario}
              validandoId={validandoId}
              ejecutandoValidacion={ejecutandoValidacion}
              onValidar={onValidar}
              onClickRegistro={onClickRegistro}
              vistaCompacta={vistaCompacta}
              mostrarTramo={mostrarTramoEnSubtabla}
              puedeMasivaNivel={puedeMasivaNivel}
              ejecutandoMasivo={ejecutandoMasivo}
              onValidarMasivo={onValidarMasivo}
              nivelMasivoLabel={nivelMasivoLabel}
              nivelesMasivoOpciones={nivelesMasivoOpciones}
              nivelMasivo={nivelMasivo}
              onNivelMasivoChange={onNivelMasivoChange}
              limpiarSeleccionNonce={limpiarSeleccionNonce}
            />
          </td>
        </tr>
      )}
    </>
  )
}

function SubtablaRegistros({
  registros,
  verEco,
  t,
  th,
  sheetGrid,
  nivelesActivos,
  puedeValidarFila,
  nvUsuario,
  validandoId,
  ejecutandoValidacion,
  onValidar,
  onClickRegistro,
  vistaCompacta,
  mostrarTramo = false,
  puedeMasivaNivel = false,
  ejecutandoMasivo = false,
  onValidarMasivo = null,
  nivelMasivoLabel = '',
  nivelesMasivoOpciones = null,
  nivelMasivo = null,
  onNivelMasivoChange = null,
  limpiarSeleccionNonce = 0,
}) {
  const [seleccion, setSeleccion] = useState(() => new Set())
  const ids = useMemo(
    () => (registros || []).map((r) => r.id).filter((id) => id != null),
    [registros],
  )

  useEffect(() => {
    setSeleccion((prev) => {
      const next = new Set()
      const idSet = new Set(ids.map((x) => String(x)))
      prev.forEach((id) => {
        if (idSet.has(String(id))) next.add(id)
      })
      return next
    })
  }, [ids])

  useEffect(() => {
    if (limpiarSeleccionNonce > 0) setSeleccion(new Set())
  }, [limpiarSeleccionNonce])

  const todosSeleccionados = ids.length > 0 && ids.every((id) => seleccion.has(id) || seleccion.has(String(id)))
  const algunoSeleccionado = seleccion.size > 0
  const idsSeleccionados = useMemo(
    () => ids.filter((id) => seleccion.has(id) || seleccion.has(String(id))),
    [ids, seleccion],
  )

  const toggleUno = (id, e) => {
    e?.stopPropagation?.()
    setSeleccion((prev) => {
      const next = new Set(prev)
      if (next.has(id) || next.has(String(id))) {
        next.delete(id)
        next.delete(String(id))
      } else {
        next.add(id)
      }
      return next
    })
  }

  const toggleTodos = (e) => {
    e?.stopPropagation?.()
    if (todosSeleccionados) setSeleccion(new Set())
    else setSeleccion(new Set(ids))
  }

  const tdS = {
    padding: vistaCompacta ? '3px 5px' : '4px 6px',
    fontSize: 'var(--cc-sm)',
    color: t.text,
    border: `1px solid ${sheetGrid}`,
    verticalAlign: 'middle',
    lineHeight: 1.2,
  }
  const num = { ...tdS, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }
  const thNarrow = {
    ...th,
    width: 52,
    maxWidth: 64,
    textAlign: 'center',
    padding: vistaCompacta ? '3px 2px' : '4px 3px',
  }
  const tdNarrow = {
    ...tdS,
    width: 52,
    maxWidth: 64,
    textAlign: 'center',
    padding: vistaCompacta ? '3px 2px' : '4px 3px',
  }

  return (
    <div style={{ padding: '6px 8px 10px', overflowX: 'auto' }}>
      {algunoSeleccionado && puedeMasivaNivel && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            marginBottom: 8,
            padding: '8px 10px',
            background: t.bgCard || t.bg,
            border: `1px solid ${t.border}`,
            borderRadius: 8,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <span style={{ fontSize: 'var(--cc-sm)', fontWeight: 800, color: t.text }}>
            {idsSeleccionados.length} seleccionado(s)
            {nivelMasivoLabel ? ` · ${nivelMasivoLabel}` : ''}
          </span>
          {Array.isArray(nivelesMasivoOpciones) && nivelesMasivoOpciones.length > 1 && onNivelMasivoChange && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--cc-caption)', fontWeight: 700, color: t.textMuted }}>
              Nivel
              <select
                value={nivelMasivo ?? ''}
                onChange={(e) => onNivelMasivoChange(parseInt(e.target.value, 10))}
                disabled={ejecutandoMasivo}
                style={{
                  padding: '4px 8px',
                  borderRadius: 6,
                  border: `1px solid ${t.border}`,
                  fontSize: 'var(--cc-caption)',
                  fontWeight: 700,
                  color: t.text,
                  background: t.bg || t.bgCard,
                }}
              >
                {nivelesMasivoOpciones.map((nn) => (
                  <option key={nn} value={nn}>N{nn}</option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            disabled={ejecutandoMasivo}
            onClick={() => onValidarMasivo?.(idsSeleccionados, 'Aprobado')}
            style={{ ...btnVal('#16a34a', ejecutandoMasivo), width: 'auto', padding: '6px 10px', height: 'auto' }}
            title="Aprobar seleccionados"
          >
            ✓ Aprobado
          </button>
          <button
            type="button"
            disabled={ejecutandoMasivo}
            onClick={() => onValidarMasivo?.(idsSeleccionados, 'Pendiente')}
            style={{ ...btnVal('#d97706', ejecutandoMasivo), width: 'auto', padding: '6px 10px', height: 'auto' }}
            title="Pendiente seleccionados"
          >
            ⏸ Pendiente
          </button>
          <button
            type="button"
            disabled={ejecutandoMasivo}
            onClick={() => onValidarMasivo?.(idsSeleccionados, 'Rechazado')}
            style={{ ...btnVal('#dc2626', ejecutandoMasivo), width: 'auto', padding: '6px 10px', height: 'auto' }}
            title="Rechazar seleccionados"
          >
            ✕ Rechazado
          </button>
        </div>
      )}
      <table
        style={{
          width: '100%',
          borderCollapse: 'collapse',
          minWidth: verEco ? (mostrarTramo ? 920 : 840) : (mostrarTramo ? 820 : 740),
          tableLayout: 'auto',
        }}
      >
        <thead>
          <tr>
            <th style={{ ...th, width: 32, textAlign: 'center', padding: '4px 2px' }}>
              <input
                type="checkbox"
                checked={todosSeleccionados}
                ref={(el) => {
                  if (el) el.indeterminate = algunoSeleccionado && !todosSeleccionados
                }}
                onChange={toggleTodos}
                onClick={(e) => e.stopPropagation()}
                aria-label="Seleccionar o quitar todos los registros del ítem"
                style={{ width: 15, height: 15, accentColor: t.primary, cursor: 'pointer' }}
              />
            </th>
            {mostrarTramo && <th style={{ ...th, textAlign: 'left' }}>Tramo</th>}
            <th style={{ ...th, textAlign: 'left' }}>Reporte</th>
            <th style={{ ...th, textAlign: 'left' }}>Registro</th>
            <th style={{ ...th, textAlign: 'right' }}>Long</th>
            <th style={{ ...th, textAlign: 'right' }} title="Ancho o Diámetro Ø (varilla)">Ancho</th>
            <th style={{ ...th, textAlign: 'right' }} title="Espesor o Peso kg/m (varilla)">Espesor</th>
            <th style={{ ...th, textAlign: 'right' }}>Cantidad</th>
            <th style={{ ...th, textAlign: 'right' }}>Cant Total</th>
            {verEco && <th style={{ ...th, textAlign: 'right' }}>Costo Directo</th>}
            <th style={{ ...th, textAlign: 'left', minWidth: 96, maxWidth: 180 }}>Observación</th>
            <th style={thNarrow} title="Validación">Val.</th>
            <th style={thNarrow} title="Último nivel validado">Niv.</th>
          </tr>
        </thead>
        <tbody>
          {(registros || []).map((reg) => {
            const cel = sicoeMedicionCeldasDisplay(reg)
            const chip = chipValidacionNivel(reg, nivelesActivos)
            const pastel = pastelDeEstadoValidacion(chip.estado)
            const maxApr = nivelMaximoAprobado(reg, nivelesActivos)
            const estMi = nvUsuario ? estadoNivelRegistro(reg, nvUsuario) : 'No Revisado'
            const puede = puedeValidarFila(reg)
            const busy = ejecutandoValidacion || ejecutandoMasivo || String(validandoId) === String(reg.id)
            const sel = seleccion.has(reg.id) || seleccion.has(String(reg.id))
            const obs = textoObservacionRegistro(reg)
            const ini = inicialEstadoValidacion(chip.estado)
            return (
              <tr
                key={reg.id}
                onClick={() => onClickRegistro?.(reg)}
                style={{ cursor: 'pointer' }}
                title="Abrir registro"
              >
                <td
                  style={{ ...tdS, width: 32, textAlign: 'center', padding: '4px 2px' }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    type="checkbox"
                    checked={sel}
                    onChange={(e) => toggleUno(reg.id, e)}
                    onClick={(e) => e.stopPropagation()}
                    aria-label={`Seleccionar registro ${reg.numero_registro ?? reg.id}`}
                    style={{ width: 15, height: 15, accentColor: t.primary, cursor: 'pointer' }}
                  />
                </td>
                {mostrarTramo && (
                  <td style={{ ...tdS, fontWeight: 700 }}>{sicoeTramoLabel(reg.tramo)}</td>
                )}
                <td style={{ ...tdS, fontWeight: 700 }}>#{reg.numero_reporte ?? '—'}</td>
                <td style={{ ...tdS, fontWeight: 700 }}>#{reg.numero_registro ?? reg.id}</td>
                <td style={num}>{fmtDim(reg.longitud)}</td>
                <td style={num} title={cel.esVarilla ? 'Diámetro Ø' : 'Ancho'}>
                  {cel.esVarilla ? (cel.col2 || '—') : fmtDim(cel.col2)}
                </td>
                <td style={num} title={cel.esVarilla ? 'Peso kg/m' : 'Espesor'}>
                  {cel.esVarilla ? (cel.col3 || '—') : fmtDim(cel.col3)}
                </td>
                <td style={num}>{fmtDim(reg.cantidad)}</td>
                <td style={{ ...num, fontWeight: 700 }}>
                  {fmtCant(reg._cant_efectiva ?? reg.cantidad_total)}
                </td>
                {verEco && (
                  <td style={{ ...num, fontWeight: 700 }}>
                    {fmtPesos(reg._costo_efectivo)}
                  </td>
                )}
                <td
                  style={{
                    ...tdS,
                    maxWidth: 160,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    color: obs ? t.text : t.textMuted,
                  }}
                  title={obs || undefined}
                >
                  {obs || '—'}
                </td>
                <td style={tdNarrow} onClick={(e) => e.stopPropagation()}>
                  <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}>
                    <span
                      title={chip.tooltip}
                      style={{
                        fontSize: 'var(--cc-caption)',
                        fontWeight: 800,
                        padding: '1px 5px',
                        borderRadius: 5,
                        background: pastel.bg !== 'transparent' ? pastel.bg : `${t.textMuted}18`,
                        border: pastel.border !== 'transparent'
                          ? `1px solid ${pastel.border}`
                          : `1px solid ${t.border}`,
                        color: pastel.color || t.textMuted,
                        whiteSpace: 'nowrap',
                        lineHeight: 1.2,
                      }}
                    >
                      {chip.label}{ini !== '—' ? `·${ini}` : ''}
                    </span>
                    {puede && (
                      <div style={{ display: 'inline-flex', gap: 2 }}>
                        <button
                          type="button"
                          disabled={busy || estMi === 'Aprobado'}
                          title="Aprobar en mi nivel"
                          onClick={() => onValidar?.(reg, 'Aprobado')}
                          style={btnVal('#16a34a', busy || estMi === 'Aprobado')}
                        >
                          ✓
                        </button>
                        <button
                          type="button"
                          disabled={busy || estMi === 'Pendiente'}
                          title="Pendiente en mi nivel"
                          onClick={() => onValidar?.(reg, 'Pendiente')}
                          style={btnVal('#d97706', busy || estMi === 'Pendiente')}
                        >
                          ⏸
                        </button>
                        <button
                          type="button"
                          disabled={busy || estMi === 'Rechazado'}
                          title="Rechazar en mi nivel"
                          onClick={() => onValidar?.(reg, 'Rechazado')}
                          style={btnVal('#dc2626', busy || estMi === 'Rechazado')}
                        >
                          ✕
                        </button>
                      </div>
                    )}
                  </div>
                </td>
                <td
                  style={tdNarrow}
                  title={maxApr != null ? `Último nivel validado: N${maxApr}` : 'Sin nivel validado'}
                >
                  {maxApr != null ? (
                    <span style={{ fontWeight: 800, color: '#166534', fontSize: 'var(--cc-caption)' }}>N{maxApr}</span>
                  ) : (
                    <span style={{ color: t.textMuted, fontSize: 'var(--cc-caption)' }}>—</span>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function btnVal(bg, disabled) {
  return {
    background: bg,
    color: '#fff',
    border: 'none',
    borderRadius: 5,
    width: 24,
    height: 22,
    padding: 0,
    fontSize: 'var(--cc-sm)',
    fontWeight: 800,
    lineHeight: 1,
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.4 : 1,
  }
}
