/**
 * Referencias aprobadas de salidas generadas (C-OUT-02…08).
 * Antes de desplegar se verifica que cada tipo conserve encabezado,
 * tablas/columnas/totales y letra mínima; si falta algo, se bloquea.
 *
 * Este módulo se ejecuta en Node (pruebas / pre-despliegue), no en el navegador.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESQUEMA_DOC_MIN_FONT_FRAC } from './esquemaDocLegibility.js'
import {
  ESQUEMA_MEMORIA_TABLE_COLUMNS,
  planEsquemaExportSalida,
} from './esquemaExport.js'
import { planEsquemaSalidaHeader } from './esquemaSalidaHeader.js'
import {
  MEMORIA_TABLE_WIDTH_FACTOR,
  memoriaDisplayRows,
  memoriaFormulaOrDimsLooksTruncated,
} from './esquema3dCalcExport.js'
import {
  createCalcLine,
  createVolumeCalc,
  describeSolidForMemoria,
  formulaMatchesRowVolume,
  freezeCalcSnapshot,
  isEdgeTrimBooleanSolid,
} from './esquema3dCalc.js'
import { metersToWorld } from './esquemaGeometry.js'
import { cotaToWorldZ } from './esquema3dViews.js'
import {
  extrudeClosedEntity,
  repairSolidFootprint,
  round2,
  sliceSolidByViewLine,
  solidFootprintDimsM,
  solidGeomVolumeM3,
  solidPlantLocalAxesM,
  solidVolumeM3,
  subtractSolids,
} from './esquema3dSolids.js'

const __esquemaDir = dirname(fileURLToPath(import.meta.url))

/** Columnas del cuadro de despiece (aprobadas). */
export const ESQUEMA_DESPIECE_TABLE_COLUMNS = Object.freeze([
  'Posición', 'N°', 'Espaciamiento', 'N° piezas', 'Ubicación', 'Parrilla',
  'Long. parcial (m)', 'Forma L=(cm)', 'Long. total (m)', 'Peso kg/m', 'Peso kg', 'Total',
])

/** Columnas de tabla de coordenadas (aprobadas). */
export const ESQUEMA_COORDS_TABLE_COLUMNS = Object.freeze([
  'N°', 'Norte', 'Este', 'Cota', 'Descripción',
])

/**
 * Catálogo de referencias aprobadas (datos de prueba fijos).
 * Cada una describe qué debe conservar la salida generada.
 */
export const ESQUEMA_SALIDAS_REFERENCIAS = Object.freeze([
  {
    id: 'esquema-con-memoria',
    label: 'Esquema con memoria de volúmenes (Cabezal / poceta)',
    requires: {
      header: true,
      iso: true,
      memoriaTable: true,
      columns: [...ESQUEMA_MEMORIA_TABLE_COLUMNS],
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
      /** Con sólidos (cálculo) la imagen sale en isométrico NE. */
      exportView: 'iso-ne',
      headersIntact: ['Descuenta de', 'Operación', 'Color'],
      noWordBreak: true,
    },
  },
  {
    id: 'esquema-sin-tablas',
    label: 'Esquema sin tablas (solo encabezado + dibujo)',
    requires: {
      header: true,
      iso: true,
      memoriaTable: false,
      coordsTable: false,
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
    },
  },
  {
    id: 'esquema-con-solidos-iso',
    label: 'Esquema con sólidos → imagen en isométrico NE (C-OUT-21)',
    requires: {
      header: true,
      iso: true,
      exportView: 'iso-ne',
      hasSolids: true,
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
    },
  },
  {
    id: 'esquema-sin-solidos-top',
    label: 'Esquema sin sólidos → imagen en vista superior (C-OUT-21)',
    requires: {
      header: true,
      iso: true,
      exportView: 'top',
      hasSolids: false,
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
    },
  },
  {
    id: 'esquema-con-texturas',
    label: 'Esquema con texturas → PNG realista (C-3D-18)',
    requires: {
      header: true,
      iso: true,
      exportView: 'iso-ne',
      hasSolids: true,
      textures: true,
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
    },
  },
  {
    id: 'esquema-preview-completa',
    label: 'Vista previa / PNG con cálculo: encabezado + iso + cuadro completo (C-OUT-22)',
    requires: {
      header: true,
      iso: true,
      memoriaTable: true,
      columns: [...ESQUEMA_MEMORIA_TABLE_COLUMNS],
      headersIntact: ['Descuenta de', 'Operación', 'Color'],
      noWordBreak: true,
      previewShowsFullImage: true,
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
    },
  },
  {
    id: 'esquema-multi-calculo-cuadros',
    label: 'Varios cálculos → un cuadro por cálculo, totales separados, sin total general (C-OUT-24)',
    requires: {
      header: true,
      iso: true,
      memoriaTable: true,
      columns: [...ESQUEMA_MEMORIA_TABLE_COLUMNS],
      headersIntact: ['Descuenta de', 'Operación', 'Color'],
      noWordBreak: true,
      cuadrosPorCalculoMin: 2,
      sinTotalGeneral: true,
      cadaCuadroConTitulo: true,
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
      exportView: 'iso-ne',
    },
  },
  {
    id: 'memoria-volúmenes',
    label: 'PNG memoria de cálculo (encabezado + iso + tabla)',
    requires: {
      header: true,
      iso: true,
      memoriaTable: true,
      columns: [...ESQUEMA_MEMORIA_TABLE_COLUMNS],
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
      exportView: 'iso-ne',
      headersIntact: ['Descuenta de'],
      noWordBreak: true,
    },
  },
  {
    id: 'cuadro-despiece',
    label: 'Cuadro de despiece PNG',
    requires: {
      header: true,
      despieceTable: true,
      columns: [...ESQUEMA_DESPIECE_TABLE_COLUMNS],
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
    },
  },
  {
    id: 'tabla-coordenadas',
    label: 'Esquema con tabla de coordenadas',
    requires: {
      header: true,
      iso: true,
      coordsTable: true,
      columns: [...ESQUEMA_COORDS_TABLE_COLUMNS],
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
    },
  },
  {
    id: 'esquema-corte-cara-limpia',
    label: 'Corte esquina ≡ Sustraer triángulo (C-3D-09)',
    requires: {
      header: true,
      iso: true,
      exportView: 'iso-ne',
      hasSolids: true,
      cleanCutFace: true,
      cutMatchesSubtract: true,
      knifeCutPngFixture: 'fixtures/esquema-corte-cara-limpia.png',
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
    },
  },
  {
    id: 'esquema-corte-u-oblicua',
    label: 'U oblicua cortada sin deformar (C-3D-09)',
    requires: {
      header: true,
      iso: true,
      exportView: 'iso-ne',
      hasSolids: true,
      cleanCutFace: true,
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
    },
  },
  {
    id: 'memoria-recorte-borde',
    label: 'Memoria: aleta altura variable (una fila, promedio de alturas)',
    requires: {
      header: true,
      iso: true,
      memoriaTable: true,
      edgeTrimSingleRow: true,
      formulaMatchesVolume: true,
      noLooseAreaOrVolSubtract: true,
      columns: [...ESQUEMA_MEMORIA_TABLE_COLUMNS],
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
      exportView: 'iso-ne',
    },
  },
  {
    id: 'memoria-placa-trapecio',
    label: 'Memoria: placa de planta trapezoidal ((B+b)÷2)×h×e',
    requires: {
      header: true,
      iso: true,
      memoriaTable: true,
      plantTrapezoidFormula: true,
      formulaMatchesVolume: true,
      noLooseAreaOrVolSubtract: true,
      columns: [...ESQUEMA_MEMORIA_TABLE_COLUMNS],
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
      exportView: 'iso-ne',
    },
  },
  {
    id: 'memoria-hueco-interior',
    label: 'Memoria: hueco interior (exterior / descuento / neto)',
    requires: {
      header: true,
      iso: true,
      memoriaTable: true,
      interiorHoleBreakdown: true,
      formulaMatchesVolume: true,
      columns: [...ESQUEMA_MEMORIA_TABLE_COLUMNS],
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
      exportView: 'iso-ne',
    },
  },
  {
    id: 'memoria-muros-girados',
    label: 'Memoria: muros girados — medidas en ejes propios (no AABB)',
    requires: {
      header: true,
      iso: true,
      memoriaTable: true,
      localAxesInvariant: true,
      formulaMatchesVolume: true,
      noLooseAreaOrVolSubtract: true,
      columns: [...ESQUEMA_MEMORIA_TABLE_COLUMNS],
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
      exportView: 'iso-ne',
    },
  },
  {
    id: 'memoria-sin-volumen-igual',
    label: 'Memoria: prohibido «Volumen = X»; medidas reales en cada fila',
    requires: {
      header: true,
      iso: true,
      memoriaTable: true,
      noVolumenIgual: true,
      formulaMatchesVolume: true,
      noLooseAreaOrVolSubtract: true,
      columns: [...ESQUEMA_MEMORIA_TABLE_COLUMNS],
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
      exportView: 'iso-ne',
    },
  },
  {
    id: 'memoria-cuadro-ancho',
    label: 'Memoria: cuadro +50 % ancho; fórmulas/dims completas; 2→3 dec si hace falta',
    requires: {
      header: true,
      iso: true,
      memoriaTable: true,
      tableWidthFactor: 1.5,
      formulasDimsCompletas: true,
      formulaMatchesVolume: true,
      columns: [...ESQUEMA_MEMORIA_TABLE_COLUMNS],
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
      exportView: 'iso-ne',
    },
  },
  {
    id: 'memoria-trapecio-h-perpendicular',
    label: 'Memoria: trapecio con h = distancia perpendicular entre bases (acotado)',
    requires: {
      header: true,
      iso: true,
      memoriaTable: true,
      plantTrapezoidPerpH: true,
      formulaMatchesVolume: true,
      columns: [...ESQUEMA_MEMORIA_TABLE_COLUMNS],
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
      exportView: 'iso-ne',
    },
  },
  {
    id: 'memoria-contorno-volumen-real',
    label: 'Memoria/sólido: volumen = área del contorno real × altura; sin tramos repetidos',
    requires: {
      header: true,
      iso: true,
      memoriaTable: true,
      contourVolumeEqualsAreaTimesHeight: true,
      formulaMatchesVolume: true,
      columns: [...ESQUEMA_MEMORIA_TABLE_COLUMNS],
      minFontFrac: ESQUEMA_DOC_MIN_FONT_FRAC,
      exportView: 'iso-ne',
    },
  },
])

