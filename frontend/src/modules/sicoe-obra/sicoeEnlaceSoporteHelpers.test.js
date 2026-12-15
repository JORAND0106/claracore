import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  parseEnlacesSoporteReporte,
  sicoeTieneEnlaceSoporte,
  sicoeUrlEnlaceEsValida,
  sicoeUrlsEnlaceEquivalentes,
  sicoeAppendEnlaceSoporte,
  sicoeMensajeResultadoEnlaceMasivo,
} from './sicoeEnlaceSoporteHelpers.js'

describe('parseEnlacesSoporteReporte / sicoeTieneEnlaceSoporte', () => {
  it('acepta JSON array, string suelto y lista nativa', () => {
    assert.deepEqual(parseEnlacesSoporteReporte('["https://a.com","https://b.com"]'), [
      'https://a.com',
      'https://b.com',
    ])
    assert.deepEqual(parseEnlacesSoporteReporte('https://solo.com'), ['https://solo.com'])
    assert.deepEqual(parseEnlacesSoporteReporte(['https://x.com']), ['https://x.com'])
    assert.deepEqual(parseEnlacesSoporteReporte(null), [])
    assert.deepEqual(parseEnlacesSoporteReporte('[]'), [])
    assert.equal(sicoeTieneEnlaceSoporte('["https://a.com"]'), true)
    assert.equal(sicoeTieneEnlaceSoporte('[]'), false)
  })
})

describe('sicoeUrlEnlaceEsValida', () => {
  it('valida como URL absoluta', () => {
    assert.equal(sicoeUrlEnlaceEsValida('https://drive.google.com/x'), true)
    assert.equal(sicoeUrlEnlaceEsValida('  https://x.com  '), true)
    assert.equal(sicoeUrlEnlaceEsValida('no-es-url'), false)
    assert.equal(sicoeUrlEnlaceEsValida(''), false)
  })
})

describe('sicoeAppendEnlaceSoporte', () => {
  it('agrega sin borrar existentes', () => {
    const r = sicoeAppendEnlaceSoporte('["https://a.com"]', 'https://b.com')
    assert.equal(r.added, true)
    assert.equal(r.yaExiste, false)
    assert.deepEqual(r.enlaces, ['https://a.com', 'https://b.com'])
    assert.equal(r.enlaceRaw, JSON.stringify(['https://a.com', 'https://b.com']))
  })

  it('no duplica el mismo link (case/trim)', () => {
    const r = sicoeAppendEnlaceSoporte('["https://A.com/x"]', '  https://a.com/x  ')
    assert.equal(r.added, false)
    assert.equal(r.yaExiste, true)
    assert.deepEqual(r.enlaces, ['https://A.com/x'])
  })

  it('parte de vacío', () => {
    const r = sicoeAppendEnlaceSoporte(null, 'https://nuevo.com')
    assert.equal(r.added, true)
    assert.deepEqual(r.enlaces, ['https://nuevo.com'])
  })
})

describe('sicoeUrlsEnlaceEquivalentes', () => {
  it('ignora mayúsculas y espacios', () => {
    assert.equal(sicoeUrlsEnlaceEquivalentes(' HTTPS://X.COM ', 'https://x.com'), true)
    assert.equal(sicoeUrlsEnlaceEquivalentes('https://a', 'https://b'), false)
  })
})

describe('sicoeMensajeResultadoEnlaceMasivo', () => {
  it('resume agregados, ya tenían y fallidos', () => {
    const msg = sicoeMensajeResultadoEnlaceMasivo({
      agregados: [{ numero_reporte: 1 }, { numero_reporte: 2 }],
      yaTenian: [{ numero_reporte: 3 }],
      fallidos: [{ numero_reporte: 9, motivo: 'Sin permiso' }],
    })
    assert.match(msg, /Link agregado a 2 reportes/)
    assert.match(msg, /1 ya lo tenía/)
    assert.match(msg, /#9: Sin permiso/)
  })
})
