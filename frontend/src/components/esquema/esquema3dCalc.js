/**
 * Cálculos de volumen 3D del esquema: líneas suma/descuento sobre sólidos.
 * Dinámicos mientras el editor está abierto; se fijan al exportar/cerrar.
 * Descuento: volumen común con el sólido indicado en "Descuenta de"
 * (aporte neto si ese sólido tiene a su vez descuentos).
 */
import {
  formatVolumeM3,
  intersectionVolumeM3,
  lengthMatchingVolumeM3,
  mergeSolidsUnion,
  round2,
  solidFootprintDimsM,
  solidVolumeM3,
  solidXyBounds,
} from './esquema3dSolids.js'
import { polygonAreaM2, worldToMeters } from './esquemaGeometry.js'
import { naturalFormulaPipeFormMeta } from './esquema3dPipeTemplates.js'

const SHARED_VOL_EPS = 1e-6

function uid(prefix = 'calc') {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/** Sólido válido para participar en un cálculo. */
export function isValidCalcSolid(solid) {
  if (!solid || solid.type !== 'solid3d') return false
  if (!Array.isArray(solid.cells) || !solid.cells.length) return false
  const v = solidVolumeM3(solid)
  return Number.isFinite(v) && v >= 0
}

export function createVolumeCalc(nombre = 'Cálculo') {
  return {
    id: uid('vc'),
    nombre: String(nombre || 'Cálculo').trim() || 'Cálculo',
    lines: [],
    createdAt: new Date().toISOString(),
  }
}

/**
 * @param {'sum'|'subtract'} op
 * @param {string|null} [discountFromSolidId] sólido del que se descuenta (op subtract)
 */
export function createCalcLine({ solidId, nombre, op = 'sum', discountFromSolidId = null } = {}) {
  return {
    id: uid('vl'),
    solidId: solidId || null,
    // Nombre vacío por defecto: el usuario debe nombrarlo (memoria legible).
    nombre: nombre == null ? '' : String(nombre).trim(),
    op: op === 'subtract' ? 'subtract' : 'sum',
    discountFromSolidId: op === 'subtract' ? (discountFromSolidId || null) : null,
  }
}

/** ¿La línea de cálculo tiene nombre usable? */
export function calcLineHasNombre(line) {
  return !!(line && String(line.nombre || '').trim())
}

/** Última línea del cálculo activo sin nombre (bloquea agregar otra). */
export function lastCalcLineNeedsNombre(calc) {
  const lines = calc?.lines || []
  if (!lines.length) return null
  const last = lines[lines.length - 1]
  return calcLineHasNombre(last) ? null : last
}

/** Algún cálculo tiene elementos sin nombre (bloquea guardar). */
export function volumeCalcsHaveUnnamed(calcs) {
  for (const c of calcs || []) {
    for (const line of c.lines || []) {
      if (!calcLineHasNombre(line)) return true
    }
  }
  return false
}

/**
 * Sólidos del cálculo con operación Suma (válidos), excluyendo opcionalmente un id.
 */
export function sumSolidsOfCalc(calc, solids, exceptSolidId = null) {
  const out = []
  for (const line of calc?.lines || []) {
    if (line.op !== 'sum') continue
    if (!line.solidId || line.solidId === exceptSolidId) continue
    const solid = (solids || []).find((s) => s.id === line.solidId)
    if (isValidCalcSolid(solid)) out.push(solid)
  }
  return out
}

/** ¿El solidId participa como línea Suma en el cálculo? */
export function isSumSolidId(calc, solidId) {
  if (!solidId) return false
  return (calc?.lines || []).some((l) => l.op === 'sum' && l.solidId === solidId)
}

/**
 * Volumen común entre un sólido a descontar y la unión de los que suman (compat).
 * @returns {{ sharedM3: number, fullM3: number, error?: string }}
 */
export function sharedDiscountVolumeM3(discountSolid, calc, solids) {
  const fullM3 = solidVolumeM3(discountSolid)
  const sums = sumSolidsOfCalc(calc, solids, discountSolid?.id)
  if (!sums.length) {
    return {
      sharedM3: 0,
      fullM3,
      error: 'No hay un sólido que sume para descontar volumen común.',
    }
  }
  const united = mergeSolidsUnion(sums)
  if (!united) {
    return { sharedM3: 0, fullM3, error: 'No se pudo evaluar el volumen que suma.' }
  }
  let sharedM3 = intersectionVolumeM3(discountSolid, united)
  if (!(sharedM3 > SHARED_VOL_EPS)) {
    return {
      sharedM3: 0,
      fullM3,
      error: 'El sólido no comparte volumen con los que suman; no se puede descontar.',
    }
  }
  if (fullM3 > SHARED_VOL_EPS && sharedM3 >= fullM3 * 0.98) {
    sharedM3 = fullM3
  } else {
    sharedM3 = Math.min(sharedM3, fullM3)
  }
  return { sharedM3, fullM3 }
}

/**
 * Volumen neto de un sólido tras descuentos que apuntan a él
 * (aritmética con valores a 2 decimales).
 */
export function netVolumeOfSolidId(solidId, calc, solids, stack = null) {
  const solid = (solids || []).find((s) => s.id === solidId)
  if (!isValidCalcSolid(solid)) return 0
  const visiting = stack || new Set()
  if (visiting.has(solidId)) return round2(solidVolumeM3(solid))
  visiting.add(solidId)
  let net = round2(solidVolumeM3(solid))
  for (const line of calc?.lines || []) {
    if (line.op !== 'subtract' || line.discountFromSolidId !== solidId) continue
    if (!line.solidId || line.solidId === solidId) continue
    const amt = discountAmountM3(line, solids, calc, visiting)
    if (amt.ok) net = round2(net - round2(amt.amountM3))
  }
  visiting.delete(solidId)
  return Math.max(0, net)
}

/**
 * Cantidad a descontar de la línea respecto a su sólido indicado (o suma legacy).
 * @returns {{ ok: true, amountM3: number, targetSolid?: object, shared?: boolean } | { ok: false, error: string }}
 */
export function discountAmountM3(line, solids, calc, stack = null) {
  const discount = (solids || []).find((s) => s.id === line?.solidId)
  if (!isValidCalcSolid(discount)) {
    return { ok: false, error: 'Seleccione un sólido cerrado y bien construido.' }
  }
  const fullM3 = solidVolumeM3(discount)
  const targetId = line.discountFromSolidId || null

  if (targetId) {
    if (targetId === line.solidId) {
      return { ok: false, error: 'No se puede descontar un sólido de sí mismo.' }
    }
    const target = (solids || []).find((s) => s.id === targetId)
    if (!isValidCalcSolid(target)) {
      return { ok: false, error: 'Seleccione de qué sólido se descuenta.' }
    }
    let sharedM3 = intersectionVolumeM3(discount, target)
    if (fullM3 > SHARED_VOL_EPS && sharedM3 >= fullM3 * 0.98) {
      sharedM3 = fullM3
    }
    if (!(sharedM3 > SHARED_VOL_EPS)) {
      return {
        ok: false,
        error: 'El sólido no comparte volumen con el indicado; no se descuenta.',
      }
    }
    // Aporte neto del elemento que descuenta si tiene descuentos propios.
    const visiting = stack || new Set()
    const netD = netVolumeOfSolidId(discount.id, calc, solids, visiting)
    if (sharedM3 >= fullM3 * 0.98) {
      sharedM3 = netD
    } else {
      sharedM3 = Math.min(round2(sharedM3), netD)
    }
    if (!(sharedM3 > SHARED_VOL_EPS)) {
      return { ok: false, error: 'Sin volumen neto para descontar.' }
    }
    return { ok: true, amountM3: round2(sharedM3), targetSolid: target, shared: true }
  }

  // Compat: sin "Descuenta de" → volumen común con la unión de sumas.
  const { sharedM3, error } = sharedDiscountVolumeM3(discount, calc || { lines: [] }, solids)
  if (error || !(sharedM3 > SHARED_VOL_EPS)) {
    return { ok: false, error: error || 'Sin volumen común para descontar.' }
  }
  return { ok: true, amountM3: round2(sharedM3), shared: true }
}

/**
 * Resuelve una línea contra el catálogo actual de sólidos (dinámico).
 * @returns {{ ok: true, volumeM3: number, signedM3: number, solid: object, shared?: boolean, targetSolid?: object, countsInTotal?: boolean } | { ok: false, error: string }}
 */
export function resolveCalcLine(line, solids, calc = null) {
  if (!line?.solidId) return { ok: false, error: 'Seleccione un sólido.' }
  const solid = (solids || []).find((s) => s.id === line.solidId)
  if (!isValidCalcSolid(solid)) {
    return { ok: false, error: 'Seleccione un sólido cerrado y bien construido.' }
  }
  if (line.op === 'subtract') {
    const ctx = calc || { lines: [] }
    const amt = discountAmountM3(line, solids, ctx)
    if (!amt.ok) return { ok: false, error: amt.error }
    // Anidado: descuenta de otro Descuenta → no suma otra vez al total global.
    const countsInTotal = !line.discountFromSolidId || isSumSolidId(ctx, line.discountFromSolidId)
    return {
      ok: true,
      volumeM3: amt.amountM3,
      signedM3: -amt.amountM3,
      solid,
      shared: true,
      targetSolid: amt.targetSolid || null,
      countsInTotal,
    }
  }
  const volumeM3 = round2(solidVolumeM3(solid))
  return { ok: true, volumeM3, signedM3: volumeM3, solid, countsInTotal: true }
}

/** Total de un cálculo (m³): suma exacta de los valores redondeados a 2 decimales. */
export function calcTotalM3(calc, solids) {
  let total = 0
  for (const line of calc?.lines || []) {
    const r = resolveCalcLine(line, solids, calc)
    if (!r.ok) continue
    if (r.countsInTotal === false) continue
    total = round2(total + round2(r.signedM3))
  }
  return total
}

/** Dimensiones legibles + fórmula natural a partir de operandSnapshot / formMeta. */
export function naturalFormulaFromOperand(op) {
  if (!op) return { dimensiones: null, formula: null, forma: 'Sólido' }
  const v = op.volumeM3
  const fm = op.formMeta
  // Tubería / accesorios (C-3D-17)
  if (fm?.kind === 'pipe_elbow' || fm?.kind === 'pipe_tee') {
    const pipe = naturalFormulaPipeFormMeta(fm, v)
    if (pipe) return pipe
  }
  // Solevado: tronco / pirámide / cono / transición
  if (fm?.kind === 'pyramid_frustum') {
    const h = fm.heightM
    const A1 = fm.areaBaseM2
    const A2 = fm.areaTopM2
    const root = Math.sqrt(Math.max(0, A1) * Math.max(0, A2))
    return {
      forma: 'Tronco de pirámide',
      dimensiones: `Base ${fm.baseLabel || fmt(A1)} · Tapa ${fm.topLabel || fmt(A2)} · h ${fmt(h)} m`,
      formula: `${fmt(h)}/3 × (${fmt(A1)} + ${fmt(A2)} + ${fmt(root)})`,
      formaCalculo: `${fmt(h)}/3 × (${fmt(A1)} + ${fmt(A2)} + √(${fmt(A1)}·${fmt(A2)})) = ${fmt(v)} m³`,
    }
  }
  if (fm?.kind === 'cone_frustum' && fm.RM >= 0) {
    const h = fm.heightM
    const R = fm.RM
    const r = fm.rM
    return {
      forma: 'Tronco de cono',
      dimensiones: `Ø ${fmt(fm.diameterBaseM ?? R * 2)} · Ø ${fmt(fm.diameterTopM ?? r * 2)} · h ${fmt(h)} m`,
      formula: `π × ${fmt(h)}/3 × (${fmt(R)}² + ${fmt(R)}×${fmt(r)} + ${fmt(r)}²)`,
      formaCalculo: `π × ${fmt(h)}/3 × (${fmt(R * R)} + ${fmt(R * r)} + ${fmt(r * r)}) = ${fmt(v)} m³`,
    }
  }
  if (fm?.kind === 'pyramid') {
    const h = fm.heightM
    const A = fm.areaBaseM2
    return {
      forma: 'Pirámide',
      dimensiones: `Base ${fm.baseLabel || fmt(A)} · h ${fmt(h)} m`,
      formula: `${fmt(A)} × ${fmt(h)}/3`,
      formaCalculo: `${fmt(A)} × ${fmt(h)}/3 = ${fmt(v)} m³`,
    }
  }
  if (fm?.kind === 'cone' && fm.rM >= 0) {
    const h = fm.heightM
    const r = fm.rM
    return {
      forma: 'Cono',
      dimensiones: `Ø ${fmt(fm.diameterM ?? r * 2)} m · h ${fmt(h)} m`,
      formula: `π × ${fmt(r)}² × ${fmt(h)}/3`,
      formaCalculo: `π × ${fmt(r)}² × ${fmt(h)}/3 = ${fmt(v)} m³`,
    }
  }
  if (fm?.kind === 'transition') {
    const h = fm.heightM
    const A1 = fm.areaBaseM2
    const A2 = fm.areaTopM2
    const Am = fm.areaMidM2
    return {
      forma: 'Sólido de transición',
      dimensiones: `Base ${fm.baseLabel || fmt(A1)} · Tapa ${fm.topLabel || fmt(A2)} · h ${fmt(h)} m`,
      formula: `${fmt(h)}/6 × (${fmt(A1)} + 4×${fmt(Am)} + ${fmt(A2)})`,
      formaCalculo: `${fmt(h)}/6 × (${fmt(A1)} + 4×${fmt(Am)} + ${fmt(A2)}) = ${fmt(v)} m³`,
    }
  }
  if (fm?.kind === 'cylinder' && fm.rxM > 0) {
    const area = Math.PI * fm.rxM * fm.rxM
    const L = lengthMatchingVolumeM3(area, v, fm.effectiveLengthM ?? fm.lengthM)
      ?? (fm.effectiveLengthM ?? fm.lengthM)
    const d = fm.diameterM ?? (fm.rxM * 2)
    return {
      forma: 'Cilindro',
      dimensiones: `Ø ${fmt(d)} m · L ${fmt(L)} m`,
      formula: `π × ${fmt(fm.rxM)}² × ${fmt(L)}`,
      formaCalculo: `π × ${fmt(fm.rxM)}² × ${fmt(L)} = ${fmt(v)} m³`,
    }
  }
  if (fm?.kind === 'elliptic_prism' && fm.rxM > 0) {
    const area = Math.PI * fm.rxM * fm.ryM
    const L = lengthMatchingVolumeM3(area, v, fm.effectiveLengthM ?? fm.lengthM)
      ?? (fm.effectiveLengthM ?? fm.lengthM)
    return {
      forma: 'Prisma elíptico',
      dimensiones: `rx ${fmt(fm.rxM)} · ry ${fmt(fm.ryM)} · L ${fmt(L)} m`,
      formula: `π × ${fmt(fm.rxM)} × ${fmt(fm.ryM)} × ${fmt(L)}`,
      formaCalculo: `π × ${fmt(fm.rxM)} × ${fmt(fm.ryM)} × ${fmt(L)} = ${fmt(v)} m³`,
    }
  }
  if (fm?.kind === 'rect_prism' && fm.wM > 0) {
    const L = fm.lengthM
    return {
      forma: 'Prisma rectangular',
      dimensiones: `${fmt(fm.wM)} × ${fmt(fm.hM)} × ${fmt(L)} m`,
      formula: `${fmt(fm.wM)} × ${fmt(fm.hM)} × ${fmt(L)}`,
      formaCalculo: `${fmt(fm.wM)} × ${fmt(fm.hM)} × ${fmt(L)} = ${fmt(v)} m³`,
    }
  }
  const a = op.analytic
  const h = op.espesorM
  if (a?.type === 'rect' && Number.isFinite(a.wM) && Number.isFinite(a.hM) && Number.isFinite(h)) {
    const w = Math.abs(a.wM)
    const ht = Math.abs(a.hM)
    return {
      forma: 'Prisma rectangular',
      dimensiones: `${fmt(w)} × ${fmt(ht)} × ${fmt(h)} m`,
      formula: `${fmt(w)} × ${fmt(ht)} × ${fmt(h)}`,
      formaCalculo: `${fmt(w)} × ${fmt(ht)} × ${fmt(h)} = ${fmt(v)} m³`,
    }
  }
  if (a?.type === 'ellipse' && Number.isFinite(a.rxM) && Number.isFinite(h)) {
    const rx = Math.abs(a.rxM)
    const ry = Math.abs(a.ryM)
    const area = Math.PI * rx * ry
    const L = lengthMatchingVolumeM3(area, v, h) ?? h
    if (Math.abs(rx - ry) < 1e-9) {
      return {
        forma: 'Cilindro',
        dimensiones: `Ø ${fmt(rx * 2)} m · L ${fmt(L)} m`,
        formula: `π × ${fmt(rx)}² × ${fmt(L)}`,
        formaCalculo: `π × ${fmt(rx)}² × ${fmt(L)} = ${fmt(v)} m³`,
      }
    }
    return {
      forma: 'Prisma elíptico',
      dimensiones: `rx ${fmt(rx)} · ry ${fmt(ry)} · L ${fmt(L)} m`,
      formula: `π × ${fmt(rx)} × ${fmt(ry)} × ${fmt(L)}`,
      formaCalculo: `π × ${fmt(rx)} × ${fmt(ry)} × ${fmt(L)} = ${fmt(v)} m³`,
    }
  }
  if (Number.isFinite(op.longM) && Number.isFinite(op.anchM) && Number.isFinite(h)) {
    return {
      forma: 'Prisma rectangular',
      dimensiones: `${fmt(op.longM)} × ${fmt(op.anchM)} × ${fmt(h)} m`,
      formula: `${fmt(op.longM)} × ${fmt(op.anchM)} × ${fmt(h)}`,
      formaCalculo: `${fmt(op.longM)} × ${fmt(op.anchM)} × ${fmt(h)} = ${fmt(v)} m³`,
    }
  }
  return {
    forma: 'Sólido',
    dimensiones: null,
    formula: `Volumen = ${fmt(v)}`,
    formaCalculo: `Volumen = ${fmt(v)} m³`,
  }
}

function formaCalculoFromOperand(op) {
  return naturalFormulaFromOperand(op).formaCalculo
}

function detailFromOperand(op, overrides = {}) {
  if (!op) return null
  const nat = naturalFormulaFromOperand(op)
  return {
    color: op.color || '#0f766e',
    longM: op.longM,
    anchM: op.anchM,
    espesorM: op.espesorM,
    cotaSuperior: op.cotaSuperior,
    cotaInferior: op.cotaInferior,
    altura: op.espesorM,
    volumeM3: op.volumeM3,
    forma: overrides.forma || nat.forma,
    dimensiones: overrides.dimensiones || nat.dimensiones,
    formula: overrides.formula || nat.formula,
    formaCalculo: overrides.formaCalculo || nat.formaCalculo,
    ...overrides,
  }
}

/** True si el sólido tiene huecos interiores (celdas con holes o curveHoles). */
export function solidHasEnclosedHoles(solid) {
  if (!solid || solid.type !== 'solid3d') return false
  if ((solid.curveHoles || []).length > 0) return true
  for (const c of solid.cells || []) {
    if ((c.holes || []).length > 0) return true
  }
  return false
}

/**
 * Sustracción que corta el borde (no deja material rodeando el vacío):
 * sin huecos encerrados → memoria en una sola fila (no exterior/descuento/neto).
 */
export function isEdgeTrimBooleanSolid(solid) {
  const meta = solid?.booleanMeta
  if (!meta || meta.op !== 'subtract' || !meta.base) return false
  if (!(meta.subtracted || []).length) return false
  return !solidHasEnclosedHoles(solid)
}

/**
 * Evalúa la fórmula escrita de una fila de memoria (números con coma, × ÷ π).
 * El promedio «((a + b) ÷ 2)» redondea a 2 decimales antes de multiplicar,
 * igual que las dimensiones mostradas.
 */
export function evalMemoriaFormula(formula) {
  if (formula == null) return null
  let s = String(formula).trim()
  if (!s || /^—$/.test(s)) return null
  // Quitar sufijo «= vol m³» si viene de formaCalculo
  s = s.replace(/=\s*[\d.,]+\s*m³?\s*$/i, '').trim()
  s = s.replace(/π/g, 'PI')
  s = s.replace(/×/g, '*').replace(/÷/g, '/')
  s = s.replace(/[−–—]/g, '-')
  s = s.replace(/(\d),(\d)/g, '$1.$2')
  s = s.replace(/\s+/g, '')
  // Exponentes unicode: 0.55² → (0.55)**2
  s = s.replace(/(\d+(?:\.\d+)?)²/g, '($1)**2')
  s = s.replace(/(\d+(?:\.\d+)?)³/g, '($1)**3')
  s = s.replace(/\)²/g, ')**2').replace(/\)³/g, ')**3')
  // Promedio mostrado: redondear (a+b)/2 a 2 decimales
  s = s.replace(/\(\(([^()]+)\)\/2\)/g, (_, inner) => {
    const parts = String(inner).split('+').map((p) => Number(String(p).trim()))
    if (parts.length === 2 && parts.every(Number.isFinite)) {
      return String(round2((parts[0] + parts[1]) / 2))
    }
    return `((${inner})/2)`
  })
  if (!/^[\d.PI+\-*/().]+$/i.test(s)) return null
  try {
    // eslint-disable-next-line no-new-func
    const v = Function(`"use strict"; const PI=Math.PI; return (${s});`)()
    return Number.isFinite(v) ? v : null
  } catch {
    return null
  }
}

