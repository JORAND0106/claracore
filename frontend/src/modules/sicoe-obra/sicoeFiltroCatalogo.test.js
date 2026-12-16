import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  SICOE_ESTADO_REPORTE_REVERSION,
  SICOE_ESTADOS_REPORTE_FILTRO,
  SICOE_ESTADOS_REPORTE_SOLO_REVERSION,
  sicoeAppendFSicoeToSearchParams,
  sicoeEstadosReporteFiltro,
  sicoeFiltroDef,
  sicoeFiltroSoloReversionInterventoria,
  sicoeFiltroTieneValor,
  sicoeFSicoeToFiltros,
  sicoeFiltrosToFSicoe,
  sicoePuedeFiltroCatalogoCompleto,
  sicoePuedeVerFiltroSubcontratista,
} from './sicoeFiltroCatalogo.js'

const permCompleto = {
  funcion_nombre: 'Reporte de Cantidades',
  ver: true,
  crear: true,
  editar: true,
  eliminar: true,
  exportar: true,
  contrato_id: 10,
}

const permSoloVer = {
  funcion_nombre: 'Reporte de Cantidades',
  ver: true,
  crear: false,
  editar: false,
  contrato_id: 10,
}

describe('sicoePuedeFiltroCatalogoCompleto — Crear/Editar, no solo Ver', () => {
  it('solo Ver → false (cualquier rol)', () => {
    assert.equal(
      sicoePuedeFiltroCatalogoCompleto({
        rol_nombre: 'Interventoría',
        contrato_id: 10,
        permisos: [permSoloVer],
      }, 10),
      false,
    )
    assert.equal(
      sicoePuedeFiltroCatalogoCompleto({
        rol_nombre: 'Contratista',
        contrato_id: 10,
        permisos: [permSoloVer],
      }, 10),
      false,
    )
  })

  it('Crear sin Editar → true (Interventoría o Contratista)', () => {
    const p = { ...permSoloVer, crear: true }
    assert.equal(
      sicoePuedeFiltroCatalogoCompleto({
        rol_nombre: 'Interventoría',
        contrato_id: 10,
        permisos: [p],
      }, 10),
      true,
    )
  })

  it('Editar sin Crear → true', () => {
    const p = { ...permSoloVer, editar: true }
    assert.equal(
      sicoePuedeFiltroCatalogoCompleto({
        rol_nombre: 'Operativo Interventoría',
        contrato_id: 10,
        permisos: [p],
      }, 10),
      true,
    )
  })
})

describe('sicoeEstadosReporteFiltro', () => {
  it('solo Ver → únicamente Reversión (también Interventoría 4-5)', () => {
    const usuario = {
      rol_nombre: 'Interventoría',
      contrato_id: 10,
      permisos: [permSoloVer],
    }
    const out = sicoeEstadosReporteFiltro(usuario, { esInterventoria: true }, 10)
    assert.deepEqual(out, SICOE_ESTADOS_REPORTE_SOLO_REVERSION)
    assert.deepEqual(out, [SICOE_ESTADO_REPORTE_REVERSION])
  })

  it('Crear/Editar Interventoría → catálogo completo (no por rol)', () => {
    const usuario = {
      rol_nombre: 'Interventoría',
      contrato_id: 10,
      permisos: [permCompleto],
    }
    const out = sicoeEstadosReporteFiltro(usuario, { esInterventoria: true }, 10)
    assert.deepEqual(out, SICOE_ESTADOS_REPORTE_FILTRO)
    assert.ok(out.includes('Borrador'))
    assert.ok(out.length > 1)
  })

  it('Crear/Editar Contratista → mismo catálogo completo', () => {
    const usuario = {
      rol_nombre: 'Contratista',
      contrato_id: 10,
      permisos: [permCompleto],
    }
    const out = sicoeEstadosReporteFiltro(usuario, { esInterventoria: false }, 10)
    assert.deepEqual(out, SICOE_ESTADOS_REPORTE_FILTRO)
  })

  it('sicoeFiltroSoloReversionInterventoria refleja falta de Crear/Editar', () => {
    assert.equal(
      sicoeFiltroSoloReversionInterventoria({
        rol_nombre: 'Operativo Interventoría',
        contrato_id: 10,
        permisos: [permSoloVer],
      }, 10),
      true,
    )
    assert.equal(
      sicoeFiltroSoloReversionInterventoria({
        rol_nombre: 'Operativo Interventoría',
        contrato_id: 10,
        permisos: [permCompleto],
      }, 10),
      false,
    )
  })
})

