/**
 * Helpers de presentación — grilla «Por cantidades» (SicoeObra).
 * Tooltips, presencia de foto/gráfico y validación consolidada.
 */

export function registroTieneFoto(reg) {
  return !!String(reg?.foto_url || '').trim()
}

export function registroTieneGrafico(reg) {
  if (String(reg?.grafico_url || '').trim()) return true
  return Array.isArray(reg?.graficos_historial) && reg.graficos_historial.length > 0
}

function nivelesActivosOrdenados(nivelesActivos = [1, 2, 3]) {
  return [...(nivelesActivos || [])]
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n >= 1 && n <= 6)
    .sort((a, b) => a - b)
}

/**
 * Mayor nivel (entre activos del contrato) cuyo estado es Aprobado.
 * @returns {number|null}
 */
export function nivelMaximoAprobado(reg, nivelesActivos = [1, 2, 3]) {
  let max = null
  for (const n of nivelesActivosOrdenados(nivelesActivos)) {
    if (String(reg?.[`nivel${n}_estado`] || '').trim() === 'Aprobado') {
      max = n
    }
  }
  return max
}

/** Iniciales de persona (nombre completo) o ''. */
export function sicoeInicialesPersona(nombre) {
  const parts = String(nombre || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (!parts.length) return ''
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  const a = parts[0][0] || ''
  const b = parts[parts.length - 1][0] || ''
  return `${a}${b}`.toUpperCase()
}

/** Letra corta del estado de validación (A / P / R / NOC). */
export function sicoeInicialEstadoValidacion(estado) {
  const e = String(estado || '').trim()
  if (e === 'Aprobado') return 'A'
  if (e === 'Pendiente') return 'P'
  if (e === 'Rechazado') return 'R'
  if (e === 'No Objeto de Cobro') return 'NOC'
  return ''
}

/**
 * Etiqueta Niv. para subtabla consolidada: `N3 · LL` (persona o estado) + tooltip.
 * @returns {{ label: string, display: string, iniciales: string, estado: string, tooltip: string, nivel: number|null }}
 */
export function sicoeEtiquetaNivValidacion(reg, nivelesActivos = [1, 2, 3]) {
  const chip = chipValidacionNivel(reg, nivelesActivos)
  if (chip.nivel == null) {
    return {
      ...chip,
      iniciales: '',
      display: '—',
    }
  }
  const nombre =
    reg?.[`nivel${chip.nivel}_usuario_nombre`] ||
    reg?.[`nivel${chip.nivel}_por`] ||
    ''
  const iniciales =
    sicoeInicialesPersona(nombre) || sicoeInicialEstadoValidacion(chip.estado)
  const display = iniciales ? `${chip.label} · ${iniciales}` : chip.label
  const tipExtra = nombre ? ` · ${String(nombre).trim()}` : ''
  return {
    ...chip,
    iniciales,
    display,
    tooltip: `${chip.tooltip}${tipExtra}`,
  }
}

/**
 * Chip corto de validación para la grilla.
 * - Pendiente/Rechazado en un nivel → `N4` con color de ese estado (amarillo/rojo).
 * - Solo aprobados → `N3` verde (último nivel revisado/aprobado).
 * - Sin revisión → `—` gris.
 *
 * @returns {{ label: string, estado: string, tooltip: string, nivel: number|null }}
 */
export function chipValidacionNivel(reg, nivelesActivos = [1, 2, 3]) {
  const niveles = nivelesActivosOrdenados(nivelesActivos)
  let maxApr = null
  let alerta = null
  for (const n of niveles) {
    const est = String(reg?.[`nivel${n}_estado`] || '').trim() || 'No Revisado'
    if (est === 'Aprobado') {
      maxApr = n
    } else if (est === 'Pendiente' || est === 'Rechazado' || est === 'No Objeto de Cobro') {
      alerta = { nivel: n, estado: est }
    }
  }
  if (alerta) {
    return {
      nivel: alerta.nivel,
      label: `N${alerta.nivel}`,
      estado: alerta.estado,
      tooltip: `${alerta.estado} en N${alerta.nivel}`,
    }
  }
  if (maxApr != null) {
    return {
      nivel: maxApr,
      label: `N${maxApr}`,
      estado: 'Aprobado',
      tooltip: `Último nivel revisado: N${maxApr} (Aprobado)`,
    }
  }
  return {
    nivel: null,
    label: '—',
    estado: 'No Revisado',
    tooltip: 'Sin revisión',
  }
}

/**
 * Etiqueta larga (legacy / tooltips). Preferir `chipValidacionNivel` en la grilla.
 */
export function etiquetaValidacionConsolidada(reg, nivelesActivos = [1, 2, 3]) {
  const max = nivelMaximoAprobado(reg, nivelesActivos)
  if (max == null) return 'Sin aprobación'
  return `Aprobado hasta N${max}`
}

/** Texto completo para tooltip de ítem + descripción. */
export function textoItemDescripcion(reg) {
  const num = String(reg?.item_numero || '').trim()
  const desc = String(reg?.item_descripcion || '').trim()
  if (num && desc) return `${num} — ${desc}`
  return num || desc || '—'
}

/** Texto compacto visible (truncado vía CSS). */
export function textoItemCompacto(reg) {
  const num = String(reg?.item_numero || '').trim()
  const desc = String(reg?.item_descripcion || '').trim()
  if (num && desc) return `${num} · ${desc}`
  return num || desc || '—'
}

export function textoTramoTooltip(reg) {
  const tramo = String(reg?.tramo || '').trim()
  const infra = String(reg?.infraestructura || '').trim()
  if (tramo && infra) return `${tramo} · ${infra}`
  return tramo || infra || ''
}