/** True si la fórmula escrita, evaluada, da el volumen de la fila (2 decimales). */
export function formulaMatchesRowVolume(formula, volumeM3) {
  const v = evalMemoriaFormula(formula)
  if (v == null || !Number.isFinite(volumeM3)) return false
  return round2(v) === round2(volumeM3)
}

/**
 * Perfil de altura a lo largo del eje largo de un prisma de espesor constante.
 */
function sampleElevationProfile(solid, n = 64) {
  const cells = solid?.cells || []
  const bb = solidXyBounds(solid)
  const fp = solidFootprintDimsM(solid)
  if (!bb || !fp || !(fp.longM > 0) || !(fp.anchM > 0)) return null
  const alongX = fp.longM >= fp.anchM
  const a0 = alongX ? bb.x : bb.y
  const span = alongX ? bb.w : bb.h
  if (!(span > 0)) return null
  const samples = []
  for (let i = 0; i <= n; i += 1) {
    const t = i / n
    const coord = a0 + t * span
    let zmax = -Infinity
    let zmin = Infinity
    for (const c of cells) {
      const xs = (c.ring || []).map((p) => (alongX ? p.x : p.y))
      if (xs.length < 2) continue
      const xmin = Math.min(...xs)
      const xmax = Math.max(...xs)
      if (coord < xmin - 1e-6 || coord > xmax + 1e-6) continue
      zmax = Math.max(zmax, Number(c.z0) || 0, Number(c.z1) || 0)
      zmin = Math.min(zmin, Number(c.z0) || 0, Number(c.z1) || 0)
    }
    if (!Number.isFinite(zmax)) continue
    const z0 = Number.isFinite(zmin) ? zmin : 0
    samples.push({
      alongM: worldToMeters(coord - a0),
      h: Math.max(0, zmax - z0),
    })
  }
  if (samples.length < 2) return null
  const e = Math.min(fp.longM, fp.anchM)
  const L = Math.max(fp.longM, fp.anchM)
  // Espesor constante: el lado corto debe ser claramente el espesor de muro/placa
  if (!(e > 0) || L / e < 1.5) return null
  return { L, e, heightM: fp.heightM, samples }
}

