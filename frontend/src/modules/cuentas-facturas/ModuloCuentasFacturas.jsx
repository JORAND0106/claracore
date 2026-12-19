import { useEffect, useMemo, useState } from 'react'
import {
  Check, FileSpreadsheet, FileText, Paperclip, Plus, Search, Send, Settings, Trash2, X,
} from 'lucide-react'
import { formatCOP } from '../../utils/formatCOP'
import { useClaraViewport } from '../../useClaraViewport'
import { manejarTeclaCajaMenor } from '../caja-menor/cajaMenorTeclado'
import TerceroCampo from '../caja-menor/TerceroCampo'
import CuentasFacturasCarga from './CuentasFacturasCarga'
import CuentasFacturasLogo from './CuentasFacturasLogo'
import { createCuentasFacturasApi } from './cuentasFacturasApi'
import { COLOR_ESTADO, ETIQUETA, hoyColombia, lineaDesdeArchivo, valorNeto } from './cuentasFacturasCalc'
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
  const items = event.clipboardData?.items || []
  for (const item of items) {
    if (String(item.type || '').startsWith('image/') || item.type === 'application/pdf') {
      const file = item.getAsFile()
      if (file) return file
    }
  }
  return null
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
  const [borrador, setBorrador] = useState(() => vacio())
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

  function abrirCarga(files) {
    const tipoId = tipos.find((tipo) => tipo.activo !== false)?.id || ''
    setLineas(files.map((file) => lineaDesdeArchivo(file, tipoId)))
    setPanel('carga')
  }

  async function alElegirArchivos(lista) {
    const files = Array.from(lista || []).filter(Boolean)
    if (files.length > 1) {
      abrirCarga(files)
      return
    }
    await alElegirArchivo(files[0] || null)
  }

  async function alElegirArchivo(file) {
    const next = { ...borrador, archivo: file }
    setBorrador(next)
    if (!file) return
    try {
      const lectura = await api.leer(contratoId, file)
      const s = lectura.sugerencias || {}
      const leido = {
        ...borrador,
        archivo: file,
        numero_documento: s.numero_documento || borrador.numero_documento,
        fecha_documento: s.fecha_documento || borrador.fecha_documento,
        tercero_documento: s.tercero_documento || borrador.tercero_documento,
        tercero_razon_social: s.tercero_razon_social || borrador.tercero_razon_social,
        descripcion: s.descripcion || borrador.descripcion,
        valor_bruto: s.valor_bruto ?? borrador.valor_bruto,
        iva: s.iva ?? borrador.iva,
        retenciones: s.retenciones ?? borrador.retenciones,
        impuesto_consumo: s.impuesto_consumo ?? borrador.impuesto_consumo,
        otros_deducibles: s.otros_deducibles ?? borrador.otros_deducibles,
        fecha_limite_pago: s.fecha_limite_pago || borrador.fecha_limite_pago,
      }
      setBorrador(await refrescarFicha(leido))
      setAviso(lectura.mensaje || '')
    } catch (e) {
      setAviso(e.message)
    }
  }

  async function guardarRadicado() {
    setOcupado(true)
    setAviso('')
    try {
      const fd = new FormData()
      Object.entries(borrador).forEach(([k, v]) => {
        if (['id', 'archivo', 'anexos', 'ficha'].includes(k)) return
        fd.append(k, v ?? '')
      })
      if (borrador.archivo) fd.append('archivo', borrador.archivo)
      Object.entries(borrador.anexos || {}).forEach(([id, file]) => {
        if (file) fd.append(`anexo_${id}`, file)
      })
      ;(borrador.soportes || []).forEach((file) => fd.append('soporte', file))
      const det = await api.radicar(contratoId, fd, borrador.id)
      setAviso(det.alerta_duplicado?.mensaje || '')
      setPanel(null)
      setBorrador(vacio())
      await cargar(consulta, filtros)
    } catch (e) {
      setAviso(e.message)
    } finally {
      setOcupado(false)
    }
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
  const neto = valorNeto(borrador.valor_bruto, borrador.iva, borrador.retenciones, borrador.impuesto_consumo, borrador.otros_deducibles)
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
    <div style={{ minHeight: '70vh', display: 'flex', flexDirection: 'column', gap: 12, color: t.text, fontSize: 'var(--cc-sm)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <CuentasFacturasLogo size={28} />
        <strong style={{ fontSize: 'var(--cc-lg)', flex: 1 }}>Cuentas y Facturas</strong>
        {acceso.crear && <IconBtn title="Radicar" t={t} tono={t.primary} onClick={async () => {
          const base = vacio(tipos.find((tipo) => tipo.activo !== false)?.id || '')
          setBorrador(await refrescarFicha({ ...base, ficha: fichaLocal(base.tipo_id) }))
          abrir('radicar')
        }}><Plus size={16} color="#fff" /></IconBtn>}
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

      <form onKeyDown={manejarTeclaCajaMenor} style={{ display: 'grid', gridTemplateColumns: movil ? '1fr 1fr' : 'repeat(8, 1fr)', gap: 6 }}>
        {[
          ['estado', 'Estado'], ['tipo_id', 'Tipo'], ['tercero', 'Tercero'], ['nit', 'NIT'],
          ['numero', 'Número'], ['radicado', 'Radicado'], ['desde', 'Desde'], ['hasta', 'Hasta'],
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
                type={clave === 'desde' || clave === 'hasta' ? 'date' : 'text'}
                value={filtros[clave]}
                onChange={(e) => setFiltros({ ...filtros, [clave]: e.target.value })}
                style={estilo}
              />
            )}
          </Campo>
        ))}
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
                {['No.', 'Estado', 'Tipo', 'Tercero', 'Número', 'Neto', 'Límite'].map((h) => (
                  <th key={h} style={{ textAlign: 'left', padding: '6px 4px', borderBottom: `1px solid ${t.border}`, fontSize: 'var(--cc-sm)' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filas.map((fila) => (
                <tr key={fila.id} onClick={() => abrirDetalle(fila.id)} style={{ cursor: 'pointer' }}>
                  <td style={{ padding: '6px 4px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fila.consecutivo}</td>
                  <td style={{ padding: '6px 4px' }}><Etiqueta estado={fila.estado} /></td>
                  <td style={{ padding: '6px 4px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fila.tipo_nombre}</td>
                  <td style={{ padding: '6px 4px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={fila.razon_social}>{fila.razon_social}</td>
                  <td style={{ padding: '6px 4px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fila.numero_documento}</td>
                  <td style={{ padding: '6px 4px' }}>{formatCOP(fila.valor_neto)}</td>
                  <td style={{ padding: '6px 4px', color: fila.alerta_pago ? COLOR_ESTADO.devuelto : t.text }}>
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
          lineas={lineas}
          setLineas={setLineas}
          onCerrar={() => setPanel(null)}
          onListo={async (parcial) => {
            await cargar(consulta, filtros)
            if (!parcial) setPanel(null)
          }}
        />
      )}

      {panel === 'radicar' && (
        <Marco t={t} movil={movil} titulo={borrador.id ? 'Corregir radicado' : 'Radicar'} onClose={() => setPanel(null)}>
          <form onKeyDown={manejarTeclaCajaMenor} onPaste={(e) => {
            const file = archivoDePortapapeles(e)
            if (file) { e.preventDefault(); alElegirArchivo(file) }
          }} style={{ display: 'grid', gridTemplateColumns: movil ? '1fr' : '1fr 1fr', gap: 8 }}>
            <Campo label="Tipo">
              <select data-cm-orden="1" value={borrador.tipo_id} style={estilo} onChange={async (e) => {
                const next = await refrescarFicha({ ...borrador, tipo_id: e.target.value, ficha: fichaLocal(e.target.value) })
                setBorrador(next)
              }}>
                <option value="">Elija</option>
                {tipos.filter((tipo) => tipo.activo !== false).map((tipo) => <option key={tipo.id} value={tipo.id}>{tipo.nombre}</option>)}
              </select>
            </Campo>
            <Campo label="Archivo principal">
              <div style={{ display: 'flex', gap: 6 }}>
                <IconBtn title="Adjuntar PDF, imagen o XML" t={t} onClick={() => document.getElementById('cf-archivo').click()}><Paperclip size={16} /></IconBtn>
                <IconBtn title="Tomar foto" t={t} onClick={() => document.getElementById('cf-foto').click()}><FileText size={16} /></IconBtn>
                <span style={{ alignSelf: 'center', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{borrador.archivo?.name || 'PDF, imagen o XML. También Ctrl+V.'}</span>
              </div>
              <input id="cf-archivo" hidden type="file" multiple accept="application/pdf,image/*,.xml,text/xml" onChange={(e) => alElegirArchivos(e.target.files)} />
              <input id="cf-foto" hidden type="file" accept="image/*" capture="environment" onChange={(e) => alElegirArchivo(e.target.files?.[0] || null)} />
            </Campo>
            <Campo label="Fecha del documento"><input data-cm-orden="2" type="date" value={borrador.fecha_documento} onChange={(e) => setBorrador({ ...borrador, fecha_documento: e.target.value })} style={estilo} /></Campo>
            <Campo label="Número"><input data-cm-orden="3" value={borrador.numero_documento} onChange={(e) => setBorrador({ ...borrador, numero_documento: e.target.value })} style={estilo} /></Campo>
            <TerceroCampo
              t={t}
              label="NIT o cédula"
              orden="4"
              value={borrador.tercero_documento}
              style={estilo}
              buscar={(q) => api.terceros(contratoId, q)}
              onChange={(valor) => setBorrador({ ...borrador, tercero_documento: valor })}
              onElegir={async (op) => setBorrador(await refrescarFicha({ ...borrador, tercero_documento: op.documento, tercero_razon_social: op.razon_social }))}
              onBlur={async () => setBorrador(await refrescarFicha(borrador))}
            />
            <TerceroCampo
              t={t}
              label="Razón social"
              orden="5"
              value={borrador.tercero_razon_social}
              style={estilo}
              buscar={(q) => api.terceros(contratoId, q)}
              onChange={(valor) => setBorrador({ ...borrador, tercero_razon_social: valor })}
              onElegir={async (op) => setBorrador(await refrescarFicha({ ...borrador, tercero_documento: op.documento, tercero_razon_social: op.razon_social }))}
            />
            <Campo label="Descripción"><textarea data-cm-orden="6" value={borrador.descripcion} onChange={(e) => setBorrador({ ...borrador, descripcion: e.target.value })} style={{ ...estilo, minHeight: 64 }} /></Campo>
            <Campo label="Observaciones"><textarea data-cm-orden="7" value={borrador.observaciones} onChange={(e) => setBorrador({ ...borrador, observaciones: e.target.value })} style={{ ...estilo, minHeight: 64 }} /></Campo>
            {['valor_bruto', 'iva', 'retenciones', 'impuesto_consumo', 'otros_deducibles'].map((clave, i) => (
              <Campo key={clave} label={clave.replaceAll('_', ' ')}>
                <input data-cm-orden={8 + i} inputMode="decimal" value={borrador[clave]} onChange={(e) => setBorrador({ ...borrador, [clave]: e.target.value })} style={estilo} />
              </Campo>
            ))}
            <Campo label="Valor neto"><input readOnly value={formatCOP(neto)} style={estilo} /></Campo>
            <Campo label="Límite de pago"><input data-cm-orden="13" type="date" value={borrador.fecha_limite_pago} onChange={(e) => setBorrador({ ...borrador, fecha_limite_pago: e.target.value })} style={estilo} /></Campo>
            <div style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {(borrador.ficha || []).map((anexo) => (
                <div key={anexo.tipo_anexo_id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span style={{ width: 8, height: 8, borderRadius: 99, background: anexo.estado === 'cargado' ? '#059669' : anexo.estado === 'vencido' ? '#E5252A' : '#D97706' }} />
                  <span>{anexo.nombre}{anexo.obligatorio ? '' : ' (opcional)'}</span>
                  <span style={{ color: t.textMuted }}>{anexo.estado === 'cargado' ? 'Cargado' : anexo.estado === 'vencido' ? 'Vencido' : 'Pendiente'}</span>
                  <IconBtn title={`Cargar ${anexo.nombre}`} t={t} onClick={() => document.getElementById(`cf-anexo-${anexo.tipo_anexo_id}`).click()}><Paperclip size={16} /></IconBtn>
                  <input id={`cf-anexo-${anexo.tipo_anexo_id}`} hidden type="file" accept="application/pdf,image/*" onChange={(e) => setBorrador({ ...borrador, anexos: { ...borrador.anexos, [anexo.tipo_anexo_id]: e.target.files?.[0] || null } })} />
                  {borrador.anexos[anexo.tipo_anexo_id] && <span>{borrador.anexos[anexo.tipo_anexo_id].name}</span>}
                </div>
              ))}
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <IconBtn title="Adjuntar soporte PNG, JPG o PDF" t={t} onClick={() => document.getElementById('cf-soporte').click()}><Paperclip size={16} /></IconBtn>
                <IconBtn title="Foto del soporte" t={t} onClick={() => document.getElementById('cf-soporte-foto').click()}><FileText size={16} /></IconBtn>
                <input id="cf-soporte" hidden type="file" accept="application/pdf,image/png,image/jpeg" multiple onChange={(e) => setBorrador({ ...borrador, soportes: [...(borrador.soportes || []), ...Array.from(e.target.files || [])] })} />
                <input id="cf-soporte-foto" hidden type="file" accept="image/png,image/jpeg" capture="environment" onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) setBorrador({ ...borrador, soportes: [...(borrador.soportes || []), file] })
                }} />
                {(borrador.soportes || []).map((file) => <span key={`${file.name}-${file.size}`}>{file.name}</span>)}
              </div>
            </div>
            <div>
              <IconBtn title="Guardar radicado" t={t} tono="#059669" disabled={ocupado} onClick={guardarRadicado}><Check size={16} color="#fff" /></IconBtn>
            </div>
          </form>
        </Marco>
      )}

      {panel === 'detalle' && detalle && (
        <Marco t={t} movil={movil} titulo={`Radicado ${detalle.consecutivo}`} onClose={() => setPanel(null)}>
          <div onPaste={async (e) => {
            if (detalle.estado === 'aprobado') return
            const file = archivoDePortapapeles(e)
            if (!file) return
            e.preventDefault()
            try {
              const data = await api.soporte(contratoId, detalle.id, file)
              setDetalle(data.documento)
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
                setBorrador(base)
                setPanel('radicar')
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
