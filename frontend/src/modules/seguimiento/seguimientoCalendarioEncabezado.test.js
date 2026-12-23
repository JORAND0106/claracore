/**
 * node --test src/modules/seguimiento/seguimientoCalendarioEncabezado.test.js
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = dirname(fileURLToPath(import.meta.url))

describe('encabezado compacto del calendario de Seguimiento', () => {
  it('pone flechas, Hoy, mes y vistas en un solo grupo de controles', () => {
    const src = readFileSync(join(dir, 'SeguimientoCalendario.jsx'), 'utf8')
    assert.match(src, /left: 'prev,next today title'/)
    assert.match(src, /right: 'timeGridDay,timeGridWeek,dayGridMonth'/)
  })

  it('el CSS mantiene el encabezado en una fila y no lo apila en compacto', () => {
    const css = readFileSync(join(dir, '../../index.css'), 'utf8')
    assert.match(css, /fc-header-toolbar[\s\S]*flex-wrap: nowrap/)
    assert.doesNotMatch(
      css,
      /\.cc-seguim-cal--compact \.cc-seguim-cal-shell \.fc \.fc-toolbar \{\s*flex-direction: column;/,
    )
  })
})