/**
 * Fórmula natural de un sólido de espesor constante (trapecio / triángulo / área×e).
 * Las dimensiones son medidas reales del sólido resultante.
 */
export function describeConstantThicknessFace(solid, volumeM3) {
  const prof = sampleElevationProfile(solid)
  if (!prof) return null
  const { L, e, samples } = prof
  const V = Number.isFinite(volumeM3) ? volumeM3 : solidVolumeM3(solid)
  const h0 = samples[0].h
  const h1 = samples[samples.length - 1].h
  const H = Math.max(...samples.map((s) => s.h))
  const epsH = Math.max(0.02, H * 0.02)

  const isNear = (a, b) => Math.abs(a - b) <= epsH
  const linearTop = (() => {
    if (samples.length < 3) return true
    for (const s of samples) {
      const t = s.alongM / L
      const expected = h0 + (h1 - h0) * t
      if (Math.abs(s.h - expected) > epsH + 0.03) return false
    }
    return true
  })()

  // Triángulo: una punta ~0
  if (linearTop && (h0 <= epsH || h1 <= epsH) && H > epsH) {
    const base = L
    const ht = Math.max(h0, h1)
    const formula = `(${fmt(base)} × ${fmt(ht)} / 2) × ${fmt(e)}`
    if (!formulaMatchesRowVolume(formula, V)) {
      // Ajustar altura efectiva para que la fórmula cuadre con el volumen mostrado
      const htEff = (2 * V) / (base * e)
      const formula2 = `(${fmt(base)} × ${fmt(htEff)} / 2) × ${fmt(e)}`
      return {
        forma: 'Prisma triangular',
        dimensiones: `base ${fmt(base)} · h ${fmt(ht)} · e ${fmt(e)}`,
        formula: formulaMatchesRowVolume(formula2, V) ? formula2 : formula,
        formaCalculo: `${formulaMatchesRowVolume(formula2, V) ? formula2 : formula} = ${fmt(V)} m³`,
        longM: base,
        anchM: e,
        espesorM: e,
        altura: ht,
      }
    }
    return {
      forma: 'Prisma triangular',
      dimensiones: `base ${fmt(base)} · h ${fmt(ht)} · e ${fmt(e)}`,
      formula,
      formaCalculo: `${formula} = ${fmt(V)} m³`,
      longM: base,
      anchM: e,
      espesorM: e,
      altura: ht,
    }
  }

  // Trapecio: alturas distintas en extremos, cara superior lineal
  if (linearTop && !isNear(h0, h1) && h0 > epsH && h1 > epsH) {
    const formula = `${fmt(L)} × ((${fmt(h0)} + ${fmt(h1)}) ÷ 2) × ${fmt(e)}`
    return {
      forma: 'Prisma trapezoidal',
      dimensiones: `L ${fmt(L)} · h ${fmt(h0)} / ${fmt(h1)} · e ${fmt(e)}`,
      formula,
      formaCalculo: `${formula} = ${fmt(V)} m³`,
      longM: L,
      anchM: e,
      espesorM: e,
      altura: (h0 + h1) / 2,
    }
  }

  // Rectángulo con recorte en esquina (rampa + tramo plano a altura H)
  if (H > epsH) {
    let rampEnd = null
    for (let i = 0; i < samples.length; i += 1) {
      if (isNear(samples[i].h, H)) {
        rampEnd = samples[i]
        break
      }
    }
    let rampStartRight = null
    for (let i = samples.length - 1; i >= 0; i -= 1) {
      if (isNear(samples[i].h, H)) {
        rampStartRight = samples[i]
        break
      }
    }
    const leftRamp = rampEnd && samples[0].h < H - epsH && rampEnd.alongM > 0.05 && rampEnd.alongM < L - 0.05
    const rightRamp = rampStartRight && samples[samples.length - 1].h < H - epsH
      && rampStartRight.alongM < L - 0.05 && rampStartRight.alongM > 0.05
    if (leftRamp || rightRamp) {
      const w = leftRamp ? rampEnd.alongM : (L - rampStartRight.alongM)
      const hLow = leftRamp ? samples[0].h : samples[samples.length - 1].h
      const cutH = H - hLow
      if (w > 0.05 && cutH > epsH) {
        const formula = `(${fmt(L)} × ${fmt(H)} - ${fmt(w)} × ${fmt(cutH)} / 2) × ${fmt(e)}`
        if (formulaMatchesRowVolume(formula, V)) {
          return {
            forma: 'Prisma de cara irregular',
            dimensiones: `L ${fmt(L)} · h ${fmt(hLow)} / ${fmt(H)} · e ${fmt(e)}`,
            formula,
            formaCalculo: `${formula} = ${fmt(V)} m³`,
            longM: L,
            anchM: e,
            espesorM: e,
            altura: H,
          }
        }
      }
    }
  }

  // Rectángulo completo
  if (linearTop && isNear(h0, h1) && isNear(h0, H)) {
    const formula = `${fmt(L)} × ${fmt(H)} × ${fmt(e)}`
    if (formulaMatchesRowVolume(formula, V)) {
      return {
        forma: 'Prisma rectangular',
        dimensiones: `${fmt(L)} × ${fmt(H)} × ${fmt(e)} m`,
        formula,
        formaCalculo: `${formula} = ${fmt(V)} m³`,
        longM: L,
        anchM: e,
        espesorM: e,
        altura: H,
      }
    }
  }

  // Otras formas de espesor constante: área de cara × espesor (área = V/e)
  const area = e > 0 ? V / e : 0
  if (!(area > 0)) return null
  const formula = `${fmt(area)} × ${fmt(e)}`
  return {
    forma: 'Prisma de espesor constante',
    dimensiones: `Área ${fmt(area)} m² · e ${fmt(e)} m`,
    formula,
    formaCalculo: `${formula} = ${fmt(V)} m³`,
    longM: L,
    anchM: e,
    espesorM: e,
    altura: H,
  }
}

