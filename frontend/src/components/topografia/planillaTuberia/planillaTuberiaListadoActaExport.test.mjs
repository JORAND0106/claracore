/**
 * Acta RPO en listado + descarga en masa (archivo por planilla) + nombre reporte_.
 * node --test frontend/src/components/topografia/planillaTuberia/planillaTuberiaListadoActaExport.test.mjs
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  etiquetaActasRpoLista,
  nombreArchivoPlanillaTuberia,
  PAUSA_DESCARGA_MASA_MS,
  pausaDescargaMasa,
} from './planillaTuberiaUtils.js'

const dir = dirname(fileURLToPath(import.meta.url))
const formSrc = readFileSync(join(dir, 'PlanillaTuberiaForm.jsx'), 'utf8')
const routesSrc = readFileSync(
  join(dir, '../../../../../backend/topografia_planilla_tuberia_routes.py'),
  'utf8',
)
const pyNombre = readFileSync(
  join(dir, '../../../../../backend/topografia_planilla_tuberia.py'),
  'utf8',
)

describe('listado: columna Acta RPO', () => {
  it('etiqueta muestra guion, una acta o varias sin inventar', () => {
    assert.equal(etiquetaActasRpoLista({}), '—')
    assert.equal(etiquetaActasRpoLista({ actas_rpo: [] }), '—')
    assert.equal(
      etiquetaActasRpoLista({ actas_rpo: [{ acta_rpo_id: 1, numero_rpo: 63 }] }),
      '#63',
    )
    assert.equal(
      etiquetaActasRpoLista({
        actas_rpo: [
          { acta_rpo_id: 1, numero_rpo: 63 },
          { acta_rpo_id: 2, numero_rpo: 64 },
          { acta_rpo_id: 1, numero_rpo: 63 },
        ],
      }),
      '#63, #64',
    )
  })

  it('API y grilla usan actas_rpo del reporte vigente', () => {
    assert.match(routesSrc, /_actas_rpo_por_reporte_ids/)
    assert.match(routesSrc, /item\["actas_rpo"\]/)
    assert.match(formSrc, /etiquetaActasRpoLista/)
    assert.match(formSrc, /Acta RPO/)
  })
})

describe('descarga en masa: un archivo por planilla', () => {
  it('reutiliza downloadExcel/downloadPdf y pausa entre archivos', () => {
    assert.match(formSrc, /exportarSeleccionMasa/)
    assert.match(formSrc, /downloadExcel|downloadPdf/)
    assert.match(formSrc, /pausaDescargaMasa/)
    assert.match(formSrc, /preferServerFilename:\s*true/)
    assert.equal(PAUSA_DESCARGA_MASA_MS, 400)
    assert.doesNotMatch(formSrc, /jszip|JSZip|application\/zip/i)
  })

  it('pausaDescargaMasa resuelve tras el delay', async () => {
    const t0 = Date.now()
    await pausaDescargaMasa(50)
    assert.ok(Date.now() - t0 >= 45)
  })

  it('exige permiso exportar para acciones en masa', () => {
    assert.match(formSrc, /puedeExportar && seleccionCount/)
  })
})

describe('nombre de archivo planilla_tuberia_reporte_', () => {
  it('FE y BE alinean el prefijo reporte_', () => {
    assert.equal(
      nombreArchivoPlanillaTuberia([{ numero_reporte: 12 }], { extension: 'xlsx' }),
      'planilla_tuberia_reporte_12.xlsx',
    )
    assert.equal(
      nombreArchivoPlanillaTuberia([{ numero_reporte: 12 }], { extension: 'pdf' }),
      'planilla_tuberia_reporte_12.pdf',
    )
    assert.match(pyNombre, /_reporte_/)
    assert.match(formSrc, /nombreArchivoPlanillaTuberia/)
  })
})
