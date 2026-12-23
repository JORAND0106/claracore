/**
 * Carga masiva matricial de horarios del personal (solo Desarrollador).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Grid3x3, RotateCcw, Save, X } from 'lucide-react'
import CcConfirmModal from '../../components/CcConfirmModal'
import CcModalBrandHeader from '../../components/CcModalBrandHeader'
import { hoyISOBogotaLocal, horarioDefault } from './bitacoraHorario'
import {
  calcularCeldaLocal,
  celdaEnRango,
  celdaTieneHorario,
  celdasParaServidor,
  claveCelda,
  diaSombreado,
  estadoVisualCelda,
  parseBloqueHorario,
  parseHoraFlexible,
  pendienteCelda,
  rangoSeleccion,
  serializarSeleccion,
} from './bitacoraCargaHorarios'
import { etiquetaTiposExtra } from './bitacoraHeClasificacion'

const ROW_H = 36
const COL_W = 108
const STICKY = [
  { key: 'nombre', label: 'Nombre', w: 168 },
  { key: 'documento', label: 'Documento', w: 96 },
  { key: 'cargo', label: 'Cargo', w: 120 },
  { key: 'tramo', label: 'Tramo', w: 108 },
]
const STICKY_W = STICKY.reduce((n, c) => n + c.w, 0)

function primerDiaMes(iso) {
  const s = String(iso || '').slice(0, 10)
  return s ? `${s.slice(0, 8)}01` : s
}

function cloneFilas(filas) {
  return (filas || []).map((f) => ({
    ...f,
    celdas: Object.fromEntries(
      Object.entries(f.celdas || {}).map(([k, v]) => [k, { ...v }]),
    ),
  }))
}

function fmtCelda(v) {
  if (!v) return 'vacía'
  const a = v.hora_ingreso || ''
  const b = v.hora_salida || ''
  if (!a && !b) return 'vacía'
  return `${a}–${b}`
}

function fmtHe(n) {
  const v = Number(n) || 0
  if (v <= 0) return '0'
  return Number.isInteger(v) ? String(v) : v.toFixed(2)
}

export default function BitacoraCargaHorariosModal({
  open,
  onClose,
  t,
  api,
}) {
  const hoy = hoyISOBogotaLocal()
  const [empresa, setEmpresa] = useState('')
  const [desde, setDesde] = useState(() => primerDiaMes(hoy))
  const [hasta, setHasta] = useState(hoy)
  const [opciones, setOpciones] = useState(null)
  const [filas, setFilas] = useState([])
  const [baseline, setBaseline] = useState([])
  const [fechas, setFechas] = useState([])
  const [dias, setDias] = useState([])
  const [horario, setHorario] = useState(() => horarioDefault())
  const [tramos, setTramos] = useState([])
  const [anchor, setAnchor] = useState(null)
  const [focus, setFocus] = useState(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState({ hora_ingreso: '', hora_salida: '' })
  const [masivo, setMasivo] = useState({
    hora_ingreso: '07:30',
    hora_salida: '16:30',
    tramo: '',
    justificacion_horas_extra: '',
  })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [okMsg, setOkMsg] = useState('')
  const [preview, setPreview] = useState(null)
  const [confirmUndo, setConfirmUndo] = useState(false)
  const [confirmarConflictos, setConfirmarConflictos] = useState(false)
  const [progreso, setProgreso] = useState(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewH, setViewH] = useState(420)
  const gridRef = useRef(null)
  const dragRef = useRef(false)

  const theme = t || {}
  const border = theme.border || '#94a3b8'
  const text = theme.text || '#0f172a'
  const muted = theme.textMuted || '#64748b'
  const bg = theme.bgCard || theme.bg || '#fff'
  const primary = theme.primary || '#0077B6'

  const rango = useMemo(() => rangoSeleccion(anchor, focus), [anchor, focus])

  const loadOpciones = useCallback(async () => {
    if (!api?.getCargaHorariosOpciones) {
      setErr('Seleccione un contrato activo para cargar horarios.')
      return
    }
    setBusy(true)
    setErr('')
    try {
      const data = await api.getCargaHorariosOpciones()
      setOpciones(data)
      if (data?.horario) setHorario(data.horario)
      setTramos(Array.isArray(data?.tramos) ? data.tramos : [])
      const emps = Array.isArray(data?.empresas) ? data.empresas : []
      setEmpresa((prev) => prev || emps[0]?.key || '')
      if (emps[0] && !masivo.tramo && data?.tramos?.[0]) {
        setMasivo((m) => ({ ...m, tramo: data.tramos[0] }))
      }
    } catch (e) {
      setErr(e?.message || 'No se pudieron cargar las opciones.')
    } finally {
      setBusy(false)
    }
  }, [api]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return undefined
    loadOpciones()
    return undefined
  }, [open, loadOpciones])

  const cargarMatriz = async () => {
    if (!empresa) {
      setErr('Seleccione una empresa.')
      return
    }
    setBusy(true)
    setErr('')
    setOkMsg('')
    setPreview(null)
    try {
      const data = await api.getCargaHorariosMatriz({
        empresa,
        fecha_desde: desde,
        fecha_hasta: hasta,
      })
      const next = cloneFilas(data?.filas || [])
      setFilas(next)
      setBaseline(cloneFilas(data?.filas || []))
      setFechas(data?.fechas || [])
      setDias(data?.dias || [])
      if (data?.horario) setHorario(data.horario)
      setTramos(Array.isArray(data?.tramos) ? data.tramos : [])
      setAnchor(next.length && data?.fechas?.length ? { r: 0, c: 0 } : null)
      setFocus(next.length && data?.fechas?.length ? { r: 0, c: 0 } : null)
      setEditing(false)
      setOpciones((o) => ({ ...(o || {}), ultima_carga: data?.ultima_carga || o?.ultima_carga }))
    } catch (e) {
      setErr(e?.message || 'No se pudo abrir el periodo.')
    } finally {
      setBusy(false)
    }
  }

  const updateCelda = (r, c, patch) => {
    const fecha = fechas[c]
    if (!fecha) return
    setFilas((prev) => prev.map((fila, i) => {
      if (i !== r) return fila
      const cur = fila.celdas?.[fecha] || {}
      return {
        ...fila,
        celdas: { ...fila.celdas, [fecha]: { ...cur, ...patch } },
      }
    }))
  }

  const aplicarMasivo = () => {
    if (!rango) return
    const ingreso = parseHoraFlexible(masivo.hora_ingreso)
    const salida = parseHoraFlexible(masivo.hora_salida)
    setFilas((prev) => prev.map((fila, r) => {
      if (r < rango.r0 || r > rango.r1) return fila
      const celdas = { ...fila.celdas }
      for (let c = rango.c0; c <= rango.c1; c += 1) {
        const fecha = fechas[c]
        const cur = celdas[fecha] || {}
        if (cur.novedad) continue
        celdas[fecha] = {
          ...cur,
          hora_ingreso: ingreso || cur.hora_ingreso || '',
          hora_salida: salida || cur.hora_salida || '',
          tramo: String(masivo.tramo || cur.tramo || fila.tramo || '').trim(),
          justificacion_horas_extra: String(masivo.justificacion_horas_extra || '').trim(),
        }
      }
      return { ...fila, celdas }
    }))
  }

  const pegarDesde = (texto, origen) => {
    if (!origen) return
    setFilas((prev) => {
      const next = cloneFilas(prev)
      const lines = String(texto || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
      const unaCelda = rango && rango.r0 === rango.r1 && rango.c0 === rango.c1
      const dosHoras = lines.length === 1
        && lines[0].split('\t').length === 2
        && parseHoraFlexible(lines[0].split('\t')[0])
        && parseHoraFlexible(lines[0].split('\t')[1])
      if (unaCelda && dosHoras) {
        const fecha = fechas[origen.c]
        const fila = next[origen.r]
        if (fila && fecha && !fila.celdas[fecha]?.novedad) {
          const [a, b] = lines[0].split('\t')
          fila.celdas[fecha] = {
            ...(fila.celdas[fecha] || {}),
            hora_ingreso: parseHoraFlexible(a),
            hora_salida: parseHoraFlexible(b),
            tramo: fila.celdas[fecha]?.tramo || fila.tramo || '',
          }
        }
        return next
      }
      lines.forEach((line, rr) => {
        const r = origen.r + rr
        if (!next[r]) return
        line.split('\t').forEach((token, cc) => {
          const c = origen.c + cc
          const fecha = fechas[c]
          if (!fecha) return
          const cur = next[r].celdas[fecha] || {}
          if (cur.novedad) return
          const parsed = parseBloqueHorario(token)[0] || {}
          if (!String(token || '').trim()) {
            next[r].celdas[fecha] = {
              ...cur,
              hora_ingreso: '',
              hora_salida: '',
              justificacion_horas_extra: '',
            }
            return
          }
          if (!parsed.hora_ingreso && !parsed.hora_salida) return
          next[r].celdas[fecha] = {
            ...cur,
            hora_ingreso: parsed.hora_ingreso || cur.hora_ingreso || '',
            hora_salida: parsed.hora_salida || cur.hora_salida || '',
            tramo: parsed.tramo || cur.tramo || next[r].tramo || '',
            justificacion_horas_extra: parsed.justificacion_horas_extra
              || cur.justificacion_horas_extra
              || '',
          }
        })
      })
      return next
    })
  }

  const rellenar = (dir) => {
    if (!rango) return
    setFilas((prev) => {
      const next = cloneFilas(prev)
      if (dir === 'abajo') {
        for (let c = rango.c0; c <= rango.c1; c += 1) {
          const src = next[rango.r0]?.celdas?.[fechas[c]]
          if (!src) continue
          for (let r = rango.r0 + 1; r <= rango.r1; r += 1) {
            const fecha = fechas[c]
            if (next[r]?.celdas?.[fecha]?.novedad) continue
            next[r].celdas[fecha] = {
              ...(next[r].celdas[fecha] || {}),
              hora_ingreso: src.hora_ingreso || '',
              hora_salida: src.hora_salida || '',
              tramo: src.tramo || next[r].tramo || '',
              justificacion_horas_extra: src.justificacion_horas_extra || '',
            }
          }
        }
      } else {
        for (let r = rango.r0; r <= rango.r1; r += 1) {
          const src = next[r]?.celdas?.[fechas[rango.c0]]
          if (!src) continue
          for (let c = rango.c0 + 1; c <= rango.c1; c += 1) {
            const fecha = fechas[c]
            if (next[r].celdas?.[fecha]?.novedad) continue
            next[r].celdas[fecha] = {
              ...(next[r].celdas[fecha] || {}),
              hora_ingreso: src.hora_ingreso || '',
              hora_salida: src.hora_salida || '',
              tramo: src.tramo || next[r].tramo || '',
              justificacion_horas_extra: src.justificacion_horas_extra || '',
            }
          }
        }
      }
      return next
    })
  }

  const payloadActual = (extra = {}) => ({
    empresa_key: empresa,
    empresa_nombre: (opciones?.empresas || []).find((e) => e.key === empresa)?.nombre || '',
    fecha_desde: desde,
    fecha_hasta: hasta,
    celdas: celdasParaServidor(filas, fechas),
    confirmar_conflictos: Boolean(extra.confirmar_conflictos ?? confirmarConflictos),
  })

  const pedirPreview = async () => {
    setBusy(true)
    setErr('')
    try {
      setConfirmarConflictos(false)
      const data = await api.previewCargaHorarios(payloadActual({ confirmar_conflictos: false }))
      setPreview(data)
    } catch (e) {
      setErr(e?.message || 'No se pudo armar la vista previa.')
    } finally {
      setBusy(false)
    }
  }

  const aplicar = async () => {
    setBusy(true)
    setErr('')
    setProgreso({ fase: 'respaldo', i: 0, n: 1 })
    try {
      const result = await api.aplicarCargaHorarios(
        payloadActual({ confirmar_conflictos: confirmarConflictos }),
        (ev) => setProgreso(ev),
      )
      setPreview(null)
      setOkMsg(
        `Carga aplicada: ${result?.dias_escritos || 0} día(s) en ${Math.round(result?.elapsed_ms || 0)} ms.`,
      )
      await cargarMatriz()
      setOpciones((o) => ({ ...(o || {}), ultima_carga: { deshecho: false } }))
    } catch (e) {
      setErr(e?.message || 'No se pudo aplicar la carga.')
    } finally {
      setBusy(false)
      setProgreso(null)
    }
  }

  const deshacer = async () => {
    setConfirmUndo(false)
    setBusy(true)
    setErr('')
    try {
      const result = await api.deshacerCargaHorarios()
      setOkMsg(`Se restauraron ${result?.dias_restaurados || 0} día(s).`)
      if (filas.length) await cargarMatriz()
      else await loadOpciones()
    } catch (e) {
      setErr(e?.message || 'No se pudo deshacer la carga.')
    } finally {
      setBusy(false)
    }
  }

  const onKeyDown = (e) => {
    if (!focus || !fechas.length) return
    const maxR = filas.length - 1
    const maxC = fechas.length - 1
    const move = (dr, dc, extend) => {
      e.preventDefault()
      const next = {
        r: Math.max(0, Math.min(maxR, focus.r + dr)),
        c: Math.max(0, Math.min(maxC, focus.c + dc)),
      }
      setFocus(next)
      if (!extend) setAnchor(next)
      setEditing(false)
    }
    if (e.key === 'ArrowRight') return move(0, 1, e.shiftKey)
    if (e.key === 'ArrowLeft') return move(0, -1, e.shiftKey)
    if (e.key === 'ArrowDown') return move(1, 0, e.shiftKey)
    if (e.key === 'ArrowUp') return move(-1, 0, e.shiftKey)
    if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault()
      const cel = filas[focus.r]?.celdas?.[fechas[focus.c]] || {}
      setDraft({ hora_ingreso: cel.hora_ingreso || '', hora_salida: cel.hora_salida || '' })
      setEditing(true)
      return
    }
    if (e.key === 'Escape') {
      setEditing(false)
      return
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && !editing) {
      e.preventDefault()
      if (!rango) return
      setFilas((prev) => prev.map((fila, r) => {
        if (r < rango.r0 || r > rango.r1) return fila
        const celdas = { ...fila.celdas }
        for (let c = rango.c0; c <= rango.c1; c += 1) {
          const fecha = fechas[c]
          if (celdas[fecha]?.novedad) continue
          celdas[fecha] = {
            ...(celdas[fecha] || {}),
            hora_ingreso: '',
            hora_salida: '',
            justificacion_horas_extra: '',
          }
        }
        return { ...fila, celdas }
      }))
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
      const tsv = serializarSeleccion(filas, fechas, rango)
      if (tsv) navigator.clipboard?.writeText(tsv).catch(() => {})
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
      e.preventDefault()
      rellenar('abajo')
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') {
      e.preventDefault()
      rellenar('derecha')
    }
  }

  const onPaste = (e) => {
    const texto = e.clipboardData?.getData('text/plain')
    if (!texto || !focus) return
    e.preventDefault()
    pegarDesde(texto, focus)
  }

  if (!open) return null

  const start = Math.max(0, Math.floor(scrollTop / ROW_H) - 6)
  const visible = Math.ceil(viewH / ROW_H) + 12
  const end = Math.min(filas.length, start + visible)
  const diaMeta = Object.fromEntries((dias || []).map((d) => [d.fecha, d]))

  const modal = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Registro matricial de horarios"
      data-testid="bitacora-carga-horarios-modal"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100010,
        background: 'rgba(15, 23, 42, 0.45)',
        display: 'flex',
        alignItems: 'stretch',
        justifyContent: 'center',
        padding: 12,
      }}
    >
      <div style={{
        width: 'min(1480px, 100%)',
        background: bg,
        color: text,
        border: `1px solid ${border}`,
        borderRadius: 10,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        overflow: 'hidden',
      }}
      >
        <CcModalBrandHeader theme={theme} />
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '8px 12px',
          borderBottom: `1px solid ${border}`,
        }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800 }}>
            <Grid3x3 size={18} aria-hidden />
            Registro matricial de horarios
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Cerrar"
            data-cc-tooltip="Cerrar"
            aria-label="Cerrar"
            style={iconBtn(theme)}
          >
            <X size={16} />
          </button>
        </div>

        <div style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 8,
          alignItems: 'end',
          padding: '8px 12px',
          borderBottom: `1px solid ${border}`,
        }}
        >
          <label style={lab(muted)}>
            Empresa
            <select
              value={empresa}
              onChange={(e) => setEmpresa(e.target.value)}
              style={inp(theme)}
            >
              <option value="">Seleccione</option>
              {(opciones?.empresas || []).map((e) => (
                <option key={e.key} value={e.key}>{e.nombre}</option>
              ))}
            </select>
          </label>
          <label style={lab(muted)}>
            Fecha de inicio
            <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} style={inp(theme)} />
          </label>
          <label style={lab(muted)}>
            Fecha de fin
            <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} style={inp(theme)} />
          </label>
          <button type="button" onClick={cargarMatriz} disabled={busy} style={btn(theme, true)}>
            Abrir periodo
          </button>
          <button
            type="button"
            disabled={!filas.length || !fechas.length}
            onClick={() => {
              setAnchor({ r: 0, c: 0 })
              setFocus({ r: filas.length - 1, c: fechas.length - 1 })
              gridRef.current?.focus()
            }}
            style={btn(theme)}
          >
            Todos
          </button>
        </div>

        <div style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 8,
          alignItems: 'end',
          padding: '8px 12px',
          borderBottom: `1px solid ${border}`,
        }}
        >
          <label style={lab(muted)}>
            Entrada
            <input
              value={masivo.hora_ingreso}
              onChange={(e) => setMasivo((m) => ({ ...m, hora_ingreso: e.target.value }))}
              style={{ ...inp(theme), width: 78 }}
            />
          </label>
          <label style={lab(muted)}>
            Salida
            <input
              value={masivo.hora_salida}
              onChange={(e) => setMasivo((m) => ({ ...m, hora_salida: e.target.value }))}
              style={{ ...inp(theme), width: 78 }}
            />
          </label>
          <label style={lab(muted)}>
            Tramo
            <select
              value={masivo.tramo}
              onChange={(e) => setMasivo((m) => ({ ...m, tramo: e.target.value }))}
              style={inp(theme)}
            >
              <option value="">—</option>
              {tramos.map((tr) => <option key={tr} value={tr}>{tr}</option>)}
            </select>
          </label>
          <label style={{ ...lab(muted), minWidth: 180, flex: 1 }}>
            Justificación
            <input
              value={masivo.justificacion_horas_extra}
              onChange={(e) => setMasivo((m) => ({ ...m, justificacion_horas_extra: e.target.value }))}
              style={{ ...inp(theme), width: '100%' }}
            />
          </label>
          <button type="button" onClick={aplicarMasivo} disabled={!rango} style={btn(theme)}>
            Aplicar
          </button>
          <button type="button" onClick={() => rellenar('abajo')} disabled={!rango} style={btn(theme)}>
            Rellenar abajo
          </button>
          <button type="button" onClick={() => rellenar('derecha')} disabled={!rango} style={btn(theme)}>
            Rellenar derecha
          </button>
          <label style={{ ...lab(muted), minWidth: 180, flex: 1 }}>
            Justificación de la celda
            <input
              value={
                focus
                  ? (filas[focus.r]?.celdas?.[fechas[focus.c]]?.justificacion_horas_extra || '')
                  : ''
              }
              onChange={(e) => {
                if (!focus) return
                updateCelda(focus.r, focus.c, { justificacion_horas_extra: e.target.value })
              }}
              style={{ ...inp(theme), width: '100%' }}
            />
          </label>
        </div>

        {err ? <div style={{ padding: '6px 12px', color: '#b91c1c', fontSize: 'var(--cc-sm)' }}>{err}</div> : null}
        {okMsg ? <div style={{ padding: '6px 12px', color: '#15803d', fontSize: 'var(--cc-sm)' }}>{okMsg}</div> : null}
        {progreso ? (
          <div style={{ padding: '6px 12px', fontSize: 'var(--cc-sm)' }}>
            {progreso.fase === 'respaldo' && 'Guardando respaldo…'}
            {progreso.fase === 'escritura' && `Escribiendo ${progreso.fecha || ''} (${progreso.i}/${progreso.n})`}
            {progreso.fase === 'listo' && 'Carga terminada'}
          </div>
        ) : null}

        <div
          ref={gridRef}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onMouseUp={() => { dragRef.current = false }}
          onMouseLeave={() => { dragRef.current = false }}
          onScroll={(e) => {
            setScrollTop(e.currentTarget.scrollTop)
            setViewH(e.currentTarget.clientHeight)
          }}
          style={{ flex: 1, overflow: 'auto', minHeight: 240, outline: 'none' }}
        >
          {!filas.length ? (
            <div style={{ padding: 16, color: muted }}>
              Elija empresa y periodo, luego abra la matriz.
            </div>
          ) : (
            <table style={{
              borderCollapse: 'separate',
              borderSpacing: 0,
              fontSize: 'var(--cc-sm)',
              minWidth: STICKY_W + fechas.length * COL_W,
            }}
            >
              <thead>
                <tr>
                  {STICKY.map((col, i) => (
                    <th
                      key={col.key}
                      style={{
                        ...th(theme),
                        position: 'sticky',
                        top: 0,
                        left: STICKY.slice(0, i).reduce((n, c) => n + c.w, 0),
                        zIndex: 4,
                        minWidth: col.w,
                        width: col.w,
                      }}
                    >
                      {col.label}
                    </th>
                  ))}
                  {fechas.map((f) => {
                    const meta = diaMeta[f] || {}
                    const shade = diaSombreado(f)
                    return (
                      <th
                        key={f}
                        title={[
                          meta.festivo ? 'Festivo' : '',
                          meta.domingo ? 'Domingo' : '',
                          meta.bloqueado ? 'Día bloqueado' : '',
                          meta.tiene_bitacora ? 'Con Bitácora' : 'Sin Bitácora',
                        ].filter(Boolean).join(' · ')}
                        onClick={() => {
                          if (!filas.length) return
                          const c = fechas.indexOf(f)
                          setAnchor({ r: 0, c })
                          setFocus({ r: filas.length - 1, c })
                          gridRef.current?.focus()
                        }}
                        style={{
                          ...th(theme),
                          position: 'sticky',
                          top: 0,
                          zIndex: 3,
                          minWidth: COL_W,
                          cursor: 'pointer',
                          background: shade
                            ? 'color-mix(in srgb, #f59e0b 28%, ' + (theme.bgCard || '#fff') + ')'
                            : th(theme).background,
                        }}
                      >
                        <div>{f.slice(8)}/{f.slice(5, 7)}</div>
                        <div style={{ fontWeight: 600, color: muted }}>
                          {meta.bloqueado ? 'Bloq.' : meta.tiene_bitacora ? 'Bit.' : 'Nuevo'}
                        </div>
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody>
                {start > 0 ? (
                  <tr aria-hidden>
                    <td colSpan={STICKY.length + fechas.length} style={{ height: start * ROW_H, padding: 0, border: 0 }} />
                  </tr>
                ) : null}
                {filas.slice(start, end).map((fila, idx) => {
                  const r = start + idx
                  return (
                    <tr key={fila.rrhh_trabajador_id} style={{ height: ROW_H }}>
                      <td
                        style={{ ...stickyTd(theme, 0, STICKY[0].w), cursor: 'pointer' }}
                        title="Seleccionar este colaborador"
                        onClick={() => {
                          if (!fechas.length) return
                          setAnchor({ r, c: 0 })
                          setFocus({ r, c: fechas.length - 1 })
                          setEditing(false)
                          gridRef.current?.focus()
                        }}
                      >
                        {fila.nombre}
                      </td>
                      <td style={stickyTd(theme, STICKY[0].w, STICKY[1].w)}>
                        {fila.documento_tipo} {fila.documento_numero}
                      </td>
                      <td style={stickyTd(theme, STICKY[0].w + STICKY[1].w, STICKY[2].w)}>{fila.cargo}</td>
                      <td style={stickyTd(theme, STICKY[0].w + STICKY[1].w + STICKY[2].w, STICKY[3].w)}>
                        <select
                          value={fila.tramo || ''}
                          onChange={(e) => {
                            const tr = e.target.value
                            setFilas((prev) => prev.map((f, i) => {
                              if (i !== r) return f
                              const celdas = { ...f.celdas }
                              for (const fecha of fechas) {
                                const cel = celdas[fecha]
                                if (!cel || cel.novedad) continue
                                if (!cel.tramo || cel.tramo === f.tramo) {
                                  celdas[fecha] = { ...cel, tramo: tr }
                                }
                              }
                              return { ...f, tramo: tr, celdas }
                            }))
                          }}
                          style={{ ...inp(theme), width: '100%', height: 28 }}
                        >
                          <option value="">—</option>
                          {tramos.map((tr) => <option key={tr} value={tr}>{tr}</option>)}
                          {fila.tramo && !tramos.includes(fila.tramo) ? (
                            <option value={fila.tramo}>{fila.tramo}</option>
                          ) : null}
                        </select>
                      </td>
                      {fechas.map((fecha, c) => {
                        const cel = fila.celdas?.[fecha] || {}
                        const base = baseline[r]?.celdas?.[fecha] || {}
                        const calc = calcularCeldaLocal(cel, { horario, fecha })
                        const pend = pendienteCelda(cel, calc)
                        const visual = estadoVisualCelda(cel, base)
                        const selected = celdaEnRango(r, c, rango)
                        const focused = focus?.r === r && focus?.c === c
                        const shade = diaSombreado(fecha)
                        let bgCell = bg
                        if (shade) bgCell = 'color-mix(in srgb, #f59e0b 16%, ' + bg + ')'
                        if (visual === 'existente') bgCell = 'color-mix(in srgb, #64748b 12%, ' + bgCell + ')'
                        if (visual === 'nueva') bgCell = 'color-mix(in srgb, #16a34a 18%, ' + bgCell + ')'
                        if (visual === 'modificada') bgCell = 'color-mix(in srgb, #d97706 22%, ' + bgCell + ')'
                        if (cel.novedad) bgCell = 'color-mix(in srgb, #7c3aed 16%, ' + bg + ')'
                        if (selected) bgCell = 'color-mix(in srgb, ' + primary + ' 22%, ' + bgCell + ')'
                        const label = cel.novedad
                          ? (cel.novedad.etiqueta || 'Novedad')
                          : celdaTieneHorario(cel)
                            ? `${cel.hora_ingreso}–${cel.hora_salida}`
                            : ''
                        return (
                          <td
                            key={claveCelda(fila.rrhh_trabajador_id, fecha)}
                            onMouseDown={(e) => {
                              e.preventDefault()
                              gridRef.current?.focus()
                              dragRef.current = true
                              const pos = { r, c }
                              setFocus(pos)
                              if (!e.shiftKey) setAnchor(pos)
                              setEditing(false)
                            }}
                            onMouseEnter={() => {
                              if (!dragRef.current) return
                              setFocus({ r, c })
                            }}
                            onMouseUp={() => { dragRef.current = false }}
                            onDoubleClick={() => {
                              setDraft({
                                hora_ingreso: cel.hora_ingreso || '',
                                hora_salida: cel.hora_salida || '',
                              })
                              setEditing(true)
                            }}
                            title={[
                              etiquetaTiposExtra(calc),
                              pend === 'justificacion' ? 'Falta justificación' : '',
                              pend === 'tramo' ? 'Falta tramo' : '',
                              cel.justificacion_horas_extra || '',
                            ].filter(Boolean).join(' · ')}
                            style={{
                              border: `1px solid ${pend ? '#b91c1c' : border}`,
                              background: bgCell,
                              padding: '2px 4px',
                              minWidth: COL_W,
                              outline: focused ? `2px solid ${primary}` : 'none',
                              cursor: 'cell',
                              verticalAlign: 'middle',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {editing && focused ? (
                              <span style={{ display: 'flex', gap: 2 }}>
                                <input
                                  autoFocus
                                  value={draft.hora_ingreso}
                                  onChange={(e) => setDraft((d) => ({ ...d, hora_ingreso: e.target.value }))}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      updateCelda(r, c, {
                                        hora_ingreso: parseHoraFlexible(draft.hora_ingreso),
                                        hora_salida: parseHoraFlexible(draft.hora_salida),
                                        tramo: cel.tramo || fila.tramo || '',
                                      })
                                      setEditing(false)
                                    }
                                    e.stopPropagation()
                                  }}
                                  style={{ width: 46, fontSize: 'var(--cc-sm)' }}
                                />
                                <input
                                  value={draft.hora_salida}
                                  onChange={(e) => setDraft((d) => ({ ...d, hora_salida: e.target.value }))}
                                  onBlur={() => {
                                    updateCelda(r, c, {
                                      hora_ingreso: parseHoraFlexible(draft.hora_ingreso),
                                      hora_salida: parseHoraFlexible(draft.hora_salida),
                                      tramo: cel.tramo || fila.tramo || '',
                                    })
                                    setEditing(false)
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') e.currentTarget.blur()
                                    e.stopPropagation()
                                  }}
                                  style={{ width: 46, fontSize: 'var(--cc-sm)' }}
                                />
                              </span>
                            ) : (
                              <span>
                                {label}
                                {calc.horas_extra > 0 ? (
                                  <span style={{ display: 'block', fontSize: 10, color: muted }}>
                                    {etiquetaTiposExtra(calc)}
                                  </span>
                                ) : null}
                              </span>
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
                {end < filas.length ? (
                  <tr aria-hidden>
                    <td
                      colSpan={STICKY.length + fechas.length}
                      style={{ height: (filas.length - end) * ROW_H, padding: 0, border: 0 }}
                    />
                  </tr>
                ) : null}
              </tbody>
            </table>
          )}
        </div>

        <div style={{
          display: 'flex',
          gap: 8,
          alignItems: 'center',
          justifyContent: 'flex-end',
          padding: 10,
          borderTop: `1px solid ${border}`,
        }}
        >
          <span style={{ marginRight: 'auto', color: muted, fontSize: 'var(--cc-sm)' }}>
            {filas.length} colaborador(es) · {fechas.length} día(s)
            {opciones?.ultima_carga ? ' · Hay una carga que se puede deshacer' : ''}
          </span>
          <button
            type="button"
            onClick={() => setConfirmUndo(true)}
            disabled={busy || !opciones?.ultima_carga}
            title="Deshacer la última carga"
            data-cc-tooltip="Deshacer la última carga"
            aria-label="Deshacer la última carga"
            style={iconBtn(theme)}
          >
            <RotateCcw size={16} />
          </button>
          <button
            type="button"
            onClick={pedirPreview}
            disabled={busy || !filas.length}
            title="Vista previa y aplicar"
            data-cc-tooltip="Vista previa y aplicar"
            aria-label="Vista previa y aplicar"
            style={iconBtn(theme, true)}
          >
            <Save size={16} />
          </button>
        </div>
      </div>

      {preview ? (
        <CcConfirmModal
          theme={theme}
          titulo="Vista previa de la carga"
          confirmar={
            preview.puede_aplicar || (confirmarConflictos && (preview.conflictos || []).length)
              ? 'Aplicar'
              : 'Entendido'
          }
          cancelar={
            preview.puede_aplicar || (preview.conflictos || []).length ? 'Cancelar' : null
          }
          soloConfirmar={!preview.puede_aplicar && !(preview.conflictos || []).length}
          procesando={busy}
          onConfirm={async () => {
            if ((preview.conflictos || []).length && !confirmarConflictos) {
              setPreview(null)
              return
            }
            if (preview.puede_aplicar || confirmarConflictos) {
              if ((preview.conflictos || []).length && confirmarConflictos && !preview.puede_aplicar) {
                try {
                  const data = await api.previewCargaHorarios(payloadActual({ confirmar_conflictos: true }))
                  if (!data?.puede_aplicar) {
                    setPreview(data)
                    return
                  }
                } catch (e) {
                  setErr(e?.message || 'No se pudo confirmar la vista previa.')
                  return
                }
              }
              aplicar()
            } else setPreview(null)
          }}
          onCancel={() => setPreview(null)}
        >
          <div style={{ fontSize: 'var(--cc-sm)', display: 'grid', gap: 4 }}>
            <div>Días a crear: <b>{preview.dias_crear || 0}</b></div>
            <div>Días a modificar: <b>{preview.dias_modificar || 0}</b></div>
            <div>Filas de personal que cambian: <b>{preview.filas_personal || 0}</b></div>
            <div>Extra diurna: <b>{fmtHe(preview.horas_extra?.extra_diurna)}</b></div>
            <div>Extra nocturna: <b>{fmtHe(preview.horas_extra?.extra_nocturna)}</b></div>
            <div>Extra festiva diurna: <b>{fmtHe(preview.horas_extra?.extra_festiva_diurna)}</b></div>
            <div>Extra festiva nocturna: <b>{fmtHe(preview.horas_extra?.extra_festiva_nocturna)}</b></div>
            {(preview.dias_bloqueados || []).length ? (
              <div>Días bloqueados que se escribirán: {(preview.dias_bloqueados || []).join(', ')}</div>
            ) : null}
            {(preview.pendientes || []).length ? (
              <div style={{ color: '#b91c1c' }}>
                Pendientes: {(preview.pendientes || []).slice(0, 8).map((p) => `${p.nombre} ${p.fecha}`).join('; ')}
              </div>
            ) : null}
            {(preview.conflictos || []).length ? (
              <div style={{ color: '#7c3aed' }}>
                Conflictos con novedad (no se sobrescriben sin confirmación): {(preview.conflictos || []).slice(0, 8).map((p) => `${p.nombre} ${p.fecha} (${p.etiqueta})`).join('; ')}
                <label style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 6 }}>
                  <input
                    type="checkbox"
                    checked={confirmarConflictos}
                    onChange={(e) => setConfirmarConflictos(e.target.checked)}
                  />
                  Confirmar sobrescritura de esas celdas
                </label>
              </div>
            ) : null}
            <div style={{ maxHeight: 180, overflow: 'auto', marginTop: 6 }}>
              {(preview.cambios_muestra || []).map((c) => (
                <div key={`${c.nombre}-${c.fecha}-${c.accion}`}>
                  {c.nombre} · {c.fecha}: {fmtCelda(c.anterior)} → {fmtCelda(c.nuevo)}
                </div>
              ))}
            </div>
            {(preview.errores || []).length ? (
              <div style={{ color: '#b91c1c' }}>{preview.errores[0]}</div>
            ) : null}
          </div>
        </CcConfirmModal>
      ) : null}

      {confirmUndo ? (
        <CcConfirmModal
          theme={theme}
          titulo="Deshacer la última carga"
          confirmar="Deshacer"
          onConfirm={deshacer}
          onCancel={() => setConfirmUndo(false)}
        >
          <p style={{ margin: 0 }}>Se restaurará exactamente el estado anterior de los días modificados.</p>
        </CcConfirmModal>
      ) : null}
    </div>
  )

  return createPortal(modal, document.body)
}

function lab(muted) {
  return { display: 'grid', gap: 2, fontSize: 'var(--cc-xs)', color: muted, fontWeight: 700 }
}

function inp(theme) {
  return {
    height: 32,
    border: `1px solid ${theme.border || '#94a3b8'}`,
    borderRadius: 6,
    background: theme.bg || theme.bgCard || '#fff',
    color: theme.text || '#0f172a',
    padding: '0 8px',
    fontSize: 'var(--cc-sm)',
  }
}

function btn(theme, primary = false) {
  return {
    height: 32,
    padding: '0 10px',
    borderRadius: 6,
    border: `1px solid ${primary ? theme.primary : theme.border}`,
    background: primary ? theme.primary : (theme.bgCard || '#fff'),
    color: primary ? '#fff' : theme.text,
    cursor: 'pointer',
    fontSize: 'var(--cc-sm)',
    fontWeight: 700,
  }
}

function iconBtn(theme, primary = false) {
  return {
    width: 34,
    height: 34,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    border: `1px solid ${primary ? theme.primary : theme.border}`,
    background: primary ? theme.primary : (theme.bgCard || '#fff'),
    color: primary ? '#fff' : theme.text,
    cursor: 'pointer',
  }
}

function th(theme) {
  return {
    border: `1px solid ${theme.border || '#94a3b8'}`,
    background: 'color-mix(in srgb, ' + (theme.primary || '#0077B6') + ' 16%, ' + (theme.bgCard || '#fff') + ')',
    padding: '4px 6px',
    textAlign: 'center',
    fontWeight: 800,
  }
}

function stickyTd(theme, left, w) {
  return {
    border: `1px solid ${theme.border || '#94a3b8'}`,
    background: theme.bgCard || '#fff',
    position: 'sticky',
    left,
    zIndex: 2,
    minWidth: w,
    width: w,
    padding: '2px 6px',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  }
}