describe('sicoePuedeVerFiltroSubcontratista', () => {
  it('solo Ver → no ve subcontratistas', () => {
    assert.equal(
      sicoePuedeVerFiltroSubcontratista({
        rol_nombre: 'Interventoría',
        contrato_id: 10,
        permisos: [permSoloVer],
      }, 10),
      false,
    )
  })

  it('Crear/Editar Interventoría → ve subcontratistas', () => {
    assert.equal(
      sicoePuedeVerFiltroSubcontratista({
        rol_nombre: 'Interventoría',
        contrato_id: 10,
        permisos: [permCompleto],
      }, 10),
      true,
    )
  })

  it('Crear/Editar Contratista → ve subcontratistas', () => {
    assert.equal(
      sicoePuedeVerFiltroSubcontratista({
        rol_nombre: 'Contratista',
        contrato_id: 10,
        permisos: [permCompleto],
      }, 10),
      true,
    )
  })
})

describe('filtro Competencia (caja Ítem)', () => {
  it('está en catálogo categoría item y se envía a la API', () => {
    const def = sicoeFiltroDef('competencia')
    assert.equal(def?.categoria, 'item')
    assert.equal(def?.tipo, 'select')
    const f = sicoeFiltrosToFSicoe({ competencia: 'Alumbrado P.' })
    assert.equal(sicoeFiltroTieneValor(def, f), true)
    assert.equal(sicoeFSicoeToFiltros(f).competencia, 'Alumbrado P.')
    const p = new URLSearchParams()
    sicoeAppendFSicoeToSearchParams(p, f)
    assert.equal(p.get('competencia'), 'Alumbrado P.')
  })
})

describe('filtro Editado por', () => {
  it('está en catálogo reporte como select_multi junto a subcontratista', () => {
    const def = sicoeFiltroDef('editado_por')
    assert.equal(def?.categoria, 'reporte')
    assert.equal(def?.tipo, 'select_multi')
    assert.equal(def?.campoFObraLista, 'editados_por')
    assert.equal(def?.opcionesKey, 'editores_opts')
  })

  it('envía editado_por_filtro JSON a la API y round-trip filtros', () => {
    const def = sicoeFiltroDef('editado_por')
    const f = sicoeFiltrosToFSicoe({
      editados_por: ['12', '34'],
      _editadoPorLabels: { 12: 'Ana Pérez', 34: 'Luis Gómez' },
    })
    assert.equal(sicoeFiltroTieneValor(def, f), true)
    const round = sicoeFSicoeToFiltros(f)
    assert.deepEqual(round.editados_por, ['12', '34'])
    assert.equal(round._editadoPorLabels['12'], 'Ana Pérez')
    const p = new URLSearchParams()
    sicoeAppendFSicoeToSearchParams(p, f)
    assert.equal(p.get('editado_por_filtro'), JSON.stringify([12, 34]))
  })
})

describe('filtro Corte del subcontratista', () => {
  it('está en catálogo reporte como select_multi tras subcontratista', () => {
    const def = sicoeFiltroDef('corte_id')
    assert.equal(def?.categoria, 'reporte')
    assert.equal(def?.tipo, 'select_multi')
    assert.equal(def?.campoFObraLista, 'cortes')
    assert.equal(def?.opcionesKey, 'cortes_opts')
    assert.equal(def?.label, 'Corte del subcontratista')
  })

  it('envía cortes_filtro JSON y round-trip', () => {
    const def = sicoeFiltroDef('corte_id')
    const f = sicoeFiltrosToFSicoe({
      cortes: ['10', '20'],
      _corteLabels: { 10: 'Corte No. 1', 20: 'Corte No. 2' },
    })
    assert.equal(sicoeFiltroTieneValor(def, f), true)
    const round = sicoeFSicoeToFiltros(f)
    assert.deepEqual(round.cortes, ['10', '20'])
    const p = new URLSearchParams()
    sicoeAppendFSicoeToSearchParams(p, f)
    assert.equal(p.get('cortes_filtro'), JSON.stringify([10, 20]))
    assert.equal(p.get('corte_id'), null)
  })
})
