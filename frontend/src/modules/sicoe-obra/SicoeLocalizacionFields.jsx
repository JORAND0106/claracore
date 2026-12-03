import { useMemo, useState } from 'react'
import SicoeFiltroPkMapa from './SicoeFiltroPkMapa'
import { sugerirGeometriaTipo } from './sicoeHuellasEspacial.js'

const inpStyle = (t, err) => ({
  width: '100%',
  padding: '8px 12px',
  borderRadius: '8px',
  fontSize: 'var(--cc-sm)',
  background: t.bg,
  color: t.text,
  boxSizing: 'border-box',
  border: `1px solid ${err ? '#EF4444' : t.border}`,
  outline: 'none',
})

/**
 * Bloque de localización PK + costado + abscisas + nodos (reporte único o registro).
 */
export default function SicoeLocalizacionFields({
  t,
  token,
  contratoId,
  value,
  onChange,
  errores = {},
  pkIds = [],
  nodos = [],
  readOnly = false,
  showTitle = true,
  /** Tras clic en el plano con GPS capturado (persistir en backend desde el padre). */
  onGpsCapturado = null,
  /** Pantallazo JPEG del plano en el punto del clic (adjuntar como gráfico desde el padre). */
  onMapaCapturado = null,
  /** Unidad del ítem (para sugerir punto/línea/área). */
  unidadItem = '',
}) {
  const [nodoIniSugg, setNodoIniSugg] = useState([])
  const [nodoFinSugg, setNodoFinSugg] = useState([])
  const [nodoIniWarn, setNodoIniWarn] = useState(false)
  const [nodoFinWarn, setNodoFinWarn] = useState(false)

  const nVerts = Array.isArray(value?.coordsVertices) ? value.coordsVertices.length : 0
  const sugerido = useMemo(
    () => sugerirGeometriaTipo(
      { unidad: unidadItem, abs_inicio: value?.absInicio, abs_final: value?.absFinal },
      nVerts || (value?.coordLat != null ? 1 : 0),
    ),
    [unidadItem, value?.absInicio, value?.absFinal, value?.coordLat, nVerts],
  )
  const geoTipo = value?.geometriaTipo || sugerido

  const patch = (p) => {
    const next = { ...value, ...p }
    if (!next.geometriaTipo) next.geometriaTipo = sugerido
    onChange?.(next)
    const lat = p.coordLat ?? next.coordLat
    const lng = p.coordLng ?? next.coordLng
    if (
      p.coordLat != null &&
      p.coordLng != null &&
      lat != null &&
      lng != null &&
      !Number.isNaN(+lat) &&
      !Number.isNaN(+lng) &&
      typeof onGpsCapturado === 'function'
    ) {
      onGpsCapturado(next)
    }
  }

  const pkRow = value?.pkSeleccionado
  const pkIdStr = pkRow?.id != null ? String(pkRow.id) : (value?.pk_id_id != null ? String(value.pk_id_id) : '')

  if (readOnly) {
    return (
      <div>
        {showTitle && (
          <div style={{ fontSize: 'var(--cc-label)', fontWeight: 800, color: '#F59E0B', letterSpacing: '1px', textTransform: 'uppercase', marginBottom: '12px' }}>
            📍 Localización
          </div>
        )}
        <div style={{ padding: '10px 12px', borderRadius: '8px', border: `1px solid ${t.border}`, background: t.bg, fontSize: 'var(--cc-sm)', color: t.textMuted, marginBottom: '10px' }}>
          {pkRow?.pk_id || pkIdStr || '—'}
          {(pkRow?.civ || value?.civ) && (
            <span> · CIV: {pkRow?.civ || value?.civ} · {pkRow?.tramo || value?.tramo || '—'} · {pkRow?.infraestructura || value?.infraestructura || '—'} · {pkRow?.calzada || value?.calzada || '—'}</span>
          )}
          <div style={{ marginTop: 4 }}>Geometría: {geoTipo || '—'}</div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '10px', fontSize: 'var(--cc-sm)' }}>
          <div>
            <span style={{ color: t.textMuted, fontSize: 'var(--cc-caption)', fontWeight: 700 }}>Costado</span>
            <div>{String(value?.margen || value?.calzada || value?.costado || '').trim() || '\u00a0'}</div>
          </div>
          <div><span style={{ color: t.textMuted, fontSize: 'var(--cc-caption)', fontWeight: 700 }}>Abs. inicio</span><div>{value?.absInicio ?? '—'}</div></div>
          <div><span style={{ color: t.textMuted, fontSize: 'var(--cc-caption)', fontWeight: 700 }}>Abs. final</span><div>{value?.absFinal ?? '—'}</div></div>
          <div><span style={{ color: t.textMuted, fontSize: 'var(--cc-caption)', fontWeight: 700 }}>Nodos</span><div>{value?.nodoIni || '—'} → {value?.nodoFin || '—'}</div></div>
        </div>
      </div>
    )
  }

  return (
    <div>
      {showTitle && (
        <div style={{ fontSize: 'var(--cc-label)', fontWeight: 800, color: '#F59E0B', letterSpacing: '1px', textTransform: 'uppercase', marginBottom: '12px' }}>
          📍 Localización
        </div>
      )}

      <div style={{ marginBottom: 12 }}>
        <label style={{ fontSize: 'var(--cc-sm)', fontWeight: 600, color: t.textMuted, display: 'block', marginBottom: 4 }}>
          Tipo de geometría
        </label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {['punto', 'linea', 'area'].map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => patch({ geometriaTipo: g })}
              style={{
                background: geoTipo === g ? t.primary : 'transparent',
                color: geoTipo === g ? '#fff' : t.text,
                border: `1px solid ${geoTipo === g ? t.primary : t.border}`,
                borderRadius: 8,
                padding: '6px 12px',
                fontWeight: 700,
                fontSize: 'var(--cc-caption)',
                cursor: 'pointer',
                textTransform: 'capitalize',
              }}
            >
              {g === 'linea' ? 'Línea' : g === 'area' ? 'Área' : 'Punto'}
              {sugerido === g && !value?.geometriaTipo ? ' · sugerido' : ''}
            </button>
          ))}
        </div>
        <div style={{ marginTop: 4, fontSize: 'var(--cc-caption)', color: t.textMuted }}>
          {geoTipo === 'area'
            ? 'Cada clic en el mapa agrega un vértice del perímetro (≥3 para cerrar).'
            : geoTipo === 'punto'
              ? 'Un clic fija el nodo (PK_ID). Puntos cercanos se pegan al mismo nodo.'
              : 'Clic = inicio; abscisas definen el tramo de la franja sobre el eje.'}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 180px', gap: '12px', alignItems: 'start' }}>
        <div>
          <label style={{ fontSize: 'var(--cc-sm)', fontWeight: 600, color: t.textMuted, display: 'block', marginBottom: '4px' }}>
            PK-ID (polígono) *
          </label>
          <SicoeFiltroPkMapa
            t={t}
            token={token}
            contratoId={contratoId}
            pkList={pkIds}
            pkIdSeleccionado={pkIdStr}
            pkLabel={pkRow?.pk_id || ''}
            onSeleccionar={({ pk_id_id, coordLat, coordLng, mapaScreenshot, screenshotOnly }) => {
              const found = pkIds.find((p) => String(p.id) === String(pk_id_id))
              if (!found) return
              if (!screenshotOnly) {
                if (geoTipo === 'area' && coordLat != null && coordLng != null) {
                  const prev = Array.isArray(value?.coordsVertices) ? [...value.coordsVertices] : []
                  prev.push({ lat: coordLat, lng: coordLng })
                  patch({
                    pkSeleccionado: found,
                    pk_id_id: found.id,
                    coordLat: prev[0]?.lat ?? coordLat,
                    coordLng: prev[0]?.lng ?? coordLng,
                    coordsVertices: prev,
                    geometriaTipo: 'area',
                  })
                } else {
                  patch({
                    pkSeleccionado: found,
                    pk_id_id: found.id,
                    coordLat: coordLat ?? null,
                    coordLng: coordLng ?? null,
                    geometriaTipo: value?.geometriaTipo || sugerido,
                  })
                }
              }
              if (mapaScreenshot && typeof onMapaCapturado === 'function') {
                onMapaCapturado(mapaScreenshot)
              }
            }}
            onLimpiar={() => patch({
              pkSeleccionado: null,
              pk_id_id: null,
              coordLat: null,
              coordLng: null,
              coordsVertices: [],
            })}
          />
          {pkRow && (
            <div style={{ marginTop: '6px', padding: '8px 12px', background: t.bg, borderRadius: '6px', fontSize: 'var(--cc-label)', color: t.textMuted }}>
              CIV: {pkRow.civ || '—'} · {pkRow.tramo || '—'} · {pkRow.infraestructura || '—'} · {pkRow.calzada || '—'}
            </div>
          )}
          {errores.pk && <span style={{ color: '#EF4444', fontSize: 'var(--cc-label)' }}>{errores.pk}</span>}
          {geoTipo === 'area' && nVerts > 0 && (
            <div style={{ marginTop: 6, fontSize: 'var(--cc-caption)', color: t.textMuted, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span>{nVerts} vértice{nVerts === 1 ? '' : 's'}{nVerts >= 3 ? ' · polígono listo' : ''}</span>
              <button
                type="button"
                onClick={() => patch({ coordsVertices: [] })}
                style={{
                  background: 'transparent',
                  border: `1px solid ${t.border}`,
                  borderRadius: 6,
                  color: t.textMuted,
                  cursor: 'pointer',
                  fontSize: 'var(--cc-caption)',
                  padding: '2px 8px',
                }}
              >
                Limpiar vértices
              </button>
            </div>
          )}
          <div style={{ marginTop: '6px', fontSize: 'var(--cc-caption)', color: t.textMuted, lineHeight: 1.4 }}>
            Pulse el polígono en el mapa para fijar el punto de localización (coordenadas y pantallazo del plano se guardan automáticamente).
          </div>
        </div>

        <div>
          <label style={{ fontSize: 'var(--cc-sm)', fontWeight: 600, color: t.textMuted, display: 'block', marginBottom: '4px' }}>
            Costado *
          </label>
          <select
            value={String(value?.margen || '').startsWith('Otro:') ? 'Otro' : (value?.margen || '')}
            onChange={(e) => patch({ margen: e.target.value === 'Otro' ? 'Otro: ' : e.target.value })}
            style={inpStyle(t, errores.margen)}
          >
            <option value="">-- Seleccionar --</option>
            {['Izquierda', 'Central', 'Derecha', 'Única', 'Otro'].map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
          {String(value?.margen || '').startsWith('Otro:') && (
            <input
              value={String(value.margen).replace('Otro: ', '')}
              onChange={(e) => patch({ margen: `Otro: ${e.target.value}` })}
              placeholder="Especificar..."
              style={{ ...inpStyle(t, false), marginTop: '6px' }}
            />
          )}
          {errores.margen && <span style={{ color: '#EF4444', fontSize: 'var(--cc-label)' }}>{errores.margen}</span>}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '12px', marginTop: 12 }}>
        {[
          ['absInicio', 'Abs. inicial', 'absInicio'],
          ['absFinal', 'Abs. final', 'absFinal'],
        ].map(([field, label, errKey]) => (
          <div key={field}>
            <label style={{ fontSize: 'var(--cc-sm)', fontWeight: 600, color: t.textMuted, display: 'block', marginBottom: '4px' }}>{label} *</label>
            <input
              type="number"
              step="0.01"
              value={value?.[field] ?? ''}
              onChange={(e) => patch({ [field]: e.target.value })}
              placeholder="0.00"
              style={inpStyle(t, errores[errKey])}
            />
            {errores[errKey] && <span style={{ color: '#EF4444', fontSize: 'var(--cc-label)' }}>{errores[errKey]}</span>}
          </div>
        ))}

        {[
          ['nodoIni', 'Nodo inicial', 'nodoIni', nodoIniSugg, setNodoIniSugg, nodoIniWarn, setNodoIniWarn],
          ['nodoFin', 'Nodo final', 'nodoFin', nodoFinSugg, setNodoFinSugg, nodoFinWarn, setNodoFinWarn],
        ].map(([field, label, errKey, sugg, setSugg, warn, setWarn]) => (
          <div key={field} style={{ position: 'relative' }}>
            <label style={{ fontSize: 'var(--cc-sm)', fontWeight: 600, color: t.textMuted, display: 'block', marginBottom: '4px' }}>{label} *</label>
            <input
              value={value?.[field] || ''}
              onChange={(e) => {
                patch({ [field]: e.target.value })
                setWarn(false)
                if (e.target.value.length > 1) {
                  setSugg(nodos.filter((n) => n.toLowerCase().includes(e.target.value.toLowerCase())).slice(0, 8))
                } else setSugg([])
              }}
              onBlur={() => {
                if (value?.[field] && !nodos.includes(value[field])) setWarn(true)
                setTimeout(() => setSugg([]), 200)
              }}
              placeholder={`${label}...`}
              style={inpStyle(t, errores[errKey])}
            />
            {sugg.length > 0 && (
              <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: t.bgCard, border: `1px solid ${t.border}`, borderRadius: '6px', zIndex: 10 }}>
                {sugg.map((n) => (
                  <div
                    key={n}
                    onMouseDown={() => { patch({ [field]: n }); setSugg([]); setWarn(false) }}
                    style={{ padding: '6px 10px', cursor: 'pointer', fontSize: 'var(--cc-sm)', color: t.text }}
                  >
                    {n}
                  </div>
                ))}
              </div>
            )}
            {warn && <span style={{ color: '#F59E0B', fontSize: 'var(--cc-label)' }}>⚠️ No existe en presupuesto</span>}
            {errores[errKey] && <span style={{ color: '#EF4444', fontSize: 'var(--cc-label)' }}>{errores[errKey]}</span>}
          </div>
        ))}
      </div>
    </div>
  )
}
