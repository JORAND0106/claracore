/**
 * C-OUT-10/18 · Esquemas de versión antigua: editar, renombrar y guardar
 * como cualquier esquema actual (nombre + escena + historial).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildEsquemaHistorialEntrada,
  esEntradaEsquema,
  esNombreArchivoEsquema,
  listarEsquemasDelReporte,
  nombreEsquemaParaEditor,
  planificarActualizacionVersionEsquema,
} from './sicoeEsquemasReporte.js'
import { resolverEscenaGuardado } from './sicoeEsquemasFlujo.js'
import {
  migrateEsquemaSceneToCurrent,
  isLegacyEsquemaScene,
  ESQUEMA_SCENE_VERSION,
} from '../../components/esquema/esquemaScenePersist.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const read = (name) => readFileSync(join(__dirname, name), 'utf8')

/** Fixture estilo #164: escena sin version, sin título, con sólido + cálculo. */
function escenaAntigua164() {
  return {
    objects: [{ id: 'o1', type: 'polilinea', closed: true, points: [
      { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 40 }, { x: 0, y: 40 },
    ] }],
    solids3d: [{
      id: 's1',
      type: 'solid3d',
      cells: [{ z0: 0, z1: 0.25, ring: [
        { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 40 }, { x: 0, y: 40 },
      ] }],
    }],
    volumeCalcs: [{ id: 'c1', name: 'Bases', lines: [{ solidId: 's1', op: 'suma' }] }],
    // sin version / title → legacy
  }
}