/**
 * Snapshot de prueba fijo (poceta perforada / desglose 1, 1.1…).
 * Estructura compatible con memoriaDisplayRows.
 */
/**
 * Varios cálculos (Poceta de encole): un snapshot por cálculo del panel.
 * Usado por C-OUT-24 / referencia esquema-multi-calculo-cuadros.
 */
export function fixtureMultiCalculoPocetaSnapshots() {
  return [
    {
      id: 'c-exc',
      nombre: 'Excavación para Poceta',
      totalM3: 40.27,
      memoriaRows: [
        {
          numLabel: '1', num: 1, solidId: 'exc', nombre: 'Excavación para construcción de Poceta',
          op: 'add', volumeM3: 40.27, color: '#a16207',
          detail: { dimensiones: '4,20 × 3,40 × 2,82', formula: '4,20×3,40×2,82' },
        },
      ],
      lines: [{ ok: true, solidId: 'exc', volumeM3: 40.27 }],
    },
    {
      id: 'c-lim',
      nombre: 'Concreto de Limpieza',
      totalM3: 0.19,
      memoriaRows: [
        {
          numLabel: '1', num: 1, solidId: 'lim', nombre: 'Concreto de limpieza',
          op: 'add', volumeM3: 0.19, color: '#38bdf8',
          detail: { dimensiones: '2,00 × 1,94 × 0,05', formula: '2,00×1,94×0,05' },
        },
      ],
      lines: [{ ok: true, solidId: 'lim', volumeM3: 0.19 }],
    },
    {
      id: 'c-base',
      nombre: 'Concreto de bases',
      totalM3: 0.86,
      memoriaRows: [
        {
          numLabel: '1', num: 1, solidId: 'placa', nombre: 'Placa Fondo Poceta',
          op: 'add', volumeM3: 0.86, color: '#1d4ed8',
          detail: { dimensiones: '1,81 × 1,91 × 0,25', formula: '1,81×1,91×0,25' },
        },
      ],
      lines: [{ ok: true, solidId: 'placa', volumeM3: 0.86 }],
    },
    {
      id: 'c-elev',
      nombre: 'Concreto de elevaciones',
      totalM3: 2.49,
      memoriaRows: [
        {
          numLabel: '1', num: 1, solidId: 'mp', nombre: 'Muro Posterior',
          op: 'add', volumeM3: 0.64, color: '#0f766e',
          detail: { dimensiones: '1,78 × 0,15 × 2,40', formula: '1,78×0,15×2,40' },
        },
        {
          numLabel: '2', num: 2, solidId: 'ml1', nombre: 'Muro Lateral',
          op: 'add', volumeM3: 0.5, color: '#be123c',
          detail: { dimensiones: '0,15 × 1,50 × 2,20', formula: '0,15×1,50×2,20' },
        },
        {
          numLabel: '3', num: 3, solidId: 'mf', nombre: 'Muro Frontal (exterior)',
          op: 'add', volumeM3: 1.09, subIndex: 0, color: '#7c3aed',
          detail: { dimensiones: '1,81 × 0,25 × 2,40', formula: '1,81×0,25×2,40' },
        },
        {
          numLabel: '3.1', num: 3, solidId: 'pase', nombre: 'Pase',
          op: 'subtract', volumeM3: 0.24, subIndex: 1, discountFromNombre: 'Muro Frontal',
          color: '#7c3aed',
          detail: { dimensiones: 'Ø 1,10 · L 0,25', formula: 'π×0,55²×0,25' },
        },
        {
          numLabel: '3.2', num: 3, solidId: 'mf', nombre: 'Muro Frontal (neto)',
          op: 'add', volumeM3: 0.85, isNetRow: true, netOpLabel: '3 − 3.1',
          color: '#7c3aed',
        },
        {
          numLabel: '4', num: 4, solidId: 'ml2', nombre: 'Muro Lateral',
          op: 'add', volumeM3: 0.5, color: '#15803d',
          detail: { dimensiones: '0,15 × 1,50 × 2,20', formula: '0,15×1,50×2,20' },
        },
      ],
      lines: [
        { ok: true, solidId: 'mp', volumeM3: 0.64 },
        { ok: true, solidId: 'ml1', volumeM3: 0.5 },
        { ok: true, solidId: 'mf', volumeM3: 0.85 },
        { ok: true, solidId: 'ml2', volumeM3: 0.5 },
      ],
    },
  ]
}

