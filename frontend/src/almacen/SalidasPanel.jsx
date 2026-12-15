import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import CcConfirmModal from '../components/CcConfirmModal'
import SalidaFormModal from './SalidaFormModal'
import SalidasFiltrosModal from './SalidasFiltrosModal'
import { COLOR_POR_REGULARIZAR, motivosPorRegularizarTexto } from './porRegularizarHelpers'
import DevolucionesListModal from './DevolucionesListModal'
import {
  countSalidasFiltrosActivos,
  EMPTY_SALIDAS_FILTROS,
  filterSalidasLista,
} from './salidasFiltros'
import {
  puedeDescargarPdfMovimientoAlmacen,
  puedeEditarCantidadSalidaAlmacen,
  puedeRegistrarSalidaAlmacen,
} from './almacenPermisos'
import AlmacenTrazabilidadButton from './AlmacenTrazabilidadButton'
import { validateCantidadSalidaEdit } from './salidaCantidadEditHelpers'
import {
  invalidateSalidasCache,
  readSalidasCache,
  writeSalidasCache,
} from './salidasListCache'
import {
  fmtCant,
  fmtFechaAlmacen,
  formatNumeroOcDisplay,
  formatSalidaNumero,
  useAlmacenApi,
  useAlmacenTheme,
} from './almacenShared'

function clearSalidaDraft(contratoId) {
  try {
    sessionStorage.removeItem(`cc_almacen_salida_draft_${contratoId || 'x'}`)
  } catch { /* ignore */ }
}

