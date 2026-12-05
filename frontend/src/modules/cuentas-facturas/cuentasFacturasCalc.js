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
  return Math.round(n)
}

export function valorNeto(bruto, iva, retenciones, impuesto, otros) {
  return dinero(bruto) + dinero(iva) + dinero(impuesto) - dinero(retenciones) - dinero(otros)
}

export function hoyColombia(fecha = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(fecha)
}
