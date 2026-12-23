/**
 * node --test src/modules/seguimiento/bitacoraCargaHorarios.test.js
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  celdasParaServidor,
  estadoVisualCelda,
  parseBloqueHorario,
  parseHoraFlexible,
  pendienteCelda,
  serializarSeleccion,
} from './bitacoraCargaHorarios.js'
import { horarioDefault } from './bitacoraHorario.js'
import { calcularCeldaLocal } from './bitacoraCargaHorarios.js'

const dir = dirname(fileURLToPath(import.meta.url))

describe('bitacoraCargaHorarios', () => {
  it('parsea horas y bloques de Excel', () => {
    assert.equal(parseHoraFlexible('730'), '07:30')
    const bloque = parseBloqueHorario('07:30\t16:30\n08:00-17:00\n')
    assert.equal(bloque.length, 2)
    assert.equal(bloque[0].hora_ingreso, '07:30')
    assert.equal(bloque[0].hora_salida, '16:30')
    assert.equal(bloque[1].hora_ingreso, '08:00')
    assert.equal(bloque[1].hora_salida, '17:00')
  })

  it('distingue existente, nueva y modificada', () => {
    const base = { hora_ingreso: '07:30', hora_salida: '16:30', tramo: 'Tramo 1' }
    assert.equal(estadoVisualCelda(base, base), 'existente')
    assert.equal(estadoVisualCelda(base, {}), 'nueva')
    assert.equal(
      estadoVisualCelda({ ...base, hora_salida: '17:30' }, base),
      'modificada',
    )
  })

  it('marca justificación pendiente cuando hay extra', () => {
    const cel = {
      hora_ingreso: '07:30',
      hora_salida: '18:30',
      tramo: 'Tramo 1',
      justificacion_horas_extra: '',
    }
    const calc = calcularCeldaLocal(cel, { horario: horarioDefault(), fecha: '2026-11-10' })
    assert.equal(calc.horas_extra, 2)
    assert.equal(pendienteCelda(cel, calc), 'justificacion')
  })

  it('serializa y arma el payload del servidor', () => {
    const filas = [{
      rrhh_trabajador_id: 11,
      tramo: 'Tramo 1',
      celdas: {
        '2026-11-10': { hora_ingreso: '07:30', hora_salida: '16:30', tramo: 'Tramo 1' },
        '2026-11-11': {},
      },
    }]
    const fechas = ['2026-11-10', '2026-11-11']
    assert.equal(serializarSeleccion(filas, fechas, { r0: 0, r1: 0, c0: 0, c1: 1 }), '07:30-16:30\t')
    const payload = celdasParaServidor(filas, fechas)
    assert.equal(payload.length, 1)
    assert.equal(payload[0].fecha, '2026-11-10')
  })

  it('el acceso queda solo en el rol Desarrollador', () => {
    const src = readFileSync(join(dir, 'ModuloSeguimiento.jsx'), 'utf8')
    assert.match(src, /permisosBitacora\?\.esDesarrollador/)
    assert.match(src, /BitacoraCargaHorariosModal/)
    assert.match(src, /carga-horarios-btn/)
    assert.match(src, /Registro matricial de horarios/)
    assert.doesNotMatch(src, /esDesarrollador && api &&/)
  })
})
