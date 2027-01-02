import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  SESSION_INACTIVITY_MS,
  SESSION_WARN_BEFORE_MS,
  inactivityPhase,
  inactivityWarningMessage,
  isInactivityWarningMessage,
  readSharedLastActivityMs,
  sharedInactiveMs,
  writeSharedLastActivityMs,
} from './sessionInactivity.js'

function memoryStorage() {
  const store = new Map()
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)) },
    removeItem: (k) => { store.delete(k) },
  }
}

describe('sessionInactivity', () => {
  beforeEach(() => {
    globalThis.localStorage = memoryStorage()
    globalThis.sessionStorage = memoryStorage()
  })

  it('conserva los tiempos actuales: 60 min y aviso 5 min antes', () => {
    assert.equal(SESSION_INACTIVITY_MS, 60 * 60 * 1000)
    assert.equal(SESSION_WARN_BEFORE_MS, 5 * 60 * 1000)
  })

  it('una pestaña activa mantiene viva la marca que lee otra pestaña', () => {
    const t0 = 1_700_000_000_000
    writeSharedLastActivityMs(t0)
    writeSharedLastActivityMs(t0 + 10 * 60 * 1000)
    assert.equal(readSharedLastActivityMs(), t0 + 10 * 60 * 1000)
    assert.equal(sharedInactiveMs(t0 + 10 * 60 * 1000 + 1000), 1000)
    assert.equal(inactivityPhase(sharedInactiveMs(t0 + 20 * 60 * 1000)), 'active')
  })

  it('no retrocede la marca si llega un timestamp más viejo', () => {
    writeSharedLastActivityMs(5000)
    writeSharedLastActivityMs(1000)
    assert.equal(readSharedLastActivityMs(), 5000)
  })

  it('aviso y cierre usan el tiempo compartido', () => {
    assert.equal(inactivityPhase(SESSION_INACTIVITY_MS - SESSION_WARN_BEFORE_MS - 1), 'active')
    assert.equal(inactivityPhase(SESSION_INACTIVITY_MS - SESSION_WARN_BEFORE_MS), 'warn')
    assert.equal(inactivityPhase(SESSION_INACTIVITY_MS), 'expired')
  })

  it('el texto del aviso se reconoce para ocultarlo en todas las pestañas', () => {
    const msg = inactivityWarningMessage(3)
    assert.equal(isInactivityWarningMessage(msg), true)
    assert.equal(isInactivityWarningMessage('⚡ otro aviso'), false)
  })
})