/**
 * Filas de memoria para un sólido con booleanMeta (sustracción).
 * Recorte de borde → null (una sola fila con fórmula del sólido resultante).
 * Hueco interior → N, N.1… descuentos, N.k neto.
 */
export function breakdownRowsForBooleanSolid(solid, {
  num,
  nombre,
  op,
  signedM3,
  discountFromNombre = null,
} = {}) {
  const meta = solid?.booleanMeta
  if (!meta || meta.op !== 'subtract' || !meta.base) return null
  // Recorte de borde: sin filas exterior/descuento/neto
  if (isEdgeTrimBooleanSolid(solid)) return null
  const color = solid.color || meta.base.color || '#0f766e'
  const rows = []
  const baseVol = round2(meta.base.volumeM3)
  const natExt = naturalFormulaFromOperand(meta.base)
  rows.push({
    numLabel: String(num),
    num,
    subIndex: 0,
    solidId: solid.id,
    nombre: `${nombre || 'Sólido'} (exterior)`,
    op: 'sum',
    volumeM3: baseVol,
    signedM3: baseVol,
    countsInTotal: false,
    color,
    discountFromNombre: null,
    detail: detailFromOperand(meta.base, {
      color,
      forma: natExt.forma || 'Volumen exterior',
      dimensiones: natExt.dimensiones,
      formula: natExt.formula,
      formaCalculo: natExt.formaCalculo,
    }),
  })
  let subI = 1
  for (const sub of meta.subtracted || []) {
    const v = round2(sub.volumeM3)
    const nat = naturalFormulaFromOperand(sub)
    const subName = sub.nombre || (nat.forma === 'Cilindro' ? 'Pase' : 'Vacío interior')
    rows.push({
      numLabel: `${num}.${subI}`,
      num,
      subIndex: subI,
      solidId: solid.id,
      nombre: subName,
      op: 'subtract',
      volumeM3: v,
      signedM3: -v,
      countsInTotal: false,
      color,
      discountFromNombre: nombre || 'Sólido base',
      detail: detailFromOperand(sub, {
        color,
        forma: nat.forma,
        dimensiones: nat.dimensiones,
        formula: nat.formula,
        formaCalculo: nat.formaCalculo,
      }),
    })
    subI += 1
  }
  const net = round2(meta.netVolumeM3 ?? solidVolumeM3(solid))
  const netSigned = op === 'subtract' ? -net : net
  // Fórmula por números de fila: "3 − 3.1" (sin medidas engañosas).
  const netParts = [String(num), ...Array.from({ length: subI - 1 }, (_, i) => `${num}.${i + 1}`)]
  const netOpLabel = netParts.join(' − ')
  rows.push({
    numLabel: `${num}.${subI}`,
    num,
    subIndex: subI,
    solidId: solid.id,
    nombre: `${nombre || 'Sólido'} (neto)`,
    op,
    volumeM3: net,
    signedM3: netSigned,
    countsInTotal: true,
    isNetRow: true,
    netOpLabel,
    color,
    discountFromNombre: op === 'subtract' ? discountFromNombre : null,
    detail: {
      color,
      longM: null,
      anchM: null,
      espesorM: null,
      volumeM3: net,
      forma: 'Volumen neto',
      formaCalculo: `${netOpLabel} = ${fmt(net)} m³`,
    },
  })
  return rows
}

