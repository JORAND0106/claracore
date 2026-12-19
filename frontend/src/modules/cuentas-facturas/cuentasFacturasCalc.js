export const ETIQUETA = {
  radicado: 'Radicado',
  validado: 'Validado',
  aprobado: 'Aprobado',
  devuelto: 'Devuelto',
}

export const COLOR_ESTADO = {
  radicado: '#D97706',
  validado: '#0E7490',
  aprobado: '#059669',
  devuelto: '#E5252A',
}

export function dinero(valor) {
  const n = Number(String(valor ?? '').replace(',', '.'))
  if (!Number.isFinite(n)) return 0
  return Math.round(n * 100) / 100
}

export function valorNeto(bruto, iva, retenciones, impuesto, otros) {
  return dinero(bruto) + dinero(iva) + dinero(impuesto) - dinero(retenciones) - dinero(otros)
}

export function lineaDesdeArchivo(file, tipoId) {
  return {
    clave: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 8)}`,
    archivo: file,
    preview: URL.createObjectURL(file),
    leyendo: true,
    tipo_id: tipoId || '',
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
    ficha: [],
    anexos: {},
    soportes: [],
    archivoRef: null,
    anexosRef: {},
    soportesRef: [],
    subida: '',
    anexosSubida: {},
    soportesSubida: [],
    subidaError: '',
    duplicado: false,
    total_leido: null,
    sinLectura: false,
    error: '',
  }
}

export function anexosCuenta(linea) {
  const items = linea?.ficha || []
  const requeridos = items.filter((anexo) => anexo.obligatorio).length
  const cargados = items.filter((anexo) => anexo.obligatorio && (anexo.estado === 'cargado' || linea?.anexos?.[anexo.tipo_anexo_id])).length
  return { cargados, requeridos }
}

export function faltantesLinea(linea) {
  const faltan = []
  if (!linea?.tipo_id) faltan.push('Tipo')
  if (!String(linea?.fecha_documento || '').trim()) faltan.push('Fecha')
  if (!String(linea?.numero_documento || '').trim()) faltan.push('Número')
  if (!String(linea?.tercero_documento || '').trim()) faltan.push('NIT')
  if (!String(linea?.tercero_razon_social || '').trim()) faltan.push('Razón social')
  if (!String(linea?.descripcion || '').trim()) faltan.push('Descripción')
  if (!linea?.archivo && !linea?.id) faltan.push('Archivo')
  for (const anexo of linea?.ficha || []) {
    if (!anexo?.obligatorio) continue
    const cargado = anexo.estado === 'cargado' || Boolean(linea?.anexos?.[anexo.tipo_anexo_id])
    if (!cargado) faltan.push(anexo.nombre || 'Anexo')
  }
  return faltan
}

export function puedeEliminarFila(fila, acceso) {
  if (!acceso?.eliminar && !acceso?.accesoTotal) return false
  if (acceso?.accesoTotal) return true
  return fila?.estado === 'radicado' || fila?.estado === 'devuelto'
}

export function puedeEditarFila(fila, acceso, usuario) {
  if (fila?.estado !== 'radicado' && fila?.estado !== 'devuelto') return false
  if (acceso?.editar || acceso?.accesoTotal) return true
  if (!acceso?.crear) return false
  return String(fila?.radicado_por || '') === String(usuario?.id || usuario?.sub || '')
}

export function hoyColombia(fecha = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(fecha)
}
