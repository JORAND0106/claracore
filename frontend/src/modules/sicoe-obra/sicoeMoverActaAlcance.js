/**
 * Alcance al mover registros entre actas RPO.
 * Reutiliza el mapper de filtros de reasignar y añade criterios de grilla faltantes.
 */
import { sicoeBundleToReasignarPayload } from './sicoeMoverReasignarPayload.js'
import {
  sicoeBundleTieneCriteriosUsuario,
  sicoeFiltroSnapshot,
  sicoeFiltroValoresLista,
  sicoeFiltroDef,
  sicoeFSicoeToFiltros,
} from './sicoeFiltroCatalogo.js'

export const ALCANCE_TODA_ACTA = 'toda_acta'
export const ALCANCE_SOLO_FILTRADO = 'solo_filtrado'

function strVal(v) {
  return String(v ?? '').trim()
}

/** True si los criterios del usuario son solo el acta (ambas opciones equivalen). */
export function sicoeFiltrosSoloActaActiva(bundle) {
  const snap = sicoeFiltroSnapshot(bundle || {})
  const f = sicoeFSicoeToFiltros(snap.fSicoe)
  const keysActas = new Set(['acta_rpo', 'actas'])
  const catalogoKeys = Object.keys(f || {}).filter((k) => {
    if (k.startsWith('_')) return false
    if (k === 'pendiente_item') return false
    const v = f[k]
    if (v === '' || v == null || v === false) return false
    if (Array.isArray(v) && v.length === 0) return false
    if (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) return false
    return true
  })
  const extraCatalogo = catalogoKeys.filter((k) => !keysActas.has(k))
  const tieneChips = Array.isArray(snap.itemsChips) && snap.itemsChips.some((x) => String(x || '').trim())
  const tieneCapas = Array.isArray(snap.capasValidacion) && snap.capasValidacion.length > 0
  const tieneRefinar = !!(strVal(snap.q_observacion) || strVal(snap.q_nodo))
  const tienePanelCaps = Array.isArray(snap.panelCapitulos) && snap.panelCapitulos.length > 0
  if (tieneChips || tieneCapas || tieneRefinar || tienePanelCaps) return false
  if (extraCatalogo.length > 0) return false
  // Solo acta / panel de actas (o sin filtros extra): equivalente a toda el acta.
  return true
}

export function sicoeBundleTieneFiltrosParaAlcance(bundle) {
  return sicoeBundleTieneCriteriosUsuario(bundle)
}

/**
 * Body de filtros para preview/resumen/ejecutar mover-entre-actas (solo_filtrado).
 */
export function sicoeBundleToMoverActaFiltroPayload(bundle) {
  const base = sicoeBundleToReasignarPayload(bundle)
  const snap = sicoeFiltroSnapshot(bundle || {})
  const fNorm = sicoeFSicoeToFiltros(snap.fSicoe)

  const editados = sicoeFiltroValoresLista(sicoeFiltroDef('editado_por'), fNorm)
    .map((x) => parseInt(String(x), 10))
    .filter((n) => Number.isFinite(n))
  if (editados.length) {
    base.editado_por_filtro = JSON.stringify(editados)
  }

  const cortes = sicoeFiltroValoresLista(sicoeFiltroDef('corte_id'), fNorm)
    .map((x) => parseInt(String(x), 10))
    .filter((n) => Number.isFinite(n) && n > 0)
  if (cortes.length) {
    base.cortes_filtro = JSON.stringify(cortes)
  }

  const competencia = strVal(fNorm.competencia)
  if (competencia) base.competencia = competencia

  const panelCaps = (snap.panelCapitulos || []).map((x) => strVal(x)).filter(Boolean)
  if (panelCaps.length > 1) {
    base.capitulos_filtro = JSON.stringify(panelCaps)
    base.capitulo = null
  } else if (panelCaps.length === 1) {
    base.capitulo = panelCaps[0]
    base.capitulos_filtro = null
  }

  const panelActas = (snap.panelActasRpo || [])
    .map((x) => parseInt(String(x), 10))
    .filter((n) => Number.isFinite(n))
  if (panelActas.length > 1) {
    base.actas_filtro = JSON.stringify(panelActas)
    base.acta_rpo = null
  } else if (panelActas.length === 1) {
    base.acta_rpo = panelActas[0]
    base.actas_filtro = null
  }

  return base
}

export function fmtValorMoverActa(n) {
  const v = Number(n)
  if (!Number.isFinite(v)) return '—'
  try {
    return new Intl.NumberFormat('es-CO', {
      style: 'currency',
      currency: 'COP',
      maximumFractionDigits: 0,
    }).format(v)
  } catch {
    return `$ ${Math.round(v).toLocaleString('es-CO')}`
  }
}

export function labelAlcanceMoverActa(alcance) {
  if (alcance === ALCANCE_SOLO_FILTRADO) return 'Solo lo filtrado'
  return 'Toda el acta'
}
