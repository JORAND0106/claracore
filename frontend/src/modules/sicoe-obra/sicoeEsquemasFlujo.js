/**
 * Orquestación pura del flujo esquemas-del-reporte (C-OUT-14 / C-OUT-18).
 * Separada del modal para prueba de punta a punta sin React.
 */
import {
  buildEsquemaHistorialEntrada,
  listarEsquemasDelReporte,
  planificarActualizacionVersionEsquema,
  planificarAsignacionEsquema,
} from './sicoeEsquemasReporte.js'
import { mergeEsquemasLista, pickEscenaMasFresca } from './sicoeEsquemasSinAsignar.js'

export { pickEscenaMasFresca }

/** ¿La escena tiene dibujo/sólidos/cálculos? */
export function escenaTieneContenido(scene) {
  if (!scene || typeof scene !== 'object') return false
  const nO = Array.isArray(scene.objects) ? scene.objects.length : 0
  const nS = Array.isArray(scene.solids3d) ? scene.solids3d.length : 0
  const nSold = Array.isArray(scene.solids) ? scene.solids.length : 0
  const nC = Array.isArray(scene.volumeCalcs) ? scene.volumeCalcs.length : 0
  const nD = Array.isArray(scene.despieceSchedules) ? scene.despieceSchedules.length : 0
  return (nO + nS + nSold + nC + nD) > 0
}

/**
 * Escena editable: gana la del editor si trae contenido.
 * Nunca pisa una escena previa con contenido por una vacía (C-OUT-18 / no pérdida).
 */
export function resolverEscenaGuardado(extras, sceneFallback = null) {
  const fromEditor = extras?.scene || extras?.esquema_scene || null
  if (escenaTieneContenido(fromEditor)) return fromEditor
  if (escenaTieneContenido(sceneFallback)) return sceneFallback
  return fromEditor || sceneFallback || null
}

/**
 * Aviso breve para pantalla. El detalle técnico no se muestra.
 * @param {unknown} err
 * @param {'guardar'|'asignar'|'editar'} accion
 */
export function mensajeErrorEsquemaUsuario(err, accion = 'asignar') {
  const raw = String(err?.message || err || '').trim()
  if (/seleccione al menos/i.test(raw)) return 'Seleccione al menos un registro'
  if (/no hay cambios de asignación/i.test(raw)) return 'No hay cambios de asignación'
  if (accion === 'guardar' || accion === 'editar') {
    return 'No se pudo guardar el esquema'
  }
  return 'No se pudo asignar el esquema'
}

/** Entrada de historial desde fila de lista (asignado o Sin asignar). */
export function entradaDesdeFilaLista(row, reporteId = null) {
  if (!row) return null
  const url = row.url || row.thumb || row.entrada?.url
  if (!url) return null
  return buildEsquemaHistorialEntrada({
    url,
    numero: row.numero ?? row.entrada?.numero ?? null,
    nombre: row.nombre || row.entrada?.nombre || 'Esquema',
    esquemaId: row.esquema_id || row.entrada?.esquema_id,
    scene: row.scene || row.entrada?.scene || row.entrada?.esquema_scene || null,
    reporteId,
    fuente: row.fuente || row.entrada?.fuente || null,
    dibujoReporte: !!(row.dibujo_reporte || row.entrada?.dibujo_reporte
      || row.fuente === 'dibujo_reporte' || row.entrada?.fuente === 'dibujo_reporte'),
  })
}

/**
 * ¿Hace falta volver a subir PNG? Solo si no hay URL canónica aún.
 * Nunca exige data URI si ya hay entrada.url (asignar / reasignar).
 */
export function necesitaReuploadPng(entrada) {
  return !(entrada && entrada.url)
}

/** El body de patch de esquema no debe tocar cantidades. */
export function patchSoloCamposGrafico(body) {
  if (!body || typeof body !== 'object') return false
  const prohibidos = [
    'cantidad_total', 'cantidad', 'longitud', 'ancho', 'espesor',
    'item', 'codigo_item', 'valor_unitario', 'valor_total',
  ]
  return !prohibidos.some((k) => Object.prototype.hasOwnProperty.call(body, k))
}

/**
 * Simula el flujo punta a punta en memoria (sin red).
 * Usado por la prueba automática de despliegue.
 *
 * @returns {{
 *   ok: boolean,
 *   lista: object[],
 *   patchesAsignar: object[],
 *   patchesEditar: object[],
 *   patchesReasignar: object[],
 *   sceneReabierta: object|null,
 *   log: Array<{ accion: string, antes?: any, despues?: any }>,
 *   error?: string,
 * }}
 */
