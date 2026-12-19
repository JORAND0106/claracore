import { useEffect, useMemo, useState } from 'react'
import {
  Check, FileSpreadsheet, FileText, Paperclip, Plus, Search, Send, Settings, Trash2, X,
} from 'lucide-react'
import { formatCOP } from '../../utils/formatCOP'
import { useClaraViewport } from '../../useClaraViewport'
import { manejarTeclaCajaMenor } from '../caja-menor/cajaMenorTeclado'
import CuentasFacturasCarga from './CuentasFacturasCarga'
import CuentasFacturasLogo from './CuentasFacturasLogo'
import { createCuentasFacturasApi } from './cuentasFacturasApi'
import { COLOR_ESTADO, ETIQUETA, hoyColombia, lineaDesdeArchivo } from './cuentasFacturasCalc'
import { accesoCuentasFacturas } from './cuentasFacturasPermisos'

const FILTRO_VACIO = {
  estado: '', tipo_id: '', tercero: '', nit: '', numero: '', radicado: '', desde: '', hasta: '',
}

function vacio(tipoId = '') {
  return {
    id: null,
    tipo_id: tipoId,
    fecha_documento: hoyColombia(),
    numero_documento: '',
    tercero_documento: '',
    tercero_razon_social: '',
    descripcion: '',
    observaciones: '',
    valor_bruto: '',
    iva: '',
    retenciones: '',
    impuesto_consumo: '',
    otros_deducibles: '',
    fecha_limite_pago: '',
    archivo: null,
    anexos: {},
    soportes: [],
    ficha: [],
  }
}

function IconBtn({ title, onClick, disabled, children, t, tono }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      style={{
        width: 36, height: 36, minWidth: 36, display: 'inline-flex', alignItems: 'center',
        justifyContent: 'center', borderRadius: 8, border: `1px solid ${t.border}`,
        background: tono || t.bgCard, color: disabled ? t.textMuted : t.text,
        cursor: disabled ? 'default' : 'pointer', padding: 0,
      }}
    >
      {children}
    </button>
  )
}

function Campo({ label, children }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, fontSize: 'var(--cc-sm)' }}>
      <span style={{ color: 'var(--cf-muted)' }}>{label}</span>
      {children}
    </label>
  )
}

function inputStyle(t) {
  return {
    width: '100%', boxSizing: 'border-box', minHeight: 36, borderRadius: 8,
    border: `1px solid ${t.border}`, background: t.inputBg || t.bg, color: t.text,
    fontSize: 'var(--cc-sm)', padding: '6px 8px',
  }
}

