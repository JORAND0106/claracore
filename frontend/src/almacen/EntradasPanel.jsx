import { useCallback, useEffect, useMemo, useState } from 'react'
import CcConfirmModal from '../components/CcConfirmModal'
import DespachadorModal from './DespachadorModal'
import DevolucionesListModal from './DevolucionesListModal'
import EntradaDetalleModal from './EntradaDetalleModal'
import EntradaRegistroTablet from './EntradaRegistroTablet'
import SalioMaterialPopup from './SalioMaterialPopup'
import { buildPrefillSalidaInmediata } from './salidaInmediataHelpers'
import EntradasFiltrosModal from './EntradasFiltrosModal'
import PorRegularizarPanel from './PorRegularizarPanel'
import {
  COLOR_POR_REGULARIZAR,
  COLOR_POR_REGULARIZAR_TEXTO,
  motivosPorRegularizarTexto,
} from './porRegularizarHelpers'
import {
  countEntradasFiltrosActivos,
  EMPTY_ENTRADAS_FILTROS,
  filterEntradasLista,
} from './entradasFiltros'
import {
  puedeCompletarRevisionEntrada,
  puedeRegistrarEntradaAlmacen,
  puedeDescargarPdfMovimientoAlmacen,
  puedeVerAlertasEntrada,
} from './almacenPermisos'
import { invalidateSalidasCache } from './salidasListCache'
import AlmacenTrazabilidadButton from './AlmacenTrazabilidadButton'
import RetroactivoModoBar, { BadgeRetroactivo } from './RetroactivoModoBar'
import RetroactivoHabilitacionesModal from './RetroactivoHabilitacionesModal'
import {
  MODO_ACTUALIZADO,
  MODO_RETROACTIVO,
  resolverModoInicial,
} from './retroactivoModo'
import {
  AlmacenHelpIcon,
  formatEntradaNumero,
  formatEntradaCantidadGrilla,
  formatEntradaSaldoOcDespuesGrilla,
  fmtCant,
  fmtFechaAlmacenSolo,
  useAlmacenApi,
  useAlmacenTheme,
} from './almacenShared'

const TIPO_LABEL = {
  disposicion: 'Disposición',
  recibo: 'Recibo',
}

const ALERTA_SALDO_BG = {
  rojo: '#fecaca',
  naranja: '#fed7aa',
  normal: 'transparent',
}

/** Nombre corto para grilla: primer nombre + inicial de apellido. */
function nombreUsuarioCorto(full) {
  const s = String(full || '').trim()
  if (!s) return '—'
  const parts = s.split(/\s+/).filter(Boolean)
  if (parts.length === 1) return parts[0]
  return `${parts[0]} ${parts[parts.length - 1].charAt(0).toUpperCase()}.`
}

function ThHelp({ children, ayuda, style }) {
  // ui.th trae whiteSpace:nowrap; sin override el texto + (?) se truncan en columnas angostas.
  return (
    <th
      style={{
        ...style,
        whiteSpace: 'normal',
        overflow: 'visible',
        verticalAlign: 'bottom',
        lineHeight: 1.2,
        textTransform: 'uppercase',
      }}
    >
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          flexWrap: 'wrap',
          maxWidth: '100%',
        }}
      >
        <span style={{ whiteSpace: 'normal', hyphens: 'manual' }}>{children}</span>
        <AlmacenHelpIcon ayuda={ayuda} />
      </span>
    </th>
  )
}

