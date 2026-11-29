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
  DESPIECE_SEG_KIND_GANCHO,
  DESPIECE_SEG_KIND_RECTO,
  migrateSegmentedSegments,
  resolveShapeForDraw,
  VARILLA_SEGMENTOS_ID,
} from './esquemaDespieceSegmented.js'
import {
  canEditSegAngle,
  canEditSegKind,
  canMutateSegRows,
  fixedSegAngleLabel,
  fixedSegKind,
  isSegmentedShape,
  segCellTestId,
  spiralTableRows,
} from './esquemaDespieceSegTable.js'
import {
  findSegNavTarget,
  focusDomByTestId,
  focusNextHeaderField,
  segNavTestId,
} from './esquemaDespieceKeyboard.js'
import { ESQUEMA_UI_FS } from './esquemaUiTypography.js'
import {
  ACERO_SOLIDO_MSG,
  aceroPosColor,
} from './esquemaDespieceAceroSolido.js'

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
              y={o.y + i * 12 - ((o.lines.length - 1) * 12) / 2}
              textAnchor="middle"
              dominantBaseline="middle"
              fontWeight="700"
              fill="#0f172a"
              stroke="#fff"
              strokeWidth="2.5"
              paintOrder="stroke"
              style={{ fontSize: ESQUEMA_UI_FS.caption, fontWeight: 700 }}
              data-testid={i === 0 ? `despiece-cota-${o.id}` : undefined}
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
      title={shape.nombre}
      data-cc-tooltip={shape.nombre}
      data-cc-tooltip-variant="short"
      aria-label={shape.nombre}
      data-testid={`despiece-shape-${shape.id}`}
      style={{
        border: selected ? '2px solid #0f766e' : '1px solid #cbd5e1',
        borderRadius: 8,
        padding: 6,
        background: selected ? 'rgba(15,118,110,0.08)' : '#fff',
        cursor: 'pointer',
        textAlign: 'center',
        minWidth: 72,
        flex: '0 0 auto',
      }}
    >
      <ShapeSvg shape={shape} size={64} />
      <div style={{
        fontSize: ESQUEMA_UI_FS.caption,
        fontWeight: 700,
        marginTop: 4,
        color: '#0f172a',
        maxWidth: 88,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      }}
      >
        {shape.nombre}
      </div>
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
  /** false en celular (C-DES-12). */
  allowTomarDibujo = true,
  onTomarDelDibujo = null,
  /** Resultado de la sesión «Tomar del dibujo» → aplica al formulario. */
  tomarDibujoPayload = null,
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
    if (src?.segments?.length) {
      const mapped = src.segments.map((s) => ({ ...s }))
      return (src?.shapeId === VARILLA_SEGMENTOS_ID || mapped.some((s) => s?.kind === 'gancho' || s?.turn))
        ? migrateSegmentedSegments(mapped)
        : mapped
    }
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
  /** Nuevas posiciones: arranque desde horizontal. Legado sin flag conserva dibujo hacia arriba. */
  const [headingFromHorizontal, setHeadingFromHorizontal] = useState(
    () => initialNorm?.headingFromHorizontal === true || !initial,
  )
  const [aceroSolido, setAceroSolido] = useState(() => initialNorm?.aceroSolido || initial?.aceroSolido || null)
  const [piecesCalculated, setPiecesCalculated] = useState(
    () => !!(initialNorm?.piecesCalculated || initial?.piecesCalculated || initialNorm?.aceroSolido?.piecesCalculated),
  )
  const tomarPayloadRef = React.useRef(null)

  const shape = findDespieceShape(contratoId, shapeId) || getBuiltinShape(shapeId)
  const isSegmented = isSegmentedShape(shape, shapeId)
  const rowsMutable = canMutateSegRows(shape, shapeId)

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

  useEffect(() => {
    if (!tomarDibujoPayload || tomarDibujoPayload === tomarPayloadRef.current) return
    tomarPayloadRef.current = tomarDibujoPayload
    const p = tomarDibujoPayload
    if (p.error) {
      setError(p.error)
      return
    }
    setError('')
    if (p.shapeId) setShapeId(p.shapeId)
    if (Array.isArray(p.segments)) {
      setSegments(p.segments)
      setActiveSeg(p.segments[0]?.id || null)
    }
    if (p.pieces != null) setPieces(String(p.pieces))
    if (p.spacingM != null) setSpacingM(String(p.spacingM))
    if (p.ubicacion) setUbicacion(p.ubicacion)
    if (p.parrilla) setParrilla(p.parrilla)
    if (p.headingFromHorizontal) setHeadingFromHorizontal(true)
    if (p.aceroSolido) setAceroSolido(p.aceroSolido)
    setPiecesCalculated(!!p.piecesCalculated)
  }, [tomarDibujoPayload])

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
    headingFromHorizontal: isSegmented ? headingFromHorizontal : undefined,
  }
  const metrics = computePositionMetrics(draftPos)
  const drawShape = resolveShapeForDraw(shape, draftPos) || shape

  const updateSeg = (id, patch, { markHeadingRule } = {}) => {
    if (markHeadingRule) setHeadingFromHorizontal(true)
    setSegments((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  }

  const focusSegNavCell = (row, col) => {
    const seg = (segments || [])[row]
    if (!seg) return false
    const tid = segNavTestId(col, seg.id)
    if (!tid) return false
    setActiveSeg(seg.id)
    return focusDomByTestId(tid)
  }

  /** Navegación tipo Excel: Enter → siguiente; flechas entre celdas; Enter al final agrega fila. */
  const navigateSegCell = (rowIdx, col, direction, { allowAddRow = false } = {}) => {
    const target = findSegNavTarget(segments || [], rowIdx, col, {
      direction,
      shape,
      shapeId,
      allowAddRow: allowAddRow && rowsMutable,
    })
    if (!target) return
    if (target.addRow) {
      setSegments((prev) => {
        const next = [...(prev || []), blankSegmentedSegment(prev?.length || 0)]
        const renamed = next.map((s, i) => {
          const isHook = s.kind === DESPIECE_SEG_KIND_GANCHO
          return { ...s, name: isHook ? `Gancho ${i + 1}` : `Segmento ${i + 1}` }
        })
        const last = renamed[renamed.length - 1]
        setActiveSeg(last.id)
        queueMicrotask(() => {
          const firstCol = canEditSegKind(shape, shapeId) ? 'kind' : 'length'
          focusDomByTestId(segNavTestId(firstCol, last.id))
        })
        return renamed
      })
      return
    }
    focusSegNavCell(target.row, target.col)
  }

  const onSegCellKeyDown = (e, rowIdx, col) => {
    const key = e.key
    if (key === 'Enter') {
      e.preventDefault()
      navigateSegCell(rowIdx, col, 'next', { allowAddRow: true })
      return
    }
    if (key === 'ArrowRight') {
      e.preventDefault()
      navigateSegCell(rowIdx, col, 'right')
      return
    }
    if (key === 'ArrowLeft') {
      e.preventDefault()
      navigateSegCell(rowIdx, col, 'left')
      return
    }
    if (key === 'ArrowDown') {
      e.preventDefault()
      navigateSegCell(rowIdx, col, 'down')
      return
    }
    if (key === 'ArrowUp') {
      e.preventDefault()
      navigateSegCell(rowIdx, col, 'up')
    }
  }

  const onHeaderFieldKeyDown = (e, testId) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    focusNextHeaderField(testId)
  }

  const renameSegmented = (s, i) => {
    const isHook = s.kind === DESPIECE_SEG_KIND_GANCHO
    return {
      ...s,
      name: isHook ? `Gancho ${i + 1}` : `Segmento ${i + 1}`,
    }
  }

  const addSegmentedSeg = (focusFirstCell = false) => {
    setSegments((prev) => {
      const next = [...(prev || []), blankSegmentedSegment(prev?.length || 0)]
      const renamed = next.map(renameSegmented)
      const last = renamed[renamed.length - 1]
      setActiveSeg(last.id)
      if (focusFirstCell) {
        queueMicrotask(() => {
          const firstCol = canEditSegKind(shape, shapeId) ? 'kind' : 'length'
          focusDomByTestId(segNavTestId(firstCol, last.id))
        })
      }
      return renamed
    })
  }

  const removeSegmentedSeg = (id) => {
    setSegments((prev) => {
      if ((prev || []).length <= 1) return prev
      return prev.filter((s) => s.id !== id).map(renameSegmented)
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
      return list.map(renameSegmented)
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
      ...(isSegmented ? { headingFromHorizontal: !!headingFromHorizontal } : {}),
      ...(aceroSolido ? {
        aceroSolido: {
          ...aceroSolido,
          // El editor recalcula barras al detectar cambio de sólido / pieces.
          coverM: aceroSolido.coverM,
        },
        piecesCalculated: true,
      } : {}),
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
    width: phoneFullscreen ? '100%' : 'min(1280px, 96vw)',
    height: phoneFullscreen ? '100%' : undefined,
    maxHeight: phoneFullscreen ? '100%' : '94vh',
    overflow: phoneFullscreen ? 'hidden' : 'auto',
    padding: phoneFullscreen ? 0 : 16,
    boxShadow: phoneFullscreen ? 'none' : '0 20px 50px rgba(0,0,0,0.25)',
    display: phoneFullscreen ? 'flex' : 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
  }
  const input = {
    width: '100%',
    boxSizing: 'border-box',
    padding: '6px 8px',
    borderRadius: 6,
    border: `1px solid ${t.border}`,
    background: t.inputBg || '#fff',
    color: t.text,
    fontSize: ESQUEMA_UI_FS.input,
  }
  const inputCell = {
    ...input,
    padding: '4px 6px',
    minWidth: 0,
  }
  const inputKind = {
    ...inputCell,
    minWidth: 'calc(var(--cc-body) * 5.5)',
    width: '100%',
    whiteSpace: 'nowrap',
  }
  const label = { display: 'grid', gap: 4, fontSize: ESQUEMA_UI_FS.label, fontWeight: 700 }
  const thStyle = {
    padding: '6px 6px',
    background: t.primary || '#0f766e',
    color: '#fff',
    textAlign: 'left',
    whiteSpace: 'nowrap',
    fontSize: ESQUEMA_UI_FS.caption,
    fontWeight: 800,
  }
  const tdStyle = {
    padding: '4px 6px',
    borderBottom: `1px solid ${t.border}`,
    verticalAlign: 'middle',
    fontSize: ESQUEMA_UI_FS.caption,
  }
  const tdTipoStyle = {
    ...tdStyle,
    whiteSpace: 'nowrap',
    minWidth: 'calc(var(--cc-body) * 5.5)',
    overflow: 'visible',
  }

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
          <div style={{ fontSize: ESQUEMA_UI_FS.title, fontWeight: 800 }}>{initial ? 'Editar posición' : 'Agregar posición'}</div>
          <button type="button" onClick={onCancel} style={{ border: 'none', background: 'transparent', fontSize: ESQUEMA_UI_FS.lg, cursor: 'pointer', color: t.text, minWidth: 44, minHeight: 44 }}>×</button>
        </div>

        <div style={{
          flex: 1,
          minHeight: 0,
          overflow: phoneFullscreen ? 'auto' : 'auto',
          WebkitOverflowScrolling: phoneFullscreen ? 'touch' : undefined,
          padding: phoneFullscreen ? 16 : 0,
        }}
        >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: phoneFullscreen
              ? '1fr 1fr'
              : 'minmax(90px,1fr) minmax(140px,1.4fr) minmax(70px,0.7fr) minmax(90px,0.9fr) minmax(110px,1fr) minmax(100px,1fr)',
            gap: 8,
            marginBottom: 10,
            alignItems: 'end',
          }}
          data-testid="despiece-pos-header-row"
        >
          <label style={label}>
            Posición
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => onHeaderFieldKeyDown(e, 'despiece-pos-name')}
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
              onKeyDown={(e) => onHeaderFieldKeyDown(e, 'despiece-pos-diametro')}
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
              onChange={(e) => { setPieces(e.target.value); setPiecesCalculated(false) }}
              onKeyDown={(e) => onHeaderFieldKeyDown(e, 'despiece-pos-piezas')}
              inputMode="numeric"
              style={input}
              data-testid="despiece-pos-piezas"
            />
            {piecesCalculated ? (
              <span style={{ fontSize: ESQUEMA_UI_FS.caption, color: ui?.muted || '#64748b', fontWeight: 600 }} data-testid="despiece-piezas-calculado">
                calculado
              </span>
            ) : null}
          </label>
          <label style={label}>
            Espaciamiento
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input
                value={spacingM}
                onChange={(e) => setSpacingM(e.target.value)}
                onKeyDown={(e) => onHeaderFieldKeyDown(e, 'despiece-pos-espaciamiento')}
                placeholder="0,20"
                style={input}
                inputMode="decimal"
                data-testid="despiece-pos-espaciamiento"
              />
              <span style={{ fontWeight: 800, fontSize: ESQUEMA_UI_FS.caption }}>m</span>
            </div>
          </label>
          <label style={label}>
            Ubicación
            <select
              value={ubicacion}
              onChange={(e) => setUbicacion(e.target.value)}
              onKeyDown={(e) => onHeaderFieldKeyDown(e, 'despiece-pos-ubicacion')}
              style={input}
              data-testid="despiece-pos-ubicacion"
            >
              <option value="">—</option>
              <option value="Longitudinal">Longitudinal</option>
              <option value="Transversal">Transversal</option>
              <option value="Diagonal">Diagonal</option>
            </select>
          </label>
          <label style={label}>
            Parrilla
            <select
              value={parrilla}
              onChange={(e) => { setParrilla(e.target.value); if (e.target.value !== 'Doble') setParrillaCara('') }}
              onKeyDown={(e) => onHeaderFieldKeyDown(e, 'despiece-pos-parrilla')}
              style={input}
              data-testid="despiece-pos-parrilla"
            >
              <option value="">—</option>
              <option value="Sencilla">Sencilla</option>
              <option value="Doble">Doble</option>
            </select>
          </label>
        </div>
        {ubicacion === 'Diagonal' || parrilla === 'Doble' ? (
          <div style={{ display: 'flex', gap: 12, marginBottom: 10, flexWrap: 'wrap' }}>
            {ubicacion === 'Diagonal' ? (
              <label style={{ ...label, minWidth: 120 }}>
                Ángulo ubicación
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <input
                    value={anguloDeg}
                    onChange={(e) => setAnguloDeg(e.target.value)}
                    onKeyDown={(e) => onHeaderFieldKeyDown(e, 'despiece-pos-angulo')}
                    placeholder="45"
                    style={input}
                    inputMode="decimal"
                    data-testid="despiece-pos-angulo"
                  />
                  <span style={{ fontWeight: 800, fontSize: ESQUEMA_UI_FS.caption }}>°</span>
                </div>
              </label>
            ) : null}
            {parrilla === 'Doble' ? (
              <label style={{ ...label, minWidth: 200 }}>
                Cara de la parrilla doble
                <select
                  value={parrillaCara}
                  onChange={(e) => setParrillaCara(e.target.value)}
                  onKeyDown={(e) => onHeaderFieldKeyDown(e, 'despiece-pos-parrilla-cara')}
                  style={input}
                  data-testid="despiece-pos-parrilla-cara"
                >
                  <option value="">—</option>
                  <option value="Superior / Externa">Superior / Externa</option>
                  <option value="Inferior / Interna">Inferior / Interna</option>
                </select>
              </label>
            ) : null}
          </div>
        ) : null}

        {allowTomarDibujo && typeof onTomarDelDibujo === 'function' ? (
          <div style={{ marginBottom: 10 }}>
            <button
              type="button"
              title={ACERO_SOLIDO_MSG.takeFromDraw}
              data-cc-tooltip={ACERO_SOLIDO_MSG.takeFromDraw}
              data-cc-tooltip-variant="short"
              aria-label={ACERO_SOLIDO_MSG.takeFromDraw}
              onClick={() => onTomarDelDibujo({
                spacingM,
                diameter,
                name,
              })}
              style={{
                padding: '8px 12px',
                borderRadius: 8,
                border: `1px solid ${t.primary || '#0f766e'}`,
                background: 'rgba(15,118,110,0.08)',
                color: t.primary || '#0f766e',
                fontWeight: 800,
                cursor: 'pointer',
                fontSize: ESQUEMA_UI_FS.body,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
              }}
              data-testid="despiece-tomar-dibujo"
            >
              <span aria-hidden style={{ fontSize: ESQUEMA_UI_FS.lg, lineHeight: 1 }}>⌖</span>
              {ACERO_SOLIDO_MSG.takeFromDraw}
            </button>
          </div>
        ) : null}

        <div style={{ fontSize: ESQUEMA_UI_FS.caption, fontWeight: 800, marginBottom: 6 }}>Forma</div>
        <div
          style={{ display: 'flex', flexWrap: 'nowrap', gap: 8, marginBottom: 12, overflowX: 'auto', paddingBottom: 4 }}
          data-testid="despiece-shape-row"
        >
          {shapes.map((s) => (
            <ShapeThumb
              key={s.id}
              shape={s}
              selected={s.id === shapeId}
              onClick={() => {
                setShapeId(s.id)
                if (s.id === VARILLA_SEGMENTOS_ID || s.kind === 'segmented') {
                  setHeadingFromHorizontal(true)
                }
              }}
            />
          ))}
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: phoneFullscreen ? '1fr' : 'minmax(260px, 0.9fr) minmax(420px, 1.4fr)',
            gap: 14,
            alignItems: 'start',
            border: `1px solid ${t.border}`,
            borderRadius: 10,
            padding: 12,
            marginBottom: 12,
          }}
          data-testid="despiece-draw-table-row"
        >
          <div data-testid="despiece-draw-pane">
            <div style={{ fontSize: ESQUEMA_UI_FS.caption, fontWeight: 700, marginBottom: 8, color: ui?.muted || '#64748b' }}>
              {shape?.nombre || 'Forma'}
            </div>
            <ShapeSvg
              shape={drawShape || shape}
              highlightId={activeSeg}
              size={phoneFullscreen ? 220 : 300}
              pos={draftPos}
              showCotas
            />
          </div>
          <div data-testid="despiece-seg-table-wrap" style={{ minWidth: 0 }}>
            <div style={{ overflowX: 'auto', border: `1px solid ${t.border}`, borderRadius: 8 }}>
              <table
                style={{ width: '100%', borderCollapse: 'collapse', minWidth: shape?.kind === 'spiral' ? 420 : 720 }}
                data-testid="despiece-seg-table"
              >
                <thead>
                  <tr>
                    {['#', 'Tipo', 'Ángulo (°)', 'Longitud (m)', 'Variable', 'Mín (m)', 'Máx (m)', 'Acciones'].map((h) => (
                      <th key={h} style={thStyle}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shape?.kind === 'spiral' ? (
                    spiralTableRows().map((row, idx) => (
                      <tr key={row.id} data-testid={`despiece-spiral-row-${row.id}`}>
                        <td style={tdStyle}>{idx + 1}</td>
                        <td style={tdStyle}>{row.name}</td>
                        <td style={tdStyle}>—</td>
                        <td style={tdStyle}>
                          <input
                            value={spiral?.[row.id] ?? ''}
                            onChange={(e) => setSpiral((prev) => ({ ...(prev || {}), [row.id]: e.target.value, units: 'm' }))}
                            onFocus={() => setActiveSeg(null)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault()
                                const order = ['diametroM', 'pasoM', 'vueltas']
                                const i = order.indexOf(row.id)
                                const next = order[i + 1]
                                if (next) focusDomByTestId(`despiece-spiral-${next}`)
                              }
                            }}
                            style={inputCell}
                            inputMode="decimal"
                            data-testid={`despiece-spiral-${row.id}`}
                          />
                        </td>
                        <td style={tdStyle}>—</td>
                        <td style={tdStyle}>—</td>
                        <td style={tdStyle}>—</td>
                        <td style={tdStyle}>—</td>
                      </tr>
                    ))
                  ) : (
                    (segments || []).map((seg, segIdx) => {
                      const kind = isSegmented
                        ? (seg.kind || DESPIECE_SEG_KIND_RECTO)
                        : fixedSegKind(seg)
                      const angleEditable = canEditSegAngle(shape, shapeId, seg, segIdx)
                      const kindEditable = canEditSegKind(shape, shapeId)
                      const isVar = seg.mode === 'variable'
                      const prom = segmentLengthM(seg)
                      const rowActive = activeSeg === seg.id
                      return (
                        <tr
                          key={seg.id}
                          data-testid={`despiece-seg-row-${seg.id}`}
                          data-seg-index={segIdx}
                          onClick={() => setActiveSeg(seg.id)}
                          style={{
                            background: rowActive ? 'rgba(15,118,110,0.10)' : (segIdx % 2 ? (ui?.wrap || '#f8fafc') : 'transparent'),
                            cursor: 'pointer',
                            outline: rowActive ? `2px solid ${t.primary || '#0f766e'}` : undefined,
                            outlineOffset: -2,
                          }}
                        >
                          <td style={{ ...tdStyle, fontWeight: 800 }}>{segIdx + 1}</td>
                          <td style={tdTipoStyle}>
                            {kindEditable ? (
                              <select
                                value={kind}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => {
                                  const next = e.target.value
                                  updateSeg(seg.id, {
                                    kind: next,
                                    name: next === DESPIECE_SEG_KIND_GANCHO ? `Gancho ${segIdx + 1}` : `Segmento ${segIdx + 1}`,
                                    angleDeg: seg.angleDeg ?? '',
                                  })
                                }}
                                onKeyDown={(e) => onSegCellKeyDown(e, segIdx, 'kind')}
                                style={inputKind}
                                data-testid={`despiece-seg-kind-${seg.id}`}
                              >
                                <option value={DESPIECE_SEG_KIND_RECTO}>Recto</option>
                                <option value={DESPIECE_SEG_KIND_GANCHO}>Gancho</option>
                              </select>
                            ) : (
                              <span data-testid={`despiece-seg-kind-ro-${seg.id}`} style={{ whiteSpace: 'nowrap' }}>
                                {kind === DESPIECE_SEG_KIND_GANCHO ? 'Gancho' : 'Recto'}
                              </span>
                            )}
                          </td>
                          <td style={tdStyle}>
                            {angleEditable ? (
                              <input
                                value={seg.angleDeg ?? ''}
                                onClick={(e) => e.stopPropagation()}
                                onFocus={() => setActiveSeg(seg.id)}
                                onChange={(e) => updateSeg(
                                  seg.id,
                                  { angleDeg: e.target.value, turn: undefined },
                                  { markHeadingRule: segIdx === 0 },
                                )}
                                onKeyDown={(e) => onSegCellKeyDown(e, segIdx, 'angle')}
                                placeholder={segIdx === 0 ? 'vacío = →' : '90 o −45'}
                                title={segIdx === 0
                                  ? 'Ángulo inicial desde la horizontal a la derecha. Positivo = horario; negativo = antihorario. Vacío = horizontal.'
                                  : 'Positivo = horario; negativo = antihorario. Decimales OK.'}
                                data-cc-tooltip={segIdx === 0
                                  ? 'Ángulo inicial: + horario, − antihorario; vacío = horizontal'
                                  : 'Positivo = horario; negativo = antihorario.'}
                                style={inputCell}
                                inputMode="decimal"
                                data-testid={`despiece-seg-angle-${seg.id}`}
                              />
                            ) : (
                              <span data-testid={`despiece-seg-angle-ro-${seg.id}`}>
                                {fixedSegAngleLabel(shape, seg, segIdx)}
                              </span>
                            )}
                          </td>
                          <td style={tdStyle}>
                            {isVar ? (
                              <span data-testid={`despiece-seg-prom-${seg.id}`} style={{ fontWeight: 700, color: ui?.muted || '#64748b' }}>
                                {Number.isFinite(prom) ? fmt2(prom) : '—'}
                              </span>
                            ) : (
                              <input
                                value={seg.lengthM ?? ''}
                                onClick={(e) => e.stopPropagation()}
                                onFocus={() => setActiveSeg(seg.id)}
                                onChange={(e) => updateSeg(seg.id, { lengthM: e.target.value, units: 'm' })}
                                onKeyDown={(e) => onSegCellKeyDown(e, segIdx, 'length')}
                                style={inputCell}
                                inputMode="decimal"
                                data-testid={`despiece-seg-${seg.id}`}
                                data-cell={segCellTestId('length', seg.id)}
                              />
                            )}
                          </td>
                          <td style={{ ...tdStyle, textAlign: 'center' }}>
                            <input
                              type="checkbox"
                              checked={isVar}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => updateSeg(seg.id, {
                                mode: e.target.checked ? 'variable' : 'unica',
                                lengthM: e.target.checked ? '' : (seg.lengthM || ''),
                              })}
                              onKeyDown={(e) => onSegCellKeyDown(e, segIdx, 'var')}
                              data-testid={`despiece-seg-var-${seg.id}`}
                              aria-label="Variable"
                            />
                          </td>
                          <td style={tdStyle}>
                            {isVar ? (
                              <input
                                value={seg.minM ?? ''}
                                onClick={(e) => e.stopPropagation()}
                                onFocus={() => setActiveSeg(seg.id)}
                                onChange={(e) => updateSeg(seg.id, { minM: e.target.value, units: 'm' })}
                                onKeyDown={(e) => onSegCellKeyDown(e, segIdx, 'min')}
                                style={inputCell}
                                inputMode="decimal"
                                data-testid={`despiece-seg-min-${seg.id}`}
                              />
                            ) : '—'}
                          </td>
                          <td style={tdStyle}>
                            {isVar ? (
                              <input
                                value={seg.maxM ?? ''}
                                onClick={(e) => e.stopPropagation()}
                                onFocus={() => setActiveSeg(seg.id)}
                                onChange={(e) => updateSeg(seg.id, { maxM: e.target.value, units: 'm' })}
                                onKeyDown={(e) => onSegCellKeyDown(e, segIdx, 'max')}
                                style={inputCell}
                                inputMode="decimal"
                                data-testid={`despiece-seg-max-${seg.id}`}
                              />
                            ) : '—'}
                          </td>
                          <td style={tdStyle}>
                            {rowsMutable ? (
                              <div style={{ display: 'flex', gap: 4 }} onClick={(e) => e.stopPropagation()}>
                                <button type="button" title="Subir" aria-label="Subir segmento" onClick={() => moveSegmentedSeg(seg.id, -1)} disabled={segIdx === 0} style={{ border: `1px solid ${t.border}`, borderRadius: 4, background: '#fff', cursor: segIdx === 0 ? 'default' : 'pointer', opacity: segIdx === 0 ? 0.4 : 1, padding: '2px 6px', fontWeight: 700 }}>↑</button>
                                <button type="button" title="Bajar" aria-label="Bajar segmento" onClick={() => moveSegmentedSeg(seg.id, 1)} disabled={segIdx >= segments.length - 1} style={{ border: `1px solid ${t.border}`, borderRadius: 4, background: '#fff', cursor: segIdx >= segments.length - 1 ? 'default' : 'pointer', opacity: segIdx >= segments.length - 1 ? 0.4 : 1, padding: '2px 6px', fontWeight: 700 }}>↓</button>
                                <button type="button" title="Eliminar" aria-label="Quitar segmento" onClick={() => removeSegmentedSeg(seg.id)} disabled={(segments || []).length <= 1} style={{ border: 'none', background: 'transparent', color: '#b91c1c', cursor: (segments || []).length <= 1 ? 'default' : 'pointer', opacity: (segments || []).length <= 1 ? 0.4 : 1, fontWeight: 800 }}>×</button>
                              </div>
                            ) : (
                              <span style={{ color: ui?.muted || '#94a3b8' }}>—</span>
                            )}
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
            {rowsMutable ? (
              <button
                type="button"
                onClick={addSegmentedSeg}
                data-testid="despiece-add-segment"
                style={{
                  marginTop: 8,
                  padding: '8px 12px',
                  borderRadius: 8,
                  border: `1px dashed ${t.primary || '#0f766e'}`,
                  background: 'rgba(15,118,110,0.06)',
                  color: t.primary || '#0f766e',
                  fontWeight: 800,
                  cursor: 'pointer',
                  fontSize: ESQUEMA_UI_FS.body,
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
            <div style={{ fontSize: ESQUEMA_UI_FS.caption, color: ui?.muted || '#64748b', fontWeight: 700 }}>Longitud parcial</div>
            <div style={{ fontWeight: 800, fontSize: ESQUEMA_UI_FS.body }}>
              {metrics.partialOk ? `${fmt2(metrics.partialM)} m` : '—'}
            </div>
          </div>
          <div data-testid="despiece-live-total">
            <div style={{ fontSize: ESQUEMA_UI_FS.caption, color: ui?.muted || '#64748b', fontWeight: 700 }}>Longitud total</div>
            <div style={{ fontWeight: 800, fontSize: ESQUEMA_UI_FS.body }}>
              {metrics.ok ? `${fmt2(metrics.totalM)} m` : '—'}
            </div>
          </div>
          <div data-testid="despiece-live-peso">
            <div style={{ fontSize: ESQUEMA_UI_FS.caption, color: ui?.muted || '#64748b', fontWeight: 700 }}>Peso</div>
            <div style={{ fontWeight: 800, fontSize: ESQUEMA_UI_FS.body }}>
              {metrics.ok ? `${fmt2(metrics.pesoKg)} kg` : '—'}
              {metrics.ok ? (
                <span style={{ fontSize: ESQUEMA_UI_FS.caption, fontWeight: 600, marginLeft: 6, color: ui?.muted || '#64748b' }}>
                  ({despieceFmtPesoKgM(metrics.pesoKgM)} kg/m)
                </span>
              ) : null}
            </div>
          </div>
        </div>

        {isSegmented ? (
          <div style={{ display: 'grid', gap: 8, marginBottom: 12 }} data-testid="despiece-save-segmented-form">
            <div style={{ fontSize: ESQUEMA_UI_FS.caption, fontWeight: 800 }}>Guardar varilla como forma nueva</div>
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
            style={{ cursor: 'pointer', fontWeight: 700, fontSize: ESQUEMA_UI_FS.caption }}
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

        {error ? <div style={{ color: '#b91c1c', fontWeight: 600, fontSize: ESQUEMA_UI_FS.caption, marginBottom: 8 }}>{error}</div> : null}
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
          <button type="button" onClick={onCancel} style={{ padding: '8px 12px', borderRadius: 8, border: `1px solid ${t.border}`, background: 'transparent', fontWeight: 700, cursor: 'pointer', fontSize: ESQUEMA_UI_FS.body, minHeight: phoneFullscreen ? 44 : undefined }}>
            Cancelar
          </button>
          <button
            type="button"
            onClick={submit}
            style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: t.primary || '#0f766e', color: '#fff', fontWeight: 700, cursor: 'pointer', fontSize: ESQUEMA_UI_FS.body, minHeight: phoneFullscreen ? 44 : undefined }}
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
  /** C-DES-12: false en celular. */
  allowTomarDibujo = true,
  onTomarDelDibujo = null,
  tomarDibujoPayload = null,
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
                      <td style={{ padding: '6px 4px', fontWeight: 700 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <span
                            data-testid={`despiece-pos-color-${pos.id}`}
                            title="Color de la posición en el dibujo"
                            style={{
                              width: 12,
                              height: 12,
                              borderRadius: 3,
                              background: aceroPosColor(idx),
                              flex: '0 0 auto',
                              border: '1px solid rgba(0,0,0,0.15)',
                            }}
                          />
                          {norm.name}
                        </span>
                      </td>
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
          allowTomarDibujo={!!allowTomarDibujo && !phoneFullscreenPopups}
          onTomarDelDibujo={onTomarDelDibujo}
          tomarDibujoPayload={tomarDibujoPayload}
          onCancel={() => setPopup(null)}
          onSave={savePosition}
        />
      ) : null}
    </div>
  )
}

export { createEmptySchedule }
