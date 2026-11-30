/**
 * Etiqueta canónica de corte de subcontratista.
 * Siempre "Corte No. X" con el consecutivo real; nunca el id interno.
 */

export function sicoeFmtCorteNo(consecutivo, { empty = 'Sin Corte' } = {}) {
  if (consecutivo == null || consecutivo === '') return empty
  const n = Number(consecutivo)
  if (!Number.isFinite(n) || n <= 0) return empty
  return `Corte No. ${n}`
}

export function sicoeCorteTooltipPeriodo(corte) {
  if (!corte) return ''
  const fi = String(corte.fecha_inicio || '').slice(0, 10)
  const ff = String(corte.fecha_fin || '').slice(0, 10)
  if (!fi && !ff) return ''
  if (fi && ff) return `${fi} – ${ff}`
  return fi || ff
}

/**
 * Resuelve el número real (consecutivo) para mostrar.
 * Nunca devuelve el id interno.
 */
export function sicoeCorteNumeroDeRegistro({
  registro = null,
  reporte = null,
  listaCortes = [],
} = {}) {
  const cid = registro?.corte_id
  if (cid != null && String(cid).trim() !== '') {
    const found = (listaCortes || []).find((c) => String(c?.id) === String(cid))
    if (found?.consecutivo != null && found.consecutivo !== '') {
      return Number(found.consecutivo)
    }
    // Preferir número ya enriquecido en el registro.
    if (registro?.corte_numero != null && registro.corte_numero !== '') {
      return Number(registro.corte_numero)
    }
    return null
  }
  if (reporte?.corte_numero != null && reporte.corte_numero !== '') {
    return Number(reporte.corte_numero)
  }
  return null
}

/** YYYY-MM-DD local. */
export function sicoeFechaIsoLocal(d = new Date()) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/**
 * Corte cuyo período contiene la fecha. Si varios, el de menor consecutivo.
 * No crea cortes.
 */
export function sicoeElegirCortePorFecha(cortes, fechaIso) {
  const list = Array.isArray(cortes) ? cortes : []
  const day = String(fechaIso || '').slice(0, 10)
  if (!day || !list.length) return null
  const match = list.filter((c) => {
    const fi = String(c?.fecha_inicio || '').slice(0, 10)
    const ff = String(c?.fecha_fin || '').slice(0, 10)
    if (!fi || !ff) return false
    return fi <= day && ff >= day
  })
  if (!match.length) return null
  return [...match].sort(
    (a, b) => Number(a?.consecutivo || 0) - Number(b?.consecutivo || 0),
  )[0]
}
