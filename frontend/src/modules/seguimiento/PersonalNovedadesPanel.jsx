/**
 * Tabla «Novedades de personal» — sin horario. Ícono + draft junto a agregar colaborador.
 */
import { useEffect, useMemo, useState } from 'react'
import { UserMinus, X } from 'lucide-react'
import CcConfirmModal from '../../components/CcConfirmModal'
import NombreRrhhAutocomplete from './NombreRrhhAutocomplete'
import {
  MSG_DUPLICADO_NOVEDAD,
  TIPOS_NOVEDAD_PERSONAL,
  emptyNovedadRow,
  etiquetaTipoNovedad,
  novedadRowFromRrhh,
  personaEnLista,
  validarNovedadDraft,
} from './bitacoraNovedadesPersonal'

export default function PersonalNovedadesPanel({
  t,
  rows = [],
  onChange,
  asistencia = [],
  disabled = false,
  sheetStyles = null,
  rrhhCatalogo = [],
  /** Si true, solo muestra el botón ícono (el draft/tabla van en el contenedor padre). */
  onlyAddButton = false,
  /** Oculta el ícono de esta sección (ya está junto a «Agregar colaborador»). */
  hideAddButton = false,
  addOpen = false,
  onToggleAdd,
}) {
  const ui = sheetStyles || {}
  const [draft, setDraft] = useState(() => emptyNovedadRow())
  const [localOpen, setLocalOpen] = useState(false)
  const [aviso, setAviso] = useState(null)

  const open = onToggleAdd ? addOpen : localOpen
  const setOpen = onToggleAdd || setLocalOpen

  // Al abrir desde el ícono del header (estado controlado), reinicia el borrador.
  useEffect(() => {
    if (open && !onlyAddButton) {
      setDraft(emptyNovedadRow())
    }
  }, [open, onlyAddButton])

  const border = t?.border || '#e2e8f0'
  const text = t?.text || '#0f172a'
  const muted = t?.textMuted || '#64748b'
  const primary = t?.primary || '#0077B6'
  const inputBg = t?.inputBg || '#f8fafc'
  const headBg = t?.primary
    ? `color-mix(in srgb, ${primary} 18%, ${t?.bgCard || '#fff'})`
    : '#e2e8f0'

  const usedIds = useMemo(() => {
    const ids = []
    for (const r of [...(asistencia || []), ...(rows || [])]) {
      if (r?.rrhh_trabajador_id != null) ids.push(r.rrhh_trabajador_id)
    }
    return ids
  }, [asistencia, rows])

  const cellInp = {
    ...(ui.cellInp || {}),
    width: '100%',
    height: 28,
    fontSize: 'var(--cc-xs)',
    boxSizing: 'border-box',
    border: `1px solid ${border}`,
    borderRadius: 6,
    background: inputBg,
    color: text,
    padding: '2px 6px',
  }

  const pickDraft = (trab) => {
    const next = novedadRowFromRrhh(trab, {
      tipo: draft.tipo,
      observacion: draft.observacion,
    })
    if (personaEnLista(next, asistencia)) {
      setAviso({ titulo: 'No se puede agregar', mensaje: MSG_DUPLICADO_NOVEDAD })
      return
    }
    setDraft(next)
  }

  const confirm = () => {
    const err = validarNovedadDraft(draft, { asistencia, novedades: rows })
    if (err) {
      setAviso({ titulo: 'No se puede agregar', mensaje: err })
      return
    }
    onChange?.([...(rows || []), { ...draft }])
    setDraft(emptyNovedadRow())
    setOpen(false)
  }

  const removeAt = (idx) => {
    if (disabled) return
    onChange?.((rows || []).filter((_, i) => i !== idx))
  }

  const updateRow = (idx, patch) => {
    if (disabled) return
    onChange?.((rows || []).map((r, i) => (i === idx ? { ...r, ...patch } : r)))
  }

  const iconBtn = {
    width: 32,
    height: 32,
    padding: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    border: `1px dashed ${border}`,
    background: t?.bg || '#fff',
    color: primary,
    cursor: disabled ? 'default' : 'pointer',
  }

  const labelBtn = {
    border: `1px dashed ${border}`,
    background: t?.bg || '#fff',
    color: primary,
    borderRadius: 8,
    padding: '4px 8px',
    fontWeight: 700,
    fontSize: 'var(--cc-caption)',
    cursor: disabled ? 'default' : 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
  }

  const toggleAdd = () => {
    setDraft(emptyNovedadRow())
    setOpen(!open)
  }

  // Ícono compacto (junto a «Agregar colaborador») o botón con texto en la sección.
  const addButton = (!disabled && !hideAddButton) ? (
    onlyAddButton ? (
      <button
        type="button"
        onClick={toggleAdd}
        style={iconBtn}
        title="Agregar novedad de personal"
        data-cc-tooltip="Agregar novedad de personal"
        data-cc-tooltip-variant="short"
        aria-label="Agregar novedad de personal"
        data-testid="bitacora-novedad-add-btn"
      >
        <UserMinus size={16} strokeWidth={2.3} aria-hidden />
      </button>
    ) : (
      <button
        type="button"
        onClick={toggleAdd}
        style={labelBtn}
        title="Agregar novedad de personal"
        aria-label="Agregar novedad de personal"
        data-testid="bitacora-novedad-add-btn"
      >
        <UserMinus size={14} strokeWidth={2.3} aria-hidden />
        + Agregar novedad
      </button>
    )
  ) : null

  if (onlyAddButton) {
    return (
      <>
        {addButton}
        {aviso && (
          <CcConfirmModal
            theme={t}
            tipo="info"
            titulo={aviso.titulo}
            confirmar="Entendido"
            soloConfirmar
            zIndex={100090}
            onConfirm={() => setAviso(null)}
            onCancel={() => setAviso(null)}
          >
            <p style={{ margin: 0, lineHeight: 1.45 }}>{aviso.mensaje}</p>
          </CcConfirmModal>
        )}
      </>
    )
  }

  return (
    <div style={{ marginTop: 14 }} data-testid="bitacora-novedades-panel">
      <div style={ui.sectionBarSolo || {
        display: 'flex',
        flexWrap: 'wrap',
        gap: 8,
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 6,
      }}
      >
        <div style={ui.sectionBarSolo ? undefined : { fontWeight: 800, color: text }}>
          Novedades de personal
        </div>
        {addButton}
      </div>

      {!disabled && open && (
        <div
          style={{
            ...ui.sheetWrap,
            marginBottom: 8,
            padding: 10,
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'flex-end',
          }}
          data-testid="bitacora-novedad-draft"
        >
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 180px', minWidth: 150 }}>
            <span style={{ fontSize: 'var(--cc-caption)', fontWeight: 700, color: muted }}>Nombre</span>
            <NombreRrhhAutocomplete
              t={t}
              value={draft.nombre}
              catalogo={rrhhCatalogo}
              excludeIds={usedIds}
              onPick={pickDraft}
              style={cellInp}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 200px', minWidth: 160 }}>
            <span style={{ fontSize: 'var(--cc-caption)', fontWeight: 700, color: muted }}>Tipo de novedad</span>
            <select
              value={draft.tipo}
              onChange={(e) => {
                const tipo = e.target.value
                setDraft((d) => ({
                  ...d,
                  tipo,
                  codigo: TIPOS_NOVEDAD_PERSONAL.find((x) => x.key === tipo)?.codigo || '',
                }))
              }}
              style={cellInp}
              aria-label="Tipo de novedad"
            >
              {TIPOS_NOVEDAD_PERSONAL.map((tp) => (
                <option key={tp.key} value={tp.key}>{tp.label}</option>
              ))}
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '2 1 220px', minWidth: 160 }}>
            <span style={{ fontSize: 'var(--cc-caption)', fontWeight: 700, color: muted }}>
              Observación{draft.tipo === 'otro' ? ' *' : ''}
            </span>
            <input
              value={draft.observacion || ''}
              onChange={(e) => setDraft((d) => ({ ...d, observacion: e.target.value }))}
              placeholder={draft.tipo === 'otro' ? 'Motivo (obligatorio)' : 'Opcional'}
              style={cellInp}
              aria-label="Observación novedad"
            />
          </label>
          <button
            type="button"
            onClick={confirm}
            style={{
              border: `1px solid ${primary}`,
              background: primary,
              color: '#fff',
              borderRadius: 8,
              padding: '6px 12px',
              fontWeight: 700,
              fontSize: 'var(--cc-xs)',
              cursor: 'pointer',
              height: 28,
            }}
          >
            Registrar
          </button>
        </div>
      )}

      {(rows || []).length > 0 ? (
        <div style={{
          overflow: 'auto',
          border: `1px solid ${border}`,
          borderRadius: 8,
          background: t?.bgCard || '#fff',
        }}
        >
          <table
            data-testid="bitacora-novedades-grid"
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              fontSize: 'calc(var(--cc-sm, 12px) - 2px)',
              color: text,
            }}
          >
            <thead>
              <tr>
                {['Nombre', 'Documento', 'Cargo', 'Empresa', 'Novedad', 'Observación', ''].map((h) => (
                  <th
                    key={h || 'x'}
                    style={{
                      position: 'sticky',
                      top: 0,
                      background: headBg,
                      border: `1px solid ${border}`,
                      padding: '4px 6px',
                      textAlign: 'left',
                      fontWeight: 800,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.rrhh_trabajador_id || r.nombre}-${i}`}>
                  <td style={{ border: `1px solid ${border}`, padding: '3px 6px' }}>{r.nombre}</td>
                  <td style={{ border: `1px solid ${border}`, padding: '3px 6px' }}>{r.documento_numero || '—'}</td>
                  <td style={{ border: `1px solid ${border}`, padding: '3px 6px' }}>{r.cargo || '—'}</td>
                  <td style={{ border: `1px solid ${border}`, padding: '3px 6px' }}>{r.subcontratista_nombre || '—'}</td>
                  <td style={{ border: `1px solid ${border}`, padding: '3px 6px' }}>
                    {disabled ? (
                      etiquetaTipoNovedad(r.tipo)
                    ) : (
                      <select
                        value={r.tipo}
                        onChange={(e) => updateRow(i, {
                          tipo: e.target.value,
                          codigo: TIPOS_NOVEDAD_PERSONAL.find((x) => x.key === e.target.value)?.codigo || '',
                        })}
                        style={{ ...cellInp, height: 26 }}
                      >
                        {TIPOS_NOVEDAD_PERSONAL.map((tp) => (
                          <option key={tp.key} value={tp.key}>{tp.label}</option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td style={{ border: `1px solid ${border}`, padding: '3px 6px' }}>
                    {disabled ? (
                      r.observacion || '—'
                    ) : (
                      <input
                        value={r.observacion || ''}
                        onChange={(e) => updateRow(i, { observacion: e.target.value })}
                        style={{ ...cellInp, height: 26 }}
                      />
                    )}
                  </td>
                  <td style={{ border: `1px solid ${border}`, padding: '2px', width: 36, textAlign: 'center' }}>
                    {!disabled && (
                      <button
                        type="button"
                        onClick={() => removeAt(i)}
                        title="Quitar novedad"
                        aria-label="Quitar novedad"
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: muted,
                          cursor: 'pointer',
                          padding: 4,
                        }}
                      >
                        <X size={14} strokeWidth={2.2} aria-hidden />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div style={{ fontSize: 'var(--cc-caption)', color: muted, lineHeight: 1.35 }}>
          Ausentismos, permisos, vacaciones y otras novedades sin horario.
          {!disabled && !open
            ? ' Use «+ Agregar novedad» (o el ícono junto a Agregar colaborador) para registrar.'
            : null}
        </div>
      )}

      {aviso && (
        <CcConfirmModal
          theme={t}
          tipo="info"
          titulo={aviso.titulo}
          confirmar="Entendido"
          soloConfirmar
          zIndex={100090}
          onConfirm={() => setAviso(null)}
          onCancel={() => setAviso(null)}
        >
          <p style={{ margin: 0, lineHeight: 1.45 }}>{aviso.mensaje}</p>
        </CcConfirmModal>
      )}
    </div>
  )
}
