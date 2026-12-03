import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  SICOE_VISTA_REPORTES,
  SICOE_VISTA_EJECUCION_CONSOLIDADA,
  SICOE_VISTA_CANTIDADES_ITEM,
  sicoeVistaEsDefaultPermitida,
  sicoeResolverVistaInicial,
  sicoeNormalizarVistaDefault,
  sicoeLabelVistaDefault,
} from './sicoeVistaDefaultHelpers.js'

describe('sicoeVistaDefaultHelpers', () => {
  it('solo Por reporte y Ejecución consolidada son default', () => {
    assert.equal(sicoeVistaEsDefaultPermitida(SICOE_VISTA_REPORTES), true)
    assert.equal(sicoeVistaEsDefaultPermitida(SICOE_VISTA_EJECUCION_CONSOLIDADA), true)
    assert.equal(sicoeVistaEsDefaultPermitida(SICOE_VISTA_CANTIDADES_ITEM), false)
    assert.equal(sicoeVistaEsDefaultPermitida('auditoria'), false)
  })

  it('sin prompt cerrado → null (mostrar pregunta)', () => {
    assert.equal(sicoeResolverVistaInicial({ promptDone: false }), null)
    assert.equal(sicoeResolverVistaInicial({ promptDone: false, vistaDefault: 'reportes' }), null)
  })

  it('prompt cerrado sin elección → Por reporte', () => {
    assert.equal(sicoeResolverVistaInicial({ promptDone: true }), SICOE_VISTA_REPORTES)
    assert.equal(sicoeResolverVistaInicial({ promptDone: true, vistaDefault: null }), SICOE_VISTA_REPORTES)
    assert.equal(
      sicoeResolverVistaInicial({ promptDone: true, vistaDefault: SICOE_VISTA_CANTIDADES_ITEM }),
      SICOE_VISTA_REPORTES,
    )
  })

  it('prompt cerrado con preferencia válida', () => {
    assert.equal(
      sicoeResolverVistaInicial({
        promptDone: true,
        vistaDefault: SICOE_VISTA_EJECUCION_CONSOLIDADA,
      }),
      SICOE_VISTA_EJECUCION_CONSOLIDADA,
    )
  })

  it('normaliza y etiqueta', () => {
    assert.equal(sicoeNormalizarVistaDefault('ejecucion_consolidada'), SICOE_VISTA_EJECUCION_CONSOLIDADA)
    assert.equal(sicoeNormalizarVistaDefault('cantidades_item'), null)
    assert.equal(sicoeLabelVistaDefault(SICOE_VISTA_EJECUCION_CONSOLIDADA), 'Ejecución consolidada')
    assert.equal(sicoeLabelVistaDefault(null), 'Por reporte')
  })
})
