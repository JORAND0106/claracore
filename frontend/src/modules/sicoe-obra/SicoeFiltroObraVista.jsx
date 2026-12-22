import { useEffect, useMemo, useState } from 'react'
import SicoeFiltroModal from './SicoeFiltroModal'
import {
  sicoeBundleTieneCriteriosUsuario,
  sicoeResumenFiltros,
  sicoeFiltrosActivosKeys,
  sicoeFiltroDef,
  sicoeFiltroChipResumen,
  sicoeFiltroPatchLimpiar,
  sicoeFSicoeVacios,
  sicoeFiltroSnapshot,
} from './sicoeFiltroCatalogo'
import { sicoeResumenCapasValidacion } from './sicoeCapasValidacionCombinacion.js'
import { useClaraViewport } from '../../useClaraViewport'

/**
 * Barra compacta SicoeObra: botón Filtros (modal / bottom sheet) + chips + acciones.
 */
export default function SicoeFiltroObraVista({
  t,
  contratoId,
  token,
  bundleAplicado,
  onBuscar,
  onLimpiar,
  onActualizar,
  actualizarDisabled,
  buscando,
  puedeExportar,
  onExportarExcel,
  exportDisabled,
  puedeVerSubcontratista,
  estadosReporte,
  etiquetasValidacion,
  nivelesDisponibles,
  nivelesCapasFiltro,
  encabezadoPorNivel,
  estiloChipCapa,
  avisoCapasY,
  filtroSubcList,
  pkList = [],
  subcontratistaForzadoId = null,
  busquedaRealizada = false,
  itemLabels = {},
  validacionMasivaPanel = null,
  extraActions = null,
  /** En Cantidades por ítem: chips más sutiles (no cambia funcionalidad). */
  chipsSuaves = false,
  /** ClaraGIS: oculta la barra de botones (el host abre el modal). */
  hideToolbar = false,
  /** ClaraGIS: no renderiza chips fuera del popup (solo modal host). */
  hideChips = false,
  /** ClaraGIS: barra embebida en popup flotante (sin sticky ni margen inferior). */
  compactBar = false,
  /** ClaraGIS: chips en una sola línea con scroll horizontal. */
  chipsUnaLinea = false,
  /** Incrementar para abrir el modal de filtros desde fuera. */
  openModalSignal = 0,
}) {
  const [modalOpen, setModalOpen] = useState(false)
  const { isMobile: vpMobile, isLandscapeMobile } = useClaraViewport()
  const compact = vpMobile || isLandscapeMobile

  useEffect(() => {
    if (openModalSignal > 0) setModalOpen(true)
  }, [openModalSignal])

  const tieneCriterios = useMemo(
    () => sicoeBundleTieneCriteriosUsuario(bundleAplicado),
    [bundleAplicado],
  )

  const resumen = useMemo(() => {
    if (tieneCriterios && !busquedaRealizada) {
      return 'Criterios definidos — pulse Buscar para ver la grilla y el panel.'
    }
    if (!busquedaRealizada || !tieneCriterios) {
      return 'Sin criterios aplicados — abra Filtros, defina criterios y pulse Buscar.'
    }
    return sicoeResumenFiltros(bundleAplicado, itemLabels, encabezadoPorNivel)
  }, [bundleAplicado, itemLabels, encabezadoPorNivel, busquedaRealizada, tieneCriterios])

  const chipsActivos = useMemo(() => {
    if (!tieneCriterios) return []
    const f = bundleAplicado?.fSicoe || {}
    const keys = sicoeFiltrosActivosKeys(f, {
      capasValidacion: bundleAplicado?.capasValidacion,
    })
    const out = []
    for (const key of keys) {
      if (key === '_capas') {
        const capas = bundleAplicado?.capasValidacion || []
        const value = sicoeResumenCapasValidacion(capas, encabezadoPorNivel)
          || `${capas.length} capa${capas.length === 1 ? '' : 's'}`
        out.push({ key: '_capas', label: 'Validación', value })
        continue
      }
      if (key === '_fechas_usuario') {
        out.push({ key: '_fechas_usuario', label: 'Fechas', value: 'Activo' })
        continue
      }
      if (key === 'pk_mapa') {
        out.push({ key: 'pk_mapa', label: 'PK', value: f.pk_label || f.pk_id_id || 'Mapa' })
        continue
      }
      const def = sicoeFiltroDef(key)
      if (!def) continue
      out.push({
        key,
        label: def.label,
        value: sicoeFiltroChipResumen(def, f, itemLabels),
      })
    }
    return out
  }, [bundleAplicado, busquedaRealizada, tieneCriterios, itemLabels])

  const quitarChip = (chipKey) => {
    const f = { ...(bundleAplicado?.fSicoe || sicoeFSicoeVacios()) }
    let capas = [...(bundleAplicado?.capasValidacion || [])]
    let capasOp = bundleAplicado?.capasValidacionOp || 'and'

    if (chipKey === '_capas') {
      capas = []
    } else if (chipKey === '_fechas_usuario') {
      Object.assign(f, {
        ambitoFecha: 'reporte',
        tipoFecha: 'creacion',
        fechaDesde: '',
        fechaHasta: '',
        usuario_id: '',
        usuarioLabel: '',
        usuarioAccion: 'creo',
      })
    } else if (chipKey === 'pk_mapa') {
      f.pk_id_id = ''
      f.pk_label = ''
    } else {
      const def = sicoeFiltroDef(chipKey)
      Object.assign(f, sicoeFiltroPatchLimpiar(def))
    }

    const snap = sicoeFiltroSnapshot({
      fSicoe: f,
      itemsChips: Array.isArray(f.items) ? f.items : [],
      itemsOp: f.itemsOp,
      capasValidacion: capas,
      capasValidacionOp: capasOp,
      q_observacion: f.q_observacion,
      q_nodo: f.q_nodo,
    })
    if (!sicoeBundleTieneCriteriosUsuario(snap)) {
      if (typeof onLimpiar === 'function') onLimpiar()
      return
    }
    if (typeof onBuscar === 'function') onBuscar(snap)
  }

  const btnSec = {
    background: 'transparent',
    border: `1px solid ${t.border}`,
    borderRadius: 6,
    padding: compact ? '10px 14px' : '5px 10px',
    minHeight: compact ? 44 : undefined,
    fontSize: compact ? 'var(--cc-body)' : 'var(--cc-caption)',
    fontWeight: 600,
    color: t.text,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  }

  const chipsEl = (!hideChips && chipsActivos.length > 0) ? (
    <div
      className={`cc-sicoe-filtro-chips${chipsSuaves ? ' cc-sicoe-filtro-chips--suave' : ''}${chipsUnaLinea ? ' cc-sicoe-filtro-chips--una-linea' : ''}`}
      aria-label="Filtros activos"
      style={chipsUnaLinea ? {
        display: 'flex',
        flexWrap: 'nowrap',
        overflowX: 'auto',
        gap: 6,
        marginTop: hideToolbar || compactBar ? 0 : 8,
        paddingBottom: 2,
        WebkitOverflowScrolling: 'touch',
      } : undefined}
    >
      {chipsActivos.map((chip) => (
        <span
          key={chip.key}
          className={`cc-sicoe-filtro-chip${chipsSuaves ? ' cc-sicoe-filtro-chip--suave' : ''}${chipsUnaLinea ? ' cc-sicoe-filtro-chip--compacto' : ''}`}
          style={chipsSuaves ? {
            background: t.bg || 'rgba(148,163,184,0.10)',
            border: `1px solid ${t.border}`,
            color: t.textMuted,
            flexShrink: 0,
          } : {
            background: `${t.primary}18`,
            border: `1px solid ${t.primary}44`,
            color: t.text,
            flexShrink: 0,
            ...(chipsUnaLinea ? { padding: '3px 8px', borderRadius: 8 } : null),
          }}
        >
          <span style={{ color: chipsSuaves ? t.textMuted : t.primary, fontWeight: chipsSuaves ? 600 : 700 }}>{chip.label}:</span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: chipsUnaLinea ? 120 : 160, fontWeight: chipsSuaves ? 500 : 600, color: chipsSuaves ? t.text : undefined }}>{chip.value}</span>
          <button
            type="button"
            aria-label={`Quitar filtro ${chip.label}`}
            onClick={() => quitarChip(chip.key)}
            style={{ color: t.textMuted }}
          >
            ×
          </button>
        </span>
      ))}
    </div>
  ) : null

  return (
    <>
      {!hideToolbar && (
        <div
          className={`cc-sicoe-filtro-bar${compactBar ? ' cc-sicoe-filtro-bar--popup' : ''}`}
          style={{
            background: compactBar ? 'transparent' : t.bgCard,
            border: compactBar ? 'none' : `1px solid ${t.border}`,
            borderRadius: compactBar ? 0 : 10,
            padding: compactBar ? '0' : '10px 12px',
            marginBottom: compactBar ? 0 : 12,
            position: compactBar ? 'static' : 'sticky',
            top: 0,
            zIndex: compactBar ? 'auto' : 10,
          }}
        >
          <div className="cc-sicoe-filtro-bar-actions" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              style={{
                ...btnSec,
                background: t.primary,
                color: '#fff',
                border: 'none',
                fontWeight: 700,
                padding: compact ? '10px 14px' : '6px 14px',
                flexShrink: 0,
              }}
            >
              🔍 Filtros
              {tieneCriterios ? (
                <span style={{ marginLeft: 6, background: '#fff3', borderRadius: 10, padding: '1px 7px', fontSize: 'var(--cc-caption)' }}>
                  {chipsActivos.length || '●'}
                </span>
              ) : null}
            </button>

            <button
              type="button"
              disabled={buscando}
              onClick={() => {
                if (!sicoeBundleTieneCriteriosUsuario(bundleAplicado)) {
                  window.alert('Defina al menos un criterio de búsqueda antes de continuar.')
                  return
                }
                if (typeof onBuscar === 'function') onBuscar(bundleAplicado)
              }}
              title="Ejecutar búsqueda con los criterios actuales (grilla y panel)"
              style={{
                ...btnSec,
                background: t.primary,
                color: '#fff',
                border: 'none',
                fontWeight: 700,
                padding: compact ? '10px 14px' : '6px 14px',
                flexShrink: 0,
                opacity: buscando ? 0.65 : 1,
              }}
            >
              {buscando ? '⏳ Buscando…' : 'Buscar'}
            </button>

            {!compact && (
              <div
                style={{
                  flex: '1 1 200px',
                  minWidth: 0,
                  fontSize: 'var(--cc-caption)',
                  color: t.textMuted,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={resumen}
              >
                <strong style={{ color: t.text }}>Criterios:</strong>{' '}
                {tieneCriterios ? resumen : 'Ninguno'}
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', flexShrink: 0, marginLeft: compact ? 0 : 'auto' }}>
              <button type="button" onClick={onLimpiar} style={{ ...btnSec, color: '#ef4444', borderColor: '#ef444466' }}>
                Limpiar
              </button>
              {typeof onActualizar === 'function' && (
                <button
                  type="button"
                  onClick={onActualizar}
                  disabled={!!actualizarDisabled}
                  title="Recarga grilla y panel con los filtros actuales"
                  style={{ ...btnSec, border: 'none', color: '#94a3b8', opacity: actualizarDisabled ? 0.5 : 0.92 }}
                >
                  {buscando ? '⏳…' : '⟳'}
                </button>
              )}
              {puedeExportar && typeof onExportarExcel === 'function' && (
                <button
                  type="button"
                  className="cc-sicoe-export-desktop"
                  onClick={onExportarExcel}
                  disabled={!!exportDisabled}
                  style={{ ...btnSec, opacity: exportDisabled ? 0.6 : 1 }}
                >
                  ⬇ Excel
                </button>
              )}
              {extraActions}
            </div>
          </div>

          {chipsEl}

          {validacionMasivaPanel}
        </div>
      )}

      {hideToolbar && !hideChips && chipsEl}

      <SicoeFiltroModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        t={t}
        contratoId={contratoId}
        token={token}
        bundleAplicado={bundleAplicado}
        onBuscar={(snap) => {
          if (typeof onBuscar === 'function') onBuscar(snap)
        }}
        onLimpiarAplicado={onLimpiar}
        buscando={buscando}
        puedeVerSubcontratista={puedeVerSubcontratista}
        estadosReporte={estadosReporte}
        etiquetasValidacion={etiquetasValidacion}
        nivelesDisponibles={nivelesDisponibles}
        nivelesCapasFiltro={nivelesCapasFiltro}
        encabezadoPorNivel={encabezadoPorNivel}
        estiloChipCapa={estiloChipCapa}
        avisoCapasY={avisoCapasY}
        filtroSubcList={filtroSubcList}
        pkList={pkList}
        subcontratistaForzadoId={subcontratistaForzadoId}
      />
    </>
  )
}