export function simularFlujoEsquemasE2E({
  registrosIniciales,
  isSellado = () => false,
  reporteId = 57,
} = {}) {
  const log = []
  let regs = (registrosIniciales || []).map((r) => ({
    ...r,
    graficos_historial: Array.isArray(r.graficos_historial)
      ? r.graficos_historial.map((g) => ({ ...g }))
      : [],
  }))
  let sinAsignar = []
  let durables = []

  const snapshotRegs = () => regs.map((r) => ({
    id: r.id,
    numero_registro: r.numero_registro,
    cantidad_total: r.cantidad_total,
    graficos_historial: (r.graficos_historial || []).map((g) => ({ ...g })),
  }))

  try {
    // 1) Crear + Guardar → Sin asignar (independiente de asignación)
    const sceneV1 = {
      v: 1,
      solids: [{ id: 's1', height: 0.63 }],
      objects: [{ id: 'o1', type: 'polyline' }],
    }
    const entradaNueva = buildEsquemaHistorialEntrada({
      url: 'https://cdn/e2e-nuevo.png',
      numero: 174,
      nombre: 'Esquema E2E',
      esquemaId: 'esq-e2e-174',
      scene: sceneV1,
      reporteId,
    })
    sinAsignar = [{
      esquema_id: entradaNueva.esquema_id,
      numero: entradaNueva.numero,
      nombre: entradaNueva.nombre,
      url: entradaNueva.url,
      scene: sceneV1,
      entrada: { ...entradaNueva },
      updatedAt: Date.now(),
    }]
    // Persistencia servidor (so_esquemas) en paralelo al IndexedDB local.
    durables = [{
      esquema_id: entradaNueva.esquema_id,
      numero: entradaNueva.numero,
      nombre: entradaNueva.nombre,
      url: entradaNueva.url,
      scene: sceneV1,
      registros: [],
      sinAsignar: true,
      fuente: 'so_esquemas',
    }]
    log.push({ accion: 'guardar_sin_asignar', despues: { esquema_id: entradaNueva.esquema_id, scene: sceneV1 } })

    let lista = mergeEsquemasLista(listarEsquemasDelReporte(regs, isSellado), sinAsignar, durables)
    const filaSin = lista.find((x) => x.esquema_id === 'esq-e2e-174')
    if (!filaSin?.sinAsignar) throw new Error('Tras Guardar debe aparecer Sin asignar')
    const listaTrasGuardar = [...lista]

    // 1b) Reabrir en otro dispositivo / IndexedDB vacío: solo durables servidor.
    const listaSoloDurable = mergeEsquemasLista(
      listarEsquemasDelReporte(regs, isSellado),
      [],
      durables,
    )
    if (!listaSoloDurable.some((x) => x.esquema_id === 'esq-e2e-174')) {
      throw new Error('Tras Guardar el esquema debe aparecer al reabrir solo con so_esquemas')
    }

    // 2) Asignar a sellados + no sellados
    const idsAsignar = regs.map((r) => r.id)
    const antesAsignar = snapshotRegs()
    const { patches: patchesAsignar } = planificarAsignacionEsquema({
      registros: regs,
      entrada: entradaNueva,
      idsDeseados: idsAsignar,
      isSellado,
    })
    if (!patchesAsignar.length) throw new Error('Asignar debe producir patches')
    for (const p of patchesAsignar) {
      if (!patchSoloCamposGrafico(p.body)) throw new Error('Patch tocó cantidades')
      regs = regs.map((r) => (String(r.id) === String(p.registro.id)
        ? { ...r, ...p.body }
        : r))
    }
    sinAsignar = []
    durables = durables.map((d) => ({
      ...d,
      sinAsignar: false,
      registros: regs.map((r) => ({
        id: r.id,
        numero_registro: r.numero_registro,
        sellado: !!isSellado(r),
        url: d.url,
      })),
    }))
    log.push({
      accion: 'asignar',
      antes: antesAsignar,
      despues: snapshotRegs(),
    })

    lista = mergeEsquemasLista(listarEsquemasDelReporte(regs, isSellado), sinAsignar, durables)
    const filaAsig = lista.find((x) => x.esquema_id === 'esq-e2e-174')
    if (!filaAsig || filaAsig.sinAsignar) throw new Error('Tras asignar no debe ser Sin asignar')
    if ((filaAsig.registros || []).length !== regs.length) {
      throw new Error('Lista no refleja todos los registros asignados')
    }

    // 3) Cerrar / reabrir reporte → contenido intacto (historial + durables)
    const sceneReabierta = filaAsig.scene
    if (sceneReabierta?.solids?.[0]?.height !== 0.63) {
      throw new Error('Al reabrir falta el contenido guardado')
    }
    log.push({ accion: 'reabrir', despues: { scene: sceneReabierta } })
    // 4) Editar (cambiar extrusión) + Guardar
    const sceneV2 = {
      v: 2,
      solids: [{ id: 's1', height: 1.25 }, { id: 's2', height: 0.4 }],
      objects: sceneV1.objects,
    }
    const entradaV2 = buildEsquemaHistorialEntrada({
      url: 'https://cdn/e2e-v2.png',
      numero: 174,
      nombre: 'Esquema E2E',
      esquemaId: 'esq-e2e-174',
      scene: resolverEscenaGuardado({ scene: sceneV2 }, filaAsig.scene),
      reporteId,
    })
    if (entradaV2.scene?.solids?.[0]?.height !== 1.25) {
      throw new Error('Escena de edición no prevaleció sobre la anterior')
    }
    const antesEditar = snapshotRegs()
    const { patches: patchesEditar } = planificarActualizacionVersionEsquema({
      registros: regs,
      entradaNueva: entradaV2,
      isSellado,
    })
    for (const p of patchesEditar) {
      if (!patchSoloCamposGrafico(p.body)) throw new Error('Edición tocó cantidades')
      regs = regs.map((r) => (String(r.id) === String(p.registro.id)
        ? { ...r, ...p.body }
        : r))
    }
    log.push({ accion: 'editar_guardar', antes: antesEditar, despues: snapshotRegs() })

    durables = durables.map((d) => ({
      ...d,
      url: entradaV2.url,
      scene: entradaV2.scene,
      nombre: entradaV2.nombre,
      updated_at: new Date().toISOString(),
    }))
    lista = mergeEsquemasLista(listarEsquemasDelReporte(regs, isSellado), sinAsignar, durables)
    const filaEdit = lista.find((x) => x.esquema_id === 'esq-e2e-174')
    if (filaEdit?.scene?.solids?.[0]?.height !== 1.25) {
      throw new Error('Tras editar la lista no tiene la escena nueva')
    }
    // 4b) Regresión (#1275): durable STALE no debe pisar la edición al reabrir.
    const durablesStale = durables.map((d) => ({
      ...d,
      url: 'https://cdn/e2e-nuevo.png',
      scene: sceneV1,
      nombre: 'Esquema E2E viejo',
      updated_at: '2020-01-01T00:00:00.000Z',
    }))
    const listaTrasEditarReabrir = mergeEsquemasLista(
      listarEsquemasDelReporte(regs, isSellado),
      [],
      durablesStale,
    )
    const filaReabrirEdit = listaTrasEditarReabrir.find((x) => x.esquema_id === 'esq-e2e-174')
    if (filaReabrirEdit?.scene?.solids?.[0]?.height !== 1.25) {
      throw new Error('Al reabrir, la edición debe prevalecer sobre durable stale')
    }
    if (filaReabrirEdit?.url !== 'https://cdn/e2e-v2.png') {
      throw new Error('Al reabrir, la URL editada debe prevalecer sobre durable stale')
    }
    // Sin asignar: IDB fresco + durable stale → edición visible
    const idbEdit = [{
      esquema_id: 'esq-e2e-174',
      numero: 174,
      nombre: 'Esquema E2E editado',
      url: 'https://cdn/e2e-v2.png',
      scene: sceneV2,
      updatedAt: Date.now(),
      entrada: { ...entradaV2 },
    }]
    const listaIdbVsDurable = mergeEsquemasLista([], idbEdit, durablesStale)
    if (listaIdbVsDurable.find((x) => x.esquema_id === 'esq-e2e-174')?.scene?.solids?.[0]?.height !== 1.25) {
      throw new Error('IndexedDB fresco debe ganar a durable stale (Sin asignar)')
    }
    log.push({
      accion: 'reabrir_tras_editar',
      despues: {
        height: filaReabrirEdit?.scene?.solids?.[0]?.height,
        url: filaReabrirEdit?.url,
        nombre: filaReabrirEdit?.nombre,
      },
    })

    // 5) Cambiar asignación: quitar el último registro
    const idsRe = regs.slice(0, -1).map((r) => r.id)
    const quitado = regs[regs.length - 1]
    const antesRe = snapshotRegs()
    const { patches: patchesReasignar } = planificarAsignacionEsquema({
      registros: regs,
      entrada: entradaDesdeFilaLista(filaEdit, reporteId),
      idsDeseados: idsRe,
      isSellado,
    })
    for (const p of patchesReasignar) {
      if (!patchSoloCamposGrafico(p.body)) throw new Error('Reasignar tocó cantidades')
      regs = regs.map((r) => (String(r.id) === String(p.registro.id)
        ? { ...r, ...p.body }
        : r))
    }
    durables = durables.map((d) => ({
      ...d,
      sinAsignar: false,
      registros: regs
        .filter((r) => idsRe.some((id) => String(id) === String(r.id)))
        .map((r) => ({
          id: r.id,
          numero_registro: r.numero_registro,
          sellado: !!isSellado(r),
          url: d.url,
        })),
    }))
    log.push({
      accion: 'reasignar',
      antes: antesRe,
      despues: snapshotRegs(),
      quitado: quitado?.numero_registro,
    })

    lista = mergeEsquemasLista(listarEsquemasDelReporte(regs, isSellado), sinAsignar, durables)
    const filaFinal = lista.find((x) => x.esquema_id === 'esq-e2e-174')
    const nums = (filaFinal?.registros || []).map((r) => r.numero_registro)
    if (nums.includes(quitado.numero_registro)) {
      throw new Error('El registro desasignado sigue en la lista')
    }

    // 6) Desasignar de TODOS → Sin asignar (esquema NO se borra)
    const entradaFinal = entradaDesdeFilaLista(filaFinal, reporteId)
    const antesTodos = snapshotRegs()
    const { patches: patchesSinTodos } = planificarAsignacionEsquema({
      registros: regs,
      entrada: entradaFinal,
      idsDeseados: [],
      isSellado,
    })
    for (const p of patchesSinTodos) {
      if (!patchSoloCamposGrafico(p.body)) throw new Error('Desasignar todos tocó cantidades')
      regs = regs.map((r) => (String(r.id) === String(p.registro.id)
        ? { ...r, ...p.body }
        : r))
    }
    sinAsignar = [{
      esquema_id: entradaFinal.esquema_id,
      numero: entradaFinal.numero,
      nombre: entradaFinal.nombre,
      url: entradaFinal.url,
      scene: entradaFinal.scene,
      entrada: { ...entradaFinal },
      updatedAt: Date.now(),
    }]
    durables = durables.map((d) => ({
      ...d,
      sinAsignar: true,
      registros: [],
      url: entradaFinal.url,
      scene: entradaFinal.scene,
    }))
    log.push({ accion: 'desasignar_todos_sin_asignar', antes: antesTodos, despues: snapshotRegs() })
    // Reabrir sin IndexedDB: durables bastan para no perder el esquema.
    lista = mergeEsquemasLista(listarEsquemasDelReporte(regs, isSellado), [], durables)
    const filaHuerfana = lista.find((x) => x.esquema_id === 'esq-e2e-174')
    if (!filaHuerfana?.sinAsignar) {
      throw new Error('Tras quitar de todos debe quedar Sin asignar (no borrarse)')
    }
    if (!(filaHuerfana.scene || filaHuerfana.url)) {
      throw new Error('Sin asignar perdió dibujo/escena')
    }

    // Cantidades intactas
    for (const r of regs) {
      const orig = (registrosIniciales || []).find((o) => String(o.id) === String(r.id))
      if (orig && orig.cantidad_total !== r.cantidad_total) {
        throw new Error('Cambió cantidad_total de un registro')
      }
    }

    return {
      ok: true,
      lista,
      listaTrasGuardar,
      listaTrasEditarReabrir,
      patchesAsignar,
      patchesEditar,
      patchesReasignar,
      patchesSinTodos,
      sceneReabierta: filaHuerfana?.scene || filaFinal?.scene || null,
      sceneTrasEditar: filaReabrirEdit?.scene || null,
      log,
    }
  } catch (e) {
    return {
      ok: false,
      lista: [],
      patchesAsignar: [],
      patchesEditar: [],
      patchesReasignar: [],
      sceneReabierta: null,
      log,
      error: e?.message || String(e),
    }
  }
}
