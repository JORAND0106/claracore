/**
 * Novedades de personal (Bitácora Diario) — tipos, filas y validación de duplicado.
 * Sin horario / HE / tramo.
 */
import {
  claveAsistenciaPersona,
  nombreCompletoRrhh,
  normalizarCargoNombrePropio,
  normalizeEstadoRrhh,
  soloDigitosDocumento,
} from './personalAsistenciaHelpers.js'

/** Lista predefinida (orden UI). */
export const TIPOS_NOVEDAD_PERSONAL = [
  { key: 'ausentismo_injustificado', label: 'Ausentismo injustificado', codigo: 'AI' },
  { key: 'permiso_no_remunerado', label: 'Permiso no remunerado', codigo: 'PN' },
  { key: 'permiso_remunerado', label: 'Permiso remunerado', codigo: 'PR' },
  { key: 'vacaciones', label: 'Vacaciones', codigo: 'VA' },
  { key: 'cita_medica', label: 'Cita médica', codigo: 'CM' },
  { key: 'incapacidad_medica', label: 'Incapacidad médica', codigo: 'IM' },
  { key: 'licencia_maternidad_paternidad', label: 'Licencia de maternidad o paternidad', codigo: 'LM' },
  { key: 'licencia_luto', label: 'Licencia por luto', codigo: 'LL' },
  { key: 'calamidad_domestica', label: 'Calamidad doméstica', codigo: 'CD' },
  { key: 'dia_compensatorio', label: 'Día compensatorio', codigo: 'DC' },
  { key: 'capacitacion_comision', label: 'Capacitación o comisión fuera de obra', codigo: 'CA' },
  { key: 'suspension', label: 'Suspensión', codigo: 'SU' },
  { key: 'otro', label: 'Otro (¿cuál?)', codigo: 'OT' },
]

const BY_KEY = Object.fromEntries(TIPOS_NOVEDAD_PERSONAL.map((t) => [t.key, t]))

export const MSG_DUPLICADO_NOVEDAD =
  'Este colaborador ya está reportado como trabajando ese día. Quite la asistencia o la novedad para continuar.'

export const MSG_DUPLICADO_ASISTENCIA =
  'Este colaborador ya tiene una novedad ese día. Quite la novedad o no lo registre como presente.'

export const MSG_OTRO_OBLIGATORIO = 'Indique el motivo en «Otro (¿cuál?)».'

export function etiquetaTipoNovedad(key) {
  return BY_KEY[String(key || '').trim()]?.label || String(key || '').trim() || '—'
}

export function codigoTipoNovedad(key) {
  return BY_KEY[String(key || '').trim()]?.codigo || ''
}

export function emptyNovedadRow(partial = {}) {
  return {
    rrhh_trabajador_id: null,
    nombre: '',
    documento_tipo: 'CC',
    documento_numero: '',
    cargo: '',
    subcontratista_id: null,
    subcontratista_nombre: '',
    estado: 'activo',
    tipo: TIPOS_NOVEDAD_PERSONAL[0].key,
    codigo: TIPOS_NOVEDAD_PERSONAL[0].codigo,
    observacion: '',
    origen: 'rrhh',
    ...partial,
  }
}

export function novedadRowFromRrhh(trab, partial = {}) {
  const nombre = nombreCompletoRrhh(trab)
  const tid = trab?.id != null ? Number(trab.id) : null
  const tipo = partial.tipo || TIPOS_NOVEDAD_PERSONAL[0].key
  return emptyNovedadRow({
    rrhh_trabajador_id: Number.isFinite(tid) ? tid : null,
    nombre,
    documento_tipo: String(trab?.tipo_documento || 'CC').toUpperCase(),
    documento_numero: soloDigitosDocumento(trab?.numero_documento),
    cargo: normalizarCargoNombrePropio(trab?.cargo_aspira || trab?.cargo || ''),
    subcontratista_id: trab?.empresa_subcontratista_id ?? null,
    subcontratista_nombre: String(trab?.empresa_nombre || '').trim(),
    estado: normalizeEstadoRrhh(trab?.estado),
    tipo,
    codigo: codigoTipoNovedad(tipo),
    origen: 'rrhh',
    ...partial,
  })
}

export function novedadesFromEntrada(entrada) {
  const raw = entrada?.novedades_personal
  if (!Array.isArray(raw)) return []
  return raw
    .filter((r) => r && String(r.nombre || '').trim())
    .map((r) => {
      const tipo = String(r.tipo || '').trim() || TIPOS_NOVEDAD_PERSONAL[0].key
      return emptyNovedadRow({
        ...r,
        tipo,
        codigo: r.codigo || codigoTipoNovedad(tipo),
      })
    })
}

export function novedadesParaPayload(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => String(r?.nombre || '').trim())
    .map((r) => {
      const tipo = String(r.tipo || '').trim()
      return {
        rrhh_trabajador_id: r.rrhh_trabajador_id ?? null,
        nombre: String(r.nombre || '').trim(),
        documento_tipo: String(r.documento_tipo || 'CC').toUpperCase(),
        documento_numero: soloDigitosDocumento(r.documento_numero),
        cargo: String(r.cargo || '').trim(),
        subcontratista_id: r.subcontratista_id ?? null,
        subcontratista_nombre: String(r.subcontratista_nombre || '').trim(),
        estado: String(r.estado || 'activo').toLowerCase(),
        tipo,
        codigo: codigoTipoNovedad(tipo),
        observacion: String(r.observacion || '').trim(),
        origen: r.origen || 'rrhh',
      }
    })
}

/** True si la persona ya está en asistencia (o en novedades). */
export function personaEnLista(row, lista) {
  const key = claveAsistenciaPersona(row)
  if (!key) return false
  return (Array.isArray(lista) ? lista : []).some((r) => claveAsistenciaPersona(r) === key)
}

export function validarNovedadDraft(draft, { asistencia = [], novedades = [] } = {}) {
  if (!String(draft?.nombre || '').trim()) {
    return 'Seleccione un colaborador.'
  }
  if (!String(draft?.tipo || '').trim()) {
    return 'Seleccione el tipo de novedad.'
  }
  if (String(draft.tipo) === 'otro' && !String(draft.observacion || '').trim()) {
    return MSG_OTRO_OBLIGATORIO
  }
  if (personaEnLista(draft, asistencia)) {
    return MSG_DUPLICADO_NOVEDAD
  }
  if (personaEnLista(draft, novedades)) {
    return 'Este colaborador ya tiene una novedad ese día.'
  }
  return null
}

export function leyendaNovedadesTexto() {
  return TIPOS_NOVEDAD_PERSONAL.map((t) => `${t.codigo}: ${t.label}`).join(' · ')
}
