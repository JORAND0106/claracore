import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  fingerprintEsquemaScene,
  shouldSkipEsquemaRegen,
} from './esquemaSceneFingerprint.js'

describe('esquemaSceneFingerprint (C-OUT-20)', () => {
  const base = {
    title: 'Cabezal',
    objects: [{ id: 'a', type: 'line', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }],
    solids3d: [{ id: 's1', type: 'solid3d', cells: [{ z0: 0, z1: 0.25, ring: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }] }] }],
    volumeCalcs: [{ id: 'c1', name: 'Bases', lines: [] }],
    despieceSchedules: [],
    coordRows: [],
    pan: { x: 0, y: 0 },
    zoom: 1,
    view3d: 'top',
    mode3d: true,
  }

  it('misma geometría → misma huella aunque cambie la cámara', () => {
    const a = fingerprintEsquemaScene(base)
    const b = fingerprintEsquemaScene({
      ...base,
      pan: { x: 99, y: -3 },
      zoom: 2.5,
      view3d: 'iso-ne',
      mode3d: false,
    })
    assert.ok(a)
    assert.equal(a, b)
    assert.equal(shouldSkipEsquemaRegen(a, b), true)
  })

  it('cambio de sólido → huella distinta (hay que regenerar)', () => {
    const a = fingerprintEsquemaScene(base)
    const b = fingerprintEsquemaScene({
      ...base,
      solids3d: [{
        ...base.solids3d[0],
        cells: [{ z0: 0, z1: 0.30, ring: base.solids3d[0].cells[0].ring }],
      }],
    })
    assert.notEqual(a, b)
    assert.equal(shouldSkipEsquemaRegen(a, b), false)
  })
})
