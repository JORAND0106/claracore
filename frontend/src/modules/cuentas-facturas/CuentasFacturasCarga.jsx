import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronUp, FileText, Paperclip, Trash2, X } from 'lucide-react'
import { formatCOP } from '../../utils/formatCOP'
import TerceroCampo from '../caja-menor/TerceroCampo'
import { anexosCuenta, faltantesLinea, hoyColombia, lineaDesdeArchivo, valorNeto } from './cuentasFacturasCalc'

const NAVY = '#0F2942'
const TEAL = '#0E7490'

function celda(t, extra = {}) {
  return {
    border: `1px solid ${t.border}`,
    padding: 4,
    verticalAlign: 'top',
    minWidth: 0,
    background: extra.fondo,
    ...extra,
  }
}

function campo(t, alerta) {
  return {
    width: '100%',
    boxSizing: 'border-box',
    minWidth: 0,
    minHeight: 28,
    borderRadius: 4,
    border: `1px solid ${alerta ? '#E5252A' : t.border}`,
    background: t.inputBg || t.bg,
    color: t.text,
    fontSize: 'var(--cc-sm)',
    padding: '2px 4px',
  }
}

function IconBtn({ title, onClick, disabled, children, t }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      style={{
        width: 32, height: 32, minWidth: 32, display: 'inline-flex', alignItems: 'center',
        justifyContent: 'center', borderRadius: 8, border: `1px solid ${t.border}`,
        background: t.bgCard, color: disabled ? t.textMuted : t.text,
        cursor: disabled ? 'default' : 'pointer', padding: 0,
      }}
    >
      {children}
    </button>
  )
}

function archivosDeLista(lista) {
  return Array.from(lista || []).filter((file) => {
    const nombre = String(file.name || '').toLowerCase()
    const tipo = String(file.type || '')
    return tipo === 'application/pdf' || tipo.startsWith('image/') || tipo.includes('xml') || nombre.endsWith('.xml') || nombre.endsWith('.pdf')
  })
}

