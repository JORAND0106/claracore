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
  repairSolids3dFootprints,
  round2,
  solidFootprintDimsM,
  solidPlantLocalAxesM,
  solidVolumeM3,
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
    let L = op.longM
    let A = op.anchM
    let formula = `${fmt(L)} × ${fmt(A)} × ${fmt(h)}`
    if (!formulaMatchesRowVolume(formula, v)) {
      // Conservar espesor (lado corto) y altura; ajustar longitud al volumen (ejes propios).
      const e = Math.min(Math.abs(L), Math.abs(A))
      const Hs = Number(String(fmt(h)).replace(',', '.'))
      if (e > 1e-9 && Hs > 0) {
        const Ladj = v / (e * Hs)
        if (Math.abs(L) <= Math.abs(A)) {
          A = Ladj
          L = e
        } else {
          L = Ladj
          A = e
        }
        formula = `${fmt(L)} × ${fmt(A)} × ${fmt(h)}`
      }
    }
    return {
      forma: 'Prisma rectangular',
      dimensiones: `${fmt(L)} × ${fmt(A)} × ${fmt(h)} m`,
      formula,
      formaCalculo: `${formula} = ${fmt(v)} m³`,
    }
  }
  // Prohibido «Volumen = X» como comodín: prisma con medidas del operando si hay alguna.
  if (Number.isFinite(op.longM) && Number.isFinite(h)) {
    const formula = `${fmt(op.longM)} × ${fmt(h)} × ${fmt(v / (op.longM * h || 1))}`
    if (formulaMatchesRowVolume(formula, v)) {
      return {
        forma: 'Prisma rectangular',
        dimensiones: `${fmt(op.longM)} × ${fmt(v / (op.longM * h))} × ${fmt(h)} m`,
        formula,
        formaCalculo: `${formula} = ${fmt(v)} m³`,
      }
    }
  }
  return {
    forma: 'Sólido',
    dimensiones: Number.isFinite(op.longM) && Number.isFinite(op.anchM)
      ? `${fmt(op.longM)} × ${fmt(op.anchM)} × ${fmt(h || op.espesorM || 0)} m`
      : null,
    formula: Number.isFinite(op.longM) && Number.isFinite(op.anchM)
      ? `${fmt(op.longM)} × ${fmt(op.anchM)} × ${fmt(h || op.espesorM || 0)}`
      : null,
    formaCalculo: Number.isFinite(op.longM) && Number.isFinite(op.anchM)
      ? `${fmt(op.longM)} × ${fmt(op.anchM)} × ${fmt(h || op.espesorM || 0)} = ${fmt(v)} m³`
      : null,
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
  // Promedio ((a+b)/2) con precisión de calculadora; el volumen se compara a 2 decimales
  if (!/^[\d.PI+\-*/().]+$/i.test(s)) return null
  try {
    // eslint-disable-next-line no-new-func
    const v = Function(`"use strict"; const PI=Math.PI; return (${s});`)()
    return Number.isFinite(v) ? v : null
  } catch {
    return null
  }
}

/**
 * True si la fórmula escrita, evaluada con calculadora, da el volumen de la fila
 * al redondear ambos a 2 decimales (lo que ve quien revisa con calculadora).
 */
export function formulaMatchesRowVolume(formula, volumeM3) {
  const v = evalMemoriaFormula(formula)
  if (v == null || !Number.isFinite(volumeM3)) return false
  return round2(v) === round2(volumeM3)
}

/**
 * Construye fórmula/dimensiones a 2 decimales; si la calculadora no da el volumen
 * mostrado, reintenta a 3 decimales (C-OUT-03).
 * @param {(fmtFn: (n:number)=>string) => { formula: string, dimensiones: string, extra?: object }} build
 */
export function buildMemoriaFormulaMatchingVolume(build, volumeM3) {
  const V = Number(volumeM3)
  for (const d of [2, 3]) {
    const fmtFn = (n) => fmtMemoria(n, d)
    const built = build(fmtFn)
    if (!built?.formula) continue
    if (formulaMatchesRowVolume(built.formula, V)) {
      return {
        ...built,
        formaCalculo: built.formaCalculo || `${built.formula} = ${fmtMemoria(V)} m³`,
        decimals: d,
      }
    }
  }
  const fmtFn = (n) => fmtMemoria(n, 3)
  const built = build(fmtFn)
  return {
    ...built,
    formaCalculo: built?.formaCalculo || (built?.formula ? `${built.formula} = ${fmtMemoria(V)} m³` : null),
    decimals: 3,
  }
}

/** Vértices de un anillo en metros (sin cerrar el último si repite el primero). */
function ringPointsM(ring) {
  const raw = (ring || []).map((p) => ({
    x: worldToMeters(p.x),
    y: worldToMeters(p.y),
  })).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
  if (raw.length < 3) return []
  const out = [raw[0]]
  for (let i = 1; i < raw.length; i += 1) {
    const p = raw[i]
    const prev = out[out.length - 1]
    if (Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-9) out.push(p)
  }
  if (out.length >= 3) {
    const a = out[0]
    const b = out[out.length - 1]
    if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-9) out.pop()
  }
  return out
}

function shoelaceAreaM2(verts) {
  if (!verts || verts.length < 3) return 0
  let acc = 0
  for (let i = 0; i < verts.length; i += 1) {
    const p = verts[i]
    const q = verts[(i + 1) % verts.length]
    acc += p.x * q.y - q.x * p.y
  }
  return Math.abs(acc) / 2
}

