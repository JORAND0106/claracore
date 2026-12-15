/**
 * Popup grande: preoperacional diario en formato matricial tipo Excel.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, Download, Save, X } from 'lucide-react'
import CcConfirmModal from '../../components/CcConfirmModal'
import CcModalBrandHeader from '../../components/CcModalBrandHeader'
import {
  MSG_MAX_FOTOS,
  alertaPreoperacionalFila,
  calificarPreoperacional,
  contarFotos,
  emptyPreoperacional,
  flatItems,
  preoperacionalFromUso,
  preoperacionalParaPayload,
} from './bitacoraPreoperacional'
import { BitacoraClipAdjuntos } from './BitacoraAdjuntos'

const COL = {
  bueno: { key: 'bueno', siNo: 'si', bg: '#15803d', label: 'Bueno' },
  regular: { key: 'regular', siNo: null, bg: '#d97706', label: 'Regular' },
  malo: { key: 'malo', siNo: 'no', bg: '#b91c1c', label: 'Malo' },
  na: { key: 'na', siNo: null, bg: '#64748b', label: 'No aplica' },
}

function readFileAsDataUri(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(String(fr.result || ''))
    fr.onerror = () => reject(new Error('No se pudo leer el archivo'))
    fr.readAsDataURL(file)
  })
}

function useFotoSrc(foto, api) {
  const [src, setSrc] = useState(() => foto?.data_uri || foto?.url || '')
  useEffect(() => {
    let revoked = null
    let cancelled = false
    const direct = foto?.data_uri || foto?.url || ''
    if (direct) {
      setSrc(direct)
      return undefined
    }
    const path = foto?.blob_path
    if (!path || !api?.getBitacoraMediaBlob) {
      setSrc('')
      return undefined
    }
    ;(async () => {
      try {
        const blob = await api.getBitacoraMediaBlob(path)
        if (cancelled) return
        const url = URL.createObjectURL(blob)
        revoked = url
        setSrc(url)
      } catch {
        if (!cancelled) setSrc('')
      }
    })()
    return () => {
      cancelled = true
      if (revoked) URL.revokeObjectURL(revoked)
    }
  }, [foto?.data_uri, foto?.url, foto?.blob_path, api])
  return src
}

function FotoMini({ foto, api, size = 28 }) {
  const src = useFotoSrc(foto, api)
  if (!src) {
    return (
      <span style={{
        width: size, height: size, display: 'inline-block',
        background: '#e2e8f0', border: '1px solid #cbd5e1',
      }}
      />
    )
  }
  return (
    <img
      src={src}
      alt=""
      style={{
        width: size, height: size, objectFit: 'cover',
        border: '1px solid #94a3b8', display: 'block',
      }}
    />
  )
}

function MetaCell({ label, children, border, text, muted, inputBg }) {
  return (
    <div style={{
      display: 'grid',
      gridTemplateColumns: 'min(38%, 120px) 1fr',
      borderRight: `1px solid ${border}`,
      borderBottom: `1px solid ${border}`,
      minHeight: 34,
    }}
    >
      <div style={{
        padding: '5px 7px',
        background: inputBg,
        color: muted,
        fontWeight: 800,
        fontSize: 'var(--cc-caption, 12px)',
        borderRight: `1px solid ${border}`,
        display: 'flex',
        alignItems: 'center',
      }}
      >
        {label}
      </div>
      <div style={{
        padding: '5px 7px',
        color: text,
        fontWeight: 600,
        fontSize: 'var(--cc-sm, 13px)',
        display: 'flex',
        alignItems: 'center',
        minWidth: 0,
        wordBreak: 'break-word',
      }}
      >
        {children}
      </div>
    </div>
  )
}

function EstadoCell({
  active,
  color,
  disabled,
  onSelect,
  ariaLabel,
  itemId,
  estadoKey,
}) {
  return (
    <td
      data-preop-cell={`${itemId}:${estadoKey}`}
      tabIndex={disabled ? -1 : 0}
      role="gridcell"
      aria-label={ariaLabel}
      aria-pressed={active}
      onClick={() => { if (!disabled) onSelect() }}
      onKeyDown={(e) => {
        if (disabled) return
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault()
          onSelect()
        }
      }}
      style={{
        border: `1px solid ${active ? color : '#94a3b8'}`,
        background: active ? color : '#fff',
        color: active ? '#fff' : '#334155',
        textAlign: 'center',
        verticalAlign: 'middle',
        fontWeight: 900,
        fontSize: 'var(--cc-body, 15px)',
        cursor: disabled ? 'default' : 'pointer',
        minWidth: 52,
        width: 56,
        height: 40,
        touchAction: 'manipulation',
        userSelect: 'none',
        outline: 'none',
      }}
    >
      {active ? 'X' : ''}
    </td>
  )
}

export default function BitacoraPreoperacionalModal({
  open = false,
  onClose,
  t,
  api,
  uso = null,
  usoIndex = -1,
  fecha = '',
  disabled = false,
  onSave,
  contratoMeta = null,
}) {
  const [cfg, setCfg] = useState(null)
  const [draft, setDraft] = useState(() => emptyPreoperacional())
  const [legacyFiles, setLegacyFiles] = useState([])
  const [busy, setBusy] = useState(false)
  const [aviso, setAviso] = useState(null)
  const [error, setError] = useState('')
  const camRef = useRef(null)
  const galRef = useRef(null)
  const pendingItemRef = useRef(null)
  const tableWrapRef = useRef(null)

  const border = t?.border || '#94a3b8'
  const text = t?.text || '#0f172a'
  const muted = t?.textMuted || '#64748b'
  const primary = t?.primary || '#0077B6'
  const bgCard = t?.bgCard || '#fff'
  const inputBg = t?.inputBg || '#e8f1f8'
  const headerBg = t?.primary || '#1F4E70'
  const secBg = t?.bgSoft || '#DDEFF8'

  useEffect(() => {
    if (!open || !uso) return undefined
    setDraft(preoperacionalFromUso(uso))
    setLegacyFiles(Array.isArray(uso.preoperacionales) ? [...uso.preoperacionales] : [])
    setError('')
    let cancelled = false
    ;(async () => {
      try {
        const data = await api?.preoperacionalConfig?.({
          equipoNombre: uso.equipo_nombre || '',
          tipo: uso.tipo || '',
        })
        if (!cancelled) setCfg(data || null)
      } catch (e) {
        if (!cancelled) setError(e?.message || 'No se pudo cargar el checklist')
      }
    })()
    return () => { cancelled = true }
  }, [open, uso, api])

  const secciones = cfg?.secciones || []
  const umbral = cfg?.umbral_ponderado ?? 90
  const maxFotos = cfg?.max_fotos ?? 6

  const cal = useMemo(
    () => calificarPreoperacional(draft.respuestas || {}, {
      secciones,
      umbralPonderado: umbral,
    }),
    [draft.respuestas, secciones, umbral],
  )

  const numberedItems = useMemo(() => {
    let n = 0
    const out = []
    for (const sec of secciones) {
      out.push({ kind: 'sec', id: sec.id, titulo: sec.titulo, nota: sec.nota })
      for (const it of sec.items || []) {
        n += 1
        out.push({ kind: 'item', n, ...it })
      }
    }
    return out
  }, [secciones])

  const fotoSlots = useMemo(() => {
    const slots = []
    for (const row of numberedItems) {
      if (row.kind !== 'item') continue
      const r = draft.respuestas?.[row.id]
      const fotos = Array.isArray(r?.fotos) ? r.fotos : []
      for (const f of fotos) {
        slots.push({
          itemId: row.id,
          n: row.n,
          label: row.label,
          obs: String(r?.observacion || '').trim(),
          foto: f,
        })
        if (slots.length >= maxFotos) break
      }
      if (slots.length >= maxFotos) break
    }
    while (slots.length < maxFotos) slots.push(null)
    return slots
  }, [numberedItems, draft.respuestas, maxFotos])

  const setRespuesta = useCallback((itemId, patch) => {
    setDraft((prev) => {
      const cur = { ...(prev.respuestas?.[itemId] || { estado: '', observacion: '', fotos: [] }) }
      const next = { ...cur, ...patch }
      return {
        ...prev,
        respuestas: { ...(prev.respuestas || {}), [itemId]: next },
      }
    })
  }, [])

  const totalFotos = contarFotos(draft.respuestas)

  const attachFoto = async (itemId, file) => {
    if (!file || disabled) return
    if (totalFotos >= maxFotos) {
      setAviso({ titulo: 'Límite de fotos', mensaje: MSG_MAX_FOTOS })
      return
    }
    try {
      const dataUri = await readFileAsDataUri(file)
      setDraft((prev) => {
        const cur = { ...(prev.respuestas?.[itemId] || { estado: '', observacion: '', fotos: [] }) }
        const fotos = [...(cur.fotos || [])]
        if (contarFotos(prev.respuestas) >= maxFotos) return prev
        fotos.push({
          nombre: file.name || 'foto.jpg',
          mime_type: file.type || 'image/jpeg',
          data_uri: dataUri,
          item_id: itemId,
          created_at: new Date().toISOString(),
        })
        return {
          ...prev,
          respuestas: { ...(prev.respuestas || {}), [itemId]: { ...cur, fotos } },
        }
      })
    } catch (e) {
      setAviso({ titulo: 'No se pudo adjuntar', mensaje: e?.message || 'Intente de nuevo.' })
    }
  }

  const pedirFoto = (itemId, source) => {
    if (disabled) return
    if (totalFotos >= maxFotos && !(draft.respuestas?.[itemId]?.fotos || []).length) {
      setAviso({ titulo: 'Límite de fotos', mensaje: MSG_MAX_FOTOS })
      return
    }
    pendingItemRef.current = itemId
    if (source === 'camera') camRef.current?.click()
    else galRef.current?.click()
  }

  const setEstado = (item, want) => {
    if (disabled) return
    const modo = item.modo || 'estados'
    let estado = want
    if (modo === 'si_no') {
      if (want === 'bueno') estado = 'si'
      else if (want === 'malo') estado = 'no'
      else estado = ''
    }
    const cur = draft.respuestas?.[item.id]
    const same = String(cur?.estado || '') === estado
    setRespuesta(item.id, { estado: same ? '' : estado })
  }

  const guardar = () => {
    if (disabled) return
    for (const it of flatItems(secciones)) {
      const r = draft.respuestas?.[it.id]
      const est = String(r?.estado || '')
      if (['regular', 'malo', 'no'].includes(est)) {
        if (!String(r?.observacion || '').trim()) {
          setAviso({
            titulo: 'Falta observación',
            mensaje: `Indique la observación de «${it.label}».`,
          })
          return
        }
        if (!Array.isArray(r?.fotos) || !r.fotos.length) {
          setAviso({
            titulo: 'Falta evidencia fotográfica',
            mensaje: `Adjunte una foto de soporte para «${it.label}».`,
          })
          return
        }
      }
    }
    const payload = preoperacionalParaPayload(draft, {
      secciones,
      umbralPonderado: umbral,
    })
    onSave?.({
      preoperacional: payload,
      preoperacionales: legacyFiles,
      usoIndex,
    })
    onClose?.()
  }

  const descargarPdf = async () => {
    if (!api?.exportPreoperacionalPdfBlob || !uso) return
    setBusy(true)
    setError('')
    try {
      const payload = preoperacionalParaPayload(draft, {
        secciones,
        umbralPonderado: umbral,
      })
      const { blob, filename } = await api.exportPreoperacionalPdfBlob({
        fecha,
        uso: {
          ...uso,
          preoperacional: payload,
          preoperacionales: legacyFiles,
        },
        preoperacional: payload,
      })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename || 'preoperacional.pdf'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1500)
    } catch (e) {
      setAviso({
        titulo: 'No se pudo descargar',
        mensaje: e?.message || 'Error al generar el PDF.',
      })
    } finally {
      setBusy(false)
    }
  }

  const onTableKeyDown = (e) => {
    const cell = e.target.closest?.('[data-preop-cell]')
    if (!cell || !tableWrapRef.current) return
    const keys = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp']
    if (!keys.includes(e.key)) return
    // Incluye celdas de estado, observación y foto.
    const nav = Array.from(tableWrapRef.current.querySelectorAll('[data-preop-nav], [data-preop-cell]'))
    const nIdx = nav.indexOf(e.target.closest('[data-preop-nav], [data-preop-cell]') || cell)
    if (nIdx < 0) return
    e.preventDefault()
    const stepDown = 6
    let next = nIdx
    if (e.key === 'ArrowRight') next = Math.min(nav.length - 1, nIdx + 1)
    if (e.key === 'ArrowLeft') next = Math.max(0, nIdx - 1)
    if (e.key === 'ArrowDown') next = Math.min(nav.length - 1, nIdx + stepDown)
    if (e.key === 'ArrowUp') next = Math.max(0, nIdx - stepDown)
    const el = nav[next]
    if (el) el.focus?.()
  }

  if (!open || !uso) return null

  const resColor = cal.resultado === 'apto'
    ? '#15803d'
    : cal.resultado === 'rechazado'
      ? '#b91c1c'
      : muted

  const contratoLabel = contratoMeta?.numero
    || contratoMeta?.nombre
    || contratoMeta?.id
    || '—'

  const thBase = {
    position: 'sticky',
    top: 0,
    zIndex: 4,
    background: headerBg,
    color: '#fff',
    border: `1px solid ${headerBg}`,
    padding: '7px 5px',
    fontSize: 'var(--cc-caption, 12px)',
    fontWeight: 800,
    textAlign: 'center',
    whiteSpace: 'nowrap',
  }

  const modal = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Preoperacional de maquinaria"
      data-testid="bitacora-preoperacional-modal"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100080,
        background: 'rgba(15, 23, 42, 0.5)',
        display: 'flex',
        alignItems: 'stretch',
        justifyContent: 'center',
        padding: 6,
      }}
      onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose?.() }}
    >
      <div
        style={{
          width: 'min(1120px, 100%)',
          maxHeight: '100%',
          background: bgCard,
          border: `1px solid ${border}`,
          boxShadow: '0 18px 48px rgba(15,23,42,0.28)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <CcModalBrandHeader theme={t} />

        {/* Calificación fija */}
        <div
          data-testid="bitacora-preop-calificacion"
          style={{
            flex: '0 0 auto',
            display: 'grid',
            gridTemplateColumns: '1fr 1fr 1fr',
            borderBottom: `2px solid ${headerBg}`,
            background: inputBg,
          }}
        >
          <div style={{
            padding: '8px 10px',
            borderRight: `1px solid ${border}`,
            fontWeight: 800,
            fontSize: 'var(--cc-sm, 13px)',
            color: text,
          }}
          >
            Críticos en Bueno: {cal.pct_criticos}%
          </div>
          <div style={{
            padding: '8px 10px',
            borderRight: `1px solid ${border}`,
            fontWeight: 800,
            fontSize: 'var(--cc-sm, 13px)',
            color: text,
          }}
          >
            Ponderado resto: {cal.pct_ponderado}% (umbral {umbral}%)
          </div>
          <div style={{
            padding: '8px 10px',
            fontWeight: 900,
            fontSize: 'var(--cc-body, 15px)',
            color: resColor,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
          >
            <span>
              Resultado:{' '}
              {cal.resultado === 'apto' ? 'Apto' : cal.resultado === 'rechazado' ? 'Rechazado' : '—'}
            </span>
            <button
              type="button"
              onClick={() => !busy && onClose?.()}
              aria-label="Cerrar"
              title="Cerrar"
              data-cc-tooltip="Cerrar"
              style={{
                border: `1px solid ${border}`,
                background: bgCard,
                color: muted,
                width: 32,
                height: 28,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <X size={16} />
            </button>
          </div>
        </div>
        {cal.motivo_rechazo ? (
          <div style={{
            flex: '0 0 auto',
            padding: '5px 10px',
            borderBottom: `1px solid ${border}`,
            background: 'rgba(185,28,28,0.08)',
            color: '#991b1b',
            fontSize: 'var(--cc-caption, 12px)',
            fontWeight: 700,
          }}
          >
            {cal.motivo_rechazo}
          </div>
        ) : null}

        <div
          ref={tableWrapRef}
          onKeyDown={onTableKeyDown}
          style={{ flex: '1 1 auto', overflow: 'auto', WebkitOverflowScrolling: 'touch' }}
        >
          {/* Datos generales matriz */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            borderTop: `1px solid ${border}`,
            borderLeft: `1px solid ${border}`,
          }}
          >
            <MetaCell label="Contrato" border={border} text={text} muted={muted} inputBg={inputBg}>
              {contratoLabel}
            </MetaCell>
            <MetaCell label="Fecha" border={border} text={text} muted={muted} inputBg={inputBg}>
              {fecha || '—'}
            </MetaCell>
            <MetaCell label="Equipo" border={border} text={text} muted={muted} inputBg={inputBg}>
              {uso.equipo_nombre || '—'}
            </MetaCell>
            <MetaCell label="Tipo" border={border} text={text} muted={muted} inputBg={inputBg}>
              {uso.tipo || '—'}
            </MetaCell>
            <MetaCell label="Placa/código" border={border} text={text} muted={muted} inputBg={inputBg}>
              {uso.placa || uso.codigo || uso.equipo_nombre || '—'}
            </MetaCell>
            <MetaCell label="Operador" border={border} text={text} muted={muted} inputBg={inputBg}>
              {uso.operador || '—'}
            </MetaCell>
            <MetaCell label="Tramo" border={border} text={text} muted={muted} inputBg={inputBg}>
              {uso.tramo || '—'}
            </MetaCell>
            <MetaCell label="Horómetro/km" border={border} text={text} muted={muted} inputBg={inputBg}>
              <input
                value={draft.horometro || ''}
                disabled={disabled}
                placeholder="—"
                onChange={(e) => setDraft((d) => ({ ...d, horometro: e.target.value }))}
                style={{
                  width: '100%',
                  border: 'none',
                  background: 'transparent',
                  color: text,
                  fontWeight: 600,
                  fontSize: 'var(--cc-sm, 13px)',
                  outline: 'none',
                  padding: 0,
                }}
              />
            </MetaCell>
          </div>

          {error ? (
            <div style={{ padding: 8, color: '#b91c1c', fontWeight: 700 }}>{error}</div>
          ) : null}

          {/* Checklist matriz */}
          <table
            role="grid"
            data-testid="bitacora-preop-matriz"
            style={{
              width: '100%',
              minWidth: 780,
              borderCollapse: 'collapse',
              tableLayout: 'fixed',
              fontSize: 'var(--cc-caption, 12px)',
            }}
          >
            <colgroup>
              <col style={{ width: 40 }} />
              <col style={{ width: '32%' }} />
              <col style={{ width: 56 }} />
              <col style={{ width: 56 }} />
              <col style={{ width: 56 }} />
              <col style={{ width: 56 }} />
              <col style={{ width: 64 }} />
              <col />
              <col style={{ width: 72 }} />
            </colgroup>
            <thead>
              <tr>
                <th style={{ ...thBase, left: 0, zIndex: 6, width: 40 }}>No</th>
                <th style={{ ...thBase, left: 40, zIndex: 6, textAlign: 'left', paddingLeft: 8 }}>Ítem</th>
                <th style={thBase}>Crítico</th>
                <th style={thBase}>Bueno</th>
                <th style={thBase}>Regular</th>
                <th style={thBase}>Malo</th>
                <th style={thBase}>No aplica</th>
                <th style={thBase}>Observación</th>
                <th style={thBase}>Foto</th>
              </tr>
            </thead>
            <tbody>
              {numberedItems.map((row) => {
                if (row.kind === 'sec') {
                  return (
                    <tr key={`sec-${row.id}`}>
                      <td
                        colSpan={9}
                        style={{
                          background: secBg,
                          color: text,
                          fontWeight: 900,
                          padding: '7px 8px',
                          border: `1px solid ${border}`,
                          position: 'sticky',
                          left: 0,
                        }}
                      >
                        {row.titulo}
                        {row.nota ? (
                          <span style={{ fontWeight: 600, color: muted, marginLeft: 8 }}>
                            — {row.nota}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  )
                }
                const r = draft.respuestas?.[row.id] || { estado: '', observacion: '', fotos: [] }
                const est = String(r.estado || '')
                const modo = row.modo || 'estados'
                const needsEvidence = ['regular', 'malo', 'no'].includes(est)
                const obsMissing = needsEvidence && !String(r.observacion || '').trim()
                const fotoMissing = needsEvidence && !(r.fotos || []).length
                const isBueno = modo === 'si_no' ? est === 'si' : est === 'bueno'
                const isMalo = modo === 'si_no' ? est === 'no' : est === 'malo'
                const isRegular = modo !== 'si_no' && est === 'regular'
                const isNa = modo !== 'si_no' && est === 'na'
                return (
                  <tr key={row.id}>
                    <td style={{
                      border: `1px solid ${border}`,
                      textAlign: 'center',
                      fontWeight: 800,
                      position: 'sticky',
                      left: 0,
                      background: bgCard,
                      zIndex: 2,
                    }}
                    >
                      {row.n}
                    </td>
                    <td style={{
                      border: `1px solid ${border}`,
                      padding: '5px 7px',
                      textAlign: 'left',
                      fontWeight: 600,
                      color: text,
                      position: 'sticky',
                      left: 40,
                      background: bgCard,
                      zIndex: 2,
                    }}
                    >
                      {row.label}
                    </td>
                    <td style={{
                      border: `1px solid ${border}`,
                      textAlign: 'center',
                      fontWeight: 900,
                      color: row.critico ? '#b91c1c' : muted,
                      background: row.critico ? 'rgba(185,28,28,0.06)' : bgCard,
                    }}
                    >
                      {row.critico ? 'C' : ''}
                    </td>
                    <EstadoCell
                      active={isBueno}
                      color={COL.bueno.bg}
                      disabled={disabled}
                      itemId={row.id}
                      estadoKey="bueno"
                      ariaLabel={`${row.label}: Bueno`}
                      onSelect={() => setEstado(row, 'bueno')}
                    />
                    {modo === 'si_no' ? (
                      <td style={{
                        border: `1px solid ${border}`,
                        background: '#f1f5f9',
                        color: '#94a3b8',
                        textAlign: 'center',
                      }}
                      >
                        —
                      </td>
                    ) : (
                      <EstadoCell
                        active={isRegular}
                        color={COL.regular.bg}
                        disabled={disabled}
                        itemId={row.id}
                        estadoKey="regular"
                        ariaLabel={`${row.label}: Regular`}
                        onSelect={() => setEstado(row, 'regular')}
                      />
                    )}
                    <EstadoCell
                      active={isMalo}
                      color={COL.malo.bg}
                      disabled={disabled}
                      itemId={row.id}
                      estadoKey="malo"
                      ariaLabel={`${row.label}: Malo`}
                      onSelect={() => setEstado(row, 'malo')}
                    />
                    {modo === 'si_no' ? (
                      <td style={{
                        border: `1px solid ${border}`,
                        background: '#f1f5f9',
                        color: '#94a3b8',
                        textAlign: 'center',
                      }}
                      >
                        —
                      </td>
                    ) : (
                      <EstadoCell
                        active={isNa}
                        color={COL.na.bg}
                        disabled={disabled}
                        itemId={row.id}
                        estadoKey="na"
                        ariaLabel={`${row.label}: No aplica`}
                        onSelect={() => setEstado(row, 'na')}
                      />
                    )}
                    <td style={{
                      border: `1px solid ${obsMissing ? '#b91c1c' : border}`,
                      background: obsMissing ? 'rgba(185,28,28,0.08)' : bgCard,
                      padding: 0,
                    }}
                    >
                      <input
                        data-preop-nav={`${row.id}:obs`}
                        value={r.observacion || ''}
                        disabled={disabled}
                        placeholder={needsEvidence ? 'Obligatoria' : ''}
                        onChange={(e) => setRespuesta(row.id, { observacion: e.target.value })}
                        style={{
                          width: '100%',
                          boxSizing: 'border-box',
                          border: 'none',
                          background: 'transparent',
                          color: text,
                          padding: '6px 7px',
                          fontSize: 'var(--cc-caption, 12px)',
                          outline: 'none',
                          minHeight: 36,
                        }}
                      />
                    </td>
                    <td style={{
                      border: `1px solid ${fotoMissing ? '#b91c1c' : border}`,
                      background: fotoMissing ? 'rgba(185,28,28,0.08)' : bgCard,
                      textAlign: 'center',
                      verticalAlign: 'middle',
                      padding: 4,
                    }}
                    >
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        {(r.fotos || [])[0] ? (
                          <FotoMini foto={r.fotos[0]} api={api} size={28} />
                        ) : null}
                        {!disabled && (
                          <>
                            <button
                              type="button"
                              data-preop-nav={`${row.id}:cam`}
                              title="Tomar foto"
                              data-cc-tooltip="Cámara"
                              aria-label={`Cámara ${row.label}`}
                              onClick={() => pedirFoto(row.id, 'camera')}
                              style={{
                                border: `1px solid ${border}`,
                                background: bgCard,
                                color: primary,
                                width: 30,
                                height: 30,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer',
                                touchAction: 'manipulation',
                              }}
                            >
                              <Camera size={14} />
                            </button>
                          </>
                        )}
                      </div>
                      {!disabled && (
                        <button
                          type="button"
                          data-preop-nav={`${row.id}:gal`}
                          title="Subir de galería"
                          data-cc-tooltip="Galería"
                          aria-label={`Galería ${row.label}`}
                          onClick={() => pedirFoto(row.id, 'gallery')}
                          style={{
                            display: 'block',
                            margin: '3px auto 0',
                            border: 'none',
                            background: 'transparent',
                            color: muted,
                            fontSize: 10,
                            fontWeight: 700,
                            cursor: 'pointer',
                            textDecoration: 'underline',
                          }}
                        >
                          Galería
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          {/* Registro fotográfico 6 casillas */}
          <div style={{
            marginTop: 8,
            border: `1px solid ${border}`,
            borderBottom: 'none',
          }}
          >
            <div style={{
              background: headerBg,
              color: '#fff',
              fontWeight: 800,
              padding: '6px 8px',
              fontSize: 'var(--cc-sm, 13px)',
            }}
            >
              Registro fotográfico (máx. {maxFotos}) · {totalFotos}/{maxFotos}
            </div>
            <div
              data-testid="bitacora-preop-fotos-grid"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                borderLeft: `1px solid ${border}`,
              }}
            >
              {fotoSlots.map((slot, i) => (
                <div
                  key={i}
                  style={{
                    borderRight: `1px solid ${border}`,
                    borderBottom: `1px solid ${border}`,
                    minHeight: 120,
                    padding: 6,
                    background: bgCard,
                  }}
                >
                  {slot ? (
                    <>
                      <div style={{ fontWeight: 800, fontSize: 'var(--cc-caption, 12px)', color: text, marginBottom: 4 }}>
                        {slot.n}. {slot.label}
                      </div>
                      <FotoMini foto={slot.foto} api={api} size={72} />
                      <div style={{ fontSize: 10, color: muted, marginTop: 4, lineHeight: 1.3 }}>
                        {slot.obs || '—'}
                      </div>
                    </>
                  ) : (
                    <div style={{
                      height: '100%',
                      minHeight: 108,
                      border: `1px dashed ${border}`,
                      color: muted,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontWeight: 700,
                      fontSize: 'var(--cc-caption, 12px)',
                    }}
                    >
                      Casilla {i + 1}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Adjuntos legacy */}
          <div style={{ padding: '10px 8px 16px', border: `1px solid ${border}`, borderTop: 'none' }}>
            <div style={{ fontWeight: 800, marginBottom: 6, color: text, fontSize: 'var(--cc-sm, 13px)' }}>
              Adjuntos previos (escáner)
            </div>
            <BitacoraClipAdjuntos
              t={t}
              files={legacyFiles}
              disabled={disabled}
              title="Adjuntos preoperacional previos"
              onChange={setLegacyFiles}
            />
          </div>
        </div>

        {/* Pie fijo íconos */}
        <div style={{
          flex: '0 0 auto',
          display: 'flex',
          gap: 8,
          justifyContent: 'flex-end',
          alignItems: 'center',
          padding: '8px 10px',
          borderTop: `2px solid ${headerBg}`,
          background: inputBg,
        }}
        >
          <button
            type="button"
            disabled={disabled || busy}
            onClick={guardar}
            title="Guardar"
            data-cc-tooltip="Guardar"
            aria-label="Guardar"
            data-testid="bitacora-preop-guardar"
            style={{
              width: 40,
              height: 36,
              border: `1px solid ${primary}`,
              background: primary,
              color: '#fff',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: disabled || busy ? 'default' : 'pointer',
              opacity: disabled || busy ? 0.55 : 1,
            }}
          >
            <Save size={18} />
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={descargarPdf}
            title="Descargar PDF"
            data-cc-tooltip="Descargar PDF"
            aria-label="Descargar PDF"
            data-testid="bitacora-preop-pdf"
            style={{
              width: 40,
              height: 36,
              border: `1px solid ${border}`,
              background: bgCard,
              color: primary,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: busy ? 'default' : 'pointer',
            }}
          >
            <Download size={18} />
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onClose?.()}
            title="Cerrar"
            data-cc-tooltip="Cerrar"
            aria-label="Cerrar"
            style={{
              width: 40,
              height: 36,
              border: `1px solid ${border}`,
              background: bgCard,
              color: muted,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: busy ? 'default' : 'pointer',
            }}
          >
            <X size={18} />
          </button>
        </div>

        <input
          ref={camRef}
          type="file"
          accept="image/*"
          capture="environment"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0]
            const id = pendingItemRef.current
            e.target.value = ''
            if (f && id) attachFoto(id, f)
          }}
        />
        <input
          ref={galRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0]
            const id = pendingItemRef.current
            e.target.value = ''
            if (f && id) attachFoto(id, f)
          }}
        />
      </div>

      {aviso && (
        <CcConfirmModal
          theme={t}
          tipo="warning"
          titulo={aviso.titulo}
          confirmar="Entendido"
          cancelar={null}
          onConfirm={() => setAviso(null)}
          onCancel={() => setAviso(null)}
        >
          <p style={{ margin: 0 }}>{aviso.mensaje}</p>
        </CcConfirmModal>
      )}
    </div>
  )

  return createPortal(modal, document.body)
}

export { alertaPreoperacionalFila }