describe('caso · esquema antiguo editar + renombrar + guardar', () => {
  it('migra escena antigua al formato actual conservando sólidos/cálculos', () => {
    const raw = escenaAntigua164()
    assert.equal(isLegacyEsquemaScene(raw), true)
    const migrated = migrateEsquemaSceneToCurrent(raw, { nombre: 'Cabezal descole' })
    assert.ok(migrated)
    assert.equal(migrated.version, ESQUEMA_SCENE_VERSION)
    assert.equal(migrated.title, 'Cabezal descole')
    assert.equal(migrated.solids3d.length, 1)
    assert.equal(migrated.volumeCalcs.length, 1)
    assert.equal(isLegacyEsquemaScene(migrated), false)
  })

  it('legacy sin origen/kind pero con escena cuenta como esquema', () => {
    const g = {
      url: 'https://cdn/grafico_164.png',
      numero: 164,
      scene: escenaAntigua164(),
    }
    assert.equal(esEntradaEsquema(g), true)
    const lista = listarEsquemasDelReporte([{
      id: 1,
      numero_registro: 10,
      graficos_historial: [g],
    }])
    assert.equal(lista.length, 1)
    assert.equal(lista[0].numero, 164)
    assert.ok(lista[0].scene)
  })

  it('editar+renombrar: extras.title y escena del editor llegan a la entrada', () => {
    const sceneOld = escenaAntigua164()
    const sceneNew = migrateEsquemaSceneToCurrent({
      ...sceneOld,
      solids3d: [{
        ...sceneOld.solids3d[0],
        cells: [{ z0: 0, z1: 0.30, ring: sceneOld.solids3d[0].cells[0].ring }],
      }],
    }, { nombre: 'Nombre nuevo' })
    const extras = { title: 'Nombre nuevo', scene: sceneNew }
    const target = {
      esquema_id: 'num:164',
      numero: 164,
      nombre: 'Esquema 164',
      scene: sceneOld,
      url: 'https://cdn/old.png',
      registros: [{ id: 99, numero_registro: 1 }],
    }
    // Mismo criterio que persistirNuevaVersion tras el fix.
    const nombreIn = extras?.title || target?.nombre
    assert.equal(nombreIn, 'Nombre nuevo')
    const scene = resolverEscenaGuardado(extras, target.scene)
    assert.equal(scene.title, 'Nombre nuevo')
    assert.equal(scene.solids3d[0].cells[0].z1, 0.30)

    const entrada = buildEsquemaHistorialEntrada({
      url: 'https://cdn/new.png',
      numero: target.numero,
      nombre: nombreIn,
      esquemaId: target.esquema_id,
      scene,
      reporteId: 83,
    })
    assert.equal(entrada.nombre, 'Nombre nuevo')
    assert.equal(entrada.esquema_id, 'num:164')
    assert.equal(entrada.numero, 164)
    assert.ok(entrada.scene)

    const regs = [{
      id: 99,
      numero_registro: 1,
      reporte_id: 83,
      graficos_historial: [{
        url: target.url,
        numero: 164,
        esquema_id: 'num:164',
        origen: 'esquema',
        kind: 'esquema',
        nombre: target.nombre,
        scene: sceneOld,
      }],
    }]
    const { patches } = planificarActualizacionVersionEsquema({
      registros: regs,
      entradaNueva: entrada,
    })
    assert.equal(patches.length, 1)
    const hist = patches[0].body.graficos_historial
    const hit = hist.find((g) => Number(g.numero) === 164)
    assert.equal(hit.nombre, 'Nombre nuevo')
    assert.equal(hit.url, 'https://cdn/new.png')
    assert.equal(hit.scene.solids3d[0].cells[0].z1, 0.30)
    assert.equal(patches[0].body.grafico_descripcion, 'Nombre nuevo')
  })

  it('nombreEsquemaParaEditor prefiere scene.title y evita esquema_*.png', () => {
    assert.equal(esNombreArchivoEsquema('esquema_1793043566410.png'), true)
    assert.equal(
      nombreEsquemaParaEditor({
        nombre: 'esquema_1793043566410.png',
        scene: { title: 'Cabezal de descole', version: 1 },
      }),
      'Cabezal de descole',
    )
    assert.equal(
      nombreEsquemaParaEditor({ nombre: 'esquema_1793043566410.png', scene: null }),
      '',
    )
    assert.equal(
      nombreEsquemaParaEditor({ nombre: 'Bases placa', scene: null }),
      'Bases placa',
    )
  })

  it('modal Sicoe: extras.title prevalece; migra; PNG fondo; nombre legible', () => {
    const modal = read('SicoeEsquemasReporteModal.jsx')
    assert.match(modal, /nombreIn:\s*extras\?\.title\s*\|\|\s*target\?\.nombre/)
    assert.match(modal, /migrateEsquemaSceneToCurrent/)
    assert.match(modal, /nombreEsquemaParaEditor/)
    assert.match(modal, /urlADataUriParaEsquema/)
    assert.match(modal, /editInitialDataUri/)
    assert.match(modal, /editTargetRef/)
  })

  it('editor: migra legacy al abrir; popup de título prefija esquemaNombre', () => {
    const editor = readFileSync(
      join(__dirname, '../../components/esquema/EsquemaEditorModal.jsx'),
      'utf8',
    )
    assert.match(editor, /esquemaNombre\s*=\s*''/)
    assert.match(editor, /esquemaNombreRef/)
    assert.match(editor, /lastSavedTitleRef/)
    assert.match(editor, /titleChanged/)
    assert.match(editor, /\(Editar\|Nuevo\)/)
    assert.match(editor, /migrateEsquemaSceneToCurrent\(initialSceneSnapshot/)
  })

  it('sceneFromSaveExtras migra y aplica extras.title', () => {
    const persist = readFileSync(
      join(__dirname, '../../components/esquema/esquemaScenePersist.js'),
      'utf8',
    )
    assert.match(persist, /function sceneFromSaveExtras/)
    assert.match(persist, /migrateEsquemaSceneToCurrent/)
    assert.match(persist, /extras\.title/)
  })

  it('App registro y Bitácora persisten extras.title al reeditar', () => {
    const app = readFileSync(join(__dirname, '../../App.jsx'), 'utf8')
    assert.match(app, /nombre:\s*nombreEsquema/)
    assert.match(app, /esquemaNombre=\{/)
    const bitSrc = readFileSync(
      join(__dirname, '../seguimiento/BitacoraAdjuntos.jsx'),
      'utf8',
    )
    assert.match(bitSrc, /extras\?\.title/)
    assert.match(bitSrc, /nombre:\s*nombreNuevo/)
  })

  it('no pisa escena con contenido por vacía; modal bloquea guardar vacío', () => {
    const prev = escenaAntigua164()
    const vacia = { version: 1, title: 'x', objects: [], solids3d: [], volumeCalcs: [] }
    assert.equal(
      resolverEscenaGuardado({ scene: vacia }, prev).solids3d.length,
      1,
    )
    const modal = read('SicoeEsquemasReporteModal.jsx')
    assert.match(modal, /escenaTieneContenido/)
  })

  it('contrato + test:esquema', () => {
    const md = readFileSync(
      join(__dirname, '../../components/esquema/CONTRATO_ESQUEMA.md'),
      'utf8',
    )
    assert.match(md, /versión antigua|versiones antiguas|esquema antiguo/i)
    assert.match(md, /sicoeEsquemaAntiguoGuardar/)
    const pkg = JSON.parse(readFileSync(
      join(__dirname, '../../../package.json'),
      'utf8',
    ))
    assert.match(pkg.scripts['test:esquema'], /sicoeEsquemaAntiguoGuardar\.scenario\.test\.js/)
  })
})
