import CcModalBrandHeader from './CcModalBrandHeader'
import TarjetaSeleccion, { EstilosTarjetasSeleccion, GrillaTarjetas } from './TarjetaSeleccion'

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
      }}
    >
      <EstilosTarjetasSeleccion />
      <div style={{ width: 'min(1080px, 100%)', margin: '0 auto' }}>
        <div style={{ background: t.bgCard, border: `1px solid ${t.border}`, borderRadius: 16, overflow: 'hidden', boxShadow: t.shadow }}>
          <CcModalBrandHeader theme={t} />
          <div style={{ padding: 'var(--cc-space-5, 20px)' }}>
            <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap', marginBottom: 'var(--cc-space-5, 20px)' }}>
              {empresa?.logo_url ? (
                <img
                  src={empresa.logo_url}
                  alt=""
                  style={{ width: 72, height: 72, objectFit: 'contain', borderRadius: 14, background: t.inputBg, border: `1px solid ${t.border}` }}
                />
              ) : null}
              <div style={{ minWidth: 0, flex: '1 1 240px' }}>
                <h1 style={{ margin: 0, fontSize: 'var(--cc-h1)', lineHeight: 1.2, color: t.primary, overflowWrap: 'anywhere' }}>
                  {nombre} te da la bienvenida
                </h1>
                <p style={{ margin: '8px 0 0', fontSize: 'var(--cc-body)', color: t.text, lineHeight: 1.45 }}>
                  {lista.length === 0
                    ? 'Esta empresa todavía no tiene contratos. Puedes volver y elegir otra.'
                    : uno
                      ? `Te damos la bienvenida al contrato ${uno.numero || ''}. Toca la tarjeta para entrar.`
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
                    logoUrl={empresa?.logo_url || c.logo_contratista}
                    distintivo={(c.numero || 'C').slice(0, 2)}
                    titulo={c.numero}
                    subtitulo={c.contratista || 'Contratista por confirmar'}
                    detalle={`Interventoría: ${c.interventoria || '—'}`}
                    pie={ocupado ? 'Entrando…' : 'Toca para entrar'}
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
                  marginTop: 'var(--cc-space-4, 16px)',
                  background: 'transparent',
                  color: t.primary,
                  border: `1px solid ${t.border}`,
                  borderRadius: 8,
                  padding: '10px 14px',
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