/**
 * Desglose cuando un sólido tiene líneas hijas que descuentan de él (sin Sustraer).
 */
export function breakdownRowsForNestedDiscount(parentLine, parentResolved, calc, solids, num) {
  const children = (calc?.lines || []).filter(
    (l) => l.op === 'subtract' && l.discountFromSolidId === parentLine.solidId,
  )
  if (!children.length || !parentResolved?.ok) return null
  const color = parentResolved.solid?.color || parentResolved.detail?.color || '#0f766e'
  const full = round2(solidVolumeM3(parentResolved.solid))
  const rows = []
  rows.push({
    numLabel: String(num),
    num,
    subIndex: 0,
    solidId: parentLine.solidId,
    nombre: `${parentLine.nombre} (exterior)`,
    op: 'sum',
    volumeM3: full,
    signedM3: full,
    countsInTotal: false,
    color,
    discountFromNombre: null,
    detail: {
      ...(parentResolved.detail || {}),
      color,
      volumeM3: full,
      forma: 'Volumen exterior',
      formaCalculo: parentResolved.detail?.formaCalculo || `Volumen = ${fmt(full)} m³`,
    },
  })
  let subI = 1
  let deducted = 0
  for (const ch of children) {
    const r = resolveCalcLine(ch, solids, calc)
    if (!r.ok) continue
    const v = round2(r.volumeM3)
    deducted = round2(deducted + v)
    rows.push({
      numLabel: `${num}.${subI}`,
      num,
      subIndex: subI,
      solidId: ch.solidId,
      lineId: ch.id,
      nombre: ch.nombre || 'Descuento',
      op: 'subtract',
      volumeM3: v,
      signedM3: -v,
      countsInTotal: false,
      color,
      discountFromNombre: parentLine.nombre,
      detail: {
        ...(describeSolidForMemoria(r.solid) || {}),
        color,
        volumeM3: v,
        formaCalculo: describeSolidForMemoria(r.solid)?.formaCalculo || `Volumen = ${fmt(v)} m³`,
      },
    })
    subI += 1
  }
  const net = round2(full - deducted)
  const netSigned = parentLine.op === 'subtract' ? -net : net
  const targetName = parentLine.discountFromSolidId
    ? ((calc?.lines || []).find((l) => l.solidId === parentLine.discountFromSolidId)?.nombre || null)
    : null
  const netParts = [String(num), ...Array.from({ length: subI - 1 }, (_, i) => `${num}.${i + 1}`)]
  const netOpLabel = netParts.join(' − ')
  rows.push({
    numLabel: `${num}.${subI}`,
    num,
    subIndex: subI,
    solidId: parentLine.solidId,
    nombre: `${parentLine.nombre} (neto)`,
    op: parentLine.op,
    volumeM3: net,
    signedM3: netSigned,
    countsInTotal: true,
    isNetRow: true,
    netOpLabel,
    color,
    discountFromNombre: parentLine.op === 'subtract' ? targetName : null,
    detail: {
      color,
      longM: null,
      anchM: null,
      espesorM: null,
      volumeM3: net,
      forma: 'Volumen neto',
      formaCalculo: `${netOpLabel} = ${fmt(net)} m³`,
    },
  })
  return rows
}

