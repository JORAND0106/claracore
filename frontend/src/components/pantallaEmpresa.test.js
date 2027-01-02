import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const dir = dirname(fileURLToPath(import.meta.url))

test('las iniciales cubren una empresa sin logo', () => {
  const src = readFileSync(join(dir, 'TarjetaSeleccion.jsx'), 'utf8')
  assert.match(src, /export function inicialesNombre/)
  assert.match(src, /cc-tarjeta-seleccion__flecha/)
  assert.doesNotMatch(src, /Toca para/)
})

test('la selección de empresa ya no explica cómo tocar', () => {
  const src = readFileSync(join(dir, 'PantallaEmpresasDesarrollador.jsx'), 'utf8')
  assert.doesNotMatch(src, /Toca una tarjeta/)
  assert.doesNotMatch(src, /Toca para continuar/)
  assert.match(src, /Elige una empresa/)
})

test('la bienvenida muestra el logo grande o las iniciales', () => {
  const src = readFileSync(join(dir, 'PantallaBienvenidaEmpresa.jsx'), 'utf8')
  assert.match(src, /min\(196px, 46vw\)/)
  assert.match(src, /inicialesNombre/)
  assert.match(src, /te da la bienvenida/)
  assert.doesNotMatch(src, /Toca para entrar/)
  assert.doesNotMatch(src, /Toca la tarjeta/)
})
