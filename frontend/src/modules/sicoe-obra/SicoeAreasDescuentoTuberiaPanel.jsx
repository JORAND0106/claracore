/**
 * Administración del catálogo de áreas de descuento de tubería (Dev / Contratista gerencial).
 */
import { useCallback, useEffect, useState } from 'react'
import {
  aplicarAreaDescuentoTuberia,
  calcularAreaDescuentoCliente,
  esUsuarioAdminCatalogoTuberia,
  fetchAreasDescuentoTuberia,
  formatearExplicacionAreaCliente,
  upsertAreaDescuentoTuberia,
} from './sicoeAreasDescuentoTuberia.js'

const emptyForm = () => ({
  id: null,
  diametro_label: '',
  diametro_m: '',
  radio_exterior_m: '',
  tipo: 'medio',
  es_filtro: false,
  activo: true,
})

export default function SicoeAreasDescuentoTuberiaPanel({
  t,
  contratoId,
  usuario,
  apiFetch,
  open,
  onClose,
}) {
  const [items, setItems] = useState([])
  const [form, setForm] = useState(emptyForm)
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const puede = esUsuarioAdminCatalogoTuberia(usuario)

  const load = useCallback(async () => {
    if (!contratoId || !open) return
    setErr(null)
    try {
      const data = await fetchAreasDescuentoTuberia(apiFetch, contratoId, { todos: puede })
      setItems(data.items || [])
    } catch (e) {
      setErr(String(e?.message || e))
    }
  }, [apiFetch, contratoId, open, puede])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    try {
      const r = parseFloat(String(form.radio_exterior_m).replace(',', '.'))
      if (!(r > 0)) {
        setPreview(null)
        return
      }
      const calc = calcularAreaDescuentoCliente(r, form.tipo, { esFiltro: !!form.es_filtro })
      const exp = formatearExplicacionAreaCliente({
        diametroLabel: form.diametro_label || '—',
        radioExteriorM: r,
        tipo: form.tipo,
        areaExacta: calc.area_exacta,
        areaRedondeada: calc.area_redondeada,
        esFiltro: !!form.es_filtro,
      })
      setPreview({ ...calc, explicacion: exp })
    } catch {
      setPreview(null)
    }
  }, [form.radio_exterior_m, form.tipo, form.es_filtro, form.diametro_label])

  if (!open) return null

  const guardar = async () => {
    if (!puede) return
    setBusy(true)
    setErr(null)
    try {
      const body = {
        id: form.id || undefined,
        diametro_label: form.diametro_label.trim(),
        diametro_m: form.diametro_m === '' ? null : Number(String(form.diametro_m).replace(',', '.')),
        radio_exterior_m: Number(String(form.radio_exterior_m).replace(',', '.')),
        tipo: form.tipo,
        es_filtro: !!form.es_filtro,
        activo: !!form.activo,
      }
      const res = await upsertAreaDescuentoTuberia(apiFetch, contratoId, body)
      const impacto = res.impacto || {}
      const n = Number(impacto.no_sellados || 0)
      if (n > 0) {
        const ok = window.confirm(
          `Este cambio afectaría ${n} registro(s) no sellado(s) vinculados a este diámetro. `
          + 'Los sellados no se modifican. ¿Actualizar esos registros ahora?',
        )
        if (ok && res.item?.id) {
          await aplicarAreaDescuentoTuberia(apiFetch, contratoId, res.item.id)
        }
      }
      setForm(emptyForm())
      await load()
    } catch (e) {
      setErr(String(e?.message || e))
    } finally {
      setBusy(false)
    }
  }

  const editar = (it) => {
    setForm({
      id: it.id,
      diametro_label: it.diametro_label || '',
      diametro_m: it.diametro_m ?? '',
      radio_exterior_m: it.radio_exterior_m ?? '',
      tipo: it.tipo || 'medio',
      es_filtro: !!it.es_filtro,
      activo: it.activo !== false,
    })
  }

  const card = {
    background: t.bgCard || t.bg,
    border: `1px solid ${t.border}`,
    borderRadius: 12,
    padding: 16,
    maxWidth: 720,
    width: '100%',
    maxHeight: '90vh',
    overflow: 'auto',
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Catálogo áreas descuento tubería"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(15,23,42,0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose?.() }}
    >
      <div style={card} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 12 }}>
          <div>
            <div style={{ fontWeight: 800, fontSize: 16, color: t.text }}>
              Áreas de descuento de tubería
            </div>
            <div style={{ fontSize: 12, color: t.textMuted, marginTop: 4 }}>
              Un valor por diámetro y tipo (completo / medio). Floor a 2 decimales.
            </div>
          </div>
          <button type="button" onClick={onClose} style={{ border: `1px solid ${t.border}`, background: t.bg, borderRadius: 8, padding: '6px 10px', cursor: 'pointer' }}>
            Cerrar
          </button>
        </div>

        {!puede && (
          <div style={{ color: t.textMuted, fontSize: 13, marginBottom: 10 }}>
            Solo lectura. Administración: Desarrollador o Contratista gerencial.
          </div>
        )}
        {err && <div style={{ color: '#b91c1c', fontSize: 13, marginBottom: 8 }}>{err}</div>}

        {puede && (
          <div style={{ display: 'grid', gap: 8, marginBottom: 16, padding: 12, border: `1px solid ${t.border}`, borderRadius: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <label style={{ fontSize: 12, color: t.textMuted }}>
                Diámetro (etiqueta)
                <input
                  value={form.diametro_label}
                  onChange={(e) => setForm((f) => ({ ...f, diametro_label: e.target.value }))}
                  placeholder='36"'
                  style={{ width: '100%', marginTop: 4, padding: 8, borderRadius: 8, border: `1px solid ${t.border}` }}
                />
              </label>
              <label style={{ fontSize: 12, color: t.textMuted }}>
                Radio exterior (m)
                <input
                  value={form.radio_exterior_m}
                  onChange={(e) => setForm((f) => ({ ...f, radio_exterior_m: e.target.value }))}
                  placeholder="0.55"
                  style={{ width: '100%', marginTop: 4, padding: 8, borderRadius: 8, border: `1px solid ${t.border}` }}
                />
              </label>
              <label style={{ fontSize: 12, color: t.textMuted }}>
                Tipo
                <select
                  value={form.tipo}
                  onChange={(e) => setForm((f) => ({ ...f, tipo: e.target.value }))}
                  style={{ width: '100%', marginTop: 4, padding: 8, borderRadius: 8, border: `1px solid ${t.border}` }}
                >
                  <option value="medio">Medio tubo</option>
                  <option value="completo">Tubo completo</option>
                </select>
              </label>
              <label style={{ fontSize: 12, color: t.textMuted, display: 'flex', alignItems: 'center', gap: 8, marginTop: 18 }}>
                <input
                  type="checkbox"
                  checked={!!form.es_filtro}
                  onChange={(e) => setForm((f) => ({ ...f, es_filtro: e.target.checked }))}
                />
                Tubo filtro (mín. 0,01 m²)
              </label>
            </div>
            {preview && (
              <div style={{ fontSize: 12, color: t.text, background: t.bg, padding: 8, borderRadius: 8 }}>
                <div><b>Área:</b> {preview.area_redondeada.toFixed(2)} m²</div>
                <div style={{ marginTop: 4 }}>{preview.explicacion}</div>
              </div>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                disabled={busy || !form.diametro_label || !form.radio_exterior_m}
                onClick={guardar}
                style={{
                  padding: '8px 14px',
                  borderRadius: 8,
                  border: 'none',
                  background: t.primary || '#2563eb',
                  color: '#fff',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {form.id ? 'Actualizar' : 'Agregar'}
              </button>
              {form.id && (
                <button type="button" onClick={() => setForm(emptyForm())} style={{ padding: '8px 12px', borderRadius: 8, border: `1px solid ${t.border}`, background: t.bg, cursor: 'pointer' }}>
                  Nuevo
                </button>
              )}
            </div>
          </div>
        )}

        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: t.textMuted }}>
              <th style={{ padding: '6px 4px' }}>Ø</th>
              <th style={{ padding: '6px 4px' }}>Tipo</th>
              <th style={{ padding: '6px 4px' }}>Radio</th>
              <th style={{ padding: '6px 4px' }}>Área</th>
              <th style={{ padding: '6px 4px' }} />
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.id} style={{ borderTop: `1px solid ${t.border}`, opacity: it.activo === false ? 0.5 : 1 }}>
                <td style={{ padding: '8px 4px' }}>{it.diametro_label}{it.es_filtro ? ' (filtro)' : ''}</td>
                <td style={{ padding: '8px 4px' }}>{it.tipo}</td>
                <td style={{ padding: '8px 4px' }}>{it.radio_exterior_m}</td>
                <td style={{ padding: '8px 4px', fontWeight: 700 }}>{Number(it.area_redondeada).toFixed(2)}</td>
                <td style={{ padding: '8px 4px' }}>
                  {puede && (
                    <button type="button" onClick={() => editar(it)} style={{ border: 'none', background: 'transparent', color: t.primary, cursor: 'pointer', fontWeight: 600 }}>
                      Editar
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!items.length && (
              <tr>
                <td colSpan={5} style={{ padding: 12, color: t.textMuted }}>Sin áreas en el catálogo.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
