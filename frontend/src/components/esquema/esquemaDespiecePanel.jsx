/**
 * Panel lateral «Cuadro de despiece» + popup de captura de posición.
 */
import React, { useEffect, useMemo, useState } from 'react'
import {
  blankSegmentsForShape,
  blankSpiral,
  getBuiltinShape,
  buildCustomShapeFromPolyline,
} from './esquemaDespieceShapes.js'
import {
  listAllDespieceShapes,
  findDespieceShape,
  saveCustomDespieceShape,
} from './esquemaDespieceLibrary.js'
import {
  computePositionMetrics,
  computeScheduleTotalKg,
  createEmptySchedule,
  despieceDiametroOpciones,
  fmt2,
  despieceFmtPesoKgM,
  formatEspaciamiento,
  formatParrilla,
  formatUbicacion,
  newDespieceId,
  normalizeDespiecePosition,
  segmentLengthM,
} from './esquemaDespiece.js'
import { shapeCotaOverlays } from './esquemaDespieceDraw.js'
import {
  blankSegmentedSegment,
  buildCustomShapeFromSegmented,
  DESPIECE_TURN_PRESETS,
  resolveShapeForDraw,
  VARILLA_SEGMENTOS_ID,
} from './esquemaDespieceSegmented.js'

function ShapeSvg({ shape, highlightId = null, size = 120, pos = null, showCotas = false }) {
  if (!shape) return null
  const drawShape = resolveShapeForDraw(shape, pos) || shape
  const vb = drawShape.viewBox || '0 0 120 40'
  const overlays = showCotas ? shapeCotaOverlays(drawShape, pos) : []
  return (
    <svg
      width={size}
      height={size * (showCotas ? 0.72 : 0.55)}
      viewBox={vb}
      style={{ display: 'block', maxWidth: '100%' }}
      aria-hidden
      data-testid={showCotas ? 'despiece-shape-cotas' : undefined}
    >
      {(drawShape.segments || []).map((seg) => (
        <path
          key={seg.id}
          d={seg.path}
          fill="none"
          stroke={highlightId === seg.id ? '#ea580c' : '#0f766e'}
          strokeWidth={highlightId === seg.id ? 4 : 2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      {drawShape.kind === 'spiral' && drawShape.thumbPath ? (
        <path d={drawShape.thumbPath} fill="none" stroke="#0f766e" strokeWidth={2.5} />
      ) : null}
      {overlays.map((o) => (
        <g key={o.id}>
          {o.lines.map((line, i) => (
            <text
              key={`${o.id}-${i}`}
              x={o.x}
              y={o.y + i * 11 - ((o.lines.length - 1) * 11) / 2}
              textAnchor="middle"
              dominantBaseline="middle"
              fontSize="9"
              fontWeight="700"
              fill="#0f172a"
              stroke="#fff"
              strokeWidth="2.5"
              paintOrder="stroke"
            >
              {line}
            </text>
          ))}
        </g>
      ))}
    </svg>
  )
}

function ShapeThumb({ shape, selected, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={`despiece-shape-${shape.id}`}
      style={{
        border: selected ? '2px solid #0f766e' : '1px solid #cbd5e1',
        borderRadius: 8,
        padding: 6,
        background: selected ? 'rgba(15,118,110,0.08)' : '#fff',
        cursor: 'pointer',
        textAlign: 'center',
        minWidth: 88,
      }}
    >
      <ShapeSvg shape={shape} size={72} />
      <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 700, marginTop: 4, color: '#0f172a' }}>{shape.nombre}</div>
    </button>
  )
}

/**
 * Popup amplio tipo Excel para agregar/editar posición.
 */
export function EsquemaDespiecePositionPopup({
  t,
  ui,
  contratoId,
  initial = null,
  onCancel,
  onSave,
  onCreateShapeFromSelection = null,
  selectedPolyline = null,
  phoneFullscreen = false,
}) {
  const initialNorm = initial ? normalizeDespiecePosition(initial) : null
  const keepLegacyId = initialNorm?.shapeId || initial?.shapeId || null
  const [shapesTick, setShapesTick] = useState(0)
  const shapes = useMemo(
    () => listAllDespieceShapes(contratoId, { includeLegacy: false, keepShapeId: keepLegacyId }),
    [contratoId, keepLegacyId, shapesTick],
  )
  const diamOpts = useMemo(() => despieceDiametroOpciones(), [])
  const [name, setName] = useState(initialNorm?.name || initial?.name || '')
  const [diameter, setDiameter] = useState(initialNorm?.diameter || initial?.diameter || '1/2')
  const [pieces, setPieces] = useState(
    (initialNorm?.pieces ?? initial?.pieces) != null
      ? String(initialNorm?.pieces ?? initial?.pieces)
      : '',
  )
  const [shapeId, setShapeId] = useState(initialNorm?.shapeId || initial?.shapeId || 'doble_gancho')
  const [segments, setSegments] = useState(() => {
    const src = initialNorm || initial
    if (src?.segments?.length) return src.segments.map((s) => ({ ...s }))
    const sh = findDespieceShape(contratoId, src?.shapeId || 'doble_gancho')
    return blankSegmentsForShape(sh)
  })
  const [spiral, setSpiral] = useState(() => initialNorm?.spiral || initial?.spiral || blankSpiral())
  const [spacingM, setSpacingM] = useState(
    initialNorm?.spacingM != null ? String(initialNorm.spacingM) : (initial?.spacingM != null ? String(initial.spacingM) : ''),
  )
  const [ubicacion, setUbicacion] = useState(initialNorm?.ubicacion || initial?.ubicacion || '')
  const [anguloDeg, setAnguloDeg] = useState(
    initialNorm?.anguloDeg != null ? String(initialNorm.anguloDeg) : (initial?.anguloDeg != null ? String(initial.anguloDeg) : ''),
  )
  const [parrilla, setParrilla] = useState(initialNorm?.parrilla || initial?.parrilla || '')
  const [parrillaCara, setParrillaCara] = useState(initialNorm?.parrillaCara || initial?.parrillaCara || '')
  const [activeSeg, setActiveSeg] = useState(null)
  const [error, setError] = useState('')
  const [customName, setCustomName] = useState('')
  const [segNames, setSegNames] = useState([])
  const [segmentedFormName, setSegmentedFormName] = useState('')

  const shape = findDespieceShape(contratoId, shapeId) || getBuiltinShape(shapeId)
  const isSegmented = shape?.kind === 'segmented' || shapeId === VARILLA_SEGMENTOS_ID

  useEffect(() => {
    // Al cambiar de forma (nueva o edición), reinicia segmentos / espiral.
    if (initial?.shapeId === shapeId && initial?.segments?.length && shapeId === (initial.shapeId || 'doble_gancho')) {
      // primera carga de edición: segmentos ya inicializados en useState
      return
    }
    const sh = findDespieceShape(contratoId, shapeId)
    if (sh?.kind === 'spiral') {
      setSegments([])
      setSpiral(initial?.shapeId === shapeId && initial?.spiral ? { ...initial.spiral } : blankSpiral())
      setActiveSeg(null)
    } else {
      const blank = blankSegmentsForShape(sh)
      setSegments(blank)
      setSpiral(null)
      setActiveSeg(blank[0]?.id || null)
    }
  }, [shapeId]) // eslint-disable-line react-hooks/exhaustive-deps

  const draftPos = {
    id: initial?.id || 'draft',
    name,
    diameter,
    pieces,
    shapeId,
    segments,
    spiral: shape?.kind === 'spiral' ? spiral : null,
    spacingM,
    ubicacion,
    anguloDeg,
    parrilla,
    parrillaCara,
  }
  const metrics = computePositionMetrics(draftPos)
  const drawShape = resolveShapeForDraw(shape, draftPos) || shape

  const updateSeg = (id, patch) => {
    setSegments((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  }

  const focusNext = (currentId) => {
    const ids = (segments || []).map((s) => s.id)
    const i = ids.indexOf(currentId)
    const next = ids[i + 1]
    if (next) setActiveSeg(next)
  }

  const addSegmentedSeg = () => {
    setSegments((prev) => {
      const next = [...(prev || []), blankSegmentedSegment(prev?.length || 0)]
      setActiveSeg(next[next.length - 1].id)
      return next.map((s, i) => ({ ...s, name: s.name || `Segmento ${i + 1}` }))
    })
  }

  const removeSegmentedSeg = (id) => {
    setSegments((prev) => {
      if ((prev || []).length <= 1) return prev
      const next = prev.filter((s) => s.id !== id)
      return next.map((s, i) => ({
        ...s,
        name: `Segmento ${i + 1}`,
        angleDeg: i === 0 ? '' : (s.angleDeg || '90'),
        turn: i === 0 ? 'right' : (s.turn || 'right'),
      }))
    })
  }

  const moveSegmentedSeg = (id, dir) => {
    setSegments((prev) => {
      const list = [...(prev || [])]
      const i = list.findIndex((s) => s.id === id)
      const j = i + dir
      if (i < 0 || j < 0 || j >= list.length) return prev
      const tmp = list[i]
      list[i] = list[j]
      list[j] = tmp
      return list.map((s, idx) => ({
        ...s,
        name: `Segmento ${idx + 1}`,
        angleDeg: idx === 0 ? '' : (s.angleDeg || '90'),
        turn: idx === 0 ? 'right' : (s.turn || 'right'),
      }))
    })
  }

  const saveSegmentedAsLibraryForm = () => {
    if (!String(segmentedFormName).trim()) {
      setError('Indique el nombre de la forma')
      return
    }
    const built = buildCustomShapeFromSegmented(draftPos, { nombre: segmentedFormName })
    if (!built) {
      setError('Agregue al menos un segmento con longitud.')
      return
    }
    saveCustomDespieceShape(contratoId, built)
    setShapesTick((n) => n + 1)
    setShapeId(built.id)
    setSegments(blankSegmentsForShape(built))
    setSegmentedFormName('')
    setError('')
    onCreateShapeFromSelection?.(built)
  }

  const submit = () => {
    setError('')
    if (!String(name).trim()) {
      setError('La posición es obligatoria (ej. As1).')
      return
    }
    if (!ubicacion) {
      setError('Indique la ubicación')
      return
    }
    if (ubicacion === 'Diagonal' && !String(anguloDeg).trim()) {
      setError('Indique el ángulo')
      return
    }
    if (!parrilla) {
      setError('Indique la parrilla')
      return
    }
    if (parrilla === 'Doble' && !parrillaCara) {
      setError('Indique la cara de la parrilla doble')
      return
    }
    const pos = {
      id: initial?.id || newDespieceId('pos'),
      name: String(name).trim(),
      diameter,
      pieces,
      shapeId,
      segments: shape?.kind === 'spiral' ? [] : segments,
      spiral: shape?.kind === 'spiral' ? { ...spiral } : null,
      units: 'm',
      spacingM: String(spacingM || '').trim(),
      ubicacion,
      anguloDeg: ubicacion === 'Diagonal' ? String(anguloDeg).trim() : '',
      parrilla,
      parrillaCara: parrilla === 'Doble' ? parrillaCara : '',
    }
    const m = computePositionMetrics(pos)
    if (!m.ok) {
      setError(m.error || 'Revise los datos.')
      return
    }
    onSave?.(pos)
  }

  const saveCustomShape = () => {
    if (!selectedPolyline) {
      setError('Seleccione una polilínea')
      return
    }
    if (!String(customName).trim()) {
      setError('Indique el nombre de la forma')
      return
    }
    const built = buildCustomShapeFromPolyline(selectedPolyline, {
      nombre: customName,
      segmentNames: segNames,
    })
    if (!built) {
      setError('No se pudieron identificar segmentos en la polilínea.')
      return
    }
    saveCustomDespieceShape(contratoId, built)
    setShapeId(built.id)
    setSegments(blankSegmentsForShape(built))
    setError('')
    onCreateShapeFromSelection?.(built)
  }

  const overlay = {
    position: 'fixed',
    inset: 0,
    background: 'rgba(15,23,42,0.45)',
    zIndex: 80,
    display: 'flex',
    alignItems: phoneFullscreen ? 'stretch' : 'center',
    justifyContent: phoneFullscreen ? 'stretch' : 'center',
    padding: phoneFullscreen ? 0 : 16,
  }
  const card = {
    background: t.bgCard || '#fff',
    color: t.text,
    borderRadius: phoneFullscreen ? 0 : 12,
    border: phoneFullscreen ? 'none' : `1px solid ${t.border}`,
    width: phoneFullscreen ? '100%' : 'min(920px, 96vw)',
    height: phoneFullscreen ? '100%' : undefined,
    maxHeight: phoneFullscreen ? '100%' : '92vh',
    overflow: phoneFullscreen ? 'hidden' : 'auto',
    padding: phoneFullscreen ? 0 : 16,
    boxShadow: phoneFullscreen ? 'none' : '0 20px 50px rgba(0,0,0,0.25)',
    display: phoneFullscreen ? 'flex' : undefined,
    flexDirection: phoneFullscreen ? 'column' : undefined,
    boxSizing: 'border-box',
  }
  const input = {
    width: '100%',
    boxSizing: 'border-box',
    padding: '8px 10px',
    borderRadius: 8,
    border: `1px solid ${t.border}`,
    background: t.inputBg || '#fff',
    color: t.text,
    fontSize: 'var(--cc-sm)',
  }
  const label = { display: 'grid', gap: 4, fontSize: 'var(--cc-caption)', fontWeight: 700 }

  return (
    <div
      style={overlay}
      data-testid="esquema-despiece-position-popup"
      data-phone-fullscreen={phoneFullscreen ? '1' : '0'}
      role="dialog"
      aria-modal="true"
    >
      <div style={card} onMouseDown={(e) => e.stopPropagation()}>
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: phoneFullscreen ? 0 : 12,
          flexShrink: 0,
          padding: phoneFullscreen ? '12px 16px' : 0,
          borderBottom: phoneFullscreen ? `1px solid ${t.border}` : undefined,
        }}
        >
          <div style={{ fontSize: phoneFullscreen ? 18 : 16, fontWeight: 800 }}>{initial ? 'Editar posición' : 'Agregar posición'}</div>
          <button type="button" onClick={onCancel} style={{ border: 'none', background: 'transparent', fontSize: 'var(--cc-lg)', cursor: 'pointer', color: t.text, minWidth: 44, minHeight: 44 }}>×</button>
        </div>

        <div style={{
          flex: phoneFullscreen ? 1 : undefined,
          minHeight: 0,
          overflow: phoneFullscreen ? 'auto' : undefined,
          WebkitOverflowScrolling: phoneFullscreen ? 'touch' : undefined,
          padding: phoneFullscreen ? 16 : 0,
        }}
        >
        <div style={{ display: 'grid', gridTemplateColumns: phoneFullscreen ? '1fr' : '1fr 1fr 1fr', gap: 12, marginBottom: 12 }}>
          <label style={label}>
            Posición
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="As1"
              style={input}
              data-testid="despiece-pos-name"
            />
          </label>
          <label style={label}>
            Diámetro (NTC 2289)
            <select
              value={diameter}
              onChange={(e) => setDiameter(e.target.value)}
              style={input}
              data-testid="despiece-pos-diametro"
            >
              {diamOpts.map((o) => (
                <option key={o.id} value={o.id}>{o.label} · {despieceFmtPesoKgM(o.pesoKgM)} kg/m</option>
              ))}
            </select>
          </label>
          <label style={label}>
            N° piezas
            <input
              value={pieces}
              onChange={(e) => setPieces(e.target.value)}
              inputMode="numeric"
              style={input}
              data-testid="despiece-pos-piezas"
            />
          </label>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: phoneFullscreen ? '1fr' : '1fr 1fr 1fr', gap: 12, marginBottom: 12 }}>
          <label style={label}>
            Espaciamiento (opcional)
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                value={spacingM}
                onChange={(e) => setSpacingM(e.target.value)}
                placeholder="0,20"
                style={input}
                inputMode="decimal"
                data-testid="despiece-pos-espaciamiento"
              />
              <span style={{ fontWeight: 800, fontSize: 'var(--cc-caption)' }}>m</span>
            </div>
          </label>
          <label style={label}>
            Ubicación
            <select
              value={ubicacion}
              onChange={(e) => setUbicacion(e.target.value)}
              style={input}
              data-testid="despiece-pos-ubicacion"
            >
              <option value="">—</option>
              <option value="Longitudinal">Longitudinal</option>
              <option value="Transversal">Transversal</option>
              <option value="Diagonal">Diagonal</option>
            </select>
          </label>
          {ubicacion === 'Diagonal' ? (
            <label style={label}>
              Ángulo
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  value={anguloDeg}
                  onChange={(e) => setAnguloDeg(e.target.value)}
                  placeholder="45"
                  style={input}
                  inputMode="decimal"
                  data-testid="despiece-pos-angulo"
                />
                <span style={{ fontWeight: 800, fontSize: 'var(--cc-caption)' }}>°</span>
              </div>
            </label>
          ) : (
            <label style={label}>
              Parrilla
              <select
                value={parrilla}
                onChange={(e) => { setParrilla(e.target.value); if (e.target.value !== 'Doble') setParrillaCara('') }}
                style={input}
                data-testid="despiece-pos-parrilla"
              >
                <option value="">—</option>
                <option value="Sencilla">Sencilla</option>
                <option value="Doble">Doble</option>
              </select>
            </label>
          )}
        </div>
        {ubicacion === 'Diagonal' ? (
          <div style={{ marginBottom: 12 }}>
            <label style={label}>
              Parrilla
              <select
                value={parrilla}
                onChange={(e) => { setParrilla(e.target.value); if (e.target.value !== 'Doble') setParrillaCara('') }}
                style={input}
                data-testid="despiece-pos-parrilla"
              >
                <option value="">—</option>
                <option value="Sencilla">Sencilla</option>
                <option value="Doble">Doble</option>
              </select>
            </label>
          </div>
        ) : null}
        {parrilla === 'Doble' ? (
          <div style={{ marginBottom: 12 }}>
            <label style={label}>
              Cara de la parrilla doble
              <select
                value={parrillaCara}
                onChange={(e) => setParrillaCara(e.target.value)}
                style={input}
                data-testid="despiece-pos-parrilla-cara"
              >
                <option value="">—</option>
                <option value="Superior / Externa">Superior / Externa</option>
                <option value="Inferior / Interna">Inferior / Interna</option>
              </select>
            </label>
          </div>
        ) : null}

        <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 800, marginBottom: 6 }}>Forma</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
          {shapes.map((s) => (
            <ShapeThumb
              key={s.id}
              shape={s}
              selected={s.id === shapeId}
              onClick={() => setShapeId(s.id)}
            />
          ))}
        </div>

        <div style={{
          display: 'grid',
          gridTemplateColumns: '1.1fr 1fr',
          gap: 16,
          alignItems: 'start',
          border: `1px solid ${t.border}`,
          borderRadius: 10,
          padding: 12,
          marginBottom: 12,
        }}
        >
          <div>
            <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 700, marginBottom: 8, color: ui?.muted || '#64748b' }}>
              {shape?.nombre || 'Forma'}
            </div>
            <ShapeSvg
              shape={drawShape || shape}
              highlightId={activeSeg}
              size={280}
              pos={draftPos}
              showCotas
            />
          </div>
          <div style={{ display: 'grid', gap: 10 }}>
            {shape?.kind === 'spiral' ? (
              <>
                {['diametroM', 'pasoM', 'vueltas'].map((k) => (
                  <label key={k} style={label}>
                    {k === 'diametroM' ? 'Diámetro' : k === 'pasoM' ? 'Paso' : 'N° de vueltas'}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        value={spiral?.[k] ?? ''}
                        onChange={(e) => setSpiral((prev) => ({ ...(prev || {}), [k]: e.target.value, units: 'm' }))}
                        onFocus={() => setActiveSeg(null)}
                        style={input}
                        inputMode="decimal"
                        data-testid={`despiece-spiral-${k}`}
                      />
                      {k !== 'vueltas' ? (
                        <span style={{ fontWeight: 800, fontSize: 'var(--cc-caption)', color: ui?.muted || '#64748b' }}>m</span>
                      ) : null}
                    </div>
                  </label>
                ))}
              </>
            ) : (
              (segments || []).map((seg, segIdx) => (
                <div
                  key={seg.id}
                  style={{
                    border: `1px solid ${activeSeg === seg.id ? (t.primary || '#0f766e') : t.border}`,
                    borderRadius: 8,
                    padding: 8,
                    background: activeSeg === seg.id ? 'rgba(15,118,110,0.06)' : 'transparent',
                  }}
                  data-testid={isSegmented ? `despiece-seg-card-${segIdx}` : undefined}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                    <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 800 }}>{seg.name || `Segmento ${segIdx + 1}`}</div>
                    {isSegmented ? (
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          title="Subir segmento"
                          data-cc-tooltip="Subir segmento"
                          aria-label="Subir segmento"
                          onClick={() => moveSegmentedSeg(seg.id, -1)}
                          disabled={segIdx === 0}
                          style={{ border: `1px solid ${t.border}`, borderRadius: 6, background: '#fff', cursor: segIdx === 0 ? 'default' : 'pointer', opacity: segIdx === 0 ? 0.4 : 1, padding: '2px 6px', fontWeight: 700 }}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          title="Bajar segmento"
                          data-cc-tooltip="Bajar segmento"
                          aria-label="Bajar segmento"
                          onClick={() => moveSegmentedSeg(seg.id, 1)}
                          disabled={segIdx >= (segments.length - 1)}
                          style={{ border: `1px solid ${t.border}`, borderRadius: 6, background: '#fff', cursor: segIdx >= segments.length - 1 ? 'default' : 'pointer', opacity: segIdx >= segments.length - 1 ? 0.4 : 1, padding: '2px 6px', fontWeight: 700 }}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          title="Quitar segmento"
                          data-cc-tooltip="Quitar segmento"
                          aria-label="Quitar segmento"
                          onClick={() => removeSegmentedSeg(seg.id)}
                          disabled={(segments || []).length <= 1}
                          style={{ border: 'none', background: 'transparent', color: '#b91c1c', cursor: (segments || []).length <= 1 ? 'default' : 'pointer', opacity: (segments || []).length <= 1 ? 0.4 : 1, fontWeight: 800 }}
                        >
                          ×
                        </button>
                      </div>
                    ) : null}
                  </div>
                  {isSegmented && segIdx > 0 ? (
                    <div style={{ display: 'grid', gap: 6, marginBottom: 8 }} data-testid={`despiece-seg-turn-${seg.id}`}>
                      <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 700 }}>Giro respecto al anterior</div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        {DESPIECE_TURN_PRESETS.map((deg) => (
                          <button
                            key={deg}
                            type="button"
                            onClick={() => updateSeg(seg.id, { angleDeg: String(deg) })}
                            style={{
                              padding: '4px 8px',
                              borderRadius: 6,
                              border: `1px solid ${String(seg.angleDeg) === String(deg) ? (t.primary || '#0f766e') : t.border}`,
                              background: String(seg.angleDeg) === String(deg) ? 'rgba(15,118,110,0.12)' : '#fff',
                              fontWeight: 700,
                              fontSize: 'var(--cc-caption)',
                              cursor: 'pointer',
                            }}
                            data-testid={`despiece-turn-preset-${deg}`}
                          >
                            {deg}°
                          </button>
                        ))}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <input
                            value={seg.angleDeg ?? ''}
                            onFocus={() => setActiveSeg(seg.id)}
                            onChange={(e) => updateSeg(seg.id, { angleDeg: e.target.value })}
                            placeholder="°"
                            style={{ ...input, width: 64 }}
                            inputMode="decimal"
                            data-testid={`despiece-seg-angle-${seg.id}`}
                          />
                          <span style={{ fontWeight: 800, fontSize: 'var(--cc-caption)' }}>°</span>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 10 }}>
                        <label style={{ fontSize: 'var(--cc-caption)', fontWeight: 600 }}>
                          <input
                            type="radio"
                            name={`turn-${seg.id}`}
                            checked={seg.turn !== 'left'}
                            onChange={() => updateSeg(seg.id, { turn: 'right' })}
                          />{' '}Derecha
                        </label>
                        <label style={{ fontSize: 'var(--cc-caption)', fontWeight: 600 }}>
                          <input
                            type="radio"
                            name={`turn-${seg.id}`}
                            checked={seg.turn === 'left'}
                            onChange={() => updateSeg(seg.id, { turn: 'left' })}
                          />{' '}Izquierda
                        </label>
                      </div>
                    </div>
                  ) : null}
                  <div style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
                    <label style={{ fontSize: 'var(--cc-caption)', fontWeight: 600 }}>
                      <input
                        type="radio"
                        name={`mode-${seg.id}`}
                        checked={seg.mode !== 'variable'}
                        onChange={() => updateSeg(seg.id, { mode: 'unica' })}
                      />{' '}Única
                    </label>
                    <label style={{ fontSize: 'var(--cc-caption)', fontWeight: 600 }}>
                      <input
                        type="radio"
                        name={`mode-${seg.id}`}
                        checked={seg.mode === 'variable'}
                        onChange={() => updateSeg(seg.id, { mode: 'variable' })}
                      />{' '}Variable
                    </label>
                  </div>
                  {seg.mode === 'variable' ? (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <input
                          placeholder="Mín"
                          value={seg.minM ?? ''}
                          onFocus={() => setActiveSeg(seg.id)}
                          onChange={(e) => updateSeg(seg.id, { minM: e.target.value, units: 'm' })}
                          onBlur={() => focusNext(seg.id)}
                          style={input}
                          inputMode="decimal"
                          data-testid={`despiece-seg-min-${seg.id}`}
                        />
                        <span style={{ fontWeight: 800, fontSize: 'var(--cc-caption)' }}>m</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <input
                          placeholder="Máx"
                          value={seg.maxM ?? ''}
                          onFocus={() => setActiveSeg(seg.id)}
                          onChange={(e) => updateSeg(seg.id, { maxM: e.target.value, units: 'm' })}
                          onBlur={() => focusNext(seg.id)}
                          style={input}
                          inputMode="decimal"
                          data-testid={`despiece-seg-max-${seg.id}`}
                        />
                        <span style={{ fontWeight: 800, fontSize: 'var(--cc-caption)' }}>m</span>
                      </div>
                      <div style={{ gridColumn: '1 / -1', fontSize: 'var(--cc-caption)', color: ui?.muted || '#64748b' }}>
                        Promedio:{' '}
                        {Number.isFinite(segmentLengthM(seg))
                          ? `${fmt2(segmentLengthM(seg))} m`
                          : '—'}
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        placeholder="Longitud"
                        value={seg.lengthM ?? ''}
                        onFocus={() => setActiveSeg(seg.id)}
                        onChange={(e) => updateSeg(seg.id, { lengthM: e.target.value, units: 'm' })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            focusNext(seg.id)
                          }
                        }}
                        style={input}
                        inputMode="decimal"
                        data-testid={`despiece-seg-${seg.id}`}
                      />
                      <span style={{ fontWeight: 800, fontSize: 'var(--cc-caption)', color: ui?.muted || '#64748b' }}>m</span>
                    </div>
                  )}
                </div>
              ))
            )}
            {isSegmented ? (
              <button
                type="button"
                onClick={addSegmentedSeg}
                data-testid="despiece-add-segment"
                style={{
                  padding: '8px 12px',
                  borderRadius: 8,
                  border: `1px dashed ${t.primary || '#0f766e'}`,
                  background: 'rgba(15,118,110,0.06)',
                  color: t.primary || '#0f766e',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                + Agregar segmento
              </button>
            ) : null}
          </div>
        </div>

        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: 10,
          marginBottom: 12,
          padding: 10,
          borderRadius: 8,
          background: t.bgHover || 'rgba(15,118,110,0.08)',
          border: `1px solid ${t.border}`,
        }}
        >
          <div data-testid="despiece-live-parcial">
            <div style={{ fontSize: 'var(--cc-caption)', color: ui?.muted || '#64748b', fontWeight: 700 }}>Longitud parcial</div>
            <div style={{ fontWeight: 800, fontSize: 'var(--cc-body)' }}>{metrics.ok ? `${fmt2(metrics.partialM)} m` : '—'}</div>
          </div>
          <div data-testid="despiece-live-total">
            <div style={{ fontSize: 'var(--cc-caption)', color: ui?.muted || '#64748b', fontWeight: 700 }}>Longitud total</div>
            <div style={{ fontWeight: 800, fontSize: 'var(--cc-body)' }}>{metrics.ok ? `${fmt2(metrics.totalM)} m` : '—'}</div>
          </div>
          <div data-testid="despiece-live-peso">
            <div style={{ fontSize: 'var(--cc-caption)', color: ui?.muted || '#64748b', fontWeight: 700 }}>Peso</div>
            <div style={{ fontWeight: 800, fontSize: 'var(--cc-body)' }}>
              {metrics.ok ? `${fmt2(metrics.pesoKg)} kg` : '—'}
              {metrics.ok ? (
                <span style={{ fontSize: 'var(--cc-caption)', fontWeight: 600, marginLeft: 6, color: ui?.muted || '#64748b' }}>
                  ({despieceFmtPesoKgM(metrics.pesoKgM)} kg/m)
                </span>
              ) : null}
            </div>
          </div>
        </div>

        {isSegmented ? (
          <div style={{ display: 'grid', gap: 8, marginBottom: 12 }} data-testid="despiece-save-segmented-form">
            <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 800 }}>Guardar varilla como forma nueva</div>
            <input
              placeholder="Nombre de la forma"
              title="Nombre de la forma en la biblioteca del contrato (visible para todos los usuarios)"
              data-cc-tooltip="Nombre de la forma en la biblioteca del contrato"
              value={segmentedFormName}
              onChange={(e) => setSegmentedFormName(e.target.value)}
              style={input}
              data-testid="despiece-segmented-form-name"
            />
            <button
              type="button"
              onClick={saveSegmentedAsLibraryForm}
              style={{
                padding: '8px 12px',
                borderRadius: 8,
                border: `1px solid ${t.border}`,
                background: t.bgCard || '#fff',
                fontWeight: 700,
                cursor: 'pointer',
              }}
              data-testid="despiece-save-segmented-shape"
            >
              Guardar forma en biblioteca
            </button>
          </div>
        ) : null}

        <details style={{ marginBottom: 12 }}>
          <summary
            style={{ cursor: 'pointer', fontWeight: 700, fontSize: 'var(--cc-caption)' }}
            title="Dibuje una polilínea, selecciónela y asígnele nombre. Queda en la biblioteca del contrato."
            data-cc-tooltip="Dibuje una polilínea, selecciónela y asígnele nombre. Queda en la biblioteca del contrato."
          >
            Crear forma nueva desde polilínea
          </summary>
          <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
            <input
              placeholder="Nombre de la forma"
              title="Nombre de la forma en la biblioteca del contrato"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              style={input}
              data-testid="despiece-custom-name"
            />
            <button
              type="button"
              onClick={saveCustomShape}
              style={{
                padding: '8px 12px',
                borderRadius: 8,
                border: `1px solid ${t.border}`,
                background: t.bgCard || '#fff',
                fontWeight: 700,
                cursor: 'pointer',
              }}
              data-testid="despiece-save-custom-shape"
            >
              Guardar forma en biblioteca
            </button>
          </div>
        </details>

        {error ? <div style={{ color: '#b91c1c', fontWeight: 600, fontSize: 'var(--cc-caption)', marginBottom: 8 }}>{error}</div> : null}
        </div>

        <div style={{
          display: 'flex',
          justifyContent: 'flex-end',
          gap: 8,
          flexShrink: 0,
          padding: phoneFullscreen ? '12px 16px' : 0,
          borderTop: phoneFullscreen ? `1px solid ${t.border}` : undefined,
          background: phoneFullscreen ? (t.bgHover || '#f8fafc') : undefined,
        }}
        >
          <button type="button" onClick={onCancel} style={{ padding: '8px 12px', borderRadius: 8, border: `1px solid ${t.border}`, background: 'transparent', fontWeight: 700, cursor: 'pointer', minHeight: phoneFullscreen ? 44 : undefined }}>
            Cancelar
          </button>
          <button
            type="button"
            onClick={submit}
            style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: t.primary || '#0f766e', color: '#fff', fontWeight: 700, cursor: 'pointer', minHeight: phoneFullscreen ? 44 : undefined }}
            data-testid="despiece-pos-save"
          >
            Guardar posición
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * Sección del panel lateral: lista de cuadros + tabla tipo Excel.
 */
