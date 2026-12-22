import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import BitacoraMaterialUbicacionModal from '../../../modules/seguimiento/BitacoraMaterialUbicacionModal'
import TopoExcelSheet from '../TopoExcelSheet'
import { topoSheetStyles } from '../topoSheetStyles'
import {
  esDesarrolladorTopo,
  puede,
  themeColorScheme,
  useTopoTheme,
  useTopoViewport,
  useTopografiaApi,
} from '../topografiaShared'
import TopoConfirmModal from '../TopoConfirmModal'
import PoligonalValidacionPanel from '../PoligonalValidacionPanel'
import PlanillaTuberiaPerfil from './PlanillaTuberiaPerfil'
import PlanillaTuberiaSeccionSvg from './PlanillaTuberiaSeccionSvg'
import PlanillaTuberiaCrearReporteModal from './PlanillaTuberiaCrearReporteModal'
import PlanillaTuberiaAsociarReporteModal from './PlanillaTuberiaAsociarReporteModal'
import PlanillaTuberiaEvidenciaBtn from './PlanillaTuberiaEvidenciaBtn'
import PlanillaTuberiaItemCobro from './PlanillaTuberiaItemCobro'
import PlanillaTuberiaTramoMapaModal from './PlanillaTuberiaTramoMapaModal'
import { OverlayStackProvider } from '../../overlayStack'
import TopoTrazabilidadButton, { ENTIDAD_PLANILLA_TUBERIA } from '../TopoTrazabilidadButton'
import { API_BASE } from '../../../apiBase'
import {
  calcularPlanillaLocal,
  cantidadDesdeDims,
  LINEAS_DESCUENTO_VOLUMEN,
  labelLineaDescuentoVolumen,
  esCodigoOtros,
  esCodigoDescOtros,
} from './planillaTuberiaCalc'
import { aplicarDimsEnlace, lineasSinItem, padreDeDescuento } from './planillaTuberiaItemSicoe'
import {
  agruparNetosResumen,
  descontarDeDefaultGrupo,
} from './planillaTuberiaResumenGrupos'
import {
  usuarioPuedeCrearRegistrosSicoe,
  usuarioPuedeEditarRegistrosSicoe,
} from '../../../utils/permisosContrato'
import {
  RELACIONES_ATRAQUE,
  TIPOS_PLANILLA,
  confirmarGuardadoCartera,
  FILAS_INICIALES_CARTERA,
  CARTERA_ROW_HEIGHT,
  CARTERA_INPUT_HEIGHT,
  RESUMEN_ROW_HEIGHT,
  aplicarPasteColumna,
  esPasteMasivo,
  filaCampoVacia,
  filasDesdeApi,
  fmtNDash,
  fmtResumenCantidades,
  handleEnterAsTab,
  migrarFilasAlCambiarTipo,
  coordsGeoDesdePlanilla,
  parseClipboardColumn,
  payloadCoordsGeo,
  payloadFilas,
  tieneDatosExportables,
  validarNombrePlanilla,
  agruparAlertasValidacion,
  validarFilasCarteraLocal,
  abscisasExtremosPlanilla,
  lineasPlanillaParaReporteSicoe,
  linksSicoeDesdeMeta,
  nombreArchivoPlanillaTuberia,
  puedeAsociarReporteSicoe,
  puedeCrearReporteSicoe,
  puedeVerBotonCrearReporteSicoe,
  etiquetaReportesAsociadosLista,
  etiquetaActasRpoLista,
  etiquetaAbscisadoLista,
  planillaListaSinReporteVigente,
  pausaDescargaMasa,
  etiquetaValidacionLista,
  normalizarEvidenciasFotograficas,
  validarEvidenciasFotograficas,
  lineasConCantidadCalculada,
  normalizarCantidadesManuales,
  siguienteCodigoOtros,
  normalizarDescuentosManuales,
  siguienteCodigoDescOtros,
  desgloseAtraqueAlcantarilla,
  pasosDesgloseAtraque,
  notifyPlanillaTuberiaAlerta,
  notifyAlertaSyncCantidades,
} from './planillaTuberiaUtils'
import { gkBogotaToWgs84 } from '../../../utils/epsg3116'
import { planillaParamsPatchFromSeed } from '../../esquema/esquemaTopoCoordsSync'
import { puedeVerMapaTramo } from './planillaTuberiaTramoMapa'
import { notifyPlanillaTopoGrillaChanged } from '../../../modules/sicoe-obra/sicoeGrillaReportesIndicadores'
import { planillaBannerStyle, planillaSurfaceFromUi } from './planillaTuberiaTheme'


const CARTERA_MIN_WIDTH = 720

/** Botón de acción compacto (tooltip institucional vía `title` → CcTitleTooltips). */
function AccionIcono({ title, onClick, disabled, danger, primary, children }) {
  const ui = useTopoTheme()
  const t = ui?.t || {}
  const border = t.border || '#cbd5e1'
  const bgCard = t.bgCard || '#fff'
  const text = ui?.text || t.text || '#0f172a'
  const accent = ui?.accent || t.primary || '#2563eb'
  return (
    <button
      type="button"
      className="cc-topo-touch-btn"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      style={{
        width: 44,
        height: 44,
        minWidth: 44,
        minHeight: 44,
        padding: 0,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 10,
        border: `1px solid ${danger ? 'var(--cc-color-danger)' : (primary ? 'transparent' : border)}`,
        background: danger ? bgCard : (primary ? accent : bgCard),
        color: danger ? 'var(--cc-color-danger)' : (primary ? '#fff' : text),
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.45 : 1,
        boxShadow: t.shadow || '0 1px 2px rgba(15,23,42,0.06)',
      }}
    >
      {children}
    </button>
  )
}

const ico = {
  width: 22,
  height: 22,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
}