export default function EntradasPanel({
  permisos, token, t, refreshSignal = 0, onDataLoaded, onSalidaMutated,
  openSalioMaterialRequest = null,
  onSalioMaterialRequestHandled,
}) {
  const api = useAlmacenApi()
  const ui = useAlmacenTheme()
  const verAlertas = puedeVerAlertasEntrada(permisos)
  const puedePdf = puedeDescargarPdfMovimientoAlmacen(permisos)
  const puedeRevisar = puedeCompletarRevisionEntrada(permisos)
  const puedeEliminar = Boolean(permisos?.eliminar)
  const [lista, setLista] = useState([])
  const [creating, setCreating] = useState(false)
  const [salioOpen, setSalioOpen] = useState(false)
  const [salioMode, setSalioMode] = useState('registrar')
  const [salioPrefill, setSalioPrefill] = useState(null)
  const [despachadorOpen, setDespachadorOpen] = useState(false)
  const [devolucionesListOpen, setDevolucionesListOpen] = useState(false)
  const [detalleId, setDetalleId] = useState(null)
  const [error, setError] = useState('')
  const [eliminandoId, setEliminandoId] = useState(null)
  const [eliminarTarget, setEliminarTarget] = useState(null)
  const [eliminarAviso, setEliminarAviso] = useState('')
  const [filtros, setFiltros] = useState(() => ({ ...EMPTY_ENTRADAS_FILTROS }))
  const [filtrosOpen, setFiltrosOpen] = useState(false)
  const [retroEstado, setRetroEstado] = useState(null)
  const [modoRegistro, setModoRegistro] = useState(MODO_ACTUALIZADO)
  const [habModalOpen, setHabModalOpen] = useState(false)
  const [pendientesRetro, setPendientesRetro] = useState(0)
  const [seleccionRetro, setSeleccionRetro] = useState(() => new Set())
  const [fechaHechoPersistida, setFechaHechoPersistida] = useState('')
  const [cfg, setCfg] = useState(null)
  const [cfgConfirmar, setCfgConfirmar] = useState(null)
  const [cfgBusy, setCfgBusy] = useState(false)
  const [porRegularizarOpen, setPorRegularizarOpen] = useState(false)
  const userId = permisos?.userId
  const contratoId = permisos?.contratoId
  const puedeEntrada = puedeRegistrarEntradaAlmacen(permisos)
    || (modoRegistro === MODO_RETROACTIVO && Boolean(permisos?.editar) && Boolean(retroEstado?.puede_usar_modo))

  const puedeValidarEntsal = Boolean(permisos?.validar)
  const puedeToggleSinRestricciones = puedeValidarEntsal
    && Boolean(permisos?.esContratistaGerencial || permisos?.esDesarrollador)
  const sinRestricciones = Boolean(cfg?.sin_restricciones_consistencia)

  const listaFiltrada = useMemo(
    () => filterEntradasLista(lista, filtros),
    [lista, filtros],
  )
  const filtrosActivos = countEntradasFiltrosActivos(filtros)

  const reloadRetroEstado = useCallback(() => {
    api.getRetroactivoEstado()
      .then((st) => {
        setRetroEstado(st)
        setModoRegistro((prev) => {
          if (!st?.puede_usar_modo) return MODO_ACTUALIZADO
          if (prev === MODO_RETROACTIVO) return prev
          return resolverModoInicial(st, userId, contratoId)
        })
      })
      .catch(() => setRetroEstado(null))
    if (puedeRevisar) {
      api.getRetroactivoPendientesCount()
        .then((c) => setPendientesRetro(Number(c?.entradas || c?.total || 0)))
        .catch(() => setPendientesRetro(0))
    }
  }, [api, puedeRevisar, userId, contratoId])

  const reloadCfg = useCallback(() => {
    api.getConfig().then(setCfg).catch(() => setCfg(null))
  }, [api])

  useEffect(() => { reloadCfg() }, [reloadCfg])

  const aplicarSinRestricciones = async () => {
    if (!cfgConfirmar || !cfg) return
    setCfgBusy(true)
    setError('')
    try {
      const next = await api.updateConfig({
        cotizaciones_minimas: Number(cfg.cotizaciones_minimas) || 3,
        dias_alerta_vencimiento: Number(cfg.dias_alerta_vencimiento) || 30,
        alerta_saldo_amarillo_pct: Number(cfg.alerta_saldo_amarillo_pct) || 20,
        alerta_saldo_rojo_pct: Number(cfg.alerta_saldo_rojo_pct) || 5,
        sin_restricciones_consistencia: cfgConfirmar.valor,
      })
      setCfg((prev) => ({ ...(prev || cfg), ...(next || {}), sin_restricciones_consistencia: cfgConfirmar.valor }))
      setCfgConfirmar(null)
      await reload()
    } catch (err) {
      setError(err.message || 'No se pudo actualizar la configuración')
      setCfgConfirmar(null)
    } finally {
      setCfgBusy(false)
    }
  }

  const solicitarEliminar = (e, entrada) => {
    e.stopPropagation()
    setEliminarTarget(entrada)
  }

  const ejecutarEliminar = async () => {
    if (!eliminarTarget) return
    const entrada = eliminarTarget
    setEliminandoId(entrada.id)
    setError('')
    setEliminarAviso('')
    try {
      await api.deleteEntrada(entrada.id)
      if (detalleId === entrada.id) setDetalleId(null)
      setEliminarTarget(null)
      await reload()
    } catch (err) {
      setEliminarAviso(err.message)
    } finally {
      setEliminandoId(null)
    }
  }

  const reload = useCallback(() => api.listEntradas()
    .then(setLista)
    .catch((e) => setError(e.message))
    .finally(() => onDataLoaded?.()), [api, onDataLoaded])

  useEffect(() => { reload() }, [reload])
  useEffect(() => { reloadRetroEstado() }, [reloadRetroEstado])

  useEffect(() => {
    if (refreshSignal > 0) {
      if (!creating && !salioOpen && !despachadorOpen && !devolucionesListOpen) reload()
      else onDataLoaded?.()
    }
  }, [refreshSignal, creating, salioOpen, despachadorOpen, devolucionesListOpen, reload, onDataLoaded])

  useEffect(() => {
    if (!openSalioMaterialRequest) return
    setCreating(false)
    setSalioMode(openSalioMaterialRequest.mode === 'historial' ? 'historial' : 'registrar')
    setSalioOpen(true)
    onSalioMaterialRequestHandled?.()
  }, [openSalioMaterialRequest, onSalioMaterialRequestHandled])

  const abrirSalioMaterial = (mode = 'registrar', prefillInmediata = null) => {
    setCreating(false)
    setSalioMode(mode === 'historial' ? 'historial' : 'registrar')
    setSalioPrefill(prefillInmediata || null)
    setSalioOpen(true)
  }

  const completarSalidaInmediata = async (entradaResumen) => {
    if (!entradaResumen?.id) return
    setError('')
    try {
      const ent = await api.getEntrada(entradaResumen.id)
      const prefill = buildPrefillSalidaInmediata(ent)
      if (!prefill) {
        setError('No hay líneas disponibles para completar la salida de esta entrada.')
        return
      }
      abrirSalioMaterial('registrar', prefill)
    } catch (err) {
      setError(err.message || 'No se pudo abrir la salida pendiente')
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
        <div>
          <div style={{ fontSize: 'var(--cc-title)', fontWeight: 700 }}>📥 Entradas</div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {puedeRevisar && (
            <button
              type="button"
              data-testid="filtro-rapido-por-revisar"
              style={{
                ...ui.btnSecondary,
                background: filtros.por_revisar === 'si' ? '#fbbf24' : undefined,
                fontWeight: 700,
              }}
              title="Solo entradas por revisar"
              onClick={() => setFiltros((f) => ({
                ...f,
                por_revisar: f.por_revisar === 'si' ? '' : 'si',
              }))}
            >
              ! Por revisar
            </button>
          )}
          {puedeValidarEntsal && (
            <button
              type="button"
              data-testid="filtro-rapido-por-regularizar"
              style={{
                ...ui.btnSecondary,
                background: filtros.por_regularizar === 'si' ? COLOR_POR_REGULARIZAR : undefined,
                color: filtros.por_regularizar === 'si' ? '#fff' : undefined,
                fontWeight: 700,
              }}
              title="Solo entradas por regularizar"
              onClick={() => setFiltros((f) => ({
                ...f,
                por_regularizar: f.por_regularizar === 'si' ? '' : 'si',
              }))}
            >
              Por regularizar
            </button>
          )}
          {puedeValidarEntsal && (
            <button
              type="button"
              data-testid="por-regularizar-abrir"
              style={ui.btnSecondary}
              onClick={() => setPorRegularizarOpen(true)}
              title="Ver y regularizar movimientos marcados"
            >
              Regularizar…
            </button>
          )}
          <button
            type="button"
            style={ui.btnSecondary}
            onClick={() => setFiltrosOpen(true)}
            title="Filtrar entradas"
          >
            🔎 Filtros{filtrosActivos > 0 ? ` (${filtrosActivos})` : ''}
          </button>
          <button
            type="button"
            style={ui.btnSecondary}
            onClick={() => setDevolucionesListOpen(true)}
            title="Ver devoluciones y registrar una nueva"
          >
            ↩️ Devoluciones
          </button>
          {permisos?.crear && (
            <button type="button" style={ui.btnSecondary} onClick={() => setDespachadorOpen(true)}>
              🚚 Despachador
            </button>
          )}
          {puedeEntrada && (
            <button
              type="button"
              data-testid="entrada-registrar-tablet"
              style={ui.btnPrimary}
              onClick={() => setCreating(true)}
            >
              📦 Registrar
            </button>
          )}
        </div>
      </div>

      {error && <div style={{ color: '#dc2626', marginBottom: 12 }}>{error}</div>}

      {puedeToggleSinRestricciones && cfg && (
        <label
          data-testid="config-sin-restricciones"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginBottom: 12, fontWeight: 600, cursor: 'pointer' }}
        >
          <input
            type="checkbox"
            checked={sinRestricciones}
            disabled={cfgBusy}
            onChange={(ev) => setCfgConfirmar({ valor: ev.target.checked })}
          />
          Sin restricciones de consistencia
        </label>
      )}

      <RetroactivoModoBar
        estado={retroEstado}
        modo={modoRegistro}
        onModoChange={setModoRegistro}
        userId={userId}
        contratoId={contratoId}
        onAbrirHabilitaciones={() => setHabModalOpen(true)}
        pendientesCount={pendientesRetro}
        puedeValidar={puedeRevisar}
        onFiltrarPendientes={() => setFiltros((f) => ({
          ...f,
          retroactivo_pendiente: f.retroactivo_pendiente === 'si' ? '' : 'si',
        }))}
      />

      {puedeRevisar && filtros.retroactivo_pendiente === 'si' && seleccionRetro.size > 0 && (
        <div style={{ marginBottom: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            style={{ ...ui.btnPrimary, background: '#c2410c' }}
            data-testid="validar-retroactivo-lote"
            onClick={async () => {
              try {
                await api.validarRetroactivo({ entrada_ids: [...seleccionRetro] })
                setSeleccionRetro(new Set())
                await reload()
                reloadRetroEstado()
              } catch (err) {
                setError(err.message)
              }
            }}
          >
            Validar seleccionados ({seleccionRetro.size})
          </button>
        </div>
      )}

      {lista.length === 0 ? (
        <div style={{ ...ui.card, textAlign: 'center', color: ui.textMuted }}>No hay entradas registradas.</div>
      ) : listaFiltrada.length === 0 ? (
        <div style={{ ...ui.card, textAlign: 'center', color: ui.textMuted }}>
          Ninguna entrada coincide con los filtros.
          {' '}
          <button
            type="button"
            style={{ ...ui.btnSecondary, padding: '4px 10px', fontSize: 'var(--cc-caption)' }}
            onClick={() => setFiltros({ ...EMPTY_ENTRADAS_FILTROS })}
          >
            Limpiar filtros
          </button>
        </div>
      ) : (
        <div style={{ ...ui.card, padding: 0, overflow: 'auto' }} className="cc-almacen-table-scroll">
          <table
            className="cc-almacen-responsive-table"
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              tableLayout: 'auto',
              minWidth: 1180,
            }}
          >
            <thead>
              <tr>
                <th style={{ ...ui.th, width: 118, whiteSpace: 'nowrap' }}>N.º</th>
                <th style={{ ...ui.th, width: 88, whiteSpace: 'nowrap' }}>Fecha</th>
                <th style={{ ...ui.th, width: 72, whiteSpace: 'nowrap' }}>Tipo</th>
                <th style={{ ...ui.th, width: 96, whiteSpace: 'nowrap' }} title="Número de remisión del proveedor / documento de ingreso">
                  N.º remisión
                </th>
                <th style={{ ...ui.th, width: 56, whiteSpace: 'nowrap' }}>OC</th>
                <th style={{ ...ui.th, width: 88, whiteSpace: 'nowrap' }}>Sector</th>
                <th style={{ ...ui.th, minWidth: 240, width: '22%', whiteSpace: 'normal' }}>Insumo</th>
                <ThHelp
                  style={{ ...ui.th, minWidth: 108 }}
                  ayuda="Cantidad que ingresó al almacén en esta línea de la remisión (este insumo puntual)."
                >
                  Recibido
                </ThHelp>
                <ThHelp
                  style={{ ...ui.th, minWidth: 112 }}
                  ayuda="Cuánto de esta línea ya salió a obra en neto: suma de salidas menos las devoluciones registradas."
                >
                  Consumido
                </ThHelp>
                <ThHelp
                  style={{ ...ui.th, minWidth: 118 }}
                  ayuda="Lo que aún queda disponible de esta línea para despachar: Recibido − Consumido."
                >
                  <>Saldo x<br />consumir</>
                </ThHelp>
                <ThHelp
                  style={{ ...ui.th, minWidth: 88 }}
                  ayuda="Qué porcentaje del recibido sigue disponible. Rojo ≤5 %, naranja ≤20 %, normal si es mayor (umbrales de OC en captura configurables por contrato)."
                >
                  % saldo
                </ThHelp>
                <ThHelp
                  style={{ ...ui.th, minWidth: 100 }}
                  ayuda="Cuánto queda pendiente por recibir de la orden de compra después de esta entrada (vista de la OC, no del stock de la línea)."
                >
                  Saldo OC
                </ThHelp>
                <th style={{ ...ui.th, minWidth: 120, whiteSpace: 'normal' }}>Proveedor</th>
                <ThHelp
                  style={{ ...ui.th, minWidth: 108 }}
                  ayuda="Quién registró la entrada. El nombre aparece abreviado; pase el cursor sobre la celda para ver el nombre completo."
                >
                  Usuario
                </ThHelp>
                <th style={{ ...ui.th, width: 40, textAlign: 'center', whiteSpace: 'nowrap' }} title="Por revisar">!</th>
                {verAlertas && <th style={{ ...ui.th, width: 40, textAlign: 'center', whiteSpace: 'nowrap' }}>⚠</th>}
                <th style={{ ...ui.th, width: 44, textAlign: 'center', whiteSpace: 'nowrap' }} title="Trazabilidad">📜</th>
                <th style={{ ...ui.th, width: 72, textAlign: 'center', whiteSpace: 'nowrap' }}>PDF</th>
                {puedeEliminar && <th style={{ ...ui.th, width: 44, textAlign: 'center' }}> </th>}
              </tr>
            </thead>
            <tbody>
              {listaFiltrada.map((e) => {
                const oc = e.almacen_orden_compra || {}
                const tienePdf = Boolean(e.disposicion_pdf_blob_path)
                const und = e.unidad || e.cantidad_recibida_unidad || ''
                const alerta = e.alerta_saldo || 'normal'
                const bg = ALERTA_SALDO_BG[alerta] || ALERTA_SALDO_BG.normal
                const pct = Number(e.porcentaje_saldo_disponible)
                const pctLabel = Number.isFinite(pct)
                  ? `${pct.toLocaleString('es-CO', { maximumFractionDigits: 2 })}%`
                  : '—'
                const rowKey = e.entrada_item_id != null ? `ei-${e.entrada_item_id}` : `ent-${e.id}`
                const tdAlert = bg !== 'transparent' ? { ...ui.td, background: bg } : ui.td
                const usuarioFull = e.usuario_nombre || ''
                return (
                  <tr
                    key={rowKey}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setDetalleId(e.id)}
                    title="Ver resumen"
                  >
                    <td style={{ ...tdAlert, fontWeight: 700 }} data-label="N.º">
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                        {puedeRevisar && filtros.retroactivo_pendiente === 'si' && (e.marca_retroactivo || (e.es_retroactivo && !e.retroactivo_validado_at)) && (
                          <label onClick={(ev) => ev.stopPropagation()} style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 600 }}>
                            <input
                              type="checkbox"
                              checked={seleccionRetro.has(e.id)}
                              onChange={() => {
                                setSeleccionRetro((prev) => {
                                  const next = new Set(prev)
                                  if (next.has(e.id)) next.delete(e.id)
                                  else next.add(e.id)
                                  return next
                                })
                              }}
                            />
                            Validar
                          </label>
                        )}
                        <span>{formatEntradaNumero(e)}</span>
                        {e.salida_inmediata_pendiente && (
                          <button
                            type="button"
                            data-testid="entrada-salida-pendiente-btn"
                            title="Completar salida inmediata pendiente"
                            style={{
                              ...ui.btnSecondary,
                              padding: '2px 8px',
                              fontSize: '0.7rem',
                              fontWeight: 800,
                              background: '#fef3c7',
                              color: '#78350f',
                              borderColor: '#f59e0b',
                            }}
                            onClick={(ev) => {
                              ev.stopPropagation()
                              void completarSalidaInmediata(e)
                            }}
                          >
                            ⚡ Salida pendiente
                          </button>
                        )}
                      </div>
                    </td>
                    <td style={tdAlert} data-label="Fecha">
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <span>{fmtFechaAlmacenSolo(e.fecha_entrada)}</span>
                        <BadgeRetroactivo row={e} />
                      </div>
                    </td>
                    <td style={tdAlert} data-label="Tipo">{TIPO_LABEL[e.tipo] || e.tipo || 'Recibo'}</td>
                    <td style={tdAlert} data-label="Remisión">
                      {e.numero_documento
                        || [
                          (e.tiene_remision || e.remision_nombre) ? '📄' : null,
                          (e.tiene_material_foto || e.material_foto_nombre) ? '📷' : null,
                        ].filter(Boolean).join(' ')
                        || '—'}
                    </td>
                    <td style={tdAlert} data-label="OC">#{oc.numero_oc || '—'}</td>
                    <td style={tdAlert} data-label="Sector">{e.pk_id || '—'}</td>
                    <td
                      style={{
                        ...tdAlert,
                        whiteSpace: 'normal',
                        wordBreak: 'break-word',
                        overflowWrap: 'anywhere',
                        lineHeight: 1.3,
                      }}
                      data-label="Insumo"
                    >
                      {e.material_descripcion || e.insumo_label || '—'}
                    </td>
                    <td style={tdAlert} data-label="Recibido" title={formatEntradaCantidadGrilla(e)}>
                      {formatEntradaCantidadGrilla(e)}
                    </td>
                    <td style={{ ...tdAlert, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }} data-label="Consumido">
                      {`${fmtCant(e.consumido ?? e.cantidad_despachada)} ${und}`.trim()}
                    </td>
                    <td style={{ ...tdAlert, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }} data-label="Saldo x consumir">
                      {`${fmtCant(e.saldo_por_consumir ?? e.saldo_disponible)} ${und}`.trim()}
                    </td>
                    <td style={{ ...tdAlert, textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }} data-label="% saldo">
                      {pctLabel}
                    </td>
                    <td style={tdAlert} data-label="Saldo OC" title={formatEntradaSaldoOcDespuesGrilla(e)}>
                      {formatEntradaSaldoOcDespuesGrilla(e)}
                    </td>
                    <td style={{ ...tdAlert, whiteSpace: 'normal', wordBreak: 'break-word' }} data-label="Proveedor">
                      {e.proveedor_nombre || '—'}
                    </td>
                    <td style={tdAlert} data-label="Usuario" title={usuarioFull || undefined}>
                      {nombreUsuarioCorto(usuarioFull)}
                    </td>
                    <td
                      style={{ ...tdAlert, textAlign: 'center' }}
                      data-label="Por revisar"
                      title={e.por_revisar_motivos || e.alerta_silenciosa_detalle || ''}
                    >
                      {e.por_regularizar && (
                        <span
                          data-testid="entrada-badge-por-regularizar"
                          title={motivosPorRegularizarTexto(e) || 'Por regularizar'}
                          style={{
                            display: 'inline-flex',
                            padding: '0 6px',
                            height: 22,
                            marginRight: (e.por_revisar || e.alerta_silenciosa_codigo) ? 4 : 0,
                            borderRadius: 999,
                            background: COLOR_POR_REGULARIZAR,
                            color: '#fff',
                            fontWeight: 800,
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 11,
                          }}
                        >
                          REG
                        </span>
                      )}
                      {(e.por_revisar || e.alerta_silenciosa_codigo) ? (
                        <span style={{
                          display: 'inline-flex',
                          width: 22,
                          height: 22,
                          borderRadius: 999,
                          background: '#fbbf24',
                          color: '#78350f',
                          fontWeight: 900,
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 12,
                        }}
                        >
                          !
                        </span>
                      ) : (e.por_regularizar ? null : '—')}
                    </td>
                    {verAlertas && (
                      <td style={{ ...tdAlert, textAlign: 'center', color: '#d97706' }} data-label="Alerta" title={e.alerta_silenciosa_detalle || ''}>
                        {e.alerta_silenciosa_detalle ? '⚠' : '—'}
                      </td>
                    )}
                    <td
                      style={{ ...tdAlert, textAlign: 'center' }}
                      data-label="Historial"
                      onClick={(ev) => ev.stopPropagation()}
                    >
                      {e.entrada_item_id != null ? (
                        <AlmacenTrazabilidadButton
                          token={token}
                          theme={t}
                          ui={ui}
                          compact
                          entidadTipo="entrada_item"
                          entidadId={e.entrada_item_id}
                          titulo={`Almacén · Entrada ${formatEntradaNumero(e)} · ${e.material_descripcion || e.insumo_label || `línea ${e.entrada_item_id}`}`}
                        />
                      ) : (
                        <span style={{ color: ui.textMuted }}>—</span>
                      )}
                    </td>
                    <td style={{ ...tdAlert, textAlign: 'center' }} data-label="PDF" onClick={(ev) => ev.stopPropagation()}>
                      {tienePdf && puedePdf ? (
                        <span style={{ display: 'inline-flex', gap: 4 }}>
                          <button
                            type="button"
                            title="Ver PDF POS"
                            aria-label="Ver PDF POS"
                            style={{ ...ui.btnSecondary, padding: '4px 8px', fontSize: 'var(--cc-md)' }}
                            onClick={() => api.openDisposicionPdf(e.id).catch((err) => setError(err.message))}
                          >
                            📄
                          </button>
                          <button
                            type="button"
                            title="Imprimir PDF POS"
                            aria-label="Imprimir PDF POS"
                            style={{ ...ui.btnSecondary, padding: '4px 8px', fontSize: 'var(--cc-md)' }}
                            onClick={() => api.printDisposicionPdf(e.id).catch((err) => setError(err.message))}
                          >
                            🖨️
                          </button>
                        </span>
                      ) : tienePdf && !puedePdf ? (
                        <span
                          title="Requiere permiso Exportar (o Crear) en Entradas y Salidas"
                          style={{ color: ui.textMuted, cursor: 'help' }}
                        >
                          —
                        </span>
                      ) : (
                        <span style={{ color: ui.textMuted }}>—</span>
                      )}
                    </td>
                    {puedeEliminar && (
                      <td style={{ ...tdAlert, textAlign: 'center' }} data-label="Eliminar" onClick={(ev) => ev.stopPropagation()}>
                        <button
                          type="button"
                          title="Eliminar entrada"
                          aria-label="Eliminar entrada"
                          disabled={eliminandoId === e.id}
                          style={{ ...ui.btnSecondary, padding: '4px 8px', fontSize: 'var(--cc-md)', color: '#b91c1c' }}
                          onClick={(ev) => solicitarEliminar(ev, e)}
                        >
                          {eliminandoId === e.id ? '…' : '🗑️'}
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
        <EntradasFiltrosModal
          theme={t}
          filtros={filtros}
          onClose={() => setFiltrosOpen(false)}
          onApply={(next) => {
            setFiltros({ ...EMPTY_ENTRADAS_FILTROS, ...next })
            setFiltrosOpen(false)
          }}
        />
      )}

      {porRegularizarOpen && (
        <PorRegularizarPanel
          api={api}
          ui={ui}
          theme={t}
          puedeRegularizar={puedeValidarEntsal}
          onClose={() => setPorRegularizarOpen(false)}
          onChanged={() => {
            invalidateSalidasCache(permisos?.contratoId)
            reload()
            onSalidaMutated?.()
          }}
        />
      )}

      {cfgConfirmar && (
        <CcConfirmModal
          theme={t}
          tipo="warn"
          titulo="Sin restricciones de consistencia"
          confirmar={cfgConfirmar.valor ? 'Activar' : 'Desactivar'}
          cancelar="Cancelar"
          procesando={cfgBusy}
          onCancel={() => { if (!cfgBusy) setCfgConfirmar(null) }}
          onConfirm={aplicarSinRestricciones}
        >
          {cfgConfirmar.valor
            ? 'Se permitirá registrar entradas y salidas que superen saldos o stock; quedarán marcadas «Por regularizar». ¿Activar?'
            : 'Se volverán a aplicar las validaciones de saldo y stock en entradas y salidas. ¿Desactivar?'}
        </CcConfirmModal>
      )}

      {despachadorOpen && (
        <DespachadorModal
          permisos={permisos}
          token={token}
          contratoId={permisos?.contratoId}
          theme={t}
          onClose={() => setDespachadorOpen(false)}
          onSaved={() => reload()}
        />
      )}

      {devolucionesListOpen && (
        <DevolucionesListModal
          t={t}
          token={token}
          permisos={permisos}
          onClose={() => setDevolucionesListOpen(false)}
          onChanged={() => {
            invalidateSalidasCache(permisos?.contratoId)
            reload()
          }}
        />
      )}

      {creating && (
        <EntradaRegistroTablet
          permisos={permisos}
          theme={t}
          token={token}
          contratoId={permisos?.contratoId}
          modoRegistro={modoRegistro}
          fechaHechoInicial={fechaHechoPersistida}
          onFechaHechoChange={setFechaHechoPersistida}
          onClose={() => setCreating(false)}
          onSaved={() => { reload(); reloadRetroEstado() }}
          onAbrirSalioMaterial={(opts) => {
            abrirSalioMaterial(opts?.mode || 'registrar', opts?.prefillInmediata || null)
          }}
        />
      )}

      {salioOpen && (
        <SalioMaterialPopup
          permisos={permisos}
          theme={t}
          token={token}
          contratoId={permisos?.contratoId}
          initialMode={salioMode}
          refreshSignal={refreshSignal}
          prefillInmediata={salioPrefill}
          modoRegistro={modoRegistro}
          fechaHechoInicial={fechaHechoPersistida}
          onFechaHechoChange={setFechaHechoPersistida}
          onClose={() => {
            setSalioOpen(false)
            setSalioPrefill(null)
            reload()
          }}
          onSaved={() => {
            invalidateSalidasCache(permisos?.contratoId)
            reload()
            reloadRetroEstado()
            onSalidaMutated?.()
          }}
        />
      )}

      {habModalOpen && (
        <RetroactivoHabilitacionesModal
          api={api}
          theme={t}
          onClose={() => {
            setHabModalOpen(false)
            reloadRetroEstado()
          }}
        />
      )}

      {detalleId && (
        <EntradaDetalleModal
          entradaId={detalleId}
          token={token}
          contratoId={permisos?.contratoId}
          theme={t}
          permisos={permisos}
          onClose={() => setDetalleId(null)}
          onCompletarSalidaInmediata={(ent) => {
            setDetalleId(null)
            void completarSalidaInmediata(ent)
          }}
        />
      )}

      {eliminarTarget && (
        <CcConfirmModal
          theme={t}
          tipo="danger"
          titulo="Eliminar entrada"
          confirmar="Eliminar"
          cancelar="Cancelar"
          procesando={eliminandoId === eliminarTarget.id}
          onCancel={() => {
            if (eliminandoId) return
            setEliminarTarget(null)
            setEliminarAviso('')
          }}
          onConfirm={ejecutarEliminar}
        >
          {(() => {
            const nEnt = formatEntradaNumero(eliminarTarget)
            const doc = eliminarTarget.numero_documento ? ` · doc. ${eliminarTarget.numero_documento}` : ''
            return (
              <>
                ¿Eliminar la entrada {nEnt}{doc}?
                <div style={{ marginTop: 10, color: 'inherit', opacity: 0.9 }}>
                  Se revierte el ingreso y el saldo de la orden de compra. Si era el último consecutivo, ese número queda disponible. Si hay salidas que consumen este stock, no se puede eliminar ni anular (quedarían por encima de lo recibido).
                </div>
                {eliminarAviso && (
                  <div style={{ marginTop: 10, color: '#991b1b' }}>{eliminarAviso}</div>
                )}
              </>
            )
          })()}
        </CcConfirmModal>
      )}
    </div>
  )
}
