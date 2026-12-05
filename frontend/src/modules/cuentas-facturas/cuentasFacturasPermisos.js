import { esDesarrolladorUsuario, permisoFuncionContrato } from '../../utils/permisosContrato.js'

const TODOS = {
  ver: true,
  crear: true,
  editar: true,
  validar: true,
  eliminar: true,
  exportar: true,
}

function norm(txt) {
  return String(txt || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
}

export function esCargoAdministradorCuentas(usuario) {
  return norm(usuario?.cargo_nombre || usuario?.cargo || '') === 'administrador'
}

export function accesoCuentasFacturas(usuario, contratoId) {
  if (esDesarrolladorUsuario(usuario)) {
    return { ...TODOS, puedeEntrar: true, accesoTotal: true, cargoAdministrador: false }
  }
  const p = permisoFuncionContrato(usuario, 'cuentas y facturas', contratoId)
    || permisoFuncionContrato(usuario, 'Cuentas y Facturas', contratoId)
  const admin = esCargoAdministradorCuentas(usuario)
  const flags = {
    ver: !!p?.ver || admin,
    crear: !!p?.crear,
    editar: !!p?.editar,
    validar: !!p?.validar,
    eliminar: !!p?.eliminar,
    exportar: !!p?.exportar,
  }
  return { ...flags, puedeEntrar: flags.ver, accesoTotal: false, cargoAdministrador: admin }
}
