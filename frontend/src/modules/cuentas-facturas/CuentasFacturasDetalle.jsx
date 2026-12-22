import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, FileSpreadsheet, FileText, Minus, Paperclip, Pencil, Plus, Send, X } from 'lucide-react'
import { formatCOP } from '../../utils/formatCOP'
import { manejarTeclaCajaMenor } from '../caja-menor/cajaMenorTeclado'
import TerceroCampo from '../caja-menor/TerceroCampo'
import CuentasFacturasLogo from './CuentasFacturasLogo'
import { COLOR_ESTADO, ETIQUETA, valorNeto } from './cuentasFacturasCalc'
import { optimizarArchivo } from './cuentasFacturasArchivo'

const NAVY = '#0F2942'

function IconBtn({ title, onClick, disabled, children, t }) {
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
        background: t.bgCard, color: disabled ? t.textMuted : t.text,
        cursor: disabled ? 'default' : 'pointer', padding: 0,
      }}
    >
      {children}
    </button>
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

function celda(t, extra = {}) {
  return {
    border: `1px solid ${t.border}`,
    padding: '4px 6px',
    verticalAlign: 'middle',
    fontSize: 'var(--cc-sm)',
    ...extra,
  }
}

function campo(t) {
  return {
    width: '100%',
    boxSizing: 'border-box',
    minHeight: 28,
    border: 0,
    background: 'transparent',
    color: t.text,
    fontSize: 'var(--cc-sm)',
    padding: 0,
  }
}

function claveBorrador(contratoId, id) {
  return `cf-detalle-${contratoId}-${id}`
}

function desdeDocumento(doc) {
  return {
    tipo_id: doc.tipo_id || '',
    fecha_documento: String(doc.fecha_documento || '').slice(0, 10),
    numero_documento: doc.numero_documento || '',
    tercero_documento: doc.documento_display || doc.documento_norm || '',
    tercero_razon_social: doc.razon_social || '',
    descripcion: doc.descripcion || '',
    observaciones: doc.observaciones || '',
    valor_bruto: doc.valor_bruto ?? '',
    iva: doc.iva ?? '',
    retenciones: doc.retenciones ?? '',
    impuesto_consumo: doc.impuesto_consumo ?? '',
    otros_deducibles: doc.otros_deducibles ?? '',
    fecha_limite_pago: String(doc.fecha_limite_pago || '').slice(0, 10),
    anexos: {},
    soportes: [],
  }
}

