import CcModalBrandHeader from './CcModalBrandHeader'
import { usuariosSheetStyles } from '../admin/usuariosSheetStyles'

/**
 * Bienvenida institucional de empresa.
 * Un contrato: nombre del contrato y botón para ingresar.
 * Varios: lista tipo Excel para elegir el contrato.
 */
export default function PantallaBienvenidaEmpresa({ t, empresa, contratos = [], onIngresar, onVolver }) {
  const sheet = usuariosSheetStyles(t)
  const lista = Array.isArray(contratos) ? contratos : []
  const uno = lista.length === 1 ? lista[0] : null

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
        aria-labelledby="bienvenida-empresa-titulo"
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
          <div style={{ display: 'flex', gap: 'var(--cc-space-4, 16px)', alignItems: 'center', flexWrap: 'wrap' }}>
            {empresa?.logo_url ? (
              <img
                src={empresa.logo_url}
                alt=""
                style={{
                  width: 72,
                  height: 72,
                  objectFit: 'contain',
                  background: t.inputBg,
                  border: `1px solid ${sheet.border}`,
                }}
              />
            ) : null}
            <div style={{ minWidth: 0, flex: '1 1 240px' }}>
              <div style={{ fontSize: 'var(--cc-label)', color: t.textMuted, letterSpacing: '0.08em', fontWeight: 700 }}>
                BIENVENIDO
              </div>
              <h1
                id="bienvenida-empresa-titulo"
                style={{
                  margin: '4px 0 0',
                  fontSize: 'var(--cc-h1)',
                  lineHeight: 1.2,
                  color: t.primary,
                  overflowWrap: 'anywhere',
                }}
              >
                {empresa?.nombre || 'Empresa'}
              </h1>
              <p style={{ margin: '8px 0 0', fontSize: 'var(--cc-body)', color: t.text, lineHeight: 1.45 }}>
                {lista.length === 0
                  ? 'Esta empresa todavía no tiene contratos.'
                  : uno
                    ? `Vas a ingresar al contrato ${uno.numero || ''}.`
                    : 'Selecciona el contrato al que deseas acceder.'}
              </p>
            </div>
          </div>

          {lista.length === 0 ? null : uno ? (
            <div style={{ marginTop: 'var(--cc-space-5, 20px)' }}>
              <div style={sheet.sheetWrap}>
                <table style={sheet.sheetTable}>
                  <thead>
                    <tr>
                      <th style={sheet.th}>Contrato</th>
                      <th style={sheet.th}>Contratista</th>
                      <th style={sheet.th}>Interventoría</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td style={sheet.td}>{uno.numero}</td>
                      <td style={sheet.td}>{uno.contratista || '—'}</td>
                      <td style={sheet.td}>{uno.interventoria || '—'}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <button
                type="button"
                onClick={() => onIngresar(uno)}
                style={{
                  marginTop: 'var(--cc-space-4, 16px)',
                  background: t.primary,
                  color: t.bgCard,
                  border: 'none',
                  borderRadius: 6,
                  padding: '10px 18px',
                  fontSize: 'var(--cc-body)',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Ingresar
              </button>
            </div>
          ) : (
            <div style={{ ...sheet.sheetWrap, marginTop: 'var(--cc-space-5, 20px)' }}>
              <table style={sheet.sheetTable}>
                <thead>
                  <tr>
                    <th style={sheet.th}>Contrato</th>
                    <th style={sheet.th}>Contratista</th>
                    <th style={sheet.th}>Interventoría</th>
                    <th style={sheet.th}>Ingresar</th>
                  </tr>
                </thead>
                <tbody>
                  {lista.map((c) => (
                    <tr key={c.id}>
                      <td style={sheet.td}>{c.numero}</td>
                      <td style={sheet.td}>{c.contratista || '—'}</td>
                      <td style={sheet.td}>{c.interventoria || '—'}</td>
                      <td style={sheet.td}>
                        <button
                          type="button"
                          onClick={() => onIngresar(c)}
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
                          Ingresar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {onVolver ? (
            <button
              type="button"
              onClick={onVolver}
              style={{
                marginTop: 'var(--cc-space-4, 16px)',
                background: 'transparent',
                color: t.primary,
                border: `1px solid ${t.border}`,
                borderRadius: 6,
                padding: '8px 14px',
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
  )
}