export function EsquemaDespiecePanel({
  t,
  ui,
  contratoId,
  schedules = [],
  activeId = null,
  onChangeSchedules,
  onActiveId,
  selectedPolyline = null,
  phoneFullscreenPopups = false,
  /** false en celular (fase 2 solo iPad/portátil). */
  allowDibujarParrilla = true,
  onDibujarParrilla = null,
  /** Notifica al editor si el popup «Agregar posición» está abierto (para ocultar avisos). */
  onPopupOpenChange = null,
}) {
  const [popup, setPopup] = useState(null) // null | { scheduleId, position? }
  const active = schedules.find((s) => s.id === activeId) || schedules[0] || null

  useEffect(() => {
    onPopupOpenChange?.(!!popup)
    return () => { onPopupOpenChange?.(false) }
  }, [popup]) // eslint-disable-line react-hooks/exhaustive-deps

  const setActive = (id) => onActiveId?.(id)

  const updateSchedule = (id, patch) => {
    const next = (schedules || []).map((s) => (
      s.id === id ? { ...s, ...patch, updatedAt: new Date().toISOString() } : s
    ))
    onChangeSchedules?.(next)
  }

  const addSchedule = () => {
    const s = createEmptySchedule('')
    const next = [...(schedules || []), s]
    onChangeSchedules?.(next)
    setActive(s.id)
  }

  const removeSchedule = (id) => {
    const next = (schedules || []).filter((s) => s.id !== id)
    onChangeSchedules?.(next)
    if (activeId === id) setActive(next[0]?.id || null)
  }

  const savePosition = (pos) => {
    if (!active) return
    const list = [...(active.positions || [])]
    const idx = list.findIndex((p) => p.id === pos.id)
    if (idx >= 0) list[idx] = pos
    else list.push(pos)
    updateSchedule(active.id, { positions: list })
    setPopup(null)
  }

  const deletePosition = (posId) => {
    if (!active) return
    updateSchedule(active.id, {
      positions: (active.positions || []).filter((p) => p.id !== posId),
    })
  }

  const totalKg = active ? computeScheduleTotalKg(active.positions || []) : 0

  return (
    <div data-testid="esquema-despiece-panel" style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={addSchedule}
          title="Cree un cuadro de despiece, indique su nombre y agregue posiciones."
          data-cc-tooltip="Cree un cuadro, indique su nombre y agregue posiciones"
          data-cc-tooltip-variant="short"
          style={{
            padding: '7px 10px',
            borderRadius: 8,
            border: 'none',
            background: t.primary || '#0f766e',
            color: '#fff',
            fontWeight: 700,
            cursor: 'pointer',
            fontSize: 'var(--cc-caption)',
          }}
          data-testid="despiece-add-cuadro"
        >
          + Nuevo cuadro
        </button>
      </div>

      {(schedules || []).length > 1 ? (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {schedules.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setActive(s.id)}
              style={{
                padding: '4px 8px',
                borderRadius: 6,
                border: `1px solid ${t.border}`,
                background: s.id === active?.id ? (t.primary || '#0f766e') : (t.bgCard || '#fff'),
                color: s.id === active?.id ? '#fff' : t.text,
                fontSize: 'var(--cc-caption)',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {s.nombre || '(sin nombre)'}
            </button>
          ))}
        </div>
      ) : null}

      {active ? (
        <>
          <label style={{ display: 'grid', gap: 4, fontSize: 'var(--cc-caption)', fontWeight: 700 }}>
            Nombre del cuadro (obligatorio)
            <input
              value={active.nombre || ''}
              onChange={(e) => updateSchedule(active.id, { nombre: e.target.value })}
              placeholder="Alcantarilla K1+316 – Cabezal Descole"
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '8px 10px',
                borderRadius: 8,
                border: `1px solid ${t.border}`,
                background: t.inputBg || '#fff',
                color: t.text,
                fontSize: 'var(--cc-sm)',
              }}
              data-testid="despiece-cuadro-nombre"
            />
          </label>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setPopup({ scheduleId: active.id, position: null })}
              style={{
                padding: '7px 10px',
                borderRadius: 8,
                border: `1px solid ${t.border}`,
                background: t.bgCard || '#fff',
                fontWeight: 700,
                cursor: 'pointer',
                fontSize: 'var(--cc-caption)',
              }}
              data-testid="despiece-add-posicion"
            >
              Agregar posición
            </button>
            {allowDibujarParrilla && typeof onDibujarParrilla === 'function' ? (
              <button
                type="button"
                title="Dibuja las varillas del cuadro en orden. Toque el inicio; luego puede continuar desde la última varilla. Sin contorno ni recubrimiento."
                data-cc-tooltip="Dibuja las varillas del cuadro en orden. Toque el inicio; luego puede continuar desde la última varilla. Sin contorno ni recubrimiento."
                data-cc-tooltip-variant="short"
                aria-label="Dibujar parrilla"
                onClick={() => onDibujarParrilla(active)}
                style={{
                  padding: '7px 10px',
                  borderRadius: 8,
                  border: `1px solid ${t.primary || '#0f766e'}`,
                  background: `color-mix(in srgb, ${t.primary || '#0f766e'} 12%, ${t.bgCard || '#fff'})`,
                  color: t.primary || '#0f766e',
                  fontWeight: 800,
                  cursor: 'pointer',
                  fontSize: 'var(--cc-caption)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
                data-testid="despiece-dibujar-parrilla"
              >
                <span aria-hidden style={{ fontSize: 'var(--cc-sm)', lineHeight: 1 }}>⊞</span>
                Dibujar parrilla
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => removeSchedule(active.id)}
              style={{
                padding: '7px 10px',
                borderRadius: 8,
                border: `1px solid ${t.border}`,
                background: 'transparent',
                color: '#b91c1c',
                fontWeight: 700,
                cursor: 'pointer',
                fontSize: 'var(--cc-caption)',
              }}
            >
              Eliminar cuadro
            </button>
          </div>

          <div style={{ overflowX: 'auto', border: `1px solid ${t.border}`, borderRadius: 8 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720, fontSize: 'var(--cc-caption)' }} data-testid="despiece-tabla">
              <thead>
                <tr>
                  {['Posición', 'N°', 'Espaciamiento', 'N° piezas', 'Ubicación', 'Parrilla', 'Long. parcial', 'Forma', 'Long. total', 'kg/m', 'Peso kg'].map((h) => (
                    <th
                      key={h}
                      style={{
                        padding: '6px 4px',
                        background: t.primary || '#0f766e',
                        color: '#fff',
                        textAlign: 'left',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(active.positions || []).map((pos, idx) => {
                  const norm = normalizeDespiecePosition(pos) || pos
                  const m = computePositionMetrics(norm)
                  const shape = findDespieceShape(contratoId, norm.shapeId)
                  return (
                    <tr
                      key={pos.id}
                      data-testid={`despiece-row-${pos.id}`}
                      onClick={() => setPopup({ scheduleId: active.id, position: norm })}
                      style={{ cursor: 'pointer', background: idx % 2 ? (ui?.wrap || '#f8fafc') : (t.bgCard || '#fff') }}
                    >
                      <td style={{ padding: '6px 4px', fontWeight: 700 }}>{norm.name}</td>
                      <td style={{ padding: '6px 4px' }}>{idx + 1}</td>
                      <td style={{ padding: '6px 4px' }}>{formatEspaciamiento(norm.spacingM)}</td>
                      <td style={{ padding: '6px 4px' }}>{m.ok ? m.pieces : '—'}</td>
                      <td style={{ padding: '6px 4px' }}>{formatUbicacion(norm)}</td>
                      <td style={{ padding: '6px 4px' }}>{formatParrilla(norm)}</td>
                      <td style={{ padding: '6px 4px' }}>{m.ok ? fmt2(m.partialM) : '—'}</td>
                      <td style={{ padding: '4px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <ShapeSvg shape={shape} size={72} pos={norm} showCotas />
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); deletePosition(pos.id) }}
                            style={{ border: 'none', background: 'transparent', color: '#b91c1c', cursor: 'pointer', fontWeight: 700 }}
                            aria-label="Eliminar posición"
                          >
                            ×
                          </button>
                        </div>
                      </td>
                      <td style={{ padding: '6px 4px' }}>{m.ok ? fmt2(m.totalM) : '—'}</td>
                      <td style={{ padding: '6px 4px' }}>{m.ok ? despieceFmtPesoKgM(m.pesoKgM) : '—'}</td>
                      <td style={{ padding: '6px 4px', fontWeight: 700 }}>{m.ok ? fmt2(m.pesoKg) : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div
            data-testid="despiece-total"
            style={{
              padding: '8px 10px',
              borderRadius: 8,
              border: `1px solid ${t.border}`,
              background: t.bgHover || 'rgba(15,118,110,0.08)',
              fontWeight: 800,
              fontSize: 'var(--cc-sm)',
            }}
          >
            Total: {fmt2(totalKg)} kg
          </div>
        </>
      ) : null}

      {popup ? (
        <EsquemaDespiecePositionPopup
          t={t}
          ui={ui}
          contratoId={contratoId}
          initial={popup.position}
          selectedPolyline={selectedPolyline}
          phoneFullscreen={!!phoneFullscreenPopups}
          onCancel={() => setPopup(null)}
          onSave={savePosition}
        />
      ) : null}
    </div>
  )
}

export { createEmptySchedule }