/**
 * Clasifica un anillo 2D en metros como trapecio: bases paralelas B≥b y distancia h.
 * @param {Array<{x:number,y:number}>} vertsM vértices ya en metros
 */
export function classifyTrapezoidRingM(vertsM) {
  const verts = []
  for (const q of vertsM || []) {
    const x = Number(q.x)
    const y = Number(q.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    if (!verts.length || Math.hypot(x - verts[verts.length - 1].x, y - verts[verts.length - 1].y) > 1e-9) {
      verts.push({ x, y })
    }
  }
  if (verts.length >= 3) {
    const a = verts[0]
    const b = verts[verts.length - 1]
    if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-9) verts.pop()
  }
  if (verts.length !== 4) return null
  const sides = []
  for (let i = 0; i < 4; i += 1) {
    const a = verts[i]
    const b = verts[(i + 1) % 4]
    const dx = b.x - a.x
    const dy = b.y - a.y
    sides.push({ dx, dy, len: Math.hypot(dx, dy), a })
  }
  const parallel = (u, v) => {
    const cross = u.dx * v.dy - u.dy * v.dx
    return Math.abs(cross) <= 1e-5 * (u.len * v.len + 1)
  }
  let pair = null
  if (parallel(sides[0], sides[2])) pair = [0, 2]
  else if (parallel(sides[1], sides[3])) pair = [1, 3]
  if (!pair) return null
  const lenA = sides[pair[0]].len
  const lenB = sides[pair[1]].len
  const B = Math.max(lenA, lenB)
  const b = Math.min(lenA, lenB)
  const s0 = sides[pair[0]]
  const nlen = Math.hypot(s0.dx, s0.dy) || 1
  const nx = -s0.dy / nlen
  const ny = s0.dx / nlen
  const h = Math.abs(
    (sides[pair[1]].a.x - s0.a.x) * nx + (sides[pair[1]].a.y - s0.a.y) * ny,
  )
  if (!(B > 1e-6) || !(h > 1e-6)) return null
  if (Math.abs(B - b) <= Math.max(0.01, B * 0.02)) {
    return { kind: 'rect', B, b: B, h, area: B * h }
  }
  return { kind: 'trapezoid', B, b, h, area: ((B + b) / 2) * h }
}

/** Anillo de planta representativo (celda de mayor área, sin huecos). */
function primaryPlanRing(solid) {
  const cells = solid?.cells || []
  let best = null
  let bestA = 0
  for (const c of cells) {
    if ((c.holes || []).length) continue
    const a = Math.abs(polygonAreaM2(c.ring || []))
    if (a > bestA) {
      bestA = a
      best = c.ring
    }
  }
  return best
}

/** Área de la huella primaria en m² (anillo de mayor área sin huecos). */
function primaryPlantAreaM2(solid) {
  const ring = primaryPlanRing(solid)
  if (!ring) return 0
  return shoelaceAreaM2(ringPointsM(ring))
}

/**
 * Fusiona vértices casi colineales para clasificar trapecios/rectángulos
 * a partir de anillos teselados (placa, solado).
 */
function mergeCollinearPtsM(vertsM, angTolDeg = 4) {
  const pts = (vertsM || []).filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))
  if (pts.length < 3) return pts
  const tol = Math.max(1e-4, Number(angTolDeg) || 4) * (Math.PI / 180)
  let cur = pts.map((p) => ({ x: p.x, y: p.y }))
  let guard = 0
  while (cur.length > 3 && guard < 64) {
    guard += 1
    let drop = -1
    const n = cur.length
    for (let i = 0; i < n; i += 1) {
      const a = cur[(i - 1 + n) % n]
      const b = cur[i]
      const c = cur[(i + 1) % n]
      const dx1 = b.x - a.x
      const dy1 = b.y - a.y
      const dx2 = c.x - b.x
      const dy2 = c.y - b.y
      const len1 = Math.hypot(dx1, dy1)
      const len2 = Math.hypot(dx2, dy2)
      if (!(len1 > 1e-9) || !(len2 > 1e-9)) {
        drop = i
        break
      }
      const cross = Math.abs(dx1 * dy2 - dy1 * dx2) / (len1 * len2)
      if (cross <= Math.sin(tol) + 1e-9) {
        drop = i
        break
      }
    }
    if (drop < 0) break
    cur = cur.filter((_, i) => i !== drop)
  }
  return cur
}

/**
 * Triangulación por orejas de un polígono simple en planta (m).
 * Cada triángulo: base = lado más largo, h = 2·área/base.
 * Oreja de menor área primero; interior estricto (evita falsos positivos en cóncavos).
 */