/**
 * Snapshot fijo de un cálculo (al guardar/cerrar).
 * Congela volúmenes, desglose por sólido y total = suma de valores mostrados.
 */
export function freezeCalcSnapshot(calc, solids) {
  const lines = []
  const memoriaRows = []
  let displayNum = 0
  const childLineIds = new Set()

  // Líneas que solo sirven de desglose anidado (descuentan de un no-suma) se
  // expanden bajo el padre; no generan fila top-level propia.
  for (const line of calc?.lines || []) {
    if (line.op === 'subtract' && line.discountFromSolidId && !isSumSolidId(calc, line.discountFromSolidId)) {
      childLineIds.add(line.id)
    }
  }

  for (const line of calc?.lines || []) {
    if (childLineIds.has(line.id)) continue
    const r = resolveCalcLine(line, solids, calc)
    if (!r.ok) {
      lines.push({
        id: line.id,
        nombre: line.nombre,
        op: line.op,
        solidId: line.solidId,
        discountFromSolidId: line.discountFromSolidId || null,
        ok: false,
        error: r.error,
        volumeM3: 0,
        signedM3: 0,
        detail: null,
      })
      continue
    }
    const detail = describeSolidForMemoria(r.solid)
    if (detail && line.op === 'subtract' && r.shared) {
      detail.volumeM3 = r.volumeM3
      const full = solidVolumeM3(r.solid)
      if (full > SHARED_VOL_EPS && r.volumeM3 < full * 0.98) {
        detail.formaCalculo = `Volumen común = ${fmt(r.volumeM3)} m³`
      }
    }
    const targetNombre = line.discountFromSolidId
      ? ((calc?.lines || []).find((l) => l.solidId === line.discountFromSolidId)?.nombre || null)
      : null
    lines.push({
      id: line.id,
      nombre: line.nombre,
      op: line.op,
      solidId: line.solidId,
      discountFromSolidId: line.discountFromSolidId || null,
      discountFromNombre: targetNombre,
      ok: true,
      volumeM3: r.volumeM3,
      signedM3: r.signedM3,
      detail,
    })

    displayNum += 1
    const boolRows = breakdownRowsForBooleanSolid(r.solid, {
      num: displayNum,
      nombre: line.nombre,
      op: line.op,
      signedM3: r.signedM3,
      discountFromNombre: targetNombre,
    })
    if (boolRows?.length) {
      memoriaRows.push(...boolRows)
      continue
    }
    // Desglose anidado solo si esta línea Descuenta y otras descuentan de ella
    // (p. ej. Box→Exc con Vacío→Box). No aplicar a Suma: sus descuentos ya
    // son filas top-level y no deben contarse dos veces.
    const nestedRows = line.op === 'subtract'
      ? breakdownRowsForNestedDiscount(line, { ...r, detail }, calc, solids, displayNum)
      : null
    if (nestedRows?.length) {
      memoriaRows.push(...nestedRows)
      continue
    }
    memoriaRows.push({
      numLabel: String(displayNum),
      num: displayNum,
      subIndex: 0,
      solidId: line.solidId,
      lineId: line.id,
      nombre: line.nombre,
      op: line.op,
      volumeM3: round2(r.volumeM3),
      signedM3: round2(r.signedM3),
      countsInTotal: r.countsInTotal !== false,
      color: detail?.color || r.solid?.color || '#0f766e',
      textureId: detail?.textureId || r.solid?.textureId || null,
      discountFromNombre: targetNombre,
      detail,
    })
  }

  // Total = suma de los valores que aparecen en la tabla (filas countsInTotal).
  let totalM3 = 0
  for (const row of memoriaRows) {
    if (!row.countsInTotal) continue
    const shown = row.op === 'subtract' ? -round2(row.volumeM3) : round2(row.volumeM3)
    totalM3 = round2(totalM3 + shown)
  }
  if (!memoriaRows.length) {
    totalM3 = calcTotalM3(calc, solids)
  }

  return {
    id: calc.id,
    nombre: calc.nombre,
    createdAt: calc.createdAt,
    frozenAt: new Date().toISOString(),
    lines,
    memoriaRows,
    totalM3,
  }
}

