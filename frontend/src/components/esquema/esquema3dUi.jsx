/**
 * UI del modo 3D: popup de cotas/longitud, toolbar de 6 caras + isométricas.
 */
import React, { useState } from 'react'
import { SICOE_HERRAMIENTA_POPUP_Z } from '../../modules/sicoe-obra/sicoeZIndex'
import {
  ESQUEMA_3D_VIEWS,
  extrudeModeForView,
  isEsquema3dDrawView,
  normalizeViewId,
  viewPastelFor,
} from './esquema3dViews.js'
import { formatVolumeM3 } from './esquema3dSolids.js'
import {
  alturaFromCotasText,
  formatCota3,
  resolveExtrudeCotasPair,
  syncExtrudeCotasFields,
} from './esquema3dCalc.js'

export { alturaFromCotasText, resolveExtrudeCotasPair, syncExtrudeCotasFields }

export function Esquema3dViewToolbar({
  t,
  viewId,
  onView,
  iconBtn,
  ghost,
}) {
  const current = normalizeViewId(viewId)
  const drawViews = ESQUEMA_3D_VIEWS.filter((v) => v.draw)
  const isoViews = ESQUEMA_3D_VIEWS.filter((v) => !v.draw)
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
      {drawViews.map((v) => {
        const tip = `${v.label} (dibujo)`
        return (
          <button
            key={v.id}
            type="button"
            title={tip}
            data-cc-tooltip={tip}
            data-cc-tooltip-variant="short"
            data-testid={`esquema-3d-view-${v.id}`}
            aria-label={v.label}
            onClick={() => onView(v.id)}
            style={{
              ...iconBtn(t, current === v.id),
              display: 'inline-flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 2,
              fontSize: 'var(--cc-caption)',
              fontWeight: 700,
              minWidth: 44,
              padding: '4px 6px',
              lineHeight: 1.1,
            }}
          >
            <CubeFaceIcon
              face={v.face || v.id}
              active={current === v.id}
              primary={t.primary || '#0f766e'}
              pastel={viewPastelFor(v.id)?.face}
            />
            <span>{viewShort(v.id)}</span>
          </button>
        )
      })}
      <span style={{ width: 1, alignSelf: 'stretch', background: t.border || '#cbd5e1', margin: '0 2px' }} />
      {isoViews.map((v) => {
        const tip = `${v.label} (solo vista)`
        return (
          <button
            key={v.id}
            type="button"
            title={tip}
            data-cc-tooltip={tip}
            data-cc-tooltip-variant="short"
            aria-label={v.label}
            onClick={() => onView(v.id)}
            style={{
              ...iconBtn(t, current === v.id),
              fontSize: 'var(--cc-caption)',
              fontWeight: 700,
              minWidth: 36,
              padding: '6px 8px',
            }}
          >
            {viewShort(v.id)}
          </button>
        )
      })}
      {!isEsquema3dDrawView(current) ? (
        <span style={{ ...ghost(t), fontSize: 'var(--cc-caption)', opacity: 0.85 }}>
          Vista isométrica: inspección y acotado
        </span>
      ) : null}
    </span>
  )
}

/** Ícono de cubo isométrico con la cara de la vista en su color pastel. */
function CubeFaceIcon({ face, active, primary, pastel }) {
  const stroke = active ? primary : '#64748b'
  const fillFace = pastel || (active ? primary : '#94a3b8')
  const fillDim = active ? 'rgba(15,118,110,0.10)' : '#e2e8f0'
  // Cubo isométrico simple (vista 3/4)
  // Caras: top trapecio, front parallelogram, right parallelogram
  const top = '8,2 18,2 22,6 12,6'
  const front = '8,2 12,6 12,16 8,12'
  const right = '18,2 22,6 22,16 18,12'
  // Para bottom/back/left usamos las caras opuestas con el mismo esquema visual
  // remarcando la cara correspondiente del cubo dibujado.
  let highlight = top
  if (face === 'front' || face === 'back') highlight = front
  if (face === 'right' || face === 'left' || face === 'side') highlight = right
  if (face === 'bottom') highlight = '8,12 12,16 22,16 18,12'
  return (
    <svg width="26" height="18" viewBox="0 0 30 18" aria-hidden="true">
      <polygon points={top} fill={face === 'top' ? fillFace : fillDim} stroke={stroke} strokeWidth="1" />
      <polygon points={front} fill={(face === 'front' || face === 'back') ? fillFace : fillDim} stroke={stroke} strokeWidth="1" />
      <polygon points={right} fill={(face === 'right' || face === 'left' || face === 'side') ? fillFace : fillDim} stroke={stroke} strokeWidth="1" />
      {face === 'bottom' ? (
        <polygon points={highlight} fill={fillFace} stroke={stroke} strokeWidth="1.2" />
      ) : null}
    </svg>
  )
}

