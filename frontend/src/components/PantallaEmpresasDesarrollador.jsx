import CcModalBrandHeader from './CcModalBrandHeader'
import { usuariosSheetStyles } from '../admin/usuariosSheetStyles'

/** Lista tipo Excel de empresas para el Desarrollador al ingresar. */
export default function PantallaEmpresasDesarrollador({
  t,
  empresas = [],
  contratosSinEmpresa = [],
  onElegirEmpresa,
  onContratosSinEmpresa,
}) {
  const sheet = usuariosSheetStyles(t)
  const lista = Array.isArray(empresas) ? empresas : []
  const sinEmpresa = Array.isArray(contratosSinEmpresa) ? contratosSinEmpresa : []

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: t.landingBg || t.bg,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'var(--cc-space-4, 16px)',
        overflow: 'auto',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="empresas-desarrollador-titulo"
        style={{
          width: 'min(920px, 100%)',
          background: t.bgCard,
          color: t.text,
          border: `1px solid ${t.border}`,
          boxShadow: t.shadow,
          borderRadius: 8,
          overflow: 'hidden',
        }}
      >
        <CcModalBrandHeader theme={t} />
        <div style={{ padding: 'var(--cc-space-5, 20px)' }}>
          <div style={{ fontSize: 'var(--cc-label)', color: t.textMuted, letterSpacing: '0.08em', fontWeight: 700 }}>
            DESARROLLADOR
          </div>
          <h1
            id="empresas-desarrollador-titulo"
            style={{ margin: '4px 0 8px', fontSize: 'var(--cc-h1)', lineHeight: 1.2, color: t.primary }}
          >
            Empresas
          </h1>
          <p style={{ margin: '0 0 var(--cc-space-4, 16px)', fontSize: 'var(--cc-body)', color: t.text, lineHeight: 1.45 }}>
            Elige una empresa para ver su bienvenida, o entra a los contratos que todavía no tienen empresa.
          </p>
          <div style={sheet.sheetWrap}>
            <table style={sheet.sheetTable}>
              <thead>
                <tr>
                  <th style={sheet.th}>Empresa</th>
                  <th style={sheet.th}>Contratos</th>
                  <th style={sheet.th}>Abrir</th>
                </tr>
              </thead>
              <tbody>
                {lista.map((emp) => (
                  <tr key={emp.id}>
                    <td style={sheet.td}>{emp.nombre}</td>
                    <td style={sheet.td}>{(emp.contratos || []).length}</td>
                    <td style={sheet.td}>
                      <button
                        type="button"
                        onClick={() => onElegirEmpresa(emp)}
                        style={{
                          background: t.primary,
                          color: t.bgCard,
                          border: 'none',
                          borderRadius: 4,
                          padding: '6px 10px',
                          fontSize: 'var(--cc-sm)',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        Ver bienvenida
                      </button>
                    </td>
                  </tr>
                ))}
                {sinEmpresa.length > 0 && (
                  <tr>
                    <td style={sheet.td}>Contratos sin empresa</td>
                    <td style={sheet.td}>{sinEmpresa.length}</td>
                    <td style={sheet.td}>
                      <button
                        type="button"
                        onClick={onContratosSinEmpresa}
                        style={{
                          background: t.primary,
                          color: t.bgCard,
                          border: 'none',
                          borderRadius: 4,
                          padding: '6px 10px',
                          fontSize: 'var(--cc-sm)',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        Entrar
                      </button>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}
