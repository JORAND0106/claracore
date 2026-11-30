import { useCallback, useEffect, useState } from 'react'
import CcConfirmModal from '../../components/CcConfirmModal'
import CcModalBrandHeader from '../../components/CcModalBrandHeader'
import { sicoeFmtCorteNo } from '../sicoe-obra/sicoeCorteEtiqueta'
import { tFrom, isDarkMode, isRestMode, buildContratoUiTheme } from '../../theme/adminPanelTheme'
import { usuarioAisladoPorEmpresaSub } from '../../utils/empresaUsuario'
import CorteSsBlock from './CorteSsBlock'
import PreciosSubcontratistaSheet from './PreciosSubcontratistaSheet'
import TarifasPactadasSheet from './TarifasPactadasSheet'
import SubcontratistaCalPicker from './SubcontratistaCalPicker'
import SubcontratistaFormSheet, { EMPTY_SUBCONTRATISTA_FORM } from './SubcontratistaFormSheet'
import { uploadDocumento, uploadPoliza } from './subcontratistasApi'
import { nivelPolizaBadge, periodoFromCorte } from './subcontratistasDocsHelpers'
import { subcontratistasSheetCssVars, subcontratistasSheetStyles, subUi } from './subcontratistasSheetStyles'

/**
 * Sección completa de Subcontratistas (AdminPanel).
 * Props: { call, user, perms, theme, token }
 */
