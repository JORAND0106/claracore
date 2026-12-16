/**
 * Contrato de combinación de filtros SicoeObra (espejo del backend).
 * Todos los criterios se cruzan (AND). Capas: OR mismo nivel / AND entre niveles.
 */
import { sicoeRegistroCumpleCapasAgrupadas } from './sicoeCapasValidacionCombinacion.js'

function _normCap(s) {
  return String(s || '').trim().toLowerCase()
}

export function sicoeCapituloEfectivoCoincide(capituloEfectivo, capitulosFiltro) {
  const wanted = (capitulosFiltro || []).map((c) => String(c || '').trim()).filter(Boolean)
  if (!wanted.length) return true
  const ce = String(capituloEfectivo || '').trim()
  if (wanted.includes(ce)) return true
  const wn = new Set(wanted.map(_normCap))
  wn.delete('')
  return Boolean(ce) && wn.has(_normCap(ce))
}

export function sicoeFiltrarPorCapitulosEfectivos(regs, capitulosFiltro, capEfectivoFn) {
  const caps = (capitulosFiltro || []).map((c) => String(c || '').trim()).filter(Boolean)
  if (!caps.length) return [...(regs || [])]
  return (regs || []).filter((r) =>
    sicoeCapituloEfectivoCoincide(capEfectivoFn(r), caps),
  )
}

/**
 * Aplica AND de criterios puros sobre un universo de registros ya cargados.
 * `capEfectivoFn(reg)` debe devolver el capítulo efectivo del ítem.
 * `cumpleCapa(reg, capa)` opcional para capas de validación.
 */
export function sicoeAplicarFiltrosCombinados(regs, filtros = {}, {
  capEfectivoFn = (r) => String(r?.capitulo_efectivo || r?.capitulo || '').trim(),
  cumpleCapa = null,
} = {}) {
  let out = [...(regs || [])]
  const caps = Array.isArray(filtros.capitulos)
    ? filtros.capitulos
    : (filtros.capitulo ? [filtros.capitulo] : [])
  const items = Array.isArray(filtros.items)
    ? filtros.items
    : (filtros.item ? [filtros.item] : [])

  if (items.length) {
    const set = new Set(items.map((x) => String(x).trim()).filter(Boolean))
    out = out.filter((r) => set.has(String(r?.item_numero || '').trim()))
  }
  if (caps.length) {
    out = sicoeFiltrarPorCapitulosEfectivos(out, caps, capEfectivoFn)
  }
  if (filtros.acta_rpo_id != null) {
    const aid = Number(filtros.acta_rpo_id)
    out = out.filter((r) => Number(r?.acta_rpo_id) === aid)
  }
  if (filtros.editado_por_id != null) {
    const eid = Number(filtros.editado_por_id)
    out = out.filter((r) => Number(r?.editado_por_id) === eid)
  }
  const corteIds = Array.isArray(filtros.corte_ids)
    ? filtros.corte_ids.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0)
    : (filtros.corte_id != null ? [Number(filtros.corte_id)].filter((n) => Number.isFinite(n) && n > 0) : [])
  if (corteIds.length) {
    const set = new Set(corteIds)
    out = out.filter((r) => set.has(Number(r?.corte_id)))
  }
  if (Array.isArray(filtros.capas) && filtros.capas.length && typeof cumpleCapa === 'function') {
    out = out.filter((r) => sicoeRegistroCumpleCapasAgrupadas(r, filtros.capas, cumpleCapa))
  }
  return out
}
