import CcModalBrandHeader from './CcModalBrandHeader'
import TarjetaSeleccion, { EstilosTarjetasSeleccion, GrillaTarjetas, inicialesNombre } from './TarjetaSeleccion'

function MarcaEmpresa({ t, empresa }) {
  const nombre = empresa?.nombre || 'La empresa'
  const lado = 'min(196px, 46vw)'
  if (empresa?.logo_url) {
    return (
      <img
        src={empresa.logo_url}
        alt={`Logo de ${nombre}`}
        style={{
          width: lado,
          height: lado,
          objectFit: 'contain',
          borderRadius: 28,
          background: t.inputBg,
          border: `1px solid ${t.border}`,
          padding: 16,
          boxSizing: 'border-box',
        }}
      />
    )
  }
  return (
    <div
      aria-label={`Iniciales de ${nombre}`}
      style={{
        width: lado,
        height: lado,
        borderRadius: 28,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: t.inputBg,
        color: t.primary,
        border: `1px solid ${t.border}`,
        fontSize: 'clamp(2.4rem, 8vw, 4.2rem)',
        fontWeight: 800,
        letterSpacing: '0.04em',
      }}
    >
      {inicialesNombre(nombre)}
    </div>
  )
}

/**
 * Bienvenida institucional.
 * Un contrato: la tarjeta completa da acceso.
 * Varios: tarjetas para elegir.
 */
export default function PantallaBienvenidaEmpresa({ t, empresa, contratos = [], onIngresar, onVolver, ocupado = false, error = '' }) {
  const lista = Array.isArray(contratos) ? contratos : []
  const uno = lista.length === 1 ? lista[0] : null
  const nombre = empresa?.nombre || 'La empresa'

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: t.landingBg || t.bg,
        overflow: 'auto',
        padding: 'var(--cc-space-4, 16px)',
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'flex-start',
      }}
    >
      <EstilosTarjetasSeleccion />
      <div
        style={{
          width: 'min(1120px, 100%)',
          margin: '0 auto',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div
          style={{
            background: t.bgCard,
            border: `1px solid ${t.border}`,
            borderRadius: 16,
            overflow: 'hidden',
            boxShadow: t.shadow,
          }}
        >
          <CcModalBrandHeader theme={t} />
          <div style={{ padding: 'var(--cc-space-5, 20px)', display: 'flex', flexDirection: 'column', gap: 'var(--cc-space-5, 20px)' }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 14 }}>
              <MarcaEmpresa t={t} empresa={empresa} />
              <div style={{ minWidth: 0, width: '100%' }}>
                <div style={{ fontSize: 'var(--cc-label)', color: t.textMuted, letterSpacing: '0.08em', fontWeight: 700 }}>
                  {nombre}
                </div>
                <h1 style={{ margin: '6px 0 0', fontSize: 'var(--cc-h1)', lineHeight: 1.2, color: t.primary, overflowWrap: 'anywhere' }}>
                  {nombre} te da la bienvenida
                </h1>
                <p style={{ margin: '10px auto 0', maxWidth: '42rem', fontSize: 'var(--cc-body)', color: t.text, lineHeight: 1.45 }}>
                  {lista.length === 0
                    ? 'Esta empresa todavía no tiene contratos. Puedes volver y elegir otra.'
                    : uno
                      ? `Te damos la bienvenida al contrato ${uno.numero || ''}.`
                      : 'Selecciona el contrato al que deseas acceder.'}
                </p>
              </div>
            </div>

            {lista.length > 0 && (
              <GrillaTarjetas>
                {lista.map((c, i) => (
                  <TarjetaSeleccion
                    key={c.id}
                    t={t}
                    indice={i}
                    logoUrl={c.logo_contratista || empresa?.logo_url}
                    distintivo={(c.numero || 'C').slice(0, 2)}
                    titulo={c.numero}
                    subtitulo={c.contratista || 'Contratista por confirmar'}
                    detalle={`Interventoría: ${c.interventoria || '—'}`}
                    onClick={() => { if (!ocupado) onIngresar(c) }}
                  />
                ))}
              </GrillaTarjetas>
            )}

            {ocupado ? (
              <p style={{ margin: '12px 0 0', fontSize: 'var(--cc-sm)', color: t.textMuted }}>Entrando al contrato…</p>
            ) : null}
            {error ? (
              <p style={{ margin: '12px 0 0', fontSize: 'var(--cc-sm)', color: '#DC2626' }}>{error}</p>
            ) : null}

            {onVolver ? (
              <button
                type="button"
                onClick={onVolver}
                style={{
                  alignSelf: 'flex-start',
                  background: 'transparent',
                  color: t.primary,
                  border: `1px solid ${t.border}`,
                  borderRadius: 8,
                  padding: '10px 14px',
                  minHeight: 44,
                  fontSize: 'var(--cc-sm)',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Volver a empresas
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}
