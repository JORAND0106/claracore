/**
 * Popups anidados (Crear / Asociar / PK / foto) deben quedar por encima del padre.
 * Falla si un hijo vuelve a portarse con z fijo bajo el overlay que lo abrió.
 * node --test frontend/src/components/topografia/planillaTuberia/planillaTuberiaEsquemaZIndex.test.mjs
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { nestedOverlayZ, resolveStackedOverlayZ } from '../../overlayStackMath.js'
import { SICOE_HERRAMIENTA_Z } from '../../../modules/sicoe-obra/sicoeZIndex.js'

const dir = dirname(fileURLToPath(import.meta.url))
const crearSrc = readFileSync(join(dir, 'PlanillaTuberiaCrearReporteModal.jsx'), 'utf8')
const asociarSrc = readFileSync(join(dir, 'PlanillaTuberiaAsociarReporteModal.jsx'), 'utf8')
const formSrc = readFileSync(join(dir, 'PlanillaTuberiaForm.jsx'), 'utf8')
const evidenciaSrc = readFileSync(join(dir, 'PlanillaTuberiaEvidenciaBtn.jsx'), 'utf8')
const mapaSrc = readFileSync(join(dir, 'PlanillaTuberiaTramoMapaModal.jsx'), 'utf8')

function constNum(src, name) {
  const m = src.match(new RegExp(`export const ${name}\\s*=\\s*(\\d+)`))
  assert.ok(m, `falta ${name}`)
  return Number(m[1])
}

function assertEsquemaSobrePadre(src, label) {
  assert.match(src, /OverlayStackProvider/, `${label}: OverlayStackProvider`)
  assert.match(src, /zIndex=\{CREAR_REPORTE_Z_INDEX\}/, `${label}: provider z`)
  assert.match(src, /zIndex=\{CREAR_REPORTE_ESQUEMA_Z_INDEX\}/, `${label}: Esquema z`)
  assert.match(src, /EsquemaEditorModal/, `${label}: EsquemaEditorModal`)
  // El wrapper-div portal deja el editor en body con z SICOE (17000) detrás del padre.
  assert.doesNotMatch(
    src,
    /createPortal\(\s*<div[^>]*CREAR_REPORTE_ESQUEMA_Z_INDEX/,
    `${label}: no wrapper-div portal inútil`,
  )
}

describe('Planilla tubería — apilamiento de popups anidados', () => {
  it('escala: planilla < PK < Crear/Asociar < Esquema < confirmación/galería', () => {
    const crear = constNum(crearSrc, 'CREAR_REPORTE_Z_INDEX')
    const esquema = constNum(crearSrc, 'CREAR_REPORTE_ESQUEMA_Z_INDEX')
    const confirma = constNum(crearSrc, 'CREAR_REPORTE_CONFIRMA_Z_INDEX')
    const evidenciaMenu = constNum(evidenciaSrc, 'EVIDENCIA_MENU_Z_INDEX')
    const evidenciaGaleria = constNum(evidenciaSrc, 'EVIDENCIA_GALERIA_Z_INDEX')
    assert.equal(crear, 100060)
    assert.equal(esquema, 100070)
    assert.equal(confirma, 100080)
    assert.ok(crear > 100030, 'Crear/Asociar > editor planilla')
    assert.ok(crear > 100050, 'Crear/Asociar > selector PK')
    assert.ok(esquema > crear, 'Esquema > Crear/Asociar')
    assert.ok(confirma > esquema)
    assert.ok(evidenciaMenu > 100030, 'menú foto > planilla')
    assert.ok(evidenciaGaleria > evidenciaMenu, 'galería foto > menú')
    // El default SICOE (17000) queda debajo de la planilla: por eso hace falta el stack.
    assert.ok(SICOE_HERRAMIENTA_Z < 100030)
    assert.equal(nestedOverlayZ(crear), 100070)
    assert.equal(resolveStackedOverlayZ(SICOE_HERRAMIENTA_Z, crear), 100070)
    assert.equal(resolveStackedOverlayZ(esquema, crear), 100070)
  })

  it('Crear reporte: OverlayStackProvider + zIndex al Esquema (sin wrapper-div)', () => {
    assertEsquemaSobrePadre(crearSrc, 'Crear')
  })

  it('Asociar a reporte existente: mismo stack que Crear (regresión z-index)', () => {
    assertEsquemaSobrePadre(asociarSrc, 'Asociar')
    assert.match(asociarSrc, /from '\.\/PlanillaTuberiaCrearReporteModal'/)
  })

  it('selector PK_ID queda por encima del editor de planilla', () => {
    assert.match(formSrc, /OverlayStackProvider/)
    assert.match(formSrc, /zIndex:\s*100030/)
    assert.match(formSrc, /BitacoraMaterialUbicacionModal/)
    assert.match(formSrc, /zIndex=\{100050\}/)
    assert.ok(100050 > 100030)
  })

  it('selector de foto (menú/galería) queda por encima del editor de planilla', () => {
    assert.match(evidenciaSrc, /EVIDENCIA_MENU_Z_INDEX\s*=\s*100075/)
    assert.match(evidenciaSrc, /EVIDENCIA_GALERIA_Z_INDEX\s*=\s*100080/)
    assert.match(evidenciaSrc, /createPortal/)
    assert.match(evidenciaSrc, /zIndex:\s*EVIDENCIA_MENU_Z_INDEX/)
    assert.match(mapaSrc, /100050|zIndex/)
  })
})
