/**
 * node --test src/modules/seguimiento/bitacoraNovedadesPersonal.test.js
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MSG_DUPLICADO_ASISTENCIA,
  MSG_DUPLICADO_NOVEDAD,
  MSG_OTRO_OBLIGATORIO,
  TIPOS_NOVEDAD_PERSONAL,
  codigoTipoNovedad,
  emptyNovedadRow,
  leyendaNovedadesTexto,
  novedadesFromEntrada,
  novedadesParaPayload,
  personaEnLista,
  validarNovedadDraft,
} from './bitacoraNovedadesPersonal.js'

const dir = dirname(fileURLToPath(import.meta.url))

describe('bitacoraNovedadesPersonal', () => {
  it('lista predefinida en orden con códigos únicos', () => {
    assert.equal(TIPOS_NOVEDAD_PERSONAL.length, 13)
    assert.equal(TIPOS_NOVEDAD_PERSONAL[0].key, 'ausentismo_injustificado')
    assert.equal(TIPOS_NOVEDAD_PERSONAL[0].codigo, 'AI')
    assert.equal(TIPOS_NOVEDAD_PERSONAL.at(-1).key, 'otro')
    assert.equal(TIPOS_NOVEDAD_PERSONAL.at(-1).codigo, 'OT')
    const codes = TIPOS_NOVEDAD_PERSONAL.map((t) => t.codigo)
    assert.equal(new Set(codes).size, codes.length)
  })

  it('otro exige observación; duplicado con asistencia bloquea', () => {
    const draft = emptyNovedadRow({
      nombre: 'Ana Pérez',
      rrhh_trabajador_id: 10,
      tipo: 'otro',
      observacion: '',
    })
    assert.equal(validarNovedadDraft(draft, { asistencia: [], novedades: [] }), MSG_OTRO_OBLIGATORIO)

    draft.observacion = 'Trámite personal'
    draft.tipo = 'vacaciones'
    draft.codigo = codigoTipoNovedad('vacaciones')
    assert.equal(
      validarNovedadDraft(draft, {
        asistencia: [{ nombre: 'Ana Pérez', rrhh_trabajador_id: 10 }],
        novedades: [],
      }),
      MSG_DUPLICADO_NOVEDAD,
    )
    assert.ok(personaEnLista(draft, [{ rrhh_trabajador_id: 10, nombre: 'Ana' }]))
  })

  it('payload y round-trip desde entrada', () => {
    const rows = novedadesParaPayload([
      emptyNovedadRow({
        nombre: 'Beto',
        documento_numero: '1.234.567',
        tipo: 'cita_medica',
        observacion: 'AM',
        rrhh_trabajador_id: 3,
      }),
    ])
    assert.equal(rows.length, 1)
    assert.equal(rows[0].codigo, 'CM')
    assert.equal(rows[0].documento_numero, '1234567')
    const back = novedadesFromEntrada({ novedades_personal: rows })
    assert.equal(back[0].tipo, 'cita_medica')
    assert.equal(back[0].codigo, 'CM')
  })

  it('leyenda incluye todos los códigos', () => {
    const ley = leyendaNovedadesTexto()
    assert.match(ley, /AI: Ausentismo/)
    assert.match(ley, /OT: Otro/)
    assert.match(ley, /VA: Vacaciones/)
  })

  it('UI: ícono, panel, PNG y leyenda presencia cableados', () => {
    const editor = readFileSync(join(dir, 'BitacoraEntradaEditor.jsx'), 'utf8')
    const panel = readFileSync(join(dir, 'PersonalNovedadesPanel.jsx'), 'utf8')
    const asistencia = readFileSync(join(dir, 'PersonalAsistenciaPanel.jsx'), 'utf8')
    const png = readFileSync(join(dir, 'BitacoraReporteDiarioPngCapture.jsx'), 'utf8')
    const presencia = readFileSync(join(dir, 'BitacoraPresenciaExportModal.jsx'), 'utf8')
    assert.match(panel, /bitacora-novedad-add-btn/)
    assert.match(panel, /Novedades de personal/)
    assert.match(panel, /\+ Agregar novedad/)
    assert.match(editor, /novedades_personal/)
    assert.match(editor, /novedadesPersonal=\{novedadesPersonal\}/)
    assert.match(editor, /setNovedadesPersonal\(\[\]\)/)
    assert.match(asistencia, /MSG_DUPLICADO_ASISTENCIA/)
    assert.match(png, /Novedades de personal/)
    assert.match(presencia, /bitacora-presencia-leyenda-novedades/)
    assert.equal(MSG_DUPLICADO_ASISTENCIA.includes('novedad'), true)
  })
})