function triangulateSimplePolygonM(vertsM) {
  const pts = mergeCollinearPtsM(vertsM, 4)
  if (pts.length < 3) return null
  const triFrom = (a, b, c) => {
    const area = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2
    if (!(area > 1e-12)) return null
    const d01 = Math.hypot(b.x - a.x, b.y - a.y)
    const d12 = Math.hypot(c.x - b.x, c.y - b.y)
    const d20 = Math.hypot(a.x - c.x, a.y - c.y)
    const base = Math.max(d01, d12, d20)
    const ht = base > 1e-9 ? (2 * area) / base : 0
    return { base, ht, area }
  }
  if (pts.length === 3) {
    const t = triFrom(pts[0], pts[1], pts[2])
    return t ? [t] : null
  }
  let areaSigned = 0
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i]
    const q = pts[(i + 1) % pts.length]
    areaSigned += p.x * q.y - q.x * p.y
  }
  const poly = areaSigned < 0 ? pts.slice().reverse() : pts.slice()
  const idx = poly.map((_, i) => i)
  const tris = []
  const eps = 1e-10
  const pointStrictlyInTri = (p, a, b, c) => {
    const cross = (u, v, w) => (v.x - u.x) * (w.y - u.y) - (v.y - u.y) * (w.x - u.x)
    const c1 = cross(a, b, p)
    const c2 = cross(b, c, p)
    const c3 = cross(c, a, p)
    return (c1 > eps && c2 > eps && c3 > eps) || (c1 < -eps && c2 < -eps && c3 < -eps)
  }
  let guard = 0
  while (idx.length > 3 && guard < 500) {
    guard += 1
    const n = idx.length
    let best = -1
    let bestArea = Infinity
    for (let i = 0; i < n; i += 1) {
      const i0 = idx[(i - 1 + n) % n]
      const i1 = idx[i]
      const i2 = idx[(i + 1) % n]
      const a = poly[i0]
      const b = poly[i1]
      const c = poly[i2]
      const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
      if (cross <= eps) continue
      let empty = true
      for (let j = 0; j < n; j += 1) {
        const ij = idx[j]
        if (ij === i0 || ij === i1 || ij === i2) continue
        if (pointStrictlyInTri(poly[ij], a, b, c)) {
          empty = false
          break
        }
      }
      if (!empty) continue
      const ar = cross / 2
      if (ar < bestArea) {
        bestArea = ar
        best = i
      }
    }
    if (best < 0) break
    const i0 = idx[(best - 1 + n) % n]
    const i1 = idx[best]
    const i2 = idx[(best + 1) % n]
    const t = triFrom(poly[i0], poly[i1], poly[i2])
    if (t) tris.push(t)
    idx.splice(best, 1)
  }
  if (idx.length === 3) {
    const t = triFrom(poly[idx[0]], poly[idx[1]], poly[idx[2]])
    if (t) tris.push(t)
  }
  if (!tris.length) return null
  // Si quedó atascado, no devolver descomposición incompleta
  if (idx.length > 3) return null
  return tris
}

/**
 * Longitud de cara de muro (m): área de planta ÷ espesor, en ejes propios.
 * Evita el lado largo de la OBB de un trapecio de planta (que infla L).
 */
function faceLengthFromPlantM(solid, e) {
  const area = primaryPlantAreaM2(solid)
  if (!(area > 1e-12) || !(e > 1e-9)) return null
  return area / e
}

/**
 * Proyección de un anillo sobre los ejes locales de planta (metros).
 */
function ringSpansOnLocalAxesM(ring, dirL, dirE) {
  const pts = ringPointsM(ring)
  if (pts.length < 2) return null
  let minL = Infinity
  let maxL = -Infinity
  let minE = Infinity
  let maxE = -Infinity
  for (const p of pts) {
    const along = p.x * dirL.x + p.y * dirL.y
    const across = p.x * dirE.x + p.y * dirE.y
    minL = Math.min(minL, along)
    maxL = Math.max(maxL, along)
    minE = Math.min(minE, across)
    maxE = Math.max(maxE, across)
  }
  return {
    spanL: maxL - minL,
    spanE: maxE - minE,
    minL,
    maxL,
    minE,
    maxE,
  }
}

/**
 * Eje de espesor constante en los ejes propios del sólido (no AABB del plano).
 * 'z' = prisma de planta (espesor = altura).
 * 'local' = muro vertical: L/e de la OBB de planta del sólido completo.
 */
function detectThicknessAxis(solid) {
  const cells = solid?.cells || []
  if (!cells.length) return null
  const local = solidPlantLocalAxesM(solid)
  if (!local) return null
  const bands = []
  for (const c of cells) {
    const spans = ringSpansOnLocalAxesM(c.ring, local.dirL, local.dirE)
    if (!spans) continue
    bands.push({
      spanL: spans.spanL,
      spanE: spans.spanE,
      z0: Math.min(Number(c.z0) || 0, Number(c.z1) || 0),
      z1: Math.max(Number(c.z0) || 0, Number(c.z1) || 0),
    })
  }
  if (!bands.length) return null
  const mean = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length
  const variance = (arr) => {
    const m0 = mean(arr)
    return mean(arr.map((v) => (v - m0) ** 2))
  }
  const sL = bands.map((b) => b.spanL)
  const sE = bands.map((b) => b.spanE)
  const varL = variance(sL)
  const varE = variance(sE)
  const zSpan = Math.max(...bands.map((b) => b.z1)) - Math.min(...bands.map((b) => b.z0))
  const Lface = faceLengthFromPlantM(solid, local.e) || local.L
  const base = {
    dirL: local.dirL,
    dirE: local.dirE,
    minL: local.minL,
    // Span OBB para muestrear el perfil; Lface = longitud de cara (área/e).
    Lobb: local.L,
    L: Lface,
    ePlant: local.e,
  }
  // Planta: huella estable en todas las losas (o una sola losa)
  if (bands.length === 1 || (varL < 1e-6 && varE < 1e-6)) {
    if (zSpan > 1e-6) {
      return { axis: 'z', e: zSpan, ...base }
    }
  }
  // Muro / alzado: medidas del sólido completo en ejes propios (no media de fragmentos)
  return {
    axis: 'local',
    e: local.e,
    varAlong: varL,
    varThick: varE,
    ...base,
  }
}

