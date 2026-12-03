/**
 * Combinación canónica de capas de validación SicoeObra:
 * - mismo nivel → OR (suma de estados)
 * - niveles distintos → AND (cruce)
 */

const CAMPO_POR_NIVEL = {
  1: 'nivel1_estado',
  2: 'nivel2_estado',
  3: 'nivel3_estado',
  4: 'nivel4_estado',
  5: 'nivel5_estado',
  6: 'nivel6_estado',
}

export function sicoeCampoValidacionDeCapa(capa) {
  if (!capa || typeof capa !== 'object') return null
  const campo = capa.campo
  if (
    campo === 'nivel1_estado'
    || campo === 'nivel2_estado'
    || campo === 'nivel3_estado'
    || campo === 'nivel4_estado'
    || campo === 'nivel5_estado'
    || campo === 'nivel6_estado'
  ) {
    return String(campo)
  }
  if (capa.nivel != null && capa.nivel !== '') {
    const n = parseInt(capa.nivel, 10)
    if (Number.isFinite(n) && CAMPO_POR_NIVEL[n]) return CAMPO_POR_NIVEL[n]
  }
  return null
}

function _normEstado(est) {
  const s = String(est || '').trim()
  const m = {
    Aprobados: 'Aprobado',
    Pendientes: 'Pendiente',
    Rechazados: 'Rechazado',
    'No Revisados': 'No Revisado',
  }
  return m[s] || s
}

/** Agrupa capas por campo de nivel, conservando orden. */
export function sicoeAgruparCapasPorCampo(capas) {
  const map = new Map()
  for (const c of capas || []) {
    const est = String(c?.estado || '').trim()
    if (!est) continue
    const fld = sicoeCampoValidacionDeCapa(c)
    if (!fld) continue
    if (!map.has(fld)) map.set(fld, [])
    map.get(fld).push(c)
  }
  return [...map.entries()]
}

/**
 * Texto institucional: "Nivel 4 · …: Aprobado o No Revisado".
 * Grupos de distinto nivel se unen con " · ".
 */
export function sicoeResumenCapasValidacion(capas, encPorNivel = {}) {
  const groups = sicoeAgruparCapasPorCampo(capas)
  if (!groups.length) return ''
  const partes = []
  for (const [_fld, group] of groups) {
    const c0 = group[0]
    let label = 'Validación'
    if (c0?.nivel != null && c0.nivel !== '') {
      const n = parseInt(c0.nivel, 10)
      label = encPorNivel[n] || `Nivel ${n}`
    } else if (c0?.cargo_nombre) {
      label = String(c0.cargo_nombre)
    }
    const estados = []
    const seen = new Set()
    for (const c of group) {
      const e = _normEstado(c?.estado)
      if (!e || seen.has(e)) continue
      seen.add(e)
      estados.push(e)
    }
    if (!estados.length) continue
    if (estados.length === 1) partes.push(`${label}: ${estados[0]}`)
    else partes.push(`${label}: ${estados.join(' o ')}`)
  }
  return partes.join(' · ')
}

/** True si el registro cumple OR-dentro / AND-entre niveles. */
export function sicoeRegistroCumpleCapasAgrupadas(reg, capas, cumpleUnaCapa) {
  const groups = sicoeAgruparCapasPorCampo(capas)
  if (!groups.length) return true
  for (const [_fld, group] of groups) {
    if (!group.some((c) => cumpleUnaCapa(reg, c))) return false
  }
  return true
}
