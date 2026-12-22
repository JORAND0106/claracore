import { useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, CircleAlert, FileText, LoaderCircle, Minus, Paperclip, Plus, Trash2, X } from 'lucide-react'
import { formatCOP } from '../../utils/formatCOP'
import TerceroCampo from '../caja-menor/TerceroCampo'
import { anexosCuenta, faltantesLinea, hoyColombia, lineaDesdeArchivo, valorNeto } from './cuentasFacturasCalc'
import { estadoSubida, optimizarArchivo } from './cuentasFacturasArchivo'

const NAVY = '#0F2942'
const TEAL = '#0E7490'

function celda(t, extra = {}) {
  return {
    border: `1px solid ${t.border}`,
    padding: '2px 3px',
    verticalAlign: 'middle',
    minWidth: 0,
    height: 36,
    overflow: 'hidden',
    background: extra.fondo,
    ...extra,
  }
}

function campo(t, alerta) {
  return {
    width: '100%',
    boxSizing: 'border-box',
    minWidth: 0,
    height: 28,
    borderRadius: 4,
    border: `1px solid ${alerta ? '#E5252A' : t.border}`,
    background: t.inputBg || t.bg,
    color: t.text,
    fontSize: 'var(--cc-sm)',
    padding: '0 4px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  }
}

function campoSelect(t, alerta) {
  return { ...campo(t, alerta), overflow: 'visible', whiteSpace: 'normal' }
}

function tiposActivos(tipos) {
  return (Array.isArray(tipos) ? tipos : []).filter((tipo) => tipo && tipo.activo !== false && tipo.activo !== 0 && tipo.activo !== 'false')
}

function TipoSelect({ t, tipos, value, orden, alerta, puedeCrear, onChange }) {
  return (
    <select
      data-cm-orden={orden}
      title={tiposActivos(tipos).find((tipo) => String(tipo.id) === String(value))?.nombre || 'Tipo'}
      value={value || ''}
      style={campoSelect(t, alerta)}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="" style={{ color: t.text, background: t.bgCard }}></option>
      {tiposActivos(tipos).map((tipo) => (
        <option key={tipo.id} value={tipo.id} style={{ color: t.text, background: t.bgCard }}>{tipo.nombre}</option>
      ))}
      {puedeCrear && <option value="__crear__" style={{ color: t.text, background: t.bgCard }}>＋ Crear tipo</option>}
    </select>
  )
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
        width: 28, height: 28, minWidth: 28, display: 'inline-flex', alignItems: 'center',
        justifyContent: 'center', borderRadius: 6, border: `1px solid ${t.border}`,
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

function esXml(linea) {
  const nombre = String(linea?.archivo?.name || '').toLowerCase()
  const tipo = String(linea?.archivo?.type || '')
  return nombre.endsWith('.xml') || tipo.includes('xml')
}

function esPdf(linea) {
  const nombre = String(linea?.archivo?.name || '').toLowerCase()
  return nombre.endsWith('.pdf') || String(linea?.archivo?.type || '') === 'application/pdf'
}

function moverCelda(evento) {
  const el = evento.target
  if (!el?.hasAttribute?.('data-cm-orden')) return
  const teclas = ['Enter', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
  if (!teclas.includes(evento.key)) return
  if (evento.key === 'Tab') return
  if (el.tagName === 'TEXTAREA' && evento.key === 'Enter') return
  if (el.tagName === 'INPUT' && evento.key.startsWith('Arrow') && el.type !== 'date') {
    const start = el.selectionStart
    const end = el.selectionEnd
    const len = String(el.value || '').length
    if (evento.key === 'ArrowLeft' && start > 0) return
    if (evento.key === 'ArrowRight' && end < len) return
    if (!(evento.key === 'ArrowUp' || evento.key === 'ArrowDown') && start !== end) return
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

function impuestosDe(linea) {
  return Number(linea.iva || 0) + Number(linea.retenciones || 0) + Number(linea.impuesto_consumo || 0) + Number(linea.otros_deducibles || 0)
}

function netoDifiere(linea) {
  if (linea.total_leido == null || linea.total_leido === '') return false
  const neto = valorNeto(linea.valor_bruto, linea.iva, linea.retenciones, linea.impuesto_consumo, linea.otros_deducibles)
  return Math.abs(Number(linea.total_leido) - neto) > 1
}

export default function CuentasFacturasCarga({
  t, movil, api, contratoId, tipos, lineas, setLineas, onCerrar, onListo, puedeCrear = false, onTipos,
}) {
  const [ocupado, setOcupado] = useState(false)
  const [arrastre, setArrastre] = useState(false)
  const [detalle, setDetalle] = useState(null)
  const [zoom, setZoom] = useState(1)
  const [pagina, setPagina] = useState(1)
  const [tiposLocales, setTiposLocales] = useState(() => (Array.isArray(tipos) ? tipos : []))
  const [crear, setCrear] = useState(null)
  const [avisoCarga, setAvisoCarga] = useState('')
  const leidas = useRef(new Set())
  const guardando = useRef(false)
  const subiendo = useRef(new Set())
  const lineasRef = useRef(lineas)
  const tipoInicial = ''

  useEffect(() => { lineasRef.current = lineas }, [lineas])

  useEffect(() => {
    if (Array.isArray(tipos) && tipos.length) setTiposLocales(tipos)
  }, [tipos])

  useEffect(() => {
    if (!tiposLocales.length) return
    setLineas((prev) => {
      let cambio = false
      const next = prev.map((linea) => {
        if (!linea.tipo_id || (linea.ficha && linea.ficha.length)) return linea
        const tipo = tiposLocales.find((item) => String(item.id) === String(linea.tipo_id))
        const ficha = (tipo?.anexos || []).map((anexo) => ({
          tipo_anexo_id: anexo.id, nombre: anexo.nombre, obligatorio: anexo.obligatorio, estado: 'pendiente',
        }))
        if (!ficha.length) return linea
        cambio = true
        return { ...linea, ficha }
      })
      return cambio ? next : prev
    })
  }, [tiposLocales, setLineas])

  useEffect(() => {
    let vivo = true
    api.tipos(contratoId).then((lista) => {
      if (!vivo || !Array.isArray(lista)) return
      setTiposLocales(lista)
      onTipos?.(lista)
    }).catch(() => {})
    return () => { vivo = false }
  }, [api, contratoId])

  useEffect(() => {
    if (!lineas.length) document.getElementById('cf-radicar-archivos')?.click()
    // Solo al abrir el popup vacío.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const totalNeto = lineas.reduce((suma, linea) => suma + valorNeto(linea.valor_bruto, linea.iva, linea.retenciones, linea.impuesto_consumo, linea.otros_deducibles), 0)
  const indiceDetalle = lineas.findIndex((linea) => linea.clave === detalle)
  const lineaDetalle = indiceDetalle >= 0 ? lineas[indiceDetalle] : null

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
      const data = await api.ficha(contratoId, documento, linea?.tipo_id || '')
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
    async function leerUna(linea) {
      try {
        const lectura = await api.leer(contratoId, linea.archivo)
        const s = lectura.sugerencias || {}
        const documento = s.tercero_documento || ''
        const tipoId = s.tipo_id || ''
        const hubo = Boolean(documento || s.tercero_razon_social || s.numero_documento || s.descripcion || s.valor_bruto || s.total_leido)
        actualizar(linea.clave, {
          leyendo: false,
          tipo_id: tipoId,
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
          total_leido: s.total_leido ?? null,
          sinLectura: !hubo,
          error: '',
        })
        if (tipoId) {
          try {
            const base = await api.ficha(contratoId, documento, tipoId)
            actualizar(linea.clave, { ficha: base.anexos?.length ? base.anexos : fichaDeTipo(tipoId) })
          } catch {
            actualizar(linea.clave, { ficha: fichaDeTipo(tipoId) })
          }
        }
        if (documento) await completarTercero(linea.clave, documento, s.tercero_razon_social || '')
        if (documento && s.numero_documento) await marcarDuplicado(linea.clave, documento, s.numero_documento)
      } catch {
        actualizar(linea.clave, { leyendo: false, sinLectura: true, error: '' })
      }
    }
    for (const linea of lineas) {
      if (!linea.leyendo || leidas.current.has(linea.clave)) continue
      leidas.current.add(linea.clave)
      leerUna(linea)
    }
  }, [lineas, api, contratoId])

  async function subirPieza(file, clase) {
    const listo = await optimizarArchivo(file)
    return api.subirArchivo(contratoId, listo, clase)
  }

  useEffect(() => {
    for (const linea of lineas) {
      const clave = linea.clave
      if (linea.archivo && !linea.archivoRef && linea.subida !== 'subiendo' && linea.subida !== 'error' && !subiendo.current.has(`p-${clave}`)) {
        subiendo.current.add(`p-${clave}`)
        setLineas((prev) => prev.map((item) => (item.clave === clave ? { ...item, subida: 'subiendo', subidaError: '' } : item)))
        subirPieza(linea.archivo, 'principal').then((ref) => {
          setLineas((prev) => prev.map((item) => (item.clave === clave && item.archivo === linea.archivo ? { ...item, archivoRef: ref, subida: 'listo', subidaError: '' } : item)))
        }).catch((e) => {
          setLineas((prev) => prev.map((item) => (item.clave === clave ? { ...item, subida: 'error', subidaError: e.message || 'No se pudo subir el archivo.' } : item)))
        }).finally(() => subiendo.current.delete(`p-${clave}`))
      }
      Object.entries(linea.anexos || {}).forEach(([id, file]) => {
        const marca = `a-${clave}-${id}`
        if (!file || linea.anexosRef?.[id] || linea.anexosSubida?.[id] === 'subiendo' || linea.anexosSubida?.[id] === 'error' || subiendo.current.has(marca)) return
        subiendo.current.add(marca)
        setLineas((prev) => prev.map((item) => (item.clave === clave ? { ...item, anexosSubida: { ...(item.anexosSubida || {}), [id]: 'subiendo' } } : item)))
        subirPieza(file, 'anexo').then((ref) => {
          setLineas((prev) => prev.map((item) => {
            if (item.clave !== clave || item.anexos?.[id] !== file) return item
            return { ...item, anexosRef: { ...(item.anexosRef || {}), [id]: ref }, anexosSubida: { ...(item.anexosSubida || {}), [id]: 'listo' } }
          }))
        }).catch((e) => {
          setLineas((prev) => prev.map((item) => (item.clave === clave ? { ...item, anexosSubida: { ...(item.anexosSubida || {}), [id]: 'error' }, subidaError: e.message || 'No se pudo subir el anexo.' } : item)))
        }).finally(() => subiendo.current.delete(marca))
      })
      ;(linea.soportes || []).forEach((file, indice) => {
        const marca = `s-${clave}-${indice}-${file?.name || ''}-${file?.size || 0}`
        if (!file || linea.soportesRef?.[indice] || linea.soportesSubida?.[indice] === 'subiendo' || linea.soportesSubida?.[indice] === 'error' || subiendo.current.has(marca)) return
        subiendo.current.add(marca)
        setLineas((prev) => prev.map((item) => {
          if (item.clave !== clave) return item
          const estados = [...(item.soportesSubida || [])]
          estados[indice] = 'subiendo'
          return { ...item, soportesSubida: estados }
        }))
        subirPieza(file, 'soporte').then((ref) => {
          setLineas((prev) => prev.map((item) => {
            if (item.clave !== clave || item.soportes?.[indice] !== file) return item
            const refs = [...(item.soportesRef || [])]
            const estados = [...(item.soportesSubida || [])]
            refs[indice] = ref
            estados[indice] = 'listo'
            return { ...item, soportesRef: refs, soportesSubida: estados }
          }))
        }).catch((e) => {
          setLineas((prev) => prev.map((item) => {
            if (item.clave !== clave) return item
            const estados = [...(item.soportesSubida || [])]
            estados[indice] = 'error'
            return { ...item, soportesSubida: estados, subidaError: e.message || 'No se pudo subir el soporte.' }
          }))
        }).finally(() => subiendo.current.delete(marca))
      })
    }
  }, [lineas, api, contratoId])

  function reintentar(linea) {
    const anexosSubida = { ...(linea.anexosSubida || {}) }
    Object.keys(anexosSubida).forEach((id) => { if (anexosSubida[id] === 'error') anexosSubida[id] = '' })
    actualizar(linea.clave, {
      subida: linea.subida === 'error' ? '' : linea.subida,
      anexosSubida,
      soportesSubida: (linea.soportesSubida || []).map((estado) => (estado === 'error' ? '' : estado)),
      subidaError: '',
      error: '',
    })
  }

  async function esperarSubidas(claves) {
    const limite = Date.now() + 120000
    while (Date.now() < limite) {
      const actuales = lineasRef.current.filter((linea) => claves.includes(linea.clave))
      if (actuales.every((linea) => estadoSubida(linea) !== 'subiendo' && linea.subida !== '' && linea.archivoRef)) return
      if (actuales.some((linea) => estadoSubida(linea) === 'error')) return
      await new Promise((resolve) => setTimeout(resolve, 120))
    }
  }

  function fichaDeTipo(tipoId) {
    const tipo = tiposLocales.find((item) => String(item.id) === String(tipoId))
    return (tipo?.anexos || []).map((anexo) => ({
      tipo_anexo_id: anexo.id, nombre: anexo.nombre, obligatorio: anexo.obligatorio, estado: 'pendiente',
    }))
  }

  async function cambiarTipo(linea, tipoId) {
    if (tipoId === '__crear__') {
      if (puedeCrear) setCrear({ clave: linea.clave, nombre: '', anexos: [{ nombre: '', obligatorio: true, vigencia_dias: '' }] })
      return
    }
    actualizar(linea.clave, { tipo_id: tipoId, anexos: {}, ficha: fichaDeTipo(tipoId) })
    if (!tipoId) return
    try {
      const data = await api.ficha(contratoId, linea.tercero_documento, tipoId)
      if (data.anexos?.length) actualizar(linea.clave, { tipo_id: tipoId, ficha: data.anexos })
    } catch {
      actualizar(linea.clave, { ficha: fichaDeTipo(tipoId) })
    }
  }

  async function guardarTipoNuevo() {
    if (!crear?.nombre?.trim()) return
    setOcupado(true)
    try {
      const creado = await api.guardarTipo(contratoId, {
        nombre: crear.nombre.trim(),
        anexos: crear.anexos.filter((anexo) => anexo.nombre.trim()).map((anexo) => ({
          nombre: anexo.nombre.trim(),
          obligatorio: !!anexo.obligatorio,
          vigencia_dias: anexo.vigencia_dias === '' ? null : Number(anexo.vigencia_dias),
        })),
      })
      const lista = await api.tipos(contratoId)
      const tiposNuevos = Array.isArray(lista) ? lista : []
      setTiposLocales(tiposNuevos)
      onTipos?.(tiposNuevos)
      const linea = lineas.find((item) => item.clave === crear.clave)
      const tipoId = creado?.id
      setCrear(null)
      if (linea && tipoId) await cambiarTipo({ ...linea, tipo_id: tipoId }, tipoId)
    } catch (e) {
      setCrear((prev) => (prev ? { ...prev, error: e.message } : prev))
    } finally {
      setOcupado(false)
    }
  }

  async function guardar() {
    if (guardando.current) return
    guardando.current = true
    setOcupado(true)
    setAvisoCarga('')
    const quedan = []
    const avisos = []
    const listas = []
    const documentos = []
    try {
      const candidatas = []
      for (let i = 0; i < lineas.length; i += 1) {
        const base = lineas[i]
        const linea = (!base.ficha?.length && base.tipo_id) ? { ...base, ficha: fichaDeTipo(base.tipo_id) } : base
        const faltan = faltantesLinea(linea)
        if (linea.leyendo) {
          quedan.push(linea)
          avisos.push(`Fila ${i + 1}: todavía se está leyendo`)
          continue
        }
        if (faltan.length) {
          quedan.push({ ...linea, error: '' })
          avisos.push(`Fila ${i + 1}: falta ${faltan.join(', ')}`)
          continue
        }
        candidatas.push({ indice: i, linea })
      }
      if (candidatas.length) await esperarSubidas(candidatas.map((item) => item.linea.clave))
      const actuales = new Map(lineasRef.current.map((linea) => [linea.clave, linea]))
      for (const item of candidatas) {
        const linea = { ...item.linea, ...(actuales.get(item.linea.clave) || {}) }
        if (estadoSubida(linea) === 'error' || !linea.archivoRef?.blob) {
          quedan.push({ ...linea, error: linea.subidaError || 'No se pudo subir el archivo. Reintente.' })
          avisos.push(`Fila ${item.indice + 1}: ${linea.subidaError || 'no se pudo subir el archivo'}`)
          continue
        }
        const anexos = {}
        let anexoListo = true
        for (const anexo of linea.ficha || []) {
          const file = linea.anexos?.[anexo.tipo_anexo_id]
          if (!file) continue
          const ref = linea.anexosRef?.[anexo.tipo_anexo_id]
          if (!ref?.blob) {
            anexoListo = false
            break
          }
          anexos[anexo.tipo_anexo_id] = ref
        }
        const soportes = []
        let soporteListo = true
        ;(linea.soportes || []).forEach((file, indice) => {
          const ref = linea.soportesRef?.[indice]
          if (!ref?.blob) soporteListo = false
          else soportes.push(ref)
        })
        if (!anexoListo || !soporteListo) {
          quedan.push({ ...linea, error: linea.subidaError || 'No se pudo subir un anexo o soporte. Reintente.' })
          avisos.push(`Fila ${item.indice + 1}: no se pudo subir un anexo o soporte`)
          continue
        }
        listas.push({
          indice: item.indice,
          linea,
          clave: linea.clave,
          tipo_id: linea.tipo_id,
          fecha_documento: linea.fecha_documento,
          numero_documento: linea.numero_documento,
          tercero_documento: linea.tercero_documento,
          tercero_razon_social: linea.tercero_razon_social,
          descripcion: linea.descripcion,
          observaciones: linea.observaciones,
          valor_bruto: linea.valor_bruto,
          iva: linea.iva,
          retenciones: linea.retenciones,
          impuesto_consumo: linea.impuesto_consumo,
          otros_deducibles: linea.otros_deducibles,
          fecha_limite_pago: linea.fecha_limite_pago,
          archivo: linea.archivoRef,
          anexos,
          soportes,
        })
      }
      if (listas.length) {
        const data = await api.radicarLote(contratoId, listas.map((item) => ({
          clave: item.clave,
          tipo_id: item.tipo_id,
          fecha_documento: item.fecha_documento,
          numero_documento: item.numero_documento,
          tercero_documento: item.tercero_documento,
          tercero_razon_social: item.tercero_razon_social,
          descripcion: item.descripcion,
          observaciones: item.observaciones,
          valor_bruto: item.valor_bruto,
          iva: item.iva,
          retenciones: item.retenciones,
          impuesto_consumo: item.impuesto_consumo,
          otros_deducibles: item.otros_deducibles,
          fecha_limite_pago: item.fecha_limite_pago,
          archivo: item.archivo,
          anexos: item.anexos,
          soportes: item.soportes,
        })))
        const porClave = new Map((data.filas || []).map((fila) => [fila.clave, fila]))
        for (const item of listas) {
          const resultado = porClave.get(item.clave)
          if (resultado?.ok && resultado.documento) {
            if (item.linea.preview) URL.revokeObjectURL(item.linea.preview)
            documentos.push(resultado.documento)
          } else {
            quedan.push({ ...item.linea, error: resultado?.error || 'No se pudo guardar.' })
            avisos.push(`Fila ${item.indice + 1}: ${resultado?.error || 'No se pudo guardar.'}`)
          }
        }
      }
      setLineas(quedan)
      const partes = []
      if (documentos.length) partes.push(documentos.length === 1 ? '1 fila guardada' : `${documentos.length} filas guardadas`)
      if (avisos.length) partes.push(avisos.join('. '))
      const mensaje = partes.join('. ') || 'No hay filas para guardar.'
      setAvisoCarga(mensaje)
      if (documentos.length) onListo({ documentos, parcial: quedan.length > 0, mensaje })
    } catch (e) {
      setAvisoCarga(e.message || 'No se pudo guardar.')
    } finally {
      guardando.current = false
      setOcupado(false)
    }
  }

  function quitar(linea) {
    if (linea.preview) URL.revokeObjectURL(linea.preview)
    setLineas((prev) => prev.filter((item) => item.clave !== linea.clave))
    if (detalle === linea.clave) setDetalle(null)
  }

  function abrir(linea) {
    setDetalle(linea.clave)
    setZoom(1)
    setPagina(1)
  }

  const encabezados = ['Documento', 'Tipo', 'Fecha', 'Número', 'NIT o cédula', 'Razón Social', 'Descripción', 'Valor bruto', 'Impuestos', 'Valor neto', 'Límite de pago', 'Anexos', '']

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
        e.stopPropagation()
        setArrastre(false)
        const files = Array.from(e.dataTransfer?.files || [])
        if (lineaDetalle) {
          const soportes = files.filter((file) => /pdf|png|jpe?g/i.test(file.type) || /\.(pdf|png|jpe?g)$/i.test(file.name))
          if (soportes.length) actualizar(lineaDetalle.clave, { soportes: [...(lineaDetalle.soportes || []), ...soportes] })
          return
        }
        agregarArchivos(files)
      }}
      onPaste={(e) => {
        const files = archivoDePortapapeles(e)
        if (!files.length) return
        e.preventDefault()
        e.stopPropagation()
        if (lineaDetalle) {
          const soportes = files.filter((file) => /pdf|png|jpe?g/i.test(file.type) || /\.(pdf|png|jpe?g)$/i.test(file.name))
          if (soportes.length) actualizar(lineaDetalle.clave, { soportes: [...(lineaDetalle.soportes || []), ...soportes] })
          return
        }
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
          {(lineaDetalle || crear) && <IconBtn title="Volver a la tabla" t={t} onClick={() => { setCrear(null); setDetalle(null) }}><ChevronLeft size={16} /></IconBtn>}
          <strong style={{ flex: 1 }}>{crear ? 'Crear tipo' : 'Radicar'}</strong>
          {lineaDetalle && (
            <>
              <IconBtn title="Documento anterior" t={t} disabled={indiceDetalle <= 0} onClick={() => abrir(lineas[indiceDetalle - 1])}><ChevronLeft size={16} /></IconBtn>
              <IconBtn title="Documento siguiente" t={t} disabled={indiceDetalle >= lineas.length - 1} onClick={() => abrir(lineas[indiceDetalle + 1])}><ChevronRight size={16} /></IconBtn>
            </>
          )}
          <IconBtn title="Elegir archivos" t={t} onClick={() => document.getElementById('cf-radicar-archivos').click()}><Paperclip size={16} /></IconBtn>
          <IconBtn title={ocupado ? 'Guardando' : 'Guardar filas completas'} t={t} disabled={ocupado || !lineas.length} onClick={guardar}>{ocupado ? <LoaderCircle size={16} style={{ animation: 'cf-spin 0.8s linear infinite' }} /> : <Check size={16} color="#059669" />}</IconBtn>
          <IconBtn title="Cerrar" t={t} disabled={ocupado} onClick={onCerrar}><X size={16} /></IconBtn>
        </div>
        <style>{'@keyframes cf-spin{to{transform:rotate(360deg)}}'}</style>
        <input id="cf-radicar-archivos" hidden type="file" multiple accept="application/pdf,image/png,image/jpeg,.xml,text/xml,application/xml" onChange={(e) => { agregarArchivos(e.target.files); e.target.value = '' }} />
        {avisoCarga && <div role="status" style={{ marginBottom: 8, padding: 8, borderRadius: 8, border: `1px solid ${t.border}`, background: t.bg, color: t.text }}>{avisoCarga}</div>}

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

        {crear ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <input aria-label="Tipo de documento" value={crear.nombre} onChange={(e) => setCrear({ ...crear, nombre: e.target.value })} placeholder="Tipo de documento" style={campo(t, !crear.nombre.trim())} />
            {crear.error && <div title={crear.error} style={{ color: '#E5252A', fontSize: 'var(--cc-sm)' }}>{crear.error}</div>}
            {crear.anexos.map((anexo, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: movil ? '1fr' : '2fr auto 1fr', gap: 6, alignItems: 'center' }}>
                <input aria-label="Anexo" value={anexo.nombre} placeholder="Anexo" onChange={(e) => {
                  const anexos = [...crear.anexos]
                  anexos[i] = { ...anexo, nombre: e.target.value }
                  setCrear({ ...crear, anexos })
                }} style={campo(t, false)} />
                <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 'var(--cc-sm)' }}>
                  <input type="checkbox" checked={!!anexo.obligatorio} onChange={(e) => {
                    const anexos = [...crear.anexos]
                    anexos[i] = { ...anexo, obligatorio: e.target.checked }
                    setCrear({ ...crear, anexos })
                  }} />
                  Obligatorio
                </label>
                <input aria-label="Vigencia días" inputMode="numeric" placeholder="Vigencia días" value={anexo.vigencia_dias} onChange={(e) => {
                  const anexos = [...crear.anexos]
                  anexos[i] = { ...anexo, vigencia_dias: e.target.value }
                  setCrear({ ...crear, anexos })
                }} style={campo(t, false)} />
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8 }}>
              <IconBtn title="Agregar anexo" t={t} onClick={() => setCrear({ ...crear, anexos: [...crear.anexos, { nombre: '', obligatorio: true, vigencia_dias: '' }] })}><Plus size={16} /></IconBtn>
              <IconBtn title="Guardar tipo" t={t} disabled={ocupado || !crear.nombre.trim()} onClick={guardarTipoNuevo}><Check size={16} color="#059669" /></IconBtn>
            </div>
          </div>
        ) : lineaDetalle ? (
          <VistaDocumento
            t={t}
            movil={movil}
            linea={lineaDetalle}
            tipos={tiposLocales}
            puedeCrear={puedeCrear}
            api={api}
            contratoId={contratoId}
            zoom={zoom}
            pagina={pagina}
            setZoom={setZoom}
            setPagina={setPagina}
            actualizar={actualizar}
            cambiarTipo={cambiarTipo}
            completarTercero={completarTercero}
            marcarDuplicado={marcarDuplicado}
            reintentar={reintentar}
          />
        ) : (
          <div data-cf-tabla="" onKeyDown={moverCelda} style={{ overflowX: 'hidden', width: '100%' }}>
            {movil ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {lineas.map((linea) => (
                  <Tarjeta key={linea.clave} t={t} linea={linea} tipos={tiposLocales} puedeCrear={puedeCrear} api={api} contratoId={contratoId} abrir={abrir} quitar={quitar} actualizar={actualizar} cambiarTipo={cambiarTipo} completarTercero={completarTercero} marcarDuplicado={marcarDuplicado} reintentar={reintentar} />
                ))}
              </div>
            ) : (
              <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    {encabezados.map((h) => (
                      <th key={h || 'acciones'} style={{ ...celda(t), background: NAVY, color: '#fff', fontWeight: 700, textAlign: 'left', fontSize: 'var(--cc-xs, 11px)', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {lineas.map((linea, indice) => (
                    <Fila
                      key={linea.clave}
                      t={t}
                      linea={linea}
                      indice={indice}
                      tipos={tiposLocales}
                      puedeCrear={puedeCrear}
                      api={api}
                      contratoId={contratoId}
                      actualizar={actualizar}
                      cambiarTipo={cambiarTipo}
                      completarTercero={completarTercero}
                      marcarDuplicado={marcarDuplicado}
                      abrir={abrir}
                      quitar={quitar}
                      reintentar={reintentar}
                    />
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={13} style={{ ...celda(t), background: TEAL, color: '#fff', fontWeight: 700 }}>
                      {lineas.length} · {formatCOP(totalNeto)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function MarcaSubida({ linea, reintentar }) {
  const estado = estadoSubida(linea)
  if (!estado) return null
  if (estado === 'subiendo') return <span title="Subiendo el archivo" style={{ color: TEAL, fontSize: 10, fontWeight: 700 }}>Subiendo</span>
  if (estado === 'listo') return <span title="Archivo listo" style={{ color: '#059669', fontSize: 10, fontWeight: 700 }}>Listo</span>
  return (
    <button type="button" title={linea.subidaError || 'Reintentar la subida'} onClick={() => reintentar(linea)} style={{ border: 0, background: 'transparent', color: '#E5252A', fontSize: 10, fontWeight: 700, cursor: 'pointer', padding: 0 }}>
      Reintentar
    </button>
  )
}

function Miniatura({ linea, t, abrir }) {
  const titulo = linea.leyendo ? 'Leyendo el documento' : linea.sinLectura ? 'No se pudo leer el documento' : (linea.archivo?.name || 'Documento')
  return (
    <button
      type="button"
      title={titulo}
      onClick={() => abrir(linea)}
      style={{ border: `1px solid ${t.border}`, borderRadius: 4, padding: 0, background: t.bg, width: '100%', height: 30, cursor: 'pointer', overflow: 'hidden' }}
    >
      {linea.leyendo ? <span style={{ color: TEAL, fontWeight: 700, fontSize: 10 }}>…</span>
        : linea.sinLectura ? <CircleAlert size={16} color="#D97706" />
        : esXml(linea) ? <FileText size={16} color={TEAL} />
          : esPdf(linea) && linea.preview
            ? <iframe title="" src={`${linea.preview}#page=1&toolbar=0&navpanes=0`} style={{ width: '140%', height: 46, border: 0, pointerEvents: 'none', transform: 'scale(0.7)', transformOrigin: 'top left' }} />
            : linea.preview && String(linea.archivo?.type || '').startsWith('image/')
              ? <img src={linea.preview} alt="" style={{ width: '100%', height: 30, objectFit: 'cover' }} />
              : <FileText size={16} />}
    </button>
  )
}

function Fila({ t, linea, indice, tipos, puedeCrear, api, contratoId, actualizar, cambiarTipo, completarTercero, marcarDuplicado, abrir, quitar, reintentar }) {
  const faltan = faltantesLinea(linea)
  const falta = (nombre) => faltan.includes(nombre)
  const base = indice * 20
  const neto = valorNeto(linea.valor_bruto, linea.iva, linea.retenciones, linea.impuesto_consumo, linea.otros_deducibles)
  const cuenta = anexosCuenta(linea)
  const fondo = indice % 2 ? (t.bg || 'transparent') : t.bgCard
  const td = (extra) => celda(t, { fondo, ...extra })
  const aviso = [linea.error, faltan.length ? `Falta ${faltan.join(', ')}` : '', linea.duplicado ? 'Posible duplicado' : '', netoDifiere(linea) ? 'El total leído no coincide' : ''].filter(Boolean).join('. ')
  return (
    <tr title={aviso || undefined} style={linea.error ? { outline: '1px solid #E5252A' } : undefined}>
      <td style={td()}>
        <Miniatura linea={linea} t={t} abrir={abrir} />
        <MarcaSubida linea={linea} reintentar={reintentar} />
      </td>
      <td style={td()}>
        <TipoSelect t={t} tipos={tipos} value={linea.tipo_id} orden={base + 1} alerta={falta('Tipo')} puedeCrear={puedeCrear} onChange={(valor) => cambiarTipo(linea, valor)} />
      </td>
      <td style={td()}><input data-cm-orden={base + 2} type="date" title={linea.fecha_documento} value={linea.fecha_documento} onChange={(e) => actualizar(linea.clave, { fecha_documento: e.target.value })} style={campo(t, falta('Fecha'))} /></td>
      <td style={td()}><input data-cm-orden={base + 3} title={linea.numero_documento} value={linea.numero_documento} onChange={(e) => actualizar(linea.clave, { numero_documento: e.target.value })} onBlur={() => marcarDuplicado(linea.clave, linea.tercero_documento, linea.numero_documento)} style={campo(t, falta('Número') || linea.duplicado)} /></td>
      <td style={td()}>
        <TerceroCampo t={t} label="NIT o cédula" ocultarEtiqueta orden={base + 4} value={linea.tercero_documento} style={campo(t, falta('NIT'))} buscar={(q) => api.terceros(contratoId, q)} onChange={(valor) => actualizar(linea.clave, { tercero_documento: valor })} onElegir={async (op) => { actualizar(linea.clave, { tercero_documento: op.documento, tercero_razon_social: op.razon_social }); await completarTercero(linea.clave, op.documento, op.razon_social) }} onBlur={() => completarTercero(linea.clave, linea.tercero_documento, linea.tercero_razon_social)} />
      </td>
      <td style={td()}>
        <TerceroCampo t={t} label="Razón Social" ocultarEtiqueta orden={base + 5} value={linea.tercero_razon_social} style={campo(t, falta('Razón social'))} buscar={(q) => api.terceros(contratoId, q)} onChange={(valor) => actualizar(linea.clave, { tercero_razon_social: valor })} onElegir={async (op) => { actualizar(linea.clave, { tercero_documento: op.documento, tercero_razon_social: op.razon_social }); await completarTercero(linea.clave, op.documento, op.razon_social) }} />
      </td>
      <td style={td()}><input data-cm-orden={base + 6} title={linea.descripcion} value={linea.descripcion} onChange={(e) => actualizar(linea.clave, { descripcion: e.target.value })} style={campo(t, falta('Descripción'))} /></td>
      <td style={td()}><input data-cm-orden={base + 7} inputMode="decimal" title={String(linea.valor_bruto)} value={linea.valor_bruto} onChange={(e) => actualizar(linea.clave, { valor_bruto: e.target.value })} style={campo(t, false)} /></td>
      <td style={td()} title={`IVA ${linea.iva || 0} · Retenciones ${linea.retenciones || 0} · Impuesto al consumo ${linea.impuesto_consumo || 0} · Otros deducibles ${linea.otros_deducibles || 0}`}>
        <button type="button" data-cm-orden={base + 8} title="Impuestos" onClick={() => abrir(linea)} style={{ ...campo(t, false), cursor: 'pointer', textAlign: 'right' }}>{formatCOP(impuestosDe(linea))}</button>
      </td>
      <td style={td({ textAlign: 'right', color: netoDifiere(linea) ? '#E5252A' : t.text, fontWeight: netoDifiere(linea) ? 700 : 400 })} title={netoDifiere(linea) ? `Total leído ${formatCOP(linea.total_leido)}` : formatCOP(neto)}>{formatCOP(neto)}</td>
      <td style={td()}><input data-cm-orden={base + 9} type="date" value={linea.fecha_limite_pago} onChange={(e) => actualizar(linea.clave, { fecha_limite_pago: e.target.value })} style={campo(t, false)} /></td>
      <td style={td()}>
        <button type="button" title={cuenta.cargados < cuenta.requeridos ? 'Faltan anexos obligatorios' : 'Anexos'} onClick={() => abrir(linea)} style={{ border: 0, background: 'transparent', color: cuenta.cargados < cuenta.requeridos ? '#E5252A' : '#059669', fontWeight: 700, cursor: 'pointer' }}>
          {cuenta.cargados}/{cuenta.requeridos}
        </button>
      </td>
      <td style={td()}>
        <div style={{ display: 'flex', gap: 2 }}>
          <IconBtn title="Ver documento" t={t} onClick={() => abrir(linea)}><FileText size={14} /></IconBtn>
          <IconBtn title="Quitar fila" t={t} onClick={() => quitar(linea)}><Trash2 size={14} /></IconBtn>
        </div>
      </td>
    </tr>
  )
}

function Tarjeta({ t, linea, tipos, puedeCrear, api, contratoId, abrir, quitar, actualizar, cambiarTipo, completarTercero, marcarDuplicado, reintentar }) {
  const faltan = faltantesLinea(linea)
  const neto = valorNeto(linea.valor_bruto, linea.iva, linea.retenciones, linea.impuesto_consumo, linea.otros_deducibles)
  const cuenta = anexosCuenta(linea)
  return (
    <article title={[linea.error, faltan.length ? `Falta ${faltan.join(', ')}` : ''].filter(Boolean).join('. ') || undefined} style={{ border: `1px solid ${faltan.length || linea.error ? '#E5252A' : t.border}`, borderRadius: 10, padding: 8, display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <div style={{ width: 48 }}>
          <Miniatura linea={linea} t={t} abrir={abrir} />
          <MarcaSubida linea={linea} reintentar={reintentar} />
        </div>
        <TipoSelect t={t} tipos={tipos} value={linea.tipo_id} alerta={faltan.includes('Tipo')} puedeCrear={puedeCrear} onChange={(valor) => cambiarTipo(linea, valor)} />
        <IconBtn title="Ver documento" t={t} onClick={() => abrir(linea)}><FileText size={14} /></IconBtn>
        <IconBtn title="Quitar fila" t={t} onClick={() => quitar(linea)}><Trash2 size={14} /></IconBtn>
      </div>
      {linea.error && <div style={{ color: '#E5252A', fontSize: 'var(--cc-sm)' }}>{linea.error}</div>}
      <input type="date" value={linea.fecha_documento} onChange={(e) => actualizar(linea.clave, { fecha_documento: e.target.value })} style={campo(t, faltan.includes('Fecha'))} />
      <input value={linea.numero_documento} title={linea.numero_documento} onChange={(e) => actualizar(linea.clave, { numero_documento: e.target.value })} onBlur={() => marcarDuplicado(linea.clave, linea.tercero_documento, linea.numero_documento)} style={campo(t, faltan.includes('Número') || linea.duplicado)} />
      <TerceroCampo t={t} label="NIT o cédula" ocultarEtiqueta value={linea.tercero_documento} style={campo(t, faltan.includes('NIT'))} buscar={(q) => api.terceros(contratoId, q)} onChange={(valor) => actualizar(linea.clave, { tercero_documento: valor })} onElegir={async (op) => { actualizar(linea.clave, { tercero_documento: op.documento, tercero_razon_social: op.razon_social }); await completarTercero(linea.clave, op.documento, op.razon_social) }} onBlur={() => completarTercero(linea.clave, linea.tercero_documento, linea.tercero_razon_social)} />
      <TerceroCampo t={t} label="Razón Social" ocultarEtiqueta value={linea.tercero_razon_social} style={campo(t, faltan.includes('Razón social'))} buscar={(q) => api.terceros(contratoId, q)} onChange={(valor) => actualizar(linea.clave, { tercero_razon_social: valor })} onElegir={async (op) => { actualizar(linea.clave, { tercero_documento: op.documento, tercero_razon_social: op.razon_social }); await completarTercero(linea.clave, op.documento, op.razon_social) }} />
      <input value={linea.descripcion} title={linea.descripcion} onChange={(e) => actualizar(linea.clave, { descripcion: e.target.value })} style={campo(t, faltan.includes('Descripción'))} />
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>{formatCOP(neto)}</span>
        <span style={{ color: cuenta.cargados < cuenta.requeridos ? '#E5252A' : '#059669' }}>{cuenta.cargados}/{cuenta.requeridos}</span>
      </div>
    </article>
  )
}

function VistaDocumento({ t, movil, linea, tipos, puedeCrear, api, contratoId, zoom, pagina, setZoom, setPagina, actualizar, cambiarTipo, completarTercero, marcarDuplicado, reintentar }) {
  const faltan = faltantesLinea(linea)
  const falta = (nombre) => faltan.includes(nombre)
  const neto = valorNeto(linea.valor_bruto, linea.iva, linea.retenciones, linea.impuesto_consumo, linea.otros_deducibles)
  const src = linea.preview ? `${linea.preview}${esPdf(linea) ? `#page=${pagina}` : ''}` : ''
  return (
    <div data-cf-tabla="" onKeyDown={moverCelda} style={{ display: 'grid', gridTemplateColumns: movil ? '1fr' : 'minmax(0, 1.1fr) minmax(0, 0.9fr)', gap: 10, minHeight: '70vh' }}>
      {linea.error && <div style={{ gridColumn: '1 / -1', color: '#E5252A', fontSize: 'var(--cc-sm)' }}>{linea.error}</div>}
      <div style={{ gridColumn: '1 / -1' }}><MarcaSubida linea={linea} reintentar={reintentar} /></div>
      <div style={{ border: `1px solid ${t.border}`, borderRadius: 8, overflow: 'auto', background: t.bg, minHeight: 280 }}>
        <div style={{ display: 'flex', gap: 4, padding: 6 }}>
          <IconBtn title="Alejar" t={t} onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}><Minus size={14} /></IconBtn>
          <IconBtn title="Acercar" t={t} onClick={() => setZoom((z) => Math.min(3, z + 0.25))}><Plus size={14} /></IconBtn>
          {esPdf(linea) && <IconBtn title="Página anterior" t={t} disabled={pagina <= 1} onClick={() => setPagina((p) => Math.max(1, p - 1))}><ChevronLeft size={14} /></IconBtn>}
          {esPdf(linea) && <IconBtn title="Página siguiente" t={t} onClick={() => setPagina((p) => p + 1)}><ChevronRight size={14} /></IconBtn>}
        </div>
        <div style={{ transform: `scale(${zoom})`, transformOrigin: 'top left', width: `${100 / zoom}%` }}>
          {esXml(linea) ? <div style={{ padding: 16 }}><FileText size={48} color={TEAL} /></div>
            : String(linea.archivo?.type || '').startsWith('image/') ? <img src={src} alt="" style={{ width: '100%' }} />
              : src ? <iframe title="Documento" src={src} style={{ width: '100%', height: '70vh', border: 0 }} />
                : null}
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: movil ? '1fr' : '1fr 1fr', gap: 6, alignContent: 'start' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 'var(--cc-sm)' }}>Tipo
          <TipoSelect t={t} tipos={tipos} value={linea.tipo_id} orden="1" alerta={falta('Tipo')} puedeCrear={puedeCrear} onChange={(valor) => cambiarTipo(linea, valor)} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 'var(--cc-sm)' }}>Fecha
          <input data-cm-orden="2" type="date" value={linea.fecha_documento} onChange={(e) => actualizar(linea.clave, { fecha_documento: e.target.value })} style={campo(t, falta('Fecha'))} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 'var(--cc-sm)' }}>Número
          <input data-cm-orden="3" value={linea.numero_documento} onChange={(e) => actualizar(linea.clave, { numero_documento: e.target.value })} onBlur={() => marcarDuplicado(linea.clave, linea.tercero_documento, linea.numero_documento)} style={campo(t, falta('Número'))} />
        </label>
        <TerceroCampo t={t} label="NIT o cédula" orden="4" value={linea.tercero_documento} style={campo(t, falta('NIT'))} buscar={(q) => api.terceros(contratoId, q)} onChange={(valor) => actualizar(linea.clave, { tercero_documento: valor })} onElegir={async (op) => { actualizar(linea.clave, { tercero_documento: op.documento, tercero_razon_social: op.razon_social }); await completarTercero(linea.clave, op.documento, op.razon_social) }} onBlur={() => completarTercero(linea.clave, linea.tercero_documento, linea.tercero_razon_social)} />
        <TerceroCampo t={t} label="Razón Social" orden="5" value={linea.tercero_razon_social} style={campo(t, falta('Razón social'))} buscar={(q) => api.terceros(contratoId, q)} onChange={(valor) => actualizar(linea.clave, { tercero_razon_social: valor })} onElegir={async (op) => { actualizar(linea.clave, { tercero_documento: op.documento, tercero_razon_social: op.razon_social }); await completarTercero(linea.clave, op.documento, op.razon_social) }} />
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 'var(--cc-sm)', gridColumn: '1 / -1' }}>Descripción
          <input data-cm-orden="6" value={linea.descripcion} onChange={(e) => actualizar(linea.clave, { descripcion: e.target.value })} style={campo(t, falta('Descripción'))} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 'var(--cc-sm)', gridColumn: '1 / -1' }}>Observaciones
          <textarea data-cm-orden="7" value={linea.observaciones} onChange={(e) => actualizar(linea.clave, { observaciones: e.target.value })} style={{ ...campo(t, false), height: 64, whiteSpace: 'normal' }} />
        </label>
        {[
          ['valor_bruto', 'Valor bruto', '8'],
          ['iva', 'IVA', '9'],
          ['retenciones', 'Retenciones', '10'],
          ['impuesto_consumo', 'Impuesto al consumo', '11'],
          ['otros_deducibles', 'Otros deducibles', '12'],
        ].map(([clave, label, orden]) => (
          <label key={clave} style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 'var(--cc-sm)' }}>{label}
            <input data-cm-orden={orden} inputMode="decimal" value={linea[clave]} onChange={(e) => actualizar(linea.clave, { [clave]: e.target.value })} style={campo(t, false)} />
          </label>
        ))}
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 'var(--cc-sm)' }}>Valor neto
          <input readOnly value={formatCOP(neto)} title={netoDifiere(linea) ? `Total leído ${formatCOP(linea.total_leido)}` : formatCOP(neto)} style={{ ...campo(t, netoDifiere(linea)), color: netoDifiere(linea) ? '#E5252A' : t.text }} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 'var(--cc-sm)' }}>Límite de pago
          <input data-cm-orden="13" type="date" value={linea.fecha_limite_pago} onChange={(e) => actualizar(linea.clave, { fecha_limite_pago: e.target.value })} style={campo(t, false)} />
        </label>
        <div style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {(linea.ficha || []).map((anexo) => {
            const cargado = anexo.estado === 'cargado' || Boolean(linea.anexos?.[anexo.tipo_anexo_id])
            const color = cargado ? '#059669' : anexo.estado === 'vencido' ? '#E5252A' : '#D97706'
            return (
              <div key={anexo.tipo_anexo_id} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span title={cargado ? 'Cargado' : anexo.estado === 'vencido' ? 'Vencido' : 'Pendiente'} style={{ width: 8, height: 8, borderRadius: 99, background: color }} />
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={anexo.nombre}>{anexo.nombre}</span>
                <IconBtn title={`Cargar ${anexo.nombre}`} t={t} onClick={() => document.getElementById(`cf-anexo-${linea.clave}-${anexo.tipo_anexo_id}`).click()}><Paperclip size={14} /></IconBtn>
                <input id={`cf-anexo-${linea.clave}-${anexo.tipo_anexo_id}`} hidden type="file" accept="application/pdf,image/png,image/jpeg" onChange={(e) => actualizar(linea.clave, { anexos: { ...linea.anexos, [anexo.tipo_anexo_id]: e.target.files?.[0] || null } })} />
              </div>
            )
          })}
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <IconBtn title="Adjuntar soporte" t={t} onClick={() => document.getElementById(`cf-soporte-${linea.clave}`).click()}><Paperclip size={14} /></IconBtn>
            <input id={`cf-soporte-${linea.clave}`} hidden type="file" accept="application/pdf,image/png,image/jpeg" multiple onChange={(e) => actualizar(linea.clave, { soportes: [...(linea.soportes || []), ...Array.from(e.target.files || [])] })} />
            {(linea.soportes || []).map((file, i) => (
              <span key={`${file.name}-${i}`} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                <button type="button" title="Previsualizar soporte" onClick={() => window.open(URL.createObjectURL(file), '_blank', 'noopener')} style={{ border: 0, background: 'transparent', color: t.text, cursor: 'pointer' }}>{file.name}</button>
                <IconBtn title="Quitar soporte" t={t} onClick={() => actualizar(linea.clave, { soportes: linea.soportes.filter((_, j) => j !== i) })}><X size={12} /></IconBtn>
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
