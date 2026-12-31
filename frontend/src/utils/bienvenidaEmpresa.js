/** Decide si el ingreso debe mostrar la bienvenida de empresa. */
export function debeMostrarBienvenidaEmpresa(payload, usuario) {
  if (!payload || payload.mostrar !== true) return false
  if (!usuario) return false
  const cargo = String(usuario.cargo_nombre || usuario.cargo || '').trim().toLowerCase()
  const rol = String(usuario.rol_nombre || usuario.rol || '').trim().toLowerCase()
  if (cargo === 'desarrollador' || rol === 'desarrollador' || Number(usuario.rol_id) === 1) return false
  const contratos = Array.isArray(payload.contratos) ? payload.contratos : []
  return contratos.length > 0 && Boolean(payload.empresa && payload.empresa.nombre)
}
