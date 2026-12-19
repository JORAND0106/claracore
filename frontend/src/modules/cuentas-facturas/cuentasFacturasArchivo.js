const LADO = 2200
const CALIDAD = 0.84

export function esImagenArchivo(file) {
  const tipo = String(file?.type || '')
  const nombre = String(file?.name || '').toLowerCase()
  return tipo.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/.test(nombre)
}

export function esPdfArchivo(file) {
  const nombre = String(file?.name || '').toLowerCase()
  return nombre.endsWith('.pdf') || String(file?.type || '') === 'application/pdf'
}

export async function optimizarArchivo(file) {
  if (!file || esPdfArchivo(file) || !esImagenArchivo(file)) return file
  if (typeof createImageBitmap !== 'function' && typeof document === 'undefined') return file
  try {
    const bitmap = await createImageBitmap(file)
    const mayor = Math.max(bitmap.width, bitmap.height)
    if (mayor <= LADO && file.size <= 900_000) {
      bitmap.close?.()
      return file
    }
    const escala = mayor > LADO ? LADO / mayor : 1
    const ancho = Math.max(1, Math.round(bitmap.width * escala))
    const alto = Math.max(1, Math.round(bitmap.height * escala))
    const canvas = document.createElement('canvas')
    canvas.width = ancho
    canvas.height = alto
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, ancho, alto)
    ctx.drawImage(bitmap, 0, 0, ancho, alto)
    bitmap.close?.()
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', CALIDAD))
    if (!blob || (blob.size >= file.size && mayor <= LADO)) return file
    const base = String(file.name || 'imagen').replace(/\.[^.]+$/, '') || 'imagen'
    return new File([blob], `${base}.jpg`, { type: 'image/jpeg', lastModified: Date.now() })
  } catch {
    return file
  }
}

export function estadoSubida(linea) {
  const piezas = [linea?.subida, ...Object.values(linea?.anexosSubida || {}), ...(linea?.soportesSubida || [])]
  if (piezas.some((item) => item === 'error')) return 'error'
  if (piezas.some((item) => item === 'subiendo')) return 'subiendo'
  if (linea?.archivoRef?.blob) return 'listo'
  return ''
}
