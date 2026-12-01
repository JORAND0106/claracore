/**
 * Motor local vs fórmulas del XLSM / backend.
 * node --test frontend/src/components/topografia/planillaTuberia/planillaTuberiaCalc.test.mjs
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  areaTuberiaM2,
  aplicarCatalogoAreasASeccion,
  calcularPlanillaLocal,
  calcularSeccion,
  floorArea2dec,
  floorAreaTuboFiltro2dec,
  nombreTrituradoPorTipo,
  NOMBRE_TRI_ALCANTARILLA,
  NOMBRE_TRI_FILTRO,
} from './planillaTuberiaCalc.js'

const dir = dirname(fileURLToPath(import.meta.url))
const formSrc = readFileSync(join(dir, 'PlanillaTuberiaForm.jsx'), 'utf8')

describe('planillaTuberiaCalc — preview reactivo', () => {
  it('floor A1/A2 a 2 dec (0.475→0.47) y tubo filtro min 0.01', () => {
    assert.equal(floorArea2dec(0.475), 0.47)
    assert.equal(floorArea2dec(0.4752), 0.47)
    assert.equal(floorArea2dec(0.58), 0.58)
    assert.equal(floorAreaTuboFiltro2dec(0.008), 0.01)
    assert.equal(floorAreaTuboFiltro2dec(0.012), 0.01)
  })

  it('catálogo contractual sobrescribe A1/A2 por radio', () => {
    const out = aplicarCatalogoAreasASeccion(
      {
        tipo: 'ALCANTARILLA',
        radio_externo_m: 0.55,
        area_1_m2: 0.40,
        area_2_m2: 0.50,
        area_tuberia_m2: 0.90,
      },
      [
        { id: 1, radio_exterior_m: 0.55, tipo: 'medio', es_filtro: false, activo: true, area_redondeada: 0.47 },
        { id: 2, radio_exterior_m: 0.55, tipo: 'completo', es_filtro: false, activo: true, area_redondeada: 0.95 },
      ],
    )
    assert.equal(out.area_1_m2, 0.47)
    assert.equal(out.area_tuberia_m2, 0.95)
    assert.equal(out.area_2_m2, 0.48)
    assert.equal(out.area_1_catalogo_id, 1)
  })

  it('sección ALC: Ø=0.9 esp=0.05 B=1.2 rel 1:3', () => {
    const sec = calcularSeccion({
      tipo: 'ALCANTARILLA',
      diametro_m: 0.9,
      espesor_m: 0.05,
      ancho_excavacion_m: 1.2,
      relacion_atraque: '1:3',
    })
    assert.equal(sec.diametro_externo_m, 1.0)
    assert.ok(Math.abs(sec.altura_relleno_m - 0.333) < 1e-3)
    assert.ok(sec.area_tuberia_m2 > 0)
    assert.ok(sec.area_1_m2 >= 0)
    assert.ok(sec.area_2_m2 >= 0)
    assert.equal(areaTuberiaM2(0.9, 0.05), sec.area_tuberia_m2)
    assert.equal(sec.area_1_m2, floorArea2dec(sec.area_1_m2))
    assert.equal(sec.area_2_m2, floorArea2dec(sec.area_2_m2))
  })

  it('sección FILTRO: A2=0 y área tubo floor≥0.01', () => {
    const sec = calcularSeccion({
      tipo: 'FILTRO',
      diametro_m: 0.2,
      espesor_m: 0.01,
      ancho_excavacion_m: 0.8,
      relacion_atraque: '1:4',
    })
    assert.equal(sec.area_2_m2, 0)
    assert.ok(sec.area_tuberia_m2 >= 0.01)
    assert.equal(sec.area_tuberia_m2, floorAreaTuboFiltro2dec(areaTuberiaM2(0.2, 0.01)))
  })

  it('perfil y netos reaccionan a filas de cartera', () => {
    const calc = calcularPlanillaLocal({
      tipo: 'ALCANTARILLA',
      diametro_m: 0.9,
      espesor_m: 0.05,
      ancho_excavacion_m: 1.2,
      relacion_atraque: '1:3',
      filas_campo: [
        { orden: 1, abscisa: 1, terreno_natural: 100, subrasante_via: 99.5, cota_fondo_excavacion: 98 },
        { orden: 2, abscisa: 10, terreno_natural: 100.2, subrasante_via: 99.6, cota_fondo_excavacion: 98.1 },
      ],
    })
    assert.ok(calc)
    assert.equal(calc.preview_parcial, false)
    assert.equal(calc.perfil.abscisas.length, 2)
    assert.equal(calc.perfil.terreno_natural[0], 100)
    assert.ok(calc.cartera.totales.longitud_m > 0)
    assert.ok((calc.netos || []).some((n) => n.codigo === 'EXC' && n.neto != null))
    assert.ok((calc.cartera.filas[0].altura_excavacion) != null)
  })

  it('sin Ø/B aún entrega perfil parcial desde la cartera', () => {
    const calc = calcularPlanillaLocal({
      tipo: 'ALCANTARILLA',
      diametro_m: '',
      ancho_excavacion_m: 1.2,
      filas_campo: [
        { orden: 1, abscisa: '0', terreno_natural: '100', subrasante_via: '99', cota_fondo_excavacion: '98' },
        { orden: 2, abscisa: '25', terreno_natural: '101', subrasante_via: '100', cota_fondo_excavacion: '97' },
      ],
    })
    assert.ok(calc)
    assert.equal(calc.preview_parcial, true)
    assert.deepEqual(calc.perfil.abscisas, [0, 25])
    assert.equal(calc.perfil.terreno_natural[0], 100)
    assert.equal((calc.netos || []).length, 0)
  })

  it('abscisa 0 calcula H.Exc (TN−CFE) igual que el resto', () => {
    const calc = calcularPlanillaLocal({
      tipo: 'ALCANTARILLA',
      diametro_m: 0.9,
      espesor_m: 0.05,
      ancho_excavacion_m: 1.5,
      relacion_atraque: '1:3',
      filas_campo: [
        { orden: 1, abscisa: 0, terreno_natural: 100, subrasante_via: 99, cota_fondo_excavacion: 98 },
        { orden: 2, abscisa: 10, terreno_natural: 100, subrasante_via: 99, cota_fondo_excavacion: 98 },
      ],
    })
    assert.ok(calc)
    assert.equal(calc.cartera.filas[0].altura_excavacion, 2)
    assert.ok(calc.netos.find((n) => n.codigo === 'EXC').neto > 0)
  })

  it('Form usa calculoLocal / calculoVista para perfil y resumen', () => {
    assert.match(formSrc, /calcularPlanillaLocal/)
    assert.match(formSrc, /calculoLocal/)
    assert.match(formSrc, /calculoVista/)
    assert.match(formSrc, /calculoVista\?\.perfil/)
    assert.match(formSrc, /calculoVista\?\.netos/)
    assert.match(formSrc, /preview_parcial/)
    assert.match(formSrc, /Resumen de Cantidades en vivo/)
  })

  it('TRI: etiqueta dinámica por tipo; codigo TRI estable', () => {
    assert.equal(nombreTrituradoPorTipo('ALCANTARILLA'), 'Atraque mat. filtrante')
    assert.equal(nombreTrituradoPorTipo('FILTRO'), 'Mat. Granular Filtrante')
    assert.equal(NOMBRE_TRI_ALCANTARILLA, 'Atraque mat. filtrante')
    assert.equal(NOMBRE_TRI_FILTRO, 'Mat. Granular Filtrante')

    const base = {
      diametro_m: 0.9,
      espesor_m: 0.05,
      ancho_excavacion_m: 1.2,
      relacion_atraque: '1:3',
      filas_campo: [
        { orden: 1, abscisa: 1, terreno_natural: 100, subrasante_via: 99.5, cota_fondo_excavacion: 98 },
        { orden: 2, abscisa: 10, terreno_natural: 100.2, subrasante_via: 99.6, cota_fondo_excavacion: 98.1 },
      ],
      cama_triturado_m: 0.1,
    }
    const alc = calcularPlanillaLocal({ ...base, tipo: 'ALCANTARILLA' })
    const fil = calcularPlanillaLocal({
      ...base,
      tipo: 'FILTRO',
      filas_campo: [
        { orden: 1, abscisa: 1, terreno_natural: 100, terminado_filtro: 99.5, cota_fondo_excavacion: 98 },
        { orden: 2, abscisa: 10, terreno_natural: 100.2, terminado_filtro: 99.6, cota_fondo_excavacion: 98.1 },
      ],
    })
    const triAlc = alc.netos.find((n) => n.codigo === 'TRI')
    const triFil = fil.netos.find((n) => n.codigo === 'TRI')
    assert.equal(triAlc.codigo, 'TRI')
    assert.equal(triFil.codigo, 'TRI')
    assert.equal(triAlc.nombre, 'Atraque mat. filtrante')
    assert.equal(triFil.nombre, 'Mat. Granular Filtrante')
  })
})