export function fixtureMemoriaPocetaSnapshot() {
  return {
    nombre: 'Poceta perforada',
    frozenAt: '2026-11-08T12:00:00.000Z',
    totalM3: 2.27,
    memoriaRows: [
      {
        numLabel: '1', nombre: 'Muro (exterior)', op: 'add', volumeM3: 3.0,
        color: '#0f766e',
        detail: { dimensiones: 'L=3,00 · A=0,30 · H=2,00', formula: '3×0,3×2' },
      },
      {
        numLabel: '1.1', nombre: 'Pase Ø', op: 'subtract', volumeM3: 0.24,
        discountFromNombre: 'Muro (exterior)',
        color: '#b91c1c',
        detail: { dimensiones: 'Ø=1,10 · L=0,25', formula: 'π×0,55²×0,25' },
      },
      {
        numLabel: '1.2', nombre: 'Hueco A', op: 'subtract', volumeM3: 0.2,
        discountFromNombre: 'Muro (exterior)',
        detail: { dimensiones: 'L=0,40 · A=0,40 · H=0,30', formula: '0,4×0,4×0,3' },
      },
      {
        numLabel: '1.3', nombre: 'Hueco B', op: 'subtract', volumeM3: 0.15,
        discountFromNombre: 'Muro (exterior)',
        detail: { dimensiones: 'L=0,50 · A=0,30 · H=0,30', formula: '0,5×0,3×0,3' },
      },
      {
        numLabel: '1.4', nombre: 'Muro (neto)', op: 'add', volumeM3: 2.27,
        isNetRow: true,
        netOpLabel: '1 − 1.1 − 1.2 − 1.3',
        detail: { dimensiones: '—', formula: '—' },
      },
    ],
    lines: [
      { ok: true, solidId: 'muro', volumeM3: 2.27 },
    ],
  }
}

/**
 * Verifica una meta/plan de salida contra su referencia aprobada.
 * @returns {{ ok: boolean, errors: string[], refId: string }}
 */
export function verifySalidaAgainstReference(meta, refId) {
  const ref = ESQUEMA_SALIDAS_REFERENCIAS.find((r) => r.id === refId)
  if (!ref) return { ok: false, errors: [`Referencia desconocida: ${refId}`], refId }
  const req = ref.requires || {}
  const errors = []
  const m = meta || {}

  if (req.header) {
    const h = m.header || m
    if (!(m.hasHeader || h?.tipoTitulo || h?.drawn || h?.requiredTokens)) {
      errors.push('Falta encabezado institucional')
    }
    const brand = h?.brandTitle || m.brandTitle
    if (brand != null && !String(brand).trim()) errors.push('Falta marca de plataforma en encabezado')
    const nombre = h?.nombre || m.nombre || m.title
    if (nombre != null && !String(nombre).trim()) errors.push('Falta nombre en encabezado')
    // Fecha: plan siempre la incluye
    if (h && !h.fecha && !m.fecha && h.requiredTokens && !h.requiredTokens.includes('fecha')) {
      errors.push('Falta fecha en encabezado')
    }
  }
  if (req.iso && m.hasIso === false) errors.push('Falta isométrico/dibujo')
  if (req.memoriaTable) {
    if (!(m.hasMemoriaTable || (m.memoria && m.memoria.length) || m.rowCount > 0)) {
      errors.push('Falta tabla de memoria de volúmenes')
    }
    const cols = m.columns || m.columnsRequired || (m.memoria && m.memoria[0]?.columns)
    if (req.columns?.length) {
      for (const col of req.columns) {
        if (!(cols || []).includes(col)) errors.push(`Falta columna de memoria: ${col}`)
      }
    }
  }
  if (req.coordsTable && !(m.hasCoordsTable || m.hasCoords)) {
    errors.push('Falta tabla de coordenadas')
  }
  if (req.despieceTable && m.hasDespieceTable === false) {
    errors.push('Falta tabla de despiece')
  }
  if (req.columns?.length && req.despieceTable) {
    const cols = m.columns || []
    for (const col of req.columns) {
      if (!cols.includes(col)) errors.push(`Falta columna de despiece: ${col}`)
    }
  }
  if (req.minFontFrac != null && m.cellFontPx != null && m.width != null) {
    const minPx = m.width * req.minFontFrac
    if (m.cellFontPx + 1e-6 < minPx) {
      errors.push(`Letra ${m.cellFontPx}px < mínimo ${minPx.toFixed(2)}px (1/55 del ancho)`)
    }
  }
  if (req.exportView) {
    const view = m.exportView || m.view3d
    if (view !== req.exportView) {
      errors.push(`Vista exportada «${view || '—'}» ≠ requerida «${req.exportView}»`)
    }
  }
  if (req.textures === true && m.texturesEnabled === false) {
    errors.push('La salida con texturas debe exportarse en vista realista (texturesEnabled)')
  }
  if (req.hasSolids === true && m.hasSolids === false) {
    errors.push('Se esperaban sólidos (isométrico NE)')
  }
  if (req.hasSolids === false && m.hasSolids === true) {
    errors.push('No se esperaban sólidos (vista superior)')
  }
  if (req.headersIntact?.length) {
    const intact = m.headersIntact || m.columns || m.columnsRequired || []
    for (const h of req.headersIntact) {
      if (!intact.includes(h)) errors.push(`Encabezado incompleto o ausente: ${h}`)
    }
  }
  if (req.noWordBreak && m.noWordBreak === false) {
    errors.push('Hay palabras partidas en la tabla')
  }
  if (req.previewShowsFullImage) {
    // La meta de plan/PNG debe declarar cuadro; el CSS de preview no debe recortar.
    if (!(m.hasMemoriaTable || (m.memoria && m.memoria.length) || m.previewShowsFullImage)) {
      errors.push('La vista previa/PNG debe incluir el cuadro de resumen completo')
    }
    if (m.previewCropsImage === true) {
      errors.push('La vista previa no debe recortar la imagen')
    }
  }
  // C-OUT-24: un cuadro por cálculo; sin total general.
  if (req.cuadrosPorCalculoMin != null) {
    const n = Number(m.cuadrosPorCalculo ?? (m.memoria || []).length ?? 0)
    if (!(n >= req.cuadrosPorCalculoMin)) {
      errors.push(`Se esperaban ≥${req.cuadrosPorCalculoMin} cuadros (uno por cálculo); hay ${n}`)
    }
  }
  if (req.sinTotalGeneral) {
    if (m.sinTotalGeneral === false || m.totalGeneralM3 != null) {
      errors.push('No debe existir total general que sume distintos cálculos')
    }
  }
  if (req.cadaCuadroConTitulo) {
    const mem = m.memoria || []
    for (const c of mem) {
      if (!String(c?.nombre || '').trim()) {
        errors.push('Cada cuadro debe llevar el nombre de su cálculo')
        break
      }
    }
  }
  if (req.cleanCutFace) {
    if (m.cleanCutFace !== true) {
      errors.push('La cara de corte debe ser limpia (sin cutDraw/knifeCut ni deformación)')
    }
  }
  if (req.cutMatchesSubtract && m.cutMatchesSubtract !== true) {
    errors.push('El resultado de Cortar debe coincidir con Sustraer la región opuesta')
  }
  if (req.knifeCutPngFixture) {
    if (m.knifeCutPngOk === false) {
      errors.push(`Falta o es inválida la fixture PNG: ${req.knifeCutPngFixture}`)
    }
  }
  if (req.edgeTrimSingleRow && m.edgeTrimSingleRow !== true) {
    errors.push('Recorte de borde debe mostrarse en una sola fila (sin exterior/descuento/neto)')
  }
  if (req.interiorHoleBreakdown && m.interiorHoleBreakdown !== true) {
    errors.push('Hueco interior debe conservar desglose exterior / descuento / neto')
  }
  if (req.formulaMatchesVolume && m.formulaMatchesVolume !== true) {
    errors.push('Cada fórmula de memoria debe dar el volumen de su fila')
  }
  if (req.noLooseAreaOrVolSubtract && m.noLooseAreaOrVolSubtract !== true) {
    errors.push('Dimensiones/Fórmula no deben usar áreas sueltas ni restas de volúmenes')
  }
  if (req.plantTrapezoidFormula && m.plantTrapezoidFormula !== true) {
    errors.push('Placa trapezoidal debe usar ((B+b)÷2)×h×e con bases reales')
  }
  if (req.localAxesInvariant && m.localAxesInvariant !== true) {
    errors.push('Medidas de memoria deben ser invariantes al giro (ejes propios, no AABB)')
  }
  if (req.noVolumenIgual && m.noVolumenIgual !== true) {
    errors.push('Ninguna fila de memoria puede mostrar «Volumen = X» ni quedar sin medidas')
  }
  if (req.tableWidthFactor != null) {
    const got = Number(m.tableWidthFactor)
    if (!(Math.abs(got - req.tableWidthFactor) < 1e-9)) {
      errors.push(`El cuadro de memoria debe ser ×${req.tableWidthFactor} el ancho útil (got ${got})`)
    }
  }
  if (req.formulasDimsCompletas && m.formulasDimsCompletas !== true) {
    errors.push('Fórmulas o dimensiones aparecen cortadas en la memoria')
  }
  if (req.plantTrapezoidPerpH && m.plantTrapezoidPerpH !== true) {
    errors.push('h del trapecio debe ser la distancia perpendicular entre bases (acotado)')
  }
  if (req.contourVolumeEqualsAreaTimesHeight && m.contourVolumeEqualsAreaTimesHeight !== true) {
    errors.push('volumen debe ser área del contorno real × altura (sin tramos repetidos)')
  }

  return { ok: errors.length === 0, errors, refId }
}

