import test from 'node:test'
import assert from 'node:assert/strict'
import { debeMostrarBienvenidaEmpresa } from './bienvenidaEmpresa.js'

test('no muestra bienvenida si el backend no la pide', () => {
  assert.equal(debeMostrarBienvenidaEmpresa({ mostrar: false }, { cargo_nombre: 'Residente' }), false)
})

test('no muestra bienvenida al Desarrollador', () => {
  const payload = { mostrar: true, empresa: { nombre: 'Concrescol' }, contratos: [{ id: 1 }] }
  assert.equal(debeMostrarBienvenidaEmpresa(payload, { cargo_nombre: 'Desarrollador' }), false)
})

test('muestra bienvenida cuando el backend la autoriza', () => {
  const payload = { mostrar: true, empresa: { nombre: 'Concrescol' }, contratos: [{ id: 1, numero: 'IDU-1397-2017' }] }
  assert.equal(debeMostrarBienvenidaEmpresa(payload, { cargo_nombre: 'Residente' }), true)
})