function Marco({ t, movil, titulo, onClose, children }) {
  return (
    <div role="dialog" aria-modal="true" aria-label={titulo} style={{
      position: 'fixed', inset: 0, zIndex: 80, background: t.overlay || 'rgba(15,23,42,0.45)',
      display: 'flex', alignItems: movil ? 'stretch' : 'center', justifyContent: 'center', padding: movil ? 0 : 16,
    }}>
      <div
        onMouseDown={(e) => e.stopPropagation()}
        style={{
          '--cf-muted': t.textMuted,
          width: '100%', maxWidth: movil ? '100%' : 920, maxHeight: '100%', overflow: 'auto',
          background: t.bgCard, color: t.text, borderRadius: movil ? 0 : 12,
          border: `1px solid ${t.border}`, padding: 16, boxSizing: 'border-box',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <strong style={{ flex: 1, fontSize: 'var(--cc-body)' }}>{titulo}</strong>
          <IconBtn title="Cerrar" t={t} onClick={onClose}><X size={16} /></IconBtn>
        </div>
        {children}
      </div>
    </div>
  )
}

function Etiqueta({ estado }) {
  const color = COLOR_ESTADO[estado] || '#64748B'
  return (
    <span title={ETIQUETA[estado] || estado} style={{
      display: 'inline-flex', alignItems: 'center', gap: 6, borderRadius: 999, padding: '2px 8px',
      border: `1px solid ${color}`, color, fontSize: 'var(--cc-xs, 12px)', fontWeight: 700, whiteSpace: 'nowrap',
    }}>
      <span style={{ width: 8, height: 8, borderRadius: 99, background: color }} />
      {ETIQUETA[estado] || estado}
    </span>
  )
}

function archivoDePortapapeles(event) {
  const vistos = new Set()
  const files = []
  const agregar = (file) => {
    if (!file) return
    const clave = `${file.name}-${file.size}-${file.type}`
    if (vistos.has(clave)) return
    const nombre = String(file.name || '').toLowerCase()
    const tipo = String(file.type || '')
    const ok = tipo === 'application/pdf' || tipo.startsWith('image/') || tipo.includes('xml')
      || nombre.endsWith('.xml') || nombre.endsWith('.pdf') || nombre.endsWith('.png')
      || nombre.endsWith('.jpg') || nombre.endsWith('.jpeg')
    if (!ok) return
    vistos.add(clave)
    files.push(file)
  }
  for (const file of Array.from(event.clipboardData?.files || [])) agregar(file)
  for (const item of event.clipboardData?.items || []) {
    if (item.kind === 'file' || String(item.type || '').startsWith('image/') || item.type === 'application/pdf' || String(item.type || '').includes('xml')) {
      agregar(item.getAsFile())
    }
  }
  return files
}

export default function ModuloCuentasFacturas({ t, usuario, token, contratoId }) {
  const api = useMemo(() => createCuentasFacturasApi(token), [token])
  const vp = useClaraViewport()
  const movil = vp.isMobile || vp.isLandscapeMobile
  const acceso = accesoCuentasFacturas(usuario, contratoId)
  const [lista, setLista] = useState(null)
  const [tipos, setTipos] = useState([])
  const [filtros, setFiltros] = useState(FILTRO_VACIO)
  const [consulta, setConsulta] = useState(false)
  const [panel, setPanel] = useState(null)
  const [detalle, setDetalle] = useState(null)
  const [admins, setAdmins] = useState([])
  const [elegidos, setElegidos] = useState([])
  const [nota, setNota] = useState('')
  const [aviso, setAviso] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [tipoForm, setTipoForm] = useState({ id: null, nombre: '', anexos: [{ nombre: '', obligatorio: true, vigencia_dias: '' }] })
  const [lineas, setLineas] = useState([])

  async function cargar(siguienteConsulta = consulta, siguientes = filtros) {
    if (!contratoId) return
    const data = await api.listar(contratoId, { ...siguientes, consulta: siguienteConsulta ? 1 : 0 })
    setLista(data)
    const ts = await api.tipos(contratoId)
    setTipos(Array.isArray(ts) ? ts : [])
  }

  useEffect(() => {
    let vivo = true
    setOcupado(true)
    cargar(false, FILTRO_VACIO).catch((e) => vivo && setAviso(e.message)).finally(() => vivo && setOcupado(false))
    return () => { vivo = false }
  }, [contratoId, token])

  function abrir(nombre) {
    setAviso('')
    setPanel(nombre)
  }

  function fichaLocal(tipoId) {
    const tipo = tipos.find((item) => String(item.id) === String(tipoId))
    return (tipo?.anexos || []).map((anexo) => ({
      tipo_anexo_id: anexo.id,
      nombre: anexo.nombre,
      obligatorio: anexo.obligatorio,
      vigencia_dias: anexo.vigencia_dias,
      estado: 'pendiente',
    }))
  }

  async function refrescarFicha(base) {
    const local = base.ficha?.length ? base.ficha : fichaLocal(base.tipo_id)
    if (!base.tipo_id) return { ...base, ficha: local }
    try {
      const data = await api.ficha(contratoId, base.tercero_documento, base.tipo_id)
      const next = { ...base, ficha: data.anexos?.length ? data.anexos : local }
      if (data.tercero?.razon_social) next.tercero_razon_social = data.tercero.razon_social
      return next
    } catch {
      return { ...base, ficha: local }
    }
  }

  function agregarArchivos(lista) {
    const files = Array.from(lista || []).filter(Boolean)
    if (!files.length) return
    const tipoId = tipos.find((tipo) => tipo.activo !== false)?.id || ''
    setLineas((prev) => [...(panel === 'carga' ? prev : []), ...files.map((file) => lineaDesdeArchivo(file, tipoId))])
    setPanel('carga')
  }

  async function abrirDetalle(id) {
    setOcupado(true)
    try {
      const data = await api.detalle(contratoId, id)
      setDetalle(data.documento)
      setNota('')
      abrir('detalle')
    } catch (e) {
      setAviso(e.message)
    } finally {
      setOcupado(false)
    }
  }

  async function enviarAprobacion() {
    setOcupado(true)
    try {
      await api.validar(contratoId, detalle.id, elegidos)
      setPanel(null)
      await cargar(false, FILTRO_VACIO)
      setConsulta(false)
    } catch (e) {
      setAviso(e.message)
    } finally {
      setOcupado(false)
    }
  }

  async function aprobar() {
    setOcupado(true)
    try {
      const data = await api.aprobar(contratoId, detalle.id)
      setDetalle(data.documento)
      await cargar(consulta, filtros)
    } catch (e) {
      setAviso(e.message)
    } finally {
      setOcupado(false)
    }
  }

  async function devolver() {
    setOcupado(true)
    try {
      await api.devolver(contratoId, detalle.id, nota)
      setPanel(null)
      await cargar(consulta, filtros)
    } catch (e) {
      setAviso(e.message)
    } finally {
      setOcupado(false)
    }
  }

  const filas = lista?.radicados || []
  const estilo = inputStyle(t)

  if (!acceso.puedeEntrar) {
    return (
      <div style={{ padding: 24, color: t.text }}>
        <CuentasFacturasLogo />
        <p>Cuentas y Facturas</p>
        <p style={{ color: t.textMuted }}>Tu cargo no tiene permiso. Se habilita en Gestión de Cargos, función Cuentas y Facturas.</p>
      </div>
    )
  }

  return (
    <div
      onDragOver={(e) => { if (acceso.crear) e.preventDefault() }}
      onDrop={(e) => {
        if (!acceso.crear) return
        e.preventDefault()
        agregarArchivos(e.dataTransfer?.files)
      }}
      onPaste={(e) => {
        if (!acceso.crear || panel === 'detalle' || panel === 'tipos' || panel === 'enviar') return
        const files = archivoDePortapapeles(e)
        if (!files.length) return
        e.preventDefault()
        agregarArchivos(files)
      }}
      style={{ minHeight: '70vh', display: 'flex', flexDirection: 'column', gap: 12, color: t.text, fontSize: 'var(--cc-sm)' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <CuentasFacturasLogo size={28} />
        <strong style={{ fontSize: 'var(--cc-lg)', flex: 1 }}>Cuentas y Facturas</strong>
        {acceso.crear && <IconBtn title="Radicar" t={t} tono={t.primary} onClick={() => {
          if (panel !== 'carga') setLineas([])
          setPanel('carga')
          api.tipos(contratoId).then((lista) => { if (Array.isArray(lista)) setTipos(lista) }).catch(() => {})
        }}><Plus size={16} color="#fff" /></IconBtn>}
        <input id="cf-inicio-archivos" hidden type="file" multiple accept="application/pdf,image/png,image/jpeg,.xml,text/xml" onChange={(e) => agregarArchivos(e.target.files)} />
        {(acceso.crear || acceso.editar) && <IconBtn title="Tipos y anexos" t={t} onClick={() => abrir('tipos')}><Settings size={16} /></IconBtn>}
        {acceso.exportar && <IconBtn title="Exportar Excel" t={t} disabled={ocupado} onClick={() => api.excel(contratoId, { ...filtros, consulta: 1 }).catch((e) => setAviso(e.message))}><FileSpreadsheet size={16} color="#217346" /></IconBtn>}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: movil ? '1fr 1fr' : 'repeat(4, 1fr)', gap: 8 }}>
        {(lista?.tarjetas || []).map((card) => (
          <button
            key={card.estado}
            type="button"
            title={`Ver ${card.etiqueta}`}
            onClick={() => {
              const next = { ...FILTRO_VACIO, estado: card.estado }
              setFiltros(next)
              setConsulta(true)
              cargar(true, next).catch((e) => setAviso(e.message))
            }}
            style={{ textAlign: 'left', borderRadius: 10, border: `1px solid ${t.border}`, background: t.bgCard, color: t.text, padding: 10, cursor: 'pointer' }}
          >
            <Etiqueta estado={card.estado} />
            <div style={{ fontSize: 'var(--cc-lg)', fontWeight: 700, marginTop: 6 }}>{card.cantidad}</div>
            <div style={{ color: t.textMuted }}>{formatCOP(card.valor || 0)}</div>
          </button>
        ))}
      </div>

      <form onKeyDown={manejarTeclaCajaMenor} style={{ display: 'grid', gridTemplateColumns: movil ? 'minmax(0, 1fr) minmax(0, 1fr)' : 'repeat(4, minmax(0, 1fr))', gap: 6, width: '100%' }}>
        {[
          ['estado', 'Estado'], ['tipo_id', 'Tipo'], ['tercero', 'Razón social'], ['nit', 'NIT'],
          ['numero', 'Número'], ['radicado', 'Radicado'],
        ].map(([clave, label], i) => (
          <Campo key={clave} label={label}>
            {clave === 'estado' ? (
              <select data-cm-orden={i + 1} value={filtros.estado} onChange={(e) => setFiltros({ ...filtros, estado: e.target.value })} style={estilo}>
                <option value="">Todos</option>
                {Object.entries(ETIQUETA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            ) : clave === 'tipo_id' ? (
              <select data-cm-orden={i + 1} value={filtros.tipo_id} onChange={(e) => setFiltros({ ...filtros, tipo_id: e.target.value })} style={estilo}>
                <option value="">Todos</option>
                {tipos.map((tipo) => <option key={tipo.id} value={tipo.id}>{tipo.nombre}</option>)}
              </select>
            ) : (
              <input
                data-cm-orden={i + 1}
                value={filtros[clave]}
                onChange={(e) => setFiltros({ ...filtros, [clave]: e.target.value })}
                style={estilo}
              />
            )}
          </Campo>
        ))}
        <Campo label="Desde y hasta">
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 4 }}>
            <input data-cm-orden="7" type="date" title="Desde" value={filtros.desde} onChange={(e) => setFiltros({ ...filtros, desde: e.target.value })} style={estilo} />
            <input data-cm-orden="8" type="date" title="Hasta" value={filtros.hasta} onChange={(e) => setFiltros({ ...filtros, hasta: e.target.value })} style={estilo} />
          </div>
        </Campo>
        <div style={{ display: 'flex', gap: 6, alignItems: 'end' }}>
          <IconBtn title="Buscar" t={t} onClick={() => { setConsulta(true); cargar(true, filtros).catch((e) => setAviso(e.message)) }}><Search size={16} /></IconBtn>
          <IconBtn title="Pendientes" t={t} onClick={() => { setFiltros(FILTRO_VACIO); setConsulta(false); cargar(false, FILTRO_VACIO).catch((e) => setAviso(e.message)) }}><X size={16} /></IconBtn>
        </div>
      </form>
      {aviso && <div style={{ color: t.text, background: t.bgCard, border: `1px solid ${t.border}`, borderRadius: 8, padding: 8 }}>{aviso}</div>}

      {movil ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, overflow: 'auto' }}>
          {filas.map((fila) => (
            <button key={fila.id} type="button" onClick={() => abrirDetalle(fila.id)} style={{ textAlign: 'left', border: `1px solid ${t.border}`, background: t.bgCard, color: t.text, borderRadius: 10, padding: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <strong>No. {fila.consecutivo}</strong>
                <Etiqueta estado={fila.estado} />
              </div>
              <div>{fila.razon_social}</div>
              <div style={{ color: t.textMuted }}>{fila.numero_documento} · {formatCOP(fila.valor_neto)}</div>
              {fila.alerta_pago && <div style={{ color: COLOR_ESTADO.devuelto }}>{fila.alerta_pago === 'vencida' ? 'Pago vencido' : 'Pago próximo'}</div>}
              {fila.alerta_duplicado && <div style={{ color: '#D97706' }}>Posible duplicado</div>}
            </button>
          ))}
          {!filas.length && <p style={{ color: t.textMuted }}>No hay documentos pendientes.</p>}
        </div>
      ) : (
        <div style={{ overflowX: 'hidden', overflowY: 'auto', minHeight: 0, flex: 1 }}>
          <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                {['No.', 'Estado', 'Tipo', 'Razón social', 'Número', 'Valor neto', 'Límite de pago'].map((h) => (
                  <th key={h} style={{ textAlign: 'left', padding: '6px 4px', border: `1px solid ${t.border}`, background: '#0F2942', color: '#fff', fontSize: 'var(--cc-sm)' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filas.map((fila, i) => (
                <tr key={fila.id} onClick={() => abrirDetalle(fila.id)} style={{ cursor: 'pointer', background: i % 2 ? t.bg : t.bgCard }}>
                  <td style={{ padding: '6px 4px', border: `1px solid ${t.border}`, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fila.consecutivo}</td>
                  <td style={{ padding: '6px 4px', border: `1px solid ${t.border}` }}><Etiqueta estado={fila.estado} /></td>
                  <td style={{ padding: '6px 4px', border: `1px solid ${t.border}`, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fila.tipo_nombre}</td>
                  <td style={{ padding: '6px 4px', border: `1px solid ${t.border}`, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={fila.razon_social}>{fila.razon_social}</td>
                  <td style={{ padding: '6px 4px', border: `1px solid ${t.border}`, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fila.numero_documento}</td>
                  <td style={{ padding: '6px 4px', border: `1px solid ${t.border}` }}>{formatCOP(fila.valor_neto)}</td>
                  <td style={{ padding: '6px 4px', border: `1px solid ${t.border}`, color: fila.alerta_pago ? COLOR_ESTADO.devuelto : t.text }}>
                    {String(fila.fecha_limite_pago || '').slice(0, 10) || '—'}
                    {fila.alerta_duplicado ? ' · Duplicado' : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!filas.length && <p style={{ color: t.textMuted }}>No hay documentos pendientes.</p>}
        </div>
      )}

      {panel === 'carga' && (
        <CuentasFacturasCarga
          t={t}
          movil={movil}
          api={api}
          contratoId={contratoId}
          tipos={tipos}
          puedeCrear={!!acceso.crear}
          onTipos={setTipos}
          lineas={lineas}
          setLineas={setLineas}
          onCerrar={() => setPanel(null)}
          onListo={async (parcial, mensaje) => {
            await cargar(consulta, filtros)
            if (mensaje) setAviso(mensaje)
            if (!parcial) setPanel(null)
          }}
        />
      )}

      {panel === 'detalle' && detalle && (
        <Marco t={t} movil={movil} titulo={`Radicado ${detalle.consecutivo}`} onClose={() => setPanel(null)}>
          <div onPaste={async (e) => {
            if (detalle.estado === 'aprobado') return
            const files = archivoDePortapapeles(e).filter((file) => !String(file.name || '').toLowerCase().endsWith('.xml') && !String(file.type || '').includes('xml'))
            if (!files.length) return
            e.preventDefault()
            try {
              let actual = detalle
              for (const file of files) {
                const data = await api.soporte(contratoId, detalle.id, file)
                actual = data.documento
              }
              setDetalle(actual)
            } catch (err) {
              setAviso(err.message)
            }
          }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
            <Etiqueta estado={detalle.estado} />
            {detalle.alerta_duplicado && <span style={{ color: '#D97706' }}>Posible duplicado</span>}
            {detalle.alerta_pago === 'vencida' && <span style={{ color: '#E5252A' }}>Pago vencido</span>}
            {detalle.alerta_pago === 'proxima' && <span style={{ color: '#D97706' }}>Pago próximo</span>}
          </div>
          <p>{detalle.tipo_nombre} · {detalle.numero_documento} · {String(detalle.fecha_documento || '').slice(0, 10)}</p>
          <p>{detalle.razon_social} · {detalle.documento_display || detalle.documento_norm}</p>
          <p>{detalle.descripcion}</p>
          {detalle.observaciones && <p>{detalle.observaciones}</p>}
          <p>Neto {formatCOP(detalle.valor_neto)} · Límite {String(detalle.fecha_limite_pago || '').slice(0, 10) || '—'}</p>
          {detalle.observacion_devolucion && <p>Devolución: {detalle.observacion_devolucion}</p>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '8px 0' }}>
            <IconBtn title="Ver documento" t={t} onClick={() => api.abrir(contratoId, detalle.id).catch((e) => setAviso(e.message))}><FileText size={16} /></IconBtn>
            {(detalle.anexos || []).map((anexo) => (
              <IconBtn key={anexo.id || anexo.nombre} title={anexo.nombre} t={t} onClick={() => api.abrir(contratoId, detalle.id, anexo.id).catch((e) => setAviso(e.message))}>
                <Paperclip size={16} />
              </IconBtn>
            ))}
            {(detalle.soportes || []).map((soporte) => (
              <IconBtn
                key={soporte.id}
                title={`${soporte.nombre} · ${soporte.cargado_nombre || ''} · ${String(soporte.cargado_en || '').slice(0, 16)}`}
                t={t}
                onClick={() => api.abrir(contratoId, detalle.id, null, soporte.id).catch((e) => setAviso(e.message))}
              >
                <Paperclip size={16} color="#0E7490" />
              </IconBtn>
            ))}
            {detalle.estado !== 'aprobado' && (
              <>
                <IconBtn title="Adjuntar soporte" t={t} onClick={() => document.getElementById('cf-detalle-soporte').click()}><Plus size={16} /></IconBtn>
                <input id="cf-detalle-soporte" hidden type="file" accept="application/pdf,image/png,image/jpeg" onChange={async (e) => {
                  const file = e.target.files?.[0]
                  if (!file) return
                  try {
                    const data = await api.soporte(contratoId, detalle.id, file)
                    setDetalle(data.documento)
                  } catch (err) {
                    setAviso(err.message)
                  }
                }} />
              </>
            )}
            {detalle.estado === 'aprobado' && (
              <IconBtn title="Autorización de pago" t={t} onClick={() => api.autorizacion(contratoId, detalle.id, detalle.consecutivo).catch((e) => setAviso(e.message))}>
                <FileSpreadsheet size={16} color="#E5252A" />
              </IconBtn>
            )}
          </div>
          {(detalle.historial || []).length > 0 && (
            <ul style={{ paddingLeft: 16, color: t.textMuted }}>
              {detalle.historial.map((h) => (
                <li key={h.id || `${h.accion}-${h.created_at}`}>{h.accion} · {h.usuario_nombre} · {String(h.created_at || '').slice(0, 16)} {h.observacion || ''}</li>
              ))}
            </ul>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {detalle.puede_validar && <IconBtn title="Validar y enviar" t={t} onClick={async () => {
              const listaAdmins = await api.administradores(contratoId)
              setAdmins(listaAdmins)
              setElegidos([])
              setPanel('enviar')
            }}><Send size={16} /></IconBtn>}
            {detalle.puede_aprobar && <IconBtn title="Aprobar" t={t} disabled={ocupado} onClick={aprobar}><Check size={16} color="#059669" /></IconBtn>}
            {detalle.puede_devolver && (
              <>
                <input data-cm-orden="1" value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Observación" style={{ ...estilo, maxWidth: 280 }} />
                <IconBtn title="Devolver" t={t} disabled={ocupado} onClick={devolver}><X size={16} color="#E5252A" /></IconBtn>
              </>
            )}
            {detalle.estado === 'devuelto' && String(detalle.radicado_por) === String(usuario?.id || usuario?.sub) && acceso.crear && (
              <IconBtn title="Corregir" t={t} onClick={async () => {
                const base = await refrescarFicha({
                  ...vacio(detalle.tipo_id),
                  id: detalle.id,
                  tipo_id: detalle.tipo_id,
                  fecha_documento: String(detalle.fecha_documento || '').slice(0, 10),
                  numero_documento: detalle.numero_documento,
                  tercero_documento: detalle.documento_display || detalle.documento_norm,
                  tercero_razon_social: detalle.razon_social,
                  descripcion: detalle.descripcion,
                  observaciones: detalle.observaciones || '',
                  valor_bruto: detalle.valor_bruto,
                  iva: detalle.iva,
                  retenciones: detalle.retenciones,
                  impuesto_consumo: detalle.impuesto_consumo,
                  otros_deducibles: detalle.otros_deducibles,
                  fecha_limite_pago: String(detalle.fecha_limite_pago || '').slice(0, 10),
                })
                setLineas([{
                  ...base,
                  clave: `corr-${detalle.id}`,
                  preview: null,
                  leyendo: false,
                  anexos: {},
                  soportes: [],
                  duplicado: false,
                  error: '',
                  archivo: null,
                }])
                setPanel('carga')
              }}><Plus size={16} /></IconBtn>
            )}
          </div>
          </div>
        </Marco>
      )}

      {panel === 'enviar' && (
        <Marco t={t} movil={movil} titulo="Enviar a aprobación" onClose={() => setPanel('detalle')}>
          <p style={{ color: t.textMuted }}>Cargo Administrador del contrato.</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, margin: '8px 0' }}>
            {admins.map((persona) => (
              <label key={persona.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  type="checkbox"
                  checked={elegidos.includes(persona.id)}
                  onChange={(e) => setElegidos(e.target.checked ? [...elegidos, persona.id] : elegidos.filter((id) => id !== persona.id))}
                />
                {persona.nombre}
              </label>
            ))}
            {!admins.length && <p>No hay usuarios con cargo Administrador en este contrato.</p>}
          </div>
          <IconBtn title="Confirmar envío" t={t} disabled={ocupado || !elegidos.length} onClick={enviarAprobacion}><Send size={16} /></IconBtn>
        </Marco>
      )}

      {panel === 'tipos' && (
        <Marco t={t} movil={movil} titulo="Tipos y checklist" onClose={() => setPanel(null)}>
          <form onKeyDown={manejarTeclaCajaMenor} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Campo label="Tipo de documento">
              <input data-cm-orden="1" value={tipoForm.nombre} onChange={(e) => setTipoForm({ ...tipoForm, nombre: e.target.value })} style={estilo} />
            </Campo>
            {tipoForm.anexos.map((anexo, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: movil ? '1fr' : '2fr 1fr 1fr auto', gap: 6 }}>
                <input data-cm-orden={10 + i} value={anexo.nombre} placeholder="Anexo" onChange={(e) => {
                  const anexos = [...tipoForm.anexos]
                  anexos[i] = { ...anexo, nombre: e.target.value }
                  setTipoForm({ ...tipoForm, anexos })
                }} style={estilo} />
                <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input type="checkbox" checked={!!anexo.obligatorio} onChange={(e) => {
                    const anexos = [...tipoForm.anexos]
                    anexos[i] = { ...anexo, obligatorio: e.target.checked }
                    setTipoForm({ ...tipoForm, anexos })
                  }} />
                  Obligatorio
                </label>
                <input data-cm-orden={40 + i} inputMode="numeric" placeholder="Vigencia días" value={anexo.vigencia_dias} onChange={(e) => {
                  const anexos = [...tipoForm.anexos]
                  anexos[i] = { ...anexo, vigencia_dias: e.target.value }
                  setTipoForm({ ...tipoForm, anexos })
                }} style={estilo} />
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8 }}>
              <IconBtn title="Agregar anexo" t={t} onClick={() => setTipoForm({ ...tipoForm, anexos: [...tipoForm.anexos, { nombre: '', obligatorio: true, vigencia_dias: '' }] })}><Plus size={16} /></IconBtn>
              <IconBtn title="Guardar tipo" t={t} disabled={ocupado} onClick={async () => {
                setOcupado(true)
                try {
                  await api.guardarTipo(contratoId, {
                    nombre: tipoForm.nombre,
                    anexos: tipoForm.anexos.filter((a) => a.nombre.trim()).map((a) => ({
                      nombre: a.nombre,
                      obligatorio: !!a.obligatorio,
                      vigencia_dias: a.vigencia_dias === '' ? null : Number(a.vigencia_dias),
                    })),
                  }, tipoForm.id)
                  setTipoForm({ id: null, nombre: '', anexos: [{ nombre: '', obligatorio: true, vigencia_dias: '' }] })
                  await cargar(consulta, filtros)
                } catch (e) {
                  setAviso(e.message)
                } finally {
                  setOcupado(false)
                }
              }}><Check size={16} /></IconBtn>
            </div>
          </form>
          <ul style={{ paddingLeft: 16 }}>
            {tipos.map((tipo) => (
              <li key={tipo.id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
                <span>{tipo.nombre}{tipo.activo === false ? ' (inactivo)' : ''}</span>
                <IconBtn title="Editar tipo" t={t} onClick={() => setTipoForm({
                  id: tipo.id,
                  nombre: tipo.nombre,
                  anexos: (tipo.anexos || []).map((a) => ({ nombre: a.nombre, obligatorio: a.obligatorio, vigencia_dias: a.vigencia_dias ?? '' })),
                })}><Settings size={14} /></IconBtn>
                {acceso.eliminar && <IconBtn title="Quitar tipo" t={t} onClick={async () => {
                  await api.borrarTipo(contratoId, tipo.id)
                  await cargar(consulta, filtros)
                }}><Trash2 size={14} /></IconBtn>}
              </li>
            ))}
          </ul>
        </Marco>
      )}
    </div>
  )
}
