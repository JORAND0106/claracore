import { useRef, useState } from 'react'

export default function TerceroCampo({
  t, label, value, onChange, onElegir, buscar, orden, onBlur, style, span, ocultarEtiqueta = false,
}) {
  const [ops, setOps] = useState([])
  const [abierto, setAbierto] = useState(false)
  const timer = useRef(null)
  const pedido = useRef(0)

  function alCambiar(valor) {
    onChange(valor)
    const q = String(valor || '').trim()
    if (timer.current) clearTimeout(timer.current)
    if (q.length < 2) {
      setOps([])
      setAbierto(false)
      return
    }
    const id = pedido.current + 1
    pedido.current = id
    timer.current = setTimeout(() => {
      Promise.resolve(buscar?.(q)).then((lista) => {
        if (pedido.current !== id) return
        const filas = Array.isArray(lista) ? lista : []
        setOps(filas)
        setAbierto(filas.length > 0)
      }).catch(() => {
        if (pedido.current !== id) return
        setOps([])
        setAbierto(false)
      })
    }, 180)
  }

  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, position: 'relative', gridColumn: span || 'auto' }}>
      {!ocultarEtiqueta && <span style={{ color: t.textMuted, fontSize: 'var(--cc-sm)' }}>{label}</span>}
      <input
        aria-label={label}
        aria-autocomplete="list"
        data-cm-orden={orden}
        enterKeyHint="next"
        value={value || ''}
        onChange={(e) => alCambiar(e.target.value)}
        onBlur={() => {
          setTimeout(() => setAbierto(false), 160)
          onBlur?.()
        }}
        style={style}
      />
      {abierto && ops.length > 0 && (
        <div
          role="listbox"
          aria-label={`Sugerencias de ${label}`}
          style={{
            position: 'absolute', left: 0, right: 0, top: '100%', zIndex: 6, marginTop: 4,
            display: 'flex', flexDirection: 'column', gap: 4, padding: 6, borderRadius: 8,
            border: `1px solid ${t.border}`, background: t.bgCard, boxShadow: t.shadow,
            maxHeight: 180, overflow: 'auto',
          }}
        >
          {ops.map((op) => (
            <button
              key={`${op.documento_norm || op.documento}-${op.razon_social}`}
              type="button"
              role="option"
              title={`${op.razon_social} · ${op.documento}`}
              onMouseDown={(e) => {
                e.preventDefault()
                setAbierto(false)
                onElegir(op)
              }}
              style={{
                textAlign: 'left', border: `1px solid ${t.border}`, background: t.inputBg || t.bg,
                color: t.text, borderRadius: 8, minHeight: 36, padding: '6px 8px', cursor: 'pointer',
                fontSize: 'var(--cc-sm)',
              }}
            >
              {op.razon_social} · {op.documento}
            </button>
          ))}
        </div>
      )}
    </label>
  )
}