function Tabla({ t, encabezados, children }) {
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
      <thead>
        <tr>
          {encabezados.map((h) => (
            <th key={h} style={celda(t, { background: NAVY, color: '#fff', textAlign: 'left', fontWeight: 700 })}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  )
}

export default function CuentasFacturasDetalle({
  t, movil, api, contratoId, documento, tipos, editandoInicial = false,
  nota, setNota, ocupado, onCerrar, onDocumento, onValidar, onAprobar, onDevolver, onAviso,
}) {
  const [editando, setEditando] = useState(false)
  const [form, setForm] = useState(() => desdeDocumento(documento))
  const [ficha, setFicha] = useState([])
  const [preview, setPreview] = useState(null)
  const [zoom, setZoom] = useState(1)
  const [pagina, setPagina] = useState(1)
  const [guardando, setGuardando] = useState(false)
  const [subidas, setSubidas] = useState({ anexos: {}, soportes: [] })
  const subidasRef = useRef(subidas)
  useEffect(() => { subidasRef.current = subidas }, [subidas])

  const neto = valorNeto(form.valor_bruto, form.iva, form.retenciones, form.impuesto_consumo, form.otros_deducibles)
  const esPdf = String(preview?.mime || documento.archivo_mime || '').includes('pdf')
    || String(documento.archivo_nombre || '').toLowerCase().endsWith('.pdf')
  const esImagen = String(preview?.mime || '').startsWith('image/')
  const esXml = String(documento.archivo_nombre || '').toLowerCase().endsWith('.xml')
    || String(preview?.mime || '').includes('xml')

  const campos = useMemo(() => ([
    ['tipo_id', 'Tipo'],
    ['fecha_documento', 'Fecha'],
    ['numero_documento', 'Número'],
    ['tercero_documento', 'NIT o cédula'],
    ['tercero_razon_social', 'Razón Social'],
    ['descripcion', 'Descripción'],
    ['observaciones', 'Observaciones'],
    ['valor_bruto', 'Valor bruto'],
    ['iva', 'IVA'],
    ['retenciones', 'Retenciones'],
    ['impuesto_consumo', 'Impuesto al consumo'],
    ['otros_deducibles', 'Otros deducibles'],
    ['valor_neto', 'Valor neto'],
    ['fecha_limite_pago', 'Límite de pago'],
  ]), [])

  useEffect(() => {
    let vivo = true
    let url = ''
    api.archivoBlob(contratoId, documento.id).then((data) => {
      if (!vivo) {
        URL.revokeObjectURL(data.url)
        return
      }
      url = data.url
      setPreview(data)
    }).catch((e) => vivo && onAviso(e.message))
    return () => {
      vivo = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [api, contratoId, documento.id])

  useEffect(() => {
    const guardado = sessionStorage.getItem(claveBorrador(contratoId, documento.id))
    if (guardado) {
      try {
        const data = JSON.parse(guardado)
        if (data?.form) {
          setForm({ ...desdeDocumento(documento), ...data.form, anexos: {}, soportes: [] })
          setEditando(!!data.editando)
          return
        }
      } catch {
        /* el borrador ilegible se descarta */
      }
    }
    setForm(desdeDocumento(documento))
    setEditando(!!editandoInicial && !!documento.puede_editar)
  }, [contratoId, documento, editandoInicial])

  useEffect(() => {
    if (!editando) return
    sessionStorage.setItem(claveBorrador(contratoId, documento.id), JSON.stringify({ editando: true, form: { ...form, anexos: {}, soportes: [] } }))
  }, [editando, form, contratoId, documento.id])

  useEffect(() => {
    if (!editando || !form.tipo_id) return
    api.ficha(contratoId, form.tercero_documento, form.tipo_id).then((data) => {
      setFicha(data.anexos || [])
    }).catch(() => {
      const tipo = (tipos || []).find((item) => String(item.id) === String(form.tipo_id))
      setFicha((tipo?.anexos || []).map((anexo) => ({
        tipo_anexo_id: anexo.id, nombre: anexo.nombre, obligatorio: anexo.obligatorio, estado: 'pendiente',
      })))
    })
  }, [editando, form.tipo_id, form.tercero_documento, api, contratoId, tipos])

  function cambiar(parcial) {
    setForm((prev) => ({ ...prev, ...parcial }))
  }

  async function subirArchivo(file, clase) {
    const listo = await optimizarArchivo(file)
    return api.subirArchivo(contratoId, listo, clase)
  }

  function cargarAnexo(tipoAnexoId, file) {
    if (!file) return
    cambiar({ anexos: { ...form.anexos, [tipoAnexoId]: file } })
    setSubidas((prev) => ({ ...prev, anexos: { ...prev.anexos, [tipoAnexoId]: { estado: 'subiendo' } } }))
    subirArchivo(file, 'anexo').then((ref) => {
      setSubidas((prev) => ({ ...prev, anexos: { ...prev.anexos, [tipoAnexoId]: { estado: 'listo', ref } } }))
    }).catch((e) => {
      setSubidas((prev) => ({ ...prev, anexos: { ...prev.anexos, [tipoAnexoId]: { estado: 'error', error: e.message } } }))
    })
  }

  function cargarSoportes(files) {
    const nuevos = Array.from(files || [])
    if (!nuevos.length) return
    const base = (form.soportes || []).length
    cambiar({ soportes: [...(form.soportes || []), ...nuevos] })
    setSubidas((prev) => ({
      ...prev,
      soportes: [...(prev.soportes || []), ...nuevos.map(() => ({ estado: 'subiendo' }))],
    }))
    nuevos.forEach((file, i) => {
      const indice = base + i
      subirArchivo(file, 'soporte').then((ref) => {
        setSubidas((prev) => {
          const soportes = [...(prev.soportes || [])]
          soportes[indice] = { estado: 'listo', ref }
          return { ...prev, soportes }
        })
      }).catch((e) => {
        setSubidas((prev) => {
          const soportes = [...(prev.soportes || [])]
          soportes[indice] = { estado: 'error', error: e.message }
          return { ...prev, soportes }
        })
      })
    })
  }

  function reintentarSubidas() {
    Object.entries(form.anexos || {}).forEach(([id, file]) => {
      if (file && subidas.anexos?.[id]?.estado === 'error') cargarAnexo(id, file)
    })
    ;(form.soportes || []).forEach((file, i) => {
      if (subidas.soportes?.[i]?.estado !== 'error') return
      setSubidas((prev) => {
        const soportes = [...(prev.soportes || [])]
        soportes[i] = { estado: 'subiendo' }
        return { ...prev, soportes }
      })
      subirArchivo(file, 'soporte').then((ref) => {
        setSubidas((prev) => {
          const soportes = [...(prev.soportes || [])]
          soportes[i] = { estado: 'listo', ref }
          return { ...prev, soportes }
        })
      }).catch((e) => {
        setSubidas((prev) => {
          const soportes = [...(prev.soportes || [])]
          soportes[i] = { estado: 'error', error: e.message }
          return { ...prev, soportes }
        })
      })
    })
  }

  function cancelar() {
    sessionStorage.removeItem(claveBorrador(contratoId, documento.id))
    setForm(desdeDocumento(documento))
    setEditando(false)
  }

  async function guardar() {
    if (guardando) return
    const limite = Date.now() + 120000
    while (Date.now() < limite) {
      const actual = subidasRef.current
      const pendiente = Object.values(actual.anexos || {}).some((item) => item?.estado === 'subiendo')
        || (actual.soportes || []).some((item) => item?.estado === 'subiendo')
      if (!pendiente) break
      await new Promise((resolve) => setTimeout(resolve, 120))
    }
    const listas = subidasRef.current
    if (Object.values(listas.anexos || {}).some((item) => item?.estado === 'error') || (listas.soportes || []).some((item) => item?.estado === 'error')) {
      onAviso('Hay un archivo que no se pudo subir. Reintente.')
      return
    }
    setGuardando(true)
    try {
      const anexos = {}
      Object.entries(form.anexos || {}).forEach(([id, file]) => {
        if (file && listas.anexos?.[id]?.ref) anexos[id] = listas.anexos[id].ref
      })
      const soportes = (listas.soportes || []).map((item) => item?.ref).filter(Boolean)
      const body = {}
      ;['tipo_id', 'fecha_documento', 'numero_documento', 'tercero_documento', 'tercero_razon_social', 'descripcion', 'observaciones', 'valor_bruto', 'iva', 'retenciones', 'impuesto_consumo', 'otros_deducibles', 'fecha_limite_pago'].forEach((k) => {
        body[k] = form[k] ?? ''
      })
      body.anexos = anexos
      body.soportes = soportes
      const data = await api.radicarDatos(contratoId, body, documento.id)
      sessionStorage.removeItem(claveBorrador(contratoId, documento.id))
      setEditando(false)
      setSubidas({ anexos: {}, soportes: [] })
      onDocumento(data.documento)
    } catch (e) {
      onAviso(e.message)
    } finally {
      setGuardando(false)
    }
  }

  function valorVista(clave) {
    if (clave === 'tipo_id') return documento.tipo_nombre || '—'
    if (clave === 'valor_neto') return formatCOP(documento.valor_neto)
    if (clave === 'valor_bruto' || clave === 'iva' || clave === 'retenciones' || clave === 'impuesto_consumo' || clave === 'otros_deducibles') {
      return formatCOP(documento[clave] || 0)
    }
    if (clave === 'fecha_documento' || clave === 'fecha_limite_pago') return String(documento[clave] || '').slice(0, 10) || '—'
    if (clave === 'tercero_documento') return documento.documento_display || documento.documento_norm || '—'
    if (clave === 'tercero_razon_social') return documento.razon_social || '—'
    return documento[clave] || '—'
  }

  function editor(clave, orden) {
    if (clave === 'tipo_id') {
      return (
        <select data-cm-orden={orden} value={form.tipo_id} onChange={(e) => cambiar({ tipo_id: e.target.value, anexos: {} })} style={campo(t)}>
          {(tipos || []).filter((tipo) => tipo.activo !== false).map((tipo) => (
            <option key={tipo.id} value={tipo.id}>{tipo.nombre}</option>
          ))}
        </select>
      )
    }
    if (clave === 'tercero_documento' || clave === 'tercero_razon_social') {
      return (
        <TerceroCampo
          t={t}
          label={clave === 'tercero_documento' ? 'NIT o cédula' : 'Razón Social'}
          ocultarEtiqueta
          orden={orden}
          value={form[clave]}
          style={campo(t)}
          buscar={(q) => api.terceros(contratoId, q)}
          onChange={(valor) => cambiar({ [clave]: valor })}
          onElegir={(op) => cambiar({ tercero_documento: op.documento, tercero_razon_social: op.razon_social })}
        />
      )
    }
    if (clave === 'valor_neto') return formatCOP(neto)
    if (clave === 'observaciones') {
      return <textarea data-cm-orden={orden} value={form.observaciones} onChange={(e) => cambiar({ observaciones: e.target.value })} style={{ ...campo(t), minHeight: 48 }} />
    }
    const tipo = clave.startsWith('fecha') ? 'date' : 'text'
    return (
      <input
        data-cm-orden={orden}
        type={tipo}
        inputMode={clave.startsWith('valor') || ['iva', 'retenciones', 'impuesto_consumo', 'otros_deducibles'].includes(clave) ? 'decimal' : undefined}
        value={form[clave] ?? ''}
        onChange={(e) => cambiar({ [clave]: e.target.value })}
        style={campo(t)}
      />
    )
  }

  const anexosVista = editando
    ? (ficha.length ? ficha : (documento.anexos || []).map((anexo) => ({
      tipo_anexo_id: anexo.tipo_anexo_id,
      nombre: anexo.nombre,
      obligatorio: anexo.obligatorio,
      estado: 'cargado',
      id: anexo.id,
    })))
    : (documento.anexos || [])

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Radicado ${documento.consecutivo}`}
      style={{
        position: 'fixed', inset: 0, zIndex: 80, background: t.overlay || 'rgba(15,23,42,0.45)',
        display: 'flex', alignItems: 'stretch', justifyContent: 'center', padding: movil ? 0 : 12,
      }}
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        style={{
          width: '100%', height: '100%', overflow: 'auto', background: t.bgCard, color: t.text,
          borderRadius: movil ? 0 : 12, border: `1px solid ${t.border}`, padding: 12, boxSizing: 'border-box',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
          <CuentasFacturasLogo size={28} />
          <strong style={{ flex: 1 }}>Radicado No. {documento.consecutivo}</strong>
          <Etiqueta estado={documento.estado} />
          {documento.puede_editar && !editando && (
            <IconBtn title="Editar" t={t} onClick={() => setEditando(true)}><Pencil size={16} /></IconBtn>
          )}
          {editando && (
            <>
              <IconBtn title="Guardar" t={t} disabled={guardando || ocupado} onClick={guardar}><Check size={16} color="#059669" /></IconBtn>
              <IconBtn title="Cancelar" t={t} disabled={guardando} onClick={cancelar}><X size={16} /></IconBtn>
            </>
          )}
          {documento.estado === 'aprobado' && (
            <IconBtn title="Autorización de pago" t={t} onClick={() => api.autorizacion(contratoId, documento.id, documento.consecutivo).catch((e) => onAviso(e.message))}>
              <FileSpreadsheet size={16} color="#E5252A" />
            </IconBtn>
          )}
          {!editando && <IconBtn title="Cerrar" t={t} onClick={onCerrar}><X size={16} /></IconBtn>}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: movil ? '1fr' : 'minmax(0, 1.1fr) minmax(0, 0.9fr)', gap: 10 }}>
          <div style={{ border: `1px solid ${t.border}`, borderRadius: 8, overflow: 'auto', background: t.bg, minHeight: 280 }}>
            <div style={{ display: 'flex', gap: 4, padding: 6 }}>
              <IconBtn title="Alejar" t={t} onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}><Minus size={14} /></IconBtn>
              <IconBtn title="Acercar" t={t} onClick={() => setZoom((z) => Math.min(3, z + 0.25))}><Plus size={14} /></IconBtn>
              {esPdf && <IconBtn title="Página anterior" t={t} disabled={pagina <= 1} onClick={() => setPagina((p) => Math.max(1, p - 1))}><ChevronLeft size={14} /></IconBtn>}
              {esPdf && <IconBtn title="Página siguiente" t={t} onClick={() => setPagina((p) => p + 1)}><ChevronRight size={14} /></IconBtn>}
            </div>
            <div style={{ transform: `scale(${zoom})`, transformOrigin: 'top left', width: `${100 / zoom}%` }}>
              {esXml ? <div style={{ padding: 16 }}><FileText size={48} color="#0E7490" /></div>
                : esImagen && preview?.url ? <img src={preview.url} alt="" style={{ width: '100%' }} />
                  : preview?.url ? <iframe title="Documento" src={`${preview.url}${esPdf ? `#page=${pagina}` : ''}`} style={{ width: '100%', height: '70vh', border: 0 }} />
                    : null}
            </div>
          </div>

          <div data-cf-tabla="" onKeyDown={manejarTeclaCajaMenor}>
            <Tabla t={t} encabezados={['Campo', 'Valor']}>
              {campos.map(([clave, label], i) => (
                <tr key={clave}>
                  <td style={celda(t, { width: '42%', background: t.bg, fontWeight: 700 })}>{label}</td>
                  <td style={celda(t)}>{editando ? editor(clave, i + 1) : valorVista(clave)}</td>
                </tr>
              ))}
            </Tabla>
          </div>
        </div>

        <Tabla t={t} encabezados={['Anexo', 'Obligatorio', 'Estado', 'Vista previa']}>
          {anexosVista.map((anexo) => {
            const cargado = anexo.estado === 'cargado' || Boolean(form.anexos?.[anexo.tipo_anexo_id]) || Boolean(anexo.id)
            return (
              <tr key={anexo.id || anexo.tipo_anexo_id || anexo.nombre}>
                <td style={celda(t)}>{anexo.nombre}</td>
                <td style={celda(t)}>{anexo.obligatorio ? 'Sí' : 'No'}</td>
                <td style={celda(t, { color: cargado ? '#059669' : '#D97706' })}>{cargado ? 'Cargado' : (anexo.estado === 'vencido' ? 'Vencido' : 'Pendiente')}</td>
                <td style={celda(t)}>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {anexo.id && (
                      <IconBtn title={`Ver ${anexo.nombre}`} t={t} onClick={() => api.abrir(contratoId, documento.id, anexo.id).catch((e) => onAviso(e.message))}><Paperclip size={14} /></IconBtn>
                    )}
                    {editando && (
                      <>
                        <IconBtn title={`Cambiar ${anexo.nombre}`} t={t} onClick={() => document.getElementById(`cf-det-anexo-${anexo.tipo_anexo_id}`).click()}><Plus size={14} /></IconBtn>
                        <input id={`cf-det-anexo-${anexo.tipo_anexo_id}`} hidden type="file" accept="application/pdf,image/png,image/jpeg" onChange={(e) => cargarAnexo(anexo.tipo_anexo_id, e.target.files?.[0] || null)} />
                        {subidas.anexos?.[anexo.tipo_anexo_id]?.estado === 'subiendo' && <span title="Subiendo el archivo">Subiendo</span>}
                        {subidas.anexos?.[anexo.tipo_anexo_id]?.estado === 'listo' && <span title="Archivo listo">Listo</span>}
                        {subidas.anexos?.[anexo.tipo_anexo_id]?.estado === 'error' && <button type="button" title="Reintentar la subida" onClick={reintentarSubidas}>Reintentar</button>}
                      </>
                    )}
                  </div>
                </td>
              </tr>
            )
          })}
        </Tabla>

        <Tabla t={t} encabezados={['Soporte', 'Fecha', 'Usuario', 'Vista previa']}>
          {(documento.soportes || []).map((soporte) => (
            <tr key={soporte.id}>
              <td style={celda(t)}>{soporte.nombre}</td>
              <td style={celda(t)}>{String(soporte.cargado_en || '').slice(0, 16)}</td>
              <td style={celda(t)}>{soporte.cargado_nombre || '—'}</td>
              <td style={celda(t)}>
                <IconBtn title={`Ver ${soporte.nombre}`} t={t} onClick={() => api.abrir(contratoId, documento.id, null, soporte.id).catch((e) => onAviso(e.message))}><Paperclip size={14} /></IconBtn>
              </td>
            </tr>
          ))}
          {editando && (form.soportes || []).map((file, i) => (
            <tr key={`${file.name}-${i}`}>
              <td style={celda(t)}>{file.name}</td>
              <td style={celda(t)}>—</td>
              <td style={celda(t)}>—</td>
              <td style={celda(t)}>
                <IconBtn title="Quitar soporte" t={t} onClick={() => cambiar({ soportes: form.soportes.filter((_, j) => j !== i) })}><X size={14} /></IconBtn>
              </td>
            </tr>
          ))}
        </Tabla>
        {editando && (
          <div style={{ marginTop: 6 }}>
            <IconBtn title="Adjuntar soporte" t={t} onClick={() => document.getElementById('cf-det-soporte').click()}><Paperclip size={16} /></IconBtn>
            <input id="cf-det-soporte" hidden type="file" accept="application/pdf,image/png,image/jpeg" multiple onChange={(e) => { cargarSoportes(e.target.files); e.target.value = '' }} />
            {(subidas.soportes || []).some((item) => item?.estado === 'error') && <button type="button" title="Reintentar la subida" onClick={reintentarSubidas}>Reintentar</button>}
          </div>
        )}

        <Tabla t={t} encabezados={['Acción', 'Usuario', 'Fecha y hora', 'Observación']}>
          {(documento.historial || []).map((h) => (
            <tr key={h.id || `${h.accion}-${h.created_at}`}>
              <td style={celda(t)}>{h.accion}</td>
              <td style={celda(t)}>{h.usuario_nombre}</td>
              <td style={celda(t)}>{String(h.created_at || '').slice(0, 16)}</td>
              <td style={celda(t)}>{h.observacion || '—'}</td>
            </tr>
          ))}
        </Tabla>

        {!editando && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}>
            {documento.puede_validar && <IconBtn title="Validar y enviar" t={t} onClick={onValidar}><Send size={16} /></IconBtn>}
            {documento.puede_aprobar && <IconBtn title="Aprobar" t={t} disabled={ocupado} onClick={onAprobar}><Check size={16} color="#059669" /></IconBtn>}
            {documento.puede_devolver && (
              <>
                <input data-cm-orden="1" value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Observación" title="Observación" style={{ minHeight: 36, borderRadius: 8, border: `1px solid ${t.border}`, background: t.inputBg || t.bg, color: t.text, padding: '6px 8px', maxWidth: 280 }} />
                <IconBtn title="Devolver" t={t} disabled={ocupado} onClick={onDevolver}><X size={16} color="#E5252A" /></IconBtn>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
