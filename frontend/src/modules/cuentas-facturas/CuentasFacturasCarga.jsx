import { useEffect, useRef, useState } from 'react'
import { Check, FileText, Paperclip, Trash2, X } from 'lucide-react'
import { manejarTeclaCajaMenor } from '../caja-menor/cajaMenorTeclado'
import TerceroCampo from '../caja-menor/TerceroCampo'
import { faltantesLinea, hoyColombia, lineaDesdeArchivo, valorNeto } from './cuentasFacturasCalc'

function estilo(t) {
  return {
    width: '100%', boxSizing: 'border-box', minHeight: 36, borderRadius: 8,
    border: `1px solid ${t.border}`, background: t.inputBg || t.bg, color: t.text,
    fontSize: 'var(--cc-sm)', padding: '6px 8px',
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

export default function CuentasFacturasCarga({
  t, movil, api, contratoId, tipos, lineas, setLineas, onCerrar, onListo,
}) {
  const [ampliada, setAmpliada] = useState(null)
  const [ocupado, setOcupado] = useState(false)
  const leidas = useRef(new Set())
  const campo = estilo(t)
  const tipoInicial = tipos.find((tipo) => tipo.activo !== false)?.id || ''

  useEffect(() => () => {
    lineas.forEach((linea) => { if (linea.preview) URL.revokeObjectURL(linea.preview) })
  }, [])

  function actualizar(clave, cambio) {
    setLineas((prev) => prev.map((linea) => (linea.clave === clave ? { ...linea, ...cambio } : linea)))
  }

  async function completarTercero(clave, documento, razonLeida) {
    try {
      const data = await api.ficha(contratoId, documento, lineas.find((l) => l.clave === clave)?.tipo_id || tipoInicial)
      setLineas((prev) => prev.map((linea) => {
        if (linea.clave !== clave) return linea
        return {
          ...linea,
          tercero_razon_social: data.tercero?.razon_social || razonLeida || linea.tercero_razon_social,
          ficha: data.anexos?.length ? data.anexos : linea.ficha,
        }
      }))
    } catch {
      /* la línea se completa a mano */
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
        fd.append('archivo', linea.archivo)
        Object.entries(linea.anexos || {}).forEach(([id, file]) => { if (file) fd.append(`anexo_${id}`, file) })
        ;(linea.soportes || []).forEach((file) => fd.append('soporte', file))
        await api.radicar(contratoId, fd)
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

  return (
    <div role="dialog" aria-modal="true" aria-label="Carga múltiple" style={{
      position: 'fixed', inset: 0, zIndex: 80, background: t.overlay || 'rgba(15,23,42,0.45)',
      display: 'flex', alignItems: 'stretch', justifyContent: 'center', padding: movil ? 0 : 12,
    }}>
      <div
        onMouseDown={(e) => e.stopPropagation()}
        onPaste={(e) => {
          const file = archivoDePortapapeles(e)
          if (!file) return
          e.preventDefault()
          setLineas((prev) => [...prev, lineaDesdeArchivo(file, tipoInicial)])
        }}
        style={{
          width: '100%', maxWidth: '100%', height: '100%', overflow: 'auto',
          background: t.bgCard, color: t.text, borderRadius: movil ? 0 : 12,
          border: `1px solid ${t.border}`, padding: 12, boxSizing: 'border-box',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <strong style={{ flex: 1 }}>Carga múltiple</strong>
          <IconBtn title="Guardar líneas completas" t={t} disabled={ocupado || !lineas.length} onClick={guardar}><Check size={16} color="#059669" /></IconBtn>
          <IconBtn title="Cerrar" t={t} onClick={onCerrar}><X size={16} /></IconBtn>
        </div>
        <form onKeyDown={manejarTeclaCajaMenor} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {lineas.map((linea, indice) => {
            const faltan = faltantesLinea(linea)
            const base = indice * 20
            const neto = valorNeto(linea.valor_bruto, linea.iva, linea.retenciones, linea.impuesto_consumo, linea.otros_deducibles)
            return (
              <article
                key={linea.clave}
                style={{
                  border: `1px solid ${faltan.length || linea.duplicado ? '#D97706' : t.border}`,
                  borderRadius: 10, padding: 8, background: t.bg,
                  display: 'grid',
                  gridTemplateColumns: movil ? '1fr' : '88px minmax(0, 1fr)',
                  gap: 8,
                }}
              >
                <button
                  type="button"
                  title="Ampliar documento"
                  onClick={() => setAmpliada(linea)}
                  style={{ border: `1px solid ${t.border}`, borderRadius: 8, padding: 0, background: t.bgCard, minHeight: 72, cursor: 'pointer', overflow: 'hidden' }}
                >
                  {String(linea.archivo?.type || '').startsWith('image/')
                    ? <img src={linea.preview} alt="" style={{ width: '100%', height: 72, objectFit: 'cover' }} />
                    : <FileText size={28} />}
                </button>
                <div style={{ display: 'grid', gridTemplateColumns: movil ? '1fr' : 'repeat(4, minmax(0, 1fr))', gap: 6 }}>
                  {linea.leyendo && <div style={{ gridColumn: '1 / -1', color: t.primary, fontWeight: 700 }}>Leyendo…</div>}
                  {linea.error && <div style={{ gridColumn: '1 / -1', color: '#D97706' }}>{linea.error}</div>}
                  {linea.duplicado && <div style={{ gridColumn: '1 / -1', color: '#D97706' }}>Posible duplicado</div>}
                  <select data-cm-orden={base + 1} value={linea.tipo_id} style={campo} onChange={(e) => cambiarTipo(linea, e.target.value)}>
                    <option value="">Tipo</option>
                    {tipos.filter((tipo) => tipo.activo !== false).map((tipo) => <option key={tipo.id} value={tipo.id}>{tipo.nombre}</option>)}
                  </select>
                  <input data-cm-orden={base + 2} type="date" value={linea.fecha_documento} onChange={(e) => actualizar(linea.clave, { fecha_documento: e.target.value })} style={campo} />
                  <input data-cm-orden={base + 3} value={linea.numero_documento} placeholder="Número" onChange={(e) => actualizar(linea.clave, { numero_documento: e.target.value })} onBlur={() => marcarDuplicado(linea.clave, linea.tercero_documento, linea.numero_documento)} style={campo} />
                  <TerceroCampo
                    t={t}
                    label="NIT o cédula"
                    orden={base + 4}
                    value={linea.tercero_documento}
                    style={campo}
                    buscar={(q) => api.terceros(contratoId, q)}
                    onChange={(valor) => actualizar(linea.clave, { tercero_documento: valor })}
                    onElegir={async (op) => {
                      actualizar(linea.clave, { tercero_documento: op.documento, tercero_razon_social: op.razon_social })
                      await completarTercero(linea.clave, op.documento, op.razon_social)
                    }}
                    onBlur={() => completarTercero(linea.clave, linea.tercero_documento, linea.tercero_razon_social)}
                  />
                  <TerceroCampo
                    t={t}
                    label="Razón social"
                    orden={base + 5}
                    value={linea.tercero_razon_social}
                    style={campo}
                    buscar={(q) => api.terceros(contratoId, q)}
                    onChange={(valor) => actualizar(linea.clave, { tercero_razon_social: valor })}
                    onElegir={async (op) => {
                      actualizar(linea.clave, { tercero_documento: op.documento, tercero_razon_social: op.razon_social })
                      await completarTercero(linea.clave, op.documento, op.razon_social)
                    }}
                  />
                  <input data-cm-orden={base + 6} value={linea.descripcion} placeholder="Descripción" onChange={(e) => actualizar(linea.clave, { descripcion: e.target.value })} style={campo} />
                  {['valor_bruto', 'iva', 'retenciones', 'impuesto_consumo', 'otros_deducibles'].map((clave, i) => (
                    <input key={clave} data-cm-orden={base + 7 + i} inputMode="decimal" placeholder={clave.replaceAll('_', ' ')} value={linea[clave]} onChange={(e) => actualizar(linea.clave, { [clave]: e.target.value })} style={campo} />
                  ))}
                  <input readOnly value={neto} title="Valor neto" style={campo} />
                  <input data-cm-orden={base + 12} type="date" value={linea.fecha_limite_pago} onChange={(e) => actualizar(linea.clave, { fecha_limite_pago: e.target.value })} style={campo} />
                  <div style={{ gridColumn: '1 / -1', display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    {(linea.ficha || []).map((anexo) => {
                      const cargado = anexo.estado === 'cargado' || Boolean(linea.anexos?.[anexo.tipo_anexo_id])
                      const color = cargado ? '#059669' : anexo.estado === 'vencido' ? '#E5252A' : '#D97706'
                      return (
                        <span key={anexo.tipo_anexo_id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <span title={cargado ? 'Cargado' : anexo.estado === 'vencido' ? 'Vencido' : 'Pendiente'} style={{ width: 8, height: 8, borderRadius: 99, background: color }} />
                          <span>{anexo.nombre}</span>
                          <IconBtn title={`Cargar ${anexo.nombre}`} t={t} onClick={() => document.getElementById(`cf-lote-${linea.clave}-${anexo.tipo_anexo_id}`).click()}><Paperclip size={14} /></IconBtn>
                          <input id={`cf-lote-${linea.clave}-${anexo.tipo_anexo_id}`} hidden type="file" accept="application/pdf,image/png,image/jpeg" onChange={(e) => actualizar(linea.clave, { anexos: { ...linea.anexos, [anexo.tipo_anexo_id]: e.target.files?.[0] || null } })} />
                        </span>
                      )
                    })}
                    <IconBtn title="Adjuntar soporte" t={t} onClick={() => document.getElementById(`cf-lote-soporte-${linea.clave}`).click()}><Paperclip size={14} /></IconBtn>
                    <input id={`cf-lote-soporte-${linea.clave}`} hidden type="file" accept="application/pdf,image/png,image/jpeg" multiple onChange={(e) => actualizar(linea.clave, { soportes: [...(linea.soportes || []), ...Array.from(e.target.files || [])] })} />
                    {(linea.soportes || []).map((file) => <span key={file.name}>{file.name}</span>)}
                    <IconBtn title="Quitar línea" t={t} onClick={() => {
                      if (linea.preview) URL.revokeObjectURL(linea.preview)
                      setLineas((prev) => prev.filter((item) => item.clave !== linea.clave))
                    }}><Trash2 size={14} /></IconBtn>
                  </div>
                </div>
              </article>
            )
          })}
        </form>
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
