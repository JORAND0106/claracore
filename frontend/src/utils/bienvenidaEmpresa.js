import { esDesarrolladorUsuario } from './permisosContrato.js'

/** Decide si el ingreso debe mostrar la bienvenida de empresa. */
export function debeMostrarBienvenidaEmpresa(payload, usuario) {
  if (!payload || payload.mostrar !== true) return false
  if (!usuario) return false
  if (esDesarrolladorUsuario(usuario)) return false
  const contratos = Array.isArray(payload.contratos) ? payload.contratos : []
  return contratos.length > 0 && Boolean(payload.empresa && payload.empresa.nombre)
}

/** El Desarrollador ve la lista de empresas solo si el backend la autoriza. */
export function debeMostrarEmpresasDesarrollador(payload, usuario) {
  if (!payload || payload.mostrar !== true || payload.modo !== 'desarrollador') return false
  if (!usuario || !esDesarrolladorUsuario(usuario)) return false
  return Array.isArray(payload.empresas) && payload.empresas.length > 0
}