function viewShort(id) {
  switch (normalizeViewId(id)) {
    case 'top': return 'Sup'
    case 'bottom': return 'Inf'
    case 'front': return 'Front'
    case 'back': return 'Post'
    case 'left':
    case 'side': return 'Izq'
    case 'right': return 'Der'
    case 'iso-ne': return 'NE'
    case 'iso-nw': return 'NO'
    case 'iso-se': return 'SE'
    case 'iso-sw': return 'SO'
    default: return id
  }
}

const EXTRUDE_COTA_PLACEHOLDERS = {
  superior: '1502,234',
  altura: '0,631',
  inferior: '1501,603',
}

/**
 * Fila editable Cota superior | Altura | Cota inferior (o Longitud) para el
 * panel de propiedades al seleccionar un sólido extruido (C-3D-05).
 */
export function EsquemaSolidExtrudeFields({
  t,
  ui,
  mode = 'cotas', // 'cotas' | 'length'
  initialCotas = null,
  defaultLengthM = null,
  onApply,
}) {
  const [cotas, setCotas] = useState(() => {
    if (initialCotas && (initialCotas.superior != null || initialCotas.inferior != null)) {
      const superior = initialCotas.superior != null ? String(initialCotas.superior) : ''
      const inferior = initialCotas.inferior != null ? String(initialCotas.inferior) : ''
      const altura = initialCotas.altura != null
        ? String(initialCotas.altura)
        : (() => {
          const s = Number(String(superior).replace(',', '.'))
          const i = Number(String(inferior).replace(',', '.'))
          return Number.isFinite(s) && Number.isFinite(i) ? formatCota3(s - i) : ''
        })()
      return { superior, inferior, altura, lastKept: 'inferior' }
    }
    return { superior: '', inferior: '', altura: '', lastKept: 'inferior' }
  })
  const [lengthM, setLengthM] = useState(() => (
    defaultLengthM != null && Number(defaultLengthM) > 0 ? String(defaultLengthM) : ''
  ))
  const [error, setError] = useState('')
  const fieldInputStyle = {
    ...inputStyle(t),
    fontSize: 12,
    minHeight: 32,
    width: '100%',
    boxSizing: 'border-box',
  }
  const editCota = (field) => (e) => {
    setError('')
    setCotas((prev) => syncExtrudeCotasFields(prev, field, e.target.value))
  }
  const apply = () => {
    setError('')
    if (mode === 'cotas') {
      const resolved = resolveExtrudeCotasPair(cotas)
      if (!resolved.ok) {
        setError(resolved.error || 'Revise las cotas.')
        return
      }
      onApply?.({
        cotaSuperior: resolved.cotaSuperior,
        cotaInferior: resolved.cotaInferior,
        altura: resolved.altura,
      }, (err) => setError(err || ''))
    } else {
      onApply?.({ lengthM }, (err) => setError(err || ''))
    }
  }
  return (
    <div data-testid="esquema-solid-extrude-fields" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {mode === 'cotas' ? (
        <div
          data-testid="esquema-props-cotas-fila"
          style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6, alignItems: 'end' }}
        >
          <label style={{ ...labelStyle(t), margin: 0, fontSize: 'var(--cc-caption)' }} title="Cota superior (m)">
            Cota superior
            <input
              value={cotas.superior}
              onChange={editCota('superior')}
              onBlur={apply}
              style={fieldInputStyle}
              inputMode="decimal"
              data-testid="esquema-props-cota-sup"
            />
          </label>
          <label style={{ ...labelStyle(t), margin: 0, fontSize: 'var(--cc-caption)' }} title="Altura = superior − inferior (±)">
            Altura
            <input
              value={cotas.altura}
              onChange={editCota('altura')}
              onBlur={apply}
              style={fieldInputStyle}
              inputMode="decimal"
              data-testid="esquema-props-altura"
            />
          </label>
          <label style={{ ...labelStyle(t), margin: 0, fontSize: 'var(--cc-caption)' }} title="Cota inferior (m)">
            Cota inferior
            <input
              value={cotas.inferior}
              onChange={editCota('inferior')}
              onBlur={apply}
              style={fieldInputStyle}
              inputMode="decimal"
              data-testid="esquema-props-cota-inf"
            />
          </label>
        </div>
      ) : (
        <label style={{ ...labelStyle(t), margin: 0, fontSize: 'var(--cc-caption)' }} title="Longitud de extrusión (m)">
          Longitud (m)
          <input
            value={lengthM}
            onChange={(e) => { setError(''); setLengthM(e.target.value) }}
            onBlur={apply}
            style={fieldInputStyle}
            inputMode="decimal"
            data-testid="esquema-props-longitud"
          />
        </label>
      )}
      {error ? (
        <div style={{ color: '#b91c1c', fontSize: 'var(--cc-caption)', fontWeight: 600 }}>{error}</div>
      ) : null}
      {ui?.muted ? null : null}
    </div>
  )
}

