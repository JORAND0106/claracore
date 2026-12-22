/**
 * Planilla aprobada: precios y reportes activos; topografía bloqueada.
 * node --test frontend/src/components/topografia/planillaTuberia/planillaTuberiaAprobadaPreciosReportes.test.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const dir = dirname(fileURLToPath(import.meta.url))
const form = readFileSync(join(dir, 'PlanillaTuberiaForm.jsx'), 'utf8')
const routes = readFileSync(
  join(dir, '../../../../../backend/topografia_planilla_tuberia_routes.py'),
  'utf8',
)

describe('planilla aprobada — precios y reportes', () => {
  it('separa edición de topografía y de precios', () => {
    assert.match(form, /const editable = editablePerm && !sellada/)
    assert.match(form, /puedeEditarPrecios = puedeAsignarItem && !modoSoloLectura/)
    assert.match(form, /disabled=\{!puedeEditarPrecios\}/)
    assert.match(form, /items-cobro/)
    assert.match(form, /Guardar ítems de cobro/)
    assert.match(form, /La planilla está aprobada/)
    assert.match(form, /title=\{tituloTopoBloqueada\}/)
  })

  it('crear y asociar no dependen de editable', () => {
    const crear = form.split('data-crear-reporte-sicoe-btn', 2)[1].slice(0, 1800)
    assert.doesNotMatch(crear, /disabled=\{[^}]*!editable/)
    assert.match(form, /setCrearReporteOpen\(true\)/)
    assert.match(form, /setAsociarReporteOpen\(true\)/)
    assert.match(form, /puedeVerCrearReporte/)
  })

  it('el backend guarda ítems sin exigir planilla abierta', () => {
    assert.match(routes, /def guardar_items_cobro/)
    assert.match(routes, /_calculo_para_vinculo_reporte/)
  })
})
