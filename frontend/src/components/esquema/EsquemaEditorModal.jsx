import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStackedOverlayZ } from '../overlayStack'
import {
  SICOE_HERRAMIENTA_POPUP_Z,
  SICOE_HERRAMIENTA_Z,
} from '../../modules/sicoe-obra/sicoeZIndex'
import {
  applyHatchToEntity,
  createHatchRegionFromClick,
  drawHatchRegion,
  makeHatchPattern,
  polylineClosedForHatch,
  preloadHatchRegions,
  resolveHatchTarget,
} from './esquemaHatch'
import {
  BOX_TOOLS,
  LINE_TOOLS,
  applyResizeHandle,
  applySoftOrtho,
  applySoftOrthoAngle,
  arrowHeadLength,
  clampZoom,
  ESQUEMA_CONTEXT_SIDEBAR_W,
  DEFAULT_COTA_OFFSET,
  degToRad,
  cursorForHandle,
  drawDotGrid,
  drawMoveGuide,
  drawNorthIndicator,
  drawResizeHandles,
  drawRotatePivot,
  drawSelectionMarquee,
  drawSnapMarker,
  drawTransformHandles,
  ellipseFromCenter,
  findSnap,
  snapMoveDelta,
  closedPathLengthWorld,
  formatMeters,
  gridStepWorld,
  nearestResizeHandle,
  objectLocalPoint,
  hitResizeHandle,
  hitTransformHandle,
  metersToWorld,
  objectBoundsOf,
  radToDeg,
  parseDynMeasure,
  polarFromFields,
  applyPolyFieldKey,
  nodeMarkerWorldRadius,
  parsePositive,
  pointAtDistance,
  pointAtPolar,
  snapResizePoint,
  resizeAnchorPoint,
  repositionCota,
  rotateSelectionAroundPivot,
  polylineDraftPreview,
  rotateObjectAroundPivot,
  rotatePointAround,
  snapClickKeepsSelection,
  scaleObjectUniform,
  selectIdsInDrag,
  snapThresholdWorld,
  solidSnapThresholdWorld,
  worldToMeters,
} from './esquemaGeometry'
import { finalizeJoinSequence, joinIntersectingLines, materializeJoinAsClosedPolygon, buildJoinPolygonDraft } from './esquemaJoin'
import { arrayPolar, arrayRectangular, mirrorObject } from './esquemaTransform'
import { parseCoordFile, topoToWorld, coordOriginFromRows } from './esquemaCoords'
import {
  accionDibujarNodosPorTipo,
  buildLineasSentidoEje,
  buildLineasUniendoNodos,
  buildNodosFromParsedCoords,
  mensajeNodoInexistente,
  parseCoordRowsForCanvas,
  redensifySentidoEjeObjects,
  resolveNodoPorNumero,
} from './esquemaApplyCoordRows.js'
import { DIBUJO_TIPOS } from '../../modules/sicoe-obra/sicoeDibujoTipos.js'
import {
  drawSolid3d,
  drawSolids3dLayered,
  dropSolidsForEntities,
  extrudeClosedEntity,
  formatVolumeM3,
  hitSolidAtView,
  inferFaceDepthForExtrude,
  isClosedDrawableEntity,
  closedEntityToContour,
  pickSubtractBase,
  refreshSolidFromSourceEntity,
  CUT_SOLID_MSG,
  cutLineEndpointsFromEntity,
  sliceSolidByViewLine,
  solidOsnapPoints,
  solidForSourceEntity,
  solidThicknessAlongViewM,
  solidVolumeM3,
  solidXyBounds,
  snapSolidMoveDelta,
  sourceEntityIdsOfSolids,
  subtractSolids,
  syncSolidsWithEntities,
  translateSolidInView,
  uniteSolids,
  updateExtrudedSolid,
  solidCanEditExtrusion,
  repairClosedDrawableObjects,
  repairSolids3dFootprints,
} from './esquema3dSolids'
import {
  initialCotasFromSolid,
  resolveExtrudeSelection,
} from './esquemaExtrudeSelection'
import { filterObjectsFor3dDraw } from './esquema3dEntityUnity'
import {
  applyWorldDeltaToEntity,
  canvasDeltaToWorldMove,
  canvasToWorldOnViewPlane,
  editorCanvasFill,
  extrudeModeForView,
  isEsquema3dDrawView,
  isEsquema3dIsoView,
  normalizeViewId,
  orbitAnglesForView,
  projectEntityToView,
  solidsViewCamera,
  ESQUEMA_3D_VIEWS,
} from './esquema3dViews'
import { adoptNativeTitlesInTree } from '../ccTooltipTheme.js'
import {
  Esquema3dExtrudePopup,
  Esquema3dSolevarPanel,
  Esquema3dViewToolbar,
  Esquema3dVolumeHint,
  EsquemaSolidExtrudeFields,
} from './esquema3dUi'
import { EsquemaPipeLibraryPopup, EsquemaPipeParamsPopup } from './esquema3dPipeUi.jsx'
import {
  applyPipeAutoConnect,
  buildPipeTemplateSolid,
  isPipeTemplateSolid,
  proposePipeAutoConnect,
  shiftPipeTemplateEnds,
  updatePipeTemplateSolid,
} from './esquema3dPipeTemplates.js'
import {
  SOLID_TEXTURE_CATALOG,
  SOLID_TEXTURE_NONE,
  normalizeSolidTextureId,
  solidTextureThumbnailDataUrl,
} from './esquema3dTextures.js'
import { esquemaIconBtnStyle, esquemaIconSvgProps } from './esquemaUiTypography.js'
import {
  apexPointFromEntity,
  describeContourForSolevar,
  isApexEntity,
  loftBetweenContours,
  loftPyramidOrCone,
} from './esquema3dLoft'
import {
  createVolumeCalc,
  freezeCalcSnapshot,
  volumeCalcsHaveUnnamed,
} from './esquema3dCalc'
import { buildCalcAdjuntos } from './esquema3dCalcExport'
import { Esquema3dCalcPanel } from './esquema3dCalcPanel'
import { EsquemaDespiecePanel } from './esquemaDespiecePanel'
import {
  PARRILLA_MSG,
  buildBarsFromStart,
  buildParrillaViewsFromBars,
  despieceParrillaBoundsWorld,
  drawDespieceParrillaObject,
  prepareParrillaQueue,
  recordLastByUbic,
  resolveContinueStart,
  serializeParrillaDraw,
  worldToMetersPoint,
} from './esquemaDespieceParrilla.js'
import {
  ACERO_SOLIDO_MSG,
  buildAceroSolidoLink,
  buildDistributedBars3d,
  buildLongitudinalBarsFromPoints,
  collectAceroBarsFromSchedules,
  drawAceroSolidoBars,
  polylineOutsideSolid,
  polylineToSegmentedSegments,
  recalcAceroSolidoPosition,
} from './esquemaDespieceAceroSolido.js'
import { VARILLA_SEGMENTOS_ID } from './esquemaDespieceSegmented.js'
import { buildDespieceAdjuntos } from './esquemaDespieceExport'
import { despieceSchedulesIncomplete, parseNum } from './esquemaDespiece.js'
import { EsquemaContextSidebar, EsquemaSidebarSection } from './esquemaContextSidebar'
import { EsquemaToolbarHoverTips } from './esquemaToolbarHoverTips'
import { useClaraViewport } from '../../useClaraViewport.js'
import {
  isEsquemaPhoneViewport,
  phoneModalOuterSize,
  phoneSheetHeightPx,
} from './esquemaMobileLayout'
import {
  applyEsquemaModalResizeDelta,
  ESQUEMA_MODAL_RESIZE_EDGES,
  esquemaModalResizeCursor,
  esquemaModalViewportBudget,
  resolveEsquemaModalLayout,
  writeEsquemaModalSizePref,
} from './esquemaModalResize'
import { EsquemaPhoneBottomSheet } from './EsquemaPhoneBottomSheet.jsx'
import { EsquemaPhoneToolbar } from './EsquemaPhoneToolbar.jsx'
import {
  buildEsquemaDraftSnapshot,
  esquemaDraftClear,
  esquemaDraftKey,
  esquemaDraftLoad,
  esquemaDraftSave,
  getEsquemaDraftUserId,
} from './esquemaDraft'
import { esEsquemaUsuarioDesarrollador } from './esquemaAuth.js'
import { EsquemaCloseConfirmPopup, EsquemaDraftNoticePopup } from './esquemaDraftUi'
import {
  markEsquemaEditorClosed,
  markEsquemaEditorOpened,
} from './esquemaEditorLifecycle'
import { uploadEsquemaAsset } from './esquemaAssetsApi.js'
import CcTipChrome from '../CcTipChrome'
import { gkBogotaToWgs84, wgs84ToGkBogota } from '../../utils/epsg3116.js'
import {
  deleteLibraryItem,
  instantiateLibraryItem,
  loadLibrary,
  packLibraryBlock,
  resolveContratoId,
  saveLibraryItem,
} from './esquemaLibrary'
import {
  formatLibraryMeasuresLabel,
  instantiateLibraryItemAtRealScale,
  isScaleLockedBloque,
  measuresFromObjects,
  syncSceneBloquesToLibrary,
} from './esquemaLibraryScale'
import {
  applyLibraryItemToSelectedNodes,
  libraryInsertMode,
  selectedNodesFromSelection,
} from './esquemaLibraryInsert'
import CcModalBrandHeader from '../CcModalBrandHeader'
import {
  composeEsquemaExport,
  esquemaSnapshotTieneMemoria,
  isEsquemaPngDataUrl,
  resolveEsquemaExportView3d,
  sceneExportBounds,
  solidsExportBounds,
} from './esquemaExport'
import { composeEsquemaPdf } from './esquemaExportPdf'
import { composeEsquemaDxf, esquemaDxfToDataUri } from './esquemaExportDxf'
import { presentEsquemaExportPopup } from './esquemaExportHost'
import { filterEsquemaRegistroAdjuntos } from './esquemaRegistroAdjuntos'
import {
  normalizeEsquemaScene,
  migrateEsquemaSceneToCurrent,
} from './esquemaScenePersist'
import {
  fingerprintEsquemaScene,
  shouldSkipEsquemaRegen,
} from './esquemaSceneFingerprint.js'
import {
  completeEsquemaRenderJob,
  enqueueEsquemaRenderJob,
  ESQUEMA_SAVE_CONTROL_BUDGET_MS,
  startEsquemaBgJob,
} from './esquemaBackgroundSave.js'
import { generarEsquemaIa, fetchEsquemaIaUso } from './esquemaIaApi'
import {
  hydrateIaObjects,
  IA_MAX_USOS,
  iaBlocked,
  iaHasScene,
  iaRemainingHoy,
  readLocalIaUsos,
  sceneForIa,
  writeLocalIaUsos,
} from './esquemaIa'
import { canReorderZOrder, partitionBackgroundFirst, reorderZOrder } from './esquemaZOrder'
import { canOffsetEntity, offsetEntity, signedOffsetDistance } from './esquemaOffset'
import {
  cotaText,
  createCota,
  createCotaAngle,
  createCotaDiametro,
  createCotaFromSegments,
  createCotaRadio,
  drawCota,
} from './esquemaCota'
import {
  createCota3d,
  isCota3d,
  projectCota3dForView,
  snapHasWorld3d,
  syncBoundCotas3d,
} from './esquemaCota3d'
import { createAreaLabelFromClick, drawAreaLabel } from './esquemaArea'
import { esquemaEntityInk, esquemaUiTheme, resolveEsquemaUi } from './esquemaTheme'
import {
  LINE_STYLE_OPTIONS,
  LINE_STYLE_CONTINUA,
  normalizeLineStyle,
  strokeStyledPolyline,
  strokeStyledSegment,
  applyClosedStrokeStyle,
  lineDashForStyle,
} from './esquemaLineStyle'
import { imagenDesdePasteEvent, imagenDesdeClipboard } from '../../modules/presupuesto/pptoPasteImage'
import { scaleSceneByImageReference } from './esquemaImageScale'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { crearMapboxMapSeguro } from '../../mapboxSafe'
import {
  SICOE_MAPA_VISTAS_CALLE,
  applySicoeBasemapTerrain,
  normalizarVistaBasemap,
  sicoeBasemapLabel,
  sicoeBasemapStyleUrl,
} from '../../modules/sicoe-obra/sicoeMapaBasemap'
import {
  appendCoordRowDesdePlano,
  redondearCoordGaussDesdePlano,
} from '../../modules/sicoe-obra/sicoeDibujoCoordsPortada'
import {
  ESQUEMA_MAPA_CENTER_DEFAULT,
  ESQUEMA_MAPA_ZOOM_CON_UBICACION,
  ESQUEMA_MAPA_ZOOM_DEFAULT,
  captureMapAreaToDataUrl,
  geoSpanMetersFromLngLatCorners,
  mapCssRectToLngLatCorners,
  normalizePrintAreaRect,
  printAreaToScaledWorldRect,
  printAreaToWorldRect,
} from './esquemaMapaCapture'
import {
  lngLatToCanvasWorld,
  canvasWorldToLngLat,
  gkToCanvasWorld,
  mapCenterAsGeoOrigin,
  mapRelativeZoomPercent,
  mapZoomAfterVisualFactor,
  reprojectSceneObjectsToMap,
  syncCanvasTransformToMap,
  visualZoomStillResponsive,
} from './esquemaMapaSync'
import {
  ESQUEMA_MAPA_NORTH_BEARING,
  ESQUEMA_MAPA_PK_FILL,
  applyEsquemaPkSelectionStyle,
  buildEsquemaPlanoFc,
  ensureEsquemaPkLayers,
  ensureEsquemaTramoLayers,
  featurePkId,
  fitEsquemaMapCamera,
  normalizeMapContext,
  queryPkYAbscisaEnPunto,
} from './esquemaMapaPkLayers'
import {
  bindEsquemaDibujoReferenciasClick,
  buildDibujoReferenciasFeatureCollection,
  ensureEsquemaDibujoReferenciasLayers,
  queryDibujoReferenciaAtPoint,
} from './esquemaDibujoReferencias'
import { API_BASE } from '../../apiBase'
import { getContratoPlanoGeojson } from '../../contratoPlanoGeojsonCache'
import { formatCOP } from '../../utils/formatCOP'
import { descByItemFromRef } from '../../modules/sicoe-obra/sicoeDibujoRefItemDesc.js'
import { resolveHuellaMapOrigin } from '../../modules/sicoe-obra/sicoeDibujoHuellaOrigin.js'

const HATCHES = [
  { id: 0, label: 'Diagonal /' },
  { id: 1, label: 'Diagonal \\' },
  { id: 2, label: 'Cruzado' },
  { id: 3, label: 'Puntos' },
  { id: 4, label: 'Horizontal' },
  { id: 5, label: 'Sólido' },
  { id: 6, label: 'Ladrillo (tabique)' },
  { id: 7, label: 'Césped' },
]

const TOOL_GROUPS = [
  {
    id: 'vista',
    tools: [
      { id: 'seleccion', label: 'Selección / mover', Icon: IconSeleccion },
      { id: 'paneo', label: 'Paneo', Icon: IconPaneo },
      { id: 'zoom-extendido', label: 'Zoom extendido', Icon: IconZoomExtendido },
      { id: 'zoom-ventana', label: 'Zoom ventana', Icon: IconZoomVentana },
    ],
  },
  {
    id: 'dibujo',
    tools: [
      { id: 'lapiz', label: 'Lápiz', Icon: IconLapiz },
      { id: 'linea', label: 'Línea', Icon: IconLinea },
      { id: 'polilinea', label: 'Polilínea', Icon: IconPolilinea },
      { id: 'flecha', label: 'Flecha', Icon: IconFlecha },
      { id: 'rect', label: 'Rectángulo', Icon: IconRect },
      { id: 'elipse', label: 'Círculo / elipse (desde el centro)', Icon: IconElipse },
      { id: 'triangulo', label: 'Triángulo', Icon: IconTriangulo },
      { id: 'nodo', label: 'Nodo', Icon: IconNodo },
      { id: 'unir-nodos', label: 'Unir nodos por número', Icon: IconUnirNodos },
    ],
  },
  {
    id: 'anotacion',
    tools: [
      { id: 'texto', label: 'Texto', Icon: IconTexto },
      { id: 'tabla', label: 'Tabla', Icon: IconTabla },
      { id: 'hatch', label: 'Relleno hatch (región)', Icon: IconHatch },
      { id: 'cota', label: 'Acotado', Icon: IconCota },
    ],
  },
  {
    id: 'edicion',
    tools: [
      { id: 'girar-escalar', label: 'Girar y escalar', Icon: IconGirarEscalar },
      { id: 'espejo', label: 'Espejo (eje de reflexión)', Icon: IconEspejo },
      { id: 'matriz', label: 'Matriz (rectangular o polar)', Icon: IconMatriz },
      { id: 'offset', label: 'Offset / equidistancia', Icon: IconOffset },
      { id: 'escalar-imagen', label: 'Escalar imagen (distancia real)', Icon: IconEscalarImagen },
      { id: 'borrador', label: 'Borrador', Icon: IconBorrador },
    ],
  },
]

function createTablaAt(x, y, rows = 2, cols = 3, color) {
  const r = Math.max(1, Math.min(20, rows))
  const c = Math.max(1, Math.min(12, cols))
  return {
    id: uid(),
    type: 'tabla',
    x,
    y,
    cellW: 78,
    cellH: 30,
    rows: r,
    cols: c,
    cells: Array.from({ length: r }, () => Array.from({ length: c }, () => '')),
    color: color || undefined,
    rotation: 0,
  }
}

/** Caja de texto libre sobre el lienzo (edición vía overlay HTML nativo). */
function createTextoAt(x, y, color) {
  return {
    id: uid(),
    type: 'texto',
    x,
    y,
    w: 180,
    h: 56,
    text: '',
    color: color || undefined,
    fontSize: 'var(--cc-body)',
    rotation: 0,
  }
}

function tablaSize(obj) {
  const cols = Math.max(1, obj.cols || (obj.cells?.[0]?.length) || 1)
  const rows = Math.max(1, obj.rows || (obj.cells?.length) || 1)
  const cellW = obj.cellW || 78
  const cellH = obj.cellH || 30
  return { w: cols * cellW, h: rows * cellH, cols, rows, cellW, cellH }
}

function resizeTablaObj(obj, dRows, dCols) {
  const { rows, cols, cellW, cellH } = tablaSize(obj)
  const nextRows = Math.max(1, Math.min(20, rows + dRows))
  const nextCols = Math.max(1, Math.min(12, cols + dCols))
  const cells = []
  for (let i = 0; i < nextRows; i += 1) {
    const row = []
    for (let j = 0; j < nextCols; j += 1) {
      row.push(obj.cells?.[i]?.[j] ?? '')
    }
    cells.push(row)
  }
  return { ...obj, rows: nextRows, cols: nextCols, cellW, cellH, cells }
}

const SHAPE_TOOLS = new Set(['linea', 'flecha', 'rect', 'elipse', 'triangulo'])
const TWO_POINT_TOOLS = new Set([...SHAPE_TOOLS, 'cota'])
const PATH_TYPES = new Set(['stroke', 'polilinea'])

function uid() {
  return `o${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
}

function dist(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

function segmentFromEntity(obj, p) {
  if (!obj) return null
  if (obj.type === 'linea' || obj.type === 'flecha') {
    return { a: { x: obj.x1, y: obj.y1 }, b: { x: obj.x2, y: obj.y2 } }
  }
  if (obj.type === 'polilinea' || obj.type === 'stroke') {
    const pts = obj.points || []
    let best = null
    let bestD = Infinity
    const edgeCount = obj.closed && pts.length >= 3 ? pts.length : Math.max(0, pts.length - 1)
    for (let i = 0; i < edgeCount; i += 1) {
      const a = pts[i]
      const b = pts[(i + 1) % pts.length]
      if (!a || !b) continue
      const dx = b.x - a.x
      const dy = b.y - a.y
      const len2 = dx * dx + dy * dy
      let t = len2 < 1e-9 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2
      t = Math.max(0, Math.min(1, t))
      const foot = { x: a.x + dx * t, y: a.y + dy * t }
      const d = Math.hypot(p.x - foot.x, p.y - foot.y)
      if (d < bestD) {
        bestD = d
        best = { a: { ...a }, b: { ...b } }
      }
    }
    return best
  }
  return null
}

function cloneScene(objs) {
  return JSON.parse(JSON.stringify(objs || []))
}

/**
 * Editor vectorial de esquema: undo, mover/rotar, hatch, medidas editables al crear.
 */
function renumberCoordRows(rows) {
  return (rows || []).map((r, i) => ({ ...(r || {}), num: String(i + 1) }))
}

const WIDTH_TYPES = new Set(['linea', 'flecha', 'rect', 'elipse', 'triangulo', 'stroke', 'polilinea', 'cota'])
const LINE_STYLE_TYPES = new Set(['linea', 'flecha', 'rect', 'elipse', 'triangulo', 'stroke', 'polilinea'])

export default function EsquemaEditorModal({
  t,
  title = 'Crear esquema',
  /**
   * Nombre del esquema (lista / galería). Prefija el popup «Título del esquema»
   * y se guarda en extras.title. Independiente del título de ventana del modal.
   */
  esquemaNombre = '',
  initialDataUri = null,
  contratoId: contratoIdProp = null,
  iaDoc = null,
  /** Ubicación / PK del reporte asociado: { lat, lng, pkId?, absInicio?, absFinal?, tramoInicio?, tramoFin? }. */
  mapLocation = null,
  /** Semilla de tramo Magna GK: { norteIni, esteIni, norteFin, esteFin }. Dibuja nodos Inicio/Fin + flecha. */
  seedTramo = null,
  /** Si true, activa el mapa al abrir (p. ej. flujo Crear reporte planilla tubería). */
  autoActivateMap = false,
  /**
   * Modo huella SicoeObra: guardar geometrías georreferenciadas (no exige área de impresión PNG).
   * No altera el flujo de galería de gráficos.
   */
  huellaMode = false,
  /** Tipo de dibujo del reporte: nodo | linea | poligono (solo huellaMode). */
  huellaDibujoTipo = 'poligono',
  /** Cambia el tipo de dibujo desde el panel compacto (huellaMode). */
  onHuellaDibujoTipoChange = null,
  /** Cantidad de dibujos de referencia (indicador en panel compacto). */
  referenciasCount = 0,
  /** Escena previa (objetos) al reabrir un dibujo de reporte. */
  initialSceneObjects = null,
  /**
   * Filas iniciales de la tabla de coordenadas (p. ej. puntos de la portada del reporte).
   * Se recargan al abrir; si la portada no tiene puntos, la tabla queda vacía.
   */
  initialCoordRows = null,
  /**
   * Origen geográfico guardado (dibujo_escena.origin_lnglat) al reabrir Editar dibujo.
   * Si hay nodos con N/E, el ancla Gauss de la escena tiene prioridad.
   */
  initialOriginLngLat = null,
  /** Escena completa previa (para recuperar origen / metadatos en huellaMode). */
  initialDibujoEscena = null,
  /**
   * Snapshot editable guardado con el PNG (C-OUT-09). Si viene, se restaura
   * el dibujo completo al abrir (prioridad sobre initialDataUri / borrador).
   */
  initialSceneSnapshot = null,
  /** ({ objects, originLngLat }) => Promise — solo en huellaMode. */
  onSaveHuella = null,
  /**
   * Dibujos de otros reportes (mismos ítems) como capa de solo lectura en el mapa.
   * Array de { reporte_id, numero_reporte, items, costo_directo, dibujo_geojson }.
   */
  referenciaDibujos = null,
  /** (info) => void — clic en un dibujo de referencia. */
  onReferenciaClick = null,
  /** Datos del panel de referencia (otro reporte) — solo huellaMode / barra lateral. */
  referenciaPanelInfo = null,
  /** Cierra el panel de referencia embebido. */
  onReferenciaPanelClose = null,
  /**
   * Clave de borrador (opcional). Si no se pasa, se deriva de draftModule + draftEntityId.
   * Solo el usuario creador puede leer/editar el borrador.
   */
  draftKey: draftKeyProp = null,
  /** Módulo lógico para la clave de borrador (bitacora, acta_idea, sicoe_registro, …). */
  draftModule = null,
  /** Identificador de entidad en el módulo (entradaId, registroId, …). */
  draftEntityId = null,
  /**
   * Si true, no muestra el popup Exportar aquí: el caller lo hace después
   * (p. ej. SicoeObra tras el popup de asignación de esquemas).
   */
  deferExportPopup = false,
  /**
   * PDF/DXF listos en segundo plano tras Guardar (C-OUT-20).
   * El host (p. ej. SicoeObra con deferExportPopup) puede mostrar Exportar / Archivos.
   */
  onExportsReady = null,
  /**
   * Z-index preferido del overlay (portal a body). Si hay OverlayStackProvider
   * padre (popup que abrió el esquema), queda automáticamente por encima.
   */
  zIndex: zIndexProp = null,
  onSave,
  onClose,
}) {
  const overlayZ = useStackedOverlayZ(
    zIndexProp != null ? zIndexProp : SICOE_HERRAMIENTA_Z,
  )
  const mapCtx = useMemo(() => normalizeMapContext(mapLocation), [mapLocation])
  /**
   * Tipo de dibujo por coordenadas (nodo | linea | poligono).
   * En SicoeObra (huellaMode) lo controla el padre; en el resto de módulos es local.
   * Referencias / sync portada / color por ítem siguen solo en huellaMode.
   */
  const [localDibujoTipo, setLocalDibujoTipo] = useState('nodo')
  const effectiveDibujoTipo = huellaMode
    ? (huellaDibujoTipo || 'poligono')
    : localDibujoTipo
  const dibujoTipoRef = useRef(effectiveDibujoTipo)
  dibujoTipoRef.current = effectiveDibujoTipo
  /** @deprecated alias — mismo ref que dibujoTipoRef (compat. huella). */
  const huellaTipoRef = dibujoTipoRef

  const setEffectiveDibujoTipo = (next) => {
    const t = String(next || 'nodo').toLowerCase()
    const normalized = (t === 'linea' || t === 'poligono' || t === 'nodo') ? t : 'nodo'
    if (huellaMode && typeof onHuellaDibujoTipoChange === 'function') {
      onHuellaDibujoTipoChange(normalized)
      return
    }
    setLocalDibujoTipo(normalized)
  }

  const authToken = useMemo(() => {
    try {
      return localStorage.getItem('cc_token') || sessionStorage.getItem('cc_token') || ''
    } catch {
      return ''
    }
  }, [])
  const canvasRef = useRef(null)
  const wrapRef = useRef(null)
  const mapHostRef = useRef(null)
  const mapRef = useRef(null)
  const mapActiveRef = useRef(false)
  const printAreaSelectingRef = useRef(false)
  const printAreaDraftRef = useRef(null)
  const objectsRef = useRef([])
  const historyRef = useRef([])
  const redoRef = useRef([])
  const drawing = useRef(false)
  const startPt = useRef(null)
  const lastPt = useRef(null)
  const draftRef = useRef(null)
  const dragRef = useRef(null) // { id, mode: 'move'|'rotate'|'resize', handle?, ox, oy, ... }
  const panRef = useRef({ x: 0, y: 0 })
  const zoomRef = useRef(1)
  const panDragRef = useRef(null)
  const ui = useMemo(() => esquemaUiTheme(t), [t])
  const themeRef = useRef(ui)
  themeRef.current = ui
  const prevInkRef = useRef(ui.ink)
  const toolRef = useRef('lapiz')
  const colorRef = useRef(ui.ink)
  const widthRef = useRef(3)
  const lineStyleRef = useRef(LINE_STYLE_CONTINUA)
  const hatchRef = useRef(0)
  const measureWRef = useRef('')
  const measureHRef = useRef('')
  const pointersRef = useRef(new Map()) // pointerId → { x, y } (pantalla, para pellizco)
  const pinchRef = useRef(null) // { dist0, zoom0, midX, midY, pan0 }
  const snapRef = useRef(null) // { x, y, kind, guide? }
  const clipboardRef = useRef(null)
  const copySelectedRef = useRef(() => false)
  const pasteClipboardRef = useRef(() => false)
  const pasteImageFromFileRef = useRef(async () => false)
  const pasteGuardRef = useRef(0)
  const deleteSelectedRef = useRef(() => false)
  const escapeActionRef = useRef(() => false)
  const enterActionRef = useRef(() => false)
  // Medida solo restringe el trazo si el usuario la digitó (no al sincronizar desde selección)
  const measureArmedRef = useRef(false)
  const dynBufferRef = useRef('')
  const polyDistRef = useRef('')
  const polyAngRef = useRef('')
  const polyFieldRef = useRef('dist')
  const lastScreenRef = useRef({ x: 24, y: 24 })
  const moveGuideRef = useRef(null)
  const joinSeqRef = useRef([])
  const pendingInsertRef = useRef(null)
  const coordOriginRef = useRef({ este0: 0, norte0: 0 })
  const coordFileRef = useRef(null)
  const contratoId = resolveContratoId(contratoIdProp)
  const iaAmbito = String(iaDoc?.ambito || 'general')
  const iaKey = String(iaDoc?.docKey || `contrato-${contratoId || 'local'}`)

  const [tool, setTool] = useState('lapiz')
  const [color, setColor] = useState(ui.ink)
  const [width, setWidth] = useState(3)
  const [lineStyle, setLineStyle] = useState(LINE_STYLE_CONTINUA)
  const [hatch, setHatch] = useState(0)
  const [measureW, setMeasureW] = useState('')
  const [measureH, setMeasureH] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [selectedIds, setSelectedIds] = useState([])
  const [liveMeasure, setLiveMeasure] = useState('')
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [panTick, setPanTick] = useState(0)
  const [zoomPct, setZoomPct] = useState(100)
  const [hoverCursor, setHoverCursor] = useState(null)
  const [hasClipboard, setHasClipboard] = useState(false)
  const [measureArmed, setMeasureArmed] = useState(false)
  const [dynHud, setDynHud] = useState({ text: '', typing: false, x: 24, y: 24 })
  const [polyHud, setPolyHud] = useState({
    dist: '',
    ang: '',
    field: 'dist',
    typing: false,
    liveDist: '',
    liveAng: '',
    x: 24,
    y: 24,
    visible: false,
  })
  const [coordRows, setCoordRows] = useState([])
  const coordRowsRef = useRef([])
  coordRowsRef.current = coordRows
  // Abierto por defecto: la herramienta de coords debe verse en el panel (todos los módulos).
  const [coordPanelOpen, setCoordPanelOpen] = useState(true)
  /** Agregar nodos tocando el plano → filas Gauss en la tabla. */
  const [pickNodoFromMap, setPickNodoFromMap] = useState(false)
  const pickNodoFromMapRef = useRef(false)
  pickNodoFromMapRef.current = pickNodoFromMap
  /** Pendiente confirmar «En sentido del eje» al dibujar tipo Línea. */
  const [sentidoEjePrompt, setSentidoEjePrompt] = useState(false)
  const pendingDrawRowsRef = useRef(null)
  /** Preferencia «sentido del eje» para polígono (se aplica al cerrar la secuencia). */
  const poligonoSentidoEjeRef = useRef(false)
  const [savePrompt, setSavePrompt] = useState(null)
  const [joinSeq, setJoinSeq] = useState([])
  const [libOpen, setLibOpen] = useState(false)
  const [libItems, setLibItems] = useState([])
  const [insertHint, setInsertHint] = useState('')
  const [libNamePrompt, setLibNamePrompt] = useState(null)
  const [libNotice, setLibNotice] = useState('')
  // Cambiar de herramienta desactiva el modo «nodo desde el plano».
  useEffect(() => {
    if (!pickNodoFromMapRef.current) return undefined
    setPickNodoFromMap(false)
    setToolHint('')
    return undefined
  }, [tool])

  const [iaPrompt, setIaPrompt] = useState(null)
  const [iaUsos, setIaUsos] = useState(0)
  const [iaBusy, setIaBusy] = useState(false)
  const [iaError, setIaError] = useState('')
  const [selectMode, setSelectMode] = useState('mover')
  const [rotatePivot, setRotatePivot] = useState(null)
  const [toolHint, setToolHint] = useState('')
  const [scaleImgDraft, setScaleImgDraft] = useState(null) // { imageId, p1?, p2? }
  const [scaleImgPrompt, setScaleImgPrompt] = useState(null) // { imageId, p1, p2, meters }
  const [mirrorPrompt, setMirrorPrompt] = useState(null)
  const [arrayMode, setArrayMode] = useState('rect')
  const [arrayRows, setArrayRows] = useState('2')
  const [arrayCols, setArrayCols] = useState('3')
  const [arrayDx, setArrayDx] = useState('1')
  const [arrayDy, setArrayDy] = useState('1')
  const [arrayCount, setArrayCount] = useState('4')
  const [arrayAngle, setArrayAngle] = useState('360')
  const [cotaMode, setCotaMode] = useState('linear')
  const [mapActive, setMapActive] = useState(false)
  const [mapOpacity, setMapOpacity] = useState(huellaMode ? 0.3 : 0.72)
  // Propiedades del mapa contraídas en su botón (misma UX de dibujo por coords que SicoeObra).
  /** Modo 3D (transversal). El mapa se oculta aquí y se restaura al salir. */
  const [mode3d, setMode3d] = useState(false)
  const [view3d, setView3d] = useState('top')
  const [solids3d, setSolids3d] = useState([])
  const [selectedSolidIds, setSelectedSolidIds] = useState([])
  const [extrudePrompt, setExtrudePrompt] = useState(null)
  const [solevarPrompt, setSolevarPrompt] = useState(null)
  const [solevarHoverId, setSolevarHoverId] = useState(null)
  /** C-3D-17 · Tubería y accesorios */
  const [pipeLibraryOpen, setPipeLibraryOpen] = useState(false)
  const [pipeParams, setPipeParams] = useState(null) // { templateId, editSolidId? }
  /** C-3D-18 · Vista realista (texturas) vs técnica (solo color). Export siempre realista. */
  const [realisticView, setRealisticView] = useState(true)
  const realisticViewRef = useRef(true)
  const solevarHoverIdRef = useRef(null)
  solevarHoverIdRef.current = solevarHoverId
  const [op3d, setOp3d] = useState(null) // unir | sustraer | cortar
  const [calcPanelOpen, setCalcPanelOpen] = useState(false)
  /** Resalte temporal al pasar sobre filas del cálculo (no pega la selección). */
  const [calcHoverSolidId, setCalcHoverSolidId] = useState(null)
  const [volumeCalcs, setVolumeCalcs] = useState([])
  const [activeCalcId, setActiveCalcId] = useState(null)
  const [draftNotice, setDraftNotice] = useState(null) // { kind, title, message, ... }
  const [closeConfirm, setCloseConfirm] = useState(false)
  /** Indicador discreto C-OUT-14: 'idle' | 'saving' | 'saved' | 'offline' */
  const [draftSaveStatus, setDraftSaveStatus] = useState('idle')
  const closeAfterSaveRef = useRef(false)
  const autosaveTimerRef = useRef(null)
  const autosavingRef = useRef(false)
  const draftSaveStatusTimerRef = useRef(null)
  /** Huella del último contenido guardado con salidas (C-OUT-20). */
  const lastSavedFingerprintRef = useRef('')
  /** Último nombre persistido (para no omitir Guardar solo por renombrar). */
  const lastSavedTitleRef = useRef('')
  const assetsGeneratingRef = useRef(false)
  const esquemaNombreRef = useRef(esquemaNombre)
  esquemaNombreRef.current = esquemaNombre
  /**
   * Ventana iPad/portátil: tamaño preferido del usuario (bordes/esquina),
   * acotado al viewport; celular = pantalla completa.
   */
  const [modalLayout, setModalLayout] = useState(() => {
    let sb = ESQUEMA_CONTEXT_SIDEBAR_W
    if (typeof window !== 'undefined') {
      try {
        const raw = Number(localStorage.getItem('cc_esquema_context_sidebar_w'))
        if (Number.isFinite(raw) && raw >= ESQUEMA_CONTEXT_SIDEBAR_W && raw <= 560) sb = raw
      } catch { /* ignore */ }
    }
    if (typeof window === 'undefined') {
      return { w: 720 + sb, h: 720, side: 720, sidebar: sb }
    }
    const vpW = window.innerWidth
    const vpH = window.innerHeight
    const landscape = vpW > vpH
    const phone = vpW <= 767 || (landscape && vpW <= 932)
    if (phone) return phoneModalOuterSize(vpW, vpH)
    return resolveEsquemaModalLayout({ vpW, vpH, sidebarW: sb })
  })
  const modalSide = modalLayout.side
  const modalWidth = modalLayout.w
  const modalHeight = modalLayout.h
  const modalResizeDragRef = useRef(null)
  const [contextSidebarCollapsed, setContextSidebarCollapsed] = useState(false)
  /** Ancho ampliable del panel de contexto (mínimo = ancho actual de contrato). */
  const [contextSidebarUserW, setContextSidebarUserW] = useState(() => {
    if (typeof window === 'undefined') return ESQUEMA_CONTEXT_SIDEBAR_W
    try {
      const raw = Number(localStorage.getItem('cc_esquema_context_sidebar_w'))
      if (Number.isFinite(raw) && raw >= ESQUEMA_CONTEXT_SIDEBAR_W && raw <= 560) return raw
    } catch { /* ignore */ }
    return ESQUEMA_CONTEXT_SIDEBAR_W
  })
  const contextSidebarDragRef = useRef(null)
  // Usar el ancho arrastrado directamente (no modalLayout.sidebar, que queda
  // desfasado durante el drag y dejaba el panel “sin ampliar”).
  const contextSidebarW = contextSidebarCollapsed
    ? 36
    : (contextSidebarUserW || ESQUEMA_CONTEXT_SIDEBAR_W)
  const [sectionPropsOpen, setSectionPropsOpen] = useState(true)
  const [sectionCalcOpen, setSectionCalcOpen] = useState(true)
  const [sectionCoordsOpen, setSectionCoordsOpen] = useState(true)
  const [sectionSolevarOpen, setSectionSolevarOpen] = useState(false)
  const [sectionDespieceOpen, setSectionDespieceOpen] = useState(false)
  const [despiecePanelOpen, setDespiecePanelOpen] = useState(false)
  /** Popup «Agregar posición» abierto → no mostrar avisos del lienzo encima (C-DES-01). */
  const [despiecePopupOpen, setDespiecePopupOpen] = useState(false)
  /** Dibujar parrilla: sesión interactiva sin contorno ni recubrimiento (iPad/portátil). */
  const [parrillaSession, setParrillaSession] = useState(null)
  const parrillaSessionRef = useRef(null)
  parrillaSessionRef.current = parrillaSession
  const commitParrillaPositionAtRef = useRef(null)
  /** C-DES-12: tomar del dibujo → acero en sólido. */
  const [aceroSession, setAceroSession] = useState(null)
  const aceroSessionRef = useRef(null)
  aceroSessionRef.current = aceroSession
  const [tomarDibujoPayload, setTomarDibujoPayload] = useState(null)
  const [aceroCoverInput, setAceroCoverInput] = useState('0,05')
  const [despieceSchedules, setDespieceSchedules] = useState([])
  const [activeDespieceId, setActiveDespieceId] = useState(null)
  const despieceSchedulesRef = useRef([])
  const viewport = useClaraViewport()
  const isPhoneLayout = isEsquemaPhoneViewport(viewport)
  const isPhoneLayoutRef = useRef(isPhoneLayout)
  isPhoneLayoutRef.current = isPhoneLayout
  /** Dibujar parrilla: solo rol desarrollador (sigue en ajuste). */
  const esDesarrollador = useMemo(() => esEsquemaUsuarioDesarrollador(), [])
  const esDesarrolladorRef = useRef(esDesarrollador)
  esDesarrolladorRef.current = esDesarrollador
  const allowDibujarParrilla = esDesarrollador && !isPhoneLayout
  /** C-DES-12: tomar del dibujo solo iPad/portátil en 3D. */
  const allowTomarDibujo = !isPhoneLayout && !!mode3d
  const [phoneSheetSnap, setPhoneSheetSnap] = useState('collapsed')
  const toolbarRootRef = useRef(null)
  const modalRootRef = useRef(null)
  /** Giro libre 3D: arrastrar para orbitar sin modificar geometría. */
  const [orbitFree, setOrbitFree] = useState(false)
  const orbitFreeRef = useRef(false)
  const orbitAnglesRef = useRef(orbitAnglesForView('top'))
  const orbitDragRef = useRef(null)
  const [orbitTick, setOrbitTick] = useState(0)
  const draftHydratedRef = useRef(false)
  const resolvedDraftKey = useMemo(() => {
    if (draftKeyProp) return draftKeyProp
    if (!draftModule && !draftEntityId && !iaDoc?.docKey) return null
    return esquemaDraftKey({
      module: draftModule || iaDoc?.ambito || 'esquema',
      entityId: draftEntityId ?? iaDoc?.docKey ?? 'draft',
      contratoId: contratoIdProp,
      userId: getEsquemaDraftUserId(),
    })
  }, [draftKeyProp, draftModule, draftEntityId, iaDoc, contratoIdProp])
  const resolvedDraftKeyRef = useRef(resolvedDraftKey)
  resolvedDraftKeyRef.current = resolvedDraftKey
  const mode3dRef = useRef(false)
  const view3dRef = useRef('top')
  const solids3dRef = useRef([])
  const selectedSolidIdsRef = useRef([])
  const cutDraftRef = useRef(null)
  const op3dRef = useRef(null)
  const volumeCalcsRef = useRef([])
  const [mapBasemap, setMapBasemap] = useState('calle')
  const [mapError, setMapError] = useState('')
  const [mapPickInfo, setMapPickInfo] = useState(null) // { pkId, abscisa, lat, lng }
  /** Propiedades del mapa contraídas en su botón (dibujo por coords en todos los módulos). */
  const [mapPropsOpen, setMapPropsOpen] = useState(false)
  /** Lectura permanente: siempre hay objeto (valores null → "—"). */
  const [cursorCoords, setCursorCoords] = useState({
    norte: null, este: null, lat: null, lng: null,
  })
  /** Ancho de la barra lateral (huellaMode). Persistido en localStorage. */
  const [sidebarW, setSidebarW] = useState(() => {
    if (typeof window === 'undefined') return 280
    try {
      const raw = Number(localStorage.getItem('cc_sicoe_dibujo_sidebar_w'))
      if (Number.isFinite(raw) && raw >= 180 && raw <= 480) return raw
    } catch { /* ignore */ }
    return window.innerWidth < 768 ? 200 : 280
  })
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => (
    typeof window !== 'undefined' && window.innerWidth < 640
  ))
  const sidebarDragRef = useRef(null)
  const [printAreaSelecting, setPrintAreaSelecting] = useState(false)
  const [printAreaTick, setPrintAreaTick] = useState(0)
  const mapPlanoFcRef = useRef(null)
  const sentidoEjeSanitizedRef = useRef(false)
  const mapContratoMetaRef = useRef({})
  const mapClickBoundRef = useRef(false)
  const refsClickUnbindRef = useRef(null)
  const referenciaDibujosRef = useRef(referenciaDibujos)
  referenciaDibujosRef.current = referenciaDibujos
  const onReferenciaClickRef = useRef(onReferenciaClick)
  onReferenciaClickRef.current = onReferenciaClick
  /** Origen geo fijo ↔ mundo (0,0) mientras el mapa está activo. */
  const mapGeoOriginRef = useRef(null)
  const syncCanvasToMapRef = useRef(() => {})
  const mapSyncZoomLabelRef = useRef(null)
  /** Nivel Mapbox al fijar el origen (= 100 % visual). */
  const mapZoomBaselineRef = useRef(null)
  const rotatePivotRef = useRef(null)
  const mirrorAxisRef = useRef(null)
  const arrayModeRef = useRef('rect')
  const cotaModeRef = useRef('linear')
  const anglePickRef = useRef({ lines: [], points: [] })
  const scaleImgDraftRef = useRef(null)
  const selectModeRef = useRef('mover')
  const selectedIdRef = useRef(null)
  const selectedIdsRef = useRef(new Set())
  const marqueeRef = useRef(null)
  const fitViewToBoundsRef = useRef(() => {})
  const redrawRef = useRef(() => {})

  toolRef.current = tool
  colorRef.current = color
  widthRef.current = width
  lineStyleRef.current = lineStyle
  hatchRef.current = hatch
  measureWRef.current = measureW
  measureHRef.current = measureH
  selectedIdRef.current = selectedId
  selectedIdsRef.current = new Set(selectedIds)
  joinSeqRef.current = joinSeq
  selectModeRef.current = selectMode
  scaleImgDraftRef.current = scaleImgDraft
  arrayModeRef.current = arrayMode
  cotaModeRef.current = cotaMode
  mapActiveRef.current = mapActive
  printAreaSelectingRef.current = printAreaSelecting
  mode3dRef.current = mode3d
  realisticViewRef.current = realisticView
  view3dRef.current = view3d
  solids3dRef.current = solids3d
  selectedSolidIdsRef.current = selectedSolidIds
  op3dRef.current = op3d
  volumeCalcsRef.current = volumeCalcs
  despieceSchedulesRef.current = despieceSchedules
  orbitFreeRef.current = orbitFree

  useEffect(() => {
    const schedules = despieceSchedulesRef.current || []
    const hasAcero = schedules.some((s) => (s.positions || []).some((p) => p?.aceroSolido?.solidId))
    if (!hasAcero) return
    const solids = solids3dRef.current || []
    let changed = false
    const next = schedules.map((sch) => {
      const positions = (sch.positions || []).map((pos) => {
        if (!pos?.aceroSolido?.solidId) return pos
        const solid = solids.find((s) => s.id === pos.aceroSolido.solidId)
        if (!solid) return pos
        const updated = recalcAceroSolidoPosition(pos, solid, { cotaRefM: 0 })
        if (updated.pieces !== pos.pieces || (updated.aceroSolido?.bars?.length || 0) !== (pos.aceroSolido?.bars?.length || 0)) {
          changed = true
        }
        return updated
      })
      return { ...sch, positions }
    })
    if (changed) {
      setDespieceSchedules(next)
      despieceSchedulesRef.current = next
    }
  }, [solids3d])

  useEffect(() => {
    themeRef.current = ui
    if (colorRef.current === prevInkRef.current) {
      setColor(ui.ink)
      colorRef.current = ui.ink
    }
    prevInkRef.current = ui.ink
    redrawRef.current()
  }, [ui])

  useEffect(() => {
    rotatePivotRef.current = null
    setRotatePivot(null)
  }, [tool, selectedId])

  useEffect(() => {
    setToolHint('')
  }, [tool])

  useEffect(() => {
    setIaUsos(readLocalIaUsos())
    let cancelled = false
    fetchEsquemaIaUso()
      .then((r) => {
        if (cancelled) return
        const usos = Number(r?.usos) || 0
        setIaUsos(usos)
        writeLocalIaUsos(usos, r?.fecha)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  const selectIds = (ids) => {
    const list = [...new Set((ids || []).filter(Boolean))]
    selectedIdsRef.current = new Set(list)
    setSelectedIds(list)
    setSelectedId(list.length === 1 ? list[0] : (list[0] || null))
    // C-3D-05 / selección: alinear (o limpiar) sólidos con la selección de contornos
    // para que Extruir/propiedades/cálculo no queden amarrados a un elemento anterior.
    if (list.length === 1) {
      const linked = solidForSourceEntity(solids3dRef.current || [], list[0])
      if (linked) {
        selectedSolidIdsRef.current = [linked.id]
        setSelectedSolidIds([linked.id])
      } else {
        selectedSolidIdsRef.current = []
        setSelectedSolidIds([])
      }
    } else if (list.length > 1) {
      const linkedIds = list
        .map((id) => solidForSourceEntity(solids3dRef.current || [], id)?.id)
        .filter(Boolean)
      selectedSolidIdsRef.current = linkedIds
      setSelectedSolidIds(linkedIds)
    }
    // list.length === 0: no tocar selectedSolidIds aquí — selectSolidAndSource
    // puede seleccionar un sólido sin entidad fuente y luego llamar selectOne(null).
    if (list.length === 1 && (huellaMode || mapActiveRef.current)) {
      const obj = objectsRef.current.find((o) => o.id === list[0])
      if (isScaleLockedBloque(obj) && selectModeRef.current === 'dimensionar') {
        setSelectMode('mover')
      }
    }
  }

  const selectOne = (id) => selectIds(id ? [id] : [])

  /** Selección de nodos desde la tabla de coordenadas (N°). */
  const selectNodesByNums = (nums, { additive = false } = {}) => {
    const want = new Set((nums || []).map((n) => String(n)))
    // Si aún no hay nodos en el lienzo (p. ej. tabla precargada en Dibujar reporte),
    // materializa solo los N° pedidos desde la tabla sin borrar el resto de la escena.
    let nodes = (objectsRef.current || []).filter((o) => (
      o?.type === 'nodo' && want.has(String(o.nodeNum))
    ))
    if (!nodes.length && want.size) {
      const rows = (coordRowsRef.current || []).filter((r) => want.has(String(r?.num)))
      if (rows.length) {
        const origin = coordOriginRef.current || coordOriginFromRows(coordRowsRef.current || rows)
        if (origin && Number.isFinite(origin.este0) && Number.isFinite(origin.norte0)) {
          coordOriginRef.current = origin
          const created = []
          for (const r of rows) {
            const norte = Number(r.norte)
            const este = Number(r.este)
            if (!Number.isFinite(norte) || !Number.isFinite(este)) continue
            if ((objectsRef.current || []).some((o) => o?.type === 'nodo' && String(o.nodeNum) === String(r.num))) {
              continue
            }
            const pt = topoToWorld(este, norte, origin)
            created.push({
              id: uid(),
              type: 'nodo',
              x: pt.x,
              y: pt.y,
              nodeNum: r.num,
              norte,
              este,
              cota: r.cota !== '' && r.cota != null && Number.isFinite(Number(r.cota))
                ? Number(r.cota)
                : null,
              desc: String(r.desc || ''),
              color: colorRef.current,
              fromCoordTable: true,
            })
          }
          if (created.length) {
            objectsRef.current = [...(objectsRef.current || []), ...created]
            setDirty(true)
            if (huellaMode || mapActiveRef.current) {
              try { syncCanvasToMapRef.current() } catch { /* ignore */ }
            }
            try { redrawRef.current?.() } catch { /* ignore */ }
          }
        }
      }
      nodes = (objectsRef.current || []).filter((o) => (
        o?.type === 'nodo' && want.has(String(o.nodeNum))
      ))
    }
    if (!nodes.length && !additive) {
      selectIds([])
      return
    }
    if (additive) {
      const prev = new Set(selectedIdsRef.current || [])
      for (const n of nodes) {
        if (prev.has(n.id)) prev.delete(n.id)
        else prev.add(n.id)
      }
      selectIds([...prev])
      return
    }
    selectIds(nodes.map((n) => n.id))
  }

  const selectedNodeNums = (objectsRef.current || [])
    .filter((o) => o?.type === 'nodo' && selectedIds.includes(o.id) && o.nodeNum != null)
    .map((o) => String(o.nodeNum))

  const selectedObj = selectedIds.length === 1 && selectedId
    ? (objectsRef.current.find((o) => o.id === selectedId) || null)
    : null
  const editingTabla = (
    selectedObj?.type === 'tabla'
    && (tool === 'seleccion' || tool === 'tabla')
    && !selectedObj.rotation
  )
  // Editable con cualquier herramienta activa: al pegar una copia el usuario
  // no debe quedar bloqueado si el tool no es texto/seleccion.
  const editingTexto = (
    selectedObj?.type === 'texto'
    && !selectedObj.rotation
  )
  const needsBoxMeasure = (
    BOX_TOOLS.has(tool)
    || (selectedObj && BOX_TOOLS.has(selectedObj.type))
  )
  const needsLengthMeasure = (
    LINE_TOOLS.has(tool)
    || tool === 'triangulo'
    || (selectedObj && (LINE_TOOLS.has(selectedObj.type) || selectedObj.type === 'triangulo'))
  )

  const cssSize = () => {
    const c = canvasRef.current
    return { w: c?.clientWidth || 0, h: c?.clientHeight || 0 }
  }

  const snapshotScene = () => ({
    objects: cloneScene(objectsRef.current),
    solids3d: cloneScene(solids3dRef.current || []),
  })

  const pushHistory = () => {
    // Incluye sólidos 3D para que Deshacer restaure geometría y la vista de inmediato.
    // Una acción nueva invalida el stack de Rehacer (no reaplicar solos).
    historyRef.current.push(snapshotScene())
    if (historyRef.current.length > 40) historyRef.current.shift()
    redoRef.current = []
    setCanUndo(historyRef.current.length > 0)
    setCanRedo(false)
  }

  const applyHistorySnapshot = (snap) => {
    if (Array.isArray(snap)) {
      objectsRef.current = snap
      solids3dRef.current = []
      setSolids3d([])
    } else {
      objectsRef.current = Array.isArray(snap?.objects) ? snap.objects : (objectsRef.current || [])
      const solids = Array.isArray(snap?.solids3d) ? snap.solids3d : []
      solids3dRef.current = solids
      setSolids3d(solids)
    }
    setSelectedSolidIds([])
    selectOne(null)
    setMeasureArmedBoth(false)
    setMeasureW('')
    setMeasureH('')
    measureWRef.current = ''
    measureHRef.current = ''
    setDirty(true)
    setPanTick((n) => n + 1)
    setOrbitTick((n) => n + 1)
    redraw()
  }

  const redraw = useCallback((extraDraft = null) => {
    const c = canvasRef.current
    if (!c) return
    const dpr = window.devicePixelRatio || 1
    const { w, h } = cssSize()
    if (!w || !h) return
    const ctx = c.getContext('2d')
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const uiNow = themeRef.current
    // En modo 3D el mapa no se muestra: lienzo opaco aunque mapActive siga true.
    // Vistas planas: fondo pastel de la cara activa (iso/órbita/2D = fondo del tema).
    if (mapActiveRef.current && !mode3dRef.current) {
      ctx.clearRect(0, 0, w, h)
    } else {
      ctx.fillStyle = editorCanvasFill({
        mode3d: !!mode3dRef.current,
        orbitFree: !!orbitFreeRef.current,
        viewId: view3dRef.current || 'top',
        defaultCanvas: uiNow.canvas,
      })
      ctx.fillRect(0, 0, w, h)
    }
    ctx.save()
    ctx.translate(panRef.current.x, panRef.current.y)
    ctx.scale(zoomRef.current, zoomRef.current)
    const zGrid = zoomRef.current || 1
    if (!mapActiveRef.current || mode3dRef.current) {
      drawDotGrid(ctx, {
        x: -panRef.current.x / zGrid,
        y: -panRef.current.y / zGrid,
        w: w / zGrid,
        h: h / zGrid,
      }, gridStepWorld(zGrid), zGrid, uiNow)
    }
    // Copia local: el draft de preview NUNCA debe entrar en objectsRef.
    // (partitionBackgroundFirst ya copia; el spread refuerza el contrato.)
    const list = [...partitionBackgroundFirst(objectsRef.current)]
    if (extraDraft) list.push(extraDraft)
    const hideSel = selectedId
      ? objectsRef.current.find((o) => o.id === selectedId)
      : null
    const hideOverlayTextId = (
      hideSel?.type === 'texto' && !hideSel.rotation
    ) ? selectedId : null
    const hideOverlayTablaId = (
      toolRef.current === 'seleccion'
      || toolRef.current === 'tabla'
    ) ? selectedId : null
    const selSet = selectedIdsRef.current
    const multi = selSet.size > 1
    // Contorno extruido = una sola entidad con el sólido: no se dibuja aparte
    // en iso / giro libre / perfiles (sí manijas en superior ortográfica).
    const viewIdDraw = view3dRef.current || 'top'
    const orbitDraw = mode3dRef.current
      ? solidsViewCamera(viewIdDraw, solids3dRef.current || [], {
        orbitFree: !!orbitFreeRef.current,
        orbitAngles: orbitAnglesRef.current,
      })
      : null
    const list3d = mode3dRef.current
      ? filterObjectsFor3dDraw(list, solids3dRef.current || [], {
        mode3d: true,
        orbitFree: !!orbitFreeRef.current,
        viewId: viewIdDraw,
        selectedIds: selSet,
      })
      : list
    for (const obj of list3d) {
      // Cotas 3D: proyección desde worldA/B (medida real). Resto 2D: remap de viewPlane.
      let drawObj = obj
      if (mode3dRef.current && isCota3d(obj)) {
        drawObj = projectCota3dForView(obj, viewIdDraw, orbitDraw)
      } else if (mode3dRef.current) {
        drawObj = projectEntityToView(
          { ...obj, viewPlane: obj.viewPlane || 'top' },
          viewIdDraw,
          { orbit: orbitDraw },
        )
      }
      drawObject(ctx, drawObj, selSet.has(obj.id) || obj.id === solevarHoverIdRef.current, {
        skipTablaText: obj.type === 'tabla' && obj.id === hideOverlayTablaId,
        skipTextoText: obj.type === 'texto' && obj.id === hideOverlayTextId,
        zoom: zoomRef.current,
        huellaMode,
        skipResize: (() => {
          const isPasteImg = obj.type === 'image' && !obj.fit
          if (isScaleLockedBloque(obj) && (huellaMode || mapActiveRef.current)) return true
          if (isPasteImg && !multi && toolRef.current === 'seleccion') return false
          if (toolRef.current === 'girar-escalar') return true
          if (multi) return true
          if (toolRef.current === 'seleccion') {
            // Solo «Dimensionar» muestra manijas; «Mover» desplaza sin redimensionar.
            if (selectModeRef.current === 'dimensionar') return false
            return true
          }
          return true
        })(),
        ui: uiNow,
      })
    }
    // Sólidos 3D (proyección según vista / giro libre; cotas = elevación Z absoluta).
    if (mode3dRef.current) {
      const selSolids = new Set(selectedSolidIdsRef.current || [])
      const viewId = view3dRef.current || 'top'
      const orbit = solidsViewCamera(viewId, solids3dRef.current || [], {
        orbitFree: !!orbitFreeRef.current,
        orbitAngles: orbitAnglesRef.current,
      })
      const solidsList = solids3dRef.current || []
      const z = zoomRef.current || 1
      // Caras translucidas + aristas visibles/ocultas; grosores fijos en píxeles.
      drawSolids3dLayered(ctx, solidsList, {
        viewId,
        zoom: z,
        pixelScale: z,
        orbit,
        texturesEnabled: realisticViewRef.current !== false,
      })
      // Resaltar selección sin sustituir el color del sólido.
      for (const solid of solidsList) {
        if (!selSolids.has(solid.id)) continue
        drawSolid3d(ctx, solid, {
          viewId,
          selected: true,
          zoom: z,
          pixelScale: z,
          orbit,
          solids: solidsList,
          pass: 'edges',
          texturesEnabled: realisticViewRef.current !== false,
        })
      }
      // C-DES-12: varillas de acero dentro de sólidos
      const aceroBars = collectAceroBarsFromSchedules(despieceSchedulesRef.current || [])
      for (const item of aceroBars) {
        drawAceroSolidoBars(ctx, item.bars, {
          viewId,
          cotaRefM: 0,
          orbit,
          color: item.color,
          lineWidth: Math.max(2.5, 3.5 / (z || 1)),
        })
      }
      if (cutDraftRef.current?.a && (cutDraftRef.current.b || lastPt.current)) {
        const a = cutDraftRef.current.a
        const b = cutDraftRef.current.b || lastPt.current
        drawMoveGuide(ctx, a, b, zoomRef.current, uiNow)
      }
    }
    // Polígono: mientras dibuja, cerrar visualmente al primer punto.
    if (
      dibujoTipoRef.current === 'poligono'
      && toolRef.current === 'polilinea'
      && extraDraft?.type === 'polilinea'
      && Array.isArray(extraDraft.points)
      && extraDraft.points.length >= 1
    ) {
      const pts = extraDraft.points
      const first = pts[0]
      const last = pts[pts.length - 1]
      if (first && last) {
        ctx.save()
        ctx.strokeStyle = uiNow.primary || '#0077B6'
        ctx.lineWidth = Math.max(1.2 / (zoomRef.current || 1), 0.6)
        ctx.setLineDash([6 / (zoomRef.current || 1), 4 / (zoomRef.current || 1)])
        ctx.beginPath()
        ctx.moveTo(last.x, last.y)
        ctx.lineTo(first.x, first.y)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.restore()
      }
    }
    if (toolRef.current === 'girar-escalar' && selSet.size) {
      if (selectedId && selSet.size === 1) {
        const sel = objectsRef.current.find((o) => o.id === selectedId)
        if (sel && sel.type !== 'image' && rotatePivotRef.current) {
          drawTransformHandles(ctx, sel, zoomRef.current, uiNow)
        }
      }
      if (rotatePivotRef.current) {
        drawRotatePivot(ctx, rotatePivotRef.current, zoomRef.current, uiNow)
      }
    }
    if (toolRef.current === 'espejo' && mirrorAxisRef.current?.a) {
      const b = mirrorAxisRef.current.b || lastPt.current
      if (b) drawMoveGuide(ctx, mirrorAxisRef.current.a, b, zoomRef.current, uiNow)
    }
    if (toolRef.current === 'escalar-imagen' && scaleImgDraftRef.current?.p1) {
      const d = scaleImgDraftRef.current
      const b = d.p2 || lastPt.current
      if (b) drawMoveGuide(ctx, d.p1, b, zoomRef.current, uiNow)
    }
    if (marqueeRef.current?.from && marqueeRef.current?.to) {
      drawSelectionMarquee(ctx, marqueeRef.current.from, marqueeRef.current.to, zoomRef.current, uiNow)
    }
    if (moveGuideRef.current?.a && moveGuideRef.current?.b) {
      drawMoveGuide(ctx, moveGuideRef.current.a, moveGuideRef.current.b, zoomRef.current, uiNow)
    }
    if (snapRef.current) drawSnapMarker(ctx, snapRef.current, zoomRef.current, uiNow)
    ctx.restore()
    if (printAreaSelectingRef.current && printAreaDraftRef.current?.from) {
      const d = printAreaDraftRef.current
      const a = d.from
      const b = d.to || d.from
      const x = Math.min(a.x, b.x)
      const y = Math.min(a.y, b.y)
      const rw = Math.abs(b.x - a.x)
      const rh = Math.abs(b.y - a.y)
      ctx.save()
      ctx.strokeStyle = uiNow.primary || '#0077B6'
      ctx.lineWidth = 2
      ctx.setLineDash([6, 4])
      ctx.fillStyle = 'rgba(0, 119, 182, 0.12)'
      ctx.fillRect(x, y, rw, rh)
      ctx.strokeRect(x, y, rw, rh)
      ctx.restore()
    }
    drawNorthIndicator(ctx, w, h, null, uiNow)
  }, [selectedId, selectedIds, panTick, selectMode, printAreaTick, orbitTick, mode3d, view3d, solids3d, solevarHoverId])

  redrawRef.current = redraw
  // Cuando la máscara del hatch termina de cargar, redibujar (no pintar sobre ctx viejo).
  drawHatchRegion._onMaskReady = () => { redrawRef.current?.() }

  const setupCanvas = useCallback(() => {
    const c = canvasRef.current
    const wrap = wrapRef.current
    if (!c || !wrap) return
    const dpr = window.devicePixelRatio || 1
    // La ventana completa es cuadrada (modalSide); el lienzo llena el espacio bajo la barra.
    let innerW = wrap.clientWidth
    let innerH = wrap.clientHeight
    try {
      const cs = window.getComputedStyle(wrap)
      const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)
      const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
      innerW = Math.max(0, wrap.clientWidth - padX)
      innerH = Math.max(0, wrap.clientHeight - padY)
    } catch { /* use clientWidth/Height */ }
    // En celular no forzar mínimos mayores que el wrap (evita lienzo «invisible»).
    const phone = !!isPhoneLayoutRef.current
    if (phone && (innerW < 2 || innerH < 2)) return
    const minW = phone ? 1 : 280
    const minH = phone ? 1 : 200
    const w = Math.max(minW, Math.floor(innerW))
    const h = Math.max(minH, Math.floor(innerH || innerW))
    c.width = Math.floor(w * dpr)
    c.height = Math.floor(h * dpr)
    c.style.width = `${w}px`
    c.style.height = `${h}px`
    redrawRef.current()
  }, [])

  useEffect(() => {
    setupCanvas()
    const ro = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => { if (!drawing.current && !pinchRef.current) setupCanvas() })
      : null
    if (ro && wrapRef.current) ro.observe(wrapRef.current)
    return () => ro?.disconnect()
  }, [setupCanvas])

  // Ventana: celular = pantalla completa; iPad/portátil = tamaño preferido
  // acotado al viewport (giro / resize de pantalla no pierden el dibujo).
  useEffect(() => {
    const update = () => {
      if (isPhoneLayoutRef.current) {
        setModalLayout(phoneModalOuterSize(window.innerWidth, window.innerHeight))
        return
      }
      // Durante arrastre de borde no pisar el layout en vivo.
      if (modalResizeDragRef.current) return
      const sb = (huellaMode || contextSidebarCollapsed)
        ? (contextSidebarCollapsed && !huellaMode ? 36 : 0)
        : contextSidebarUserW
      setModalLayout(resolveEsquemaModalLayout({
        vpW: window.innerWidth,
        vpH: window.innerHeight,
        sidebarW: sb,
      }))
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('orientationchange', update)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('orientationchange', update)
    }
  }, [contextSidebarCollapsed, contextSidebarUserW, huellaMode, isPhoneLayout])

  const beginModalResize = useCallback((edge, e) => {
    if (isPhoneLayoutRef.current) return
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX ?? e.touches?.[0]?.clientX
    const startY = e.clientY ?? e.touches?.[0]?.clientY
    if (!Number.isFinite(startX) || !Number.isFinite(startY)) return
    const sb = (huellaMode || contextSidebarCollapsed)
      ? (contextSidebarCollapsed && !huellaMode ? 36 : 0)
      : contextSidebarUserW
    modalResizeDragRef.current = {
      edge,
      startX,
      startY,
      w0: modalLayout.w,
      h0: modalLayout.h,
      sidebarW: sb,
    }
    try { e.currentTarget?.setPointerCapture?.(e.pointerId) } catch { /* ignore */ }
    const clientOf = (ev) => ({
      x: ev.clientX ?? ev.touches?.[0]?.clientX,
      y: ev.clientY ?? ev.touches?.[0]?.clientY,
    })
    const onMove = (ev) => {
      const drag = modalResizeDragRef.current
      if (!drag) return
      ev.preventDefault?.()
      const pt = clientOf(ev)
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return
      const budget = esquemaModalViewportBudget(window.innerWidth, window.innerHeight)
      const next = applyEsquemaModalResizeDelta({
        w0: drag.w0,
        h0: drag.h0,
        edge: drag.edge,
        dx: pt.x - drag.startX,
        dy: pt.y - drag.startY,
        maxW: budget.maxW,
        maxH: budget.maxH,
        sidebarW: drag.sidebarW,
      })
      setModalLayout(next)
    }
    const onUp = () => {
      modalResizeDragRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onUp)
      setModalLayout((cur) => {
        writeEsquemaModalSizePref({ w: cur.w, h: cur.h })
        return cur
      })
    }
    window.addEventListener('pointermove', onMove, { passive: false })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('touchmove', onMove, { passive: false })
    window.addEventListener('touchend', onUp)
  }, [
    contextSidebarCollapsed,
    contextSidebarUserW,
    huellaMode,
    modalLayout.h,
    modalLayout.w,
  ])

  // Bloquear scroll de la página detrás mientras el esquema está abierto en celular.
  useEffect(() => {
    if (!isPhoneLayout) return undefined
    const prevOverflow = document.body.style.overflow
    const prevTouch = document.body.style.touchAction
    document.body.style.overflow = 'hidden'
    document.body.style.touchAction = 'none'
    return () => {
      document.body.style.overflow = prevOverflow
      document.body.style.touchAction = prevTouch
    }
  }, [isPhoneLayout])

  useEffect(() => {
    // Tras cambiar el tamaño del modal, reajustar el lienzo al espacio restante.
    const tmr = window.setTimeout(() => setupCanvas(), 40)
    return () => window.clearTimeout(tmr)
  }, [modalSide, modalWidth, modalHeight, setupCanvas])

  // IMPORTANTE: no depender de `redraw` aquí. Si se incluye, cada pan/zoom/selección
  // recrea el callback y este efecto vacía objectsRef → el lienzo deja de dibujar.
  useEffect(() => {
    panRef.current = { x: 0, y: 0 }
    zoomRef.current = 1
    setZoomPct(100)
    selectOne(null)
    draftRef.current = null
    drawing.current = false
    pinchRef.current = null
    pointersRef.current.clear()
    if (Array.isArray(initialSceneObjects) && initialSceneObjects.length) {
      let scene = cloneScene(initialSceneObjects)
      if (huellaMode) {
        const lib = loadLibrary(contratoId)
        const synced = syncSceneBloquesToLibrary(scene, lib)
        scene = synced.objects
      }
      objectsRef.current = scene
      sentidoEjeSanitizedRef.current = false
    } else if (!initialDataUri) {
      objectsRef.current = []
      sentidoEjeSanitizedRef.current = false
    } else {
      objectsRef.current = [{
        id: uid(),
        type: 'image',
        dataUri: initialDataUri,
        x: 0,
        y: 0,
        w: 0,
        h: 0,
        fit: true,
      }]
      sentidoEjeSanitizedRef.current = false
    }
    historyRef.current = []
    redoRef.current = []
    setCanUndo(false)
    setCanRedo(false)
    setDirty(false)
    requestAnimationFrame(() => redrawRef.current())
  }, [initialDataUri, initialSceneObjects, huellaMode, contratoId])

  // Precarga tabla de coordenadas (portada del reporte / puntos topográficos).
  useEffect(() => {
    const rows = Array.isArray(initialCoordRows) ? initialCoordRows : []
    if (!rows.length) {
      setCoordRows([])
      return
    }
    const normalized = rows
      .map((r, i) => ({
        num: String(r?.num ?? r?.punto ?? (i + 1)),
        norte: r?.norte ?? '',
        este: r?.este ?? '',
        cota: r?.cota ?? '',
        desc: String(r?.desc ?? r?.descripcion ?? '').trim(),
      }))
      .filter((r) => r.norte !== '' || r.este !== '')
    setCoordRows(normalized)
    if (normalized.length) setCoordPanelOpen(true)
    // Ancla Gauss de la tabla (mismo criterio que «Dibujar nodos») para cursor/edición.
    if (huellaMode && normalized.length) {
      const first = normalized.find((r) => Number.isFinite(Number(r.norte)) && Number.isFinite(Number(r.este)))
      if (first) {
        coordOriginRef.current = {
          este0: Number(first.este),
          norte0: Number(first.norte),
        }
      }
    }
  }, [initialCoordRows, huellaMode])

  // Al cargar escena previa: restaurar ancla Gauss desde nodos (prioridad) o origin_lnglat.
  useEffect(() => {
    if (!huellaMode) return
    const resolved = resolveHuellaMapOrigin({
      objects: Array.isArray(initialSceneObjects) ? initialSceneObjects : objectsRef.current,
      coordRows: Array.isArray(initialCoordRows) ? initialCoordRows : null,
      escena: initialDibujoEscena || (initialOriginLngLat ? { origin_lnglat: initialOriginLngLat } : null),
    })
    if (resolved?.gk) {
      coordOriginRef.current = resolved.gk
    }
  }, [huellaMode, initialSceneObjects, initialCoordRows, initialDibujoEscena, initialOriginLngLat])

  // Semilla de tramo (planilla tubería): nodos Inicio/Fin + flecha en canvas.
  useEffect(() => {
    const st = seedTramo
    if (!st || typeof st !== 'object') return
    const nIni = Number(st.norteIni ?? st.norte_ini)
    const eIni = Number(st.esteIni ?? st.este_ini)
    const nFin = Number(st.norteFin ?? st.norte_fin)
    const eFin = Number(st.esteFin ?? st.este_fin)
    if (![nIni, eIni, nFin, eFin].every(Number.isFinite)) return
    const rows = [
      { num: 'Inicio', norte: nIni, este: eIni, desc: 'Inicio' },
      { num: 'Fin', norte: nFin, este: eFin, desc: 'Fin' },
    ]
    const origin = coordOriginFromRows(rows)
    coordOriginRef.current = origin
    const nodes = rows.map((r) => {
      const pt = topoToWorld(r.este, r.norte, origin)
      return {
        id: uid(),
        type: 'nodo',
        x: pt.x,
        y: pt.y,
        nodeNum: r.num,
        norte: r.norte,
        este: r.este,
        cota: null,
        desc: r.desc,
        color: colorRef.current,
      }
    })
    const flecha = {
      id: uid(),
      type: 'flecha',
      x1: nodes[0].x,
      y1: nodes[0].y,
      x2: nodes[1].x,
      y2: nodes[1].y,
      color: '#dc2626',
      width: Math.max(2, widthRef.current),
    }
    const keepBg = (objectsRef.current || []).filter((o) => o.type === 'image' && o.fit)
    objectsRef.current = [...keepBg, ...nodes, flecha]
    setCoordRows(rows.map((r) => ({
      num: r.num,
      norte: r.norte,
      este: r.este,
      cota: '',
      desc: r.desc,
    })))
    setCoordPanelOpen(true)
    setDirty(true)
    if (nodes.length) {
      if (mapActiveRef.current) {
        syncCanvasToMapRef.current()
      } else {
        const xs = nodes.map((n) => n.x)
        const ys = nodes.map((n) => n.y)
        const minX = Math.min(...xs)
        const maxX = Math.max(...xs)
        const minY = Math.min(...ys)
        const maxY = Math.max(...ys)
        const { w, h } = cssSize()
        const bw = Math.max(40, maxX - minX)
        const bh = Math.max(40, maxY - minY)
        const z = clampZoom(Math.min(2.5, Math.min((w - 80) / bw, (h - 80) / bh)))
        zoomRef.current = z
        panRef.current = {
          x: w / 2 - ((minX + maxX) / 2) * z,
          y: h / 2 - ((minY + maxY) / 2) * z,
        }
        setZoomPct(Math.round(z * 100))
      }
    }
    setPanTick((n) => n + 1)
    requestAnimationFrame(() => redrawRef.current())
  }, [seedTramo])

  useEffect(() => { redraw(draftRef.current) }, [selectedId, redraw, panTick])

  // Zoom con rueda/scroll: listener nativo no-pasivo para poder preventDefault
  // (evita scroll de página y no depende de Ctrl/⌘).
  // Con mapa activo: el zoom va al mapa (escala real + visual juntos).
  // No se bloquea por drawing.current: tras dibujar el usuario debe poder zoom.
  useEffect(() => {
    const c = canvasRef.current
    if (!c) return undefined
    const onWheelNative = (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (pinchRef.current) return
      const r = c.getBoundingClientRect()
      const screenX = e.clientX - r.left
      const screenY = e.clientY - r.top
      if (mapActiveRef.current && mapRef.current && !mode3dRef.current) {
        const map = mapRef.current
        try {
          const factor = e.deltaY > 0 ? 1 / 1.1 : 1.1
          const nextZ = mapZoomAfterVisualFactor(map.getZoom(), factor)
          if (nextZ == null) return
          const around = map.unproject([screenX, screenY])
          map.easeTo({ zoom: nextZ, around, duration: 0 })
        } catch { /* ignore */ }
        return
      }
      if (drawing.current) return
      const factor = e.deltaY > 0 ? 1 / 1.1 : 1.1
      const z0 = zoomRef.current || 1
      const z1 = clampZoom(z0 * factor)
      if (Math.abs(z1 - z0) < 0.0005) return
      const wx = (screenX - panRef.current.x) / z0
      const wy = (screenY - panRef.current.y) / z0
      panRef.current = {
        x: screenX - wx * z1,
        y: screenY - wy * z1,
      }
      zoomRef.current = z1
      setZoomPct(Math.round(z1 * 100))
      setPanTick((n) => n + 1)
    }
    c.addEventListener('wheel', onWheelNative, { passive: false })
    return () => c.removeEventListener('wheel', onWheelNative)
  }, [])

  const screenPosFromEvent = (e) => {
    const c = canvasRef.current
    const r = c.getBoundingClientRect()
    const src = e.touches?.[0] || e.changedTouches?.[0] || e
    return { x: src.clientX - r.left, y: src.clientY - r.top }
  }


  const updateCursorCoordsFromScreen = (screen) => {
    if (!screen) return
    const map = mapRef.current
    if (mapActiveRef.current && map && typeof map.unproject === 'function') {
      try {
        const ll = map.unproject([screen.x, screen.y])
        const lng = Number(ll?.lng)
        const lat = Number(ll?.lat)
        if (Number.isFinite(lng) && Number.isFinite(lat)) {
          const gk = wgs84ToGkBogota(lng, lat)
          setCursorCoords({
            lng,
            lat,
            norte: gk?.norte ?? null,
            este: gk?.este ?? null,
          })
          return
        }
      } catch { /* fall through */ }
    }
    // Sin mapa: Gauss relativo al origen de la tabla de coordenadas
    const z = zoomRef.current || 1
    const wx = (screen.x - panRef.current.x) / z
    const wy = (screen.y - panRef.current.y) / z
    const origin = coordOriginRef.current
    if (origin && Number.isFinite(origin.este0) && Number.isFinite(origin.norte0)) {
      const este = origin.este0 + (wx / 50)
      const norte = origin.norte0 - (wy / 50)
      const ll = gkBogotaToWgs84(este, norte)
      setCursorCoords({
        norte,
        este,
        lng: ll?.lng ?? null,
        lat: ll?.lat ?? null,
      })
    }
  }

  const posFromEvent = (e) => {
    const s = screenPosFromEvent(e)
    const z = zoomRef.current || 1
    return {
      x: (s.x - panRef.current.x) / z,
      y: (s.y - panRef.current.y) / z,
    }
  }

  /** Zoom anclado a un punto de pantalla (centro del pellizco o cursor del scroll). */
  const setZoomAtScreenPoint = (nextZoom, screenX, screenY) => {
    const z0 = zoomRef.current || 1
    const z1 = clampZoom(nextZoom)
    if (Math.abs(z1 - z0) < 0.0005) return
    const wx = (screenX - panRef.current.x) / z0
    const wy = (screenY - panRef.current.y) / z0
    panRef.current = {
      x: screenX - wx * z1,
      y: screenY - wy * z1,
    }
    zoomRef.current = z1
    setZoomPct(Math.round(z1 * 100))
    setPanTick((n) => n + 1)
  }

  /**
   * Zoom visual con mapa activo: opera sobre Mapbox (factor), no sobre zoomRef.
   * Así no se bloquea cuando zoomRef ≪ MIN_ZOOM tras la sync de escala real.
   */
  const zoomMapByVisualFactor = useCallback((factor, screenAround = null) => {
    const map = mapRef.current
    if (!map || !mapActiveRef.current) return false
    const f = Number(factor)
    if (!Number.isFinite(f) || !(f > 0) || Math.abs(f - 1) < 0.001) return false
    if (!visualZoomStillResponsive(map.getZoom(), f)) return false
    try {
      const nextZ = mapZoomAfterVisualFactor(map.getZoom(), f)
      if (nextZ == null) return false
      const opts = { zoom: nextZ, duration: 160 }
      if (screenAround && Number.isFinite(screenAround.x) && Number.isFinite(screenAround.y)) {
        try { opts.around = map.unproject([screenAround.x, screenAround.y]) } catch { /* ignore */ }
      }
      map.easeTo(opts)
      return true
    } catch {
      return false
    }
  }, [])

  const resetMapView = useCallback(() => {
    const map = mapRef.current
    if (!map || !mapActiveRef.current) return
    try {
      if (mapPlanoFcRef.current) {
        fitEsquemaMapCamera(map, mapPlanoFcRef.current, mapCtx, mapContratoMetaRef.current)
      } else {
        const loc = mapCtx.hasPoint ? mapCtx : null
        map.easeTo({
          zoom: loc ? ESQUEMA_MAPA_ZOOM_CON_UBICACION : ESQUEMA_MAPA_ZOOM_DEFAULT,
          duration: 220,
        })
      }
      // Re-baseline 100 % al reencuadrar
      map.once('moveend', () => {
        try {
          mapZoomBaselineRef.current = map.getZoom()
          syncCanvasToMapRef.current()
        } catch { /* ignore */ }
      })
    } catch { /* ignore */ }
  }, [mapCtx])

  const setZoomAroundCenter = (nextZoom, opts = {}) => {
    if (mapActiveRef.current && mapRef.current) {
      if (opts.reset) {
        resetMapView()
        return
      }
      if (opts.factor != null) {
        const { w, h } = cssSize()
        zoomMapByVisualFactor(opts.factor, { x: w / 2, y: h / 2 })
        return
      }
      // Compat: interpretar nextZoom como factor relativo al zoomRef actual
      const z0 = zoomRef.current || 1
      const z1 = Number(nextZoom)
      if (!Number.isFinite(z1) || !(z0 > 0)) return
      const { w, h } = cssSize()
      zoomMapByVisualFactor(z1 / z0, { x: w / 2, y: h / 2 })
      return
    }
    const { w, h } = cssSize()
    setZoomAtScreenPoint(nextZoom, w / 2, h / 2)
  }

  /**
   * Deriva pan/zoom del lienzo desde la escala real del mapa (m/px)
   * y un origen geográfico fijo ↔ mundo (0,0). Sin esto, el mapa y el
   * dibujo son dos escalas independientes.
   * El % mostrado es zoom *visual* relativo al baseline Mapbox (no zoomRef).
   */
  const syncCanvasToMap = useCallback(() => {
    if (!mapActiveRef.current) return false
    const map = mapRef.current
    if (!map) return false
    const origin = mapGeoOriginRef.current
    // Esperar a que loadPlanoYCapas fije el origen tras el encuadre inicial.
    if (!origin) return false
    const synced = syncCanvasTransformToMap(map, origin)
    if (!synced) return false
    panRef.current = synced.pan
    zoomRef.current = synced.zoom
    // Alinear mundo con la proyección del mapa (Gauss de tabla = lectura del cursor).
    const gkOrigin = coordOriginRef.current
    if (
      gkOrigin
      && Number.isFinite(gkOrigin.este0)
      && Number.isFinite(gkOrigin.norte0)
      && Array.isArray(objectsRef.current)
      && objectsRef.current.length
    ) {
      objectsRef.current = reprojectSceneObjectsToMap(
        objectsRef.current,
        map,
        synced.pan,
        synced.zoom,
        gkOrigin,
      )
    }
    // Redibujar sin setState en cada frame de pan (el mapa dispara move muy seguido).
    try { redrawRef.current?.(draftRef.current) } catch { /* ignore */ }
    if (mapZoomBaselineRef.current == null) {
      try { mapZoomBaselineRef.current = map.getZoom() } catch { /* ignore */ }
    }
    const baseline = mapZoomBaselineRef.current
    let label = 100
    try {
      label = mapRelativeZoomPercent(map.getZoom(), baseline ?? map.getZoom())
    } catch { /* ignore */ }
    if (mapSyncZoomLabelRef.current !== label) {
      mapSyncZoomLabelRef.current = label
      setZoomPct(label)
    }
    return true
  }, [])

  syncCanvasToMapRef.current = syncCanvasToMap

  const destroyMap = useCallback(() => {
    try { refsClickUnbindRef.current?.() } catch { /* ignore */ }
    refsClickUnbindRef.current = null
    const map = mapRef.current
    mapRef.current = null
    if (map) {
      try { map.remove() } catch { /* ignore */ }
    }
  }, [])

  const insertBackgroundImageFromDataUri = async (dataUri, placement = null) => {
    if (!dataUri) return false
    const size = await new Promise((resolve) => {
      const img = new Image()
      img.onload = () => resolve({
        w: img.naturalWidth || img.width || 400,
        h: img.naturalHeight || img.height || 300,
      })
      img.onerror = () => resolve({ w: 400, h: 300 })
      img.src = dataUri
    })
    let wx
    let wy
    let dw
    let dh
    if (placement && Number.isFinite(placement.x) && Number.isFinite(placement.w)) {
      wx = placement.x
      wy = placement.y
      dw = Math.max(24, placement.w)
      dh = Math.max(24, placement.h)
    } else {
      const { w: cw, h: ch } = cssSize()
      const z = zoomRef.current || 1
      const maxW = Math.max(80, (cw * 0.72) / z)
      const maxH = Math.max(60, (ch * 0.72) / z)
      const scale = Math.min(1, maxW / size.w, maxH / size.h)
      dw = Math.max(24, size.w * scale)
      dh = Math.max(24, size.h * scale)
      const viewX = -panRef.current.x / z
      const viewY = -panRef.current.y / z
      wx = viewX + Math.max(0, ((cw / z) - dw) / 2)
      wy = viewY + Math.max(0, ((ch / z) - dh) / 2)
    }
    pushHistory()
    const imgObj = {
      id: uid(),
      type: 'image',
      dataUri,
      x: wx,
      y: wy,
      w: dw,
      h: dh,
      fit: false,
      background: true,
      ...(placement?.widthM != null ? {
        mapGeoScale: {
          widthM: placement.widthM,
          heightM: placement.heightM,
          pxPerMeter: placement.pxPerMeter,
        },
      } : {}),
    }
    // Capa de fondo: todas las imágenes quedan debajo del dibujo
    const list = objectsRef.current
    const bg = list.filter((o) => o?.type === 'image')
    const rest = list.filter((o) => o?.type !== 'image')
    objectsRef.current = [...bg, imgObj, ...rest]
    selectOne(imgObj.id)
    setTool('seleccion')
    toolRef.current = 'seleccion'
    setSelectMode('mover')
    setDirty(true)
    setPanTick((n) => n + 1)
    return true
  }

  const deactivateMap = useCallback(() => {
    destroyMap()
    mapActiveRef.current = false
    mapGeoOriginRef.current = null
    mapZoomBaselineRef.current = null
    mapSyncZoomLabelRef.current = null
    setMapActive(false)
    setMapError('')
    setMapPickInfo(null)
    setMapPropsOpen(false)
    setMapOpacity(huellaMode ? 0.3 : 0.72)
    mapPlanoFcRef.current = null
    mapClickBoundRef.current = false
    try { refsClickUnbindRef.current?.() } catch { /* ignore */ }
    refsClickUnbindRef.current = null
    printAreaSelectingRef.current = false
    setPrintAreaSelecting(false)
    printAreaDraftRef.current = null
    setToolHint('')
    // Vuelve a escala libre: encuadra el dibujo o restaura 100 %
    const drawable = objectsRef.current.filter((o) => !(o.type === 'image' && o.fit))
    if (drawable.length) {
      const bb = sceneExportBounds(drawable)
      const { w, h } = cssSize()
      if (w >= 40 && h >= 40 && bb && bb.w > 0 && bb.h > 0) {
        const z = clampZoom(Math.min(2.5, Math.min((w - 80) / bb.w, (h - 80) / bb.h)))
        zoomRef.current = z
        panRef.current = {
          x: (w / 2) - (bb.x + bb.w / 2) * z,
          y: (h / 2) - (bb.y + bb.h / 2) * z,
        }
        setZoomPct(Math.round(z * 100))
      } else {
        panRef.current = { x: 0, y: 0 }
        zoomRef.current = 1
        setZoomPct(100)
      }
    } else {
      panRef.current = { x: 0, y: 0 }
      zoomRef.current = 1
      setZoomPct(100)
    }
    setPanTick((n) => n + 1)
  }, [destroyMap, huellaMode])

  const activateMap = useCallback(() => {
    if (mode3dRef.current) {
      setToolHint('Salga del modo 3D para usar el mapa de fondo.')
      return
    }
    if (mapActiveRef.current) {
      setToolHint('Mapa ya activo. Use Paneo para mover/consultar PK; al Guardar capture el área de impresión.')
      return
    }
    // El pan/zoom reales los fija syncCanvasToMap al cargar / mover el mapa.
    panRef.current = { x: 0, y: 0 }
    zoomRef.current = 1
    setZoomPct(100)
    mapGeoOriginRef.current = null
    mapZoomBaselineRef.current = null
    mapSyncZoomLabelRef.current = null
    setMapError('')
    setMapBasemap('calle')
    // Plano tenue en huella; panel de propiedades siempre contraído (botón).
    setMapOpacity(huellaMode ? 0.3 : 0.72)
    setMapPickInfo(null)
    setMapPropsOpen(false)
    mapActiveRef.current = true
    setMapActive(true)
    setTool('paneo')
    toolRef.current = 'paneo'
    setToolHint(mapCtx.hasPk
      ? `Mapa centrado en PK ${mapCtx.pkId}. Escala del lienzo = escala del mapa. Paneo para mover; capas en Propiedades.`
      : mapCtx.hasTramo
        ? 'Mapa con tramo Inicio → Fin. Escala del lienzo = escala del mapa. Paneo para mover; capas en Propiedades.'
      : mapCtx.hasPoint
        ? 'Mapa centrado en la ubicación del reporte. Escala del lienzo = escala del mapa. Paneo para mover; capas en Propiedades.'
        : 'Vista general del contrato. Escala del lienzo = escala del mapa. Paneo para explorar; capas en Propiedades.')
    setPanTick((n) => n + 1)
  }, [mapCtx, huellaMode])

  const toggleMode3d = useCallback(() => {
    setMode3d((prev) => {
      const next = !prev
      if (next) {
        view3dRef.current = 'top'
        orbitAnglesRef.current = orbitAnglesForView('top')
        setView3d('top')
        setOrbitFree(false)
        orbitFreeRef.current = false
        setOp3d(null)
        cutDraftRef.current = null
        setMapPropsOpen(false)
        setToolHint('Modo 3D · vista superior. Dibuje un contorno cerrado y use Extruir (cotas). El mapa se oculta hasta salir.')
      } else {
        setOp3d(null)
        cutDraftRef.current = null
        setExtrudePrompt(null)
        setSolevarPrompt(null)
        setSolevarHoverId(null)
        setSectionSolevarOpen(false)
        setCalcPanelOpen(false)
        setOrbitFree(false)
        orbitFreeRef.current = false
        setToolHint(mapActiveRef.current
          ? 'Modo 2D restaurado. Mapa de fondo visible de nuevo.'
          : 'Modo 2D restaurado.')
      }
      return next
    })
    setPanTick((n) => n + 1)
  }, [])

  const beginExtrude3d = useCallback(() => {
    if (!mode3dRef.current) {
      setToolHint('Active el modo 3D para extruir.')
      return
    }
    const viewId = normalizeViewId(view3dRef.current)
    const solids = solids3dRef.current || []
    const objects = objectsRef.current || []
    const resolved = resolveExtrudeSelection({
      selectedSolidIds: selectedSolidIdsRef.current || [],
      selectedEntityIds: selectedIdsRef.current || [],
      solids,
      objects,
      viewId,
    })
    if (!resolved.ok) {
      setToolHint(resolved.error || 'Seleccione un elemento')
      return
    }

    if (resolved.kind === 'edit' && resolved.solid) {
      const params = resolved.solid.extrudeParams || {}
      setExtrudePrompt({
        mode: resolved.mode,
        editing: true,
        editSolidId: resolved.solid.id,
        entityId: resolved.entity?.id || resolved.solid.sourceEntityId || null,
        viewId: resolved.viewId,
        faceDepthWorld: params.faceDepthWorld ?? 0,
        defaultLengthM: resolved.mode === 'length' ? Number(params.lengthM) : null,
        initialCotas: resolved.mode === 'cotas' ? initialCotasFromSolid(resolved.solid) : null,
        // Token único: el popup no reutiliza estado del sólido anterior.
        promptKey: `edit-${resolved.solid.id}-${Date.now()}`,
      })
      return
    }

    const sel = resolved.entity
    if (!sel) {
      setToolHint('Seleccione un elemento')
      return
    }
    let faceDepthWorld = 0
    if (resolved.mode === 'length') {
      const inferred = inferFaceDepthForExtrude(sel, solids, resolved.viewId)
      faceDepthWorld = inferred.faceDepthWorld || 0
    }
    setExtrudePrompt({
      mode: resolved.mode,
      editing: false,
      editSolidId: null,
      entityId: sel.id,
      viewId: resolved.viewId,
      faceDepthWorld,
      defaultLengthM: null,
      initialCotas: null,
      promptKey: `new-${sel.id}-${Date.now()}`,
    })
  }, [])

  const confirmExtrude3d = useCallback((values, setError) => {
    const editing = !!extrudePrompt?.editing && !!extrudePrompt?.editSolidId
    if (editing) {
      const solid = (solids3dRef.current || []).find((s) => s.id === extrudePrompt.editSolidId)
      const ent = solid?.sourceEntityId
        ? objectsRef.current.find((o) => o.id === solid.sourceEntityId)
        : objectsRef.current.find((o) => o.id === extrudePrompt?.entityId)
      const r = updateExtrudedSolid(solid, ent, {
        cotaSuperior: values?.cotaSuperior,
        cotaInferior: values?.cotaInferior,
        lengthM: values?.lengthM,
        faceDepthWorld: extrudePrompt?.faceDepthWorld ?? 0,
      })
      if (!r.ok) {
        setError?.(r.error || 'No se pudo actualizar la extrusión.')
        setToolHint(r.error || 'No se pudo actualizar la extrusión.')
        return
      }
      pushHistory()
      const next = (solids3dRef.current || []).map((s) => (s.id === r.solid.id ? r.solid : s))
      solids3dRef.current = next
      setSolids3d(next)
      refreshBoundCotas3d(next)
      setSelectedSolidIds([r.solid.id])
      if (ent) {
        selectOne(ent.id)
        if (SHAPE_TOOLS.has(ent.type)) syncMeasureFromObject(ent)
      }
      setExtrudePrompt(null)
      setDirty(true)
      setToolHint(`Extrusión actualizada · ${r.solid.volumeM3.toFixed(2)} m³`)
      setPanTick((n) => n + 1)
      return
    }

    const ent = objectsRef.current.find((o) => o.id === extrudePrompt?.entityId)
    if (!ent) {
      setError?.('Contorno no encontrado.')
      return
    }
    const viewId = extrudePrompt?.viewId || normalizeViewId(view3dRef.current) || 'top'
    const r = extrudeClosedEntity(ent, {
      viewId,
      cotaSuperior: values?.cotaSuperior,
      cotaInferior: values?.cotaInferior,
      lengthM: values?.lengthM,
      color: colorRef.current,
      faceDepthWorld: extrudePrompt?.faceDepthWorld ?? 0,
    })
    if (!r.ok) {
      setError?.(r.error || 'No se pudo extruir.')
      setToolHint(r.error || 'No se pudo extruir.')
      return
    }
    pushHistory()
    const next = [...(solids3dRef.current || []), r.solid]
    solids3dRef.current = next
    setSolids3d(next)
    setSelectedSolidIds([r.solid.id])
    // Contorno + sólido = una entidad: mantener el contorno seleccionado para props/mover.
    selectOne(ent.id)
    if (SHAPE_TOOLS.has(ent.type)) syncMeasureFromObject(ent)
    setExtrudePrompt(null)
    setDirty(true)
    setToolHint(`Sólido creado · ${r.solid.volumeM3.toFixed(2)} m³`)
    setPanTick((n) => n + 1)
  }, [extrudePrompt])

  /** Edición de cotas/longitud desde el panel de propiedades (sólido seleccionado). */
  const applyExtrudeToSolid = useCallback((solidId, values, setError) => {
    const solid = (solids3dRef.current || []).find((s) => s.id === solidId)
    if (!solid || !solidCanEditExtrusion(solid)) {
      setError?.('Seleccione un sólido extruido.')
      return
    }
    const ent = solid.sourceEntityId
      ? objectsRef.current.find((o) => o.id === solid.sourceEntityId)
      : null
    const r = updateExtrudedSolid(solid, ent, values)
    if (!r.ok) {
      setError?.(r.error || 'No se pudo actualizar la extrusión.')
      setToolHint(r.error || 'No se pudo actualizar la extrusión.')
      return
    }
    pushHistory()
    const next = (solids3dRef.current || []).map((s) => (s.id === r.solid.id ? r.solid : s))
    solids3dRef.current = next
    setSolids3d(next)
    refreshBoundCotas3d(next)
    setSelectedSolidIds([r.solid.id])
    setDirty(true)
    setToolHint(`Extrusión actualizada · ${Number(r.solid.volumeM3 || 0).toFixed(2)} m³`)
    setPanTick((n) => n + 1)
  }, [])

  const closeSolevarPanel = useCallback(() => {
    setSolevarPrompt(null)
    setSolevarHoverId(null)
    setSectionSolevarOpen(false)
  }, [])

  const beginSolevar3d = useCallback(() => {
    if (!mode3dRef.current) {
      setToolHint('Active el modo 3D para solevar.')
      return
    }
    const viewId = normalizeViewId(view3dRef.current)
    if (viewId !== 'top' && viewId !== 'bottom') {
      setToolHint('Use la vista superior')
      return
    }
    const selected = [...(selectedIdsRef.current || [])]
      .map((id) => objectsRef.current.find((o) => o.id === id))
      .filter(Boolean)
    const closed = selected.filter((o) => isClosedDrawableEntity(o))
    const apexEnt = selected.find((o) => o.type === 'nodo')
      || selected.find((o) => isApexEntity(o) && !isClosedDrawableEntity(o))

    if (closed.length >= 2) {
      const a = closed[0]
      const b = closed[1]
      setSolevarPrompt({
        mode: 'frustum',
        rows: [describeContourForSolevar(a), describeContourForSolevar(b)],
        consumeIds: [a.id, b.id],
      })
      setSolevarHoverId(null)
      setContextSidebarCollapsed(false)
      setSectionSolevarOpen(true)
      if (isPhoneLayoutRef.current) setPhoneSheetSnap('medium')
      setToolHint('Marque Base y Tapa')
      return
    }
    if (closed.length === 1 && apexEnt) {
      const apex = apexPointFromEntity(apexEnt)
      if (!apex) {
        setToolHint('No se pudo leer el punto del vértice.')
        return
      }
      setSolevarPrompt({
        mode: 'apex',
        baseEntityId: closed[0].id,
        apexEntityId: apexEnt.id,
        apex,
        rows: [
          describeContourForSolevar(closed[0]),
          describeContourForSolevar(apexEnt),
        ],
        consumeIds: [closed[0].id, apexEnt.id],
      })
      setSolevarHoverId(null)
      setContextSidebarCollapsed(false)
      setSectionSolevarOpen(true)
      if (isPhoneLayoutRef.current) setPhoneSheetSnap('medium')
      setToolHint('Indique cotas de base y vértice')
      return
    }
    setToolHint('Seleccione dos contornos u oprima Solevar')
  }, [])

  const openPipeParamsForEdit = useCallback(() => {
    const id = selectedSolidIdsRef.current?.[0]
    const solid = (solids3dRef.current || []).find((s) => s.id === id)
    if (!isPipeTemplateSolid(solid)) {
      setToolHint('Seleccione una tubería o accesorio para editar sus medidas.')
      return
    }
    const params = solid.templateMeta?.params || {}
    setPipeParams({
      templateId: solid.templateMeta.templateId,
      editSolidId: solid.id,
      initialValues: Object.fromEntries(
        Object.entries(params).map(([k, v]) => [k, v == null ? '' : String(v)]),
      ),
    })
    setPipeLibraryOpen(false)
  }, [])

  const openPipeLibrary = useCallback(() => {
    // Transversal: el botón vive en la barra principal; al usarlo entra a 3D.
    if (!mode3dRef.current) {
      setMode3d(true)
      mode3dRef.current = true
      setView3d('top')
      view3dRef.current = 'top'
    }
    const id = selectedSolidIdsRef.current?.[0]
    const solid = (solids3dRef.current || []).find((s) => s.id === id)
    if (isPipeTemplateSolid(solid) && (selectedSolidIdsRef.current || []).length === 1) {
      openPipeParamsForEdit()
      return
    }
    setPipeLibraryOpen(true)
    setToolHint('Elija una plantilla de tubería o accesorio.')
    redraw()
  }, [openPipeParamsForEdit])

  const confirmPipeTemplate = useCallback((values, setError) => {
    if (!pipeParams?.templateId) return
    const editId = pipeParams.editSolidId
    if (editId) {
      const prev = (solids3dRef.current || []).find((s) => s.id === editId)
      const built = updatePipeTemplateSolid(prev, values)
      if (!built.ok) {
        setError?.(built.error || 'No se pudo actualizar.')
        return
      }
      pushHistory()
      const next = (solids3dRef.current || []).map((s) => (s.id === editId ? built.solid : s))
      solids3dRef.current = next
      setSolids3d(next)
      setPipeParams(null)
      setDirty(true)
      setToolHint('Plantilla actualizada en su lugar.')
      redraw()
      return
    }
    const built = buildPipeTemplateSolid(pipeParams.templateId, values, {
      originM: { x: 0, y: 0 },
      yawDeg: 0,
    })
    if (!built.ok) {
      setError?.(built.error || 'No se pudo construir.')
      return
    }
    pushHistory()
    const next = [...(solids3dRef.current || []), built.solid]
    solids3dRef.current = next
    setSolids3d(next)
    setSelectedSolidIds([built.solid.id])
    setPipeParams(null)
    setMode3d(true)
    mode3dRef.current = true
    setView3d('top')
    view3dRef.current = 'top'
    setDirty(true)
    setToolHint('Elemento insertado. Muévalo en planta; se pegará al acercarlo a otro extremo.')
    redraw()
  }, [pipeParams])

  const confirmSolevar3d = useCallback((values, setError) => {
    if (!solevarPrompt) return

    const consumeEntities = (ids, solid) => {
      const drop = new Set((ids || []).filter(Boolean))
      // Contornos dejan de ser entidades 2D: pasan a ser base/tapa del sólido.
      solid.sourceEntityId = null
      solid.sourceEntityIds = []
      solid.loftConsumedIds = [...drop]
      pushHistory()
      if (drop.size) {
        objectsRef.current = objectsRef.current.filter((o) => !drop.has(o.id))
      }
      const next = [...(solids3dRef.current || []), solid]
      solids3dRef.current = next
      setSolids3d(next)
      setSelectedSolidIds([solid.id])
      selectOne(null)
      closeSolevarPanel()
      setDirty(true)
      setPanTick((n) => n + 1)
    }

    if (solevarPrompt.mode === 'frustum') {
      const base = objectsRef.current.find((o) => o.id === values.baseEntityId)
      const top = objectsRef.current.find((o) => o.id === values.topEntityId)
      if (!base || !top) {
        setError?.('Contornos no encontrados.')
        return
      }
      const r = loftBetweenContours(base, top, {
        cotaBase: values.cotaBase,
        cotaTapa: values.cotaTapa,
        color: colorRef.current,
        baseEntityId: base.id,
        topEntityId: top.id,
      })
      if (!r.ok) {
        setError?.(r.error || 'No se pudo solevar.')
        return
      }
      consumeEntities(solevarPrompt.consumeIds || [base.id, top.id], r.solid)
      setToolHint(`Solevado · ${r.kind} · ${Number(r.solid.volumeM3).toFixed(2)} m³`)
      return
    }
    const base = objectsRef.current.find((o) => o.id === (values.baseEntityId || solevarPrompt.baseEntityId))
    if (!base) {
      setError?.('Contorno base no encontrado.')
      return
    }
    const r = loftPyramidOrCone(base, solevarPrompt.apex, {
      cotaBase: values.cotaBase,
      cotaVertice: values.cotaTapa,
      color: colorRef.current,
      baseEntityId: base.id,
    })
    if (!r.ok) {
      setError?.(r.error || 'No se pudo solevar.')
      return
    }
    consumeEntities(
      solevarPrompt.consumeIds || [base.id, solevarPrompt.apexEntityId],
      r.solid,
    )
    setToolHint(`Solevado · ${r.kind} · ${Number(r.solid.volumeM3).toFixed(2)} m³`)
  }, [solevarPrompt, closeSolevarPanel])

  const consumeSolidOperands = useCallback((operandSolids, resultSolid) => {
    const drop = new Set(operandSolids.map((s) => s.id))
    const dropEntities = new Set(sourceEntityIdsOfSolids(operandSolids))
    if (dropEntities.size) {
      objectsRef.current = objectsRef.current.filter((o) => !dropEntities.has(o.id))
      selectOne(null)
    }
    const next = [...(solids3dRef.current || []).filter((s) => !drop.has(s.id)), resultSolid]
    solids3dRef.current = next
    setSolids3d(next)
    setSelectedSolidIds([resultSolid.id])
    setDirty(true)
    setOp3d(null)
    setPanTick((n) => n + 1)
  }, [])

  /** Sólidos seleccionados + ligados a entidades 2D seleccionadas (iPad / multi). */
  const gatherSelectedSolids3d = useCallback(() => {
    const byId = new Map()
    for (const id of selectedSolidIdsRef.current || []) {
      const s = (solids3dRef.current || []).find((x) => x.id === id)
      if (s) byId.set(s.id, s)
    }
    for (const eid of selectedIdsRef.current || []) {
      const s = solidForSourceEntity(solids3dRef.current || [], eid)
      if (s) byId.set(s.id, s)
    }
    return [...byId.values()]
  }, [])

  const applyUnite3d = useCallback(() => {
    cutDraftRef.current = null
    // Segundo clic con menos de 2 sólidos → desactiva el comando.
    if (op3dRef.current === 'unir' && gatherSelectedSolids3d().length < 2) {
      setOp3d(null)
      setToolHint('Unir desactivado.')
      return
    }
    const sels = gatherSelectedSolids3d()
    if (sels.length < 2) {
      setOp3d('unir')
      setTool('seleccion')
      setToolHint('Unir: toque otro sólido para agregarlo (o seleccione dos o más) y pulse Unir de nuevo.')
      return
    }
    const r = uniteSolids(sels)
    if (!r.ok) {
      setToolHint(r.error || 'No se pudo unir.')
      return
    }
    pushHistory()
    consumeSolidOperands(sels, r.solid)
    setOp3d(null)
    setToolHint(`Unión · ${r.solid.volumeM3.toFixed(2)} m³`)
  }, [consumeSolidOperands, gatherSelectedSolids3d])

  const applySubtract3d = useCallback(() => {
    cutDraftRef.current = null
    // Segundo clic sin operandos suficientes → desactiva (no deja el comando pegado).
    if (op3dRef.current === 'sustraer' && gatherSelectedSolids3d().length < 2) {
      setOp3d(null)
      setToolHint('Sustraer desactivado. Seleccione base + sólidos a quitar y pulse Sustraer.')
      return
    }
    const sels = gatherSelectedSolids3d()
    if (sels.length < 2) {
      setOp3d('sustraer')
      setTool('seleccion')
      setToolHint('Sustraer: toque el sólido base y luego el/los a quitar; pulse Sustraer de nuevo.')
      return
    }
    const ids = selectedSolidIdsRef.current?.length
      ? selectedSolidIdsRef.current
      : sels.map((s) => s.id)
    const base = pickSubtractBase(sels, ids) || sels[0]
    const others = sels.filter((s) => s.id !== base.id)
    const r = subtractSolids(base, others)
    if (!r.ok) {
      setToolHint(r.error || 'No se pudo sustraer.')
      return
    }
    pushHistory()
    consumeSolidOperands([base, ...others], r.solid)
    // Resultado seleccionado; comando off para no bloquear la herramienta.
    setOp3d(null)
    setToolHint(`Sustracción · ${Number(r.solid.volumeM3).toFixed(2)} m³ · seleccione más sólidos y pulse Sustraer para continuar.`)
  }, [consumeSolidOperands, gatherSelectedSolids3d])

  const cancelCut3d = useCallback((hint = CUT_SOLID_MSG.cancelled) => {
    cutDraftRef.current = null
    setOp3d(null)
    setToolHint(hint)
    lastPt.current = null
    startPt.current = null
    drawing.current = false
    setPanTick((n) => n + 1)
  }, [])

  const beginCut3d = useCallback(() => {
    if (!mode3dRef.current) {
      setToolHint('Active el modo 3D para cortar.')
      return
    }
    if (op3dRef.current === 'cortar') {
      cancelCut3d(CUT_SOLID_MSG.cancelled)
      return
    }
    if (!isEsquema3dDrawView(view3dRef.current)) {
      setToolHint('Cambie a una vista plana para cortar.')
      return
    }
    const ids = selectedSolidIdsRef.current || []
    setOp3d('cortar')
    setTool('seleccion')
    if (ids.length === 1) {
      cutDraftRef.current = { phase: 'pick-a', solidId: ids[0], a: null, b: null }
      setToolHint(CUT_SOLID_MSG.pickCut)
      return
    }
    cutDraftRef.current = { phase: 'pick-solid', solidId: null, a: null, b: null }
    setToolHint(CUT_SOLID_MSG.pickSolid)
  }, [cancelCut3d])

  const finishCut3d = useCallback((a, b) => {
    const draft = cutDraftRef.current
    if (!draft?.solidId || !a || !b) {
      // Sin sólido o puntos: no es cancelación del usuario — pedir lo que falta.
      if (!draft?.solidId) setToolHint(CUT_SOLID_MSG.pickSolid)
      else setToolHint(CUT_SOLID_MSG.pickCut)
      setPanTick((n) => n + 1)
      return
    }
    if (Math.hypot(b.x - a.x, b.y - a.y) < 2) {
      setToolHint(CUT_SOLID_MSG.tooShort)
      cutDraftRef.current = { phase: 'pick-a', solidId: draft.solidId, a: null, b: null }
      setPanTick((n) => n + 1)
      return
    }
    const solid = (solids3dRef.current || []).find((s) => s.id === draft.solidId)
    const r = sliceSolidByViewLine(solid, a, b, view3dRef.current || 'top')
    if (!r.ok) {
      setToolHint(r.error || CUT_SOLID_MSG.noThrough)
      // Reintentar con el mismo sólido (aviso breve, sin cancelar el comando).
      cutDraftRef.current = { phase: 'pick-a', solidId: draft.solidId, a: null, b: null }
      lastPt.current = null
      startPt.current = null
      setPanTick((n) => n + 1)
      return
    }
    pushHistory()
    // El resultado del corte es entidad(es) sólida(s); se retira el contorno fuente.
    if (solid?.sourceEntityId) {
      objectsRef.current = objectsRef.current.filter((o) => o.id !== solid.sourceEntityId)
      selectOne(null)
    }
    const next = [...(solids3dRef.current || []).filter((s) => s.id !== draft.solidId), ...r.solids]
    solids3dRef.current = next
    setSolids3d(next)
    // Varios cortes seguidos: dejar Cortar activo sobre la pieza mayor.
    const main = [...r.solids].sort((x, y) => Number(y.volumeM3) - Number(x.volumeM3))[0]
    setSelectedSolidIds(main ? [main.id] : r.solids.map((s) => s.id))
    cutDraftRef.current = main
      ? { phase: 'pick-a', solidId: main.id, a: null, b: null }
      : null
    setOp3d('cortar')
    setDirty(true)
    setToolHint(
      `Corte · ${r.solids.map((s) => `${Number(s.volumeM3).toFixed(4)} m³`).join(' + ')} · ${CUT_SOLID_MSG.pickCut}`,
    )
    setPanTick((n) => n + 1)
  }, [])

  const hitSolid3dAt = useCallback((p) => {
    const list = solids3dRef.current || []
    const viewId = view3dRef.current || 'top'
    const orbit = solidsViewCamera(viewId, list, {
      orbitFree: !!orbitFreeRef.current,
      orbitAngles: orbitAnglesRef.current,
    })
    // Preferir el sólido de menor área proyectada bajo el clic (internos / el tocado).
    let best = null
    let bestArea = Infinity
    let bestIdx = -1
    for (let i = 0; i < list.length; i += 1) {
      const s = list[i]
      if (!hitSolidAtView(s, p, viewId, 0, orbit)) continue
      let area = Number.MAX_SAFE_INTEGER
      if (!orbit && viewId === 'top') {
        const bb = solidXyBounds(s)
        area = bb ? Math.abs(bb.w * bb.h) : Number.MAX_SAFE_INTEGER
      } else {
        const bb = solidsExportBounds([s], normalizeViewId(viewId), orbit)
        area = bb ? Math.abs(bb.w * bb.h) : Number.MAX_SAFE_INTEGER
      }
      if (area < bestArea || (area === bestArea && i > bestIdx)) {
        bestArea = area
        best = s
        bestIdx = i
      }
    }
    return best
  }, [])

  const selectSolid3d = useCallback((id, { additive = false } = {}) => {
    if (!id) {
      setSelectedSolidIds([])
      setPanTick((n) => n + 1)
      return
    }
    setSelectedSolidIds((prev) => {
      if (additive) {
        if (prev.includes(id)) return prev.filter((x) => x !== id)
        return [...prev, id]
      }
      return [id]
    })
    setPanTick((n) => n + 1)
  }, [])

  const setView3dSafe = useCallback((id) => {
    const vid = normalizeViewId(id)
    // Actualizar ref de inmediato para que el redibujo use la vista nueva.
    view3dRef.current = vid
    orbitAnglesRef.current = orbitAnglesForView(vid)
    setOrbitFree(false)
    orbitFreeRef.current = false
    setView3d(vid)
    if (op3dRef.current === 'cortar' || cutDraftRef.current) {
      cutDraftRef.current = null
      setOp3d(null)
      setToolHint(CUT_SOLID_MSG.cancelled)
    }
    // Cotas 3D: actualizar proyección 2D de la vista (hit-test y manijas).
    refreshBoundCotas3d(solids3dRef.current)
    const labels = {
      top: 'superior',
      bottom: 'inferior',
      front: 'frontal',
      back: 'posterior',
      left: 'lateral izquierda',
      right: 'lateral derecha',
    }
    setToolHint(isEsquema3dDrawView(vid)
      ? `Vista ${labels[vid] || vid}: puede dibujar, acotar y extruir sobre esta cara.`
      : 'Vista isométrica: inspección, mover y acotado (sin dibujar figuras).')
    setOrbitTick((n) => n + 1)
    setPanTick((n) => n + 1)
  }, [])

  const toggleOrbitFree = useCallback(() => {
    setOrbitFree((prev) => {
      const next = !prev
      orbitFreeRef.current = next
      if (next) {
        // Partir de la vista actual
        orbitAnglesRef.current = orbitAnglesForView(view3dRef.current || 'top')
        setToolHint('Giro libre: arrastre para orbitar. No modifica cotas ni dimensiones.')
      } else {
        setToolHint('Giro libre desactivado.')
      }
      setOrbitTick((n) => n + 1)
      return next
    })
  }, [])

  /** Sincroniza sólidos ligados a entidades 2D (posición, tamaño y volumen al instante). */
  const syncLinkedSolidsFromEntities = useCallback(() => {
    const solids = solids3dRef.current || []
    if (!solids.length) return false
    const { solids: next, changed } = syncSolidsWithEntities(solids, objectsRef.current || [])
    if (changed) {
      solids3dRef.current = next
      setSolids3d(next)
      setPanTick((n) => n + 1)
    }
    return changed
  }, [])

  /** Selecciona sólido y, si tiene contorno fuente, también la entidad (entidad única). */
  const selectSolidAndSource = useCallback((solid, { additive = false } = {}) => {
    if (!solid) {
      setSelectedSolidIds([])
      setCalcHoverSolidId(null)
      return
    }
    selectSolid3d(solid.id, { additive })
    // La selección del dibujo manda: limpia hover pegado del panel.
    if (!additive) setCalcHoverSolidId(null)
    if (!additive && solid.sourceEntityId) {
      const ent = objectsRef.current.find((o) => o.id === solid.sourceEntityId)
      if (ent) {
        selectOne(ent.id)
        if (SHAPE_TOOLS.has(ent.type)) syncMeasureFromObject(ent)
      }
    } else if (!additive) {
      selectOne(null)
    }
  }, [selectSolid3d])

  useEffect(() => {
    if (!autoActivateMap) return undefined
    const tmr = window.setTimeout(() => {
      try { activateMap() } catch { /* ignore */ }
    }, 160)
    return () => window.clearTimeout(tmr)
  }, [autoActivateMap, activateMap])

  // Tooltips institucionales (iPad / táctil / portátil): adoptar title del modal.
  useEffect(() => {
    const root = document.querySelector('[data-testid="esquema-modal-square"]')
    if (!root) return undefined
    adoptNativeTitlesInTree(root)
    const tmr = window.setTimeout(() => adoptNativeTitlesInTree(root), 80)
    return () => window.clearTimeout(tmr)
  }, [mode3d, view3d, tool, orbitFree, op3d])

  const bindMapPkClick = useCallback((map) => {
    if (!map || mapClickBoundRef.current) return
    if (!map.getLayer(ESQUEMA_MAPA_PK_FILL)) return
    const onClick = (e) => {
      const f = e.features?.[0]
      const pk = f ? featurePkId(f) : ''
      const lng = e.lngLat?.lng
      const lat = e.lngLat?.lat
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return
      const q = queryPkYAbscisaEnPunto(mapPlanoFcRef.current, lng, lat, pk)
      setMapPickInfo({
        pkId: q.pkId || pk || '—',
        abscisa: q.abscisa || '—',
        lat,
        lng,
      })
      setMapPropsOpen(true)
      setToolHint(q.pkId || pk
        ? `PK ${q.pkId || pk}${q.abscisa ? ` · Abs. ${q.abscisa}` : ''}`
        : (q.abscisa ? `Abs. ${q.abscisa}` : 'Sin PK en este punto'))
    }
    map.on('click', ESQUEMA_MAPA_PK_FILL, onClick)
    map.on('mouseenter', ESQUEMA_MAPA_PK_FILL, () => {
      try { map.getCanvas().style.cursor = 'pointer' } catch { /* ignore */ }
    })
    map.on('mouseleave', ESQUEMA_MAPA_PK_FILL, () => {
      try { map.getCanvas().style.cursor = '' } catch { /* ignore */ }
    })
    mapClickBoundRef.current = true
  }, [])

  const applyDibujoReferenciasLayers = useCallback((map) => {
    if (!map) return
    try { refsClickUnbindRef.current?.() } catch { /* ignore */ }
    refsClickUnbindRef.current = null
    const fc = buildDibujoReferenciasFeatureCollection(referenciaDibujosRef.current || [])
    ensureEsquemaDibujoReferenciasLayers(map, fc)
    if ((referenciaDibujosRef.current || []).length && typeof onReferenciaClickRef.current === 'function') {
      refsClickUnbindRef.current = bindEsquemaDibujoReferenciasClick(map, (info) => {
        try { setSidebarCollapsed(false) } catch { /* ignore */ }
        try { onReferenciaClickRef.current?.(info) } catch { /* ignore */ }
      })
    }
  }, [])

  const applyMapBasemap = useCallback((mode) => {
    const next = normalizarVistaBasemap(mode)
    const safe = SICOE_MAPA_VISTAS_CALLE.includes(next) ? next : 'calle'
    setMapBasemap(safe)
    const map = mapRef.current
    if (!map) return
    try {
      const url = sicoeBasemapStyleUrl(safe)
      const cam = {
        center: map.getCenter(),
        zoom: map.getZoom(),
        bearing: map.getBearing(),
        pitch: map.getPitch(),
      }
      map.once('style.load', () => {
        try { map.jumpTo(cam) } catch { /* ignore */ }
        try {
          if (mapPlanoFcRef.current) {
            mapClickBoundRef.current = false
            ensureEsquemaPkLayers(map, mapPlanoFcRef.current, mapCtx.pkId)
            bindMapPkClick(map)
          }
          applyDibujoReferenciasLayers(map)
          applySicoeBasemapTerrain(map, safe)
        } catch { /* ignore */ }
      })
      map.setStyle(url)
    } catch { /* ignore */ }
  }, [mapCtx.pkId, bindMapPkClick, applyDibujoReferenciasLayers])

  const finishPrintAreaCapture = async () => {
    const draft = printAreaDraftRef.current
    printAreaDraftRef.current = null
    printAreaSelectingRef.current = false
    setPrintAreaSelecting(false)
    const { w: cw, h: ch } = cssSize()
    const area = draft?.from && draft?.to
      ? normalizePrintAreaRect(draft.from, draft.to, { w: cw, h: ch })
      : null
    if (!area) {
      setToolHint('Área de impresión demasiado pequeña. Arrastre un rectángulo más grande o pulse Guardar de nuevo.')
      setPanTick((n) => n + 1)
      return
    }
    const map = mapRef.current
    if (!map) {
      setToolHint('Mapa no disponible para capturar.')
      deactivateMap()
      return
    }
    setBusy(true)
    try {
      await new Promise((r) => requestAnimationFrame(r))
      await new Promise((r) => setTimeout(r, 120))
      const dataUri = captureMapAreaToDataUrl(
        map.getCanvas(),
        area,
        mapOpacity,
        { mime: 'image/png' },
      )
      if (!dataUri) {
        setToolHint('No se pudo capturar el mapa. Intente de nuevo.')
        return
      }
      const corners = mapCssRectToLngLatCorners(map, area)
      const span = corners ? geoSpanMetersFromLngLatCorners(corners) : null
      const placement = span
        ? printAreaToScaledWorldRect(area, panRef.current, zoomRef.current || 1, span)
        : printAreaToWorldRect(area, panRef.current, zoomRef.current || 1)
      if (!placement) {
        setToolHint('No se pudo calcular la escala real del mapa. Intente de nuevo.')
        return
      }
      deactivateMap()
      await insertBackgroundImageFromDataUri(dataUri, placement)
      // Ajusta la vista (zoom visual) al fondo escalado; no altera PX_PER_METER.
      fitViewToObjects(objectsRef.current.filter((o) => !(o.type === 'image' && o.fit)))
      const scaleHint = span
        ? ` Escala real: ${span.widthM.toFixed(1)} m × ${span.heightM.toFixed(1)} m.`
        : ''
      setToolHint(`Mapa insertado como fondo.${scaleHint} Puede dibujar encima y guardar el esquema.`)
      setSavePrompt({ title: String(esquemaNombreRef.current || '').trim() })
    } finally {
      setBusy(false)
      setPanTick((n) => n + 1)
    }
  }

  useEffect(() => {
    if (!mapActive) {
      destroyMap()
      mapClickBoundRef.current = false
      return undefined
    }
    const host = mapHostRef.current
    if (!host) return undefined
    let cancelled = false
    const ctx = mapCtx
    const center = ctx.hasPoint
      ? [ctx.lng, ctx.lat]
      : [ESQUEMA_MAPA_CENTER_DEFAULT.lng, ESQUEMA_MAPA_CENTER_DEFAULT.lat]
    const zoom = ctx.hasPoint || ctx.hasPk
      ? ESQUEMA_MAPA_ZOOM_CON_UBICACION
      : ESQUEMA_MAPA_ZOOM_DEFAULT
    const style = sicoeBasemapStyleUrl(mapBasemap)
    const mapBearing = huellaMode ? 0 : ESQUEMA_MAPA_NORTH_BEARING
    const { map, error } = crearMapboxMapSeguro(host, {
      style,
      center,
      zoom,
      bearing: mapBearing,
      preserveDrawingBuffer: true,
      attributionControl: true,
      interactive: true,
    })
    if (error || !map) {
      setMapError(error || 'Mapa no disponible')
      mapActiveRef.current = false
      setMapActive(false)
      return undefined
    }
    mapRef.current = map
    try { map.dragRotate.disable() } catch { /* ignore */ }
    try { map.touchZoomRotate.disableRotation() } catch { /* ignore */ }
    try { map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right') } catch { /* ignore */ }

    const onMapViewChange = () => {
      if (cancelled || mapRef.current !== map) return
      syncCanvasToMapRef.current()
    }
    map.on('move', onMapViewChange)
    map.on('zoom', onMapViewChange)
    map.on('resize', onMapViewChange)

    const loadPlanoYCapas = async () => {
      try { applySicoeBasemapTerrain(map, mapBasemap) } catch { /* ignore */ }
      try { map.resize() } catch { /* ignore */ }

      const applyHuellaOrMapOrigin = () => {
        const mapCenter = mapCenterAsGeoOrigin(map)
        if (!huellaMode) {
          mapGeoOriginRef.current = mapCenter
          return
        }
        const escenaHint = initialDibujoEscena
          || (initialOriginLngLat ? { origin_lnglat: initialOriginLngLat } : null)
        const resolved = resolveHuellaMapOrigin({
          objects: objectsRef.current,
          coordRows: coordRowsRef.current || initialCoordRows,
          escena: escenaHint,
          fallbackLngLat: mapCenter,
        })
        if (resolved?.lngLat) {
          mapGeoOriginRef.current = resolved.lngLat
          if (resolved.gk) coordOriginRef.current = resolved.gk
        } else {
          mapGeoOriginRef.current = mapCenter
        }
        // Encuadrar nodos Gauss si existen, para que el zoom no quede anclado al PK ajeno.
        try {
          const nodos = (objectsRef.current || []).filter((o) => (
            o?.type === 'nodo'
            && Number.isFinite(Number(o.norte))
            && Number.isFinite(Number(o.este))
          ))
          if (nodos.length && map) {
            const pts = nodos
              .map((n) => gkBogotaToWgs84(Number(n.este), Number(n.norte)))
              .filter(Boolean)
            if (pts.length) {
              const lngs = pts.map((p) => p.lng)
              const lats = pts.map((p) => p.lat)
              map.fitBounds(
                [
                  [Math.min(...lngs), Math.min(...lats)],
                  [Math.max(...lngs), Math.max(...lats)],
                ],
                {
                  padding: 72,
                  maxZoom: 20,
                  duration: 0,
                  bearing: mapBearing,
                  pitch: 0,
                },
              )
            }
          }
        } catch { /* ignore */ }
      }

      if (!contratoId) {
        if (!cancelled && mapRef.current === map) {
          ensureEsquemaTramoLayers(map, ctx)
          if (ctx.hasTramo) {
            fitEsquemaMapCamera(map, { type: 'FeatureCollection', features: [] }, ctx, { bearing: mapBearing })
          }
          applyHuellaOrMapOrigin()
          try { mapZoomBaselineRef.current = map.getZoom() } catch { mapZoomBaselineRef.current = null }
          syncCanvasToMapRef.current()
        }
        setToolHint((h) => h || 'Sin contrato: mapa sin polígonos PK. Use Paneo para elegir el sector.')
        return
      }
      try {
        const row = await getContratoPlanoGeojson(API_BASE, contratoId, authToken)
        if (cancelled || mapRef.current !== map) return
        mapContratoMetaRef.current = {
          centro_lat: row?.centro_lat,
          centro_lng: row?.centro_lng,
        }
        const planoFc = buildEsquemaPlanoFc(row?.plano_geojson)
        mapPlanoFcRef.current = planoFc
        mapClickBoundRef.current = false
        ensureEsquemaPkLayers(map, planoFc, ctx.pkId)
        ensureEsquemaTramoLayers(map, ctx)
        bindMapPkClick(map)
        applyDibujoReferenciasLayers(map)
        fitEsquemaMapCamera(map, planoFc, ctx, {
          centro_lat: row?.centro_lat,
          centro_lng: row?.centro_lng,
          bearing: mapBearing,
        })
        // Huella: anclar al Gauss de la escena (no al centro del PK tras el fit).
        applyHuellaOrMapOrigin()
        try { mapZoomBaselineRef.current = map.getZoom() } catch { mapZoomBaselineRef.current = null }
        syncCanvasToMapRef.current()
        // Sanear polígonos/líneas sentidoEje ya guardados (picos/cruces antiguos).
        if (!sentidoEjeSanitizedRef.current && mapPlanoFcRef.current && objectsRef.current?.length) {
          sentidoEjeSanitizedRef.current = true
          try {
            const mapNow = mapRef.current
            const lngLatToWorld = (mapNow && typeof mapNow.project === 'function')
              ? (lng, lat) => lngLatToCanvasWorld(mapNow, lng, lat, panRef.current, zoomRef.current)
              : null
            const worldToLngLat = (mapNow && typeof mapNow.unproject === 'function')
              ? (x, y) => canvasWorldToLngLat(mapNow, x, y, panRef.current, zoomRef.current)
              : null
            const sanitized = redensifySentidoEjeObjects(objectsRef.current, mapPlanoFcRef.current, {
              origin: coordOriginRef.current,
              lngLatToWorld,
              worldToLngLat,
            })
            if (sanitized.changed) {
              objectsRef.current = sanitized.objects
              try { syncCanvasToMapRef.current() } catch { /* ignore */ }
              try { redrawRef.current?.(draftRef.current) } catch { /* ignore */ }
            }
          } catch { /* ignore */ }
        }
        if (ctx.hasPk) applyEsquemaPkSelectionStyle(map, ctx.pkId)
      } catch {
        if (!cancelled) {
          setMapError('No se pudo cargar el plano PK del contrato')
          applyHuellaOrMapOrigin()
          try { mapZoomBaselineRef.current = map.getZoom() } catch { mapZoomBaselineRef.current = null }
          syncCanvasToMapRef.current()
        }
      }
    }

    const onLoad = () => { loadPlanoYCapas() }
    if (map.loaded()) onLoad()
    else map.once('load', onLoad)

    const ro = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
        try { map.resize() } catch { /* ignore */ }
        if (!cancelled && mapRef.current === map) syncCanvasToMapRef.current()
      })
      : null
    if (ro) ro.observe(host)

    return () => {
      cancelled = true
      try { map.off('move', onMapViewChange) } catch { /* ignore */ }
      try { map.off('zoom', onMapViewChange) } catch { /* ignore */ }
      try { map.off('resize', onMapViewChange) } catch { /* ignore */ }
      ro?.disconnect()
      destroyMap()
      mapClickBoundRef.current = false
      try { refsClickUnbindRef.current?.() } catch { /* ignore */ }
      refsClickUnbindRef.current = null
      mapGeoOriginRef.current = null
    }
    // Solo al activar/desactivar: capa vía applyMapBasemap; contexto se lee al montar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapActive, destroyMap, contratoId, authToken, bindMapPkClick, applyDibujoReferenciasLayers, huellaMode])

  // Actualizar capas de referencia cuando llegan / cambian (mapa ya activo).
  useEffect(() => {
    const map = mapRef.current
    if (!mapActive || !map) return
    applyDibujoReferenciasLayers(map)
  }, [mapActive, referenciaDibujos, applyDibujoReferenciasLayers])

  const pointerDistance = () => {
    const pts = [...pointersRef.current.values()]
    if (pts.length < 2) return 0
    return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
  }

  const pointerMidpoint = () => {
    const pts = [...pointersRef.current.values()]
    if (pts.length < 2) return { x: 0, y: 0 }
    return { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 }
  }

  const beginPinchIfNeeded = () => {
    if (pointersRef.current.size !== 2) return
    const dist = pointerDistance()
    if (dist < 8) return
    // Cancelar cualquier trazo en curso: el pellizco no debe dibujar
    drawing.current = false
    draftRef.current = null
    dragRef.current = null
    panDragRef.current = null
    const mid = pointerMidpoint()
    pinchRef.current = {
      dist0: dist,
      zoom0: zoomRef.current || 1,
      midX: mid.x,
      midY: mid.y,
      pan0: { ...panRef.current },
    }
  }

  const setMeasureArmedBoth = (armed) => {
    measureArmedRef.current = !!armed
    setMeasureArmed(!!armed)
  }

  const armMeasureFromInputs = (w = measureWRef.current, h = measureHRef.current) => {
    setMeasureArmedBoth(!!(parsePositive(w) || parsePositive(h)))
  }

  const updateDynHud = (text, typing) => {
    const s = lastScreenRef.current
    setDynHud({
      text: text || '',
      typing: !!typing,
      x: (s?.x || 24) + 16,
      y: (s?.y || 24) + 16,
    })
  }

  const headingDegFrom = (from, to) => {
    if (!from || !to) return ''
    const deg = radToDeg(Math.atan2(to.y - from.y, to.x - from.x))
    return String(Math.round(((deg % 360) + 360) % 360))
  }

  const updatePolyHud = (typing = false) => {
    const s = lastScreenRef.current
    const pts = draftRef.current?.type === 'polilinea' ? (draftRef.current.points || []) : []
    const last = pts[pts.length - 1]
    const toward = lastPt.current || last
    setPolyHud({
      dist: polyDistRef.current,
      ang: polyAngRef.current,
      field: polyFieldRef.current,
      typing: !!typing,
      liveDist: last && toward ? formatMeters(dist(last, toward)) : '',
      liveAng: last && toward ? `${headingDegFrom(last, toward)}°` : '',
      x: (s?.x || 24) + 16,
      y: (s?.y || 24) + 16,
      visible: toolRef.current === 'polilinea' && pts.length > 0,
    })
  }

  const readPolyDyn = () => polarFromFields(polyDistRef.current, polyAngRef.current)

  const clearPolyFields = () => {
    polyDistRef.current = ''
    polyAngRef.current = ''
    polyFieldRef.current = 'dist'
    updatePolyHud(false)
  }

  const clearDynBuffer = () => {
    dynBufferRef.current = ''
    polyDistRef.current = ''
    polyAngRef.current = ''
    polyFieldRef.current = 'dist'
    updateDynHud('', false)
    updatePolyHud(false)
  }

  const activeMeasureMeters = () => {
    const dyn = parseDynMeasure(dynBufferRef.current)
    if (dyn && (dyn.w != null || dyn.h != null)) return dyn
    if (!measureArmedRef.current) return null
    const w = parsePositive(measureWRef.current)
    const h = parsePositive(measureHRef.current)
    if (w == null && h == null) return null
    return { w, h }
  }

  const applyMeasureToShape = (shape, toolId, a, b, { force = false } = {}) => {
    const dyn = parseDynMeasure(dynBufferRef.current)
    const toolbar = {
      w: parsePositive(measureWRef.current),
      h: parsePositive(measureHRef.current),
    }
    const src = (dyn && (dyn.w != null || dyn.h != null))
      ? dyn
      : ((force || measureArmedRef.current) ? toolbar : null)
    const wVal = src?.w != null ? metersToWorld(src.w) : null
    const hVal = src?.h != null ? metersToWorld(src.h) : null
    const signX = b.x >= a.x ? 1 : -1
    const signY = b.y >= a.y ? 1 : -1

    if (toolId === 'elipse') {
      const circle = (wVal != null && hVal == null)
      return {
        ...shape,
        ...ellipseFromCenter(a.x, a.y, b.x, b.y, {
          circle,
          rxWorld: wVal,
          ryWorld: hVal != null ? hVal : (circle ? wVal : null),
        }),
      }
    }

    if (!src && toolId !== 'elipse') {
      return { ...shape, x1: a.x, y1: a.y, x2: b.x, y2: b.y }
    }

    if (toolId === 'linea' || toolId === 'flecha' || toolId === 'cota') {
      if (!wVal) return { ...shape, x1: a.x, y1: a.y, x2: b.x, y2: b.y }
      const ang = Math.atan2(b.y - a.y, b.x - a.x)
      return {
        ...shape,
        x1: a.x,
        y1: a.y,
        x2: a.x + Math.cos(ang) * wVal,
        y2: a.y + Math.sin(ang) * wVal,
      }
    }

    // Rectángulo: ancho y alto independientes desde la esquina
    if (BOX_TOOLS.has(toolId)) {
      if (!wVal && !hVal) return { ...shape, x1: a.x, y1: a.y, x2: b.x, y2: b.y }
      const finalW = wVal || Math.abs(b.x - a.x) || 1
      const finalH = hVal || Math.abs(b.y - a.y) || 1
      return {
        ...shape,
        x1: a.x,
        y1: a.y,
        x2: a.x + signX * finalW,
        y2: a.y + signY * finalH,
      }
    }

    // Triángulo: ancho y alto en metros (si falta uno, se toma del arrastre)
    if (!wVal && !hVal) return { ...shape, x1: a.x, y1: a.y, x2: b.x, y2: b.y }
    const finalW = wVal || Math.abs(b.x - a.x) || 1
    const finalH = hVal || Math.abs(b.y - a.y) || finalW
    return {
      ...shape,
      x1: a.x,
      y1: a.y,
      x2: a.x + signX * finalW,
      y2: a.y + signY * finalH,
    }
  }

  const measureLabelFor = (toolId, a, b) => {
    if (toolId === 'linea' || toolId === 'flecha' || toolId === 'cota') {
      return formatMeters(dist(a, b))
    }
    if (toolId === 'elipse') {
      const rx = Math.abs(b.x - a.x) / 2
      const ry = Math.abs(b.y - a.y) / 2
      if (Math.abs(rx - ry) < 2) return `R ${formatMeters(rx)}`
      return `${formatMeters(rx).replace(/ m$/, '')} × ${formatMeters(ry)}`
    }
    const w = formatMeters(Math.abs(b.x - a.x)).replace(/ m$/, '')
    const h = formatMeters(Math.abs(b.y - a.y))
    return `${w} × ${h}`
  }

  // El marcador visible (8–13 px) es la zona caliente; no un disco menor de 6.5 px.
  const snapThreshold = () => snapThresholdWorld(zoomRef.current)
  /** OSNAP de sólidos: distancia fija en pantalla (independiente del zoom). */
  const solidSnapThreshold = () => solidSnapThresholdWorld(zoomRef.current, 16)
  const handleHitThreshold = () => 10 / (zoomRef.current || 1)
  const currentOrbitCamera = () => {
    if (!mode3dRef.current) return null
    return solidsViewCamera(view3dRef.current || 'top', solids3dRef.current || [], {
      orbitFree: !!orbitFreeRef.current,
      orbitAngles: orbitAnglesRef.current,
    })
  }

  const snapSearchObjects = () => {
    const list = objectsRef.current || []
    const draft = draftRef.current
    if (toolRef.current === 'polilinea' && draft?.type === 'polilinea') {
      const extras = (draft.points || []).slice(0, -1).map((pt, i) => ({
        id: `__dp${i}`,
        type: 'nodo',
        x: pt.x,
        y: pt.y,
      }))
      return extras.length ? [...list, ...extras] : list
    }
    return list
  }

  /** Marca profundidad de vista 3D en una entidad recién dibujada (OSNAP / cara). */
  const withViewDepth3d = (shape) => {
    if (!shape || !mode3dRef.current || !isEsquema3dDrawView(view3dRef.current)) return shape
    const viewId = normalizeViewId(view3dRef.current)
    const mode = extrudeModeForView(viewId)
    if (mode !== 'length') {
      return { ...shape, viewPlane: viewId }
    }
    let depth = null
    const snap = snapRef.current
    if (snap && Number.isFinite(Number(snap.faceDepthWorld))) {
      depth = Number(snap.faceDepthWorld)
    } else {
      const inferred = inferFaceDepthForExtrude(shape, solids3dRef.current || [], viewId)
      if (inferred.source !== 'plane') depth = inferred.faceDepthWorld
    }
    const next = { ...shape, viewPlane: viewId }
    if (depth != null && Number.isFinite(depth)) next.viewDepthWorld = depth
    return next
  }

  const snapWorldPoint = (p, { fromPoint = null, excludeId = null, allowPerp = true } = {}) => {
    // OSNAP 3D de sólidos en cualquier vista de dibujo (e iso si aplica): siempre.
    if (mode3dRef.current && (isEsquema3dDrawView(view3dRef.current) || isEsquema3dIsoView(view3dRef.current) || orbitFreeRef.current)) {
      const viewId = normalizeViewId(view3dRef.current)
      const orbit = currentOrbitCamera()
      const thr = solidSnapThreshold()
      let bestFace = null
      let bestDist = thr
      for (const solid of solids3dRef.current || []) {
        for (const sp of solidOsnapPoints(solid, viewId, 0, orbit)) {
          const d = Math.hypot(p.x - sp.x, p.y - sp.y)
          if (d < bestDist) {
            bestDist = d
            bestFace = sp
          }
        }
      }
      if (bestFace) {
        snapRef.current = bestFace
        return {
          x: bestFace.x,
          y: bestFace.y,
          world: bestFace.world || null,
          solidId: bestFace.solidId || null,
          snapKind: bestFace.kind || null,
          faceDepthWorld: bestFace.faceDepthWorld,
        }
      }
    }
    const hit = findSnap(p, snapSearchObjects(), {
      threshold: snapThreshold(),
      fromPoint,
      allowNear: true,
      excludeId,
      // Igual que Línea: ⊥ solo engancha si el cursor está cerca del pie, no bloquea 45°.
      allowPerp: allowPerp !== false,
    })
    const discrete = hit && hit.kind !== 'near'
    if (discrete) {
      snapRef.current = hit
      return { x: hit.x, y: hit.y }
    }
    const drawingLine = fromPoint && (
      LINE_TOOLS.has(toolRef.current) || toolRef.current === 'polilinea' || toolRef.current === 'cota'
    )
    if (drawingLine) {
      const ortho = applySoftOrtho(fromPoint, p, {
        // Ejes cartesianos fijos del lienzo (0/90/180/270), no la última figura
        referenceAngle: 0,
      })
      if (ortho) {
        if (hit?.kind === 'near') {
          const dNear = Math.hypot(p.x - hit.x, p.y - hit.y)
          const dOrtho = Math.hypot(p.x - ortho.x, p.y - ortho.y)
          if (dNear <= dOrtho) {
            snapRef.current = hit
            return { x: hit.x, y: hit.y }
          }
        }
        snapRef.current = ortho
        return { x: ortho.x, y: ortho.y }
      }
    }
    if (hit) {
      snapRef.current = hit
      return { x: hit.x, y: hit.y }
    }
    snapRef.current = null
    return p
  }

  const syncMeasureFromObject = (obj) => {
    if (!obj || !SHAPE_TOOLS.has(obj.type)) return
    // Rellena la barra para «Aplicar a selección», pero NO arma la medida del próximo trazo
    setMeasureArmedBoth(false)
    if (obj.lineStyle) {
      const ls = normalizeLineStyle(obj.lineStyle)
      setLineStyle(ls)
      lineStyleRef.current = ls
    }
    if (obj.width != null && Number.isFinite(Number(obj.width))) {
      setWidth(Number(obj.width))
      widthRef.current = Number(obj.width)
    }
    if (LINE_TOOLS.has(obj.type)) {
      setMeasureW(worldToMeters(dist({ x: obj.x1, y: obj.y1 }, { x: obj.x2, y: obj.y2 })).toFixed(2))
      setMeasureH('')
      return
    }
    if (obj.type === 'elipse') {
      setMeasureW(worldToMeters(Math.abs(obj.x2 - obj.x1) / 2).toFixed(2))
      setMeasureH(worldToMeters(Math.abs(obj.y2 - obj.y1) / 2).toFixed(2))
      return
    }
    setMeasureW(worldToMeters(Math.abs(obj.x2 - obj.x1)).toFixed(2))
    setMeasureH(worldToMeters(Math.abs(obj.y2 - obj.y1)).toFixed(2))
  }

  const copySelected = () => {
    const ids = selectedIdsRef.current
    const objs = objectsRef.current.filter((o) => ids.has(o.id) && o.type !== 'image')
    if (!objs.length) return false
    clipboardRef.current = cloneScene(objs)
    setHasClipboard(true)
    return true
  }

  const pasteClipboard = () => {
    if (!clipboardRef.current) return false
    pushHistory()
    const offset = 24 / (zoomRef.current || 1)
    const source = Array.isArray(clipboardRef.current) ? clipboardRef.current : [clipboardRef.current]
    const idMap = new Map()
    const copies = cloneScene(source).map((copy) => {
      const oldId = copy.id
      copy.id = uid()
      if (oldId) idMap.set(oldId, copy.id)
      return translateObject(copy, offset, offset)
    })
    // Clonar sólidos ligados a los contornos pegados (misma entidad).
    const solidCopies = []
    for (const solid of solids3dRef.current || []) {
      const newEntId = solid.sourceEntityId ? idMap.get(solid.sourceEntityId) : null
      if (!newEntId) continue
      const ent = copies.find((c) => c.id === newEntId)
      if (!ent || !solid.extrudeParams) continue
      const r = refreshSolidFromSourceEntity(
        { ...solid, id: uid(), sourceEntityId: newEntId },
        ent,
      )
      if (r.ok) solidCopies.push(r.solid)
    }
    if (solidCopies.length) {
      const nextSolids = [...(solids3dRef.current || []), ...solidCopies]
      solids3dRef.current = nextSolids
      setSolids3d(nextSolids)
      setSelectedSolidIds(solidCopies.map((s) => s.id))
    }
    clipboardRef.current = cloneScene(copies)
    setHasClipboard(true)
    objectsRef.current = [...objectsRef.current, ...copies]
    selectIds(copies.map((c) => c.id))
    if (copies.some((c) => c.type === 'texto')) {
      // Asegura overlay de edición tras copiar/pegar texto
      setTool('seleccion')
      toolRef.current = 'seleccion'
    }
    if (copies.length === 1) {
      if (SHAPE_TOOLS.has(copies[0].type)) syncMeasureFromObject(copies[0])
      if (copies[0].lineStyle) {
        const ls = normalizeLineStyle(copies[0].lineStyle)
        setLineStyle(ls)
        lineStyleRef.current = ls
      }
      if (copies[0].width != null) {
        setWidth(copies[0].width)
        widthRef.current = copies[0].width
      }
    }
    setDirty(true)
    setPanTick((n) => n + 1)
    return true
  }

  const finishPolyline = () => {
    const draft = draftRef.current
    if (!draft || draft.type !== 'polilinea') return false
    const pts = (draft.points || []).filter((pt) => pt && Number.isFinite(pt.x) && Number.isFinite(pt.y))
    draftRef.current = null
    drawing.current = false
    clearPolyFields()
    if (pts.length < 2) {
      snapRef.current = null
      setLiveMeasure('')
      redraw()
      return true
    }
    pushHistory()
    const obj = { ...draft, points: pts }
    // Tipo Polígono: cerrar automáticamente contra el primer punto.
    if (dibujoTipoRef.current === 'poligono' && pts.length >= 3) {
      obj.closed = true
    }
    objectsRef.current = [...objectsRef.current, obj]
    selectOne(obj.id)
    setDirty(true)
    snapRef.current = null
    setLiveMeasure('')
    redraw()
    return true
  }

  const editableSelection = () => objectsRef.current.filter((o) => (
    selectedIdsRef.current.has(o.id) && !(o.type === 'image' && o.fit)
  ))

  const applyMirrorDecision = (keepOriginal) => {
    if (!mirrorPrompt?.copies?.length) {
      setMirrorPrompt(null)
      return
    }
    pushHistory()
    const copies = mirrorPrompt.copies.map((o) => ({ ...o, id: uid() }))
    const rm = new Set(keepOriginal ? [] : (mirrorPrompt.sourceIds || []))
    objectsRef.current = [
      ...objectsRef.current.filter((o) => !rm.has(o.id)),
      ...copies,
    ]
    selectIds(copies.map((o) => o.id))
    setMirrorPrompt(null)
    mirrorAxisRef.current = null
    setDirty(true)
    redraw()
  }

  const applyArrayRect = () => {
    const group = editableSelection()
    if (!group.length) {
      setToolHint('Seleccione entidades para la matriz')
      return
    }
    const rows = Math.max(1, Math.floor(Number(String(arrayRows).replace(',', '.')) || 1))
    const cols = Math.max(1, Math.floor(Number(String(arrayCols).replace(',', '.')) || 1))
    const dxMeters = Number(String(arrayDx).replace(',', '.'))
    const dyMeters = Number(String(arrayDy).replace(',', '.'))
    if (!Number.isFinite(dxMeters) || !Number.isFinite(dyMeters)) return
    const copies = arrayRectangular(cloneScene(group), { rows, cols, dxMeters, dyMeters })
      .map((o) => ({ ...o, id: uid() }))
    if (!copies.length) {
      setToolHint('Indique al menos 2 filas o 2 columnas')
      return
    }
    pushHistory()
    objectsRef.current = [...objectsRef.current, ...copies]
    selectIds([...group.map((o) => o.id), ...copies.map((o) => o.id)])
    setDirty(true)
    setToolHint('')
    redraw()
  }

  const applyArrayPolarAt = (center) => {
    const group = editableSelection()
    if (!group.length || !center) {
      setToolHint('Seleccione entidades e indique el centro')
      return
    }
    const count = Math.max(1, Math.floor(Number(String(arrayCount).replace(',', '.')) || 1))
    const angleDeg = Number(String(arrayAngle).replace(',', '.'))
    const copies = arrayPolar(cloneScene(group), { center, count, angleDeg })
      .map((o) => ({ ...o, id: uid() }))
    if (!copies.length) {
      setToolHint('Indique al menos 2 copias')
      return
    }
    pushHistory()
    objectsRef.current = [...objectsRef.current, ...copies]
    selectIds([...group.map((o) => o.id), ...copies.map((o) => o.id)])
    setDirty(true)
    setToolHint('')
    redraw()
  }

  /** Ancla de cota 3D: world del OSNAP o unproject del plano de la vista (caras). */
  const cota3dAnchorFromPoint = (pt) => {
    if (!pt) return null
    if (snapHasWorld3d(pt)) {
      return {
        x: pt.x,
        y: pt.y,
        world: pt.world,
        solidId: pt.solidId || null,
        snapKind: pt.snapKind || pt.kind || null,
      }
    }
    const viewId = normalizeViewId(view3dRef.current || 'top')
    if (!isEsquema3dDrawView(viewId)) return null
    const depth = Number.isFinite(Number(pt.faceDepthWorld))
      ? Number(pt.faceDepthWorld)
      : 0
    const world = canvasToWorldOnViewPlane(pt, viewId, { faceDepthWorld: depth })
    return {
      x: pt.x,
      y: pt.y,
      world,
      solidId: null,
      snapKind: null,
    }
  }

  /** Cota lineal: 3D real si hay anclas world; si no, H/V 2D de siempre. */
  const buildLinearCota = (a, b, extras = {}) => {
    if (!mode3dRef.current) {
      return createCota(a, b, extras)
    }
    const viewId = normalizeViewId(view3dRef.current || 'top')
    const isoOrOrbit = isEsquema3dIsoView(viewId) || !!orbitFreeRef.current
    const anchorA = cota3dAnchorFromPoint(a)
    const anchorB = cota3dAnchorFromPoint(b)
    if (isoOrOrbit && (!anchorA || !anchorB)) {
      setToolHint('Acotado: enganche dos puntos OSNAP del sólido (vértice, medio o centro)')
      return null
    }
    if (anchorA && anchorB) {
      return createCota3d(anchorA, anchorB, {
        ...extras,
        viewPlane: viewId,
      })
    }
    return createCota(a, b, extras)
  }

  /** Tras mover/editar sólidos: cotas amarradas acompañan y actualizan medida. */
  const refreshBoundCotas3d = (solids = solids3dRef.current) => {
    const viewId = normalizeViewId(view3dRef.current || 'top')
    const orbit = currentOrbitCamera()
    const { objects, changed } = syncBoundCotas3d(objectsRef.current || [], solids || [], {
      viewId,
      orbit,
    })
    if (changed) {
      objectsRef.current = objects
      setDirty(true)
    }
    return changed
  }

  const commitCotaObj = (shape) => {
    if (!shape) return false
    pushHistory()
    const placed = { ...shape, id: uid(), color: colorRef.current, width: Math.min(1.5, widthRef.current) }
    placed.text = cotaText(placed)
    objectsRef.current = [...objectsRef.current, placed]
    selectOne(placed.id)
    setDirty(true)
    setLiveMeasure(placed.text)
    anglePickRef.current = { lines: [], points: [] }
    setToolHint('')
    redraw()
    return true
  }

  const placeSpecialCota = (p) => {
    const mode = cotaModeRef.current
    if (mode === 'area') {
      const label = createAreaLabelFromClick(objectsRef.current, p.x, p.y, colorRef.current)
      if (!label) {
        setToolHint('Área: clic dentro de una región cerrada (rectas y curvas)')
        return false
      }
      pushHistory()
      const withId = { ...label, id: uid() }
      objectsRef.current = [...objectsRef.current, withId]
      selectOne(withId.id)
      setDirty(true)
      setLiveMeasure(withId.text)
      setToolHint('')
      redraw()
      return true
    }
    if (mode === 'radio' || mode === 'diametro') {
      const hit = hitTest(p)
      if (!hit || hit.type !== 'elipse') {
        setToolHint(mode === 'radio' ? 'Seleccione un círculo o elipse' : 'Seleccione un círculo')
        return false
      }
      const extras = { color: colorRef.current, width: Math.min(1.5, widthRef.current) }
      const shape = mode === 'radio'
        ? createCotaRadio(hit, p, extras)
        : createCotaDiametro(hit, p, extras)
      return commitCotaObj(shape)
    }
    if (mode === 'angle') {
      const hit = hitTest(p)
      const seg = segmentFromEntity(hit, p)
      const pick = anglePickRef.current
      if (seg) {
        pick.lines = [...(pick.lines || []), { seg, pick: { x: p.x, y: p.y } }]
        pick.points = []
        if (pick.lines.length >= 2) {
          const [a, b] = pick.lines
          const shape = createCotaFromSegments(a.seg, b.seg, { pickA: a.pick, pickB: b.pick })
          if (!shape) {
            setToolHint('Las líneas no se intersectan')
            pick.lines = []
            return false
          }
          return commitCotaObj(shape)
        }
        setToolHint('Ángulo: seleccione la segunda línea (o tres puntos)')
        return false
      }
      const snapped = snapWorldPoint(p)
      pick.points = [...(pick.points || []), { x: snapped.x, y: snapped.y }]
      pick.lines = []
      if (pick.points.length >= 3) {
        const [v, a, b] = pick.points
        return commitCotaObj(createCotaAngle(v, a, b))
      }
      setToolHint(pick.points.length === 1
        ? 'Ángulo: indique un punto sobre el primer rayo'
        : 'Ángulo: indique un punto sobre el segundo rayo')
      return false
    }
    return false
  }

  const applyJoinLines = () => {
    const ids = [...selectedIdsRef.current]
    const selectedLines = objectsRef.current.filter((o) => (o.type === 'linea' || o.type === 'polilinea') && ids.includes(o.id))
    const scopeIds = selectedLines.length >= 2 ? selectedLines.map((o) => o.id) : null
    const result = joinIntersectingLines(objectsRef.current, scopeIds)
    if (result.joined < 1) {
      setToolHint('No hay líneas con intersección real para unir')
      return false
    }
    pushHistory()
    objectsRef.current = result.objects
    selectOne(null)
    setDirty(true)
    setToolHint(result.joined === 1 ? '1 tramo unido en los cruces' : `${result.joined} tramos unidos en los cruces`)
    redraw()
    return true
  }

  const applyZOrder = (direction) => {
    const ids = [...selectedIdsRef.current]
    const next = reorderZOrder(objectsRef.current, ids, direction)
    if (next === objectsRef.current) return false
    pushHistory()
    objectsRef.current = next
    setDirty(true)
    redraw()
    return true
  }

  const deleteSelected = () => {
    const ids = selectedIdsRef.current
    const solidIds = selectedSolidIdsRef.current || []
    if (!ids.size && !solidIds.length) return false
    if (!solidIds.length) {
      const removable = objectsRef.current.filter((o) => ids.has(o.id) && !(o.type === 'image' && o.fit))
      if (!removable.length) return false
    }
    pushHistory()
    // Borrar sólidos seleccionados y sus contornos fuente (entidad única).
    if (solidIds.length) {
      const dropSolids = new Set(solidIds)
      const dropEntities = new Set(
        sourceEntityIdsOfSolids((solids3dRef.current || []).filter((s) => dropSolids.has(s.id))),
      )
      for (const id of ids) dropEntities.add(id)
      solids3dRef.current = (solids3dRef.current || []).filter((s) => !dropSolids.has(s.id))
      setSolids3d(solids3dRef.current)
      setSelectedSolidIds([])
      objectsRef.current = objectsRef.current.filter((o) => (
        !dropEntities.has(o.id) || (o.type === 'image' && o.fit)
      ))
    } else {
      // Al borrar contornos, borrar también sus sólidos ligados.
      solids3dRef.current = dropSolidsForEntities(solids3dRef.current || [], ids)
      setSolids3d(solids3dRef.current)
      objectsRef.current = objectsRef.current.filter((o) => !ids.has(o.id) || (o.type === 'image' && o.fit))
    }
    selectOne(null)
    setDirty(true)
    snapRef.current = null
    redraw()
    return true
  }

  /** Imágenes = fondo: solo seleccionables en Selección / Escalar imagen. */
  const hitTest = (p, { includeImages = null } = {}) => {
    const tool = toolRef.current
    const allowImg = includeImages != null
      ? !!includeImages
      : (tool === 'seleccion' || tool === 'escalar-imagen')
    const objs = objectsRef.current
    const viewId = normalizeViewId(view3dRef.current || 'top')
    const orbit = mode3dRef.current ? currentOrbitCamera() : null
    for (let i = objs.length - 1; i >= 0; i -= 1) {
      const o = objs[i]
      if (o.type === 'image') {
        if (!allowImg || o.fit) continue
      }
      const hitObj = (mode3dRef.current && isCota3d(o))
        ? projectCota3dForView(o, viewId, orbit)
        : o
      if (pointInObject(p, hitObj)) return o
    }
    return null
  }

  const nextNodeNumber = (objs) => {
    let max = 0
    for (const o of objs || []) {
      const n = Number(o.nodeNum)
      if (Number.isFinite(n) && n > max) max = n
    }
    return max + 1
  }

  const findNodeByNum = (num) => {
    const key = String(num ?? '').trim()
    if (!key) return null
    return objectsRef.current.find((o) => o.type === 'nodo' && String(o.nodeNum) === key) || null
  }

  const rebuildJoinLines = (nums) => {
    const nodes = (nums || []).map((n) => findNodeByNum(n)).filter(Boolean)
    pushHistory()
    objectsRef.current = objectsRef.current.filter((o) => !o.joinSeq)
    const isPoligono = dibujoTipoRef.current === 'poligono'
    if (isPoligono) {
      // Misma geometría que validará el guardado: polilínea cerrada desde 3 nodos.
      const draft = buildJoinPolygonDraft(nodes, {
        color: colorRef.current,
        width: widthRef.current,
        lineStyle: lineStyleRef.current,
        uid,
      })
      if (draft) objectsRef.current = [...objectsRef.current, draft]
      setDirty(true)
      redraw()
      return
    }
    const lines = []
    for (let i = 1; i < nodes.length; i += 1) {
      const a = nodes[i - 1]
      const b = nodes[i]
      lines.push({
        id: uid(),
        type: 'linea',
        joinSeq: true,
        fromJoinSequence: true,
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
        ...(Number.isFinite(a.este) && Number.isFinite(a.norte)
          ? { este1: a.este, norte1: a.norte }
          : {}),
        ...(Number.isFinite(b.este) && Number.isFinite(b.norte)
          ? { este2: b.este, norte2: b.norte }
          : {}),
        color: colorRef.current,
        width: widthRef.current,
        lineStyle: lineStyleRef.current,
        rotation: 0,
      })
    }
    objectsRef.current = [...objectsRef.current, ...lines]
    setDirty(true)
    redraw()
  }

  const setJoinSequence = (nums) => {
    const next = (nums || []).map((n) => String(n))
    joinSeqRef.current = next
    setJoinSeq(next)
    rebuildJoinLines(next)
  }

  const appendJoinNode = (node) => {
    if (!node || node.type !== 'nodo') return false
    const key = String(node.nodeNum ?? '')
    if (!key) return false
    const chain = [...joinSeqRef.current]
    if (chain[chain.length - 1] === key) return false
    chain.push(key)
    setJoinSequence(chain)
    return true
  }

  /** Digitar / confirmar número en panel de secuencia de unión. */
  const tryAppendJoinNum = (raw) => {
    const resolved = resolveNodoPorNumero(raw, objectsRef.current, coordRows)
    if (resolved.kind === 'missing') {
      return { ok: false, message: mensajeNodoInexistente(raw) }
    }
    let node = resolved.kind === 'canvas' ? resolved.node : null
    if (!node && resolved.kind === 'table') {
      const built = applyCoordRowsToCanvas(coordRows, { skipTipoActions: true })
      node = (built || []).find((o) => String(o.nodeNum) === String(resolved.row.num)) || null
      if (!node) node = findNodeByNum(resolved.row.num)
    }
    if (!node) {
      return { ok: false, message: mensajeNodoInexistente(raw) }
    }
    const ok = appendJoinNode(node)
    if (!ok) {
      return { ok: false, message: `El nodo «${node.nodeNum}» ya es el último de la secuencia.` }
    }
    setToolHint('')
    return { ok: true }
  }

  const finishJoinCircuit = () => {
    const nums = [...(joinSeqRef.current || [])]
    if (!nums.length) return
    const isPoligono = dibujoTipoRef.current === 'poligono'
    if (isPoligono && nums.length < 3) {
      setToolHint('Se necesitan al menos 3 nodos distintos para cerrar el polígono.')
      return
    }
    pushHistory()
    if (isPoligono) {
      // Alinear nodos al mapa antes de densificar (evita desfase y quiebres).
      try { syncCanvasToMapRef.current() } catch { /* ignore */ }
      const map = mapRef.current
      const pan = panRef.current
      const zoom = zoomRef.current
      const lngLatToWorld = (map && typeof map.project === 'function')
        ? (lng, lat) => lngLatToCanvasWorld(map, lng, lat, pan, zoom)
        : null
      const worldToLngLat = (map && typeof map.unproject === 'function')
        ? (x, y) => canvasWorldToLngLat(map, x, y, pan, zoom)
        : null
      const wantEje = poligonoSentidoEjeRef.current === true
      const result = materializeJoinAsClosedPolygon(objectsRef.current, nums, {
        color: colorRef.current,
        width: widthRef.current,
        lineStyle: lineStyleRef.current,
        uid,
        sentidoEje: wantEje,
        planoFc: mapPlanoFcRef.current,
        origin: coordOriginRef.current,
        lngLatToWorld,
        worldToLngLat,
        returnMeta: true,
      })
      if (result && Array.isArray(result.objects)) {
        objectsRef.current = result.objects
        try { syncCanvasToMapRef.current() } catch { /* ignore */ }
        if (wantEje) {
          if (!result.usedEje) {
            setToolHint('Sin eje de abscisado usable: se dibujó el polígono con caras rectas.')
          } else if (result.failedEdges) {
            setToolHint('Polígono en sentido del eje. Algunos tramos no confiables se dibujaron rectos.')
          } else {
            setToolHint('Polígono en sentido del eje. Ya puede guardar.')
          }
        } else {
          setToolHint('Polígono cerrado. Ya puede guardar.')
        }
      } else {
        objectsRef.current = result
        setToolHint('Polígono cerrado. Ya puede guardar.')
      }
    } else {
      objectsRef.current = finalizeJoinSequence(objectsRef.current)
      setToolHint('')
    }
    joinSeqRef.current = []
    setJoinSeq([])
    setDirty(true)
    redraw()
  }

  const applyCoordRowsToCanvas = (rows, opts = {}) => {
    const parsed = parseCoordRowsForCanvas(rows)
    const { origin, nodes } = buildNodosFromParsedCoords(parsed, {
      color: colorRef.current,
      uid,
    })
    coordOriginRef.current = origin
    pushHistory()
    // En dibujo de reporte: al redibujar desde coordenadas, descartar geometría previa
    // (líneas/polígonos viejos) para no mezclar el trazo anterior con el nuevo.
    const keep = huellaMode
      ? objectsRef.current.filter((o) => o && o.type === 'image' && o.fit)
      : objectsRef.current.filter((o) => o.type !== 'nodo' && !o.joinSeq && !o.fromCoordTable)
    const tipo = opts.skipTipoActions
      ? 'nodo'
      : (dibujoTipoRef.current || 'nodo')
    const accion = opts.skipTipoActions
      ? { unirEnOrden: false, abrirUnirPorNumero: false, preguntarSentidoEje: false }
      : accionDibujarNodosPorTipo(tipo)

    // Primero nodos + ancla geo; sync reproyecta a la proyección del mapa.
    objectsRef.current = [...keep, ...nodes]
    if (mapActiveRef.current && origin && Number.isFinite(origin.este0) && Number.isFinite(origin.norte0)) {
      const ll = gkBogotaToWgs84(origin.este0, origin.norte0)
      if (ll) {
        mapGeoOriginRef.current = ll
        try {
          const map = mapRef.current
          if (map && nodes.length) {
            const pts = parsed.map((r) => gkBogotaToWgs84(r.este, r.norte)).filter(Boolean)
            if (pts.length) {
              const lngs = pts.map((p) => p.lng)
              const lats = pts.map((p) => p.lat)
              map.fitBounds(
                [
                  [Math.min(...lngs), Math.min(...lats)],
                  [Math.max(...lngs), Math.max(...lats)],
                ],
                {
                  padding: 80,
                  maxZoom: 18,
                  bearing: huellaMode ? 0 : ESQUEMA_MAPA_NORTH_BEARING,
                  pitch: 0,
                  duration: 0,
                },
              )
            }
          }
        } catch { /* ignore */ }
      }
      syncCanvasToMapRef.current()
    } else if (nodes.length) {
      if (mapActiveRef.current) {
        syncCanvasToMapRef.current()
      } else {
        const xs = nodes.map((n) => n.x)
        const ys = nodes.map((n) => n.y)
        const minX = Math.min(...xs)
        const maxX = Math.max(...xs)
        const minY = Math.min(...ys)
        const maxY = Math.max(...ys)
        const { w, h } = cssSize()
        const bw = Math.max(40, maxX - minX)
        const bh = Math.max(40, maxY - minY)
        const z = clampZoom(Math.min(2.5, Math.min((w - 80) / bw, (h - 80) / bh)))
        zoomRef.current = z
        panRef.current = {
          x: w / 2 - ((minX + maxX) / 2) * z,
          y: h / 2 - ((minY + maxY) / 2) * z,
        }
        setZoomPct(Math.round(z * 100))
      }
    }

    // Nodos ya alineados al mapa (si aplica).
    const liveNodes = objectsRef.current.filter((o) => o?.type === 'nodo')
    let extras = []
    const map = mapRef.current
    const lngLatToWorld = (mapActiveRef.current && map && typeof map.project === 'function')
      ? (lng, lat) => lngLatToCanvasWorld(map, lng, lat, panRef.current, zoomRef.current)
      : null
    const worldToLngLat = (mapActiveRef.current && map && typeof map.unproject === 'function')
      ? (x, y) => canvasWorldToLngLat(map, x, y, panRef.current, zoomRef.current)
      : null

    if (accion.unirEnOrden) {
      if (opts.sentidoEje === true) {
        const built = buildLineasSentidoEje(liveNodes, mapPlanoFcRef.current, {
          color: colorRef.current,
          width: widthRef.current,
          lineStyle: lineStyleRef.current,
          uid,
          origin,
          lngLatToWorld,
          worldToLngLat,
        })
        extras = built.objects
        if (!built.usedEje) {
          setToolHint('Sin eje de abscisado usable: se dibujó la línea recta.')
        } else if (built.failedSegments) {
          setToolHint('Algunos tramos no confiables se dibujaron rectos.')
        } else {
          setToolHint('Línea en sentido del eje.')
        }
      } else {
        extras = buildLineasUniendoNodos(liveNodes, {
          color: colorRef.current,
          width: widthRef.current,
          lineStyle: lineStyleRef.current,
          uid,
        })
      }
    }
    const keepAfter = huellaMode
      ? objectsRef.current.filter((o) => o && o.type === 'image' && o.fit)
      : objectsRef.current.filter((o) => o?.type !== 'nodo' && !o?.joinSeq && !o?.fromCoordTable)
    objectsRef.current = [...keepAfter, ...liveNodes, ...extras]
    if (mapActiveRef.current) {
      try { syncCanvasToMapRef.current() } catch { /* ignore */ }
    }
    setCoordRows(parsed.map((r) => ({
      num: r.num,
      norte: r.norte,
      este: r.este,
      cota: r.cota ?? '',
      desc: r.desc,
    })))
    setCoordPanelOpen(true)
    selectOne(null)
    setDirty(true)
    if (!opts.skipTipoActions && tipo === 'nodo' && liveNodes.length) {
      refreshLibrary()
      setLibOpen(true)
      setLibNotice('Seleccione uno o más nodos y luego un bloque; sin selección, el bloque se inserta con un clic libre.')
      setInsertHint('Biblioteca: nodos seleccionados o clic libre en el plano.')
    }
    if (!opts.skipTipoActions && accion.abrirUnirPorNumero && liveNodes.length) {
      setLibOpen(false)
      setLibNotice('')
      setInsertHint('')
      setTool('unir-nodos')
      setToolHint('Digite el número de nodo en el panel o pulse nodos en el plano.')
    }
    if (!opts.skipTipoActions && accion.unirEnOrden && liveNodes.length >= 2 && opts.sentidoEje !== true) {
      setLibOpen(false)
      setLibNotice('')
      setInsertHint('')
      setToolHint(`Línea: ${liveNodes.length} nodos unidos en orden (1→${liveNodes.length}).`)
    }
    setPanTick((n) => n + 1)
    return liveNodes
  }

  /** Botón Dibujar del panel compacto (y atajos): pregunta sentido del eje si tipo Línea o Polígono. */
  const requestDrawFromCoords = (rows = coordRows) => {
    pendingDrawRowsRef.current = rows
    const tipo = dibujoTipoRef.current || 'nodo'
    const accion = accionDibujarNodosPorTipo(tipo)
    if (accion.preguntarSentidoEje) {
      setCoordPanelOpen(true)
      setSentidoEjePrompt(true)
      return
    }
    poligonoSentidoEjeRef.current = false
    applyCoordRowsToCanvas(rows)
  }

  const confirmSentidoEje = (si) => {
    const rows = pendingDrawRowsRef.current || coordRows
    pendingDrawRowsRef.current = null
    setSentidoEjePrompt(false)
    const tipo = dibujoTipoRef.current || 'nodo'
    if (tipo === 'poligono') {
      poligonoSentidoEjeRef.current = !!si
    } else {
      poligonoSentidoEjeRef.current = false
    }
    applyCoordRowsToCanvas(rows, { sentidoEje: !!si })
  }

  const resolveGkFromScreen = (screen) => {
    const map = mapRef.current
    if (mapActiveRef.current && map && typeof map.unproject === 'function') {
      try {
        const ll = map.unproject([screen.x, screen.y])
        const lng = Number(ll?.lng)
        const lat = Number(ll?.lat)
        if (Number.isFinite(lng) && Number.isFinite(lat)) {
          const gk = wgs84ToGkBogota(lng, lat)
          if (gk && Number.isFinite(gk.este) && Number.isFinite(gk.norte)) {
            return {
              este: redondearCoordGaussDesdePlano(gk.este),
              norte: redondearCoordGaussDesdePlano(gk.norte),
              lng,
              lat,
            }
          }
        }
      } catch { /* fall through */ }
    }
    const z = zoomRef.current || 1
    const wx = (screen.x - panRef.current.x) / z
    const wy = (screen.y - panRef.current.y) / z
    const origin = coordOriginRef.current
    if (origin && Number.isFinite(origin.este0) && Number.isFinite(origin.norte0)) {
      const este = redondearCoordGaussDesdePlano(origin.este0 + (wx / 50))
      const norte = redondearCoordGaussDesdePlano(origin.norte0 - (wy / 50))
      if (este == null || norte == null) return null
      const ll = gkBogotaToWgs84(este, norte)
      return { este, norte, lng: ll?.lng ?? null, lat: ll?.lat ?? null }
    }
    return null
  }

  const addNodoDesdePlanoAt = (screen, world) => {
    const gk = resolveGkFromScreen(screen)
    if (!gk) {
      setToolHint('Active el mapa (o cargue coordenadas) para tomar nodos del plano.')
      return false
    }
    const { rows: nextRows, index: filledIdx } = appendCoordRowDesdePlano(coordRowsRef.current, {
      norte: gk.norte,
      este: gk.este,
    })
    const row = filledIdx >= 0 ? nextRows[filledIdx] : nextRows[nextRows.length - 1]
    const num = String(row?.num || nextRows.length)
    pushHistory()
    const origin = coordOriginRef.current
    const hasOrigin = origin
      && Number.isFinite(origin.este0)
      && Number.isFinite(origin.norte0)
      && (
        origin.este0 !== 0
        || origin.norte0 !== 0
        || (objectsRef.current || []).some((o) => o?.type === 'nodo' && Number.isFinite(Number(o.este)))
      )
    if (!hasOrigin) {
      coordOriginRef.current = { este0: gk.este, norte0: gk.norte }
    }
    let wx = Number(world?.x)
    let wy = Number(world?.y)
    const map = mapRef.current
    if (mapActiveRef.current && map) {
      const w = gkToCanvasWorld(map, gk.este, gk.norte, panRef.current, zoomRef.current)
      if (w) {
        wx = w.x
        wy = w.y
      }
    } else if (!Number.isFinite(wx) || !Number.isFinite(wy)) {
      const pt = topoToWorld(gk.este, gk.norte, coordOriginRef.current)
      wx = pt.x
      wy = pt.y
    }
    const node = {
      id: uid(),
      type: 'nodo',
      x: wx,
      y: wy,
      nodeNum: num,
      norte: gk.norte,
      este: gk.este,
      cota: null,
      desc: '',
      color: colorRef.current || '#0f172a',
      fromCoordTable: true,
    }
    objectsRef.current = [...objectsRef.current, node]
    setCoordRows(nextRows)
    setCoordPanelOpen(true)
    setDirty(true)
    if (mapActiveRef.current) {
      try { syncCanvasToMapRef.current() } catch { /* ignore */ }
    }
    setToolHint(`Nodo ${num} agregado · N ${gk.norte}  E ${gk.este}. Toque otro punto o desactive el modo.`)
    selectOne(node.id)
    setPanTick((n) => n + 1)
    redraw()
    return true
  }

  const togglePickNodoFromMap = () => {
    const next = !pickNodoFromMapRef.current
    setPickNodoFromMap(next)
    setCoordPanelOpen(true)
    if (next) {
      setToolHint('Toque un punto del plano para agregar un nodo con sus coordenadas Gauss.')
    } else {
      setToolHint('')
    }
  }

  const onPointerDown = (e) => {
    e.preventDefault()
    const c = canvasRef.current
    c.focus?.()
    c.setPointerCapture?.(e.pointerId)
    const screen = screenPosFromEvent(e)
    lastScreenRef.current = screen
    pointersRef.current.set(e.pointerId, screen)
    updateCursorCoordsFromScreen(screen)

    // Área de impresión del mapa: marquee en píxeles de pantalla
    if (printAreaSelectingRef.current) {
      printAreaDraftRef.current = { from: { ...screen }, to: { ...screen } }
      drawing.current = true
      setPrintAreaTick((n) => n + 1)
      return
    }

    // Modo «nodo desde el plano»: solo agrega nodos (no otras herramientas ni referencias).
    if (pickNodoFromMapRef.current) {
      // Dos dedos → pellizco (zoom) sigue permitido.
      if (pointersRef.current.size >= 2) {
        beginPinchIfNeeded()
        return
      }
      if (pinchRef.current) return
      const world = posFromEvent(e)
      addNodoDesdePlanoAt(screen, world)
      drawing.current = false
      try { c.releasePointerCapture?.(e.pointerId) } catch { /* ignore */ }
      pointersRef.current.delete(e.pointerId)
      return
    }

    // Parrilla: toque = punto de inicio de la posición actual.
    const parrillaSess = parrillaSessionRef.current
    if (parrillaSess?.phase === 'touch-start' && pointersRef.current.size < 2) {
      const world = posFromEvent(e)
      const startM = worldToMetersPoint(world)
      commitParrillaPositionAtRef.current?.(startM)
      drawing.current = false
      try { c.releasePointerCapture?.(e.pointerId) } catch { /* ignore */ }
      pointersRef.current.delete(e.pointerId)
      return
    }

    // C-DES-12: tomar del dibujo — seleccionar sólido (tras polilínea/puntos).
    const aceroSess = aceroSessionRef.current
    if (aceroSess?.phase === 'pick-solid' && pointersRef.current.size < 2 && mode3dRef.current) {
      const world = posFromEvent(e)
      const viewId = view3dRef.current || 'top'
      const orbit = solidsViewCamera(viewId, solids3dRef.current || [], {
        orbitFree: !!orbitFreeRef.current,
        orbitAngles: orbitAnglesRef.current,
      })
      let solidId = (selectedSolidIdsRef.current || [])[0] || null
      for (const s of solids3dRef.current || []) {
        if (hitSolidAtView(s, world, viewId, 0, orbit)) {
          solidId = s.id
          break
        }
      }
      if (solidId) {
        setAceroSession({ ...aceroSess, phase: 'cover', solidId })
        setToolHint(ACERO_SOLIDO_MSG.coverPrompt)
      } else {
        setToolHint(ACERO_SOLIDO_MSG.pickSolid)
      }
      drawing.current = false
      try { c.releasePointerCapture?.(e.pointerId) } catch { /* ignore */ }
      pointersRef.current.delete(e.pointerId)
      return
    }

    // Dos dedos → pellizco (zoom). No iniciar dibujo ni pan con el segundo puntero.
    if (pointersRef.current.size >= 2) {
      beginPinchIfNeeded()
      return
    }
    if (pinchRef.current) return

    let p = posFromEvent(e)
    const currentTool = toolRef.current

    // Inserción libre de biblioteca: tiene prioridad sobre paneo/mapa.
    // En Dibujar reporte (huella + mapa + paneo por defecto) el canvas puede tener
    // pointerEvents:none en paneo; beginInsertLibraryItem cambia a selección, y
    // además consumimos el clic aquí antes del early-return de paneo.
    if (pendingInsertRef.current) {
      const pending = pendingInsertRef.current
      const item = pending?.item || pending
      const onPlane = !!(pending?.onPlane || huellaMode || mapActiveRef.current)
      p = snapWorldPoint(p)
      const placed = onPlane
        ? instantiateLibraryItemAtRealScale(item, p)
        : instantiateLibraryItem(item, p)
      pushHistory()
      objectsRef.current = [...objectsRef.current, ...placed]
      pendingInsertRef.current = null
      setInsertHint('')
      selectIds(placed.map((o) => o.id))
      setDirty(true)
      drawing.current = false
      if (onPlane) syncCanvasToMapRef.current()
      redraw()
      return
    }

    // Con mapa activo + Paneo: el mapa recibe el arrastre (canvas sin captura).
    // En modo 3D el mapa está oculto: el lienzo maneja paneo/gestos.
    if (mapActiveRef.current && !mode3dRef.current && toolRef.current === 'paneo') {
      try { c.releasePointerCapture?.(e.pointerId) } catch { /* ignore */ }
      pointersRef.current.delete(e.pointerId)
      drawing.current = false
      return
    }

    // Zoom ventana: trazar rectángulo (2D, vistas planas, iso y giro libre).
    if (currentTool === 'zoom-ventana') {
      dragRef.current = { mode: 'zoom-ventana', ox: p.x, oy: p.y }
      marqueeRef.current = { from: { x: p.x, y: p.y }, to: { x: p.x, y: p.y } }
      drawing.current = true
      startPt.current = p
      lastPt.current = p
      snapRef.current = null
      moveGuideRef.current = null
      redraw()
      return
    }

    // Giro libre 3D: acotado permitido; si no, sólido+Mover o orbitar cámara.
    if (mode3dRef.current && orbitFreeRef.current && currentTool !== 'cota') {
      const hitOrbit = (currentTool === 'seleccion' && selectModeRef.current === 'mover')
        ? hitSolid3dAt(p)
        : null
      if (hitOrbit) {
        const additive = !!(e.shiftKey || e.metaKey || e.ctrlKey)
        selectSolidAndSource(hitOrbit, { additive })
        setToolHint(`Sólido · ${Number(solidVolumeM3(hitOrbit) || 0).toFixed(2)} m³`)
        if (!additive) {
          // Iso / órbita: siempre mover el sólido en planta (+ sync entidad ligada).
          const src = hitOrbit.sourceEntityId
            ? objectsRef.current.find((o) => o.id === hitOrbit.sourceEntityId)
            : null
          dragRef.current = {
            mode: 'move-solid',
            solidId: hitOrbit.id,
            pending: true,
            ox: p.x,
            oy: p.y,
            clickX: p.x,
            clickY: p.y,
            originSolid: cloneScene([hitOrbit])[0],
            originEntity: src ? cloneScene([src])[0] : null,
          }
          drawing.current = true
          startPt.current = p
          lastPt.current = p
          moveGuideRef.current = null
          redraw()
          return
        }
      }
      const screenOrbit = screenPosFromEvent(e)
      orbitDragRef.current = {
        x0: screenOrbit.x,
        y0: screenOrbit.y,
        yaw0: orbitAnglesRef.current.yaw,
        pitch0: orbitAnglesRef.current.pitch,
      }
      drawing.current = true
      return
    }

    // Modo 3D · Cortar: sólido → dos puntos u una línea ya dibujada (OSNAP).
    if (mode3dRef.current && op3dRef.current === 'cortar') {
      if (!isEsquema3dDrawView(view3dRef.current)) {
        setToolHint('Cambie a una vista plana para cortar.')
        return
      }
      p = snapWorldPoint(p)
      const draft = cutDraftRef.current || { phase: 'pick-solid', solidId: null, a: null, b: null }
      if (draft.phase === 'pick-solid' || !draft.solidId) {
        const hitS = hitSolid3dAt(p)
        if (!hitS) {
          setToolHint(CUT_SOLID_MSG.pickSolid)
          drawing.current = false
          redraw()
          return
        }
        selectSolidAndSource(hitS, { additive: false })
        cutDraftRef.current = { phase: 'pick-a', solidId: hitS.id, a: null, b: null }
        setToolHint(CUT_SOLID_MSG.pickCut)
        drawing.current = false
        redraw()
        return
      }
      // Con sólido: priorizar línea/flecha ya dibujada como línea de corte.
      if (draft.phase === 'pick-a' || draft.phase === 'pick-b' || !draft.a) {
        const hitEnt = hitTest(p, { includeImages: false })
        const linePts = cutLineEndpointsFromEntity(hitEnt)
        if (linePts) {
          drawing.current = false
          finishCut3d(linePts.a, linePts.b)
          lastPt.current = null
          startPt.current = null
          redraw()
          return
        }
      }
      if (draft.phase === 'pick-a' || !draft.a) {
        cutDraftRef.current = {
          phase: 'pick-b',
          solidId: draft.solidId,
          a: { x: p.x, y: p.y },
          b: null,
        }
        startPt.current = p
        lastPt.current = p
        drawing.current = true
        setToolHint(CUT_SOLID_MSG.secondPoint)
        redraw()
        return
      }
      // pick-b: segundo punto → cortar
      const a = draft.a
      const b = { x: p.x, y: p.y }
      cutDraftRef.current = { ...draft, b }
      drawing.current = false
      finishCut3d(a, b)
      lastPt.current = null
      startPt.current = null
      redraw()
      return
    }
    if (mode3dRef.current && isEsquema3dIsoView(view3dRef.current) && currentTool !== 'cota') {
      // Isométrica: inspección + mover en planta + acotado (C-2D-06). Sin dibujar figuras.
      if (currentTool === 'seleccion' || currentTool === 'paneo') {
        const hitS = hitSolid3dAt(p)
        if (hitS) {
          const additive = !!(e.shiftKey || e.metaKey || e.ctrlKey)
          selectSolidAndSource(hitS, { additive })
          setToolHint(`Sólido · ${Number(solidVolumeM3(hitS) || 0).toFixed(2)} m³`)
          if (
            currentTool === 'seleccion'
            && !additive
            && selectModeRef.current === 'mover'
          ) {
            const src = hitS.sourceEntityId
              ? objectsRef.current.find((o) => o.id === hitS.sourceEntityId)
              : null
            dragRef.current = {
              mode: 'move-solid',
              solidId: hitS.id,
              pending: true,
              ox: p.x,
              oy: p.y,
              clickX: p.x,
              clickY: p.y,
              originSolid: cloneScene([hitS])[0],
              originEntity: src ? cloneScene([src])[0] : null,
            }
            drawing.current = true
            startPt.current = p
            lastPt.current = p
            moveGuideRef.current = null
            redraw()
            return
          }
        } else if (currentTool === 'seleccion') {
          selectSolidAndSource(null)
          selectOne(null)
        }
        drawing.current = false
        redraw()
        return
      }
      setToolHint('Vista isométrica: selección, mover y acotado. Cambie a una cara (sup/inf/front/post/izq/der) para dibujar.')
      drawing.current = false
      return
    }
    if (
      mode3dRef.current
      && (currentTool === 'seleccion')
      && !pendingInsertRef.current
    ) {
      const hitS = hitSolid3dAt(p)
      const hitEnt = hitTest(p)
      // En Unir/Sustraer, cada toque agrega (iPad sin Shift).
      const booleanPick = op3dRef.current === 'unir' || op3dRef.current === 'sustraer'
      const additive = booleanPick || !!(e.shiftKey || e.metaKey || e.ctrlKey)
      // Preferir siempre el sólido bajo el clic (incl. internos sin sourceEntityId).
      if (hitS) {
        selectSolidAndSource(hitS, { additive })
        if (booleanPick) {
          const prev = selectedSolidIdsRef.current || []
          const n = additive
            ? (prev.includes(hitS.id) ? prev.filter((x) => x !== hitS.id).length : prev.length + 1)
            : 1
          selectedSolidIdsRef.current = additive
            ? (prev.includes(hitS.id) ? prev.filter((x) => x !== hitS.id) : [...prev, hitS.id])
            : [hitS.id]
          setToolHint(op3dRef.current === 'unir'
            ? `Unir: ${n} sólido(s). Pulse Unir de nuevo para confirmar.`
            : `Sustraer: ${n} sólido(s). Pulse Sustraer de nuevo para confirmar.`)
          drawing.current = false
          redraw()
          return
        }
        setToolHint(`Sólido · ${Number(solidVolumeM3(hitS) || 0).toFixed(2)} m³`)
        // Mover en cualquier vista de dibujo: sólido en plano de vista + OSNAP 3D.
        if (!additive && selectModeRef.current === 'mover') {
          const src = hitS.sourceEntityId
            ? objectsRef.current.find((o) => o.id === hitS.sourceEntityId)
            : null
          // Preferir agarre en OSNAP del sólido (vértice/centro) para enganchar al soltar.
          let grab = p
          const grabOrbit = currentOrbitCamera()
          const grabThr = solidSnapThreshold()
          for (const sp of solidOsnapPoints(
            hitS,
            normalizeViewId(view3dRef.current || 'top'),
            0,
            grabOrbit,
          )) {
            if (Math.hypot(p.x - sp.x, p.y - sp.y) <= grabThr) {
              grab = { x: sp.x, y: sp.y }
              snapRef.current = sp
              break
            }
          }
          dragRef.current = {
            mode: 'move-solid',
            solidId: hitS.id,
            pending: true,
            ox: grab.x,
            oy: grab.y,
            clickX: p.x,
            clickY: p.y,
            originSolid: cloneScene([hitS])[0],
            originEntity: src ? cloneScene([src])[0] : null,
          }
          drawing.current = true
          startPt.current = grab
          lastPt.current = grab
          moveGuideRef.current = null
          redraw()
          return
        }
        drawing.current = false
        redraw()
        return
      } else if (hitEnt) {
        const linked = solidForSourceEntity(solids3dRef.current || [], hitEnt.id)
        if (linked) selectSolid3d(linked.id, { additive: booleanPick })
      }
    }

    // Referencias: solo si no hay entidad propia bajo el clic.
    // Herramientas de dibujo/edición (girar, mover, trazar…) consumen el clic;
    // la consulta de otros reportes aplica en Selección (clic vacío) y Paneo.
    const tryOpenReferenciaSiAplica = () => {
      if (!mapActiveRef.current || !mapRef.current) return false
      if (typeof onReferenciaClickRef.current !== 'function') return false
      if (pendingInsertRef.current) return false
      if (currentTool !== 'seleccion' && currentTool !== 'paneo') return false
      if (hitTest(p)) return false
      const info = queryDibujoReferenciaAtPoint(mapRef.current, screen)
      if (!info) return false
      try { setSidebarCollapsed(false) } catch { /* ignore */ }
      try { onReferenciaClickRef.current(info) } catch { /* ignore */ }
      return true
    }
    drawing.current = true

    // Girar: primero el punto base (con snap); luego rota toda la selección alrededor.
    if (currentTool === 'girar-escalar') {
      const group = editableSelection()
      const pivot = rotatePivotRef.current
      if (!group.length) {
        const hit = hitTest(p)
        selectOne(hit ? hit.id : null)
        if (hit && SHAPE_TOOLS.has(hit.type)) syncMeasureFromObject(hit)
        setToolHint(hit
          ? 'Seleccione el punto de giro (clic en el lienzo). Luego gire por ángulo o arrastrando.'
          : 'Girar: seleccione una entidad y luego indique el punto de giro.')
        drawing.current = false
        redraw()
        return
      }
      if (!pivot) {
        p = snapWorldPoint(p)
        rotatePivotRef.current = { x: p.x, y: p.y }
        setRotatePivot(rotatePivotRef.current)
        setToolHint('Punto de giro fijado. Arrastre para girar o indique el ángulo en grados.')
        drawing.current = false
        redraw()
        return
      }
      if (group.length === 1) {
        const sel = group[0]
        const th = hitTransformHandle(p, sel, handleHitThreshold() + 4, zoomRef.current)
        if (th) {
          if (th.id === 'scale' && isScaleLockedBloque(sel) && (huellaMode || mapActiveRef.current)) {
            setToolHint('Esta entidad tiene medidas reales: use Girar (no redimensionar).')
            drawing.current = false
            redraw()
            return
          }
          const center = th.id === 'rotate' ? pivot : objectCenter(sel)
          dragRef.current = {
            id: sel.id,
            mode: th.id === 'rotate' ? 'rotate' : 'scale',
            ox: p.x,
            oy: p.y,
            startDist: Math.max(8, dist(p, center)),
            startAngle: Math.atan2(p.y - center.y, p.x - center.x),
            baseRot: sel.rotation || 0,
            origin: cloneScene([sel])[0],
            groupOrigins: cloneScene(group),
            pivot: th.id === 'rotate' ? { ...pivot } : null,
          }
          pushHistory()
          startPt.current = p
          lastPt.current = p
          return
        }
        const hitSame = hitTest(p)
        if (!hitSame || hitSame.id === sel.id) {
          p = snapWorldPoint(p)
          rotatePivotRef.current = { x: p.x, y: p.y }
          setRotatePivot(rotatePivotRef.current)
          drawing.current = false
          redraw()
          return
        }
        selectOne(hitSame.id)
        drawing.current = false
        redraw()
        return
      }
      dragRef.current = {
        mode: 'rotate',
        ox: p.x,
        oy: p.y,
        startAngle: Math.atan2(p.y - pivot.y, p.x - pivot.x),
        baseRot: 0,
        origin: cloneScene([group[0]])[0],
        groupOrigins: cloneScene(group),
        pivot: { ...pivot },
      }
      pushHistory()
      startPt.current = p
      lastPt.current = p
      return
    }

    // Paneo: herramienta Paneo, rueda/medio, o Alt+arrastre (cualquier comando).
    const panGesture = currentTool === 'paneo'
      || e.button === 1
      || e.altKey
    if (panGesture) {
      const src = e.touches?.[0] || e
      panDragRef.current = {
        startX: src.clientX,
        startY: src.clientY,
        originX: panRef.current.x,
        originY: panRef.current.y,
      }
      startPt.current = p
      lastPt.current = p
      drawing.current = true
      return
    }

    if (currentTool === 'espejo') {
      const group = editableSelection()
      if (!group.length) {
        const hit = hitTest(p)
        if (hit) selectOne(hit.id)
        drawing.current = false
        redraw()
        return
      }
      p = snapWorldPoint(p)
      const axis = mirrorAxisRef.current
      if (!axis?.a) {
        mirrorAxisRef.current = { a: { x: p.x, y: p.y } }
        lastPt.current = p
        drawing.current = false
        redraw()
        return
      }
      if (dist(axis.a, p) < 2) {
        drawing.current = false
        return
      }
      const copies = cloneScene(group).map((o) => mirrorObject(o, axis.a, p))
      setMirrorPrompt({ copies, sourceIds: group.map((o) => o.id) })
      mirrorAxisRef.current = { a: axis.a, b: { x: p.x, y: p.y } }
      drawing.current = false
      redraw()
      return
    }

    if (currentTool === 'matriz') {
      if (arrayModeRef.current === 'polar') {
        const group = editableSelection()
        if (!group.length) {
          const hit = hitTest(p)
          if (hit) selectOne(hit.id)
          drawing.current = false
          redraw()
          return
        }
        p = snapWorldPoint(p)
        applyArrayPolarAt(p)
      }
      drawing.current = false
      return
    }

    if (currentTool === 'polilinea') {
      const last = (draftRef.current?.type === 'polilinea' && (draftRef.current.points || []).length)
        ? draftRef.current.points[draftRef.current.points.length - 1]
        : null
      const dynDown = readPolyDyn()
      p = snapWorldPoint(p, last ? { fromPoint: last } : {})
      if (last && (dynDown?.w != null || dynDown?.deg != null)) {
        p = pointAtPolar(last, p, { meters: dynDown.w, deg: dynDown.deg }) || p
      }
      if (e.detail >= 2 && draftRef.current?.type === 'polilinea') {
        finishPolyline()
        drawing.current = false
        return
      }
      if (!draftRef.current || draftRef.current.type !== 'polilinea') {
        draftRef.current = {
          id: uid(),
          type: 'polilinea',
          points: [p],
          color: colorRef.current,
          width: widthRef.current,
          lineStyle: lineStyleRef.current,
          rotation: 0,
        }
      } else {
        const pts = draftRef.current.points || []
        const prev = pts[pts.length - 1]
        if (!prev || dist(prev, p) >= 2) {
          draftRef.current = { ...draftRef.current, points: [...pts, p] }
        }
      }
      lastPt.current = p
      clearPolyFields()
      redraw(draftRef.current)
      return
    }

    if (currentTool === 'seleccion') {
      const hit = hitTest(p)
      if (hit) {
        const already = selectedIdsRef.current.has(hit.id)
        if (!already) selectOne(hit.id)
        if (selectedIdsRef.current.size === 1) {
          if (SHAPE_TOOLS.has(hit.type)) syncMeasureFromObject(hit)
          else if (LINE_STYLE_TYPES.has(hit.type) && hit.lineStyle) {
            const ls = normalizeLineStyle(hit.lineStyle)
            setLineStyle(ls)
            lineStyleRef.current = ls
          }
        }
        // Manijas de redimensionado: solo en modo Dimensionar (Mover no cambia medidas).
        // Entidades de biblioteca a escala real: no redimensionar (solo mover/girar).
        if (hit.type !== 'image' && !(isScaleLockedBloque(hit) && (huellaMode || mapActiveRef.current)) && (
          selectModeRef.current === 'dimensionar'
        )) {
          selectOne(hit.id)
          const h = hitResizeHandle(p, hit, handleHitThreshold() + 6)
          if (h) {
            dragRef.current = {
              id: hit.id,
              mode: 'resize',
              handle: h.id,
              origin: cloneScene([hit])[0],
              lockAspect: !!(e.shiftKey),
            }
            pushHistory()
            drawing.current = true
            startPt.current = p
            lastPt.current = p
            moveGuideRef.current = null
            snapRef.current = null
            redraw()
            return
          }
        }
        // Imagen pegada: manijas de esquina siempre disponibles en selección
        if (hit.type === 'image' && !hit.fit) {
          selectOne(hit.id)
          const imgHandle = hitResizeHandle(p, hit, handleHitThreshold() + 6)
          if (imgHandle) {
            dragRef.current = {
              id: hit.id,
              mode: 'resize',
              handle: imgHandle.id,
              origin: cloneScene([hit])[0],
              lockAspect: !!(e.shiftKey),
            }
            pushHistory()
            drawing.current = true
            startPt.current = p
            lastPt.current = p
            moveGuideRef.current = null
            snapRef.current = null
            redraw()
            return
          }
        }
        if (selectModeRef.current === 'dimensionar') {
          if (isScaleLockedBloque(hit) && (huellaMode || mapActiveRef.current)) {
            setToolHint('Esta entidad tiene medidas reales: solo se puede mover o girar.')
            drawing.current = false
            redraw()
            return
          }
          selectOne(hit.id)
          const handle = hit.type === 'image' ? null : nearestResizeHandle(p, hit)
          if (handle) {
            dragRef.current = {
              id: hit.id,
              mode: 'resize',
              handle: handle.id,
              origin: cloneScene([hit])[0],
            }
            pushHistory()
            drawing.current = true
            startPt.current = p
            lastPt.current = p
            moveGuideRef.current = null
            snapRef.current = null
            redraw()
            return
          }
          drawing.current = false
          redraw()
          return
        }
        const group = objectsRef.current.filter((o) => (
          selectedIdsRef.current.has(o.id) || o.id === hit.id
        ) && !(o.type === 'image' && o.fit))
        // Ancla el agarre al osnap de la entidad (no al clic crudo).
        const grabHit = findSnap(p, [hit], { threshold: snapThreshold(), allowNear: false })
        const grab = grabHit ? { x: grabHit.x, y: grabHit.y } : p
        if (grabHit) snapRef.current = grabHit
        dragRef.current = {
          id: hit.id,
          mode: 'move',
          pending: true,
          ox: grab.x,
          oy: grab.y,
          clickX: p.x,
          clickY: p.y,
          groupOrigins: cloneScene(group),
        }
        drawing.current = true
        startPt.current = grab
        lastPt.current = grab
        moveGuideRef.current = null
        redraw()
        return
      }
      // Clic vacío: consultar dibujo de referencia (otros reportes), sin entidad propia.
      if (tryOpenReferenciaSiAplica()) {
        drawing.current = false
        return
      }
      const snapKeep = findSnap(p, objectsRef.current, { threshold: snapThreshold(), allowNear: false })
      if (snapClickKeepsSelection({
        hitId: null,
        selectedIds: [...selectedIdsRef.current],
        snap: snapKeep,
      })) {
        const group = objectsRef.current.filter((o) => (
          selectedIdsRef.current.has(o.id)
        ) && !(o.type === 'image' && o.fit))
        const grab = { x: snapKeep.x, y: snapKeep.y }
        snapRef.current = snapKeep
        dragRef.current = {
          id: [...selectedIdsRef.current][0],
          mode: 'move',
          pending: true,
          ox: grab.x,
          oy: grab.y,
          clickX: p.x,
          clickY: p.y,
          groupOrigins: cloneScene(group),
        }
        drawing.current = true
        startPt.current = grab
        lastPt.current = grab
        moveGuideRef.current = null
        redraw()
        return
      }
      dragRef.current = { mode: 'box', ox: p.x, oy: p.y }
      marqueeRef.current = { from: { x: p.x, y: p.y }, to: { x: p.x, y: p.y } }
      drawing.current = true
      startPt.current = p
      lastPt.current = p
      snapRef.current = null
      moveGuideRef.current = null
      redraw()
      return
    }

    if (currentTool === 'nodo') {
      p = snapWorldPoint(p)
      const nextNum = nextNodeNumber(objectsRef.current)
      pushHistory()
      const node = {
        id: uid(),
        type: 'nodo',
        x: p.x,
        y: p.y,
        nodeNum: String(nextNum),
        norte: null,
        este: null,
        cota: null,
        desc: '',
        color: colorRef.current,
      }
      objectsRef.current = [...objectsRef.current, node]
      selectOne(node.id)
      setDirty(true)
      drawing.current = false
      redraw()
      return
    }

    if (currentTool === 'unir-nodos') {
      const hit = hitTest(p)
      if (hit?.type === 'nodo') appendJoinNode(hit)
      drawing.current = false
      return
    }

    if (currentTool === 'escalar-imagen') {
      const hit = hitTest(p)
      const img = (hit?.type === 'image' && !hit.fit)
        ? hit
        : (selectedIdRef.current
          ? objectsRef.current.find((o) => o.id === selectedIdRef.current && o.type === 'image' && !o.fit)
          : null)
      if (!img) {
        setToolHint('Seleccione o haga clic sobre una imagen pegada')
        drawing.current = false
        redraw()
        return
      }
      selectOne(img.id)
      const draft = scaleImgDraftRef.current
      if (!draft || draft.imageId !== img.id || !draft.p1) {
        const next = { imageId: img.id, p1: { x: p.x, y: p.y } }
        scaleImgDraftRef.current = next
        setScaleImgDraft(next)
        setToolHint('Segundo punto: extremo opuesto de la distancia conocida')
        drawing.current = false
        lastPt.current = p
        redraw()
        return
      }
      const p1 = draft.p1
      const p2 = { x: p.x, y: p.y }
      if (Math.hypot(p2.x - p1.x, p2.y - p1.y) < 2) {
        setToolHint('Los dos puntos deben estar separados')
        drawing.current = false
        return
      }
      scaleImgDraftRef.current = { imageId: img.id, p1, p2 }
      setScaleImgDraft(scaleImgDraftRef.current)
      setScaleImgPrompt({ imageId: img.id, p1, p2, meters: '' })
      setToolHint('')
      drawing.current = false
      redraw()
      return
    }

    if (currentTool === 'tabla') {
      const hit = hitTest(p)
      if (hit?.type === 'tabla') {
        selectOne(hit.id)
        drawing.current = false
        redraw()
        return
      }
      pushHistory()
      const table = { ...createTablaAt(p.x, p.y), color: colorRef.current }
      objectsRef.current = [...objectsRef.current, table]
      selectOne(table.id)
      setDirty(true)
      drawing.current = false
      redraw()
      return
    }

    if (currentTool === 'texto') {
      const hit = hitTest(p)
      if (hit?.type === 'texto') {
        selectOne(hit.id)
        drawing.current = false
        redraw()
        return
      }
      pushHistory()
      const box = createTextoAt(p.x, p.y, colorRef.current)
      objectsRef.current = [...objectsRef.current, box]
      selectOne(box.id)
      setDirty(true)
      drawing.current = false
      redraw()
      return
    }

    if (currentTool === 'cota' && cotaModeRef.current !== 'linear') {
      const placed = placeSpecialCota(p)
      drawing.current = false
      if (placed) redraw()
      return
    }

    if (currentTool === 'hatch') {
      // C-2D-05: achurado ligado a la figura cerrada seleccionada (o bajo el clic).
      // No flood-fill silencioso: siempre avisa si falta selección o el contorno está abierto.
      const hit = hitTest(p)
      const resolved = resolveHatchTarget({
        objects: objectsRef.current,
        selectedIds: [...(selectedIdsRef.current || [])],
        hitId: hit?.id ?? null,
      })
      if (!resolved.ok) {
        setToolHint(resolved.error || 'Seleccione un contorno')
        drawing.current = false
        return
      }
      const patched = applyHatchToEntity(resolved.entity, hatchRef.current)
      if (!patched) {
        setToolHint('El contorno no está cerrado')
        drawing.current = false
        return
      }
      pushHistory()
      objectsRef.current = objectsRef.current.map((o) => (
        o.id === patched.id ? { ...patched, color: patched.color || colorRef.current } : o
      ))
      selectOne(patched.id)
      setToolHint('')
      setDirty(true)
      redraw()
      drawing.current = false
      return
    }

    if (currentTool === 'offset') {
      const hit = hitTest(p) || (selectedIdRef.current
        ? objectsRef.current.find((o) => o.id === selectedIdRef.current)
        : null)
      if (hit && canOffsetEntity(hit)) {
        selectOne(hit.id)
        dragRef.current = {
          mode: 'offset',
          id: hit.id,
          origin: cloneScene([hit])[0],
        }
        drawing.current = true
        startPt.current = p
        lastPt.current = p
        return
      }
      drawing.current = false
      return
    }

    // Snap al iniciar trazo de figura (extremo / medio)
    if (TWO_POINT_TOOLS.has(currentTool)) {
      p = snapWorldPoint(p)
    }

    startPt.current = p
    lastPt.current = p

    if (currentTool === 'lapiz' || currentTool === 'borrador') {
      snapRef.current = null
      draftRef.current = {
        id: uid(),
        type: 'stroke',
        points: [p],
        color: colorRef.current,
        width: widthRef.current,
        lineStyle: currentTool === 'borrador' ? LINE_STYLE_CONTINUA : lineStyleRef.current,
        erase: currentTool === 'borrador',
      }
      return
    }

    if (TWO_POINT_TOOLS.has(currentTool)) {
      draftRef.current = {
        id: uid(),
        type: currentTool,
        x1: p.x,
        y1: p.y,
        x2: p.x,
        y2: p.y,
        color: colorRef.current,
        width: currentTool === 'cota' ? Math.min(1.5, widthRef.current) : widthRef.current,
        lineStyle: LINE_STYLE_TYPES.has(currentTool) ? lineStyleRef.current : undefined,
        rotation: 0,
        hatch: null,
        label: '0',
        ...(currentTool === 'cota' ? { offset: DEFAULT_COTA_OFFSET, text: '0 m' } : {}),
      }
    }
  }

  const onPointerMove = (e) => {
    const screenMove = screenPosFromEvent(e)
    lastScreenRef.current = screenMove
    updateCursorCoordsFromScreen(screenMove)
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, screenMove)
    }

    if (printAreaSelectingRef.current && printAreaDraftRef.current?.from) {
      e.preventDefault()
      const screen = screenPosFromEvent(e)
      lastScreenRef.current = screen
      printAreaDraftRef.current = {
        ...printAreaDraftRef.current,
        to: { ...screen },
      }
      setPrintAreaTick((n) => n + 1)
      return
    }

    // Pellizco: zoom anclado al punto medio.
    // Con mapa activo: factor → Mapbox (misma escala compartida; no bloquea tras dibujar).
    if (pinchRef.current && pointersRef.current.size >= 2) {
      e.preventDefault()
      const distNow = pointerDistance()
      if (distNow >= 8) {
        const pinch = pinchRef.current
        const factor = distNow / pinch.dist0
        if (mapActiveRef.current && mapRef.current && !mode3dRef.current) {
          const mid = pointerMidpoint()
          // Aplicar respecto al zoom Mapbox al inicio del pellizco
          if (pinch.mapZoom0 == null) {
            try { pinch.mapZoom0 = mapRef.current.getZoom() } catch { pinch.mapZoom0 = null }
          }
          if (pinch.mapZoom0 != null) {
            try {
              const nextZ = mapZoomAfterVisualFactor(pinch.mapZoom0, factor)
              if (nextZ != null) {
                mapRef.current.easeTo({
                  zoom: nextZ,
                  around: mapRef.current.unproject([mid.x, mid.y]),
                  duration: 0,
                })
              }
            } catch { /* ignore */ }
          }
          return
        }
        const mid = pointerMidpoint()
        const z1 = clampZoom(pinch.zoom0 * factor)
        const wx = (pinch.midX - pinch.pan0.x) / pinch.zoom0
        const wy = (pinch.midY - pinch.pan0.y) / pinch.zoom0
        panRef.current = {
          x: mid.x - wx * z1,
          y: mid.y - wy * z1,
        }
        zoomRef.current = z1
        setZoomPct(Math.round(z1 * 100))
        setPanTick((n) => n + 1)
      }
      return
    }

    lastScreenRef.current = screenPosFromEvent(e)
    const raw = posFromEvent(e)
    const currentTool = toolRef.current

    if (mode3dRef.current && orbitFreeRef.current && orbitDragRef.current && drawing.current) {
      e.preventDefault()
      const screen = screenPosFromEvent(e)
      const d = orbitDragRef.current
      const dx = screen.x - d.x0
      const dy = screen.y - d.y0
      const yaw = d.yaw0 - dx * 0.01
      let pitch = d.pitch0 + dy * 0.01
      pitch = Math.max(-Math.PI / 2 + 0.05, Math.min(Math.PI / 2 - 0.05, pitch))
      orbitAnglesRef.current = { yaw, pitch }
      setOrbitTick((n) => n + 1)
      return
    }

    if (
      mode3dRef.current
      && op3dRef.current === 'cortar'
      && cutDraftRef.current?.phase === 'pick-b'
      && cutDraftRef.current?.a
    ) {
      e.preventDefault()
      const snapped = snapWorldPoint(raw)
      lastPt.current = snapped
      cutDraftRef.current = { ...cutDraftRef.current, b: { x: snapped.x, y: snapped.y } }
      redraw()
      return
    }

    // Hover: manijas / cursor de mover; preview de snap al dibujar o seleccionar
    if (!drawing.current) {
      const selId = selectedIdRef.current
      const sel = selId ? objectsRef.current.find((o) => o.id === selId) : null
      if (currentTool === 'seleccion') {
        if (sel && sel.type === 'image' && !sel.fit && selectedIdsRef.current.size <= 1) {
          const imgH = hitResizeHandle(raw, sel, handleHitThreshold() + 6)
          if (imgH) setHoverCursor(cursorForHandle(imgH.id))
          else if (hitTest(raw)) setHoverCursor('move')
          else setHoverCursor('crosshair')
        } else if (sel && selectedIdsRef.current.size <= 1 && !(isScaleLockedBloque(sel) && (huellaMode || mapActiveRef.current)) && (
          selectModeRef.current === 'dimensionar'
        )) {
          const handle = hitResizeHandle(raw, sel, handleHitThreshold() + 6)
          setHoverCursor(handle ? cursorForHandle(handle.id) : (hitTest(raw) ? 'move' : 'crosshair'))
        } else if (hitTest(raw)) setHoverCursor('move')
        else setHoverCursor('crosshair')
      } else if (currentTool === 'girar-escalar') {
        const th = sel ? hitTransformHandle(raw, sel, handleHitThreshold() + 4, zoomRef.current) : null
        const scaleBlocked = th?.id === 'scale' && isScaleLockedBloque(sel) && (huellaMode || mapActiveRef.current)
        setHoverCursor(th && !scaleBlocked ? (th.id === 'rotate' ? 'grab' : 'nwse-resize') : (hitTest(raw) ? 'pointer' : null))
      } else {
        setHoverCursor(null)
      }
      if (TWO_POINT_TOOLS.has(currentTool) || currentTool === 'polilinea' || currentTool === 'seleccion' || currentTool === 'nodo' || currentTool === 'offset' || currentTool === 'girar-escalar' || currentTool === 'espejo' || currentTool === 'matriz' || (currentTool === 'cota' && cotaModeRef.current === 'area')) {
        const prevSnap = snapRef.current
        const lastPoly = (
          currentTool === 'polilinea'
          && draftRef.current?.type === 'polilinea'
          && draftRef.current.points?.length
        ) ? draftRef.current.points[draftRef.current.points.length - 1] : null
        let fromPoint = lastPoly
        let excludeId = null
        if (currentTool === 'seleccion' && selectModeRef.current === 'dimensionar' && sel) {
          const handle = nearestResizeHandle(raw, sel)
          fromPoint = handle ? resizeAnchorPoint(sel, handle.id) : null
          excludeId = sel.id
        }
        let cursor = snapWorldPoint(raw, { fromPoint, excludeId })
        if (currentTool === 'polilinea' && draftRef.current?.type === 'polilinea' && lastPoly) {
          const dyn = readPolyDyn()
          if (dyn?.w != null || dyn?.deg != null) {
            cursor = pointAtPolar(lastPoly, cursor, { meters: dyn.w, deg: dyn.deg }) || cursor
          }
          lastPt.current = cursor
          updatePolyHud(!!(polyDistRef.current || polyAngRef.current))
          redraw({
            ...draftRef.current,
            points: polylineDraftPreview(draftRef.current.points, cursor),
          })
        } else if (currentTool === 'espejo' && mirrorAxisRef.current?.a) {
          lastPt.current = cursor
          redraw()
        } else if (prevSnap !== snapRef.current || snapRef.current) {
          redraw()
        }
      } else if (snapRef.current) {
        snapRef.current = null
        redraw()
      }
      return
    }

    e.preventDefault()

    if (panDragRef.current) {
      e.preventDefault()
      e.stopPropagation?.()
      const src = e.touches?.[0] || e
      const d = panDragRef.current
      // Mismo sentido que el arrastre (dedo/mouse): no invertir ejes.
      panRef.current = {
        x: d.originX + (src.clientX - d.startX),
        y: d.originY + (src.clientY - d.startY),
      }
      setPanTick((n) => n + 1)
      return
    }

    // Redimensionado por manijas (osnap activo, ⊥ desde el extremo fijo)
    if (dragRef.current?.mode === 'resize') {
      const d = dragRef.current
      const others = objectsRef.current.filter((o) => o && o.id !== d.id)
      const lockAspect = !!(e.shiftKey || d.lockAspect)
      d.lockAspectLive = lockAspect
      const isImg = d.origin?.type === 'image'
      const hit = (d.handle === 'dim' || isImg)
        ? null
        : snapResizePoint(raw, d.origin, d.handle, others, snapThreshold())
      const pResize = hit ? { x: hit.x, y: hit.y } : raw
      snapRef.current = hit
      lastPt.current = pResize
      objectsRef.current = objectsRef.current.map((o) => {
        if (o.id !== d.id) return o
        const localPt = objectLocalPoint(d.origin, pResize)
        const next = applyResizeHandle(d.origin, d.handle, localPt, { lockAspect })
        if (next.type === 'cota') next.text = cotaText(next)
        if (SHAPE_TOOLS.has(next.type)) {
          next.label = measureLabelFor(
            next.type,
            { x: next.x1, y: next.y1 },
            { x: next.x2, y: next.y2 },
          )
          setLiveMeasure(next.label)
        }
        return next
      })
      if (mode3dRef.current) syncLinkedSolidsFromEntities()
      setDirty(true)
      redraw()
      return
    }

    let p = raw
    lastPt.current = p

    if (dragRef.current?.mode === 'zoom-ventana') {
      const d = dragRef.current
      marqueeRef.current = { from: { x: d.ox, y: d.oy }, to: raw }
      redraw()
      return
    }

    if ((currentTool === 'seleccion' || currentTool === 'girar-escalar') && dragRef.current) {
      const d = dragRef.current
      if (d.mode === 'resize') {
        return
      }
      if (d.mode === 'box') {
        marqueeRef.current = { from: { x: d.ox, y: d.oy }, to: raw }
        redraw()
        return
      }
      if (d.pending && (d.mode === 'move' || d.mode === 'move-solid')) {
        const click = { x: d.clickX ?? d.ox, y: d.clickY ?? d.oy }
        if (dist(raw, click) < 4) return
        d.pending = false
        pushHistory()
      }
      // Mover sólido libre: plano de la vista (cara = along+cota; iso/sup = planta) + OSNAP 3D.
      if (d.mode === 'move-solid' && d.originSolid && d.solidId) {
        const viewId = normalizeViewId(view3dRef.current || 'top')
        const snapped = snapSolidMoveDelta({
          originSolid: d.originSolid,
          solids: solids3dRef.current || [],
          viewId,
          grabCanvas: { x: d.ox, y: d.oy },
          cursorCanvas: raw,
          threshold: solidSnapThreshold(),
          orbit: currentOrbitCamera(),
        })
        const dx = snapped.dx
        const dy = snapped.dy
        snapRef.current = snapped.snap
        moveGuideRef.current = {
          a: { x: d.ox, y: d.oy },
          b: { x: d.ox + dx, y: d.oy + dy },
        }
        setLiveMeasure(formatMeters(Math.hypot(dx, dy)))
        let moved = translateSolidInView(d.originSolid, dx, dy, viewId)
        const worldDelta = canvasDeltaToWorldMove(dx, dy, viewId)
        if (isPipeTemplateSolid(moved)) {
          moved = shiftPipeTemplateEnds(moved, worldDelta)
        }
        // Contorno ligado: mismo desplazamiento world en su viewPlane nativo.
        if (d.originEntity?.id) {
          const entMoved = applyWorldDeltaToEntity(d.originEntity, worldDelta)
          if (moved.extrudeParams && Number.isFinite(Number(entMoved.viewDepthWorld))) {
            moved = {
              ...moved,
              extrudeParams: {
                ...moved.extrudeParams,
                faceDepthWorld: entMoved.viewDepthWorld,
              },
            }
          }
          objectsRef.current = objectsRef.current.map((o) => (
            o.id === d.originEntity.id ? entMoved : o
          ))
        }
        const next = (solids3dRef.current || []).map((s) => (s.id === d.solidId ? moved : s))
        solids3dRef.current = next
        setSolids3d(next)
        refreshBoundCotas3d(next)
        setDirty(true)
        redraw()
        return
      }
      const origins = new Map((d.groupOrigins || (d.origin ? [d.origin] : [])).map((o) => [o.id, o]))
      if (d.mode === 'move') {
        const moving = d.groupOrigins || (d.origin ? [d.origin] : [])
        if (moving.length === 1 && moving[0].type === 'cota') {
          const next = repositionCota(moving[0], raw)
          objectsRef.current = objectsRef.current.map((o) => (
            o.id === next.id ? { ...next, text: cotaText(next) } : o
          ))
          setLiveMeasure(formatMeters(Math.abs(next.offset || 0)))
          moveGuideRef.current = null
          setDirty(true)
          redraw()
          return
        }
        const movingIds = new Set(moving.map((o) => o.id))
        const others = objectsRef.current.filter((o) => o && !movingIds.has(o.id))
        const moved = snapMoveDelta(raw, { x: d.ox, y: d.oy }, moving, others, snapThreshold())
        let dest = { x: d.ox + moved.dx, y: d.oy + moved.dy }
        snapRef.current = moved.snap
        const ortho = applySoftOrtho({ x: d.ox, y: d.oy }, dest, { referenceAngle: 0 })
        if (ortho && (!moved.snap || moved.snap.kind === 'near')) {
          dest = { x: ortho.x, y: ortho.y }
          if (!moved.snap || moved.snap.kind === 'near') snapRef.current = ortho
        }
        const dyn = parseDynMeasure(dynBufferRef.current)
        if (dyn?.w != null) {
          dest = pointAtDistance({ x: d.ox, y: d.oy }, dest, dyn.w) || dest
        }
        const dx = dest.x - d.ox
        const dy = dest.y - d.oy
        moveGuideRef.current = { a: { x: d.ox, y: d.oy }, b: dest }
        setLiveMeasure(formatMeters(Math.hypot(dx, dy)))
        updateDynHud(dynBufferRef.current || formatMeters(Math.hypot(dx, dy)), !!dynBufferRef.current)
        objectsRef.current = objectsRef.current.map((o) => {
          const origin = origins.get(o.id)
          return origin ? translateObject(origin, dx, dy) : o
        })
        // Entidad única: el sólido sigue al contorno en vivo.
        if (mode3dRef.current) syncLinkedSolidsFromEntities()
        setDirty(true)
        redraw()
        return
      }
      objectsRef.current = objectsRef.current.map((o) => {
        const origin = origins.get(o.id)
        if (!origin) return o
        if (d.mode === 'scale') {
          const center = objectCenter(d.origin)
          const now = Math.max(8, dist(raw, center))
          const factor = now / (d.startDist || now)
          return scaleObjectUniform(d.origin, factor, center)
        }
        const pivot = d.pivot || objectCenter(d.origin)
        const ang = Math.atan2(raw.y - pivot.y, raw.x - pivot.x)
        if (origins.size > 1) {
          const delta = applySoftOrthoAngle(ang - d.startAngle)
          setLiveMeasure(`${Math.round(radToDeg(delta))}°`)
          return rotateObjectAroundPivot(origin, pivot, delta)
        }
        const nextRot = applySoftOrthoAngle(d.baseRot + (ang - d.startAngle))
        setLiveMeasure(`${Math.round(radToDeg(nextRot))}°`)
        if (d.pivot) return rotateObjectAroundPivot(origin, d.pivot, nextRot - d.baseRot)
        return { ...o, rotation: nextRot }
      })
      if (mode3dRef.current) syncLinkedSolidsFromEntities()
      setDirty(true)
      redraw()
      return
    }

    if ((currentTool === 'lapiz' || currentTool === 'borrador') && draftRef.current) {
      draftRef.current = {
        ...draftRef.current,
        points: [...draftRef.current.points, p],
      }
      redraw(draftRef.current)
      return
    }

    if (currentTool === 'polilinea' && draftRef.current?.type === 'polilinea') {
      const pts = draftRef.current.points || []
      const last = pts[pts.length - 1]
      p = snapWorldPoint(raw, last ? { fromPoint: last } : {})
      const dyn = readPolyDyn()
      if (last && (dyn?.w != null || dyn?.deg != null)) {
        p = pointAtPolar(last, p, { meters: dyn.w, deg: dyn.deg }) || p
      }
      lastPt.current = p
      const preview = { ...draftRef.current, points: last ? [...pts, p] : pts }
      if (last) {
        const label = formatMeters(dist(last, p))
        setLiveMeasure(label)
        updatePolyHud(!!(polyDistRef.current || polyAngRef.current))
      }
      redraw(preview)
      return
    }

    if (dragRef.current?.mode === 'offset') {
      const d = dragRef.current
      p = snapWorldPoint(raw)
      lastPt.current = p
      const signed = signedOffsetDistance(d.origin, p)
      const dyn = parseDynMeasure(dynBufferRef.current)
      const mag = dyn?.w != null ? metersToWorld(dyn.w) : Math.abs(signed)
      const distW = mag * (signed < 0 ? -1 : 1)
      const copy = offsetEntity(d.origin, distW)
      draftRef.current = copy ? { ...copy, id: 'draft-offset' } : null
      setLiveMeasure(formatMeters(Math.abs(distW)))
      updateDynHud(dynBufferRef.current || formatMeters(Math.abs(distW)), !!dynBufferRef.current)
      redraw(draftRef.current)
      return
    }

    if (TWO_POINT_TOOLS.has(currentTool) && draftRef.current && startPt.current) {
      p = snapWorldPoint(raw, { fromPoint: startPt.current })
      lastPt.current = p
      let shape
      if (currentTool === 'elipse') {
        const dyn = parseDynMeasure(dynBufferRef.current)
        const circle = !!(dyn?.w != null && dyn.h == null)
        const box = ellipseFromCenter(
          startPt.current.x,
          startPt.current.y,
          p.x,
          p.y,
          {
            circle,
            rxWorld: dyn?.w != null ? metersToWorld(dyn.w) : null,
            ryWorld: dyn?.h != null ? metersToWorld(dyn.h) : (circle && dyn?.w != null ? metersToWorld(dyn.w) : null),
          },
        )
        shape = { ...draftRef.current, ...box }
      } else {
        shape = {
          ...draftRef.current,
          x1: startPt.current.x,
          y1: startPt.current.y,
          x2: p.x,
          y2: p.y,
        }
        shape = applyMeasureToShape(shape, currentTool, startPt.current, p)
      }
      shape.label = measureLabelFor(currentTool, { x: shape.x1, y: shape.y1 }, { x: shape.x2, y: shape.y2 })
      if (shape.type === 'cota') {
        const preview = buildLinearCota(startPt.current, p, {
          offset: Number.isFinite(shape.offset) ? shape.offset : DEFAULT_COTA_OFFSET,
          color: shape.color,
          width: shape.width,
        })
        if (preview) {
          shape = {
            ...shape,
            ...preview,
            id: shape.id,
            label: preview.text,
          }
          shape.text = cotaText(shape)
          shape.label = shape.text
        } else {
          shape.text = cotaText(shape)
        }
      }
      draftRef.current = shape
      setLiveMeasure(shape.label)
      updateDynHud(dynBufferRef.current || shape.label, !!dynBufferRef.current)
      redraw(shape)
    }
  }

  const onPointerUp = (e) => {
    pointersRef.current.delete(e.pointerId)
    try { canvasRef.current.releasePointerCapture?.(e.pointerId) } catch { /* ignore */ }

    if (printAreaSelectingRef.current && printAreaDraftRef.current?.from) {
      e.preventDefault()
      drawing.current = false
      const screen = screenPosFromEvent(e)
      printAreaDraftRef.current = {
        ...printAreaDraftRef.current,
        to: { ...screen },
      }
      setPrintAreaTick((n) => n + 1)
      Promise.resolve(finishPrintAreaCapture()).catch(() => {})
      return
    }

    // Fin de pellizco: al quedar menos de 2 punteros, liberar el gesto
    if (pinchRef.current) {
      e.preventDefault()
      if (pointersRef.current.size < 2) {
        pinchRef.current = null
        drawing.current = false
        draftRef.current = null
      }
      return
    }

    if (toolRef.current === 'polilinea' && draftRef.current?.type === 'polilinea') {
      e.preventDefault()
      // Entre clics: mismo hover de osnap que Línea/Rect (drawing=true ocultaba esa ruta).
      drawing.current = false
      return
    }

    if (!drawing.current) return
    e.preventDefault()
    drawing.current = false
    const currentTool = toolRef.current
    let p = posFromEvent(e)

    if (mode3dRef.current && orbitFreeRef.current && orbitDragRef.current) {
      orbitDragRef.current = null
      return
    }

    // Cortar usa dos clics (pointerdown); al soltar tras el 1.er punto solo
    // se libera el flag de dibujo — no se finaliza ni se cancela el corte.
    if (mode3dRef.current && op3dRef.current === 'cortar' && cutDraftRef.current?.phase === 'pick-b') {
      drawing.current = false
      return
    }
    if (mode3dRef.current && op3dRef.current === 'cortar') {
      drawing.current = false
      return
    }

    if (panDragRef.current) {
      panDragRef.current = null
      return
    }

    if (dragRef.current?.mode === 'zoom-ventana') {
      const from = { x: dragRef.current.ox, y: dragRef.current.oy }
      const x = Math.min(from.x, p.x)
      const y = Math.min(from.y, p.y)
      const w = Math.abs(p.x - from.x)
      const h = Math.abs(p.y - from.y)
      marqueeRef.current = null
      dragRef.current = null
      if (w > 8 && h > 8 && !(mapActiveRef.current && !mode3dRef.current)) {
        fitViewToBoundsRef.current?.({ x, y, w, h })
      }
      setTool('seleccion')
      setToolHint(w > 8 && h > 8
        ? 'Zoom ventana: zona encuadrada. Modo selección.'
        : 'Zoom ventana cancelado (rectángulo demasiado pequeño).')
      redraw()
      return
    }

    if (dragRef.current?.mode === 'resize') {
      const id = dragRef.current.id
      const obj = objectsRef.current.find((o) => o.id === id)
      if (obj && SHAPE_TOOLS.has(obj.type)) syncMeasureFromObject(obj)
      dragRef.current = null
      snapRef.current = null
      syncLinkedSolidsFromEntities()
      redraw()
      return
    }

    if (currentTool === 'seleccion' || currentTool === 'girar-escalar') {
      if (dragRef.current?.mode === 'box') {
        const from = { x: dragRef.current.ox, y: dragRef.current.oy }
        const ids = selectIdsInDrag(objectsRef.current, from, p)
        selectIds(ids)
        marqueeRef.current = null
        dragRef.current = null
        redraw()
        return
      }
      // C-3D-17: al soltar un accesorio, pegar a extremo libre cercano.
      if (dragRef.current?.mode === 'move-solid' && dragRef.current.solidId) {
        const sid = dragRef.current.solidId
        const moved = (solids3dRef.current || []).find((s) => s.id === sid)
        if (isPipeTemplateSolid(moved)) {
          const prop = proposePipeAutoConnect(
            moved,
            (solids3dRef.current || []).filter((s) => s.id !== sid),
          )
          if (prop) {
            const connected = applyPipeAutoConnect(moved, prop)
            const next = (solids3dRef.current || []).map((s) => (s.id === sid ? connected : s))
            solids3dRef.current = next
            setSolids3d(next)
            setDirty(true)
            setToolHint('Conectado automáticamente al extremo cercano.')
          }
        }
        refreshBoundCotas3d(solids3dRef.current)
      }
      dragRef.current = null
      moveGuideRef.current = null
      clearDynBuffer()
      if (mode3dRef.current) syncLinkedSolidsFromEntities()
      redraw()
      return
    }

    if ((currentTool === 'lapiz' || currentTool === 'borrador') && draftRef.current) {
      if ((draftRef.current.points || []).length > 1) {
        pushHistory()
        objectsRef.current = [...objectsRef.current, draftRef.current]
        setDirty(true)
      }
      draftRef.current = null
      snapRef.current = null
      redraw()
      return
    }

    if (dragRef.current?.mode === 'offset') {
      const d = dragRef.current
      p = snapWorldPoint(p)
      const signed = signedOffsetDistance(d.origin, p)
      const dyn = parseDynMeasure(dynBufferRef.current)
      const mag = dyn?.w != null ? metersToWorld(dyn.w) : Math.abs(signed)
      const distW = mag * (signed < 0 ? -1 : 1)
      const copy = offsetEntity(d.origin, distW)
      dragRef.current = null
      draftRef.current = null
      clearDynBuffer()
      if (copy) {
        pushHistory()
        const placed = { ...copy, id: uid() }
        objectsRef.current = [...objectsRef.current, placed]
        selectOne(placed.id)
        setDirty(true)
        setLiveMeasure(formatMeters(Math.abs(distW)))
      }
      snapRef.current = null
      redraw()
      return
    }

    if (TWO_POINT_TOOLS.has(currentTool) && draftRef.current && startPt.current) {
      p = snapWorldPoint(p, { fromPoint: startPt.current })
      let shape = applyMeasureToShape(
        { ...draftRef.current },
        currentTool,
        startPt.current,
        p,
      )
      const a = { x: shape.x1, y: shape.y1 }
      const b = { x: shape.x2, y: shape.y2 }
      const hasMeasure = !!activeMeasureMeters()
      if (dist(a, b) < 3 && !hasMeasure) {
        draftRef.current = null
        setLiveMeasure('')
        snapRef.current = null
        redraw()
        return
      }
      shape.label = measureLabelFor(currentTool, a, b)
      if (shape.type === 'cota') {
        shape.offset = Number.isFinite(shape.offset) ? shape.offset : DEFAULT_COTA_OFFSET
        const built = buildLinearCota(startPt.current || a, p || b, shape)
        if (!built) {
          draftRef.current = null
          snapRef.current = null
          redraw()
          return
        }
        shape = { ...built, id: shape.id, label: built.text || shape.label }
        shape.text = cotaText(shape)
      }
      pushHistory()
      const placed = withViewDepth3d(shape)
      objectsRef.current = [...objectsRef.current, placed]
      selectOne(placed.id)
      if (SHAPE_TOOLS.has(placed.type)) syncMeasureFromObject(placed)
      setLiveMeasure(placed.label || placed.text)
      setDirty(true)
      draftRef.current = null
      snapRef.current = null
      clearDynBuffer()
      redraw()
    }
  }

  const undo = () => {
    if (!historyRef.current.length) return
    // Guardar el estado actual en Rehacer; Deshacer no se reaplica solo.
    redoRef.current.push(snapshotScene())
    if (redoRef.current.length > 40) redoRef.current.shift()
    const prev = historyRef.current.pop()
    applyHistorySnapshot(prev)
    setCanUndo(historyRef.current.length > 0)
    setCanRedo(redoRef.current.length > 0)
  }

  const redo = () => {
    if (!redoRef.current.length) return
    historyRef.current.push(snapshotScene())
    if (historyRef.current.length > 40) historyRef.current.shift()
    const next = redoRef.current.pop()
    applyHistorySnapshot(next)
    setCanUndo(historyRef.current.length > 0)
    setCanRedo(redoRef.current.length > 0)
  }

  const clearAll = () => {
    pushHistory()
    objectsRef.current = []
    selectOne(null)
    if (mode3dRef.current) {
      setSolids3d([])
      setSelectedSolidIds([])
      cutDraftRef.current = null
      setOp3d(null)
      setExtrudePrompt(null)
    }
    setDirty(true)
    redraw()
  }

  const applyMeasureToSelected = (wRaw, hRaw) => {
    const id = selectedId
    if (!id) return
    const obj = objectsRef.current.find((o) => o.id === id)
    if (!obj || !SHAPE_TOOLS.has(obj.type)) return
    if (wRaw != null && (typeof wRaw === 'string' || typeof wRaw === 'number')) {
      setMeasureW(String(wRaw))
      measureWRef.current = String(wRaw)
    }
    if (hRaw != null && (typeof hRaw === 'string' || typeof hRaw === 'number')) {
      setMeasureH(String(hRaw))
      measureHRef.current = String(hRaw)
    }
    const wVal = parsePositive(wRaw != null ? wRaw : measureWRef.current)
    const hVal = parsePositive(hRaw != null ? hRaw : measureHRef.current)
    if (BOX_TOOLS.has(obj.type) || obj.type === 'triangulo') {
      if (!wVal && !hVal) return
    } else if (!wVal) {
      return
    }
    // No-op si las medidas coinciden con la geometría actual (evita reaplicar tras Deshacer
    // cuando el blur del campo de medida se dispara al abrir color / cambiar foco).
    const curW = LINE_TOOLS.has(obj.type)
      ? worldToMeters(dist({ x: obj.x1, y: obj.y1 }, { x: obj.x2, y: obj.y2 }))
      : obj.type === 'elipse'
        ? worldToMeters(Math.abs(obj.x2 - obj.x1) / 2)
        : worldToMeters(Math.abs(obj.x2 - obj.x1))
    const curH = obj.type === 'elipse'
      ? worldToMeters(Math.abs(obj.y2 - obj.y1) / 2)
      : (BOX_TOOLS.has(obj.type) || obj.type === 'triangulo')
        ? worldToMeters(Math.abs(obj.y2 - obj.y1))
        : null
    const sameW = wVal == null || Math.abs(curW - wVal) < 1e-4
    const sameH = hVal == null || curH == null || Math.abs(curH - hVal) < 1e-4
    if (sameW && sameH) return
    pushHistory()
    const a = obj.type === 'elipse'
      ? { x: (obj.x1 + obj.x2) / 2, y: (obj.y1 + obj.y2) / 2 }
      : { x: obj.x1, y: obj.y1 }
    const b = obj.type === 'elipse'
      ? { x: a.x + 1, y: a.y }
      : { x: obj.x2, y: obj.y2 }
    const dir = (b.x === a.x && b.y === a.y) ? { x: a.x + 1, y: a.y } : b
    const shaped = applyMeasureToShape(obj, obj.type, a, dir, { force: true })
    shaped.label = measureLabelFor(obj.type, { x: shaped.x1, y: shaped.y1 }, { x: shaped.x2, y: shaped.y2 })
    objectsRef.current = objectsRef.current.map((o) => (o.id === id ? shaped : o))
    setMeasureArmedBoth(false)
    setLiveMeasure(shaped.label)
    setDirty(true)
    syncLinkedSolidsFromEntities()
    redraw()
  }

  const canApplyMeasure = (() => {
    if (!(selectedId && selectedObj && SHAPE_TOOLS.has(selectedObj.type))) return false
    if (BOX_TOOLS.has(selectedObj.type)) return !!(parsePositive(measureW) || parsePositive(measureH))
    return !!parsePositive(measureW)
  })()

  const applySelectedColor = (nextColor) => {
    const id = selectedIdRef.current
    if (!nextColor) return
    // Color del sólido 3D (con o sin entidad fuente): caras + aristas.
    const solidId = (selectedSolidIdsRef.current || [])[0]
    const linked = id ? solidForSourceEntity(solids3dRef.current || [], id) : null
    const solidTarget = linked
      || (solidId ? (solids3dRef.current || []).find((s) => s.id === solidId) : null)
    if (id) {
      const obj = objectsRef.current.find((o) => o.id === id)
      if (!obj || (obj.type === 'image' && obj.fit)) {
        if (!solidTarget) return
      } else {
        pushHistory()
        objectsRef.current = objectsRef.current.map((o) => (
          o.id === id ? { ...o, color: nextColor } : o
        ))
        if (solidTarget) {
          const nextSolids = (solids3dRef.current || []).map((s) => (
            s.id === solidTarget.id ? { ...s, color: nextColor } : s
          ))
          solids3dRef.current = nextSolids
          setSolids3d(nextSolids)
        }
        setColor(nextColor)
        setDirty(true)
        setPanTick((n) => n + 1)
        return
      }
    }
    if (!solidTarget) return
    pushHistory()
    const nextSolids = (solids3dRef.current || []).map((s) => (
      s.id === solidTarget.id ? { ...s, color: nextColor } : s
    ))
    solids3dRef.current = nextSolids
    setSolids3d(nextSolids)
    setColor(nextColor)
    setDirty(true)
    setPanTick((n) => n + 1)
  }

  const applySolidColor = (solidId, nextColor) => {
    if (!solidId || !nextColor) return
    const solid = (solids3dRef.current || []).find((s) => s.id === solidId)
    if (!solid) return
    pushHistory()
    const nextSolids = (solids3dRef.current || []).map((s) => (
      s.id === solidId ? { ...s, color: nextColor } : s
    ))
    solids3dRef.current = nextSolids
    setSolids3d(nextSolids)
    if (solid.sourceEntityId) {
      objectsRef.current = objectsRef.current.map((o) => (
        o.id === solid.sourceEntityId ? { ...o, color: nextColor } : o
      ))
    }
    setColor(nextColor)
    setDirty(true)
    setPanTick((n) => n + 1)
  }

  const applySolidTexture = (solidId, textureId) => {
    if (!solidId) return
    const solid = (solids3dRef.current || []).find((s) => s.id === solidId)
    if (!solid) return
    const nextId = normalizeSolidTextureId(textureId)
    pushHistory()
    const nextSolids = (solids3dRef.current || []).map((s) => (
      s.id === solidId
        ? { ...s, textureId: nextId || undefined }
        : s
    ))
    solids3dRef.current = nextSolids
    setSolids3d(nextSolids)
    setDirty(true)
    setPanTick((n) => n + 1)
  }

  const applySelectedWidth = (nextWidth) => {
    const id = selectedIdRef.current
    const w = Number(nextWidth)
    if (!id || !Number.isFinite(w) || w <= 0) return
    const obj = objectsRef.current.find((o) => o.id === id)
    if (!obj || (obj.type === 'image' && obj.fit)) return
    pushHistory()
    objectsRef.current = objectsRef.current.map((o) => (
      o.id === id ? { ...o, width: w } : o
    ))
    setWidth(w)
    setDirty(true)
    setPanTick((n) => n + 1)
  }

  const applySelectedLineStyle = (nextStyle) => {
    const id = selectedIdRef.current
    const ls = normalizeLineStyle(nextStyle)
    if (!id) return
    const obj = objectsRef.current.find((o) => o.id === id)
    if (!obj || !LINE_STYLE_TYPES.has(obj.type)) return
    pushHistory()
    objectsRef.current = objectsRef.current.map((o) => (
      o.id === id ? { ...o, lineStyle: ls } : o
    ))
    setLineStyle(ls)
    lineStyleRef.current = ls
    setDirty(true)
    setPanTick((n) => n + 1)
  }

  const pasteImageFromFile = async (file) => {
    if (!file) return false
    const dataUri = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(reader.error || new Error('read-failed'))
      reader.readAsDataURL(file)
    })
    return insertBackgroundImageFromDataUri(dataUri)
  }
  pasteImageFromFileRef.current = pasteImageFromFile

  const pasteFromToolbar = async () => {
    try {
      const file = await imagenDesdeClipboard()
      if (file && await pasteImageFromFile(file)) return
    } catch {
      /* sin permiso o sin imagen: cae a portapapeles de escena */
    }
    pasteClipboard()
  }

  const confirmarEscalaImagen = () => {
    const prompt = scaleImgPrompt
    if (!prompt?.imageId || !prompt.p1 || !prompt.p2) return
    const meters = parsePositive(prompt.meters)
    if (meters == null) {
      setToolHint('Indique una distancia real en metros (p. ej. 4.50)')
      return
    }
    pushHistory()
    objectsRef.current = scaleSceneByImageReference(
      objectsRef.current,
      prompt.imageId,
      prompt.p1,
      prompt.p2,
      meters,
    )
    scaleImgDraftRef.current = null
    setScaleImgDraft(null)
    setScaleImgPrompt(null)
    setToolHint('Imagen escalada a la distancia real')
    setDirty(true)
    setPanTick((n) => n + 1)
  }

  const applyRotationDeg = (raw) => {
    const ids = [...selectedIdsRef.current]
    if (!ids.length) return
    if (!rotatePivotRef.current) {
      setToolHint('Primero seleccione el punto de giro en el lienzo.')
      return
    }
    const n = Number(String(raw ?? '').trim().replace(',', '.'))
    if (!Number.isFinite(n)) return
    const primary = objectsRef.current.find((o) => o.id === (selectedIdRef.current || ids[0]))
    if (!primary || (primary.type === 'image' && primary.fit)) return
    const target = degToRad(n)
    const delta = target - (primary.rotation || 0)
    const pivot = rotatePivotRef.current
    pushHistory()
    objectsRef.current = rotateSelectionAroundPivot(objectsRef.current, ids, pivot, delta)
    if (mode3dRef.current) syncLinkedSolidsFromEntities()
    setDirty(true)
    setPanTick((nTick) => nTick + 1)
  }

  const applyFontSize = (raw) => {
    const id = selectedIdRef.current
    const n = parsePositive(raw)
    if (!id || n == null) return
    const obj = objectsRef.current.find((o) => o.id === id)
    if (!obj || obj.type !== 'texto') return
    pushHistory()
    objectsRef.current = objectsRef.current.map((o) => (
      o.id === id ? { ...o, fontSize: Math.max(8, Math.min(96, n)) } : o
    ))
    setDirty(true)
    setPanTick((nTick) => nTick + 1)
  }

  const refreshLibrary = () => {
    setLibItems(loadLibrary(contratoId))
  }

  const saveSelectionToLibrary = () => {
    setLibNotice('')
    if (!contratoId) {
      setLibNotice('No hay contrato activo para guardar en la biblioteca.')
      return
    }
    const source = objectsRef.current.filter((o) => selectedIdsRef.current.has(o.id))
    const usable = source.filter((o) => o && !(o.type === 'image' && o.fit))
    if (!usable.length) {
      setLibNotice('Seleccione una o varias entidades para guardarlas como bloque.')
      return
    }
    const medidas = measuresFromObjects(usable)
    setLibNamePrompt({
      objects: usable,
      nombre: usable.length > 1 ? 'Bloque' : entityTypeLabel(usable[0].type),
      preview: libraryPreviewDataUri(usable, 88, ui),
      ancho_m: medidas.ancho_m,
      alto_m: medidas.alto_m,
    })
  }

  const confirmLibraryName = () => {
    const prompt = libNamePrompt
    if (!prompt?.objects?.length) return
    const item = saveLibraryItem(contratoId, {
      nombre: prompt.nombre,
      objects: prompt.objects,
    })
    setLibNamePrompt(null)
    if (!item) {
      setLibNotice('No se pudo guardar en la biblioteca.')
      return
    }
    setLibNotice(`Guardada: ${formatLibraryMeasuresLabel(item) || item.nombre}`)
    refreshLibrary()
    setLibOpen(true)
  }

  const beginInsertLibraryItem = (item) => {
    if (!item?.objects?.length && !item?.children?.length) return
    const onPlane = !!(huellaMode || mapActiveRef.current)
    // Solo nodos seleccionados reciben el bloque; sin selección → modo libre (clic).
    const selectedNodes = selectedNodesFromSelection(
      objectsRef.current,
      selectedIdsRef.current,
    )
    if (libraryInsertMode(objectsRef.current, selectedIdsRef.current) === 'nodes') {
      pushHistory()
      const { objects: next, placed } = applyLibraryItemToSelectedNodes(
        objectsRef.current,
        selectedNodes,
        item,
        { onPlane },
      )
      objectsRef.current = next
      pendingInsertRef.current = null
      setInsertHint('')
      setLibNotice(placed.length
        ? `Bloque «${item.nombre}» en ${selectedNodes.length} nodo(s) seleccionado(s)`
        : '')
      setLibOpen(false)
      selectIds(placed.map((o) => o.id))
      setDirty(true)
      setTool('seleccion')
      toolRef.current = 'seleccion'
      if (onPlane) syncCanvasToMapRef.current()
      redraw()
      return
    }
    // Libre: salir de paneo (mapa+paneo deja el canvas sin eventos) y pedir el punto.
    pendingInsertRef.current = { item, onPlane, free: true }
    setInsertHint('Toque el punto de inserción')
    setLibNotice('')
    setLibOpen(false)
    setTool('seleccion')
    toolRef.current = 'seleccion'
  }

  // Reaplicar medida al cambiar el input solo si está armada (digitada por el usuario)
  useEffect(() => {
    measureWRef.current = measureW
    measureHRef.current = measureH
    if (
      measureArmedRef.current
      && draftRef.current
      && startPt.current
      && lastPt.current
      && TWO_POINT_TOOLS.has(toolRef.current)
    ) {
      let shape = applyMeasureToShape(
        { ...draftRef.current },
        toolRef.current,
        startPt.current,
        lastPt.current,
      )
      shape.label = measureLabelFor(toolRef.current, { x: shape.x1, y: shape.y1 }, { x: shape.x2, y: shape.y2 })
      draftRef.current = shape
      setLiveMeasure(shape.label)
      redraw(shape)
    }
  }, [measureW, measureH, redraw])

  const dynInputMode = () => {
    const tool = toolRef.current
    if (TWO_POINT_TOOLS.has(tool) && draftRef.current && startPt.current) return 'draw'
    if (tool === 'offset' && dragRef.current?.mode === 'offset') return 'offset'
    if (tool === 'polilinea' && draftRef.current?.type === 'polilinea' && (draftRef.current.points || []).length) {
      return 'poly'
    }
    if (tool === 'seleccion' && dragRef.current?.mode === 'move' && !dragRef.current.pending) return 'move'
    return null
  }

  const previewDynLive = () => {
    const mode = dynInputMode()
    if (mode === 'draw' && startPt.current && lastPt.current) {
      let shape = applyMeasureToShape(
        { ...draftRef.current },
        toolRef.current,
        startPt.current,
        lastPt.current,
      )
      shape.label = measureLabelFor(toolRef.current, { x: shape.x1, y: shape.y1 }, { x: shape.x2, y: shape.y2 })
      draftRef.current = shape
      setLiveMeasure(shape.label)
      redraw(shape)
      return
    }
    if (mode === 'poly') {
      const pts = draftRef.current.points || []
      const last = pts[pts.length - 1]
      const toward = lastPt.current || last
      const dyn = readPolyDyn()
      const dest = (last && (dyn?.w != null || dyn?.deg != null))
        ? (pointAtPolar(last, toward, { meters: dyn.w, deg: dyn.deg }) || toward)
        : toward
      lastPt.current = dest
      const preview = { ...draftRef.current, points: last ? [...pts, dest] : pts }
      if (last && dest) setLiveMeasure(formatMeters(dist(last, dest)))
      updatePolyHud(!!(polyDistRef.current || polyAngRef.current))
      redraw(preview)
      return
    }
    if (mode === 'move') {
      const d = dragRef.current
      const toward = lastPt.current || { x: d.ox + 1, y: d.oy }
      const moving = d.groupOrigins || (d.origin ? [d.origin] : [])
      const movingIds = new Set(moving.map((o) => o.id))
      const others = objectsRef.current.filter((o) => o && !movingIds.has(o.id))
      const moved = snapMoveDelta(toward, { x: d.ox, y: d.oy }, moving, others, snapThreshold())
      let dest = { x: d.ox + moved.dx, y: d.oy + moved.dy }
      snapRef.current = moved.snap
      const dyn = parseDynMeasure(dynBufferRef.current)
      if (dyn?.w != null) {
        dest = pointAtDistance({ x: d.ox, y: d.oy }, dest, dyn.w) || dest
      }
      const dx = dest.x - d.ox
      const dy = dest.y - d.oy
      const origins = new Map(moving.map((o) => [o.id, o]))
      objectsRef.current = objectsRef.current.map((o) => {
        const origin = origins.get(o.id)
        return origin ? translateObject(origin, dx, dy) : o
      })
      if (mode3dRef.current) syncLinkedSolidsFromEntities()
      setLiveMeasure(formatMeters(Math.hypot(dx, dy)))
      setDirty(true)
      redraw()
    }
    if (mode === 'offset') {
      const d = dragRef.current
      const toward = lastPt.current || { x: (d.origin.x1 || 0) + 10, y: (d.origin.y1 || 0) }
      const signed = signedOffsetDistance(d.origin, toward)
      const dyn = parseDynMeasure(dynBufferRef.current)
      const mag = dyn?.w != null ? metersToWorld(dyn.w) : Math.abs(signed)
      const distW = mag * (signed < 0 ? -1 : 1)
      const copy = offsetEntity(d.origin, distW)
      draftRef.current = copy ? { ...copy, id: 'draft-offset' } : null
      setLiveMeasure(formatMeters(Math.abs(distW)))
      redraw(draftRef.current)
    }
  }

  const commitDynInput = () => {
    const mode = dynInputMode()
    if (mode === 'poly') {
      const polar = readPolyDyn()
      if (polar.w == null && polar.deg == null) return false
      const pts = draftRef.current.points || []
      const last = pts[pts.length - 1]
      const toward = lastPt.current || last
      const dest = last
        ? (pointAtPolar(last, toward, { meters: polar.w, deg: polar.deg }) || toward)
        : toward
      if (last && dest && dist(last, dest) >= 1) {
        draftRef.current = { ...draftRef.current, points: [...pts, dest] }
        lastPt.current = dest
      }
      clearPolyFields()
      redraw(draftRef.current)
      return true
    }
    const dyn = parseDynMeasure(dynBufferRef.current)
    if (!mode || !dyn || (dyn.w == null && dyn.h == null)) return false
    if (mode === 'draw' && startPt.current && lastPt.current) {
      let shape = applyMeasureToShape(
        { ...draftRef.current },
        toolRef.current,
        startPt.current,
        lastPt.current,
        { force: true },
      )
      const a = { x: shape.x1, y: shape.y1 }
      const b = { x: shape.x2, y: shape.y2 }
      if (dist(a, b) < 1) return false
      shape.label = measureLabelFor(toolRef.current, a, b)
      if (shape.type === 'cota') {
        const built = buildLinearCota(startPt.current || a, lastPt.current || b, shape)
        if (!built) return false
        shape = { ...built, id: shape.id, label: built.text || shape.label }
        shape.text = cotaText(shape)
      }
      pushHistory()
      const placedDyn = withViewDepth3d(shape)
      objectsRef.current = [...objectsRef.current, placedDyn]
      selectOne(placedDyn.id)
      if (SHAPE_TOOLS.has(placedDyn.type)) syncMeasureFromObject(placedDyn)
      setLiveMeasure(placedDyn.label || placedDyn.text)
      setDirty(true)
      draftRef.current = null
      drawing.current = false
      snapRef.current = null
      clearDynBuffer()
      redraw()
      return true
    }
    if (mode === 'move') {
      previewDynLive()
      dragRef.current = null
      drawing.current = false
      clearDynBuffer()
      redraw()
      return true
    }
    if (mode === 'offset') {
      const d = dragRef.current
      const toward = lastPt.current || { x: (d.origin.x1 || 0) + 10, y: (d.origin.y1 || 0) }
      const signed = signedOffsetDistance(d.origin, toward)
      const mag = dyn.w != null ? metersToWorld(dyn.w) : Math.abs(signed)
      const distW = mag * (signed < 0 ? -1 : 1)
      const copy = offsetEntity(d.origin, distW)
      dragRef.current = null
      draftRef.current = null
      drawing.current = false
      clearDynBuffer()
      if (!copy) return false
      pushHistory()
      const placed = { ...copy, id: uid() }
      objectsRef.current = [...objectsRef.current, placed]
      selectOne(placed.id)
      setDirty(true)
      setLiveMeasure(formatMeters(Math.abs(distW)))
      redraw()
      return true
    }
    return false
  }

  const appendDynKey = (key) => {
    if (toolRef.current === 'unir-nodos') {
      if (key === 'Backspace') dynBufferRef.current = dynBufferRef.current.slice(0, -1)
      else if (/^[0-9a-zA-Z.-]$/.test(key)) dynBufferRef.current += key
      else return false
      updateDynHud(dynBufferRef.current, true)
      return true
    }
    if (dynInputMode() === 'poly') {
      const next = applyPolyFieldKey({
        dist: polyDistRef.current,
        ang: polyAngRef.current,
        field: polyFieldRef.current,
      }, key)
      if (!next) return false
      polyDistRef.current = next.dist
      polyAngRef.current = next.ang
      polyFieldRef.current = next.field
      updatePolyHud(true)
      previewDynLive()
      return true
    }
    if (!dynInputMode()) return false
    if (key === 'Backspace') {
      dynBufferRef.current = dynBufferRef.current.slice(0, -1)
    } else if (/^[0-9]$/.test(key) || key === '.' || key === ',') {
      dynBufferRef.current += key
    } else if (key === 'x' || key === 'X' || key === '*') {
      if (!/[xX*]/.test(dynBufferRef.current)) dynBufferRef.current += 'x'
    } else if (key === '<' || key === '>') {
      if (!dynBufferRef.current.includes('<')) dynBufferRef.current += '<'
    } else if (key === '-' && dynBufferRef.current.includes('<')) {
      dynBufferRef.current += '-'
    } else {
      return false
    }
    updateDynHud(dynBufferRef.current, true)
    previewDynLive()
    return true
  }

  copySelectedRef.current = copySelected
  pasteClipboardRef.current = pasteClipboard
  deleteSelectedRef.current = deleteSelected
  escapeActionRef.current = () => {
    if (op3dRef.current === 'cortar' || cutDraftRef.current) {
      cancelCut3d(CUT_SOLID_MSG.cancelled)
      redraw()
      return true
    }
    if (printAreaSelectingRef.current) {
      printAreaSelectingRef.current = false
      setPrintAreaSelecting(false)
      printAreaDraftRef.current = null
      setToolHint('Selección de área cancelada. Pulse Guardar para intentar de nuevo o Quitar mapa.')
      setPanTick((n) => n + 1)
      return true
    }
    if (dynBufferRef.current || polyDistRef.current || polyAngRef.current) {
      clearDynBuffer()
      previewDynLive()
      return true
    }
    if (scaleImgPrompt || scaleImgDraftRef.current) {
      setScaleImgPrompt(null)
      scaleImgDraftRef.current = null
      setScaleImgDraft(null)
      if (toolRef.current === 'escalar-imagen') {
        setToolHint('Clic en 1.er extremo de una distancia conocida sobre la imagen')
      }
      redraw()
      return true
    }
    if (mirrorPrompt || mirrorAxisRef.current) {
      setMirrorPrompt(null)
      mirrorAxisRef.current = null
      redraw()
      return true
    }
    if (anglePickRef.current.lines?.length || anglePickRef.current.points?.length) {
      anglePickRef.current = { lines: [], points: [] }
      setToolHint('')
      redraw()
      return true
    }
    if (rotatePivotRef.current) {
      rotatePivotRef.current = null
      setRotatePivot(null)
      redraw()
      return true
    }
    if (pendingInsertRef.current) {
      pendingInsertRef.current = null
      setInsertHint('')
      return true
    }
    if (joinSeqRef.current.length) {
      setJoinSequence([])
      return true
    }
    if (finishPolyline()) return true
    if (!selectedIdsRef.current.size) return false
    selectOne(null)
    snapRef.current = null
    redraw()
    return true
  }
  enterActionRef.current = () => {
    if (toolRef.current === 'unir-nodos') {
      const raw = dynBufferRef.current
      const resolved = resolveNodoPorNumero(raw, objectsRef.current, coordRows)
      if (resolved.kind === 'missing') {
        setToolHint(mensajeNodoInexistente(raw))
        return true
      }
      let node = resolved.kind === 'canvas' ? resolved.node : null
      if (!node && resolved.kind === 'table') {
        // Materializar nodos de la tabla sin cambiar el tipo/herramienta
        const built = applyCoordRowsToCanvas(coordRows, { skipTipoActions: true })
        node = (built || []).find((o) => String(o.nodeNum) === String(resolved.row.num)) || null
        if (!node) node = findNodeByNum(resolved.row.num)
      }
      if (node) {
        appendJoinNode(node)
        dynBufferRef.current = ''
        updateDynHud('', false)
        setToolHint('')
        return true
      }
      setToolHint(mensajeNodoInexistente(raw))
      return true
    }
    if (commitDynInput()) return true
    return finishPolyline()
  }

  // Copiar / pegar; Delete elimina; Esc deselecciona o cierra la polilínea; Enter confirma medida o cierra polilínea
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) return
      const mod = e.ctrlKey || e.metaKey
      const key = String(e.key || '')
      if (key === 'Escape') {
        if (escapeActionRef.current()) e.preventDefault()
        return
      }
      if ((key === 'Delete' || key === 'Del') && !mod) {
        if (deleteSelectedRef.current()) e.preventDefault()
        return
      }
      if (key === 'Enter' && !mod) {
        if (enterActionRef.current()) e.preventDefault()
        return
      }
      if (!mod && appendDynKey(key)) {
        e.preventDefault()
        return
      }
      if (!mod) return
      const k = key.toLowerCase()
      if (k === 'c') {
        if (copySelectedRef.current()) e.preventDefault()
      } else if (k === 'v') {
        // Atajo directo sobre el lienzo: Clipboard API (mismo camino que el botón Pegar)
        e.preventDefault()
        pasteGuardRef.current = Date.now()
        Promise.resolve((async () => {
          try {
            const file = await imagenDesdeClipboard()
            if (file && await pasteImageFromFileRef.current(file)) return true
          } catch { /* sin permiso / sin imagen */ }
          return pasteClipboardRef.current()
        })()).catch(() => {})
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // También escucha `paste` (clipboardData) por si el SO entrega la imagen ahí
  useEffect(() => {
    const onPaste = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) return
      // Evita doble pegado si Ctrl+V ya se resolvió en keydown
      if (Date.now() - (pasteGuardRef.current || 0) < 500) {
        e.preventDefault()
        return
      }
      const file = imagenDesdePasteEvent(e)
      if (file) {
        e.preventDefault()
        Promise.resolve(pasteImageFromFileRef.current(file)).catch(() => {})
        return
      }
      if (pasteClipboardRef.current()) e.preventDefault()
    }
    window.addEventListener('paste', onPaste)
    const canvas = canvasRef.current
    canvas?.addEventListener?.('paste', onPaste)
    return () => {
      window.removeEventListener('paste', onPaste)
      canvas?.removeEventListener?.('paste', onPaste)
    }
  }, [])

  useEffect(() => {
    if (tool === 'escalar-imagen') {
      setToolHint('Clic en 1.er extremo de una distancia conocida sobre la imagen')
      return undefined
    }
    if (scaleImgDraftRef.current) {
      scaleImgDraftRef.current = null
      setScaleImgDraft(null)
      setScaleImgPrompt(null)
    }
    return undefined
  }, [tool])

  const fitViewToBounds = (bb) => {
    if (!bb || !(bb.w > 0) || !(bb.h > 0)) return
    const { w, h } = cssSize()
    if (w < 40 || h < 40) return
    const margin = 0.12
    const z = clampZoom(Math.min(
      8,
      Math.min((w * (1 - margin)) / bb.w, (h * (1 - margin)) / bb.h),
    ))
    zoomRef.current = z
    panRef.current = {
      x: (w / 2) - (bb.x + bb.w / 2) * z,
      y: (h / 2) - (bb.y + bb.h / 2) * z,
    }
    setZoomPct(Math.round(z * 100))
    setPanTick((n) => n + 1)
  }
  fitViewToBoundsRef.current = fitViewToBounds

  const fitViewToObjects = (objs) => {
    // Con mapa activo la escala la dicta Mapbox: no encuadrar el lienzo a mano
    // (rompería el 1:1 geo ↔ world). Solo re-sincronizar.
    if (mapActiveRef.current) {
      syncCanvasToMapRef.current()
      setPanTick((n) => n + 1)
      return
    }
    fitViewToBounds(sceneExportBounds(objs))
  }

  /** Zoom extendido: 2D + sólidos 3D en la vista/órbita actual. */
  const fitViewToScene = () => {
    if (mapActiveRef.current && !mode3dRef.current) {
      syncCanvasToMapRef.current()
      setPanTick((n) => n + 1)
      return
    }
    const objs = (objectsRef.current || []).filter((o) => !(o.type === 'image' && o.fit))
    const bb2d = sceneExportBounds(objs)
    let bb = bb2d
    if (mode3dRef.current && (solids3dRef.current || []).length) {
      const orbit = solidsViewCamera(view3dRef.current || 'top', solids3dRef.current || [], {
        orbitFree: !!orbitFreeRef.current,
        orbitAngles: orbitAnglesRef.current,
      })
      const bb3d = solidsExportBounds(
        solids3dRef.current,
        normalizeViewId(view3dRef.current || 'top'),
        orbit,
      )
      if (bb3d) {
        const minX = Math.min(bb2d.x, bb3d.x)
        const minY = Math.min(bb2d.y, bb3d.y)
        const maxX = Math.max(bb2d.x + bb2d.w, bb3d.x + bb3d.w)
        const maxY = Math.max(bb2d.y + bb2d.h, bb3d.y + bb3d.h)
        bb = { x: minX, y: minY, w: Math.max(40, maxX - minX), h: Math.max(40, maxY - minY) }
      }
    }
    fitViewToBounds(bb)
  }

  const abrirIaPrompt = () => {
    if (iaBusy || iaBlocked(iaUsos)) return
    setIaError('')
    setIaPrompt({ text: '' })
  }

  const confirmarIa = async () => {
    const text = String(iaPrompt?.text || '').trim()
    if (!text || iaBusy || iaBlocked(iaUsos)) return
    const modo = iaHasScene(objectsRef.current) ? 'ajuste' : 'generacion'
    setIaBusy(true)
    setIaError('')
    try {
      const data = await generarEsquemaIa({
        contratoId,
        ambito: iaAmbito,
        docKey: iaKey,
        instruccion: text,
        modo,
        scene: sceneForIa(objectsRef.current),
      })
      const generated = hydrateIaObjects(data.objects)
      const keepBg = objectsRef.current.filter((o) => o.type === 'image' && o.fit)
      const base = modo === 'ajuste'
        ? keepBg
        : objectsRef.current
      let next = [...base, ...generated]
      for (const h of data.hatches || []) {
        const region = createHatchRegionFromClick(next, h.x, h.y, h.kind, h.color)
        if (region) next.push({ ...region, id: `iah${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}` })
      }
      if (!generated.length && !(data.hatches || []).length) {
        throw new Error('Clara no dibujó entidades. Reformule la instrucción.')
      }
      pushHistory()
      objectsRef.current = next
      const usos = Number(data.usos) || (iaUsos + 1)
      setIaUsos(usos)
      writeLocalIaUsos(usos, data.fecha)
      setIaPrompt(null)
      selectOne(null)
      setDirty(true)
      fitViewToObjects(next.filter((o) => !(o.type === 'image' && o.fit)))
      redraw()
    } catch (e) {
      setIaError(e?.message || 'No se pudo generar el esquema')
    } finally {
      setIaBusy(false)
    }
  }

  const canZOrder = canReorderZOrder(objectsRef.current, selectedIds)
  const isJoinable = (o) => o.type === 'linea' || o.type === 'polilinea'
  const selectedLineCount = objectsRef.current.filter((o) => isJoinable(o) && selectedIds.includes(o.id)).length
  const canvasLineCount = objectsRef.current.filter(isJoinable).length
  const canJoinLines = selectedLineCount >= 2 || canvasLineCount >= 2
  const rotateHint = (
    tool === 'girar-escalar'
      ? (!selectedIds.length
        ? 'Girar: seleccione una entidad y luego indique el punto de giro.'
        : (rotatePivot
          ? (selectedIds.length > 1
            ? 'Punto de giro fijado. Arrastre para girar el conjunto, o indique el ángulo en grados.'
            : 'Punto de giro fijado. Arrastre desde el punto/manija para girar, o indique el ángulo en grados.')
          : 'Seleccione el punto de giro (clic en el lienzo; puede usar snap). Luego podrá girar por ángulo o arrastrando.'))
      : ''
  )
  const polyHint = tool === 'polilinea'
    ? 'Polilínea: el trazo sigue el mouse. Distancia (m) y Ángulo (°) en campos separados. Tab cambia de campo. 0° derecha, 90° abajo.'
    : ''
  const mirrorHint = tool === 'espejo'
    ? (!selectedIds.length
      ? 'Espejo: seleccione entidades y luego indique dos puntos del eje (snap activo).'
      : (mirrorAxisRef.current?.a
        ? 'Indique el segundo punto del eje de reflexión.'
        : 'Indique el primer punto del eje de reflexión (snap activo).'))
    : ''
  const arrayHint = tool === 'matriz'
    ? (arrayMode === 'polar'
      ? 'Matriz polar: defina copias y ángulo, luego clic en el centro (snap activo).'
      : 'Matriz rectangular: defina filas, columnas y espaciado en metros, luego Aplicar.')
    : ''
  const cotaKindHint = tool === 'cota' && cotaMode !== 'linear'
    ? (cotaMode === 'angle'
      ? 'Ángulo: dos líneas que se cruzan, o tres puntos (vértice y dos rayos).'
      : cotaMode === 'radio'
        ? 'Radio: clic en un círculo o elipse.'
        : cotaMode === 'diametro'
          ? 'Diámetro: clic en un círculo o elipse.'
          : cotaMode === 'area'
            ? 'Área: clic dentro de una región cerrada (rectas y curvas). El valor queda en m².'
            : '')
    : ''
  // Inserción de biblioteca: el hint aplica en cualquier tipo (nodo/línea/polígono)
  // y también en Dibujar reporte (huella), donde vive en la barra CMD.
  const pickFromMapHint = pickNodoFromMap
    ? 'Toque un punto del plano para agregar un nodo con sus coordenadas Gauss.'
    : ''
  const canvasHint = toolHint || pickFromMapHint || rotateHint || polyHint || mirrorHint || arrayHint || cotaKindHint || insertHint || ''

  /** Vista actual (mapa + capa dibujo) → data URL PNG cruda, sin encabezado. */
  const captureHuellaVistaRaw = async () => {
    redraw()
    await new Promise((r) => requestAnimationFrame(r))
    await new Promise((r) => setTimeout(r, 80))
    const drawC = canvasRef.current
    const { w, h } = cssSize()
    if (!drawC || !w || !h) return null
    const area = { x: 0, y: 0, w, h }
    const map = mapActiveRef.current ? mapRef.current : null
    const mapCanvas = map && typeof map.getCanvas === 'function' ? map.getCanvas() : null
    // Import local evita ciclo al cargar el modal.
    const { compositeMapaYDibujoToDataUrl } = await import('../../modules/sicoe-obra/sicoeDibujoComoGrafico.js')
    return compositeMapaYDibujoToDataUrl(mapCanvas, drawC, mapOpacity, area)
  }

  const pedirGuardar = () => {
    if (busy) return
    if (huellaMode) {
      // Flujo SicoeObra: guardar geometrías; PNG opcional vía puente (C-OUT-23).
      void (async () => {
        setBusy(true)
        try {
          const origin = mapGeoOriginRef.current
          await onSaveHuella?.({
            objects: cloneScene(objectsRef.current),
            originLngLat: origin,
            coordRows: coordRowsRef.current,
            captureVistaPng: async ({ title } = {}) => {
              const raw = await captureHuellaVistaRaw()
              if (!raw) throw new Error('No se pudo capturar la vista del dibujo')
              const { composeVistaConEncabezado } = await import('../../modules/sicoe-obra/sicoeDibujoComoGrafico.js')
              return composeVistaConEncabezado(raw, {
                title: title || 'Dibujo',
                tipoTitulo: 'Dibujo',
              })
            },
            collectSceneSnapshot: () => ({
              ...collectDraftSnapshot(),
              objects: cloneScene(objectsRef.current),
              origin_lnglat: origin,
              dibujo_tipo: dibujoTipoRef.current || 'nodo',
            }),
          })
          if (resolvedDraftKeyRef.current) {
            await esquemaDraftClear(resolvedDraftKeyRef.current)
          }
        } catch {
          /* el caller muestra el error */
        } finally {
          setBusy(false)
        }
      })()
      return
    }
    if (mapActiveRef.current) {
      printAreaDraftRef.current = null
      printAreaSelectingRef.current = true
      setPrintAreaSelecting(true)
      setToolHint('Seleccione el área de impresión: arrastre un rectángulo sobre el mapa y suelte para capturar el fondo.')
      setPanTick((n) => n + 1)
      return
    }
    if (volumeCalcsHaveUnnamed(volumeCalcsRef.current || [])) {
      setToolHint('Nombre todos los sólidos del cálculo de volúmenes antes de guardar.')
      setCalcPanelOpen(true)
      setSectionCalcOpen(true)
      return
    }
    if (despieceSchedulesIncomplete(despieceSchedulesRef.current || [])) {
      setToolHint('Complete el nombre del cuadro y de cada posición del despiece antes de guardar.')
      setDespiecePanelOpen(true)
      setSectionDespieceOpen(true)
      setContextSidebarCollapsed(false)
      return
    }
    if (!dirty) return
    const snapTitle = String(
      collectDraftSnapshot()?.title
      || esquemaNombreRef.current
      || '',
    ).trim()
    // No usar el título de ventana («Editar esquema · …») como nombre.
    const prefill = /^(Editar|Nuevo)\s+esquema/i.test(snapTitle) ? '' : snapTitle
    const fromProp = String(esquemaNombreRef.current || '').trim()
    setSavePrompt({ title: fromProp || prefill || '' })
  }

  const buildVolumeCalcAdjuntos = async () => {
    const calcs = volumeCalcsRef.current || []
    if (!calcs.length) return { adjuntos: [], snapshots: [] }
    const solidsMap = new Map((solids3dRef.current || []).map((s) => [s.id, s]))
    const snapshots = calcs.map((c) => freezeCalcSnapshot(c, solids3dRef.current || []))
    const adjuntos = []
    for (const snap of snapshots) {
      // Embebe cuadro aunque `ok` falte si hay memoriaRows (C-OUT-02/22).
      if (!esquemaSnapshotTieneMemoria(snap)) continue
      const rows = await buildCalcAdjuntos(snap, solidsMap)
      adjuntos.push(...rows)
    }
    return { adjuntos, snapshots }
  }

  const buildDespieceScheduleAdjuntos = async () => {
    const list = despieceSchedulesRef.current || []
    if (!list.length) return []
    return buildDespieceAdjuntos(list, { contratoId })
  }

  const applyDraftSnapshot = useCallback((snap) => {
    if (!snap) return
    objectsRef.current = cloneScene(snap.objects || [])
    setCoordRows(Array.isArray(snap.coordRows) ? snap.coordRows : [])
    if (!huellaMode && snap.dibujoTipo) {
      const t = String(snap.dibujoTipo || '').toLowerCase()
      if (t === 'nodo' || t === 'linea' || t === 'poligono') setLocalDibujoTipo(t)
    }
    if (Array.isArray(snap.coordRows) && snap.coordRows.length) {
      setCoordPanelOpen(true)
      setSectionCoordsOpen(true)
    }
    const solids = Array.isArray(snap.solids3d) ? snap.solids3d : []
    repairClosedDrawableObjects(objectsRef.current)
    repairSolids3dFootprints(solids)
    solids3dRef.current = solids
    setSolids3d(solids)
    setSelectedSolidIds([])
    selectOne(null)
    setVolumeCalcs(Array.isArray(snap.volumeCalcs) ? snap.volumeCalcs : [])
    setActiveCalcId(snap.activeCalcId || (snap.volumeCalcs?.[0]?.id ?? null))
    const dSched = Array.isArray(snap.despieceSchedules) ? snap.despieceSchedules : []
    setDespieceSchedules(dSched)
    despieceSchedulesRef.current = dSched
    setActiveDespieceId(snap.activeDespieceId || (dSched[0]?.id ?? null))
    if (dSched.length) {
      setDespiecePanelOpen(true)
      setSectionDespieceOpen(true)
    }
    // Restaurar modo/vista y refs de cámara de inmediato (herramientas operativas).
    const nextMode3d = !!snap.mode3d
    const nextView = snap.view3d || 'top'
    mode3dRef.current = nextMode3d
    view3dRef.current = nextView
    orbitAnglesRef.current = orbitAnglesForView(nextView)
    orbitFreeRef.current = false
    setOrbitFree(false)
    setMode3d(nextMode3d)
    setView3d(nextView)
    setOp3d(null)
    cutDraftRef.current = null
    setExtrudePrompt(null)
    setTool('seleccion')
    toolRef.current = 'seleccion'
    setSelectMode('mover')
    if (nextMode3d) setCalcPanelOpen(!!(snap.volumeCalcs || []).length)
    else setCalcPanelOpen(false)
    panRef.current = snap.pan && Number.isFinite(snap.pan.x)
      ? { x: snap.pan.x, y: snap.pan.y }
      : { x: 0, y: 0 }
    const z = Number(snap.zoom)
    zoomRef.current = Number.isFinite(z) && z > 0 ? z : 1
    setZoomPct(Math.round(zoomRef.current * 100))
    if (Number.isFinite(Number(snap.mapOpacity))) setMapOpacity(Number(snap.mapOpacity))
    if (snap.mapBasemap) setMapBasemap(snap.mapBasemap)
    if (snap.mapGeoOrigin) mapGeoOriginRef.current = snap.mapGeoOrigin
    if (snap.originLngLat && huellaMode) {
      // ancla geo si venía en el borrador
      try {
        const o = snap.originLngLat
        if (o && Number.isFinite(Number(o.lng)) && Number.isFinite(Number(o.lat))) {
          mapGeoOriginRef.current = o
        }
      } catch { /* ignore */ }
    }
    historyRef.current = []
    redoRef.current = []
    setCanUndo(false)
    setCanRedo(false)
    setDirty(true)
    // Re-sincronizar sólidos con contornos por si el snapshot quedó desfasado.
    const synced = syncSolidsWithEntities(solids3dRef.current || [], objectsRef.current || [])
    if (synced.changed) {
      solids3dRef.current = synced.solids
      setSolids3d(synced.solids)
    }
    setOrbitTick((n) => n + 1)
    setPanTick((n) => n + 1)
    requestAnimationFrame(() => {
      try { setupCanvas() } catch { /* ignore */ }
      redrawRef.current()
    })
    // Restaurar mapa de fondo si el borrador lo tenía activo (y no estamos en 3D)
    if (snap.mapActive && !nextMode3d) {
      try { activateMap() } catch { /* ignore */ }
    }
    setToolHint(nextMode3d
      ? 'Borrador restaurado · modo 3D. Herramientas listas (vista, mover, extruir, booleanos).'
      : 'Borrador restaurado. Los cálculos siguen siendo dinámicos.')
  }, [huellaMode, activateMap, setupCanvas])

  const collectDraftSnapshot = useCallback(() => buildEsquemaDraftSnapshot({
    objects: cloneScene(objectsRef.current),
    coordRows: coordRowsRef.current || [],
    dibujoTipo: dibujoTipoRef.current || 'nodo',
    mode3d: mode3dRef.current,
    view3d: view3dRef.current,
    solids3d: solids3dRef.current || [],
    volumeCalcs: volumeCalcsRef.current || [],
    activeCalcId,
    despieceSchedules: despieceSchedulesRef.current || [],
    activeDespieceId,
    pan: panRef.current,
    zoom: zoomRef.current,
    mapActive: mapActiveRef.current,
    mapOpacity,
    mapBasemap,
    mapGeoOrigin: mapGeoOriginRef.current,
    originLngLat: mapGeoOriginRef.current,
    // Nombre del esquema (no el título de ventana «Editar esquema · …»).
    title: String(esquemaNombreRef.current || '').trim() || '',
  }), [activeCalcId, activeDespieceId, mapOpacity, mapBasemap])

  const saveEsquemaDraft = useCallback(async ({ silent = false } = {}) => {
    const key = resolvedDraftKeyRef.current
    if (!key) {
      if (!silent) {
        setDraftNotice({
          kind: 'info',
          title: 'Borrador',
          message: 'Este esquema no tiene un lugar de borrador asociado en el módulo.',
          confirmLabel: 'Entendido',
        })
      }
      return { ok: false }
    }
    if (!silent) setBusy(true)
    /** Estado terminal del indicador: evita race con setState async en finally. */
    let endStatus = null
    if (silent) {
      setDraftSaveStatus('saving')
      if (draftSaveStatusTimerRef.current) clearTimeout(draftSaveStatusTimerRef.current)
    }
    try {
      const snapshot = collectDraftSnapshot()
      const r = await esquemaDraftSave({
        key,
        module: draftModule || iaDoc?.ambito || 'esquema',
        entityId: draftEntityId ?? iaDoc?.docKey ?? 'draft',
        contratoId: contratoIdProp,
        userId: getEsquemaDraftUserId(),
        snapshot,
      })
      if (!r.ok) {
        endStatus = typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'unsaved'
        if (!silent) {
          setDraftNotice({
            kind: 'info',
            title: 'No se pudo guardar',
            message: r.error || 'Intente de nuevo.',
            confirmLabel: 'Entendido',
          })
        }
        return r
      }
      // Autosave silencioso: no limpia dirty ni muestra avisos.
      // Borrador manual: dirty=false (trabajo ya resguardado en este lugar).
      if (!silent) {
        setDirty(false)
        setDraftNotice({
          kind: 'saved',
          title: 'Borrador guardado',
          message: 'Puede cerrar y continuar más adelante desde el mismo lugar del módulo.',
          confirmLabel: 'Entendido',
        })
        setToolHint('Borrador guardado.')
        endStatus = 'saved'
      } else {
        // Nube: escena borrador; «Guardado» solo si la nube OK (o vacío/sin sesión).
        let cloudOk = false
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false
        try {
          let tok = ''
          try {
            tok = localStorage.getItem('cc_token') || sessionStorage.getItem('cc_token') || ''
          } catch { /* ignore */ }
          if (tok && contratoIdProp != null && !offline) {
            const json = JSON.stringify(snapshot)
            const blob = new Blob([json], { type: 'application/json' })
            const file = new File([blob], 'esquema-borrador-scene.json', { type: 'application/json' })
            await uploadEsquemaAsset({
              token: tok,
              contratoId: contratoIdProp,
              modulo: draftModule || iaDoc?.ambito || 'esquema',
              registroId: draftEntityId ?? iaDoc?.docKey ?? 'draft',
              registroNombre: title || 'esquema',
              kind: 'scene',
              title: `${title || 'esquema'}-borrador`,
              file,
              mime: 'application/json',
              nombre: 'esquema-borrador-scene.json',
            })
            cloudOk = true
          } else if (!tok || contratoIdProp == null) {
            // Sin sesión/contrato: local basta.
            cloudOk = true
          }
        } catch { /* nube falló */ }
        if (offline) {
          endStatus = 'offline'
        } else if (cloudOk) {
          endStatus = 'saved'
          if (draftSaveStatusTimerRef.current) clearTimeout(draftSaveStatusTimerRef.current)
          draftSaveStatusTimerRef.current = setTimeout(() => {
            setDraftSaveStatus((s) => (s === 'saved' ? 'idle' : s))
          }, 2500)
        } else {
          endStatus = 'unsaved'
          // Reintento suave sin dejar «Guardando…» colgado.
          if (draftSaveStatusTimerRef.current) clearTimeout(draftSaveStatusTimerRef.current)
          draftSaveStatusTimerRef.current = setTimeout(() => {
            if (dirty && resolvedDraftKeyRef.current) {
              void saveEsquemaDraft({ silent: true })
            }
          }, 4000)
        }
      }
      return r
    } finally {
      if (!silent) setBusy(false)
      // Nunca dejar el indicador en «Guardando…» indefinidamente (C-OUT-14).
      if (endStatus) setDraftSaveStatus(endStatus)
      else if (silent) setDraftSaveStatus('unsaved')
    }
  }, [collectDraftSnapshot, draftModule, draftEntityId, iaDoc, contratoIdProp, title, dirty])

  /** Cierre solo por botón: confirma si hay cambios; nunca por clic fuera ni inactividad. */
  const pedirCerrar = useCallback(() => {
    if (busy) return
    if (dirty) {
      setCloseConfirm(true)
      return
    }
    // markEsquemaEditorClosed corre en el unmount (cleanup); así un kill de página
    // conserva la pendiente de reapertura en sessionStorage.
    onClose?.()
  }, [busy, dirty, onClose])

  // Registrar editor abierto: keep-alive de sesión + reapertura tras kill de página (iPad).
  useEffect(() => {
    markEsquemaEditorOpened({
      module: draftModule || iaDoc?.ambito || 'esquema',
      entityId: draftEntityId ?? iaDoc?.docKey ?? 'draft',
      contratoId: contratoIdProp,
      title,
    })
    return () => {
      markEsquemaEditorClosed()
      if (draftSaveStatusTimerRef.current) clearTimeout(draftSaveStatusTimerRef.current)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- montaje único

  // Al abrir con escena guardada (C-OUT-09/10): migrar legacy → formato actual
  // y restaurar dibujo editable (transversal a todos los invocadores).
  useEffect(() => {
    if (draftHydratedRef.current) return undefined
    const snap = migrateEsquemaSceneToCurrent(initialSceneSnapshot, {
      nombre: String(esquemaNombreRef.current || '').trim(),
    })
    if (!snap) return undefined
    draftHydratedRef.current = true
    applyDraftSnapshot(snap)
    setDirty(false)
    lastSavedFingerprintRef.current = fingerprintEsquemaScene(snap)
    const resolvedTitle = String(
      snap.title || esquemaNombreRef.current || '',
    ).trim()
    lastSavedTitleRef.current = resolvedTitle
    if (resolvedTitle && !String(esquemaNombreRef.current || '').trim()) {
      esquemaNombreRef.current = resolvedTitle
    }
    setToolHint('Esquema editable restaurado. Puede modificar y guardar de nuevo.')
    return undefined
  }, [initialSceneSnapshot, applyDraftSnapshot])

  // Al abrir: restaurar borrador automáticamente (cero pérdida; sin popup interruptivo).
  useEffect(() => {
    if (draftHydratedRef.current) return undefined
    if (migrateEsquemaSceneToCurrent(initialSceneSnapshot, {
      nombre: String(esquemaNombreRef.current || '').trim(),
    })) return undefined
    const key = resolvedDraftKey
    if (!key) return undefined
    let cancelled = false
    ;(async () => {
      const row = await esquemaDraftLoad(key, { userId: getEsquemaDraftUserId() })
      if (cancelled || !row?.snapshot) return
      draftHydratedRef.current = true
      applyDraftSnapshot(row.snapshot)
      setToolHint('Borrador restaurado. El esquema quedó como lo dejó.')
    })()
    return () => { cancelled = true }
  }, [resolvedDraftKey, initialSceneSnapshot, applyDraftSnapshot])

  // Autosave tras cambios (debounce + intervalo mientras dirty), local + nube; sin avisos.
  useEffect(() => {
    if (!dirty || !resolvedDraftKey) return undefined
    const run = () => {
      if (autosavingRef.current) return
      autosavingRef.current = true
      void saveEsquemaDraft({ silent: true }).finally(() => {
        autosavingRef.current = false
      })
    }
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current)
    autosaveTimerRef.current = setTimeout(run, 800)
    const intervalId = setInterval(run, 2500)
    return () => {
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current)
      clearInterval(intervalId)
    }
  }, [dirty, resolvedDraftKey, saveEsquemaDraft, panTick, solids3d, coordRows, volumeCalcs, despieceSchedules, mode3d])

  // Evitar pérdida al cerrar pestaña/navegador / bloquear pantalla / cambiar de app.
  useEffect(() => {
    const flush = () => {
      if (!dirty && !resolvedDraftKeyRef.current) return
      void saveEsquemaDraft({ silent: true })
    }
    const onBeforeUnload = (e) => {
      if (!dirty) return
      e.preventDefault()
      e.returnValue = ''
      flush()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    const onPageHide = () => flush()
    const onFreeze = () => flush()
    const onOnline = () => {
      if (dirty || resolvedDraftKeyRef.current) void saveEsquemaDraft({ silent: true })
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('pagehide', onPageHide)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('freeze', onFreeze)
    window.addEventListener('online', onOnline)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('pagehide', onPageHide)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('freeze', onFreeze)
      window.removeEventListener('online', onOnline)
    }
  }, [dirty, saveEsquemaDraft])

  const confirmarGuardar = async () => {
    const titleTxt = String(savePrompt?.title || '').trim() || 'Esquema'
    setSavePrompt(null)
    const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()
    const sceneSnap = normalizeEsquemaScene({
      ...collectDraftSnapshot(),
      title: titleTxt,
    })
    const nextFp = fingerprintEsquemaScene(sceneSnap)

    // Sin cambios de contenido NI de nombre → no regenerar; control inmediato (C-OUT-20).
    const titleChanged = titleTxt !== String(lastSavedTitleRef.current || '').trim()
    if (
      shouldSkipEsquemaRegen(nextFp, lastSavedFingerprintRef.current)
      && !titleChanged
    ) {
      setDirty(false)
      setDraftSaveStatus('saved')
      setBusy(false)
      if (closeAfterSaveRef.current) {
        closeAfterSaveRef.current = false
        onClose?.()
      }
      return
    }

    setBusy(true)
    setDraftSaveStatus('saving')
    assetsGeneratingRef.current = true
    let serverJobId = null
    try {
      moveGuideRef.current = null
      // Persistencia inmediata del dibujo editable (borrador + job en servidor).
      let tok = ''
      try {
        tok = localStorage.getItem('cc_token') || sessionStorage.getItem('cc_token') || ''
      } catch { /* ignore */ }
      const fastPersist = Promise.all([
        saveEsquemaDraft({ silent: true }).catch(() => null),
        (async () => {
          if (!tok || contratoIdProp == null || !sceneSnap) return null
          const enq = await enqueueEsquemaRenderJob({
            token: tok,
            contratoId: contratoIdProp,
            modulo: draftModule || iaDoc?.ambito || 'esquema',
            reporteId: null,
            registroId: draftEntityId ?? iaDoc?.docKey ?? 'draft',
            title: titleTxt,
            scene: sceneSnap,
            fingerprint: nextFp,
          })
          if (enq?.ok && enq.job_id) serverJobId = enq.job_id
          return enq
        })(),
      ])
      const budget = Math.max(400, ESQUEMA_SAVE_CONTROL_BUDGET_MS - 200)
      await Promise.race([
        fastPersist,
        new Promise((r) => setTimeout(r, budget)),
      ])
      // No bloquear más: el dibujo ya está en borrador/servidor.
      setDirty(false)
      setBusy(false)
      const elapsed = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - t0
      if (typeof console !== 'undefined' && console.info) {
        console.info('[esquema] Guardar control ms', Math.round(elapsed), 'fp', nextFp)
      }
      if (closeAfterSaveRef.current) {
        closeAfterSaveRef.current = false
        onClose?.()
      }

      const solidsSnap = (solids3dRef.current || []).map((s) => s)
      const objectsSnap = objectsRef.current
      const volumeCalcsSnap = (volumeCalcsRef.current || []).map((c) => ({ ...(c || {}) }))
      const despieceSnap = despieceSchedulesRef.current || []
      const coordSnap = Array.isArray(coordRowsRef.current)
        ? coordRowsRef.current.map((r) => ({ ...(r || {}) }))
        : []
      const dibujoTipoSnap = dibujoTipoRef.current || 'nodo'
      const deferPopup = deferExportPopup
      const notifyExports = onExportsReady
      const saveFn = onSave
      const jobToken = tok
      const jobContrato = contratoIdProp
      const jobModulo = draftModule || iaDoc?.ambito || 'esquema'
      const jobRegistro = draftEntityId ?? iaDoc?.docKey ?? 'draft'
      const safeName = titleTxt.replace(/[^\w\-áéíóúÁÉÍÓÚñÑ]+/g, '_').slice(0, 48) || 'esquema'
      const draftKey = resolvedDraftKeyRef.current

      startEsquemaBgJob(`save-${nextFp}-${Date.now()}`, async () => {
        const runOnce = async () => {
          await preloadHatchRegions(objectsSnap)
          const nodes = (objectsSnap || []).filter((o) => o.type === 'nodo')
          const solids = solidsSnap || []
          const exportView = resolveEsquemaExportView3d(solids)
          const exportOrbit = solids.length
            ? solidsViewCamera(exportView, solids, { orbitFree: false })
            : null
          const calcs = volumeCalcsSnap || []
          const solidsMap = new Map(solids.map((s) => [s.id, s]))
          const snapshots = calcs.map((c) => freezeCalcSnapshot(c, solids))
          const calcAdj = []
          for (const snap of snapshots) {
            if (!esquemaSnapshotTieneMemoria(snap)) continue
            const rows = await buildCalcAdjuntos(snap, solidsMap)
            calcAdj.push(...rows)
          }
          const despieceAdj = despieceSnap.length
            ? await buildDespieceAdjuntos(despieceSnap, { contratoId: jobContrato })
            : []
          const composed = await composeEsquemaExport({
            title: titleTxt,
            objects: objectsSnap,
            nodes,
            drawObject,
            solids3d: solids.length ? solids : null,
            view3d: exportView,
            orbit: exportOrbit,
            drawSolid: solids.length ? drawSolid3d : null,
            calcSnapshots: snapshots,
            despieceSchedules: despieceSnap,
          })
          if (!isEsquemaPngDataUrl(composed)) {
            throw new Error('El esquema debe guardarse como PNG.')
          }
          const adjuntos = filterEsquemaRegistroAdjuntos([
            ...(calcAdj || []),
            ...(despieceAdj || []),
          ])
          const saveResult = await saveFn?.(composed, {
            title: titleTxt,
            adjuntos,
            calcSnapshots: snapshots,
            mime: 'image/png',
            formato: 'png',
            scene: sceneSnap,
            exports: { pdf: null, dxf: null },
            exportsPending: true,
            assetsPending: false,
            coordRows: coordSnap,
            dibujoTipo: dibujoTipoSnap,
          })
          const keepDraft = !!(saveResult && saveResult.keepDraft)
          if (!keepDraft) {
            if (draftKey) {
              await esquemaDraftClear(draftKey)
            }
          } else {
            throw new Error('Host conservó borrador (falló persistencia de salidas)')
          }

          // PDF / DXF / carpeta
          const buildExports = async () => {
            let exportPdf = null
            let exportDxf = null
            try {
              const pdfAdj = await composeEsquemaPdf({
                title: titleTxt,
                esquemaPng: composed,
                adjuntos: [...(calcAdj || []), ...(despieceAdj || [])],
              })
              if (pdfAdj?.dataUri) {
                exportPdf = {
                  dataUri: pdfAdj.dataUri,
                  mime: 'application/pdf',
                  kind: 'esquema-pdf',
                  origen: 'esquema',
                  nombre: pdfAdj.nombre || `${safeName}.pdf`,
                }
              }
            } catch (err) {
              console.error('composeEsquemaPdf bg', err)
            }
            try {
              const dxfRes = composeEsquemaDxf(sceneSnap)
              const dxfUri = esquemaDxfToDataUri(dxfRes.dxf)
              if (dxfUri) {
                exportDxf = {
                  dataUri: dxfUri,
                  mime: 'application/dxf',
                  kind: 'esquema-dxf',
                  origen: 'esquema',
                  nombre: `${safeName}.dxf`,
                  georeferenced: !!dxfRes.georeferenced,
                  layers: dxfRes.layers,
                }
              }
            } catch (err) {
              console.error('composeEsquemaDxf bg', err)
            }
            return { exportPdf, exportDxf }
          }
          let { exportPdf, exportDxf } = await buildExports()
          if (!exportPdf && !exportDxf) {
            try {
              await new Promise((r) => setTimeout(r, 400))
              ;({ exportPdf, exportDxf } = await buildExports())
            } catch { /* ignore */ }
          }
          try {
            notifyExports?.({ title: titleTxt, pdf: exportPdf, dxf: exportDxf })
          } catch (err) {
            console.error('onExportsReady', err)
          }
          const uploadOnce = async () => {
            if (!jobToken || jobContrato == null || (!exportPdf && !exportDxf)) return
            const { uploadEsquemaAssetBundle } = await import('./esquemaAssetsApi.js')
            await uploadEsquemaAssetBundle({
              token: jobToken,
              folder: {
                contratoId: jobContrato,
                modulo: jobModulo,
                reporteId: null,
                reporteNombre: null,
                registroId: jobRegistro,
                registroNombre: titleTxt,
              },
              title: titleTxt,
              pngDataUri: null,
              scene: null,
              adjuntos: [
                ...(exportPdf ? [exportPdf] : []),
                ...(exportDxf ? [exportDxf] : []),
              ],
            })
          }
          try {
            await uploadOnce()
          } catch (err) {
            console.error('upload exports bg', err)
            await new Promise((r) => setTimeout(r, 600))
            await uploadOnce()
          }
          if (!deferPopup) {
            try {
              await presentEsquemaExportPopup({
                t,
                title: titleTxt,
                pdf: exportPdf,
                dxf: exportDxf,
              })
            } catch (err) {
              console.error('presentEsquemaExportPopup', err)
            }
          }
          if (serverJobId && jobToken && jobContrato != null) {
            await completeEsquemaRenderJob({
              token: jobToken,
              jobId: serverJobId,
              contratoId: jobContrato,
              ok: true,
            })
          }
          lastSavedFingerprintRef.current = nextFp
          lastSavedTitleRef.current = titleTxt
        }

        try {
          await runOnce()
        } catch (err) {
          console.error('esquema bg save', err)
          try {
            await new Promise((r) => setTimeout(r, 600))
            await runOnce()
          } catch (err2) {
            console.error('esquema bg save retry', err2)
            if (serverJobId && jobToken && jobContrato != null) {
              await completeEsquemaRenderJob({
                token: jobToken,
                jobId: serverJobId,
                contratoId: jobContrato,
                ok: false,
                error: err2?.message || String(err2),
              })
            }
            setDraftNotice({
              kind: 'info',
              title: 'No se pudo generar el archivo',
              message: 'El dibujo quedó guardado. Si la imagen o PDF/DXF no se actualizan, vuelva a Guardar.',
              confirmLabel: 'Entendido',
            })
            setDraftSaveStatus('unsaved')
            assetsGeneratingRef.current = false
            throw err2
          }
        }
        assetsGeneratingRef.current = false
        setDraftSaveStatus('saved')
      })
    } catch (err) {
      console.error('confirmarGuardar fast', err)
      setDraftSaveStatus('unsaved')
      assetsGeneratingRef.current = false
      setDraftNotice({
        kind: 'info',
        title: 'No se pudo guardar',
        message: err?.message || 'Intente de nuevo.',
        confirmLabel: 'Entendido',
      })
    } finally {
      setBusy(false)
    }
  }


  const beginTomarDelDibujo = useCallback((ctx = {}) => {
    if (isPhoneLayoutRef.current) {
      setToolHint(ACERO_SOLIDO_MSG.phoneOnly)
      setTomarDibujoPayload({ error: ACERO_SOLIDO_MSG.phoneOnly, ts: Date.now() })
      return
    }
    if (!mode3dRef.current) {
      setToolHint('Active el modo 3D para tomar el acero del dibujo')
      setTomarDibujoPayload({ error: 'Active el modo 3D para tomar el acero del dibujo', ts: Date.now() })
      return
    }
    const viewId = view3dRef.current || 'front'
    const ids = selectedIds?.length ? selectedIds : (selectedId ? [selectedId] : [])
    const objs = (ids || []).map((id) => objectsRef.current.find((o) => o.id === id)).filter(Boolean)
    const polys = objs.filter((o) => (o.type === 'polilinea' || o.type === 'stroke') && Array.isArray(o.points) && o.points.length >= 2)
    const points = objs.filter((o) => o.type === 'punto' || o.type === 'point' || o.type === 'nodo')
    // También puntos sueltos: entidades con un solo point
    const pointLike = objs.filter((o) => {
      if (Array.isArray(o.points) && o.points.length === 1) return true
      if (Number.isFinite(o.x) && Number.isFinite(o.y) && !o.points) return true
      return false
    })
    const pts = [
      ...points.map((o) => (o.points?.[0] ? { x: o.points[0].x, y: o.points[0].y } : { x: o.x, y: o.y })),
      ...pointLike.filter((o) => !points.includes(o)).map((o) => (
        o.points?.[0] ? { x: o.points[0].x, y: o.points[0].y } : { x: o.x, y: o.y }
      )),
    ].filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))

    if (pts.length >= 1 && polys.length === 0) {
      setAceroSession({
        phase: 'pick-solid',
        sourceKind: 'points',
        points: pts,
        viewId,
        spacingM: ctx.spacingM || '',
        name: ctx.name || '',
        diameter: ctx.diameter || '1/2',
      })
      setToolHint(ACERO_SOLIDO_MSG.pickSolid)
      return
    }
    if (polys.length >= 1) {
      const poly = polys[0]
      setAceroSession({
        phase: 'pick-solid',
        sourceKind: 'polyline',
        polyline: { points: poly.points.map((p) => ({ x: p.x, y: p.y })), id: poly.id },
        viewId,
        spacingM: ctx.spacingM || '',
        name: ctx.name || '',
        diameter: ctx.diameter || '1/2',
      })
      setToolHint(ACERO_SOLIDO_MSG.pickSolid)
      return
    }
    setToolHint(ACERO_SOLIDO_MSG.pickBar)
    setTomarDibujoPayload({ error: ACERO_SOLIDO_MSG.pickBar, ts: Date.now() })
  }, [selectedId, selectedIds])

  const applyAceroCover = useCallback((coverRaw) => {
    const session = aceroSessionRef.current
    if (!session || session.phase !== 'cover') return
    const cover = parseNum(coverRaw)
    if (!(cover >= 0)) {
      setToolHint(ACERO_SOLIDO_MSG.coverPrompt)
      return
    }
    const solid = (solids3dRef.current || []).find((s) => s.id === session.solidId)
    if (!solid) {
      setTomarDibujoPayload({ error: ACERO_SOLIDO_MSG.needSolid, ts: Date.now() })
      setAceroSession(null)
      return
    }
    const viewId = session.viewId || view3dRef.current || 'front'

    if (session.sourceKind === 'points') {
      const built = buildLongitudinalBarsFromPoints({
        points: session.points,
        solid,
        viewId,
        coverM: cover,
        cotaRefM: 0,
      })
      setTomarDibujoPayload({
        ts: Date.now(),
        shapeId: VARILLA_SEGMENTOS_ID,
        segments: built.segments,
        pieces: built.pieces,
        piecesCalculated: true,
        ubicacion: 'Longitudinal',
        parrilla: 'Sencilla',
        headingFromHorizontal: true,
        aceroSolido: buildAceroSolidoLink({
          solidId: solid.id,
          viewId,
          coverM: cover,
          sourceKind: 'points',
          piecesCalculated: true,
          bars: built.bars,
        }),
      })
      setAceroSession(null)
      setToolHint('')
      setDirty(true)
      redraw()
      return
    }

    const spacing = parseNum(session.spacingM)
    if (!(spacing > 0)) {
      setTomarDibujoPayload({ error: ACERO_SOLIDO_MSG.needSpacing, ts: Date.now() })
      setAceroSession(null)
      return
    }
    if (polylineOutsideSolid(session.polyline, solid, viewId, { cotaRefM: 0 })) {
      setTomarDibujoPayload({ error: ACERO_SOLIDO_MSG.outside, ts: Date.now() })
      setAceroSession(null)
      setToolHint(ACERO_SOLIDO_MSG.outside)
      return
    }
    const segs = polylineToSegmentedSegments(session.polyline)
    const built = buildDistributedBars3d({
      polyline: session.polyline,
      solid,
      viewId,
      coverM: cover,
      spacingM: spacing,
      cotaRefM: 0,
    })
    setTomarDibujoPayload({
      ts: Date.now(),
      shapeId: VARILLA_SEGMENTOS_ID,
      segments: segs,
      pieces: built.pieces,
      piecesCalculated: true,
      spacingM: session.spacingM,
      ubicacion: 'Transversal',
      parrilla: 'Sencilla',
      headingFromHorizontal: true,
      aceroSolido: buildAceroSolidoLink({
        solidId: solid.id,
        viewId,
        coverM: cover,
        sourceKind: 'polyline',
        sourceEntityIds: session.polyline?.id ? [session.polyline.id] : [],
        piecesCalculated: true,
        bars: built.bars,
        templatePoints: session.polyline?.points,
      }),
    })
    setAceroSession(null)
    setToolHint('')
    setDirty(true)
    redraw()
  }, [redraw])

  const recalcAceroAfterSolidChange = useCallback(() => {
    const solids = solids3dRef.current || []
    const next = (despieceSchedulesRef.current || []).map((sch) => {
      const positions = (sch.positions || []).map((pos) => {
        if (!pos?.aceroSolido?.solidId) return pos
        const solid = solids.find((s) => s.id === pos.aceroSolido.solidId)
        if (!solid) return pos
        return recalcAceroSolidoPosition(pos, solid, { cotaRefM: 0 })
      })
      return { ...sch, positions }
    })
    setDespieceSchedules(next)
    despieceSchedulesRef.current = next
    redraw()
  }, [redraw])

  const finishParrillaSession = useCallback((session) => {
    if (!session?.scheduleId) {
      setParrillaSession(null)
      return
    }
    const schedule = (despieceSchedulesRef.current || []).find((s) => s.id === session.scheduleId)
    if (!schedule) {
      setParrillaSession(null)
      setToolHint(PARRILLA_MSG.noPositions)
      return
    }
    const drawData = buildParrillaViewsFromBars(schedule, session.bars || [], session.skipped || [])
    pushHistory()
    objectsRef.current = objectsRef.current.filter(
      (o) => !(o.type === 'despieceParrilla' && o.scheduleId === schedule.id),
    )
    const obj = {
      id: uid(),
      type: 'despieceParrilla',
      scheduleId: schedule.id,
      coverM: 0,
      boundsM: drawData.boundsM,
      drawData: serializeParrillaDraw(drawData),
      color: '#0f766e',
    }
    objectsRef.current = [...objectsRef.current, obj]
    const nextSchedules = (despieceSchedulesRef.current || []).map((s) => (
      s.id === schedule.id
        ? { ...s, parrillaDraw: serializeParrillaDraw(drawData), updatedAt: new Date().toISOString() }
        : s
    ))
    setDespieceSchedules(nextSchedules)
    despieceSchedulesRef.current = nextSchedules
    selectOne(obj.id)
    setDirty(true)
    setParrillaSession(null)
    setToolHint(PARRILLA_MSG.done)
    redraw()
    setPanTick((n) => n + 1)
  }, [pushHistory, selectOne, redraw])

  const advanceParrillaAfterBar = useCallback((session, bars, skipped, lastByUbic) => {
    const nextIdx = (session.queueIndex || 0) + 1
    if (nextIdx >= (session.queue || []).length) {
      finishParrillaSession({ ...session, bars, skipped, lastByUbic, queueIndex: nextIdx })
      return
    }
    // Siempre preguntar; si no hay varillas de esa ubicación, Sí cae a toque de inicio.
    setParrillaSession({
      ...session,
      bars,
      skipped,
      lastByUbic,
      queueIndex: nextIdx,
      phase: 'ask-continue',
      error: '',
    })
    setToolHint(PARRILLA_MSG.askContinue)
  }, [finishParrillaSession])

  const commitParrillaPositionAt = useCallback((startM) => {
    const session = parrillaSessionRef.current
    if (!session || session.phase !== 'touch-start') return
    const item = session.queue?.[session.queueIndex]
    if (!item?.pos) return
    const bar = buildBarsFromStart(item.pos, startM, { colorIndex: item.colorIndex })
    const bars = [...(session.bars || [])]
    const skipped = [...(session.skipped || [])]
    let lastByUbic = session.lastByUbic || {}
    if (!bar.drawable) {
      skipped.push({
        positionId: item.positionId,
        name: item.pos.name || '',
        reason: bar.reason || 'Sin espaciamiento',
      })
    } else {
      bars.push(bar)
      lastByUbic = recordLastByUbic(lastByUbic, bar)
    }
    advanceParrillaAfterBar(session, bars, skipped, lastByUbic)
  }, [advanceParrillaAfterBar])
  commitParrillaPositionAtRef.current = commitParrillaPositionAt

  const answerParrillaContinue = useCallback((yes) => {
    const session = parrillaSessionRef.current
    if (!session || session.phase !== 'ask-continue') return
    const item = session.queue?.[session.queueIndex]
    if (!item?.pos) return
    if (yes) {
      const start = resolveContinueStart(
        session.lastByUbic,
        item.cls.ubicacion,
        item.cls.spacing,
      )
      if (start) {
        const bar = buildBarsFromStart(item.pos, start, { colorIndex: item.colorIndex })
        const bars = [...(session.bars || [])]
        const skipped = [...(session.skipped || [])]
        let lastByUbic = session.lastByUbic || {}
        if (!bar.drawable) {
          skipped.push({
            positionId: item.positionId,
            name: item.pos.name || '',
            reason: bar.reason || 'Sin espaciamiento',
          })
        } else {
          bars.push(bar)
          lastByUbic = recordLastByUbic(lastByUbic, bar)
        }
        advanceParrillaAfterBar(session, bars, skipped, lastByUbic)
        return
      }
    }
    setParrillaSession({ ...session, phase: 'touch-start', error: '' })
    setToolHint(PARRILLA_MSG.touchStart)
  }, [advanceParrillaAfterBar])

  const beginDibujarParrilla = useCallback((schedule) => {
    if (!esDesarrolladorRef.current) return
    if (isPhoneLayoutRef.current) {
      setToolHint(PARRILLA_MSG.phoneOnly)
      return
    }
    if (!schedule?.id) return
    const { queue, skipped } = prepareParrillaQueue(schedule)
    if (!queue.length && !skipped.length) {
      setToolHint(PARRILLA_MSG.noPositions)
      return
    }
    if (!queue.length) {
      // Solo omitidas: materializar vistas vacías con notas
      finishParrillaSession({
        scheduleId: schedule.id,
        queue: [],
        queueIndex: 0,
        bars: [],
        skipped,
        lastByUbic: {},
        phase: 'done',
      })
      return
    }
    setDespiecePanelOpen(true)
    setSectionDespieceOpen(true)
    setContextSidebarCollapsed(false)
    setParrillaSession({
      scheduleId: schedule.id,
      queue,
      queueIndex: 0,
      bars: [],
      skipped,
      lastByUbic: {},
      phase: 'touch-start',
      error: '',
    })
    setTool('seleccion')
    setToolHint(PARRILLA_MSG.touchStart)
  }, [finishParrillaSession])

  const cancelParrillaSession = useCallback(() => {
    setParrillaSession(null)
    setToolHint('')
  }, [])

  const openPhoneSheet = (snap = 'medium') => {

    if (isPhoneLayoutRef.current) setPhoneSheetSnap(snap)
  }
  const phoneSheetHeightPxSafe = isPhoneLayout
    ? phoneSheetHeightPx(phoneSheetSnap, viewport.height || (typeof window !== 'undefined' ? window.innerHeight : 640))
    : 0

  // Portal a body: evita que ClaraGIS embed (transform/overflow) recorte o
  // apile mal el modal fixed y deje sin Nodo|Línea|Polígono / coordenadas.
  const overlay = (
    <div
      role="dialog"
      aria-modal="true"
      data-esquema-phone={isPhoneLayout ? '1' : '0'}
      data-esquema-no-backdrop-close="1"
      data-testid="esquema-editor-overlay"
      onClick={(e) => {
        // Cero pérdida: tocar fuera del popup NUNCA cierra la herramienta.
        e.stopPropagation()
      }}
      style={{
        // Por encima de CarpetaReporte (15000) o del overlay padre (stack).
        position: 'fixed', inset: 0, zIndex: overlayZ,
        background: t.overlay || ui.overlay,
        display: 'flex',
        alignItems: isPhoneLayout ? 'stretch' : 'center',
        justifyContent: isPhoneLayout ? 'stretch' : 'center',
        padding: isPhoneLayout ? 0 : 16,
        touchAction: isPhoneLayout ? 'none' : undefined,
        overscrollBehavior: 'none',
      }}
    >
      <div
        ref={modalRootRef}
        onClick={(e) => e.stopPropagation()}
        data-testid="esquema-modal-square"
        data-modal-w={modalWidth}
        data-modal-h={modalHeight}
        data-modal-side={modalSide}
        data-modal-resizable={isPhoneLayout ? '0' : '1'}
        data-phone-layout={isPhoneLayout ? '1' : '0'}
        style={{
          // Celular: pantalla completa. iPad/portátil: tamaño preferido del usuario.
          width: isPhoneLayout ? '100%' : modalWidth,
          height: isPhoneLayout ? '100%' : modalHeight,
          maxWidth: isPhoneLayout ? '100%' : '98vw',
          maxHeight: isPhoneLayout ? '100%' : '96vh',
          background: t.bgCard || '#fff',
          border: isPhoneLayout ? 'none' : `1px solid ${t.border}`,
          borderRadius: isPhoneLayout ? 0 : 14,
          boxShadow: isPhoneLayout ? 'none' : t.shadow,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          overscrollBehavior: 'contain',
          touchAction: isPhoneLayout ? 'none' : 'manipulation',
          position: 'relative',
        }}
      >
        {!isPhoneLayout && ESQUEMA_MODAL_RESIZE_EDGES.map((edge) => {
          const thick = 10
          const corner = 18
          const style = {
            position: 'absolute',
            zIndex: 40,
            touchAction: 'none',
            cursor: esquemaModalResizeCursor(edge),
            background: 'transparent',
          }
          if (edge === 'n') Object.assign(style, { top: 0, left: corner, right: corner, height: thick })
          else if (edge === 's') Object.assign(style, { bottom: 0, left: corner, right: corner, height: thick })
          else if (edge === 'e') Object.assign(style, { top: corner, bottom: corner, right: 0, width: thick })
          else if (edge === 'w') Object.assign(style, { top: corner, bottom: corner, left: 0, width: thick })
          else if (edge === 'se') Object.assign(style, { right: 0, bottom: 0, width: corner, height: corner })
          else if (edge === 'sw') Object.assign(style, { left: 0, bottom: 0, width: corner, height: corner })
          else if (edge === 'ne') Object.assign(style, { right: 0, top: 0, width: corner, height: corner })
          else if (edge === 'nw') Object.assign(style, { left: 0, top: 0, width: corner, height: corner })
          return (
            <div
              key={edge}
              role="separator"
              aria-orientation={edge === 'n' || edge === 's' ? 'horizontal' : 'vertical'}
              aria-label={`Redimensionar ventana (${edge})`}
              data-testid={`esquema-modal-resize-${edge}`}
              data-resize-edge={edge}
              onPointerDown={(ev) => beginModalResize(edge, ev)}
              style={style}
            >
              {edge === 'se' ? (
                <span
                  aria-hidden
                  style={{
                    position: 'absolute',
                    right: 3,
                    bottom: 3,
                    width: 12,
                    height: 12,
                    borderRight: `2px solid ${t.border || '#94a3b8'}`,
                    borderBottom: `2px solid ${t.border || '#94a3b8'}`,
                    borderRadius: 2,
                    opacity: 0.85,
                    pointerEvents: 'none',
                  }}
                />
              ) : null}
            </div>
          )
        })}
        <EsquemaToolbarHoverTips rootRef={modalRootRef} />
        {isPhoneLayout ? (
          <EsquemaPhoneToolbar
            t={t}
            title={title}
            canUndo={canUndo}
            canRedo={canRedo}
            onUndo={undo}
            onRedo={redo}
            onClose={pedirCerrar}
            onSave={pedirGuardar}
            saveBusy={busy}
            saveDisabled={busy || (huellaMode ? false : (!dirty && !mapActive))}
            IconUndo={IconUndo}
            IconRedo={IconRedo}
            IconSave={IconGuardar}
            IconClose={IconCerrarPanel}
            categories={[
              {
                id: 'dibujo',
                label: 'Dibujo',
                items: [
                  ...TOOL_GROUPS.find((g) => g.id === 'dibujo').tools,
                  ...TOOL_GROUPS.find((g) => g.id === 'anotacion').tools,
                ].map((tb) => ({
                  id: tb.id,
                  label: tb.label,
                  Icon: tb.Icon,
                  active: tool === tb.id,
                  onClick: () => {
                    if (tb.id !== 'polilinea') finishPolyline()
                    clearDynBuffer()
                    mirrorAxisRef.current = null
                    setMirrorPrompt(null)
                    anglePickRef.current = { lines: [], points: [] }
                    setOp3d(null)
                    const next = (tool === tb.id && tb.id !== 'seleccion') ? 'seleccion' : tb.id
                    setTool(next)
                  },
                })),
              },
              {
                id: 'edicion',
                label: 'Edición',
                items: [
                  ...TOOL_GROUPS.find((g) => g.id === 'edicion').tools.map((tb) => ({
                    id: tb.id,
                    label: tb.label,
                    Icon: tb.Icon,
                    active: tool === tb.id,
                    onClick: () => {
                      clearDynBuffer()
                      setOp3d(null)
                      const next = (tool === tb.id && tb.id !== 'seleccion') ? 'seleccion' : tb.id
                      setTool(next)
                    },
                  })),
                  {
                    id: 'unir-lineas',
                    label: 'Unir líneas',
                    Icon: IconUnirLineas,
                    disabled: !canJoinLines,
                    onClick: applyJoinLines,
                  },
                  {
                    id: 'traer-frente',
                    label: 'Traer al frente',
                    Icon: IconTraerFrente,
                    disabled: !canZOrder,
                    onClick: () => applyZOrder('front'),
                  },
                  {
                    id: 'enviar-fondo',
                    label: 'Enviar al fondo',
                    Icon: IconEnviarFondo,
                    disabled: !canZOrder,
                    onClick: () => applyZOrder('back'),
                  },
                ],
              },
              {
                id: 'vistas3d',
                label: 'Vistas y 3D',
                items: [
                  ...TOOL_GROUPS.find((g) => g.id === 'vista').tools
                    .filter((tb) => tb.id === 'seleccion' || tb.id === 'paneo')
                    .map((tb) => ({
                      id: tb.id,
                      label: tb.label,
                      Icon: tb.Icon,
                      active: tool === tb.id,
                      onClick: () => {
                        setOp3d(null)
                        const next = (tool === tb.id && tb.id !== 'seleccion') ? 'seleccion' : tb.id
                        setTool(next)
                      },
                    })),
                  {
                    id: 'modo-3d',
                    label: mode3d ? 'Salir 3D' : 'Modo 3D',
                    Icon: IconModo3d,
                    active: mode3d,
                    onClick: toggleMode3d,
                    testId: 'esquema-modo-3d',
                  },
                  ...ESQUEMA_3D_VIEWS.map((v) => ({
                    id: `view-${v.id}`,
                    label: v.label,
                    active: mode3d && normalizeViewId(view3d) === v.id,
                    disabled: !mode3d,
                    testId: `esquema-3d-view-${v.id}`,
                    onClick: () => setView3dSafe(v.id),
                  })),
                  {
                    id: 'extruir',
                    label: 'Extruir',
                    Icon: IconExtruir3d,
                    active: !!extrudePrompt,
                    disabled: !mode3d,
                    onClick: beginExtrude3d,
                    testId: 'esquema-3d-extruir',
                  },
                  {
                    id: 'solevar',
                    label: 'Solevar',
                    Icon: IconSolevar3d,
                    active: !!solevarPrompt,
                    disabled: !mode3d,
                    onClick: beginSolevar3d,
                    testId: 'esquema-3d-solevar',
                  },
                  {
                    id: 'unir-solidos',
                    label: 'Unir',
                    Icon: IconUnirSolidos3d,
                    active: op3d === 'unir',
                    disabled: !mode3d,
                    onClick: applyUnite3d,
                  },
                  {
                    id: 'sustraer',
                    label: 'Sustraer',
                    Icon: IconSustraer3d,
                    active: op3d === 'sustraer',
                    disabled: !mode3d,
                    onClick: applySubtract3d,
                  },
                  {
                    id: 'cortar',
                    label: 'Cortar',
                    Icon: IconCortar3d,
                    active: op3d === 'cortar',
                    disabled: !mode3d,
                    onClick: beginCut3d,
                  },
                  {
                    id: 'giro-libre',
                    label: 'Giro libre',
                    Icon: IconGiroLibre3d,
                    active: orbitFree,
                    disabled: !mode3d,
                    onClick: toggleOrbitFree,
                    testId: 'esquema-3d-giro-libre',
                  },
                  {
                    id: 'mapa',
                    label: mapActive ? 'Quitar mapa' : 'Insertar mapa',
                    Icon: IconInsertarMapa,
                    active: mapActive && !mode3d,
                    disabled: mode3d,
                    onClick: () => { if (mapActive) deactivateMap(); else activateMap() },
                  },
                  {
                    id: 'coords',
                    label: 'Coordenadas',
                    Icon: IconCoords,
                    active: coordPanelOpen,
                    onClick: () => { setCoordPanelOpen(true); openPhoneSheet('medium') },
                  },
                  {
                    id: 'biblioteca',
                    label: 'Biblioteca',
                    Icon: IconBiblioteca,
                    active: libOpen,
                    onClick: () => { refreshLibrary(); setLibOpen((v) => !v) },
                  },
                ],
              },
              {
                id: 'zoom',
                label: 'Zoom',
                items: [
                  {
                    id: 'zoom-extendido',
                    label: 'Zoom extendido',
                    Icon: IconZoomExtendido,
                    onClick: () => { fitViewToScene(); setTool('seleccion') },
                  },
                  {
                    id: 'zoom-ventana',
                    label: 'Zoom ventana',
                    Icon: IconZoomVentana,
                    active: tool === 'zoom-ventana',
                    onClick: () => setTool(tool === 'zoom-ventana' ? 'seleccion' : 'zoom-ventana'),
                  },
                  {
                    id: 'zoom-out',
                    label: 'Alejar',
                    Icon: IconZoomOut,
                    onClick: () => {
                      if (mapActiveRef.current) setZoomAroundCenter(null, { factor: 1 / 1.25 })
                      else setZoomAroundCenter(zoomRef.current / 1.25)
                    },
                  },
                  {
                    id: 'zoom-in',
                    label: 'Acercar',
                    Icon: IconZoomIn,
                    onClick: () => {
                      if (mapActiveRef.current) setZoomAroundCenter(null, { factor: 1.25 })
                      else setZoomAroundCenter(zoomRef.current * 1.25)
                    },
                  },
                  {
                    id: 'zoom-100',
                    label: `${zoomPct}%`,
                    onClick: () => {
                      if (mapActiveRef.current) setZoomAroundCenter(null, { reset: true })
                      else setZoomAroundCenter(1)
                    },
                  },
                ],
              },
              {
                id: 'calculo',
                label: 'Cálculo y despiece',
                items: [
                  {
                    id: 'calc-volumenes',
                    label: 'Cálculo de volúmenes',
                    Icon: IconCalcVolumenes,
                    active: calcPanelOpen,
                    disabled: !mode3d,
                    testId: 'esquema-calc-panel-btn',
                    onClick: () => {
                      setContextSidebarCollapsed(false)
                      setSectionCalcOpen(true)
                      setCalcPanelOpen(true)
                      openPhoneSheet('medium')
                      if (!(volumeCalcsRef.current || []).length) {
                        const c = createVolumeCalc('Excavación')
                        setVolumeCalcs([c])
                        setActiveCalcId(c.id)
                      }
                    },
                  },
                  {
                    id: 'despiece',
                    label: 'Cuadro de despiece',
                    Icon: IconDespieceAcero,
                    active: despiecePanelOpen,
                    testId: 'esquema-despiece-btn',
                    onClick: () => {
                      setContextSidebarCollapsed(false)
                      setSectionDespieceOpen(true)
                      setDespiecePanelOpen(true)
                      openPhoneSheet('medium')
                    },
                  },
                  {
                    id: 'paneles',
                    label: 'Abrir paneles',
                    onClick: () => openPhoneSheet(phoneSheetSnap === 'collapsed' ? 'medium' : 'full'),
                  },
                ],
              },
            ]}
          />
        ) : null}
        <div
          ref={toolbarRootRef}
          data-testid="esquema-toolbar"
          style={{
            display: isPhoneLayout ? 'none' : 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center',
            padding: '10px 14px', borderBottom: `1px solid ${t.border}`,
            // Panel de herramientas siempre visible (iPad/portátil).
            flexShrink: 0,
            flexGrow: 0,
          }}
        >
          <div style={{ fontWeight: 700, color: t.text, fontSize: 'var(--cc-lg)', marginRight: 4, whiteSpace: 'nowrap' }}>{title}</div>
          <button
            type="button"
            title="Deshacer"
            data-cc-tooltip="Deshacer"
            data-cc-tooltip-variant="short"
            aria-label="Deshacer"
            disabled={!canUndo}
            onClick={undo}
            style={{ ...iconBtn(t, false), opacity: canUndo ? 1 : 0.4 }}
          >
            <IconUndo />
          </button>
          <button
            type="button"
            title="Rehacer"
            data-cc-tooltip="Rehacer"
            data-cc-tooltip-variant="short"
            aria-label="Rehacer"
            disabled={!canRedo}
            onClick={redo}
            style={{ ...iconBtn(t, false), opacity: canRedo ? 1 : 0.4 }}
          >
            <IconRedo />
          </button>
          {TOOL_GROUPS.map((group) => (
            <span key={group.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <ToolDivider t={t} />
                  {group.tools.map((tb) => {
                const Icon = tb.Icon
                return (
                  <button
                    key={tb.id}
                    type="button"
                    title={tb.label}
                    data-cc-tooltip={tb.label}
                    data-cc-tooltip-variant="short"
                    aria-label={tb.label}
                    onClick={() => {
                      if (tb.id !== 'polilinea') finishPolyline()
                      clearDynBuffer()
                      mirrorAxisRef.current = null
                      setMirrorPrompt(null)
                      anglePickRef.current = { lines: [], points: [] }
                      // Activar otro comando desactiva Unir/Sustraer/Cortar.
                      if (op3dRef.current === 'cortar' || cutDraftRef.current) {
                        cancelCut3d(CUT_SOLID_MSG.cancelled)
                      } else {
                        setOp3d(null)
                      }
                      // Segundo clic sobre el mismo comando → vuelve a selección.
                      const next = (tool === tb.id && tb.id !== 'seleccion')
                        ? 'seleccion'
                        : tb.id
                      if (next === 'zoom-extendido') {
                        fitViewToScene()
                        setTool('seleccion')
                        setToolHint('Zoom extendido: toda la geometría en pantalla.')
                        return
                      }
                      setTool(next)
                      if (next === 'zoom-ventana') {
                        setToolHint('Zoom ventana: arrastre un rectángulo y suelte.')
                      }
                    }}
                    style={iconBtn(t, tool === tb.id)}
                    aria-pressed={tool === tb.id}
                  >
                    <Icon />
                  </button>
                )
              })}
              {group.id === 'vista' ? (
                <>
                  <button type="button" title="Alejar (zoom out)" aria-label="Alejar" onClick={() => {
                    if (mapActiveRef.current) setZoomAroundCenter(null, { factor: 1 / 1.25 })
                    else setZoomAroundCenter(zoomRef.current / 1.25)
                  }} style={iconBtn(t, false)}>
                    <IconZoomOut />
                  </button>
                  <button type="button" title="Acercar (zoom in)" aria-label="Acercar" onClick={() => {
                    if (mapActiveRef.current) setZoomAroundCenter(null, { factor: 1.25 })
                    else setZoomAroundCenter(zoomRef.current * 1.25)
                  }} style={iconBtn(t, false)}>
                    <IconZoomIn />
                  </button>
                  <button type="button" title="Restablecer zoom 100%" aria-label="Zoom 100%" onClick={() => {
                    if (mapActiveRef.current) setZoomAroundCenter(null, { reset: true })
                    else setZoomAroundCenter(1)
                  }} style={{ ...ghost(t), padding: '6px 8px', fontSize: 'var(--cc-xs)', minWidth: 52 }}>
                    {zoomPct}%
                  </button>
                </>
              ) : null}
              {group.id === 'edicion' ? (
                <>
                  <button
                    type="button"
                    title={canJoinLines ? 'Unir líneas que se intersectan' : 'Se necesitan al menos dos líneas para unir'}
                    aria-label="Unir líneas que se intersectan"
                    disabled={!canJoinLines}
                    onClick={applyJoinLines}
                    style={{ ...iconBtn(t, false), opacity: canJoinLines ? 1 : 0.4 }}
                  >
                    <IconUnirLineas />
                  </button>
                  <button type="button" title={canZOrder ? 'Traer al frente' : 'Seleccione una entidad para traerla al frente'} aria-label="Traer al frente" disabled={!canZOrder} onClick={() => applyZOrder('front')} style={{ ...iconBtn(t, false), opacity: canZOrder ? 1 : 0.4 }}>
                    <IconTraerFrente />
                  </button>
                  <button type="button" title={canZOrder ? 'Enviar al fondo' : 'Seleccione una entidad para enviarla al fondo'} aria-label="Enviar al fondo" disabled={!canZOrder} onClick={() => applyZOrder('back')} style={{ ...iconBtn(t, false), opacity: canZOrder ? 1 : 0.4 }}>
                    <IconEnviarFondo />
                  </button>
                </>
              ) : null}
            </span>
          ))}
          {tool === 'seleccion' ? (
            <SelectModeRadios
              t={t}
              value={selectMode}
              onChange={setSelectMode}
              options={
                (isScaleLockedBloque(selectedObj) && (huellaMode || mapActive))
                  ? [{ id: 'mover', label: 'Mover' }]
                  : undefined
              }
            />
          ) : null}
          {tool === 'cota' ? (
            <SelectModeRadios
              t={t}
              value={cotaMode}
              onChange={(id) => {
                setCotaMode(id)
                anglePickRef.current = { lines: [], points: [] }
                setToolHint(id === 'area'
                  ? 'Área: clic dentro de una región cerrada (rectas y curvas). El valor queda en m².'
                  : '')
              }}
              compact
              name="cc-esquema-cota-mode"
              ariaLabel="Tipo de acotado"
              options={[
                { id: 'linear', label: 'Lineal' },
                { id: 'angle', label: 'Ángulo' },
                { id: 'radio', label: 'Radio' },
                { id: 'diametro', label: 'Diámetro' },
                { id: 'area', label: 'Área' },
              ]}
            />
          ) : null}
          {tool === 'matriz' ? (
            <ArrayPanel
              t={t}
              mode={arrayMode}
              onMode={setArrayMode}
              rows={arrayRows}
              cols={arrayCols}
              dx={arrayDx}
              dy={arrayDy}
              count={arrayCount}
              angle={arrayAngle}
              onRows={setArrayRows}
              onCols={setArrayCols}
              onDx={setArrayDx}
              onDy={setArrayDy}
              onCount={setArrayCount}
              onAngle={setArrayAngle}
              onApplyRect={applyArrayRect}
            />
          ) : null}
          {tool === 'girar-escalar' && rotatePivot && selectedIds.length > 0 && (!selectedObj || selectedObj.type !== 'image') ? (
            <DraftPropField
              t={t}
              label="Ángulo"
              suffix="°"
              initial={Math.round(radToDeg(selectedObj?.rotation || 0) * 10) / 10}
              onCommit={applyRotationDeg}
            />
          ) : null}
          <ToolDivider t={t} />
          <button
            type="button"
            title={iaBlocked(iaUsos)
              ? 'Alcanzó el límite diario de 20 consultas de IA. Podrá volver a usarlo mañana.'
              : `Dibujar con IA · ${iaRemainingHoy(iaUsos)} restantes hoy`}
            aria-label="Dibujar con IA"
            disabled={iaBusy || iaBlocked(iaUsos)}
            onClick={abrirIaPrompt}
            style={{
              ...iconBtn(t, !!iaPrompt),
              opacity: (iaBusy || iaBlocked(iaUsos)) ? 0.4 : 1,
              cursor: (iaBusy || iaBlocked(iaUsos)) ? 'not-allowed' : 'pointer',
            }}
          >
            <IconIa />
          </button>
          <span
            title={iaBlocked(iaUsos)
              ? 'Alcanzó el límite diario de 20 consultas de IA. Podrá volver a usarlo mañana.'
              : `${iaRemainingHoy(iaUsos)} consultas de IA restantes hoy`}
            style={{ fontSize: 'var(--cc-caption)', fontWeight: 700, color: t.textMuted, minWidth: 18 }}
          >
            {iaRemainingHoy(iaUsos)}
          </span>
          <label style={{ fontSize: 'var(--cc-xs)', color: t.textMuted, display: 'inline-flex', gap: 4, alignItems: 'center' }} title="Color">
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} disabled={tool === 'borrador'} />
          </label>
          <label style={{ fontSize: 'var(--cc-xs)', color: t.textMuted, display: 'inline-flex', gap: 4, alignItems: 'center' }} title="Grosor">
            <input type="range" min={1} max={16} step={0.5} value={width} onChange={(e) => setWidth(Number(e.target.value))} style={{ width: 72 }} />
          </label>
          <label style={{ fontSize: 'var(--cc-xs)', color: t.textMuted, display: 'inline-flex', gap: 4, alignItems: 'center' }} title="Tipo de línea">
            <select
              value={lineStyle}
              onChange={(e) => setLineStyle(normalizeLineStyle(e.target.value))}
              disabled={tool === 'borrador'}
              style={{ fontSize: 'var(--cc-xs)', padding: '4px 6px', borderRadius: 6, border: `1px solid ${t.border}`, color: t.text, background: t.bgCard, maxWidth: 148 }}
            >
              {LINE_STYLE_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </select>
          </label>
          {(tool === 'hatch' || tool === 'rect' || tool === 'elipse' || tool === 'triangulo') && (
            <select
              title="Textura hatch"
              value={hatch}
              onChange={(e) => setHatch(Number(e.target.value))}
              style={{ fontSize: 'var(--cc-xs)', padding: '4px 6px', borderRadius: 6, border: `1px solid ${t.border}`, color: t.text, background: t.bgCard }}
            >
              {HATCHES.map((h) => (
                <option key={h.id} value={h.id}>{h.label}</option>
              ))}
            </select>
          )}
          {selectedObj?.type === 'tabla' && (
            <>
              <button
                type="button"
                style={ghost(t)}
                title="Agregar fila"
                onClick={() => {
                  pushHistory()
                  objectsRef.current = objectsRef.current.map((o) => (
                    o.id === selectedId ? resizeTablaObj(o, 1, 0) : o
                  ))
                  setDirty(true)
                  setPanTick((n) => n + 1)
                }}
              >
                + Fila
              </button>
              <button
                type="button"
                style={ghost(t)}
                title="Quitar fila"
                disabled={(selectedObj.rows || 1) <= 1}
                onClick={() => {
                  pushHistory()
                  objectsRef.current = objectsRef.current.map((o) => (
                    o.id === selectedId ? resizeTablaObj(o, -1, 0) : o
                  ))
                  setDirty(true)
                  setPanTick((n) => n + 1)
                }}
              >
                − Fila
              </button>
              <button
                type="button"
                style={ghost(t)}
                title="Agregar columna"
                onClick={() => {
                  pushHistory()
                  objectsRef.current = objectsRef.current.map((o) => (
                    o.id === selectedId ? resizeTablaObj(o, 0, 1) : o
                  ))
                  setDirty(true)
                  setPanTick((n) => n + 1)
                }}
              >
                + Col
              </button>
              <button
                type="button"
                style={ghost(t)}
                title="Quitar columna"
                disabled={(selectedObj.cols || 1) <= 1}
                onClick={() => {
                  pushHistory()
                  objectsRef.current = objectsRef.current.map((o) => (
                    o.id === selectedId ? resizeTablaObj(o, 0, -1) : o
                  ))
                  setDirty(true)
                  setPanTick((n) => n + 1)
                }}
              >
                − Col
              </button>
            </>
          )}
          <button
            type="button"
            title="Copiar selección (Ctrl/⌘+C)"
            aria-label="Copiar selección"
            disabled={!selectedIds.length || selectedIds.every((id) => objectsRef.current.find((o) => o.id === id)?.type === 'image')}
            onClick={() => copySelected()}
            style={{ ...iconBtn(t, false), opacity: selectedIds.length ? 1 : 0.4 }}
          >
            <IconCopiar />
          </button>
          <button
            type="button"
            title="Pegar (Ctrl/⌘+V) · imagen o selección copiada"
            aria-label="Pegar"
            onClick={() => { pasteFromToolbar() }}
            style={iconBtn(t, false)}
          >
            <IconPegar />
          </button>
          <button
            type="button"
            title={mapActive
              ? (huellaMode
                ? 'Mapa activo — dibuje formas cerradas sobre el plano; Guardar aplica la huella al reporte'
                : 'Mapa activo — use Paneo para mover el sector; Guardar captura el área de impresión')
              : 'Insertar mapa como fondo (ubicación del reporte o selección manual)'}
            aria-label="Insertar mapa"
            onClick={() => { if (mapActive) deactivateMap(); else activateMap() }}
            style={iconBtn(t, mapActive && !mode3d)}
            disabled={mode3d}
          >
            <IconInsertarMapa />
          </button>
          <button
            type="button"
            title={mode3d ? 'Salir del modo 3D (restaura el dibujo 2D y el mapa)' : 'Modo 3D: sólidos por cotas, unir, sustraer y cortar'}
            aria-label={mode3d ? 'Salir del modo 3D' : 'Activar modo 3D'}
            onClick={toggleMode3d}
            style={iconBtn(t, mode3d)}
            data-testid="esquema-modo-3d"
          >
            <IconModo3d />
          </button>
          {/* C-3D-17: visible en la barra principal (iPad/portátil) en todos los módulos;
              al oprimir entra a 3D y abre la biblioteca. No en celular. */}
          {!isPhoneLayout ? (
            <button
              type="button"
              title="Tubería y accesorios: plantillas paramétricas (todos los módulos)"
              data-cc-tooltip="Tubería y accesorios: plantillas paramétricas"
              data-cc-tooltip-variant="short"
              aria-label="Tubería y accesorios"
              onClick={openPipeLibrary}
              style={iconBtn(t, !!pipeLibraryOpen || !!pipeParams)}
              data-testid="esquema-3d-tuberia"
            >
              <IconTuberia3d />
            </button>
          ) : null}
          {!isPhoneLayout ? (
            <button
              type="button"
              title={realisticView
                ? 'Vista realista activa: muestra texturas. Pulse para vista técnica (solo color).'
                : 'Vista técnica activa: solo colores. Pulse para vista realista (texturas).'}
              data-cc-tooltip={realisticView ? 'Cambiar a vista técnica' : 'Cambiar a vista realista'}
              data-cc-tooltip-variant="short"
              aria-label={realisticView ? 'Vista realista' : 'Vista técnica'}
              onClick={() => {
                setRealisticView((v) => {
                  const next = !v
                  realisticViewRef.current = next
                  return next
                })
                setPanTick((n) => n + 1)
              }}
              style={iconBtn(t, realisticView)}
              data-testid="esquema-vista-realista"
            >
              <IconVistaRealista3d />
            </button>
          ) : null}
          {mode3d ? (
            <>
              <ToolDivider t={t} />
              <Esquema3dViewToolbar
                t={t}
                viewId={view3d}
                onView={setView3dSafe}
                iconBtn={iconBtn}
                ghost={ghost}
              />
              <button
                type="button"
                title="Giro libre: arrastre para orbitar la vista sin modificar los elementos"
                data-cc-tooltip="Giro libre: arrastre para orbitar la vista sin modificar los elementos"
                data-cc-tooltip-variant="short"
                aria-label="Giro libre 3D"
                onClick={toggleOrbitFree}
                style={iconBtn(t, orbitFree)}
                data-testid="esquema-3d-giro-libre"
              >
                <IconGiroLibre3d />
              </button>
              <button
                type="button"
                title="Extruir contorno cerrado (cotas en superior/inferior; profundidad en las otras caras)"
                data-cc-tooltip="Extruir contorno cerrado (cotas en superior/inferior; profundidad en las otras caras)"
                data-cc-tooltip-variant="short"
                aria-label="Extruir"
                onClick={beginExtrude3d}
                style={iconBtn(t, !!extrudePrompt)}
                data-testid="esquema-3d-extruir"
              >
                <IconExtruir3d />
              </button>
              <button
                type="button"
                title="Solevar: une dos contornos (tronco) o un contorno y un vértice (pirámide/cono)"
                data-cc-tooltip="Solevar: une dos contornos (tronco) o un contorno y un vértice (pirámide/cono)"
                data-cc-tooltip-variant="short"
                aria-label="Solevar"
                onClick={beginSolevar3d}
                style={iconBtn(t, !!solevarPrompt)}
                data-testid="esquema-3d-solevar"
              >
                <IconSolevar3d />
              </button>
              <button
                type="button"
                title="Unir dos o más sólidos seleccionados"
                data-cc-tooltip="Unir dos o más sólidos seleccionados"
                data-cc-tooltip-variant="short"
                aria-label="Unir sólidos"
                onClick={applyUnite3d}
                style={iconBtn(t, op3d === 'unir')}
                data-testid="esquema-3d-unir"
              >
                <IconUnirSolidos3d />
              </button>
              <button
                type="button"
                title="Sustraer: sólido base (1.º) menos los demás seleccionados"
                data-cc-tooltip="Sustraer: sólido base (1.º) menos los demás seleccionados"
                data-cc-tooltip-variant="short"
                aria-label="Sustraer sólidos"
                onClick={applySubtract3d}
                style={iconBtn(t, op3d === 'sustraer')}
                data-testid="esquema-3d-sustraer"
              >
                <IconSustraer3d />
              </button>
              <button
                type="button"
                title="Cortar: sólido y dos puntos de la línea de corte"
                data-cc-tooltip="Cortar: sólido y dos puntos de la línea de corte"
                data-cc-tooltip-variant="short"
                aria-label="Cortar sólido"
                onClick={beginCut3d}
                style={iconBtn(t, op3d === 'cortar')}
                data-testid="esquema-3d-cortar"
              >
                <IconCortar3d />
              </button>
              {selectedSolidIds.length === 1 ? (
                <Esquema3dVolumeHint
                  t={t}
                  volumeM3={solidVolumeM3(solids3d.find((s) => s.id === selectedSolidIds[0]))}
                />
              ) : selectedSolidIds.length > 1 ? (
                <Esquema3dVolumeHint
                  t={t}
                  volumeM3={selectedSolidIds.reduce((sum, id) => {
                    const s = solids3d.find((x) => x.id === id)
                    return sum + solidVolumeM3(s)
                  }, 0)}
                />
              ) : null}
              <button
                type="button"
                title="Panel de cálculo de volúmenes (memoria PNG: isométrico + cuadro)"
                data-cc-tooltip="Panel de cálculo de volúmenes (memoria PNG: isométrico + cuadro)"
                data-cc-tooltip-variant="short"
                aria-label="Cálculo de volúmenes"
                onClick={() => {
                  setContextSidebarCollapsed(false)
                  setSectionCalcOpen(true)
                  setCalcPanelOpen(true)
                  if (isPhoneLayoutRef.current) setPhoneSheetSnap('medium')
                  if (!(volumeCalcsRef.current || []).length) {
                    const c = createVolumeCalc('Excavación')
                    setVolumeCalcs([c])
                    setActiveCalcId(c.id)
                  }
                  setToolHint('Agregue sólidos al cálculo')
                }}
                style={iconBtn(t, calcPanelOpen)}
                data-testid="esquema-calc-panel-btn"
              >
                <IconCalcVolumenes />
              </button>
            </>
          ) : null}
          <button
            type="button"
            title="Cuadro de despiece de acero (NTC 2289). Cree un cuadro, indique su nombre y agregue posiciones."
            data-cc-tooltip="Cuadro de despiece de acero (NTC 2289)"
            data-cc-tooltip-variant="short"
            aria-label="Cuadro de despiece"
            onClick={() => {
              setContextSidebarCollapsed(false)
              setSectionDespieceOpen(true)
              setDespiecePanelOpen(true)
              if (isPhoneLayoutRef.current) setPhoneSheetSnap('medium')
              if (!(despieceSchedulesRef.current || []).length) {
                // El panel crea el cuadro al oprimir «+ Nuevo cuadro».
              }
              // Ayuda en tooltip del botón; no aviso flotante (C-DES-01 / C-TX-14).
              setToolHint('')
            }}
            style={iconBtn(t, despiecePanelOpen)}
            data-testid="esquema-despiece-btn"
          >
            <IconDespieceAcero />
          </button>
          <button
            type="button"
            title="Limpiar lienzo"
            aria-label="Limpiar lienzo"
            onClick={clearAll}
            style={iconBtn(t, false)}
          >
            <IconLimpiar />
          </button>
          <button
            type="button"
            title="Cargar tabla de coordenadas (CSV / Excel)"
            aria-label="Cargar coordenadas"
            onClick={() => setCoordPanelOpen(true)}
            style={iconBtn(t, coordPanelOpen)}
          >
            <IconCoords />
          </button>
          <button
            type="button"
            title="Biblioteca de entidades del contrato"
            aria-label="Biblioteca de entidades"
            onClick={() => {
              refreshLibrary()
              setLibOpen((v) => !v)
            }}
            style={iconBtn(t, libOpen)}
          >
            <IconBiblioteca />
          </button>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
            <button
              type="button"
              title={draftSaveIconTooltip(draftSaveStatus, dirty)}
              data-cc-tooltip={draftSaveIconTooltip(draftSaveStatus, dirty)}
              data-cc-tooltip-variant="short"
              aria-label={draftSaveIconTooltip(draftSaveStatus, dirty)}
              data-testid="esquema-guardar-borrador"
              data-status={normalizeDraftSaveStatus(draftSaveStatus, dirty)}
              disabled={busy || !resolvedDraftKey}
              onClick={() => { void saveEsquemaDraft({ silent: false }) }}
              style={{
                ...iconBtn(t, false),
                color: draftSaveIconColor(t, draftSaveStatus, dirty),
                opacity: (busy || !resolvedDraftKey) ? 0.4 : 1,
              }}
            >
              {/* C-OUT-14: estado solo por color del ícono (sin texto que mueva la barra). */}
              <IconGuardarBorrador data-testid="esquema-draft-status" />
            </button>
            <button
              type="button"
              title="Cerrar"
              aria-label="Cerrar"
              data-testid="esquema-cerrar"
              onClick={pedirCerrar}
              style={iconBtn(t, false)}
            >
              <IconCerrarPanel />
            </button>
            <button
              type="button"
              title={busy
                ? 'Guardando…'
                : huellaMode
                  ? 'Guardar dibujo del reporte (huella georreferenciada)'
                  : mapActive
                    ? 'Seleccionar área de impresión del mapa y guardar'
                    : 'Guardar esquema (PNG con título y tabla)'}
              aria-label={huellaMode ? 'Guardar dibujo del reporte' : 'Guardar esquema'}
              disabled={busy || (huellaMode ? false : (!dirty && !mapActive))}
              onClick={pedirGuardar}
              style={{
                ...iconBtn(t, printAreaSelecting),
                opacity: busy ? 0.55 : ((dirty || mapActive || huellaMode) ? 1 : 0.4),
                cursor: busy ? 'wait' : 'pointer',
              }}
            >
              <IconGuardar />
            </button>
          </div>
        </div>

        <div
          style={{
            // Bajo la barra: panel lateral (iPad/portátil) o hoja inferior (celular) + lienzo.
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'row',
            background: ui.wrap,
            position: 'relative',
          }}
        >
          {!isPhoneLayout && (huellaMode ? (
            sidebarCollapsed ? (
              <div
                data-testid="esquema-huella-sidebar-collapsed"
                style={{
                  flexShrink: 0,
                  width: 36,
                  borderRight: `1px solid ${t.border}`,
                  background: t.bgCard || '#fff',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  paddingTop: 8,
                  gap: 6,
                }}
              >
                <button
                  type="button"
                  title="Mostrar paneles"
                  aria-label="Mostrar barra lateral"
                  data-testid="esquema-huella-sidebar-expand"
                  onClick={() => setSidebarCollapsed(false)}
                  style={{
                    ...ghost(t),
                    width: 28,
                    height: 28,
                    minWidth: 28,
                    padding: 0,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 800,
                  }}
                >
                  »
                </button>
              </div>
            ) : (
              <aside
                data-testid="esquema-huella-sidebar"
                style={{
                  flexShrink: 0,
                  width: sidebarW,
                  maxWidth: 'min(48vw, 480px)',
                  height: '100%',
                  borderRight: `1px solid ${t.border}`,
                  background: t.bgCard || '#fff',
                  display: 'flex',
                  flexDirection: 'column',
                  position: 'relative',
                  zIndex: 4,
                }}
              >
                <div
                  style={{
                    flexShrink: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    padding: '8px 10px',
                    borderBottom: `1px solid ${t.border}`,
                  }}
                >
                  <strong style={{ fontSize: 'var(--cc-caption)', color: t.text, letterSpacing: '0.04em' }}>PANELES</strong>
                  <button
                    type="button"
                    title="Ocultar barra lateral"
                    aria-label="Ocultar barra lateral"
                    data-testid="esquema-huella-sidebar-collapse"
                    onClick={() => setSidebarCollapsed(true)}
                    style={{
                      ...ghost(t),
                      width: 28,
                      height: 28,
                      minWidth: 28,
                      padding: 0,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontWeight: 800,
                    }}
                  >
                    «
                  </button>
                </div>
                <div
                  style={{
                    flex: 1,
                    minHeight: 0,
                    overflowY: 'auto',
                    overflowX: 'hidden',
                    padding: 10,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <CursorCoordsPanel t={t} coords={cursorCoords} embedded />
                  <DibujoTipoCompactPanel
                    t={t}
                    tipo={effectiveDibujoTipo}
                    referenciasCount={huellaMode ? referenciasCount : 0}
                    embedded
                    onTipoChange={(next) => {
                      setSentidoEjePrompt(false)
                      pendingDrawRowsRef.current = null
                      poligonoSentidoEjeRef.current = false
                      setEffectiveDibujoTipo(next)
                    }}
                    onDibujar={() => requestDrawFromCoords(coordRows)}
                  />
                  {coordPanelOpen ? (
                    <CoordsPanel
                      t={t}
                      rows={coordRows}
                      fileRef={coordFileRef}
                      embedded
                      pickFromMapActive={pickNodoFromMap}
                      onTogglePickFromMap={togglePickNodoFromMap}
                      selectedNodeNums={selectedNodeNums}
                      onToggleNodeNum={(num, opts) => selectNodesByNums([num], opts)}
                      onClose={() => {
                        setPickNodoFromMap(false)
                        setCoordPanelOpen(false)
                        setToolHint('')
                      }}
                      onRowsChange={(next) => setCoordRows(renumberCoordRows(next))}
                      onImport={async (file) => {
                        try {
                          const parsed = await parseCoordFile(file)
                          const numbered = renumberCoordRows(parsed)
                          setCoordRows(numbered)
                          requestDrawFromCoords(numbered)
                        } catch (err) {
                          window.alert(err?.message || 'No se pudo leer el archivo')
                        }
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      data-testid="esquema-coords-open-sidebar"
                      onClick={() => setCoordPanelOpen(true)}
                      style={{
                        ...ghost(t),
                        fontSize: 'var(--cc-caption)',
                        fontWeight: 700,
                        justifyContent: 'flex-start',
                        padding: '8px 10px',
                      }}
                    >
                      Abrir coordenadas
                    </button>
                  )}
                  {sentidoEjePrompt ? (
                    <div
                      data-testid="esquema-sentido-eje-prompt"
                      style={{
                        padding: '10px 12px',
                        borderRadius: 10,
                        border: `1px solid ${t.border}`,
                        background: t.bg || '#fff',
                      }}
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <div style={{ fontSize: 'var(--cc-sm)', fontWeight: 800, color: t.text, marginBottom: 10 }}>
                        ¿En sentido del eje?
                      </div>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          data-testid="esquema-sentido-eje-si"
                          onClick={() => confirmSentidoEje(true)}
                          style={{
                            flex: 1,
                            height: 34,
                            borderRadius: 8,
                            border: 'none',
                            background: t.primary,
                            color: '#fff',
                            fontWeight: 800,
                            cursor: 'pointer',
                          }}
                        >
                          Sí
                        </button>
                        <button
                          type="button"
                          data-testid="esquema-sentido-eje-no"
                          onClick={() => confirmSentidoEje(false)}
                          style={{
                            flex: 1,
                            height: 34,
                            borderRadius: 8,
                            border: `1px solid ${t.border}`,
                            background: t.bg || '#fff',
                            color: t.text,
                            fontWeight: 800,
                            cursor: 'pointer',
                          }}
                        >
                          No
                        </button>
                      </div>
                    </div>
                  ) : null}
                  {mapActive && !mode3d ? (
                    mapPropsOpen ? (
                      <MapaPropiedadesPanel
                        t={t}
                        basemap={mapBasemap}
                        opacity={mapOpacity}
                        error={mapError}
                        pickInfo={mapPickInfo}
                        printAreaSelecting={printAreaSelecting}
                        embedded
                        contextHint={mapCtx.hasPk
                          ? `PK ${mapCtx.pkId} resaltado`
                          : mapCtx.hasPoint
                            ? 'Centrado en ubicación del reporte'
                            : 'Vista general del contrato'}
                        onBasemap={applyMapBasemap}
                        onOpacity={setMapOpacity}
                        onClose={() => setMapPropsOpen(false)}
                        onRemove={deactivateMap}
                      />
                    ) : (
                      <button
                        type="button"
                        data-testid="esquema-mapa-props-toggle"
                        title="Propiedades del mapa"
                        aria-label="Abrir propiedades del mapa"
                        onClick={() => setMapPropsOpen(true)}
                        style={{
                          ...ghost(t),
                          fontSize: 'var(--cc-caption)',
                          fontWeight: 700,
                          justifyContent: 'flex-start',
                          gap: 8,
                          padding: '8px 10px',
                        }}
                      >
                        <IconMapaProps /> Propiedades del mapa
                      </button>
                    )
                  ) : null}
                  {(tool === 'unir-nodos' || joinSeq.length > 0) ? (
                    <JoinSeqPanel
                      t={t}
                      seq={joinSeq}
                      embedded
                      onChange={setJoinSequence}
                      onFinish={finishJoinCircuit}
                      onAppendNum={tryAppendJoinNum}
                    />
                  ) : null}
                  {libOpen ? (
                    <BibliotecaPanel
                      t={t}
                      ui={ui}
                      contratoId={contratoId}
                      items={libItems}
                      notice={libNotice}
                      embedded
                      canSaveSelection={selectedIds.some((id) => {
                        const o = objectsRef.current.find((x) => x.id === id)
                        return o && o.type !== 'image'
                      })}
                      onClose={() => setLibOpen(false)}
                      onSaveSelection={saveSelectionToLibrary}
                      onInsert={beginInsertLibraryItem}
                      onDelete={(id) => {
                        setLibItems(deleteLibraryItem(contratoId, id))
                      }}
                    />
                  ) : null}
                  {selectedObj && selectedObj.type !== 'image' ? (
                    <PropiedadesPanel
                      t={t}
                      ui={ui}
                      obj={selectedObj}
                      selectMode={tool === 'seleccion' ? selectMode : null}
                      onSelectMode={setSelectMode}
                      scaleLocked={isScaleLockedBloque(selectedObj) && (huellaMode || mapActive)}
                      measureW={measureW}
                      measureH={measureH}
                      onMeasureW={setMeasureW}
                      onMeasureH={setMeasureH}
                      onApplyDims={(w, h) => applyMeasureToSelected(w, h)}
                      onColor={applySelectedColor}
                      onWidth={applySelectedWidth}
                      onLineStyle={applySelectedLineStyle}
                      onFontSize={applyFontSize}
                      onRotationDeg={applyRotationDeg}
                      embedded
                    />
                  ) : null}
                  {selectedIds.length > 1 ? (
                    <div
                      style={{
                        padding: '10px 12px',
                        borderRadius: 10,
                        border: `1px solid ${t.border}`,
                        background: t.bg || '#fff',
                        fontSize: 'var(--cc-caption)',
                        color: t.text,
                        fontWeight: 700,
                      }}
                    >
                      {selectedIds.length} entidades seleccionadas
                      <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 600, color: t.textMuted, marginTop: 4 }}>
                        Puede guardarlas juntas en la biblioteca del contrato.
                      </div>
                    </div>
                  ) : null}
                  {referenciaPanelInfo ? (
                    <ReferenciaPanel
                      t={t}
                      refInfo={referenciaPanelInfo}
                      embedded
                      onClose={() => onReferenciaPanelClose?.()}
                    />
                  ) : null}
                </div>
                <div
                  data-testid="esquema-huella-sidebar-resizer"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Ajustar ancho de la barra lateral"
                  onPointerDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    const startX = e.clientX
                    const startW = sidebarW
                    sidebarDragRef.current = { startX, startW }
                    const onMove = (ev) => {
                      const drag = sidebarDragRef.current
                      if (!drag) return
                      const next = Math.max(180, Math.min(480, drag.startW + (ev.clientX - drag.startX)))
                      setSidebarW(next)
                    }
                    const onUpPersist = () => {
                      sidebarDragRef.current = null
                      window.removeEventListener('pointermove', onMove)
                      window.removeEventListener('pointerup', onUpPersist)
                      setSidebarW((w) => {
                        try { localStorage.setItem('cc_sicoe_dibujo_sidebar_w', String(w)) } catch { /* ignore */ }
                        return w
                      })
                    }
                    window.addEventListener('pointermove', onMove)
                    window.addEventListener('pointerup', onUpPersist)
                  }}
                  style={{
                    position: 'absolute',
                    top: 0,
                    right: -3,
                    width: 6,
                    height: '100%',
                    cursor: 'col-resize',
                    zIndex: 5,
                  }}
                />
              </aside>
            )
          ) : (
            <EsquemaContextSidebar
              t={t}
              ui={ui}
              width={contextSidebarW}
              collapsed={contextSidebarCollapsed}
              onToggleCollapsed={() => setContextSidebarCollapsed((v) => !v)}
              onResizePointerDown={(e) => {
                e.preventDefault()
                e.stopPropagation()
                const startX = e.clientX ?? e.touches?.[0]?.clientX
                const startW = contextSidebarUserW
                contextSidebarDragRef.current = { startX, startW }
                try { e.currentTarget?.setPointerCapture?.(e.pointerId) } catch { /* ignore */ }
                const clientXOf = (ev) => ev.clientX ?? ev.touches?.[0]?.clientX ?? startX
                const onMove = (ev) => {
                  const drag = contextSidebarDragRef.current
                  if (!drag) return
                  ev.preventDefault?.()
                  const next = Math.max(
                    ESQUEMA_CONTEXT_SIDEBAR_W,
                    Math.min(560, drag.startW + (clientXOf(ev) - drag.startX)),
                  )
                  setContextSidebarUserW(next)
                }
                const onUpPersist = () => {
                  contextSidebarDragRef.current = null
                  window.removeEventListener('pointermove', onMove)
                  window.removeEventListener('pointerup', onUpPersist)
                  window.removeEventListener('touchmove', onMove)
                  window.removeEventListener('touchend', onUpPersist)
                  setContextSidebarUserW((w) => {
                    try { localStorage.setItem('cc_esquema_context_sidebar_w', String(w)) } catch { /* ignore */ }
                    return w
                  })
                }
                window.addEventListener('pointermove', onMove, { passive: false })
                window.addEventListener('pointerup', onUpPersist)
                window.addEventListener('touchmove', onMove, { passive: false })
                window.addEventListener('touchend', onUpPersist)
              }}
            >
              <div
                data-testid="esquema-coords-tool-block"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                  padding: '0 0 4px',
                }}
              >
                <CursorCoordsPanel t={t} coords={cursorCoords} embedded />
                <DibujoTipoCompactPanel
                  t={t}
                  tipo={effectiveDibujoTipo}
                  referenciasCount={0}
                  embedded
                  onTipoChange={(next) => {
                    setSentidoEjePrompt(false)
                    pendingDrawRowsRef.current = null
                    poligonoSentidoEjeRef.current = false
                    setEffectiveDibujoTipo(next)
                  }}
                  onDibujar={() => requestDrawFromCoords(coordRows)}
                />
              </div>

              <EsquemaSidebarSection
                t={t}
                id="propiedades"
                title="Propiedades"
                open={sectionPropsOpen}
                onToggle={setSectionPropsOpen}
                badge={selectedObj || selectedSolidIds.length === 1 ? '1' : null}
              >
                {selectedObj && selectedObj.type !== 'image' ? (
                  <PropiedadesPanel
                    t={t}
                    ui={ui}
                    obj={selectedObj}
                    selectMode={tool === 'seleccion' ? selectMode : null}
                    onSelectMode={setSelectMode}
                    scaleLocked={isScaleLockedBloque(selectedObj) && (huellaMode || mapActive)}
                    measureW={measureW}
                    measureH={measureH}
                    onMeasureW={setMeasureW}
                    onMeasureH={setMeasureH}
                    onApplyDims={(w, h) => applyMeasureToSelected(w, h)}
                    onColor={applySelectedColor}
                    onWidth={applySelectedWidth}
                    onLineStyle={applySelectedLineStyle}
                    onFontSize={applyFontSize}
                    onRotationDeg={applyRotationDeg}
                    solid={selectedSolidIds.length === 1
                      ? solids3d.find((s) => s.id === selectedSolidIds[0])
                      : solidForSourceEntity(solids3d, selectedObj.id)}
                    onApplyExtrude={applyExtrudeToSolid}
                    embedded
                  />
                ) : !selectedObj && selectedSolidIds.length === 1 ? (
                  <SolidPropiedadesPanel
                    t={t}
                    ui={ui}
                    solid={solids3d.find((s) => s.id === selectedSolidIds[0])}
                    onColor={(c) => applySolidColor(selectedSolidIds[0], c)}
                    onTexture={(tid) => applySolidTexture(selectedSolidIds[0], tid)}
                    onApplyExtrude={applyExtrudeToSolid}
                    embedded
                  />
                ) : selectedIds.length > 1 ? (
                  <div style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: `1px solid ${t.border}`,
                    background: t.bg || '#fff',
                    fontSize: 'var(--cc-caption)',
                    fontWeight: 700,
                    color: t.text,
                  }}
                  >
                    {selectedIds.length} entidades seleccionadas
                  </div>
                ) : (
                  <div style={{ fontSize: 'var(--cc-caption)', color: t.textMuted, padding: '4px 2px' }}>
                    Seleccione una entidad o sólido para ver sus propiedades.
                  </div>
                )}
              </EsquemaSidebarSection>

              {mode3d && solevarPrompt ? (
                <EsquemaSidebarSection
                  t={t}
                  id="solevar"
                  title="Solevar"
                  open={sectionSolevarOpen}
                  onToggle={setSectionSolevarOpen}
                  badge={String((solevarPrompt.rows || []).length || '')}
                >
                  <Esquema3dSolevarPanel
                    t={t}
                    ui={ui}
                    mode={solevarPrompt.mode}
                    rows={solevarPrompt.rows || []}
                    onHoverEntity={(id) => {
                      setSolevarHoverId(id)
                      setPanTick((n) => n + 1)
                    }}
                    onCancel={closeSolevarPanel}
                    onConfirm={confirmSolevar3d}
                  />
                </EsquemaSidebarSection>
              ) : null}

              {despiecePanelOpen ? (
                <EsquemaSidebarSection
                  t={t}
                  id="despiece"
                  title="Cuadro de despiece"
                  open={sectionDespieceOpen}
                  onToggle={setSectionDespieceOpen}
                  badge={(despieceSchedules || []).length || null}
                >
                  <EsquemaDespiecePanel
                    t={t}
                    ui={ui}
                    phoneFullscreenPopups={isPhoneLayout}
                    allowDibujarParrilla={allowDibujarParrilla}
                    onDibujarParrilla={beginDibujarParrilla}
                    allowTomarDibujo={allowTomarDibujo}
                    onTomarDelDibujo={beginTomarDelDibujo}
                    tomarDibujoPayload={tomarDibujoPayload}
                    contratoId={contratoId}
                    schedules={despieceSchedules}
                    activeId={activeDespieceId}
                    onPopupOpenChange={(open) => {
                      setDespiecePopupOpen(!!open)
                      if (open) setToolHint('')
                    }}
                    selectedPolyline={
                      (() => {
                        const id = selectedIds?.[0] || selectedId
                        const o = objectsRef.current.find((x) => x.id === id)
                        return (o?.type === 'polilinea' || o?.type === 'stroke') && o?.points ? o : null
                      })()
                    }
                    onActiveId={setActiveDespieceId}
                    onChangeSchedules={(next) => {
                      setDespieceSchedules(next)
                      despieceSchedulesRef.current = next
                      setDirty(true)
                    }}
                  />
                </EsquemaSidebarSection>
              ) : null}

              {mode3d ? (
                <EsquemaSidebarSection
                  t={t}
                  id="calculo"
                  title="Cálculo de volúmenes"
                  open={sectionCalcOpen}
                  onToggle={setSectionCalcOpen}
                  badge={(volumeCalcs || []).length || null}
                >
                  {calcPanelOpen ? (
                    <Esquema3dCalcPanel
                      t={t}
                      ui={ui}
                      open
                      embedded
                      phoneFullscreenPopups={isPhoneLayout}
                      onClose={() => setCalcPanelOpen(false)}
                      calcs={volumeCalcs}
                      activeCalcId={activeCalcId}
                      onActiveCalcId={setActiveCalcId}
                      onCreateCalc={(c) => {
                        setVolumeCalcs((prev) => [...prev, c])
                        setActiveCalcId(c.id)
                        setDirty(true)
                      }}
                      onRenameCalc={(id, nombre) => {
                        setVolumeCalcs((prev) => prev.map((c) => (c.id === id ? { ...c, nombre } : c)))
                        setDirty(true)
                      }}
                      onDeleteCalc={(id) => {
                        setVolumeCalcs((prev) => {
                          const next = prev.filter((c) => c.id !== id)
                          if (activeCalcId === id) setActiveCalcId(next[0]?.id || null)
                          return next
                        })
                        setDirty(true)
                      }}
                      onAddLine={(calcId, line) => {
                        setVolumeCalcs((prev) => prev.map((c) => (
                          c.id === calcId ? { ...c, lines: [...(c.lines || []), line] } : c
                        )))
                        setDirty(true)
                      }}
                      onUpdateLine={(calcId, lineId, patch) => {
                        setVolumeCalcs((prev) => prev.map((c) => {
                          if (c.id !== calcId) return c
                          return {
                            ...c,
                            lines: (c.lines || []).map((l) => (l.id === lineId ? { ...l, ...patch } : l)),
                          }
                        }))
                        setDirty(true)
                      }}
                      onRemoveLine={(calcId, lineId) => {
                        setVolumeCalcs((prev) => prev.map((c) => (
                          c.id === calcId
                            ? { ...c, lines: (c.lines || []).filter((l) => l.id !== lineId) }
                            : c
                        )))
                        setDirty(true)
                      }}
                      solids={solids3d}
                      selectedSolidIds={selectedSolidIds}
                      highlightedSolidId={calcHoverSolidId || selectedSolidIds[0] || null}
                      onHoverSolid={(solidId) => setCalcHoverSolidId(solidId || null)}
                      onHighlightSolid={(solidId) => {
                        // Clic / selección explícita: fija exactamente ese sólido.
                        if (!solidId) {
                          setCalcHoverSolidId(null)
                          return
                        }
                        setCalcHoverSolidId(solidId)
                        const s = (solids3dRef.current || []).find((x) => x.id === solidId)
                        if (s) selectSolidAndSource(s)
                        else selectSolid3d(solidId)
                        setToolHint(`Sólido del cálculo · ${Number(solidVolumeM3(s) || 0).toFixed(2)} m³`)
                      }}
                      onHint={setToolHint}
                    />
                  ) : (
                    <button
                      type="button"
                      title="Abrir cálculo de volúmenes"
                      data-cc-tooltip="Abrir cálculo de volúmenes"
                      data-cc-tooltip-variant="short"
                      onClick={() => { setCalcPanelOpen(true); setSectionCalcOpen(true) }}
                      style={{
                        ...ghost(t),
                        fontSize: 'var(--cc-caption)',
                        fontWeight: 700,
                        padding: '8px 10px',
                      }}
                    >
                      Abrir cálculo de volúmenes
                    </button>
                  )}
                </EsquemaSidebarSection>
              ) : null}

              <EsquemaSidebarSection
                t={t}
                id="coordenadas"
                title="Coordenadas"
                open={sectionCoordsOpen}
                onToggle={setSectionCoordsOpen}
              >
                {coordPanelOpen ? (
                  <CoordsPanel
                    t={t}
                    rows={coordRows}
                    fileRef={coordFileRef}
                    embedded
                    pickFromMapActive={pickNodoFromMap}
                    onTogglePickFromMap={togglePickNodoFromMap}
                    selectedNodeNums={selectedNodeNums}
                    onToggleNodeNum={(num, opts) => selectNodesByNums([num], opts)}
                    onClose={() => {
                      setPickNodoFromMap(false)
                      setCoordPanelOpen(false)
                      setToolHint('')
                    }}
                    onRowsChange={(next) => setCoordRows(renumberCoordRows(next))}
                    onImport={async (file) => {
                      try {
                        const parsed = await parseCoordFile(file)
                        const numbered = renumberCoordRows(parsed)
                        setCoordRows(numbered)
                        requestDrawFromCoords(numbered)
                      } catch (err) {
                        window.alert(err?.message || 'No se pudo leer el archivo')
                      }
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    data-testid="esquema-coords-open-sidebar"
                    onClick={() => { setCoordPanelOpen(true); setSectionCoordsOpen(true) }}
                    style={{
                      ...ghost(t),
                      fontSize: 'var(--cc-caption)',
                      fontWeight: 700,
                      justifyContent: 'flex-start',
                      padding: '8px 10px',
                    }}
                  >
                    Abrir coordenadas
                  </button>
                )}
              </EsquemaSidebarSection>
            </EsquemaContextSidebar>
          ))}

          <div style={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'stretch',
            // En celular el lienzo usa todo el ancho; la hoja flota encima.
            paddingBottom: isPhoneLayout ? phoneSheetHeightPxSafe : 0,
          }}
          >
            <div
              ref={wrapRef}
              data-testid="esquema-drawing-wrap"
              onWheel={(e) => {
                // No dejar que la rueda haga scroll de la página detrás;
                // el zoom del lienzo lo maneja el listener nativo no-pasivo del canvas.
                e.stopPropagation()
              }}
              style={{
                // Área de dibujo: llena el espacio a la derecha del panel lateral.
                width: '100%',
                flex: 1,
                minHeight: 0,
                alignSelf: 'stretch',
                background: ui.wrap,
                padding: 10,
                position: 'relative',
                boxSizing: 'border-box',
                touchAction: 'none',
                overscrollBehavior: 'none',
              }}
            >
          {mapActive ? (
            <div
              ref={mapHostRef}
              data-testid="esquema-mapa-host"
              onPointerMove={(e) => {
                updateCursorCoordsFromScreen(screenPosFromEvent(e))
              }}
              style={{
                position: 'absolute',
                left: 10,
                right: 10,
                top: 10,
                bottom: 10,
                borderRadius: 8,
                overflow: 'hidden',
                opacity: mode3d ? 0 : mapOpacity,
                visibility: mode3d ? 'hidden' : 'visible',
                zIndex: 0,
                pointerEvents: (mode3d || !(tool === 'paneo' && !printAreaSelecting && !pickNodoFromMap && !insertHint)) ? 'none' : 'auto',
                background: '#fff',
              }}
            />
          ) : null}
          <canvas
            ref={canvasRef}
            tabIndex={0}
            style={{
              display: 'block', width: '100%', height: '100%',
              position: 'relative',
              zIndex: 1,
              background: (mapActive && !mode3d) ? 'transparent' : ui.canvas,
              borderRadius: 8, touchAction: 'none',
              outline: 'none',
              // Con insertHint (modo libre de biblioteca) el lienzo debe recibir el toque
              // aunque el mapa esté en paneo (caso típico de Dibujar reporte / huella).
              pointerEvents: (mapActive && !mode3d && tool === 'paneo' && !printAreaSelecting && !pickNodoFromMap && !insertHint) ? 'none' : 'auto',
              cursor: (printAreaSelecting || pickNodoFromMap || insertHint)
                ? 'crosshair'
                : hoverCursor
                || (tool === 'paneo' ? 'grab'
                  : tool === 'seleccion' ? 'default'
                    : tool === 'girar-escalar' ? 'alias'
                      : tool === 'escalar-imagen' ? 'crosshair'
                      : tool === 'texto' ? 'text'
                        : tool === 'hatch' || tool === 'tabla' || (tool === 'cota' && cotaMode === 'area') ? 'cell'
                          : 'crosshair'),
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => {
              if (drawing.current) return
              if (!snapRef.current) return
              snapRef.current = null
              redraw()
            }}
          />
          {editingTabla && selectedObj && (
            <TablaOverlay
              key={`${selectedObj.id}-${selectedObj.rows}-${selectedObj.cols}-${zoomPct}`}
              obj={selectedObj}
              ui={ui}
              pan={panRef.current}
              zoom={zoomRef.current}
              canvasEl={canvasRef.current}
              onCellChange={(ri, ci, text) => {
                objectsRef.current = objectsRef.current.map((o) => {
                  if (o.id !== selectedObj.id) return o
                  const cells = (o.cells || []).map((row, r) => (
                    row.map((cell, c) => (r === ri && c === ci ? text : cell))
                  ))
                  return { ...o, cells }
                })
                setDirty(true)
              }}
            />
          )}
          {editingTexto && selectedObj && (
            <TextoOverlay
              key={`${selectedObj.id}-${selectedObj.w}-${selectedObj.h}-${zoomPct}`}
              obj={selectedObj}
              ui={ui}
              pan={panRef.current}
              zoom={zoomRef.current}
              canvasEl={canvasRef.current}
              onTextChange={(text) => {
                objectsRef.current = objectsRef.current.map((o) => (
                  o.id === selectedObj.id ? { ...o, text } : o
                ))
                setDirty(true)
              }}
            />
          )}
          {polyHud.visible ? (
            <div
              style={{
                position: 'absolute',
                left: Math.max(12, polyHud.x),
                top: Math.max(12, polyHud.y),
                zIndex: 4,
                pointerEvents: 'none',
                display: 'flex',
                gap: 6,
              }}
            >
              {[
                {
                  id: 'dist',
                  label: 'Distancia',
                  unit: 'm',
                  value: polyHud.dist,
                  live: polyHud.liveDist,
                },
                {
                  id: 'ang',
                  label: 'Ángulo',
                  unit: '°',
                  value: polyHud.ang,
                  live: polyHud.liveAng,
                },
              ].map((field) => {
                const active = polyHud.field === field.id && polyHud.typing
                const shown = field.value
                  ? (active ? `${field.value}|` : field.value)
                  : (active ? '|' : field.live)
                return (
                  <div
                    key={field.id}
                    style={{
                      minWidth: 92,
                      padding: '4px 8px',
                      borderRadius: 4,
                      border: `1px solid ${active ? t.primary : t.border}`,
                      background: active ? ui.hudTyping : ui.hudBg,
                      color: t.text,
                      boxShadow: '0 1px 4px rgba(15,23,42,0.12)',
                    }}
                  >
                    <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 700, letterSpacing: 0.3, opacity: 0.72 }}>
                      {field.label}
                    </div>
                    <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 700, fontFamily: 'ui-monospace, Consolas, monospace' }}>
                      {shown}{field.value || active ? ` ${field.unit}` : ''}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : dynHud.text ? (
            <div
              style={{
                position: 'absolute',
                left: Math.max(12, dynHud.x),
                top: Math.max(12, dynHud.y),
                zIndex: 4,
                pointerEvents: 'none',
                padding: '3px 8px',
                borderRadius: 4,
                border: `1px solid ${dynHud.typing ? t.primary : t.border}`,
                background: dynHud.typing ? ui.hudTyping : ui.hudBg,
                color: t.text,
                fontSize: 'var(--cc-caption)',
                fontWeight: 700,
                fontFamily: 'ui-monospace, Consolas, monospace',
                boxShadow: '0 1px 4px rgba(15,23,42,0.12)',
              }}
            >
              {dynHud.typing ? `${dynHud.text}| m` : dynHud.text}
            </div>
          ) : null}

          {!huellaMode && mapActive && !mode3d && mapPropsOpen ? (
            <MapaPropiedadesPanel
              t={t}
              basemap={mapBasemap}
              opacity={mapOpacity}
              error={mapError}
              pickInfo={mapPickInfo}
              printAreaSelecting={printAreaSelecting}
              dodgeCoords={false}
              besideCoords={false}
              besideWidth={220}
              contextHint={mapCtx.hasPk
                ? `PK ${mapCtx.pkId} resaltado`
                : mapCtx.hasPoint
                  ? 'Centrado en ubicación del reporte'
                  : 'Vista general del contrato'}
              onBasemap={applyMapBasemap}
              onOpacity={setMapOpacity}
              onClose={() => setMapPropsOpen(false)}
              onRemove={deactivateMap}
            />
          ) : null}
          {!huellaMode && mapActive && !mode3d && !mapPropsOpen ? (
            <button
              type="button"
              data-testid="esquema-mapa-props-toggle"
              title="Propiedades del mapa"
              aria-label="Abrir propiedades del mapa"
              onClick={() => setMapPropsOpen(true)}
              style={{
                position: 'absolute',
                right: 18,
                top: 18,
                zIndex: 7,
                width: 36,
                height: 36,
                padding: 0,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 10,
                border: `1px solid ${t.border}`,
                background: t.bgCard || 'rgba(255,255,255,0.96)',
                boxShadow: '0 6px 18px rgba(15,23,42,0.14)',
                color: t.text,
                cursor: 'pointer',
              }}
            >
              <IconMapaProps />
            </button>
          ) : null}

          {/* Cursor Gauss/geo: en panel lateral (como SicoeObra). Flotante solo si el panel está colapsado. */}
          {!huellaMode && contextSidebarCollapsed ? (
            <div
              data-testid="esquema-cursor-coords"
              style={{
                position: 'absolute',
                ...((tool === 'unir-nodos' || joinSeq.length > 0)
                  ? (libOpen
                    ? { left: '50%', right: 'auto', bottom: 18, transform: 'translateX(-50%)' }
                    : { right: 18, left: 'auto', bottom: 18 })
                  : (libOpen
                    ? { left: 18, right: 'auto', bottom: 18 }
                    : { right: 18, left: 'auto', bottom: 18 })),
                zIndex: 6,
                maxWidth: 'min(280px, calc(100% - 36px))',
                padding: '7px 10px',
                borderRadius: 10,
                border: `1px solid ${t.border}`,
                background: t.bgCard || 'rgba(255,255,255,0.96)',
                boxShadow: '0 6px 18px rgba(15,23,42,0.14)',
                fontSize: 'var(--cc-caption)',
                fontWeight: 700,
                color: t.text,
                lineHeight: 1.35,
                pointerEvents: 'none',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              <div style={{ color: t.textMuted, fontSize: 'var(--cc-caption)', letterSpacing: '0.04em', marginBottom: 2 }}>
                COORDENADAS
              </div>
              <div>
                N {cursorCoords?.norte != null && Number.isFinite(cursorCoords.norte)
                  ? cursorCoords.norte.toFixed(3)
                  : '—'}
                {' · '}
                E {cursorCoords?.este != null && Number.isFinite(cursorCoords.este)
                  ? cursorCoords.este.toFixed(3)
                  : '—'}
              </div>
              <div style={{ fontWeight: 600, color: t.textMuted }}>
                Lat {cursorCoords?.lat != null && Number.isFinite(cursorCoords.lat)
                  ? cursorCoords.lat.toFixed(6)
                  : '—'}
                {' · '}
                Lng {cursorCoords?.lng != null && Number.isFinite(cursorCoords.lng)
                  ? cursorCoords.lng.toFixed(6)
                  : '—'}
              </div>
            </div>
          ) : null}

          {!huellaMode && sentidoEjePrompt ? (
            <div
              data-testid="esquema-sentido-eje-prompt"
              style={{
                position: 'absolute',
                left: 18,
                top: 18,
                zIndex: 12,
                width: 'min(260px, calc(100% - 36px))',
                padding: '12px 14px',
                borderRadius: 10,
                border: `1px solid ${t.border}`,
                background: t.bgCard || 'rgba(255,255,255,0.98)',
                boxShadow: '0 10px 28px rgba(15,23,42,0.18)',
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div style={{ fontSize: 'var(--cc-sm)', fontWeight: 800, color: t.text, marginBottom: 10 }}>
                ¿En sentido del eje?
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  data-testid="esquema-sentido-eje-si"
                  onClick={() => confirmSentidoEje(true)}
                  style={{
                    flex: 1,
                    height: 34,
                    borderRadius: 8,
                    border: 'none',
                    background: t.primary,
                    color: '#fff',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  Sí
                </button>
                <button
                  type="button"
                  data-testid="esquema-sentido-eje-no"
                  onClick={() => confirmSentidoEje(false)}
                  style={{
                    flex: 1,
                    height: 34,
                    borderRadius: 8,
                    border: `1px solid ${t.border}`,
                    background: t.bg || '#fff',
                    color: t.text,
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  No
                </button>
              </div>
            </div>
          ) : null}
          {!huellaMode && (tool === 'unir-nodos' || joinSeq.length > 0) ? (
            <JoinSeqPanel
              t={t}
              seq={joinSeq}
              onChange={setJoinSequence}
              onFinish={finishJoinCircuit}
              onAppendNum={tryAppendJoinNum}
            />
          ) : null}
          {!huellaMode && libOpen ? (
            <BibliotecaPanel
              t={t}
              ui={ui}
              contratoId={contratoId}
              items={libItems}
              notice={libNotice}
              canSaveSelection={selectedIds.some((id) => {
                const o = objectsRef.current.find((x) => x.id === id)
                return o && o.type !== 'image'
              })}
              onClose={() => setLibOpen(false)}
              onSaveSelection={saveSelectionToLibrary}
              onInsert={beginInsertLibraryItem}
              onDelete={(id) => {
                setLibItems(deleteLibraryItem(contratoId, id))
              }}
            />
          ) : null}
          {!huellaMode && canvasHint && !despiecePopupOpen ? (
            <div
              data-testid="esquema-canvas-hint"
              style={{
                position: 'absolute',
                top: 52,
                right: 18,
                left: 'auto',
                bottom: 'auto',
                zIndex: 5,
                maxWidth: 'min(320px, calc(100% - 36px))',
                padding: '6px 10px',
                borderRadius: 8,
                background: ui.hudBg,
                border: `1px solid ${t.border}`,
                fontSize: 'var(--cc-caption)',
                fontWeight: 700,
                color: t.text,
                boxShadow: '0 4px 14px rgba(15,23,42,0.12)',
              }}
            >
              {canvasHint}
            </div>
          ) : null}
            </div>
            {huellaMode ? (
              <div
                data-testid="esquema-command-bar"
                style={{
                  flexShrink: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  minHeight: 34,
                  padding: '4px 12px 4px 52px',
                  borderTop: `1px solid ${t.border}`,
                  background: t.bgCard || '#fff',
                  color: t.text,
                  flexWrap: 'wrap',
                }}
              >
                <span
                  style={{
                    fontSize: 'var(--cc-caption)',
                    fontWeight: 800,
                    letterSpacing: '0.06em',
                    color: t.textMuted,
                    flexShrink: 0,
                  }}
                >
                  CMD
                </span>
                <div
                  data-testid="esquema-canvas-hint"
                  style={{
                    flex: 1,
                    minWidth: 120,
                    fontSize: 'var(--cc-caption)',
                    fontWeight: 800,
                    color: canvasHint ? (t.primary || '#0077B6') : t.textMuted,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                  title={canvasHint || ''}
                >
                  {canvasHint || 'Listo'}
                </div>
                {sidebarCollapsed ? (
                  <div
                    data-testid="esquema-cursor-coords"
                    style={{
                      flexShrink: 0,
                      fontSize: 'var(--cc-caption)',
                      fontWeight: 700,
                      color: t.text,
                      fontVariantNumeric: 'tabular-nums',
                      lineHeight: 1.25,
                      maxWidth: '100%',
                    }}
                  >
                    N {cursorCoords?.norte != null && Number.isFinite(cursorCoords.norte)
                      ? cursorCoords.norte.toFixed(3) : '—'}
                    {' · '}
                    E {cursorCoords?.este != null && Number.isFinite(cursorCoords.este)
                      ? cursorCoords.este.toFixed(3) : '—'}
                    <span style={{ color: t.textMuted, marginLeft: 8 }}>
                      Lat {cursorCoords?.lat != null && Number.isFinite(cursorCoords.lat)
                        ? cursorCoords.lat.toFixed(5) : '—'}
                      {' · '}
                      Lng {cursorCoords?.lng != null && Number.isFinite(cursorCoords.lng)
                        ? cursorCoords.lng.toFixed(5) : '—'}
                    </span>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        {isPhoneLayout ? (
          <EsquemaPhoneBottomSheet
            t={t}
            title="Paneles"
            snap={phoneSheetSnap}
            onSnapChange={setPhoneSheetSnap}
            viewportH={viewport.height || (typeof window !== 'undefined' ? window.innerHeight : 640)}
          >
            <div
              data-testid="esquema-phone-panels"
              style={{
                display: 'flex',
                flexDirection: 'column',
                minHeight: 0,
                background: ui?.wrap || t.bgMuted || '#f8fafc',
              }}
            >
              <div
                data-testid="esquema-coords-tool-block"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                  padding: '8px 10px 4px',
                }}
              >
                <CursorCoordsPanel t={t} coords={cursorCoords} embedded />
                <DibujoTipoCompactPanel
                  t={t}
                  tipo={effectiveDibujoTipo}
                  referenciasCount={huellaMode ? referenciasCount : 0}
                  embedded
                  onTipoChange={(next) => {
                    setSentidoEjePrompt(false)
                    pendingDrawRowsRef.current = null
                    poligonoSentidoEjeRef.current = false
                    setEffectiveDibujoTipo(next)
                  }}
                  onDibujar={() => requestDrawFromCoords(coordRows)}
                />
              </div>
              <EsquemaSidebarSection
                t={t}
                id="propiedades"
                title="Propiedades"
                open={sectionPropsOpen}
                onToggle={setSectionPropsOpen}
                badge={selectedObj || selectedSolidIds.length === 1 ? '1' : null}
              >
                {selectedObj && selectedObj.type !== 'image' ? (
                  <PropiedadesPanel
                    t={t}
                    ui={ui}
                    obj={selectedObj}
                    selectMode={tool === 'seleccion' ? selectMode : null}
                    onSelectMode={setSelectMode}
                    scaleLocked={isScaleLockedBloque(selectedObj) && (huellaMode || mapActive)}
                    measureW={measureW}
                    measureH={measureH}
                    onMeasureW={setMeasureW}
                    onMeasureH={setMeasureH}
                    onApplyDims={(w, h) => applyMeasureToSelected(w, h)}
                    onColor={applySelectedColor}
                    onWidth={applySelectedWidth}
                    onLineStyle={applySelectedLineStyle}
                    onFontSize={applyFontSize}
                    onRotationDeg={applyRotationDeg}
                    solid={selectedSolidIds.length === 1
                      ? solids3d.find((s) => s.id === selectedSolidIds[0])
                      : solidForSourceEntity(solids3d, selectedObj.id)}
                    onApplyExtrude={applyExtrudeToSolid}
                    embedded
                  />
                ) : !selectedObj && selectedSolidIds.length === 1 ? (
                  <SolidPropiedadesPanel
                    t={t}
                    ui={ui}
                    solid={solids3d.find((s) => s.id === selectedSolidIds[0])}
                    onColor={(c) => applySolidColor(selectedSolidIds[0], c)}
                    onTexture={(tid) => applySolidTexture(selectedSolidIds[0], tid)}
                    onApplyExtrude={applyExtrudeToSolid}
                    embedded
                  />
                ) : selectedIds.length > 1 ? (
                  <div style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: `1px solid ${t.border}`,
                    background: t.bg || '#fff',
                    fontSize: 'var(--cc-caption)',
                    fontWeight: 700,
                    color: t.text,
                  }}
                  >
                    {selectedIds.length} entidades seleccionadas
                  </div>
                ) : (
                  <div style={{ fontSize: 'var(--cc-caption)', color: t.textMuted, padding: '4px 2px' }}>
                    Seleccione una entidad o sólido para ver sus propiedades.
                  </div>
                )}
              </EsquemaSidebarSection>

              {mode3d && solevarPrompt ? (
                <EsquemaSidebarSection
                  t={t}
                  id="solevar"
                  title="Solevar"
                  open={sectionSolevarOpen}
                  onToggle={setSectionSolevarOpen}
                  badge={String((solevarPrompt.rows || []).length || '')}
                >
                  <Esquema3dSolevarPanel
                    t={t}
                    ui={ui}
                    mode={solevarPrompt.mode}
                    rows={solevarPrompt.rows || []}
                    onHoverEntity={(id) => {
                      setSolevarHoverId(id)
                      setPanTick((n) => n + 1)
                    }}
                    onCancel={closeSolevarPanel}
                    onConfirm={confirmSolevar3d}
                  />
                </EsquemaSidebarSection>
              ) : null}

              {despiecePanelOpen ? (
                <EsquemaSidebarSection
                  t={t}
                  id="despiece"
                  title="Cuadro de despiece"
                  open={sectionDespieceOpen}
                  onToggle={setSectionDespieceOpen}
                  badge={(despieceSchedules || []).length || null}
                >
                  <EsquemaDespiecePanel
                    t={t}
                    ui={ui}
                    phoneFullscreenPopups={isPhoneLayout}
                    allowDibujarParrilla={allowDibujarParrilla}
                    onDibujarParrilla={beginDibujarParrilla}
                    allowTomarDibujo={allowTomarDibujo}
                    onTomarDelDibujo={beginTomarDelDibujo}
                    tomarDibujoPayload={tomarDibujoPayload}
                    contratoId={contratoId}
                    schedules={despieceSchedules}
                    activeId={activeDespieceId}
                    onPopupOpenChange={(open) => {
                      setDespiecePopupOpen(!!open)
                      if (open) setToolHint('')
                    }}
                    selectedPolyline={
                      (() => {
                        const id = selectedIds?.[0] || selectedId
                        const o = objectsRef.current.find((x) => x.id === id)
                        return (o?.type === 'polilinea' || o?.type === 'stroke') && o?.points ? o : null
                      })()
                    }
                    onActiveId={setActiveDespieceId}
                    onChangeSchedules={(next) => {
                      setDespieceSchedules(next)
                      despieceSchedulesRef.current = next
                      setDirty(true)
                    }}
                  />
                </EsquemaSidebarSection>
              ) : null}

              {mode3d ? (
                <EsquemaSidebarSection
                  t={t}
                  id="calculo"
                  title="Cálculo de volúmenes"
                  open={sectionCalcOpen}
                  onToggle={setSectionCalcOpen}
                  badge={(volumeCalcs || []).length || null}
                >
                  {calcPanelOpen ? (
                    <Esquema3dCalcPanel
                      t={t}
                      ui={ui}
                      open
                      embedded
                      phoneFullscreenPopups={isPhoneLayout}
                      onClose={() => setCalcPanelOpen(false)}
                      calcs={volumeCalcs}
                      activeCalcId={activeCalcId}
                      onActiveCalcId={setActiveCalcId}
                      onCreateCalc={(c) => {
                        setVolumeCalcs((prev) => [...prev, c])
                        setActiveCalcId(c.id)
                        setDirty(true)
                      }}
                      onRenameCalc={(id, nombre) => {
                        setVolumeCalcs((prev) => prev.map((c) => (c.id === id ? { ...c, nombre } : c)))
                        setDirty(true)
                      }}
                      onDeleteCalc={(id) => {
                        setVolumeCalcs((prev) => {
                          const next = prev.filter((c) => c.id !== id)
                          if (activeCalcId === id) setActiveCalcId(next[0]?.id || null)
                          return next
                        })
                        setDirty(true)
                      }}
                      onAddLine={(calcId, line) => {
                        setVolumeCalcs((prev) => prev.map((c) => (
                          c.id === calcId ? { ...c, lines: [...(c.lines || []), line] } : c
                        )))
                        setDirty(true)
                      }}
                      onUpdateLine={(calcId, lineId, patch) => {
                        setVolumeCalcs((prev) => prev.map((c) => {
                          if (c.id !== calcId) return c
                          return {
                            ...c,
                            lines: (c.lines || []).map((l) => (l.id === lineId ? { ...l, ...patch } : l)),
                          }
                        }))
                        setDirty(true)
                      }}
                      onRemoveLine={(calcId, lineId) => {
                        setVolumeCalcs((prev) => prev.map((c) => (
                          c.id === calcId
                            ? { ...c, lines: (c.lines || []).filter((l) => l.id !== lineId) }
                            : c
                        )))
                        setDirty(true)
                      }}
                      solids={solids3d}
                      selectedSolidIds={selectedSolidIds}
                      highlightedSolidId={calcHoverSolidId || selectedSolidIds[0] || null}
                      onHoverSolid={(solidId) => setCalcHoverSolidId(solidId || null)}
                      onHighlightSolid={(solidId) => {
                        if (!solidId) {
                          setCalcHoverSolidId(null)
                          return
                        }
                        setCalcHoverSolidId(solidId)
                        const s = (solids3dRef.current || []).find((x) => x.id === solidId)
                        if (s) selectSolidAndSource(s)
                        else selectSolid3d(solidId)
                        setToolHint(`Sólido del cálculo · ${Number(solidVolumeM3(s) || 0).toFixed(2)} m³`)
                      }}
                      onHint={setToolHint}
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => { setCalcPanelOpen(true); setSectionCalcOpen(true) }}
                      style={{
                        ...ghost(t),
                        fontSize: 'var(--cc-caption)',
                        fontWeight: 700,
                        padding: '8px 10px',
                      }}
                    >
                      Abrir cálculo de volúmenes
                    </button>
                  )}
                </EsquemaSidebarSection>
              ) : null}

              {coordPanelOpen ? (
                <EsquemaSidebarSection
                  t={t}
                  id="coordenadas"
                  title="Coordenadas"
                  open={sectionCoordsOpen}
                  onToggle={setSectionCoordsOpen}
                >
                  <CoordsPanel
                    t={t}
                    rows={coordRows}
                    fileRef={coordFileRef}
                    embedded
                    pickFromMapActive={pickNodoFromMap}
                    onTogglePickFromMap={togglePickNodoFromMap}
                    selectedNodeNums={selectedNodeNums}
                    onToggleNodeNum={(num, opts) => selectNodesByNums([num], opts)}
                    onClose={() => {
                      setPickNodoFromMap(false)
                      setCoordPanelOpen(false)
                      setToolHint('')
                    }}
                    onRowsChange={(next) => setCoordRows(renumberCoordRows(next))}
                    onImport={async (file) => {
                      try {
                        const parsed = await parseCoordFile(file)
                        const numbered = renumberCoordRows(parsed)
                        setCoordRows(numbered)
                        requestDrawFromCoords(numbered)
                      } catch (err) {
                        window.alert(err?.message || 'No se pudo leer el archivo')
                      }
                    }}
                  />
                </EsquemaSidebarSection>
              ) : null}
            </div>
          </EsquemaPhoneBottomSheet>
        ) : null}
        </div>
        {libNamePrompt && (
          <div
            style={{
              position: 'absolute', inset: 0, zIndex: 22,
              background: t.overlay || ui.overlay,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="cc-esquema-lib-name"
              style={{
                width: 400,
                borderRadius: 14,
                overflow: 'hidden',
                background: t.bgCard || '#fff',
                border: `1px solid ${t.border}`,
                boxShadow: t.shadow || '0 12px 32px rgba(15,23,42,0.2)',
                color: t.text,
              }}
            >
              <CcModalBrandHeader theme={t} />
              <div style={{
                padding: '12px 16px 8px',
                borderBottom: `1px solid ${t.border}`,
                background: `color-mix(in srgb, ${t.primary || '#0077B6'} 14%, ${t.bgCard || '#fff'})`,
              }}>
                <div id="cc-esquema-lib-name" style={{ fontWeight: 800, color: t.primary || '#0077B6', fontSize: 'var(--cc-sm)' }}>
                  Guardar bloque en la biblioteca
                </div>
              </div>
              <div style={{ padding: 16 }}>
                {libNamePrompt.preview ? (
                  <div style={{
                    display: 'flex', justifyContent: 'center', marginBottom: 12,
                    border: `1px solid ${t.sheetGridBorder || '#94a3b8'}`,
                    background: ui.previewBg, borderRadius: 4, padding: 8,
                  }}>
                    <img src={libNamePrompt.preview} alt="Vista previa del bloque" width={96} height={96} />
                  </div>
                ) : null}
                <label style={{ display: 'block', fontSize: 'var(--cc-caption)', fontWeight: 700, color: t.textMuted, marginBottom: 6 }}>
                  Nombre
                  <input
                    autoFocus
                    value={libNamePrompt.nombre}
                    onChange={(e) => setLibNamePrompt({ ...libNamePrompt, nombre: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        confirmLibraryName()
                      }
                    }}
                    style={{
                      display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 4,
                      padding: '8px 10px', borderRadius: 8, border: `1px solid ${t.border}`,
                      fontSize: 'var(--cc-sm)', color: t.text, background: t.inputBg || t.bg || '#fff',
                    }}
                  />
                </label>
                {Number(libNamePrompt.ancho_m) > 0 || Number(libNamePrompt.alto_m) > 0 ? (
                  <div style={{ fontSize: 'var(--cc-caption)', color: t.textMuted, marginTop: 8 }}>
                    Dimensiones:{' '}
                    <strong style={{ color: t.text }}>
                      {(Number(libNamePrompt.ancho_m) || 0).toFixed(2)} × {(Number(libNamePrompt.alto_m) || 0).toFixed(2)} m
                    </strong>
                  </div>
                ) : null}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
                  <button type="button" style={ghost(t)} onClick={() => setLibNamePrompt(null)}>Cancelar</button>
                  <button type="button" style={primary(t)} onClick={confirmLibraryName}>Guardar</button>
                </div>
              </div>
            </div>
          </div>
        )}
        {extrudePrompt ? (
          <Esquema3dExtrudePopup
            key={extrudePrompt.promptKey
              || `${extrudePrompt.editing ? 'e' : 'n'}-${extrudePrompt.editSolidId || extrudePrompt.entityId}`}
            t={t}
            ui={ui}
            mode={extrudePrompt.mode}
            defaultLengthM={extrudePrompt.defaultLengthM}
            initialCotas={extrudePrompt.initialCotas || null}
            editing={!!extrudePrompt.editing}
            phoneFullscreen={isPhoneLayout}
            onCancel={() => setExtrudePrompt(null)}
            onConfirm={confirmExtrude3d}
          />
        ) : null}
        {!isPhoneLayout && (
          <EsquemaPipeLibraryPopup
            t={t}
            open={pipeLibraryOpen}
            onClose={() => setPipeLibraryOpen(false)}
            onPick={(templateId) => {
              setPipeLibraryOpen(false)
              setPipeParams({ templateId, initialValues: null, editSolidId: null })
            }}
          />
        )}
        {!isPhoneLayout && pipeParams?.templateId ? (
          <EsquemaPipeParamsPopup
            key={`pipe-${pipeParams.templateId}-${pipeParams.editSolidId || 'new'}`}
            t={t}
            templateId={pipeParams.templateId}
            initialValues={pipeParams.initialValues}
            onCancel={() => setPipeParams(null)}
            onConfirm={confirmPipeTemplate}
          />
        ) : null}
        {parrillaSession && !isPhoneLayout && parrillaSession.phase === 'ask-continue' ? (
          <div
            role="dialog"
            aria-modal="true"
            data-testid="esquema-despiece-parrilla-popup"
            style={{
              position: 'absolute',
              top: 58,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 40,
              width: 'min(360px, calc(100% - 24px))',
              pointerEvents: 'auto',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                background: t.bgCard || '#fff',
                border: `1px solid ${t.border}`,
                borderRadius: 12,
                boxShadow: t.shadow || '0 12px 32px rgba(15,23,42,0.2)',
                padding: 14,
              }}
            >
              <div style={{ fontWeight: 800, fontSize: 'var(--cc-body)', color: t.text, marginBottom: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {PARRILLA_MSG.askContinue}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" onClick={cancelParrillaSession} style={ghost(t)}>Cancelar</button>
                <button
                  type="button"
                  data-testid="despiece-parrilla-continue-no"
                  onClick={() => answerParrillaContinue(false)}
                  style={ghost(t)}
                >
                  No
                </button>
                <button
                  type="button"
                  data-testid="despiece-parrilla-continue-yes"
                  onClick={() => answerParrillaContinue(true)}
                  style={primary(t)}
                >
                  Sí
                </button>
              </div>
            </div>
          </div>
        ) : null}
        {aceroSession && !isPhoneLayout && aceroSession.phase === 'cover' ? (
          <div
            role="dialog"
            aria-modal="true"
            data-testid="esquema-acero-cover-popup"
            style={{
              position: 'absolute',
              top: 58,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 45,
              width: 'min(360px, calc(100% - 24px))',
              pointerEvents: 'auto',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                background: t.bgCard || '#fff',
                border: `1px solid ${t.border}`,
                borderRadius: 12,
                boxShadow: t.shadow || '0 12px 32px rgba(15,23,42,0.2)',
                padding: 14,
              }}
            >
              <div style={{ fontWeight: 800, fontSize: 'var(--cc-body)', color: t.text, marginBottom: 10 }}>
                {ACERO_SOLIDO_MSG.coverPrompt}
              </div>
              <input
                value={aceroCoverInput}
                onChange={(e) => setAceroCoverInput(e.target.value)}
                inputMode="decimal"
                data-testid="esquema-acero-cover-input"
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: `1px solid ${t.border}`,
                  marginBottom: 12,
                  fontSize: 'var(--cc-input)',
                }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" onClick={() => { setAceroSession(null); setToolHint('') }} style={ghost(t)}>Cancelar</button>
                <button
                  type="button"
                  data-testid="esquema-acero-cover-ok"
                  onClick={() => applyAceroCover(aceroCoverInput)}
                  style={primary(t)}
                >
                  Aplicar
                </button>
              </div>
            </div>
          </div>
        ) : null}
        {parrillaSession && !isPhoneLayout && parrillaSession.phase === 'touch-start' ? (
          <div
            role="status"
            data-testid="esquema-despiece-parrilla-hint"
            style={{
              position: 'absolute',
              top: 58,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 35,
              pointerEvents: 'none',
              background: t.bgCard || '#fff',
              border: `1px solid ${t.border}`,
              borderRadius: 10,
              boxShadow: t.shadow || '0 8px 20px rgba(15,23,42,0.12)',
              padding: '8px 14px',
              fontWeight: 700,
              fontSize: 'var(--cc-sm)',
              color: t.text,
              whiteSpace: 'nowrap',
            }}
          >
            {PARRILLA_MSG.touchStart}
            <button
              type="button"
              onClick={cancelParrillaSession}
              style={{
                ...ghost(t),
                marginLeft: 10,
                pointerEvents: 'auto',
                padding: '4px 8px',
                fontSize: 'var(--cc-caption)',
              }}
            >
              Cancelar
            </button>
          </div>
        ) : null}
        {closeConfirm ? (
          <EsquemaCloseConfirmPopup
            t={t}
            onCancelar={() => setCloseConfirm(false)}
            onDescartar={() => {
              setCloseConfirm(false)
              closeAfterSaveRef.current = false
              if (resolvedDraftKeyRef.current) {
                void esquemaDraftClear(resolvedDraftKeyRef.current)
              }
              setDirty(false)
              onClose?.()
            }}
            onGuardar={() => {
              setCloseConfirm(false)
              closeAfterSaveRef.current = true
              pedirGuardar()
            }}
          />
        ) : null}
        {draftNotice ? (
          <EsquemaDraftNoticePopup
            t={t}
            title={draftNotice.title}
            message={draftNotice.message}
            confirmLabel={draftNotice.confirmLabel || 'Aceptar'}
            cancelLabel={draftNotice.cancelLabel || null}
            onConfirm={() => {
              const n = draftNotice
              setDraftNotice(null)
              if (n.kind === 'resume' && n.snapshot) {
                applyDraftSnapshot(n.snapshot)
              }
            }}
            onCancel={() => {
              const n = draftNotice
              setDraftNotice(null)
              if (n.kind === 'resume' && resolvedDraftKeyRef.current) {
                void esquemaDraftClear(resolvedDraftKeyRef.current)
              }
            }}
          />
        ) : null}
        {savePrompt && (
          <div
            style={{
              position: 'absolute', inset: 0, zIndex: 20,
              background: t.overlay || ui.overlay,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}
            onClick={() => setSavePrompt(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: 360, padding: 16, borderRadius: 12,
                background: t.bgCard || '#fff', border: `1px solid ${t.border}`,
                boxShadow: '0 12px 32px rgba(15,23,42,0.2)',
              }}
            >
              <div style={{ fontWeight: 800, marginBottom: 10, color: t.text }}>Título del esquema</div>
              <input
                autoFocus
                value={savePrompt.title}
                onChange={(e) => setSavePrompt({ title: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    confirmarGuardar()
                  }
                }}
                placeholder="Ej. Esquema de localización"
                style={{
                  width: '100%', boxSizing: 'border-box', padding: '8px 10px',
                  borderRadius: 8, border: `1px solid ${t.border}`,
                  fontSize: 'var(--cc-sm)', color: t.text, background: t.inputBg || ui.inputBg,
                }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
                <button type="button" style={ghost(t)} onClick={() => setSavePrompt(null)}>Cancelar</button>
                <button type="button" style={primary(t)} onClick={confirmarGuardar}>Guardar</button>
              </div>
            </div>
          </div>
        )}
        {scaleImgPrompt && (
          <div
            style={{
              position: 'absolute', inset: 0, zIndex: 20,
              background: t.overlay || ui.overlay,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="cc-esquema-scale-img"
              style={{
                width: 400, padding: 16, borderRadius: 12,
                background: t.bgCard || '#fff', border: `1px solid ${t.border}`,
                boxShadow: '0 12px 32px rgba(15,23,42,0.2)',
                color: t.text,
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div id="cc-esquema-scale-img" style={{ fontWeight: 800, marginBottom: 8 }}>
                Escalar imagen
              </div>
              <div style={{ fontSize: 'var(--cc-sm)', lineHeight: 1.45, marginBottom: 12, color: t.textMuted }}>
                Indique la distancia real en metros entre los dos puntos seleccionados
                (ej. 4.50). La imagen y los dibujos sobre ella se ajustarán a esa escala.
              </div>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 'var(--cc-caption)', fontWeight: 700 }}>
                Distancia real (m)
                <input
                  type="text"
                  inputMode="decimal"
                  autoFocus
                  placeholder="4.50"
                  value={scaleImgPrompt.meters}
                  onChange={(e) => setScaleImgPrompt({ ...scaleImgPrompt, meters: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      confirmarEscalaImagen()
                    }
                  }}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: `1px solid ${t.border}`,
                    background: t.inputBg || '#fff',
                    color: t.text,
                    fontSize: 'var(--cc-sm)',
                    fontWeight: 700,
                  }}
                />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
                <button
                  type="button"
                  style={ghost(t)}
                  onClick={() => {
                    setScaleImgPrompt(null)
                    scaleImgDraftRef.current = null
                    setScaleImgDraft(null)
                    setToolHint('Clic en 1.er extremo de una distancia conocida sobre la imagen')
                    redraw()
                  }}
                >
                  Cancelar
                </button>
                <button type="button" style={primary(t)} onClick={confirmarEscalaImagen}>
                  Aplicar escala
                </button>
              </div>
            </div>
          </div>
        )}
        {mirrorPrompt && (
          <div
            style={{
              position: 'absolute', inset: 0, zIndex: 20,
              background: t.overlay || ui.overlay,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="cc-esquema-mirror"
              style={{
                width: 380, padding: 16, borderRadius: 12,
                background: t.bgCard || '#fff', border: `1px solid ${t.border}`,
                boxShadow: '0 12px 32px rgba(15,23,42,0.2)',
                color: t.text,
              }}
            >
              <div id="cc-esquema-mirror" style={{ fontWeight: 800, marginBottom: 8 }}>
                Espejo
              </div>
              <div style={{ fontSize: 'var(--cc-sm)', lineHeight: 1.45, marginBottom: 14, color: t.textMuted }}>
                ¿Conservar el objeto original además de la copia reflejada, o dejar solo el resultado del espejo?
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" style={ghost(t)} onClick={() => { setMirrorPrompt(null); mirrorAxisRef.current = null; redraw() }}>
                  Cancelar
                </button>
                <button type="button" style={ghost(t)} onClick={() => applyMirrorDecision(false)}>
                  Solo el espejo
                </button>
                <button type="button" style={primary(t)} onClick={() => applyMirrorDecision(true)}>
                  Conservar original
                </button>
              </div>
            </div>
          </div>
        )}
        {iaPrompt && (
          <div
            style={{
              position: 'absolute', inset: 0, zIndex: 20,
              background: t.overlay || ui.overlay,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}
            onClick={() => { if (!iaBusy) setIaPrompt(null) }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: 420, padding: 16, borderRadius: 12,
                background: t.bgCard || '#fff', border: `1px solid ${t.border}`,
                boxShadow: '0 12px 32px rgba(15,23,42,0.2)',
              }}
            >
              <CcModalBrandHeader theme={t} />
              <div style={{ fontWeight: 800, marginBottom: 6, color: t.text }}>
                {iaHasScene(objectsRef.current) ? 'Ajustar esquema con IA' : 'Dibujar con IA'}
              </div>
              <div style={{ fontSize: 'var(--cc-caption)', color: t.textMuted, marginBottom: 10 }}>
                {iaHasScene(objectsRef.current)
                  ? 'Describa el ajuste. Clara modifica las entidades del lienzo (no genera una imagen).'
                  : 'Describa el esquema. Clara dibuja entidades reales (no una imagen).'}
                {' '}Quedan {iaRemainingHoy(iaUsos)} de {IA_MAX_USOS} consultas hoy.
              </div>
              <textarea
                autoFocus
                rows={4}
                disabled={iaBusy}
                value={iaPrompt.text}
                onChange={(e) => setIaPrompt({ text: e.target.value })}
                placeholder={iaHasScene(objectsRef.current)
                  ? 'Ej. hazla más ancha, agrega una tapa'
                  : 'Ej. caja de 1.2×1.2×2.0 m con tapa'}
                style={{
                  width: '100%', boxSizing: 'border-box', padding: '8px 10px',
                  borderRadius: 8, border: `1px solid ${t.border}`,
                  fontSize: 'var(--cc-sm)', color: t.text, resize: 'vertical',
                  fontFamily: 'inherit', background: t.inputBg || ui.inputBg,
                }}
              />
              {iaError && (
                <div style={{ color: t.danger || '#B91C1C', fontSize: 'var(--cc-caption)', fontWeight: 600, marginTop: 8 }}>{iaError}</div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
                <button type="button" style={ghost(t)} disabled={iaBusy} onClick={() => setIaPrompt(null)}>Cancelar</button>
                <button
                  type="button"
                  style={primary(t)}
                  disabled={iaBusy || !String(iaPrompt.text || '').trim()}
                  onClick={() => void confirmarIa()}
                >
                  {iaBusy ? 'Generando…' : (iaHasScene(objectsRef.current) ? 'Aplicar ajuste' : 'Dibujar')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )

  if (typeof document === 'undefined') return overlay
  return createPortal(overlay, document.body)
}

function entityTypeLabel(type) {
  return ({
    linea: 'Línea',
    flecha: 'Flecha',
    rect: 'Rectángulo',
    elipse: 'Elipse / círculo',
    triangulo: 'Triángulo',
    cota: 'Línea de cota',
    areaLabel: 'Área',
    polilinea: 'Polilínea',
    nodo: 'Nodo',
    stroke: 'Trazo',
    tabla: 'Tabla',
    texto: 'Texto',
    hatchRegion: 'Hatch',
    bloque: 'Bloque',
  })[type] || type
}

function pathLengthWorld(obj) {
  // Perímetro del contorno real (sanitizado; cierra si está closed).
  return closedPathLengthWorld(obj)
}

function isNearCircle(obj) {
  if (!obj || obj.type !== 'elipse') return false
  return Math.abs(Math.abs(obj.x2 - obj.x1) - Math.abs(obj.y2 - obj.y1)) < 3
}

function PropField({ t, label, value, onChange, onCommit, suffix = 'm' }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 'var(--cc-caption)', color: t.textMuted, fontWeight: 600 }}>
      {label}
      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <input
          type="text"
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => onCommit?.()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              onCommit?.()
            }
          }}
          style={{
            width: 88, padding: '4px 6px', borderRadius: 6,
            border: `1px solid ${t.border}`, fontSize: 'var(--cc-caption)',
            color: t.text, background: t.bgCard || '#fff', fontWeight: 700,
          }}
        />
        <span>{suffix}</span>
      </span>
    </label>
  )
}

function DraftPropField({ t, label, suffix, initial, onCommit }) {
  const [raw, setRaw] = useState(String(initial ?? ''))
  useEffect(() => { setRaw(String(initial ?? '')) }, [initial])
  return (
    <PropField
      t={t}
      label={label}
      suffix={suffix}
      value={raw}
      onChange={setRaw}
      onCommit={() => onCommit?.(raw)}
    />
  )
}

function CircleRadioField({ t, diameterMeters, onCommitDiameter }) {
  const [raw, setRaw] = useState(() => {
    const n = Number(diameterMeters)
    return Number.isFinite(n) && n > 0 ? (n / 2).toFixed(3) : ''
  })
  useEffect(() => {
    const n = Number(diameterMeters)
    if (Number.isFinite(n) && n > 0) setRaw((n / 2).toFixed(3))
  }, [diameterMeters])
  return (
    <PropField
      t={t}
      label="Radio"
      value={raw}
      onChange={setRaw}
      onCommit={() => {
        const r = parsePositive(raw)
        if (r == null) return
        onCommitDiameter((r * 2).toFixed(3))
      }}
    />
  )
}

function ArrayPanel({
  t, mode, onMode, rows, cols, dx, dy, count, angle,
  onRows, onCols, onDx, onDy, onCount, onAngle, onApplyRect,
}) {
  const field = (label, value, onChange, suffix) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 'var(--cc-caption)', fontWeight: 700, color: t.textMuted }}>
      {label}
      <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
        <input
          type="text"
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          style={{
            width: 52, padding: '3px 5px', borderRadius: 6,
            border: `1px solid ${t.border}`, fontSize: 'var(--cc-caption)', fontWeight: 700,
            color: t.text, background: t.bgCard || '#fff',
          }}
        />
        {suffix ? <span>{suffix}</span> : null}
      </span>
    </label>
  )
  return (
    <span style={{ display: 'inline-flex', alignItems: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
      <SelectModeRadios
        t={t}
        value={mode}
        onChange={onMode}
        compact
        name="cc-esquema-array-mode"
        ariaLabel="Tipo de matriz"
        options={[
          { id: 'rect', label: 'Rectangular' },
          { id: 'polar', label: 'Polar' },
        ]}
      />
      {mode === 'rect' ? (
        <>
          {field('Filas', rows, onRows)}
          {field('Columnas', cols, onCols)}
          {field('ΔX', dx, onDx, 'm')}
          {field('ΔY', dy, onDy, 'm')}
          <button type="button" style={primary(t)} onClick={onApplyRect}>Aplicar</button>
        </>
      ) : (
        <>
          {field('Copias', count, onCount)}
          {field('Ángulo', angle, onAngle, '°')}
        </>
      )}
    </span>
  )
}

function SelectModeRadios({
  t, value, onChange, compact = false,
  options = [{ id: 'mover', label: 'Mover' }, { id: 'dimensionar', label: 'Dimensionar' }],
  name = 'cc-esquema-select-mode',
  ariaLabel = 'Modo de selección',
}) {
  const opt = (id, label) => {
    const active = value === id
    return (
      <label
        key={id}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 5,
          padding: compact ? '3px 8px' : '4px 10px',
          borderRadius: 7,
          border: `1px solid ${active ? t.primary : t.border}`,
          background: active ? `${t.primary}18` : (t.inputBg || t.bgCard),
          color: active ? t.primary : t.text,
          fontSize: 'var(--cc-caption)',
          fontWeight: 700,
          cursor: 'pointer',
          userSelect: 'none',
        }}
      >
        <input
          type="radio"
          name={name}
          value={id}
          checked={active}
          onChange={() => onChange(id)}
          style={{ margin: 0 }}
        />
        {label}
      </label>
    )
  }
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
    >
      {options.map((o) => opt(o.id, o.label))}
    </div>
  )
}

function CursorCoordsPanel({ t, coords, embedded = false }) {
  const body = (
    <>
      <div style={{ color: t.textMuted, fontSize: 'var(--cc-caption)', letterSpacing: '0.04em', marginBottom: 2 }}>
        COORDENADAS
      </div>
      <div>
        N {coords?.norte != null && Number.isFinite(coords.norte)
          ? coords.norte.toFixed(3)
          : '—'}
        {' · '}
        E {coords?.este != null && Number.isFinite(coords.este)
          ? coords.este.toFixed(3)
          : '—'}
      </div>
      <div style={{ fontWeight: 600, color: t.textMuted }}>
        Lat {coords?.lat != null && Number.isFinite(coords.lat)
          ? coords.lat.toFixed(6)
          : '—'}
        {' · '}
        Lng {coords?.lng != null && Number.isFinite(coords.lng)
          ? coords.lng.toFixed(6)
          : '—'}
      </div>
    </>
  )
  if (embedded) {
    return (
      <div
        data-testid="esquema-cursor-coords"
        style={{
          padding: '8px 10px',
          borderRadius: 10,
          border: `1px solid ${t.border}`,
          background: t.bg || '#fff',
          fontSize: 'var(--cc-caption)',
          fontWeight: 700,
          color: t.text,
          lineHeight: 1.35,
          fontVariantNumeric: 'tabular-nums',
          boxSizing: 'border-box',
        }}
      >
        {body}
      </div>
    )
  }
  return (
    <div
      data-testid="esquema-cursor-coords"
      style={{
        position: 'absolute',
        right: 18,
        bottom: 18,
        zIndex: 6,
        maxWidth: 'min(280px, calc(100% - 36px))',
        padding: '7px 10px',
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bgCard || 'rgba(255,255,255,0.96)',
        boxShadow: '0 6px 18px rgba(15,23,42,0.14)',
        fontSize: 'var(--cc-caption)',
        fontWeight: 700,
        color: t.text,
        lineHeight: 1.35,
        pointerEvents: 'none',
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {body}
    </div>
  )
}

function ItemDescChip({ t, label, descripcion }) {
  const [open, setOpen] = useState(false)
  const desc = String(descripcion || '').trim()
  return (
    <span
      data-testid="sicoe-dibujo-ref-item-chip"
      title={desc || undefined}
      onMouseEnter={() => { if (desc) setOpen(true) }}
      onMouseLeave={() => setOpen(false)}
      onClick={(e) => {
        if (!desc) return
        e.preventDefault()
        e.stopPropagation()
        setOpen((v) => !v)
      }}
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        padding: '2px 7px',
        borderRadius: 6,
        border: `1px solid ${t.border}`,
        background: t.bgMuted || 'rgba(100,116,139,0.08)',
        fontWeight: 700,
        cursor: desc ? 'help' : 'default',
        userSelect: 'none',
      }}
    >
      {label}
      {open && desc ? (
        <CcTipChrome
          variant="help"
          data-testid="sicoe-dibujo-ref-item-tooltip"
          style={{
            position: 'absolute',
            left: 0,
            bottom: 'calc(100% + 6px)',
            zIndex: 20,
            minWidth: 140,
            maxWidth: 240,
            pointerEvents: 'none',
          }}
        >
          {desc}
        </CcTipChrome>
      ) : null}
    </span>
  )
}

function ReferenciaPanel({ t, refInfo, onClose, embedded = false }) {
  if (!refInfo) return null
  const items = Array.isArray(refInfo.items) ? refInfo.items : []
  const descByItem = descByItemFromRef(refInfo)
  const registros = Array.isArray(refInfo.registros) ? refInfo.registros : []
  return (
    <div
      data-testid="sicoe-dibujo-ref-panel"
      style={embedded ? {
        position: 'relative',
        width: '100%',
        padding: '10px 12px',
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bg || '#fff',
        color: t.text,
        boxSizing: 'border-box',
      } : {
        position: 'fixed',
        top: 64,
        right: 12,
        zIndex: SICOE_HERRAMIENTA_POPUP_Z + 80,
        width: 'min(300px, calc(100vw - 24px))',
        maxHeight: 'min(70vh, 420px)',
        overflow: 'auto',
        background: t.bgCard || 'rgba(255,255,255,0.97)',
        border: `1px solid ${t.border}`,
        borderRadius: 12,
        boxShadow: '0 12px 32px rgba(15,23,42,0.22)',
        padding: '12px 14px',
        color: t.text,
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
        <div>
          <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 700, color: t.textMuted, letterSpacing: '0.04em' }}>
            REFERENCIA
          </div>
          <div style={{ fontSize: 'var(--cc-sm)', fontWeight: 800, marginTop: 2 }}>
            Reporte #{refInfo.numero_reporte ?? refInfo.reporte_id ?? '—'}
          </div>
        </div>
        <button
          type="button"
          aria-label="Cerrar propiedades"
          onClick={onClose}
          style={{
            background: 'transparent',
            border: `1px solid ${t.border}`,
            borderRadius: 8,
            width: 32,
            height: 32,
            cursor: 'pointer',
            color: t.text,
            fontWeight: 800,
          }}
        >
          ×
        </button>
      </div>
      <div style={{ marginTop: 12, fontSize: 'var(--cc-caption)' }}>
        <div style={{ fontWeight: 700, color: t.textMuted, marginBottom: 6 }}>Ítems</div>
        {items.length ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {items.map((it) => {
              const num = String(it)
              return (
                <ItemDescChip
                  key={num}
                  t={t}
                  label={num}
                  descripcion={descByItem[num]}
                />
              )
            })}
          </div>
        ) : (
          <div style={{ fontWeight: 600 }}>—</div>
        )}
      </div>
      <div style={{ marginTop: 12, fontSize: 'var(--cc-caption)' }}>
        <div style={{ fontWeight: 700, color: t.textMuted, marginBottom: 4 }}>Valor del reporte</div>
        <div style={{ fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
          {formatCOP(Number(refInfo.costo_directo) || 0)}
        </div>
      </div>
      <div style={{ marginTop: 12, fontSize: 'var(--cc-caption)' }} data-testid="sicoe-dibujo-ref-registros">
        <div style={{ fontWeight: 700, color: t.textMuted, marginBottom: 6 }}>Registros</div>
        {registros.length ? (
          <ul style={{
            listStyle: 'none',
            margin: 0,
            padding: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
          >
            {registros.map((reg, idx) => {
              const num = reg?.numero_registro ?? '—'
              const item = reg?.item_numero || '—'
              const desc = reg?.item_descripcion || descByItem[String(item)] || ''
              return (
                <li
                  key={`${num}-${item}-${idx}`}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    padding: '5px 8px',
                    borderRadius: 8,
                    background: t.bgMuted || 'rgba(100,116,139,0.08)',
                    border: `1px solid ${t.border}`,
                    fontWeight: 600,
                    lineHeight: 1.3,
                  }}
                >
                  <span>Reg. #{num}</span>
                  <ItemDescChip t={t} label={item} descripcion={desc} />
                </li>
              )
            })}
          </ul>
        ) : (
          <div style={{ fontWeight: 600, color: t.textMuted }}>—</div>
        )}
      </div>
      <div style={{ marginTop: 12, fontSize: 'var(--cc-caption)', color: t.textMuted, lineHeight: 1.35 }}>
        Solo lectura · no modifica su dibujo en curso
      </div>
    </div>
  )
}

function MapaPropiedadesPanel({
  t,
  basemap,
  opacity,
  error,
  pickInfo,
  printAreaSelecting,
  contextHint,
  dodgeCoords = false,
  besideCoords = false,
  besideWidth = 460,
  embedded = false,
  onBasemap,
  onOpacity,
  onClose,
  onRemove,
}) {
  // Coordenadas / panel compacto (top-left): si cabe, este panel va a su derecha;
  // en pantallas angostas, arriba-derecha para verse completo sin montarse.
  const leftPanelWidth = Math.max(180, Number(besideWidth) || 460)
  const gap = 12
  const mapPanelWidth = 240
  const besideLeft = 18 + leftPanelWidth + gap
  const viewportW = typeof window !== 'undefined' ? (window.innerWidth || 1200) : 1200
  const fitsBeside = besideCoords && (besideLeft + mapPanelWidth + 18) <= viewportW
  let anchor
  if (embedded) {
    anchor = null
  } else if (dodgeCoords) {
    anchor = { left: 18, bottom: 18, top: 'auto', right: 'auto' }
  } else if (besideCoords && fitsBeside) {
    anchor = { left: besideLeft, top: 18, bottom: 'auto', right: 'auto' }
  } else if (besideCoords) {
    anchor = { right: 18, top: 18, bottom: 'auto', left: 'auto' }
  } else {
    anchor = { left: 18, top: 18, bottom: 'auto', right: 'auto' }
  }

  return (
    <div
      data-testid="esquema-mapa-props"
      style={embedded ? {
        position: 'relative',
        width: '100%',
        padding: '10px 12px',
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bg || '#fff',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        boxSizing: 'border-box',
      } : {
        position: 'absolute',
        ...anchor,
        zIndex: 6,
        width: mapPanelWidth,
        maxWidth: 'calc(100% - 36px)',
        padding: '10px 12px',
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bgCard || 'rgba(255,255,255,0.96)',
        boxShadow: '0 8px 24px rgba(15,23,42,0.14)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 800, color: t.text, letterSpacing: 0.02 }}>
          Propiedades · Mapa
        </div>
        <button
          type="button"
          title="Cerrar panel"
          aria-label="Cerrar panel de propiedades del mapa"
          onClick={onClose}
          style={{
            ...ghost(t),
            padding: 0,
            width: 26,
            height: 26,
            minWidth: 26,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 'var(--cc-body)',
            fontWeight: 700,
            lineHeight: 1,
            color: t.textMuted || t.text,
          }}
        >
          ×
        </button>
      </div>
      <div style={{ fontSize: 'var(--cc-caption)', color: t.textMuted, lineHeight: 1.35 }}>
        {printAreaSelecting
          ? 'Arrastre el área de impresión sobre el mapa'
          : (contextHint || 'Paneo para mover o consultar PK / abscisa')}
      </div>
      <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 700, color: t.textMuted }}>Capa</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {SICOE_MAPA_VISTAS_CALLE.map((vista) => (
          <button
            key={vista}
            type="button"
            title={sicoeBasemapLabel(vista)}
            onClick={() => onBasemap?.(vista)}
            style={{
              ...ghost(t),
              padding: '4px 8px',
              fontSize: 'var(--cc-caption)',
              fontWeight: 700,
              background: basemap === vista ? `${t.primary}22` : 'transparent',
              color: basemap === vista ? (t.primary || '#0077B6') : t.text,
              borderColor: basemap === vista ? (t.primary || '#0077B6') : t.border,
            }}
          >
            {sicoeBasemapLabel(vista)}
          </button>
        ))}
      </div>
      <label style={{
        display: 'flex', flexDirection: 'column', gap: 4,
        fontSize: 'var(--cc-caption)', color: t.textMuted, fontWeight: 600,
      }}>
        <span style={{ display: 'flex', justifyContent: 'space-between' }}>
          Opacidad
          <span style={{ color: t.text }}>{Math.round((opacity ?? 0) * 100)}%</span>
        </span>
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round((opacity ?? 0) * 100)}
          onChange={(e) => onOpacity?.(Math.max(0, Math.min(1, Number(e.target.value) / 100)))}
          style={{ width: '100%', accentColor: t.primary || '#0077B6' }}
          aria-label="Opacidad del mapa de fondo"
        />
      </label>
      {pickInfo ? (
        <div style={{
          fontSize: 'var(--cc-caption)', lineHeight: 1.4, color: t.text,
          padding: '6px 8px', borderRadius: 8,
          background: `${t.primary || '#0077B6'}14`,
          border: `1px solid ${t.border}`,
        }}>
          <div><b>PK</b> {pickInfo.pkId || '—'}</div>
          <div><b>Abscisa</b> {pickInfo.abscisa || '—'}</div>
        </div>
      ) : (
        <div style={{ fontSize: 'var(--cc-caption)', color: t.textMuted }}>
          Clic en un polígono (modo Paneo) para ver PK y abscisa.
        </div>
      )}
      {error ? (
        <div style={{ fontSize: 'var(--cc-caption)', color: t.danger || '#b91c1c', fontWeight: 600 }}>{error}</div>
      ) : null}
      <button type="button" style={{ ...ghost(t), fontSize: 'var(--cc-caption)', marginTop: 2 }} onClick={onRemove}>
        Quitar mapa
      </button>
    </div>
  )
}

function SolidPropiedadesPanel({ t, ui, solid, embedded = false, onColor, onTexture, onApplyExtrude }) {
  if (!solid || solid.type !== 'solid3d') return null
  const params = solid.extrudeParams || solid.booleanMeta?.replay?.baseSolid?.extrudeParams || {}
  const z0 = params.cotaInferior
  const z1 = params.cotaSuperior
  const colorVal = String(solid.color || '#0f766e')
  const texId = normalizeSolidTextureId(solid.textureId) || SOLID_TEXTURE_NONE
  const vol = solidVolumeM3(solid)
  const canEdit = solidCanEditExtrusion(solid) && typeof onApplyExtrude === 'function'
  const extrudeMode = (params.lengthM != null && Number(params.lengthM) > 0) ? 'length' : 'cotas'
  return (
    <div
      data-testid="esquema-solid-props"
      style={embedded ? {
        position: 'relative',
        width: '100%',
        padding: '10px 12px',
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bg || '#fff',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        boxSizing: 'border-box',
      } : {
        position: 'absolute',
        top: 18,
        left: 18,
        zIndex: 12,
        width: 220,
        padding: '10px 12px',
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bgCard || 'rgba(255,255,255,0.96)',
        boxShadow: '0 8px 24px rgba(15,23,42,0.14)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 800, color: t.text, letterSpacing: 0.02 }}>
        Propiedades · Sólido 3D
      </div>
      <div style={{ fontSize: 'var(--cc-caption)', color: t.text, fontWeight: 700 }}>
        V = {formatVolumeM3(vol)}
      </div>
      {canEdit ? (
        <EsquemaSolidExtrudeFields
          key={`extrude-${solid.id}-${z1}-${z0}-${params.lengthM}`}
          t={t}
          ui={ui}
          mode={extrudeMode}
          initialCotas={extrudeMode === 'cotas' ? initialCotasFromSolid({ extrudeParams: params }) : null}
          defaultLengthM={extrudeMode === 'length' ? Number(params.lengthM) : null}
          onApply={(values, setError) => onApplyExtrude(solid.id, values, setError)}
        />
      ) : Number.isFinite(Number(z1)) && Number.isFinite(Number(z0)) ? (
        <div style={{ fontSize: 'var(--cc-caption)', color: ui?.muted || t.textMuted, lineHeight: 1.4 }}>
          Cota superior {Number(z1).toFixed(2)} m
          <br />
          Cota inferior {Number(z0).toFixed(2)} m
        </div>
      ) : Number.isFinite(Number(params.lengthM)) ? (
        <div style={{ fontSize: 'var(--cc-caption)', color: ui?.muted || t.textMuted }}>
          Longitud {Number(params.lengthM).toFixed(2)} m
        </div>
      ) : null}
      {typeof onColor === 'function' ? (
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--cc-caption)', color: ui?.muted || t.textMuted, fontWeight: 600 }}>
          Color del sólido
          <input
            type="color"
            data-testid="esquema-solid-color"
            value={/^#[0-9a-fA-F]{6}$/.test(colorVal) ? colorVal : '#0f766e'}
            onChange={(e) => onColor(e.target.value)}
          />
        </label>
      ) : null}
      {typeof onTexture === 'function' ? (
        <div data-testid="esquema-solid-texture" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 'var(--cc-caption)', color: ui?.muted || t.textMuted, fontWeight: 700 }}>
            Textura
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
            {SOLID_TEXTURE_CATALOG.map((tex) => {
              const active = texId === tex.id || (!solid.textureId && tex.id === SOLID_TEXTURE_NONE)
              const thumb = tex.id !== SOLID_TEXTURE_NONE
                ? solidTextureThumbnailDataUrl(tex.id, colorVal, 40)
                : null
              return (
                <button
                  key={tex.id}
                  type="button"
                  data-testid={`esquema-texture-${tex.id}`}
                  title={tex.label}
                  onClick={() => onTexture(tex.id === SOLID_TEXTURE_NONE ? null : tex.id)}
                  style={{
                    border: `1.5px solid ${active ? (t.primary || '#0f766e') : t.border}`,
                    borderRadius: 8,
                    padding: 4,
                    background: active ? `${t.primary || '#0f766e'}14` : (t.bg || '#fff'),
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 3,
                    minHeight: 52,
                  }}
                >
                  <span style={{
                    width: 36, height: 24, borderRadius: 4, border: `1px solid ${t.border}`,
                    background: thumb ? `center / cover no-repeat url(${thumb})` : colorVal,
                    display: 'block',
                  }} />
                  <span style={{ fontSize: 'var(--cc-caption)', fontWeight: 700, color: t.text, lineHeight: 1.1, textAlign: 'center' }}>
                    {tex.label}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function PropiedadesPanel({
  t, ui, obj, measureW, measureH, onMeasureW, onMeasureH, onApplyDims, onColor, onWidth,
  onLineStyle, onFontSize, onRotationDeg, selectMode, onSelectMode, scaleLocked = false,
  embedded = false, solid = null, onApplyExtrude = null,
}) {
  const isShape = SHAPE_TOOLS.has(obj.type)
  const isBox = BOX_TOOLS.has(obj.type)
  const circle = isNearCircle(obj)
  const pathLen = PATH_TYPES.has(obj.type) ? formatMeters(pathLengthWorld(obj)) : ''
  const solidParams = solid?.extrudeParams || solid?.booleanMeta?.replay?.baseSolid?.extrudeParams || {}
  const canEditExtrude = solid && solidCanEditExtrusion(solid) && typeof onApplyExtrude === 'function'
  const extrudeMode = (solidParams.lengthM != null && Number(solidParams.lengthM) > 0) ? 'length' : 'cotas'

  return (
    <div
      data-testid="esquema-propiedades-panel"
      style={embedded ? {
        position: 'relative',
        width: '100%',
        padding: '10px 12px',
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bg || '#fff',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        boxSizing: 'border-box',
      } : {
        // Overlay legado: izquierda (mismo criterio que el panel lateral 2D).
        position: 'absolute',
        top: 18,
        left: 18,
        zIndex: 12,
        width: 220,
        padding: '10px 12px',
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bgCard || 'rgba(255,255,255,0.96)',
        boxShadow: '0 8px 24px rgba(15,23,42,0.14)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 800, color: t.text, letterSpacing: 0.02 }}>
        Propiedades · {entityTypeLabel(obj.type)}
        {solid ? ' + sólido' : ''}
      </div>
      {solid ? (
        <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 700, color: t.text }}>
          V = {formatVolumeM3(solidVolumeM3(solid))}
          {canEditExtrude ? (
            <div style={{ marginTop: 6 }}>
              <EsquemaSolidExtrudeFields
                key={`props-extrude-${solid.id}-${solidParams.cotaSuperior}-${solidParams.cotaInferior}-${solidParams.lengthM}`}
                t={t}
                ui={ui}
                mode={extrudeMode}
                initialCotas={extrudeMode === 'cotas' ? initialCotasFromSolid({ extrudeParams: solidParams }) : null}
                defaultLengthM={extrudeMode === 'length' ? Number(solidParams.lengthM) : null}
                onApply={(values, setError) => onApplyExtrude(solid.id, values, setError)}
              />
            </div>
          ) : solidParams.cotaSuperior != null && solidParams.cotaInferior != null ? (
            <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 600, color: ui?.muted || t.textMuted, marginTop: 2 }}>
              Cotas {Number(solidParams.cotaSuperior).toFixed(2)} → {Number(solidParams.cotaInferior).toFixed(2)} m
            </div>
          ) : Number.isFinite(Number(solidParams.lengthM)) ? (
            <div style={{ fontSize: 'var(--cc-caption)', fontWeight: 600, color: ui?.muted || t.textMuted, marginTop: 2 }}>
              Longitud {Number(solidParams.lengthM).toFixed(2)} m
            </div>
          ) : null}
        </div>
      ) : null}
      {selectMode && onSelectMode && !scaleLocked ? (
        <SelectModeRadios t={t} value={selectMode} onChange={onSelectMode} compact />
      ) : null}
      {scaleLocked ? (
        <div style={{ fontSize: 'var(--cc-caption)', color: t.textMuted, lineHeight: 1.35 }}>
          Escala real bloqueada · solo mover o girar
          {(obj.ancho_m != null || obj.alto_m != null) ? (
            <div style={{ marginTop: 4, fontWeight: 700, color: t.text }}>
              {(Number(obj.ancho_m) || 0).toFixed(2)} × {(Number(obj.alto_m) || 0).toFixed(2)} m
            </div>
          ) : null}
        </div>
      ) : null}
      {circle && !scaleLocked ? (
        <PropField
          t={t}
          label="Radio"
          value={String(measureW ?? '')}
          onChange={onMeasureW}
          onCommit={() => onApplyDims(measureW, measureW)}
        />
      ) : null}
      {isShape && !circle && obj.type === 'elipse' && !scaleLocked ? (
        <>
          <PropField t={t} label="Semieje X" value={String(measureW ?? '')} onChange={onMeasureW} onCommit={onApplyDims} />
          <PropField t={t} label="Semieje Y" value={String(measureH ?? '')} onChange={onMeasureH} onCommit={onApplyDims} />
        </>
      ) : null}
      {isShape && !circle && isBox && obj.type !== 'elipse' && !scaleLocked ? (
        <>
          <PropField t={t} label="Ancho" value={String(measureW ?? '')} onChange={onMeasureW} onCommit={onApplyDims} />
          <PropField t={t} label="Alto" value={String(measureH ?? '')} onChange={onMeasureH} onCommit={onApplyDims} />
        </>
      ) : null}
      {isShape && !circle && !isBox && !scaleLocked ? (
        <PropField
          t={t}
          label={obj.type === 'triangulo' ? 'Ancho' : 'Longitud'}
          value={String(measureW ?? '')}
          onChange={onMeasureW}
          onCommit={onApplyDims}
        />
      ) : null}
      {obj.type === 'triangulo' && !scaleLocked ? (
        <PropField t={t} label="Alto" value={String(measureH ?? '')} onChange={onMeasureH} onCommit={onApplyDims} />
      ) : null}
      {obj.type === 'bloque' ? (
        <div style={{ fontSize: 'var(--cc-caption)', color: t.textMuted }}>
          Bloque cohesionado · {(obj.children || []).length} parte{(obj.children || []).length === 1 ? '' : 's'}
        </div>
      ) : null}
      {obj.type === 'texto' ? (
        <DraftPropField
          t={t}
          label="Tamaño de fuente"
          suffix="px"
          initial={obj.fontSize || 16}
          onCommit={(v) => onFontSize?.(v)}
        />
      ) : null}
      {obj.type !== 'image' && obj.type !== 'nodo' ? (
        <DraftPropField
          t={t}
          label="Giro"
          suffix="°"
          initial={Math.round(radToDeg(obj.rotation || 0) * 10) / 10}
          onCommit={(v) => onRotationDeg?.(v)}
        />
      ) : null}
      {obj.type === 'nodo' ? (
        <div style={{ fontSize: 'var(--cc-caption)', color: t.textMuted, lineHeight: 1.4 }}>
          N° {obj.nodeNum || '—'}
          {obj.norte != null && obj.este != null ? (
            <div>N {obj.norte} · E {obj.este}</div>
          ) : null}
        </div>
      ) : null}
      {pathLen ? (
        <div style={{ fontSize: 'var(--cc-caption)', color: t.textMuted }}>Longitud total: <b style={{ color: t.text }}>{pathLen}</b></div>
      ) : null}
      {obj.color != null || isShape || PATH_TYPES.has(obj.type) || obj.type === 'tabla' || obj.type === 'texto' ? (
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--cc-caption)', color: t.textMuted, fontWeight: 600 }}>
          Color
          <input
            type="color"
            value={esquemaEntityInk(obj.color, ui)}
            onChange={(e) => onColor(e.target.value)}
          />
        </label>
      ) : null}
      {WIDTH_TYPES.has(obj.type) ? (
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--cc-caption)', color: t.textMuted, fontWeight: 600 }}>
          Grosor
          <input
            type="range"
            min={1}
            max={16}
            step={0.5}
            value={obj.width || 3}
            onChange={(e) => onWidth(Number(e.target.value))}
            style={{ flex: 1 }}
          />
          <span style={{ color: t.text, minWidth: 22, textAlign: 'right' }}>{obj.width || 3}</span>
        </label>
      ) : null}
      {LINE_STYLE_TYPES.has(obj.type) ? (
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--cc-caption)', color: t.textMuted, fontWeight: 600 }}>
          Línea
          <select
            value={normalizeLineStyle(obj.lineStyle)}
            onChange={(e) => onLineStyle?.(e.target.value)}
            style={{ flex: 1, fontSize: 'var(--cc-caption)', padding: '4px 6px', borderRadius: 6, border: `1px solid ${t.border}`, color: t.text, background: t.bgCard }}
          >
            {LINE_STYLE_OPTIONS.map((o) => (
              <option key={o.id} value={o.id}>{o.label}</option>
            ))}
          </select>
        </label>
      ) : null}
    </div>
  )
}

/* ─── Dibujo de objetos ─────────────────────────────────────────────────── */

function drawObject(ctx, obj, selected, opts = {}) {
  if (!obj) return
  const ui = resolveEsquemaUi(opts.ui)
  const selColor = ui.selection
  const huella = !!opts.huellaMode
  // En dibujo de reporte, resaltar el trazo propio frente a referencias (más tinta / primary).
  const ink = huella
    ? (ui.primary || esquemaEntityInk(obj.color, ui) || '#0077B6')
    : esquemaEntityInk(obj.color, ui)
  const huellaStrokeBoost = huella ? 1.85 : 1
  ctx.save()
  if (obj.type === 'nodo') {
    drawNodo(ctx, obj, selected, opts.zoom || 1, ui, {
      huellaMode: huella,
    })
    ctx.restore()
    return
  }
  if (obj.type === 'image') {
    drawImageObj(ctx, obj)
    if (selected && !obj.fit) {
      ctx.strokeStyle = selColor
      ctx.lineWidth = 1
      ctx.setLineDash([4, 3])
      ctx.strokeRect((obj.x || 0) - 4, (obj.y || 0) - 4, (obj.w || 0) + 8, (obj.h || 0) + 8)
      ctx.setLineDash([])
      if (!opts.skipResize) drawResizeHandles(ctx, obj, opts.zoom || 1, ui)
    }
    ctx.restore()
    return
  }
  if (obj.type === 'bloque') {
    const center = objectCenter(obj)
    if (obj.rotation) {
      ctx.translate(center.x, center.y)
      ctx.rotate(obj.rotation)
      ctx.translate(-center.x, -center.y)
    }
    ctx.translate(obj.x || 0, obj.y || 0)
    for (const child of obj.children || []) {
      drawObject(ctx, child, false, { ...opts, skipResize: true })
    }
    ctx.translate(-(obj.x || 0), -(obj.y || 0))
    if (selected) {
      ctx.strokeStyle = selColor
      ctx.lineWidth = 1
      ctx.setLineDash([4, 3])
      ctx.strokeRect((obj.x || 0) - 4, (obj.y || 0) - 4, (obj.w || 0) + 8, (obj.h || 0) + 8)
      ctx.setLineDash([])
      if (!opts.skipResize) drawResizeHandles(ctx, obj, opts.zoom || 1, ui)
    }
    ctx.restore()
    return
  }
  if (obj.type === 'areaLabel') {
    drawAreaLabel(ctx, obj, selected, opts.zoom || 1, ui)
    ctx.restore()
    return
  }
  if (obj.type === 'despieceParrilla') {
    drawDespieceParrillaObject(ctx, obj, selected)
    ctx.restore()
    return
  }
  if (obj.type === 'hatchRegion') {
    drawHatchRegion(ctx, obj, ui)
    if (selected) {
      ctx.strokeStyle = selColor
      ctx.lineWidth = 1
      ctx.setLineDash([4, 3])
      ctx.strokeRect((obj.x || 0) - 4, (obj.y || 0) - 4, (obj.w || 0) + 8, (obj.h || 0) + 8)
      ctx.setLineDash([])
      if (!opts.skipResize) drawResizeHandles(ctx, obj, opts.zoom || 1, ui)
    }
    ctx.restore()
    return
  }
  if (obj.type === 'tabla') {
    const center = objectCenter(obj)
    if (obj.rotation) {
      ctx.translate(center.x, center.y)
      ctx.rotate(obj.rotation)
      ctx.translate(-center.x, -center.y)
    }
    drawTabla(ctx, obj, { skipText: !!opts.skipTablaText, ui })
    if (selected) {
      const { w, h } = tablaSize(obj)
      ctx.strokeStyle = selColor
      ctx.lineWidth = 1
      ctx.setLineDash([4, 3])
      ctx.strokeRect((obj.x || 0) - 4, (obj.y || 0) - 4, w + 8, h + 8)
      ctx.setLineDash([])
      if (!opts.skipResize) drawResizeHandles(ctx, obj, opts.zoom || 1, ui)
    }
    ctx.restore()
    return
  }
  if (obj.type === 'cota') {
    const center = objectCenter(obj)
    if (obj.rotation) {
      ctx.translate(center.x, center.y)
      ctx.rotate(obj.rotation)
      ctx.translate(-center.x, -center.y)
    }
    drawCota(ctx, obj, selected, opts.zoom || 1, ui)
    if (selected && !opts.skipResize) drawResizeHandles(ctx, obj, opts.zoom || 1, ui)
    ctx.restore()
    return
  }
  if (obj.type === 'texto') {
    const center = objectCenter(obj)
    if (obj.rotation) {
      ctx.translate(center.x, center.y)
      ctx.rotate(obj.rotation)
      ctx.translate(-center.x, -center.y)
    }
    drawTexto(ctx, obj, { skipText: !!opts.skipTextoText, ui })
    if (selected) {
      ctx.strokeStyle = selColor
      ctx.lineWidth = 1
      ctx.setLineDash([4, 3])
      ctx.strokeRect((obj.x || 0) - 4, (obj.y || 0) - 4, (obj.w || 0) + 8, (obj.h || 0) + 8)
      ctx.setLineDash([])
      if (!opts.skipResize) drawResizeHandles(ctx, obj, opts.zoom || 1, ui)
    }
    ctx.restore()
    return
  }
  const center = objectCenter(obj)
  if (obj.rotation) {
    ctx.translate(center.x, center.y)
    ctx.rotate(obj.rotation)
    ctx.translate(-center.x, -center.y)
  }
  if (PATH_TYPES.has(obj.type)) {
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    const baseLw = obj.erase ? Math.max(8, (obj.width || 3) * 3) : (obj.width || 3)
    const lw = obj.erase ? baseLw : baseLw * huellaStrokeBoost
    ctx.lineWidth = lw
    ctx.globalCompositeOperation = obj.erase ? 'destination-out' : 'source-over'
    ctx.strokeStyle = ink
    const pts = obj.points || []
    // closed=true (huella / secuencia de unión): dibujar el cierre visual = validación.
    const closedForFill = polylineClosedForHatch(obj)
    const ring = (closedForFill && pts.length >= 3)
      ? [...pts, pts[0]]
      : pts
    if (ring.length >= 2) {
      if (obj.erase) {
        ctx.beginPath()
        ctx.moveTo(ring[0].x, ring[0].y)
        for (let i = 1; i < ring.length; i += 1) ctx.lineTo(ring[i].x, ring[i].y)
        ctx.stroke()
      } else {
        if (obj.hatch != null && closedForFill) {
          fillHatch(ctx, obj, ui)
        }
        if (huella) {
          ctx.save()
          ctx.strokeStyle = ui.canvas || '#ffffff'
          ctx.lineWidth = lw + Math.max(2.2, lw * 0.45)
          ctx.globalAlpha = 0.92
          ctx.beginPath()
          ctx.moveTo(ring[0].x, ring[0].y)
          for (let i = 1; i < ring.length; i += 1) ctx.lineTo(ring[i].x, ring[i].y)
          ctx.stroke()
          ctx.restore()
          ctx.strokeStyle = ink
          ctx.lineWidth = lw
        }
        strokeStyledPolyline(ctx, ring, obj.lineStyle, lw)
      }
    }
  } else if (SHAPE_TOOLS.has(obj.type) || obj.type === 'linea' || obj.type === 'flecha') {
    ctx.globalCompositeOperation = 'source-over'
    ctx.strokeStyle = ink
    ctx.fillStyle = ink
    const lw = (obj.width || 3) * huellaStrokeBoost
    ctx.lineWidth = lw
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    const a = { x: obj.x1, y: obj.y1 }
    const b = { x: obj.x2, y: obj.y2 }
    const style = obj.lineStyle
    if (obj.hatch != null && ['rect', 'elipse', 'triangulo'].includes(obj.type)) {
      fillHatch(ctx, obj, ui)
    }
    if (obj.type === 'linea' || obj.type === 'flecha') {
      strokeStyledSegment(ctx, a, b, style, lw)
      if (obj.type === 'flecha') {
        ctx.setLineDash([])
        const ang = Math.atan2(b.y - a.y, b.x - a.x)
        const len = arrowHeadLength(obj)
        ctx.beginPath()
        ctx.moveTo(b.x, b.y)
        ctx.lineTo(b.x - len * Math.cos(ang - 0.4), b.y - len * Math.sin(ang - 0.4))
        ctx.lineTo(b.x - len * Math.cos(ang + 0.4), b.y - len * Math.sin(ang + 0.4))
        ctx.closePath()
        ctx.fill()
      }
    } else {
      strokeClosedStyled(ctx, obj, style, lw)
    }
  }
  if (selected) {
    ctx.globalCompositeOperation = 'source-over'
    const bb = objectBounds(obj)
    if (bb) {
      ctx.strokeStyle = selColor
      ctx.lineWidth = 1
      ctx.setLineDash([4, 3])
      ctx.strokeRect(bb.x - 4, bb.y - 4, bb.w + 8, bb.h + 8)
      ctx.setLineDash([])
    }
    // Manijas tipo Tinkercad (también para stroke/tabla vía getResizeHandles)
    if (obj.type !== 'image') {
      if (!opts.skipResize) drawResizeHandles(ctx, obj, opts.zoom || 1, ui)
    }
  }
  ctx.restore()
}

function drawNodo(ctx, obj, selected, zoom = 1, ui, huellaOpts = {}) {
  const palette = resolveEsquemaUi(ui)
  const huella = !!huellaOpts?.huellaMode
  const ink = huella
    ? (palette.primary || esquemaEntityInk(obj.color, palette) || '#0077B6')
    : esquemaEntityInk(obj.color, palette)
  const x = obj.x || 0
  const y = obj.y || 0
  const z = zoom || 1
  ctx.save()
  ctx.globalCompositeOperation = 'source-over'

  // Marcador legible a cualquier zoom; en huellaMode aún más destacado vs referencias.
  const r = huella
    ? Math.max(nodeMarkerWorldRadius(z) * 2.15, 4.2 / z)
    : nodeMarkerWorldRadius(z)
  if (huella) {
    ctx.beginPath()
    ctx.arc(x, y, r + Math.max(2.4 / z, 1.2), 0, Math.PI * 2)
    ctx.fillStyle = palette.canvas || '#ffffff'
    ctx.globalAlpha = 0.95
    ctx.fill()
    ctx.globalAlpha = 1
  }
  ctx.fillStyle = ink
  ctx.strokeStyle = selected ? palette.selection : (palette.canvas || '#fff')
  ctx.lineWidth = Math.min(huella ? 2.2 / z : 1.2 / z, r * 0.4)
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  const labelSize = Math.max((huella ? 13 : 11) / z, 9 / z)
  ctx.font = `700 ${labelSize}px sans-serif`
  ctx.fillStyle = ink
  ctx.strokeStyle = palette.canvas
  ctx.lineWidth = (huella ? 3.2 : 2.4) / z
  const label = String(obj.nodeNum ?? '')
  const rLabel = Math.max(nodeMarkerWorldRadius(z) * (huella ? 1.85 : 1), 3 / z)
  ctx.strokeText(label, x + rLabel + 3 / z, y - 1.5 / z)
  ctx.fillText(label, x + rLabel + 3 / z, y - 1.5 / z)
  ctx.restore()
}

function drawImageObj(ctx, obj) {
  const cache = drawImageObj._cache || (drawImageObj._cache = {})
  const key = obj.dataUri
  const paint = (image) => {
    const dpr = window.devicePixelRatio || 1
    const cw = ctx.canvas.width / dpr
    const ch = ctx.canvas.height / dpr
    if (obj.fit) ctx.drawImage(image, 0, 0, cw, ch)
    else ctx.drawImage(image, obj.x || 0, obj.y || 0, obj.w || image.width, obj.h || image.height)
  }
  if (cache[key]?.complete && cache[key].naturalWidth) {
    paint(cache[key])
    return
  }
  const image = new Image()
  cache[key] = image
  image.onload = () => paint(image)
  image.src = key
}

function strokeClosedStyled(ctx, obj, style, width = 3) {
  const st = normalizeLineStyle(style)
  const w = Math.max(1, Number(width) || 3)
  const a = { x: obj.x1, y: obj.y1 }
  const b = { x: obj.x2, y: obj.y2 }
  const cx = (a.x + b.x) / 2
  const cy = (a.y + b.y) / 2
  const hw = Math.max(Math.abs(b.x - a.x) / 2, 0.5)
  const hh = Math.max(Math.abs(b.y - a.y) / 2, 0.5)
  const info = applyClosedStrokeStyle(ctx, st, w)
  const strokeOnce = () => {
    if (obj.type === 'rect') {
      ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y)
    } else if (obj.type === 'elipse') {
      ctx.beginPath()
      ctx.ellipse(cx, cy, hw, hh, 0, 0, Math.PI * 2)
      ctx.stroke()
    } else if (obj.type === 'triangulo') {
      const midX = (a.x + b.x) / 2
      ctx.beginPath()
      ctx.moveTo(midX, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.lineTo(a.x, b.y)
      ctx.closePath()
      ctx.stroke()
    }
  }
  if (info.double) {
    const off = Math.max(1.5, w * 0.9)
    for (const side of [1, -1]) {
      ctx.save()
      ctx.translate(cx, cy)
      ctx.scale((hw + side * off) / hw, (hh + side * off) / hh)
      ctx.translate(-cx, -cy)
      if (info.dashSeg) ctx.setLineDash(lineDashForStyle(st, w))
      strokeOnce()
      ctx.restore()
    }
    ctx.setLineDash([])
    return
  }
  strokeOnce()
  ctx.setLineDash([])
}

function pathForClosed(ctx, obj) {
  const a = { x: obj.x1, y: obj.y1 }
  const b = { x: obj.x2, y: obj.y2 }
  ctx.beginPath()
  if (obj.type === 'rect') {
    ctx.rect(a.x, a.y, b.x - a.x, b.y - a.y)
  } else if (obj.type === 'elipse') {
    ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.max(Math.abs(b.x - a.x) / 2, 0.5), Math.max(Math.abs(b.y - a.y) / 2, 0.5), 0, 0, Math.PI * 2)
  } else if (obj.type === 'triangulo') {
    const midX = (a.x + b.x) / 2
    ctx.moveTo(midX, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.lineTo(a.x, b.y)
    ctx.closePath()
  }
}

function fillHatch(ctx, obj, ui) {
  const pattern = makeHatchPattern(ctx, obj.hatch, esquemaEntityInk(obj.color, ui))
  if (!pattern) return
  ctx.save()
  if (obj.type === 'polilinea' || obj.type === 'stroke') {
    const pts = obj.points || []
    if (pts.length < 3) { ctx.restore(); return }
    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i].x, pts[i].y)
    ctx.closePath()
  } else {
    pathForClosed(ctx, obj)
  }
  ctx.fillStyle = pattern
  ctx.fill()
  ctx.restore()
}

function drawTabla(ctx, obj, { skipText = false, ui } = {}) {
  const palette = resolveEsquemaUi(ui)
  const ink = esquemaEntityInk(obj.color, palette)
  const { w, h, rows, cols, cellW, cellH } = tablaSize(obj)
  const x = obj.x || 0
  const y = obj.y || 0
  ctx.save()
  ctx.globalCompositeOperation = 'source-over'
  ctx.fillStyle = palette.canvas
  ctx.fillRect(x, y, w, h)
  ctx.strokeStyle = ink
  ctx.lineWidth = 1.5
  ctx.strokeRect(x, y, w, h)
  for (let i = 1; i < rows; i += 1) {
    const yy = y + i * cellH
    ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x + w, yy); ctx.stroke()
  }
  for (let j = 1; j < cols; j += 1) {
    const xx = x + j * cellW
    ctx.beginPath(); ctx.moveTo(xx, y); ctx.lineTo(xx, y + h); ctx.stroke()
  }
  if (!skipText) {
    ctx.fillStyle = ink
    ctx.font = '12px sans-serif'
    ctx.textBaseline = 'middle'
    for (let i = 0; i < rows; i += 1) {
      for (let j = 0; j < cols; j += 1) {
        const text = String(obj.cells?.[i]?.[j] ?? '')
        if (!text) continue
        const cx = x + j * cellW + 4
        const cy = y + i * cellH + cellH / 2
        const maxW = cellW - 8
        ctx.fillText(text.length > 18 ? `${text.slice(0, 17)}…` : text, cx, cy, maxW)
      }
    }
  }
  ctx.restore()
}

function wrapTextoLines(ctx, text, maxWidth) {
  const raw = String(text ?? '')
  if (!raw) return []
  const paragraphs = raw.split('\n')
  const lines = []
  for (const para of paragraphs) {
    if (!para) {
      lines.push('')
      continue
    }
    const words = para.split(/(\s+)/)
    let line = ''
    for (const word of words) {
      const trial = line + word
      if (line && ctx.measureText(trial).width > maxWidth) {
        lines.push(line)
        line = word.trimStart()
      } else {
        line = trial
      }
    }
    lines.push(line)
  }
  return lines
}

function drawTexto(ctx, obj, { skipText = false, ui } = {}) {
  const palette = resolveEsquemaUi(ui)
  const ink = esquemaEntityInk(obj.color, palette)
  const x = obj.x || 0
  const y = obj.y || 0
  const w = Math.max(24, obj.w || 180)
  const h = Math.max(20, obj.h || 56)
  const fontSize = Math.max(10, obj.fontSize || 16)
  ctx.save()
  ctx.globalCompositeOperation = 'source-over'
  // Sin recuadro permanente: el contenedor solo guía en edición/selección (overlay o handles).
  if (!skipText) {
    ctx.fillStyle = ink
    ctx.font = `${fontSize}px sans-serif`
    ctx.textBaseline = 'top'
    ctx.textAlign = 'left'
    const pad = 4
    const lines = wrapTextoLines(ctx, obj.text, Math.max(8, w - pad * 2))
    const lineH = fontSize * 1.25
    let yy = y + pad
    const maxY = y + h - pad
    for (const line of lines) {
      if (yy + lineH > maxY + fontSize * 0.25) break
      ctx.fillText(line, x + pad, yy)
      yy += lineH
    }
  }
  ctx.restore()
}

function objectCenter(obj) {
  if (obj.type === 'nodo') return { x: obj.x || 0, y: obj.y || 0 }
  if (PATH_TYPES.has(obj.type)) {
    const pts = obj.points || []
    if (!pts.length) return { x: 0, y: 0 }
    const sx = pts.reduce((s, p) => s + p.x, 0)
    const sy = pts.reduce((s, p) => s + p.y, 0)
    return { x: sx / pts.length, y: sy / pts.length }
  }
  if (obj.type === 'tabla') {
    const { w, h } = tablaSize(obj)
    return { x: (obj.x || 0) + w / 2, y: (obj.y || 0) + h / 2 }
  }
  if (obj.type === 'areaLabel') return { x: obj.x || 0, y: obj.y || 0 }
  if (obj.type === 'texto' || obj.type === 'hatchRegion' || obj.type === 'bloque') {
    return { x: (obj.x || 0) + (obj.w || 0) / 2, y: (obj.y || 0) + (obj.h || 0) / 2 }
  }
  if (obj.type === 'image') return { x: (obj.x || 0) + (obj.w || 0) / 2, y: (obj.y || 0) + (obj.h || 0) / 2 }
  return { x: ((obj.x1 || 0) + (obj.x2 || 0)) / 2, y: ((obj.y1 || 0) + (obj.y2 || 0)) / 2 }
}

function objectBounds(obj) {
  if (obj.type === 'despieceParrilla') return despieceParrillaBoundsWorld(obj)
  if (obj.type === 'cota') return objectBoundsOf(obj)
  if (obj.type === 'nodo') return { x: (obj.x || 0) - 8, y: (obj.y || 0) - 8, w: 16, h: 16 }
  if (PATH_TYPES.has(obj.type)) {
    const pts = obj.points || []
    if (!pts.length) return null
    let minX = pts[0].x; let maxX = pts[0].x; let minY = pts[0].y; let maxY = pts[0].y
    for (const p of pts) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
  }
  if (obj.type === 'tabla') {
    const { w, h } = tablaSize(obj)
    return { x: obj.x || 0, y: obj.y || 0, w, h }
  }
  if (obj.type === 'areaLabel') {
    const w = obj.w || 108
    const h = obj.h || 24
    return { x: (obj.x || 0) - w / 2, y: (obj.y || 0) - h / 2, w, h }
  }
  if (obj.type === 'texto' || obj.type === 'hatchRegion' || obj.type === 'bloque' || obj.type === 'image') {
    return { x: obj.x || 0, y: obj.y || 0, w: obj.w || 0, h: obj.h || 0 }
  }
  if (obj.x1 == null) return null
  const x = Math.min(obj.x1, obj.x2)
  const y = Math.min(obj.y1, obj.y2)
  return { x, y, w: Math.abs(obj.x2 - obj.x1), h: Math.abs(obj.y2 - obj.y1) }
}

function pointInObject(p, obj) {
  const rot = obj?.rotation || 0
  const q = rot ? rotatePointAround(p, objectCenter(obj), -rot) : p
  const bb = objectBounds(obj)
  if (!bb) return false
  const pad = 8
  return q.x >= bb.x - pad && q.x <= bb.x + bb.w + pad && q.y >= bb.y - pad && q.y <= bb.y + bb.h + pad
}

function translateObject(obj, dx, dy) {
  if (obj.type === 'despieceParrilla' && obj.boundsM) {
    const dMx = worldToMeters(dx)
    const dMy = worldToMeters(dy)
    return {
      ...obj,
      boundsM: {
        ...obj.boundsM,
        minX: obj.boundsM.minX + dMx,
        maxX: obj.boundsM.maxX + dMx,
        minY: obj.boundsM.minY + dMy,
        maxY: obj.boundsM.maxY + dMy,
      },
    }
  }
  if (obj.type === 'nodo' || obj.type === 'areaLabel') return { ...obj, x: (obj.x || 0) + dx, y: (obj.y || 0) + dy }
  if (PATH_TYPES.has(obj.type)) {
    return { ...obj, points: (obj.points || []).map((p) => ({ x: p.x + dx, y: p.y + dy })) }
  }
  if (obj.type === 'tabla' || obj.type === 'hatchRegion' || obj.type === 'texto' || obj.type === 'bloque') {
    return { ...obj, x: (obj.x || 0) + dx, y: (obj.y || 0) + dy }
  }
  if (obj.type === 'image') {
    return { ...obj, fit: false, x: (obj.x || 0) + dx, y: (obj.y || 0) + dy }
  }
  const next = {
    ...obj,
    x1: obj.x1 + dx,
    y1: obj.y1 + dy,
    x2: obj.x2 + dx,
    y2: obj.y2 + dy,
  }
  if (obj.x3 != null) {
    next.x3 = obj.x3 + dx
    next.y3 = (obj.y3 || 0) + dy
  }
  return next
}

function coordSheetStyles(t) {
  const ui = esquemaUiTheme(t)
  const border = t?.sheetGridBorder || ui.border
  const headerBg = t?.sheetHeaderBg || (ui.dark
    ? 'rgba(0,180,198,0.16)'
    : ui.rest
      ? 'rgba(14,116,144,0.14)'
      : '#D6EAF8')
  const headerColor = t?.sheetHeaderColor || ui.primary
  const text = t?.text || ui.text
  const inputBg = t?.inputBg || ui.inputBg
  return {
    border,
    wrap: {
      overflow: 'auto',
      border: `1px solid ${border}`,
      background: t?.bgCard || '#fff',
      borderRadius: 4,
    },
    table: {
      width: '100%',
      borderCollapse: 'collapse',
      tableLayout: 'fixed',
    },
    th: {
      textAlign: 'left',
      padding: '5px 6px',
      fontSize: 'var(--cc-caption)',
      fontWeight: 800,
      color: headerColor,
      textTransform: 'uppercase',
      letterSpacing: '0.04em',
      border: `1px solid ${border}`,
      background: headerBg,
      position: 'sticky',
      top: 0,
    },
    td: {
      padding: 0,
      border: `1px solid ${border}`,
      verticalAlign: 'middle',
      height: 28,
      background: t?.inputBg || t?.bgCard || '#fff',
    },
    inp: {
      width: '100%',
      boxSizing: 'border-box',
      border: 'none',
      outline: 'none',
      background: 'transparent',
      color: text,
      fontSize: 'var(--cc-caption)',
      padding: '4px 6px',
      height: 26,
    },
    ro: {
      width: '100%',
      boxSizing: 'border-box',
      border: 'none',
      background: inputBg,
      color: text,
      fontSize: 'var(--cc-caption)',
      padding: '4px 6px',
      height: 26,
      fontFamily: 'ui-monospace, Consolas, monospace',
      fontVariantNumeric: 'tabular-nums',
      fontWeight: 700,
      textAlign: 'center',
    },
  }
}

function CoordsPanel({
  t,
  rows,
  fileRef,
  onClose,
  onRowsChange,
  onImport,
  topOffset = 18,
  embedded = false,
  pickFromMapActive = false,
  onTogglePickFromMap = null,
  selectedNodeNums = null,
  onToggleNodeNum = null,
}) {
  const list = rows?.length ? renumberCoordRows(rows) : [{ num: '1', norte: '', este: '', cota: '', desc: '' }]
  const sheet = coordSheetStyles(t)
  const setCell = (i, key, value) => {
    const next = list.map((r, idx) => (idx === i ? { ...r, [key]: value } : r))
    onRowsChange(next)
  }
  const iconAction = {
    ...ghost(t),
    padding: 4,
    minWidth: 30,
    height: 30,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  }
  const pickActive = !!pickFromMapActive
  const pickBtnStyle = {
    ...iconAction,
    background: pickActive ? (t.primary || '#0d9488') : iconAction.background,
    color: pickActive ? '#fff' : (t.text || iconAction.color),
    border: pickActive ? 'none' : `1px solid ${t.border}`,
    boxShadow: pickActive ? '0 0 0 2px rgba(13,148,136,0.35)' : undefined,
  }
  return (
    <div
      data-testid="esquema-coords-panel"
      style={embedded ? {
        position: 'relative',
        width: '100%',
        maxHeight: 280,
        overflow: 'auto',
        padding: 10,
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bg || '#fff',
        boxSizing: 'border-box',
      } : {
        position: 'absolute',
        left: 18,
        top: topOffset,
        zIndex: 6,
        width: 460,
        maxWidth: 'calc(100% - 36px)',
        maxHeight: '70%',
        overflow: 'auto',
        padding: 10,
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bgCard || 'rgba(255,255,255,0.97)',
        boxShadow: '0 8px 24px rgba(15,23,42,0.14)',
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <strong style={{ fontSize: 'var(--cc-caption)', color: t.text }}>Coordenadas</strong>
        <button type="button" style={iconAction} title="Cerrar" aria-label="Cerrar" onClick={onClose}>
          <IconCerrarPanel />
        </button>
      </div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        <button
          type="button"
          style={iconAction}
          title="Importar CSV / Excel"
          aria-label="Importar CSV o Excel"
          onClick={() => fileRef.current?.click()}
        >
          <IconImportarCoords />
        </button>
        <button
          type="button"
          style={iconAction}
          title="Agregar fila"
          aria-label="Agregar fila"
          onClick={() => onRowsChange([...list, { norte: '', este: '', cota: '', desc: '' }])}
        >
          <IconAgregarFila />
        </button>
        {typeof onTogglePickFromMap === 'function' ? (
          <button
            type="button"
            data-testid="esquema-coords-pick-from-map"
            style={pickBtnStyle}
            title={pickActive
              ? 'Desactivar: agregar nodo desde el plano'
              : 'Agregar nodo con coordenadas desde el plano'}
            aria-label={pickActive
              ? 'Desactivar agregar nodo desde el plano'
              : 'Agregar nodo con coordenadas desde el plano'}
            aria-pressed={pickActive}
            onClick={onTogglePickFromMap}
          >
            <IconNodoDesdePlano />
          </button>
        ) : null}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,.txt,.xlsx,.xls"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) onImport(file)
        }}
      />
      <div style={sheet.wrap}>
        <table style={sheet.table}>
          <colgroup>
            <col style={{ width: 44 }} />
            <col style={{ width: 90 }} />
            <col style={{ width: 90 }} />
            <col style={{ width: 70 }} />
            <col />
            <col style={{ width: 28 }} />
          </colgroup>
          <thead>
            <tr>
              <th style={sheet.th}>N°</th>
              <th style={sheet.th}>Norte</th>
              <th style={sheet.th}>Este</th>
              <th style={sheet.th}>Cota</th>
              <th style={sheet.th}>Descripción</th>
              <th style={sheet.th} />
            </tr>
          </thead>
          <tbody>
            {list.map((r, i) => {
              const numKey = String(r.num != null ? r.num : (i + 1))
              const rowSelected = Array.isArray(selectedNodeNums)
                && selectedNodeNums.map(String).includes(numKey)
              const rowBg = rowSelected
                ? (t.primarySoft || 'rgba(13,148,136,0.18)')
                : undefined
              return (
              <tr
                key={`c-${i}`}
                data-testid={`esquema-coord-row-${numKey}`}
                data-selected={rowSelected ? '1' : '0'}
                style={rowBg ? { background: rowBg } : undefined}
              >
                <td style={sheet.td}>
                  <button
                    type="button"
                    data-testid={`esquema-coord-select-${numKey}`}
                    title={rowSelected
                      ? 'Quitar de la selección (Shift: varias)'
                      : 'Seleccionar nodo (Shift: agregar)'}
                    aria-label={`Seleccionar nodo ${numKey}`}
                    aria-pressed={rowSelected}
                    onClick={(e) => {
                      if (typeof onToggleNodeNum !== 'function') return
                      onToggleNodeNum(numKey, {
                        additive: !!(e.shiftKey || e.metaKey || e.ctrlKey),
                      })
                    }}
                    style={{
                      ...sheet.ro,
                      width: '100%',
                      border: rowSelected ? `1px solid ${t.primary || '#0d9488'}` : '1px solid transparent',
                      borderRadius: 4,
                      cursor: typeof onToggleNodeNum === 'function' ? 'pointer' : 'default',
                      background: rowSelected ? (t.primary || '#0d9488') : 'transparent',
                      color: rowSelected ? '#fff' : (t.text || '#0f172a'),
                      fontWeight: 800,
                    }}
                  >
                    {i + 1}
                  </button>
                </td>
                {['norte', 'este', 'cota', 'desc'].map((key) => (
                  <td key={key} style={sheet.td}>
                    <input
                      value={r[key] ?? ''}
                      onChange={(e) => setCell(i, key, e.target.value)}
                      style={sheet.inp}
                    />
                  </td>
                ))}
                <td style={{ ...sheet.td, textAlign: 'center' }}>
                  <button
                    type="button"
                    title="Quitar fila"
                    aria-label="Quitar fila"
                    onClick={() => onRowsChange(list.filter((_, idx) => idx !== i))}
                    style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: t.textMuted, fontWeight: 700, padding: 2 }}
                  >
                    <IconCerrarPanel />
                  </button>
                </td>
              </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

const DIBUJO_TIPO_LABELS = { nodo: 'Nodo', linea: 'Línea', poligono: 'Polígono' }

function DibujoTipoCompactPanel({ t, tipo, referenciasCount = 0, onTipoChange, onDibujar, embedded = false }) {
  const iconBtn = (active) => ({
    ...ghost(t),
    width: 32,
    height: 32,
    minWidth: 32,
    padding: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    background: active ? t.primary : (t.bg || '#fff'),
    color: active ? '#fff' : t.text,
    border: active ? 'none' : `1px solid ${t.border}`,
  })
  return (
    <div
      data-testid="sicoe-dibujo-tipo-bar"
      style={embedded ? {
        position: 'relative',
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '8px 10px',
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bg || '#fff',
        boxSizing: 'border-box',
        flexWrap: 'wrap',
      } : {
        position: 'absolute',
        left: 18,
        top: 18,
        zIndex: 7,
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '6px 8px',
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bgCard || 'rgba(255,255,255,0.97)',
        boxShadow: '0 8px 24px rgba(15,23,42,0.14)',
        maxWidth: 'calc(100% - 36px)',
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {DIBUJO_TIPOS.map((id) => {
        const Icon = id === 'nodo' ? IconTipoNodo : id === 'linea' ? IconTipoLinea : IconTipoPoligono
        return (
          <button
            key={id}
            type="button"
            data-testid={`sicoe-dibujo-tipo-${id}`}
            title={DIBUJO_TIPO_LABELS[id]}
            aria-label={DIBUJO_TIPO_LABELS[id]}
            aria-pressed={tipo === id}
            onClick={() => onTipoChange?.(id)}
            style={iconBtn(tipo === id)}
          >
            <Icon />
          </button>
        )
      })}
      <button
        type="button"
        data-testid="esquema-dibujo-aplicar"
        title="Dibujar"
        aria-label="Dibujar"
        onClick={onDibujar}
        style={{
          ...iconBtn(false),
          background: t.primary,
          color: '#fff',
          border: 'none',
          marginLeft: 2,
        }}
      >
        <IconDibujarNodos />
      </button>
      {Number(referenciasCount) > 0 ? (
        <span
          style={{
            fontSize: 'var(--cc-caption)',
            fontWeight: 800,
            color: t.textMuted,
            borderLeft: `1px solid ${t.border}`,
            paddingLeft: 8,
            marginLeft: 2,
            whiteSpace: 'nowrap',
          }}
          title="Dibujos de otros reportes con los mismos ítems (solo lectura)"
        >
          {referenciasCount} ref.
        </span>
      ) : null}
    </div>
  )
}

function JoinSeqPanel({ t, seq, onChange, onFinish, onAppendNum, embedded = false }) {
  const list = seq || []
  const sheet = coordSheetStyles(t)
  const inputRef = useRef(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const id = window.setTimeout(() => {
      try { inputRef.current?.focus?.() } catch { /* ignore */ }
    }, 40)
    return () => window.clearTimeout(id)
  }, [])

  const move = (i, dir) => {
    const j = i + dir
    if (j < 0 || j >= list.length) return
    const next = list.slice()
    const tmp = next[i]
    next[i] = next[j]
    next[j] = tmp
    onChange(next)
  }

  const submitDraft = () => {
    const raw = String(draft || '').trim()
    if (!raw) return
    const result = typeof onAppendNum === 'function'
      ? onAppendNum(raw)
      : { ok: false, message: 'No se pudo agregar el nodo.' }
    if (result?.ok) {
      setDraft('')
      setError('')
      window.setTimeout(() => {
        try { inputRef.current?.focus?.() } catch { /* ignore */ }
      }, 0)
      return
    }
    setError(result?.message || 'Número de nodo no válido.')
    window.setTimeout(() => {
      try {
        inputRef.current?.select?.()
        inputRef.current?.focus?.()
      } catch { /* ignore */ }
    }, 0)
  }

  const iconBtn = {
    ...ghost(t),
    padding: 6,
    minWidth: 32,
    width: 32,
    height: 32,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  }
  const actionBtn = {
    ...ghost(t),
    padding: '2px 6px',
    minWidth: 26,
    fontSize: 'var(--cc-caption)',
    lineHeight: 1,
  }

  return (
    <div
      data-testid="esquema-join-seq-panel"
      style={embedded ? {
        position: 'relative',
        width: '100%',
        maxHeight: 320,
        overflow: 'auto',
        padding: 10,
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bg || '#fff',
        boxSizing: 'border-box',
      } : {
        position: 'absolute',
        left: 18,
        bottom: 18,
        zIndex: 8,
        width: 'min(320px, calc(100vw - 36px))',
        maxHeight: 'min(42vh, 360px)',
        overflow: 'auto',
        padding: 10,
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bgCard || 'rgba(255,255,255,0.96)',
        boxShadow: '0 8px 24px rgba(15,23,42,0.14)',
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 6 }}>
        <strong style={{ fontSize: 'var(--cc-caption)', color: t.text }}>Secuencia de unión</strong>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            style={iconBtn}
            disabled={!list.length}
            title="Terminar secuencia"
            aria-label="Terminar secuencia"
            onClick={onFinish}
          >
            <IconTerminarCircuito />
          </button>
          <button
            type="button"
            style={iconBtn}
            disabled={!list.length}
            title="Reiniciar secuencia"
            aria-label="Reiniciar secuencia"
            onClick={() => { onChange([]); setError(''); setDraft('') }}
          >
            <IconReiniciarSecuencia />
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
        <input
          ref={inputRef}
          data-testid="esquema-join-seq-input"
          value={draft}
          inputMode="numeric"
          autoComplete="off"
          placeholder="Nº nodo"
          aria-label="Número de nodo"
          onChange={(e) => {
            setDraft(e.target.value)
            if (error) setError('')
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              e.stopPropagation()
              submitDraft()
            }
          }}
          style={{
            flex: 1,
            minWidth: 0,
            height: 32,
            borderRadius: 8,
            border: `1px solid ${error ? '#dc2626' : t.border}`,
            padding: '0 10px',
            fontSize: 'var(--cc-sm)',
            fontWeight: 700,
            color: t.text,
            background: t.bg || '#fff',
            fontVariantNumeric: 'tabular-nums',
          }}
        />
        <button
          type="button"
          style={{
            ...ghost(t),
            height: 32,
            padding: '0 10px',
            fontWeight: 800,
            fontSize: 'var(--cc-caption)',
            background: t.primary,
            color: '#fff',
            border: 'none',
          }}
          title="Agregar nodo a la secuencia"
          aria-label="Agregar nodo"
          onClick={submitDraft}
        >
          +
        </button>
      </div>

      {error ? (
        <div
          data-testid="esquema-join-seq-error"
          style={{
            marginBottom: 8,
            fontSize: 'var(--cc-caption)',
            fontWeight: 700,
            color: '#b91c1c',
            lineHeight: 1.35,
          }}
        >
          {error}
        </div>
      ) : (
        <div style={{ marginBottom: 8, fontSize: 'var(--cc-caption)', color: t.textMuted, lineHeight: 1.35 }}>
          Digite el número y pulse Enter, o toque nodos en el plano.
        </div>
      )}

      {list.length > 0 ? (
        <div style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 4,
          marginBottom: 8,
          fontSize: 'var(--cc-caption)',
          fontWeight: 800,
          color: t.text,
          fontVariantNumeric: 'tabular-nums',
        }}
        >
          {list.map((num, i) => (
            <span key={`${num}-${i}`} style={{
              padding: '2px 7px',
              borderRadius: 999,
              border: `1px solid ${t.border}`,
              background: t.bgMuted || 'rgba(100,116,139,0.08)',
            }}
            >
              {i === 0 ? num : `→ ${num}`}
            </span>
          ))}
        </div>
      ) : null}

      {list.length > 0 ? (
        <div style={sheet.wrap}>
          <table style={sheet.table}>
            <colgroup>
              <col style={{ width: 36 }} />
              <col style={{ width: 56 }} />
              <col />
              <col style={{ width: 92 }} />
            </colgroup>
            <thead>
              <tr>
                <th style={sheet.th}>#</th>
                <th style={sheet.th}>Nodo</th>
                <th style={sheet.th}>Tramo</th>
                <th style={sheet.th}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {list.map((num, i) => (
                <tr key={`${num}-${i}`}>
                  <td style={sheet.td}><div style={sheet.ro}>{i + 1}</div></td>
                  <td style={sheet.td}><div style={sheet.ro}>{num}</div></td>
                  <td style={sheet.td}>
                    <div style={{ ...sheet.inp, color: t.textMuted }}>{i === 0 ? 'inicio' : `→ ${list[i - 1]}`}</div>
                  </td>
                  <td style={{ ...sheet.td, textAlign: 'center', whiteSpace: 'nowrap' }}>
                    <button type="button" style={actionBtn} disabled={i === 0} onClick={() => move(i, -1)} title="Subir">↑</button>
                    <button type="button" style={actionBtn} disabled={i === list.length - 1} onClick={() => move(i, 1)} title="Bajar">↓</button>
                    <button
                      type="button"
                      style={actionBtn}
                      title="Quitar"
                      onClick={() => onChange(list.filter((_, idx) => idx !== i))}
                    >
                      ×
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  )
}

function libraryPreviewDataUri(objects, size = 88, ui) {
  if (typeof document === 'undefined') return ''
  const palette = resolveEsquemaUi(ui)
  const packed = packLibraryBlock(objects)
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  const ctx = c.getContext('2d')
  ctx.fillStyle = palette.previewBg
  ctx.fillRect(0, 0, size, size)
  const pad = 8
  const sc = Math.min(
    (size - pad * 2) / Math.max(1, packed.w),
    (size - pad * 2) / Math.max(1, packed.h),
  )
  ctx.translate(
    pad + (size - pad * 2 - packed.w * sc) / 2,
    pad + (size - pad * 2 - packed.h * sc) / 2,
  )
  ctx.scale(sc, sc)
  for (const child of packed.children) {
    drawObject(ctx, child, false, { skipResize: true, zoom: sc, ui: palette })
  }
  return c.toDataURL('image/png')
}

function BibliotecaPanel({
  t, ui, contratoId, items, notice, canSaveSelection, onClose, onSaveSelection, onInsert, onDelete,
  embedded = false,
}) {
  const sheet = coordSheetStyles(t)
  const iconAction = {
    ...ghost(t),
    padding: 4,
    minWidth: 30,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  }
  return (
    <div
      style={embedded ? {
        position: 'relative',
        width: '100%',
        maxHeight: 280,
        overflow: 'auto',
        padding: 10,
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bg || '#fff',
        boxSizing: 'border-box',
      } : {
        position: 'absolute',
        right: 18,
        bottom: 18,
        zIndex: 6,
        width: 360,
        maxHeight: '62%',
        overflow: 'auto',
        padding: 10,
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bgCard || 'rgba(255,255,255,0.97)',
        boxShadow: '0 8px 24px rgba(15,23,42,0.14)',
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <strong style={{ fontSize: 'var(--cc-caption)', color: t.text }}>Biblioteca del contrato</strong>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            style={iconAction}
            disabled={!canSaveSelection}
            title="Guardar selección como entidad"
            aria-label="Guardar selección como entidad"
            onClick={onSaveSelection}
          >
            <IconGuardar />
          </button>
          <button type="button" style={iconAction} title="Cerrar" aria-label="Cerrar" onClick={onClose}>
            <IconCerrarPanel />
          </button>
        </div>
      </div>
      {notice ? (
        <div style={{ fontSize: 'var(--cc-caption)', color: t.danger || '#b91c1c', marginBottom: 8 }}>{notice}</div>
      ) : null}
      {!contratoId ? (
        <div style={{ fontSize: 'var(--cc-caption)', color: t.textMuted }}>No hay contrato activo. Inicie sesión en un contrato para guardar bloques reutilizables.</div>
      ) : !(items || []).length ? (
        <div style={{ fontSize: 'var(--cc-caption)', color: t.textMuted }}>Vacía. Seleccione entidades y pulse el icono de guardar para crear un bloque.</div>
      ) : (
        <div style={sheet.wrap}>
          <table style={sheet.table}>
            <colgroup>
              <col style={{ width: 64 }} />
              <col />
              <col style={{ width: 72 }} />
            </colgroup>
            <thead>
              <tr>
                <th style={sheet.th}>Vista</th>
                <th style={sheet.th}>Nombre</th>
                <th style={sheet.th}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {(items || []).map((it) => {
                const label = formatLibraryMeasuresLabel(it)
                return (
                  <tr key={it.id}>
                    <td style={{ ...sheet.td, textAlign: 'center', padding: 4 }}>
                      <img
                        src={libraryPreviewDataUri(it.objects?.length ? it.objects : it.children, 88, ui)}
                        alt=""
                        width={48}
                        height={48}
                        style={{ display: 'block', margin: '0 auto', background: resolveEsquemaUi(ui).previewBg }}
                      />
                    </td>
                    <td style={sheet.td}>
                      <div style={{ ...sheet.inp, fontWeight: 700 }}>{it.nombre}</div>
                      <div style={{ ...sheet.inp, color: t.textMuted, fontSize: 'var(--cc-caption)' }}>
                        {label || `${(it.objects || it.children || []).length} parte${(it.objects || it.children || []).length === 1 ? '' : 's'}`}
                      </div>
                    </td>
                    <td style={{ ...sheet.td, textAlign: 'center', whiteSpace: 'nowrap' }}>
                      <button type="button" style={iconAction} title="Insertar entidad" aria-label="Insertar entidad" onClick={() => onInsert(it)}>
                        <IconInsertarBloque />
                      </button>
                      <button type="button" style={iconAction} title="Eliminar" aria-label="Eliminar" onClick={() => onDelete(it.id)}>
                        <IconCerrarPanel />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

/** Overlay HTML para editar celdas de la tabla seleccionada (teclado/táctil). */
function TablaOverlay({ obj, ui, pan, zoom = 1, canvasEl, onCellChange }) {
  const palette = resolveEsquemaUi(ui)
  const [cells, setCells] = useState(() => cloneScene(obj.cells || []))
  useEffect(() => {
    setCells(cloneScene(obj.cells || []))
  }, [obj.id, obj.rows, obj.cols])

  if (!obj || !canvasEl) return null
  const z = zoom || 1
  const { rows, cols, cellW, cellH, w, h } = tablaSize(obj)
  const left = (canvasEl.offsetLeft || 0) + (pan?.x || 0) + (obj.x || 0) * z
  const top = (canvasEl.offsetTop || 0) + (pan?.y || 0) + (obj.y || 0) * z
  return (
    <div
      style={{
        position: 'absolute',
        left,
        top,
        width: w * z,
        height: h * z,
        zIndex: 2,
        pointerEvents: 'auto',
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <table style={{
        width: '100%', height: '100%', borderCollapse: 'collapse',
        tableLayout: 'fixed', background: 'transparent',
      }}>
        <tbody>
          {Array.from({ length: rows }, (_, ri) => (
            <tr key={ri}>
              {Array.from({ length: cols }, (_, ci) => (
                <td
                  key={ci}
                  style={{
                    width: cellW * z, height: cellH * z, padding: 0,
                    border: '1px solid transparent', verticalAlign: 'middle',
                  }}
                >
                  <input
                    value={cells?.[ri]?.[ci] ?? ''}
                    onChange={(e) => {
                      const text = e.target.value
                      setCells((prev) => {
                        const next = (prev || []).map((row, r) => (
                          (row || []).map((cell, c) => (r === ri && c === ci ? text : cell))
                        ))
                        return next
                      })
                      onCellChange(ri, ci, text)
                    }}
                    style={{
                      width: '100%', height: '100%', boxSizing: 'border-box',
                      border: 'none', background: palette.cellBg,
                      fontSize: 'var(--cc-caption)', padding: '2px 4px', color: esquemaEntityInk(obj.color, palette),
                      outline: `1px solid ${palette.primary}`,
                    }}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * Overlay de texto: <textarea> nativo para que Shift/Bloq Mayús / teclado en pantalla
 * y la capitalización del SO se apliquen sin transformación del editor.
 */
function TextoOverlay({ obj, ui, pan, zoom = 1, canvasEl, onTextChange }) {
  const ref = useRef(null)
  const [value, setValue] = useState(() => String(obj?.text ?? ''))

  useEffect(() => {
    setValue(String(obj?.text ?? ''))
  }, [obj.id])

  useEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const t = window.setTimeout(() => {
      el.focus()
      const len = el.value.length
      try { el.setSelectionRange(len, len) } catch { /* ignore */ }
    }, 30)
    return () => window.clearTimeout(t)
  }, [obj.id])

  if (!obj || !canvasEl) return null
  const z = zoom || 1
  const w = Math.max(24, obj.w || 180)
  const h = Math.max(20, obj.h || 56)
  const fontSize = Math.max(10, (obj.fontSize || 16) * z)
  const left = (canvasEl.offsetLeft || 0) + (pan?.x || 0) + (obj.x || 0) * z
  const top = (canvasEl.offsetTop || 0) + (pan?.y || 0) + (obj.y || 0) * z

  return (
    <div
      style={{
        position: 'absolute',
        left,
        top,
        width: w * z,
        height: h * z,
        zIndex: 2,
        pointerEvents: 'auto',
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <textarea
        ref={ref}
        value={value}
        // Entrada fiel al teclado del dispositivo: sin text-transform ni forzar casing.
        // autoCorrect off evita correcciones no deseadas; autoCapitalize sin forzar
        // (omitido) deja que el SO móvil aplique su propia capitalización si el usuario la usa.
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="enter"
        onChange={(e) => {
          const text = e.target.value
          setValue(text)
          onTextChange(text)
        }}
        placeholder="Escriba aquí…"
        style={{
          width: '100%',
          height: '100%',
          boxSizing: 'border-box',
          margin: 0,
          padding: `${4 * z}px`,
          border: `1px dashed ${resolveEsquemaUi(ui).primary}`,
          borderRadius: 4,
          background: 'transparent',
          color: esquemaEntityInk(obj.color, ui),
          fontSize,
          fontFamily: 'sans-serif',
          lineHeight: 1.25,
          resize: 'none',
          textTransform: 'none',
          WebkitTextFillColor: esquemaEntityInk(obj.color, ui),
          outline: 'none',
          overflow: 'auto',
        }}
      />
    </div>
  )
}

function primary(t) {
  return { border: 'none', borderRadius: 8, padding: '8px 14px', cursor: 'pointer', background: t.primary, color: '#fff', fontWeight: 700, fontSize: 'var(--cc-sm)' }
}
function ghost(t) {
  return { border: `1px solid ${t.border}`, borderRadius: 8, padding: '6px 10px', cursor: 'pointer', background: 'transparent', color: t.text, fontSize: 'var(--cc-sm)' }
}
function ToolDivider({ t }) {
  return (
    <span
      aria-hidden
      style={{
        width: 1,
        alignSelf: 'stretch',
        minHeight: 22,
        margin: '0 2px',
        background: t.border,
        opacity: 0.9,
      }}
    />
  )
}
function iconBtn(t, active) {
  return esquemaIconBtnStyle(t, active)
}

function iconProps() {
  return esquemaIconSvgProps()
}
function IconSeleccion() {
  return (
    <svg {...iconProps()}>
      <path d="M4 4h6v2H6v4H4V4Z" />
      <path d="M14 4h6v6h-2V6h-4V4Z" />
      <path d="M4 14h2v4h4v2H4v-6Z" />
      <path d="M18 14h2v6h-6v-2h4v-4Z" />
      <path d="m9 15 2-7 2 7 3 1-7 3-1-3Z" />
    </svg>
  )
}
function IconZoomExtendido() {
  return (
    <svg {...iconProps()}>
      <path d="M4 9V4h5" />
      <path d="M15 4h5v5" />
      <path d="M20 15v5h-5" />
      <path d="M9 20H4v-5" />
      <rect x="8" y="8" width="8" height="8" rx="1" />
    </svg>
  )
}
function IconZoomVentana() {
  return (
    <svg {...iconProps()}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
      <rect x="7" y="7" width="8" height="6" rx="0.5" />
    </svg>
  )
}
function IconZoomIn() {
  return (
    <svg {...iconProps()}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
      <path d="M11 8v6" />
      <path d="M8 11h6" />
    </svg>
  )
}
function IconZoomOut() {
  return (
    <svg {...iconProps()}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
      <path d="M8 11h6" />
    </svg>
  )
}
function IconTabla() {
  return (
    <svg {...iconProps()}>
      <rect x="3" y="4" width="18" height="16" rx="1" />
      <path d="M3 10h18" />
      <path d="M3 15h18" />
      <path d="M9 4v16" />
      <path d="M15 4v16" />
    </svg>
  )
}
function IconTexto() {
  return (
    <svg {...iconProps()}>
      <path d="M4 5h16" />
      <path d="M12 5v14" />
      <path d="M8 19h8" />
    </svg>
  )
}
function IconPaneo() {
  return (
    <svg {...iconProps()}>
      <path d="M9 11V6a2 2 0 1 1 4 0v1" />
      <path d="M13 7V5a2 2 0 1 1 4 0v6" />
      <path d="M17 11V9a2 2 0 1 1 4 0v5a7 7 0 0 1-7 7h-1a7 7 0 0 1-6.2-3.7L5 14a2 2 0 0 1 2.7-2.8L9 12" />
    </svg>
  )
}
function IconLapiz() { return <svg {...iconProps()}><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg> }
function IconBorrador() { return <svg {...iconProps()}><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" /><path d="M22 21H7" /><path d="m5 11 9 9" /></svg> }
function IconLinea() { return <svg {...iconProps()}><path d="M4 18 20 6" /></svg> }
function IconPolilinea() { return <svg {...iconProps()}><path d="M4 18 9 8l6 8 5-12" /></svg> }
function IconFlecha() { return <svg {...iconProps()}><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></svg> }
function IconRect() { return <svg {...iconProps()}><rect x="4" y="6" width="16" height="12" rx="1" /></svg> }
function IconElipse() { return <svg {...iconProps()}><ellipse cx="12" cy="12" rx="9" ry="6" /></svg> }
function IconTriangulo() { return <svg {...iconProps()}><path d="M12 4 21 19H3Z" /></svg> }
function IconHatch() { return <svg {...iconProps()}><path d="M4 20 20 4" /><path d="M4 14 14 4" /><path d="M10 20 20 10" /></svg> }
function IconOffset() {
  return (
    <svg {...iconProps()}>
      <path d="M5 7h10" />
      <path d="M5 17h10" />
      <path d="M19 5v14" />
      <path d="m16 8 3-3 3 3" />
      <path d="m16 16 3 3 3-3" />
    </svg>
  )
}
function IconCota() {
  return (
    <svg {...iconProps()}>
      <path d="M5 6v12" />
      <path d="M19 6v12" />
      <path d="M5 12h14" />
      <path d="m8 9-3 3 3 3" />
      <path d="m16 9 3 3-3 3" />
    </svg>
  )
}
function IconIa() {
  return (
    <svg {...iconProps()}>
      <path d="M12 3 13.2 7.2 17.5 8.5 13.2 9.8 12 14 10.8 9.8 6.5 8.5 10.8 7.2Z" />
      <path d="M18 13 18.7 15.3 21 16 18.7 16.7 18 19 17.3 16.7 15 16 17.3 15.3Z" />
    </svg>
  )
}
function IconMover() { return <svg {...iconProps()}><path d="M5 9 2 12l3 3" /><path d="M9 5 12 2l3 3" /><path d="M15 19 12 22l-3-3" /><path d="M19 9 22 12l-3 3" /><path d="M2 12h20" /><path d="M12 2v20" /></svg> }
function IconEspejo() {
  return (
    <svg {...iconProps()}>
      <path d="M12 3v18" />
      <path d="M5 8 12 12 5 16Z" />
      <path d="M19 8 12 12l7 4Z" />
    </svg>
  )
}
function IconMatriz() {
  return (
    <svg {...iconProps()}>
      <rect x="4" y="4" width="6" height="6" rx="1" />
      <rect x="14" y="4" width="6" height="6" rx="1" />
      <rect x="4" y="14" width="6" height="6" rx="1" />
      <rect x="14" y="14" width="6" height="6" rx="1" />
    </svg>
  )
}
function IconGirarEscalar() {
  return (
    <svg {...iconProps()}>
      <path d="M21 12a9 9 0 1 1-3-6.7" />
      <path d="M21 3v6h-6" />
      <path d="M8 16h5v5" />
    </svg>
  )
}
function IconEscalarImagen() {
  return (
    <svg {...iconProps()}>
      <rect x="3" y="5" width="14" height="12" rx="1" />
      <path d="M9 17v2" />
      <path d="M5 21h8" />
      <path d="M17 8h4" />
      <path d="M19 6v4" />
      <path d="m14 11 7 7" />
    </svg>
  )
}
function IconNodo() {
  return (
    <svg {...iconProps()}>
      <circle cx="12" cy="12" r="3.5" />
      <path d="M12 3v3" />
      <path d="M12 18v3" />
      <path d="M3 12h3" />
      <path d="M18 12h3" />
    </svg>
  )
}
function IconUnirLineas() {
  return (
    <svg {...iconProps()}>
      <path d="M4 18 11 11" />
      <path d="M20 18 13 11" />
      <path d="M12 4v7" />
      <circle cx="12" cy="11" r="2.2" />
    </svg>
  )
}
function IconUnirNodos() {
  return (
    <svg {...iconProps()}>
      <circle cx="5" cy="7" r="2" />
      <circle cx="19" cy="7" r="2" />
      <circle cx="12" cy="18" r="2" />
      <path d="M7 8 17 8" />
      <path d="m10.5 16 6-7.5" />
    </svg>
  )
}
function IconTerminarCircuito() {
  return (
    <svg {...iconProps()} width="14" height="14">
      <circle cx="12" cy="12" r="8" />
      <path d="m8.5 12 2.2 2.2 4.8-5" />
    </svg>
  )
}
function IconReiniciarSecuencia() {
  return (
    <svg {...iconProps()} width="14" height="14">
      <path d="M3 12a9 9 0 0 1 15.5-6.4" />
      <path d="M21 3v6h-6" />
      <path d="M21 12a9 9 0 0 1-15.5 6.4" />
      <path d="M3 21v-6h6" />
    </svg>
  )
}
function IconCoords() {
  return (
    <svg {...iconProps()}>
      <path d="M4 6h16" />
      <path d="M4 12h16" />
      <path d="M4 18h16" />
      <path d="M8 4v16" />
    </svg>
  )
}
function IconCerrarPanel() {
  return (
    <svg {...iconProps()}>
      <path d="M6 6 18 18" />
      <path d="M18 6 6 18" />
    </svg>
  )
}
function IconImportarCoords() {
  return (
    <svg {...iconProps()}>
      <path d="M12 3v12" />
      <path d="m8 11 4 4 4-4" />
      <path d="M5 19h14" />
    </svg>
  )
}
function IconAgregarFila() {
  return (
    <svg {...iconProps()}>
      <path d="M4 7h16" />
      <path d="M4 12h10" />
      <path d="M4 17h10" />
      <path d="M17 14v6" />
      <path d="M14 17h6" />
    </svg>
  )
}
function IconNodoDesdePlano() {
  return (
    <svg {...iconProps()}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3" />
      <path d="M12 19v3" />
      <path d="M2 12h3" />
      <path d="M19 12h3" />
      <path d="m4.9 4.9 2.1 2.1" />
      <path d="m17 17 2.1 2.1" />
      <path d="m17 7 2.1-2.1" />
      <path d="m4.9 19.1 2.1-2.1" />
    </svg>
  )
}
function IconDibujarNodos() {
  return (
    <svg {...iconProps()}>
      <circle cx="7" cy="12" r="2.5" />
      <circle cx="17" cy="7" r="2.5" />
      <circle cx="17" cy="17" r="2.5" />
      <path d="M9 12h5.5" />
      <path d="m9.5 13.5 5 3" />
      <path d="m9.5 10.5 5-3" />
    </svg>
  )
}
function IconTipoNodo() {
  return (
    <svg {...iconProps()}>
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  )
}
function IconTipoLinea() {
  return (
    <svg {...iconProps()}>
      <path d="M5 17 19 7" />
      <circle cx="5" cy="17" r="2" />
      <circle cx="19" cy="7" r="2" />
    </svg>
  )
}
function IconTipoPoligono() {
  return (
    <svg {...iconProps()}>
      <path d="M12 4 20 9.5 17 19H7L4 9.5Z" />
    </svg>
  )
}
function IconMapaProps() {
  return (
    <svg {...iconProps()}>
      <path d="M4 7h16" />
      <path d="M4 12h10" />
      <path d="M4 17h13" />
      <circle cx="18" cy="12" r="2.2" />
      <path d="M9 4.5 5.5 12 9 19.5 12.5 12Z" />
    </svg>
  )
}
function IconInsertarBloque() {
  return (
    <svg {...iconProps()}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  )
}
function IconBiblioteca() {
  return (
    <svg {...iconProps()}>
      <path d="M5 4h10a2 2 0 0 1 2 2v14H7a2 2 0 0 0-2 2V4Z" />
      <path d="M7 4v16" />
      <path d="M10 8h5" />
    </svg>
  )
}
function IconGuardar() {
  return (
    <svg {...iconProps()}>
      <path d="M5 3h11l3 3v15H5Z" />
      <path d="M8 3v6h8" />
      <path d="M8 21v-7h8v7" />
    </svg>
  )
}
function IconUndo() { return <svg {...iconProps()}><path d="M3 7v6h6" /><path d="M3 13a9 9 0 1 0 3-7.7L3 7" /></svg> }
function IconRedo() { return <svg {...iconProps()}><path d="M21 7v6h-6" /><path d="M21 13a9 9 0 1 1-3-7.7L21 7" /></svg> }
function IconTraerFrente() {
  return (
    <svg {...iconProps()}>
      <rect x="4" y="9" width="10" height="10" rx="1" />
      <rect x="10" y="4" width="10" height="10" rx="1" />
    </svg>
  )
}
function IconEnviarFondo() {
  return (
    <svg {...iconProps()}>
      <rect x="10" y="4" width="10" height="10" rx="1" />
      <rect x="4" y="9" width="10" height="10" rx="1" />
    </svg>
  )
}
function IconCopiar() {
  return (
    <svg {...iconProps()}>
      <rect x="9" y="9" width="11" height="11" rx="1.5" />
      <path d="M5 15V5a1 1 0 0 1 1-1h10" />
    </svg>
  )
}
function IconPegar() {
  return (
    <svg {...iconProps()}>
      <path d="M8 4h2a2 2 0 0 1 4 0h2a1 1 0 0 1 1 1v2H7V5a1 1 0 0 1 1-1Z" />
      <path d="M7 7h10v13H7Z" />
    </svg>
  )
}
function IconInsertarMapa() {
  return (
    <svg {...iconProps()}>
      <path d="M9 18 3 15.5V5.5L9 8" />
      <path d="M9 8v10l6 3V11" />
      <path d="m15 11 6-3v10l-6 3" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </svg>
  )
}
function IconModo3d() {
  return (
    <svg {...iconProps()}>
      <path d="M12 3 21 8v8l-9 5-9-5V8Z" />
      <path d="M12 13v8" />
      <path d="m21 8-9 5-9-5" />
    </svg>
  )
}
function IconGiroLibre3d() {
  return (
    <svg {...iconProps()}>
      <path d="M12 3a9 9 0 1 0 9 9" />
      <path d="M21 3v6h-6" />
      <circle cx="12" cy="12" r="2.2" />
    </svg>
  )
}
function IconExtruir3d() {
  return (
    <svg {...iconProps()}>
      <rect x="5" y="14" width="14" height="6" rx="1" />
      <path d="M12 4v8" />
      <path d="m8 8 4-4 4 4" />
    </svg>
  )
}
function IconSolevar3d() {
  return (
    <svg {...iconProps()}>
      <path d="M4 18h16" />
      <path d="M7 18 10 6h4l3 12" />
      <path d="M9 12h6" />
    </svg>
  )
}
function IconTuberia3d() {
  return (
    <svg {...iconProps()}>
      <rect x="3" y="9" width="18" height="6" rx="3" />
      <path d="M3 12h18" />
      <path d="M7 7v4" />
      <path d="M17 13v4" />
    </svg>
  )
}
function IconVistaRealista3d() {
  return (
    <svg {...iconProps()}>
      <circle cx="12" cy="12" r="8" />
      <path d="M4 12h16" />
      <path d="M12 4c2.5 2.2 4 5 4 8s-1.5 5.8-4 8" />
      <path d="M12 4c-2.5 2.2-4 5-4 8s1.5 5.8 4 8" />
    </svg>
  )
}
function IconUnirSolidos3d() {
  return (
    <svg {...iconProps()}>
      <rect x="3" y="7" width="10" height="10" rx="1" />
      <rect x="11" y="7" width="10" height="10" rx="1" />
    </svg>
  )
}
function IconSustraer3d() {
  return (
    <svg {...iconProps()}>
      <rect x="4" y="5" width="14" height="14" rx="1" />
      <rect x="9" y="9" width="8" height="8" rx="1" />
      <path d="M7 12h6" />
    </svg>
  )
}
function IconCortar3d() {
  return (
    <svg {...iconProps()}>
      <path d="M4 20 20 4" />
      <circle cx="7" cy="7" r="2.2" />
      <circle cx="17" cy="17" r="2.2" />
    </svg>
  )
}
function IconCalcVolumenes() {
  return (
    <svg {...iconProps()}>
      <rect x="4" y="4" width="16" height="16" rx="1.5" />
      <path d="M4 9h16" />
      <path d="M9 4v16" />
      <path d="M12 12h5" />
      <path d="M12 16h5" />
    </svg>
  )
}
function IconDespieceAcero() {
  return (
    <svg {...iconProps()}>
      <path d="M5 7h14" />
      <path d="M5 12h14" />
      <path d="M5 17h10" />
      <path d="M4 5v14" />
      <circle cx="18" cy="17" r="2" />
    </svg>
  )
}
/** Estado efectivo del autosave para color / tooltip / data-status. */
function normalizeDraftSaveStatus(status, dirty) {
  if (status === 'saving' || status === 'saved' || status === 'offline' || status === 'unsaved') {
    return status
  }
  return dirty ? 'unsaved' : 'saved'
}

/** Tooltip del ícono de guardar borrador: estado + función (C-OUT-14). */
function draftSaveIconTooltip(status, dirty) {
  const st = normalizeDraftSaveStatus(status, dirty)
  if (st === 'saving') return 'Guardando — Guardar borrador (2D y 3D)'
  if (st === 'unsaved') return 'Sin guardar — Guardar borrador (2D y 3D)'
  if (st === 'offline') return 'Sin guardar — Sin conexión; borrador en este dispositivo'
  return 'Guardado — Guardar borrador (2D y 3D)'
}

/** Color del ícono: normal / ámbar (guardando) / rojo (sin guardar o sin conexión). */
function draftSaveIconColor(t, status, dirty) {
  const st = normalizeDraftSaveStatus(status, dirty)
  if (st === 'saving') return '#d97706'
  if (st === 'unsaved' || st === 'offline') return '#dc2626'
  return t.text || 'currentColor'
}

function IconGuardarBorrador(props = {}) {
  return (
    <svg {...iconProps()} {...props}>
      <path d="M5 3h11l3 3v15H5Z" />
      <path d="M8 3v5h7" />
      <path d="M8 21v-6h8v6" />
      <path d="M14 12h5" />
      <path d="m17 9 3 3-3 3" />
    </svg>
  )
}
function IconLimpiar() {
  return (
    <svg {...iconProps()}>
      <path d="M4 7h16" />
      <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
      <path d="M7 7v12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V7" />
      <path d="M10 11v5" />
      <path d="M14 11v5" />
    </svg>
  )
}