export function Esquema3dExtrudePopup({
  t,
  ui,
  mode, // 'cotas' | 'length'
  onCancel,
  onConfirm,
  defaultLengthM = null,
  /** Valores al editar un sólido ya extruido; null = extrusión nueva (placeholders). */
  initialCotas = null,
  editing = false,
  phoneFullscreen = false,
}) {
  const [cotas, setCotas] = useState(() => {
    if (initialCotas && (initialCotas.superior != null || initialCotas.inferior != null)) {
      const superior = initialCotas.superior != null ? String(initialCotas.superior) : ''
      const inferior = initialCotas.inferior != null ? String(initialCotas.inferior) : ''
      const altura = initialCotas.altura != null
        ? String(initialCotas.altura)
        : (() => {
          const s = Number(String(superior).replace(',', '.'))
          const i = Number(String(inferior).replace(',', '.'))
          return Number.isFinite(s) && Number.isFinite(i) ? formatCota3(s - i) : ''
        })()
      return { superior, inferior, altura, lastKept: 'inferior' }
    }
    return { superior: '', inferior: '', altura: '', lastKept: 'inferior' }
  })
  const [lengthM, setLengthM] = useState(() => {
    if (defaultLengthM != null && Number(defaultLengthM) > 0) return String(defaultLengthM)
    // Nueva extrusión por longitud: vacío + placeholder (no precargar 0.30).
    return editing && defaultLengthM != null ? String(defaultLengthM) : ''
  })
  const [error, setError] = useState('')

  const editCota = (field) => (e) => {
    const value = e.target.value
    setError('')
    setCotas((prev) => syncExtrudeCotasFields(prev, field, value))
  }

  const submit = () => {
    setError('')
    if (mode === 'cotas') {
      const resolved = resolveExtrudeCotasPair(cotas)
      if (!resolved.ok) {
        setError(resolved.error || 'Revise las cotas.')
        return
      }
      onConfirm(
        {
          cotaSuperior: resolved.cotaSuperior,
          cotaInferior: resolved.cotaInferior,
          altura: resolved.altura,
        },
        (err) => setError(err || ''),
      )
    } else {
      onConfirm({ lengthM }, (err) => setError(err || ''))
    }
  }

  const fieldInputStyle = {
    ...inputStyle(t),
    fontSize: phoneFullscreen ? 16 : 13,
    minHeight: phoneFullscreen ? 44 : 36,
    width: '100%',
    boxSizing: 'border-box',
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-phone-fullscreen={phoneFullscreen ? '1' : '0'}
      style={{
        position: 'fixed', inset: 0, zIndex: SICOE_HERRAMIENTA_POPUP_Z,
        background: t.overlay || 'rgba(15,23,42,0.45)',
        display: 'flex',
        alignItems: phoneFullscreen ? 'stretch' : 'center',
        justifyContent: phoneFullscreen ? 'stretch' : 'center',
        padding: phoneFullscreen ? 0 : 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        data-testid="esquema-extruir-popup"
        data-editing={editing ? '1' : '0'}
        style={{
          width: phoneFullscreen ? '100%' : 'min(560px, 96vw)',
          height: phoneFullscreen ? '100%' : undefined,
          maxHeight: phoneFullscreen ? '100%' : undefined,
          background: t.bgCard || '#fff',
          border: phoneFullscreen ? 'none' : `1px solid ${t.border}`,
          borderRadius: phoneFullscreen ? 0 : 12,
          boxShadow: phoneFullscreen ? 'none' : t.shadow,
          padding: phoneFullscreen ? 0 : 16,
          display: phoneFullscreen ? 'flex' : 'block',
          flexDirection: 'column',
          overflow: 'hidden',
          boxSizing: 'border-box',
        }}
      >
        <div style={{
          flex: phoneFullscreen ? 1 : undefined,
          minHeight: 0,
          overflow: phoneFullscreen ? 'auto' : undefined,
          WebkitOverflowScrolling: phoneFullscreen ? 'touch' : undefined,
          padding: phoneFullscreen ? 16 : 0,
        }}
        >
          <div style={{ fontWeight: 800, fontSize: phoneFullscreen ? 18 : 16, color: t.text, marginBottom: 12 }}>
            {mode === 'cotas'
              ? (editing ? 'Editar extrusión por cotas' : 'Extruir por cotas')
              : (editing ? 'Editar extrusión por profundidad' : 'Extruir por profundidad')}
          </div>
          {mode === 'cotas' ? (
            <div
              data-testid="esquema-extruir-cotas-fila"
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr 1fr',
                gap: 10,
                alignItems: 'end',
              }}
            >
              <label style={{ ...labelStyle(t), margin: 0 }} title="Cota superior (m). Referencia de partida del sólido.">
                Cota superior
                <input
                  value={cotas.superior}
                  onChange={editCota('superior')}
                  placeholder={EXTRUDE_COTA_PLACEHOLDERS.superior}
                  title="Cota superior (m)"
                  style={fieldInputStyle}
                  inputMode="decimal"
                  data-testid="esquema-extruir-cota-sup"
                />
              </label>
              <label style={{ ...labelStyle(t), margin: 0 }} title="Altura = cota superior − cota inferior (±). Positiva baja; negativa sube.">
                Altura
                <input
                  value={cotas.altura}
                  onChange={editCota('altura')}
                  placeholder={EXTRUDE_COTA_PLACEHOLDERS.altura}
                  title="Altura (m): superior − inferior (±)"
                  style={fieldInputStyle}
                  inputMode="decimal"
                  data-testid="esquema-extruir-altura"
                />
              </label>
              <label style={{ ...labelStyle(t), margin: 0 }} title="Cota inferior (m). Se calcula con superior y altura, o define la altura.">
                Cota inferior
                <input
                  value={cotas.inferior}
                  onChange={editCota('inferior')}
                  placeholder={EXTRUDE_COTA_PLACEHOLDERS.inferior}
                  title="Cota inferior (m)"
                  style={fieldInputStyle}
                  inputMode="decimal"
                  data-testid="esquema-extruir-cota-inf"
                />
              </label>
            </div>
          ) : (
            <label style={labelStyle(t)} title="Longitud / profundidad perpendicular a la cara (m).">
              Longitud / profundidad (m)
              <input
                value={lengthM}
                onChange={(e) => setLengthM(e.target.value)}
                placeholder="0,30"
                title="Longitud de extrusión (m)"
                style={fieldInputStyle}
                inputMode="decimal"
                data-testid="esquema-extruir-longitud"
              />
            </label>
          )}
          {error ? (
            <div style={{ marginTop: 10, color: '#b91c1c', fontSize: 'var(--cc-sm)', fontWeight: 600 }}>{error}</div>
          ) : null}
        </div>
        <div style={{
          display: 'flex',
          gap: 8,
          justifyContent: 'flex-end',
          marginTop: phoneFullscreen ? 0 : 16,
          flexShrink: 0,
          padding: phoneFullscreen ? '12px 16px' : 0,
          borderTop: phoneFullscreen ? `1px solid ${t.border}` : undefined,
          background: phoneFullscreen ? (t.bgHover || '#f8fafc') : undefined,
        }}
        >
          <button type="button" onClick={onCancel} style={{ ...btnGhost(t), minHeight: phoneFullscreen ? 44 : undefined }}>Cancelar</button>
          <button type="button" onClick={submit} style={{ ...btnPrimary(t), minHeight: phoneFullscreen ? 44 : undefined }}>
            {editing ? 'Aplicar' : 'Extruir'}
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * Panel lateral Solevar (estilo Excel): filas con forma, dimensiones, área,
 * casillas Base/Tapa, cotas y altura. Resalte en dibujo al pasar sobre la fila.
 */
export function Esquema3dSolevarPanel({
  t,
  ui,
  mode, // 'frustum' | 'apex'
  rows = [], // [{ id, forma, dimensiones, areaLabel, isApex }]
  onHoverEntity = null,
  onCancel,
  onConfirm,
  defaultCotaBase = '98',
  defaultCotaTapa = '100',
}) {
  const closedRows = rows.filter((r) => !r.isApex)
  const apexRow = rows.find((r) => r.isApex) || null
  const [baseId, setBaseId] = useState(closedRows[0]?.id || null)
  const [topId, setTopId] = useState(
    mode === 'apex' ? (apexRow?.id || null) : (closedRows[1]?.id || closedRows[0]?.id || null),
  )
  const [cotaBase, setCotaBase] = useState(String(defaultCotaBase))
  const [cotaTapa, setCotaTapa] = useState(String(defaultCotaTapa))
  const [error, setError] = useState('')

  const alturaM = (() => {
    const a = Number(String(cotaTapa).replace(',', '.'))
    const b = Number(String(cotaBase).replace(',', '.'))
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null
    return Math.abs(a - b)
  })()

  const pickBase = (id) => {
    setBaseId(id)
    if (mode !== 'apex' && topId === id) {
      const other = closedRows.find((r) => r.id !== id)
      if (other) setTopId(other.id)
    }
  }
  const pickTop = (id) => {
    if (mode === 'apex') return
    setTopId(id)
    if (baseId === id) {
      const other = closedRows.find((r) => r.id !== id)
      if (other) setBaseId(other.id)
    }
  }

  const submit = () => {
    setError('')
    if (mode === 'frustum') {
      if (!baseId || !topId || baseId === topId) {
        setError('Marque una Base y una Tapa distintas.')
        return
      }
      onConfirm({
        mode: 'frustum',
        baseEntityId: baseId,
        topEntityId: topId,
        cotaBase,
        cotaTapa,
      }, (err) => setError(err || ''))
    } else {
      if (!baseId) {
        setError('Indique la base.')
        return
      }
      onConfirm({
        mode: 'apex',
        baseEntityId: baseId,
        apexEntityId: apexRow?.id || null,
        cotaBase,
        cotaTapa,
      }, (err) => setError(err || ''))
    }
  }

  const th = {
    padding: '6px 5px',
    fontSize: 'var(--cc-caption)',
    fontWeight: 800,
    textAlign: 'left',
    color: '#fff',
    background: t.primary || '#0f766e',
    borderBottom: `1px solid ${t.border}`,
    whiteSpace: 'nowrap',
  }
  const td = {
    padding: '7px 5px',
    fontSize: 'var(--cc-caption)',
    color: t.text,
    borderBottom: `1px solid ${t.border}`,
    verticalAlign: 'middle',
  }

  return (
    <div data-testid="esquema-solevar-panel" style={{ display: 'grid', gap: 10 }}>
      <div style={{ fontSize: 'var(--cc-caption)', color: ui?.muted || '#64748b', lineHeight: 1.35 }}>
        {mode === 'apex'
          ? 'Marque base, cotas y oprima Solevar'
          : 'Marque Base y Tapa, cotas y oprima Solevar'}
      </div>
      <div style={{ overflowX: 'auto', border: `1px solid ${t.border}`, borderRadius: 8 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 280 }}>
          <thead>
            <tr>
              <th style={th}>Contorno</th>
              <th style={th}>Forma</th>
              <th style={th}>Dimensiones</th>
              <th style={th}>Área (m²)</th>
              <th style={{ ...th, textAlign: 'center' }}>Base</th>
              <th style={{ ...th, textAlign: 'center' }}>Tapa</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => {
              const isBase = baseId === row.id
              const isTop = mode === 'apex'
                ? !!row.isApex
                : topId === row.id
              return (
                <tr
                  key={row.id || idx}
                  data-testid={`esquema-solevar-row-${row.id}`}
                  onMouseEnter={() => onHoverEntity?.(row.id)}
                  onMouseLeave={() => onHoverEntity?.(null)}
                  onPointerEnter={() => onHoverEntity?.(row.id)}
                  onPointerLeave={() => onHoverEntity?.(null)}
                  onTouchStart={() => onHoverEntity?.(row.id)}
                  onFocus={() => onHoverEntity?.(row.id)}
                  onBlur={() => onHoverEntity?.(null)}
                  style={{
                    background: (isBase || isTop)
                      ? `color-mix(in srgb, ${t.primary || '#0f766e'} 10%, ${t.bgCard || '#fff'})`
                      : (idx % 2 ? (ui?.wrap || '#f8fafc') : (t.bgCard || '#fff')),
                  }}
                >
                  <td style={td}>{idx + 1}</td>
                  <td style={{ ...td, fontWeight: 700 }}>{row.forma}</td>
                  <td style={td}>{row.dimensiones}</td>
                  <td style={{ ...td, fontVariantNumeric: 'tabular-nums' }}>{row.areaLabel}</td>
                  <td style={{ ...td, textAlign: 'center' }}>
                    {row.isApex ? '—' : (
                      <input
                        type="radio"
                        name="solevar-base"
                        checked={isBase}
                        onChange={() => pickBase(row.id)}
                        data-testid={`esquema-solevar-base-${row.id}`}
                        aria-label={`Base: ${row.forma}`}
                      />
                    )}
                  </td>
                  <td style={{ ...td, textAlign: 'center' }}>
                    {mode === 'apex' ? (
                      row.isApex ? (
                        <span style={{ fontWeight: 800, color: t.primary || '#0f766e' }}>✓</span>
                      ) : '—'
                    ) : (
                      <input
                        type="radio"
                        name="solevar-tapa"
                        checked={isTop}
                        onChange={() => pickTop(row.id)}
                        data-testid={`esquema-solevar-tapa-${row.id}`}
                        aria-label={`Tapa: ${row.forma}`}
                      />
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <label style={labelStyle(t)}>
        Cota de la base (m)
        <input
          value={cotaBase}
          onChange={(e) => setCotaBase(e.target.value)}
          style={inputStyle(t)}
          inputMode="decimal"
          data-testid="esquema-solevar-cota-base"
        />
      </label>
      <label style={labelStyle(t)}>
        {mode === 'apex' ? 'Cota del vértice (m)' : 'Cota de la tapa (m)'}
        <input
          value={cotaTapa}
          onChange={(e) => setCotaTapa(e.target.value)}
          style={inputStyle(t)}
          inputMode="decimal"
          data-testid="esquema-solevar-cota-tapa"
        />
      </label>
      <div
        data-testid="esquema-solevar-altura"
        style={{
          padding: '8px 10px',
          borderRadius: 8,
          border: `1px solid ${t.border}`,
          background: t.bgHover || 'rgba(15,118,110,0.08)',
          fontSize: 'var(--cc-caption)',
          color: t.text,
        }}
      >
        <span style={{ fontWeight: 700, color: ui?.muted || '#64748b' }}>Altura calculada</span>
        <div style={{ fontWeight: 800, fontSize: 'var(--cc-body)', marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>
          {alturaM != null ? `${alturaM.toFixed(2)} m` : '—'}
        </div>
      </div>

      {error ? (
        <div style={{ color: '#b91c1c', fontSize: 'var(--cc-caption)', fontWeight: 600 }}>{error}</div>
      ) : null}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button type="button" onClick={onCancel} style={btnGhost(t)} data-testid="esquema-solevar-cancel">
          Cancelar
        </button>
        <button type="button" onClick={submit} style={btnPrimary(t)} data-testid="esquema-solevar-confirm">
          Solevar
        </button>
      </div>
    </div>
  )
}

export function Esquema3dVolumeHint({ t, volumeM3 }) {
  if (volumeM3 == null || !Number.isFinite(volumeM3)) return null
  return (
    <span style={{
      fontSize: 'var(--cc-caption)',
      fontWeight: 700,
      color: t.text,
      padding: '4px 8px',
      borderRadius: 6,
      background: t.bgHover || 'rgba(15,118,110,0.12)',
    }}
    >
      V = {formatVolumeM3(volumeM3)}
    </span>
  )
}

function labelStyle(t) {
  return { display: 'grid', gap: 4, fontSize: 'var(--cc-caption)', fontWeight: 700, color: t.text }
}
function inputStyle(t) {
  return {
    width: '100%',
    boxSizing: 'border-box',
    padding: '8px 10px',
    borderRadius: 8,
    border: `1px solid ${t.border}`,
    background: t.inputBg || '#fff',
    color: t.text,
    fontSize: 'var(--cc-sm)',
  }
}
function btnGhost(t) {
  return {
    padding: '8px 12px',
    borderRadius: 8,
    border: `1px solid ${t.border}`,
    background: 'transparent',
    color: t.text,
    fontWeight: 700,
    cursor: 'pointer',
  }
}
function btnPrimary(t) {
  return {
    padding: '8px 14px',
    borderRadius: 8,
    border: 'none',
    background: t.primary || '#0f766e',
    color: '#fff',
    fontWeight: 700,
    cursor: 'pointer',
  }
}

export { extrudeModeForView }
