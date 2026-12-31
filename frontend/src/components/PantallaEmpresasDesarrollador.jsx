import CcModalBrandHeader from './CcModalBrandHeader'
import TarjetaSeleccion, { EstilosTarjetasSeleccion, GrillaTarjetas, inicialesNombre } from './TarjetaSeleccion'

/** Selección de empresa del Desarrollador, en tarjetas. */
export default function PantallaEmpresasDesarrollador({
  t,
  empresas = [],
  contratosSinEmpresa = [],
  onElegirEmpresa,
  onContratosSinEmpresa,
}) {
  const lista = Array.isArray(empresas) ? empresas : []
  const sinEmpresa = Array.isArray(contratosSinEmpresa) ? contratosSinEmpresa : []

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
            <div style={{ fontSize: 'var(--cc-label)', color: t.textMuted, letterSpacing: '0.08em', fontWeight: 700 }}>
              DESARROLLADOR
            </div>
            <h1 style={{ margin: '4px 0 8px', fontSize: 'var(--cc-h1)', lineHeight: 1.2, color: t.primary }}>
              Elige una empresa
            </h1>
            <p style={{ margin: '0 0 var(--cc-space-5, 20px)', fontSize: 'var(--cc-body)', color: t.text, lineHeight: 1.45 }}>
              Toca una tarjeta para ver su bienvenida, o entra a los contratos que todavía no tienen empresa.
            </p>
            <GrillaTarjetas>
              {lista.map((emp, i) => (
                <TarjetaSeleccion
                  key={emp.id}
                  t={t}
                  indice={i}
                  logoUrl={emp.logo_url}
                  distintivo={inicialesNombre(emp.nombre)}
                  titulo={emp.nombre}
                  subtitulo={`${(emp.contratos || []).length} ${(emp.contratos || []).length === 1 ? 'contrato' : 'contratos'}`}
                  pie="Toca para continuar"
                  onClick={() => onElegirEmpresa(emp)}
                />
              ))}
              {sinEmpresa.length > 0 && (
                <TarjetaSeleccion
                  t={t}
                  indice={lista.length}
                  distintivo="·"
                  variante="sin-empresa"
                  titulo="Contratos sin empresa"
                  subtitulo={`${sinEmpresa.length} ${sinEmpresa.length === 1 ? 'contrato' : 'contratos'}`}
                  detalle="Entras como hoy a estos contratos."
                  pie="Toca para continuar"
                  onClick={onContratosSinEmpresa}
                />
              )}
            </GrillaTarjetas>
          </div>
        </div>
      </div>
    </div>
  )
}