function cellAreaM2Local(cell) {
  if (!cell) return 0
  if (cell.analytic?.type === 'rect') {
    return Math.abs(cell.analytic.wM) * Math.abs(cell.analytic.hM)
  }
  if (cell.analytic?.type === 'ellipse') {
    return Math.PI * Math.abs(cell.analytic.rxM) * Math.abs(cell.analytic.ryM)
  }
  if (cell.analytic?.type === 'triangle') {
    return 0.5 * Math.abs(cell.analytic.baseM) * Math.abs(cell.analytic.heightM)
  }
  let a = polygonAreaM2(cell.ring || [])
  for (const hole of cell.holes || []) a -= polygonAreaM2(hole)
  return Math.max(0, a)
}

/** Parsea cota/altura textual (coma o punto) → número; NaN si vacío/inválido. */
export function parseCotaNum(v) {
  if (v == null) return NaN
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN
  const s = String(v).trim().replace(/\s/g, '').replace(',', '.')
  if (!s) return NaN
  const n = Number(s)
  return Number.isFinite(n) ? n : NaN
}

/** Formato con hasta 3 decimales (punto) para campos del popup Extruir. */
export function formatCota3(n) {
  if (!Number.isFinite(n)) return ''
  const r = Math.round(n * 1000) / 1000
  return r.toFixed(3)
}

/**
 * Altura con signo = cota superior − cota inferior (positiva baja; negativa sube).
 * null si alguno no es numérico.
 */
export function alturaSignedFromCotasText(cotaSuperior, cotaInferior) {
  const a = parseCotaNum(cotaSuperior)
  const b = parseCotaNum(cotaInferior)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  return a - b
}

/**
 * Sincroniza Cota superior | Altura | Cota inferior.
 * Conserva el último dato escrito (inferior o altura) al cambiar la superior.
 *
 * @param {{
 *   superior: string,
 *   inferior: string,
 *   altura: string,
 *   lastKept: 'inferior'|'altura',
 * }} state
 * @param {'superior'|'inferior'|'altura'} edited
 * @param {string} value
 */
export function syncExtrudeCotasFields(state, edited, value) {
  const next = {
    superior: state?.superior ?? '',
    inferior: state?.inferior ?? '',
    altura: state?.altura ?? '',
    lastKept: state?.lastKept === 'altura' ? 'altura' : 'inferior',
  }
  if (edited === 'superior') {
    next.superior = value
    const s = parseCotaNum(next.superior)
    if (!Number.isFinite(s)) return next
    if (next.lastKept === 'altura') {
      const h = parseCotaNum(next.altura)
      if (Number.isFinite(h)) next.inferior = formatCota3(s - h)
    } else {
      const inf = parseCotaNum(next.inferior)
      if (Number.isFinite(inf)) next.altura = formatCota3(s - inf)
    }
    return next
  }
  if (edited === 'inferior') {
    next.inferior = value
    next.lastKept = 'inferior'
    const s = parseCotaNum(next.superior)
    const inf = parseCotaNum(next.inferior)
    if (Number.isFinite(s) && Number.isFinite(inf)) next.altura = formatCota3(s - inf)
    return next
  }
  // altura
  next.altura = value
  next.lastKept = 'altura'
  const s = parseCotaNum(next.superior)
  const h = parseCotaNum(next.altura)
  if (Number.isFinite(s) && Number.isFinite(h)) next.inferior = formatCota3(s - h)
  return next
}

/**
 * Resuelve el par de cotas del sólido a partir de superior + inferior (o superior + altura).
 * Altura 0 → error. El sólido queda entre min/max de las dos cotas.
 */
export function resolveExtrudeCotasPair({
  superior,
  inferior,
  altura,
  // aliases legacy (partida/llegada) por si algún test antiguo queda
  partida,
  llegada,
} = {}) {
  const s = parseCotaNum(superior ?? partida)
  let inf = parseCotaNum(inferior ?? llegada)
  const h = parseCotaNum(altura)
  if (!Number.isFinite(s)) {
    return { ok: false, error: 'Indique la cota superior.' }
  }
  if (!Number.isFinite(inf) && Number.isFinite(h)) inf = s - h
  if (!Number.isFinite(inf)) {
    return { ok: false, error: 'Indique la cota inferior o la altura.' }
  }
  const height = s - inf
  if (height === 0 || Math.abs(height) < 1e-12) {
    return { ok: false, error: 'La altura no puede ser cero.' }
  }
  return {
    ok: true,
    cotaSuperiorCampo: s,
    cotaInferiorCampo: inf,
    altura: height,
    cotaSuperior: Math.max(s, inf),
    cotaInferior: Math.min(s, inf),
  }
}

/**
 * Altura positiva (m) cotaSuperior − cotaInferior; null si no válida o invertida.
 * Conservada para memoria / lecturas que asumen superior > inferior.
 */
export function alturaFromCotasText(cotaSuperior, cotaInferior) {
  const a = parseCotaNum(cotaSuperior)
  const b = parseCotaNum(cotaInferior)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  if (a <= b) return null
  return a - b
}

/** Formato decimal es-CO (coma) para memoria de cálculo legible. */
export function fmtMemoria(n, d = 2) {
  const x = Number(n)
  if (!Number.isFinite(x)) return '—'
  return x.toFixed(d).replace('.', ',')
}

function fmt(n, d = 2) {
  return fmtMemoria(n, d)
}

