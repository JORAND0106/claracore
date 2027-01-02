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

/** Tamaño de referencia con la fuente Mediana de la plataforma. La marca se mide por el ancho del logo. */
export const BASE_TIPO = {
  marca: { muy_pequeno: 240, pequeno: 300, mediano: 360, grande: 420, muy_grande: 500 },
  titular: { muy_pequeno: 16, pequeno: 20, mediano: 24, grande: 28, muy_grande: 32 },
  frase: { muy_pequeno: 14, pequeno: 16, mediano: 18, grande: 21, muy_grande: 24 },
  seccion: { muy_pequeno: 20, pequeno: 24, mediano: 30, grande: 36, muy_grande: 42 },
  contenido: { muy_pequeno: 14, pequeno: 16, mediano: 18, grande: 20, muy_grande: 22 },
  tarjeta: { muy_pequeno: 13, pequeno: 15, mediano: 17, grande: 19, muy_grande: 21 },
}

export const LIMITE_TIPO = {
  marca: [200, 540],
  titular: [15, 36],
  frase: [13, 26],
  seccion: [18, 46],
  contenido: [13, 24],
  tarjeta: [12, 22],
}

export function normalizarTipografia(valor) {
  const base = { ...TIPOGRAFIA_DEFAULT }
  let src = valor
  if (typeof src === 'string') {
    try { src = JSON.parse(src) } catch { src = {} }
  }
  if (!src || typeof src !== 'object') return base
  for (const campo of Object.keys(TIPOGRAFIA_DEFAULT)) {
    if (BASE_TIPO[campo][src[campo]]) base[campo] = src[campo]
  }
  return base
}

/** Variables base. El CSS aplica el multiplicador de la plataforma, la escala móvil y los límites. */
export function estiloTipografia(valor) {
  const niveles = normalizarTipografia(valor)
  const estilo = {}
  for (const campo of Object.keys(BASE_TIPO)) {
    estilo[`--pi-base-${campo}`] = `${BASE_TIPO[campo][niveles[campo]]}px`
  }
  return estilo
}
