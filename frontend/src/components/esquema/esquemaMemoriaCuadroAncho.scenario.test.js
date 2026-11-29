/**
 * C-OUT-03 / C-OUT-06 · Cuadro de memoria 50 % más ancho;
 * fórmulas y dimensiones completas; 2→3 decimales si la calculadora no cuadra.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  formulaMatchesRowVolume,
  freezeCalcSnapshot,
  buildMemoriaFormulaMatchingVolume,
  fmtMemoria,
  evalMemoriaFormula,
} from './esquema3dCalc.js'
import {
  MEMORIA_TABLE_WIDTH_FACTOR,
  memoriaDisplayRows,
  memoriaFormulaOrDimsLooksTruncated,
  wrapMemoriaText,
  memoriaTextHasWordBreak,
} from './esquema3dCalcExport.js'
import { ESQUEMA_SALIDAS_REFERENCIAS } from './esquemaSalidasReferencia.js'

const here = dirname(fileURLToPath(import.meta.url))

describe('memoria · cuadro ancho + fórmulas completas (C-OUT-03/06)', () => {
  it('factor de ancho del cuadro = 1,5', () => {
    assert.equal(MEMORIA_TABLE_WIDTH_FACTOR, 1.5)
    const src = readFileSync(join(here, 'esquema3dCalcExport.js'), 'utf8')
    assert.match(src, /MEMORIA_TABLE_WIDTH_FACTOR/)
    assert.match(src, /contentW \* MEMORIA_TABLE_WIDTH_FACTOR/)
    const exp = readFileSync(join(here, 'esquemaExport.js'), 'utf8')
    assert.match(exp, /MEMORIA_TABLE_WIDTH_FACTOR/)
  })

  it('2→3 decimales cuando la fórmula a 2 no da el volumen', () => {
    // A 2 dec eval→0,84; a 3 dec → 0,83 (volumen mostrado).
    const L = 1.54
    const h1 = 2.42
    const h2 = 1.916
    const e = 0.25
    const V = 0.83
    const f2 = `${fmtMemoria(L, 2)} × ((${fmtMemoria(h1, 2)} + ${fmtMemoria(h2, 2)}) ÷ 2) × ${fmtMemoria(e, 2)}`
    assert.equal(formulaMatchesRowVolume(f2, V), false, `2dec ${f2} eval=${evalMemoriaFormula(f2)}`)
    const built = buildMemoriaFormulaMatchingVolume((f) => ({
      formula: `${f(L)} × ((${f(h1)} + ${f(h2)}) ÷ 2) × ${f(e)}`,
      dimensiones: `L ${f(L)} · h ${f(h1)} / ${f(h2)} · e ${f(e)}`,
    }), V)
    assert.equal(built.decimals, 3)
    assert.equal(formulaMatchesRowVolume(built.formula, V), true, built.formula)
    assert.match(built.formula, /\d,\d{3}/)
  })

  it('esquema #235: aletas y placa con fórmula completa que cuadra; sin textos cortados', () => {
    const fixture = JSON.parse(
      readFileSync(join(here, 'fixtures/esquema235-cabezal-descole.json'), 'utf8'),
    )
    const solids = fixture.solids3d
    const rows = []
    for (const calc of fixture.volumeCalcs || []) {
      rows.push(...memoriaDisplayRows(freezeCalcSnapshot(calc, solids)))
    }
    assert.ok(rows.length >= 5)

    for (const r of rows) {
      if (r.isNetRow) continue
      const dims = String(r.detail?.dimensiones || '')
      const formula = String(r.detail?.formula || '')
      assert.equal(
        memoriaFormulaOrDimsLooksTruncated(dims),
        false,
        `dimensiones cortadas: «${dims}» (${r.nombre})`,
      )
      assert.equal(
        memoriaFormulaOrDimsLooksTruncated(formula),
        false,
        `fórmula cortada: «${formula}» (${r.nombre})`,
      )
      if (formula.trim()) {
        assert.equal(
          formulaMatchesRowVolume(formula, r.volumeM3),
          true,
          `${r.nombre}: «${formula}» ≠ ${r.volumeM3}`,
        )
      }
    }

    const aletas = rows.filter((r) => /aleta/i.test(r.nombre) && !r.isNetRow)
    assert.ok(aletas.length >= 2)
    for (const r of aletas) {
      assert.match(String(r.detail?.formula || ''), /÷ 2/)
      assert.ok(!memoriaFormulaOrDimsLooksTruncated(r.detail?.formula))
      assert.equal(formulaMatchesRowVolume(r.detail.formula, r.volumeM3), true)
    }
  })

  it('wrapMemoriaText no parte fórmulas largas cuando el ancho alcanza', () => {
    const formula = '1,554 × ((2,430 + 1,890) ÷ 2) × 0,250'
    const ctx = {
      measureText(t) { return { width: String(t || '').length * 7 } },
    }
    const narrow = wrapMemoriaText(ctx, formula, 80, 2)
    assert.ok(narrow.length >= 1)
    // Con ancho generoso (columna ensanchada): una sola línea, sin corte.
    const wide = wrapMemoriaText(ctx, formula, 7 * formula.length + 20, 1)
    assert.deepEqual(wide, [formula])
    assert.equal(memoriaTextHasWordBreak(formula, wide), false)
  })

  it('contrato y referencias documentan cuadro +50 % y fórmulas completas', () => {
    const md = readFileSync(join(here, 'CONTRATO_ESQUEMA.md'), 'utf8')
    assert.match(md, /50\s*%|1,?5\s*×|más ancho/i)
    assert.match(md, /tres decimales|3 decimales|2→3/i)
    assert.match(md, /nunca se cortan|fórmulas? completas|sin cortar/i)
    const ids = ESQUEMA_SALIDAS_REFERENCIAS.map((r) => r.id)
    assert.ok(ids.includes('memoria-cuadro-ancho') || ids.includes('memoria-sin-volumen-igual'))
  })

  it('test:esquema incluye esta prueba', () => {
    const pkg = JSON.parse(readFileSync(join(here, '../../../package.json'), 'utf8'))
    assert.match(pkg.scripts['test:esquema'], /esquemaMemoriaCuadroAncho\.scenario\.test\.js/)
  })
})
