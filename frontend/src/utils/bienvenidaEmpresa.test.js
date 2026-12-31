import test from 'node:test'
import assert from 'node:assert/strict'
import { debeMostrarBienvenidaEmpresa, debeMostrarEmpresasDesarrollador } from './bienvenidaEmpresa.js'

test('no muestra bienvenida si el backend no la pide', () => {
  assert.equal(debeMostrarBienvenidaEmpresa({ mostrar: false }, { cargo_nombre: 'Residente' }), false)
})

test('no muestra bienvenida al Desarrollador', () => {
  const payload = { mostrar: true, empresa: { nombre: 'Concrescol' }, contratos: [{ id: 1 }] }
  assert.equal(debeMostrarBienvenidaEmpresa(payload, { cargo_nombre: 'Desarrollador' }), false)
})

test('el Desarrollador ve empresas solo si ya hay alguna', () => {
  const usuario = { cargo_nombre: 'Desarrollador' }
  assert.equal(debeMostrarEmpresasDesarrollador({ mostrar: false, modo: 'desarrollador', empresas: [] }, usuario), false)
  assert.equal(debeMostrarEmpresasDesarrollador({
    mostrar: true,
    modo: 'desarrollador',
    empresas: [{ id: 1, nombre: 'Concrescol', contratos: [] }],
  }, usuario), true)
  assert.equal(debeMostrarEmpresasDesarrollador({
    mostrar: true,
    modo: 'desarrollador',
    empresas: [{ id: 1, nombre: 'Concrescol' }],
  }, { cargo_nombre: 'Residente' }), false)
})

test('muestra bienvenida cuando el backend la autoriza', () => {
  const payload = { mostrar: true, empresa: { nombre: 'Concrescol' }, contratos: [{ id: 1, numero: 'IDU-1397-2017' }] }
  assert.equal(debeMostrarBienvenidaEmpresa(payload, { cargo_nombre: 'Residente' }), true)
})