export default function SeccionSubcontratistas({ call, user, perms, theme, token }) {
  const contratoId = user?.contrato_id
  const rolNom = String(user?.rol_nombre || user?.rol || '').trim().toLowerCase().replace(/í/g, 'i')
  // Aislamiento por Empresa=subcontratista (no por nombre de cargo).
  const esCargoSub = usuarioAisladoPorEmpresaSub(user)
  const esOperativoOcultoEco = rolNom === 'operativo contratista' || rolNom === 'operativo interventoria'
  const puedeExportarVuCobro = !esCargoSub && !esOperativoOcultoEco
  const tTok = tFrom(theme)
  const uiTheme = buildContratoUiTheme(theme, tTok)
  const S = subUi(theme, tTok)
  const sheetUi = subcontratistasSheetStyles(tTok)
  const sheetCssVars = subcontratistasSheetCssVars(tTok)
  const col = {
    textPrimary: tTok.text,
    textSecondary: tTok.textMuted,
    textMuted: tTok.textMuted,
    textTable: tTok.text,
  }
  const tdStyle = S.td
  const warnHintStyle = {
    fontSize: 'var(--cc-body)',
    lineHeight: 1.45,
    fontWeight: 600,
    color: isDarkMode(theme) ? '#fcd34d' : (isRestMode(theme) ? '#78350F' : '#92400E'),
    background: uiTheme.warnBg,
    border: `1px solid ${isDarkMode(theme) ? 'rgba(252,211,77,0.35)' : 'rgba(146,64,14,0.35)'}`,
    borderRadius: 8,
    padding: '10px 12px',
    marginBottom: 10,
  }

  const [subs, setSubs] = useState([])
  const [loading, setLoading] = useState(false)
  const [msg, setMsg] = useState(null)
  const [filtro, setFiltro] = useState('')
  const [showCrear, setShowCrear] = useState(false)
  const [crearForm, setCrearForm] = useState({ ...EMPTY_SUBCONTRATISTA_FORM })
  const [stagedPolizas, setStagedPolizas] = useState([])
  const [stagedDocs, setStagedDocs] = useState([])
  const [creating, setCreating] = useState(false)
  const [detalle, setDetalle] = useState(null)
  const [tabDetalle, setTabDetalle] = useState('datos')
  const [editando, setEditando] = useState(false)
  const [editForm, setEditForm] = useState({})
  const [saving, setSaving] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [cortes, setCortes] = useState([])
  const [cortesLoading, setCortesLoading] = useState(false)
  const [genCorteEstado, setGenCorteEstado] = useState(null)
  const [showCrearCorte, setShowCrearCorte] = useState(false)
  const [corteForm, setCorteForm] = useState({ tipo_periodo: 'quincenal', consecutivo: 1, fecha_inicio: '', fecha_fin: '' })
  const [creatingCorte, setCreatingCorte] = useState(false)
  const [corteDetalle, setCorteDetalle] = useState(null)
  const [editCorteForm, setEditCorteForm] = useState({})
  const [savingCorte, setSavingCorte] = useState(false)
  const [calFiOpen, setCalFiOpen] = useState(false)
  const [calFfOpen, setCalFfOpen] = useState(false)
  const [calEditFf, setCalEditFf] = useState(false)
  const [confirmEliminarCorte, setConfirmEliminarCorte] = useState(null)
  const [eliminandoCorte, setEliminandoCorte] = useState(false)

  const labelStyle = { fontSize: 'var(--cc-caption)', color: col.textSecondary, marginBottom: 4 }
  const inputStyle = S.input
  const selectStyle = {
    ...S.input,
    cursor: 'pointer',
  }
  const overlayStyle = {
    position: 'fixed', inset: 0, zIndex: 10001, background: uiTheme.overlay,
    backdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center',
  }
  const modalStyle = (w) => ({
    width: `min(${w}px, 98vw)`,
    maxHeight: '94vh',
    background: tTok.bgCard,
    borderRadius: 14,
    border: `1px solid ${tTok.border}`,
    boxShadow: uiTheme.shadow,
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
    ...sheetCssVars,
    fontSize: 'var(--cc-sm)',
    color: 'var(--cc-text)',
    fontFamily: 'inherit',
  })
  const modalTitle = {
    fontSize: 'var(--cc-h2)',
    fontWeight: 700,
    color: col.textPrimary,
    fontFamily: 'inherit',
  }
  const modalHeadBgS = tTok.headerBg || tTok.bgCard
  const modalHead = {
    padding: '12px 20px 10px',
    borderBottom: `1px solid ${tTok.border}`,
    background: modalHeadBgS,
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexShrink: 0,
  }
  const modalScroll = {
    flex: 1,
    overflowY: 'auto',
    padding: '14px 20px',
    scrollbarWidth: 'thin',
    scrollbarColor: `${tTok.border} transparent`,
    background: isDarkMode(theme) ? tTok.bg : (isRestMode(theme) ? tTok.bg : tTok.inputBg),
    WebkitOverflowScrolling: 'touch',
    color: tTok.text,
    fontSize: 'var(--cc-sm)',
  }
  const modalFoot = {
    padding: '10px 20px',
    borderTop: `1px solid ${tTok.border}`,
    background: modalHeadBgS,
    display: 'flex',
    justifyContent: 'flex-end',
    gap: 10,
    flexShrink: 0,
  }
  const secTitle = {
    fontSize: 'var(--cc-caption)', color: tTok.primary, fontWeight: 700,
    letterSpacing: 1, textTransform: 'uppercase', marginBottom: 8,
  }
  const cardSubtle = {
    background: uiTheme.cardSubtle,
    border: `1px solid ${tTok.border}`,
    borderRadius: 10,
    padding: '14px 18px',
  }

  const cargar = useCallback(async () => {
    if (!contratoId) return
    setLoading(true)
    try {
      setSubs(await call('GET', `/subcontratistas/${contratoId}`))
      // Emite notificaciones SISTEMA deduplicadas de pólizas por vencer/vencidas
      try {
        await call('GET', `/subcontratistas/${contratoId}/alertas-polizas?emitir=true`)
      } catch { /* tablas nuevas o sin permiso: no bloquear listado */ }
    }
    catch (e) { setMsg({ type: 'error', text: e.message }) }
    finally { setLoading(false) }
  }, [contratoId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { cargar() }, [cargar])

  const cargarCortes = async (sid) => {
    setCortesLoading(true)
    try { setCortes(await call('GET', `/subcontratistas/${sid}/cortes`) || []) }
    catch { /* ignore */ } finally { setCortesLoading(false) }
  }

  const cargarGenCorteEstado = async (sid) => {
    try {
      const est = await call('GET', `/subcontratistas/${sid}/generacion-corte-estado`)
      setGenCorteEstado(est)
    } catch {
      setGenCorteEstado(null)
    }
  }

  const abrirDetalle = (sub) => {
    setDetalle(sub)
    setTabDetalle('datos')
    setEditando(false)
    setEditForm({ ...sub })
    setGenCorteEstado(null)
    cargarCortes(sub.id)
  }

  useEffect(() => {
    if (detalle && tabDetalle === 'cortes') {
      cargarGenCorteEstado(detalle.id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabDetalle, detalle?.id])

  const crearSub = async () => {
    if (!crearForm.razon_social.trim()) {
      setMsg({ type: 'error', text: 'La razón social es obligatoria.' })
      return
    }
    setCreating(true)
    try {
      const payload = {
        razon_social: crearForm.razon_social,
        objeto_contrato: crearForm.objeto_contrato || null,
        nit: crearForm.nit || null,
        nombre_contacto: crearForm.nombre_contacto || null,
        telefono: crearForm.telefono || null,
        anticipo: crearForm.anticipo != null && crearForm.anticipo !== '' ? Number(crearForm.anticipo) : null,
        amortizacion_pct: crearForm.amortizacion_pct != null && crearForm.amortizacion_pct !== ''
          ? Number(crearForm.amortizacion_pct)
          : null,
        tipo: crearForm.tipo === 'por_servicios' ? 'por_servicios' : 'por_cantidades',
      }
      const nuevo = await call('POST', `/subcontratistas/${contratoId}`, payload)
      const newId = nuevo?.id
      let uploadErrors = 0
      if (newId && token) {
        for (const p of stagedPolizas) {
          if (!p.fecha_vencimiento) continue
          try {
            await uploadPoliza(newId, {
              tipo: p.tipo,
              tipo_otro_texto: p.tipo_otro_texto,
              fecha_vencimiento: p.fecha_vencimiento,
              valor_asegurado: p.valor_asegurado,
              notas: p.notas,
              archivo: p.archivo || undefined,
            }, token)
          } catch { uploadErrors += 1 }
        }
        for (const d of stagedDocs) {
          if (!d.archivo || d.tipo === 'seguridad_social') continue
          try {
            await uploadDocumento(newId, {
              tipo: d.tipo,
              archivo: d.archivo,
              version_label: d.version_label,
              periodo: d.periodo,
              notas: d.notas,
              marcar_vigente: true,
            }, token)
          } catch { uploadErrors += 1 }
        }
      } else if ((stagedPolizas.length || stagedDocs.length) && !token) {
        setMsg({
          type: 'error',
          text: 'Subcontratista creado, pero falta token para subir archivos. Cárguelos desde el detalle.',
        })
      }
      if (uploadErrors) {
        setMsg({ type: 'error', text: `Subcontratista creado. ${uploadErrors} archivo(s) no se pudieron subir.` })
      } else {
        setMsg({ type: 'success', text: 'Subcontratista creado.' })
      }
      setShowCrear(false)
      setCrearForm({ ...EMPTY_SUBCONTRATISTA_FORM })
      setStagedPolizas([])
      setStagedDocs([])
      cargar()
    } catch (e) {
      setMsg({ type: 'error', text: e.message })
    } finally {
      setCreating(false)
    }
  }

  const guardarEdicion = async () => {
    setSaving(true)
    try {
      const payload = {
        razon_social: editForm.razon_social,
        objeto_contrato: editForm.objeto_contrato || null,
        nit: editForm.nit || null,
        nombre_contacto: editForm.nombre_contacto || null,
        telefono: editForm.telefono || null,
        anticipo: editForm.anticipo != null && editForm.anticipo !== '' ? Number(editForm.anticipo) : null,
        amortizacion_pct: editForm.amortizacion_pct != null && editForm.amortizacion_pct !== ''
          ? Number(editForm.amortizacion_pct)
          : null,
        tipo: editForm.tipo === 'por_servicios' ? 'por_servicios' : 'por_cantidades',
      }
      await call('PUT', `/subcontratistas/${detalle.id}`, payload)
      setMsg({ type: 'success', text: 'Datos actualizados.' })
      setEditando(false)
      setDetalle({ ...detalle, ...payload })
      cargar()
    } catch (e) {
      setMsg({ type: 'error', text: e.message })
    } finally {
      setSaving(false)
    }
  }

  const toggleActivo = async () => {
    setToggling(true)
    try {
      const res = await call('PATCH', `/subcontratistas/${detalle.id}/toggle-activo`)
      setDetalle((d) => ({ ...d, activo: res.activo }))
      cargar()
    } catch (e) {
      setMsg({ type: 'error', text: e.message })
    } finally {
      setToggling(false)
    }
  }

  const cargarProximoConsecutivo = async (sid) => {
    try {
      const res = await call('GET', `/subcontratistas/${sid}/proximo-consecutivo`)
      const ultimo = cortes.length > 0 ? cortes[cortes.length - 1] : null
      setCorteForm((f) => ({
        ...f,
        consecutivo: res.proximo,
        fecha_inicio: ultimo ? ultimo.fecha_fin : '',
        fecha_fin: '',
      }))
    } catch { /* ignore */ }
  }

  const crearCorte = async () => {
    if (!corteForm.fecha_inicio || !corteForm.fecha_fin) {
      setMsg({ type: 'error', text: 'Complete las fechas.' })
      return
    }
    setCreatingCorte(true)
    try {
      await call('POST', `/subcontratistas/${detalle.id}/cortes`, corteForm)
      setMsg({ type: 'success', text: 'Corte creado.' })
      setShowCrearCorte(false)
      cargarCortes(detalle.id)
      cargarGenCorteEstado(detalle.id)
    } catch (e) {
      setMsg({ type: 'error', text: e.message })
    } finally {
      setCreatingCorte(false)
    }
  }

  const guardarCorteEdit = async () => {
    setSavingCorte(true)
    try {
      await call('PUT', `/subcontratistas/cortes/${corteDetalle.id}`, { fecha_fin: editCorteForm.fecha_fin })
      setMsg({ type: 'success', text: 'Corte actualizado y siguiente recalculado.' })
      setCorteDetalle(null)
      cargarCortes(detalle.id)
      cargarGenCorteEstado(detalle.id)
    } catch (e) {
      setMsg({ type: 'error', text: e.message })
    } finally {
      setSavingCorte(false)
    }
  }

  const pedirEliminarCorte = async () => {
    if (!corteDetalle?.id) return
    try {
      const cnt = await call('GET', `/subcontratistas/cortes/${corteDetalle.id}/registros-count`)
      const n = Number(cnt?.registros || 0)
      setConfirmEliminarCorte({
        corteId: corteDetalle.id,
        consecutivo: corteDetalle.consecutivo,
        registros: n,
        bloqueado: n > 0,
      })
    } catch (e) {
      setMsg({ type: 'error', text: e.message || 'No se pudo verificar registros del corte.' })
    }
  }

  const confirmarEliminarCorte = async () => {
    if (!confirmEliminarCorte || confirmEliminarCorte.bloqueado) {
      setConfirmEliminarCorte(null)
      return
    }
    setEliminandoCorte(true)
    try {
      await call('DELETE', `/subcontratistas/cortes/${confirmEliminarCorte.corteId}`)
      setMsg({ type: 'success', text: `${sicoeFmtCorteNo(confirmEliminarCorte.consecutivo)} eliminado.` })
      setConfirmEliminarCorte(null)
      setCorteDetalle(null)
      if (detalle?.id) {
        cargarCortes(detalle.id)
        cargarGenCorteEstado(detalle.id)
      }
    } catch (e) {
      const detail = e?.detail
      if (e?.status === 409 || (detail && typeof detail === 'object' && detail.registros != null)) {
        setConfirmEliminarCorte({
          corteId: confirmEliminarCorte.corteId,
          consecutivo: confirmEliminarCorte.consecutivo ?? detail?.consecutivo,
          registros: Number(detail?.registros || 0),
          bloqueado: true,
        })
      } else {
        const msg = typeof detail === 'object'
          ? (detail.message || e.message || 'No se pudo eliminar el corte.')
          : (e?.message || String(detail) || 'No se pudo eliminar el corte.')
        setConfirmEliminarCorte(null)
        setMsg({ type: 'error', text: msg })
      }
    } finally {
      setEliminandoCorte(false)
    }
  }

  const calPickerProps = {
    theme,
    inputStyle,
    btn: (variant, sm) => S.btn(variant, sm),
    colors: col,
    tokens: tTok,
    shadow: uiTheme.shadow,
    cardSubtle: uiTheme.cardSubtle,
  }

  const CalPicker = (props) => <SubcontratistaCalPicker {...calPickerProps} {...props} />

  const subsFiltrados = subs.filter((s) => !filtro
    || (s.razon_social || '').toLowerCase().includes(filtro.toLowerCase())
    || (s.nit || '').includes(filtro)
    || (s.nombre_contacto || '').toLowerCase().includes(filtro.toLowerCase()))

  const ssPeriodoPendiente = (() => {
    const chk = genCorteEstado?.pendiente?.checklist || genCorteEstado?.checklist
    return chk?.periodo_seguridad_social
      || (genCorteEstado?.pendiente?.fecha_inicio_pendiente || '').slice(0, 7)
      || ''
  })()

  const faltantesLabels = (() => {
    const chk = genCorteEstado?.pendiente?.checklist || genCorteEstado?.checklist
    return chk?.faltantes_labels || []
  })()

  if (!contratoId) return <div style={S.empty}>No hay contrato activo en tu sesión.</div>

  return (
    <div>
      {msg && (
        <div style={S.alert(msg.type)}>
          {msg.text}
          <span onClick={() => setMsg(null)} style={{ float: 'right', cursor: 'pointer', opacity: 0.6 }}>✕</span>
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, marginBottom: 20, alignItems: 'center', flexWrap: 'wrap' }}>
        {perms?.crear && (
          <button
            type="button"
            style={S.btn('primary', true)}
            onClick={() => {
              setShowCrear(true)
              setCrearForm({ ...EMPTY_SUBCONTRATISTA_FORM })
              setStagedPolizas([])
              setStagedDocs([])
            }}
          >
            + Crear Subcontratista
          </button>
        )}
        <input
          style={{ ...S.input, padding: '10px 12px', fontSize: 'var(--cc-input)', flex: '1 1 180px', maxWidth: 300, minHeight: 44 }}
          placeholder="Buscar razón social, NIT, contacto…"
          value={filtro}
          onChange={(e) => setFiltro(e.target.value)}
        />
        {subs.length > 0 && (
          <span style={{ marginLeft: 'auto', fontSize: 'var(--cc-caption)', color: col.textMuted }}>
            {subs.length.toLocaleString('es-CO')} subcontratistas
          </span>
        )}
      </div>

      {loading ? (
        <div style={S.empty}><span style={{ color: tTok.primary }}>Cargando...</span></div>
      ) : subs.length === 0 ? (
        <div style={S.empty}>
          No hay subcontratistas registrados.
          <br />
          <span style={{ fontSize: 'var(--cc-caption)', color: col.textMuted }}>Usa &quot;Crear Subcontratista&quot; para agregar uno.</span>
        </div>
      ) : (
        <div className="cc-admin-table-scroll">
          <table style={{ ...S.table, minWidth: 640 }}>
            <thead>
              <tr>
                {['Razón Social', 'Tipo', 'Nombre de Contacto', 'NIT', 'Pólizas', 'Estado'].map((h) => (
                  <th key={h} style={S.th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {subsFiltrados.map((sub) => {
                const badge = nivelPolizaBadge(sub.poliza_alerta)
                const tipoLabel = sub.tipo === 'por_servicios' ? 'Por servicios' : 'Por cantidades'
                return (
                  <tr
                    key={sub.id}
                    onClick={() => abrirDetalle(sub)}
                    style={{ cursor: 'pointer' }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(0,175,197,0.05)' }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent' }}
                  >
                    <td style={{ ...tdStyle, fontWeight: 600, color: col.textPrimary }}>{sub.razon_social}</td>
                    <td style={{ ...tdStyle, fontSize: 'var(--cc-caption)' }}>{tipoLabel}</td>
                    <td style={tdStyle}>{sub.nombre_contacto || '—'}</td>
                    <td style={{ ...tdStyle, fontSize: 'var(--cc-caption)', color: col.textSecondary }}>{sub.nit || '—'}</td>
                    <td style={tdStyle}>
                      {badge.show ? (
                        <span style={{
                          display: 'inline-block',
                          padding: '2px 8px',
                          borderRadius: 20,
                          fontSize: 'var(--cc-caption)',
                          fontWeight: 600,
                          background: badge.background,
                          color: badge.color,
                        }}
                        >
                          {badge.label}
                        </span>
                      ) : (
                        <span style={{ color: col.textMuted, fontSize: 'var(--cc-caption)' }}>—</span>
                      )}
                    </td>
                    <td style={tdStyle}>
                      <span style={S.badge(sub.activo ? 'aprobado' : 'rechazado')}>
                        {sub.activo ? 'Activo' : 'Inactivo'}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* MODAL CREAR — Excel ancho (no cierra con clic fuera) */}
      {showCrear && (
        <div className="cc-admin-modal-overlay-fs" style={overlayStyle}>
          <div className="cc-admin-modal-fs" style={modalStyle(1200)}>
            <CcModalBrandHeader theme={theme} />
            <div style={modalHead}>
              <div>
                <div style={modalTitle}>Crear Subcontratista</div>
                <div style={{ fontSize: 'var(--cc-caption)', color: col.textSecondary, marginTop: 2 }}>
                  Datos, pólizas y documentos contractuales
                </div>
              </div>
              <button type="button" style={{ ...S.closeBtn, minWidth: 44, minHeight: 44 }} onClick={() => setShowCrear(false)}>✕</button>
            </div>
            <div style={modalScroll}>
              <SubcontratistaFormSheet
                theme={theme}
                token={token}
                mode="create"
                form={crearForm}
                onChange={setCrearForm}
                canEdit={!!perms?.crear}
                stagedPolizas={stagedPolizas}
                onStagedPolizas={setStagedPolizas}
                stagedDocs={stagedDocs}
                onStagedDocs={setStagedDocs}
                onMsg={setMsg}
              />
            </div>
            <div style={modalFoot}>
              <button type="button" style={S.btn('ghost')} onClick={() => setShowCrear(false)}>Cancelar</button>
              <button type="button" style={S.btn('primary')} onClick={crearSub} disabled={creating}>
                {creating ? 'Creando...' : 'Crear Subcontratista'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DETALLE — no cierra con clic fuera */}
      {detalle && (
        <div className="cc-admin-modal-overlay-fs" style={overlayStyle}>
          <div className="cc-admin-modal-fs" style={modalStyle(1200)}>
            <CcModalBrandHeader theme={theme} />
            <div style={modalHead}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontSize: 'var(--cc-caption)', color: col.textSecondary, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 2 }}>Subcontratista</div>
                  <div style={modalTitle}>{detalle.razon_social}</div>
                </div>
                <span style={S.badge(detalle.activo ? 'aprobado' : 'rechazado')}>{detalle.activo ? 'Activo' : 'Inactivo'}</span>
                {(() => {
                  const b = nivelPolizaBadge(detalle.poliza_alerta)
                  if (!b.show) return null
                  return (
                    <span style={{
                      display: 'inline-block', padding: '2px 8px', borderRadius: 20,
                      fontSize: 'var(--cc-caption)', fontWeight: 600,
                      background: b.background, color: b.color,
                    }}
                    >
                      {b.label}
                    </span>
                  )
                })()}
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                {perms?.editar && (
                  <button
                    type="button"
                    style={{ ...S.btn(detalle.activo ? 'danger' : 'success', true), minHeight: 44 }}
                    onClick={toggleActivo}
                    disabled={toggling}
                  >
                    {toggling ? '...' : (detalle.activo ? 'Desactivar' : 'Activar')}
                  </button>
                )}
                <button type="button" style={{ ...S.closeBtn, minWidth: 44, minHeight: 44 }} onClick={() => setDetalle(null)}>✕</button>
              </div>
            </div>

            <div style={{
              display: 'flex',
              borderBottom: `1px solid ${tTok.border}`,
              background: modalHeadBgS,
              flexShrink: 0,
              overflowX: 'auto',
              WebkitOverflowScrolling: 'touch',
              flexWrap: 'nowrap',
            }}
            >
              {[['datos', 'Datos'], ['cortes', 'Cortes'], [
                'precios',
                (detalle?.tipo === 'por_servicios' ? 'Tarifas pactadas' : 'Precios'),
              ]].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTabDetalle(id)}
                  style={{
                    padding: '10px 20px', minHeight: 44, border: 'none', background: 'transparent',
                    cursor: 'pointer', fontSize: 'var(--cc-sm)', lineHeight: 1.3, fontWeight: tabDetalle === id ? 700 : 400,
                    color: tabDetalle === id ? tTok.primary : col.textSecondary,
                    borderBottom: tabDetalle === id ? `2px solid ${tTok.primary}` : '2px solid transparent',
                    transition: 'all 0.15s', whiteSpace: 'nowrap', flex: '0 0 auto',
                    fontFamily: 'inherit',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            <div style={modalScroll}>
              {tabDetalle === 'datos' && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 14 }}>
                    {perms?.editar && !editando && (
                      <button type="button" style={S.btn('ghost', true)} onClick={() => { setEditando(true); setEditForm({ ...detalle }) }}>
                        Editar datos
                      </button>
                    )}
                    {editando && (
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button type="button" style={S.btn('ghost', true)} onClick={() => setEditando(false)}>Cancelar</button>
                        <button type="button" style={S.btn('primary', true)} onClick={guardarEdicion} disabled={saving}>
                          {saving ? 'Guardando...' : 'Guardar'}
                        </button>
                      </div>
                    )}
                  </div>
                  <SubcontratistaFormSheet
                    theme={theme}
                    token={token}
                    mode="edit"
                    form={editando ? editForm : detalle}
                    onChange={setEditForm}
                    canEdit={!!perms?.editar && editando}
                    canEditDocs={!!(perms?.editar || perms?.crear)}
                    readOnlyHint={!editando}
                    subId={detalle.id}
                    onMsg={setMsg}
                  />
                </div>
              )}

              {tabDetalle === 'cortes' && (
                <div>
                  {genCorteEstado?.bloqueado && (
                    <div style={{ ...S.alert('warn'), marginBottom: 14 }}>
                      <div style={{ fontWeight: 700, marginBottom: 6 }}>Generación automática de corte bloqueada</div>
                      <div style={{ fontSize: 'var(--cc-caption)', marginBottom: 8 }}>
                        Falta documentación
                        {faltantesLabels.length ? `: ${faltantesLabels.join(', ')}` : ''}
                        {ssPeriodoPendiente ? ` · Período SS: ${ssPeriodoPendiente}` : ''}
                        {genCorteEstado?.pendiente?.fecha_inicio_pendiente
                          ? ` · Corte pendiente desde ${genCorteEstado.pendiente.fecha_inicio_pendiente}`
                          : ''}
                      </div>
                      <div style={{ fontSize: 'var(--cc-caption)', color: col.textMuted }}>
                        Complete Contrato/Propuesta en Datos. El pago de Seguridad Social se adjunta abriendo el corte correspondiente.
                      </div>
                      {(faltantesLabels.includes('Pago de Seguridad Social')
                        || faltantesLabels.includes('Pago Seguridad Social')
                        || (genCorteEstado?.pendiente?.checklist?.faltantes || []).includes('seguridad_social')) && (
                        <button
                          type="button"
                          style={{ ...S.btn('primary', true), marginTop: 8 }}
                          onClick={() => {
                            const ultimo = cortes.length ? cortes[cortes.length - 1] : null
                            const fi = genCorteEstado?.pendiente?.fecha_inicio_pendiente || ''
                            const ff = genCorteEstado?.pendiente?.fecha_fin_pendiente || ''
                            // Abrir último corte real si existe; si no, modal de período pendiente (SS sin corte_id)
                            const target = ultimo && !fi
                              ? ultimo
                              : {
                                  id: null,
                                  consecutivo: 'pendiente',
                                  tipo_periodo: ultimo?.tipo_periodo || 'quincenal',
                                  fecha_inicio: fi || ultimo?.fecha_fin || '',
                                  fecha_fin: ff || '',
                                }
                            setCorteDetalle(target)
                            setEditCorteForm({ fecha_fin: target.fecha_fin || '' })
                            setCalEditFf(false)
                          }}
                        >
                          Abrir corte / cargar planilla SS {ssPeriodoPendiente ? `(${ssPeriodoPendiente})` : ''}
                        </button>
                      )}
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <div style={secTitle}>Períodos de Facturación</div>
                    {perms?.crear && (
                      <button
                        type="button"
                        style={S.btn('primary', true)}
                        onClick={() => {
                          setShowCrearCorte(true)
                          cargarProximoConsecutivo(detalle.id)
                          setCalFiOpen(false)
                          setCalFfOpen(false)
                        }}
                      >
                        + Nuevo Corte
                      </button>
                    )}
                  </div>
                  {cortesLoading ? (
                    <div style={{ color: col.textMuted, fontSize: 'var(--cc-sm)' }}>Cargando...</div>
                  ) : cortes.length === 0 ? (
                    <div style={S.empty}>No hay cortes registrados.</div>
                  ) : (
                    <div style={{ ...sheetUi.sheetWrap, maxHeight: 'min(420px, 48vh)' }}>
                      <table style={sheetUi.sheetTable}>
                        <thead>
                          <tr>
                            {['N° Corte', 'Tipo', 'Fecha Inicio', 'Fecha Fin'].map((h) => (
                              <th key={h} style={sheetUi.th}>{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {cortes.map((c) => (
                            <tr
                              key={c.id}
                              onClick={() => {
                                setCorteDetalle(c)
                                setEditCorteForm({ fecha_fin: c.fecha_fin })
                                setCalEditFf(false)
                              }}
                              style={{ cursor: 'pointer' }}
                              onMouseEnter={(e) => { e.currentTarget.style.background = `${tTok.primary}12` }}
                              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent' }}
                            >
                              <td
                                style={{ ...sheetUi.td, fontWeight: 700, color: tTok.primary }}
                                title={c.fecha_inicio && c.fecha_fin ? `${c.fecha_inicio} – ${c.fecha_fin}` : undefined}
                              >
                                {sicoeFmtCorteNo(c.consecutivo)}
                              </td>
                              <td style={sheetUi.td}>{c.tipo_periodo === 'quincenal' ? 'Quincenal' : 'Mensual'}</td>
                              <td style={sheetUi.td}>{c.fecha_inicio}</td>
                              <td style={sheetUi.td}>{c.fecha_fin}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {tabDetalle === 'precios' && detalle?.id && (
                detalle?.tipo === 'por_servicios' ? (
                  <TarifasPactadasSheet
                    theme={theme}
                    call={call}
                    subId={detalle.id}
                    canEdit={!!(perms?.crear || perms?.editar)}
                    onMsg={setMsg}
                  />
                ) : (
                  <PreciosSubcontratistaSheet
                    theme={theme}
                    token={token}
                    subId={detalle.id}
                    contratoId={contratoId}
                    subcontratista={detalle}
                    canEdit={!!(perms?.crear || perms?.editar)}
                    puedeExportarVuCobro={puedeExportarVuCobro}
                    onMsg={setMsg}
                  />
                )
              )}
            </div>

            <div style={modalFoot}>
              <button type="button" style={S.btn('ghost')} onClick={() => setDetalle(null)}>Cerrar</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL CREAR CORTE */}
      {showCrearCorte && (
        <div style={{ ...overlayStyle, zIndex: 10002 }}>
          <div style={{ ...modalStyle(780), minHeight: 'min(620px,88vh)' }}>
            <CcModalBrandHeader theme={theme} />
            <div style={modalHead}>
              <div>
                <div style={modalTitle}>Crear Nuevo Corte</div>
                <div style={{ fontSize: 'var(--cc-caption)', color: col.textSecondary, marginTop: 2 }}>{detalle?.razon_social}</div>
              </div>
              <button type="button" style={S.closeBtn} onClick={() => setShowCrearCorte(false)}>✕</button>
            </div>
            <div style={modalScroll}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 14 }}>
                <div>
                  <div style={labelStyle}>Tipo de Período *</div>
                  <select style={selectStyle} value={corteForm.tipo_periodo} onChange={(e) => setCorteForm((f) => ({ ...f, tipo_periodo: e.target.value }))}>
                    <option value="quincenal">Quincenal</option>
                    <option value="mensual">Mensual</option>
                  </select>
                </div>
                <div>
                  <div style={labelStyle}>N° Consecutivo (auto)</div>
                  <input style={{ ...inputStyle, opacity: 0.6 }} value={corteForm.consecutivo} disabled />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 16 }}>
                <div>
                  <div style={labelStyle}>Fecha Inicio *</div>
                  <CalPicker
                    value={corteForm.fecha_inicio}
                    onChange={(v) => setCorteForm((f) => ({ ...f, fecha_inicio: v }))}
                    isOpen={calFiOpen}
                    onToggle={() => { setCalFiOpen((o) => !o); setCalFfOpen(false) }}
                  />
                </div>
                <div>
                  <div style={labelStyle}>Fecha Fin *</div>
                  <CalPicker
                    value={corteForm.fecha_fin}
                    onChange={(v) => setCorteForm((f) => ({ ...f, fecha_fin: v }))}
                    isOpen={calFfOpen}
                    onToggle={() => { setCalFfOpen((o) => !o); setCalFiOpen(false) }}
                  />
                </div>
              </div>
              {corteForm.fecha_inicio && corteForm.fecha_fin && (
                <div style={{
                  ...cardSubtle,
                  fontSize: 'var(--cc-sm)',
                  color: col.textSecondary,
                }}
                >
                  {sicoeFmtCorteNo(corteForm.consecutivo)} · {corteForm.tipo_periodo} · del <strong style={{ color: col.textPrimary }}>{corteForm.fecha_inicio}</strong> al <strong style={{ color: col.textPrimary }}>{corteForm.fecha_fin}</strong>
                </div>
              )}
            </div>
            <div style={modalFoot}>
              <button type="button" style={S.btn('ghost')} onClick={() => setShowCrearCorte(false)}>Cancelar</button>
              <button type="button" style={S.btn('primary')} onClick={crearCorte} disabled={creatingCorte}>
                {creatingCorte ? 'Creando...' : 'Crear Corte'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DETALLE CORTE + SS del período */}
      {corteDetalle && (
        <div style={{ ...overlayStyle, zIndex: 10002 }}>
          <div style={modalStyle(960)}>
            <CcModalBrandHeader theme={theme} />
            <div style={modalHead}>
              <div>
                <div style={modalTitle}>
                  {corteDetalle.id != null ? sicoeFmtCorteNo(corteDetalle.consecutivo) : 'Corte pendiente'}
                </div>
                <div style={{ fontSize: 'var(--cc-caption)', color: col.textSecondary, marginTop: 2 }}>
                  {detalle?.razon_social} · {corteDetalle.tipo_periodo}
                  {periodoFromCorte(corteDetalle) ? ` · SS ${periodoFromCorte(corteDetalle)}` : ''}
                </div>
              </div>
              <button type="button" style={S.closeBtn} onClick={() => setCorteDetalle(null)}>✕</button>
            </div>
            <div style={modalScroll}>
              <div style={{ ...sheetUi.sheetWrap, maxHeight: 'none', marginBottom: 14 }}>
                <table style={sheetUi.sheetTable}>
                  <thead>
                    <tr>
                      <th style={sheetUi.th}>Campo</th>
                      <th style={sheetUi.th}>Valor</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td style={{ ...sheetUi.td, fontWeight: 700, color: col.textMuted }}>Fecha Inicio</td>
                      <td style={sheetUi.td}>{corteDetalle.fecha_inicio || '—'}</td>
                    </tr>
                    <tr>
                      <td style={{ ...sheetUi.td, fontWeight: 700, color: col.textMuted }}>
                        Fecha Fin {perms?.editar && corteDetalle.id != null ? '(editable)' : ''}
                      </td>
                      <td style={sheetUi.td}>
                        {perms?.editar && corteDetalle.id != null ? (
                          <CalPicker
                            value={editCorteForm.fecha_fin}
                            onChange={(v) => setEditCorteForm((f) => ({ ...f, fecha_fin: v }))}
                            isOpen={calEditFf}
                            onToggle={() => setCalEditFf((o) => !o)}
                          />
                        ) : (
                          corteDetalle.fecha_fin || '—'
                        )}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              {perms?.editar && corteDetalle.id != null && (
                <div style={warnHintStyle}>
                  Al cambiar la fecha fin, el corte siguiente se recalculará automáticamente.
                </div>
              )}
              {detalle?.id && (corteDetalle.id != null || periodoFromCorte(corteDetalle)) && (
                <CorteSsBlock
                  theme={theme}
                  token={token}
                  subId={detalle.id}
                  corte={corteDetalle}
                  canEdit={!!(perms?.editar || perms?.crear)}
                  onMsg={setMsg}
                  onUploaded={() => {
                    cargarGenCorteEstado(detalle.id)
                    cargarCortes(detalle.id)
                  }}
                />
              )}
              {corteDetalle.id == null && (
                <div style={{ ...S.alert('warn'), marginTop: 8, fontSize: 'var(--cc-body)' }}>
                  Corte aún no generado. Puede adjuntar la planilla SS del período pendiente arriba;
                  al completar Contrato/Propuesta, la generación automática creará el corte sin romper la secuencia.
                </div>
              )}
            </div>
            <div style={modalFoot}>
              <button type="button" style={S.btn('ghost')} onClick={() => setCorteDetalle(null)}>Cerrar</button>
              {perms?.editar && corteDetalle.id != null && (
                <button
                  type="button"
                  style={S.btn('danger')}
                  onClick={pedirEliminarCorte}
                  disabled={savingCorte || eliminandoCorte}
                >
                  Eliminar
                </button>
              )}
              {perms?.editar && corteDetalle.id != null && (
                <button type="button" style={S.btn('primary')} onClick={guardarCorteEdit} disabled={savingCorte}>
                  {savingCorte ? 'Guardando...' : 'Guardar'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {confirmEliminarCorte && (
        <CcConfirmModal
          theme={theme}
          tipo={confirmEliminarCorte.bloqueado ? 'warn' : 'danger'}
          titulo={
            confirmEliminarCorte.bloqueado
              ? 'No se puede eliminar'
              : `Eliminar ${sicoeFmtCorteNo(confirmEliminarCorte.consecutivo)}`
          }
          confirmar={confirmEliminarCorte.bloqueado ? 'Entendido' : 'Eliminar'}
          cancelar={confirmEliminarCorte.bloqueado ? null : 'Cancelar'}
          soloConfirmar={!!confirmEliminarCorte.bloqueado}
          procesando={eliminandoCorte}
          onConfirm={confirmarEliminarCorte}
          onCancel={() => !eliminandoCorte && setConfirmEliminarCorte(null)}
          zIndex={100030}
        >
          {confirmEliminarCorte.bloqueado ? (
            <p style={{ margin: 0, lineHeight: 1.45 }}>
              {sicoeFmtCorteNo(confirmEliminarCorte.consecutivo)} tiene{' '}
              <strong>{confirmEliminarCorte.registros}</strong> registro(s) asignado(s).
              Reasígnelos antes de eliminar el corte.
            </p>
          ) : (
            <p style={{ margin: 0, lineHeight: 1.45 }}>
              Se eliminará {sicoeFmtCorteNo(confirmEliminarCorte.consecutivo)}. Esta acción no se puede deshacer.
            </p>
          )}
        </CcConfirmModal>
      )}
    </div>
  )
}