/** Descripción textual para la memoria (Dimensiones + Fórmula naturales). */
export function describeSolidForMemoria(solid) {
  if (!isValidCalcSolid(solid)) return null
  const cells = solid.cells || []
  const z0 = Math.min(...cells.map((c) => Number(c.z0) || 0))
  const z1 = Math.max(...cells.map((c) => Number(c.z1) || 0))
  const heightM = Math.abs(z1 - z0)
  const volumeM3 = solidVolumeM3(solid)
  const dims = solidFootprintDimsM(solid)
  const color = solid.color || '#0f766e'
  const base = {
    color,
    textureId: solid.textureId || null,
    longM: dims.longM,
    anchM: dims.anchM,
    espesorM: dims.heightM || heightM,
    cotaSuperior: z1,
    cotaInferior: z0,
    altura: heightM,
    volumeM3,
  }

  if (solid.booleanMeta?.op === 'subtract' && solid.booleanMeta.base) {
    // Recorte de borde: una sola descripción del sólido resultante (trapecio / área×e).
    if (isEdgeTrimBooleanSolid(solid)) {
      const face = describeConstantThicknessFace(solid, volumeM3)
      if (face) {
        return {
          ...base,
          longM: face.longM ?? base.longM,
          anchM: face.anchM ?? base.anchM,
          espesorM: face.espesorM ?? base.espesorM,
          altura: face.altura ?? base.altura,
          forma: face.forma,
          dimensiones: face.dimensiones,
          formula: face.formula,
          formaCalculo: face.formaCalculo,
        }
      }
    }
    const meta = solid.booleanMeta
    const baseVol = round2(meta.base.volumeM3)
    const subs = (meta.subtracted || []).map((s) => fmt(round2(s.volumeM3)))
    const net = round2(meta.netVolumeM3 ?? volumeM3)
    const natBase = naturalFormulaFromOperand(meta.base)
    return {
      ...base,
      longM: meta.base.longM ?? base.longM,
      anchM: meta.base.anchM ?? base.anchM,
      espesorM: meta.base.espesorM ?? base.espesorM,
      forma: 'Sólido con huecos',
      dimensiones: natBase.dimensiones || (
        Number.isFinite(meta.base.longM)
          ? `${fmt(meta.base.longM)} × ${fmt(meta.base.anchM)} × ${fmt(meta.base.espesorM)} m`
          : null
      ),
      formula: `${fmt(baseVol)}${subs.length ? ` − ${subs.join(' − ')}` : ''}`,
      formaCalculo: `${fmt(baseVol)}${subs.length ? ` − ${subs.join(' − ')}` : ''} = ${fmt(net)} m³`,
    }
  }

  // formMeta (cilindro / prisma) aunque esté teselado en varias celdas.
  if (solid.formMeta) {
    const nat = naturalFormulaFromOperand({
      volumeM3,
      formMeta: solid.formMeta,
      espesorM: heightM,
      longM: dims.longM,
      anchM: dims.anchM,
      analytic: cells.length === 1 ? cells[0].analytic : null,
    })
    return {
      ...base,
      forma: nat.forma,
      dimensiones: nat.dimensiones,
      formula: nat.formula,
      formaCalculo: nat.formaCalculo,
      espesorM: solid.formMeta.lengthM ?? heightM,
      altura: solid.formMeta.lengthM ?? heightM,
    }
  }

  // Una sola celda analítica → forma exacta
  if (cells.length === 1) {
    const c = cells[0]
    const area = cellAreaM2Local(c)
    const h = Math.abs((Number(c.z1) || 0) - (Number(c.z0) || 0))
    const cotaInf = Math.min(Number(c.z0) || 0, Number(c.z1) || 0)
    const cotaSup = Math.max(Number(c.z0) || 0, Number(c.z1) || 0)
    if (c.analytic?.type === 'rect') {
      const w = Math.abs(c.analytic.wM)
      const ht = Math.abs(c.analytic.hM)
      const formula = `${fmt(w)} × ${fmt(ht)} × ${fmt(h)}`
      return {
        ...base,
        forma: 'Prisma rectangular',
        dimensiones: `${fmt(w)} × ${fmt(ht)} × ${fmt(h)} m`,
        formula,
        cotaSuperior: cotaSup,
        cotaInferior: cotaInf,
        altura: h,
        espesorM: h,
        longM: w,
        anchM: ht,
        formaCalculo: `${formula} = ${fmt(volumeM3)} m³`,
      }
    }
    if (c.analytic?.type === 'ellipse') {
      const rx = Math.abs(c.analytic.rxM)
      const ry = Math.abs(c.analytic.ryM)
      const circ = Math.abs(rx - ry) < 1e-9
      const formula = circ
        ? `π × ${fmt(rx)}² × ${fmt(h)}`
        : `π × ${fmt(rx)} × ${fmt(ry)} × ${fmt(h)}`
      return {
        ...base,
        forma: circ ? 'Cilindro' : 'Prisma elíptico',
        dimensiones: circ
          ? `Ø ${fmt(rx * 2)} m · L ${fmt(h)} m`
          : `rx ${fmt(rx)} · ry ${fmt(ry)} · L ${fmt(h)} m`,
        formula,
        cotaSuperior: cotaSup,
        cotaInferior: cotaInf,
        altura: h,
        espesorM: h,
        longM: circ ? rx * 2 : rx * 2,
        anchM: circ ? rx * 2 : ry * 2,
        formaCalculo: `${formula} = ${fmt(volumeM3)} m³`,
      }
    }
    if (c.analytic?.type === 'triangle') {
      const b = Math.abs(c.analytic.baseM)
      const th = Math.abs(c.analytic.heightM)
      const formula = `(${fmt(b)} × ${fmt(th)} / 2) × ${fmt(h)}`
      return {
        ...base,
        forma: 'Prisma triangular',
        dimensiones: `base ${fmt(b)} × altura ${fmt(th)} · L ${fmt(h)} m`,
        formula,
        cotaSuperior: cotaSup,
        cotaInferior: cotaInf,
        altura: h,
        espesorM: h,
        longM: b,
        anchM: th,
        formaCalculo: `${formula} = ${fmt(volumeM3)} m³`,
      }
    }
    // Polígono / booleano parcial: área de la base × altura
    const formula = `${fmt(area)} × ${fmt(h)}`
    return {
      ...base,
      forma: (c.holes || []).length ? 'Sólido con huecos' : 'Prisma de base irregular',
      dimensiones: `Área base ${fmt(area)} m² · altura ${fmt(h)} m`,
      formula,
      cotaSuperior: cotaSup,
      cotaInferior: cotaInf,
      altura: h,
      espesorM: h,
      formaCalculo: `${formula} = ${fmt(volumeM3)} m³`,
    }
  }

  // Varias celdas sin hueco: intentar cara de espesor constante (corte / recorte).
  if (!solidHasEnclosedHoles(solid)) {
    const face = describeConstantThicknessFace(solid, volumeM3)
    if (face) {
      return {
        ...base,
        longM: face.longM ?? base.longM,
        anchM: face.anchM ?? base.anchM,
        espesorM: face.espesorM ?? base.espesorM,
        altura: face.altura ?? base.altura,
        forma: face.forma,
        dimensiones: face.dimensiones,
        formula: face.formula,
        formaCalculo: face.formaCalculo,
      }
    }
  }

  // Varias celdas (unión / sustracción / corte): volumen exacto (sin caja envolvente engañosa).
  return {
    ...base,
    forma: 'Sólido unido',
    dimensiones: null,
    formula: `Volumen = ${fmt(volumeM3)}`,
    formaCalculo: `Volumen exacto = ${fmt(volumeM3)} m³`,
  }
}

export { formatVolumeM3, solidVolumeM3, round2 }