export default function SalidasPanel({
  permisos, token, t, refreshSignal = 0, onDataLoaded, onSalidaMutated,
  embedded = false,
  hideNuevaSalida = false,
  onRequestRegistrar,
}) {
  const api = useAlmacenApi()
  const ui = useAlmacenTheme()
  const puedeSalida = puedeRegistrarSalidaAlmacen(permisos)
  const puedePdf = puedeDescargarPdfMovimientoAlmacen(permisos)
  const puedeEliminar = Boolean(permisos?.eliminar)
  const puedeEditarCantidad = puedeEditarCantidadSalidaAlmacen(permisos)
  const puedeValidar = Boolean(permisos?.validar)
  const contratoId = permisos?.contratoId
  const [lista, setLista] = useState(() => readSalidasCache(contratoId) || [])
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')
  const [eliminandoId, setEliminandoId] = useState(null)
  const [eliminarTarget, setEliminarTarget] = useState(null)
  const [eliminarAviso, setEliminarAviso] = useState('')
  const [editCantidadTarget, setEditCantidadTarget] = useState(null)
  const [editCantidadValor, setEditCantidadValor] = useState('')
  const [editCantidadError, setEditCantidadError] = useState('')
  const [editCantidadBusy, setEditCantidadBusy] = useState(false)
  const [pdfBusyId, setPdfBusyId] = useState(null)
  const [filtros, setFiltros] = useState(() => ({ ...EMPTY_SALIDAS_FILTROS }))
  const [filtrosOpen, setFiltrosOpen] = useState(false)
  const [devolucionesSalidaId, setDevolucionesSalidaId] = useState(null)
  const [completarTarget, setCompletarTarget] = useState(null)
  const [completarBusy, setCompletarBusy] = useState(false)
  const lastRefreshSignal = useRef(refreshSignal)
  const mountedRef = useRef(true)

  const listaFiltrada = useMemo(
    () => filterSalidasLista(lista, filtros),
    [lista, filtros],
  )
  const filtrosActivos = countSalidasFiltrosActivos(filtros)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const applyLista = useCallback((rows) => {
    const next = Array.isArray(rows) ? rows : []
    writeSalidasCache(contratoId, next)
    if (mountedRef.current) setLista(next)
  }, [contratoId])

  const reload = useCallback((opts = {}) => {
    const force = Boolean(opts.force)
    if (!force) {
      const cached = readSalidasCache(contratoId)
      if (cached) {
        setLista(cached)
        onDataLoaded?.()
        return Promise.resolve(cached)
      }
    }
    return api.listSalidas()
      .then((rows) => {
        applyLista(rows)
        return rows
      })
      .catch((e) => {
        if (mountedRef.current) setError(e.message)
        return null
      })
      .finally(() => onDataLoaded?.())
  }, [api, applyLista, contratoId, onDataLoaded])

  // Carga inicial: usa caché caliente (Ctrl+Tab / remount) sin red.
  useEffect(() => {
    const cached = readSalidasCache(contratoId)
    if (cached) {
      setLista(cached)
      onDataLoaded?.()
      return undefined
    }
    let cancelled = false
    api.listSalidas()
      .then((rows) => {
        if (cancelled) return
        applyLista(rows)
      })
      .catch((e) => {
        if (!cancelled) setError(e.message)
      })
      .finally(() => {
        if (!cancelled) onDataLoaded?.()
      })
    return () => { cancelled = true }
    // Solo al montar / cambiar contrato — no al renovar token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contratoId, api])

  useEffect(() => {
    // refreshSignal = Actualizar explícito del módulo (no foco de ventana).
    if (refreshSignal > 0 && refreshSignal !== lastRefreshSignal.current) {
      lastRefreshSignal.current = refreshSignal
      if (!creating) {
        invalidateSalidasCache(contratoId)
        reload({ force: true })
      } else {
        onDataLoaded?.()
      }
    }
  }, [refreshSignal, creating, reload, onDataLoaded, contratoId])

  const cerrarFormulario = () => {
    clearSalidaDraft(contratoId)
    setCreating(false)
  }

  const notifySalidaMutated = useCallback(() => {
    // Refresca Entradas/Inventario (saldos derivados) sin depender de un segundo reload local.
    onSalidaMutated?.()
  }, [onSalidaMutated])

  const onSaved = async (saved) => {
    clearSalidaDraft(contratoId)
    setCreating(false)
    invalidateSalidasCache(contratoId)
    await reload({ force: true })
    notifySalidaMutated()
    const salidasLote = Array.isArray(saved?.salidas) ? saved.salidas : (saved?.id ? [saved] : [])
    const pdfPendiente = salidasLote.some((s) => s?.pdf_generando)
    if (pdfPendiente) {
      // Una sola revalidación diferida para marcar tiene_pdf_salida (sin doble reload inmediato).
      setTimeout(() => {
        invalidateSalidasCache(contratoId)
        reload({ force: true })
      }, 2500)
    }
  }

  const abrirEditarCantidad = (e, salida) => {
    e.stopPropagation()
    setEditCantidadError('')
    setEditCantidadTarget(salida)
    setEditCantidadValor(String(salida.cantidad_salida ?? ''))
  }

  const cerrarEditarCantidad = () => {
    if (editCantidadBusy) return
    setEditCantidadTarget(null)
    setEditCantidadValor('')
    setEditCantidadError('')
  }

  const guardarCantidad = async () => {
    if (!editCantidadTarget) return
    const check = validateCantidadSalidaEdit({
      cantidadNueva: editCantidadValor,
      cantidadActual: editCantidadTarget.cantidad_salida,
      cantidadDevuelta: editCantidadTarget.cantidad_devuelta,
      // Disponible exacto lo valida el backend; aquí solo tope por devoluciones.
      disponibleLinea: null,
    })
    if (!check.ok) {
      setEditCantidadError(check.message)
      return
    }
    setEditCantidadBusy(true)
    setEditCantidadError('')
    setError('')
    try {
      await api.updateSalidaCantidad(editCantidadTarget.id, check.cantidad)
      setEditCantidadTarget(null)
      setEditCantidadValor('')
      invalidateSalidasCache(contratoId)
      await reload({ force: true })
      notifySalidaMutated()
    } catch (err) {
      setEditCantidadError(err.message || String(err))
    } finally {
      setEditCantidadBusy(false)
    }
  }

  const abrirPdf = async (e, salida) => {
    e.stopPropagation()
    if (!puedePdf) {
      setError('Requiere permiso Exportar (o Crear) en Entradas y Salidas para ver el PDF.')
      return
    }
    setPdfBusyId(salida.id)
    setError('')
    try {
      await api.openSalidaPdf(salida.id)
      // Si el PDF se generó en el server, refrescar solo la bandera sin vaciar la grilla.
      if (!salida.tiene_pdf_salida && !salida.salida_pdf_blob_path) {
        invalidateSalidasCache(contratoId)
        reload({ force: true })
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setPdfBusyId(null)
    }
  }

  const imprimirPdf = async (e, salida) => {
    e.stopPropagation()
    if (!puedePdf) {
      setError('Requiere permiso Exportar (o Crear) en Entradas y Salidas para imprimir el PDF.')
      return
    }
    setPdfBusyId(salida.id)
    setError('')
    try {
      await api.printSalidaPdf(salida.id)
    } catch (err) {
      setError(err.message)
    } finally {
      setPdfBusyId(null)
    }
  }

  const ejecutarEliminar = async () => {
    if (!eliminarTarget) return
    const salida = eliminarTarget
    setEliminandoId(salida.id)
    setError('')
    setEliminarAviso('')
    try {
      await api.deleteSalida(salida.id)
      setEliminarTarget(null)
      invalidateSalidasCache(contratoId)
      await reload({ force: true })
      notifySalidaMutated()
    } catch (err) {
      const msg = err.message || String(err)
      setEliminarAviso(msg)
      if (/devoluci/i.test(msg) && salida?.id) {
        setDevolucionesSalidaId(salida.id)
      }
    } finally {
      setEliminandoId(null)
    }
  }

  const abrirNueva = () => {
    if (onRequestRegistrar) {
      onRequestRegistrar()
      return
    }
    setCreating(true)
  }

  const completarRevision = async () => {
    if (!completarTarget) return
    setCompletarBusy(true)
    setError('')
    try {
      await api.completarRevisionSalida(completarTarget.id, {
        confirmar: true,
        receptor_usuario_id: completarTarget.receptor_usuario_id || undefined,
        pk_id: completarTarget.pk_id || undefined,
      })
      setCompletarTarget(null)
      invalidateSalidasCache(contratoId)
      await reload({ force: true })
      notifySalidaMutated()
    } catch (err) {
      setError(err.message || String(err))
    } finally {
      setCompletarBusy(false)
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
        {!embedded && (
          <div>
            <div style={{ fontSize: 'var(--cc-title)', fontWeight: 700 }}>📤 Salidas de material</div>
            <div style={{ fontSize: 'var(--cc-sm)', color: ui.textMuted }}>
              Entrega de material desde almacén hacia obra, descontando contra entradas por PK-ID.
            </div>
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginLeft: embedded ? 0 : 'auto' }}>
          {puedeValidar && (
            <button
              type="button"
              data-testid="salidas-filtro-por-revisar"
              style={{
                ...ui.btnSecondary,
                background: filtros.por_revisar === 'si' ? '#fbbf24' : undefined,
                fontWeight: 700,
              }}
              title="Solo salidas por revisar"
              onClick={() => setFiltros((f) => ({
                ...f,
                por_revisar: f.por_revisar === 'si' ? '' : 'si',
              }))}
            >
              ! Por revisar
            </button>
          )}
          {puedeValidar && (
            <button
              type="button"
              data-testid="salidas-filtro-por-regularizar"
              style={{
                ...ui.btnSecondary,
                background: filtros.por_regularizar === 'si' ? COLOR_POR_REGULARIZAR : undefined,
                color: filtros.por_regularizar === 'si' ? '#fff' : undefined,
                fontWeight: 700,
              }}
              title="Solo salidas por regularizar"
              onClick={() => setFiltros((f) => ({
                ...f,
                por_regularizar: f.por_regularizar === 'si' ? '' : 'si',
              }))}
            >
              Por regularizar
            </button>
          )}
          <button
            type="button"
            style={ui.btnSecondary}
            onClick={() => setFiltrosOpen(true)}
            title="Filtrar salidas"
          >
            🔎 Filtros{filtrosActivos > 0 ? ` (${filtrosActivos})` : ''}
          </button>
          {puedeSalida && !hideNuevaSalida && (
            <button type="button" style={ui.btnPrimary} onClick={abrirNueva}>
              + Nueva salida
            </button>
          )}
        </div>
      </div>

      {embedded && (
        <input
          data-testid="salidas-historial-search"
          style={{ ...ui.input, marginBottom: 12, width: '100%', boxSizing: 'border-box' }}
          placeholder="Buscar por palabra clave…"
          value={filtros.q || ''}
          onChange={(e) => setFiltros((f) => ({ ...f, q: e.target.value }))}
        />
      )}

      {error && <div style={{ color: '#dc2626', marginBottom: 12 }}>{error}</div>}

      {lista.length === 0 ? (
        <div style={{ ...ui.card, textAlign: 'center', color: ui.textMuted }}>No hay salidas registradas.</div>
      ) : listaFiltrada.length === 0 ? (
        <div style={{ ...ui.card, textAlign: 'center', color: ui.textMuted }}>
          Ninguna salida coincide con los filtros.
          {' '}
          <button
            type="button"
            style={{ ...ui.btnSecondary, padding: '4px 10px', fontSize: 'var(--cc-caption)' }}
            onClick={() => setFiltros({ ...EMPTY_SALIDAS_FILTROS })}
          >
            Limpiar filtros
          </button>
        </div>
      ) : (
        <div style={{ ...ui.card, padding: 0, overflow: 'auto' }} className="cc-almacen-table-scroll">
          <table className="cc-almacen-responsive-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={ui.th}>N.º</th>
                <th style={ui.th}>Fecha y hora</th>
                <th style={{ ...ui.th, width: 36, textAlign: 'center' }} title="Por revisar">!</th>
                <th style={ui.th}>PK-ID</th>
                <th style={ui.th}>Material</th>
                <th style={ui.th}>Cantidad</th>
                <th style={ui.th}>Devuelto</th>
                <th style={ui.th}>Cant. Neta</th>
                <th style={ui.th}>OC</th>
                <th style={ui.th}>Recibe</th>
                <th style={ui.th}>Despacha</th>
                <th style={{ ...ui.th, width: 44, textAlign: 'center' }} title="Trazabilidad">📜</th>
                <th style={{ ...ui.th, width: 88, textAlign: 'center' }}>Recibo</th>
                {puedeEliminar && <th style={{ ...ui.th, width: 44, textAlign: 'center' }}> </th>}
              </tr>
            </thead>
            <tbody>
              {listaFiltrada.map((s) => {
                const busyPdf = pdfBusyId === s.id
                const tienePdf = Boolean(s.tiene_pdf_salida || s.salida_pdf_blob_path)
                const und = s.unidad || ''
                const neto = s.cantidad_neta != null
                  ? Number(s.cantidad_neta)
                  : Math.max(0, (Number(s.cantidad_salida) || 0) - (Number(s.cantidad_devuelta) || 0))
                return (
                  <tr key={s.id}>
                    <td style={ui.td} data-label="N.º">{formatSalidaNumero(s)}</td>
                    <td style={ui.td} data-label="Fecha">{fmtFechaAlmacen(s.fecha_hora_salida) || '—'}</td>
                    <td style={{ ...ui.td, textAlign: 'center' }} data-label="!">
                      {s.por_regularizar && (
                        <span
                          data-testid="salida-badge-por-regularizar"
                          title={motivosPorRegularizarTexto(s) || 'Por regularizar'}
                          style={{
                            display: 'inline-block',
                            background: COLOR_POR_REGULARIZAR,
                            color: '#fff',
                            borderRadius: 6,
                            fontWeight: 800,
                            fontSize: 11,
                            padding: '2px 6px',
                            marginRight: s.por_revisar ? 4 : 0,
                          }}
                        >
                          REG
                        </span>
                      )}
                      {s.por_revisar ? (
                        <button
                          type="button"
                          title={s.por_revisar_motivos || 'Por revisar'}
                          style={{
                            background: '#fbbf24',
                            border: 'none',
                            borderRadius: 6,
                            fontWeight: 800,
                            cursor: puedeValidar ? 'pointer' : 'default',
                            padding: '2px 6px',
                          }}
                          disabled={!puedeValidar}
                          onClick={(e) => {
                            e.stopPropagation()
                            if (puedeValidar) setCompletarTarget(s)
                          }}
                        >
                          !
                        </button>
                      ) : (s.por_regularizar ? null : '—')}
                    </td>
                    <td style={ui.td} data-label="PK-ID">{s.pk_id || '—'}</td>
                    <td style={ui.td} data-label="Material">{s.material_descripcion || '—'}</td>
                    <td style={{ ...ui.td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }} data-label="Cantidad">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end' }}>
                        {fmtCant(s.cantidad_salida)}{und ? ` ${und}` : ''}
                        {puedeEditarCantidad && (
                          <button
                            type="button"
                            style={{
                              ...ui.btnSecondary,
                              padding: '2px 6px',
                              fontSize: 'var(--cc-xs)',
                              lineHeight: 1.2,
                            }}
                            title="Editar cantidad (Contratista Gerencial / Desarrollador)"
                            onClick={(e) => abrirEditarCantidad(e, s)}
                          >
                            ✎
                          </button>
                        )}
                      </span>
                    </td>
                    <td style={{ ...ui.td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }} data-label="Devuelto">
                      {(Number(s.cantidad_devuelta) || 0) > 1e-9
                        ? (
                          <button
                            type="button"
                            style={{
                              background: 'none',
                              border: 'none',
                              padding: 0,
                              color: '#b91c1c',
                              fontWeight: 600,
                              cursor: 'pointer',
                              textDecoration: 'underline',
                              fontSize: 'inherit',
                              fontFamily: 'inherit',
                              fontVariantNumeric: 'tabular-nums',
                            }}
                            title="Ver / eliminar devoluciones de esta salida"
                            onClick={() => setDevolucionesSalidaId(s.id)}
                          >
                            {fmtCant(s.cantidad_devuelta)}{und ? ` ${und}` : ''}
                          </button>
                        )
                        : '—'}
                    </td>
                    <td style={{
                      ...ui.td,
                      textAlign: 'right',
                      fontWeight: 700,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                      data-label="Cant. Neta"
                      title="Cantidad neta = salida − devoluciones (consumo definitivo)"
                    >
                      {fmtCant(neto)}{und ? ` ${und}` : ''}
                    </td>
                    <td style={ui.td} data-label="OC">{formatNumeroOcDisplay(s.numero_oc)}</td>
                    <td style={ui.td} data-label="Recibe">{s.receptor_nombre || '—'}</td>
                    <td style={ui.td} data-label="Despacha">{s.despachador_nombre || '—'}</td>
                    <td style={{ ...ui.td, textAlign: 'center' }} data-label="Historial">
                      <AlmacenTrazabilidadButton
                        token={token}
                        theme={t}
                        ui={ui}
                        compact
                        entidadTipo="salida"
                        entidadId={s.id}
                        titulo={`Almacén · Salida ${formatSalidaNumero(s)}${s.material_descripcion ? ` · ${s.material_descripcion}` : ''}`}
                      />
                    </td>
                    <td style={{ ...ui.td, textAlign: 'center' }} data-label="Recibo">
                      {puedePdf ? (
                        <div style={{ display: 'flex', gap: 4, justifyContent: 'center', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            style={{ ...ui.btnSecondary, padding: '4px 8px', fontSize: 'var(--cc-xs)' }}
                            disabled={busyPdf}
                            title={tienePdf ? 'Ver recibo PDF' : 'PDF en generación…'}
                            onClick={(e) => abrirPdf(e, s)}
                          >
                            {busyPdf ? '…' : '📄'}
                          </button>
                          <button
                            type="button"
                            style={{ ...ui.btnSecondary, padding: '4px 8px', fontSize: 'var(--cc-xs)' }}
                            disabled={busyPdf || !tienePdf}
                            title="Imprimir recibo térmico"
                            onClick={(e) => imprimirPdf(e, s)}
                          >
                            🖨
                          </button>
                        </div>
                      ) : (
                        <span
                          title="Requiere permiso Exportar (o Crear) en Entradas y Salidas"
                          style={{ color: ui.textMuted, cursor: 'help' }}
                        >
                          —
                        </span>
                      )}
                    </td>
                    {puedeEliminar && (
                      <td style={{ ...ui.td, textAlign: 'center' }} data-label=" ">
                        <button
                          type="button"
                          style={{ ...ui.btnSecondary, padding: '4px 8px', color: '#dc2626' }}
                          disabled={eliminandoId === s.id}
                          title="Eliminar salida"
                          onClick={() => setEliminarTarget(s)}
                        >
                          {eliminandoId === s.id ? '…' : '🗑'}
                        </button>
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {filtrosOpen && (
        <SalidasFiltrosModal
          theme={t}
          filtros={filtros}
          onClose={() => setFiltrosOpen(false)}
          onApply={(next) => {
            setFiltros({ ...EMPTY_SALIDAS_FILTROS, ...next })
            setFiltrosOpen(false)
          }}
        />
      )}

      {devolucionesSalidaId != null && (
        <DevolucionesListModal
          t={t}
          token={token}
          permisos={permisos}
          salidaId={devolucionesSalidaId}
          onClose={() => setDevolucionesSalidaId(null)}
          onChanged={() => {
            invalidateSalidasCache(contratoId)
            reload({ force: true })
            notifySalidaMutated()
          }}
        />
      )}

      {creating && (
        <SalidaFormModal
          permisos={permisos}
          t={t}
          token={token}
          contratoId={permisos?.contratoId}
          onClose={cerrarFormulario}
          onSaved={onSaved}
        />
      )}

      {editCantidadTarget && (
        <CcConfirmModal
          theme={t}
          tipo="warn"
          titulo="Editar cantidad de salida"
          confirmar="Guardar"
          cancelar="Cancelar"
          procesando={editCantidadBusy}
          onCancel={cerrarEditarCantidad}
          onConfirm={guardarCantidad}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 'var(--cc-sm)', color: ui.textMuted }}>
              {formatSalidaNumero(editCantidadTarget)}
              {editCantidadTarget.material_descripcion
                ? ` · ${editCantidadTarget.material_descripcion}`
                : ''}
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--cc-sm)' }}>
              Nueva cantidad
              <input
                type="number"
                min={0}
                step="any"
                value={editCantidadValor}
                disabled={editCantidadBusy}
                onChange={(e) => setEditCantidadValor(e.target.value)}
                style={{
                  ...ui.input,
                  fontVariantNumeric: 'tabular-nums',
                }}
                autoFocus
              />
            </label>
            {(Number(editCantidadTarget.cantidad_devuelta) || 0) > 1e-9 && (
              <div style={{ fontSize: 'var(--cc-xs)', color: ui.textMuted }}>
                Ya devuelto: {fmtCant(editCantidadTarget.cantidad_devuelta)}
                {editCantidadTarget.unidad ? ` ${editCantidadTarget.unidad}` : ''}
                {' '}(mínimo permitido).
              </div>
            )}
            {editCantidadError && (
              <div style={{ color: '#dc2626', fontSize: 'var(--cc-sm)' }}>{editCantidadError}</div>
            )}
          </div>
        </CcConfirmModal>
      )}

      {eliminarTarget && (
        <CcConfirmModal
          theme={t}
          tipo="danger"
          titulo="Eliminar salida"
          confirmar="Eliminar"
          cancelar="Cancelar"
          onCancel={() => {
            if (eliminandoId) return
            setEliminarTarget(null)
            setEliminarAviso('')
          }}
          onConfirm={ejecutarEliminar}
          procesando={eliminandoId === eliminarTarget.id}
        >
          ¿Eliminar la salida {formatSalidaNumero(eliminarTarget)}
          {eliminarTarget.material_descripcion ? ` · ${eliminarTarget.material_descripcion}` : ''}?
          <div style={{ marginTop: 10, opacity: 0.9 }}>
            Esta salida es el despacho hacia obra. Al eliminarla, esa cantidad vuelve al stock de la entrada. Si tiene devoluciones, primero hay que quitarlas.
          </div>
          {eliminarAviso && (
            <div style={{ marginTop: 10, color: '#991b1b' }}>{eliminarAviso}</div>
          )}
        </CcConfirmModal>
      )}

      {completarTarget && (
        <CcConfirmModal
          theme={t}
          tipo="warn"
          titulo="Completar revisión de salida"
          confirmar="Quitar marca"
          cancelar="Cancelar"
          procesando={completarBusy}
          onCancel={() => {
            if (completarBusy) return
            setCompletarTarget(null)
          }}
          onConfirm={completarRevision}
        >
          <div style={{ fontSize: 'var(--cc-sm)' }}>
            {formatSalidaNumero(completarTarget)}
            {completarTarget.material_descripcion ? ` · ${completarTarget.material_descripcion}` : ''}
          </div>
          <div style={{ marginTop: 8, color: ui.textMuted, fontSize: 'var(--cc-sm)' }}>
            Motivos: {completarTarget.por_revisar_motivos || 'Por revisar'}
          </div>
          <div style={{ marginTop: 8, fontSize: 'var(--cc-sm)' }}>
            Receptor: {completarTarget.receptor_nombre || '—'}
            {' · '}
            Sector: {completarTarget.pk_id || '—'}
          </div>
          <div style={{ marginTop: 10, opacity: 0.9, fontSize: 'var(--cc-sm)' }}>
            Si aún faltan receptor o sector, complete esos datos antes de quitar la marca.
          </div>
        </CcConfirmModal>
      )}
    </div>
  )
}
