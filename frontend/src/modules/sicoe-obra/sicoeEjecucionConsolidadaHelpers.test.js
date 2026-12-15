import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  SICOE_EJEC_MODO_CAP_ITEM,
  SICOE_EJEC_MODO_TRAMO_CAP_ITEM,
  SICOE_EJEC_MODOS_AGRUPACION,
  sicoeClaveItemEjecucion,
  sicoeConstruirArbolEjecucion,
  sicoeContarValidacionItem,
  sicoeEjecModoAgrupacion,
  sicoeFilasExcelEjecucion,
  sicoeFmtAbscisasRegistro,
  sicoeFmtCostadoRegistro,
  sicoeRegistroCostoEfectivo,
} from './sicoeEjecucionConsolidadaHelpers.js'

describe('sicoeEjecucionConsolidadaHelpers', () => {
  it('mismo ítem en capítulos distintos queda separado', () => {
    const regs = [
      {
        id: 1,
        tramo: 'T1',
        capitulo: 'A',
        item_numero: '1.01',
        item_descripcion: 'Excavación',
        unidad: 'm3',
        cantidad_total: 10,
        vlr_unitario_listado: 1000,
        nivel1_estado: 'Aprobado',
        nivel2_estado: 'Aprobado',
        nivel3_estado: 'No Revisado',
        numero_reporte: 1,
        numero_registro: 1,
      },
      {
        id: 2,
        tramo: 'T1',
        capitulo: 'B',
        item_numero: '1.01',
        item_descripcion: 'Excavación B',
        unidad: 'm3',
        cantidad_total: 5,
        vlr_unitario_listado: 2000,
        nivel1_estado: 'Aprobado',
        nivel2_estado: 'Pendiente',
        nivel3_estado: 'No Revisado',
        numero_reporte: 1,
        numero_registro: 2,
      },
    ]
    const arbol = sicoeConstruirArbolEjecucion(regs, { nivelesActivos: [1, 2, 3] })
    assert.equal(arbol.tramos.length, 1)
    assert.equal(arbol.tramos[0].capitulos.length, 2)
    const capA = arbol.tramos[0].capitulos.find((c) => c.capitulo === 'A')
    const capB = arbol.tramos[0].capitulos.find((c) => c.capitulo === 'B')
    assert.equal(capA.items[0].vlr_unitario, 1000)
    assert.equal(capA.items[0].costo, 10000)
    assert.equal(capB.items[0].vlr_unitario, 2000)
    assert.equal(capB.items[0].costo, 10000)
    assert.equal(arbol.totalCosto, 20000)
  })

  it('subtotales de tramo suman capítulos', () => {
    const regs = [
      {
        id: 1, tramo: 'Norte', capitulo: 'I', item_numero: '2.1',
        cantidad_total: 2, vlr_unitario_listado: 500, unidad: 'm',
      },
      {
        id: 2, tramo: 'Norte', capitulo: 'II', item_numero: '3.1',
        cantidad_total: 3, vlr_unitario_listado: 100, unidad: 'm',
      },
    ]
    const arbol = sicoeConstruirArbolEjecucion(regs)
    assert.equal(arbol.tramos[0].costo, 1000 + 300)
    assert.equal(arbol.tramos[0].cantidad, 5)
  })

  it('conteo de validación por estado+nivel', () => {
    const regs = [
      { nivel1_estado: 'Aprobado', nivel2_estado: 'Aprobado', nivel3_estado: 'Aprobado' },
      { nivel1_estado: 'Aprobado', nivel2_estado: 'Pendiente', nivel3_estado: 'No Revisado' },
      { nivel1_estado: 'Aprobado', nivel2_estado: 'Pendiente', nivel3_estado: 'No Revisado' },
    ]
    const c = sicoeContarValidacionItem(regs, [1, 2, 3])
    assert.equal(c.total, 3)
    const pend = c.chips.find((x) => x.estado === 'Pendiente')
    assert.equal(pend.count, 2)
    assert.equal(pend.nivel, 2)
  })

  it('costo efectivo usa VU listado', () => {
    const { costo, cant, vu } = sicoeRegistroCostoEfectivo({
      cantidad_total: 10.555,
      vlr_unitario_listado: 1000,
    })
    assert.equal(vu, 1000)
    assert.equal(cant, 10.555)
    assert.equal(costo, 10560)
  })

  it('clave ítem distingue tramo+capítulo+código', () => {
    assert.notEqual(
      sicoeClaveItemEjecucion({ tramo: 'A', capitulo: '1', item_numero: '2.1' }),
      sicoeClaveItemEjecucion({ tramo: 'A', capitulo: '2', item_numero: '2.1' }),
    )
  })

  it('agrupa por capitulo_efectivo aunque el registro tenga otro capítulo', () => {
    const regs = [
      {
        id: 1,
        tramo: '8',
        capitulo: '3. OBRAS DE ARTE',
        capitulo_efectivo: '1. ACTIVIDADES PRELIMINARES',
        item_numero: 'NP-08',
        item_descripcion: 'EXCAVACIÓN',
        unidad: 'M3',
        cantidad_total: 5.62,
        vlr_unitario_listado: 222133,
      },
      {
        id: 2,
        tramo: '8',
        capitulo: '1. ACTIVIDADES PRELIMINARES',
        capitulo_efectivo: '1. ACTIVIDADES PRELIMINARES',
        item_numero: 'NP-08',
        unidad: 'M3',
        cantidad_total: 1,
        vlr_unitario_listado: 222133,
      },
    ]
    const arbol = sicoeConstruirArbolEjecucion(regs)
    assert.equal(arbol.tramos[0].capitulos.length, 1)
    assert.equal(arbol.tramos[0].capitulos[0].capitulo, '1. ACTIVIDADES PRELIMINARES')
    assert.equal(arbol.tramos[0].capitulos[0].items[0].registros.length, 2)
    assert.equal(arbol.tramos[0].capitulos[0].items[0].unidad, 'M3')
    assert.ok(arbol.tramos[0].capitulos[0].items[0].vlr_unitario > 0)
    assert.equal(arbol.totalRegistros, 2)
  })

  it('incluye registro sin ítem en el conteo y marca sin precio', () => {
    const arbol = sicoeConstruirArbolEjecucion([
      {
        id: 1, tramo: 'T', capitulo: 'C', item_numero: '1.1',
        cantidad_total: 2, vlr_unitario_listado: 1000,
      },
      {
        id: 2, tramo: 'T', capitulo: 'C', item_numero: '',
        cantidad_total: 1, vlr_unitario_listado: 0,
      },
      {
        id: 3, tramo: 'T', capitulo: 'C', item_numero: '9.9',
        cantidad_total: 1, vlr_unitario_listado: 0, sin_precio_listado: true,
      },
    ])
    assert.equal(arbol.totalRegistros, 3)
    assert.ok(arbol.itemsSinPrecio.some((x) => x.item === '9.9'))
    const sinItem = arbol.tramos[0].capitulos[0].items.find((i) => i.item_numero === 'Sin ítem')
    assert.ok(sinItem)
    assert.equal(sinItem.registros.length, 1)
  })

  it('costo de ítem canónico Σcant×VU (no suma de redondeos por fila)', () => {
    const arbol = sicoeConstruirArbolEjecucion([
      {
        id: 1, tramo: 'T', capitulo: 'C', item_numero: '1',
        cantidad_total: 1.004, vlr_unitario_listado: 1000,
      },
      {
        id: 2, tramo: 'T', capitulo: 'C', item_numero: '1',
        cantidad_total: 1.004, vlr_unitario_listado: 1000,
      },
    ])
    // ROUND0(ROUND(2.008,2)×1000) = ROUND0(2.01×1000) = 2010
    assert.equal(arbol.tramos[0].capitulos[0].items[0].costo, 2010)
    assert.equal(arbol.totalCosto, 2010)
  })

  it('varilla consolidada: Cant Total = L×Peso×C (Ø 1/2 → 0,994)', () => {
    const { cant, costo } = sicoeRegistroCostoEfectivo({
      es_varilla: true,
      longitud: 2.05,
      diametro_varilla: '1/2',
      peso_kg_m: 0.99,
      cantidad: 4,
      cantidad_total: 8.2,
      unidad: 'kg',
      vlr_unitario_listado: 9765,
    })
    assert.equal(cant, 8.15)
    assert.equal(costo, 79585)

    const arbol = sicoeConstruirArbolEjecucion([
      {
        id: 606,
        tramo: 'T',
        capitulo: '3',
        item_numero: '3.8',
        es_varilla: true,
        longitud: 2.05,
        diametro_varilla: '1/2',
        peso_kg_m: 0.99,
        cantidad: 4,
        cantidad_total: 8.2,
        unidad: 'kg',
        vlr_unitario_listado: 9765,
      },
    ])
    const reg = arbol.tramos[0].capitulos[0].items[0].registros[0]
    assert.equal(reg._cant_efectiva, 8.15)
    assert.equal(reg._costo_efectivo, 79585)
  })

  it('descuento área 7,5×0,47×−1 → −3,53 y CD −671741 (no Math.round −3,52)', () => {
    // cantidad_total guardada mal (−3,52); dims correctas → pantalla = memorias
    const { cant, costo } = sicoeRegistroCostoEfectivo({
      longitud: 7.5,
      ancho: 0.47,
      espesor: null,
      cantidad: -1,
      cantidad_total: -3.52,
      unidad: 'M2',
      vlr_unitario_listado: 190295,
    })
    assert.equal(cant, -3.53)
    assert.equal(costo, -671741)

    const arbol = sicoeConstruirArbolEjecucion([
      {
        id: 1,
        tramo: 'T',
        capitulo: 'C',
        item_numero: 'DESC',
        longitud: 7.5,
        ancho: 0.47,
        cantidad: -1,
        cantidad_total: -3.52,
        unidad: 'M2',
        vlr_unitario_listado: 190295,
      },
    ])
    const it = arbol.tramos[0].capitulos[0].items[0]
    assert.equal(it.registros[0]._cant_efectiva, -3.53)
    assert.equal(it.registros[0]._costo_efectivo, -671741)
    assert.equal(it.cantidad, -3.53)
    assert.equal(it.costo, -671741)
    assert.equal(arbol.totalCosto, -671741)
  })

  it('filas excel incluyen total y niveles', () => {
    const arbol = sicoeConstruirArbolEjecucion([
      {
        id: 1, tramo: 'T', capitulo: 'C', item_numero: '1',
        cantidad_total: 1, vlr_unitario_listado: 10,
        numero_reporte: 9, numero_registro: 3,
        nivel1_estado: 'Aprobado',
      },
    ])
    const { headers, rows } = sicoeFilasExcelEjecucion(arbol, { verEco: true, incluirRegistros: true })
    assert.ok(headers.includes('Costo Directo'))
    assert.equal(rows[0][0], 'Tramo')
    assert.equal(rows[rows.length - 1][0], 'TOTAL')
    assert.ok(rows.some((r) => r[0] === 'Registro'))
  })

  it('modos de agrupación son extensibles y el default es tramo›capítulo›ítem', () => {
    assert.ok(SICOE_EJEC_MODOS_AGRUPACION.length >= 2)
    assert.equal(sicoeEjecModoAgrupacion().id, SICOE_EJEC_MODO_TRAMO_CAP_ITEM)
    assert.equal(sicoeEjecModoAgrupacion('desconocido').id, SICOE_EJEC_MODO_TRAMO_CAP_ITEM)
    assert.equal(sicoeEjecModoAgrupacion(SICOE_EJEC_MODO_CAP_ITEM).niveles.length, 3)
    assert.equal(sicoeEjecModoAgrupacion(SICOE_EJEC_MODO_TRAMO_CAP_ITEM).niveles.length, 4)
  })

  it('modo Capítulo › Ítem fusiona tramos y mantiene ítem separado por capítulo', () => {
    const regs = [
      {
        id: 1, tramo: 'Norte', capitulo: 'A', item_numero: '1.01',
        cantidad_total: 10, vlr_unitario_listado: 1000, unidad: 'm3',
        numero_reporte: 1, numero_registro: 1,
      },
      {
        id: 2, tramo: 'Sur', capitulo: 'A', item_numero: '1.01',
        cantidad_total: 5, vlr_unitario_listado: 1000, unidad: 'm3',
        numero_reporte: 2, numero_registro: 1,
      },
      {
        id: 3, tramo: 'Norte', capitulo: 'B', item_numero: '1.01',
        cantidad_total: 2, vlr_unitario_listado: 2000, unidad: 'm3',
        numero_reporte: 3, numero_registro: 1,
      },
    ]
    const porCap = sicoeConstruirArbolEjecucion(regs, { modoAgrupacion: SICOE_EJEC_MODO_CAP_ITEM })
    assert.equal(porCap.modo, SICOE_EJEC_MODO_CAP_ITEM)
    assert.equal(porCap.capitulos.length, 2)
    const capA = porCap.capitulos.find((c) => c.capitulo === 'A')
    const capB = porCap.capitulos.find((c) => c.capitulo === 'B')
    assert.equal(capA.items.length, 1)
    assert.equal(capA.items[0].registros.length, 2)
    assert.equal(capA.items[0].cantidad, 15)
    assert.equal(capA.items[0].costo, 15000)
    assert.equal(capA.items[0].vlr_unitario, 1000)
    assert.equal(capB.items[0].vlr_unitario, 2000)
    assert.equal(capB.items[0].costo, 4000)
    assert.equal(porCap.totalCosto, 19000)
    assert.equal(porCap.totalCantidad, 17)
  })

  it('mismo total general en Tramo›Capítulo›Ítem y Capítulo›Ítem', () => {
    const regs = [
      {
        id: 1, tramo: 'T1', capitulo: 'C1', item_numero: '2.1',
        cantidad_total: 2.5, vlr_unitario_listado: 400,
      },
      {
        id: 2, tramo: 'T2', capitulo: 'C1', item_numero: '2.1',
        cantidad_total: 1.5, vlr_unitario_listado: 400,
      },
      {
        id: 3, tramo: 'T1', capitulo: 'C2', item_numero: '3.1',
        cantidad_total: 10, vlr_unitario_listado: 100,
      },
      {
        id: 4, tramo: 'T2', capitulo: 'C2', item_numero: '3.1',
        cantidad_total: 0.004, vlr_unitario_listado: 100,
      },
    ]
    const a = sicoeConstruirArbolEjecucion(regs, { modoAgrupacion: SICOE_EJEC_MODO_TRAMO_CAP_ITEM })
    const b = sicoeConstruirArbolEjecucion(regs, { modoAgrupacion: SICOE_EJEC_MODO_CAP_ITEM })
    // Costo y registros alineados. Cantidad: anti-cero deja 0,004 solo en modo tramo;
    // en Capítulo›Ítem 10+0,004 → ROUND2 10,00 (punto de redondeo distinto).
    assert.equal(a.totalCosto, b.totalCosto)
    assert.equal(a.totalRegistros, b.totalRegistros)
    assert.equal(a.totalCantidad, 14.004)
    assert.equal(b.totalCantidad, 14)
  })

  it('excel en modo Capítulo › Ítem empieza por Capítulo y registra tramo en filas de registro', () => {
    const arbol = sicoeConstruirArbolEjecucion(
      [
        {
          id: 1, tramo: 'Este', capitulo: 'Cap X', item_numero: '9',
          cantidad_total: 1, vlr_unitario_listado: 50,
          numero_reporte: 4, numero_registro: 2,
        },
        {
          id: 2, tramo: 'Oeste', capitulo: 'Cap X', item_numero: '9',
          cantidad_total: 2, vlr_unitario_listado: 50,
          numero_reporte: 5, numero_registro: 1,
        },
      ],
      { modoAgrupacion: SICOE_EJEC_MODO_CAP_ITEM },
    )
    const { rows } = sicoeFilasExcelEjecucion(arbol, { verEco: true, incluirRegistros: true })
    assert.equal(rows[0][0], 'Capítulo')
    assert.ok(!rows.some((r) => r[0] === 'Tramo'))
    const regs = rows.filter((r) => r[0] === 'Registro')
    assert.equal(regs.length, 2)
    assert.ok(regs.some((r) => r[1] === 'Este'))
    assert.ok(regs.some((r) => r[1] === 'Oeste'))
    assert.equal(rows[rows.length - 1][0], 'TOTAL')
    assert.equal(rows[rows.length - 1][7], arbol.totalCantidad)
  })

  it('clave ítem en modo capítulo no incluye tramo', () => {
    assert.equal(
      sicoeClaveItemEjecucion(
        { tramo: 'A', capitulo: '1', item_numero: '2.1' },
        SICOE_EJEC_MODO_CAP_ITEM,
      ),
      sicoeClaveItemEjecucion(
        { tramo: 'B', capitulo: '1', item_numero: '2.1' },
        SICOE_EJEC_MODO_CAP_ITEM,
      ),
    )
  })

  it('formatea abscisas compactas y costado; vacío sin dato', () => {
    assert.equal(
      sicoeFmtAbscisasRegistro({ abs_inicio: 1265, abs_final: 1300 }),
      'K1+265 – K1+300',
    )
    assert.equal(sicoeFmtAbscisasRegistro({ abs_inicio: 1265 }), 'K1+265')
    assert.equal(sicoeFmtAbscisasRegistro({ abs_inicio: 1265, abs_final: 1265 }), 'K1+265')
    assert.equal(sicoeFmtAbscisasRegistro({}), '')
    assert.equal(sicoeFmtCostadoRegistro({ margen: 'Derecho' }), 'Derecho')
    assert.equal(sicoeFmtCostadoRegistro({ calzada: 'Izquierdo' }), 'Izquierdo')
    assert.equal(sicoeFmtCostadoRegistro({}), '')
  })

  it('excel incluye Abscisas y Costado después de N° Registro', () => {
    const arbol = sicoeConstruirArbolEjecucion(
      [
        {
          id: 1,
          tramo: 'T1',
          capitulo: 'C1',
          item_numero: '1.1',
          cantidad_total: 1,
          vlr_unitario_listado: 10,
          numero_reporte: 7,
          numero_registro: 3,
          abs_inicio: 1000,
          abs_final: 1050,
          margen: 'Central',
        },
      ],
      { modoAgrupacion: SICOE_EJEC_MODO_TRAMO_CAP_ITEM },
    )
    const { headers, rows } = sicoeFilasExcelEjecucion(arbol, { verEco: true, incluirRegistros: true })
    const iAbs = headers.indexOf('Abscisas')
    const iCos = headers.indexOf('Costado')
    const iReg = headers.indexOf('N° Registro')
    assert.ok(iAbs > iReg)
    assert.equal(iCos, iAbs + 1)
    const reg = rows.find((r) => r[0] === 'Registro')
    assert.ok(reg)
    assert.equal(reg[iAbs], 'K1+0 – K1+50')
    assert.equal(reg[iCos], 'Central')
  })
})
