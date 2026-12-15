export const COLOR_POR_REGULARIZAR = '#f97316'
export const COLOR_POR_REGULARIZAR_TEXTO = '#7c2d12'

export function motivosPorRegularizarTexto(row) {
  const m = row?.por_regularizar_motivos
  if (Array.isArray(m)) return m.filter(Boolean).join(' · ')
  return String(m || '').trim()
}
