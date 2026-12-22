import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const dir = dirname(fileURLToPath(import.meta.url))

describe('capas filtro niveles inactivos', () => {
  it('el bloque de capas etiqueta niveles inactivos', () => {
    const src = readFileSync(join(dir, 'SicoeFiltroCapasBlock.jsx'), 'utf8')
    assert.match(src, /\(inactivo\)/)
    assert.match(src, /nivelesActivos/)
  })

  it('App consulta niveles 1–6 en capas y refresca la config sin cerrar sesión', () => {
    const app = readFileSync(join(dir, '../../App.jsx'), 'utf8')
    assert.match(app, /sicoeNivelesCapasFiltroLista/)
    assert.match(app, /nivelesCapasFiltro/)
    assert.match(app, /setInterval\(cargar, 12000\)/)
  })
})
