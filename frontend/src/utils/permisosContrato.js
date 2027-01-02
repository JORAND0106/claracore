/**
 * Resolución de permisos de matriz por contrato activo.
 * Prioridad: fila con contrato_id exacto → fila legacy (contrato_id null) → primera coincidencia.
 */

export function esDesarrolladorUsuario(usuario) {
  const norm = (txt) =>
    String(txt || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
      .replace(/\s+/g, ' ')
  const cargo = norm(usuario?.cargo_nombre || usuario?.cargo || '')
  const rol = norm(usuario?.rol_nombre || usuario?.rol || '')
  return cargo === 'desarrollador' || rol === 'desarrollador'
}

export function permisoFuncionContrato(usuario, nombreFuncion, contratoId) {
  const want = (nombreFuncion || '').toLowerCase().trim()
  const rows = (usuario?.permisos || []).filter(
    (p) => (p.funcion_nombre || '').toLowerCase().trim() === want,
  )
  if (!rows.length) return null
  const cid = Number(contratoId ?? usuario?.contrato_id)
  if (Number.isFinite(cid)) {
    const exact = rows.find((p) => Number(p.contrato_id) === cid)
    if (exact) return exact
    const legacy = rows.find((p) => p.contrato_id == null || p.contrato_id === '')
    if (legacy) return legacy
    // No reutilizar la matriz de otro contrato cuando se pidió uno concreto.
    return null
  }
  return rows[0]
}

export function tienePermisoAlgunaAccion(p) {
  return !!(p && (p.ver || p.crear || p.editar || p.eliminar || p.validar || p.exportar))
}

export function tienePermisoFlag(usuario, nombreFuncion, flag, contratoId) {
  if (esDesarrolladorUsuario(usuario)) return true
  const p = permisoFuncionContrato(usuario, nombreFuncion, contratoId)
  return !!(p && p[flag])
}

export function tienePermisoVer(usuario, nombreFuncion, contratoId) {
  return tienePermisoFlag(usuario, nombreFuncion, 'ver', contratoId)
}

/** Reporte de Cantidades: nombre exacto o parcial (histórico). */
export function permisoReporteCantidades(usuario, contratoId) {
  const cid = Number(contratoId ?? usuario?.contrato_id)
  const exact = permisoFuncionContrato(usuario, 'Reporte de Cantidades', cid)
    || permisoFuncionContrato(usuario, 'reporte de cantidades', cid)
  if (exact) return exact
  const fuzzy = (usuario?.permisos || []).filter((p) =>
    (p.funcion_nombre || '').toLowerCase().includes('reporte de cantidades'),
  )
  if (!fuzzy.length) return null
  if (Number.isFinite(cid)) {
    const scoped = fuzzy.find((p) => Number(p.contrato_id) === cid)
    if (scoped) return scoped
    const legacy = fuzzy.find((p) => p.contrato_id == null || p.contrato_id === '')
    if (legacy) return legacy
    return null
  }
  return fuzzy[0]
}

/** Recordatorio informe periódico: permiso «Reporte de Cantidades» → editar. */
export function usuarioPuedeEditarRegistrosSicoe(usuario, contratoId) {
  if (esDesarrolladorUsuario(usuario)) return true
  const p = permisoReporteCantidades(usuario, contratoId)
  return !!(p?.editar)
}

/** Creador con permiso Crear: puede editar dimensiones (no financieros). */
export function usuarioPuedeCrearRegistrosSicoe(usuario, contratoId) {
  if (esDesarrolladorUsuario(usuario)) return true
  const p = permisoReporteCantidades(usuario, contratoId)
  return !!(p?.crear)
}

function _normTxt(txt) {
  return String(txt || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')
}

/**
 * Roles/cargos excluidos del popup e informe semanal de validación.
 * Incluye «Operativo Gerencial» (pedido funcional) y «Contratista Gerencial»
 * (rol existente en plataforma que concentra el perfil gerencial).
 */
export function esRolExcluidoInformeValidacion(usuario) {
  const rol = _normTxt(usuario?.rol_nombre || usuario?.rol || '')
  const cargo = _normTxt(usuario?.cargo_nombre || usuario?.cargo || '')
  const excluded = ['operativo gerencial', 'contratista gerencial']
  return excluded.some((x) => rol.includes(x) || cargo.includes(x))
}

/**
 * Popup diario 9:00: permiso crear o editar reportes de cantidades
 * y sin rol Operativo/Contratista Gerencial.
 */
export function usuarioDebeVerInformePeriodicoPopup(usuario, contratoId) {
  if (esRolExcluidoInformeValidacion(usuario)) return false
  return (
    usuarioPuedeCrearRegistrosSicoe(usuario, contratoId)
    || usuarioPuedeEditarRegistrosSicoe(usuario, contratoId)
  )
}

/** Web Push: editar o validar SICOE, o cargo Administrador/Desarrollador. */
export function usuarioDebeSuscribirsePush(usuario, contratoId) {
  if (esDesarrolladorUsuario(usuario)) return true
  const norm = (txt) =>
    String(txt || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
  const cargo = norm(usuario?.cargo_nombre || usuario?.cargo || '')
  if (cargo === 'administrador') return true
  const p = permisoReporteCantidades(usuario, contratoId)
  return !!(p?.editar || p?.validar)
}

function _esFilaTopografia(p) {
  const n = (p?.funcion_nombre || '').toLowerCase().trim()
  const codigo = String(p?.funcion_codigo || p?.codigo || '').trim().toUpperCase()
  return n === 'topografía' || n === 'topografia' || codigo === 'TOPOGR'
}

/**
 * Matriz «Topografía» (código TOPOGR): exacto por contrato → legacy → null.
 * No reutiliza filas de otro contrato. Acepta nombre con/sin tilde y código TOPOGR.
 *
 * Importante: no depende de que el lote `_permisos_rows_para_cargo` traiga Topografía
 * mezclada con otras funciones; filtra solo filas Topografía del bag de sesión.
 */
export function permisoTopografia(usuario, contratoId) {
  const rows = (usuario?.permisos || []).filter(_esFilaTopografia)
  if (!rows.length) return null
  const cid = Number(contratoId ?? usuario?.contrato_id)
  if (Number.isFinite(cid)) {
    const exact = rows.find((p) => Number(p.contrato_id) === cid)
    if (exact) return exact
    const legacy = rows.find((p) => p.contrato_id == null || p.contrato_id === '')
    if (legacy) return legacy
    return null
  }
  return rows[0]
}

export function tienePermisoTopografiaFlag(usuario, flag, contratoId) {
  if (esDesarrolladorUsuario(usuario)) return true
  const p = permisoTopografia(usuario, contratoId)
  return !!(p && p[flag])
}

/** Paquete de flags para App.jsx → TopografiaMain (crear/editar vs validar). */
export function permisosTopografia(usuario, contratoId) {
  const cid = contratoId ?? usuario?.contrato_id
  return {
    ver: tienePermisoTopografiaFlag(usuario, 'ver', cid),
    crear: tienePermisoTopografiaFlag(usuario, 'crear', cid),
    editar: tienePermisoTopografiaFlag(usuario, 'editar', cid),
    eliminar: tienePermisoTopografiaFlag(usuario, 'eliminar', cid),
    validar: tienePermisoTopografiaFlag(usuario, 'validar', cid),
    exportar: tienePermisoTopografiaFlag(usuario, 'exportar', cid),
  }
}