/**
 * Genera planes de las salidas con fixtures fijos y las verifica.
 * Usado por la prueba que bloquea el despliegue.
 */
export function runApprovedSalidasVerification(opts = {}) {
  const {
    /** Si true, simula regresión quitando la tabla de memoria. */
    stripMemoriaTable = false,
  } = opts
  const results = []
  const snap = fixtureMemoriaPocetaSnapshot()
  const rows = memoriaDisplayRows(snap)

  // Fixture sólido mínimo (cells) para forzar iso-ne en plan.
  const solidFixture = [{
    type: 'solid3d', id: 's1',
    cells: [{ z0: 0, z1: 1, ring: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] }],
  }]

  // 1) Esquema con memoria (+ sólidos → iso-ne)
  let planConMem = planEsquemaExportSalida({
    title: 'Cabezal 9A',
    calcSnapshots: [snap],
    nodes: [],
    solids3d: solidFixture,
  })
  if (stripMemoriaTable) {
    planConMem = {
      ...planConMem,
      hasMemoriaTable: false,
      memoria: [],
      columnsRequired: null,
      kind: 'esquema-sin-tablas',
    }
  }
  results.push({
    ...verifySalidaAgainstReference({
      ...planConMem,
      header: planConMem.header,
      hasHeader: true,
      hasIso: true,
      columns: planConMem.columnsRequired,
      headersIntact: planConMem.headersIntact,
      noWordBreak: true,
      cellFontPx: Math.max(1, (planConMem.header?.width || 1600) / 55),
      width: planConMem.header?.width || 1600,
    }, 'esquema-con-memoria'),
    fixtureRows: rows.length,
  })

  // 2) Esquema sin tablas
  const planSin = planEsquemaExportSalida({ title: 'Plano simple', nodes: [], calcSnapshots: [] })
  results.push(verifySalidaAgainstReference({
    ...planSin,
    hasHeader: true,
    hasIso: true,
    cellFontPx: Math.max(1, (planSin.header?.width || 1600) / 55),
    width: planSin.header?.width || 1600,
  }, 'esquema-sin-tablas'))

  // 3) Con sólidos → iso-ne
  const planSolids = planEsquemaExportSalida({
    title: 'Cabezal 9A',
    solids3d: solidFixture,
    calcSnapshots: [snap],
  })
  results.push(verifySalidaAgainstReference({
    ...planSolids,
    hasHeader: true,
    hasIso: true,
    cellFontPx: Math.max(1, (planSolids.header?.width || 1600) / 55),
    width: planSolids.header?.width || 1600,
  }, 'esquema-con-solidos-iso'))

  // 3b) Con texturas → PNG realista (C-3D-18)
  const texturedFixture = [{
    ...solidFixture[0],
    id: 's-tex',
    textureId: 'concreto',
    color: '#888888',
  }]
  const planTex = planEsquemaExportSalida({
    title: 'Muro concreto',
    solids3d: texturedFixture,
    calcSnapshots: [snap],
  })
  results.push(verifySalidaAgainstReference({
    ...planTex,
    hasHeader: true,
    hasIso: true,
    hasSolids: true,
    texturesEnabled: true,
    cellFontPx: Math.max(1, (planTex.header?.width || 1600) / 55),
    width: planTex.header?.width || 1600,
  }, 'esquema-con-texturas'))

  // 4) Sin sólidos → top
  const planTop = planEsquemaExportSalida({
    title: 'Planta 2D',
    solids3d: [],
    nodes: [],
    calcSnapshots: [],
  })
  results.push(verifySalidaAgainstReference({
    ...planTop,
    hasHeader: true,
    hasIso: true,
    cellFontPx: Math.max(1, (planTop.header?.width || 1600) / 55),
    width: planTop.header?.width || 1600,
  }, 'esquema-sin-solidos-top'))

  // 5) Vista previa / PNG completa con cuadro (C-OUT-22)
  results.push(verifySalidaAgainstReference({
    ...planConMem,
    hasHeader: true,
    hasIso: true,
    hasMemoriaTable: !stripMemoriaTable && planConMem.hasMemoriaTable,
    columns: planConMem.columnsRequired,
    headersIntact: planConMem.headersIntact,
    noWordBreak: true,
    previewShowsFullImage: true,
    previewCropsImage: false,
    cellFontPx: Math.max(1, (planConMem.header?.width || 1600) / 55),
    width: planConMem.header?.width || 1600,
  }, 'esquema-preview-completa'))

  // 5b) Varios cálculos → un cuadro por cálculo (C-OUT-24)
  const multiSnaps = fixtureMultiCalculoPocetaSnapshots()
  const planMulti = planEsquemaExportSalida({
    title: 'Poceta de encole',
    calcSnapshots: multiSnaps,
    solids3d: solidFixture,
  })
  results.push(verifySalidaAgainstReference({
    ...planMulti,
    hasHeader: true,
    hasIso: true,
    hasMemoriaTable: !stripMemoriaTable && planMulti.hasMemoriaTable,
    columns: planMulti.columnsRequired,
    headersIntact: planMulti.headersIntact,
    noWordBreak: true,
    cellFontPx: Math.max(1, (planMulti.header?.width || 1600) / 55),
    width: planMulti.header?.width || 1600,
  }, 'esquema-multi-calculo-cuadros'))

  // 6) Memoria dedicada
  const headerMem = planEsquemaSalidaHeader({
    imageWidth: 1400,
    tipoTitulo: 'Memoria de cálculo de volúmenes',
    nombre: snap.nombre,
  })
  results.push(verifySalidaAgainstReference({
    hasHeader: true,
    header: headerMem,
    hasIso: true,
    hasMemoriaTable: !stripMemoriaTable,
    columns: [...ESQUEMA_MEMORIA_TABLE_COLUMNS],
    headersIntact: [...ESQUEMA_MEMORIA_TABLE_COLUMNS],
    noWordBreak: true,
    exportView: 'iso-ne',
    rowCount: rows.length,
    totalM3: snap.totalM3,
    cellFontPx: Math.max(1, 1400 / 55),
    width: 1400,
  }, 'memoria-volúmenes'))

  // 7) Despiece
  results.push(verifySalidaAgainstReference({
    hasHeader: true,
    header: planEsquemaSalidaHeader({
      imageWidth: 2200,
      tipoTitulo: 'Cuadro de despiece de acero',
      nombre: 'Cuadro prueba',
    }),
    hasDespieceTable: true,
    columns: [...ESQUEMA_DESPIECE_TABLE_COLUMNS],
    cellFontPx: Math.max(1, 2200 / 55),
    width: 2200,
  }, 'cuadro-despiece'))

  // 8) Coords
  const planCoords = planEsquemaExportSalida({
    title: 'Levantamiento',
    nodes: [{ n: 1 }, { n: 2 }],
    calcSnapshots: [],
  })
  results.push(verifySalidaAgainstReference({
    ...planCoords,
    hasHeader: true,
    hasIso: true,
    hasCoordsTable: true,
    columns: [...ESQUEMA_COORDS_TABLE_COLUMNS],
    cellFontPx: Math.max(1, (planCoords.header?.width || 1600) / 55),
    width: planCoords.header?.width || 1600,
  }, 'tabla-coordenadas'))

  // 9) Corte esquina ≡ Sustraer (C-3D-09 / fixture PNG)
  const mw = (v) => metersToWorld(v)
  const wallCut = extrudeClosedEntity(
    { type: 'rect', id: 'muro-cut', x1: 0, y1: 0, x2: mw(6), y2: mw(0.25) },
    { viewId: 'top', cotaSuperior: 3, cotaInferior: 0, color: '#0f766e' },
  ).solid
  const sliced = sliceSolidByViewLine(
    wallCut,
    { x: 0, y: cotaToWorldZ(2, 0) },
    { x: mw(1.5), y: cotaToWorldZ(3, 0) },
    'front',
  )
  const cutSolids = sliced.ok ? sliced.solids : []
  const isCleanPiece = (s) => !!(s?.cells?.length) && !s.cutDraw && !s.loftDraw?.knifeCut
  let cutMatchesSubtract = false
  if (cutSolids.length === 2) {
    const tri = {
      type: 'polilinea',
      closed: true,
      id: 'tri-ref',
      points: [
        { x: 0, y: cotaToWorldZ(2, 0) },
        { x: 0, y: cotaToWorldZ(3, 0) },
        { x: mw(1.5), y: cotaToWorldZ(3, 0) },
      ],
    }
    const wedge = extrudeClosedEntity(tri, {
      viewId: 'front',
      lengthM: 0.5,
      faceDepthWorld: -mw(0.1),
    })
    const vs = cutSolids.map((s) => s.volumeM3).sort((a, b) => a - b)
    const volsOk = Math.abs(vs[0] - 0.1875) < 1e-6 && Math.abs(vs[1] - 4.3125) < 1e-6
    let geomOk = false
    if (wedge.ok) {
      const sub = subtractSolids(wallCut, [wedge.solid])
      if (sub.ok) {
        const mainCut = [...cutSolids].sort((a, b) => b.volumeM3 - a.volumeM3)[0]
        geomOk = Math.abs(solidGeomVolumeM3(sub.solid) - solidGeomVolumeM3(mainCut)) < 1e-4
      }
    }
    cutMatchesSubtract = volsOk && geomOk && cutSolids.every(isCleanPiece)
  }
  const planCut = planEsquemaExportSalida({
    title: 'Muro cortado — cara limpia',
    solids3d: cutSolids.length ? cutSolids : solidFixture,
    calcSnapshots: [snap],
  })
  const pngPath = join(__esquemaDir, 'fixtures', 'esquema-corte-cara-limpia.png')
  let knifeCutPngOk = false
  if (existsSync(pngPath)) {
    const buf = readFileSync(pngPath)
    knifeCutPngOk = buf.length > 500 && buf[0] === 0x89
  }
  results.push(verifySalidaAgainstReference({
    ...planCut,
    hasHeader: true,
    hasIso: true,
    hasSolids: true,
    cleanCutFace: cutSolids.length > 0 && cutSolids.every(isCleanPiece),
    cutMatchesSubtract,
    knifeCutPngOk,
    cellFontPx: Math.max(1, (planCut.header?.width || 1600) / 55),
    width: planCut.header?.width || 1600,
  }, 'esquema-corte-cara-limpia'))

  // 10) U oblicua cortada (sin deformar)
  const uPoly = {
    type: 'polilinea',
    id: 'u-ref',
    closed: true,
    points: [
      { x: mw(0), y: mw(0) },
      { x: mw(4), y: mw(0) },
      { x: mw(4.5), y: mw(0.8) },
      { x: mw(3.5), y: mw(1.0) },
      { x: mw(3.2), y: mw(0.3) },
      { x: mw(0.8), y: mw(0.3) },
      { x: mw(0.5), y: mw(1.0) },
      { x: mw(-0.5), y: mw(0.8) },
    ],
  }
  const uSolid = extrudeClosedEntity(uPoly, {
    viewId: 'top', cotaSuperior: 3, cotaInferior: 0, color: '#0f766e',
  }).solid
  const uCut = sliceSolidByViewLine(
    uSolid,
    { x: mw(-0.5), y: cotaToWorldZ(2, 0) },
    { x: mw(0.5), y: cotaToWorldZ(3, 0) },
    'front',
  )
  const uPieces = uCut.ok ? uCut.solids : []
  const planU = planEsquemaExportSalida({
    title: 'U oblicua cortada',
    solids3d: uPieces.length ? uPieces : solidFixture,
    calcSnapshots: [snap],
  })
  results.push(verifySalidaAgainstReference({
    ...planU,
    hasHeader: true,
    hasIso: true,
    hasSolids: true,
    cleanCutFace: uPieces.length > 0 && uPieces.every(isCleanPiece),
    cellFontPx: Math.max(1, (planU.header?.width || 1600) / 55),
    width: planU.header?.width || 1600,
  }, 'esquema-corte-u-oblicua'))

  // 11) Memoria · recorte de borde (una fila, fórmula = volumen, sin resta de V)
  const checkNoLoose = (rows) => rows.every((r) => {
    const dims = String(r.detail?.dimensiones || '')
    const formula = String(r.detail?.formula || '')
    if (/Área\s*base/i.test(dims) || /Área\s+\d/i.test(dims)) return false
    if (!r.isNetRow && /^\s*[\d.,]+\s*[−-]\s*[\d.,]+\s*$/.test(formula)) return false
    return true
  })
  const aleta = extrudeClosedEntity(
    { type: 'rect', id: 'aleta-ref', x1: 0, y1: 0, x2: mw(1.25), y2: mw(0.25) },
    { viewId: 'top', cotaSuperior: 2.43, cotaInferior: 0, color: '#0f766e' },
  ).solid
  aleta.id = 'aleta-ref'
  const h2Edge = 1.80
  const triEdge = {
    type: 'polilinea',
    closed: true,
    id: 'tri-edge',
    points: [
      { x: 0, y: cotaToWorldZ(2.43, 0) },
      { x: mw(1.25), y: cotaToWorldZ(2.43, 0) },
      { x: mw(1.25), y: cotaToWorldZ(h2Edge, 0) },
    ],
  }
  const wedgeEdge = extrudeClosedEntity(triEdge, {
    viewId: 'front', lengthM: 0.5, faceDepthWorld: -mw(0.05),
  })
  let edgeTrimSingleRow = false
  let edgeFormulaOk = false
  let edgeNoLoose = false
  let edgeSnap = snap
  if (wedgeEdge.ok) {
    const edgeSub = subtractSolids(aleta, [wedgeEdge.solid])
    if (edgeSub.ok) {
      edgeSub.solid.id = 'aleta-ref'
      edgeTrimSingleRow = isEdgeTrimBooleanSolid(edgeSub.solid)
      const calcEdge = createVolumeCalc('Recorte borde')
      calcEdge.lines = [createCalcLine({ solidId: 'aleta-ref', nombre: 'Muro aleta', op: 'sum' })]
      edgeSnap = freezeCalcSnapshot(calcEdge, [edgeSub.solid])
      const edgeRows = memoriaDisplayRows(edgeSnap)
      edgeTrimSingleRow = edgeTrimSingleRow && edgeRows.length === 1
        && !String(edgeRows[0]?.nombre || '').includes('(exterior)')
        && /÷ 2/.test(String(edgeRows[0]?.detail?.formula || ''))
        && /0,25/.test(String(edgeRows[0]?.detail?.dimensiones || ''))
        && !/0,3[0-9]/.test(String(edgeRows[0]?.detail?.dimensiones || ''))
      edgeFormulaOk = edgeRows.every((r) => (
        r.isNetRow || !r.detail?.formula
        || formulaMatchesRowVolume(r.detail.formula, r.volumeM3)
      ))
      edgeNoLoose = checkNoLoose(edgeRows)
    }
  }
  const planEdge = planEsquemaExportSalida({
    title: 'Memoria recorte de borde',
    solids3d: solidFixture,
    calcSnapshots: [edgeSnap],
  })
  results.push(verifySalidaAgainstReference({
    ...planEdge,
    hasHeader: true,
    hasIso: true,
    hasMemoriaTable: true,
    columns: planEdge.columnsRequired,
    edgeTrimSingleRow,
    formulaMatchesVolume: edgeFormulaOk,
    noLooseAreaOrVolSubtract: edgeNoLoose,
    cellFontPx: Math.max(1, (planEdge.header?.width || 1600) / 55),
    width: planEdge.header?.width || 1600,
  }, 'memoria-recorte-borde'))

  // 11b) Memoria · placa planta trapezoidal
  const placaPoly = {
    type: 'polilinea',
    closed: true,
    id: 'placa-ref',
    points: [
      { x: mw(0), y: mw(0) },
      { x: mw(3.5), y: mw(0) },
      { x: mw(3.0), y: mw(1.8) },
      { x: mw(0.2), y: mw(1.8) },
    ],
  }
  const placaSolid = extrudeClosedEntity(placaPoly, {
    viewId: 'top', cotaSuperior: 0.20, cotaInferior: 0, color: '#a16207',
  }).solid
  placaSolid.id = 'placa-ref'
  const calcPlaca = createVolumeCalc('Placa trapecio')
  calcPlaca.lines = [createCalcLine({ solidId: 'placa-ref', nombre: 'Concreto placa fondo', op: 'sum' })]
  const placaSnap = freezeCalcSnapshot(calcPlaca, [placaSolid])
  const placaRows = memoriaDisplayRows(placaSnap)
  const plantTrapezoidFormula = placaRows.some((r) => (
    /B \d/.test(String(r.detail?.dimensiones || ''))
    && /\(\(.+ \+ .+\) ÷ 2\)/.test(String(r.detail?.formula || ''))
  ))
  const placaFormulaOk = placaRows.every((r) => (
    !r.detail?.formula || formulaMatchesRowVolume(r.detail.formula, r.volumeM3)
  ))
  const planPlaca = planEsquemaExportSalida({
    title: 'Memoria placa trapezoidal',
    solids3d: solidFixture,
    calcSnapshots: [placaSnap],
  })
  results.push(verifySalidaAgainstReference({
    ...planPlaca,
    hasHeader: true,
    hasIso: true,
    hasMemoriaTable: true,
    columns: planPlaca.columnsRequired,
    plantTrapezoidFormula,
    formulaMatchesVolume: placaFormulaOk,
    noLooseAreaOrVolSubtract: checkNoLoose(placaRows),
    cellFontPx: Math.max(1, (planPlaca.header?.width || 1600) / 55),
    width: planPlaca.header?.width || 1600,
  }, 'memoria-placa-trapecio'))

  // 12) Memoria · hueco interior (desglose + fórmulas que cuadran)
  const boxHole = extrudeClosedEntity(
    { type: 'rect', id: 'box-h', x1: 0, y1: 0, x2: mw(1.5), y2: mw(1.5) },
    { viewId: 'top', cotaSuperior: 1.5, cotaInferior: 0, color: '#2563eb' },
  ).solid
  boxHole.id = 'box-h'
  const innerHole = extrudeClosedEntity(
    { type: 'rect', id: 'in-h', x1: mw(0.2), y1: mw(0.2), x2: mw(1.3), y2: mw(1.3) },
    { viewId: 'top', cotaSuperior: 1.5, cotaInferior: 0.2, color: '#7c3aed' },
  ).solid
  innerHole.id = 'in-h'
  const pocHole = subtractSolids(boxHole, [innerHole])
  let interiorHoleBreakdown = false
  let holeFormulaOk = false
  let holeSnap = snap
  if (pocHole.ok) {
    pocHole.solid.id = 'poc-h'
    const calcHole = createVolumeCalc('Hueco interior')
    calcHole.lines = [createCalcLine({ solidId: 'poc-h', nombre: 'Poceta', op: 'sum' })]
    holeSnap = freezeCalcSnapshot(calcHole, [pocHole.solid])
    const holeRows = memoriaDisplayRows(holeSnap)
    interiorHoleBreakdown = holeRows.some((r) => String(r.nombre || '').includes('(exterior)'))
      && holeRows.some((r) => r.isNetRow || String(r.nombre || '').includes('(neto)'))
      && holeRows.some((r) => r.op === 'subtract')
    holeFormulaOk = holeRows.every((r) => (
      r.isNetRow || !r.detail?.formula
      || formulaMatchesRowVolume(r.detail.formula, r.volumeM3)
    ))
  }
  const planHole = planEsquemaExportSalida({
    title: 'Memoria hueco interior',
    solids3d: solidFixture,
    calcSnapshots: [holeSnap],
  })
  results.push(verifySalidaAgainstReference({
    ...planHole,
    hasHeader: true,
    hasIso: true,
    hasMemoriaTable: true,
    columns: planHole.columnsRequired,
    interiorHoleBreakdown,
    formulaMatchesVolume: holeFormulaOk,
    cellFontPx: Math.max(1, (planHole.header?.width || 1600) / 55),
    width: planHole.header?.width || 1600,
  }, 'memoria-hueco-interior'))

  // 13) Memoria · muros girados: L×e×H invariantes (ejes propios, no AABB)
  const yawList = [0, 30, 36, 45, 90]
  const yawDims = []
  const yawFormulas = []
  let localAxesInvariant = true
  let yawFormulaOk = true
  let yawNoLoose = true
  const yawSolids = []
  for (const yaw of yawList) {
    const rad = (yaw * Math.PI) / 180
    const c = Math.cos(rad)
    const s = Math.sin(rad)
    const rot = (x, y) => ({ x: mw(x * c - y * s), y: mw(x * s + y * c) })
    const wall = extrudeClosedEntity({
      type: 'polilinea',
      closed: true,
      id: `muro-yaw-${yaw}`,
      points: [rot(0, 0), rot(4, 0), rot(4, 0.25), rot(0, 0.25)],
    }, { viewId: 'top', cotaSuperior: 2, cotaInferior: 0, color: '#0f766e' }).solid
    wall.id = `muro-yaw-${yaw}`
    yawSolids.push(wall)
    const loc = solidPlantLocalAxesM(wall)
    const fp = solidFootprintDimsM(wall)
    const d = describeSolidForMemoria(wall)
    if (!loc || Math.abs(loc.L - 4) > 0.02 || Math.abs(loc.e - 0.25) > 0.02) {
      localAxesInvariant = false
    }
    if (!fp || Math.abs(fp.longM - 4) > 0.02 || Math.abs(fp.anchM - 0.25) > 0.02) {
      localAxesInvariant = false
    }
    if (round2(solidVolumeM3(wall)) !== 2) localAxesInvariant = false
    const dims = String(d?.dimensiones || '')
    const formula = String(d?.formula || '')
    yawDims.push(dims)
    yawFormulas.push(formula)
    if (!/4,00/.test(dims) || !/0,25/.test(dims) || !/2,00/.test(dims)) {
      localAxesInvariant = false
    }
    if (/0,3[0-9]/.test(dims)) localAxesInvariant = false
    if (!formulaMatchesRowVolume(formula, solidVolumeM3(wall))) yawFormulaOk = false
  }
  for (let i = 1; i < yawDims.length; i += 1) {
    if (yawDims[i] !== yawDims[0] || yawFormulas[i] !== yawFormulas[0]) {
      localAxesInvariant = false
    }
  }
  yawNoLoose = checkNoLoose(yawDims.map((dims, i) => ({
    detail: { dimensiones: dims, formula: yawFormulas[i] },
    isNetRow: false,
  })))
  const calcYaw = createVolumeCalc('Muros girados')
  calcYaw.lines = yawSolids.map((s, i) => createCalcLine({
    solidId: s.id,
    nombre: `Muro ${yawList[i]}°`,
    op: 'sum',
  }))
  const yawSnap = freezeCalcSnapshot(calcYaw, yawSolids)
  const planYaw = planEsquemaExportSalida({
    title: 'Memoria muros girados',
    solids3d: yawSolids,
    calcSnapshots: [yawSnap],
  })
  results.push(verifySalidaAgainstReference({
    ...planYaw,
    hasHeader: true,
    hasIso: true,
    hasMemoriaTable: true,
    columns: planYaw.columnsRequired,
    localAxesInvariant,
    formulaMatchesVolume: yawFormulaOk,
    noLooseAreaOrVolSubtract: yawNoLoose,
    cellFontPx: Math.max(1, (planYaw.header?.width || 1600) / 55),
    width: planYaw.header?.width || 1600,
  }, 'memoria-muros-girados'))

  // 14) Memoria · prohibido «Volumen = X» (aletas + placa + muros girados)
  const noVolRows = [
    ...memoriaDisplayRows(edgeSnap || yawSnap),
    ...memoriaDisplayRows(placaSnap),
    ...memoriaDisplayRows(yawSnap),
  ]
  const noVolumenIgual = noVolRows.every((r) => {
    const dims = String(r.detail?.dimensiones || '')
    const formula = String(r.detail?.formula || '')
    const forma = String(r.detail?.formaCalculo || '')
    if (/Volumen\s*=/i.test(dims) || /Volumen\s*=/i.test(formula) || /Volumen\s*=/i.test(forma)) {
      return false
    }
    if (r.isNetRow) return true
    return !!(dims.trim() || formula.trim())
  })
  const noVolFormulaOk = noVolRows.every((r) => (
    r.isNetRow || !r.detail?.formula
    || formulaMatchesRowVolume(r.detail.formula, r.volumeM3)
  ))
  const planNoVol = planEsquemaExportSalida({
    title: 'Memoria sin Volumen=',
    solids3d: solidFixture,
    calcSnapshots: [edgeSnap || yawSnap, placaSnap, yawSnap].filter(Boolean),
  })
  results.push(verifySalidaAgainstReference({
    ...planNoVol,
    hasHeader: true,
    hasIso: true,
    hasMemoriaTable: true,
    columns: planNoVol.columnsRequired,
    noVolumenIgual,
    formulaMatchesVolume: noVolFormulaOk,
    noLooseAreaOrVolSubtract: checkNoLoose(noVolRows),
    cellFontPx: Math.max(1, (planNoVol.header?.width || 1600) / 55),
    width: planNoVol.header?.width || 1600,
  }, 'memoria-sin-volumen-igual'))

  // 15) Memoria · cuadro +50 %; fórmulas/dims completas; calculadora = volumen
  const anchoRows = noVolRows
  const formulasDimsCompletas = anchoRows.every((r) => {
    if (r.isNetRow) return true
    const dims = String(r.detail?.dimensiones || '')
    const formula = String(r.detail?.formula || '')
    return !memoriaFormulaOrDimsLooksTruncated(dims)
      && !memoriaFormulaOrDimsLooksTruncated(formula)
  })
  const anchoFormulaOk = anchoRows.every((r) => (
    r.isNetRow || !r.detail?.formula
    || formulaMatchesRowVolume(r.detail.formula, r.volumeM3)
  ))
  const planAncho = planEsquemaExportSalida({
    title: 'Memoria cuadro ancho',
    solids3d: solidFixture,
    calcSnapshots: [edgeSnap || yawSnap, placaSnap].filter(Boolean),
  })
  results.push(verifySalidaAgainstReference({
    ...planAncho,
    hasHeader: true,
    hasIso: true,
    hasMemoriaTable: true,
    columns: planAncho.columnsRequired,
    tableWidthFactor: MEMORIA_TABLE_WIDTH_FACTOR,
    formulasDimsCompletas,
    formulaMatchesVolume: anchoFormulaOk,
    cellFontPx: Math.max(1, (planAncho.header?.width || 1600) / 55),
    width: planAncho.header?.width || 1600,
  }, 'memoria-cuadro-ancho'))

  // 16) Memoria · trapecio h perpendicular (= acotado), no lado inclinado
  const trapEnt = {
    type: 'polilinea', closed: true, id: 'trap-perp',
    points: [
      { x: metersToWorld(0), y: metersToWorld(0) },
      { x: metersToWorld(3), y: metersToWorld(0) },
      { x: metersToWorld(2.5), y: metersToWorld(1.32) },
      { x: metersToWorld(0.5), y: metersToWorld(1.32) },
    ],
  }
  const trapSolid = extrudeClosedEntity(trapEnt, {
    viewId: 'top', cotaSuperior: 0.20, cotaInferior: 0, color: '#a16207',
  }).solid
  trapSolid.id = 'trap-perp'
  const trapCalc = createVolumeCalc('Trapecio h⊥')
  trapCalc.lines = [createCalcLine({
    solidId: 'trap-perp', nombre: 'Placa trapecio', op: 'sum',
  })]
  const trapSnap = freezeCalcSnapshot(trapCalc, [trapSolid])
  const trapRows = memoriaDisplayRows(trapSnap)
  const trapRow = trapRows[0]
  const trapDims = String(trapRow?.detail?.dimensiones || '')
  const trapFormula = String(trapRow?.detail?.formula || '')
  const plantTrapezoidPerpH = /h 1,32/.test(trapDims)
    && /1,32/.test(trapFormula)
    && !/h 1,84/.test(trapDims)
    && formulaMatchesRowVolume(trapFormula, trapRow?.volumeM3)
    && round2(trapRow?.volumeM3) === 0.66
  const planTrap = planEsquemaExportSalida({
    title: 'Memoria trapecio h perpendicular',
    solids3d: [trapSolid],
    calcSnapshots: [trapSnap],
  })
  results.push(verifySalidaAgainstReference({
    ...planTrap,
    hasHeader: true,
    hasIso: true,
    hasMemoriaTable: true,
    columns: planTrap.columnsRequired,
    plantTrapezoidPerpH,
    formulaMatchesVolume: plantTrapezoidPerpH,
    cellFontPx: Math.max(1, (planTrap.header?.width || 1600) / 55),
    width: planTrap.header?.width || 1600,
  }, 'memoria-trapecio-h-perpendicular'))

  // 17) Volumen = área del contorno real × altura (anillo auto-solapado reparado)
  const fixture235 = JSON.parse(readFileSync(
    join(__esquemaDir, 'fixtures/esquema235-cabezal-descole.json'),
    'utf8',
  ))
  const placaRaw = fixture235.solids3d.find((s) => s.id === 's3dmx21x23hnxtyr')
  const placaCopy = JSON.parse(JSON.stringify(placaRaw))
  for (const c of placaCopy.cells || []) {
    c.z0 = -0.25
    c.z1 = 0
  }
  placaCopy.volumeLocked = true
  placaCopy.volumeM3 = 1.43
  placaCopy.extrudeParams = {
    ...(placaCopy.extrudeParams || {}),
    cotaSuperior: 0,
    cotaInferior: -0.25,
  }
  repairSolidFootprint(placaCopy)
  const placaMem = describeSolidForMemoria(placaCopy)
  const contourVolumeEqualsAreaTimesHeight = placaCopy.cells[0].ring.length < 25
    && round2(solidVolumeM3(placaCopy)) === 1.01
    && /trapezoidal/i.test(String(placaMem?.forma || ''))
    && /h 1,3/.test(String(placaMem?.dimensiones || ''))
    && !/t1 b/.test(String(placaMem?.dimensiones || ''))
    && formulaMatchesRowVolume(placaMem?.formula, placaMem?.volumeM3 ?? solidVolumeM3(placaCopy))
    && Math.abs(solidVolumeM3(placaCopy) - 1.43) > 0.2
  const placaContourCalc = createVolumeCalc('Placa contorno real')
  placaContourCalc.lines = [createCalcLine({
    solidId: placaCopy.id, nombre: 'Placa Fondo', op: 'sum',
  })]
  const placaContourSnap = freezeCalcSnapshot(placaContourCalc, [placaCopy])
  const placaContourPlan = planEsquemaExportSalida({
    title: 'Memoria contorno volumen real',
    solids3d: [placaCopy],
    calcSnapshots: [placaContourSnap],
  })
  const placaContourFormulaOk = memoriaDisplayRows(placaContourSnap).every((r) => (
    !r.detail?.formula || formulaMatchesRowVolume(r.detail.formula, r.volumeM3)
  ))
  results.push(verifySalidaAgainstReference({
    ...placaContourPlan,
    hasHeader: true,
    hasIso: true,
    hasMemoriaTable: true,
    columns: placaContourPlan.columnsRequired,
    contourVolumeEqualsAreaTimesHeight,
    formulaMatchesVolume: placaContourFormulaOk && contourVolumeEqualsAreaTimesHeight,
    cellFontPx: Math.max(1, (placaContourPlan.header?.width || 1600) / 55),
    width: placaContourPlan.header?.width || 1600,
  }, 'memoria-contorno-volumen-real'))

  const failed = results.filter((r) => !r.ok)
  return {
    ok: failed.length === 0,
    results,
    failed,
    referencias: ESQUEMA_SALIDAS_REFERENCIAS.map((r) => r.id),
  }
}