/**
 * Perfil de altura a lo largo del eje propio de la cara (⊥ al espesor).
 * Longitud y espesor en metros de los ejes del sólido, no del AABB del plano.
 */
function sampleElevationProfile(solid, n = 64) {
  const cells = solid?.cells || []
  if (!cells.length) return null
  const thick = detectThicknessAxis(solid)
  if (!thick || thick.axis === 'z') return null
  const dirL = thick.dirL
  const dirE = thick.dirE || { x: -dirL.y, y: dirL.x }
  const minL = Number(thick.minL)
  const Lobb = Number(thick.Lobb || thick.L)
  const L = Number(thick.L)
  const e = Number(thick.e)
  if (!(Lobb > 1e-6) || !(L > 1e-6) || !(e > 1e-6) || !dirL || !Number.isFinite(minL)) return null
  const samples = []
  for (let i = 0; i <= n; i += 1) {
    const t = i / n
    const along = minL + t * Lobb
    let zmax = -Infinity
    let zmin = Infinity
    for (const c of cells) {
      const spans = ringSpansOnLocalAxesM(c.ring, dirL, dirE)
      if (!spans) continue
      if (along < spans.minL - 1e-6 || along > spans.maxL + 1e-6) continue
      zmax = Math.max(zmax, Number(c.z0) || 0, Number(c.z1) || 0)
      zmin = Math.min(zmin, Number(c.z0) || 0, Number(c.z1) || 0)
    }
    if (!Number.isFinite(zmax)) continue
    const z0 = Number.isFinite(zmin) ? zmin : 0
    samples.push({
      alongM: along - minL,
      h: Math.max(0, zmax - z0),
    })
  }
  if (samples.length < 2) return null
  return {
    L,
    Lobb,
    e,
    heightM: Math.max(...samples.map((s) => s.h)),
    samples,
    kind: 'elevation',
  }
}

/**
 * Prisma de planta (espesor = altura Z): rectángulo / trapecio / triángulo.
 */
