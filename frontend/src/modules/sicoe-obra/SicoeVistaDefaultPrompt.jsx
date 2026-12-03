import CcModalBrandHeader from '../../components/CcModalBrandHeader'
import {
  SICOE_VISTA_REPORTES,
  SICOE_VISTA_EJECUCION_CONSOLIDADA,
} from './sicoeVistaDefaultHelpers.js'

/**
 * Pregunta institucional (una vez) por la vista predeterminada de SicoeObra.
 */
export default function SicoeVistaDefaultPrompt({
  t,
  open,
  busy = false,
  onElegir,
  onCerrar,
}) {
  if (!open) return null
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10060,
        background: t.overlay || 'rgba(15, 23, 42, 0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
      onClick={() => {
        if (!busy) onCerrar?.()
      }}
      role="presentation"
    >
      <div
        style={{
          width: '100%',
          maxWidth: 520,
          background: t.bgCard,
          border: `1px solid ${t.border}`,
          borderRadius: 20,
          boxShadow: '0 24px 80px rgba(0,0,0,0.35)',
          overflow: 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sicoe-vista-default-title"
      >
        <CcModalBrandHeader theme={t} />
        <div
          style={{
            padding: '16px 22px',
            borderBottom: `1px solid ${t.border}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div
            id="sicoe-vista-default-title"
            style={{ fontSize: 'var(--cc-h2)', fontWeight: 900, color: t.text, letterSpacing: '-0.02em' }}
          >
            Vista predeterminada
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => onCerrar?.()}
            aria-label="Cerrar"
            style={{
              background: 'transparent',
              border: 'none',
              color: t.textMuted,
              cursor: busy ? 'default' : 'pointer',
              fontSize: 24,
              lineHeight: 1,
              opacity: busy ? 0.45 : 1,
            }}
          >
            ✕
          </button>
        </div>
        <div style={{ padding: '22px 24px 26px' }}>
          <p style={{ margin: 0, color: t.text, fontSize: 'var(--cc-body)', fontWeight: 700, lineHeight: 1.4 }}>
            ¿Con qué vista desea abrir SICOE Obra de forma predeterminada?
          </p>
          <p style={{ margin: '10px 0 0', color: t.textMuted, fontSize: 'var(--cc-sm)', lineHeight: 1.45 }}>
            Puede cambiarla después con el botón de fijar junto a las vistas. Auditoría no se ofrece como predeterminada.
          </p>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr',
              gap: 10,
              marginTop: 20,
            }}
          >
            <button
              type="button"
              disabled={busy}
              onClick={() => onElegir?.(SICOE_VISTA_REPORTES)}
              style={btnOpcion(t, busy)}
            >
              Por reporte
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onElegir?.(SICOE_VISTA_EJECUCION_CONSOLIDADA)}
              style={btnOpcion(t, busy)}
            >
              Ejecución consolidada
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function btnOpcion(t, busy) {
  return {
    background: t.primary,
    color: '#fff',
    border: 'none',
    borderRadius: 10,
    padding: '12px 16px',
    fontWeight: 800,
    fontSize: 'var(--cc-sm)',
    cursor: busy ? 'wait' : 'pointer',
    opacity: busy ? 0.6 : 1,
    minHeight: 44,
  }
}
