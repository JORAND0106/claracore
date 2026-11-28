/**
 * Regresiones de consola en búsqueda Por reporte / PWA / offline.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '../..')
const pub = join(root, '../public')

function read(rel) {
  return readFileSync(join(root, rel), 'utf8')
}

describe('consola: icono / offline clone / planilla / pizarra', () => {
  it('manifest declara iconos 192 y 512 con archivos dedicados', () => {
    const man = JSON.parse(readFileSync(join(pub, 'manifest.webmanifest'), 'utf8'))
    const sizes = man.icons.map((i) => i.sizes)
    assert.ok(sizes.includes('192x192'))
    assert.ok(sizes.includes('512x512'))
    assert.ok(man.icons.every((i) => !String(i.src).includes('favicon.png')))
    const i192 = readFileSync(join(pub, 'icon-192.png'))
    const i512 = readFileSync(join(pub, 'icon-512.png'))
    assert.ok(i192.length > 100)
    assert.ok(i512.length > 100)
  })

  it('SW clona index.html sync antes de caches.open', () => {
    const sw = readFileSync(join(pub, 'sw.js'), 'utf8')
    assert.match(sw, /claracore-shell-v17/)
    const idx = sw.indexOf("pathname === '/index.html' && url.searchParams.has('_')")
    assert.ok(idx > 0)
    const slice = sw.slice(idx, idx + 900)
    assert.match(slice, /const forIndex = response\.clone\(\)/)
    assert.match(slice, /const forRoot = response\.clone\(\)/)
    assert.match(slice, /caches\.open\(CACHE_NAME\)\.then/)
    // clone debe aparecer antes del then de caches.open en ese bloque
    assert.ok(slice.indexOf('forIndex') < slice.indexOf('caches.open(CACHE_NAME).then'))
  })

  it('carpeta siempre probea planilla (detalle no trae el flag)', () => {
    const app = read('App.jsx')
    assert.match(app, /El detalle GET no trae tiene_planilla_topografia; siempre probear/)
    assert.match(app, /por-reporte-sicoe/)
    // Probe confirma; 404 limpia flag, 403/red no borran la pestaña.
    assert.match(app, /r\.status === 404/)
    assert.match(app, /flagOptimistic/)
  })

  it('acciones de carpeta son íconos con title (tooltip institucional)', () => {
    const app = read('App.jsx')
    assert.match(app, /data-sicoe-carpeta-acciones/)
    assert.match(app, /Botones de acción: solo ícono \+ tooltip institucional/)
    assert.match(app, /title="Esquemas del reporte"/)
    assert.match(app, /title="Nuevo registro"/)
    // Solo ícono visible: label de texto ya no va en el botón (sí puede ir en title).
    const acciones = app.slice(
      app.indexOf('data-sicoe-carpeta-acciones'),
      app.indexOf('data-sicoe-carpeta-acciones') + 4500,
    )
    assert.doesNotMatch(acciones, />\s*Editar dibujo/)
    assert.doesNotMatch(acciones, /\+\s*Nuevo Registro/)
    assert.match(acciones, /iconBtn\(/)
  })

  it('syncPizarra reintenta ante 503', () => {
    const src = read('modules/bloc-notas/blocNotasPizarra.js')
    assert.match(src, /fetchPizarraConReintento/)
    assert.match(src, /status === 503/)
  })
})