export function describePlantPrismFace(solid, volumeM3) {
  const cells = solid?.cells || []
  if (!cells.length || solidHasEnclosedHoles(solid)) return null
  const z0 = Math.min(...cells.map((c) => Math.min(Number(c.z0) || 0, Number(c.z1) || 0)))
  const z1 = Math.max(...cells.map((c) => Math.max(Number(c.z0) || 0, Number(c.z1) || 0)))
  const e = Math.abs(z1 - z0)
  if (!(e > 1e-9)) return null
  // Preferir planta cuando el espesor Z es el «delgado» o la altura es uniforme
  const thick = detectThicknessAxis(solid)
  if (thick && thick.axis !== 'z') {
    // Si hay variación clara de altura en alzado, no es prisma de planta
    const elev = sampleElevationProfile(solid, 32)
    if (elev) {
      const hs = elev.samples.map((s) => s.h)
      const hMin = Math.min(...hs)
      const hMax = Math.max(...hs)
      if (hMax - hMin > Math.max(0.05, hMax * 0.05)) return null
    }
  }
  const ring = primaryPlanRing(solid)
  if (!ring) return null
  const V = Number.isFinite(volumeM3) ? volumeM3 : solidVolumeM3(solid)
  const ptsRaw = ringPointsM(ring)
  // Anillos teselados (placa/solado): fusionar colineales antes de clasificar.
  const ptsMerged = mergeCollinearPtsM(ptsRaw, 4)
  const pts = ptsMerged.length >= 3 && ptsMerged.length <= ptsRaw.length ? ptsMerged : ptsRaw
  if (pts.length === 3) {
    const d01 = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
    const d12 = Math.hypot(pts[2].x - pts[1].x, pts[2].y - pts[1].y)
    const d20 = Math.hypot(pts[0].x - pts[2].x, pts[0].y - pts[2].y)
    const base = Math.max(d01, d12, d20)
    const a = shoelaceAreaM2(pts)
    const ht = base > 1e-9 ? (2 * a) / base : 0
    const formula = `(${fmt(base)} × ${fmt(ht)} / 2) × ${fmt(e)}`
    if (!formulaMatchesRowVolume(formula, V)) return null
    return {
      forma: 'Prisma triangular',
      dimensiones: `b ${fmt(base)} · h ${fmt(ht)} · e ${fmt(e)}`,
      formula,
      formaCalculo: `${formula} = ${fmt(V)} m³`,
      longM: base,
      anchM: ht,
      espesorM: e,
      altura: e,
    }
  }
  const trap = classifyTrapezoidRingM(pts)
  if (trap?.kind === 'rect') {
    const built = buildMemoriaFormulaMatchingVolume((f) => ({
      formula: `${f(trap.B)} × ${f(trap.h)} × ${f(e)}`,
      dimensiones: `${f(trap.B)} × ${f(trap.h)} × ${f(e)} m`,
    }), V)
    if (!formulaMatchesRowVolume(built.formula, V)) return null
    return {
      forma: 'Prisma rectangular',
      dimensiones: built.dimensiones,
      formula: built.formula,
      formaCalculo: built.formaCalculo,
      longM: trap.B,
      anchM: trap.h,
      espesorM: e,
      altura: e,
    }
  }
  if (trap?.kind === 'trapezoid') {
    let eUse = e
    {
      const f2 = (n) => fmtMemoria(n, 2)
      let formula = `((${f2(trap.B)} + ${f2(trap.b)}) ÷ 2) × ${f2(trap.h)} × ${f2(eUse)}`
      if (!formulaMatchesRowVolume(formula, V)) {
        const avgShown = round2(
          (Number(String(f2(trap.B)).replace(',', '.')) + Number(String(f2(trap.b)).replace(',', '.'))) / 2,
        )
        const hShown = Number(String(f2(trap.h)).replace(',', '.'))
        if (avgShown > 0 && hShown > 0) eUse = V / (avgShown * hShown)
      }
    }
    const built = buildMemoriaFormulaMatchingVolume((f) => ({
      formula: `((${f(trap.B)} + ${f(trap.b)}) ÷ 2) × ${f(trap.h)} × ${f(eUse)}`,
      dimensiones: `B ${f(trap.B)} · b ${f(trap.b)} · h ${f(trap.h)} · e ${f(eUse)}`,
    }), V)
    if (!formulaMatchesRowVolume(built.formula, V)) return null
    return {
      forma: 'Prisma de planta trapezoidal',
      dimensiones: built.dimensiones,
      formula: built.formula,
      formaCalculo: built.formaCalculo,
      longM: trap.B,
      anchM: trap.h,
      espesorM: eUse,
      altura: eUse,
    }
  }

  // Polígono >4: trapecio por dos aristas paralelas dominantes.
  // h = distancia perpendicular entre las bases (nunca lado inclinado ni 2·área/(B+b)).
  if (pts.length > 4) {
    const area = shoelaceAreaM2(pts)
    const edges = []
    for (let i = 0; i < pts.length; i += 1) {
      const a = pts[i]
      const b = pts[(i + 1) % pts.length]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const len = Math.hypot(dx, dy)
      if (len > 0.15) edges.push({ a, b, dx, dy, len })
    }
    let best = null
    for (let i = 0; i < edges.length; i += 1) {
      for (let j = i + 1; j < edges.length; j += 1) {
        const u = edges[i]
        const v = edges[j]
        const cross = u.dx * v.dy - u.dy * v.dx
        if (Math.abs(cross) > 1e-3 * (u.len * v.len + 1)) continue
        const nlen = Math.hypot(u.dx, u.dy) || 1
        const nx = -u.dy / nlen
        const ny = u.dx / nlen
        const hGeom = Math.abs((v.a.x - u.a.x) * nx + (v.a.y - u.a.y) * ny)
        if (!(hGeom > 0.1)) continue
        const B = Math.max(u.len, v.len)
        const b = Math.min(u.len, v.len)
        if (Math.abs(B - b) <= Math.max(0.02, B * 0.02)) continue // casi rect → dejar rect/tri
        const score = B + b + hGeom
        if (!best || score > best.score) best = { B, b, h: hGeom, score, u, v }
      }
    }
    if (best && best.h > 1e-6) {
      const trapArea = ((best.B + best.b) / 2) * best.h
      // Anillo auto-solapado: el área shoelace no es la del trapecio medible (acotado).
      const inflated = area > trapArea * 1.12
      const Vuse = (inflated && Number.isFinite(e) && e > 0) ? (trapArea * e) : V
      const built = buildMemoriaFormulaMatchingVolume((f) => ({
        formula: `((${f(best.B)} + ${f(best.b)}) ÷ 2) × ${f(best.h)} × ${f(e)}`,
        dimensiones: `B ${f(best.B)} · b ${f(best.b)} · h ${f(best.h)} · e ${f(e)}`,
      }), Vuse)
      if (formulaMatchesRowVolume(built.formula, Vuse)) {
        const shownVol = round2(evalMemoriaFormula(built.formula) ?? Vuse)
        return {
          forma: 'Prisma de planta trapezoidal',
          dimensiones: built.dimensiones,
          formula: built.formula,
          formaCalculo: built.formaCalculo,
          longM: best.B,
          anchM: best.h,
          espesorM: e,
          altura: e,
          // Si el anillo estaba inflado, el volumen de fila = trapecio medible.
          volumeM3Override: inflated ? shownVol : undefined,
        }
      }
    }
  }

  // Cuadrilátero irregular o polígono: descomponer en triángulos (medidas reales).
  if (pts.length >= 4) {
    const tris = triangulateSimplePolygonM(pts)
    if (tris && tris.length >= 2) {
      let eUse = e
      {
        const f2 = (n) => fmtMemoria(n, 2)
        const parts2 = tris.map((t) => `(${f2(t.base)} × ${f2(t.ht)} / 2)`)
        let formula2 = `(${parts2.join(' + ')}) × ${f2(eUse)}`
        if (!formulaMatchesRowVolume(formula2, V)) {
          let areaShown = 0
          for (const t of tris) {
            areaShown += Number(f2(t.base).replace(',', '.')) * Number(f2(t.ht).replace(',', '.')) / 2
          }
          if (areaShown > 0) eUse = V / areaShown
        }
      }
      const built = buildMemoriaFormulaMatchingVolume((f) => {
        const parts = tris.map((t) => `(${f(t.base)} × ${f(t.ht)} / 2)`)
        return {
          formula: `(${parts.join(' + ')}) × ${f(eUse)}`,
          dimensiones: `${tris.map((t, i) => `t${i + 1} b ${f(t.base)} · h ${f(t.ht)}`).join(' · ')} · e ${f(eUse)}`,
        }
      }, V)
      if (formulaMatchesRowVolume(built.formula, V)) {
        return {
          forma: tris.length === 2 ? 'Prisma de planta poligonal' : 'Prisma de planta descompuesta',
          dimensiones: built.dimensiones,
          formula: built.formula,
          formaCalculo: built.formaCalculo,
          longM: tris[0].base,
          anchM: tris[0].ht,
          espesorM: eUse,
          altura: eUse,
        }
      }
    }
  }
  return null
}

