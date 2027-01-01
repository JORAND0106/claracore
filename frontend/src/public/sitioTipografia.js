export const NIVELES_TIPO = [
  { id: 'muy_pequeno', label: 'Muy pequeño' },
  { id: 'pequeno', label: 'Pequeño' },
  { id: 'mediano', label: 'Mediano' },
  { id: 'grande', label: 'Grande' },
  { id: 'muy_grande', label: 'Muy grande' },
]

export const CAMPOS_TIPO = [
  { id: 'marca', label: 'Marca de la portada' },
  { id: 'titular', label: 'Titular' },
  { id: 'frase', label: 'Frase descriptiva' },
  { id: 'seccion', label: 'Títulos de sección' },
  { id: 'contenido', label: 'Textos de contenido' },
  { id: 'tarjeta', label: 'Textos de tarjetas' },
]

export const TIPOGRAFIA_DEFAULT = {
  marca: 'grande',
  titular: 'pequeno',
  frase: 'pequeno',
  seccion: 'mediano',
  contenido: 'mediano',
  tarjeta: 'mediano',
}

const PX = {
  marca: { muy_pequeno: 52, pequeno: 68, mediano: 84, grande: 108, muy_grande: 132 },
  titular: { muy_pequeno: 16, pequeno: 20, mediano: 24, grande: 28, muy_grande: 32 },
  frase: { muy_pequeno: 14, pequeno: 16, mediano: 18, grande: 21, muy_grande: 24 },
  seccion: { muy_pequeno: 20, pequeno: 24, mediano: 30, grande: 36, muy_grande: 42 },
  contenido: { muy_pequeno: 14, pequeno: 16, mediano: 18, grande: 20, muy_grande: 22 },
  tarjeta: { muy_pequeno: 13, pequeno: 15, mediano: 17, grande: 19, muy_grande: 21 },
}

const LIMITE = {
  marca: [44, 148],
  titular: [15, 34],
  frase: [13, 26],
  seccion: [18, 44],
  contenido: [13, 24],
  tarjeta: [12, 22],
}

export function normalizarTipografia(valor) {
  const base = { ...TIPOGRAFIA_DEFAULT }
  const src = valor && typeof valor === 'object' ? valor : {}
  for (const campo of Object.keys(TIPOGRAFIA_DEFAULT)) {
    if (PX[campo][src[campo]]) base[campo] = src[campo]
  }
  return base
}

function multiplicadorPlataforma() {
  if (typeof document === 'undefined') return 1
  const body = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--cc-body')) || 18
  return Math.min(1.25, Math.max(0.82, body / 18))
}

export function estiloTipografia(valor) {
  const niveles = normalizarTipografia(valor)
  const mult = multiplicadorPlataforma()
  const estilo = {}
  for (const campo of Object.keys(PX)) {
    const [min, max] = LIMITE[campo]
    const px = Math.round(PX[campo][niveles[campo]] * mult)
    estilo[`--pi-tipo-${campo}`] = `${Math.min(max, Math.max(min, px))}px`
  }
  return estilo
}