function archivoDePortapapeles(event) {
  const items = event.clipboardData?.items || []
  const files = []
  for (const item of items) {
    if (String(item.type || '').startsWith('image/') || item.type === 'application/pdf') {
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  }
  return files
}

function moverCelda(evento) {
  const el = evento.target
  if (!el?.hasAttribute?.('data-cm-orden')) return
  const teclas = ['Enter', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
  if (!teclas.includes(evento.key)) return
  if (evento.key === 'Tab') return
  if (el.tagName === 'TEXTAREA' && evento.key === 'Enter') return
  if (el.tagName !== 'SELECT' && evento.key.startsWith('Arrow') && el.tagName !== 'INPUT') return
  if (el.tagName === 'INPUT' && evento.key.startsWith('Arrow') && el.type !== 'date') {
    const start = el.selectionStart
    const end = el.selectionEnd
    const len = String(el.value || '').length
    if (evento.key === 'ArrowLeft' && start > 0) return
    if (evento.key === 'ArrowRight' && end < len) return
    if (evento.key === 'ArrowUp' || evento.key === 'ArrowDown') {
      /* en una celda de una línea las flechas verticales cambian de celda */
    } else if (start !== end) return
  }
  const root = el.closest('[data-cf-tabla]')
  const campos = [...(root?.querySelectorAll('[data-cm-orden]') || [])]
  const i = campos.indexOf(el)
  if (i < 0) return
  const atras = evento.key === 'ArrowUp' || evento.key === 'ArrowLeft' || (evento.shiftKey && evento.key === 'Enter')
  const siguiente = campos[i + (atras ? -1 : 1)]
  if (!siguiente) return
  evento.preventDefault()
  siguiente.focus()
  if (typeof siguiente.select === 'function' && siguiente.tagName === 'INPUT') siguiente.select()
}

export default function CuentasFacturasCarga({
  t, movil, api, contratoId, tipos, lineas, setLineas, onCerrar, onListo,
}) {
  const [ampliada, setAmpliada] = useState(null)
  const [ocupado, setOcupado] = useState(false)
  const [arrastre, setArrastre] = useState(false)
  const [abiertas, setAbiertas] = useState({})
  const [impuestos, setImpuestos] = useState({})
  const leidas = useRef(new Set())
  const tipoInicial = tipos.find((tipo) => tipo.activo !== false)?.id || ''

  useEffect(() => {
    if (!lineas.length) document.getElementById('cf-radicar-archivos')?.click()
    // Solo al abrir el popup vacío.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const totalNeto = lineas.reduce((suma, linea) => suma + valorNeto(linea.valor_bruto, linea.iva, linea.retenciones, linea.impuesto_consumo, linea.otros_deducibles), 0)

  function actualizar(clave, cambio) {
    setLineas((prev) => prev.map((linea) => (linea.clave === clave ? { ...linea, ...cambio } : linea)))
  }

  function agregarArchivos(lista) {
    const files = archivosDeLista(lista)
    if (!files.length) return
    setLineas((prev) => [...prev, ...files.map((file) => lineaDesdeArchivo(file, tipoInicial))])
  }

  async function completarTercero(clave, documento, razonLeida) {
    const linea = lineas.find((item) => item.clave === clave)
    try {
      const data = await api.ficha(contratoId, documento, linea?.tipo_id || tipoInicial)
      setLineas((prev) => prev.map((item) => {
        if (item.clave !== clave) return item
        return {
          ...item,
          tercero_razon_social: data.tercero?.razon_social || razonLeida || item.tercero_razon_social,
          ficha: data.anexos?.length ? data.anexos : item.ficha,
        }
      }))
    } catch {
      /* la fila se completa a mano */
    }
  }

  async function marcarDuplicado(clave, nit, numero) {
    if (!nit || !numero) return
    try {
      const data = await api.listar(contratoId, { consulta: 1, nit, numero })
      const hay = (data.radicados || []).some((fila) => String(fila.numero_documento) === String(numero))
      actualizar(clave, { duplicado: hay })
    } catch {
      /* la alerta no bloquea */
    }
  }

  useEffect(() => {
    let vivo = true
    async function leerPendientes() {
      for (const linea of lineas) {
        if (!linea.leyendo || !vivo || leidas.current.has(linea.clave)) continue
        leidas.current.add(linea.clave)
        try {
          try {
            const base = await api.ficha(contratoId, '', linea.tipo_id)
            if (vivo) actualizar(linea.clave, { ficha: base.anexos || [] })
          } catch {
            /* el checklist se completa al elegir el tipo */
          }
          const lectura = await api.leer(contratoId, linea.archivo)
          const s = lectura.sugerencias || {}
          if (!vivo) return
          const documento = s.tercero_documento || ''
          actualizar(linea.clave, {
            leyendo: false,
            numero_documento: s.numero_documento || '',
            fecha_documento: s.fecha_documento || hoyColombia(),
            tercero_documento: documento,
            tercero_razon_social: s.tercero_razon_social || '',
            descripcion: s.descripcion || '',
            valor_bruto: s.valor_bruto ?? '',
            iva: s.iva ?? '',
            retenciones: s.retenciones ?? '',
            impuesto_consumo: s.impuesto_consumo ?? '',
            otros_deducibles: s.otros_deducibles ?? '',
            fecha_limite_pago: s.fecha_limite_pago || '',
            error: lectura.mensaje || '',
          })
          if (documento) await completarTercero(linea.clave, documento, s.tercero_razon_social || '')
          if (documento && s.numero_documento) await marcarDuplicado(linea.clave, documento, s.numero_documento)
        } catch (e) {
          if (vivo) actualizar(linea.clave, { leyendo: false, error: e.message })
        }
      }
    }
    leerPendientes()
    return () => { vivo = false }
  }, [lineas, api, contratoId, tipoInicial])

  async function cambiarTipo(linea, tipoId) {
    actualizar(linea.clave, { tipo_id: tipoId, anexos: {} })
    try {
      const data = await api.ficha(contratoId, linea.tercero_documento, tipoId)
      actualizar(linea.clave, { tipo_id: tipoId, ficha: data.anexos || [] })
    } catch {
      const tipo = tipos.find((item) => String(item.id) === String(tipoId))
      actualizar(linea.clave, {
        ficha: (tipo?.anexos || []).map((anexo) => ({
          tipo_anexo_id: anexo.id, nombre: anexo.nombre, obligatorio: anexo.obligatorio, estado: 'pendiente',
        })),
      })
    }
  }

  async function guardar() {
    setOcupado(true)
    const quedan = []
    for (const linea of lineas) {
      const faltan = faltantesLinea(linea)
      if (faltan.length || linea.leyendo) {
        quedan.push({ ...linea, error: faltan.length ? `Falta ${faltan.join(', ')}` : linea.error })
        continue
      }
      try {
        const fd = new FormData()
        ;['tipo_id', 'fecha_documento', 'numero_documento', 'tercero_documento', 'tercero_razon_social', 'descripcion', 'observaciones', 'valor_bruto', 'iva', 'retenciones', 'impuesto_consumo', 'otros_deducibles', 'fecha_limite_pago'].forEach((k) => {
          fd.append(k, linea[k] ?? '')
        })
        if (linea.archivo) fd.append('archivo', linea.archivo)
        Object.entries(linea.anexos || {}).forEach(([id, file]) => { if (file) fd.append(`anexo_${id}`, file) })
        ;(linea.soportes || []).forEach((file) => fd.append('soporte', file))
        await api.radicar(contratoId, fd, linea.id)
        if (linea.preview) URL.revokeObjectURL(linea.preview)
      } catch (e) {
        quedan.push({ ...linea, error: e.message })
      }
    }
    setLineas(quedan)
    setOcupado(false)
    if (!quedan.length) onListo()
    else onListo(true)
  }

  function quitar(linea) {
    if (linea.preview) URL.revokeObjectURL(linea.preview)
    setLineas((prev) => prev.filter((item) => item.clave !== linea.clave))
  }

  const encabezados = ['Documento', 'Tipo', 'Fecha y número', 'Razón social y NIT', 'Descripción', 'Valor bruto', 'Impuestos', 'Valor neto', 'Límite de pago', 'Anexos', '']

  function filaEditor(linea, indice) {
    const faltan = faltantesLinea(linea)
    const falta = (nombre) => faltan.includes(nombre)
    const base = indice * 30
    const neto = valorNeto(linea.valor_bruto, linea.iva, linea.retenciones, linea.impuesto_consumo, linea.otros_deducibles)
    const impuestosValor = Number(linea.iva || 0) + Number(linea.retenciones || 0) + Number(linea.impuesto_consumo || 0) + Number(linea.otros_deducibles || 0)
    const cuenta = anexosCuenta(linea)
    const fondo = linea.duplicado || faltan.length ? 'rgba(217,119,6,0.08)' : (indice % 2 ? (t.bg || 'transparent') : t.bgCard)
    const estilo = (alerta) => campo(t, alerta)
    return { faltan, falta, base, neto, impuestosValor, cuenta, fondo, estilo }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Radicar"
      onDragEnter={(e) => { e.preventDefault(); setArrastre(true) }}
      onDragOver={(e) => { e.preventDefault(); setArrastre(true) }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setArrastre(false) }}
      onDrop={(e) => {
        e.preventDefault()
        setArrastre(false)
        agregarArchivos(e.dataTransfer?.files)
      }}
      onPaste={(e) => {
        const files = archivoDePortapapeles(e)
        if (!files.length) return
        e.preventDefault()
        agregarArchivos(files)
      }}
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
          position: 'relative',
        }}
      >
        {arrastre && (
          <div style={{
            position: 'absolute', inset: 8, zIndex: 3, border: `2px dashed ${TEAL}`, borderRadius: 12,
            background: 'rgba(14,116,144,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center',
            color: TEAL, fontWeight: 700, pointerEvents: 'none',
          }}>
            Suelte los archivos
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <strong style={{ flex: 1 }}>Radicar</strong>
          <IconBtn title="Elegir archivos" t={t} onClick={() => document.getElementById('cf-radicar-archivos').click()}><Paperclip size={16} /></IconBtn>
          <IconBtn title="Guardar filas completas" t={t} disabled={ocupado || !lineas.length} onClick={guardar}><Check size={16} color="#059669" /></IconBtn>
          <IconBtn title="Cerrar" t={t} onClick={onCerrar}><X size={16} /></IconBtn>
        </div>
        <input id="cf-radicar-archivos" hidden type="file" multiple accept="application/pdf,image/png,image/jpeg,.xml,text/xml,application/xml" onChange={(e) => { agregarArchivos(e.target.files); e.target.value = '' }} />

        {!lineas.length && (
          <button
            type="button"
            title="Soltar o elegir archivos"
            onClick={() => document.getElementById('cf-radicar-archivos').click()}
            style={{
              width: '100%', minHeight: 120, border: `1px dashed ${TEAL}`, borderRadius: 12,
              background: t.bg, color: t.textMuted, cursor: 'pointer', fontSize: 'var(--cc-sm)',
            }}
          >
            PDF, imagen o XML
          </button>
        )}

        <div data-cf-tabla="" onKeyDown={moverCelda} style={{ overflowX: 'hidden', width: '100%' }}>
          {movil ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {lineas.map((linea, indice) => {
                const vista = filaEditor(linea, indice)
                return (
                  <article key={linea.clave} style={{ border: `1px solid ${vista.faltan.length || linea.duplicado ? '#D97706' : t.border}`, borderRadius: 10, padding: 8, background: vista.fondo }}>
                    <FilaCampos
                      t={t} linea={linea} vista={vista} tipos={tipos} api={api} contratoId={contratoId}
                      actualizar={actualizar} cambiarTipo={cambiarTipo} completarTercero={completarTercero}
                      marcarDuplicado={marcarDuplicado} setAmpliada={setAmpliada} quitar={quitar}
                      abierta={!!abiertas[linea.clave]} impuestos={!!impuestos[linea.clave]}
                      onExpandir={() => setAbiertas((prev) => ({ ...prev, [linea.clave]: !prev[linea.clave] }))}
                      onImpuestos={() => setImpuestos((prev) => ({ ...prev, [linea.clave]: !prev[linea.clave] }))}
                      movil
                    />
                  </article>
                )
              })}
            </div>
          ) : (
            <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  {encabezados.map((h) => (
                    <th key={h || 'acciones'} style={{ ...celda(t), background: NAVY, color: '#fff', fontWeight: 700, textAlign: 'left', fontSize: 'var(--cc-xs, 12px)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lineas.map((linea, indice) => {
                  const vista = filaEditor(linea, indice)
                  return (
                    <FilaTabla
                      key={linea.clave}
                      t={t} linea={linea} vista={vista} tipos={tipos} api={api} contratoId={contratoId}
                      actualizar={actualizar} cambiarTipo={cambiarTipo} completarTercero={completarTercero}
                      marcarDuplicado={marcarDuplicado} setAmpliada={setAmpliada} quitar={quitar}
                      abierta={!!abiertas[linea.clave]} impuestos={!!impuestos[linea.clave]}
                      onExpandir={() => setAbiertas((prev) => ({ ...prev, [linea.clave]: !prev[linea.clave] }))}
                      onImpuestos={() => setImpuestos((prev) => ({ ...prev, [linea.clave]: !prev[linea.clave] }))}
                    />
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={11} style={{ ...celda(t), background: TEAL, color: '#fff', fontWeight: 700 }}>
                    {lineas.length} · {formatCOP(totalNeto)}
                  </td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>

        {ampliada && (
          <div style={{ marginTop: 8, border: `1px solid ${t.border}`, borderRadius: 8, padding: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <IconBtn title="Cerrar vista" t={t} onClick={() => setAmpliada(null)}><X size={16} /></IconBtn>
            </div>
            {String(ampliada.archivo?.type || '').startsWith('image/')
              ? <img src={ampliada.preview} alt="" style={{ width: '100%', maxHeight: '70vh', objectFit: 'contain' }} />
              : <iframe title="Documento" src={ampliada.preview} style={{ width: '100%', height: '70vh', border: 0 }} />}
          </div>
        )}
      </div>
    </div>
  )
}

function Miniatura({ linea, t, setAmpliada }) {
  return (
    <button
      type="button"
      title="Ampliar documento"
      onClick={() => linea.preview && setAmpliada(linea)}
      style={{ border: `1px solid ${t.border}`, borderRadius: 6, padding: 0, background: t.bg, width: '100%', minHeight: 44, cursor: 'pointer', overflow: 'hidden' }}
    >
      {linea.leyendo ? <span style={{ color: TEAL, fontWeight: 700 }}>Leyendo…</span>
        : String(linea.archivo?.type || '').startsWith('image/') && linea.preview
          ? <img src={linea.preview} alt="" style={{ width: '100%', height: 44, objectFit: 'cover' }} />
          : <FileText size={20} />}
    </button>
  )
}

function DetalleFila({ t, linea, actualizar }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 6 }}>
      <textarea
        data-cm-orden="900"
        aria-label="Observaciones"
        value={linea.observaciones}
        onChange={(e) => actualizar(linea.clave, { observaciones: e.target.value })}
        placeholder="Observaciones"
        style={{ ...campo(t), minHeight: 56 }}
      />
      {(linea.ficha || []).map((anexo) => {
        const cargado = anexo.estado === 'cargado' || Boolean(linea.anexos?.[anexo.tipo_anexo_id])
        const color = cargado ? '#059669' : anexo.estado === 'vencido' ? '#E5252A' : '#D97706'
        return (
          <div key={anexo.tipo_anexo_id} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <span title={cargado ? 'Cargado' : anexo.estado === 'vencido' ? 'Vencido' : 'Pendiente'} style={{ width: 8, height: 8, borderRadius: 99, background: color }} />
            <span>{anexo.nombre}{anexo.obligatorio ? '' : ' · Opcional'}</span>
            <IconBtn title={`Cargar ${anexo.nombre}`} t={t} onClick={() => document.getElementById(`cf-anexo-${linea.clave}-${anexo.tipo_anexo_id}`).click()}><Paperclip size={14} /></IconBtn>
            <input id={`cf-anexo-${linea.clave}-${anexo.tipo_anexo_id}`} hidden type="file" accept="application/pdf,image/png,image/jpeg" onChange={(e) => actualizar(linea.clave, { anexos: { ...linea.anexos, [anexo.tipo_anexo_id]: e.target.files?.[0] || null } })} />
            {linea.anexos?.[anexo.tipo_anexo_id] && <span>{linea.anexos[anexo.tipo_anexo_id].name}</span>}
          </div>
        )
      })}
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <IconBtn title="Adjuntar soporte" t={t} onClick={() => document.getElementById(`cf-soporte-${linea.clave}`).click()}><Paperclip size={14} /></IconBtn>
        <input id={`cf-soporte-${linea.clave}`} hidden type="file" accept="application/pdf,image/png,image/jpeg" multiple onChange={(e) => actualizar(linea.clave, { soportes: [...(linea.soportes || []), ...Array.from(e.target.files || [])] })} />
        {(linea.soportes || []).map((file, i) => (
          <span key={`${file.name}-${i}`} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
            <button type="button" title="Previsualizar soporte" onClick={() => window.open(URL.createObjectURL(file), '_blank', 'noopener')} style={{ border: 0, background: 'transparent', color: t.text, cursor: 'pointer', fontSize: 'var(--cc-sm)' }}>{file.name}</button>
            <IconBtn title="Quitar soporte" t={t} onClick={() => actualizar(linea.clave, { soportes: linea.soportes.filter((_, j) => j !== i) })}><X size={12} /></IconBtn>
          </span>
        ))}
      </div>
    </div>
  )
}

function ImpuestosDetalle({ t, linea, vista, actualizar }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, marginTop: 4 }}>
      {[
        ['iva', 'IVA'],
        ['retenciones', 'Retenciones'],
        ['impuesto_consumo', 'Impuesto al consumo'],
        ['otros_deducibles', 'Otros deducibles'],
      ].map(([clave, label], i) => (
        <label key={clave} style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 'var(--cc-xs, 12px)' }}>
          <span style={{ color: t.textMuted }}>{label}</span>
          <input data-cm-orden={vista.base + 20 + i} inputMode="decimal" value={linea[clave]} onChange={(e) => actualizar(linea.clave, { [clave]: e.target.value })} style={vista.estilo(false)} />
        </label>
      ))}
    </div>
  )
}

function CamposTercero({ t, linea, vista, api, contratoId, actualizar, completarTercero }) {
  return (
    <>
      <TerceroCampo
        t={t}
        label="Razón social"
        orden={vista.base + 4}
        value={linea.tercero_razon_social}
        style={vista.estilo(vista.falta('Razón social'))}
        buscar={(q) => api.terceros(contratoId, q)}
        onChange={(valor) => actualizar(linea.clave, { tercero_razon_social: valor })}
        onElegir={async (op) => {
          actualizar(linea.clave, { tercero_documento: op.documento, tercero_razon_social: op.razon_social })
          await completarTercero(linea.clave, op.documento, op.razon_social)
        }}
      />
      <TerceroCampo
        t={t}
        label="NIT o cédula"
        orden={vista.base + 5}
        value={linea.tercero_documento}
        style={vista.estilo(vista.falta('NIT'))}
        buscar={(q) => api.terceros(contratoId, q)}
        onChange={(valor) => actualizar(linea.clave, { tercero_documento: valor })}
        onElegir={async (op) => {
          actualizar(linea.clave, { tercero_documento: op.documento, tercero_razon_social: op.razon_social })
          await completarTercero(linea.clave, op.documento, op.razon_social)
        }}
        onBlur={() => completarTercero(linea.clave, linea.tercero_documento, linea.tercero_razon_social)}
      />
    </>
  )
}

function FilaTabla(props) {
  const { t, linea, vista, tipos, actualizar, cambiarTipo, marcarDuplicado, setAmpliada, quitar, abierta, impuestos, onExpandir, onImpuestos } = props
  const td = (extra) => celda(t, { fondo: vista.fondo, ...extra })
  return (
    <>
      <tr>
        <td style={td()}><Miniatura linea={linea} t={t} setAmpliada={setAmpliada} /></td>
        <td style={td()}>
          <select data-cm-orden={vista.base + 1} value={linea.tipo_id} style={vista.estilo(vista.falta('Tipo'))} onChange={(e) => cambiarTipo(linea, e.target.value)}>
            <option value="">Tipo</option>
            {tipos.filter((tipo) => tipo.activo !== false).map((tipo) => <option key={tipo.id} value={tipo.id}>{tipo.nombre}</option>)}
          </select>
        </td>
        <td style={td()}>
          <input data-cm-orden={vista.base + 2} type="date" value={linea.fecha_documento} onChange={(e) => actualizar(linea.clave, { fecha_documento: e.target.value })} style={vista.estilo(vista.falta('Fecha'))} />
          <input data-cm-orden={vista.base + 3} value={linea.numero_documento} onChange={(e) => actualizar(linea.clave, { numero_documento: e.target.value })} onBlur={() => marcarDuplicado(linea.clave, linea.tercero_documento, linea.numero_documento)} style={{ ...vista.estilo(vista.falta('Número')), marginTop: 4 }} />
        </td>
        <td style={td()}><CamposTercero {...props} /></td>
        <td style={td()}>
          <input data-cm-orden={vista.base + 6} value={linea.descripcion} onChange={(e) => actualizar(linea.clave, { descripcion: e.target.value })} style={vista.estilo(vista.falta('Descripción'))} />
          {linea.duplicado && <div style={{ color: '#D97706', fontSize: 'var(--cc-xs, 12px)' }}>Posible duplicado</div>}
          {linea.error && <div style={{ color: '#D97706', fontSize: 'var(--cc-xs, 12px)' }}>{linea.error}</div>}
        </td>
        <td style={td()}><input data-cm-orden={vista.base + 7} inputMode="decimal" value={linea.valor_bruto} onChange={(e) => actualizar(linea.clave, { valor_bruto: e.target.value })} style={vista.estilo(false)} /></td>
        <td style={td()}>
          <button type="button" title="Impuestos" data-cm-orden={vista.base + 8} onClick={onImpuestos} style={{ ...vista.estilo(false), cursor: 'pointer', textAlign: 'right' }}>{formatCOP(vista.impuestosValor)}</button>
          {impuestos && <ImpuestosDetalle t={t} linea={linea} vista={vista} actualizar={actualizar} />}
        </td>
        <td style={td({ textAlign: 'right' })}>{formatCOP(vista.neto)}</td>
        <td style={td()}><input data-cm-orden={vista.base + 9} type="date" value={linea.fecha_limite_pago} onChange={(e) => actualizar(linea.clave, { fecha_limite_pago: e.target.value })} style={vista.estilo(false)} /></td>
        <td style={td()}>
          <button type="button" title="Anexos" onClick={onExpandir} style={{ border: 0, background: 'transparent', color: vista.cuenta.cargados < vista.cuenta.requeridos ? '#E5252A' : '#059669', fontWeight: 700, cursor: 'pointer' }}>
            {vista.cuenta.cargados}/{vista.cuenta.requeridos}
          </button>
          <IconBtn title="Adjuntar anexo" t={t} onClick={onExpandir}><Paperclip size={14} /></IconBtn>
        </td>
        <td style={td()}>
          <div style={{ display: 'flex', gap: 4 }}>
            <IconBtn title={abierta ? 'Contraer fila' : 'Expandir fila'} t={t} onClick={onExpandir}>{abierta ? <ChevronUp size={14} /> : <ChevronDown size={14} />}</IconBtn>
            <IconBtn title="Quitar fila" t={t} onClick={() => quitar(linea)}><Trash2 size={14} /></IconBtn>
          </div>
        </td>
      </tr>
      {abierta && (
        <tr>
          <td colSpan={11} style={td()}><DetalleFila t={t} linea={linea} actualizar={actualizar} /></td>
        </tr>
      )}
    </>
  )
}

function FilaCampos(props) {
  const { t, linea, vista, tipos, actualizar, cambiarTipo, marcarDuplicado, setAmpliada, quitar, abierta, impuestos, onExpandir, onImpuestos } = props
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <Miniatura linea={linea} t={t} setAmpliada={setAmpliada} />
      <select data-cm-orden={vista.base + 1} value={linea.tipo_id} style={vista.estilo(vista.falta('Tipo'))} onChange={(e) => cambiarTipo(linea, e.target.value)}>
        <option value="">Tipo</option>
        {tipos.filter((tipo) => tipo.activo !== false).map((tipo) => <option key={tipo.id} value={tipo.id}>{tipo.nombre}</option>)}
      </select>
      <input data-cm-orden={vista.base + 2} type="date" value={linea.fecha_documento} onChange={(e) => actualizar(linea.clave, { fecha_documento: e.target.value })} style={vista.estilo(vista.falta('Fecha'))} />
      <input data-cm-orden={vista.base + 3} value={linea.numero_documento} placeholder="Número" onChange={(e) => actualizar(linea.clave, { numero_documento: e.target.value })} onBlur={() => marcarDuplicado(linea.clave, linea.tercero_documento, linea.numero_documento)} style={vista.estilo(vista.falta('Número'))} />
      <CamposTercero {...props} />
      <input data-cm-orden={vista.base + 6} value={linea.descripcion} placeholder="Descripción" onChange={(e) => actualizar(linea.clave, { descripcion: e.target.value })} style={vista.estilo(vista.falta('Descripción'))} />
      <input data-cm-orden={vista.base + 7} inputMode="decimal" value={linea.valor_bruto} placeholder="Valor bruto" onChange={(e) => actualizar(linea.clave, { valor_bruto: e.target.value })} style={vista.estilo(false)} />
      <button type="button" title="Impuestos" onClick={onImpuestos} style={{ ...vista.estilo(false), textAlign: 'left' }}>Impuestos {formatCOP(vista.impuestosValor)}</button>
      {impuestos && <ImpuestosDetalle t={t} linea={linea} vista={vista} actualizar={actualizar} />}
      <div>Valor neto {formatCOP(vista.neto)}</div>
      <input data-cm-orden={vista.base + 9} type="date" value={linea.fecha_limite_pago} onChange={(e) => actualizar(linea.clave, { fecha_limite_pago: e.target.value })} style={vista.estilo(false)} />
      {linea.duplicado && <div style={{ color: '#D97706' }}>Posible duplicado</div>}
      {linea.error && <div style={{ color: '#D97706' }}>{linea.error}</div>}
      <div style={{ display: 'flex', gap: 6 }}>
        <span style={{ fontWeight: 700, color: vista.cuenta.cargados < vista.cuenta.requeridos ? '#E5252A' : '#059669' }}>{vista.cuenta.cargados}/{vista.cuenta.requeridos}</span>
        <IconBtn title={abierta ? 'Contraer fila' : 'Expandir fila'} t={t} onClick={onExpandir}>{abierta ? <ChevronUp size={14} /> : <ChevronDown size={14} />}</IconBtn>
        <IconBtn title="Quitar fila" t={t} onClick={() => quitar(linea)}><Trash2 size={14} /></IconBtn>
      </div>
      {abierta && <DetalleFila t={t} linea={linea} actualizar={actualizar} />}
    </div>
  )
}