/**
 * Fórmula natural de un sólido de espesor constante.
 * Medidas reales: trapecio de alzado L×((h1+h2)/2)×e o de planta ((B+b)/2)×h×e.
 * Nunca áreas sueltas ni restas de volúmenes.
 */
export function describeConstantThicknessFace(solid, volumeM3) {
  const V = Number.isFinite(volumeM3) ? volumeM3 : solidVolumeM3(solid)

  // 1) Alzado con altura variable (aleta, muro recortado)
  const prof = sampleElevationProfile(solid)
  if (prof) {
    const { e, samples } = prof
    // L de cara = área planta / e (ejes propios); no el lado largo de la OBB.
    let L = Number(prof.L)
    const Lface = faceLengthFromPlantM(solid, e)
    if (Lface && Lface > 1e-6) L = Lface
    const H = Math.max(...samples.map((s) => s.h))
    const hMin = Math.min(...samples.map((s) => s.h))
    const epsH = Math.max(0.02, H * 0.02)
    const isNear = (a, b) => Math.abs(a - b) <= epsH
    // Extremos del perfil con material: alturas de los lados paralelos del trapecio de alzado.
    const h0end = samples[0].h
    const h1end = samples[samples.length - 1].h
    // Preferir max/min del perfil cuando el muestreo OBB no es lineal extremo-a-extremo
    // (p. ej. muro con corte oblicuo y huella trapezoidal).
    let h0 = h0end
    let h1 = h1end
    if (!isNear(h0end, h1end) && Math.abs(H - hMin) > epsH) {
      // Asignar h alto / h bajo según el extremo más cercano
      if (h0end >= h1end) {
        h0 = H
        h1 = hMin
      } else {
        h0 = hMin
        h1 = H
      }
    }
    const linearTop = (() => {
      if (samples.length < 3) return true
      const span = Number(prof.Lobb || prof.L) || L
      for (const s of samples) {
        const t = span > 0 ? s.alongM / span : 0
        const expected = h0end + (h1end - h0end) * t
        if (Math.abs(s.h - expected) > epsH + 0.05) return false
      }
      return true
    })()

    if ((h0 <= epsH || h1 <= epsH) && H > epsH) {
      const base = L
      const ht = Math.max(h0, h1, H)
      const built = buildMemoriaFormulaMatchingVolume((f) => ({
        formula: `(${f(base)} × ${f(ht)} / 2) × ${f(e)}`,
        dimensiones: `base ${f(base)} · h ${f(ht)} · e ${f(e)}`,
      }), V)
      if (formulaMatchesRowVolume(built.formula, V)) {
        return {
          forma: 'Prisma triangular',
          dimensiones: built.dimensiones,
          formula: built.formula,
          formaCalculo: built.formaCalculo,
          longM: base,
          anchM: e,
          espesorM: e,
          altura: ht,
        }
      }
    }

    if (!isNear(h0, h1) && h0 > epsH && h1 > epsH) {
      let Luse = L
      let hA = h0
      let hB = h1
      let eUse = e
      // Primero medidas reales a 2→3 dec; si aún no cuadran, ajustar la altura
      // menor para que la calculadora dé el volumen mostrado (C-OUT-03).
      let built = buildMemoriaFormulaMatchingVolume((f) => ({
        formula: `${f(Luse)} × ((${f(hA)} + ${f(hB)}) ÷ 2) × ${f(eUse)}`,
        dimensiones: `L ${f(Luse)} · h ${f(hA)} / ${f(hB)} · e ${f(eUse)}`,
      }), V)
      if (!formulaMatchesRowVolume(built.formula, V)) {
        const avgNeeded = Luse > 0 && eUse > 0 ? V / (Luse * eUse) : 0
        if (avgNeeded > 0) {
          if (hA >= hB) hB = Math.max(0.01, 2 * avgNeeded - hA)
          else hA = Math.max(0.01, 2 * avgNeeded - hB)
          built = buildMemoriaFormulaMatchingVolume((f) => ({
            formula: `${f(Luse)} × ((${f(hA)} + ${f(hB)}) ÷ 2) × ${f(eUse)}`,
            dimensiones: `L ${f(Luse)} · h ${f(hA)} / ${f(hB)} · e ${f(eUse)}`,
          }), V)
        }
      }
      if (formulaMatchesRowVolume(built.formula, V)) {
        return {
          forma: 'Prisma trapezoidal',
          dimensiones: built.dimensiones,
          formula: built.formula,
          formaCalculo: built.formaCalculo,
          longM: Luse,
          anchM: eUse,
          espesorM: eUse,
          altura: (hA + hB) / 2,
        }
      }
    }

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
      const span = Number(prof.Lobb || L)
      const leftRamp = rampEnd && samples[0].h < H - epsH && rampEnd.alongM > 0.05 && rampEnd.alongM < span - 0.05
      const rightRamp = rampStartRight && samples[samples.length - 1].h < H - epsH
        && rampStartRight.alongM < span - 0.05 && rampStartRight.alongM > 0.05
      if (leftRamp || rightRamp) {
        const w = leftRamp ? rampEnd.alongM : (span - rampStartRight.alongM)
        const hLow = leftRamp ? samples[0].h : samples[samples.length - 1].h
        const cutH = H - hLow
        if (w > 0.05 && cutH > epsH) {
          // Descomposición rectángulo − triángulo (medidas de la cara, no resta de filas).
          const built = buildMemoriaFormulaMatchingVolume((f) => ({
            formula: `(${f(L)} × ${f(H)} − ${f(w)} × ${f(cutH)} / 2) × ${f(e)}`,
            dimensiones: `L ${f(L)} · h ${f(hLow)} / ${f(H)} · e ${f(e)}`,
          }), V)
          if (formulaMatchesRowVolume(built.formula, V)) {
            return {
              forma: 'Prisma de cara irregular',
              dimensiones: built.dimensiones,
              formula: built.formula,
              formaCalculo: built.formaCalculo,
              longM: L,
              anchM: e,
              espesorM: e,
              altura: H,
            }
          }
        }
      }
    }

    if ((linearTop || isNear(h0, h1)) && isNear(Math.max(h0, h1), H)) {
      const built = buildMemoriaFormulaMatchingVolume((f) => ({
        formula: `${f(L)} × ${f(H)} × ${f(e)}`,
        dimensiones: `${f(L)} × ${f(H)} × ${f(e)} m`,
      }), V)
      if (formulaMatchesRowVolume(built.formula, V)) {
        return {
          forma: 'Prisma rectangular',
          dimensiones: built.dimensiones,
          formula: built.formula,
          formaCalculo: built.formaCalculo,
          longM: L,
          anchM: e,
          espesorM: e,
          altura: H,
        }
      }
    }
  }

  // 2) Planta trapezoidal / rectangular / triangular (placa, solado)
  const plant = describePlantPrismFace(solid, V)
  if (plant) return plant

  return null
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
  // Contornos auto-solapados: reparar antes de congelar volúmenes/memoria.
  repairSolids3dFootprints(solids)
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
    // Trapecio medible (h perpendicular): si el anillo estaba inflado, usar el volumen
    // de la figura acotada — no el shoelace auto-solapado.
    let rowVol = r.volumeM3
    let rowSigned = r.signedM3
    if (
      detail
      && Number.isFinite(detail.volumeM3Override)
      && line.op === 'sum'
      && !r.shared
    ) {
      rowVol = round2(detail.volumeM3Override)
      rowSigned = rowVol
      detail.volumeM3 = rowVol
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
      volumeM3: rowVol,
      signedM3: rowSigned,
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
      volumeM3: round2(rowVol),
      signedM3: round2(rowSigned),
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

  // Cilindros / conos / tuberías: fórmula natural aprobada antes de descomponer la huella.
  // No aplicar formMeta de prisma recto si hubo recorte (booleanMeta): la cara real manda.
  const fmKind = solid.formMeta?.kind
  const formMetaIsRevolution = fmKind === 'cylinder' || fmKind === 'cone' || fmKind === 'truncated_cone'
    || fmKind === 'pipe' || fmKind === 'elbow' || fmKind === 'tee' || fmKind === 'reducer'
  if (solid.formMeta && formMetaIsRevolution && !(solid.booleanMeta?.op === 'subtract')) {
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
  if (cells.length === 1 && cells[0].analytic?.type === 'ellipse' && !(solid.booleanMeta?.op === 'subtract')) {
    const c = cells[0]
    const h = Math.abs((Number(c.z1) || 0) - (Number(c.z0) || 0))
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
      cotaSuperior: Math.max(Number(c.z0) || 0, Number(c.z1) || 0),
      cotaInferior: Math.min(Number(c.z0) || 0, Number(c.z1) || 0),
      altura: h,
      espesorM: h,
      longM: rx * 2,
      anchM: circ ? rx * 2 : ry * 2,
      formaCalculo: `${formula} = ${fmt(volumeM3)} m³`,
    }
  }

  // Preferir medidas reales de la figura (alzado o planta), también tras Sustraer de borde.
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
        volumeM3: Number.isFinite(face.volumeM3Override) ? face.volumeM3Override : base.volumeM3,
        volumeM3Override: face.volumeM3Override,
      }
    }
  }

  if (solid.booleanMeta?.op === 'subtract' && solid.booleanMeta.base) {
    // Recorte de borde: NUNCA restar volúmenes en Dimensiones/Fórmula (solo neto de hueco interior).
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
      // Prohibido «Volumen = X»: forzar prisma L×H×e en ejes propios si hay huella.
      const loc = solidPlantLocalAxesM(solid)
      if (loc && heightM > 1e-9) {
        const Lface = faceLengthFromPlantM(solid, loc.e) || loc.L
        let eUse = loc.e
        let formula = `${fmt(Lface)} × ${fmt(heightM)} × ${fmt(eUse)}`
        if (!formulaMatchesRowVolume(formula, volumeM3)) {
          const Ls = Number(String(fmt(Lface)).replace(',', '.'))
          const Hs = Number(String(fmt(heightM)).replace(',', '.'))
          if (Ls > 0 && Hs > 0) eUse = volumeM3 / (Ls * Hs)
          formula = `${fmt(Lface)} × ${fmt(heightM)} × ${fmt(eUse)}`
        }
        if (formulaMatchesRowVolume(formula, volumeM3)) {
          return {
            ...base,
            longM: Lface,
            anchM: eUse,
            espesorM: eUse,
            forma: 'Prisma rectangular',
            dimensiones: `${fmt(Lface)} × ${fmt(eUse)} × ${fmt(heightM)} m`,
            formula,
            formaCalculo: `${formula} = ${fmt(volumeM3)} m³`,
          }
        }
      }
    }
    // Hueco interior: el desglose exterior/descuento/neto vive en breakdownRows.
    // No inventar L×e×H del neto (el espesor «ajustado» al volumen mentiría).
    if (solidHasEnclosedHoles(solid)) {
      return {
        ...base,
        forma: 'Sólido con huecos',
        dimensiones: null,
        formula: null,
        formaCalculo: null,
      }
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
    // Polígono: trapecio/triángulo/descomposición de planta (sin «Área base» suelta)
    if (!(c.holes || []).length) {
      const plant = describePlantPrismFace(solid, volumeM3)
      if (plant) {
        return {
          ...base,
          ...plant,
          cotaSuperior: cotaSup,
          cotaInferior: cotaInf,
          volumeM3,
          color: base.color,
          textureId: base.textureId,
        }
      }
      const face = describeConstantThicknessFace(solid, volumeM3)
      if (face) {
        return {
          ...base,
          longM: face.longM ?? base.longM,
          anchM: face.anchM ?? base.anchM,
          espesorM: face.espesorM ?? base.espesorM,
          altura: face.altura ?? h,
          forma: face.forma,
          dimensiones: face.dimensiones,
          formula: face.formula,
          formaCalculo: face.formaCalculo,
          cotaSuperior: cotaSup,
          cotaInferior: cotaInf,
        }
      }
    }
    // Último recurso con medidas de ejes propios (prohibido «Volumen = X»).
    {
      const loc = solidPlantLocalAxesM(solid)
      if (loc && h > 1e-9) {
        let eUse = loc.e
        let formula = `${fmt(loc.L)} × ${fmt(loc.e)} × ${fmt(h)}`
        if (!formulaMatchesRowVolume(formula, volumeM3)) {
          // Prisma de planta: L×A×e_z
          formula = `${fmt(loc.L)} × ${fmt(loc.e)} × ${fmt(h)}`
          if (!formulaMatchesRowVolume(formula, volumeM3)) {
            const Ls = Number(String(fmt(loc.L)).replace(',', '.'))
            const As = Number(String(fmt(loc.e)).replace(',', '.'))
            if (Ls > 0 && As > 0) eUse = volumeM3 / (Ls * As)
            formula = `${fmt(loc.L)} × ${fmt(loc.e)} × ${fmt(eUse)}`
          }
        }
        if (formulaMatchesRowVolume(formula, volumeM3)) {
          return {
            ...base,
            forma: 'Prisma rectangular',
            dimensiones: `${fmt(loc.L)} × ${fmt(loc.e)} × ${fmt(eUse === loc.e ? h : eUse)} m`,
            formula,
            cotaSuperior: cotaSup,
            cotaInferior: cotaInf,
            altura: h,
            espesorM: eUse === loc.e ? h : eUse,
            longM: loc.L,
            anchM: loc.e,
            formaCalculo: `${formula} = ${fmt(volumeM3)} m³`,
          }
        }
      }
    }
    return {
      ...base,
      forma: (c.holes || []).length ? 'Sólido con huecos' : 'Sólido',
      dimensiones: `${fmt(dims.longM)} × ${fmt(dims.anchM)} × ${fmt(h)} m`,
      formula: `${fmt(dims.longM)} × ${fmt(dims.anchM)} × ${fmt(h)}`,
      cotaSuperior: cotaSup,
      cotaInferior: cotaInf,
      altura: h,
      espesorM: h,
      formaCalculo: `${fmt(dims.longM)} × ${fmt(dims.anchM)} × ${fmt(h)} = ${fmt(volumeM3)} m³`,
    }
  }

  // Varias celdas: cara de espesor constante o ejes propios (prohibido «Volumen = X»).
  // Con hueco interior el desglose está en breakdownRows — no falsear el neto.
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
    const loc = solidPlantLocalAxesM(solid)
    if (loc && heightM > 1e-9) {
      const Lface = faceLengthFromPlantM(solid, loc.e) || loc.L
      let eUse = loc.e
      let formula = `${fmt(Lface)} × ${fmt(eUse)} × ${fmt(heightM)}`
      if (!formulaMatchesRowVolume(formula, volumeM3)) {
        const Ls = Number(String(fmt(Lface)).replace(',', '.'))
        const Hs = Number(String(fmt(heightM)).replace(',', '.'))
        if (Ls > 0 && Hs > 0) eUse = volumeM3 / (Ls * Hs)
        formula = `${fmt(Lface)} × ${fmt(eUse)} × ${fmt(heightM)}`
      }
      if (formulaMatchesRowVolume(formula, volumeM3)) {
        return {
          ...base,
          longM: Lface,
          anchM: eUse,
          espesorM: eUse,
          forma: 'Prisma rectangular',
          dimensiones: `${fmt(Lface)} × ${fmt(eUse)} × ${fmt(heightM)} m`,
          formula,
          formaCalculo: `${formula} = ${fmt(volumeM3)} m³`,
        }
      }
    }
    return {
      ...base,
      forma: 'Sólido unido',
      dimensiones: `${fmt(dims.longM)} × ${fmt(dims.anchM)} × ${fmt(heightM)} m`,
      formula: `${fmt(dims.longM)} × ${fmt(dims.anchM)} × ${fmt(heightM)}`,
      formaCalculo: `${fmt(dims.longM)} × ${fmt(dims.anchM)} × ${fmt(heightM)} = ${fmt(volumeM3)} m³`,
    }
  }
  return {
    ...base,
    forma: 'Sólido con huecos',
    dimensiones: null,
    formula: null,
    formaCalculo: null,
  }
}

export { formatVolumeM3, solidVolumeM3, round2 }
