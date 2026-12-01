/**
 * Selector de diámetro/tipo del catálogo → área fija + explicación (no editable).
 */
import { useEffect, useMemo, useState } from 'react'
import {
  componerObservacionDescuento,
  fetchAreasDescuentoTuberia,
  separarObservacionDescuento,
} from './sicoeAreasDescuentoTuberia.js'
import { redondearCantidadTotalDinamico } from './sicoeCantidadRedondeo.js'

export default function SicoeDescuentoTuberiaPicker({
  t,
  contratoId,
  apiFetch,
  editable,
  longitud,
  catalogoId,
  explicacionLocked,
  observacion,
  onApply,
}) {
  const [items, setItems] = useState([])
  const [areaId, setAreaId] = useState(catalogoId ? String(catalogoId) : '')
  const [nota, setNota] = useState(() => separarObservacionDescuento(observacion).nota)
  const [err, setErr] = useState(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      if (!contratoId) return
      try {
        const data = await fetchAreasDescuentoTuberia(apiFetch, contratoId)
        if (!cancelled) setItems(data.items || [])
      } catch (e) {
        if (!cancelled) setErr(String(e?.message || e))
      }
    })()
    return () => { cancelled = true }
  }, [apiFetch, contratoId])

  useEffect(() => {
    if (catalogoId) setAreaId(String(catalogoId))
  }, [catalogoId])

  const selected = useMemo(
    () => items.find((it) => String(it.id) === String(areaId)),
    [items, areaId],
  )

  const aplicar = () => {
    if (!selected || !editable) return
    const area = Number(selected.area_redondeada)
    const L = longitud === '' || longitud == null ? null : Number(String(longitud).replace(',', '.'))
    let cantTot = null
    if (Number.isFinite(L)) {
      // Descuento: cantidad total negativa = −(L × área) con regla vigente
      const prod = Math.abs(L) * area
      cantTot = -Math.abs(redondearCantidadTotalDinamico(prod))
    }
    const exp = selected.explicacion || explicacionLocked || ''
    onApply?.({
      espesor: area,
      ancho: null,
      cantidad_total: cantTot,
      descuento_tuberia_catalogo_id: selected.id,
      descuento_tuberia_explicacion: exp,
      observacion: componerObservacionDescuento(exp, nota),
    })
  }

  if (!items.length && !err) {
    return (
      <div style={{ fontSize: 12, color: t.textMuted, marginTop: 8 }}>
        Sin catálogo de descuento de tubería para este contrato.
      </div>
    )
  }

  return (
    <div style={{
      marginTop: 10,
      padding: 10,
      borderRadius: 10,
      border: `1px solid ${t.border}`,
      background: t.bg,
      display: 'flex',
      flexDirection: 'column',
      gap: 8,
    }}>
      <div style={{ fontWeight: 700, fontSize: 12, color: t.text }}>Descuento por volumen de tubería</div>
      {err && <div style={{ color: '#b91c1c', fontSize: 12 }}>{err}</div>}
      <label style={{ fontSize: 12, color: t.textMuted }}>
        Diámetro / tipo (catálogo)
        <select
          disabled={!editable}
          value={areaId}
          onChange={(e) => setAreaId(e.target.value)}
          style={{ width: '100%', marginTop: 4, padding: 8, borderRadius: 8, border: `1px solid ${t.border}` }}
        >
          <option value="">— Seleccionar —</option>
          {items.map((it) => (
            <option key={it.id} value={it.id}>
              {it.diametro_label} · {it.tipo}{it.es_filtro ? ' · filtro' : ''} → {Number(it.area_redondeada).toFixed(2)} m²
            </option>
          ))}
        </select>
      </label>
      {(selected?.explicacion || explicacionLocked) && (
        <div style={{ fontSize: 12, color: t.text, padding: 8, borderRadius: 8, background: t.bgCard || '#f8fafc', border: `1px solid ${t.border}` }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Explicación (automática)</div>
          {selected?.explicacion || explicacionLocked}
        </div>
      )}
      <label style={{ fontSize: 12, color: t.textMuted }}>
        Nota adicional (opcional)
        <textarea
          disabled={!editable}
          value={nota}
          onChange={(e) => setNota(e.target.value)}
          rows={2}
          style={{ width: '100%', marginTop: 4, padding: 8, borderRadius: 8, border: `1px solid ${t.border}`, resize: 'vertical' }}
        />
      </label>
      {editable && (
        <button
          type="button"
          disabled={!selected}
          onClick={aplicar}
          style={{
            alignSelf: 'flex-start',
            padding: '8px 12px',
            borderRadius: 8,
            border: 'none',
            background: selected ? (t.primary || '#2563eb') : t.border,
            color: '#fff',
            fontWeight: 700,
            cursor: selected ? 'pointer' : 'not-allowed',
          }}
        >
          Aplicar área del catálogo
        </button>
      )}
      {selected && (
        <div style={{ fontSize: 11, color: t.textMuted }}>
          El espesor (área) queda fijo en {Number(selected.area_redondeada).toFixed(2)} m² y no se edita a mano.
        </div>
      )}
    </div>
  )
}
