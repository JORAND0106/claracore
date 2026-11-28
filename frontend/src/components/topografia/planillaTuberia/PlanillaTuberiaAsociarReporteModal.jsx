/**
 * Popup: Asociar planilla de tubería a un reporte SICOE Obra ya existente.
 * Buscador/autocomplete de reportes existentes (preview Nº & Descripción & Abs).
 * Actualiza fotos y coordenadas; gráfico solo si el reporte aún no tiene.
 * Opcionalmente crea registros seleccionados (checks) en «Sin Asignar Ítem».
 * Esquemas usa OverlayStackProvider (igual que Crear reporte) para quedar delante.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { API_BASE } from '../../../apiBase'
import { OverlayStackProvider } from '../../overlayStack'
import EsquemaEditorModal from '../../esquema/EsquemaEditorModal'
import {
  coordRowsFromSeedTramo,
  seedTramoFromCoordRows,
} from '../../esquema/esquemaTopoCoordsSync'
import {
  CREAR_REPORTE_ESQUEMA_Z_INDEX,
  CREAR_REPORTE_Z_INDEX,
} from './PlanillaTuberiaCrearReporteModal'
import { topoSheetStyles } from '../topoSheetStyles'
import {
  ASOCIAR_POPUP_ANCHO_PX,
  registrosComparacionDesdeReporte,
  reporteTieneGraficosDesdeDetalle,
} from './planillaTuberiaAsociarComparacion'
import {
  filtrarReportesSicoeAutocomplete,
  formatoPreviewReporteSicoe,
  origenKeyLineaAsociarSicoe,
} from './planillaTuberiaUtils'

async function fetchRegistrosReporte(contratoId, token, reporteId) {
  const res = await fetch(
    `${API_BASE}/sicoe-obra/${contratoId}/reportes/${reporteId}?ligero=1`,
    { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
  )
  if (!res.ok) {
    const t = await res.text().catch(() => '')
    throw new Error(t || `No se pudieron cargar ítems del reporte (${res.status})`)
  }
  return res.json()
}

async function fetchReportesBuscar(contratoId, token, params = {}) {
  const q = new URLSearchParams()
  q.set('limit', String(params.limit ?? 100))
  q.set('offset', String(params.offset ?? 0))
  if (params.numero_reporte != null && params.numero_reporte !== '') {
    q.set('numero_reporte', String(params.numero_reporte))
  }
  const res = await fetch(
    `${API_BASE}/sicoe-obra/${contratoId}/reportes/buscar?${q}`,
    { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
  )
  if (!res.ok) {
    const t = await res.text().catch(() => '')
    throw new Error(t || `No se pudieron cargar reportes (${res.status})`)
  }
  const data = await res.json()
  return Array.isArray(data?.reportes) ? data.reportes : (Array.isArray(data) ? data : [])
}

function mergeReportes(prev, extra) {
  const map = new Map()
  for (const r of [...(prev || []), ...(extra || [])]) {
    if (!r || r.id == null) continue
    map.set(String(r.id), r)
  }
  return Array.from(map.values()).sort(
    (a, b) => Number(b.numero_reporte || 0) - Number(a.numero_reporte || 0),
  )
}

export default function PlanillaTuberiaAsociarReporteModal({
  open,
  onClose,
  onAsociado,
  contratoId,
  token,
  planilla,
  absInicioDefault,
  absFinalDefault,
  lineasPreview = [],
  apiAsociar,
  ui,
  logoUrl,
  contratoMeta,
  coordsWgs84Inicio = null,
  coordsWgs84Fin = null,
  seedTramoGk = null,
  /** Sync Inicio/Fin de la tabla del esquema → planilla. */
  onTramoCoordsChange = null,
}) {
  const [reportes, setReportes] = useState([])
  const [cargandoLista, setCargandoLista] = useState(false)
  const [query, setQuery] = useState('')
  const [listOpen, setListOpen] = useState(false)
  const [highlight, setHighlight] = useState(-1)
  const [selected, setSelected] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [esquemaOpen, setEsquemaOpen] = useState(false)
  const [esquemaDataUri, setEsquemaDataUri] = useState(null)
  const [esquemaCalcAdjuntos, setEsquemaCalcAdjuntos] = useState([])
  /** Orígenes marcados para crear en Sin Asignar Ítem (desmarcados por defecto). */
  const [origenesSel, setOrigenesSel] = useState(() => new Set())
  /** Filas de comparación (ítems cobrados en el reporte seleccionado). */
  const [regsComparacion, setRegsComparacion] = useState([])
  const [cargandoRegs, setCargandoRegs] = useState(false)
  const [errRegs, setErrRegs] = useState('')
  /** Reporte elegido ya tiene gráfico(s) en algún registro → esquema no obligatorio. */
  const [reporteTieneGraficos, setReporteTieneGraficos] = useState(false)
  const wrapRef = useRef(null)
  const pickingRef = useRef(false)
  const reactId = useId()
  const listId = `cc-topo-asociar-rep-${String(reactId).replace(/:/g, '')}`
  const sheet = useMemo(() => topoSheetStyles(ui?.t || ui), [ui])

  useEffect(() => {
    if (!open) return
    setErr('')
    setQuery('')
    setSelected(null)
    setListOpen(false)
    setHighlight(-1)
    setEsquemaOpen(false)
    setEsquemaDataUri(null)
    setEsquemaCalcAdjuntos([])
    setReportes([])
    setOrigenesSel(new Set())
    setRegsComparacion([])
    setReporteTieneGraficos(false)
    setErrRegs('')
    setCargandoRegs(false)
  }, [open, planilla?.id])

  // Tabla de comparación: se actualiza al elegir otro reporte (mismo endpoint SICOE Obra).
  useEffect(() => {
    if (!open || !contratoId || !token || selected?.id == null) {
      setRegsComparacion([])
      setReporteTieneGraficos(false)
      setErrRegs('')
      setCargandoRegs(false)
      return undefined
    }
    let cancelled = false
    setCargandoRegs(true)
    setErrRegs('')
    setReporteTieneGraficos(false)
    ;(async () => {
      try {
        const data = await fetchRegistrosReporte(contratoId, token, selected.id)
        if (!cancelled) {
          setRegsComparacion(registrosComparacionDesdeReporte(data))
          setReporteTieneGraficos(reporteTieneGraficosDesdeDetalle(data))
        }
      } catch (e) {
        if (!cancelled) {
          setRegsComparacion([])
          setReporteTieneGraficos(false)
          setErrRegs(e?.message || 'No se pudieron cargar los ítems del reporte')
        }
      } finally {
        if (!cancelled) setCargandoRegs(false)
      }
    })()
    return () => { cancelled = true }
  }, [open, contratoId, token, selected?.id])

  // Carga inicial de reportes existentes (SICOE Obra).
  useEffect(() => {
    if (!open || !contratoId || !token) return undefined
    let cancelled = false
    setCargandoLista(true)
    ;(async () => {
      try {
        const lista = await fetchReportesBuscar(contratoId, token, { limit: 100, offset: 0 })
        if (!cancelled) setReportes(lista)
      } catch (e) {
        if (!cancelled) {
          setErr(e?.message || 'No se pudieron cargar los reportes SICOE')
          setReportes([])
        }
      } finally {
        if (!cancelled) setCargandoLista(false)
      }
    })()
    return () => { cancelled = true }
  }, [open, contratoId, token])

  // Si digita un número exacto que no está en la página cargada, consultar por Nº.
  useEffect(() => {
    if (!open || !contratoId || !token) return undefined
    const raw = String(query || '').trim()
    if (!/^\d+$/.test(raw)) return undefined
    const num = Number(raw)
    if (!Number.isFinite(num) || num <= 0) return undefined
    let cancelled = false
    const t = window.setTimeout(() => {
      ;(async () => {
        try {
          const extra = await fetchReportesBuscar(contratoId, token, {
            limit: 10,
            numero_reporte: num,
          })
          if (cancelled || !extra.length) return
          setReportes((prev) => {
            if (prev.some((r) => Number(r.numero_reporte) === num)) return prev
            return mergeReportes(prev, extra)
          })
        } catch {
          /* ignore — el listado base sigue disponible */
        }
      })()
    }, 280)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [open, contratoId, token, query])

  const filtrados = useMemo(
    () => filtrarReportesSicoeAutocomplete(reportes, query, 40),
    [reportes, query],
  )

  useEffect(() => {
    setHighlight(-1)
  }, [query, listOpen])

  useEffect(() => {
    if (!listOpen) return undefined
    const onDoc = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setListOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [listOpen])

  const mapLocation = useMemo(() => {
    const ini = coordsWgs84Inicio && typeof coordsWgs84Inicio === 'object' ? coordsWgs84Inicio : null
    const fin = coordsWgs84Fin && typeof coordsWgs84Fin === 'object' ? coordsWgs84Fin : null
    const latIni = Number(ini?.lat ?? ini?.latitude)
    const lngIni = Number(ini?.lng ?? ini?.lon ?? ini?.longitude)
    const latFin = Number(fin?.lat ?? fin?.latitude)
    const lngFin = Number(fin?.lng ?? fin?.lon ?? fin?.longitude)
    const out = {
      lat: Number.isFinite(latIni) ? latIni : undefined,
      lng: Number.isFinite(lngIni) ? lngIni : undefined,
      pkId: planilla?.pk_id || '',
      absInicio: absInicioDefault,
      absFinal: absFinalDefault,
    }
    if (Number.isFinite(latIni) && Number.isFinite(lngIni)) {
      out.tramoInicio = { lat: latIni, lng: lngIni, label: 'Inicio' }
    }
    if (Number.isFinite(latFin) && Number.isFinite(lngFin)) {
      out.tramoFin = { lat: latFin, lng: lngFin, label: 'Fin' }
    }
    return out
  }, [coordsWgs84Inicio, coordsWgs84Fin, planilla?.pk_id, absInicioDefault, absFinalDefault])

  const seedTramo = useMemo(() => {
    const s = seedTramoGk && typeof seedTramoGk === 'object' ? seedTramoGk : null
    if (!s) return null
    const nIni = Number(s.norteIni ?? s.norte_abs_inicial)
    const eIni = Number(s.esteIni ?? s.este_abs_inicial)
    const nFin = Number(s.norteFin ?? s.norte_abs_final)
    const eFin = Number(s.esteFin ?? s.este_abs_final)
    if (![nIni, eIni, nFin, eFin].every(Number.isFinite)) return null
    return { norteIni: nIni, esteIni: eIni, norteFin: nFin, esteFin: eFin }
  }, [seedTramoGk])

  const initialCoordRows = useMemo(
    () => coordRowsFromSeedTramo(seedTramo),
    [seedTramo],
  )

  const pick = (rep) => {
    if (!rep) return
    pickingRef.current = true
    setSelected(rep)
    setQuery(formatoPreviewReporteSicoe(rep))
    setListOpen(false)
    setHighlight(-1)
    setErr('')
    window.setTimeout(() => { pickingRef.current = false }, 0)
  }

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      if (listOpen) { e.preventDefault(); setListOpen(false); setHighlight(-1) }
      return
    }
    if (!listOpen && (e.key === 'ArrowDown' || e.key === 'Enter')) {
      setListOpen(true)
      return
    }
    if (!listOpen || !filtrados.length) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlight((h) => (h + 1) % filtrados.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlight((h) => (h <= 0 ? filtrados.length - 1 : h - 1))
    } else if (e.key === 'Enter' && highlight >= 0) {
      e.preventDefault()
      pick(filtrados[highlight])
    }
  }

  const esquemaListo = Boolean(esquemaDataUri)
  const esquemaRequerido = !reporteTieneGraficos
  const esquemaOk = !esquemaRequerido || esquemaListo
  const reporteOk = selected?.id != null && selected?.numero_reporte != null
  const puedeAsociar = esquemaOk && reporteOk && !cargandoRegs
  const nSeleccionados = origenesSel.size

  const toggleOrigen = (key) => {
    if (!key) return
    setOrigenesSel((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const asociar = async () => {
    if (!puedeAsociar || busy) return
    setBusy(true)
    setErr('')
    try {
      const payload = {
        reporte_id: Number(selected.id),
        numero_reporte: Number(selected.numero_reporte),
      }
      // Solo enviar esquema si el reporte aún no tiene gráfico (o el usuario generó uno).
      if (esquemaDataUri && !reporteTieneGraficos) {
        payload.esquema_data_uri = esquemaDataUri
        if (esquemaCalcAdjuntos.length) {
          payload.esquema_calc_adjuntos = esquemaCalcAdjuntos.map((a) => ({
            nombre: a.nombre,
            mime_type: a.mime,
            data_uri: a.dataUri,
            kind: a.kind,
            origen: a.origen,
          }))
        }
      }
      const res = await apiAsociar?.({
        ...payload,
        origenes_seleccionados: Array.from(origenesSel),
      })
      onAsociado?.(res)
      onClose?.()
    } catch (e) {
      const msg = e?.message || (typeof e === 'string' ? e : 'No se pudo asociar al reporte')
      setErr(msg)
    } finally {
      setBusy(false)
    }
  }

  if (!open) return null

  const cellBorder = `1px solid ${ui?.border || '#cbd5e1'}`
  const logoSrc = logoUrl || null
  const inputStyle = {
    width: '100%',
    boxSizing: 'border-box',
    padding: '8px 10px',
    borderRadius: 8,
    border: `1px solid ${ui?.border || '#cbd5e1'}`,
    background: ui?.inputBg || '#fff',
    fontSize: 'var(--cc-sm)',
    color: ui?.text || '#0f172a',
  }

  const overlay = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Asociar a reporte SICOE Obra"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: CREAR_REPORTE_Z_INDEX,
        background: 'rgba(15,23,42,0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
      onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose?.() }}
    >
      <div
        data-asociar-reporte-popup
        style={{
          width: `min(${ASOCIAR_POPUP_ANCHO_PX}px, 100%)`,
          maxHeight: '92vh',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          background: ui?.cardBg || '#fff',
          borderRadius: 12,
          border: `1px solid ${ui?.border || '#e2e8f0'}`,
          boxShadow: '0 24px 64px rgba(0,0,0,0.28)',
          color: ui?.text || '#0f172a',
        }}
      >
        <div style={{ padding: 14, borderBottom: `1px solid ${ui?.border || '#e2e8f0'}` }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              <tr>
                <td style={{
                  width: 72, border: cellBorder, padding: 6, textAlign: 'center',
                  background: ui?.inputBg || ui?.cardBg || '#f8fafc',
                }}
                >
                  {logoSrc ? (
                    <img src={logoSrc} alt="Logo" style={{ maxHeight: 44, maxWidth: 64, objectFit: 'contain' }} />
                  ) : (
                    <div style={{ fontSize: 9, fontWeight: 700, color: ui?.textMuted || '#64748b' }}>LOGO</div>
                  )}
                </td>
                <td style={{ border: cellBorder, padding: '8px 10px', textAlign: 'center' }}>
                  <div style={{ fontWeight: 800, fontSize: 'var(--cc-md)' }}>
                    Asociar a reporte existente
                  </div>
                  <div style={{ fontSize: 'var(--cc-xs)', color: ui?.textMuted || '#64748b', marginTop: 2 }}>
                    Planilla de tubería · coords/fotos/gráfico + ítems opcionales
                  </div>
                </td>
                <td style={{
                  width: '28%', border: cellBorder, padding: '6px 8px',
                  fontSize: 'var(--cc-xxs)', color: ui?.textMuted || '#475569', textAlign: 'right',
                }}
                >
                  <div style={{ fontWeight: 700, color: ui?.text || '#0f172a' }}>INF-ING - TOP - SICOE</div>
                  <div>{contratoMeta?.numero || `Contrato ${contratoId}`}</div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div
          data-asociar-reporte-body
          style={{
            padding: 16,
            display: 'grid',
            gridTemplateColumns: 'minmax(280px, 1fr) minmax(280px, 1.15fr)',
            gap: 16,
            alignItems: 'stretch',
            minHeight: 0,
            flex: 1,
            overflow: 'auto',
          }}
        >
          <style>{`
            @media (max-width: 900px) {
              [data-asociar-reporte-body] {
                grid-template-columns: 1fr !important;
              }
            }
          `}</style>

          {/* Zona asociación */}
          <div
            data-asociar-zona-asociacion
            style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}
          >
          <div style={{
            background: ui?.accentSoft || 'rgba(37, 99, 235, 0.12)',
            border: `1px solid ${ui?.accent || '#2563eb'}55`,
            borderRadius: 8,
            padding: '10px 12px',
            fontSize: 'var(--cc-xs)',
            color: ui?.text || '#0f172a',
            lineHeight: 1.45,
          }}
          >
            Busque y seleccione un reporte existente de SICOE Obra. Al asociar
            se vinculará la planilla <strong>{planilla?.nombre || '—'}</strong>,
            se reemplazarán coordenadas y se actualizarán fotos.
            {' '}Si el reporte aún no tiene gráfico, deberá generar el esquema del tramo;
            si ya tiene, los ítems nuevos se vinculan a ese gráfico sin modificarlo.
            {' '}Opcionalmente marque líneas abajo para crearlas en
            {' '}<strong>Sin Asignar Ítem</strong> (permite duplicar si ya existían).
            {' '}Sin checks solo se adjuntan coords/fotos (y el gráfico solo si hace falta).
            {' '}Mientras la planilla no esté validada por interventoría, al Guardar se sincronizan
            las cantidades del resumen/descuentos al reporte (las casillas en SICOE siguen editables).
            {' '}A la derecha ve los ítems ya cobrados en el reporte (solo lectura).
          </div>

          <div ref={wrapRef} style={{ position: 'relative' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontWeight: 700, fontSize: 'var(--cc-sm)' }}>
                Reporte SICOE Obra *
              </span>
              <input
                type="search"
                autoComplete="off"
                spellCheck={false}
                disabled={busy || cargandoLista}
                placeholder={
                  cargandoLista
                    ? 'Cargando reportes…'
                    : 'Buscar por Nº, descripción o abscisa…'
                }
                value={query}
                data-asociar-numero-reporte
                data-asociar-reporte-buscar
                aria-autocomplete="list"
                aria-expanded={listOpen}
                aria-controls={listId}
                style={inputStyle}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setListOpen(true)
                  if (selected) setSelected(null)
                }}
                onFocus={() => setListOpen(true)}
                onBlur={() => {
                  if (pickingRef.current) return
                  // Mantener lista un instante para permitir click
                }}
                onKeyDown={onKeyDown}
              />
            </label>
            {listOpen && (
              <ul
                id={listId}
                role="listbox"
                data-asociar-reporte-sugerencias
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: '100%',
                  marginTop: 4,
                  maxHeight: 240,
                  overflow: 'auto',
                  listStyle: 'none',
                  padding: 4,
                  margin: 0,
                  zIndex: 5,
                  background: ui?.cardBg || '#fff',
                  border: `1px solid ${ui?.border || '#e2e8f0'}`,
                  borderRadius: 8,
                  boxShadow: '0 8px 24px rgba(15,23,42,0.14)',
                }}
              >
                {filtrados.length === 0 ? (
                  <li style={{
                    padding: '8px 10px',
                    fontSize: 'var(--cc-xs)',
                    color: ui?.textMuted || '#64748b',
                  }}
                  >
                    {cargandoLista
                      ? 'Cargando…'
                      : (query.trim()
                        ? 'Sin coincidencias — verifique que el reporte exista en SICOE Obra'
                        : 'Escriba para filtrar reportes existentes')}
                  </li>
                ) : filtrados.map((rep, idx) => {
                  const label = formatoPreviewReporteSicoe(rep)
                  const active = idx === highlight
                    || (selected && String(selected.id) === String(rep.id))
                  return (
                    <li
                      key={rep.id}
                      role="option"
                      aria-selected={active}
                      data-asociar-reporte-opcion
                      data-numero-reporte={rep.numero_reporte}
                      onMouseDown={(e) => { e.preventDefault(); pick(rep) }}
                      onMouseEnter={() => setHighlight(idx)}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 6,
                        cursor: 'pointer',
                        fontSize: 'var(--cc-xs)',
                        lineHeight: 1.35,
                        background: active ? (ui?.accentSoft || '#eff6ff') : 'transparent',
                        color: ui?.text || '#0f172a',
                        fontWeight: selected && String(selected.id) === String(rep.id) ? 700 : 500,
                      }}
                    >
                      {label}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          {selected && (
            <div
              data-asociar-reporte-seleccionado
              style={{
                background: 'rgba(4, 120, 87, 0.12)',
                border: '1px solid rgba(4, 120, 87, 0.35)',
                borderRadius: 8,
                padding: '8px 10px',
                fontSize: 'var(--cc-xs)',
                color: 'var(--cc-color-success)',
                lineHeight: 1.4,
              }}
            >
              <strong>Seleccionado:</strong>{' '}
              {formatoPreviewReporteSicoe(selected)}
            </div>
          )}

          <div data-asociar-esquema-bloque>
            <div style={{ fontWeight: 700, fontSize: 'var(--cc-sm)', marginBottom: 6 }}>
              Esquema del tramo{esquemaRequerido ? ' *' : ''}
            </div>
            {reporteTieneGraficos ? (
              <div
                data-asociar-esquema-reutilizado
                style={{
                  marginTop: 2,
                  fontSize: 'var(--cc-xs)',
                  color: 'var(--cc-color-success)',
                  lineHeight: 1.4,
                  background: 'rgba(4, 120, 87, 0.10)',
                  border: '1px solid rgba(4, 120, 87, 0.30)',
                  borderRadius: 8,
                  padding: '8px 10px',
                }}
              >
                El reporte ya tiene gráfico(s). No es necesario generar un esquema:
                los ítems nuevos se vincularán a los gráficos existentes sin modificarlos.
              </div>
            ) : (
              <>
                <button
                  type="button"
                  data-asociar-esquema-btn
                  onClick={() => setEsquemaOpen(true)}
                  style={{
                    padding: '8px 12px',
                    borderRadius: 8,
                    border: `1px solid ${esquemaListo ? 'var(--cc-color-success)' : (ui?.border || '#cbd5e1')}`,
                    background: esquemaListo
                      ? 'rgba(4, 120, 87, 0.12)'
                      : (ui?.accentSoft || 'rgba(37, 99, 235, 0.12)'),
                    color: esquemaListo ? 'var(--cc-color-success)' : (ui?.accent || '#2563eb'),
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {esquemaListo ? 'Esquema listo — editar' : 'Generar / adjuntar esquema'}
                </button>
                {!esquemaListo && (
                  <div
                    data-asociar-esquema-obligatorio
                    style={{ marginTop: 6, fontSize: 'var(--cc-xs)', color: '#b45309' }}
                  >
                    Obligatorio para actualizar el gráfico del reporte.
                  </div>
                )}
              </>
            )}
          </div>

          {lineasPreview.length > 0 && (
            <div data-asociar-cantidades-tabla>
              <div style={{
                fontSize: 'var(--cc-sm)',
                fontWeight: 700,
                color: ui?.text || '#0f172a',
                marginBottom: 6,
              }}
              >
                Cantidades a enviar (opcional)
                <span style={{
                  fontWeight: 500,
                  color: ui?.textMuted || '#64748b',
                  marginLeft: 8,
                }}
                >
                  {nSeleccionados} de {lineasPreview.length} seleccionada(s) → Sin Asignar Ítem
                </span>
              </div>
              <div style={{
                maxHeight: 220,
                overflow: 'auto',
                border: `1px solid ${ui?.border || '#e2e8f0'}`,
                borderRadius: 8,
              }}
              >
                <table style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  fontSize: 'var(--cc-xs)',
                }}
                >
                  <thead>
                    <tr style={{ background: ui?.inputBg || ui?.cardBg || '#f8fafc', position: 'sticky', top: 0 }}>
                      <th style={{
                        width: 36, padding: '6px 8px', textAlign: 'center',
                        borderBottom: `1px solid ${ui?.border || '#e2e8f0'}`,
                      }}
                      >
                        <span className="sr-only">Enviar</span>
                      </th>
                      <th style={{
                        padding: '6px 8px', textAlign: 'left',
                        borderBottom: `1px solid ${ui?.border || '#e2e8f0'}`,
                      }}
                      >
                        Ítem
                      </th>
                      <th style={{
                        padding: '6px 8px', textAlign: 'left', width: 56,
                        borderBottom: `1px solid ${ui?.border || '#e2e8f0'}`,
                      }}
                      >
                        Und
                      </th>
                      <th style={{
                        padding: '6px 8px', textAlign: 'right', width: 72,
                        borderBottom: `1px solid ${ui?.border || '#e2e8f0'}`,
                      }}
                      >
                        Cant.
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {lineasPreview.map((l) => {
                      const key = origenKeyLineaAsociarSicoe(l)
                      const checked = origenesSel.has(key)
                      return (
                        <tr
                          key={key}
                          data-asociar-linea-origen={key}
                          style={{ background: checked ? (ui?.accentSoft || 'rgba(37, 99, 235, 0.12)') : 'transparent' }}
                        >
                          <td style={{
                            padding: '5px 8px', textAlign: 'center',
                            borderBottom: `1px solid ${ui?.border || '#f1f5f9'}`,
                          }}
                          >
                            <input
                              type="checkbox"
                              data-asociar-linea-check
                              checked={checked}
                              disabled={busy}
                              onChange={() => toggleOrigen(key)}
                              aria-label={`Enviar ${l.nombre || l.codigo} a Sin Asignar Ítem`}
                            />
                          </td>
                          <td style={{
                            padding: '5px 8px',
                            borderBottom: `1px solid ${ui?.border || '#f1f5f9'}`,
                            color: ui?.text || '#0f172a',
                          }}
                          >
                            {l.nombre || l.codigo}
                          </td>
                          <td style={{
                            padding: '5px 8px',
                            borderBottom: `1px solid ${ui?.border || '#f1f5f9'}`,
                            color: ui?.textMuted || '#64748b',
                          }}
                          >
                            {l.unidad || '—'}
                          </td>
                          <td style={{
                            padding: '5px 8px', textAlign: 'right',
                            borderBottom: `1px solid ${ui?.border || '#f1f5f9'}`,
                            fontVariantNumeric: 'tabular-nums',
                          }}
                          >
                            {l.cantidad != null ? l.cantidad : '—'}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div style={{
                marginTop: 6,
                fontSize: 'var(--cc-xxs)',
                color: ui?.textMuted || '#64748b',
              }}
              >
                Desmarcadas por defecto. Coords y fotos se envían siempre; el gráfico solo si el reporte aún no tiene.
              </div>
            </div>
          )}
          </div>

          {/* Zona comparación — ítems cobrados en el reporte seleccionado */}
          <div
            data-asociar-zona-comparacion
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              minWidth: 0,
              minHeight: 200,
              border: `1px solid ${ui?.border || '#e2e8f0'}`,
              borderRadius: 10,
              padding: 10,
              background: ui?.inputBg || '#f8fafc',
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 'var(--cc-sm)', color: ui?.text || '#0f172a' }}>
              Ítems cobrados en el reporte
              {selected?.numero_reporte != null && (
                <span style={{
                  fontWeight: 500,
                  color: ui?.textMuted || '#64748b',
                  marginLeft: 8,
                  fontSize: 'var(--cc-xs)',
                }}
                >
                  Nº {selected.numero_reporte}
                  {regsComparacion.length > 0 ? ` · ${regsComparacion.length} registro(s)` : ''}
                </span>
              )}
            </div>
            <div style={{
              fontSize: 'var(--cc-xxs)',
              color: ui?.textMuted || '#64748b',
              lineHeight: 1.35,
            }}
            >
              Solo lectura · mismos datos/formatos de SICOE Obra (dims 3 dec., cantidad dinámica 2/3).
              Se actualiza al cambiar el reporte.
            </div>
            {!selected && (
              <div
                data-asociar-comparacion-vacio
                style={{
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 'var(--cc-xs)',
                  color: ui?.textMuted || '#64748b',
                  padding: 16,
                  textAlign: 'center',
                }}
              >
                Seleccione un reporte para ver sus ítems cobrados.
              </div>
            )}
            {selected && cargandoRegs && (
              <div data-asociar-comparacion-loading style={{
                fontSize: 'var(--cc-xs)', color: ui?.textMuted || '#64748b', padding: 12,
              }}
              >
                Cargando ítems del reporte…
              </div>
            )}
            {selected && errRegs && (
              <div data-asociar-comparacion-error style={{
                color: 'var(--cc-color-danger)',
                background: 'rgba(220, 38, 38, 0.12)',
                border: '1px solid rgba(220, 38, 38, 0.35)',
                borderRadius: 8,
                padding: 8, fontSize: 'var(--cc-xs)',
              }}
              >
                {errRegs}
              </div>
            )}
            {selected && !cargandoRegs && !errRegs && (
              <div
                data-asociar-comparacion-tabla
                style={{
                  ...sheet.sheetWrap,
                  flex: 1,
                  maxHeight: 'min(420px, 50vh)',
                  minHeight: 120,
                }}
              >
                {regsComparacion.length === 0 ? (
                  <div style={{
                    padding: 14,
                    fontSize: 'var(--cc-xs)',
                    color: ui?.textMuted || '#64748b',
                  }}
                  >
                    Este reporte no tiene registros cobrados.
                  </div>
                ) : (
                  <table style={{ ...sheet.sheetTable, tableLayout: 'auto' }}>
                    <thead>
                      <tr>
                        <th style={sheet.th}>Ítem</th>
                        <th style={{ ...sheet.th, minWidth: 120 }}>Descripción / Obs.</th>
                        <th style={sheet.th}>Und</th>
                        <th style={{ ...sheet.th, textAlign: 'right' }}>Long</th>
                        <th style={{ ...sheet.th, textAlign: 'right' }}>Ancho</th>
                        <th style={{ ...sheet.th, textAlign: 'right' }}>Espesor</th>
                        <th style={{ ...sheet.th, textAlign: 'right' }}>Cantidad</th>
                      </tr>
                    </thead>
                    <tbody>
                      {regsComparacion.map((row) => (
                        <tr key={row.key} data-asociar-comparacion-fila={row.key}>
                          <td style={{ ...sheet.td, fontWeight: 700, whiteSpace: 'nowrap' }}>{row.item}</td>
                          <td
                            style={{ ...sheet.td, maxWidth: 220 }}
                            title={row.descripcion}
                          >
                            <div style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            >
                              {row.descripcion}
                            </div>
                          </td>
                          <td style={{ ...sheet.td, color: sheet.textMuted }}>{row.unidad}</td>
                          <td style={{
                            ...sheet.td, textAlign: 'right', fontVariantNumeric: 'tabular-nums',
                          }}
                          >
                            {row.longitud}
                          </td>
                          <td style={{
                            ...sheet.td, textAlign: 'right', fontVariantNumeric: 'tabular-nums',
                          }}
                          >
                            {row.ancho}
                          </td>
                          <td style={{
                            ...sheet.td, textAlign: 'right', fontVariantNumeric: 'tabular-nums',
                          }}
                          >
                            {row.espesor}
                          </td>
                          <td style={{
                            ...sheet.td, textAlign: 'right', fontWeight: 700,
                            fontVariantNumeric: 'tabular-nums',
                          }}
                          >
                            {row.cantidad}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        </div>

        <div style={{
          padding: '12px 16px',
          borderTop: `1px solid ${ui?.border || '#e2e8f0'}`,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          flexShrink: 0,
        }}
        >
          {err && (
            <div style={{
              color: 'var(--cc-color-danger)',
              background: 'rgba(220, 38, 38, 0.12)',
              border: '1px solid rgba(220, 38, 38, 0.35)',
              borderRadius: 8,
              padding: 8, fontSize: 'var(--cc-sm)',
            }}
            >
              {err}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              style={{
                padding: '8px 14px', borderRadius: 8,
                border: `1px solid ${ui?.border || '#cbd5e1'}`,
                background: ui?.cardBg || '#fff',
                color: ui?.text || '#0f172a',
                cursor: 'pointer', fontWeight: 600,
              }}
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={busy || !puedeAsociar}
              onClick={asociar}
              data-asociar-reporte-submit
              title={
                !reporteOk
                  ? 'Seleccione un reporte existente de la lista'
                  : (cargandoRegs
                    ? 'Cargando ítems del reporte…'
                    : (esquemaRequerido && !esquemaListo
                      ? 'Genere y guarde el esquema del tramo primero'
                      : undefined))
              }
              style={{
                padding: '8px 14px', borderRadius: 8, border: 'none',
                background: ui?.accent || '#2563eb', color: '#fff',
                cursor: (busy || !puedeAsociar) ? 'not-allowed' : 'pointer',
                fontWeight: 700,
                opacity: !puedeAsociar ? 0.55 : 1,
              }}
            >
              {busy
                ? 'Asociando…'
                : (nSeleccionados > 0
                  ? `Asociar planilla (+${nSeleccionados} ítem(s))`
                  : 'Asociar planilla')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )

  return createPortal(
    <OverlayStackProvider zIndex={CREAR_REPORTE_Z_INDEX}>
      {overlay}
      {esquemaOpen && !reporteTieneGraficos && (
        <EsquemaEditorModal
          t={ui?.t || {
            bg: ui?.cardBg || '#fff',
            text: ui?.text || '#0f172a',
            textMuted: ui?.textMuted || '#64748b',
            border: ui?.border || '#e2e8f0',
            primary: ui?.accent || '#2563eb',
          }}
          title="Esquema del tramo — asociar a reporte"
          contratoId={contratoId}
          mapLocation={mapLocation}
          seedTramo={seedTramo}
          initialCoordRows={initialCoordRows}
          autoActivateMap
          zIndex={CREAR_REPORTE_ESQUEMA_Z_INDEX}
          iaDoc={{
            ambito: 'topo_tuberia',
            docKey: `topo-tuberia-${planilla?.id || 'planilla'}-asoc-${selected?.id || 'sel'}`,
          }}
          draftModule="topo_tuberia"
          draftEntityId={`${planilla?.id || 'planilla'}-asoc-${selected?.id || 'sel'}`}
          onClose={() => setEsquemaOpen(false)}
          onSave={async (dataUrl, extras) => {
            if (!dataUrl) {
              setErr('El esquema no devolvió imagen. Guarde de nuevo.')
              return { keepDraft: true }
            }
            setEsquemaDataUri(dataUrl)
            setEsquemaCalcAdjuntos(Array.isArray(extras?.adjuntos) ? extras.adjuntos : [])
            const sync = seedTramoFromCoordRows(extras?.coordRows)
            if (sync && typeof onTramoCoordsChange === 'function') {
              try { onTramoCoordsChange(sync) } catch { /* planilla opcional */ }
            }
            setEsquemaOpen(false)
            setErr('')
            try {
              const { presentEsquemaExportPopup } = await import('../../esquema/esquemaExportHost.js')
              await presentEsquemaExportPopup({
                t: ui?.t,
                title: extras?.title || 'Esquema del tramo',
                pdf: extras?.exports?.pdf || null,
                dxf: extras?.exports?.dxf || null,
              })
            } catch { /* popup opcional */ }
            return { keepDraft: false }
          }}
        />
      )}
    </OverlayStackProvider>,
    document.body,
  )
}