export default function PlanillaTuberiaForm({
  contratoId,
  token,
  permisos,
  usuario,
  onAbrirReporteSicoe,
  /** Vista embebida en SICOE (pestaña planilla de origen): solo lectura, sin listado. */
  modoSoloLectura = false,
  /** Detalle API ya cargado (GET planillas-tuberia/:id o por-reporte-sicoe). */
  detalleInicial = null,
}) {
  const ui = useTopoTheme()
  const sheet = useMemo(() => topoSheetStyles(ui.t), [ui.t])
  const { isCompact } = useTopoViewport()
  const { api, downloadPdf, downloadExcel } = useTopografiaApi(contratoId, token)
  const esDev = esDesarrolladorTopo(usuario)
  const puedeAsignarItem = (
    usuarioPuedeCrearRegistrosSicoe(usuario, contratoId)
    || usuarioPuedeEditarRegistrosSicoe(usuario, contratoId)
  )
  const editablePerm = puede(permisos, 'editar') && !modoSoloLectura

  const [detalle, setDetalle] = useState(null)
  const [catalogAreasDescuento, setCatalogAreasDescuento] = useState([])
  const [filas, setFilas] = useState(() => Array.from({ length: FILAS_INICIALES_CARTERA }, (_, i) => filaCampoVacia(i + 1)))
  const [params, setParams] = useState({
    tipo: 'ALCANTARILLA',
    nombre: '',
    pk_id: '',
    costado: '',
    diametro_m: '',
    espesor_m: '0',
    ancho_excavacion_m: '',
    relacion_atraque: '1:3',
    cama_triturado_m: '',
    traslapo_m: '',
    material: '',
    norte_abs_inicial: '',
    este_abs_inicial: '',
    norte_abs_final: '',
    este_abs_final: '',
  })
  const [version, setVersion] = useState(1)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [infos, setInfos] = useState([])
  const [busy, setBusy] = useState(false)
  const [lista, setLista] = useState([])
  /** IDs de planillas marcadas en el listado (descarga en masa). */
  const [idsSeleccionados, setIdsSeleccionados] = useState(() => new Set())
  /** Filtro de la grilla: '' = todos, ALCANTARILLA | FILTRO. */
  const [filtroTipoLista, setFiltroTipoLista] = useState('')
  const [editorOpen, setEditorOpen] = useState(() => Boolean(modoSoloLectura && detalleInicial))
  const [confirmEliminar, setConfirmEliminar] = useState(null) // null | 'vacia' | 'con_datos'
  const [pkMapOpen, setPkMapOpen] = useState(false)
  const [tramoMapOpen, setTramoMapOpen] = useState(false)
  const [crearReporteOpen, setCrearReporteOpen] = useState(false)
  const [asociarReporteOpen, setAsociarReporteOpen] = useState(false)
  /** Overrides Long/Ancho/Espesor (+nombre OTROS) del Resumen de Cantidades. */
  const [cantManuales, setCantManuales] = useState([])
  /** Overrides multi-Otros de Descuentos Específicos (DESC_OTROS_n). */
  const [descManuales, setDescManuales] = useState([])
  /** Fotos por línea de cantidad/descuento (meta_cabecera.evidencias_fotograficas). */
  const [evidencias, setEvidencias] = useState(() => normalizarEvidenciasFotograficas(null))
  const [itemsPorLinea, setItemsPorLinea] = useState({})
  const [dimsSync, setDimsSync] = useState({})
  /** Grupos del Resumen abiertos (id → bool). Sellada: todos abiertos. */
  const [gruposResumenAbiertos, setGruposResumenAbiertos] = useState({})
  /** Contenedor del editor: Enter avanza como Tab en cabecera/cartera/cantidades/descuentos. */
  const editorRef = useRef(null)

  const planilla = detalle?.planilla
  const calculo = detalle?.calculo
  // Sellada = cerrado | validado | N2 Aprobado. Tras reapertura (borrador + reabierto_at)
  // vuelve editable aunque las firmas N1/N2 sigan en Aprobado (Dev conserva firmas).
  const estadoPlanilla = String(planilla?.estado || '').toLowerCase()
  const reabiertaEditable = estadoPlanilla === 'borrador' && Boolean(planilla?.reabierto_at)
  const sellada = !reabiertaEditable && (
    ['cerrado', 'validado'].includes(estadoPlanilla)
    || String(planilla?.nivel2_estado || '') === 'Aprobado'
  )
  const editable = editablePerm && !sellada && !modoSoloLectura
  /** Precios/ítems: permiso SICOE, también con la planilla aprobada. */
  const puedeEditarPrecios = puedeAsignarItem && !modoSoloLectura
  const tituloTopoBloqueada = sellada ? 'La planilla está aprobada' : undefined
  const comentarioInterventoria = String(planilla?.comentario_interventoria || '').trim()
  const adjuntosValidacion = (() => {
    const raw = planilla?.comentario_validacion_adjuntos
    if (!raw || typeof raw !== 'object') return []
    const list = Array.isArray(raw.adjuntos) ? raw.adjuntos : []
    return list.filter((a) => a && typeof a === 'object' && String(a.url || '').trim())
  })()
  const conDatos = useMemo(() => tieneDatosExportables(filas, detalle), [filas, detalle])
  const puedeExportar = puede(permisos, 'exportar') || esDev
  const puedeEliminar = puede(permisos, 'eliminar')
  const exportPlantillaVacia = esDev && !conDatos

  const cargarLista = useCallback(async () => {
    if (modoSoloLectura) return
    const data = await api('/planillas-tuberia')
    const rows = Array.isArray(data) ? data : []
    setLista(rows)
    setIdsSeleccionados((prev) => {
      if (!prev.size) return prev
      const vivos = new Set(rows.map((r) => String(r.id)))
      const next = new Set()
      for (const id of prev) {
        if (vivos.has(String(id))) next.add(String(id))
      }
      return next.size === prev.size ? prev : next
    })
  }, [api, modoSoloLectura])

  useEffect(() => {
    if (modoSoloLectura) return undefined
    cargarLista().catch((e) => setErr(e.message))
    return undefined
  }, [cargarLista, modoSoloLectura])

  useEffect(() => {
    let cancelled = false
    if (!contratoId || !token) {
      setCatalogAreasDescuento([])
      return undefined
    }
    ;(async () => {
      try {
        const res = await fetch(
          `${API_BASE}/sicoe-obra/${contratoId}/areas-descuento-tuberia`,
          { headers: { Authorization: `Bearer ${token}` } },
        )
        if (!res.ok) return
        const data = await res.json().catch(() => ({}))
        if (!cancelled) setCatalogAreasDescuento(Array.isArray(data?.items) ? data.items : [])
      } catch {
        if (!cancelled) setCatalogAreasDescuento([])
      }
    })()
    return () => { cancelled = true }
  }, [contratoId, token])

  const aplicarDetalle = useCallback((det) => {
    setDetalle(det)
    const p = det?.planilla || {}
    setVersion(p.version || 1)
    setParams({
      tipo: p.tipo || 'ALCANTARILLA',
      nombre: p.nombre || '',
      pk_id: p.pk_id || '',
      costado: p.costado || '',
      diametro_m: p.diametro_m ?? '',
      espesor_m: p.espesor_m ?? '0',
      ancho_excavacion_m: p.ancho_excavacion_m ?? '',
      relacion_atraque: p.relacion_atraque || '1:3',
      cama_triturado_m: (() => {
        const meta0 = (p.meta_cabecera && typeof p.meta_cabecera === 'object') ? p.meta_cabecera : {}
        return meta0.cama_triturado_m ?? ''
      })(),
      traslapo_m: (() => {
        const meta0 = (p.meta_cabecera && typeof p.meta_cabecera === 'object') ? p.meta_cabecera : {}
        return meta0.traslapo_m ?? ''
      })(),
      material: p.material || '',
      ...coordsGeoDesdePlanilla(p),
    })
    setFilas(filasDesdeApi(det?.filas_campo, p.tipo || 'ALCANTARILLA'))
    setInfos(det?.validacion?.infos || [])
    const meta = (p.meta_cabecera && typeof p.meta_cabecera === 'object') ? p.meta_cabecera : {}
    setCantManuales(normalizarCantidadesManuales(meta.cantidades_manuales))
    const descSrc = (Array.isArray(meta.descuentos_manuales) && meta.descuentos_manuales.length)
      ? meta.descuentos_manuales
      : (det?.descuentos_manuales || [])
    setDescManuales(normalizarDescuentosManuales(
      (descSrc || []).filter((d) => esCodigoDescOtros(d?.codigo)),
    ))
    setEvidencias(normalizarEvidenciasFotograficas(meta.evidencias_fotograficas))
    setItemsPorLinea(
      meta.sicoe_items_por_linea && typeof meta.sicoe_items_por_linea === 'object'
        ? meta.sicoe_items_por_linea
        : {},
    )
    setDimsSync(
      meta.sicoe_dims_por_linea && typeof meta.sicoe_dims_por_linea === 'object'
        ? meta.sicoe_dims_por_linea
        : {},
    )
  }, [])

  // Embebido SICOE: aplicar detalle de la planilla de origen (misma UI, solo lectura).
  useEffect(() => {
    if (!modoSoloLectura || !detalleInicial) return
    aplicarDetalle(detalleInicial)
    setEditorOpen(true)
  }, [modoSoloLectura, detalleInicial, aplicarDetalle])

  const abrir = async (id) => {
    setErr(''); setMsg(''); setBusy(true)
    try {
      aplicarDetalle(await api(`/planillas-tuberia/${id}`))
      setEditorOpen(true)
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  const volverAlListado = (mensaje = '') => {
    setEditorOpen(false)
    setDetalle(null)
    setMsg(mensaje || '')
    setErr('')
    setInfos([])
    setCantManuales(normalizarCantidadesManuales(null))
    setEvidencias(normalizarEvidenciasFotograficas(null))
    setFilas(Array.from({ length: FILAS_INICIALES_CARTERA }, (_, i) => filaCampoVacia(i + 1)))
    setParams((p) => ({
      ...p,
      nombre: '',
      pk_id: '',
      costado: '',
      diametro_m: '',
      espesor_m: '0',
      ancho_excavacion_m: '',
      relacion_atraque: '1:3',
      cama_triturado_m: '',
      traslapo_m: '',
      material: '',
      norte_abs_inicial: '',
      este_abs_inicial: '',
      norte_abs_final: '',
      este_abs_final: '',
    }))
    setVersion(1)
    cargarLista().catch(() => {})
  }

  const fmtFechaLista = (iso) => {
    if (!iso) return '—'
    try {
      const d = new Date(iso)
      if (Number.isNaN(d.getTime())) return '—'
      return d.toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })
    } catch {
      return '—'
    }
  }


  const crear = async () => {
    const vNom = validarNombrePlanilla(params.nombre, lista)
    if (!vNom.ok) {
      setErr(vNom.error)
      return
    }
    setBusy(true); setErr(''); setMsg('')
    try {
      const det = await api('/planillas-tuberia', {
        method: 'POST',
        body: JSON.stringify({ tipo: params.tipo, nombre: vNom.nombre }),
      })
      aplicarDetalle(det)
      await cargarLista()
      setEditorOpen(true)
      setMsg('Planilla creada.')
      notifyPlanillaTuberiaAlerta(contratoId)
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }


  const metaCabeceraActual = () => {
    const prev = (planilla?.meta_cabecera && typeof planilla.meta_cabecera === 'object')
      ? planilla.meta_cabecera
      : {}
    const meta = {
      ...prev,
      cantidades_manuales: cantManuales,
      descuentos_manuales: descManuales,
      sicoe_items_por_linea: itemsPorLinea,
    }
    const tipoU = String(params.tipo || '').toUpperCase()
    if (tipoU === 'ALCANTARILLA') {
      const cama = params.cama_triturado_m === '' || params.cama_triturado_m == null
        ? 0
        : Number(params.cama_triturado_m)
      meta.cama_triturado_m = Number.isFinite(cama) ? cama : 0
    }
    if (tipoU === 'FILTRO') {
      if (params.traslapo_m !== '' && params.traslapo_m != null) {
        const tr = Number(params.traslapo_m)
        meta.traslapo_m = Number.isFinite(tr) ? tr : params.traslapo_m
      } else {
        meta.traslapo_m = null
      }
    }
    return meta
  }

  /** FILTRO: Traslapo obligatorio (≥ 0). */
  const validarTraslapoFiltro = () => {
    if (String(params.tipo || '').toUpperCase() !== 'FILTRO') return { ok: true }
    if (params.traslapo_m === '' || params.traslapo_m == null) {
      return { ok: false, error: 'Traslapo es obligatorio en planillas tipo FILTRO (cabecera / tramo).' }
    }
    const tr = Number(params.traslapo_m)
    if (!Number.isFinite(tr) || tr < 0) {
      return { ok: false, error: 'Traslapo debe ser un número ≥ 0.' }
    }
    return { ok: true }
  }

  const overrideCantidad = (codigo) => (
    (cantManuales || []).find((c) => String(c.codigo || '').toUpperCase() === String(codigo || '').toUpperCase()) || null
  )

  const setOverrideCantidad = (codigo, patch) => {
    const cod = String(codigo || '').toUpperCase()
    setCantManuales((prev) => {
      const list = normalizarCantidadesManuales(prev)
      const idx = list.findIndex((c) => String(c.codigo || '').toUpperCase() === cod)
      const base = idx >= 0 ? { ...list[idx] } : { codigo: cod }
      const next = { ...base, ...patch, codigo: cod }
      ;['long', 'ancho', 'espesor'].forEach((k) => {
        if (next[k] === '' || next[k] == null) delete next[k]
      })
      if (Object.prototype.hasOwnProperty.call(patch, 'descontar_de')) {
        if (!patch.descontar_de) delete next.descontar_de
        else next.descontar_de = patch.descontar_de
      }
      if (idx >= 0) list[idx] = next
      else list.push(next)
      return list
    })
  }

  const overrideDescuento = (codigo) => (
    (descManuales || []).find((c) => String(c.codigo || '').toUpperCase() === String(codigo || '').toUpperCase()) || null
  )

  const setOverrideDescuento = (codigo, patch) => {
    const cod = String(codigo || '').toUpperCase()
    setDescManuales((prev) => {
      const list = normalizarDescuentosManuales(prev)
      const idx = list.findIndex((c) => String(c.codigo || '').toUpperCase() === cod)
      const base = idx >= 0 ? { ...list[idx] } : { codigo: cod }
      const next = { ...base, ...patch, codigo: cod }
      ;['long', 'ancho', 'espesor'].forEach((k) => {
        if (next[k] === '' || next[k] == null) delete next[k]
      })
      if (idx >= 0) list[idx] = next
      else list.push(next)
      return list
    })
  }

  const agregarLineaOtros = () => agregarLineaGrupoResumen('otros')

  const agregarLineaGrupoResumen = (grupoId) => {
    setCantManuales((prev) => {
      const list = normalizarCantidadesManuales(prev)
      const entry = { codigo: siguienteCodigoOtros(list), grupo: grupoId }
      const dd = descontarDeDefaultGrupo(grupoId)
      if (dd) entry.descontar_de = dd
      return [...list, entry]
    })
    setGruposResumenAbiertos((prev) => ({ ...prev, [grupoId]: true }))
  }

  const eliminarLineaOtros = (codigo) => {
    setCantManuales((prev) => {
      const list = normalizarCantidadesManuales(prev).filter(
        (c) => String(c.codigo || '').toUpperCase() !== String(codigo || '').toUpperCase(),
      )
      if (!list.some((c) => esCodigoOtros(c.codigo))) list.push({ codigo: 'OTROS_1', grupo: 'otros' })
      return list
    })
  }

  const agregarLineaDescOtros = () => {
    setDescManuales((prev) => {
      const list = normalizarDescuentosManuales(prev)
      return [...list, { codigo: siguienteCodigoDescOtros(list) }]
    })
  }

  const eliminarLineaDescOtros = (codigo) => {
    setDescManuales((prev) => {
      const list = normalizarDescuentosManuales(prev).filter(
        (c) => String(c.codigo || '').toUpperCase() !== String(codigo || '').toUpperCase(),
      )
      if (!list.some((c) => esCodigoDescOtros(c.codigo))) list.push({ codigo: 'DESC_OTROS_1' })
      return list
    })
  }

  const payloadDescuentosManuales = () => (
    normalizarDescuentosManuales(descManuales).map((d) => {
      const long = d.long
      const ancho = d.ancho
      const espesor = d.espesor
      const cant = cantidadDesdeDims(long, ancho, espesor)
      return {
        codigo: d.codigo,
        cantidad: cant || Number(d.cantidad) || 0,
        nombre: d.nombre ?? null,
        long: long === '' || long == null ? null : Number(long),
        ancho: ancho === '' || ancho == null ? null : Number(ancho),
        espesor: espesor === '' || espesor == null ? null : Number(espesor),
      }
    })
  )

  const cellValCant = (n, key) => {
    const ov = overrideCantidad(n.codigo)
    if (ov && Object.prototype.hasOwnProperty.call(ov, key) && ov[key] != null && ov[key] !== '') {
      return ov[key]
    }
    return n[key] ?? ''
  }

  /** Cantidad = PRODUCT(dims a 2 dec) − Desc.; valor visto = valor usado. */
  const displayNetoCant = (n) => {
    const long = cellValCant(n, 'long')
    const ancho = cellValCant(n, 'ancho')
    const espesor = cellValCant(n, 'espesor')
    const hasDim = [long, ancho, espesor].some((v) => v !== '' && v != null && Number.isFinite(Number(v)))
    if (hasDim) {
      const bruto = cantidadDesdeDims(long, ancho, espesor)
      const descRaw = n?.descuentos
      const desc = (descRaw !== '' && descRaw != null && Number.isFinite(Number(descRaw)))
        ? Math.round(Number(descRaw) * 100) / 100
        : 0
      return Math.round((Number(bruto) - desc) * 100) / 100
    }
    if (n?.neto != null && n.neto !== '') {
      return Math.round(Number(n.neto) * 100) / 100
    }
    return n?.neto
  }

  const displayNombreCant = (n) => {
    if (!n?.editable_nombre) return n?.nombre
    const ov = overrideCantidad(n.codigo)
    const grupo = String(ov?.grupo || n?.grupo || '').trim().toLowerCase()
    if (ov && ov.nombre != null && String(ov.nombre).trim() !== '') {
      const nom = String(ov.nombre).trim()
      if (grupo && grupo !== 'otros') return nom
      return nom.toLowerCase().startsWith('otros') ? nom : `Otros: ${nom}`
    }
    if (grupo && grupo !== 'otros') return '____'
    return n?.nombre || 'Otros: ____'
  }

  const nOtrosLineas = useMemo(
    () => (cantManuales || []).filter((c) => esCodigoOtros(c.codigo)).length,
    [cantManuales],
  )

  const overridesByCodigo = useMemo(() => {
    const map = {}
    for (const c of cantManuales || []) {
      const cod = String(c?.codigo || '').trim().toUpperCase()
      if (cod) map[cod] = c
    }
    return map
  }, [cantManuales])

  const grupoResumenAbierto = (grupoId) => {
    if (!editable) return true
    if (Object.prototype.hasOwnProperty.call(gruposResumenAbiertos, grupoId)) {
      return Boolean(gruposResumenAbiertos[grupoId])
    }
    return true
  }

  const toggleGrupoResumen = (grupoId) => {
    setGruposResumenAbiertos((prev) => ({
      ...prev,
      [grupoId]: !grupoResumenAbierto(grupoId),
    }))
  }

  const nDescOtrosLineas = useMemo(
    () => (descManuales || []).filter((c) => esCodigoDescOtros(c.codigo)).length,
    [descManuales],
  )

  const cellValDesc = (d, key) => {
    const ov = overrideDescuento(d.codigo)
    if (ov && Object.prototype.hasOwnProperty.call(ov, key) && ov[key] != null && ov[key] !== '') {
      return ov[key]
    }
    return d[key] ?? ''
  }

  /** Descuentos Específicos: siempre PRODUCT de dims redondeadas a 2 dec. */
  const displayCantDesc = (d) => {
    const long = cellValDesc(d, 'long')
    const ancho = cellValDesc(d, 'ancho')
    const espesor = cellValDesc(d, 'espesor')
    const hasDim = [long, ancho, espesor].some((v) => v !== '' && v != null && Number.isFinite(Number(v)))
    if (hasDim) return cantidadDesdeDims(long, ancho, espesor)
    if (d?.cantidad != null && d.cantidad !== '') {
      return Math.round(Number(d.cantidad) * 100) / 100
    }
    return d?.cantidad ?? 0
  }

  const displayNombreDesc = (d) => {
    if (!d?.editable_nombre) return d?.nombre
    const ov = overrideDescuento(d.codigo)
    if (ov && ov.nombre != null && String(ov.nombre).trim() !== '') {
      const nom = String(ov.nombre).trim()
      return nom.toLowerCase().startsWith('otros') ? nom : `Otros: ${nom}`
    }
    return d?.nombre || 'Otros: ____'
  }

  /** Payload unificado cabecera + meta (traslapo, geo, manuales). */
  const payloadCabeceraUnificado = (nombreFinal) => {
    const coords = payloadCoordsGeo(params)
    const meta = {
      ...metaCabeceraActual(),
      ...(coords.meta_cabecera || {}),
    }
    return {
      tipo: params.tipo,
      nombre: nombreFinal,
      pk_id: params.pk_id || null,
      costado: params.costado || null,
      diametro_m: params.diametro_m === '' ? null : Number(params.diametro_m),
      espesor_m: params.espesor_m === '' ? 0 : Number(params.espesor_m),
      ancho_excavacion_m: params.ancho_excavacion_m === '' ? null : Number(params.ancho_excavacion_m),
      relacion_atraque: params.relacion_atraque,
      material: params.material || null,
      norte_ref: coords.norte_ref,
      este_ref: coords.este_ref,
      meta_cabecera: meta,
    }
  }

  /** Un solo Guardar: cabecera/tramo + cartera en una operación atómica. */
  const guardar = async () => {
    if (!planilla?.id) return
    if (sellada) {
      if (!puedeEditarPrecios) {
        setErr('Se requiere permiso de crear o editar el reporte de cantidades')
        return
      }
      setBusy(true); setErr(''); setMsg('')
      try {
        const res = await api(`/planillas-tuberia/${planilla.id}/items-cobro`, {
          method: 'PUT',
          body: JSON.stringify({ version, sicoe_items_por_linea: itemsPorLinea }),
        })
        aplicarDetalle(res)
        setMsg('Ítems de cobro guardados.')
        await cargarLista()
      } catch (e) {
        setErr(typeof e.message === 'string' ? e.message : JSON.stringify(e.message))
      } finally {
        setBusy(false)
      }
      return
    }
    const vNom = validarNombrePlanilla(params.nombre, lista, planilla.id)
    if (!vNom.ok) {
      setErr(vNom.error)
      return
    }
    const vTr = validarTraslapoFiltro()
    if (!vTr.ok) {
      setErr(vTr.error)
      return
    }
    setBusy(true); setErr(''); setMsg('')
    try {
      const cabecera = payloadCabeceraUnificado(vNom.nombre)
      const filasPayload = payloadFilas(filas, params.tipo)
      if (!filasPayload.length) {
        // Solo cabecera/tramo (sin filas de campo).
        const resCab = await api(`/planillas-tuberia/${planilla.id}/params`, {
          method: 'PUT',
          body: JSON.stringify({ version, ...cabecera }),
        })
        aplicarDetalle(resCab)
        if (Number(resCab?.sicoe_sync?.updated || 0) > 0 || resCab?.sicoe_sync?.alerta) {
          notifyAlertaSyncCantidades(contratoId)
        }
        setMsg('Planilla guardada (cabecera / tramo).')
        await cargarLista()
        return
      }
      const evCheck = validarEvidenciasFotograficas(calculoVista, evidencias, {
        displayNeto: displayNetoCant,
      })
      if (!evCheck.ok) {
        setErr(evCheck.mensaje)
        return
      }
      const res = await api(`/planillas-tuberia/${planilla.id}/cartera`, {
        method: 'PUT',
        body: JSON.stringify({
          version,
          ...cabecera,
          filas: filasPayload,
          descuentos_manuales: payloadDescuentosManuales(),
          cantidades_manuales: cantManuales,
        }),
      })
      const conf = confirmarGuardadoCartera(res, filasPayload.length, filasPayload)
      if (!conf.ok) {
        setErr(conf.error)
        return
      }
      aplicarDetalle(res)
      const syncN = Number(res?.sicoe_sync?.updated || 0)
      if (syncN > 0 || res?.sicoe_sync?.alerta) notifyAlertaSyncCantidades(contratoId)
      const syncTxt = syncN > 0
        ? ` Cantidades sincronizadas al reporte SICOE (${syncN} registro(s)).`
        : ''
      setMsg(`Planilla guardada y verificada (${conf.count} filas, v${conf.version}).${syncTxt}`)
      await cargarLista()
    } catch (e) {
      setErr(typeof e.message === 'string' ? e.message : JSON.stringify(e.message))
    } finally {
      setBusy(false)
    }
  }

  const adjuntarEvidencia = async ({
    scope, codigo, nombre, data_base64, url, mime_type, origen,
  }) => {
    if (!planilla?.id) return
    setErr(''); setMsg('')
    const payload = {
      version,
      scope,
      codigo,
      nombre,
      mime_type: mime_type || 'image/jpeg',
      origen: origen || (url ? 'galeria' : 'archivo'),
    }
    if (url) payload.url = url
    if (data_base64) payload.data_base64 = data_base64
    try {
      const res = await api(`/planillas-tuberia/${planilla.id}/evidencia`, {
        method: 'POST',
        body: JSON.stringify(payload),
      })
      if (res?.version != null) setVersion(res.version)
      if (res?.evidencias_fotograficas) {
        setEvidencias(normalizarEvidenciasFotograficas(res.evidencias_fotograficas))
      }
      setDetalle((prev) => {
        if (!prev?.planilla) return prev
        const meta = {
          ...(prev.planilla.meta_cabecera || {}),
          ...(res?.meta_cabecera || {}),
          evidencias_fotograficas: res?.evidencias_fotograficas
            || prev.planilla.meta_cabecera?.evidencias_fotograficas,
        }
        return {
          ...prev,
          planilla: {
            ...prev.planilla,
            version: res?.version ?? prev.planilla.version,
            meta_cabecera: meta,
          },
        }
      })
      setMsg(`Foto adjuntada a ${codigo}.`)
    } catch (e) {
      setErr(e.message || 'No se pudo adjuntar la foto')
      throw e
    }
  }

  const eliminarEvidencia = async ({ scope, codigo, foto_id }) => {
    if (!planilla?.id) return
    setErr(''); setMsg('')
    try {
      const res = await api(`/planillas-tuberia/${planilla.id}/evidencia/eliminar`, {
        method: 'POST',
        body: JSON.stringify({ version, scope, codigo, foto_id }),
      })
      if (res?.version != null) setVersion(res.version)
      if (res?.evidencias_fotograficas) {
        setEvidencias(normalizarEvidenciasFotograficas(res.evidencias_fotograficas))
      }
      setDetalle((prev) => {
        if (!prev?.planilla) return prev
        const meta = {
          ...(prev.planilla.meta_cabecera || {}),
          ...(res?.meta_cabecera || {}),
          evidencias_fotograficas: res?.evidencias_fotograficas
            || prev.planilla.meta_cabecera?.evidencias_fotograficas,
        }
        return {
          ...prev,
          planilla: {
            ...prev.planilla,
            version: res?.version ?? prev.planilla.version,
            meta_cabecera: meta,
          },
        }
      })
      setMsg(`Foto eliminada de ${codigo}.`)
    } catch (e) {
      setErr(e.message || 'No se pudo eliminar la foto')
      throw e
    }
  }

  const reabrir = async () => {
    if (!planilla?.id) return
    setBusy(true); setErr(''); setMsg('')
    try {
      aplicarDetalle(await api(`/planillas-tuberia/${planilla.id}/reabrir`, { method: 'POST' }))
      setMsg('Planilla reabierta (Desarrollador).')
      await cargarLista()
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  const revocar = async () => {
    if (!planilla?.id) return
    setBusy(true); setErr(''); setMsg('')
    try {
      aplicarDetalle(await api(`/planillas-tuberia/${planilla.id}/revocar-validacion`, { method: 'POST' }))
      setMsg('Validación revocada (Desarrollador).')
      await cargarLista()
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  
  const solicitarEliminar = () => {
    if (!planilla?.id) return
    setConfirmEliminar(conDatos ? 'con_datos' : 'vacia')
  }

  const eliminarPlanilla = async () => {
    if (!planilla?.id) return
    setBusy(true); setErr(''); setMsg('')
    const teniaDatos = conDatos
    const metaLinks = linksSicoeDesdeMeta(planilla?.meta_cabecera)
    const listaLinks = Array.isArray(detalle?.planilla?.reportes_sicoe)
      ? detalle.planilla.reportes_sicoe
      : (Array.isArray(detalle?.reportes_sicoe) ? detalle.reportes_sicoe : [])
    const linksPrev = [...metaLinks, ...listaLinks]
      .map((l) => l?.reporte_id)
      .filter((id) => id != null)
    try {
      await api(`/planillas-tuberia/${planilla.id}`, { method: 'DELETE' })
      if (linksPrev.length) {
        notifyPlanillaTopoGrillaChanged({
          contratoId,
          reporteIds: linksPrev,
          tiene: false,
        })
      }
      notifyPlanillaTuberiaAlerta(contratoId)
      setConfirmEliminar(null)
      volverAlListado(teniaDatos
        ? 'Planilla eliminada (incluía datos de cartera).'
        : 'Planilla vacía eliminada.')
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  const exportarPdf = async () => {
    if (!planilla?.id) return
    if (!conDatos && !esDev) {
      setErr('Sin datos para exportar. Complete la cartera o use un rol Desarrollador para plantilla vacía.')
      return
    }
    try {
      const filename = nombreArchivoPlanillaTuberia(
        linksSicoeDesdeMeta(planilla?.meta_cabecera),
        { extension: 'pdf', plantilla: exportPlantillaVacia },
      )
      await downloadPdf(
        `/planillas-tuberia/${planilla.id}/pdf`,
        filename,
        { preferServerFilename: true },
      )
    } catch (e) {
      setErr(e.message)
    }
  }

  const exportarExcel = async () => {
    if (!planilla?.id) return
    if (!conDatos && !esDev) {
      setErr('Sin datos para exportar. Complete la cartera o use un rol Desarrollador para plantilla vacía.')
      return
    }
    try {
      const filename = nombreArchivoPlanillaTuberia(
        linksSicoeDesdeMeta(planilla?.meta_cabecera),
        { extension: 'xlsx', plantilla: exportPlantillaVacia },
      )
      await downloadExcel(
        `/planillas-tuberia/${planilla.id}/excel`,
        filename,
        { preferServerFilename: true },
      )
    } catch (e) {
      setErr(e.message)
    }
  }

  const setFila = (idx, key, value) => {
    setFilas((prev) => prev.map((f, i) => (i === idx ? { ...f, [key]: value } : f)))
  }

  /**
   * Pegado masivo desde Excel: una columna de N valores → N filas
   * desde la celda de inicio (crea filas si hacen falta).
   * Multi-columna: solo se toma la primera (mejora futura).
   */
  const onPasteCartera = (idx, key, e) => {
    if (!editable) return
    const text = e.clipboardData?.getData?.('text/plain')
    if (!esPasteMasivo(text)) return
    e.preventDefault()
    const values = parseClipboardColumn(text)
    if (!values.length) return
    setFilas((prev) => aplicarPasteColumna(prev, idx, key, values))
  }

  /** Recálculo local reactivo solo en planillas abiertas. Selladas usan el cálculo congelado del backend. */
  const calculoLocal = useMemo(() => {
    if (sellada || modoSoloLectura) return null
    const meta = (planilla?.meta_cabecera && typeof planilla.meta_cabecera === 'object')
      ? planilla.meta_cabecera
      : {}
    const camaParam = params.cama_triturado_m
    const cama = (camaParam !== '' && camaParam != null)
      ? Number(camaParam)
      : (meta.cama_triturado_m ?? 0)
    const trParam = params.traslapo_m
    const traslapo = (trParam !== '' && trParam != null)
      ? Number(trParam)
      : (meta.traslapo_m ?? 0)
    return calcularPlanillaLocal({
      tipo: params.tipo,
      diametro_m: params.diametro_m,
      espesor_m: params.espesor_m === '' ? 0 : params.espesor_m,
      ancho_excavacion_m: params.ancho_excavacion_m,
      relacion_atraque: params.relacion_atraque || '1:3',
      filas_campo: (filas || []).map((row, i) => ({ ...row, orden: i + 1 })),
      descuentos_manuales: descManuales,
      cantidades_manuales: cantManuales,
      cama_triturado_m: Number.isFinite(Number(cama)) ? Number(cama) : 0,
      traslapo_m: Number.isFinite(Number(traslapo)) ? Number(traslapo) : 0,
      catalog_areas: catalogAreasDescuento,
    })
  }, [filas, params, cantManuales, descManuales, planilla?.meta_cabecera, sellada, modoSoloLectura, catalogAreasDescuento])

  /** Sellada: snapshot del servidor. Abierta: preview local + dims de enlace. */
  const calculoVista = useMemo(() => {
    if (sellada) return calculo || null
    return aplicarDimsEnlace(calculoLocal || calculo, dimsSync)
  }, [sellada, calculoLocal, calculo, dimsSync])
  const previewParcial = !!calculoLocal?.preview_parcial

  /** Después de calculoVista (evitar TDZ en deps del useMemo). */
  const gruposResumen = useMemo(() => agruparNetosResumen(calculoVista?.netos || [], {
    tipo: params.tipo,
    overridesByCodigo,
    displayNeto: displayNetoCant,
  }), [calculoVista?.netos, params.tipo, overridesByCodigo, cantManuales])

  const listaFiltrada = useMemo(() => {
    const tipo = String(filtroTipoLista || '').toUpperCase()
    if (!tipo) return lista
    return (lista || []).filter((p) => String(p?.tipo || '').toUpperCase() === tipo)
  }, [lista, filtroTipoLista])

  const idsFiltrados = useMemo(
    () => (listaFiltrada || []).map((p) => String(p.id)),
    [listaFiltrada],
  )
  const todosFiltradosSeleccionados = idsFiltrados.length > 0
    && idsFiltrados.every((id) => idsSeleccionados.has(id))
  const seleccionCount = idsSeleccionados.size

  const toggleSeleccionPlanilla = (id, e) => {
    e?.stopPropagation?.()
    const key = String(id)
    setIdsSeleccionados((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const toggleSeleccionarTodas = (e) => {
    e?.stopPropagation?.()
    setIdsSeleccionados((prev) => {
      const next = new Set(prev)
      if (todosFiltradosSeleccionados) {
        for (const id of idsFiltrados) next.delete(id)
      } else {
        for (const id of idsFiltrados) next.add(id)
      }
      return next
    })
  }

  /**
   * Descarga en masa: un archivo por planilla (mismos endpoints que individual).
   * Secuencial + pausa corta para que el navegador no bloquee múltiples `<a download>`.
   */
  const exportarSeleccionMasa = async (formato) => {
    if (!puedeExportar || !seleccionCount) return
    const porId = new Map((lista || []).map((p) => [String(p.id), p]))
    const ids = Array.from(idsSeleccionados).filter((id) => porId.has(String(id)))
    if (!ids.length) {
      setErr('No hay planillas seleccionadas para exportar.')
      return
    }
    const ext = formato === 'excel' ? 'xlsx' : 'pdf'
    const downloadFn = formato === 'excel' ? downloadExcel : downloadPdf
    setBusy(true)
    setErr('')
    setMsg('')
    const ok = []
    const fallos = []
    try {
      for (let i = 0; i < ids.length; i += 1) {
        const id = String(ids[i])
        const p = porId.get(id)
        const label = p?.nombre || p?.tipo || id
        const links = Array.isArray(p?.reportes_sicoe) ? p.reportes_sicoe : []
        const filename = nombreArchivoPlanillaTuberia(links, { extension: ext })
        try {
          await downloadFn(
            `/planillas-tuberia/${id}/${formato === 'excel' ? 'excel' : 'pdf'}`,
            filename,
            { preferServerFilename: true },
          )
          ok.push(label)
        } catch (e) {
          fallos.push(`${label}: ${e?.message || String(e)}`)
        }
        if (i < ids.length - 1) await pausaDescargaMasa()
      }
      if (ok.length && !fallos.length) {
        setMsg(`Descargados ${ok.length} archivo(s) ${ext.toUpperCase()}.`)
      } else if (ok.length && fallos.length) {
        setMsg(`Descargados ${ok.length} de ${ids.length}. No generados: ${fallos.join(' · ')}`)
      } else {
        setErr(`No se generó ningún archivo. ${fallos.join(' · ')}`)
      }
    } finally {
      setBusy(false)
    }
  }

  const absExtremos = useMemo(
    () => abscisasExtremosPlanilla(calculoVista, filas),
    [calculoVista, filas],
  )
  const lineasReporteSicoe = useMemo(
    () => lineasPlanillaParaReporteSicoe(calculoVista, { displayNeto: displayNetoCant }),
    [calculoVista, cantManuales, descManuales],
  )
  const linksSicoe = useMemo(
    () => linksSicoeDesdeMeta(planilla?.meta_cabecera),
    [planilla?.meta_cabecera],
  )
  const puedeCrearReporte = useMemo(
    () => puedeCrearReporteSicoe({ esDesarrollador: esDev, linksSicoe }),
    [esDev, linksSicoe],
  )
  const puedeAsociarReporte = useMemo(
    () => puedeAsociarReporteSicoe({ esDesarrollador: esDev, linksSicoe }),
    [esDev, linksSicoe],
  )
  /** Solo usuarios con crear y/o editar so_registros (SICOE Obra) ven el botón. */
  const puedeVerCrearReporte = useMemo(
    () => puedeVerBotonCrearReporteSicoe(usuario, contratoId),
    [usuario, contratoId],
  )
  const reporteSicoeYaEnviado = linksSicoe.length > 0
  const lineasFotoReq = useMemo(
    () => new Set(
      lineasConCantidadCalculada(calculoVista, { displayNeto: displayNetoCant })
        .map((l) => `${l.scope}:${l.codigo}`),
    ),
    [calculoVista, cantManuales, descManuales],
  )

  const seedTramoGk = useMemo(() => ({
    norteIni: params.norte_abs_inicial,
    esteIni: params.este_abs_inicial,
    norteFin: params.norte_abs_final,
    esteFin: params.este_abs_final,
  }), [
    params.norte_abs_inicial,
    params.este_abs_inicial,
    params.norte_abs_final,
    params.este_abs_final,
  ])

  const puedeMapaTramo = useMemo(
    () => puedeVerMapaTramo({
      coordsWgs84Inicio: detalle?.coords_wgs84,
      coordsWgs84Fin: detalle?.coords_wgs84_fin,
      norteIni: params.norte_abs_inicial,
      esteIni: params.este_abs_inicial,
      norteFin: params.norte_abs_final,
      esteFin: params.este_abs_final,
      convertGk: gkBogotaToWgs84,
    }),
    [
      detalle?.coords_wgs84,
      detalle?.coords_wgs84_fin,
      params.norte_abs_inicial,
      params.este_abs_inicial,
      params.norte_abs_final,
      params.este_abs_final,
    ],
  )

  const avisosLocales = useMemo(
    () => validarFilasCarteraLocal(filas, params.tipo),
    [filas, params.tipo],
  )
  const alertasTabla = useMemo(
    () => agruparAlertasValidacion(avisosLocales),
    [avisosLocales],
  )

  const calcFilas = useMemo(() => {
    const map = new Map((calculoVista?.cartera?.filas || []).map((row) => [row.orden, row]))
    return filas.map((row, i) => map.get(i + 1) || map.get(row.orden) || {})
  }, [calculoVista, filas])

  const nivelLabel = params.tipo === 'FILTRO' ? 'Terminado Filtro' : 'Subrasante de Vía'
  const esAlc = String(params.tipo || '').toUpperCase() === 'ALCANTARILLA'
  const colsCampoEdit = esAlc
    ? ['abscisa', 'terreno_natural', 'subrasante_via', 'cota_lomo', 'cota_fondo_excavacion']
    : ['abscisa', 'terreno_natural', 'terminado_filtro', 'cota_fondo_excavacion']
  const desgloseAtraque = useMemo(
    () => desgloseAtraqueAlcantarilla(calculoVista?.seccion || calculoVista?.seccion_tipica),
    [calculoVista],
  )

  const thBase = { ...sheet.th, textAlign: 'center' }
  const calcCellBg = ui.t?.inputBg || sheet.bgCard || '#F2F2F2'
  const thCalc = { ...thBase, background: calcCellBg }
  const tdEdit = { ...sheet.td, padding: 0, minWidth: 88 }
  const tdCalc = {
    ...sheet.td,
    background: calcCellBg,
    textAlign: 'right',
    fontFamily: 'ui-monospace, Consolas, monospace',
    fontVariantNumeric: 'tabular-nums',
    fontWeight: 700,
    whiteSpace: 'nowrap',
    minWidth: 72,
  }

  // Cartera: 70% de altura de fila del sheet base (32 → 22)
  // Encabezados con superficie del tema (sin gris fijo claro/oscuro).
  const thCartera = {
    ...thBase,
    padding: '3px 4px',
    lineHeight: 1.1,
    height: CARTERA_ROW_HEIGHT,
    background: calcCellBg,
    color: ui.text,
  }
  const thCarteraCalc = {
    ...thCalc,
    padding: '3px 4px',
    lineHeight: 1.1,
    height: CARTERA_ROW_HEIGHT,
    background: ui.t?.border || calcCellBg,
    color: ui.text,
  }
  const tdCartera = { ...sheet.td, height: CARTERA_ROW_HEIGHT, padding: '1px 3px', lineHeight: 1.1 }
  const tdCarteraEdit = { ...tdEdit, height: CARTERA_ROW_HEIGHT }
  const tdCarteraCalc = { ...tdCalc, height: CARTERA_ROW_HEIGHT, padding: '1px 3px', lineHeight: 1.1 }
  const inpCartera = { ...sheet.cellInp, height: CARTERA_INPUT_HEIGHT, padding: '2px 3px' }

  // Resumen / Descuentos: 50% de altura (32 → 16)
  const thResumen = { ...thBase, padding: '2px 4px', lineHeight: 1.05, height: RESUMEN_ROW_HEIGHT, fontSize: 9 }
  const thResumenCalc = { ...thCalc, padding: '2px 4px', lineHeight: 1.05, height: RESUMEN_ROW_HEIGHT, fontSize: 9 }
  const tdResumen = { ...sheet.td, height: RESUMEN_ROW_HEIGHT, padding: '1px 3px', lineHeight: 1.05, fontSize: 'var(--cc-xs)' }
  const tdResumenItem = { ...tdResumen, whiteSpace: 'nowrap', minWidth: 148, width: '38%' }
  const tdResumenCalc = { ...tdCalc, height: RESUMEN_ROW_HEIGHT, padding: '1px 3px', lineHeight: 1.05, fontSize: 'var(--cc-xs)' }
  const thResumenItem = { ...thResumen, whiteSpace: 'nowrap', minWidth: 148, width: '38%', textAlign: 'left' }

  const surf = planillaSurfaceFromUi(ui)
  const layoutMain = { display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0, width: '100%' }
  const layoutCharts = isCompact
    ? { display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0, width: '100%' }
    : {
      display: 'grid',
      gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.2fr)',
      gap: 12,
      minWidth: 0,
      width: '100%',
    }
  /** Descuentos baja debajo del Resumen si no caben lado a lado; cada panel hace scroll interno. */
  const layoutTables = {
    display: 'grid',
    gridTemplateColumns: isCompact
      ? 'minmax(0, 1fr)'
      : 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))',
    gap: 12,
    minWidth: 0,
    width: '100%',
    alignItems: 'start',
  }
  const panelTabla = {
    ...(isCompact ? { ...ui.card, padding: 12 } : ui.card),
    minWidth: 0,
    maxWidth: '100%',
    overflow: 'hidden',
    boxSizing: 'border-box',
  }

  const cardPad = isCompact ? { ...ui.card, padding: 12 } : ui.card
  const tipoSelectStyle = {
    ...sheet.cellSelect,
    border: `1px solid ${sheet.border}`,
    borderRadius: 6,
    minWidth: 140,
    height: 36,
    background: ui.t?.inputBg || '#fff',
  }

  const cambiarTipo = (nuevo) => {

  const filasMig = migrarFilasAlCambiarTipo(filas, nuevo)
  setFilas(filasMig)
  setParams((p) => ({ ...p, tipo: nuevo }))
  // Recalcular al guardar params si ya hay planilla abierta (evita residuos del tipo anterior)
  if (planilla?.id && editable) {
    // defer: params state aún no actualizado; usamos valor nuevo explícito
    ;(async () => {
      try {
        setBusy(true); setErr(''); setMsg('')
        const vNom = validarNombrePlanilla(params.nombre, lista, planilla.id)
        if (!vNom.ok) {
          setErr(vNom.error)
          return
        }
        const body = {
          version,
          tipo: nuevo,
          nombre: vNom.nombre,
          pk_id: params.pk_id || null,
          costado: params.costado || null,
          diametro_m: params.diametro_m === '' ? null : Number(params.diametro_m),
          espesor_m: params.espesor_m === '' ? 0 : Number(params.espesor_m),
          ancho_excavacion_m: params.ancho_excavacion_m === '' ? null : Number(params.ancho_excavacion_m),
          relacion_atraque: params.relacion_atraque,
          material: params.material || null,
          ...payloadCoordsGeo(params),
        }
        const det = await api(`/planillas-tuberia/${planilla.id}/params`, {
          method: 'PUT',
          body: JSON.stringify(body),
        })
        // Reenviar cartera migrada para persistir nivel en la columna del nuevo tipo
        const filasPayload = payloadFilas(filasMig, nuevo)
        if (filasPayload.length) {
          const res = await api(`/planillas-tuberia/${planilla.id}/cartera`, {
            method: 'PUT',
            body: JSON.stringify({
              version: det?.planilla?.version ?? det?.version ?? body.version,
              filas: filasPayload,
              descuentos_manuales: payloadDescuentosManuales(),
              cantidades_manuales: cantManuales,
            }),
          })
          const conf = confirmarGuardadoCartera(res, filasPayload.length, filasPayload)
          if (!conf.ok) {
            setErr(conf.error)
            return
          }
          aplicarDetalle(res)
        } else {
          aplicarDetalle(det)
        }
        setMsg('Tipo actualizado; cálculos recalculados.')
      } catch (err) {
        setErr(err.message || String(err))
      } finally {
        setBusy(false)
      }
    })()
  }
          
  }

  const thLista = {
    ...sheet.th,
    textAlign: 'left',
    padding: '6px 8px',
    background: calcCellBg,
    color: ui.text,
    whiteSpace: 'nowrap',
  }
  const tdLista = {
    ...sheet.td,
    padding: '6px 8px',
    fontSize: 'var(--cc-sm)',
  }

  const editorContent = planilla ? (
  <div
    ref={editorRef}
    onKeyDown={(e) => handleEnterAsTab(e, editorRef.current)}
    style={layoutMain}
  >
  <div style={cardPad}>
    <TopoExcelSheet
      sheet={sheet}
      title="Cabecera / tramo"
      titleRight={(
        <div
          role="toolbar"
          aria-label="Acciones de planilla"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: isCompact ? 6 : 8,
            alignItems: 'center',
            justifyContent: 'flex-end',
          }}
        >
          {(editable || (sellada && puedeEditarPrecios && !modoSoloLectura)) && (
            <AccionIcono
              title={sellada ? 'Guardar ítems de cobro' : 'Guardar'}
              primary
              disabled={busy}
              onClick={guardar}
            >
              <svg {...ico}><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" /><polyline points="17 21 17 13 7 13 7 21" /><polyline points="7 3 7 8 15 8" /></svg>
            </AccionIcono>
          )}
          {planilla?.id && puedeVerCrearReporte && !modoSoloLectura && (
            <span
              data-crear-reporte-sicoe-btn
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <AccionIcono
                title={
                  !puedeCrearReporte
                    ? 'Ya hay un reporte SICOE vinculado — no se puede crear otro'
                    : (esDev && reporteSicoeYaEnviado
                      ? 'Crear reporte SICOE Obra (Dev: reenvío permitido)'
                      : 'Crear reporte SICOE Obra')
                }
                primary
                disabled={
                  busy
                  || !puedeCrearReporte
                  || !lineasReporteSicoe.length
                  || !String(params.nombre || planilla?.nombre || '').trim()
                }
                onClick={() => {
                  if (!puedeCrearReporte) return
                  const evCheck = validarEvidenciasFotograficas(calculoVista, evidencias, {
                    displayNeto: displayNetoCant,
                  })
                  if (evCheck?.faltantes?.length) {
                    const lista = evCheck.faltantes
                      .slice(0, 8)
                      .map((f) => f.nombre || f.codigo)
                      .join(', ')
                    const extra = evCheck.faltantes.length > 8
                      ? ` y ${evCheck.faltantes.length - 8} más`
                      : ''
                    setErr(
                      `No se puede crear el reporte: faltan fotos en ${evCheck.faltantes.length} línea(s) `
                      + `con cantidad (${lista}${extra}). Adjunte evidencias en Resumen de Cantidades / Descuentos.`,
                    )
                    setMsg('')
                    return
                  }
                  const faltanItem = lineasSinItem(lineasReporteSicoe, itemsPorLinea)
                  if (faltanItem.length) {
                    const lista = faltanItem.slice(0, 8).map((f) => f.nombre || f.origen).join(', ')
                    const extra = faltanItem.length > 8 ? ` y ${faltanItem.length - 8} más` : ''
                    setErr(
                      `Asigne el ítem de cobro en cada línea con cantidad antes de crear el reporte: ${lista}${extra}.`,
                    )
                    setMsg('')
                    return
                  }
                  setErr('')
                  setMsg('')
                  setCrearReporteOpen(true)
                }}
              >
                <svg {...ico}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><path d="M12 18v-6" /><path d="M9 15h6" /></svg>
              </AccionIcono>
              <span data-asociar-reporte-sicoe-btn style={{ display: 'inline-flex' }}>
                <AccionIcono
                  title={
                    !puedeAsociarReporte
                      ? 'Ya hay un reporte SICOE vinculado — no se puede asociar otro'
                      : (esDev && reporteSicoeYaEnviado
                        ? 'Asociar a reporte SICOE existente (Dev: re-asociación permitida)'
                        : 'Asociar a reporte SICOE existente')
                  }
                  disabled={
                    busy
                    || !puedeAsociarReporte
                    || !lineasReporteSicoe.length
                    || !String(params.nombre || planilla?.nombre || '').trim()
                  }
                  onClick={() => {
                    if (!puedeAsociarReporte) return
                    const evCheck = validarEvidenciasFotograficas(calculoVista, evidencias, {
                      displayNeto: displayNetoCant,
                    })
                    if (evCheck?.faltantes?.length) {
                      const lista = evCheck.faltantes
                        .slice(0, 8)
                        .map((f) => f.nombre || f.codigo)
                        .join(', ')
                      const extra = evCheck.faltantes.length > 8
                        ? ` y ${evCheck.faltantes.length - 8} más`
                        : ''
                      setErr(
                        `No se puede asociar al reporte: faltan fotos en ${evCheck.faltantes.length} línea(s) `
                        + `con cantidad (${lista}${extra}). Adjunte evidencias en Resumen de Cantidades / Descuentos.`,
                      )
                      setMsg('')
                      return
                    }
                    setErr('')
                    setMsg('')
                    setAsociarReporteOpen(true)
                  }}
                >
                  <svg {...ico}><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>
                </AccionIcono>
              </span>
              {reporteSicoeYaEnviado && !esDev && (
                <span
                  data-reporte-sicoe-bloqueado
                  style={{
                    ...planillaBannerStyle('success', ui),
                    fontSize: 'var(--cc-xs)',
                    fontWeight: 700,
                    borderRadius: 999,
                    padding: '4px 8px',
                    whiteSpace: 'nowrap',
                  }}
                  title="Esta planilla ya está vinculada a un reporte SICOE (crear y asociar bloqueados)"
                >
                  Reporte vinculado
                </span>
              )}
              {reporteSicoeYaEnviado && esDev && (
                <span
                  data-reporte-sicoe-reenvio-dev
                  style={{
                    fontSize: 'var(--cc-xs)',
                    fontWeight: 600,
                    color: '#64748b',
                    whiteSpace: 'nowrap',
                  }}
                  title="Desarrollador puede reenviar o re-asociar para pruebas"
                >
                  Reporte vinculado · Dev
                </span>
              )}
            </span>
          )}
          {!esDev && sellada && puede(permisos, 'editar') && linksSicoe.some((l) => Array.isArray(l.enlaces) && l.enlaces.length > 0) && (
            <AccionIcono title="Reabrir planilla" disabled={busy} onClick={reabrir}>
              <svg {...ico}><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 9.9-1" /></svg>
            </AccionIcono>
          )}
          {esDev && sellada && (
            <AccionIcono title="Reabrir (Dev)" disabled={busy} onClick={reabrir}>
              <svg {...ico}><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 9.9-1" /></svg>
            </AccionIcono>
          )}
          {esDev && String(planilla?.estado || '').toLowerCase() === 'validado' && (
            <AccionIcono title="Revocar validación (Dev)" disabled={busy} onClick={revocar}>
              <svg {...ico}><polyline points="1 4 1 10 7 10" /><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" /></svg>
            </AccionIcono>
          )}
          {puedeEliminar && planilla?.id && (
            <AccionIcono title="Eliminar planilla" danger disabled={busy} onClick={solicitarEliminar}>
              <svg {...ico}><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6" /><path d="M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></svg>
            </AccionIcono>
          )}
          {planilla?.id && token && (
            <TopoTrazabilidadButton
              token={token}
              theme={ui.t}
              ui={ui}
              compact
              entidadTipo={ENTIDAD_PLANILLA_TUBERIA}
              entidadId={planilla.id}
              titulo={`Planilla tubería · ${planilla.nombre || planilla.tipo || planilla.id}`}
            />
          )}
          {puedeExportar && (
            <>
              <AccionIcono
                title={exportPlantillaVacia ? 'PDF (plantilla vacía — solo Desarrollador)' : 'Exportar PDF'}
                disabled={!conDatos && !esDev}
                onClick={exportarPdf}
              >
                <svg {...ico}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><path d="M9 15h6" /><path d="M9 11h6" /></svg>
              </AccionIcono>
              <AccionIcono
                title={exportPlantillaVacia ? 'Excel (plantilla vacía — solo Desarrollador)' : 'Exportar Excel'}
                disabled={!conDatos && !esDev}
                onClick={exportarExcel}
              >
                <svg {...ico}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><path d="M8 13h2l4 5h2" /><path d="M16 13h-2l-4 5H8" /></svg>
              </AccionIcono>
            </>
          )}
        </div>
      )}
      minWidth={960}
      rows={[
        {
          key: 'tramo',
          columns: [
            { key: 'nombre', label: 'Nombre', width: '14%' },
            { key: 'pk_id', label: 'PK / ID', width: '10%' },
            { key: 'costado', label: 'Costado', width: '8%' },
            { key: 'diametro_m', label: 'Ø (m)', width: '7%' },
            { key: 'espesor_m', label: 'Espesor', width: '7%' },
            { key: 'ancho_excavacion_m', label: 'Ancho B', width: '8%' },
            { key: 'relacion_atraque', label: 'Rel. atraque', width: '9%' },
            ...(esAlc
              ? [{ key: 'cama_triturado_m', label: 'Cama Triturado', width: '10%' }]
              : [{ key: 'traslapo_m', label: 'Traslapo *', width: '10%' }]),
            { key: 'material', label: 'Material', width: '12%' },
          ],
          cells: [
            <input key="nombre" disabled={!editable} title={tituloTopoBloqueada} value={params.nombre} onChange={(e) => setParams((p) => ({ ...p, nombre: e.target.value }))} style={sheet.cellInp} />,
            <div
              key="pk"
              data-pk-id-con-ojo
              style={{ display: 'flex', alignItems: 'stretch', gap: 4, width: '100%', boxSizing: 'border-box' }}
            >
              <button
                type="button"
                disabled={!editable} title={tituloTopoBloqueada}
                onClick={() => setPkMapOpen(true)}
                title={params.pk_id ? `PK ${params.pk_id}` : 'Seleccionar PK en el mapa'}
                style={{
                  ...sheet.cellInp,
                  display: 'block',
                  flex: 1,
                  minWidth: 0,
                  boxSizing: 'border-box',
                  textAlign: 'left',
                  cursor: editable ? 'pointer' : 'default',
                  color: params.pk_id ? (ui.t?.text || '#0f172a') : (ui.textMuted || '#64748b'),
                  fontWeight: params.pk_id ? 700 : 600,
                }}
              >
                {params.pk_id || '📍 Elegir PK'}
              </button>
              <button
                type="button"
                data-icon-ojo-tramo
                title={puedeMapaTramo
                  ? 'Ver tramo en mapa (Inicio / Fin)'
                  : 'Registre Norte/Este de inicio y fin para ver el tramo'}
                disabled={!puedeMapaTramo || busy}
                onClick={() => {
                  if (!puedeMapaTramo) return
                  setTramoMapOpen(true)
                }}
                style={{
                  width: 36,
                  minWidth: 36,
                  padding: 0,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: 8,
                  border: `1px solid ${ui.t?.border || '#cbd5e1'}`,
                  background: ui.t?.bgCard || '#fff',
                  color: puedeMapaTramo ? (ui.text || '#0f172a') : (ui.textMuted || '#94a3b8'),
                  cursor: (!puedeMapaTramo || busy) ? 'not-allowed' : 'pointer',
                  opacity: (!puedeMapaTramo || busy) ? 0.5 : 1,
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              </button>
            </div>,
            <input
              key="cost"
              disabled={!editable} title={tituloTopoBloqueada}
              value={params.costado}
              onChange={(e) => setParams((p) => ({ ...p, costado: e.target.value }))}
              placeholder="Desde mapa"
              title={params.costado ? `Costado: ${params.costado}` : 'Se diligencia al elegir PK en el mapa'}
              style={sheet.cellInp}
            />,
            <input key="dia" type="number" step="any" disabled={!editable} title={tituloTopoBloqueada} value={params.diametro_m} onChange={(e) => setParams((p) => ({ ...p, diametro_m: e.target.value }))} style={sheet.cellInp} />,
            <input key="esp" type="number" step="any" disabled={!editable} title={tituloTopoBloqueada} value={params.espesor_m} onChange={(e) => setParams((p) => ({ ...p, espesor_m: e.target.value }))} style={sheet.cellInp} />,
            <input key="b" type="number" step="any" disabled={!editable} title={tituloTopoBloqueada} value={params.ancho_excavacion_m} onChange={(e) => setParams((p) => ({ ...p, ancho_excavacion_m: e.target.value }))} style={sheet.cellInp} />,
            <select key="rel" disabled={!editable} title={tituloTopoBloqueada} value={params.relacion_atraque} onChange={(e) => setParams((p) => ({ ...p, relacion_atraque: e.target.value }))} style={sheet.cellSelect}>
              {RELACIONES_ATRAQUE.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>,
            ...(esAlc ? [
              <input
                key="cama"
                type="number"
                step="any"
                min="0"
                disabled={!editable} title={tituloTopoBloqueada}
                value={params.cama_triturado_m}
                onChange={(e) => setParams((p) => ({ ...p, cama_triturado_m: e.target.value }))}
                title="Cama de Triturado / cimentación (m)"
                style={sheet.cellInp}
              />,
            ] : [
              <input
                key="traslapo"
                type="number"
                step="any"
                min="0"
                required
                disabled={!editable} title={tituloTopoBloqueada}
                value={params.traslapo_m}
                onChange={(e) => setParams((p) => ({ ...p, traslapo_m: e.target.value }))}
                title="Traslapo geotextil (m) — obligatorio en FILTRO; se suma al ancho promedio"
                placeholder="Obligatorio"
                style={sheet.cellInp}
              />,
            ]),
            <input key="mat" disabled={!editable} title={tituloTopoBloqueada} value={params.material} onChange={(e) => setParams((p) => ({ ...p, material: e.target.value }))} style={sheet.cellInp} />,
          ],
        },
        {
          key: 'coords',
          columns: [
            { key: 'norte_abs_inicial', label: 'Norte Abs Inicial' },
            { key: 'este_abs_inicial', label: 'Este Abs Inicial' },
            { key: 'norte_abs_final', label: 'Norte Abs Final' },
            { key: 'este_abs_final', label: 'Este Abs Final' },
          ],
          cells: [
            <input key="nIni" type="number" step="any" disabled={!editable} title={tituloTopoBloqueada} value={params.norte_abs_inicial} onChange={(e) => setParams((p) => ({ ...p, norte_abs_inicial: e.target.value }))} style={sheet.cellInp} />,
            <input key="eIni" type="number" step="any" disabled={!editable} title={tituloTopoBloqueada} value={params.este_abs_inicial} onChange={(e) => setParams((p) => ({ ...p, este_abs_inicial: e.target.value }))} style={sheet.cellInp} />,
            <input key="nFin" type="number" step="any" disabled={!editable} title={tituloTopoBloqueada} value={params.norte_abs_final} onChange={(e) => setParams((p) => ({ ...p, norte_abs_final: e.target.value }))} style={sheet.cellInp} />,
            <input key="eFin" type="number" step="any" disabled={!editable} title={tituloTopoBloqueada} value={params.este_abs_final} onChange={(e) => setParams((p) => ({ ...p, este_abs_final: e.target.value }))} style={sheet.cellInp} />,
          ],
        },
      ]}
    />
    <div style={{ marginTop: 6 }}>
      {desgloseAtraque ? (
        <div
          role="group"
          aria-label="Desglose del cálculo de atraque"
          style={{
            display: 'flex',
            flexDirection: 'row',
            flexWrap: 'nowrap',
            gap: 6,
            overflowX: 'auto',
            WebkitOverflowScrolling: 'touch',
            paddingBottom: 2,
            maxWidth: '100%',
          }}
        >
          {pasosDesgloseAtraque(desgloseAtraque).map((paso) => (
            <div
              key={paso.key}
              data-atraque-paso={paso.key}
              style={{
                flex: '0 0 auto',
                minWidth: 250,
                maxWidth: 380,
                border: `1px solid ${sheet.border}`,
                borderRadius: 8,
                background: ui.t?.inputBg || '#f8fafc',
                padding: '10px 14px',
                boxSizing: 'border-box',
              }}
            >
              <div style={{
                fontSize: 'var(--cc-sm)',
                fontWeight: 800,
                color: ui.text,
                letterSpacing: '0.02em',
                lineHeight: 1.2,
                whiteSpace: 'nowrap',
              }}
              >
                {paso.titulo}
              </div>
              <div
                style={{
                  marginTop: 6,
                  fontFamily: 'ui-monospace, Consolas, monospace',
                  fontVariantNumeric: 'tabular-nums',
                  fontWeight: 700,
                  fontSize: 'var(--cc-xs)',
                  color: ui.text,
                  lineHeight: 1.35,
                  whiteSpace: 'nowrap',
                }}
                title={paso.operacion}
              >
                {paso.operacion}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div style={{ fontSize: 'var(--cc-xs)', color: ui.textMuted }}>
          H.Relleno={fmtNDash(planilla.altura_relleno_m, 4)} ·
          A1={fmtNDash(planilla.area_1_m2, 2)} ·
          A2={fmtNDash(planilla.area_2_m2, 2)}
        </div>
      )}
      {detalle?.coords_wgs84 && (
        <div style={{ fontSize: 'var(--cc-xxs)', color: ui.textMuted, marginTop: 4 }}>
          WGS84 (inicio) {fmtNDash(detalle.coords_wgs84.lat, 6)}, {fmtNDash(detalle.coords_wgs84.lon, 6)}
        </div>
      )}
    </div>
  </div>

  <div style={{ ...cardPad, minWidth: 0 }}>
    <div style={sheet.sectionTitle}>Cartera de campo</div>
    {(comentarioInterventoria || adjuntosValidacion.length > 0) ? (
      <div
        data-comentario-interventoria
        style={{
          ...planillaBannerStyle('warn', ui),
          marginBottom: 10,
          padding: '10px 12px',
          fontSize: 'var(--cc-sm)',
        }}
        title="Observación de interventoría asociada a la validación"
      >
        <div style={{ fontWeight: 800, marginBottom: 4, letterSpacing: '0.02em', textTransform: 'uppercase', fontSize: 'var(--cc-xs)' }}>
          Comentario interventoría
          {planilla?.nivel2_estado ? ` · ${planilla.nivel2_estado}` : ''}
        </div>
        {comentarioInterventoria ? (
          <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.4 }}>{comentarioInterventoria}</div>
        ) : null}
        {adjuntosValidacion.length > 0 ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: comentarioInterventoria ? 8 : 0 }}>
            {adjuntosValidacion.map((a, i) => (
              <a
                key={`${a.url}-${i}`}
                href={a.url}
                target="_blank"
                rel="noreferrer"
                title={a.nombre || 'Adjunto'}
                style={{ display: 'inline-block' }}
              >
                <img
                  src={a.url}
                  alt={a.nombre || 'Adjunto validación'}
                  style={{
                    width: 72,
                    height: 72,
                    objectFit: 'cover',
                    borderRadius: 8,
                    border: '1px solid #fcd34d',
                  }}
                />
              </a>
            ))}
          </div>
        ) : null}
      </div>
    ) : null}
    <div
      style={{ ...sheet.sheetWrap, WebkitOverflowScrolling: 'touch', maxWidth: '100%', colorScheme: themeColorScheme(ui.t) }}
      className="cc-topo-table-scroll"
    >
      <table style={{ ...sheet.sheetTable, tableLayout: 'auto', minWidth: CARTERA_MIN_WIDTH }}>
        <thead>
          <tr>
            <th style={{ ...thCartera, width: 36 }}>#</th>
            <th style={thCartera}>Abscisa</th>
            <th style={thCartera}>Terreno Natural</th>
            {esAlc ? (
              <>
                <th style={thCartera}>Subrasante de Vía</th>
                <th style={thCartera}>Cota Lomo</th>
              </>
            ) : (
              <th style={thCartera}>{nivelLabel}</th>
            )}
            <th style={thCartera}>Cota Fondo Excavación</th>
            <th style={thCarteraCalc}>Altura Excavacion</th>
            <th style={thCarteraCalc}>Altura Triturado</th>
            <th style={thCarteraCalc}>Altura Relleno</th>
            <th style={thCarteraCalc}>Ancho Geotextil</th>
          </tr>
        </thead>
        <tbody>
          {filas.map((f, idx) => {
            const c = calcFilas[idx] || {}
            return (
              <tr key={idx}>
                <td style={{ ...tdCartera, textAlign: 'center', fontWeight: 700 }}>{idx + 1}</td>
                {colsCampoEdit.map((k, colIdx) => (
                  <td key={k} style={tdCarteraEdit}>
                    <input
                      type="text"
                      inputMode="decimal"
                      disabled={!editable} title={tituloTopoBloqueada}
                      value={f[k]}
                      data-cartera-row={idx}
                      data-cartera-col={colIdx}
                      onChange={(e) => setFila(idx, k, e.target.value)}
                      onPaste={(e) => onPasteCartera(idx, k, e)}
                      style={{
                        ...inpCartera,
                        background: editable ? 'transparent' : calcCellBg,
                      }}
                    />
                  </td>
                ))}
                <td style={tdCarteraCalc}>{fmtNDash(c.altura_excavacion)}</td>
                <td style={tdCarteraCalc}>{fmtNDash(c.altura_triturado)}</td>
                <td style={tdCarteraCalc}>{fmtNDash(c.altura_relleno)}</td>
                <td style={tdCarteraCalc}>{fmtNDash(c.ancho_geotextil)}</td>
              </tr>
            )
          })}
          {calculoVista?.cartera?.totales && (
            <tr data-cartera-promedios>
              <td
                colSpan={colsCampoEdit.length + 1}
                style={{
                  ...tdCartera,
                  textAlign: 'left',
                  fontWeight: 800,
                  background: calcCellBg,
                  paddingLeft: 8,
                }}
              >
                Promedio · L={fmtNDash(calculoVista.cartera.totales.longitud_m, 2)} m
              </td>
              <td style={{ ...tdCarteraCalc, fontWeight: 800 }}>
                {fmtNDash(calculoVista.cartera.totales.prom_altura_excavacion)}
              </td>
              <td style={{ ...tdCarteraCalc, fontWeight: 800 }}>
                {fmtNDash(calculoVista.cartera.totales.prom_altura_triturado)}
              </td>
              <td style={{ ...tdCarteraCalc, fontWeight: 800 }}>
                {fmtNDash(calculoVista.cartera.totales.prom_altura_relleno)}
              </td>
              <td style={{ ...tdCarteraCalc, fontWeight: 800 }}>
                {fmtNDash(calculoVista.cartera.totales.prom_ancho_geotextil)}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
    {isCompact && (
      <div style={{ marginTop: 6, fontSize: 'var(--cc-xxs)', color: ui.textMuted }}>
        Deslice horizontalmente para ver todas las columnas (formato hoja de cálculo).
      </div>
    )}
    {editable && (
      <button
        type="button"
        className="cc-topo-touch-btn"
        style={{ ...ui.btnSecondary, marginTop: 8 }}
        onClick={() => setFilas((prev) => [...prev, filaCampoVacia(prev.length + 1)])}
      >
        + Fila
      </button>
    )}
  </div>

  <div style={layoutCharts}>
    <PlanillaTuberiaSeccionSvg seccionTipica={{ ...(calculoVista?.seccion_tipica || {}), tipo: params.tipo }} ui={ui} />
    <PlanillaTuberiaPerfil perfil={calculoVista?.perfil} ui={ui} />
  </div>

  <div style={layoutTables} data-planilla-tablas-layout>
    <div style={panelTabla} data-planilla-panel-resumen>
      <div style={sheet.sectionTitle}>
        <span>Resumen de Cantidades</span>
      </div>
      {previewParcial && (
        <div style={{
          ...planillaBannerStyle('info', ui),
          marginBottom: 8, padding: '8px 10px',
          fontSize: 'var(--cc-xs)',
        }}>
          El perfil se actualiza con la cartera. Complete <strong>diámetro</strong> y{' '}
          <strong>ancho de excavación</strong> en la cabecera para ver el Resumen de Cantidades en vivo.
        </div>
      )}
      <div style={{ ...sheet.sheetWrap, WebkitOverflowScrolling: 'touch', maxWidth: '100%', colorScheme: themeColorScheme(ui.t) }} className="cc-topo-table-scroll">
        <table style={{ ...sheet.sheetTable, tableLayout: 'auto', minWidth: 720 }}>
          <thead>
            <tr>
              {['Observación', 'Ítem cobro', 'Und.', 'Long', 'Ancho', 'Espesor', 'Desc.', 'Cantidad', 'Descontar de', 'Foto'].map((h, i) => (
                <th
                  key={h}
                  style={{
                    ...(i === 0 ? thResumenItem : thResumenCalc),
                    background: surf.accent,
                    color: '#fff',
                    ...(i === 0 || h === 'Ítem cobro' ? { textAlign: 'left' } : null),
                    ...(h === 'Ítem cobro' ? { minWidth: 150 } : null),
                    ...(h === 'Foto' || h === 'Descontar de' ? { width: h === 'Foto' ? 56 : 130, textAlign: 'center' } : null),
                    ...(h === 'Und.' ? { width: 44, textAlign: 'center' } : null),
                  }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {gruposResumen.map((grupo) => {
              const abierto = grupoResumenAbierto(grupo.id)
              const tdGrupo = {
                ...tdResumenItem,
                background: surf.grupoRowBg,
                color: surf.grupoRowFg,
                fontWeight: 700,
              }
              const tdGrupoCalc = {
                ...tdResumenCalc,
                background: surf.grupoRowBg,
                color: surf.grupoRowFg,
                fontWeight: 700,
              }
              return (
                <Fragment key={grupo.id}>
                  <tr data-resumen-grupo-franja>
                    <td style={tdGrupo}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, width: '100%', minWidth: 0 }}>
                        <button
                          type="button"
                          onClick={() => toggleGrupoResumen(grupo.id)}
                          title={abierto ? 'Contraer grupo' : 'Expandir grupo'}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            cursor: 'pointer',
                            padding: '0 2px',
                            fontWeight: 700,
                            fontSize: 11,
                            color: surf.grupoRowFg,
                            lineHeight: 1,
                            flexShrink: 0,
                          }}
                        >
                          {abierto ? '▼' : '▶'}
                        </button>
                        <span style={{ flex: 1, minWidth: 0 }}>{grupo.titulo}</span>
                        {editable && (
                          <button
                            type="button"
                            className="cc-topo-touch-btn"
                            title={`Agregar línea en ${grupo.titulo}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              agregarLineaGrupoResumen(grupo.id)
                            }}
                            style={{
                              ...ui.btnSecondary,
                              height: 22,
                              minWidth: 22,
                              padding: '0 6px',
                              fontSize: 12,
                              fontWeight: 700,
                              lineHeight: 1,
                              flexShrink: 0,
                            }}
                          >
                            +
                          </button>
                        )}
                      </span>
                    </td>
                    <td style={tdGrupoCalc} />
                    <td style={tdGrupoCalc} />
                    <td style={tdGrupoCalc} />
                    <td style={tdGrupoCalc} />
                    <td style={tdGrupoCalc} />
                    <td style={tdGrupoCalc} />
                    <td style={tdGrupoCalc}>{fmtResumenCantidades(grupo.total)}</td>
                    <td style={tdGrupoCalc} />
                    <td style={tdGrupoCalc} />
                  </tr>
                  {abierto && grupo.lineas.map((n) => {
                    const editDims = !!n.editable_dims && editable
                    const editNom = !!n.editable_nombre && editable
                    const esOtros = esCodigoOtros(n.codigo)
                    const ov = overrideCantidad(n.codigo)
                    const grupoLinea = String(ov?.grupo || n?.grupo || '').trim().toLowerCase()
                    const esObsLibre = esOtros && grupoLinea && grupoLinea !== 'otros'
                    const descontarDe = ov?.descontar_de || n.descontar_de || ''
                    const inpStyle = {
                      ...sheet.cellInp,
                      height: RESUMEN_ROW_HEIGHT,
                      padding: '1px 3px',
                      textAlign: 'right',
                      fontFamily: 'ui-monospace, Consolas, monospace',
                      fontVariantNumeric: 'tabular-nums',
                      fontWeight: 700,
                      fontSize: 'var(--cc-xs)',
                      lineHeight: 1.05,
                      background: 'transparent',
                      boxSizing: 'border-box',
                      width: '100%',
                    }
                    return (
                      <tr key={n.codigo}>
                        <td style={{ ...tdResumenItem, paddingLeft: 18 }}>
                          {editNom ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, width: '100%' }}>
                              {!esObsLibre && <span>Otros:</span>}
                              <input
                                disabled={!editable} title={tituloTopoBloqueada}
                                value={ov?.nombre ?? ''}
                                placeholder="____"
                                onChange={(e) => setOverrideCantidad(n.codigo, { nombre: e.target.value })}
                                style={{
                                  ...sheet.cellInp,
                                  height: RESUMEN_ROW_HEIGHT,
                                  padding: '1px 3px',
                                  textAlign: 'left',
                                  flex: 1,
                                  fontSize: 'var(--cc-xs)',
                                  lineHeight: 1.05,
                                  fontWeight: 700,
                                  background: 'transparent',
                                }}
                              />
                              {editable && nOtrosLineas > 1 && (
                                <button
                                  type="button"
                                  title="Quitar esta línea"
                                  onClick={() => eliminarLineaOtros(n.codigo)}
                                  style={{
                                    border: 'none', background: 'transparent', color: '#b91c1c',
                                    cursor: 'pointer', fontWeight: 700, padding: '0 4px', fontSize: 12,
                                  }}
                                >
                                  ×
                                </button>
                              )}
                            </span>
                          ) : displayNombreCant(n)}
                        </td>
                        <td style={{ ...tdResumenItem, minWidth: 150 }}>
                          <PlanillaTuberiaItemCobro
                            contratoId={contratoId}
                            token={token}
                            ui={ui}
                            t={ui.t}
                            item={itemsPorLinea[`cantidades:${String(n.codigo || '').toUpperCase()}`]}
                            disabled={!puedeEditarPrecios}
                            tituloPermiso={
                              puedeEditarPrecios
                                ? ''
                                : 'Se requiere permiso de crear o editar el reporte de cantidades'
                            }
                            onSelect={(item) => setItemsPorLinea((prev) => ({
                              ...prev,
                              [`cantidades:${String(n.codigo || '').toUpperCase()}`]: item,
                            }))}
                          />
                        </td>
                        <td style={{ ...tdResumenCalc, textAlign: 'center' }}>{n.unidad || ''}</td>
                        {['long', 'ancho', 'espesor'].map((k) => (
                          <td key={k} style={editDims ? { ...tdResumenCalc, padding: 0 } : tdResumenCalc}>
                            {editDims ? (
                              <input
                                type="number"
                                step="0.0001"
                                inputMode="decimal"
                                disabled={!editable} title={tituloTopoBloqueada}
                                value={cellValCant(n, k)}
                                onChange={(e) => setOverrideCantidad(n.codigo, { [k]: e.target.value })}
                                style={inpStyle}
                              />
                            ) : fmtResumenCantidades(n[k])}
                          </td>
                        ))}
                        <td style={tdResumenCalc}>{fmtResumenCantidades(n.descuentos)}</td>
                        <td style={tdResumenCalc}>{fmtResumenCantidades(displayNetoCant(n))}</td>
                        <td style={{ ...tdResumenCalc, padding: 2, textAlign: 'left' }}>
                          {(n.codigo === 'EXC_ROC' || esOtros) ? (
                            <select
                              disabled={!editable} title={tituloTopoBloqueada}
                              value={descontarDe || ''}
                              title="Descontar el volumen (L×A×E) de una línea del Resumen"
                              onChange={(e) => setOverrideCantidad(n.codigo, {
                                descontar_de: e.target.value || null,
                              })}
                              style={{
                                ...sheet.cellSelect,
                                height: RESUMEN_ROW_HEIGHT,
                                padding: '0 2px',
                                fontSize: 'var(--cc-xxs)',
                                width: '100%',
                                background: editable ? 'transparent' : calcCellBg,
                              }}
                            >
                              <option value="">—</option>
                              {LINEAS_DESCUENTO_VOLUMEN.map((c) => (
                                <option key={c.key} value={c.key}>
                                  {c.key === 'TRI' ? labelLineaDescuentoVolumen('TRI', params.tipo) : c.label}
                                </option>
                              ))}
                            </select>
                          ) : '—'}
                        </td>
                        <td style={{ ...tdResumenCalc, textAlign: 'center', padding: '2px 4px' }}>
                          <PlanillaTuberiaEvidenciaBtn
                            scope="cantidades"
                            codigo={n.codigo}
                            label={displayNombreCant(n)}
                            evidencias={evidencias}
                            editable={editable}
                            busy={busy}
                            requiere={lineasFotoReq.has(`cantidades:${n.codigo}`)}
                            onAdjuntar={adjuntarEvidencia}
                            onEliminar={eliminarEvidencia}
                            onError={(msg) => setErr(msg)}
                            contratoId={contratoId}
                            token={token}
                            theme={ui.t}
                          />
                        </td>
                      </tr>
                    )
                  })}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      {((calculoVista?.notas_descuento_volumen || calculoVista?.notas_descuento_altura || []).length > 0
        || (calculoVista?.descuentos_volumen && Object.keys(calculoVista.descuentos_volumen).length > 0)
        || (calculoVista?.descuentos_altura && Object.keys(calculoVista.descuentos_altura).length > 0)) && (
        <div style={{
          ...planillaBannerStyle('warn', ui),
          marginTop: 8, padding: '8px 10px',
          fontSize: 'var(--cc-xs)',
        }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>Notas de descuento de volumen</div>
          {(calculoVista?.notas_descuento_volumen || calculoVista?.notas_descuento_altura || []).length > 0 ? (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {(calculoVista?.notas_descuento_volumen || calculoVista?.notas_descuento_altura || []).map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          ) : (
            <div>
              Descuentos de volumen aplicados:{' '}
              {Object.entries(calculoVista.descuentos_volumen || calculoVista.descuentos_altura || {}).map(([k, v]) => {
                const lbl = labelLineaDescuentoVolumen(k, params.tipo)
                return `${lbl} −${fmtNDash(v)} m³`
              }).join(' · ')}
            </div>
          )}
        </div>
      )}
    </div>
    <div style={panelTabla} data-planilla-panel-descuentos>
      <div style={{ ...sheet.sectionTitle, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, minWidth: 0, flexWrap: 'wrap' }}>
        <span style={{ minWidth: 0 }}>Descuentos Específicos</span>
        {editable && (
          <button
            type="button"
            className="cc-topo-touch-btn"
            data-descuentos-otros-btn
            style={{ ...ui.btnSecondary, height: 28, padding: '0 10px', fontSize: 'var(--cc-xs)', flexShrink: 0 }}
            onClick={agregarLineaDescOtros}
            title="Agregar otra línea Otros"
          >
            + Otros
          </button>
        )}
      </div>
      <div style={{ ...sheet.sheetWrap, WebkitOverflowScrolling: 'touch', maxWidth: '100%', colorScheme: themeColorScheme(ui.t) }} className="cc-topo-table-scroll">
        <table style={{ ...sheet.sheetTable, tableLayout: 'auto', minWidth: 520 }}>
          <thead>
            <tr>
              {['Item', 'Ítem cobro', 'Long', 'Ancho', 'Área', 'Cantidad', 'Foto'].map((h, i) => (
                <th
                  key={h}
                  style={{
                    ...(i === 0 ? thResumenItem : thResumenCalc),
                    background: ui.warn || '#b45309',
                    color: '#fff',
                    ...(i === 0 || h === 'Ítem cobro' ? { textAlign: 'left' } : null),
                    ...(h === 'Ítem cobro' ? { minWidth: 150 } : null),
                    ...(h === 'Foto' ? { width: 56, textAlign: 'center' } : null),
                  }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(calculoVista?.descuentos || []).filter((d) => d.nombre).map((d) => {
              const editDims = !!d.editable_dims && editable
              const editNom = !!d.editable_nombre && editable
              const esOtrosDesc = esCodigoDescOtros(d.codigo)
              const ov = overrideDescuento(d.codigo)
              const inpStyle = {
                ...sheet.cellInp,
                height: RESUMEN_ROW_HEIGHT,
                padding: '1px 3px',
                textAlign: 'right',
                fontFamily: 'ui-monospace, Consolas, monospace',
                fontVariantNumeric: 'tabular-nums',
                fontWeight: 700,
                fontSize: 'var(--cc-xs)',
                lineHeight: 1.05,
                background: 'transparent',
                boxSizing: 'border-box',
                width: '100%',
              }
              return (
                <tr key={d.codigo}>
                  <td style={tdResumenItem}>
                    {editNom ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, width: '100%' }}>
                        <span>Otros:</span>
                        <input
                          disabled={!editable} title={tituloTopoBloqueada}
                          value={ov?.nombre ?? ''}
                          placeholder="____"
                          onChange={(e) => setOverrideDescuento(d.codigo, { nombre: e.target.value })}
                          style={{
                            ...sheet.cellInp,
                            height: RESUMEN_ROW_HEIGHT,
                            padding: '1px 3px',
                            textAlign: 'left',
                            flex: 1,
                            fontSize: 'var(--cc-xs)',
                            lineHeight: 1.05,
                            fontWeight: 700,
                            background: 'transparent',
                          }}
                        />
                        {editable && nDescOtrosLineas > 1 && (
                          <button
                            type="button"
                            title="Quitar esta línea Otros"
                            onClick={() => eliminarLineaDescOtros(d.codigo)}
                            style={{
                              border: 'none', background: 'transparent', color: '#b91c1c',
                              cursor: 'pointer', fontWeight: 700, padding: '0 4px', fontSize: 12,
                            }}
                          >
                            ×
                          </button>
                        )}
                      </span>
                    ) : displayNombreDesc(d)}
                  </td>
                  <td style={{ ...tdResumenItem, minWidth: 150 }}>
                    <PlanillaTuberiaItemCobro
                      heredado
                      ui={ui}
                      t={ui.t}
                      item={itemsPorLinea[padreDeDescuento(d.codigo, d.item_cant_codigo)] || null}
                    />
                  </td>
                  {['long', 'ancho', 'espesor'].map((k) => (
                    <td key={k} style={editDims ? { ...tdResumenCalc, padding: 0 } : tdResumenCalc}>
                      {editDims ? (
                        <input
                          type="number"
                          step="0.0001"
                          inputMode="decimal"
                          disabled={!editable} title={tituloTopoBloqueada}
                          value={cellValDesc(d, k)}
                          onChange={(e) => setOverrideDescuento(d.codigo, { [k]: e.target.value })}
                          style={inpStyle}
                        />
                      ) : fmtResumenCantidades(d[k])}
                    </td>
                  ))}
                  <td style={tdResumenCalc}>{fmtResumenCantidades(displayCantDesc(d))}</td>
                  <td style={{ ...tdResumenCalc, textAlign: 'center', padding: '2px 4px' }}>
                    <PlanillaTuberiaEvidenciaBtn
                      scope="descuentos"
                      codigo={d.codigo}
                      label={displayNombreDesc(d)}
                      evidencias={evidencias}
                      editable={editable}
                      busy={busy}
                      requiere={lineasFotoReq.has(`descuentos:${d.codigo}`)}
                      onAdjuntar={adjuntarEvidencia}
                      onEliminar={eliminarEvidencia}
                      onError={(msg) => setErr(msg)}
                      contratoId={contratoId}
                      token={token}
                      theme={ui.t}
                    />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  </div>

  <div
    style={{
      ...cardPad,
      display: 'flex',
      flexDirection: isCompact ? 'column' : 'row',
      gap: isCompact ? 16 : 24,
      marginTop: 4,
    }}
  >
    {[
      { title: 'Elaboró', role: 'Topografo de Obra (Contratista)' },
      { title: 'Aprobó:', role: 'Topografo Interventoria' },
    ].map((f) => (
      <div
        key={f.title}
        style={{
          flex: 1,
          borderTop: `1px solid ${sheet.border}`,
          paddingTop: 8,
          minHeight: 56,
          fontSize: 'var(--cc-xs)',
          color: ui.textMuted,
        }}
      >
        <div style={{ fontWeight: 700, color: ui.text }}>{f.title}</div>
        <div>{f.role}</div>
      </div>
    ))}
  </div>
  </div>
  ) : null

  if (modoSoloLectura) {
    return (
      <div
        data-planilla-tuberia-vista-sicoe
        style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0, padding: isCompact ? 8 : 4 }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <strong id="planilla-tuberia-origen-title" style={{ fontSize: isCompact ? 'var(--cc-base)' : undefined }}>
            {planilla?.nombre || planilla?.tipo || 'Planilla de tubería de origen'}
          </strong>
          <span style={{ color: ui.textMuted, fontSize: 'var(--cc-xs)' }}>
            {planilla?.tipo || '—'}
            {planilla?.estado ? ` · ${planilla.estado}` : ''}
            {version ? ` · v${version}` : ''}
            {' · solo lectura'}
          </span>
        </div>
        {err && <div style={planillaBannerStyle('error', ui)}>{err}</div>}
        {editorContent || (
          <div style={{ ...cardPad, color: ui.textMuted }}>Cargando planilla de origen…</div>
        )}
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div style={{ ...cardPad, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <strong style={{ fontSize: isCompact ? 'var(--cc-base)' : undefined }}>Planillas de Tubería</strong>
        <select
          value={params.tipo}
          disabled={busy || (editorOpen && !!planilla && !editable)}
          onChange={(e) => cambiarTipo(e.target.value)}
          style={tipoSelectStyle}
          title="Tipo de planilla para nueva creación"
        >
          {TIPOS_PLANILLA.map((t) => (
            <option key={t.value} value={t.value}>{t.label}</option>
          ))}
        </select>
        {!editorOpen && puede(permisos, 'crear') && (
          <input
            type="text"
            value={params.nombre}
            disabled={busy}
            placeholder="Nombre (obligatorio)"
            aria-label="Nombre de la nueva planilla"
            onChange={(e) => setParams((p) => ({ ...p, nombre: e.target.value }))}
            style={{
              ...sheet.cellInp,
              minWidth: isCompact ? 140 : 200,
              height: 36,
              padding: '4px 8px',
            }}
          />
        )}
        {puede(permisos, 'crear') && (
          <button type="button" className="cc-topo-touch-btn" style={ui.btnPrimary} disabled={busy || editorOpen} onClick={crear}>
            Nueva planilla
          </button>
        )}
        <button
          type="button"
          className="cc-topo-touch-btn"
          style={ui.btnSecondary}
          disabled={busy}
          onClick={() => cargarLista().catch((e) => setErr(e.message))}
          title="Actualizar listado"
        >
          Actualizar
        </button>
      </div>

      {!editorOpen && err && <div style={planillaBannerStyle('error', ui)}>{err}</div>}
      {!editorOpen && msg && <div style={planillaBannerStyle('success', ui)}>{msg}</div>}

      <div style={{ ...cardPad, minWidth: 0 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 8,
          }}
        >
          <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <div style={{ fontWeight: 700 }}>Planillas del contrato</div>
            {puedeExportar && seleccionCount > 0 && (
              <>
                <span style={{ color: ui.textMuted, fontSize: 'var(--cc-sm)' }}>
                  {seleccionCount} seleccionada{seleccionCount === 1 ? '' : 's'}
                </span>
                <AccionIcono
                  title="Descargar Excel de cada planilla seleccionada (archivo separado)"
                  disabled={busy}
                  onClick={() => exportarSeleccionMasa('excel')}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                    <path d="M8 13h2l4 5h2" />
                    <path d="M16 13h-2l-4 5H8" />
                  </svg>
                </AccionIcono>
                <AccionIcono
                  title="Descargar PDF de cada planilla seleccionada (archivo separado)"
                  disabled={busy}
                  onClick={() => exportarSeleccionMasa('pdf')}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                    <path d="M9 15h6" />
                    <path d="M9 11h6" />
                  </svg>
                </AccionIcono>
              </>
            )}
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--cc-sm)' }}>
            <span style={{ color: ui.textMuted, fontWeight: 500 }}>Tipo</span>
            <select
              value={filtroTipoLista}
              disabled={busy}
              onChange={(e) => setFiltroTipoLista(e.target.value)}
              aria-label="Filtrar planillas por tipo"
              title="Filtrar por Filtro o Alcantarilla"
              style={{
                ...sheet.cellInp,
                height: 32,
                padding: '2px 8px',
                minWidth: 140,
              }}
            >
              <option value="">Todos</option>
              <option value="ALCANTARILLA">Alcantarilla</option>
              <option value="FILTRO">Filtro</option>
            </select>
          </label>
        </div>
        <div
          style={{ ...sheet.sheetWrap, WebkitOverflowScrolling: 'touch', maxWidth: '100%' }}
          className="cc-topo-table-scroll"
        >
          <table style={{ ...sheet.sheetTable, tableLayout: 'auto', minWidth: 920, width: '100%' }}>
            <thead>
              <tr>
                <th style={{ ...thLista, width: 44, textAlign: 'center' }}>
                  <input
                    type="checkbox"
                    checked={todosFiltradosSeleccionados}
                    disabled={busy || !idsFiltrados.length}
                    onChange={toggleSeleccionarTodas}
                    onClick={(e) => e.stopPropagation()}
                    aria-label="Seleccionar todas las planillas visibles"
                    title="Seleccionar todas"
                  />
                </th>
                <th style={{ ...thLista, width: 48, textAlign: 'center' }}>No.</th>
                <th style={thLista}>Nombre Planilla</th>
                <th style={thLista}>Abscisado</th>
                <th style={thLista}>Fecha Creación</th>
                <th style={thLista}>Validación Contratista</th>
                <th style={thLista}>Validación Interventoría</th>
                <th style={thLista}>Reporte asociado</th>
                <th style={thLista}>Acta RPO</th>
                <th style={{ ...thLista, width: 56, textAlign: 'center' }}>Logs</th>
              </tr>
            </thead>
            <tbody>
              {listaFiltrada.map((p, idx) => {
                const sinReporteVigente = planillaListaSinReporteVigente(p)
                const warnRow = sinReporteVigente ? planillaBannerStyle('warn', ui) : null
                const tdFila = sinReporteVigente
                  ? { ...tdLista, background: warnRow.background, color: warnRow.color }
                  : tdLista
                const idKey = String(p.id)
                const seleccionada = idsSeleccionados.has(idKey)
                return (
                <tr
                  key={p.id}
                  onClick={() => !busy && abrir(p.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      if (!busy) abrir(p.id)
                    }
                  }}
                  tabIndex={0}
                  role="button"
                  title={
                    sinReporteVigente
                      ? `Sin reporte vigente en SICOE Obra. Abrir «${p.nombre || p.tipo}»`
                      : `Abrir «${p.nombre || p.tipo}»`
                  }
                  style={{
                    cursor: busy ? 'wait' : 'pointer',
                    ...(sinReporteVigente ? { background: warnRow.background } : null),
                  }}
                >
                  <td
                    style={{ ...tdFila, textAlign: 'center' }}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={seleccionada}
                      disabled={busy}
                      onChange={(e) => toggleSeleccionPlanilla(p.id, e)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`Seleccionar planilla ${p.nombre || p.tipo || idKey}`}
                      title="Seleccionar para descarga"
                    />
                  </td>
                  <td style={{ ...tdFila, textAlign: 'center', fontWeight: 700 }}>{idx + 1}</td>
                  <td style={{ ...tdFila, fontWeight: 600 }}>
                    {p.nombre || p.tipo}
                    <span style={{ display: 'block', fontWeight: 400, fontSize: 'var(--cc-xs)', color: ui.textMuted }}>
                      {p.tipo} · {p.estado}{p.pk_id ? ` · ${p.pk_id}` : ''}
                    </span>
                  </td>
                  <td style={tdFila} title="Abscisado del reporte (o de la cartera si aún no hay reporte)">
                    {etiquetaAbscisadoLista(p)}
                  </td>
                  <td style={tdFila}>{fmtFechaLista(p.created_at)}</td>
                  <td style={tdFila} title={p.nivel1_usuario_nombre || undefined}>
                    {etiquetaValidacionLista(p.nivel1_estado, p.nivel1_fecha)}
                  </td>
                  <td style={tdFila} title={p.nivel2_usuario_nombre || undefined}>
                    {etiquetaValidacionLista(p.nivel2_estado, p.nivel2_fecha)}
                  </td>
                  <td style={tdFila}>{etiquetaReportesAsociadosLista(p)}</td>
                  <td
                    style={tdFila}
                    title="Acta RPO de los registros del reporte vigente en SICOE Obra"
                  >
                    {etiquetaActasRpoLista(p)}
                  </td>
                  <td
                    style={{ ...tdFila, textAlign: 'center' }}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <TopoTrazabilidadButton
                      token={token}
                      theme={ui.t}
                      ui={ui}
                      compact
                      entidadTipo={ENTIDAD_PLANILLA_TUBERIA}
                      entidadId={p.id}
                      titulo={`Planilla tubería · ${p.nombre || p.tipo || p.id}`}
                    />
                  </td>
                </tr>
                )
              })}
              {!lista.length && (
                <tr>
                  <td colSpan={10} style={{ ...tdLista, color: ui.textMuted, textAlign: 'center' }}>
                    Sin planillas aún. Use «Nueva planilla» para crear la primera.
                  </td>
                </tr>
              )}
              {!!lista.length && !listaFiltrada.length && (
                <tr>
                  <td colSpan={10} style={{ ...tdLista, color: ui.textMuted, textAlign: 'center' }}>
                    No hay planillas de este tipo. Cambie el filtro a «Todos» o elija otro tipo.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <OverlayStackProvider zIndex={editorOpen ? 100030 : 0}>
      {editorOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 100030,
            background: ui.t?.overlay || 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: isCompact ? 'stretch' : 'flex-start',
            justifyContent: 'center',
            padding: isCompact ? 0 : 16,
            overflowY: 'auto',
          }}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="planilla-tuberia-editor-title"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: isCompact ? '100%' : 'min(98vw, 1400px)',
              minWidth: 0,
              minHeight: isCompact ? '100%' : undefined,
              maxHeight: isCompact ? '100dvh' : undefined,
              margin: isCompact ? 0 : '24px auto',
              background: ui.card?.background || '#fff',
              borderRadius: isCompact ? 0 : 14,
              border: ui.card?.border || `1px solid ${ui.t?.border || '#e2e8f0'}`,
              boxShadow: ui.t?.shadow || '0 24px 64px rgba(0,0,0,0.25)',
              color: ui.text,
              padding: isCompact ? 12 : 16,
              boxSizing: 'border-box',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              overflowX: 'hidden',
              overflowY: isCompact ? 'auto' : undefined,
              WebkitOverflowScrolling: isCompact ? 'touch' : undefined,
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <button
                type="button"
                className="cc-topo-touch-btn"
                style={ui.btnSecondary}
                disabled={busy}
                onClick={() => volverAlListado()}
                title="Volver al listado de planillas"
              >
                ← Volver al listado
              </button>
              <strong id="planilla-tuberia-editor-title" style={{ fontSize: isCompact ? 'var(--cc-base)' : undefined }}>
                {planilla?.nombre || planilla?.tipo || 'Planilla de Tubería'}
              </strong>
              <select
                value={params.tipo}
                disabled={!!planilla && !editable}
                onChange={(e) => cambiarTipo(e.target.value)}
                style={tipoSelectStyle}
              >
                {TIPOS_PLANILLA.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
              {planilla && (
                <span style={{ color: ui.textMuted, fontSize: 'var(--cc-xs)' }}>
                  Estado: <b>{planilla.estado}</b> · v{version}
                  {planilla.nivel1_estado && planilla.nivel1_estado !== 'No Revisado'
                    ? ` · C:${planilla.nivel1_estado}` : ''}
                  {planilla.nivel2_estado && planilla.nivel2_estado !== 'No Revisado'
                    ? ` · I:${planilla.nivel2_estado}` : ''}
                </span>
              )}
            </div>

            {err && <div style={planillaBannerStyle('error', ui)}>{err}</div>}
            {msg && <div style={planillaBannerStyle('success', ui)}>{msg}</div>}
            {planilla && (
              <PoligonalValidacionPanel
                poligonal={planilla}
                cierre={{ cerrado: sellada, admisible_lineal: true }}
                permisos={permisos}
                usuario={usuario}
                contratoId={contratoId}
                token={token}
                api={api}
                onActualizado={async () => {
                  if (!planilla?.id) return
                  try {
                    aplicarDetalle(await api(`/planillas-tuberia/${planilla.id}`))
                    await cargarLista()
                    setMsg('Validación actualizada.')
                  } catch (e) {
                    setErr(e.message || String(e))
                  }
                }}
                onError={(e) => setErr(e?.message || String(e))}
                validarPathPrefix={`/planillas-tuberia/${planilla.id}`}
                variante="planilla-tuberia"
              />
            )}
            {linksSicoe.length > 0 && (
              <div style={{
                ...planillaBannerStyle('info', ui),
                fontSize: 'var(--cc-sm)', display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center',
              }}>
                <span style={{ fontWeight: 700 }}>Reportes SICOE:</span>
                {linksSicoe.map((l) => (
                  <button
                    key={l.reporte_id}
                    type="button"
                    onClick={() => onAbrirReporteSicoe?.(l.reporte_id, l.numero_reporte)}
                    style={{
                      border: `1px solid ${ui.t?.border || '#93c5fd'}`,
                      background: ui.t?.bgCard || '#fff',
                      borderRadius: 6,
                      padding: '2px 8px',
                      cursor: 'pointer',
                      fontWeight: 700,
                      color: ui.accent,
                    }}
                    title="Abrir carpeta del reporte"
                  >
                    #{l.numero_reporte ?? l.reporte_id}
                  </button>
                ))}
              </div>
            )}
            {alertasTabla?.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {alertasTabla.map((g) => {
                  const isErr = g.prioridad === 'error'
                  const banner = planillaBannerStyle(isErr ? 'error' : 'warn', ui)
                  const conDif = g.filas.some((r) => r.diferencia != null || r.abscisa != null)
                  return (
                    <div
                      key={g.key}
                      style={{
                        ...banner,
                        fontSize: 'var(--cc-sm)',
                      }}
                    >
                      <div style={{ fontWeight: 700, marginBottom: conDif ? 6 : 0 }}>
                        ⚠ {g.msg}{g.detalle ? ` — ${g.detalle}` : ''}
                      </div>
                      {conDif && (
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 'var(--cc-xs)' }}>
                          <thead>
                            <tr>
                              <th style={{ textAlign: 'left', borderBottom: `1px solid ${border}`, padding: '2px 6px' }}>Abscisa</th>
                              <th style={{ textAlign: 'right', borderBottom: `1px solid ${border}`, padding: '2px 6px' }}>Diferencia</th>
                            </tr>
                          </thead>
                          <tbody>
                            {g.filas.map((r, i) => (
                              <tr key={`${g.key}-${i}`}>
                                <td style={{ padding: '2px 6px' }}>{r.abscisa != null ? fmtNDash(r.abscisa, 3) : '—'}</td>
                                <td style={{ padding: '2px 6px', textAlign: 'right' }}>{r.diferencia != null ? fmtNDash(r.diferencia, 4) : '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
              {editorContent || (
                <div style={{ ...cardPad, color: ui.textMuted }}>Cargando planilla…</div>
              )}
            </div>
          </div>
        </div>
      )}

{confirmEliminar && (
        <TopoConfirmModal
          theme={ui.t}
          danger
          titulo={confirmEliminar === 'con_datos' ? 'Eliminar planilla con datos' : 'Eliminar planilla'}
          confirmLabel={busy ? 'Eliminando…' : 'Eliminar'}
          cancelLabel="Cancelar"
          onCancel={() => { if (!busy) setConfirmEliminar(null) }}
          onConfirm={eliminarPlanilla}
          busy={busy}
        >
          {confirmEliminar === 'con_datos' ? (
            <p style={{ margin: 0 }}>
              Esta planilla <strong>ya tiene datos diligenciados en la cartera</strong>.
              Al eliminarla se perderán de forma permanente la cabecera, la cartera,
              los cálculos, las cantidades y los descuentos. Esta acción no se puede deshacer.
            </p>
          ) : (
            <p style={{ margin: 0 }}>
              ¿Eliminar esta planilla vacía? No hay datos de cartera diligenciados.
            </p>
          )}
        </TopoConfirmModal>
      )}

      {pkMapOpen && (
        <BitacoraMaterialUbicacionModal
          t={ui.t}
          token={token}
          contratoId={contratoId}
          pkLabel={params.pk_id || ''}
          costado={params.costado || ''}
          readOnly={!editable}
          zIndex={100050}
          onClose={() => setPkMapOpen(false)}
          onConfirm={(loc) => {
            setParams((p) => ({
              ...p,
              pk_id: loc?.ubicacion_pk || '',
              costado: loc?.ubicacion_costado || '',
            }))
            setPkMapOpen(false)
          }}
        />
      )}

      <PlanillaTuberiaTramoMapaModal
        open={tramoMapOpen}
        onClose={() => setTramoMapOpen(false)}
        theme={ui.t}
        coordsWgs84Inicio={detalle?.coords_wgs84 || null}
        coordsWgs84Fin={detalle?.coords_wgs84_fin || null}
        norteIni={params.norte_abs_inicial}
        esteIni={params.este_abs_inicial}
        norteFin={params.norte_abs_final}
        esteFin={params.este_abs_final}
        titulo={`Tramo${params.nombre ? `: ${params.nombre}` : ''}`}
        contratoId={contratoId}
        token={token}
        pkId={params.pk_id || ''}
        absInicio={absExtremos.absInicio}
        absFinal={absExtremos.absFinal}
      />

      <PlanillaTuberiaCrearReporteModal
        open={crearReporteOpen && puedeVerCrearReporte}
        onClose={() => setCrearReporteOpen(false)}
        contratoId={contratoId}
        token={token}
        planilla={{
          ...(planilla || {}),
          nombre: params.nombre || planilla?.nombre,
          pk_id: params.pk_id,
          costado: params.costado,
        }}
        absInicioDefault={absExtremos.absInicio}
        absFinalDefault={absExtremos.absFinal}
        lineasPreview={lineasReporteSicoe}
        itemsPorLinea={itemsPorLinea}
        logoUrl={usuario?.logo_contratista || null}
        contratoMeta={{
          numero: usuario?.contrato_numero || usuario?.numero_contrato || null,
          nombre: usuario?.contrato_nombre || null,
        }}
        coordsWgs84Inicio={detalle?.coords_wgs84 || null}
        coordsWgs84Fin={detalle?.coords_wgs84_fin || null}
        seedTramoGk={{
          norteIni: params.norte_abs_inicial,
          esteIni: params.este_abs_inicial,
          norteFin: params.norte_abs_final,
          esteFin: params.este_abs_final,
        }}
        onTramoCoordsChange={(seed) => {
          const patch = planillaParamsPatchFromSeed(seed)
          if (!patch) return
          setParams((p) => ({ ...p, ...patch }))
        }}
        ui={{
          text: ui.text,
          textMuted: ui.textMuted,
          border: ui.t?.border || '#e2e8f0',
          inputBg: ui.t?.inputBg || '#fff',
          cardBg: ui.t?.bgCard || '#fff',
          accent: ui.accent,
          accentSoft: ui.accentSoft,
          t: ui.t,
        }}
        apiCrear={async (body) => {
          const res = await api(`/planillas-tuberia/${planilla.id}/crear-reporte-sicoe`, {
            method: 'POST',
            body: JSON.stringify(body),
          })
          return res
        }}
        onCreated={(res) => {
          if (res?.planilla) aplicarDetalle(res.planilla)
          const num = res?.numero_reporte
          setMsg(num != null
            ? `Reporte SICOE #${num} creado con ${res?.n_registros || 0} registro(s) en Ítem/Registros.`
            : 'Reporte SICOE creado.')
          if (res?.reporte_id != null) {
            notifyPlanillaTopoGrillaChanged({
              contratoId,
              reporteIds: [res.reporte_id],
              tiene: true,
            })
          }
          notifyPlanillaTuberiaAlerta(contratoId)
          if (res?.reporte_id != null && typeof onAbrirReporteSicoe === 'function') {
            onAbrirReporteSicoe(res.reporte_id, res.numero_reporte)
          }
        }}
      />

      <PlanillaTuberiaAsociarReporteModal
        open={asociarReporteOpen && puedeVerCrearReporte}
        onClose={() => setAsociarReporteOpen(false)}
        contratoId={contratoId}
        token={token}
        planilla={{
          ...(planilla || {}),
          nombre: params.nombre || planilla?.nombre,
          pk_id: params.pk_id,
          costado: params.costado,
        }}
        absInicioDefault={absExtremos.absInicio}
        absFinalDefault={absExtremos.absFinal}
        lineasPreview={lineasReporteSicoe}
        logoUrl={usuario?.logo_contratista || null}
        contratoMeta={{
          numero: usuario?.contrato_numero || usuario?.numero_contrato || null,
          nombre: usuario?.contrato_nombre || null,
        }}
        coordsWgs84Inicio={detalle?.coords_wgs84 || null}
        coordsWgs84Fin={detalle?.coords_wgs84_fin || null}
        seedTramoGk={{
          norteIni: params.norte_abs_inicial,
          esteIni: params.este_abs_inicial,
          norteFin: params.norte_abs_final,
          esteFin: params.este_abs_final,
        }}
        onTramoCoordsChange={(seed) => {
          const patch = planillaParamsPatchFromSeed(seed)
          if (!patch) return
          setParams((p) => ({ ...p, ...patch }))
        }}
        ui={{
          text: ui.text,
          textMuted: ui.textMuted,
          border: ui.t?.border || '#e2e8f0',
          inputBg: ui.t?.inputBg || '#fff',
          cardBg: ui.t?.bgCard || '#fff',
          accent: ui.accent,
          accentSoft: ui.accentSoft,
          t: ui.t,
        }}
        apiAsociar={async (body) => {
          const res = await api(`/planillas-tuberia/${planilla.id}/asociar-reporte-sicoe`, {
            method: 'POST',
            body: JSON.stringify(body),
          })
          return res
        }}
        onAsociado={(res) => {
          if (res?.planilla) aplicarDetalle(res.planilla)
          const num = res?.numero_reporte
          const nCre = Number(res?.n_registros_creados || 0)
          const extra = nCre > 0
            ? `; ${nCre} registro(s) creados en Sin Asignar Ítem`
            : ''
          setMsg(num != null
            ? `Planilla asociada al reporte SICOE #${num} (coords/fotos/gráfico actualizados${extra}).`
            : 'Planilla asociada al reporte SICOE.')
          if (res?.reporte_id != null) {
            notifyPlanillaTopoGrillaChanged({
              contratoId,
              reporteIds: [res.reporte_id],
              tiene: true,
            })
          }
          notifyPlanillaTuberiaAlerta(contratoId)
          if (res?.reporte_id != null && typeof onAbrirReporteSicoe === 'function') {
            onAbrirReporteSicoe(res.reporte_id, res.numero_reporte)
          }
        }}
      />

      </OverlayStackProvider>
    </div>
  )
}
