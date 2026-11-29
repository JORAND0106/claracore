/**
 * C-DES-12 · acero dentro de sólidos 3D (tomar del dibujo).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { metersToWorld, worldToMeters } from './esquemaGeometry.js'
import { extrudeClosedEntity, solidFaceDepthWorld, solidThicknessAlongViewM } from './esquema3dSolids.js'
import {
  buildDistributedBars3d,
  buildLongitudinalBarsFromPoints,
  computeDistributedPieces,
  distributedDepthOffsetsM,
  polylineOutsideSolid,
  polylineToSegmentedSegments,
  recalcAceroSolidoPosition,
  aceroPosColor,
  ACERO_SOLIDO_MSG,
} from './esquemaDespieceAceroSolido.js'
import { computePositionMetrics, round2 } from './esquemaDespiece.js'
import { VARILLA_SEGMENTOS_ID } from './esquemaDespieceSegmented.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const read = (name) => readFileSync(join(__dirname, name), 'utf8')

function plateSolid(wM, dM, hM) {
  // Planta: ancho w (X) × profundidad d (Y); altura h (Z cotas)
  const r = extrudeClosedEntity({
    type: 'rect',
    x1: 0,
    y1: 0,
    x2: metersToWorld(wM),
    y2: metersToWorld(dM),
  }, {
    viewId: 'top',
    cotaSuperior: hM,
    cotaInferior: 0,
  })
  assert.equal(r.ok, true)
  return r.solid
}

function beamSolid(lengthM, widthM, heightM) {
  // Largo en Y (profundidad frontal); sección width×height en frente
  return plateSolid(widthM, lengthM, heightM)
}

describe('caso · acero en sólidos 3D (C-DES-12)', () => {
  it('fórmula N = ceil((L−2c)/s)+1; offsets primera/última a cover', () => {
    assert.equal(computeDistributedPieces(2, 0.05, 0.2), 11)
    assert.equal(distributedDepthOffsetsM(2, 0.05, 0.2).length, 11)
    assert.equal(distributedDepthOffsetsM(2, 0.05, 0.2)[0], 0.05)
    assert.equal(distributedDepthOffsetsM(2, 0.05, 0.2).at(-1), 1.95)
    // L=2,50 → 13 (fórmula); L=2,60 → 14
    assert.equal(computeDistributedPieces(2.5, 0.05, 0.2), 13)
    assert.equal(computeDistributedPieces(2.6, 0.05, 0.2), 14)
  })

  it('a) placa 3×2×0,25 frontal U → L=2,00 N=11; barras dentro', () => {
    const solid = plateSolid(3, 2, 0.25)
    assert.ok(Math.abs(solidThicknessAlongViewM(solid, 'front') - 2) < 1e-9)
    // U en vista frontal: canvas Y = −Z (cota); placa z 0…0,25 → y 0…−12,5
    const poly = {
      points: [
        { x: metersToWorld(0.3), y: -metersToWorld(0.05) },
        { x: metersToWorld(0.3), y: -metersToWorld(0.20) },
        { x: metersToWorld(2.7), y: -metersToWorld(0.20) },
        { x: metersToWorld(2.7), y: -metersToWorld(0.05) },
      ],
    }
    assert.equal(polylineOutsideSolid(poly, solid, 'front', { cotaRefM: 0 }), false)
    const segs = polylineToSegmentedSegments(poly)
    assert.equal(segs.length, 3)
    assert.ok(segs[0].angleDeg !== '')
    const built = buildDistributedBars3d({
      polyline: poly,
      solid,
      viewId: 'front',
      coverM: 0.05,
      spacingM: 0.2,
      cotaRefM: 0,
    })
    assert.equal(built.pieces, 11)
    assert.equal(built.lengthM, 2)
    assert.equal(built.bars.length, 11)
    // Primera y última a 0,05 m / 1,95 m desde la cara cercana (Y)
    const face0 = solidFaceDepthWorld(solid, 'front')
    const y0 = built.bars[0].points[0].y
    const yLast = built.bars[10].points[0].y
    assert.ok(Math.abs(worldToMeters(Math.abs(y0 - face0)) - 0.05) < 1e-6)
    assert.ok(Math.abs(worldToMeters(Math.abs(yLast - face0)) - 1.95) < 1e-6)
  })

  it('b) viga 6 m + 4 puntos → N=4, L=5,90, Longitudinal', () => {
    const solid = beamSolid(6, 0.4, 0.5)
    assert.ok(Math.abs(solidThicknessAlongViewM(solid, 'front') - 6) < 1e-9)
    const points = [
      { x: metersToWorld(0.08), y: -metersToWorld(0.10) },
      { x: metersToWorld(0.16), y: -metersToWorld(0.10) },
      { x: metersToWorld(0.24), y: -metersToWorld(0.10) },
      { x: metersToWorld(0.32), y: -metersToWorld(0.10) },
    ]
    const built = buildLongitudinalBarsFromPoints({
      points,
      solid,
      viewId: 'front',
      coverM: 0.05,
      cotaRefM: 0,
    })
    assert.equal(built.pieces, 4)
    assert.equal(built.lengthM, 5.9)
    assert.equal(built.ubicacion, 'Longitudinal')
    assert.equal(built.bars.length, 4)
    assert.equal(built.shapeId, VARILLA_SEGMENTOS_ID)
    const m = computePositionMetrics({
      id: 'L1', name: 'Long', diameter: '1/2', pieces: built.pieces,
      shapeId: VARILLA_SEGMENTOS_ID, segments: built.segments,
      ubicacion: 'Longitudinal', parrilla: 'Sencilla',
      headingFromHorizontal: true,
    })
    assert.equal(m.ok, true)
    assert.equal(m.partialM, 5.9)
  })

  it('c) al alargar profundidad 2,00→2,50: N=13 y peso actualiza', () => {
    const solidA = plateSolid(3, 2, 0.25)
    const solidB = plateSolid(3, 2.5, 0.25)
    const poly = {
      points: [
        { x: metersToWorld(0.5), y: metersToWorld(0.08) },
        { x: metersToWorld(2.5), y: metersToWorld(0.08) },
      ],
      templatePoints: null,
    }
    const segs = polylineToSegmentedSegments(poly)
    const builtA = buildDistributedBars3d({
      polyline: poly, solid: solidA, viewId: 'front', coverM: 0.05, spacingM: 0.2,
    })
    assert.equal(builtA.pieces, 11)
    let pos = {
      id: 'As1', name: 'As1', diameter: '1/2', pieces: builtA.pieces,
      spacingM: '0,20', shapeId: VARILLA_SEGMENTOS_ID, segments: segs,
      ubicacion: 'Transversal', parrilla: 'Sencilla',
      headingFromHorizontal: true,
      aceroSolido: {
        solidId: solidA.id,
        viewId: 'front',
        coverM: 0.05,
        sourceKind: 'polyline',
        templatePoints: poly.points,
        bars: builtA.bars,
        piecesCalculated: true,
      },
    }
    const mA = computePositionMetrics(pos)
    pos = recalcAceroSolidoPosition(pos, solidB, { cotaRefM: 0 })
    assert.equal(pos.pieces, 13)
    assert.equal(pos.aceroSolido.bars.length, 13)
    const mB = computePositionMetrics(pos)
    assert.equal(mB.ok, true)
    assert.ok(mB.pesoKg > mA.pesoKg)
  })

  it('d) color por posición estable', () => {
    assert.equal(aceroPosColor(0), aceroPosColor(0))
    assert.notEqual(aceroPosColor(0), aceroPosColor(1))
    const panel = read('esquemaDespiecePanel.jsx')
    assert.match(panel, /Tomar del dibujo|despiece-tomar-dibujo|ACERO_SOLIDO/)
    const exp = read('esquemaDespieceExport.js')
    assert.match(exp, /aceroPosColor|aceroSolido|colorSwatch|despiece-pos-color/)
  })

  it('e) varilla fuera del sólido → aviso', () => {
    const solid = plateSolid(3, 2, 0.25)
    const outside = {
      points: [
        { x: metersToWorld(-1), y: metersToWorld(0.1) },
        { x: metersToWorld(-0.5), y: metersToWorld(0.1) },
      ],
    }
    assert.equal(polylineOutsideSolid(outside, solid, 'front'), true)
    assert.equal(ACERO_SOLIDO_MSG.outside, 'La varilla sale del sólido')
  })

  it('contrato C-DES-12 + test:esquema', () => {
    const md = read('CONTRATO_ESQUEMA.md')
    assert.match(md, /C-DES-12/)
    assert.match(md, /esquemaDespieceAceroSolido/)
    assert.match(md, /caso 65|65\./)
    const pkg = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8'))
    assert.match(pkg.scripts['test:esquema'], /esquemaDespieceAceroSolido\.scenario\.test\.js/)
  })
})
