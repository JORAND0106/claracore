import { useCallback, useEffect, useState } from 'react'
import CcModalBrandHeader from '../components/CcModalBrandHeader'
import { formatEntradaNumero, formatSalidaNumero, fmtCant } from './almacenShared'
import {
  COLOR_POR_REGULARIZAR,
  motivosPorRegularizarTexto,
} from './porRegularizarHelpers'

function parseIdOpcional(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return { ok: true, value: null }
  const n = Number(s)
  if (!Number.isInteger(n) || n <= 0) return { ok: false, value: null }
  return { ok: true, value: n }
}

export default function PorRegularizarPanel({
  api,
  ui,
  theme,
  puedeRegularizar = true,
  onClose,
  onChanged,
}) {
  const [data, setData] = useState({ contadores: {}, entradas: [], salidas: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyKey, setBusyKey] = useState(null)
  const [valores, setValores] = useState({})

  const reload = useCallback(() => {
    setError('')
    return api.listPorRegularizar()
      .then((d) => setData({
        contadores: d?.contadores || {},
        entradas: Array.isArray(d?.entradas) ? d.entradas : [],
        salidas: Array.isArray(d?.salidas) ? d.salidas : [],
      }))
      .catch((e) => setError(e.message || 'No se pudo cargar'))
      .finally(() => setLoading(false))
  }, [api])

  useEffect(() => { reload() }, [reload])

  const setValor = (key, v) => setValores((prev) => ({ ...prev, [key]: v }))

  const regularizar = async (tipo, row) => {
    const key = `${tipo}-${row.id}`
    const parsed = parseIdOpcional(valores[key])
    if (!parsed.ok) {
      setError(tipo === 'entrada'
        ? 'El ID de la OC debe ser un número entero positivo.'
        : 'El ID de la línea de entrada debe ser un número entero positivo.')
      return
    }
    setBusyKey(key)
    setError('')
    try {
      if (tipo === 'entrada') {
        await api.regularizarEntrada(row.id, parsed.value != null ? { orden_compra_id: parsed.value } : {})
      } else {
        await api.regularizarSalida(row.id, parsed.value != null ? { entrada_item_id: parsed.value } : {})
      }
      setValores((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
      await reload()
      onChanged?.()
    } catch (e) {
      setError(e.message || 'No se pudo regularizar')
    } finally {
      setBusyKey(null)
    }
  }

  const c = data.contadores || {}
  const nEntradas = c.total_entradas ?? c.entradas ?? data.entradas.length
  const nSalidas = c.total_salidas ?? c.salidas ?? data.salidas.length
  const total = c.total ?? (Number(nEntradas) + Number(nSalidas))
  const muted = ui?.textMuted || '#64748b'
  const cell = { padding: '6px 8px', borderBottom: `1px solid ${ui?.borderColor || '#e2e8f0'}`, verticalAlign: 'middle', fontSize: 'var(--cc-sm)' }

  const renderFila = (tipo, row) => {
    const key = `${tipo}-${row.id}`
    const num = tipo === 'entrada' ? formatEntradaNumero(row) : formatSalidaNumero(row)
    const motivos = motivosPorRegularizarTexto(row)
    return (
      <tr key={key} data-testid={`por-regularizar-fila-${key}`}>
        <td style={{ ...cell, fontWeight: 700, whiteSpace: 'nowrap' }}>{num}</td>
        <td style={cell}>
          {row.material_descripcion || row.insumo_label || '—'}
          {row.cantidad != null || row.cantidad_salida != null ? (
            <span style={{ color: muted }}>
              {' · '}
              {fmtCant(row.cantidad ?? row.cantidad_salida)}
            </span>
          ) : null}
        </td>
        <td style={{ ...cell, color: '#9a3412' }}>{motivos || '—'}</td>
        {puedeRegularizar && (
          <td style={{ ...cell, whiteSpace: 'nowrap' }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                type="number"
                min="1"
                inputMode="numeric"
                placeholder={tipo === 'entrada' ? 'ID OC (opc.)' : 'ID línea entrada (opc.)'}
                value={valores[key] ?? ''}
                onChange={(e) => setValor(key, e.target.value)}
                style={{ ...(ui?.input || {}), width: 150, minHeight: 0, padding: '6px 8px' }}
                data-testid={`por-regularizar-input-${key}`}
              />
              <button
                type="button"
                style={{ ...(ui?.btnPrimary || {}), background: COLOR_POR_REGULARIZAR, padding: '6px 12px' }}
                disabled={busyKey === key}
                onClick={() => { void regularizar(tipo, row) }}
                data-testid={`por-regularizar-btn-${key}`}
              >
                {busyKey === key ? '…' : 'Regularizar'}
              </button>
            </div>
          </td>
        )}
      </tr>
    )
  }

  const tabla = (titulo, tipo, rows) => (
    <div>
      <div style={{ fontWeight: 700, marginBottom: 6 }}>{titulo} ({rows.length})</div>
      {rows.length === 0 ? (
        <div style={{ color: muted, fontSize: 'var(--cc-sm)' }}>Nada por regularizar.</div>
      ) : (
        <div style={{ overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={{ ...cell, textAlign: 'left' }}>N.º</th>
                <th style={{ ...cell, textAlign: 'left' }}>Material</th>
                <th style={{ ...cell, textAlign: 'left' }}>Motivos</th>
                {puedeRegularizar && <th style={{ ...cell, textAlign: 'left' }}>Acción</th>}
              </tr>
            </thead>
            <tbody>{rows.map((r) => renderFila(tipo, r))}</tbody>
          </table>
        </div>
      )}
    </div>
  )

  return (
    <div
      role="dialog"
      aria-modal="true"
      style={{
        position: 'fixed', inset: 0, zIndex: 80,
        background: 'rgba(15,23,42,0.45)',
        display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
        padding: 16, overflow: 'auto',
      }}
      onClick={onClose}
    >
      <div
        style={{
          width: 'min(960px, 100%)',
          background: theme?.bgCard || '#fff',
          color: theme?.text || 'inherit',
          borderRadius: 14,
          boxShadow: '0 20px 50px rgba(0,0,0,0.25)',
          marginTop: 24,
        }}
        onClick={(e) => e.stopPropagation()}
        data-testid="por-regularizar-panel"
      >
        <CcModalBrandHeader
          title="Por regularizar"
          subtitle="Entradas y salidas registradas sin restricciones de consistencia"
          onClose={onClose}
          theme={theme}
        />
        <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {error && (
            <div style={{ background: '#fef2f2', color: '#b91c1c', padding: 10, borderRadius: 8 }}>{error}</div>
          )}
          <div
            data-testid="por-regularizar-contadores"
            style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontWeight: 700 }}
          >
            <span style={{ color: '#9a3412' }}>Total: {total}</span>
            <span>Entradas: {nEntradas}</span>
            <span>Salidas: {nSalidas}</span>
          </div>
          {loading ? (
            <div style={{ color: muted }}>Cargando…</div>
          ) : (
            <>
              {tabla('Entradas', 'entrada', data.entradas)}
              {tabla('Salidas', 'salida', data.salidas)}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
