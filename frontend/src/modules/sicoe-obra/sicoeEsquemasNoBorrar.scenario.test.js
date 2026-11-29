/**
 * C-OUT-18 · Prueba de no borrado: cada camino de «quitar/eliminar» solo desasigna;
 * el esquema (y sus versiones) sobrevive.
 * Bloquea despliegue si falla (cableado en test:esquema).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { esquemaPuedeBorrarse } from './sicoeEsquemaRescate.js'
import {
  etiquetaQuitarGraficoDeRegistro,
  quitarGraficoDeRegistro,
} from './sicoeEsquemasDurables.js'
import { planificarAsignacionEsquema, buildEsquemaHistorialEntrada } from './sicoeEsquemasReporte.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '../../..')

describe('C-OUT-18 · ningún camino borra un esquema', () => {
  it('esquemaPuedeBorrarse siempre false', () => {
    assert.equal(esquemaPuedeBorrarse(), false)
  })

  it('UI hoja registro: etiqueta «Quitar de este registro» para esquemas (nunca Eliminar)', () => {
    const app = readFileSync(join(root, 'src/App.jsx'), 'utf8')
    assert.match(app, /etiquetaQuitarGraficoDeRegistro|Quitar de este registro/)
    assert.match(app, /quitarGraficoDeRegistro/)
    assert.doesNotMatch(
      app,
      /confirm\('¿Eliminar este gráfico del registro/,
    )
    assert.equal(
      etiquetaQuitarGraficoDeRegistro({ origen: 'esquema', kind: 'esquema', esquema_id: 'x', url: 'u' }),
      'Quitar de este registro',
    )
  })

  it('quitarGraficoDeRegistro: PUT desasigna y llama upsert durable (mock)', async () => {
    const calls = []
    const entrada = buildEsquemaHistorialEntrada({
      url: 'https://cdn/esq.png',
      numero: 99,
      nombre: 'Prueba',
      esquemaId: 'esq-noborrar',
      scene: { volumeCalcs: [{ lines: [{ solidId: 'a' }] }] },
      reporteId: 115,
    })
    const registro = {
      id: 1,
      reporte_id: 115,
      numero_registro: 10,
      graficos_historial: [entrada],
    }
    // Intercept fetch for durable upsert
    const origFetch = globalThis.fetch
    globalThis.fetch = async (url, opts) => {
      calls.push({ url: String(url), method: opts?.method, body: opts?.body })
      return { ok: true, json: async () => ({ ok: true, esquema: { esquema_id: 'esq-noborrar' } }), text: async () => '' }
    }
    try {
      const r = await quitarGraficoDeRegistro({
        API_URL: 'https://api.test',
        contratoId: 3,
        hdrs: { Authorization: 'Bearer x' },
        registro,
        graficosLista: [entrada],
        graficoIdx: 0,
        apiCallSicoe: async (method, path, body) => {
          calls.push({ apiCall: true, method, path, body })
          return body
        },
      })
      assert.equal(r.ok, true)
      assert.equal(r.eraEsquema, true)
      assert.equal(r.nuevoHist.length, 0)
      assert.ok(calls.some((c) => c.apiCall && c.method === 'PUT'))
      assert.ok(calls.some((c) => String(c.url || '').includes('/esquemas/upsert')))
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('desasignar todos (planificador): historial sin esquema en registros; entrada intacta', () => {
    const entrada = buildEsquemaHistorialEntrada({
      url: 'https://cdn/esq.png',
      numero: 7,
      nombre: 'A',
      esquemaId: 'esq-a',
      scene: { solids: [{}], volumeCalcs: [] },
    })
    const regs = [
      { id: 1, reporte_id: 1, numero_registro: 1, graficos_historial: [entrada] },
      { id: 2, reporte_id: 1, numero_registro: 2, graficos_historial: [entrada] },
    ]
    const { patches } = planificarAsignacionEsquema({
      registros: regs,
      entrada,
      idsDeseados: [],
    })
    assert.equal(patches.length, 2)
    for (const p of patches) {
      assert.ok(!p.body.graficos_historial.some((g) => g.esquema_id === 'esq-a'))
    }
    // La entrada canónica sigue existiendo (no se mutó a null)
    assert.equal(entrada.esquema_id, 'esq-a')
    assert.ok(entrada.url)
  })

  it('servidor: proteger_put + archivar en main.py / sicoe_esquemas_durables', () => {
    const main = readFileSync(join(root, '../backend/main.py'), 'utf8')
    assert.match(main, /_so_proteger_esquemas_put|proteger_put_graficos_historial/)
    assert.match(main, /_so_archivar_esquemas_regs/)
    assert.match(main, /esquemas\/upsert/)
    assert.match(main, /versiones\/\{version\}\/restaurar/)
    const mod = readFileSync(join(root, '../backend/sicoe_esquemas_durables.py'), 'utf8')
    assert.match(mod, /def proteger_put_graficos_historial/)
    assert.match(mod, /def archivar_antes_de_borrar_registros/)
    assert.match(mod, /def restaurar_version/)
    assert.match(mod, /so_esquema_versiones/)
  })

  it('migración CRITICAL so_esquemas_durables', () => {
    const runner = readFileSync(join(root, '../backend/schema_migrations_runner.py'), 'utf8')
    assert.match(runner, /20261129180000_so_esquemas_durables\.sql/)
    const sql = readFileSync(join(root, '../backend/migrations/20261129180000_so_esquemas_durables.sql'), 'utf8')
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.so_esquemas/)
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.so_esquema_versiones/)
  })

  it('contrato: ningún esquema ni versión se borra', () => {
    const md = readFileSync(join(here, '../../components/esquema/CONTRATO_ESQUEMA.md'), 'utf8')
    assert.match(md, /ningún esquema ni versión|no se borra bajo ninguna|nunca se borran/i)
    assert.match(md, /Quitar de este registro/)
    assert.match(md, /historial de versiones|so_esquema_versiones/i)
  })

  it('modal Esquemas expone Historial', () => {
    const modal = readFileSync(join(here, 'SicoeEsquemasReporteModal.jsx'), 'utf8')
    assert.match(modal, /sicoe-esquema-historial/)
    assert.match(modal, /restaurarVersionEsquema|restaurarHistorial/)
    assert.match(modal, /persistirEsquemaDurable/)
  })
})
