import { useState, useEffect, useId, useRef, useMemo } from 'react'
import CcModalBrandHeader from './components/CcModalBrandHeader'
import { API_BASE as API, API_FALLBACK } from './apiBase'
import { formatCOP } from './utils/formatCOP'
import {
  mensajeSiRespuestaEsHtmlEnVezDePdf,
  planDescargaPdfDesdeVistaPrevia,
  planDescargaSelloDesdeVistaPrevia,
  vistaPreviaEsHtmlIdu,
} from './informesVistaPreviaPdf'
import { decidirPollEstadoJobPdf } from './informesPdfJobPoll'
import { pathConFiltroSubAprobacion } from './informesSubAprobacionFiltro'
import { esDesarrolladorUsuario } from './utils/permisosContrato'
import {
  INFORMES_INTRO,
  getInformesGrupos,
  informesSheetStyles,
  informesSheetCssVars,
  InformesBreadcrumb,
  InformesGrupoPanel,
  InformesBiblioConfigPanel,
  InformesZona,
  InformesParamTable,
  InformesFormatosTable,
} from './informes/InformesLayout'
import CorteSubConciliacionPopup from './informes/CorteSubConciliacionPopup'
import ActaMesConciliacionPopup from './informes/ActaMesConciliacionPopup'
import FoEo04SeleccionModal from './informes/FoEo04SeleccionModal'
import { claveFoEo04, firmaSeleccionFoEo04 } from './informes/foEo04Seleccion'
import { etiquetaSlotFirmaCcd, slotFirmaPendienteCcd } from './informes/firmaIconoCcd'

const FS = {
  small:  { base: 13, sub: 12, title: 20, section: 12 },
  normal: { base: 16, sub: 14, title: 24, section: 13 },
  large:  { base: 20, sub: 17, title: 30, section: 15 },
}

const _fmtCopEs = (n) =>
  n == null || n === '' || (typeof n === 'number' && !Number.isFinite(n)) ? '—' : formatCOP(n)

/** Tiempo transcurrido en esperas largas (informes / gerencia / FO-EO-04). */
function formatTiempoEsperaInformes(seg) {
  const s = Math.max(0, Math.round(Number(seg) || 0))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${String(r).padStart(2, '0')} min`
}
const _fmtPctAiuIva = (frac) => {
  if (frac == null || frac === '' || !Number.isFinite(Number(frac))) return '—'
  const f = Number(frac)
  const p = f > 1 ? f : f * 100
  return `${p.toLocaleString('es-CO', { maximumFractionDigits: 4, useGrouping: false })}%`
}
function _etiquetaActaCobro(id, actas) {
  if (id == null) return '—'
  const a = (actas || []).find((x) => String(x.id) === String(id))
  if (!a) return '—'
  const fi = a.fecha_inicio ? String(a.fecha_inicio).slice(0, 10) : '—'
  const ff = a.fecha_fin ? String(a.fecha_fin).slice(0, 10) : '—'
  return `RPO ${a.numero_rpo ?? a.consecutivo ?? '—'} — del ${fi} al ${ff} (cons. ${a.consecutivo ?? '—'})`
}

const _ccdCell = { border: '1px solid #9ca3af', padding: '2px 3px', fontSize: '7px', textAlign: 'center' }

/** Excel — hoja verde con X / bloque tipo hoja de cálculo. */
function IconoDescargaExcel({ size = 18 }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <defs>
        <linearGradient id={`ccdXlG${id}`} x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
          <stop stopColor="#34d399" />
          <stop offset="1" stopColor="#047857" />
        </linearGradient>
      </defs>
      <rect x="2.5" y="2.5" width="19" height="19" rx="3" fill={`url(#ccdXlG${id})`} />
      <rect x="4" y="4" width="7" height="5" rx="0.8" fill="#065f46" opacity="0.35" />
      <path d="M9 9l6 6M15 9l-6 6" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M15 6.5h4.5v1.3H15V6.5z" fill="#fff" fillOpacity="0.88" />
    </svg>
  )
}

/** Conciliar — balanza/checklist verde-azul (solo ícono, barra CCD). */
function IconoConciliar({ size = 18 }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <defs>
        <linearGradient id={`ccdCo${id}`} x1="3" y1="3" x2="20" y2="21" gradientUnits="userSpaceOnUse">
          <stop stopColor="#34d399" />
          <stop offset="1" stopColor="#0ea5e9" />
        </linearGradient>
      </defs>
      <rect x="3.5" y="4" width="17" height="16" rx="2.5" fill={`url(#ccdCo${id})`} />
      <path d="M7.5 12.2l2.2 2.2 5.3-5.5" fill="none" stroke="#f0fdf4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="17.2" cy="16.8" r="3.2" fill="#0369a1" />
      <path d="M16 16.8h2.4M17.2 15.6v2.4" stroke="#e0f2fe" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  )
}

/** Vista previa — documento azul con brillo y lupa. */
function IconoVistaPrevia({ size = 18 }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <defs>
        <linearGradient id={`ccdVi${id}`} x1="4" y1="2" x2="18" y2="20" gradientUnits="userSpaceOnUse">
          <stop stopColor="#38bdf8" />
          <stop offset="1" stopColor="#0284c7" />
        </linearGradient>
      </defs>
      <path
        d="M6 2.5h9l4.5 4.5V19a2.5 2.5 0 01-2.5 2.5H6A2.5 2.5 0 013.5 19V5A2.5 2.5 0 016 2.5z"
        fill={`url(#ccdVi${id})`}
      />
      <path d="M15 2.5v5h5" fill="#7dd3fc" opacity="0.95" />
      <rect x="7.5" y="9" width="7" height="1.4" rx="0.5" fill="#fff" fillOpacity="0.92" />
      <rect x="7.5" y="11.8" width="5" height="1.4" rx="0.5" fill="#fff" fillOpacity="0.65" />
      <circle cx="16.2" cy="15.2" r="3.8" fill="none" stroke="#f0f9ff" strokeWidth="1.6" />
      <circle cx="16.2" cy="15.2" r="1.8" fill="#bae6fd" fillOpacity="0.5" />
      <path d="M18.8 17.8l2.2 2.2" stroke="#0369a1" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

/** PDF firmado — hoja violeta con sello dorado. */
function IconoPdfSello({ size = 18 }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <defs>
        <linearGradient id={`ccdPdf${id}`} x1="3" y1="2" x2="17" y2="22" gradientUnits="userSpaceOnUse">
          <stop stopColor="#a78bfa" />
          <stop offset="1" stopColor="#6d28d9" />
        </linearGradient>
        <radialGradient id={`ccdSeal${id}`} cx="50%" cy="40%" r="60%">
          <stop stopColor="#fde68a" />
          <stop offset="1" stopColor="#d97706" />
        </radialGradient>
      </defs>
      <path
        d="M6 2.5h8.5L18 6v14.5A2.5 2.5 0 0115.5 23h-9A2.5 2.5 0 014 20.5v-15A2.5 2.5 0 016 2.5z"
        fill={`url(#ccdPdf${id})`}
      />
      <path d="M14.5 2.5v4.5H19" fill="#c4b5fd" opacity="0.9" />
      <rect x="7" y="9" width="8" height="1.3" rx="0.4" fill="#fff" fillOpacity="0.88" />
      <rect x="7" y="11.5" width="6" height="1.3" rx="0.4" fill="#fff" fillOpacity="0.55" />
      <circle cx="16" cy="17.5" r="4.2" fill={`url(#ccdSeal${id})`} stroke="#b45309" strokeWidth="0.8" />
      <path
        d="M14.1 17.5l1.1 1.1 2.7-2.8"
        fill="none"
        stroke="#78350f"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** Registrar firma — pluma / lápiz en tonos ámbar. */
function IconoFirmaRegistrar({ size = 18 }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <defs>
        <linearGradient id={`ccdPen${id}`} x1="4" y1="20" x2="20" y2="4" gradientUnits="userSpaceOnUse">
          <stop stopColor="#fb923c" />
          <stop offset="1" stopColor="#ea580c" />
        </linearGradient>
      </defs>
      <path
        d="M3.5 20.2l1.2-4.8 10.5-10.5 3.6 3.6L8.3 19l-4.8 1.2z"
        fill={`url(#ccdPen${id})`}
        stroke="#c2410c"
        strokeWidth="0.6"
        strokeLinejoin="round"
      />
      <path d="M15.2 5.4L18.6 8.8" stroke="#fed7aa" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M4.2 19.5L2.8 21" stroke="#64748b" strokeWidth="1.4" strokeLinecap="round" />
      <ellipse cx="5.5" cy="20.5" rx="1.8" ry="0.9" fill="#334155" opacity="0.35" transform="rotate(-25 5.5 20.5)" />
    </svg>
  )
}

/** Vista en vivo (miniatura HTML) del informe de corte (-001) según colores elegidos.
 *  Si existe `capitulo_subtotal_bg` (CC-SEM-001 / CC-MES-001), muestra una fila de ejemplo para contrastar con SUB TOTAL. */
function CcdLivePreviewCorte({ es }) {
  const bd = '1px solid #9ca3af'
  const capSub = es.capitulo_subtotal_bg
  const muestraSubCap = typeof capSub === 'string' && capSub.trim() !== ''
  return (
    <div
      style={{
        borderRadius: '10px',
        border: bd,
        overflow: 'hidden',
        background: '#fff',
        boxShadow: '0 4px 14px rgba(15,23,42,0.08)',
      }}
    >
      <div style={{ padding: '6px 8px', fontSize: '9px', fontWeight: '700', color: '#475569', background: '#f8fafc', borderBottom: bd }}>
        Tabla de ítems
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '7px' }}>
        <thead>
          <tr style={{ background: es.thead_bg }}>
            <th style={{ ..._ccdCell, width: '14%' }}>CAP</th>
            <th style={{ ..._ccdCell, width: '10%' }}>ÍTEM</th>
            <th style={{ ..._ccdCell, textAlign: 'left' }}>DESCRIPCIÓN</th>
            <th style={{ ..._ccdCell, width: '10%' }}>UND</th>
            <th style={{ ..._ccdCell, width: '12%' }}>CANT</th>
          </tr>
        </thead>
        <tbody>
          <tr style={{ background: es.row_even_bg }}>
            <td style={_ccdCell}>IV</td>
            <td style={_ccdCell}>NP-1</td>
            <td style={{ ..._ccdCell, textAlign: 'left' }}>Ejemplo fila par</td>
            <td style={_ccdCell}>ML</td>
            <td style={_ccdCell}>12</td>
          </tr>
          <tr style={{ background: es.row_odd_bg }}>
            <td style={_ccdCell}>IV</td>
            <td style={_ccdCell}>NP-2</td>
            <td style={{ ..._ccdCell, textAlign: 'left' }}>Ejemplo fila impar</td>
            <td style={_ccdCell}>M3</td>
            <td style={_ccdCell}>5</td>
          </tr>
          <tr style={{ background: es.row_even_bg }}>
            <td style={_ccdCell}>IV</td>
            <td style={_ccdCell}>NP-3</td>
            <td style={{ ..._ccdCell, textAlign: 'left' }}>…</td>
            <td style={_ccdCell}>ML</td>
            <td style={_ccdCell}>8</td>
          </tr>
          {muestraSubCap && (
            <tr style={{ background: capSub }}>
              <td
                colSpan={4}
                style={{
                  ..._ccdCell,
                  textAlign: 'right',
                  fontWeight: '800',
                  fontSize: '6.5px',
                  padding: '3px 4px',
                }}
              >
                Subtotal capítulo — IV
              </td>
              <td style={{ ..._ccdCell, textAlign: 'right', fontWeight: '800', fontSize: '6.5px', padding: '3px 4px' }}>
                $ —
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <div
        style={{
          background: es.subtotal_bg,
          borderTop: bd,
          padding: '5px 8px',
          fontSize: '8px',
          fontWeight: '800',
          textAlign: 'right',
        }}
      >
        SUB TOTAL: $ —
      </div>
    </div>
  )
}

/** Vista en vivo (miniatura) de la memoria CC-SUB-002: barra + tabla + total. */
function CcdLivePreviewMemoria({ es }) {
  const bd = '1px solid #9ca3af'
  return (
    <div
      style={{
        borderRadius: '10px',
        border: bd,
        overflow: 'hidden',
        background: '#fff',
        boxShadow: '0 4px 14px rgba(15,23,42,0.08)',
      }}
    >
      <div
        style={{
          background: es.section_bar_bg,
          color: es.section_bar_text,
          padding: '5px 8px',
          fontSize: '8px',
          fontWeight: '800',
          borderBottom: bd,
        }}
      >
        DETALLE DE CANTIDADES APROBADAS
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '6.5px' }}>
        <thead>
          <tr style={{ background: es.thead_bg }}>
            <th style={{ ..._ccdCell, width: '8%' }}>N°</th>
            <th style={{ ..._ccdCell, width: '10%' }}>ABS</th>
            <th style={{ ..._ccdCell }}>OBSERVACIÓN</th>
          </tr>
        </thead>
        <tbody>
          <tr style={{ background: es.row_even_bg }}>
            <td style={_ccdCell}>101</td>
            <td style={_ccdCell}>10.0</td>
            <td style={{ ..._ccdCell, textAlign: 'left' }}>Texto ejemplo (fila par)</td>
          </tr>
          <tr style={{ background: es.row_odd_bg }}>
            <td style={_ccdCell}>102</td>
            <td style={_ccdCell}>20.0</td>
            <td style={{ ..._ccdCell, textAlign: 'left' }}>Texto ejemplo (fila impar)</td>
          </tr>
        </tbody>
      </table>
      <div
        style={{
          background: es.subtotal_bg,
          borderTop: bd,
          padding: '5px 8px',
          fontSize: '7px',
          fontWeight: '800',
          textAlign: 'right',
        }}
      >
        CANTIDAD TOTAL DEL ÍTEM · —
      </div>
    </div>
  )
}

/** Colores sugeridos por código CCD; incluye claves de matriz de gerencia (CC-GER-001). */
function estiloDefectoCcd(cod) {
  if (typeof cod !== 'string' || !cod) {
    return {
      section_bar_bg: '#e5e7eb',
      section_bar_text: '#111827',
      thead_bg: '#f3f4f6',
      row_even_bg: '#f8fafc',
      row_odd_bg: '#ffffff',
      subtotal_bg: '#e5e7eb',
    }
  }
  if (cod.endsWith('-001')) {
    const base = {
      section_bar_bg: '#e5e7eb',
      section_bar_text: '#111827',
      thead_bg: '#e8e8e8',
      row_even_bg: '#ffffff',
      row_odd_bg: '#f9fafb',
      subtotal_bg: '#dbeafe',
      ...((cod === 'CC-SEM-001' || cod === 'CC-MES-001' || cod === 'CC-GER-001')
        ? { capitulo_subtotal_bg: '#93c5fd' }
        : {}),
    }
    if (cod === 'CC-GER-001') {
      return {
        ...base,
        ger_titulo_bloque_bg: '#bfdbfe',
        ger_subtotal_obra_con_aiu_bg: '#e0f2fe',
        ger_fila_tasa_aiu_bg: '#dbeafe',
        ger_cdirecto_mas_aiu_bg: '#c7d8f0',
        ger_filas_post_cdu_bg: '#e8edf5',
        ger_vtot_obra_ajustes_bg: '#a8bfdb',
        ger_subtotal_obra_con_iva_bg: '#e0f2fe',
        ger_fila_tasa_iva_bg: '#e8eeff',
        ger_cdirecto_mas_iva_bg: '#d4dcf5',
        ger_vtot_obra_iva_bg: '#c3d0f0',
        ger_valor_total_acta_bg: '#93c5fd',
      }
    }
    return base
  }
  return {
    section_bar_bg: '#e5e7eb',
    section_bar_text: '#111827',
    thead_bg: '#f3f4f6',
    row_even_bg: '#f8fafc',
    row_odd_bg: '#ffffff',
    subtotal_bg: '#e5e7eb',
  }
}

function CcdLivePreviewInformeGerencia({ es }) {
  const bd = '1px solid #9ca3af'
  const row = (label, bg) => (
    <div
      key={label}
      style={{
        padding: '4px 6px',
        fontSize: '6.5px',
        fontWeight: '800',
        background: bg,
        color: '#0f172a',
        borderBottom: bd,
      }}
    >
      {label}
    </div>
  )
  return (
    <div
      style={{
        borderRadius: '10px',
        border: bd,
        overflow: 'hidden',
        background: '#fff',
        boxShadow: '0 4px 14px rgba(15,23,42,0.08)',
        textTransform: 'uppercase',
        letterSpacing: '0.02em',
      }}
    >
      <div style={{ padding: '5px 8px', fontSize: '8px', fontWeight: '700', color: '#475569', background: '#f8fafc', borderBottom: bd }}>
        Resumen de filas · CC-GER-001
      </div>
      {row('Subtotal obra con AIU', es.ger_subtotal_obra_con_aiu_bg || es.subtotal_bg)}
      {row('Tasa AIU', es.ger_fila_tasa_aiu_bg || '#dbeafe')}
      {row('Costo directo + AIU', es.ger_cdirecto_mas_aiu_bg || '#c7d8f0')}
      {row('… complementos, adic., ajuste', es.ger_filas_post_cdu_bg || '#e8edf5')}
      {row('V. total obra c/ AIU y ajustes', es.ger_vtot_obra_ajustes_bg || '#a8bfdb')}
      {row('Subtotal obra con IVA', es.ger_subtotal_obra_con_iva_bg || es.subtotal_bg)}
      {row('Tasa IVA', es.ger_fila_tasa_iva_bg || '#e8eeff')}
      {row('V. total obra c/ IVA (sin fila intermedia duplicada)', es.ger_vtot_obra_iva_bg || '#c3d0f0')}
      {row('Valor total acta (pie)', es.ger_valor_total_acta_bg || '#93c5fd')}
    </div>
  )
}

export default function ModuloInformes({
  t,
  usuario,
  token,
  s,
  fontSize = 'normal',
  /** Permisos matriz «Informes CCD» (Panel admin). Desarrollador/admin: siempre en App. */
  puedeEditarCcd = false,
  puedeValidarCcd = false,
  puedeExportarCcd = false,
}) {
  const esDesarrollador = esDesarrolladorUsuario(usuario)
  /** Desarrollador: vista previa del corte sin conciliar; demás roles requieren enviado. */
  const puedeVistaPreviaCorteSinConciliar = esDesarrollador

  const getAuthToken = () =>
    token ||
    localStorage.getItem('cc_token') ||
    sessionStorage.getItem('cc_token') ||
    localStorage.getItem('token') ||
    localStorage.getItem('access_token') ||
    sessionStorage.getItem('token') ||
    sessionStorage.getItem('access_token') ||
    ''

  const toPath = (pathOrUrl) => {
    if (!pathOrUrl) return ''
    if (pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')) {
      try {
        const u = new URL(pathOrUrl)
        return `${u.pathname}${u.search || ''}`
      } catch {
        return pathOrUrl
      }
    }
    return pathOrUrl
  }

  async function fetchConFallback(pathOrUrl, options = {}) {
    const path = toPath(pathOrUrl)
    const principal = path.startsWith('http') ? path : `${API}${path}`
    try {
      return await fetch(principal, options)
    } catch (e) {
      const esErrorRed = e instanceof TypeError || String(e?.message || '').toLowerCase().includes('failed to fetch')
      if (!esErrorRed || API === API_FALLBACK) throw e
      const alterna = path.startsWith('http') ? path.replace(API, API_FALLBACK) : `${API_FALLBACK}${path}`
      return await fetch(alterna, options)
    }
  }

  async function leerErrorRespuesta(r) {
    const raw = await r.text()
    const pref = r.status >= 400 ? `[${r.status} ${r.statusText || ''}] `.trim() + ' ' : ''
    try {
      const err = JSON.parse(raw)
      let detail = err.detail
      if (Array.isArray(detail)) {
        detail = detail.map((x) => (typeof x === 'object' && x != null ? (x.msg || JSON.stringify(x)) : String(x))).join(' ')
      } else if (detail != null && typeof detail === 'object') {
        detail = JSON.stringify(detail)
      }
      const body = detail || raw.trim().slice(0, 600)
      return (pref + (body || `HTTP ${r.status}`)).trim()
    } catch {
      const body = raw.trim().slice(0, 900)
      return (pref + (body || `HTTP ${r.status}`)).trim()
    }
  }

  const fsMap = { pequena: 'small', normal: 'normal', grande: 'large' }
  const f          = FS[fsMap[fontSize] || fontSize] || FS.normal
  /** Escala UI del bloque «Formatos Subcontratista» según Pequeño / Mediano / Grande. */
  const ui = {
    hint: Math.max(10, f.sub - 2),
    label: f.sub,
    cardTitle: f.section,
    body: f.sub,
    itemEm: f.base,
    pIn: fontSize === 'pequena' ? '8px 10px' : fontSize === 'grande' ? '12px 14px' : '10px 12px',
    pHead: fontSize === 'pequena' ? '8px 10px' : fontSize === 'grande' ? '11px 14px' : '9px 12px',
    gap: fontSize === 'pequena' ? 8 : fontSize === 'grande' ? 12 : 10,
    iconBtn: fontSize === 'pequena' ? 34 : fontSize === 'grande' ? 44 : 40,
    iconSvg: Math.max(15, Math.min(22, f.sub + 4)),
  }
  const contratoId = usuario?.contrato_id

  /** Perfiles de interventoría: ocultar formatos marcados como no de su interés (backend: acceso_interventoria). */
  const esPerfilInterventoria = (() => {
    const r = (usuario?.rol_nombre || '').toLowerCase()
    return r.includes('intervent')
  })()

  const [subs,        setSubs]        = useState([])
  const [subId,       setSubId]       = useState('')
  const [cortes,      setCortes]      = useState([])
  const [corteId,     setCorteId]     = useState('')
  /** Toggle Formatos Subcontratista: 'aprobado' (default) | 'todo'. */
  const [filtroSubAprobacion, setFiltroSubAprobacion] = useState('aprobado')
  /** Con|Sin validación (solo editores Informes). false = Con validación (default). */
  const [filtroSinValidacion, setFiltroSinValidacion] = useState(false)
  /** Editores: consulta/descarga con selector «Sin validación» (no desbloquea conciliar/enviar). */
  const puedeConsultaSinValidacion = !!puedeEditarCcd && !!filtroSinValidacion
  const [items,       setItems]       = useState([])
  const [cargandoSub, setCargandoSub] = useState(false)
  const [cargandoCor, setCargandoCor] = useState(false)
  const [cargandoIt,  setCargandoIt]  = useState(false)
  const [error,       setError]       = useState(null)
  /** Biblioteca CCD por contrato (formatos + config de firmas + slots). */
  const [biblioCcd, setBiblioCcd] = useState([])
  const [firmantesCcd, setFirmantesCcd] = useState([])
  /** Configuración Elaboró / Revisó + estilo PDF por código de formato CCD. */
  const [cfgFirmaCcd, setCfgFirmaCcd] = useState(() => ({
    'CC-SUB-001': {
      elaboro_nombre: '',
      elaboro_cargo: '',
      elaboro_usuario_id: null,
      reviso_nombre: '',
      reviso_cargo: '',
      reviso_usuario_id: null,
      estilo_pdf: {
        section_bar_bg: '#e5e7eb',
        section_bar_text: '#111827',
        thead_bg: '#e8e8e8',
        row_even_bg: '#ffffff',
        row_odd_bg: '#f9fafb',
        subtotal_bg: '#dbeafe',
      },
    },
    'CC-SUB-002': {
      elaboro_nombre: '',
      elaboro_cargo: '',
      elaboro_usuario_id: null,
      reviso_nombre: '',
      reviso_cargo: '',
      reviso_usuario_id: null,
      estilo_pdf: {
        section_bar_bg: '#e5e7eb',
        section_bar_text: '#111827',
        thead_bg: '#f3f4f6',
        row_even_bg: '#f8fafc',
        row_odd_bg: '#ffffff',
        subtotal_bg: '#e5e7eb',
      },
    },
  }))
  const [guardandoFirmaCcd, setGuardandoFirmaCcd] = useState(false)
  /** Por código de formato: panel abierto/cerrado (persistido en localStorage por contrato). */
  const [ccdExpanded, setCcdExpanded] = useState(() => ({}))
  /** Tarjeta «Formatos Subcontratista» (corte + memorias): abierta/cerrada por contrato. Por defecto recogida. */
  const [formatosSubAbierto, setFormatosSubAbierto] = useState(false)
  /** Tarjeta «Formatos Semanales» (conciliación por semana): mismo patrón que subcontratista. */
  const [formatosSemAbierto, setFormatosSemAbierto] = useState(false)
  /** Sub-tarjetas por formato CCD (plantilla escalable: primera = corte, segunda = memorias). Por defecto recogidas. */
  const [formatoCorte001Abierto, setFormatoCorte001Abierto] = useState(false)
  /** Popup de conciliación CC-SUB-001 (antes de vista previa / tras Enviar). */
  const [corteConcPopupOpen, setCorteConcPopupOpen] = useState(false)
  const [corteConcEnviado, setCorteConcEnviado] = useState(false)
  const [formatoMemorias002Abierto, setFormatoMemorias002Abierto] = useState(false)
  /** CC-SUB-002: bloque «Todos los ítems» + filas por código; recogido por defecto. */
  const [ccSub002ListadoItemsAbierto, setCcSub002ListadoItemsAbierto] = useState(false)
  const [formatoSem001Abierto, setFormatoSem001Abierto] = useState(false)
  const [formatoSem002Abierto, setFormatoSem002Abierto] = useState(false)
  /** CC-SEM-002: mismo patrón que CC-SUB-002. */
  const [ccSem002ListadoItemsAbierto, setCcSem002ListadoItemsAbierto] = useState(false)
  /** Preacta mensual CC-MES (acta RPO); cerrada por defecto. */
  const [formatosMesAbierto, setFormatosMesAbierto] = useState(false)
  /** Formatos de entidades contratantes (p. ej. IDU FO-EO-04); cerrada por defecto. */
  const [formatosEntExtAbierto, setFormatosEntExtAbierto] = useState(false)
  /** Subsistema seleccionado para la vista previa del FO-IDU-EO-04-V2 */
  const [subsistemaFoEo04, setSubsistemaFoEo04] = useState('vial')
  /** Acta seleccionada para la vista previa del FO-IDU-EO-04-V2 */
  const [actaIdFoEo04, setActaIdFoEo04] = useState('')
  /** Nombre del supervisor(a) — se persiste en localStorage por contrato */
  const [supervisorFoEo04, setSupervisorFoEo04] = useState('')
  /** Job de generación progresiva de PDF para FO-IDU-EO-04-V2 */
  const [foEo04Job, setFoEo04Job] = useState(null)
  // { id, status, pct, msg, currentItem, totalItems, pdfUrl, error }
  const foEo04JobPollRef = useRef(null)
  const foEo04TimerRef = useRef(null)
  const [foEo04LastJobId, setFoEo04LastJobId] = useState(null)
  /** Ventana previa a la vista previa / al PDF: elige qué formatos entran. */
  const [foEo04SelAbierta, setFoEo04SelAbierta] = useState(false)
  const [foEo04SelIntent, setFoEo04SelIntent] = useState('preview')
  const [foEo04SelFilas, setFoEo04SelFilas] = useState([])
  const [foEo04SelCargando, setFoEo04SelCargando] = useState(false)
  const [foEo04SelError, setFoEo04SelError] = useState('')
  const [foEo04SelSet, setFoEo04SelSet] = useState(() => new Set())
  /** null = todas las fotos del acta (como hoy). Lista = solo los formatos elegidos. */
  const [foEo04ClavesPdf, setFoEo04ClavesPdf] = useState(null)
  const foEo04SeleccionRef = useRef(null)
  const foEo04FirmaJobRef = useRef('todos')
  const [foEo04OrientarModal, setFoEo04OrientarModal] = useState(false)
  const [foEo04OrientarIdx, setFoEo04OrientarIdx] = useState(0)
  const [fotosActaFoEo04, setFotosActaFoEo04] = useState([])
  const [fotosActaFoEo04Cargando, setFotosActaFoEo04Cargando] = useState(false)
  const [rotandoImagenFoEo04, setRotandoImagenFoEo04] = useState(null)
  const [formatoMes001Abierto, setFormatoMes001Abierto] = useState(false)
  const [formatoMes002Abierto, setFormatoMes002Abierto] = useState(false)
  /** Popup de conciliación CC-MES-001 (antes de vista previa / tras Enviar). */
  const [actaMesConcPopupOpen, setActaMesConcPopupOpen] = useState(false)
  const [actaMesConcEnviado, setActaMesConcEnviado] = useState(false)
  /** Pregunta al descargar el informe mensual si hay ítems NP-. null = cerrada. */
  const [preguntaNpAbierta, setPreguntaNpAbierta] = useState(false)
  const preguntaNpResolveRef = useRef(null)
  const npEleccionLockRef = useRef(false)
  const tieneNpCacheRef = useRef({ key: '', valor: null })
  /** CC-MES-002: filas por ítem; recogido por defecto (mismo criterio que CC-SUB/CC-SEM). */
  const [ccMes002ListadoItemsAbierto, setCcMes002ListadoItemsAbierto] = useState(false)
  const [itemsSemanal, setItemsSemanal] = useState([])
  const [cargandoItemsSemanal, setCargandoItemsSemanal] = useState(false)
  const [itemsMensual, setItemsMensual] = useState([])
  const [cargandoItemsMensual, setCargandoItemsMensual] = useState(false)
  /** Panel «Biblioteca CCD» (derecha superior): contraído por defecto. */
  const [biblioPanelAbierto, setBiblioPanelAbierto] = useState(false)

  /** Vista previa: PDF en modal (blob). */
  const [vistaPrevia, setVistaPrevia] = useState(null)
  /** null | 'corte' | 'todos' | 'sem001' | 'mes001' | 'sem2-all' | 's2:'+item | string (item corte) — Excel en curso */
  const [excelBusy, setExcelBusy] = useState(null)
  const [firmaCorteBusy, setFirmaCorteBusy] = useState(false)
  /** Firmas ya registradas en el corte por código de formato (misma tabla; slots Elaboró/Revisó). */
  const [firmasCcd, setFirmasCcd] = useState({
    'CC-SUB-001': null,
    'CC-SUB-002': null,
    'CC-SEM-001': null,
    'CC-SEM-002': null,
    'CC-MES-001': null,
    'CC-MES-002': null,
    'CC-GER-001': null,
    'FO-IDU-EO-04-V2': null,
  })
  const [registrarFirmaBusy, setRegistrarFirmaBusy] = useState(false)
  // null | { fase:'cargando', tipo } | { fase:'ok', tipo, datos } | { fase:'error', tipo, mensaje }

  const [semanasConc, setSemanasConc] = useState([])
  const [actasConc, setActasConc] = useState([])
  const [semanaConcId, setSemanaConcId] = useState('')
  const [actaConcId, setActaConcId] = useState('')
  /** Niveles activos del contrato para selector Preacta mensual (CC-MES). */
  const [nivelesValidacionMes, setNivelesValidacionMes] = useState([])
  /** Nivel de aprobación elegido; default = nivel_maximo del contrato. */
  const [nivelAprobacionMes, setNivelAprobacionMes] = useState(null)
  const [cargandoNivelesMes, setCargandoNivelesMes] = useState(false)
  /** CC-GER-001: acta presente = RPO en período (misma lógica que matriz SICOE), vía /json/informe-gerencia-matriz. */
  const [gerAutoActaId, setGerAutoActaId] = useState(null)
  const [gerMatDato, setGerMatDato] = useState(null)
  const [gerMatrizCargando, setGerMatrizCargando] = useState(false)
  /** null | { seg, origen: 'preview' | 'download' } */
  const [gerPdfProgreso, setGerPdfProgreso] = useState(null)
  const [formatosInformeGerAbierto, setFormatosInformeGerAbierto] = useState(false)
  const [formatoGer001Abierto, setFormatoGer001Abierto] = useState(false)
  /** Descarga PDF conciliación (CC-SEM / CC-MES): independiente del registro de firma. */
  const [concPdfBusy, setConcPdfBusy] = useState(false)
  /** null o código de formato mientras corre POST registrar-firma (un botón no bloquea al otro). */
  const [firmaRegistroBusy, setFirmaRegistroBusy] = useState(null)
  const [cargandoSemanasConc, setCargandoSemanasConc] = useState(false)
  const semanasConcFetchRef = useRef(null)
  const biblioCcdVisible = biblioCcd.filter(
    (fmt) => !esPerfilInterventoria || fmt.acceso_interventoria === true
  )
  const biblioCcdInternos = biblioCcdVisible.filter((f) => f.grupo_ccd !== 'entidades_externas')
  const biblioCcdEntidadesExternas = biblioCcdVisible.filter((f) => f.grupo_ccd === 'entidades_externas')
  const biblioCcdListaPlana = [
    ...(biblioCcdInternos.length
      ? [{ _tipo: 'titulo', _key: 'tit-clara', texto: 'Plantillas ClaraCore (CCD)' }]
      : []),
    ...biblioCcdInternos.map((fmt) => ({ _tipo: 'fmt', _key: `fmt-${fmt.codigo}`, fmt })),
    ...(biblioCcdEntidadesExternas.length
      ? [{ _tipo: 'titulo', _key: 'tit-ext', texto: 'Formatos Entidades Externas' }]
      : []),
    ...biblioCcdEntidadesExternas.map((fmt) => ({ _tipo: 'fmt', _key: `fmt-${fmt.codigo}`, fmt })),
  ]

  const subCcd001Vis =
    !esPerfilInterventoria ||
    biblioCcd.length === 0 ||
    biblioCcdVisible.some((f) => f.codigo === 'CC-SUB-001')
  const subCcd002Vis =
    !esPerfilInterventoria ||
    biblioCcd.length === 0 ||
    biblioCcdVisible.some((f) => f.codigo === 'CC-SUB-002')
  const mostrarBloqueFormatosSub = subCcd001Vis || subCcd002Vis

  const subSel   = subs.find(s => String(s.id) === subId)   || null
  const corteSel = cortes.find(c => String(c.id) === corteId) || null
  const actaSel = actasConc.find((a) => String(a.id) === String(actaConcId)) || null

  useEffect(() => {
    if (!contratoId) {
      setSubs([])
      setBiblioCcd([])
      setFirmantesCcd([])
      setActasConc([])
      setActaIdFoEo04('')
      setSubId('')
      setCorteId('')
      setCortes([])
      setItems([])
      setSemanasConc([])
      semanasConcFetchRef.current = null
      return
    }
    setActaIdFoEo04('')
    setSubId('')
    setCorteId('')
    setCortes([])
    setItems([])
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada. Ingresa de nuevo para generar informes.')
      return
    }
    setSemanasConc([])
    semanasConcFetchRef.current = null
    setCargandoSub(true)
    setError(null)
    const firmantesP = puedeEditarCcd
      ? fetchConFallback(`/informes/${contratoId}/ccd/firmantes-candidatos`, {
          headers: { Authorization: `Bearer ${authToken}` },
        }).then((r) => (r.ok ? r.json() : []))
      : Promise.resolve([])

    Promise.all([
      fetchConFallback(`/informes/${contratoId}/subcontratistas`, {
        headers: { Authorization: `Bearer ${authToken}` },
      }).then(async (r) => (r.ok ? r.json() : [])),
      fetchConFallback(`/informes/${contratoId}/ccd/biblioteca`, {
        headers: { Authorization: `Bearer ${authToken}` },
      }).then(async (r) => (r.ok ? r.json() : [])),
      firmantesP,
      fetchConFallback(`/informes/${contratoId}/ccd/actas-rpo`, {
        headers: { Authorization: `Bearer ${authToken}` },
      }).then(async (r) => {
        if (r.ok) return r.json()
        if (r.status === 403) {
          throw new Error('Sin permiso para listar actas RPO (Informes CCD: Ver, Validar o Exportar).')
        }
        throw new Error(await leerErrorRespuesta(r))
      }),
    ])
      .then(([subData, bib, cand, act]) => {
        setSubs(Array.isArray(subData) ? subData : [])
        setBiblioCcd(Array.isArray(bib) ? bib : [])
        setFirmantesCcd(Array.isArray(cand) ? cand : [])
        setActasConc(Array.isArray(act) ? act : [])
        const b = Array.isArray(bib) ? bib : []
        const blank = (cod) => ({
          elaboro_nombre: '',
          elaboro_cargo: '',
          elaboro_usuario_id: null,
          elaboro2_nombre: '',
          elaboro2_cargo: '',
          elaboro2_usuario_id: null,
          reviso_nombre: '',
          reviso_cargo: '',
          reviso_usuario_id: null,
          reviso2_nombre: '',
          reviso2_cargo: '',
          reviso2_usuario_id: null,
          aprobo_nombre: '',
          aprobo_cargo: '',
          aprobo_usuario_id: null,
          estilo_pdf: estiloDefectoCcd(cod),
        })
        setCfgFirmaCcd(() => {
          const next = {}
          for (const row of b) {
            const cod = row?.codigo
            const cf = row?.config_firma
            if (!cod || !cf || typeof cf !== 'object') continue
            const base = blank(cod)
            const es = cf.estilo_pdf && typeof cf.estilo_pdf === 'object' ? cf.estilo_pdf : {}
            next[cod] = {
              ...base,
              elaboro_nombre: cf.elaboro_nombre ?? '',
              elaboro_cargo: cf.elaboro_cargo ?? '',
              elaboro_usuario_id: cf.elaboro_usuario_id ?? null,
              elaboro2_nombre: cf.elaboro2_nombre ?? '',
              elaboro2_cargo: cf.elaboro2_cargo ?? '',
              elaboro2_usuario_id: cf.elaboro2_usuario_id ?? null,
              reviso_nombre: cf.reviso_nombre ?? '',
              reviso_cargo: cf.reviso_cargo ?? '',
              reviso_usuario_id: cf.reviso_usuario_id ?? null,
              reviso2_nombre: cf.reviso2_nombre ?? '',
              reviso2_cargo: cf.reviso2_cargo ?? '',
              reviso2_usuario_id: cf.reviso2_usuario_id ?? null,
              aprobo_nombre: cf.aprobo_nombre ?? '',
              aprobo_cargo: cf.aprobo_cargo ?? '',
              aprobo_usuario_id: cf.aprobo_usuario_id ?? null,
              estilo_pdf: { ...base.estilo_pdf, ...es },
            }
          }
          return next
        })
      })
      .catch((err) => {
        const msg = String(err?.message || err || '')
        const corsHint = /failed to fetch|cors|networkerror|network error/i.test(msg)
          ? ' El navegador no pudo completar la petición al API (bloqueo CORS o servidor no disponible). Si el backend acaba de desplegarse, reinicie el App Service o espere unos minutos.'
          : ''
        setError(`Error cargando datos del contrato.${msg ? ` ${msg}` : ''}${corsHint}`)
        setSubs([])
        setBiblioCcd([])
        setFirmantesCcd([])
        setActasConc([])
      })
      .finally(() => setCargandoSub(false))
  }, [contratoId, puedeEditarCcd])

  const ccdExpandedStorageKey = contratoId != null ? `ccd_biblio_expanded_v2_${contratoId}` : null

  useEffect(() => {
    if (!ccdExpandedStorageKey) {
      setCcdExpanded({})
      return
    }
    try {
      const raw = localStorage.getItem(ccdExpandedStorageKey)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          setCcdExpanded(parsed)
        }
      }
    } catch {
      /* noop */
    }
  }, [ccdExpandedStorageKey])

  function toggleCcdFormato(codigo) {
    if (!ccdExpandedStorageKey) return
    setCcdExpanded((prev) => {
      const was = !!prev[codigo]
      const next = was ? {} : { [codigo]: true }
      try {
        localStorage.setItem(ccdExpandedStorageKey, JSON.stringify(next))
      } catch {
        /* noop */
      }
      return next
    })
  }

  const formatosSubStorageKey = contratoId != null ? `informes_formatos_sub_abierto_${contratoId}` : null

  useEffect(() => {
    if (!formatosSubStorageKey) {
      setFormatosSubAbierto(false)
      return
    }
    try {
      const raw = localStorage.getItem(formatosSubStorageKey)
      if (raw === 'true') setFormatosSubAbierto(true)
      else setFormatosSubAbierto(false)
    } catch {
      /* noop */
    }
  }, [formatosSubStorageKey])

  function toggleFormatosSub() {
    const next = !formatosSubAbierto
    if (next) irAGrupoInformes('sub')
    else irARaizInformes()
    if (formatosSubStorageKey) {
      try {
        localStorage.setItem(formatosSubStorageKey, String(next))
      } catch {
        /* noop */
      }
    }
  }

  /** Siempre recogido al cargar; no persistir en localStorage (evita que quede abierto entre visitas). */
  function toggleFormatosSem() {
    if (formatosSemAbierto) irARaizInformes()
    else irAGrupoInformes('sem')
  }

  useEffect(() => {
    if (!formatosSemAbierto) {
      setFormatoSem001Abierto(false)
      setFormatoSem002Abierto(false)
    }
  }, [formatosSemAbierto])

  function toggleFormatosMes() {
    if (formatosMesAbierto) irARaizInformes()
    else irAGrupoInformes('mes')
  }

  function toggleFormatosInformeGer() {
    if (formatosInformeGerAbierto) irARaizInformes()
    else irAGrupoInformes('ger')
  }

  useEffect(() => {
    if (!formatosMesAbierto) {
      setFormatoMes001Abierto(false)
      setFormatoMes002Abierto(false)
    }
  }, [formatosMesAbierto])

  /** Carga niveles activos del contrato al abrir Preacta mensual; default = último nivel. */
  useEffect(() => {
    if (!contratoId || !formatosMesAbierto) {
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setNivelesValidacionMes([])
      setNivelAprobacionMes(null)
      return
    }
    let cancelled = false
    setCargandoNivelesMes(true)
    fetchConFallback(`/sicoe-obra/${contratoId}/niveles-validacion`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return
        const activos = Array.isArray(d?.niveles_activos)
          ? d.niveles_activos.map((n) => parseInt(n, 10)).filter((n) => Number.isFinite(n) && n >= 1 && n <= 6)
          : []
        const detalle = Array.isArray(d?.niveles) ? d.niveles : []
        const opts = (activos.length ? activos : [1, 2, 3]).map((n) => {
          const row = detalle.find((x) => Number(x?.nivel) === n)
          return {
            nivel: n,
            encabezado: (row?.encabezado || `Nivel ${n}`).trim(),
          }
        })
        setNivelesValidacionMes(opts)
        const mx = Number.isFinite(Number(d?.nivel_maximo))
          ? Number(d.nivel_maximo)
          : (opts.length ? opts[opts.length - 1].nivel : null)
        setNivelAprobacionMes((prev) => {
          if (prev != null && opts.some((o) => o.nivel === prev)) return prev
          return mx
        })
      })
      .catch(() => {
        if (!cancelled) {
          setNivelesValidacionMes([{ nivel: 1, encabezado: 'Nivel 1' }, { nivel: 2, encabezado: 'Nivel 2' }, { nivel: 3, encabezado: 'Nivel 3' }])
          setNivelAprobacionMes((prev) => (prev != null ? prev : 3))
        }
      })
      .finally(() => {
        if (!cancelled) setCargandoNivelesMes(false)
      })
    return () => {
      cancelled = true
    }
  }, [contratoId, formatosMesAbierto])

  /** Query `nivel_aprobacion` para todas las rutas CC-MES (items, PDF, Excel). */
  function withQsNivelAprobacionMes(path, extraParams) {
    const s = String(path || '')
    const qi = s.indexOf('?')
    const base = qi === -1 ? s : s.slice(0, qi)
    const params = new URLSearchParams(qi === -1 ? '' : s.slice(qi + 1))
    if (nivelAprobacionMes != null && nivelAprobacionMes !== '') {
      params.set('nivel_aprobacion', String(nivelAprobacionMes))
    }
    if (extraParams && typeof extraParams === 'object') {
      Object.entries(extraParams).forEach(([k, v]) => {
        if (v != null && v !== '') params.set(k, String(v))
      })
    }
    const q = params.toString()
    return q ? `${base}?${q}` : base
  }

  useEffect(() => {
    if (!formatoMemorias002Abierto) setCcSub002ListadoItemsAbierto(false)
  }, [formatoMemorias002Abierto])

  useEffect(() => {
    if (!formatoSem002Abierto) setCcSem002ListadoItemsAbierto(false)
  }, [formatoSem002Abierto])

  useEffect(() => {
    if (!formatoMes002Abierto) setCcMes002ListadoItemsAbierto(false)
  }, [formatoMes002Abierto])

  /** FO-EO-04: supervisor guardado + acta por defecto (actas = actasConc, ya cargadas con el contrato). */
  useEffect(() => {
    if (!formatosEntExtAbierto || !contratoId) return
    const savedSup = localStorage.getItem(`supervisor_fo_eo_04_${contratoId}`) || ''
    setSupervisorFoEo04(savedSup)
    if (cargandoSub || !actasConc.length) return
    const idsValidos = new Set(actasConc.map((a) => String(a.id)))
    if (!actaIdFoEo04 || !idsValidos.has(String(actaIdFoEo04))) {
      setActaIdFoEo04(String(actasConc[0].id))
    }
  }, [formatosEntExtAbierto, contratoId, actasConc, actaIdFoEo04, cargandoSub])

  /** Al cambiar acta/subsistema el PDF generado deja de ser válido: olvidar el job para
   *  no sellar/descargar un acta que ya no corresponde a lo seleccionado. */
  useEffect(() => {
    setFoEo04LastJobId(null)
  }, [actaIdFoEo04, subsistemaFoEo04])

  /** Semanas (pesado en servidor): solo al abrir «Formatos Semanales»; una vez por contrato. */
  useEffect(() => {
    if (!contratoId || !formatosSemAbierto) return
    if (semanasConcFetchRef.current === contratoId) return
    const authToken = getAuthToken()
    if (!authToken) return
    let cancelled = false
    setCargandoSemanasConc(true)
    fetchConFallback(`/informes/${contratoId}/ccd/semanas`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((r) => (r.ok ? r.json() : []))
      .then((sem) => {
        if (cancelled) return
        setSemanasConc(Array.isArray(sem) ? sem : [])
        semanasConcFetchRef.current = contratoId
      })
      .catch(() => {
        if (!cancelled) setSemanasConc([])
      })
      .finally(() => {
        if (!cancelled) setCargandoSemanasConc(false)
      })
    return () => {
      cancelled = true
    }
  }, [contratoId, formatosSemAbierto])

  useEffect(() => {
    if (contratoId == null || contratoId === '' || !corteId) {
      setFirmasCcd((prev) => ({ ...prev, 'CC-SUB-001': null, 'CC-SUB-002': null }))
      return
    }
    const authToken = getAuthToken()
    if (!authToken) return
    let cancelled = false
    const codigos = ['CC-SUB-001', 'CC-SUB-002']
    Promise.all(
      codigos.map((cod) =>
        fetchConFallback(
          `/informes/${contratoId}/ccd/corte/${corteId}/firmas-registradas/${encodeURIComponent(cod)}`,
          { headers: { Authorization: `Bearer ${authToken}` } }
        ).then((r) => (r.ok ? r.json() : null))
      )
    )
      .then((arr) => {
        if (cancelled) return
        setFirmasCcd((prev) => ({
          ...prev,
          'CC-SUB-001': arr[0],
          'CC-SUB-002': arr[1],
        }))
      })
      .catch(() => {
        if (!cancelled) {
          setFirmasCcd((prev) => ({ ...prev, 'CC-SUB-001': null, 'CC-SUB-002': null }))
        }
      })
    return () => {
      cancelled = true
    }
  }, [contratoId, corteId])

  useEffect(() => {
    if (contratoId == null || contratoId === '' || !semanaConcId) {
      setFirmasCcd((prev) => ({ ...prev, 'CC-SEM-001': null, 'CC-SEM-002': null }))
      return
    }
    const sid = parseInt(String(semanaConcId), 10)
    if (!Number.isFinite(sid)) {
      setFirmasCcd((prev) => ({ ...prev, 'CC-SEM-001': null, 'CC-SEM-002': null }))
      return
    }
    const authToken = getAuthToken()
    if (!authToken) return
    let cancelled = false
    const codigos = ['CC-SEM-001', 'CC-SEM-002']
    Promise.all(
      codigos.map((cod) =>
        fetchConFallback(
          `/informes/${contratoId}/ccd/contexto/semana/${sid}/firmas-registradas/${encodeURIComponent(cod)}`,
          { headers: { Authorization: `Bearer ${authToken}` } }
        ).then((r) => (r.ok ? r.json() : null))
      )
    )
      .then((arr) => {
        if (cancelled) return
        setFirmasCcd((prev) => ({
          ...prev,
          'CC-SEM-001': arr[0],
          'CC-SEM-002': arr[1],
        }))
      })
      .catch(() => {
        if (!cancelled) {
          setFirmasCcd((prev) => ({ ...prev, 'CC-SEM-001': null, 'CC-SEM-002': null }))
        }
      })
    return () => {
      cancelled = true
    }
  }, [contratoId, semanaConcId])

  useEffect(() => {
    if (contratoId == null || contratoId === '' || !actaConcId) {
      setFirmasCcd((prev) => ({ ...prev, 'CC-MES-001': null, 'CC-MES-002': null }))
      return
    }
    const aid = parseInt(String(actaConcId), 10)
    if (!Number.isFinite(aid)) {
      setFirmasCcd((prev) => ({ ...prev, 'CC-MES-001': null, 'CC-MES-002': null }))
      return
    }
    const authToken = getAuthToken()
    if (!authToken) return
    let cancelled = false
    const codigos = ['CC-MES-001', 'CC-MES-002']
    Promise.all(
      codigos.map((cod) =>
        fetchConFallback(
          `/informes/${contratoId}/ccd/contexto/acta_rpo/${aid}/firmas-registradas/${encodeURIComponent(cod)}`,
          { headers: { Authorization: `Bearer ${authToken}` } }
        ).then((r) => (r.ok ? r.json() : null))
      )
    )
      .then((arr) => {
        if (cancelled) return
        setFirmasCcd((prev) => ({
          ...prev,
          'CC-MES-001': arr[0],
          'CC-MES-002': arr[1],
        }))
      })
      .catch(() => {
        if (!cancelled) {
          setFirmasCcd((prev) => ({ ...prev, 'CC-MES-001': null, 'CC-MES-002': null }))
        }
      })
    return () => {
      cancelled = true
    }
  }, [contratoId, actaConcId])

  useEffect(() => {
    if (contratoId == null || contratoId === '') {
      setFirmasCcd((prev) => ({ ...prev, 'CC-GER-001': null }))
      return
    }
    const raw = gerAutoActaId
    if (!raw) {
      setFirmasCcd((prev) => ({ ...prev, 'CC-GER-001': null }))
      return
    }
    const aid = parseInt(String(raw), 10)
    if (!Number.isFinite(aid)) {
      setFirmasCcd((prev) => ({ ...prev, 'CC-GER-001': null }))
      return
    }
    const authToken = getAuthToken()
    if (!authToken) return
    let cancelled = false
    const cod = 'CC-GER-001'
    fetchConFallback(
      `/informes/${contratoId}/ccd/contexto/acta_rpo/${aid}/firmas-registradas/${encodeURIComponent(cod)}`,
      { headers: { Authorization: `Bearer ${authToken}` } }
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return
        setFirmasCcd((prev) => ({ ...prev, 'CC-GER-001': data }))
      })
      .catch(() => {
        if (!cancelled) setFirmasCcd((prev) => ({ ...prev, 'CC-GER-001': null }))
      })
    return () => {
      cancelled = true
    }
  }, [contratoId, gerAutoActaId])

  // Carga firmas registradas para FO-IDU-EO-04-V2 cuando cambia el acta seleccionada
  useEffect(() => {
    const cod = 'FO-IDU-EO-04-V2'
    if (contratoId == null || contratoId === '' || !actaIdFoEo04) {
      setFirmasCcd((prev) => ({ ...prev, [cod]: null }))
      return
    }
    const aid = parseInt(String(actaIdFoEo04), 10)
    if (!Number.isFinite(aid)) {
      setFirmasCcd((prev) => ({ ...prev, [cod]: null }))
      return
    }
    const authToken = getAuthToken()
    if (!authToken) return
    let cancelled = false
    fetchConFallback(
      `/informes/${contratoId}/ccd/contexto/acta_rpo/${aid}/firmas-registradas/${encodeURIComponent(cod)}`,
      { headers: { Authorization: `Bearer ${authToken}` } }
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (!cancelled) setFirmasCcd((prev) => ({ ...prev, [cod]: data })) })
      .catch(() => { if (!cancelled) setFirmasCcd((prev) => ({ ...prev, [cod]: null })) })
    return () => { cancelled = true }
  }, [contratoId, actaIdFoEo04])

  const imagenesUnicasFoEo04 = (() => {
    const out = []
    const seenF = new Set()
    const seenG = new Set()
    const permitidas =
      Array.isArray(foEo04ClavesPdf) && foEo04ClavesPdf.length
        ? new Set(foEo04ClavesPdf.map(claveFoEo04))
        : null
    for (const row of fotosActaFoEo04) {
      if (permitidas && !permitidas.has(claveFoEo04(row))) continue
      if (row.foto_numero != null && row.foto_url && !seenF.has(row.foto_numero)) {
        seenF.add(row.foto_numero)
        out.push({
          tipo: 'foto',
          numero: row.foto_numero,
          url: row.foto_url,
          etiqueta: row.item_descripcion || `Foto #${row.foto_numero}`,
        })
      }
      if (row.grafico_numero != null && row.grafico_url && !seenG.has(row.grafico_numero)) {
        seenG.add(row.grafico_numero)
        out.push({
          tipo: 'grafico',
          numero: row.grafico_numero,
          url: row.grafico_url,
          etiqueta: row.item_descripcion || `Gráfico #${row.grafico_numero}`,
        })
      }
    }
    return out
  })()

  useEffect(() => {
    if (foEo04OrientarIdx >= imagenesUnicasFoEo04.length && imagenesUnicasFoEo04.length > 0) {
      setFoEo04OrientarIdx(0)
    }
  }, [imagenesUnicasFoEo04.length, foEo04OrientarIdx])

  const imagenFoEo04Activa = imagenesUnicasFoEo04[foEo04OrientarIdx] || null

  const rotarImagenFoEo04 = async (numero, tipo = 'foto') => {
    if (contratoId == null || !numero || rotandoImagenFoEo04) return
    const authToken = getAuthToken()
    if (!authToken) return
    const key = `${tipo}-${numero}`
    setRotandoImagenFoEo04(key)
    try {
      const path =
        tipo === 'grafico'
          ? `/sicoe-obra/${contratoId}/graficos/${numero}/rotar`
          : `/sicoe-obra/${contratoId}/fotos/${numero}/rotar`
      const r = await fetchConFallback(path, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ angle: 90 }),
      })
      if (!r.ok) throw new Error(await leerErrorRespuesta(r))
      const data = await r.json().catch(() => ({}))
      const urlKey = tipo === 'grafico' ? 'grafico_url' : 'foto_url'
      const nuevaUrl = (data.url || '').trim()
      const urlConCache = nuevaUrl
        ? `${nuevaUrl}${nuevaUrl.includes('?') ? '&' : '?'}_cc=${Date.now()}`
        : ''
      setFotosActaFoEo04((prev) =>
        prev.map((row) => {
          const n = tipo === 'grafico' ? row.grafico_numero : row.foto_numero
          return n === numero
            ? { ...row, [urlKey]: urlConCache || row[urlKey] }
            : row
        }),
      )
      setFoEo04LastJobId(null)
    } catch (e) {
      setError(e?.message || 'No se pudo rotar la imagen.')
    } finally {
      setRotandoImagenFoEo04(null)
    }
  }

  useEffect(() => {
    setFoEo04LastJobId(null)
    foEo04SeleccionRef.current = null
    foEo04FirmaJobRef.current = 'todos'
    setFoEo04ClavesPdf(null)
  }, [contratoId, actaIdFoEo04, subsistemaFoEo04, supervisorFoEo04])

  useEffect(() => {
    if (contratoId == null || contratoId === '' || !actaIdFoEo04) {
      setFotosActaFoEo04([])
      return
    }
    const authToken = getAuthToken()
    if (!authToken) return
    let cancelled = false
    setFotosActaFoEo04Cargando(true)
    fetchConFallback(
      `/informes/${contratoId}/ccd/fo-eo-04/fotos-acta?acta_id=${encodeURIComponent(actaIdFoEo04)}`,
      { headers: { Authorization: `Bearer ${authToken}` } },
    )
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => {
        if (!cancelled) setFotosActaFoEo04(Array.isArray(rows) ? rows : [])
      })
      .catch(() => { if (!cancelled) setFotosActaFoEo04([]) })
      .finally(() => { if (!cancelled) setFotosActaFoEo04Cargando(false) })
    return () => { cancelled = true }
  }, [contratoId, actaIdFoEo04])

  useEffect(() => {
    if (contratoId == null || contratoId === '') {
      setGerAutoActaId(null)
      setGerMatDato(null)
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setGerAutoActaId(null)
      setGerMatDato(null)
      return
    }
    let cancelled = false
    setGerMatrizCargando(true)
    fetchConFallback(`/informes/${contratoId}/json/informe-gerencia-matriz?refresh=1`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return
        if (!d) {
          setGerMatDato(null)
          setGerAutoActaId(null)
          return
        }
        setGerMatDato(d)
        const id = d?.acta_presente?.id
        if (id != null) setGerAutoActaId(String(id))
        else setGerAutoActaId(null)
      })
      .catch(() => {
        if (!cancelled) {
          setGerAutoActaId(null)
          setGerMatDato(null)
        }
      })
      .finally(() => {
        if (!cancelled) setGerMatrizCargando(false)
      })
    return () => {
      cancelled = true
    }
  }, [contratoId])

  useEffect(() => {
    if (!contratoId || !semanaConcId || !formatosSemAbierto) {
      setItemsSemanal([])
      return
    }
    const sid = parseInt(String(semanaConcId), 10)
    if (!Number.isFinite(sid)) {
      setItemsSemanal([])
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setItemsSemanal([])
      return
    }
    let cancelled = false
    setCargandoItemsSemanal(true)
    fetchConFallback(`/informes/${contratoId}/ccd/conciliacion/semana/${sid}/items`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return
        setItemsSemanal(Array.isArray(d?.items) ? d.items : [])
      })
      .catch(() => {
        if (!cancelled) setItemsSemanal([])
      })
      .finally(() => {
        if (!cancelled) setCargandoItemsSemanal(false)
      })
    return () => {
      cancelled = true
    }
  }, [contratoId, semanaConcId, formatosSemAbierto])

  useEffect(() => {
    if (!contratoId || !actaConcId || !formatosMesAbierto) {
      setItemsMensual([])
      return
    }
    const aid = parseInt(String(actaConcId), 10)
    if (!Number.isFinite(aid)) {
      setItemsMensual([])
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setItemsMensual([])
      return
    }
    let cancelled = false
    setCargandoItemsMensual(true)
    const pathItems = withQsNivelAprobacionMes(
      `/informes/${contratoId}/ccd/conciliacion/acta/${aid}/items`
    )
    fetchConFallback(pathItems, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return
        setItemsMensual(Array.isArray(d?.items) ? d.items : [])
      })
      .catch(() => {
        if (!cancelled) setItemsMensual([])
      })
      .finally(() => {
        if (!cancelled) setCargandoItemsMensual(false)
      })
    return () => {
      cancelled = true
    }
  }, [contratoId, actaConcId, formatosMesAbierto, nivelAprobacionMes])

  function onSubChange(e) {
    const id = e.target.value
    setSubId(id); setCorteId(''); setCortes([]); setItems([]); setError(null)
    if (!id) return
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada. Ingresa de nuevo para generar informes.')
      return
    }
    setCargandoCor(true)
    fetchConFallback(`/informes/${contratoId}/cortes/${id}`,
      { headers: { Authorization: `Bearer ${authToken}` } })
      .then(r => r.json())
      .then(d => setCortes(Array.isArray(d) ? d : []))
      .catch(() => setError('Error cargando cortes'))
      .finally(() => setCargandoCor(false))
  }

  function onCorteChange(e) {
    const id = e.target.value
    setCorteId(id); setItems([]); setError(null)
    setCorteConcEnviado(false)
    setCorteConcPopupOpen(false)
    if (!id) return
    cargarItemsCorte(id, filtroSubAprobacion)
    const authToken = getAuthToken()
    if (authToken && contratoId != null) {
      const pathConc = pathConFiltroSubAprobacion(
        `/informes/${encodeURIComponent(contratoId)}/corte-sub/${encodeURIComponent(id)}/conciliacion`,
        filtroSubAprobacion,
      )
      fetchConFallback(pathConc, { headers: { Authorization: `Bearer ${authToken}` } })
        .then(async (r) => {
          if (!r?.ok) return
          const j = await r.json()
          setCorteConcEnviado(!!j.enviado)
        })
        .catch(() => {})
    }
  }

  function cargarItemsCorte(id, filtro = filtroSubAprobacion) {
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada. Ingresa de nuevo para generar informes.')
      return
    }
    setCargandoIt(true)
    const qs = pathConFiltroSubAprobacion('', filtro).replace(/^\?/, '')
    const url = `/informes/${contratoId}/items-corte/${id}${qs ? `?${qs}` : ''}`
    fetchConFallback(url, { headers: { Authorization: `Bearer ${authToken}` } })
      .then(r => r.json())
      .then(d => setItems(Array.isArray(d) ? d : []))
      .catch(() => setError('Error cargando ítems'))
      .finally(() => setCargandoIt(false))
  }

  function onFiltroSubAprobacionChange(next) {
    if (next === filtroSubAprobacion) return
    setFiltroSubAprobacion(next)
    if (corteId) {
      setItems([])
      setError(null)
      cargarItemsCorte(corteId, next)
    }
  }

  function pathSubConFiltro(path, extraParams) {
    const extras = { ...(extraParams || {}) }
    if (puedeEditarCcd && filtroSinValidacion) {
      extras.sin_validacion = 'true'
    }
    return pathConFiltroSubAprobacion(path, filtroSubAprobacion, extras)
  }

  function detenerTimerFoEo04() {
    if (foEo04TimerRef.current) {
      clearInterval(foEo04TimerRef.current)
      foEo04TimerRef.current = null
    }
  }

  function iniciarTimerFoEo04() {
    detenerTimerFoEo04()
    const t0 = Date.now()
    foEo04TimerRef.current = setInterval(() => {
      const seg = Math.round((Date.now() - t0) / 1000)
      setVistaPrevia((prev) =>
        prev?.fase === 'progreso' && prev?.tipo === 'idu-plantilla-vacia' ? { ...prev, seg } : prev,
      )
    }, 1000)
  }

  function cerrarVistaPrevia() {
    detenerTimerFoEo04()
    setVistaPrevia((prev) => {
      if (prev?.pdfUrl) {
        try {
          URL.revokeObjectURL(prev.pdfUrl)
        } catch {
          /* noop */
        }
      }
      return null
    })
  }

  /** Abre popup de conciliación; la vista previa PDF solo tras (o con) corte enviado. */
  async function abrirConciliacionCorte() {
    if (contratoId == null || contratoId === '' || !corteId) {
      setError('Selecciona contrato y corte.')
      return
    }
    setCorteConcPopupOpen(true)
  }

  async function descargarPdfCorteConsolidado() {
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !corteId) {
      setError('Selecciona contrato y corte.')
      return
    }
    setFirmaCorteBusy(true)
    setError(null)
    try {
      const cid = encodeURIComponent(contratoId)
      const cor = encodeURIComponent(corteId)
      const pathPdf = pathSubConFiltro(`/informes/${cid}/pdf/corte-subcontratista/${cor}/consolidado`)
      const r = await fetchConFallback(pathPdf, { headers: { Authorization: `Bearer ${authToken}` } })
      if (!r || !r.ok) {
        const msg = r ? await leerErrorRespuesta(r) : 'Sin respuesta'
        setError(msg)
        return
      }
      const avisos = r.headers.get('X-ClaraCore-Avisos')
      if (avisos) {
        setError(`Consolidado con avisos: ${avisos}`)
      }
      const blob = await r.blob()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `CC-SUB-001_corte_${corteId}_consolidado.pdf`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 4000)
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setFirmaCorteBusy(false)
    }
  }

  /** Vista previa = mismo PDF que genera el servidor (la ruta JSON fallaba en algunos entornos). */
  async function abrirVistaPreviaCorte() {
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !corteId) {
      setVistaPrevia({ fase: 'error', tipo: 'corte', mensaje: 'Selecciona contrato y corte.' })
      return
    }
    setVistaPrevia((prev) => {
      if (prev?.pdfUrl) {
        try {
          URL.revokeObjectURL(prev.pdfUrl)
        } catch {
          /* noop */
        }
      }
      return { fase: 'cargando', tipo: 'corte' }
    })
    setError(null)
    const opts = { headers: { Authorization: `Bearer ${authToken}` } }
    const cid = encodeURIComponent(contratoId)
    const cor = encodeURIComponent(corteId)
    const pathPdf = pathSubConFiltro(`/informes/${cid}/pdf/corte-subcontratista/${cor}`)
    try {
      const r = await fetchConFallback(pathPdf, opts)
      if (!r || !r.ok) {
        const msg = r ? await leerErrorRespuesta(r) : 'Sin respuesta'
        setVistaPrevia({ fase: 'error', tipo: 'corte', mensaje: msg })
        return
      }
      let blob
      try {
        blob = await leerRespuestaComoPdfBlob(r)
      } catch (ePdf) {
        setVistaPrevia({ fase: 'error', tipo: 'corte', mensaje: String(ePdf?.message || ePdf) })
        return
      }
      const pdfUrl = URL.createObjectURL(blob)
      const nombreArchivo = asegurarNombreArchivoPdf(
        nombreArchivoDesdeContentDisposition(r.headers.get('content-disposition')) || 'CC-SUB-001.pdf',
      )
      setVistaPrevia({
        fase: 'ok',
        tipo: 'corte-pdf',
        pdfUrl,
        pdfBlob: blob,
        mimeTipo: 'application/pdf',
        nombreArchivo,
        sinConciliar: !corteConcEnviado && !filtroSinValidacion,
        sinValidacionSub: !!filtroSinValidacion,
        rutaSello: pathSubConFiltro(`/informes/${cid}/pdf/corte-subcontratista/${cor}/con-sello-firma`),
        nombreArchivoSello: asegurarNombreArchivoPdf(nombreArchivo.replace(/\.pdf$/i, '') + '_firmado.pdf'),
      })
    } catch (e) {
      const msg = String(e?.message || e)
      setVistaPrevia({ fase: 'error', tipo: 'corte', mensaje: msg })
    }
  }

  /** PDF CC-SUB-001 + página de sello (firma del perfil, huella SHA-256, fecha, contrato). */
  async function descargarPdfCorteConSello() {
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !corteId) {
      setError('Selecciona contrato y corte.')
      return
    }
    setFirmaCorteBusy(true)
    setError(null)
    const opts = { headers: { Authorization: `Bearer ${authToken}` } }
    const cid = encodeURIComponent(contratoId)
    const cor = encodeURIComponent(corteId)
    const pathPdf = pathSubConFiltro(`/informes/${cid}/pdf/corte-subcontratista/${cor}/con-sello-firma`)
    try {
      const r = await fetchConFallback(pathPdf, opts)
      if (!r || !r.ok) {
        const msg = r ? await leerErrorRespuesta(r) : 'Sin respuesta'
        setError(msg)
        return
      }
      const blob = await r.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `CC-SUB-001_corte_${corteId}_firmado.pdf`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setFirmaCorteBusy(false)
    }
  }

  function rolFirmaPendiente(codigo) {
    const fmt = biblioCcd.find((f) => f.codigo === codigo)
    return slotFirmaPendienteCcd({
      codigo,
      formato: fmt,
      cfg: cfgFirmaCcd[codigo],
      firmas: firmasCcd[codigo],
      usuario,
    })
  }

  function botonRegistrarFirma(codigo, { busy, onClick }) {
    const slot = rolFirmaPendiente(codigo)
    if (!slot) return null
    const rol = etiquetaSlotFirmaCcd(slot)
    return (
      <button
        type="button"
        style={btnCcdToolbar(!!busy, 'firma')}
        onClick={onClick}
        disabled={!!busy}
        title={`Registrar tu firma de ${rol}`}
        aria-label={`Registrar mi firma de ${rol} en ${codigo}`}
      >
        {busy
          ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
          : <IconoFirmaRegistrar size={ui.iconSvg} />}
      </button>
    )
  }

  /** Registra en el servidor la URL de firma del perfil en el rol asignado en la Biblioteca CCD. */
  async function registrarMiFirmaCcd(formatoCodigo) {
    if (!rolFirmaPendiente(formatoCodigo)) {
      setError('No tienes un rol de firma pendiente en este formato.')
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !corteId) {
      setError('Selecciona contrato y corte.')
      return
    }
    setRegistrarFirmaBusy(true)
    setError(null)
    try {
      const cod = encodeURIComponent(formatoCodigo)
      const r = await fetchConFallback(
        `/informes/${contratoId}/ccd/corte/${corteId}/registrar-firma/${cod}`,
        { method: 'POST', headers: { Authorization: `Bearer ${authToken}` } }
      )
      if (!r?.ok) {
        const msg = await leerErrorRespuesta(r)
        setError(msg || 'No se pudo registrar la firma.')
        return
      }
      const rr = await fetchConFallback(
        `/informes/${contratoId}/ccd/corte/${corteId}/firmas-registradas/${cod}`,
        { headers: { Authorization: `Bearer ${authToken}` } }
      )
      if (rr?.ok) {
        const data = await rr.json()
        setFirmasCcd((prev) => ({ ...prev, [formatoCodigo]: data }))
      }
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setRegistrarFirmaBusy(false)
    }
  }

  async function abrirVistaPreviaMemoria(itemNumero) {
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !corteId) {
      setVistaPrevia({ fase: 'error', tipo: 'memoria', mensaje: 'Selecciona contrato y corte.', itemNumero })
      return
    }
    setVistaPrevia((prev) => {
      if (prev?.pdfUrl) {
        try {
          URL.revokeObjectURL(prev.pdfUrl)
        } catch {
          /* noop */
        }
      }
      return { fase: 'cargando', tipo: 'memoria', itemNumero }
    })
    setError(null)
    const opts = { headers: { Authorization: `Bearer ${authToken}` } }
    const cid = encodeURIComponent(contratoId)
    const cor = encodeURIComponent(corteId)
    const pathPdf = pathSubConFiltro(`/informes/${cid}/pdf/memoria-item/${cor}`, { item_numero: itemNumero })
    try {
      const r = await fetchConFallback(pathPdf, opts)
      if (!r || !r.ok) {
        const msg = r ? await leerErrorRespuesta(r) : 'Sin respuesta'
        setVistaPrevia({ fase: 'error', tipo: 'memoria', mensaje: msg, itemNumero })
        return
      }
      const blob = await r.blob()
      const pdfUrl = URL.createObjectURL(blob)
      setVistaPrevia({
        fase: 'ok',
        tipo: 'memoria-pdf',
        pdfUrl,
        itemNumero,
        sinValidacionSub: !!filtroSinValidacion,
      })
    } catch (e) {
      const msg = String(e?.message || e)
      setVistaPrevia({ fase: 'error', tipo: 'memoria', mensaje: msg, itemNumero })
    }
  }

  /** Un solo PDF con todas las memorias CC-SUB-002 del corte (mismo formato que por ítem, página nueva entre ítems). */
  async function abrirVistaPreviaMemoriaCorteCompleto() {
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !corteId) {
      setVistaPrevia({ fase: 'error', tipo: 'memoria-todos', mensaje: 'Selecciona contrato y corte.' })
      return
    }
    setVistaPrevia((prev) => {
      if (prev?.pdfUrl) {
        try {
          URL.revokeObjectURL(prev.pdfUrl)
        } catch {
          /* noop */
        }
      }
      return { fase: 'cargando', tipo: 'memoria-todos' }
    })
    setError(null)
    const opts = { headers: { Authorization: `Bearer ${authToken}` } }
    const cid = encodeURIComponent(contratoId)
    const cor = encodeURIComponent(corteId)
    const pathPdf = pathSubConFiltro(`/informes/${cid}/pdf/memoria-corte-completo/${cor}`)
    try {
      const r = await fetchConFallback(pathPdf, opts)
      if (!r || !r.ok) {
        const msg = r ? await leerErrorRespuesta(r) : 'Sin respuesta'
        setVistaPrevia({ fase: 'error', tipo: 'memoria-todos', mensaje: msg })
        return
      }
      const blob = await r.blob()
      const pdfUrl = URL.createObjectURL(blob)
      setVistaPrevia({
        fase: 'ok',
        tipo: 'memoria-pdf-todos',
        pdfUrl,
        sinValidacionSub: !!filtroSinValidacion,
      })
    } catch (e) {
      const msg = String(e?.message || e)
      setVistaPrevia({ fase: 'error', tipo: 'memoria-todos', mensaje: msg })
    }
  }

  async function abrirVistaPreviaCorteSemanal() {
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !semanaConcId) {
      setVistaPrevia({ fase: 'error', tipo: 'corte-sem', mensaje: 'Selecciona la semana.' })
      return
    }
    setVistaPrevia((prev) => {
      if (prev?.pdfUrl) {
        try {
          URL.revokeObjectURL(prev.pdfUrl)
        } catch {
          /* noop */
        }
      }
      return { fase: 'cargando', tipo: 'corte-sem' }
    })
    setError(null)
    const opts = { headers: { Authorization: `Bearer ${authToken}` } }
    const cid = encodeURIComponent(contratoId)
    const sid = encodeURIComponent(semanaConcId)
    const pathPdf = `/informes/${cid}/pdf/cc-sem-001/semana/${sid}`
    try {
      const r = await fetchConFallback(pathPdf, opts)
      if (!r || !r.ok) {
        const msg = r ? await leerErrorRespuesta(r) : 'Sin respuesta'
        setVistaPrevia({ fase: 'error', tipo: 'corte-sem', mensaje: msg })
        return
      }
      const blob = await r.blob()
      const pdfUrl = URL.createObjectURL(blob)
      setVistaPrevia({ fase: 'ok', tipo: 'corte-sem-pdf', pdfUrl })
    } catch (e) {
      const msg = String(e?.message || e)
      setVistaPrevia({ fase: 'error', tipo: 'corte-sem', mensaje: msg })
    }
  }

  async function abrirVistaPreviaMemoriaSemanal(itemNumero) {
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !semanaConcId) {
      setVistaPrevia({ fase: 'error', tipo: 'memoria-sem', mensaje: 'Selecciona la semana.', itemNumero })
      return
    }
    setVistaPrevia((prev) => {
      if (prev?.pdfUrl) {
        try {
          URL.revokeObjectURL(prev.pdfUrl)
        } catch {
          /* noop */
        }
      }
      return { fase: 'cargando', tipo: 'memoria-sem', itemNumero }
    })
    setError(null)
    const q = encodeURIComponent(itemNumero)
    const opts = { headers: { Authorization: `Bearer ${authToken}` } }
    const cid = encodeURIComponent(contratoId)
    const sid = encodeURIComponent(semanaConcId)
    const pathPdf = `/informes/${cid}/pdf/cc-sem-002/semana/${sid}?item_numero=${q}`
    try {
      const r = await fetchConFallback(pathPdf, opts)
      if (!r || !r.ok) {
        const msg = r ? await leerErrorRespuesta(r) : 'Sin respuesta'
        setVistaPrevia({ fase: 'error', tipo: 'memoria-sem', mensaje: msg, itemNumero })
        return
      }
      const blob = await r.blob()
      const pdfUrl = URL.createObjectURL(blob)
      setVistaPrevia({ fase: 'ok', tipo: 'memoria-sem-pdf', pdfUrl, itemNumero })
    } catch (e) {
      const msg = String(e?.message || e)
      setVistaPrevia({ fase: 'error', tipo: 'memoria-sem', mensaje: msg, itemNumero })
    }
  }

  async function abrirVistaPreviaMemoriaSemanalCompleto() {
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !semanaConcId) {
      setVistaPrevia({ fase: 'error', tipo: 'memoria-sem-todos', mensaje: 'Selecciona la semana.' })
      return
    }
    setVistaPrevia((prev) => {
      if (prev?.pdfUrl) {
        try {
          URL.revokeObjectURL(prev.pdfUrl)
        } catch {
          /* noop */
        }
      }
      return { fase: 'cargando', tipo: 'memoria-sem-todos' }
    })
    setError(null)
    const opts = { headers: { Authorization: `Bearer ${authToken}` } }
    const cid = encodeURIComponent(contratoId)
    const sid = encodeURIComponent(semanaConcId)
    const pathPdf = `/informes/${cid}/pdf/cc-sem-002/semana/${sid}/completo`
    try {
      const r = await fetchConFallback(pathPdf, opts)
      if (!r || !r.ok) {
        const msg = r ? await leerErrorRespuesta(r) : 'Sin respuesta'
        setVistaPrevia({ fase: 'error', tipo: 'memoria-sem-todos', mensaje: msg })
        return
      }
      const blob = await r.blob()
      const pdfUrl = URL.createObjectURL(blob)
      setVistaPrevia({ fase: 'ok', tipo: 'memoria-sem-todos-pdf', pdfUrl })
    } catch (e) {
      const msg = String(e?.message || e)
      setVistaPrevia({ fase: 'error', tipo: 'memoria-sem-todos', mensaje: msg })
    }
  }

  function preguntarAgruparNp() {
    return new Promise((resolve) => {
      preguntaNpResolveRef.current = resolve
      setPreguntaNpAbierta(true)
    })
  }

  function cerrarPreguntaNp(agrupar) {
    const resolve = preguntaNpResolveRef.current
    preguntaNpResolveRef.current = null
    setPreguntaNpAbierta(false)
    if (resolve) resolve(agrupar)
  }

  /** True si el cuadro del informe (listado aprobado, sin PMT) trae códigos NP-. */
  async function asegurarTieneItemsNp() {
    if (contratoId == null || contratoId === '' || !actaConcId) return false
    const key = `${contratoId}|${actaConcId}`
    if (tieneNpCacheRef.current.key === key && tieneNpCacheRef.current.valor != null) {
      return tieneNpCacheRef.current.valor
    }
    const authToken = getAuthToken()
    if (!authToken) return false
    const path = `/informes/${encodeURIComponent(contratoId)}/ccd/conciliacion/acta/${encodeURIComponent(actaConcId)}/tiene-items-np`
    try {
      const r = await fetchConFallback(path, { headers: { Authorization: `Bearer ${authToken}` } })
      if (!r?.ok) return false
      const d = await r.json()
      const tiene = !!d?.tiene_items_np
      tieneNpCacheRef.current = { key, valor: tiene }
      return tiene
    } catch {
      return false
    }
  }

  /**
   * false: descargar como hoy. true: capítulo NO PREVISTOS.
   * null: el usuario cerró sin elegir (no genera archivo).
   */
  async function elegirAgruparNp() {
    if (npEleccionLockRef.current) return null
    npEleccionLockRef.current = true
    try {
      const tiene = await asegurarTieneItemsNp()
      if (!tiene) return false
      return await preguntarAgruparNp()
    } finally {
      npEleccionLockRef.current = false
    }
  }

  async function descargarPdfInformeMes() {
    if (!actaMesConcEnviado && !puedeVistaPreviaCorteSinConciliar) {
      abrirConciliacionActaMes()
      return
    }
    const agrupar = await elegirAgruparNp()
    if (agrupar === null) return
    const extra = agrupar ? { agrupar_np: '1' } : undefined
    await descargarPdfConc(
      rutaPdfConcConSello(
        withQsNivelAprobacionMes(
          `/informes/${contratoId}/pdf/cc-mes-001/acta/${encodeURIComponent(actaConcId)}`,
          extra
        )
      ),
      'CC-MES-001.pdf'
    )
  }

  async function abrirConciliacionActaMes() {
    if (contratoId == null || contratoId === '' || !actaConcId) {
      setError('Selecciona el acta RPO.')
      return
    }
    setActaMesConcPopupOpen(true)
  }

  async function abrirVistaPreviaCorteMensual() {
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !actaConcId) {
      setVistaPrevia({ fase: 'error', tipo: 'corte-mes', mensaje: 'Selecciona el acta RPO.' })
      return
    }
    setVistaPrevia((prev) => {
      if (prev?.pdfUrl) {
        try {
          URL.revokeObjectURL(prev.pdfUrl)
        } catch {
          /* noop */
        }
      }
      return { fase: 'cargando', tipo: 'corte-mes' }
    })
    setError(null)
    const opts = { headers: { Authorization: `Bearer ${authToken}` } }
    const cid = encodeURIComponent(contratoId)
    const aid = encodeURIComponent(actaConcId)
    const pathPdf = withQsNivelAprobacionMes(`/informes/${cid}/pdf/cc-mes-001/acta/${aid}`)
    try {
      const r = await fetchConFallback(pathPdf, opts)
      if (!r || !r.ok) {
        const msg = r ? await leerErrorRespuesta(r) : 'Sin respuesta'
        setVistaPrevia({ fase: 'error', tipo: 'corte-mes', mensaje: msg })
        return
      }
      const blob = await r.blob()
      const pdfUrl = URL.createObjectURL(blob)
      setVistaPrevia({
        fase: 'ok',
        tipo: 'corte-mes-pdf',
        pdfUrl,
        sinConciliar: !actaMesConcEnviado,
      })
    } catch (e) {
      const msg = String(e?.message || e)
      setVistaPrevia({ fase: 'error', tipo: 'corte-mes', mensaje: msg })
    }
  }

  function rutaInformeGerenciaPdf(conSello) {
    const base = `/informes/${contratoId}/pdf/cc-ger-001?refresh=1`
    return conSello ? rutaPdfConcConSello(base) : base
  }

  async function abrirVistaPreviaInformeGerencia() {
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '') {
      setVistaPrevia({ fase: 'error', tipo: 'corte-ger', mensaje: 'Sin contrato.' })
      return
    }
    if (!gerAutoActaId) {
      setVistaPrevia({
        fase: 'error',
        tipo: 'corte-ger',
        mensaje: 'Sin acta RPO en período o aún cargando datos. Espera un momento o revisa fechas de actas en SICOE.',
      })
      return
    }
    setVistaPrevia((prev) => {
      if (prev?.pdfUrl) {
        try {
          URL.revokeObjectURL(prev.pdfUrl)
        } catch {
          /* noop */
        }
      }
      return { fase: 'cargando', tipo: 'corte-ger', seg: 0 }
    })
    setGerPdfProgreso({ seg: 0, origen: 'preview' })
    const t0 = Date.now()
    const tickIv = setInterval(() => {
      const seg = Math.round((Date.now() - t0) / 1000)
      setGerPdfProgreso({ seg, origen: 'preview' })
      setVistaPrevia((prev) =>
        prev?.tipo === 'corte-ger' && prev?.fase === 'cargando' ? { ...prev, seg } : prev
      )
    }, 1000)
    setError(null)
    const opts = { headers: { Authorization: `Bearer ${authToken}` } }
    const pathPdf = rutaInformeGerenciaPdf(false)
    try {
      const r = await fetchConFallback(pathPdf, opts)
      if (!r || !r.ok) {
        const msg = r ? await leerErrorRespuesta(r) : 'Sin respuesta'
        setVistaPrevia({ fase: 'error', tipo: 'corte-ger', mensaje: msg })
        return
      }
      const blob = await r.blob()
      const pdfUrl = URL.createObjectURL(blob)
      setVistaPrevia({ fase: 'ok', tipo: 'corte-ger-pdf', pdfUrl })
    } catch (e) {
      const msg = String(e?.message || e)
      setVistaPrevia({ fase: 'error', tipo: 'corte-ger', mensaje: msg })
    } finally {
      clearInterval(tickIv)
      setGerPdfProgreso(null)
    }
  }

  async function descargarPdfGerencia(conSello) {
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    setConcPdfBusy(true)
    setError(null)
    const t0 = Date.now()
    setGerPdfProgreso({ seg: 0, origen: 'download' })
    const tickIv = setInterval(() => {
      setGerPdfProgreso({ seg: Math.round((Date.now() - t0) / 1000), origen: 'download' })
    }, 1000)
    try {
      await descargarPdfConc(rutaInformeGerenciaPdf(conSello), 'CC-GER-001.pdf', { skipBusy: true })
    } finally {
      clearInterval(tickIv)
      setGerPdfProgreso(null)
      setConcPdfBusy(false)
    }
  }

  async function descargarExcelGerencia() {
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (!puedeExportarCcd) {
      setError('Sin permiso de exportar en Informes.')
      return
    }
    if (contratoId == null || contratoId === '') {
      setError('Sin contrato.')
      return
    }
    setExcelBusy('gerencia')
    setError(null)
    try {
      const path = `/informes/${encodeURIComponent(contratoId)}/excel/cc-ger-001?refresh=1`
      const r = await fetchConFallback(path, { headers: { Authorization: `Bearer ${authToken}` } })
      if (!r || !r.ok) {
        setError(r ? await leerErrorRespuesta(r) : 'Sin respuesta')
        return
      }
      const blob = await r.blob()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = nombreArchivoDesdeContentDisposition(r.headers.get('content-disposition')) || 'CC-GER-001.xlsx'
      a.click()
      URL.revokeObjectURL(a.href)
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setExcelBusy(null)
    }
  }

  async function abrirVistaPreviaMemoriaMensual(itemNumero) {
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !actaConcId) {
      setVistaPrevia({ fase: 'error', tipo: 'memoria-mes', mensaje: 'Selecciona el acta RPO.', itemNumero })
      return
    }
    setVistaPrevia((prev) => {
      if (prev?.pdfUrl) {
        try {
          URL.revokeObjectURL(prev.pdfUrl)
        } catch {
          /* noop */
        }
      }
      return { fase: 'cargando', tipo: 'memoria-mes', itemNumero }
    })
    setError(null)
    const opts = { headers: { Authorization: `Bearer ${authToken}` } }
    const cid = encodeURIComponent(contratoId)
    const aid = encodeURIComponent(actaConcId)
    const pathPdf = withQsNivelAprobacionMes(
      `/informes/${cid}/pdf/cc-mes-002/acta/${aid}`,
      { item_numero: itemNumero }
    )
    try {
      const r = await fetchConFallback(pathPdf, opts)
      if (!r || !r.ok) {
        const msg = r ? await leerErrorRespuesta(r) : 'Sin respuesta'
        setVistaPrevia({ fase: 'error', tipo: 'memoria-mes', mensaje: msg, itemNumero })
        return
      }
      const blob = await r.blob()
      const pdfUrl = URL.createObjectURL(blob)
      setVistaPrevia({ fase: 'ok', tipo: 'memoria-mes-pdf', pdfUrl, itemNumero })
    } catch (e) {
      const msg = String(e?.message || e)
      setVistaPrevia({ fase: 'error', tipo: 'memoria-mes', mensaje: msg, itemNumero })
    }
  }

  async function abrirVistaPreviaMemoriaMensualCompleto(optsRefresh) {
    const forceRefresh = !!(optsRefresh && optsRefresh.refresh)
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !actaConcId) {
      setVistaPrevia({ fase: 'error', tipo: 'memoria-mes-todos', mensaje: 'Selecciona el acta RPO.' })
      return
    }
    setVistaPrevia((prev) => {
      if (prev?.pdfUrl) {
        try {
          URL.revokeObjectURL(prev.pdfUrl)
        } catch {
          /* noop */
        }
      }
      return { fase: 'cargando', tipo: 'memoria-mes-todos' }
    })
    setError(null)
    const opts = { headers: { Authorization: `Bearer ${authToken}` } }
    // Volumen alto (todos los ítems): hasta 10 min, alineado con FO-EO-04 / gunicorn --timeout 300.
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      opts.signal = AbortSignal.timeout(600000)
    }
    const cid = encodeURIComponent(contratoId)
    const aid = encodeURIComponent(actaConcId)
    const pathPdf = withQsNivelAprobacionMes(
      `/informes/${cid}/pdf/cc-mes-002/acta/${aid}/completo`,
      forceRefresh ? { refresh: '1' } : undefined
    )
    try {
      const r = await fetchConFallback(pathPdf, opts)
      if (!r || !r.ok) {
        const msg = r ? await leerErrorRespuesta(r) : 'Sin respuesta'
        setVistaPrevia({ fase: 'error', tipo: 'memoria-mes-todos', mensaje: msg })
        return
      }
      let blob
      try {
        blob = await leerRespuestaComoPdfBlob(r)
      } catch (ePdf) {
        setVistaPrevia({
          fase: 'error',
          tipo: 'memoria-mes-todos',
          mensaje: String(ePdf?.message || ePdf),
        })
        return
      }
      const pdfUrl = URL.createObjectURL(blob)
      const nombreArchivo = asegurarNombreArchivoPdf(
        nombreArchivoDesdeContentDisposition(r.headers.get('content-disposition')) || 'CC-MES-002-todos.pdf',
      )
      const generadoAt = (r.headers.get('X-ClaraCore-Generated-At') || '').trim()
      setVistaPrevia({
        fase: 'ok',
        tipo: 'memoria-mes-todos-pdf',
        pdfUrl,
        pdfBlob: blob,
        mimeTipo: 'application/pdf',
        nombreArchivo,
        generadoAt,
        rutaSello: withQsNivelAprobacionMes(
          `/informes/${cid}/pdf/cc-mes-002/acta/${aid}/completo/con-sello-firma`,
          forceRefresh ? { refresh: '1' } : undefined
        ),
        nombreArchivoSello: asegurarNombreArchivoPdf(nombreArchivo.replace(/\.pdf$/i, '') + '_firmado.pdf'),
      })
    } catch (e) {
      const msg = String(e?.message || e)
      setVistaPrevia({ fase: 'error', tipo: 'memoria-mes-todos', mensaje: msg })
    }
  }

  /** Vista previa FO-IDU-EO-04 HTML usa pdfUrl para el iframe, pero NO es un PDF descargable.
   *  Lógica compartida: informesVistaPreviaPdf.js (tests node). */
  // Helpers de descarga / detección HTML vs PDF: informesVistaPreviaPdf.js

  /** Fuerza extensión .pdf y caracteres seguros (WhatsApp/Android rechazan nombres sin .pdf). */
  function asegurarNombreArchivoPdf(name, fallback = 'documento.pdf') {
    let n = String(name || '').trim() || fallback
    n = n.replace(/[/\\?%*:|"<>]/g, '_').replace(/\s+/g, '_')
    if (!/\.pdf$/i.test(n)) n = `${n.replace(/\.+$/, '') || 'documento'}.pdf`
    return n.slice(0, 120)
  }

  function esCabeceraPdfBytes(bytes) {
    return (
      bytes &&
      bytes.length >= 5 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46
    ) // %PDF
  }

  /** Lee el body como ArrayBuffer y construye Blob application/pdf (evita MIME vacío/corrupto). */
  async function leerRespuestaComoPdfBlob(r) {
    const buf = await r.arrayBuffer()
    const bytes = new Uint8Array(buf)
    if (!esCabeceraPdfBytes(bytes)) {
      let hint = `${bytes.length} bytes sin cabecera %PDF`
      try {
        const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(0, 400)).trim()
        const htmlMsg = mensajeSiRespuestaEsHtmlEnVezDePdf(text)
        if (htmlMsg) throw new Error(htmlMsg)
        if (text) hint = text.slice(0, 220)
      } catch (eHint) {
        if (eHint && /devolvió HTML|no un archivo PDF/i.test(String(eHint.message || eHint))) throw eHint
      }
      throw new Error(`La respuesta del servidor no es un PDF válido (${hint}).`)
    }
    return new Blob([buf], { type: 'application/pdf' })
  }

  /**
   * Descarga un Blob PDF con ObjectURL fresco y type application/pdf.
   * Reutilizar el blob: URL del iframe en móvil a menudo genera archivos vacíos/inválidos.
   */
  function descargarBlobPdf(blob, nombreArchivo) {
    if (!blob) throw new Error('No hay PDF en memoria para descargar.')
    const name = asegurarNombreArchivoPdf(nombreArchivo)
    const typed =
      blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' })
    const url = URL.createObjectURL(typed)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.rel = 'noopener'
    a.style.display = 'none'
    document.body.appendChild(a)
    a.click()
    // En Android/WhatsApp hay que esperar a que el sistema copie el archivo antes de revoke.
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(url)
      } catch {
        /* noop */
      }
      try {
        a.remove()
      } catch {
        /* noop */
      }
    }, 5000)
  }

  /**
   * Descarga PDF desde el modal. Si la vista previa es HTML (FO-EO-04 preview-html),
   * NO descarga ese blob: usa el PDF del job o genera el PDF real (application/pdf).
   * Si ya hay PDF binario en memoria (CC-MES-002, etc.), descarga esos bytes tipados.
   */
  async function descargarPdfDesdeVistaPrevia() {
    const plan = planDescargaPdfDesdeVistaPrevia(vistaPrevia, {
      foEo04LastJobId,
      contratoId,
    })
    try {
      if (plan.action === 'none') return
      if (plan.action === 'error') {
        setError(plan.message || 'No se pudo descargar el PDF.')
        return
      }
      if (plan.action === 'fo-eo-04-job-pdf') {
        const authToken = getAuthToken()
        if (authToken) {
          try {
            const r = await fetchConFallback(plan.path, {
              headers: { Authorization: `Bearer ${authToken}` },
            })
            if (r?.ok) {
              const blob = await leerRespuestaComoPdfBlob(r)
              descargarBlobPdf(blob, plan.nombre || 'FO-IDU-EO-04-V2.pdf')
              return
            }
          } catch {
            /* job caducado o red: regenerar abajo */
          }
        }
        await generarFoEo04Pdf({ conSello: false, descargarAlListo: true })
        return
      }
      if (plan.action === 'fo-eo-04-generar') {
        await generarFoEo04Pdf({ conSello: false, descargarAlListo: true })
        return
      }
      if (vistaPrevia?.tipo === 'corte-mes-pdf' || vistaPrevia?.tipo === 'corte-mes') {
        const agrupar = await elegirAgruparNp()
        if (agrupar === null) return
        if (agrupar) {
          const cid = encodeURIComponent(contratoId)
          const aid = encodeURIComponent(actaConcId)
          await descargarPdfConc(
            withQsNivelAprobacionMes(
              `/informes/${cid}/pdf/cc-mes-001/acta/${aid}`,
              { agrupar_np: '1' }
            ),
            'CC-MES-001.pdf'
          )
          return
        }
      }
      // blob-local
      if (!vistaPrevia?.pdfUrl && !vistaPrevia?.pdfBlob) return
      const name = asegurarNombreArchivoPdf(vistaPrevia.nombreArchivo || 'documento.pdf')
      if (vistaPrevia.pdfBlob && String(vistaPrevia.pdfBlob.type || '').includes('pdf')) {
        descargarBlobPdf(vistaPrevia.pdfBlob, name)
        return
      }
      const r = await fetch(vistaPrevia.pdfUrl)
      const blob = await leerRespuestaComoPdfBlob(r)
      descargarBlobPdf(blob, name)
    } catch (e) {
      setError(String(e?.message || e) || 'No se pudo descargar el PDF de la vista previa.')
    }
  }

  /** Sello SHA: caché del consolidado, o job FO-EO-04 / generación si la vista es HTML. */
  async function descargarPdfSelloDesdeVistaPrevia() {
    const plan = planDescargaSelloDesdeVistaPrevia(vistaPrevia, {
      foEo04LastJobId,
      contratoId,
    })
    if (plan.action === 'none') return
    if (plan.action === 'error') {
      setError(plan.message || 'Esta vista previa no tiene ruta de sello SHA.')
      return
    }
    if (plan.action === 'fo-eo-04-generar') {
      await generarFoEo04Pdf({ conSello: true })
      return
    }
    if (plan.action === 'fo-eo-04-job-sello') {
      const authToken = getAuthToken()
      if (authToken) {
        try {
          const r = await fetchConFallback(plan.path, {
            headers: { Authorization: `Bearer ${authToken}` },
          })
          if (r?.ok) {
            const blob = await leerRespuestaComoPdfBlob(r)
            descargarBlobPdf(blob, plan.nombre || 'FO-IDU-EO-04-V2-sello.pdf')
            return
          }
        } catch {
          /* regenerar con sello */
        }
      }
      await generarFoEo04Pdf({ conSello: true })
      return
    }
    await descargarPdfConc(plan.path, plan.nombre || 'documento_firmado.pdf')
  }

  function nombreArchivoDesdeContentDisposition(cd) {
    if (!cd || typeof cd !== 'string') return null
    const u = /filename\*=UTF-8''([^;\n]+)/i.exec(cd)
    if (u) return decodeURIComponent(u[1].trim())
    const q = /filename="([^"]+)"/i.exec(cd)
    if (q) return q[1]
    const nq = /filename=([^;\n]+)/i.exec(cd)
    if (nq) return nq[1].replace(/^["']|["']$/g, '').trim()
    return null
  }

  /** Misma ruta que el PDF «limpio» pero con `/con-sello-firma` (huella SHA-256 + firma de perfil). */
  function rutaPdfConcConSello(rutaRelativa) {
    const s = String(rutaRelativa || '')
    if (s.includes('/con-sello-firma')) return s
    const qi = s.indexOf('?')
    if (qi === -1) return `${s}/con-sello-firma`
    return `${s.slice(0, qi)}/con-sello-firma${s.slice(qi)}`
  }

  async function descargarPdfConc(rutaRelativa, fallbackNombre, opts = {}) {
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (!opts.skipBusy) setConcPdfBusy(true)
    setError(null)
    try {
      const fetchOpts = { headers: { Authorization: `Bearer ${authToken}` } }
      // PDFs consolidados (todos los ítems) pueden tardar varios minutos.
      if (
        /\/completo(\/|$|\?)/.test(String(rutaRelativa || '')) &&
        typeof AbortSignal !== 'undefined' &&
        typeof AbortSignal.timeout === 'function'
      ) {
        fetchOpts.signal = AbortSignal.timeout(600000)
      }
      const r = await fetchConFallback(rutaRelativa, fetchOpts)
      if (!r?.ok) {
        setError(r ? await leerErrorRespuesta(r) : 'Sin respuesta')
        return
      }
      const fallback = fallbackNombre || 'documento.pdf'
      const nameRaw = nombreArchivoDesdeContentDisposition(r.headers.get('content-disposition')) || fallback
      const esPdf =
        /\.pdf$/i.test(fallback) ||
        /\.pdf$/i.test(nameRaw) ||
        String(r.headers.get('content-type') || '').toLowerCase().includes('application/pdf')
      if (esPdf) {
        const blob = await leerRespuestaComoPdfBlob(r)
        descargarBlobPdf(blob, nameRaw)
        return
      }
      const blob = await r.blob()
      const name = nameRaw
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      if (!opts.skipBusy) setConcPdfBusy(false)
    }
  }

  async function registrarFirmaConc(formatoCodigo, contextoTipo, contextoId) {
    if (!rolFirmaPendiente(formatoCodigo)) {
      setError('No tienes un rol de firma pendiente en este formato.')
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contextoId === '' || contextoId == null) {
      setError('Selecciona semana o acta.')
      return
    }
    const ctx = parseInt(String(contextoId), 10)
    if (!Number.isFinite(ctx)) {
      setError('Identificador de contexto no válido.')
      return
    }
    setFirmaRegistroBusy(formatoCodigo)
    setError(null)
    const cod = encodeURIComponent(formatoCodigo)
    try {
      const r = await fetchConFallback(
        `/informes/${contratoId}/ccd/contexto/${contextoTipo}/${ctx}/registrar-firma/${cod}`,
        { method: 'POST', headers: { Authorization: `Bearer ${authToken}` } }
      )
      if (!r?.ok) {
        setError(r ? await leerErrorRespuesta(r) : 'No se pudo registrar la firma.')
        return
      }
      const rr = await fetchConFallback(
        `/informes/${contratoId}/ccd/contexto/${contextoTipo}/${ctx}/firmas-registradas/${cod}`,
        { headers: { Authorization: `Bearer ${authToken}` } }
      )
      if (rr?.ok) {
        const data = await rr.json()
        setFirmasCcd((prev) => ({ ...prev, [formatoCodigo]: data }))
      }
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setFirmaRegistroBusy(null)
    }
  }

  async function registrarFirmaFoEo04() {
    const cod = 'FO-IDU-EO-04-V2'
    if (!puedeValidarCcd) {
      setError('No tienes permiso para registrar firmas (acción Validar en Informes CCD).')
      return
    }
    const authToken = getAuthToken()
    if (!authToken) { setError('Sesion no autenticada.'); return }
    if (!actaIdFoEo04) { setError('Selecciona un acta para registrar la firma.'); return }
    const aid = parseInt(String(actaIdFoEo04), 10)
    if (!Number.isFinite(aid)) { setError('Acta no válida.'); return }
    setFirmaRegistroBusy(cod)
    setError(null)
    try {
      const r = await fetchConFallback(
        `/informes/${contratoId}/ccd/contexto/acta_rpo/${aid}/registrar-firma/${encodeURIComponent(cod)}`,
        { method: 'POST', headers: { Authorization: `Bearer ${authToken}` } }
      )
      if (!r?.ok) { setError(r ? await leerErrorRespuesta(r) : 'No se pudo registrar la firma.'); return }
      const rr = await fetchConFallback(
        `/informes/${contratoId}/ccd/contexto/acta_rpo/${aid}/firmas-registradas/${encodeURIComponent(cod)}`,
        { headers: { Authorization: `Bearer ${authToken}` } }
      )
      if (rr?.ok) {
        const data = await rr.json()
        setFirmasCcd((prev) => ({ ...prev, [cod]: data }))
      }
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setFirmaRegistroBusy(null)
    }
  }

  async function descargarExcelMemoriaCorteCompleto() {
    if (!puedeExportarCcd) {
      setError('No tienes permiso para exportar a Excel (acción Exportar en Informes CCD).')
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !corteId) {
      setError('Selecciona contrato y corte.')
      return
    }
    setExcelBusy('todos')
    setError(null)
    const cid = encodeURIComponent(contratoId)
    const cor = encodeURIComponent(corteId)
    const path = pathSubConFiltro(`/informes/${cid}/excel/memoria-corte-completo/${cor}`)
    try {
      const r = await fetchConFallback(path, { headers: { Authorization: `Bearer ${authToken}` } })
      if (!r || !r.ok) {
        setError(r ? await leerErrorRespuesta(r) : 'Sin respuesta')
        return
      }
      const blob = await r.blob()
      const name = nombreArchivoDesdeContentDisposition(r.headers.get('content-disposition')) || 'memoria-corte.xlsx'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setExcelBusy(null)
    }
  }

  async function descargarExcelMemoriaItem(itemNumero) {
    if (!puedeExportarCcd) {
      setError('No tienes permiso para exportar a Excel (acción Exportar en Informes CCD).')
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !corteId) {
      setError('Selecciona contrato y corte.')
      return
    }
    setExcelBusy(itemNumero)
    setError(null)
    const cid = encodeURIComponent(contratoId)
    const cor = encodeURIComponent(corteId)
    const path = pathSubConFiltro(`/informes/${cid}/excel/memoria-item/${cor}`, { item_numero: itemNumero })
    try {
      const r = await fetchConFallback(path, { headers: { Authorization: `Bearer ${authToken}` } })
      if (!r || !r.ok) {
        setError(r ? await leerErrorRespuesta(r) : 'Sin respuesta')
        return
      }
      const blob = await r.blob()
      const name = nombreArchivoDesdeContentDisposition(r.headers.get('content-disposition')) || 'memoria-item.xlsx'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setExcelBusy(null)
    }
  }

  async function descargarExcelCorteSubcontratista() {
    if (!puedeExportarCcd) {
      setError('No tienes permiso para exportar a Excel (acción Exportar en Informes CCD).')
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !corteId) {
      setError('Selecciona contrato y corte.')
      return
    }
    setExcelBusy('corte')
    setError(null)
    const cid = encodeURIComponent(contratoId)
    const cor = encodeURIComponent(corteId)
    const path = pathSubConFiltro(`/informes/${cid}/excel/corte-subcontratista/${cor}`)
    try {
      const r = await fetchConFallback(path, { headers: { Authorization: `Bearer ${authToken}` } })
      if (!r || !r.ok) {
        setError(r ? await leerErrorRespuesta(r) : 'Sin respuesta')
        return
      }
      const blob = await r.blob()
      const name = nombreArchivoDesdeContentDisposition(r.headers.get('content-disposition')) || 'corte-subcontratista.xlsx'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setExcelBusy(null)
    }
  }

  async function descargarExcelCcSem001() {
    if (!puedeExportarCcd) {
      setError('No tienes permiso para exportar a Excel (acción Exportar en Informes CCD).')
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !semanaConcId) {
      setError('Selecciona contrato y semana de conciliación.')
      return
    }
    setExcelBusy('sem001')
    setError(null)
    const cid = encodeURIComponent(contratoId)
    const sid = encodeURIComponent(semanaConcId)
    const path = `/informes/${cid}/excel/cc-sem-001/semana/${sid}`
    try {
      const r = await fetchConFallback(path, { headers: { Authorization: `Bearer ${authToken}` } })
      if (!r || !r.ok) {
        setError(r ? await leerErrorRespuesta(r) : 'Sin respuesta')
        return
      }
      const blob = await r.blob()
      const name = nombreArchivoDesdeContentDisposition(r.headers.get('content-disposition')) || 'CC-SEM-001.xlsx'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setExcelBusy(null)
    }
  }

  async function descargarExcelCcMes001() {
    if (!puedeExportarCcd) {
      setError('No tienes permiso para exportar a Excel (acción Exportar en Informes CCD).')
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !actaConcId) {
      setError('Selecciona contrato y acta RPO de conciliación.')
      return
    }
    const agrupar = await elegirAgruparNp()
    if (agrupar === null) return
    setExcelBusy('mes001')
    setError(null)
    const cid = encodeURIComponent(contratoId)
    const aid = encodeURIComponent(actaConcId)
    const path = withQsNivelAprobacionMes(
      `/informes/${cid}/excel/cc-mes-001/acta/${aid}`,
      agrupar ? { agrupar_np: '1' } : undefined
    )
    try {
      const r = await fetchConFallback(path, { headers: { Authorization: `Bearer ${authToken}` } })
      if (!r || !r.ok) {
        setError(r ? await leerErrorRespuesta(r) : 'Sin respuesta')
        return
      }
      const blob = await r.blob()
      const name = nombreArchivoDesdeContentDisposition(r.headers.get('content-disposition')) || 'CC-MES-001.xlsx'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setExcelBusy(null)
    }
  }


  async function descargarExcelIntegralSem() {
    if (!puedeExportarCcd) {
      setError('No tienes permiso para exportar a Excel (acción Exportar en Informes CCD).')
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !semanaConcId) {
      setError('Selecciona contrato y semana de conciliación.')
      return
    }
    setExcelBusy('sem-integral')
    setError(null)
    const cid = encodeURIComponent(contratoId)
    const sid = encodeURIComponent(semanaConcId)
    const path = `/informes/${cid}/excel/cc-sem-integral/semana/${sid}`
    try {
      const r = await fetchConFallback(path, { headers: { Authorization: `Bearer ${authToken}` } })
      if (!r || !r.ok) {
        setError(r ? await leerErrorRespuesta(r) : 'Sin respuesta')
        return
      }
      const blob = await r.blob()
      const name = nombreArchivoDesdeContentDisposition(r.headers.get('content-disposition')) || 'CC-SEM-integral.xlsx'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setExcelBusy(null)
    }
  }

  async function descargarExcelIntegralMes() {
    if (!puedeExportarCcd) {
      setError('No tienes permiso para exportar a Excel (acción Exportar en Informes CCD).')
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !actaConcId) {
      setError('Selecciona contrato y acta RPO de conciliación.')
      return
    }
    const agrupar = await elegirAgruparNp()
    if (agrupar === null) return
    setExcelBusy('mes-integral')
    setError(null)
    const cid = encodeURIComponent(contratoId)
    const aid = encodeURIComponent(actaConcId)
    const path = withQsNivelAprobacionMes(
      `/informes/${cid}/excel/cc-mes-integral/acta/${aid}`,
      agrupar ? { agrupar_np: '1' } : undefined
    )
    try {
      const r = await fetchConFallback(path, { headers: { Authorization: `Bearer ${authToken}` } })
      if (!r || !r.ok) {
        setError(r ? await leerErrorRespuesta(r) : 'Sin respuesta')
        return
      }
      const blob = await r.blob()
      const name = nombreArchivoDesdeContentDisposition(r.headers.get('content-disposition')) || 'CC-MES-integral.xlsx'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setExcelBusy(null)
    }
  }

  async function descargarExcelCcSem002Completo() {
    if (!puedeExportarCcd) {
      setError('No tienes permiso para exportar a Excel (acción Exportar en Informes CCD).')
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !semanaConcId) {
      setError('Selecciona contrato y semana de conciliación.')
      return
    }
    setExcelBusy('sem2-all')
    setError(null)
    const cid = encodeURIComponent(contratoId)
    const sid = encodeURIComponent(semanaConcId)
    const path = `/informes/${cid}/excel/cc-sem-002/semana/${sid}/completo`
    try {
      const r = await fetchConFallback(path, { headers: { Authorization: `Bearer ${authToken}` } })
      if (!r || !r.ok) {
        setError(r ? await leerErrorRespuesta(r) : 'Sin respuesta')
        return
      }
      const blob = await r.blob()
      const name = nombreArchivoDesdeContentDisposition(r.headers.get('content-disposition')) || 'CC-SEM-002-todos.xlsx'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setExcelBusy(null)
    }
  }

  async function descargarExcelCcSem002Item(itemNumero) {
    if (!puedeExportarCcd) {
      setError('No tienes permiso para exportar a Excel (acción Exportar en Informes CCD).')
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !semanaConcId || !itemNumero) {
      setError('Selecciona contrato, semana e ítem.')
      return
    }
    const key = `s2:${itemNumero}`
    setExcelBusy(key)
    setError(null)
    const cid = encodeURIComponent(contratoId)
    const sid = encodeURIComponent(semanaConcId)
    const q = encodeURIComponent(itemNumero)
    const path = `/informes/${cid}/excel/cc-sem-002/semana/${sid}?item_numero=${q}`
    try {
      const r = await fetchConFallback(path, { headers: { Authorization: `Bearer ${authToken}` } })
      if (!r || !r.ok) {
        setError(r ? await leerErrorRespuesta(r) : 'Sin respuesta')
        return
      }
      const blob = await r.blob()
      const name = nombreArchivoDesdeContentDisposition(r.headers.get('content-disposition')) || `CC-SEM-002-${itemNumero}.xlsx`
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setExcelBusy(null)
    }
  }

  async function descargarExcelCcMes002Completo() {
    if (!puedeExportarCcd) {
      setError('No tienes permiso para exportar a Excel (acción Exportar en Informes CCD).')
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !actaConcId) {
      setError('Selecciona contrato y acta RPO de conciliación.')
      return
    }
    setExcelBusy('mes2-all')
    setError(null)
    const cid = encodeURIComponent(contratoId)
    const aid = encodeURIComponent(actaConcId)
    const path = withQsNivelAprobacionMes(`/informes/${cid}/excel/cc-mes-002/acta/${aid}/completo`)
    try {
      const fetchOpts = { headers: { Authorization: `Bearer ${authToken}` } }
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        fetchOpts.signal = AbortSignal.timeout(600000)
      }
      const r = await fetchConFallback(path, fetchOpts)
      if (!r || !r.ok) {
        setError(r ? await leerErrorRespuesta(r) : 'Sin respuesta')
        return
      }
      const blob = await r.blob()
      const name = nombreArchivoDesdeContentDisposition(r.headers.get('content-disposition')) || 'CC-MES-002-todos.xlsx'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setExcelBusy(null)
    }
  }

  async function descargarExcelCcMes002Item(itemNumero) {
    if (!puedeExportarCcd) {
      setError('No tienes permiso para exportar a Excel (acción Exportar en Informes CCD).')
      return
    }
    const authToken = getAuthToken()
    if (!authToken) {
      setError('Sesion no autenticada.')
      return
    }
    if (contratoId == null || contratoId === '' || !actaConcId || !itemNumero) {
      setError('Selecciona contrato, acta RPO e ítem.')
      return
    }
    const key = `m2:${itemNumero}`
    setExcelBusy(key)
    setError(null)
    const cid = encodeURIComponent(contratoId)
    const aid = encodeURIComponent(actaConcId)
    const path = withQsNivelAprobacionMes(
      `/informes/${cid}/excel/cc-mes-002/acta/${aid}`,
      { item_numero: itemNumero }
    )
    try {
      const r = await fetchConFallback(path, { headers: { Authorization: `Bearer ${authToken}` } })
      if (!r || !r.ok) {
        setError(r ? await leerErrorRespuesta(r) : 'Sin respuesta')
        return
      }
      const blob = await r.blob()
      const name = nombreArchivoDesdeContentDisposition(r.headers.get('content-disposition')) || `CC-MES-002-${itemNumero}.xlsx`
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setExcelBusy(null)
    }
  }

  const fmtFecha = d => d
    ? new Date(d + 'T12:00:00').toLocaleDateString('es-CO', { day:'2-digit', month:'short', year:'numeric' })
    : '?'

  const card = {
    background: t.bgCard, borderRadius: '12px',
    border: `1px solid ${t.border}`, padding: '20px', marginBottom: '14px',
    boxShadow: `0 10px 24px ${t.border}33`
  }
  /** Tarjeta principal de informes de subcontratista: se distingue del fondo de página. */
  const cardFormatosSub = {
    ...card,
    padding: fontSize === 'pequena' ? '14px 16px' : fontSize === 'grande' ? '22px 20px' : '18px 18px',
    background: `linear-gradient(165deg, ${t.primary}16 0%, ${t.bgCard} 42%, ${t.bg} 100%)`,
    border: `1px solid ${t.primary}40`,
    boxShadow: `0 12px 28px ${t.primary}18`,
  }
  const gruposInformes = useMemo(() => getInformesGrupos(t), [t])
  const sheetSub = useMemo(() => informesSheetStyles(t, gruposInformes.sub.accent), [t, gruposInformes])
  const sheetSem = useMemo(() => informesSheetStyles(t, gruposInformes.sem.accent), [t, gruposInformes])
  const sheetGer = useMemo(() => informesSheetStyles(t, gruposInformes.ger.accent), [t, gruposInformes])
  const sheetMes = useMemo(() => informesSheetStyles(t, gruposInformes.mes.accent), [t, gruposInformes])
  const sheetEnt = useMemo(() => informesSheetStyles(t, gruposInformes.ent.accent), [t, gruposInformes])
  const sheetBiblio = useMemo(() => informesSheetStyles(t, gruposInformes.biblio.accent), [t, gruposInformes])
  const sheetRoot = useMemo(() => informesSheetStyles(t, t?.primary), [t])
  const cssVarsSub = useMemo(() => informesSheetCssVars(t, gruposInformes.sub.accent), [t, gruposInformes])
  const cssVarsSem = useMemo(() => informesSheetCssVars(t, gruposInformes.sem.accent), [t, gruposInformes])
  const cssVarsGer = useMemo(() => informesSheetCssVars(t, gruposInformes.ger.accent), [t, gruposInformes])
  const cssVarsMes = useMemo(() => informesSheetCssVars(t, gruposInformes.mes.accent), [t, gruposInformes])
  const cssVarsEnt = useMemo(() => informesSheetCssVars(t, gruposInformes.ent.accent), [t, gruposInformes])
  const cssVarsBiblio = useMemo(() => informesSheetCssVars(t, gruposInformes.biblio.accent), [t, gruposInformes])

  const ubicacionInformes = useMemo(() => {
    if (biblioPanelAbierto) {
      const codAbierto = Object.keys(ccdExpanded || {}).find((k) => ccdExpanded[k])
      return {
        grupo: 'biblio',
        formato: codAbierto || null,
        nombre: codAbierto || null,
      }
    }
    if (formatoCorte001Abierto) return { grupo: 'sub', formato: 'CC-SUB-001', nombre: 'Informe corte de subcontratista' }
    if (formatoMemorias002Abierto) return { grupo: 'sub', formato: 'CC-SUB-002', nombre: 'Memoria por ítem (corte)' }
    if (formatoSem001Abierto) return { grupo: 'sem', formato: 'CC-SEM-001', nombre: 'Informe ejecución semanal' }
    if (formatoSem002Abierto) return { grupo: 'sem', formato: 'CC-SEM-002', nombre: 'Memorias corte semanal' }
    if (formatoGer001Abierto) return { grupo: 'ger', formato: 'CC-GER-001', nombre: 'Informe de gerencia' }
    if (formatoMes001Abierto) return { grupo: 'mes', formato: 'CC-MES-001', nombre: 'Informe ejecución mensual' }
    if (formatoMes002Abierto) return { grupo: 'mes', formato: 'CC-MES-002', nombre: 'Memorias mensuales' }
    if (formatosEntExtAbierto) return { grupo: 'ent', formato: 'FO-IDU-EO-04-V2', nombre: 'FO-IDU-EO-04-V2' }
    if (formatosSubAbierto) return { grupo: 'sub', formato: null, nombre: null }
    if (formatosSemAbierto) return { grupo: 'sem', formato: null, nombre: null }
    if (formatosInformeGerAbierto) return { grupo: 'ger', formato: null, nombre: null }
    if (formatosMesAbierto) return { grupo: 'mes', formato: null, nombre: null }
    return null
  }, [
    biblioPanelAbierto, ccdExpanded,
    formatoCorte001Abierto, formatoMemorias002Abierto,
    formatoSem001Abierto, formatoSem002Abierto,
    formatoGer001Abierto, formatoMes001Abierto, formatoMes002Abierto,
    formatosEntExtAbierto, formatosSubAbierto, formatosSemAbierto,
    formatosInformeGerAbierto, formatosMesAbierto,
  ])

  function cerrarFormatoActivo() {
    setFormatoCorte001Abierto(false)
    setFormatoMemorias002Abierto(false)
    setFormatoSem001Abierto(false)
    setFormatoSem002Abierto(false)
    setFormatoGer001Abierto(false)
    setFormatoMes001Abierto(false)
    setFormatoMes002Abierto(false)
  }

  function irAGrupoInformes(grupoId) {
    cerrarFormatoActivo()
    setBiblioPanelAbierto(grupoId === 'biblio')
    setFormatosSubAbierto(grupoId === 'sub')
    setFormatosSemAbierto(grupoId === 'sem')
    setFormatosInformeGerAbierto(grupoId === 'ger')
    setFormatosMesAbierto(grupoId === 'mes')
    setFormatosEntExtAbierto(grupoId === 'ent')
  }

  function irARaizInformes() {
    cerrarFormatoActivo()
    setBiblioPanelAbierto(false)
    setFormatosSubAbierto(false)
    setFormatosSemAbierto(false)
    setFormatosInformeGerAbierto(false)
    setFormatosMesAbierto(false)
    setFormatosEntExtAbierto(false)
  }

  function abrirFormatoEnGrupo(grupoId, codigo) {
    setBiblioPanelAbierto(false)
    setFormatosSubAbierto(grupoId === 'sub')
    setFormatosSemAbierto(grupoId === 'sem')
    setFormatosInformeGerAbierto(grupoId === 'ger')
    setFormatosMesAbierto(grupoId === 'mes')
    setFormatosEntExtAbierto(grupoId === 'ent')
    setFormatoCorte001Abierto(codigo === 'CC-SUB-001')
    setFormatoMemorias002Abierto(codigo === 'CC-SUB-002')
    setFormatoSem001Abierto(codigo === 'CC-SEM-001')
    setFormatoSem002Abierto(codigo === 'CC-SEM-002')
    setFormatoGer001Abierto(codigo === 'CC-GER-001')
    setFormatoMes001Abierto(codigo === 'CC-MES-001')
    setFormatoMes002Abierto(codigo === 'CC-MES-002')
  }

  const sectionTitle = {
    fontSize: f.base + 'px', fontWeight: '800', color: t.text, marginBottom: '14px'
  }
  const label = {
    display: 'block', fontSize: f.sub + 'px', fontWeight: '700',
    color: t.textMuted, letterSpacing: '0.8px', textTransform: 'uppercase',
    marginBottom: '8px'
  }
  /** Etiquetas del bloque Formatos Subcontratista (escala con Pequeño/Mediano/Grande). */
  const labelSub = {
    display: 'block',
    fontSize: ui.label + 'px',
    fontWeight: '700',
    color: t.textMuted,
    letterSpacing: fontSize === 'pequena' ? '0.5px' : '0.75px',
    textTransform: 'uppercase',
    marginBottom: fontSize === 'pequena' ? '5px' : '7px',
  }
  const select = {
    width: '100%', padding: '9px 12px', borderRadius: '7px',
    border: `1px solid ${t.border}`, background: t.bg,
    color: t.text, fontSize: f.base + 'px', outline: 'none',
    cursor: 'pointer'
  }
  const selectSub = {
    width: '100%',
    padding: fontSize === 'pequena' ? '7px 10px' : fontSize === 'grande' ? '10px 14px' : '8px 12px',
    borderRadius: '7px',
    border: `1px solid ${t.border}`,
    background: t.bg,
    color: t.text,
    fontSize: ui.body + 'px',
    outline: 'none',
    cursor: 'pointer',
  }
  const infoBox = {
    marginTop: '10px', padding: '10px 12px', borderRadius: '8px',
    background: t.primary + '11', border: `1px solid ${t.primary}33`,
    fontSize: f.sub + 'px', color: t.textMuted,
    display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '4px 10px'
  }
  const infoBoxSub = {
    marginTop: '8px',
    padding: fontSize === 'pequena' ? '8px 10px' : '10px 12px',
    borderRadius: '8px',
    background: t.primary + '11',
    border: `1px solid ${t.primary}33`,
    fontSize: ui.hint + 'px',
    color: t.textMuted,
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
    gap: '4px 8px',
  }
  const btnVer = (dis) => ({
    padding: `${fontSize === 'pequena' ? 6 : 7}px ${fontSize === 'grande' ? 18 : 14}px`,
    borderRadius: '7px', border: 'none',
    background: dis ? t.border : t.primary, color: 'white',
    fontWeight: '700', fontSize: ui.body + 'px',
    cursor: dis ? 'not-allowed' : 'pointer', opacity: dis ? 0.6 : 1,
    whiteSpace: 'nowrap', flexShrink: 0
  })
  /** Botón solo icono: descarga Excel (tooltip en title). */
  const btnIconoExcel = (dis) => ({
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: ui.iconBtn,
    minWidth: ui.iconBtn,
    height: ui.iconBtn - 4,
    padding: 0,
    borderRadius: '7px',
    border: `2px solid ${dis ? t.border : t.primary}`,
    background: dis ? t.border + '22' : 'transparent',
    color: dis ? t.textMuted : t.primary,
    cursor: dis ? 'not-allowed' : 'pointer',
    opacity: dis ? 0.5 : 1,
    flexShrink: 0,
  })
  /** Botón icono barra CCD: color por tipo de acción (alineado al estilo «dashboard» de la plataforma). */
  const _ccdBar = {
    vista: { bd: '#38bdf8', bg: '#e0f2fe', sh: '0 2px 10px rgba(14,165,233,0.28)' },
    pdf: { bd: '#a78bfa', bg: '#ede9fe', sh: '0 2px 10px rgba(124,58,237,0.22)' },
    excel: { bd: '#34d399', bg: '#d1fae5', sh: '0 2px 10px rgba(5,150,105,0.22)' },
    firma: { bd: '#fb923c', bg: '#ffedd5', sh: '0 2px 10px rgba(234,88,12,0.2)' },
  }
  const btnCcdToolbar = (dis, role) => {
    const x = _ccdBar[role] || _ccdBar.vista
    return {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: Math.max(32, ui.iconBtn - 2),
      minWidth: Math.max(32, ui.iconBtn - 2),
      height: Math.max(30, ui.iconBtn - 6),
      padding: 0,
      borderRadius: '9px',
      border: `2px solid ${dis ? t.border : x.bd}`,
      background: dis ? t.border + '33' : x.bg,
      boxShadow: dis ? 'none' : x.sh,
      cursor: dis ? 'not-allowed' : 'pointer',
      opacity: dis ? 0.45 : 1,
      flexShrink: 0,
      transition: 'transform 0.12s ease, box-shadow 0.12s ease',
    }
  }
  const chipFirmaEstado = (ok) => ({
    display: 'inline-flex',
    alignItems: 'center',
    gap: '2px',
    padding: '2px 7px',
    borderRadius: '6px',
    fontSize: fontSize === 'pequena' ? 10 : 11,
    fontWeight: '800',
    letterSpacing: '0.02em',
    background: ok ? t.primary + '20' : t.border + '44',
    color: t.text,
    border: `1px solid ${ok ? t.primary + '50' : t.border}`,
  })
  const itemRow = {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    gap: '10px', padding: '10px 12px', borderRadius: '8px',
    border: `1px solid ${t.border}`, marginBottom: '8px', background: t.bg
  }
  /** Filas de ítem / acciones en Formatos Subcontratista (más compactas). */
  const itemRowFmt = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: ui.pIn,
    borderRadius: '8px',
    border: `1px solid ${t.border}`,
    marginBottom: fontSize === 'pequena' ? '6px' : '8px',
    background: t.bg,
  }
  const tarjetaFormato = {
    border: `1px solid ${t.sheetGridBorder || t.border}`,
    borderRadius: '4px',
    overflow: 'hidden',
    background: t.bgCard,
  }
  const tarjetaFormatoHead = {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    padding: ui.pHead,
    border: 'none',
    borderBottom: `1px solid ${t.sheetGridBorder || t.border}`,
    background: t.sheetHeaderBg || `${t.primary}14`,
    cursor: 'pointer',
    textAlign: 'left',
    font: 'inherit',
  }
  function aplicarFirmante(campo, usuarioId, codigoFormato) {
    const u = firmantesCcd.find((x) => String(x.id) === String(usuarioId))
    setCfgFirmaCcd((p) => {
      const cur = p[codigoFormato] || {
        elaboro_nombre: '',
        elaboro_cargo: '',
        elaboro_usuario_id: null,
        reviso_nombre: '',
        reviso_cargo: '',
        reviso_usuario_id: null,
        aprobo_nombre: '',
        aprobo_cargo: '',
        aprobo_usuario_id: null,
        estilo_pdf: estiloDefectoPorCodigo(codigoFormato),
      }
      if (!u) {
        if (campo === 'elaboro') {
          return { ...p, [codigoFormato]: { ...cur, elaboro_nombre: '', elaboro_cargo: '', elaboro_usuario_id: null } }
        }
        if (campo === 'elaboro2') {
          return { ...p, [codigoFormato]: { ...cur, elaboro2_nombre: '', elaboro2_cargo: '', elaboro2_usuario_id: null } }
        }
        if (campo === 'reviso2') {
          return { ...p, [codigoFormato]: { ...cur, reviso2_nombre: '', reviso2_cargo: '', reviso2_usuario_id: null } }
        }
        if (campo === 'aprobo') {
          return {
            ...p,
            [codigoFormato]: {
              ...cur,
              aprobo_nombre: '',
              aprobo_cargo: '',
              aprobo_usuario_id: null,
            },
          }
        }
        return {
          ...p,
          [codigoFormato]: {
            ...cur,
            reviso_nombre: '',
            reviso_cargo: '',
            reviso_usuario_id: null,
          },
        }
      }
      if (campo === 'elaboro') {
        return {
          ...p,
          [codigoFormato]: {
            ...cur,
            elaboro_nombre: u.nombre_completo,
            elaboro_cargo: u.cargo,
            elaboro_usuario_id: u.id,
          },
        }
      }
      if (campo === 'aprobo') {
        return {
          ...p,
          [codigoFormato]: {
            ...cur,
            aprobo_nombre: u.nombre_completo,
            aprobo_cargo: u.cargo,
            aprobo_usuario_id: u.id,
          },
        }
      }
      if (campo === 'elaboro2') {
        return {
          ...p,
          [codigoFormato]: {
            ...cur,
            elaboro2_nombre: u.nombre_completo,
            elaboro2_cargo: u.cargo,
            elaboro2_usuario_id: u.id,
          },
        }
      }
      if (campo === 'reviso2') {
        return {
          ...p,
          [codigoFormato]: {
            ...cur,
            reviso2_nombre: u.nombre_completo,
            reviso2_cargo: u.cargo,
            reviso2_usuario_id: u.id,
          },
        }
      }
      return {
        ...p,
        [codigoFormato]: {
          ...cur,
          reviso_nombre: u.nombre_completo,
          reviso_cargo: u.cargo,
          reviso_usuario_id: u.id,
        },
      }
    })
  }

  /** Plantilla PDF sin datos (misma modal de vista previa que el resto de informes). */
  async function abrirPreviewPlantillaVacia(codigoFormato, subsistema = null) {
    const authToken = getAuthToken()
    if (!authToken || !contratoId) {
      setError('Sesión no autenticada.')
      return
    }
    setVistaPrevia((prev) => {
      if (prev?.pdfUrl) {
        try {
          URL.revokeObjectURL(prev.pdfUrl)
        } catch {
          /* noop */
        }
      }
      return { fase: 'cargando', tipo: 'idu-plantilla-vacia' }
    })
    setError(null)
    try {
      const params = new URLSearchParams()
      if (subsistema) params.set('subsistema', subsistema)
      if (actaIdFoEo04) params.set('acta_id', actaIdFoEo04)
      if (supervisorFoEo04.trim()) params.set('supervisor', supervisorFoEo04.trim())
      const qs = params.toString() ? `?${params.toString()}` : ''
      const r = await fetchConFallback(
        `/informes/${contratoId}/ccd/preview-plantilla-vacia/${encodeURIComponent(codigoFormato)}${qs}`,
        { headers: { Authorization: `Bearer ${authToken}` } }
      )
      if (!r.ok) {
        setVistaPrevia({
          fase: 'error',
          tipo: 'idu-plantilla-vacia',
          mensaje: await leerErrorRespuesta(r),
        })
        return
      }
      const blob = await r.blob()
      const pdfUrl = URL.createObjectURL(blob)
      setVistaPrevia({ fase: 'ok', tipo: 'idu-plantilla-vacia-pdf', pdfUrl })
    } catch (e) {
      setVistaPrevia({
        fase: 'error',
        tipo: 'idu-plantilla-vacia',
        mensaje: String(e?.message || e),
      })
    }
  }

  /** Abre el listado de formatos antes de generar la vista previa o el PDF. */
  async function abrirSeleccionFoEo04(intent) {
    const authToken = getAuthToken()
    if (!authToken || !contratoId) { setError('Sesión no autenticada.'); return }
    if (cargandoSub && !actasConc.length) { setError('Espere a que carguen las actas RPO del contrato.'); return }
    if (!supervisorFoEo04.trim()) { setError('Ingrese el nombre del supervisor(a) para continuar.'); return }
    if (!actaIdFoEo04) { setError('Selecciona un acta RPO para generar la memoria.'); return }
    if (!actasConc.some((a) => String(a.id) === String(actaIdFoEo04))) {
      setError('El acta seleccionado no está en la lista del contrato. Elija otro acta.')
      return
    }
    setError(null)
    setFoEo04SelIntent(intent === 'pdf' ? 'pdf' : 'preview')
    setFoEo04SelAbierta(true)
    setFoEo04SelCargando(true)
    setFoEo04SelError('')
    setFoEo04SelFilas([])
    setFoEo04SelSet(new Set())
    try {
      const params = new URLSearchParams({
        acta_id: String(actaIdFoEo04),
        subsistema: subsistemaFoEo04 || 'vial',
      })
      const r = await fetchConFallback(
        `/informes/${contratoId}/ccd/fo-eo-04/items-seleccion?${params.toString()}`,
        { headers: { Authorization: `Bearer ${authToken}` } },
      )
      if (!r.ok) {
        setFoEo04SelError(await leerErrorRespuesta(r))
        return
      }
      const data = await r.json()
      const filas = Array.isArray(data?.items) ? data.items : []
      setFoEo04SelFilas(filas)
      setFoEo04SelSet(new Set(filas.map(claveFoEo04)))
    } catch (e) {
      setFoEo04SelError(String(e?.message || e) || 'No se pudo cargar el listado de ítems.')
    } finally {
      setFoEo04SelCargando(false)
    }
  }

  function toggleFilaFoEo04(clave) {
    setFoEo04SelSet((prev) => {
      const next = new Set(prev)
      if (next.has(clave)) next.delete(clave)
      else next.add(clave)
      return next
    })
  }

  function toggleTodasFoEo04(marcar) {
    setFoEo04SelSet(marcar ? new Set(foEo04SelFilas.map(claveFoEo04)) : new Set())
  }

  function continuarSeleccionFoEo04() {
    const elegidas = foEo04SelFilas.filter((f) => foEo04SelSet.has(claveFoEo04(f)))
    if (!elegidas.length) return
    const todas = elegidas.length === foEo04SelFilas.length && foEo04SelFilas.length > 0
    const claves = todas
      ? null
      : elegidas.map((f) => ({
          capitulo: String(f.capitulo ?? '').trim(),
          item_numero: String(f.item_numero ?? '').trim(),
        }))
    const firma = firmaSeleccionFoEo04(null, claves)
    const firmaPrev = foEo04FirmaJobRef.current
    foEo04SeleccionRef.current = claves
    foEo04FirmaJobRef.current = firma
    setFoEo04ClavesPdf(claves)
    setFoEo04SelAbierta(false)
    if (foEo04SelIntent === 'pdf') {
      if (foEo04LastJobId && firmaPrev === firma) {
        descargarPdfConc(
          `/informes/${contratoId}/ccd/pdf-job/${foEo04LastJobId}/con-sello-firma`,
          'FO-IDU-EO-04-V2-sello.pdf',
        )
        return
      }
      generarFoEo04Pdf({ conSello: true, claves })
      return
    }
    if (firmaPrev !== firma) setFoEo04LastJobId(null)
    abrirPreviewFoEo04Html(claves)
  }

  /** Vista previa HTML instantánea (sin xhtml2pdf): el navegador renderiza las
   *  memorias del acta. claves=null genera todas, igual que antes de la ventana. */
  async function abrirPreviewFoEo04Html(claves) {
    const authToken = getAuthToken()
    if (!authToken || !contratoId) { setError('Sesión no autenticada.'); return }
    if (cargandoSub && !actasConc.length) { setError('Espere a que carguen las actas RPO del contrato.'); return }
    if (!supervisorFoEo04.trim()) { setError('Ingrese el nombre del supervisor(a) para continuar.'); return }
    if (!actaIdFoEo04) { setError('Selecciona un acta RPO para generar la memoria.'); return }
    if (!actasConc.some((a) => String(a.id) === String(actaIdFoEo04))) {
      setError('El acta seleccionado no está en la lista del contrato. Elija otro acta.')
      return
    }
    if (vistaPrevia?.pdfUrl) { try { URL.revokeObjectURL(vistaPrevia.pdfUrl) } catch { /* noop */ } }
    setVistaPrevia({ fase: 'cargando', tipo: 'idu-html', seg: 0 })
    setError(null)
    const t0 = Date.now()
    const tickIv = setInterval(() => {
      const seg = Math.round((Date.now() - t0) / 1000)
      setVistaPrevia((prev) =>
        prev?.tipo === 'idu-html' && prev?.fase === 'cargando' ? { ...prev, seg } : prev
      )
    }, 1000)
    try {
      const params = new URLSearchParams({
        formato_codigo: 'FO-IDU-EO-04-V2',
        subsistema: subsistemaFoEo04 || 'vial',
        standalone: 'true',
      })
      if (actaIdFoEo04) params.set('acta_id', actaIdFoEo04)
      if (supervisorFoEo04.trim()) params.set('supervisor', supervisorFoEo04.trim())
      const cuerpoItems = Array.isArray(claves) ? claves : null
      const r = await fetchConFallback(
        `/informes/${contratoId}/ccd/fo-eo-04/preview-html?${params.toString()}`,
        cuerpoItems && cuerpoItems.length
          ? {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${authToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ items: cuerpoItems }),
            }
          : { headers: { Authorization: `Bearer ${authToken}` } },
      )
      if (!r.ok) {
        setVistaPrevia({ fase: 'error', tipo: 'idu-html', mensaje: await leerErrorRespuesta(r) })
        return
      }
      const htmlTexto = await r.text()
      const blob = new Blob([htmlTexto], { type: 'text/html;charset=utf-8' })
      setVistaPrevia({
        fase: 'ok',
        tipo: 'idu-html',
        // ObjectURL para el iframe (HTML interactivo). «Descargar PDF» pedirá el PDF del job,
        // no este blob (ver planDescargaPdfDesdeVistaPrevia).
        pdfUrl: URL.createObjectURL(blob),
        mimeTipo: 'text/html',
        nombreArchivo: 'FO-IDU-EO-04-V2.pdf',
      })
    } catch (e) {
      setVistaPrevia({ fase: 'error', tipo: 'idu-html', mensaje: String(e?.message || e) })
    } finally {
      clearInterval(tickIv)
    }
  }

  /** Genera el PDF real (todas las memorias) en background y, si conSello, descarga la
   *  versión sellada. Con descargarAlListo descarga el PDF limpio al terminar (p. ej. desde
   *  el modal cuando la vista previa actual es HTML). */
  async function generarFoEo04Pdf({ conSello = false, descargarAlListo = false, claves } = {}) {
    const authToken = getAuthToken()
    if (!authToken || !contratoId) { setError('Sesión no autenticada.'); return }
    if (cargandoSub && !actasConc.length) {
      setError('Espere a que carguen las actas RPO del contrato.')
      return
    }
    if (!supervisorFoEo04.trim()) {
      setError('Ingrese el nombre del supervisor(a) para continuar.')
      return
    }
    if (!actaIdFoEo04) {
      setError('Selecciona un acta RPO para generar la memoria.')
      return
    }
    if (!actasConc.some((a) => String(a.id) === String(actaIdFoEo04))) {
      setError('El acta seleccionado no está en la lista del contrato. Elija otro acta.')
      return
    }
    const clavesEff = claves === undefined ? foEo04SeleccionRef.current : claves
    const cuerpoItems = Array.isArray(clavesEff) ? clavesEff : null
    if (cuerpoItems && cuerpoItems.length === 0) {
      setError('Seleccione al menos un ítem.')
      return
    }

    // Limpiar job anterior, poll y cronómetro
    if (foEo04JobPollRef.current) {
      clearTimeout(foEo04JobPollRef.current)
      foEo04JobPollRef.current = null
    }
    detenerTimerFoEo04()
    if (vistaPrevia?.pdfUrl) {
      try { URL.revokeObjectURL(vistaPrevia.pdfUrl) } catch { /* noop */ }
    }
    setFoEo04LastJobId(null)
    setVistaPrevia({ fase: 'progreso', tipo: 'idu-plantilla-vacia', seg: 0 })
    iniciarTimerFoEo04()
    setFoEo04Job({ id: null, status: 'iniciando', msg: 'Iniciando…', currentItem: null, totalItems: null })
    setError(null)

    try {
      // 1. Iniciar job en backend
      const params = new URLSearchParams({ formato_codigo: 'FO-IDU-EO-04-V2', subsistema: subsistemaFoEo04 })
      if (actaIdFoEo04) params.set('acta_id', actaIdFoEo04)
      if (supervisorFoEo04.trim()) params.set('supervisor', supervisorFoEo04.trim())

      const rInit = await fetchConFallback(
        `/informes/${contratoId}/ccd/pdf-job/iniciar?${params.toString()}`,
        cuerpoItems && cuerpoItems.length
          ? {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${authToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ items: cuerpoItems }),
            }
          : { method: 'POST', headers: { Authorization: `Bearer ${authToken}` } },
      )
      if (!rInit.ok) {
        detenerTimerFoEo04()
        const msg = await leerErrorRespuesta(rInit)
        setVistaPrevia({ fase: 'error', tipo: 'idu-plantilla-vacia', mensaje: msg })
        setFoEo04Job(null)
        return
      }
      const { job_id } = await rInit.json()
      setFoEo04Job((prev) => ({ ...prev, id: job_id, status: 'progresando' }))

      // 2. Polling con setTimeout recursivo (evita solapamiento de llamadas async).
      // Corta de inmediato ante 404/410 (job expirado) y por timeout absoluto.
      let done = false
      let consecFails = 0
      const pollStartedAt = Date.now()
      const poll = async () => {
        if (done) return
        const elapsedMs = Date.now() - pollStartedAt
        try {
          const rEstado = await fetchConFallback(
            `/informes/${contratoId}/ccd/pdf-job/${job_id}/estado`,
            { headers: { Authorization: `Bearer ${authToken}` } }
          )
          if (done) return
          const decision = decidirPollEstadoJobPdf({
            httpStatus: rEstado?.status ?? null,
            ok: !!rEstado?.ok,
            elapsedMs,
            consecFails,
          })
          if (decision.action === 'stop') {
            done = true
            foEo04JobPollRef.current = null
            detenerTimerFoEo04()
            setVistaPrevia({
              fase: 'error',
              tipo: 'idu-plantilla-vacia',
              mensaje: decision.message || 'No se pudo seguir el estado del PDF.',
            })
            setFoEo04Job(null)
            return
          }
          if (decision.action === 'retry') {
            consecFails = decision.consecFails ?? consecFails + 1
            if (!done) foEo04JobPollRef.current = setTimeout(poll, decision.delayMs || 1500)
            return
          }
          consecFails = 0
          const estado = await rEstado.json()
          if (done) return

          if (estado.status === 'listo') {
            done = true
            foEo04JobPollRef.current = null
            setFoEo04LastJobId(job_id)
            const foMeta = estado.fo_totales_meta
            const avisoAcum = foMeta?.totales_fetch_failed
              ? ' No se pudieron calcular los acumulados (error o timeout al leer actas anteriores). Despliegue el backend actualizado y ejecute la migración fo_eo_04_totales_actas_anteriores_batch en Supabase.'
              : foMeta &&
                  Number(foMeta.prev_actas_count) > 0 &&
                  Number(foMeta.items_con_acumulado) === 0
                ? ` El servidor encontró ${foMeta.prev_actas_count} acta(s) anterior(es) y ${foMeta.registros_prev_nivel_max ?? 0} línea(s) con nivel máximo aprobado, pero ningún ítem coincide con acumulado en el PDF (revise ítem/capítulo). Fuente: ${foMeta.totales_source || 'desconocida'}.`
                : foMeta && Number(foMeta.prev_actas_count) === 0
                  ? ' No se detectaron actas RPO anteriores para este acta (revise numero_rpo/consecutivo en producción).'
                  : ''

            if (conSello) {
              // Botón azul: anexar sello al PDF recién generado y descargar (sin re-armar).
              setFoEo04Job({
                status: 'descargando',
                msg: 'Añadiendo sello SHA y descargando…',
                currentItem: estado.total_items,
                totalItems: estado.total_items,
              })
              try {
                await descargarPdfConc(
                  `/informes/${contratoId}/ccd/pdf-job/${job_id}/con-sello-firma`,
                  'FO-IDU-EO-04-V2-sello.pdf',
                  { skipBusy: true },
                )
              } finally {
                detenerTimerFoEo04()
                setFoEo04Job(null)
                setVistaPrevia(null)
              }
              return
            }

            // Vista previa del PDF real (reservado; el botón lupa usa HTML).
            setFoEo04Job({
              status: 'descargando',
              msg: 'Descargando PDF para vista previa…',
              currentItem: estado.total_items,
              totalItems: estado.total_items,
            })
            const dlTok = estado.download_token
            const pdfPath = dlTok
              ? `/informes/${contratoId}/ccd/pdf-job/${job_id}/pdf?token=${encodeURIComponent(dlTok)}`
              : `/informes/${contratoId}/ccd/pdf-job/${job_id}/pdf`
            const pdfOpts = {
              headers: { Authorization: `Bearer ${authToken}` },
            }
            if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
              pdfOpts.signal = AbortSignal.timeout(600000)
            }
            try {
              const rPdf = await fetchConFallback(pdfPath, pdfOpts)
              detenerTimerFoEo04()
              setFoEo04Job(null)
              if (!rPdf.ok) {
                setVistaPrevia({
                  fase: 'error',
                  tipo: 'idu-plantilla-vacia',
                  mensaje: await leerErrorRespuesta(rPdf),
                })
                return
              }
              const blob = await leerRespuestaComoPdfBlob(rPdf)
              setVistaPrevia({
                fase: 'ok',
                tipo: 'idu-plantilla-vacia-pdf',
                pdfUrl: URL.createObjectURL(blob),
                pdfBlob: blob,
                mimeTipo: 'application/pdf',
                nombreArchivo: 'FO-IDU-EO-04-V2.pdf',
                rutaSello: `/informes/${contratoId}/ccd/pdf-job/${job_id}/con-sello-firma`,
                nombreArchivoSello: 'FO-IDU-EO-04-V2-sello.pdf',
                avisoAcumulados: avisoAcum || null,
              })
              if (descargarAlListo) {
                try {
                  descargarBlobPdf(blob, 'FO-IDU-EO-04-V2.pdf')
                } catch (eDl) {
                  setError(String(eDl?.message || eDl) || 'PDF generado pero no se pudo iniciar la descarga.')
                }
              }
            } catch (e) {
              detenerTimerFoEo04()
              setFoEo04Job(null)
              const msg = String(e?.message || e) || 'No se pudo descargar el PDF.'
              const corsHint =
                /failed to fetch|cors/i.test(msg)
                  ? ' Si el servidor tardó demasiado, vuelva a generar; el PDF ya puede estar listo en el job.'
                  : ''
              setVistaPrevia({
                fase: 'error',
                tipo: 'idu-plantilla-vacia',
                mensaje: msg + corsHint,
              })
            }
          } else if (estado.status === 'error') {
            done = true
            foEo04JobPollRef.current = null
            detenerTimerFoEo04()
            setVistaPrevia({ fase: 'error', tipo: 'idu-plantilla-vacia', mensaje: estado.error || 'Error al generar el PDF.' })
            setFoEo04Job(null)
          } else {
            // Timeout absoluto también entre estados «progresando»
            const mid = decidirPollEstadoJobPdf({
              httpStatus: 200,
              ok: true,
              elapsedMs: Date.now() - pollStartedAt,
              consecFails: 0,
            })
            if (mid.action === 'stop') {
              done = true
              foEo04JobPollRef.current = null
              detenerTimerFoEo04()
              setVistaPrevia({
                fase: 'error',
                tipo: 'idu-plantilla-vacia',
                mensaje: mid.message || 'Tiempo de espera agotado.',
              })
              setFoEo04Job(null)
              return
            }
            setFoEo04Job((prev) => ({
              ...prev,
              status: estado.status,
              pct: estado.pct ?? prev?.pct ?? 0,
              msg: estado.msg ?? prev?.msg ?? '',
              currentItem: estado.current_item ?? null,
              totalItems: estado.total_items ?? null,
            }))
            foEo04JobPollRef.current = setTimeout(poll, mid.delayMs || 1200)
          }
        } catch {
          // Error de red temporal → reintentar con tope
          const decision = decidirPollEstadoJobPdf({
            httpStatus: null,
            ok: false,
            elapsedMs: Date.now() - pollStartedAt,
            consecFails,
          })
          if (decision.action === 'stop') {
            done = true
            foEo04JobPollRef.current = null
            detenerTimerFoEo04()
            setVistaPrevia({
              fase: 'error',
              tipo: 'idu-plantilla-vacia',
              mensaje: decision.message || 'No se pudo consultar el estado del PDF.',
            })
            setFoEo04Job(null)
            return
          }
          consecFails = decision.consecFails ?? consecFails + 1
          if (!done) foEo04JobPollRef.current = setTimeout(poll, decision.delayMs || 2000)
        }
      }
      foEo04JobPollRef.current = setTimeout(poll, 800)
    } catch (e) {
      if (foEo04JobPollRef.current) { clearTimeout(foEo04JobPollRef.current); foEo04JobPollRef.current = null }
      detenerTimerFoEo04()
      setVistaPrevia({ fase: 'error', tipo: 'idu-plantilla-vacia', mensaje: String(e?.message || e) })
      setFoEo04Job(null)
    }
  }

  async function guardarCfgFirmaCcd(codigoFormato) {
    if (!puedeEditarCcd) return
    const authToken = getAuthToken()
    if (!authToken || !contratoId) return
    const body = cfgFirmaCcd[codigoFormato]
    if (!body) return
    setGuardandoFirmaCcd(true)
    setError(null)
    try {
      const r = await fetchConFallback(`/informes/${contratoId}/ccd/config-firma/${encodeURIComponent(codigoFormato)}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!r.ok) {
        const msg = await leerErrorRespuesta(r)
        setError(msg)
        return
      }
      // Verificar que el servidor haya devuelto datos (detecta fallos silenciosos)
      const saved = await r.json().catch(() => null)
      if (!saved || typeof saved !== 'object') {
        setError('No se pudo confirmar el guardado. Intenta de nuevo.')
      }
      // No sobreescribir el estado local — los datos del usuario son correctos.
      // La persistencia queda garantizada por el backend.
    } catch (e) {
      setError(String(e?.message || e))
    } finally {
      setGuardandoFirmaCcd(false)
    }
  }

  const estiloDefectoPorCodigo = estiloDefectoCcd

  function setEstiloCampo(codigoFormato, campo, valor) {
    setCfgFirmaCcd((p) => {
      const cur = p[codigoFormato] || {}
      const est = { ...estiloDefectoCcd(codigoFormato), ...(cur.estilo_pdf || {}), [campo]: valor }
      return { ...p, [codigoFormato]: { ...cur, estilo_pdf: est } }
    })
  }

  function restaurarEstiloDefecto(codigoFormato) {
    setCfgFirmaCcd((p) => ({
      ...p,
      [codigoFormato]: {
        ...(p[codigoFormato] || {}),
        estilo_pdf: estiloDefectoPorCodigo(codigoFormato),
      },
    }))
  }

  return (
    <div style={{ maxWidth: '1200px', margin: '0 auto', padding: '8px' }}>

      <div style={{ marginBottom: '14px' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: '12px',
            textAlign: 'left',
          }}
        >
          <div style={{ flex: '1 1 240px', minWidth: 0 }}>
            <div style={{ fontSize: f.title + 'px', fontWeight: '800', color: t.text }}>
              Informes
            </div>
            <div
              style={{
                fontSize: 'var(--cc-body)',
                color: sheetRoot.infoColor,
                marginTop: '6px',
                lineHeight: 1.6,
                fontWeight: 400,
                maxWidth: 720,
                letterSpacing: '0.01em',
              }}
            >
              {INFORMES_INTRO}
            </div>
          </div>
        </div>
      </div>

      {ubicacionInformes && (
        <InformesBreadcrumb
          sheet={
            ubicacionInformes.grupo === 'biblio' ? sheetBiblio
              : ubicacionInformes.grupo === 'sub' ? sheetSub
                : ubicacionInformes.grupo === 'sem' ? sheetSem
                  : ubicacionInformes.grupo === 'ger' ? sheetGer
                    : ubicacionInformes.grupo === 'mes' ? sheetMes
                      : sheetEnt
          }
          crumbs={[
            { kind: 'root', label: 'Informes' },
            {
              kind: 'grupo',
              grupoId: ubicacionInformes.grupo,
              label: gruposInformes[ubicacionInformes.grupo]?.label || ubicacionInformes.grupo,
            },
            ...(ubicacionInformes.formato
              ? [{ kind: 'formato', label: `${ubicacionInformes.formato}${ubicacionInformes.nombre ? ` — ${ubicacionInformes.nombre}` : ''}` }]
              : []),
          ]}
          onGoRoot={irARaizInformes}
          onGoGrupo={irAGrupoInformes}
          onBack={
            ubicacionInformes.grupo === 'biblio'
              ? () => setBiblioPanelAbierto(false)
              : ubicacionInformes.formato
                ? cerrarFormatoActivo
                : null
          }
          backLabel={
            ubicacionInformes.grupo === 'biblio'
              ? '← Cerrar biblioteca'
              : ubicacionInformes.formato
                ? '← Volver al grupo'
                : undefined
          }
        />
      )}

      {error && (
        <div style={{ background:'#fee2e2', border:'1px solid #fca5a5', borderRadius:'8px',
                      padding:'10px 14px', color:'#dc2626', fontSize: f.sub + 'px', marginBottom:'14px' }}>
          ⚠️ {error}
        </div>
      )}


      {biblioCcd.length > 0 && (
      <InformesBiblioConfigPanel
        sheet={sheetBiblio}
        grupoMeta={gruposInformes.biblio}
        abierto={biblioPanelAbierto}
        onToggle={() => {
          if (biblioPanelAbierto) irARaizInformes()
          else irAGrupoInformes('biblio')
        }}
        styleVars={cssVarsBiblio}
      >
            {biblioCcdVisible.length === 0 && esPerfilInterventoria ? (
              <div
                style={{
                  margin: '14px',
                  padding: '12px',
                  borderRadius: 4,
                  border: `1px dashed ${sheetBiblio.border}`,
                  background: sheetBiblio.bgCard,
                  color: sheetBiblio.textMuted,
                  fontSize: 'var(--cc-sm)',
                }}
              >
                No hay formatos CCD habilitados para interventoría en este contrato. Los de subcontratista suelen gestionarlos contratista / operativo contratista.
              </div>
            ) : (
            biblioCcdListaPlana.map((row) => {
              if (row._tipo === 'titulo') {
                return (
                  <div key={row._key} style={sheetBiblio.typeSectionTitle}>
                    {row.texto}
                  </div>
                )
              }
              const fmt = row.fmt
              const abierto = !!ccdExpanded[fmt.codigo]
              const cfgF = cfgFirmaCcd[fmt.codigo] || {
                elaboro_nombre: '',
                elaboro_cargo: '',
                elaboro_usuario_id: null,
                reviso_nombre: '',
                reviso_cargo: '',
                reviso_usuario_id: null,
                aprobo_nombre: '',
                aprobo_cargo: '',
                aprobo_usuario_id: null,
                estilo_pdf: estiloDefectoPorCodigo(fmt.codigo),
              }
              const puedeEditarSlotsConfig =
                puedeEditarCcd && (fmt.slots_firma || []).some((s) => s.origen === 'configuracion')
              const puedePersonalizarEstiloPdf =
                puedeEditarCcd &&
                typeof fmt.codigo === 'string' &&
                (fmt.codigo.endsWith('-001') || fmt.codigo.endsWith('-002'))
              return (
              <div
                key={fmt.codigo}
                style={{
                  ...sheetBiblio.biblioFmtWrap,
                  ...(abierto ? { borderLeft: `4px solid ${sheetBiblio.accent}` } : null),
                }}
              >
                <button
                  type="button"
                  onClick={() => toggleCcdFormato(fmt.codigo)}
                  style={sheetBiblio.biblioFmtHead}
                >
                  <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '6px', minWidth: 0 }}>
                    <span>
                      <span style={{ color: sheetBiblio.headerColor, fontWeight: '800' }}>{fmt.codigo}</span>
                      {fmt.titulo ? ` — ${fmt.titulo}` : ''}
                    </span>
                    <span
                      style={{
                        fontSize: 'var(--cc-caption)',
                        fontWeight: '600',
                        color: fmt.acceso_interventoria === true ? sheetBiblio.accent : sheetBiblio.textMuted,
                        whiteSpace: 'nowrap',
                      }}
                      title="Si es «No», el formato no se muestra a usuarios de interventoría en esta biblioteca."
                    >
                      · Interventoría: {fmt.acceso_interventoria === true ? 'sí' : 'no'}
                    </span>
                  </span>
                  <span style={{ color: sheetBiblio.textMuted, fontSize: 'var(--cc-body)', flexShrink: 0 }} aria-hidden>
                    {abierto ? '▼' : '▶'}
                  </span>
                </button>
                {abierto && (
                <div style={sheetBiblio.biblioFmtBody}>
                {fmt.codigo === 'FO-IDU-EO-04-V2' && (
                  <div style={{ marginBottom: '12px', fontSize: '10px', color: t.textMuted, lineHeight: 1.4 }}>
                    Vista previa y generación del PDF del acta: use el bloque «Formatos Entidades Externas» más abajo
                    (acta RPO + botón de lupa).
                  </div>
                )}

                {/* ── 4 firmantes exclusivos de FO-IDU-EO-04-V2 ── */}
                {fmt.codigo === 'FO-IDU-EO-04-V2' && puedeEditarCcd && (() => {
                  const cfgF = cfgFirmaCcd['FO-IDU-EO-04-V2'] || {}
                  const slotStyles = {
                    border: `1px solid ${t.border}`, borderRadius: '8px',
                    padding: '10px 12px', background: t.bg,
                  }
                  const lbl = { fontSize: '11px', display: 'block', marginBottom: '4px', color: t.textMuted }
                  const renderSlot = (titulo, campo) => {
                    const nombreVal = cfgF[`${campo}_nombre`] || ''
                    const cargoVal = cfgF[`${campo}_cargo`] || ''
                    const uidVal = cfgF[`${campo}_usuario_id`] || ''
                    return (
                      <div style={slotStyles}>
                        <div style={{ fontWeight: '800', color: t.text, fontSize: Math.max(11, f.sub - 1) + 'px', marginBottom: '8px' }}>
                          {titulo}
                        </div>
                        <label style={lbl}>Usuario del catálogo del contrato</label>
                        <div style={{ display: 'flex', gap: '6px', marginBottom: '6px' }}>
                          <select
                            style={{ ...select, fontSize: '13px', flex: 1 }}
                            value={uidVal}
                            onChange={(e) => aplicarFirmante(campo, e.target.value, 'FO-IDU-EO-04-V2')}
                          >
                            <option value="">— Elegir —</option>
                            {firmantesCcd.map((u) => (
                              <option key={u.id} value={u.id}>{u.nombre_completo} ({u.cargo})</option>
                            ))}
                          </select>
                          {nombreVal && (
                            <button
                              type="button"
                              title="Quitar usuario de este slot"
                              onClick={() => aplicarFirmante(campo, '', 'FO-IDU-EO-04-V2')}
                              style={{ padding: '4px 8px', borderRadius: '5px', border: '1px solid #fca5a5', background: '#fef2f2', color: '#dc2626', cursor: 'pointer', fontSize: '13px', fontWeight: '700', flexShrink: 0 }}
                            >✕</button>
                          )}
                        </div>
                        <input
                          placeholder="Nombre (editable)"
                          value={nombreVal}
                          onChange={(e) => {
                            const v = e.target.value
                            setCfgFirmaCcd((p) => ({
                              ...p,
                              'FO-IDU-EO-04-V2': { ...(p['FO-IDU-EO-04-V2'] || {}), [`${campo}_nombre`]: v },
                            }))
                          }}
                          style={{ ...select, marginBottom: '6px', fontSize: '13px' }}
                        />
                        <input
                          placeholder="Cargo"
                          value={cargoVal}
                          onChange={(e) => {
                            const v = e.target.value
                            setCfgFirmaCcd((p) => ({
                              ...p,
                              'FO-IDU-EO-04-V2': { ...(p['FO-IDU-EO-04-V2'] || {}), [`${campo}_cargo`]: v },
                            }))
                          }}
                          style={{ ...select, fontSize: '13px' }}
                        />
                      </div>
                    )
                  }
                  return (
                    <div style={{ marginBottom: '12px' }}>
                      <div style={{ fontSize: Math.max(11, f.sub - 1) + 'px', fontWeight: '700', color: t.text, marginBottom: '8px' }}>
                        Firmas — Elaboró (2) · Revisó (2)
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                        {renderSlot('Elaboró 1', 'elaboro')}
                        {renderSlot('Elaboró 2', 'elaboro2')}
                        {renderSlot('Revisó 1', 'reviso')}
                        {renderSlot('Revisó 2', 'reviso2')}
                      </div>
                    </div>
                  )
                })()}

                {(fmt.slots_firma || []).length > 0 && fmt.codigo !== 'FO-IDU-EO-04-V2' && (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                      gap: '10px',
                      alignItems: 'start',
                    }}
                  >
                    {(fmt.slots_firma || []).map((slot) => (
                      <div
                        key={slot.id}
                        style={{
                          border: `1px solid ${t.border}`,
                          borderRadius: '8px',
                          padding: '8px 10px',
                          background: t.bg,
                        }}
                      >
                        <div style={{ fontWeight: '800', color: t.text, fontSize: Math.max(11, f.sub - 1) + 'px', marginBottom: '6px' }}>
                          {slot.label}
                        </div>
                        {slot.origen === 'configuracion' && puedeEditarSlotsConfig && (
                          <>
                            {['elaboro', 'reviso', 'aprobo'].includes(slot.id) && (() => {
                              const campo = slot.id
                              const nombreKey = `${campo}_nombre`
                              const cargoKey = `${campo}_cargo`
                              const uidKey = `${campo}_usuario_id`
                              const nombreVal = cfgF[nombreKey] || ''
                              const cargoVal = cfgF[cargoKey] || ''
                              const uidVal = cfgF[uidKey] || ''
                              return (
                                <>
                                  <label style={{ fontSize: '11px', display: 'block', marginBottom: '4px' }}>Usuario / cargo (catálogo del contrato)</label>
                                  <div style={{ display: 'flex', gap: '6px', marginBottom: '6px' }}>
                                    <select
                                      style={{ ...select, fontSize: '13px', flex: 1 }}
                                      value={uidVal}
                                      onChange={(e) => aplicarFirmante(campo, e.target.value, fmt.codigo)}
                                    >
                                      <option value="">— Elegir —</option>
                                      {firmantesCcd.map((u) => (
                                        <option key={u.id} value={u.id}>
                                          {u.nombre_completo} ({u.cargo})
                                        </option>
                                      ))}
                                    </select>
                                    {nombreVal && (
                                      <button
                                        type="button"
                                        title="Quitar usuario de este slot"
                                        onClick={() => aplicarFirmante(campo, '', fmt.codigo)}
                                        style={{ padding: '4px 8px', borderRadius: '5px', border: '1px solid #fca5a5', background: '#fef2f2', color: '#dc2626', cursor: 'pointer', fontSize: '13px', fontWeight: '700', flexShrink: 0 }}
                                      >✕</button>
                                    )}
                                  </div>
                                  <input
                                    placeholder="Nombre (editable)"
                                    value={nombreVal}
                                    onChange={(e) => {
                                      const v = e.target.value
                                      setCfgFirmaCcd((p) => ({
                                        ...p,
                                        [fmt.codigo]: { ...(p[fmt.codigo] || {}), [nombreKey]: v },
                                      }))
                                    }}
                                    style={{ ...select, marginBottom: '6px', fontSize: '13px' }}
                                  />
                                  <input
                                    placeholder="Cargo"
                                    value={cargoVal}
                                    onChange={(e) => {
                                      const v = e.target.value
                                      setCfgFirmaCcd((p) => ({
                                        ...p,
                                        [fmt.codigo]: { ...(p[fmt.codigo] || {}), [cargoKey]: v },
                                      }))
                                    }}
                                    style={{ ...select, fontSize: '13px' }}
                                  />
                                </>
                              )
                            })()}
                          </>
                        )}
                        {slot.origen === 'subcontratista' && (
                          <div style={{ fontSize: '12px', lineHeight: 1.45 }}>
                            <div style={{ color: t.textMuted, marginBottom: '4px' }}>
                              Automático según el subcontratista elegido abajo en el informe:
                            </div>
                            <div>
                              <b style={{ color: t.text }}>Empresa:</b> {subSel?.razon_social || '—'}
                            </div>
                            <div>
                              <b style={{ color: t.text }}>Representante:</b> {subSel?.nombre_contacto || '—'}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {puedePersonalizarEstiloPdf && (() => {
                  const esPrev = { ...estiloDefectoCcd(fmt.codigo), ...(cfgF.estilo_pdf || {}) }
                  const tituloPersonal =
                    fmt.codigo === 'CC-GER-001'
                      ? 'Personaliza el informe de gerencia (CC-GER-001)'
                      : fmt.codigo.endsWith('-002')
                        ? 'Personaliza tu memoria'
                        : 'Personaliza tu informe de corte'
                  const subtituloPersonal =
                    fmt.codigo === 'CC-GER-001'
                      ? 'Paleta del PDF horizontal (matriz 4 columnas): capítulos, totales con AIU, totales con IVA y el valor total del acta.'
                      : 'Aquí va la paleta de tu contrato. A la derecha ves una vista previa que cambia al instante: prueba combinaciones sin abrir y cerrar el PDF.'
                  const camposBase001 = [
                    {
                      k: 'thead_bg',
                      title: 'Títulos de columna',
                      hint: 'Fila donde aparecen los encabezados (capítulo, acta vigente, aprobados, pendientes…).',
                    },
                    {
                      k: 'row_even_bg',
                      title: 'Cuerpo · filas pares',
                      hint: 'Líneas 2, 4, 6… del listado SICOE',
                    },
                    {
                      k: 'row_odd_bg',
                      title: 'Cuerpo · filas impares',
                      hint: 'Líneas 1, 3, 5… (se alternan con las pares)',
                    },
                    {
                      k: 'capitulo_subtotal_bg',
                      title: 'Subtotal por capítulo',
                      hint: 'Fila al cerrar cada capítulo (solo en formatos con subtotal por capítulo; en informe de gerencia ayuda a contrastar bloques de dinero).',
                    },
                    {
                      k: 'subtotal_bg',
                      title: 'Acento de tabla (referencia general)',
                      hint: 'Sigue disponible; en CC-GER-001 los totales con nombre propio se configuran con las claves de abajo.',
                    },
                  ]
                  const camposGer001 = [
                    { k: 'ger_titulo_bloque_bg', title: 'Banda título de bloque', hint: 'Fila «Obra…» o «Ensayos…»' },
                    { k: 'ger_subtotal_obra_con_aiu_bg', title: 'Subtotal Obra con AIU', hint: 'Suma de costo directo del bloque obra' },
                    { k: 'ger_fila_tasa_aiu_bg', title: 'Fila tasa AIU', hint: 'Monto y % AIU pactado' },
                    { k: 'ger_cdirecto_mas_aiu_bg', title: 'Costo Directo + AIU', hint: 'Directo con AIU' },
                    { k: 'ger_filas_post_cdu_bg', title: 'Complementos y ajuste', hint: 'Componentes, adicionales y fila Ajustes' },
                    { k: 'ger_vtot_obra_ajustes_bg', title: 'VALOR TOTAL OBRA CON AIU Y AJUSTES', hint: 'Total del bloque obra' },
                    { k: 'ger_subtotal_obra_con_iva_bg', title: 'Subtotal Obra con IVA', hint: 'Suma de costo directo (ensayos) antes de IVA' },
                    { k: 'ger_fila_tasa_iva_bg', title: 'Fila tasa IVA', hint: 'Monto y % IVA' },
                    { k: 'ger_cdirecto_mas_iva_bg', title: 'Costo Directo + IVA', hint: 'Directo + IVA' },
                    { k: 'ger_vtot_obra_iva_bg', title: 'VALOR TOTAL OBRA CON IVA', hint: 'Cierre de bloque ensayos' },
                    { k: 'ger_valor_total_acta_bg', title: 'VALOR TOTAL ACTA', hint: 'Fila final: suma de totales de obra (con ajustes) y ensayos' },
                  ]
                  const campos =
                    fmt.codigo === 'CC-GER-001'
                      ? [...camposBase001, ...camposGer001]
                      : fmt.codigo.endsWith('-001')
                        ? [
                            {
                              k: 'thead_bg',
                              title: 'Títulos de columna',
                              hint: 'Fila donde aparecen CAPÍTULO, ÍTEM, DESCRIPCIÓN, cantidades…',
                            },
                            {
                              k: 'row_even_bg',
                              title: 'Cuerpo · filas pares',
                              hint: 'Líneas 2, 4, 6… del listado de ítems aprobados',
                            },
                            {
                              k: 'row_odd_bg',
                              title: 'Cuerpo · filas impares',
                              hint: 'Líneas 1, 3, 5… (se alternan con las pares)',
                            },
                            ...(fmt.codigo === 'CC-SEM-001' || fmt.codigo === 'CC-MES-001'
                              ? [
                                  {
                                    k: 'capitulo_subtotal_bg',
                                    title: 'Subtotal por capítulo',
                                    hint: 'Fila resaltada al cerrar cada capítulo (solo costo directo)',
                                  },
                                ]
                              : []),
                            {
                              k: 'subtotal_bg',
                              title: 'Fila SUB TOTAL',
                              hint: 'La banda del subtotal en dinero al pie de la tabla',
                            },
                          ]
                        : [
                          {
                            k: 'section_bar_bg',
                            title: 'Franja del bloque',
                            hint: 'Fondo de «DETALLE DE CANTIDADES…» y de los títulos de fotos',
                          },
                          {
                            k: 'section_bar_text',
                            title: 'Texto en la franja',
                            hint: 'Color de letra sobre esa barra (legible sobre el fondo)',
                          },
                          {
                            k: 'thead_bg',
                            title: 'Fila de encabezados',
                            hint: 'Donde están N°, abscisas, OBSERVACIÓN…',
                          },
                          {
                            k: 'row_even_bg',
                            title: 'Detalle · filas pares',
                            hint: 'Registros en líneas alternas del detalle',
                          },
                          {
                            k: 'row_odd_bg',
                            title: 'Detalle · filas impares',
                            hint: 'Alternan con las pares para leer más fácil',
                          },
                          {
                            k: 'subtotal_bg',
                            title: 'Banda del total del ítem',
                            hint: 'La fila de «CANTIDAD TOTAL DEL ÍTEM» bajo la tabla',
                          },
                        ]
                  return (
                  <div
                    style={{
                      marginTop: (fmt.slots_firma || []).length > 0 ? '14px' : '0',
                      paddingTop: '12px',
                      borderTop: `1px dashed ${t.border}`,
                    }}
                  >
                    <div style={{ fontWeight: '800', color: t.text, fontSize: Math.max(13, f.sub + 1) + 'px', marginBottom: '6px' }}>
                      {tituloPersonal}
                    </div>
                    <div style={{ fontSize: '11px', color: t.textMuted, marginBottom: '14px', lineHeight: 1.5, maxWidth: '720px' }}>
                      {subtituloPersonal}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: '16px',
                        alignItems: 'flex-start',
                      }}
                    >
                      <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                        {campos.map(({ k, title, hint }) => (
                          <label
                            key={k}
                            style={{
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: '10px',
                              marginBottom: '12px',
                              cursor: 'pointer',
                            }}
                          >
                            <input
                              type="color"
                              value={esPrev[k] || '#ffffff'}
                              onChange={(e) => setEstiloCampo(fmt.codigo, k, e.target.value)}
                              style={{
                                width: '40px',
                                height: '28px',
                                minWidth: '40px',
                                padding: 0,
                                border: `1px solid ${t.border}`,
                                borderRadius: '6px',
                                cursor: 'pointer',
                                flexShrink: 0,
                              }}
                            />
                            <span style={{ minWidth: 0 }}>
                              <span style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: t.text }}>{title}</span>
                              <span style={{ display: 'block', fontSize: '10px', color: t.textMuted, marginTop: '2px', lineHeight: 1.35 }}>
                                {hint}
                              </span>
                            </span>
                          </label>
                        ))}
                        <button
                          type="button"
                          onClick={() => restaurarEstiloDefecto(fmt.codigo)}
                          style={{
                            marginTop: '4px',
                            padding: '6px 12px',
                            borderRadius: '6px',
                            border: `1px solid ${t.border}`,
                            background: t.bgCard,
                            color: t.textMuted,
                            fontSize: '12px',
                            fontWeight: '600',
                            cursor: 'pointer',
                          }}
                        >
                          Volver a los colores sugeridos
                        </button>
                      </div>
                      <div
                        style={{
                          flex: '1 1 240px',
                          maxWidth: '100%',
                          position: 'sticky',
                          top: '8px',
                        }}
                      >
                        <div style={{ fontSize: '10px', fontWeight: '700', color: t.textMuted, marginBottom: '8px', letterSpacing: '0.02em' }}>
                          Vista previa en vivo
                        </div>
                        <div style={{ fontSize: '9px', color: t.textMuted, marginBottom: '8px', lineHeight: 1.35 }}>
                          Aproximación del PDF; los márgenes y tipografías finales pueden variar un poco al imprimir.
                        </div>
                        {fmt.codigo === 'CC-GER-001' ? (
                          <CcdLivePreviewInformeGerencia es={esPrev} />
                        ) : fmt.codigo.endsWith('-001') ? (
                          <CcdLivePreviewCorte es={esPrev} />
                        ) : (
                          <CcdLivePreviewMemoria es={esPrev} />
                        )}
                      </div>
                    </div>
                  </div>
                  )
                })()}
                {(puedeEditarSlotsConfig || puedePersonalizarEstiloPdf || (fmt.codigo === 'FO-IDU-EO-04-V2' && puedeEditarCcd)) && (
                  <button
                    type="button"
                    onClick={() => guardarCfgFirmaCcd(fmt.codigo)}
                    disabled={guardandoFirmaCcd}
                    style={{
                      marginTop: '10px',
                      padding: '6px 14px',
                      borderRadius: '6px',
                      border: 'none',
                      background: t.primary,
                      color: '#fff',
                      fontWeight: '700',
                      cursor: guardandoFirmaCcd ? 'not-allowed' : 'pointer',
                      opacity: guardandoFirmaCcd ? 0.7 : 1,
                    }}
                  >
                    {guardandoFirmaCcd ? 'Guardando…' : `Guardar biblioteca · ${fmt.codigo}`}
                  </button>
                )}
                </div>
                )}
              </div>
            );
          })
            )}

        <InformesZona sheet={sheetBiblio} titulo="Uso en el contrato">
          <div style={{ fontSize: 'var(--cc-body)', fontWeight: 400, color: sheetBiblio.infoColor, lineHeight: 1.6 }}>
            Las firmas y estilos configurados aquí se aplican al generar cada formato del contrato. La visibilidad para interventoría depende de la configuración de cada código.
          </div>
        </InformesZona>
      </InformesBiblioConfigPanel>
      )}

      {mostrarBloqueFormatosSub && (
      <InformesGrupoPanel
        sheet={sheetSub}
        grupoMeta={gruposInformes.sub}
        abierto={formatosSubAbierto}
        onToggle={toggleFormatosSub}
        styleVars={cssVarsSub}
      >
        <InformesZona sheet={sheetSub} titulo="Parámetros de generación">
          <InformesParamTable
            sheet={sheetSub}
            rows={[
              {
                key: 'sub',
                label: 'Subcontratista',
                control: (
                  <select style={sheetSub.cellSelect} value={subId} onChange={onSubChange} disabled={cargandoSub}>
                    <option value="">
                      {cargandoSub ? 'Cargando...' : subs.length === 0 ? 'Sin subcontratistas' : '— Selecciona —'}
                    </option>
                    {subs.map((s) => (
                      <option key={s.id} value={s.id}>{s.razon_social}</option>
                    ))}
                  </select>
                ),
              },
              ...(subSel ? [{
                key: 'sub-meta',
                label: 'Datos',
                control: (
                  <span style={{ fontSize: 'var(--cc-sm)', color: sheetSub.textMuted }}>
                    NIT {subSel.nit || '—'} · {subSel.nombre_contacto || '—'} · {subSel.telefono || '—'}
                  </span>
                ),
              }] : []),
            ]}
          />
        </InformesZona>

        {subId && (
          <InformesZona sheet={sheetSub} titulo="Corte y filtro">
            <InformesParamTable
              sheet={sheetSub}
              rows={[
                {
                  key: 'corte',
                  label: 'Corte',
                  control: (
                    <select style={sheetSub.cellSelect} value={corteId} onChange={onCorteChange} disabled={cargandoCor}>
                      <option value="">
                        {cargandoCor ? 'Cargando cortes...' : cortes.length === 0 ? 'Sin cortes registrados' : '— Selecciona el corte —'}
                      </option>
                      {cortes.map((c) => (
                        <option key={c.id} value={c.id}>
                          Corte No. {c.consecutivo} · {fmtFecha(c.fecha_inicio)} → {fmtFecha(c.fecha_fin)} · {(c.tipo_periodo || '').toUpperCase()}
                        </option>
                      ))}
                    </select>
                  ),
                },
                ...(corteSel ? [{
                  key: 'corte-meta',
                  label: 'Periodo',
                  control: (
                    <span style={{ fontSize: 'var(--cc-sm)', color: sheetSub.textMuted }}>
                      {fmtFecha(corteSel.fecha_inicio)} → {fmtFecha(corteSel.fecha_fin)} · {(corteSel.tipo_periodo || '').toUpperCase()} · Corte No. {corteSel.consecutivo}
                    </span>
                  ),
                }] : []),
                {
                  key: 'filtro',
                  label: 'Registros',
                  control: (
                    <div role="group" aria-label="Filtro de aprobación del subcontratista" style={{ display: 'inline-flex', gap: 0 }}>
                      {[
                        { id: 'todo', label: 'Todo' },
                        { id: 'aprobado', label: 'Aprobado' },
                      ].map((opt) => {
                        const activo = filtroSubAprobacion === opt.id
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={activo}
                            onClick={() => onFiltroSubAprobacionChange(opt.id)}
                            style={{
                              padding: '6px 12px',
                              border: `1px solid ${sheetSub.border}`,
                              background: activo ? sheetSub.accent : 'transparent',
                              color: activo ? '#fff' : sheetSub.text,
                              fontWeight: activo ? 700 : 500,
                              fontSize: 'var(--cc-sm)',
                              cursor: 'pointer',
                              fontFamily: 'inherit',
                            }}
                            title={opt.id === 'todo' ? 'Todos los registros del corte' : 'Solo aprobados por el subcontratista'}
                          >
                            {opt.label}
                          </button>
                        )
                      })}
                    </div>
                  ),
                },
                ...(puedeEditarCcd ? [{
                  key: 'validacion',
                  label: 'Validación',
                  control: (
                    <div role="group" aria-label="Con o sin validación del subcontratista" style={{ display: 'inline-flex', gap: 0 }}>
                      {[
                        { id: false, label: 'Con validación' },
                        { id: true, label: 'Sin validación' },
                      ].map((opt) => {
                        const activo = filtroSinValidacion === opt.id
                        return (
                          <button
                            key={String(opt.id)}
                            type="button"
                            aria-pressed={activo}
                            onClick={() => setFiltroSinValidacion(opt.id)}
                            style={{
                              padding: '6px 12px',
                              border: `1px solid ${sheetSub.border}`,
                              background: activo ? (opt.id ? '#b45309' : sheetSub.accent) : 'transparent',
                              color: activo ? '#fff' : sheetSub.text,
                              fontWeight: activo ? 700 : 500,
                              fontSize: 'var(--cc-sm)',
                              cursor: 'pointer',
                              fontFamily: 'inherit',
                            }}
                            title={opt.id
                              ? 'Consulta/descarga con cantidades del sub aunque aún no haya validado el corte. No habilita conciliar ni enviar.'
                              : 'Comportamiento actual: solo tras validación/envío del subcontratista'}
                          >
                            {opt.label}
                          </button>
                        )
                      })}
                    </div>
                  ),
                }] : []),
              ]}
            />
          </InformesZona>
        )}

        <InformesZona sheet={sheetSub} titulo="Formatos del grupo">
          <InformesFormatosTable
            sheet={sheetSub}
            formatoActivoCodigo={formatoCorte001Abierto ? 'CC-SUB-001' : formatoMemorias002Abierto ? 'CC-SUB-002' : null}
            onAbrir={(cod) => abrirFormatoEnGrupo('sub', cod)}
            formatos={[
              ...(subCcd001Vis ? [{
                codigo: 'CC-SUB-001',
                nombre: 'Informe corte de subcontratista',
                descripcion: 'Preacta / corte de cantidades aprobadas por subcontratista',
                descargas: 'PDF · Excel',
              }] : []),
              ...(subCcd002Vis ? [{
                codigo: 'CC-SUB-002',
                nombre: 'Memoria por ítem (corte)',
                descripcion: 'Detalle de cantidades y registro fotográfico por ítem',
                descargas: 'PDF · Excel',
              }] : []),
            ]}
          />
        </InformesZona>

        {corteId && (
          <InformesZona
            sheet={sheetSub}
            titulo={formatoCorte001Abierto || formatoMemorias002Abierto
              ? `Generación · ${formatoCorte001Abierto ? 'CC-SUB-001' : 'CC-SUB-002'}`
              : 'Generación (seleccione un formato en la tabla)'}
          >
            <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: ui.gap + 'px',
            }}
          >
            {/* Plantilla 1: informe de corte (replicable para nuevos formatos) */}
            {subCcd001Vis && (
            <div style={tarjetaFormato}>
              <button
                type="button"
                style={tarjetaFormatoHead}
                onClick={() => { if (formatoCorte001Abierto) setFormatoCorte001Abierto(false); else { setFormatoCorte001Abierto(true); setFormatoMemorias002Abierto(false) } }}
                aria-expanded={formatoCorte001Abierto}
              >
                <span style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: '800', color: t.text, fontSize: ui.cardTitle + 'px' }}>
                    Informe de Corte (CC-SUB-001)
                  </div>
                  <div style={{ fontSize: ui.hint + 'px', color: t.textMuted, marginTop: '2px', fontWeight: '500' }}>
                    Resumen por ítem, subtotal y datos de contrato / subcontratista
                  </div>
                </span>
                <span style={{ color: t.textMuted, fontSize: f.section + 1 + 'px', flexShrink: 0 }} aria-hidden>
                  {formatoCorte001Abierto ? '▼' : '▶'}
                </span>
              </button>
              {formatoCorte001Abierto && (
                <div style={{ padding: `${Math.max(6, ui.pIn - 6)}px ${ui.pIn}px ${ui.pIn}px`, display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {corteId && (
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '5px 8px',
                        borderRadius: '8px',
                        border: `1px solid ${t.border}`,
                        background: t.bgCard,
                      }}
                      title="CC-SUB-001: firmas aplicadas al PDF de este corte; vista previa y descargas usan la misma plantilla."
                    >
                      {firmasCcd['CC-SUB-001']?.tabla_disponible === false ? (
                        <span
                          style={{ fontSize: Math.max(10, ui.hint - 1) + 'px', color: '#b45309', fontWeight: '600' }}
                          title="Ejecuta en Supabase backend/sql/ccd_corte_firma_registro.sql para persistir firmas por corte."
                        >
                          ⚠ SQL firmas
                        </span>
                      ) : (
                        <>
                          <span
                            style={chipFirmaEstado(!!firmasCcd['CC-SUB-001']?.elaboro)}
                            title={firmasCcd['CC-SUB-001']?.elaboro ? 'Elaboró: firma registrada para este corte' : 'Elaboró: pendiente de registrar en este corte'}
                          >
                            E {firmasCcd['CC-SUB-001']?.elaboro ? '✓' : '·'}
                          </span>
                          <span
                            style={chipFirmaEstado(!!firmasCcd['CC-SUB-001']?.reviso)}
                            title={firmasCcd['CC-SUB-001']?.reviso ? 'Revisó: firma registrada para este corte' : 'Revisó: pendiente de registrar en este corte'}
                          >
                            R {firmasCcd['CC-SUB-001']?.reviso ? '✓' : '·'}
                          </span>
                          <span
                            style={{
                              ...chipFirmaEstado(true),
                              opacity: 0.75,
                              fontWeight: '700',
                              background: t.border + '33',
                              border: `1px dashed ${t.border}`,
                            }}
                            title="Aprobó: datos del subcontratista en el pie del PDF (no se registra con tu perfil)."
                          >
                            A PDF
                          </span>
                        </>
                      )}
                      <span style={{ flex: 1, minWidth: 4 }} aria-hidden />
                      <button
                        type="button"
                        style={btnCcdToolbar(false, 'vista')}
                        onClick={abrirConciliacionCorte}
                        title="Conciliar"
                        aria-label="Conciliar"
                      >
                        <IconoConciliar size={ui.iconSvg} />
                      </button>
                      <button
                        type="button"
                        style={btnCcdToolbar(vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'corte', 'vista')}
                        onClick={() => {
                          if (!corteConcEnviado && !puedeVistaPreviaCorteSinConciliar && !puedeConsultaSinValidacion) {
                            abrirConciliacionCorte()
                            return
                          }
                          abrirVistaPreviaCorte()
                        }}
                        disabled={vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'corte'}
                        title={corteConcEnviado
                          ? 'Vista previa PDF (mismo documento que imprimirías)'
                          : puedeConsultaSinValidacion
                            ? 'Vista previa sin validación del subcontratista (consulta)'
                            : puedeVistaPreviaCorteSinConciliar
                              ? 'Vista previa sin conciliar (solo Desarrollador)'
                              : 'Primero concilie y envíe el corte'}
                        aria-label="Vista previa PDF"
                      >
                        {vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'corte'
                          ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                          : <IconoVistaPrevia size={ui.iconSvg} />}
                      </button>
                      <button
                        type="button"
                        style={btnCcdToolbar(firmaCorteBusy, 'pdf')}
                        onClick={() => {
                          if (!corteConcEnviado) {
                            abrirConciliacionCorte()
                            return
                          }
                          descargarPdfCorteConsolidado()
                        }}
                        disabled={firmaCorteBusy}
                        title={corteConcEnviado
                          ? 'Descarga consolidada: corte + seguridad social + soportes'
                          : 'Disponible tras enviar la conciliación'}
                        aria-label="Descarga consolidada"
                      >
                        {firmaCorteBusy
                          ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                          : '📦'}
                      </button>
                      <button
                        type="button"
                        style={btnCcdToolbar(firmaCorteBusy, 'pdf')}
                        onClick={descargarPdfCorteConSello}
                        disabled={firmaCorteBusy || !corteConcEnviado}
                        title="Descargar PDF con página de sello (firma del perfil, fecha, huella SHA-256)"
                        aria-label="Descargar PDF firmado con sello"
                      >
                        {firmaCorteBusy
                          ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                          : <IconoPdfSello size={ui.iconSvg} />}
                      </button>
                      {puedeExportarCcd && (
                      <button
                        type="button"
                        style={btnCcdToolbar(!!excelBusy, 'excel')}
                        onClick={descargarExcelCorteSubcontratista}
                        disabled={!!excelBusy}
                        title="Descargar Excel (mismo contenido que el informe)"
                        aria-label="Descargar Excel"
                      >
                        {excelBusy === 'corte'
                          ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                          : <IconoDescargaExcel size={ui.iconSvg} />}
                      </button>
                      )}
                      {botonRegistrarFirma('CC-SUB-001', {
                        busy: registrarFirmaBusy,
                        onClick: () => registrarMiFirmaCcd('CC-SUB-001'),
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
            )}

            {/* Plantilla 2: memorias por ítem */}
            {subCcd002Vis && (
            <div style={tarjetaFormato}>
              <button
                type="button"
                style={tarjetaFormatoHead}
                onClick={() => { if (formatoMemorias002Abierto) setFormatoMemorias002Abierto(false); else { setFormatoMemorias002Abierto(true); setFormatoCorte001Abierto(false) } }}
                aria-expanded={formatoMemorias002Abierto}
              >
                <span style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: '800', color: t.text, fontSize: ui.cardTitle + 'px' }}>
                    Memorias por ítem (CC-SUB-002)
                  </div>
                  <div style={{ fontSize: ui.hint + 'px', color: t.textMuted, marginTop: '2px', fontWeight: '500' }}>
                    Detalle por ítem, evidencias fotográficas y firmas (una memoria por fila o todas en un solo PDF).
                  </div>
                </span>
                <span style={{ color: t.textMuted, fontSize: f.section + 1 + 'px', flexShrink: 0 }} aria-hidden>
                  {formatoMemorias002Abierto ? '▼' : '▶'}
                </span>
              </button>
              {formatoMemorias002Abierto && (
                <div style={{ padding: `${Math.max(6, ui.pIn - 6)}px ${ui.pIn}px ${ui.pIn}px` }}>
                  {cargandoIt ? (
                    <div style={{ color: t.textMuted, fontSize: ui.body + 'px' }}>Cargando ítems...</div>
                  ) : items.length === 0 ? (
                    <div style={{ color: t.textMuted, fontSize: ui.body + 'px' }}>
                      {filtroSubAprobacion === 'todo'
                        ? 'No hay registros en este corte.'
                        : 'No hay registros aprobados por el subcontratista en este corte.'}
                    </div>
                  ) : (
                    <>
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '5px 8px',
                          marginBottom: '8px',
                          borderRadius: '8px',
                          border: `1px solid ${t.border}`,
                          background: t.bgCard,
                        }}
                        title="CC-SUB-002: mismas reglas de firma que el informe de corte; se aplican a las memorias PDF."
                      >
                        {firmasCcd['CC-SUB-002']?.tabla_disponible === false ? (
                          <span
                            style={{ fontSize: Math.max(10, ui.hint - 1) + 'px', color: '#b45309', fontWeight: '600' }}
                            title="Ejecuta en Supabase backend/sql/ccd_corte_firma_registro.sql para persistir firmas por corte."
                          >
                            ⚠ SQL firmas
                          </span>
                        ) : (
                          <>
                            <span
                              style={chipFirmaEstado(!!firmasCcd['CC-SUB-002']?.elaboro)}
                              title={firmasCcd['CC-SUB-002']?.elaboro ? 'Elaboró: firma registrada (memorias CC-SUB-002)' : 'Elaboró: pendiente en este corte'}
                            >
                              E {firmasCcd['CC-SUB-002']?.elaboro ? '✓' : '·'}
                            </span>
                            <span
                              style={chipFirmaEstado(!!firmasCcd['CC-SUB-002']?.reviso)}
                              title={firmasCcd['CC-SUB-002']?.reviso ? 'Revisó: firma registrada (memorias CC-SUB-002)' : 'Revisó: pendiente en este corte'}
                            >
                              R {firmasCcd['CC-SUB-002']?.reviso ? '✓' : '·'}
                            </span>
                            <span
                              style={{
                                ...chipFirmaEstado(true),
                                opacity: 0.75,
                                fontWeight: '700',
                                background: t.border + '33',
                                border: `1px dashed ${t.border}`,
                              }}
                              title="Aprobó: subcontratista en el pie del PDF de cada memoria."
                            >
                              A PDF
                            </span>
                          </>
                        )}
                        <span style={{ flex: 1, minWidth: 4 }} aria-hidden />
                        {botonRegistrarFirma('CC-SUB-002', {
                          busy: registrarFirmaBusy,
                          onClick: () => registrarMiFirmaCcd('CC-SUB-002'),
                        })}
                      </div>

                      <div style={{ marginBottom: '8px' }}>
                        <button
                          type="button"
                          onClick={() => setCcSub002ListadoItemsAbierto((v) => !v)}
                          aria-expanded={ccSub002ListadoItemsAbierto}
                          style={{
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '10px',
                            padding: '8px 10px',
                            borderRadius: '8px',
                            border: `1px solid ${t.border}`,
                            background: t.bgCard,
                            color: t.text,
                            cursor: 'pointer',
                            textAlign: 'left',
                            font: 'inherit',
                            outline: 'none',
                            boxSizing: 'border-box',
                          }}
                        >
                          <span style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: '800', color: t.text, fontSize: ui.itemEm + 'px' }}>
                              Todos los ítems · PDF y listado por fila
                            </div>
                            <div style={{ fontSize: Math.max(10, ui.hint - 1) + 'px', color: t.textMuted, marginTop: '2px', fontWeight: '500' }}>
                              {items.length} ítem{items.length !== 1 ? 's' : ''} — expandir para ver el PDF único, Excel y cada código
                            </div>
                          </span>
                          <span style={{ color: t.textMuted, fontSize: f.section + 1 + 'px', flexShrink: 0 }} aria-hidden>
                            {ccSub002ListadoItemsAbierto ? '▼' : '▶'}
                          </span>
                        </button>
                      </div>

                      {ccSub002ListadoItemsAbierto && (
                      <>
                      <div
                        style={{
                          ...itemRowFmt,
                          marginBottom: '6px',
                          padding: '6px 10px',
                          background: t.primary + '0d',
                          border: `1px solid ${t.primary}35`,
                        }}
                      >
                        <div
                          style={{ minWidth: 0 }}
                          title="Un PDF con todos los ítems en orden de código (NP-490…); cada ítem = detalle, fotos y firmas. Mismo orden en Excel que en el informe de corte."
                        >
                          <div style={{ fontWeight: '800', color: t.text, fontSize: ui.itemEm + 'px' }}>
                            Todos los ítems · PDF único
                          </div>
                          <div style={{ fontSize: Math.max(10, ui.hint - 1) + 'px', color: t.textMuted, marginTop: '2px' }}>
                            Orden ascendente por código de ítem — pasar el cursor para más detalle
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            style={btnCcdToolbar(vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'memoria-todos', 'vista')}
                            onClick={abrirVistaPreviaMemoriaCorteCompleto}
                            disabled={vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'memoria-todos'}
                            title="Vista previa: todas las memorias en un solo PDF"
                            aria-label="Vista previa todas las memorias"
                          >
                            {vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'memoria-todos'
                              ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                              : <IconoVistaPrevia size={ui.iconSvg} />}
                          </button>
                          {puedeExportarCcd && (
                          <button
                            type="button"
                            style={btnCcdToolbar(!!excelBusy, 'excel')}
                            onClick={descargarExcelMemoriaCorteCompleto}
                            disabled={!!excelBusy}
                            title="Excel: todos los ítems (mismo orden)"
                            aria-label="Descargar Excel todas las memorias"
                          >
                            {excelBusy === 'todos'
                              ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                              : <IconoDescargaExcel size={ui.iconSvg} />}
                          </button>
                          )}
                        </div>
                      </div>
                      {items.map((item) => {
                        const busy = vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'memoria' && vistaPrevia?.itemNumero === item.item_numero
                        const busyX = excelBusy === item.item_numero
                        return (
                          <div key={item.item_numero} style={{ ...itemRowFmt, padding: '6px 10px' }}>
                            <div style={{ minWidth: 0 }}>
                              <span style={{ fontWeight: '700', color: t.primary, fontSize: ui.itemEm + 'px' }}>
                                {item.item_numero}
                              </span>
                              <span style={{ color: t.text, fontSize: ui.body + 'px', marginLeft: '6px' }}>
                                {item.item_descripcion}
                              </span>
                              <span style={{ color: t.textMuted, fontSize: ui.hint + 'px', marginLeft: '4px' }}>
                                [{item.unidad}]
                              </span>
                            </div>
                            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                              <button
                                type="button"
                                style={btnCcdToolbar(busy, 'vista')}
                                onClick={() => abrirVistaPreviaMemoria(item.item_numero)}
                                disabled={busy}
                                title={`Vista previa PDF · ${item.item_numero}`}
                                aria-label={`Vista previa ${item.item_numero}`}
                              >
                                {busy
                                  ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                                  : <IconoVistaPrevia size={ui.iconSvg} />}
                              </button>
                              {puedeExportarCcd && (
                              <button
                                type="button"
                                style={btnCcdToolbar(!!excelBusy, 'excel')}
                                onClick={() => descargarExcelMemoriaItem(item.item_numero)}
                                disabled={!!excelBusy}
                                title={`Excel · ${item.item_numero}`}
                                aria-label={`Descargar Excel ${item.item_numero}`}
                              >
                                {busyX
                                  ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                                  : <IconoDescargaExcel size={ui.iconSvg} />}
                              </button>
                              )}
                            </div>
                          </div>
                        )
                      })}
                      </>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
            )}
          </div>
          </InformesZona>
        )}
      </InformesGrupoPanel>
      )}

      <InformesGrupoPanel
        sheet={sheetSem}
        grupoMeta={gruposInformes.sem}
        abierto={formatosSemAbierto}
        onToggle={toggleFormatosSem}
        styleVars={cssVarsSem}
      >
        <InformesZona sheet={sheetSem} titulo="Parámetros de generación">
          <InformesParamTable
            sheet={sheetSem}
            rows={[
              {
                key: 'semana',
                label: 'Semana',
                control: (
                  <select
                    style={sheetSem.cellSelect}
                    value={semanaConcId}
                    onChange={(e) => setSemanaConcId(e.target.value)}
                    disabled={cargandoSemanasConc}
                  >
                    <option value="">
                      {cargandoSemanasConc ? 'Cargando semanas…' : '— Selecciona la semana —'}
                    </option>
                    {semanasConc.map((s) => (
                      <option key={s.id} value={s.id}>
                        N° {s.numero_semana} · {fmtFecha(s.fecha_inicio)} → {fmtFecha(s.fecha_fin)}
                      </option>
                    ))}
                  </select>
                ),
              },
            ]}
          />
        </InformesZona>
        <InformesZona sheet={sheetSem} titulo="Formatos del grupo">
          <InformesFormatosTable
            sheet={sheetSem}
            formatoActivoCodigo={formatoSem001Abierto ? 'CC-SEM-001' : formatoSem002Abierto ? 'CC-SEM-002' : null}
            onAbrir={(cod) => abrirFormatoEnGrupo('sem', cod)}
            formatos={[
              {
                codigo: 'CC-SEM-001',
                nombre: 'Informe ejecución semanal',
                descripcion: 'Resumen por ítem y total — conciliación por semana de aprobación',
                descargas: 'PDF',
              },
              {
                codigo: 'CC-SEM-002',
                nombre: 'Memorias corte semanal',
                descripcion: 'Detalle y anexo fotográfico por ítem de la semana',
                descargas: 'PDF',
              },
            ]}
          />
        </InformesZona>

        {semanaConcId && puedeExportarCcd && (
          <InformesZona sheet={sheetSem} titulo="Excel integral">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
              <button
                type="button"
                style={btnCcdToolbar(!!excelBusy, 'excel')}
                onClick={descargarExcelIntegralSem}
                disabled={!!excelBusy}
                title="Un solo Excel: informe de ejecución + una pestaña de memoria por capítulo e ítem, con fórmulas"
                aria-label="Descargar Excel integral semanal"
              >
                {excelBusy === 'sem-integral'
                  ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                  : <IconoDescargaExcel size={ui.iconSvg} />}
              </button>
              <span style={{ fontSize: 'var(--cc-sm)', color: sheetSem.textMuted, lineHeight: 1.45 }}>
                Informe de ejecución + memorias en un libro formulado. Las descargas parciales quedan solo en PDF.
              </span>
            </div>
          </InformesZona>
        )}

        {semanaConcId && (
          <InformesZona
            sheet={sheetSem}
            titulo={formatoSem001Abierto || formatoSem002Abierto
              ? `Generación · ${formatoSem001Abierto ? 'CC-SEM-001' : 'CC-SEM-002'}`
              : 'Generación (seleccione un formato en la tabla)'}
          >
            <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: ui.gap + 'px',
            }}
          >
            <div style={tarjetaFormato}>
              <button
                type="button"
                style={tarjetaFormatoHead}
                onClick={() => {
                  if (formatoSem001Abierto) setFormatoSem001Abierto(false)
                  else { setFormatoSem001Abierto(true); setFormatoSem002Abierto(false) }
                }}
                aria-expanded={formatoSem001Abierto}
              >
                <span style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: '800', color: t.text, fontSize: ui.cardTitle + 'px' }}>
                    Informe ejecución semanal (CC-SEM-001)
                  </div>
                  <div style={{ fontSize: ui.hint + 'px', color: t.textMuted, marginTop: '2px', fontWeight: '500' }}>
                    Resumen por ítem y total — conciliación interventoría–contratista por semana de aprobación
                  </div>
                </span>
                <span style={{ color: t.textMuted, fontSize: f.section + 1 + 'px', flexShrink: 0 }} aria-hidden>
                  {formatoSem001Abierto ? '▼' : '▶'}
                </span>
              </button>
              {formatoSem001Abierto && (
                <div style={{ padding: `${Math.max(6, ui.pIn - 6)}px ${ui.pIn}px ${ui.pIn}px`, display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '5px 8px',
                      borderRadius: '8px',
                      border: `1px solid ${t.border}`,
                      background: t.bgCard,
                    }}
                    title="CC-SEM-001: firmas por semana (contexto semana en biblioteca CCD)."
                  >
                    {firmasCcd['CC-SEM-001']?.tabla_disponible === false ? (
                      <span
                        style={{ fontSize: Math.max(10, ui.hint - 1) + 'px', color: '#b45309', fontWeight: '600' }}
                        title="Ejecuta en Supabase el SQL de ccd_firma_registro por contexto."
                      >
                        ⚠ SQL firmas
                      </span>
                    ) : (
                      <>
                        <span
                          style={chipFirmaEstado(!!firmasCcd['CC-SEM-001']?.elaboro)}
                          title={firmasCcd['CC-SEM-001']?.elaboro ? 'Elaboró: firma registrada para esta semana' : 'Elaboró: pendiente'}
                        >
                          E {firmasCcd['CC-SEM-001']?.elaboro ? '✓' : '·'}
                        </span>
                        <span
                          style={chipFirmaEstado(!!firmasCcd['CC-SEM-001']?.reviso)}
                          title={firmasCcd['CC-SEM-001']?.reviso ? 'Revisó: firma registrada para esta semana' : 'Revisó: pendiente'}
                        >
                          R {firmasCcd['CC-SEM-001']?.reviso ? '✓' : '·'}
                        </span>
                        <span
                          style={chipFirmaEstado(!!firmasCcd['CC-SEM-001']?.aprobo)}
                          title={firmasCcd['CC-SEM-001']?.aprobo ? 'Aprobó: firma registrada' : 'Aprobó: pendiente'}
                        >
                          A {firmasCcd['CC-SEM-001']?.aprobo ? '✓' : '·'}
                        </span>
                      </>
                    )}
                    <span style={{ flex: 1, minWidth: 4 }} aria-hidden />
                    <button
                      type="button"
                      style={btnCcdToolbar(vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'corte-sem', 'vista')}
                      onClick={abrirVistaPreviaCorteSemanal}
                      disabled={vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'corte-sem'}
                      title="Vista previa PDF"
                      aria-label="Vista previa PDF CC-SEM-001"
                    >
                      {vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'corte-sem'
                        ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                        : <IconoVistaPrevia size={ui.iconSvg} />}
                    </button>
                    <button
                      type="button"
                      style={btnCcdToolbar(concPdfBusy, 'pdf')}
                      onClick={() =>
                        descargarPdfConc(
                          rutaPdfConcConSello(
                            `/informes/${contratoId}/pdf/cc-sem-001/semana/${encodeURIComponent(semanaConcId)}`
                          ),
                          'CC-SEM-001.pdf'
                        )
                      }
                      disabled={concPdfBusy}
                      title="Descargar PDF con página de sello (firma del perfil, fecha, huella SHA-256)"
                      aria-label="Descargar PDF CC-SEM-001 con sello"
                    >
                      {concPdfBusy
                        ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                        : <IconoPdfSello size={ui.iconSvg} />}
                    </button>
                    {botonRegistrarFirma('CC-SEM-001', {
                      busy: firmaRegistroBusy === 'CC-SEM-001',
                      onClick: () => registrarFirmaConc('CC-SEM-001', 'semana', semanaConcId),
                    })}
                  </div>
                </div>
              )}
            </div>

            <div style={tarjetaFormato}>
              <button
                type="button"
                style={tarjetaFormatoHead}
                onClick={() => {
                  if (formatoSem002Abierto) setFormatoSem002Abierto(false)
                  else { setFormatoSem002Abierto(true); setFormatoSem001Abierto(false) }
                }}
                aria-expanded={formatoSem002Abierto}
              >
                <span style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: '800', color: t.text, fontSize: ui.cardTitle + 'px' }}>
                    Memorias corte semanal (CC-SEM-002)
                  </div>
                  <div style={{ fontSize: ui.hint + 'px', color: t.textMuted, marginTop: '2px', fontWeight: '500' }}>
                    Detalle por ítem y anexo fotográfico — una memoria por fila o todas en un solo PDF
                  </div>
                </span>
                <span style={{ color: t.textMuted, fontSize: f.section + 1 + 'px', flexShrink: 0 }} aria-hidden>
                  {formatoSem002Abierto ? '▼' : '▶'}
                </span>
              </button>
              {formatoSem002Abierto && (
                <div style={{ padding: `${Math.max(6, ui.pIn - 6)}px ${ui.pIn}px ${ui.pIn}px` }}>
                  {cargandoItemsSemanal ? (
                    <div style={{ color: t.textMuted, fontSize: ui.body + 'px' }}>Cargando ítems…</div>
                  ) : itemsSemanal.length === 0 ? (
                    <div style={{ color: t.textMuted, fontSize: ui.body + 'px' }}>
                      No hay registros de conciliación para esta semana.
                    </div>
                  ) : (
                    <>
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '5px 8px',
                          marginBottom: '8px',
                          borderRadius: '8px',
                          border: `1px solid ${t.border}`,
                          background: t.bgCard,
                        }}
                        title="CC-SEM-002: firmas aplicadas al PDF de memorias de esta semana."
                      >
                        {firmasCcd['CC-SEM-002']?.tabla_disponible === false ? (
                          <span
                            style={{ fontSize: Math.max(10, ui.hint - 1) + 'px', color: '#b45309', fontWeight: '600' }}
                            title="Ejecuta en Supabase el SQL de ccd_firma_registro por contexto."
                          >
                            ⚠ SQL firmas
                          </span>
                        ) : (
                          <>
                            <span
                              style={chipFirmaEstado(!!firmasCcd['CC-SEM-002']?.elaboro)}
                              title={firmasCcd['CC-SEM-002']?.elaboro ? 'Elaboró: firma registrada' : 'Elaboró: pendiente'}
                            >
                              E {firmasCcd['CC-SEM-002']?.elaboro ? '✓' : '·'}
                            </span>
                            <span
                              style={chipFirmaEstado(!!firmasCcd['CC-SEM-002']?.reviso)}
                              title={firmasCcd['CC-SEM-002']?.reviso ? 'Revisó: firma registrada' : 'Revisó: pendiente'}
                            >
                              R {firmasCcd['CC-SEM-002']?.reviso ? '✓' : '·'}
                            </span>
                            <span
                              style={chipFirmaEstado(!!firmasCcd['CC-SEM-002']?.aprobo)}
                              title={firmasCcd['CC-SEM-002']?.aprobo ? 'Aprobó: firma registrada' : 'Aprobó: pendiente'}
                            >
                              A {firmasCcd['CC-SEM-002']?.aprobo ? '✓' : '·'}
                            </span>
                          </>
                        )}
                        <span style={{ flex: 1, minWidth: 4 }} aria-hidden />
                        {botonRegistrarFirma('CC-SEM-002', {
                          busy: firmaRegistroBusy === 'CC-SEM-002',
                          onClick: () => registrarFirmaConc('CC-SEM-002', 'semana', semanaConcId),
                        })}
                      </div>

                      <div style={{ marginBottom: '8px' }}>
                        <button
                          type="button"
                          onClick={() => setCcSem002ListadoItemsAbierto((v) => !v)}
                          aria-expanded={ccSem002ListadoItemsAbierto}
                          style={{
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '10px',
                            padding: '8px 10px',
                            borderRadius: '8px',
                            border: `1px solid ${t.border}`,
                            background: t.bgCard,
                            color: t.text,
                            cursor: 'pointer',
                            textAlign: 'left',
                            font: 'inherit',
                            outline: 'none',
                            boxSizing: 'border-box',
                          }}
                        >
                          <span style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: '800', color: t.text, fontSize: ui.itemEm + 'px' }}>
                              Todos los ítems · PDF y listado por fila
                            </div>
                            <div style={{ fontSize: Math.max(10, ui.hint - 1) + 'px', color: t.textMuted, marginTop: '2px', fontWeight: '500' }}>
                              {itemsSemanal.length} ítem{itemsSemanal.length !== 1 ? 's' : ''} — expandir para ver el PDF único y cada código
                            </div>
                          </span>
                          <span style={{ color: t.textMuted, fontSize: f.section + 1 + 'px', flexShrink: 0 }} aria-hidden>
                            {ccSem002ListadoItemsAbierto ? '▼' : '▶'}
                          </span>
                        </button>
                      </div>

                      {ccSem002ListadoItemsAbierto && (
                      <>
                      <div
                        style={{
                          ...itemRowFmt,
                          marginBottom: '6px',
                          padding: '6px 10px',
                          background: t.primary + '0d',
                          border: `1px solid ${t.primary}35`,
                        }}
                      >
                        <div style={{ minWidth: 0 }} title="Un PDF con todos los ítems en orden de código.">
                          <div style={{ fontWeight: '800', color: t.text, fontSize: ui.itemEm + 'px' }}>
                            Todos los ítems · PDF único
                          </div>
                          <div style={{ fontSize: Math.max(10, ui.hint - 1) + 'px', color: t.textMuted, marginTop: '2px' }}>
                            Orden ascendente por código de ítem
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            style={btnCcdToolbar(vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'memoria-sem-todos', 'vista')}
                            onClick={abrirVistaPreviaMemoriaSemanalCompleto}
                            disabled={vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'memoria-sem-todos'}
                            title="Vista previa: todas las memorias en un solo PDF"
                            aria-label="Vista previa todas las memorias semanales"
                          >
                            {vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'memoria-sem-todos'
                              ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                              : <IconoVistaPrevia size={ui.iconSvg} />}
                          </button>
                          <button
                            type="button"
                            style={btnCcdToolbar(concPdfBusy, 'pdf')}
                            onClick={() =>
                              descargarPdfConc(
                                rutaPdfConcConSello(
                                  `/informes/${contratoId}/pdf/cc-sem-002/semana/${encodeURIComponent(semanaConcId)}/completo`
                                ),
                                'CC-SEM-002-todos.pdf'
                              )
                            }
                            disabled={concPdfBusy}
                            title="Descargar PDF con todos los ítems y página de sello (firma del perfil, huella SHA-256)"
                            aria-label="Descargar PDF todas las memorias semanales con sello"
                          >
                            {concPdfBusy
                              ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                              : <IconoPdfSello size={ui.iconSvg} />}
                          </button>
                        </div>
                      </div>

                      {itemsSemanal.map((item) => {
                        const busy =
                          vistaPrevia?.fase === 'cargando' &&
                          vistaPrevia?.tipo === 'memoria-sem' &&
                          vistaPrevia?.itemNumero === item.item_numero
                        return (
                          <div key={item.item_numero} style={{ ...itemRowFmt, padding: '6px 10px' }}>
                            <div style={{ minWidth: 0 }}>
                              <span style={{ fontWeight: '700', color: t.primary, fontSize: ui.itemEm + 'px' }}>
                                {item.item_numero}
                              </span>
                              <span style={{ color: t.text, fontSize: ui.body + 'px', marginLeft: '6px' }}>
                                {item.item_descripcion}
                              </span>
                              <span style={{ color: t.textMuted, fontSize: ui.hint + 'px', marginLeft: '4px' }}>
                                [{item.unidad}]
                              </span>
                            </div>
                            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                              <button
                                type="button"
                                style={btnCcdToolbar(busy, 'vista')}
                                onClick={() => abrirVistaPreviaMemoriaSemanal(item.item_numero)}
                                disabled={busy}
                                title={`Vista previa PDF · ${item.item_numero}`}
                                aria-label={`Vista previa ${item.item_numero}`}
                              >
                                {busy
                                  ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                                  : <IconoVistaPrevia size={ui.iconSvg} />}
                              </button>
                              <button
                                type="button"
                                style={btnCcdToolbar(concPdfBusy, 'pdf')}
                                onClick={() =>
                                  descargarPdfConc(
                                    rutaPdfConcConSello(
                                      `/informes/${contratoId}/pdf/cc-sem-002/semana/${encodeURIComponent(semanaConcId)}?item_numero=${encodeURIComponent(item.item_numero)}`
                                    ),
                                    `CC-SEM-002-${item.item_numero}.pdf`
                                  )
                                }
                                disabled={concPdfBusy}
                                title={`Descargar PDF con página de sello · ${item.item_numero}`}
                                aria-label={`Descargar PDF ${item.item_numero} con sello`}
                              >
                                {concPdfBusy
                                  ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                                  : <IconoPdfSello size={ui.iconSvg} />}
                              </button>
                            </div>
                          </div>
                        )
                      })}
                      </>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
          </InformesZona>
        )}
      </InformesGrupoPanel>

      <InformesGrupoPanel
        sheet={sheetGer}
        grupoMeta={gruposInformes.ger}
        abierto={formatosInformeGerAbierto}
        onToggle={toggleFormatosInformeGer}
        styleVars={cssVarsGer}
      >
        <>
        <InformesZona sheet={sheetGer} titulo="Formatos del grupo">
          <InformesFormatosTable
            sheet={sheetGer}
            formatoActivoCodigo={formatoGer001Abierto ? 'CC-GER-001' : null}
            onAbrir={(cod) => abrirFormatoEnGrupo('ger', cod)}
            formatos={[
              {
                codigo: 'CC-GER-001',
                nombre: 'Informe de gerencia',
                descripcion: 'Matriz SICOE 4 columnas, AIU/IVA y valor total del acta RPO',
                descargas: 'PDF · Excel',
              },
            ]}
          />
        </InformesZona>
        <InformesZona sheet={sheetGer} titulo="Contexto del periodo (matriz SICOE)">
          {gerMatrizCargando && (
            <div
              style={{
                fontSize: ui.hint + 'px',
                color: '#92400e',
                background: '#fef3c7',
                border: '1px solid #fcd34d',
                borderRadius: '8px',
                padding: '10px 12px',
                marginBottom: ui.gap + 'px',
                fontWeight: 600,
              }}
            >
              ⏳ Cargando datos del informe de gerencia…
            </div>
          )}
          {(gerPdfProgreso || (vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'corte-ger')) && (
            <div
              style={{
                fontSize: ui.hint + 'px',
                color: '#1e40af',
                background: '#dbeafe',
                border: '1px solid #93c5fd',
                borderRadius: '8px',
                padding: '10px 12px',
                marginBottom: ui.gap + 'px',
                fontWeight: 600,
              }}
            >
              ⏳ Generando PDF CC-GER-001…{' '}
              {gerPdfProgreso?.seg ?? vistaPrevia?.seg ?? 0}s
              <span style={{ display: 'block', fontWeight: 500, color: '#475569', marginTop: '4px' }}>
                Matriz de costos directos por capítulo. La primera vez puede tardar ~30–60 s; las siguientes suelen ser más rápidas.
              </span>
            </div>
          )}
          {gerAutoActaId && (
            <div style={{ ...infoBoxSub, marginBottom: ui.gap + 'px' }}>
              <span>
                <b>Contexto de firma (acta):</b>{' '}
                <span style={{ color: t.text, fontWeight: 600 }}>{_etiquetaActaCobro(gerAutoActaId, actasConc)}</span>
              </span>
            </div>
          )}
          {gerMatDato && (
            <div
              style={{
                fontSize: ui.hint + 'px',
                color: t.textMuted,
                lineHeight: 1.4,
                marginBottom: ui.gap + 4 + 'px',
                fontWeight: 500,
              }}
            >
              <span style={{ color: t.text }}>Tasas contrato:</span> AIU{' '}
              <strong style={{ color: t.text }}>{_fmtPctAiuIva(gerMatDato.aiu_pactado)}</strong> · IVA{' '}
              <strong style={{ color: t.text }}>{_fmtPctAiuIva(gerMatDato.iva_pactado)}</strong>
              {gerMatDato.verificacion_total && (
                <>
                  {' · '}
                  <span style={{ color: t.text }}>Verificación CD:</span> plataforma{' '}
                  <strong style={{ color: t.text }}>
                    {_fmtCopEs(gerMatDato.verificacion_total.total_reportado_plataforma)}
                  </strong>
                  {' · suma 4 cols '}
                  <strong style={{ color: t.text }}>
                    {_fmtCopEs(gerMatDato.verificacion_total.suma_cuatro_columnas)}
                  </strong>
                  {' · Δ '}
                  <strong
                    style={{
                      color: Math.abs(Number(gerMatDato.verificacion_total.diferencia) || 0) < 0.5
                        ? '#047857'
                        : '#b45309',
                    }}
                  >
                    {_fmtCopEs(gerMatDato.verificacion_total.diferencia)}
                  </strong>
                  {Number(gerMatDato.verificacion_total.registros_no_valorizables) > 0 && (
                    <>
                      {' · no valorizables: '}
                      <strong style={{ color: '#b45309' }}>
                        {gerMatDato.verificacion_total.registros_no_valorizables}
                      </strong>
                    </>
                  )}
                </>
              )}
            </div>
          )}
          {gerAutoActaId && (
            <div style={tarjetaFormato}>
              <button
                type="button"
                style={tarjetaFormatoHead}
                onClick={() => setFormatoGer001Abierto((v) => !v)}
                aria-expanded={formatoGer001Abierto}
              >
                <span style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: '800', color: t.text, fontSize: ui.cardTitle + 'px' }}>CC-GER-001 — PDF y firmas</div>
                  <div style={{ fontSize: ui.hint + 'px', color: t.textMuted, marginTop: '2px', fontWeight: '500' }}>
                    Vista previa, descarga con sello, registro de firma
                  </div>
                </span>
                <span style={{ color: t.textMuted, fontSize: f.section + 1 + 'px', flexShrink: 0 }} aria-hidden>
                  {formatoGer001Abierto ? '▼' : '▶'}
                </span>
              </button>
              {formatoGer001Abierto && (
                <div style={{ padding: `${Math.max(6, ui.pIn - 6)}px ${ui.pIn}px ${ui.pIn}px`, display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '5px 8px',
                      borderRadius: '8px',
                      border: `1px solid ${t.border}`,
                      background: t.bg,
                    }}
                    title="Firmas por acta RPO (mismo acta generador del informe de gerencia v2)"
                  >
                    {firmasCcd['CC-GER-001']?.tabla_disponible === false ? (
                      <span
                        style={{ fontSize: Math.max(10, ui.hint - 1) + 'px', color: '#b45309', fontWeight: '600' }}
                        title="SQL de firmas: backend/sql/ccd_firma_registro_contexto.sql"
                      >
                        ⚠ SQL firmas
                      </span>
                    ) : (
                      <>
                        <span style={chipFirmaEstado(!!firmasCcd['CC-GER-001']?.elaboro)} title="Elaboró">
                          E {firmasCcd['CC-GER-001']?.elaboro ? '✓' : '·'}
                        </span>
                        <span style={chipFirmaEstado(!!firmasCcd['CC-GER-001']?.reviso)} title="Revisó">
                          R {firmasCcd['CC-GER-001']?.reviso ? '✓' : '·'}
                        </span>
                        <span style={chipFirmaEstado(!!firmasCcd['CC-GER-001']?.aprobo)} title="Aprobó">
                          A {firmasCcd['CC-GER-001']?.aprobo ? '✓' : '·'}
                        </span>
                      </>
                    )}
                    <span style={{ flex: 1, minWidth: 4 }} aria-hidden />
                    <button
                      type="button"
                      style={btnCcdToolbar(
                        vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'corte-ger',
                        'vista'
                      )}
                      onClick={abrirVistaPreviaInformeGerencia}
                      disabled={vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'corte-ger'}
                      title="Vista previa PDF (horizontal, 4 columnas)"
                      aria-label="Vista previa CC-GER-001"
                    >
                      {vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'corte-ger'
                        ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                        : <IconoVistaPrevia size={ui.iconSvg} />}
                    </button>
                    <button
                      type="button"
                      style={btnCcdToolbar(concPdfBusy, 'pdf')}
                      onClick={() => descargarPdfGerencia(true)}
                      disabled={concPdfBusy}
                      title="Descargar con página de sello (huella, fecha)"
                      aria-label="Descargar CC-GER-001 con sello"
                    >
                      {concPdfBusy
                        ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                        : <IconoPdfSello size={ui.iconSvg} />}
                    </button>
                    {puedeExportarCcd && (
                    <button
                      type="button"
                      style={btnCcdToolbar(!!excelBusy, 'excel')}
                      onClick={descargarExcelGerencia}
                      disabled={!!excelBusy}
                      title="Descargar Excel (4 columnas + verificación con fórmulas)"
                      aria-label="Descargar Excel CC-GER-001"
                    >
                      {excelBusy === 'gerencia'
                        ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                        : <IconoDescargaExcel size={ui.iconSvg} />}
                    </button>
                    )}
                    {botonRegistrarFirma('CC-GER-001', {
                      busy: firmaRegistroBusy === 'CC-GER-001',
                      onClick: () => registrarFirmaConc('CC-GER-001', 'acta_rpo', gerAutoActaId),
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </InformesZona>
        </>
      </InformesGrupoPanel>

      <InformesGrupoPanel
        sheet={sheetMes}
        grupoMeta={gruposInformes.mes}
        abierto={formatosMesAbierto}
        onToggle={toggleFormatosMes}
        styleVars={cssVarsMes}
      >
        <InformesZona sheet={sheetMes} titulo="Parámetros de generación">
          <InformesParamTable
            sheet={sheetMes}
            rows={[
              {
                key: 'acta',
                label: 'Acta RPO',
                control: (
                  <select
                    style={sheetMes.cellSelect}
                    value={actaConcId}
                    onChange={(e) => {
                      const id = e.target.value
                      setActaConcId(id)
                      setActaMesConcEnviado(false)
                      setActaMesConcPopupOpen(false)
                      if (!id || contratoId == null) return
                      const authToken = getAuthToken()
                      if (!authToken) return
                      const pathConc = withQsNivelAprobacionMes(
                        `/informes/${encodeURIComponent(contratoId)}/acta-mes/${encodeURIComponent(id)}/conciliacion`
                      )
                      fetchConFallback(pathConc, { headers: { Authorization: `Bearer ${authToken}` } })
                        .then(async (r) => {
                          if (!r?.ok) return
                          const j = await r.json()
                          setActaMesConcEnviado(!!j.enviado)
                        })
                        .catch(() => {})
                    }}
                  >
                    <option value="">
                      {actasConc.length === 0 ? 'Sin actas RPO en este contrato' : '— Selecciona el acta —'}
                    </option>
                    {actasConc.map((a) => (
                      <option key={a.id} value={a.id}>
                        RPO {a.numero_rpo ?? '—'} · cons. {a.consecutivo ?? '—'}
                      </option>
                    ))}
                  </select>
                ),
              },
              ...(actaSel ? [{
                key: 'acta-meta',
                label: 'Datos acta',
                control: (
                  <span style={{ fontSize: 'var(--cc-sm)', color: sheetMes.textMuted }}>
                    RPO {actaSel.numero_rpo ?? '—'} · Cons. {actaSel.consecutivo ?? '—'}
                  </span>
                ),
              }] : []),
              {
                key: 'nivel',
                label: 'Nivel aprobación',
                control: (
                  <select
                    style={sheetMes.cellSelect}
                    value={nivelAprobacionMes ?? ''}
                    onChange={(e) => {
                      const v = parseInt(e.target.value, 10)
                      setNivelAprobacionMes(Number.isFinite(v) ? v : null)
                    }}
                    disabled={cargandoNivelesMes || nivelesValidacionMes.length === 0}
                    title="Filtra registros Aprobados en cascada hasta el nivel elegido. Por defecto: último nivel activo del contrato."
                  >
                    {cargandoNivelesMes && <option value="">Cargando niveles…</option>}
                    {!cargandoNivelesMes && nivelesValidacionMes.length === 0 && (
                      <option value="">Sin niveles configurados</option>
                    )}
                    {nivelesValidacionMes.map((n) => (
                      <option key={n.nivel} value={n.nivel}>
                        {n.encabezado || `Nivel ${n.nivel}`}
                      </option>
                    ))}
                  </select>
                ),
              },
            ]}
          />
        </InformesZona>
        <InformesZona sheet={sheetMes} titulo="Formatos del grupo">
          <InformesFormatosTable
            sheet={sheetMes}
            formatoActivoCodigo={formatoMes001Abierto ? 'CC-MES-001' : formatoMes002Abierto ? 'CC-MES-002' : null}
            onAbrir={(cod) => abrirFormatoEnGrupo('mes', cod)}
            formatos={[
              {
                codigo: 'CC-MES-001',
                nombre: 'Informe ejecución mensual',
                descripcion: 'Resumen por ítem y total — conciliación por acta RPO',
                descargas: 'PDF',
              },
              {
                codigo: 'CC-MES-002',
                nombre: 'Memorias mensuales',
                descripcion: 'Detalle y anexo fotográfico por ítem del acta',
                descargas: 'PDF',
              },
            ]}
          />
        </InformesZona>

        {actaConcId && puedeExportarCcd && (
          <InformesZona sheet={sheetMes} titulo="Excel integral">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
              <button
                type="button"
                style={btnCcdToolbar(!!excelBusy, 'excel')}
                onClick={descargarExcelIntegralMes}
                disabled={!!excelBusy}
                title="Un solo Excel: informe de ejecución + una pestaña de memoria por capítulo e ítem, con fórmulas"
                aria-label="Descargar Excel integral mensual"
              >
                {excelBusy === 'mes-integral'
                  ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                  : <IconoDescargaExcel size={ui.iconSvg} />}
              </button>
              <span style={{ fontSize: 'var(--cc-sm)', color: sheetMes.textMuted, lineHeight: 1.45 }}>
                Informe de ejecución + memorias en un libro formulado. Las descargas parciales quedan solo en PDF.
              </span>
            </div>
          </InformesZona>
        )}

{actaConcId && (
          <InformesZona
            sheet={sheetMes}
            titulo={formatoMes001Abierto || formatoMes002Abierto
              ? `Generación · ${formatoMes001Abierto ? 'CC-MES-001' : 'CC-MES-002'}`
              : 'Generación (seleccione un formato en la tabla)'}
          >
            <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: ui.gap + 'px',
            }}
          >
            <div style={tarjetaFormato}>
              <button
                type="button"
                style={tarjetaFormatoHead}
                onClick={() => {
                  if (formatoMes001Abierto) setFormatoMes001Abierto(false)
                  else { setFormatoMes001Abierto(true); setFormatoMes002Abierto(false) }
                }}
                aria-expanded={formatoMes001Abierto}
              >
                <span style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: '800', color: t.text, fontSize: ui.cardTitle + 'px' }}>
                    Informe ejecución mensual (CC-MES-001)
                  </div>
                  <div style={{ fontSize: ui.hint + 'px', color: t.textMuted, marginTop: '2px', fontWeight: '500' }}>
                    Resumen por ítem y total — conciliación interventoría–contratista por acta RPO
                  </div>
                </span>
                <span style={{ color: t.textMuted, fontSize: f.section + 1 + 'px', flexShrink: 0 }} aria-hidden>
                  {formatoMes001Abierto ? '▼' : '▶'}
                </span>
              </button>
              {formatoMes001Abierto && (
                <div style={{ padding: `${Math.max(6, ui.pIn - 6)}px ${ui.pIn}px ${ui.pIn}px`, display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '5px 8px',
                      borderRadius: '8px',
                      border: `1px solid ${t.border}`,
                      background: t.bgCard,
                    }}
                    title="CC-MES-001: firmas por acta RPO (contexto acta en biblioteca CCD)."
                  >
                    {firmasCcd['CC-MES-001']?.tabla_disponible === false ? (
                      <span
                        style={{ fontSize: Math.max(10, ui.hint - 1) + 'px', color: '#b45309', fontWeight: '600' }}
                        title="Ejecuta en Supabase backend/sql/ccd_firma_registro_contexto.sql (tabla ccd_firma_registro)."
                      >
                        ⚠ SQL firmas
                      </span>
                    ) : (
                      <>
                        <span
                          style={chipFirmaEstado(!!firmasCcd['CC-MES-001']?.elaboro)}
                          title={firmasCcd['CC-MES-001']?.elaboro ? 'Elaboró: firma registrada para este acta' : 'Elaboró: pendiente'}
                        >
                          E {firmasCcd['CC-MES-001']?.elaboro ? '✓' : '·'}
                        </span>
                        <span
                          style={chipFirmaEstado(!!firmasCcd['CC-MES-001']?.reviso)}
                          title={firmasCcd['CC-MES-001']?.reviso ? 'Revisó: firma registrada para este acta' : 'Revisó: pendiente'}
                        >
                          R {firmasCcd['CC-MES-001']?.reviso ? '✓' : '·'}
                        </span>
                        <span
                          style={chipFirmaEstado(!!firmasCcd['CC-MES-001']?.aprobo)}
                          title={firmasCcd['CC-MES-001']?.aprobo ? 'Aprobó: firma registrada' : 'Aprobó: pendiente'}
                        >
                          A {firmasCcd['CC-MES-001']?.aprobo ? '✓' : '·'}
                        </span>
                      </>
                    )}
                    <span style={{ flex: 1, minWidth: 4 }} aria-hidden />
                    <button
                      type="button"
                      style={btnCcdToolbar(false, 'vista')}
                      onClick={abrirConciliacionActaMes}
                      title="Conciliar"
                      aria-label="Conciliar informe mensual"
                    >
                      <IconoConciliar size={ui.iconSvg} />
                    </button>
                    <button
                      type="button"
                      style={btnCcdToolbar(vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'corte-mes', 'vista')}
                      onClick={() => {
                        if (!actaMesConcEnviado && !puedeVistaPreviaCorteSinConciliar) {
                          abrirConciliacionActaMes()
                          return
                        }
                        abrirVistaPreviaCorteMensual()
                      }}
                      disabled={vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'corte-mes'}
                      title={actaMesConcEnviado
                        ? 'Vista previa PDF'
                        : puedeVistaPreviaCorteSinConciliar
                          ? 'Vista previa sin conciliar (solo Desarrollador)'
                          : 'Primero concilie y envíe el acta'}
                      aria-label="Vista previa PDF CC-MES-001"
                    >
                      {vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'corte-mes'
                        ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                        : <IconoVistaPrevia size={ui.iconSvg} />}
                    </button>
                    <button
                      type="button"
                      style={btnCcdToolbar(concPdfBusy, 'pdf')}
                      onClick={() => { void descargarPdfInformeMes() }}
                      disabled={concPdfBusy}
                      title="Descargar PDF con página de sello (firma del perfil, fecha, huella SHA-256)"
                      aria-label="Descargar PDF CC-MES-001 con sello"
                    >
                      {concPdfBusy
                        ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                        : <IconoPdfSello size={ui.iconSvg} />}
                    </button>
                    {botonRegistrarFirma('CC-MES-001', {
                      busy: firmaRegistroBusy === 'CC-MES-001',
                      onClick: () => registrarFirmaConc('CC-MES-001', 'acta_rpo', actaConcId),
                    })}
                  </div>
                </div>
              )}
            </div>

            <div style={tarjetaFormato}>
              <button
                type="button"
                style={tarjetaFormatoHead}
                onClick={() => {
                  if (formatoMes002Abierto) setFormatoMes002Abierto(false)
                  else { setFormatoMes002Abierto(true); setFormatoMes001Abierto(false) }
                }}
                aria-expanded={formatoMes002Abierto}
              >
                <span style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: '800', color: t.text, fontSize: ui.cardTitle + 'px' }}>
                    Memorias mensuales (CC-MES-002)
                  </div>
                  <div style={{ fontSize: ui.hint + 'px', color: t.textMuted, marginTop: '2px', fontWeight: '500' }}>
                    Detalle por ítem y anexo fotográfico — una memoria por fila
                  </div>
                </span>
                <span style={{ color: t.textMuted, fontSize: f.section + 1 + 'px', flexShrink: 0 }} aria-hidden>
                  {formatoMes002Abierto ? '▼' : '▶'}
                </span>
              </button>
              {formatoMes002Abierto && (
                <div style={{ padding: `${Math.max(6, ui.pIn - 6)}px ${ui.pIn}px ${ui.pIn}px` }}>
                  {cargandoItemsMensual ? (
                    <div style={{ color: t.textMuted, fontSize: ui.body + 'px' }}>Cargando ítems…</div>
                  ) : itemsMensual.length === 0 ? (
                    <div style={{ color: t.textMuted, fontSize: ui.body + 'px' }}>
                      No hay registros de conciliación para este acta.
                    </div>
                  ) : (
                    <>
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '5px 8px',
                          marginBottom: '8px',
                          borderRadius: '8px',
                          border: `1px solid ${t.border}`,
                          background: t.bgCard,
                        }}
                        title="CC-MES-002: firmas aplicadas al PDF de memorias de este acta."
                      >
                        {firmasCcd['CC-MES-002']?.tabla_disponible === false ? (
                          <span
                            style={{ fontSize: Math.max(10, ui.hint - 1) + 'px', color: '#b45309', fontWeight: '600' }}
                            title="Ejecuta en Supabase backend/sql/ccd_firma_registro_contexto.sql (tabla ccd_firma_registro)."
                          >
                            ⚠ SQL firmas
                          </span>
                        ) : (
                          <>
                            <span
                              style={chipFirmaEstado(!!firmasCcd['CC-MES-002']?.elaboro)}
                              title={firmasCcd['CC-MES-002']?.elaboro ? 'Elaboró: firma registrada' : 'Elaboró: pendiente'}
                            >
                              E {firmasCcd['CC-MES-002']?.elaboro ? '✓' : '·'}
                            </span>
                            <span
                              style={chipFirmaEstado(!!firmasCcd['CC-MES-002']?.reviso)}
                              title={firmasCcd['CC-MES-002']?.reviso ? 'Revisó: firma registrada' : 'Revisó: pendiente'}
                            >
                              R {firmasCcd['CC-MES-002']?.reviso ? '✓' : '·'}
                            </span>
                            <span
                              style={chipFirmaEstado(!!firmasCcd['CC-MES-002']?.aprobo)}
                              title={firmasCcd['CC-MES-002']?.aprobo ? 'Aprobó: firma registrada' : 'Aprobó: pendiente'}
                            >
                              A {firmasCcd['CC-MES-002']?.aprobo ? '✓' : '·'}
                            </span>
                          </>
                        )}
                        <span style={{ flex: 1, minWidth: 4 }} aria-hidden />
                        {botonRegistrarFirma('CC-MES-002', {
                          busy: firmaRegistroBusy === 'CC-MES-002',
                          onClick: () => registrarFirmaConc('CC-MES-002', 'acta_rpo', actaConcId),
                        })}
                      </div>

                      <div style={{ marginBottom: '8px' }}>
                        <button
                          type="button"
                          onClick={() => setCcMes002ListadoItemsAbierto((v) => !v)}
                          aria-expanded={ccMes002ListadoItemsAbierto}
                          style={{
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '10px',
                            padding: '8px 10px',
                            borderRadius: '8px',
                            border: `1px solid ${t.border}`,
                            background: t.bgCard,
                            color: t.text,
                            cursor: 'pointer',
                            textAlign: 'left',
                            font: 'inherit',
                            outline: 'none',
                            boxSizing: 'border-box',
                          }}
                        >
                          <span style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: '800', color: t.text, fontSize: ui.itemEm + 'px' }}>
                              Listado por ítem
                            </div>
                            <div style={{ fontSize: Math.max(10, ui.hint - 1) + 'px', color: t.textMuted, marginTop: '2px', fontWeight: '500' }}>
                              {itemsMensual.length} ítem{itemsMensual.length !== 1 ? 's' : ''} — expandir para vista previa y PDF por código
                            </div>
                          </span>
                          <span style={{ color: t.textMuted, fontSize: f.section + 1 + 'px', flexShrink: 0 }} aria-hidden>
                            {ccMes002ListadoItemsAbierto ? '▼' : '▶'}
                          </span>
                        </button>
                      </div>

                      {ccMes002ListadoItemsAbierto && (
                      <>
                      <div
                        style={{
                          ...itemRowFmt,
                          marginBottom: '6px',
                          padding: '6px 10px',
                          background: t.primary + '0d',
                          border: `1px solid ${t.primary}35`,
                        }}
                      >
                        <div style={{ minWidth: 0 }} title="Un PDF con todos los ítems del acta en orden de código.">
                          <div style={{ fontWeight: '800', color: t.text, fontSize: ui.itemEm + 'px' }}>
                            Todos los ítems · PDF único
                          </div>
                          <div style={{ fontSize: Math.max(10, ui.hint - 1) + 'px', color: t.textMuted, marginTop: '2px' }}>
                            Orden ascendente por código de ítem
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            style={btnCcdToolbar(vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'memoria-mes-todos', 'vista')}
                            onClick={() => abrirVistaPreviaMemoriaMensualCompleto()}
                            disabled={vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'memoria-mes-todos'}
                            title="Vista previa: todas las memorias en un solo PDF (datos vigentes; regenera si hubo cambios)"
                            aria-label="Vista previa todas las memorias mensuales"
                          >
                            {vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'memoria-mes-todos'
                              ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                              : <IconoVistaPrevia size={ui.iconSvg} />}
                          </button>
                          <button
                            type="button"
                            style={btnCcdToolbar(vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'memoria-mes-todos', 'vista')}
                            onClick={() => abrirVistaPreviaMemoriaMensualCompleto({ refresh: true })}
                            disabled={vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'memoria-mes-todos'}
                            title="Forzar regeneración del PDF consolidado con datos vigentes (ignora caché)"
                            aria-label="Regenerar PDF todas las memorias mensuales"
                          >
                            {vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'memoria-mes-todos'
                              ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                              : <span style={{ fontSize: Math.max(11, ui.body) + 'px', fontWeight: 800 }} aria-hidden>↻</span>}
                          </button>
                          <button
                            type="button"
                            style={btnCcdToolbar(concPdfBusy, 'pdf')}
                            onClick={() =>
                              descargarPdfConc(
                                rutaPdfConcConSello(
                                  withQsNivelAprobacionMes(
                                    `/informes/${contratoId}/pdf/cc-mes-002/acta/${encodeURIComponent(actaConcId)}/completo`
                                  )
                                ),
                                'CC-MES-002-todos.pdf'
                              )
                            }
                            disabled={concPdfBusy}
                            title="Descargar PDF con sello SHA. Reutiliza la vista previa solo si los datos no cambiaron; si no, regenera (puede tardar varios minutos)."
                            aria-label="Descargar PDF todas las memorias mensuales con sello"
                          >
                            {concPdfBusy
                              ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                              : <IconoPdfSello size={ui.iconSvg} />}
                          </button>
                        </div>
                      </div>

                      {itemsMensual.map((item) => {
                        const busy =
                          vistaPrevia?.fase === 'cargando' &&
                          vistaPrevia?.tipo === 'memoria-mes' &&
                          vistaPrevia?.itemNumero === item.item_numero
                        const busyX = excelBusy === `m2:${item.item_numero}`
                        return (
                          <div key={item.item_numero} style={{ ...itemRowFmt, padding: '6px 10px' }}>
                            <div style={{ minWidth: 0 }}>
                              <span style={{ fontWeight: '700', color: t.primary, fontSize: ui.itemEm + 'px' }}>
                                {item.item_numero}
                              </span>
                              <span style={{ color: t.text, fontSize: ui.body + 'px', marginLeft: '6px' }}>
                                {item.item_descripcion}
                              </span>
                              <span style={{ color: t.textMuted, fontSize: ui.hint + 'px', marginLeft: '4px' }}>
                                [{item.unidad}]
                              </span>
                            </div>
                            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                              <button
                                type="button"
                                style={btnCcdToolbar(busy, 'vista')}
                                onClick={() => abrirVistaPreviaMemoriaMensual(item.item_numero)}
                                disabled={busy}
                                title={`Vista previa PDF · ${item.item_numero}`}
                                aria-label={`Vista previa ${item.item_numero}`}
                              >
                                {busy
                                  ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                                  : <IconoVistaPrevia size={ui.iconSvg} />}
                              </button>
                              <button
                                type="button"
                                style={btnCcdToolbar(concPdfBusy, 'pdf')}
                                onClick={() =>
                                  descargarPdfConc(
                                    rutaPdfConcConSello(
                                      withQsNivelAprobacionMes(
                                        `/informes/${contratoId}/pdf/cc-mes-002/acta/${encodeURIComponent(actaConcId)}`,
                                        { item_numero: item.item_numero }
                                      )
                                    ),
                                    `CC-MES-002-${item.item_numero}.pdf`
                                  )
                                }
                                disabled={concPdfBusy}
                                title={`Descargar PDF con página de sello · ${item.item_numero}`}
                                aria-label={`Descargar PDF ${item.item_numero} con sello`}
                              >
                                {concPdfBusy
                                  ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                                  : <IconoPdfSello size={ui.iconSvg} />}
                              </button>
                            </div>
                          </div>
                        )
                      })}
                      </>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
          </InformesZona>
        )}
      </InformesGrupoPanel>

      <InformesGrupoPanel
        sheet={sheetEnt}
        grupoMeta={gruposInformes.ent}
        abierto={formatosEntExtAbierto}
        onToggle={() => { if (formatosEntExtAbierto) irARaizInformes(); else irAGrupoInformes('ent') }}
        styleVars={cssVarsEnt}
      >
<>
        <InformesZona sheet={sheetEnt} titulo="Formatos del grupo">
          <InformesFormatosTable
            sheet={sheetEnt}
            formatoActivoCodigo="FO-IDU-EO-04-V2"
            onAbrir={(cod) => abrirFormatoEnGrupo('ent', cod)}
            formatos={[
              {
                codigo: 'FO-IDU-EO-04-V2',
                nombre: 'FO-IDU-EO-04-V2',
                descripcion: 'Formato entidad IDU — supervisor, subsistema, acta RPO y PDF con sello',
                descargas: 'PDF',
              },
            ]}
          />
        </InformesZona>
        <InformesZona sheet={sheetEnt} titulo="Generación · FO-IDU-EO-04-V2">
            <div style={tarjetaFormato}>
              <div
                style={{
                  padding: `${Math.max(6, ui.pIn - 6)}px ${ui.pIn}px ${ui.pIn}px`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: '800', color: t.text, fontSize: ui.cardTitle + 'px' }}>
                    Memorias IDU FO-EO-04 V2.0
                  </div>
                  <div style={{ fontSize: ui.hint + 'px', color: t.textMuted, marginTop: '4px', fontWeight: '500', lineHeight: 1.45 }}>
                    Código <span style={{ color: t.primary, fontWeight: '800' }}>FO-IDU-EO-04-V2</span> · Memoria de cálculo de cantidades de obra (Instituto de Desarrollo Urbano).
                  </div>
                </div>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'flex-start',
                    gap: '10px',
                    padding: '10px',
                    borderRadius: '8px',
                    border: `1px solid ${t.border}`,
                    background: t.bgCard,
                  }}
                >
                  {/* Columna izquierda: Supervisor + Subdirección */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: '1 1 200px', minWidth: '170px' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <label style={{ fontSize: (ui.hint - 1) + 'px', color: t.textMuted, fontWeight: '600' }}>
                        Supervisor(a) <span style={{ color: '#ef4444' }}>*</span>
                      </label>
                      <input
                        type="text"
                        value={supervisorFoEo04}
                        onChange={e => {
                          setSupervisorFoEo04(e.target.value)
                          localStorage.setItem(`supervisor_fo_eo_04_${contratoId}`, e.target.value)
                        }}
                        placeholder="Nombre del supervisor(a) delegado(a)"
                        style={{
                          fontSize: ui.hint + 'px',
                          padding: '4px 8px',
                          borderRadius: '6px',
                          border: `1px solid ${supervisorFoEo04.trim() ? t.border : '#ef4444'}`,
                          background: t.bgCard,
                          color: t.text,
                          outline: 'none',
                        }}
                      />
                      {!supervisorFoEo04.trim() && (
                        <span style={{ fontSize: (ui.hint - 1) + 'px', color: '#ef4444' }}>
                          Requerido para generar el formato
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <label style={{ fontSize: (ui.hint - 1) + 'px', color: t.textMuted, fontWeight: '600' }}>
                        Subdirección Técnica
                      </label>
                      <select
                        value={subsistemaFoEo04}
                        onChange={e => setSubsistemaFoEo04(e.target.value)}
                        style={{ fontSize: ui.hint + 'px', padding: '4px 8px', borderRadius: '6px', border: `1px solid ${t.border}`, background: t.bgCard, color: t.text, cursor: 'pointer' }}
                      >
                        <option value="vial">De Ejecución del Subsistema Vial</option>
                        <option value="transporte">De Ejecución del Subsistema de Transporte</option>
                      </select>
                    </div>
                  </div>
                  {/* Separador */}
                  <span style={{ flex: '1 1 8px' }} aria-hidden />

                  {/* Columna derecha: Acta + badges + botones */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', alignItems: 'flex-end' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', width: '100%' }}>
                      <label style={{ fontSize: (ui.hint - 1) + 'px', color: t.textMuted, fontWeight: '600' }}>
                        Acta / Recibo Parcial
                      </label>
                      <select
                        value={actaIdFoEo04}
                        onChange={e => setActaIdFoEo04(e.target.value)}
                        disabled={cargandoSub && actasConc.length === 0}
                        style={{ fontSize: ui.hint + 'px', padding: '4px 8px', borderRadius: '6px', border: `1px solid ${t.border}`, background: t.bgCard, color: t.text, cursor: 'pointer' }}
                      >
                        <option value="">
                          {cargandoSub && actasConc.length === 0
                            ? 'Cargando actas RPO…'
                            : actasConc.length === 0
                              ? 'Sin actas RPO en este contrato'
                              : '— Selecciona acta —'}
                        </option>
                        {actasConc.map(a => (
                          <option key={a.id} value={String(a.id)}>
                            Acta RPO {a.numero_rpo ?? a.consecutivo}
                            {a.fecha_inicio ? ` (${a.fecha_inicio.slice(0, 10)})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    {actaIdFoEo04 ? (
                      <div style={{ width: '100%', maxWidth: '520px', marginTop: '4px' }}>
                        <button
                          type="button"
                          disabled={fotosActaFoEo04Cargando || imagenesUnicasFoEo04.length === 0}
                          onClick={() => {
                            setFoEo04OrientarIdx(0)
                            setFoEo04OrientarModal(true)
                          }}
                          style={{
                            fontSize: ui.hint + 'px',
                            fontWeight: '700',
                            color: t.primary,
                            background: t.bgCard,
                            border: `1px solid ${t.border}`,
                            borderRadius: '8px',
                            cursor: fotosActaFoEo04Cargando || imagenesUnicasFoEo04.length === 0 ? 'not-allowed' : 'pointer',
                            padding: '8px 14px',
                            opacity: fotosActaFoEo04Cargando || imagenesUnicasFoEo04.length === 0 ? 0.55 : 1,
                          }}
                          title={
                            imagenesUnicasFoEo04.length === 0
                              ? 'Este acta no tiene fotos ni gráficos'
                              : 'Abrir visor para girar imágenes antes del PDF'
                          }
                        >
                          {fotosActaFoEo04Cargando
                            ? 'Cargando imágenes…'
                            : `🖼 Orientar fotos y gráficos (${imagenesUnicasFoEo04.length})`}
                        </button>
                      </div>
                    ) : null}
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', justifyContent: 'flex-end' }}>
                  {actaIdFoEo04 && (() => {
                    const raw = firmasCcd['FO-IDU-EO-04-V2']
                    const fs =
                      raw && typeof raw === 'object'
                        ? raw
                        : { elaboro: null, elaboro2: null, reviso: null, reviso2: null }
                    const badges = [
                      { key: 'elaboro',  label: 'E1', titulo: 'Elaboró 1' },
                      { key: 'elaboro2', label: 'ER2', titulo: 'Elaboró 2' },
                      { key: 'reviso',   label: 'R1', titulo: 'Revisó 1'  },
                      { key: 'reviso2',  label: 'R2', titulo: 'Revisó 2'  },
                    ]
                    return (
                      <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                        {badges.map(({ key, label, titulo }) => (
                          <span
                            key={key}
                            style={chipFirmaEstado(!!fs[key])}
                            title={
                              fs[key]
                                ? `${titulo}: firma registrada`
                                : fs.tabla_disponible === false
                                  ? `${titulo}: sin datos de firma (revisa SQL en servidor)`
                                  : `${titulo}: pendiente`
                            }
                          >
                            {label} {fs[key] ? '✓' : '·'}
                          </span>
                        ))}
                      </div>
                    )
                  })()}
                  {/* Vista previa HTML instantánea (renderiza en el navegador, sin xhtml2pdf) */}
                  <button
                    type="button"
                    style={btnCcdToolbar(
                      vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'idu-html',
                      'vista'
                    )}
                    onClick={() => abrirSeleccionFoEo04('preview')}
                    disabled={
                      !supervisorFoEo04.trim() ||
                      !actaIdFoEo04 ||
                      (cargandoSub && actasConc.length === 0) ||
                      (vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'idu-html')
                    }
                    title={
                      !supervisorFoEo04.trim()
                        ? 'Ingrese el nombre del supervisor(a) para continuar'
                        : !actaIdFoEo04
                          ? 'Seleccione un acta RPO'
                          : 'Elegir ítems y ver la vista previa de esas memorias'
                    }
                    aria-label="Vista previa FO-IDU-EO-04-V2"
                  >
                    {vistaPrevia?.fase === 'cargando' && vistaPrevia?.tipo === 'idu-html' ? (
                      <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                    ) : (
                      <IconoVistaPrevia size={ui.iconSvg} />
                    )}
                  </button>
                  {/* Botón: generar (si hace falta) y descargar PDF firmado con sello SHA */}
                  {(() => {
                    const generandoPdf =
                      vistaPrevia?.fase === 'progreso' && vistaPrevia?.tipo === 'idu-plantilla-vacia'
                    const ocupado = concPdfBusy || generandoPdf
                    return (
                  <button
                    type="button"
                    style={btnCcdToolbar(ocupado, 'pdf')}
                    onClick={() => abrirSeleccionFoEo04('pdf')}
                    disabled={!supervisorFoEo04.trim() || !actaIdFoEo04 || ocupado}
                    title={
                      !supervisorFoEo04.trim()
                        ? 'Ingrese el nombre del supervisor(a) para continuar'
                        : !actaIdFoEo04
                          ? 'Seleccione un acta RPO'
                          : 'Elegir ítems y descargar el PDF firmado con sello SHA'
                    }
                    aria-label="Descargar PDF FO-IDU-EO-04-V2 con sello"
                  >
                    {ocupado
                      ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                      : <IconoPdfSello size={ui.iconSvg} />}
                  </button>
                    )
                  })()}
                  {/* Botón: registrar firma */}
                  {puedeValidarCcd && (
                    <button
                      type="button"
                      style={btnCcdToolbar(firmaRegistroBusy === 'FO-IDU-EO-04-V2', 'firma')}
                      onClick={registrarFirmaFoEo04}
                      disabled={!actaIdFoEo04 || firmaRegistroBusy === 'FO-IDU-EO-04-V2'}
                      title={!actaIdFoEo04 ? 'Selecciona un acta para registrar tu firma' : 'Registrar tu firma del perfil (Elaboró o Revisó según Biblioteca CCD)'}
                      aria-label="Registrar mi firma FO-IDU-EO-04-V2"
                    >
                      {firmaRegistroBusy === 'FO-IDU-EO-04-V2'
                        ? <span style={{ fontSize: ui.body + 'px' }} aria-hidden>⏳</span>
                        : <IconoFirmaRegistrar size={ui.iconSvg} />}
                    </button>
                  )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
        </InformesZona>
        </>
      </InformesGrupoPanel>

      <FoEo04SeleccionModal
        abierta={foEo04SelAbierta}
        t={t}
        filas={foEo04SelFilas}
        cargando={foEo04SelCargando}
        error={foEo04SelError}
        seleccion={foEo04SelSet}
        onToggle={toggleFilaFoEo04}
        onToggleTodas={toggleTodasFoEo04}
        onCerrar={() => setFoEo04SelAbierta(false)}
        onContinuar={continuarSeleccionFoEo04}
      />

      {/* Modal orientar fotos FO-EO-04 (visor grande + carrete, antes del PDF) */}
      {foEo04OrientarModal && actaIdFoEo04 && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Orientar fotos y gráficos del acta"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 99998,
            background: 'rgba(15, 23, 42, 0.78)',
            backdropFilter: 'blur(2px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '8px',
            boxSizing: 'border-box',
          }}
          onClick={() => setFoEo04OrientarModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: 'min(100%, 1400px)',
              height: 'min(98vh, 1800px)',
              maxHeight: '98vh',
              display: 'flex',
              flexDirection: 'column',
              backgroundColor: '#ffffff',
              color: '#0f172a',
              borderRadius: '14px',
              border: '1px solid #e2e8f0',
              boxShadow: '0 25px 50px -12px rgba(0,0,0,0.35)',
              overflow: 'hidden',
            }}
          >
            <CcModalBrandHeader theme={t} />
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                gap: '12px',
                padding: '14px 18px',
                borderBottom: '1px solid #e2e8f0',
                flexShrink: 0,
              }}
            >
              <div>
                <div style={{ fontSize: f.title - 2 + 'px', fontWeight: '800' }}>Orientar fotos y gráficos</div>
                <div style={{ fontSize: f.sub + 'px', color: '#64748b', marginTop: '4px', lineHeight: 1.4 }}>
                  Fotos de ítems con validación de interventoría (sellado en el nivel máximo del contrato), los mismos que van al PDF. Gire y luego use la lupa.
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFoEo04OrientarModal(false)}
                style={{
                  padding: '10px 16px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  background: '#f8fafc',
                  fontWeight: '700',
                  cursor: 'pointer',
                }}
              >
                Cerrar
              </button>
            </div>
            {imagenFoEo04Activa ? (
              <>
                <div
                  style={{
                    flex: 1,
                    minHeight: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '16px 24px',
                    background: '#f1f5f9',
                    position: 'relative',
                  }}
                >
                  <button
                    type="button"
                    disabled={foEo04OrientarIdx <= 0}
                    onClick={() => setFoEo04OrientarIdx((i) => Math.max(0, i - 1))}
                    aria-label="Imagen anterior"
                    style={{
                      position: 'absolute',
                      left: '12px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      width: '40px',
                      height: '40px',
                      borderRadius: '50%',
                      border: '1px solid #cbd5e1',
                      background: '#fff',
                      cursor: foEo04OrientarIdx <= 0 ? 'not-allowed' : 'pointer',
                      opacity: foEo04OrientarIdx <= 0 ? 0.4 : 1,
                      fontSize: '18px',
                    }}
                  >
                    ‹
                  </button>
                  <img
                    key={`${imagenFoEo04Activa.tipo}-${imagenFoEo04Activa.numero}-${imagenFoEo04Activa.url}`}
                    src={imagenFoEo04Activa.url}
                    alt=""
                    style={{
                      maxWidth: '100%',
                      maxHeight: '100%',
                      objectFit: 'contain',
                      boxShadow: '0 4px 24px rgba(0,0,0,0.12)',
                    }}
                  />
                  <button
                    type="button"
                    disabled={foEo04OrientarIdx >= imagenesUnicasFoEo04.length - 1}
                    onClick={() =>
                      setFoEo04OrientarIdx((i) => Math.min(imagenesUnicasFoEo04.length - 1, i + 1))
                    }
                    aria-label="Imagen siguiente"
                    style={{
                      position: 'absolute',
                      right: '12px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      width: '40px',
                      height: '40px',
                      borderRadius: '50%',
                      border: '1px solid #cbd5e1',
                      background: '#fff',
                      cursor:
                        foEo04OrientarIdx >= imagenesUnicasFoEo04.length - 1 ? 'not-allowed' : 'pointer',
                      opacity: foEo04OrientarIdx >= imagenesUnicasFoEo04.length - 1 ? 0.4 : 1,
                      fontSize: '18px',
                    }}
                  >
                    ›
                  </button>
                </div>
                <div
                  style={{
                    flexShrink: 0,
                    padding: '12px 18px 16px',
                    borderTop: '1px solid #e2e8f0',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                    <span style={{ fontSize: f.sub + 'px', fontWeight: '700', color: '#0f172a' }}>
                      {imagenFoEo04Activa.etiqueta || (imagenFoEo04Activa.tipo === 'grafico'
                        ? `Gráfico #${imagenFoEo04Activa.numero}`
                        : `Foto #${imagenFoEo04Activa.numero}`)}
                      {' · '}
                      {foEo04OrientarIdx + 1} / {imagenesUnicasFoEo04.length}
                    </span>
                    <button
                      type="button"
                      disabled={rotandoImagenFoEo04 === `${imagenFoEo04Activa.tipo}-${imagenFoEo04Activa.numero}`}
                      onClick={() => rotarImagenFoEo04(imagenFoEo04Activa.numero, imagenFoEo04Activa.tipo)}
                      style={{
                        padding: '10px 20px',
                        borderRadius: '8px',
                        border: 'none',
                        background: 'linear-gradient(90deg,#4f46e5,#6366f1)',
                        color: '#fff',
                        fontWeight: '800',
                        fontSize: f.sub + 'px',
                        cursor: 'pointer',
                        opacity:
                          rotandoImagenFoEo04 === `${imagenFoEo04Activa.tipo}-${imagenFoEo04Activa.numero}`
                            ? 0.65
                            : 1,
                      }}
                    >
                      {rotandoImagenFoEo04 === `${imagenFoEo04Activa.tipo}-${imagenFoEo04Activa.numero}`
                        ? 'Girando…'
                        : '↻ Girar 90° (guarda en el acta)'}
                    </button>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      gap: '8px',
                      overflowX: 'auto',
                      paddingBottom: '4px',
                    }}
                  >
                    {imagenesUnicasFoEo04.map((row, idx) => {
                      const activa = idx === foEo04OrientarIdx
                      const rotKey = `${row.tipo}-${row.numero}`
                      return (
                        <button
                          key={rotKey}
                          type="button"
                          onClick={() => setFoEo04OrientarIdx(idx)}
                          style={{
                            flexShrink: 0,
                            width: '72px',
                            padding: 0,
                            border: activa ? '2px solid #4f46e5' : '1px solid #cbd5e1',
                            borderRadius: '8px',
                            overflow: 'hidden',
                            background: '#fff',
                            cursor: 'pointer',
                            boxShadow: activa ? '0 0 0 2px rgba(79,70,229,0.25)' : 'none',
                          }}
                        >
                          <div style={{ height: '56px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc' }}>
                            <img src={row.url} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                          </div>
                          <div style={{ fontSize: '9px', padding: '2px 4px', color: '#64748b', fontWeight: activa ? '800' : '600' }}>
                            {row.tipo === 'grafico' ? `G#${row.numero}` : `F#${row.numero}`}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </>
            ) : (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b' }}>
                Sin imágenes en este acta.
              </div>
            )}
          </div>
        </div>
      )}

      <CorteSubConciliacionPopup
        open={corteConcPopupOpen}
        onClose={() => setCorteConcPopupOpen(false)}
        contratoId={contratoId}
        corteId={corteId}
        filtroSubAprobacion={filtroSubAprobacion}
        fetchConFallback={fetchConFallback}
        getAuthToken={getAuthToken}
        puedeEditarCcd={!!puedeEditarCcd}
        t={t}
        fontSize={f?.base || 14}
        onEnviado={() => {
          setCorteConcEnviado(true)
          setCorteConcPopupOpen(false)
          abrirVistaPreviaCorte()
        }}
        onAbrirVistaPrevia={() => {
          setCorteConcPopupOpen(false)
          abrirVistaPreviaCorte()
        }}
        onDescargarConsolidado={() => {
          setCorteConcPopupOpen(false)
          descargarPdfCorteConsolidado()
        }}
      />

      <ActaMesConciliacionPopup
        open={actaMesConcPopupOpen}
        onClose={() => setActaMesConcPopupOpen(false)}
        contratoId={contratoId}
        actaId={actaConcId}
        qsNivelAprobacion={
          nivelAprobacionMes != null && nivelAprobacionMes !== ''
            ? `?nivel_aprobacion=${encodeURIComponent(nivelAprobacionMes)}`
            : ''
        }
        fetchConFallback={fetchConFallback}
        getAuthToken={getAuthToken}
        puedeEditarCcd={!!puedeEditarCcd}
        t={t}
        fontSize={f?.base || 14}
        onEnviado={() => {
          setActaMesConcEnviado(true)
          setActaMesConcPopupOpen(false)
          abrirVistaPreviaCorteMensual()
        }}
        onAbrirVistaPrevia={() => {
          setActaMesConcPopupOpen(false)
          abrirVistaPreviaCorteMensual()
        }}
      />

      {preguntaNpAbierta && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="informe-mes-np-titulo"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 100001,
            background: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            boxSizing: 'border-box',
          }}
          onClick={() => cerrarPreguntaNp(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '440px',
              backgroundColor: '#ffffff',
              color: '#0f172a',
              borderRadius: '12px',
              border: '1px solid #e2e8f0',
              boxShadow: '0 25px 50px -12px rgba(0,0,0,0.35)',
              padding: '18px 18px 16px',
            }}
          >
            <div id="informe-mes-np-titulo" style={{ fontSize: (f?.sub || 14) + 'px', fontWeight: 700, lineHeight: 1.45 }}>
              Este informe tiene ítems No Previstos (NP). ¿Agruparlos en un capítulo aparte?
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '16px' }}>
              <button
                type="button"
                onClick={() => cerrarPreguntaNp(false)}
                style={{
                  padding: '8px 16px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  background: '#f8fafc',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                No
              </button>
              <button
                type="button"
                onClick={() => cerrarPreguntaNp(true)}
                style={{
                  padding: '8px 16px',
                  borderRadius: '8px',
                  border: '1px solid #1d4ed8',
                  background: '#1d4ed8',
                  color: '#ffffff',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Sí
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: vista previa = PDF embebido (misma ruta que descarga el backend).
          Fondos opacos fijos: en producción t.bgCard/t.bg pueden ser transparentes y el modal se mezcla con la página. */}
      {vistaPrevia && (() => {
        const esVistaPreviaGerencia =
          vistaPrevia.tipo === 'corte-ger' || vistaPrevia.tipo === 'corte-ger-pdf'
        const esVistaIDUEO04 =
          vistaPrevia.tipo === 'idu-plantilla-vacia' ||
          vistaPrevia.tipo === 'idu-plantilla-vacia-pdf' ||
          vistaPrevia.tipo === 'idu-html'
        return (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 99999,
            background: 'rgba(15, 23, 42, 0.78)',
            backdropFilter: 'blur(2px)',
            WebkitBackdropFilter: 'blur(2px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '8px',
            boxSizing: 'border-box',
          }}
          onClick={cerrarVistaPrevia}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: esVistaPreviaGerencia ? 'min(100%, 1344px)' : esVistaIDUEO04 ? 'min(100%, 1400px)' : '960px',
              height: esVistaIDUEO04 ? 'min(98vh, 1800px)' : 'min(92vh, 880px)',
              maxHeight: esVistaIDUEO04 ? '98vh' : '92vh',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              backgroundColor: '#ffffff',
              color: '#0f172a',
              borderRadius: '14px',
              border: '1px solid #e2e8f0',
              boxShadow: '0 25px 50px -12px rgba(0,0,0,0.35)',
              padding: '16px 18px',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                gap: '12px',
                marginBottom: '12px',
                flexShrink: 0,
              }}
            >
              <div>
                <div style={{ fontSize: f.title - 2 + 'px', fontWeight: '800', color: '#0f172a' }}>
                  {(() => {
                    const tp = vistaPrevia.tipo
                    if (tp === 'corte' || tp === 'corte-pdf') return 'Vista previa · CC-SUB-001 (PDF)'
                    if (tp === 'corte-sem' || tp === 'corte-sem-pdf') return 'Vista previa · CC-SEM-001 (PDF)'
                    if (tp === 'corte-mes' || tp === 'corte-mes-pdf') return 'Vista previa · CC-MES-001 (PDF)'
                    if (tp === 'corte-ger' || tp === 'corte-ger-pdf') return 'Vista previa · CC-GER-001 — Informe de gerencia (PDF)'
                    if (tp === 'memoria-pdf-todos' || tp === 'memoria-todos') {
                      return 'Vista previa · CC-SUB-002 (PDF) · Todos los ítems'
                    }
                    if (tp === 'memoria-sem-todos' || tp === 'memoria-sem-todos-pdf') {
                      return 'Vista previa · CC-SEM-002 (PDF) · Todos los ítems'
                    }
                    if (tp === 'memoria-sem' || tp === 'memoria-sem-pdf') {
                      return `Vista previa · CC-SEM-002 (PDF) · ${vistaPrevia.itemNumero || ''}`
                    }
                    if (tp === 'memoria-mes-todos' || tp === 'memoria-mes-todos-pdf') {
                      return 'Vista previa · CC-MES-002 (PDF) · Todos los ítems'
                    }
                    if (tp === 'memoria-mes' || tp === 'memoria-mes-pdf') {
                      return `Vista previa · CC-MES-002 (PDF) · ${vistaPrevia.itemNumero || ''}`
                    }
                    if (tp === 'memoria' || tp === 'memoria-pdf') {
                      return `Vista previa · CC-SUB-002 (PDF) · ${vistaPrevia.itemNumero || ''}`
                    }
                    if (tp === 'idu-plantilla-vacia' && vistaPrevia.fase === 'progreso') {
                      return 'Generando PDF · FO-IDU-EO-04-V2'
                    }
                    if (tp === 'idu-html') {
                      return 'FO-IDU-EO-04-V2 · Vista previa de memorias (HTML)'
                    }
                    if (tp === 'idu-plantilla-vacia' || tp === 'idu-plantilla-vacia-pdf') {
                      return 'FO-IDU-EO-04-V2 · Memorias del acta (PDF)'
                    }
                    return 'Vista previa · PDF'
                  })()}
                </div>
                <div style={{ fontSize: f.sub + 'px', color: '#64748b', marginTop: '4px' }}>
                  {vistaPrevia.fase === 'progreso' && vistaPrevia.tipo === 'idu-plantilla-vacia'
                    ? 'Espere mientras termina la generación (el reloj de arena cuenta el tiempo transcurrido).'
                    : vistaPrevia.fase === 'ok' && vistaPrevia.pdfUrl
                      ? (vistaPreviaEsHtmlIdu(vistaPrevia)
                          ? 'Vista previa HTML interactiva. «Descargar PDF» obtiene el archivo application/pdf real (job o generación), no este HTML.'
                          : vistaPrevia.tipo === 'memoria-mes-todos-pdf' || vistaPrevia.tipo === 'memoria-mes-todos'
                          ? 'Use «Descargar PDF» para guardar el documento ya generado (sin sello). El sello SHA añade una página al final y, tras la vista previa, suele tardar segundos (reutiliza este PDF).'
                          : 'Documento listo. «Descargar PDF» guarda el archivo de esta vista previa sin regenerarlo.')
                      : 'Documento final. Imprimir o guardar desde el visor del navegador. El sello SHA se descarga aparte (rápido si ya generó el PDF).'}
                </div>
                {vistaPrevia.sinValidacionSub && (vistaPrevia.tipo === 'corte' || vistaPrevia.tipo === 'corte-pdf'
                  || String(vistaPrevia.tipo || '').startsWith('memoria')) ? (
                  <div
                    style={{
                      marginTop: '8px',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      background: '#fef3c7',
                      border: '1px solid #f59e0b',
                      color: '#92400e',
                      fontSize: f.sub + 'px',
                      fontWeight: 700,
                      lineHeight: 1.4,
                      maxWidth: '720px',
                    }}
                  >
                    Sin validación del subcontratista — solo consulta/descarga.
                  </div>
                ) : vistaPrevia.sinConciliar && (vistaPrevia.tipo === 'corte' || vistaPrevia.tipo === 'corte-pdf') ? (
                  <div
                    style={{
                      marginTop: '8px',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      background: '#fef3c7',
                      border: '1px solid #f59e0b',
                      color: '#92400e',
                      fontSize: f.sub + 'px',
                      fontWeight: 700,
                      lineHeight: 1.4,
                      maxWidth: '720px',
                    }}
                  >
                    Vista sin conciliar — borrador de revisión (solo Desarrollador). El corte aún no está enviado.
                  </div>
                ) : null}
                {vistaPrevia.avisoAcumulados ? (
                  <div
                    style={{
                      marginTop: '8px',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      background: '#fffbeb',
                      border: '1px solid #fcd34d',
                      color: '#92400e',
                      fontSize: f.sub + 'px',
                      lineHeight: 1.4,
                      maxWidth: '720px',
                    }}
                  >
                    {vistaPrevia.avisoAcumulados}
                  </div>
                ) : null}
              </div>
              <div style={{ display: 'flex', gap: '8px', flexShrink: 0, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              {vistaPrevia.fase === 'ok' && vistaPrevia.pdfUrl ? (
                <button
                  type="button"
                  onClick={descargarPdfDesdeVistaPrevia}
                  title={
                    vistaPreviaEsHtmlIdu(vistaPrevia)
                      ? 'Descargar el PDF binario real (application/pdf). Si ya hay un job listo lo reutiliza; si no, genera el PDF y lo descarga.'
                      : 'Descargar el PDF ya generado en esta vista previa (sin sello SHA). Archivo application/pdf válido, listo para abrir o compartir.'
                  }
                  aria-label="Descargar PDF de la vista previa"
                  style={{
                    flexShrink: 0,
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: '1px solid #93c5fd',
                    backgroundColor: '#eff6ff',
                    color: '#1e40af',
                    fontWeight: '700',
                    cursor: 'pointer',
                    boxShadow: '0 1px 2px rgba(0,0,0,0.06)',
                    fontSize: f.sub + 'px',
                  }}
                >
                  Descargar PDF
                </button>
              ) : null}
              {vistaPrevia.fase === 'ok' &&
              (vistaPrevia.rutaSello || vistaPreviaEsHtmlIdu(vistaPrevia)) ? (
                <button
                  type="button"
                  onClick={descargarPdfSelloDesdeVistaPrevia}
                  disabled={!!concPdfBusy}
                  title={
                    vistaPreviaEsHtmlIdu(vistaPrevia)
                      ? 'Generar o reutilizar el PDF FO-IDU-EO-04 y descargar la versión con sello SHA'
                      : 'Añadir sello SHA al PDF de la vista previa (reutiliza el archivo en caché; no regenera el informe completo)'
                  }
                  aria-label="Descargar PDF con sello SHA"
                  style={{
                    flexShrink: 0,
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: '1px solid #c4b5fd',
                    backgroundColor: concPdfBusy ? '#ede9fe' : '#f5f3ff',
                    color: '#5b21b6',
                    fontWeight: '700',
                    cursor: concPdfBusy ? 'wait' : 'pointer',
                    boxShadow: '0 1px 2px rgba(0,0,0,0.06)',
                    fontSize: f.sub + 'px',
                    opacity: concPdfBusy ? 0.75 : 1,
                  }}
                >
                  {concPdfBusy ? 'Sellando…' : 'Descargar con sello SHA'}
                </button>
              ) : null}
              <button
                type="button"
                onClick={cerrarVistaPrevia}
                style={{
                  flexShrink: 0,
                  padding: '10px 16px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  backgroundColor: '#f8fafc',
                  color: '#0f172a',
                  fontWeight: '700',
                  cursor: 'pointer',
                  boxShadow: '0 1px 2px rgba(0,0,0,0.06)',
                }}
              >
                Cerrar
              </button>
              </div>
            </div>

            {vistaPrevia.fase === 'cargando' && (
              <div style={{ padding: '32px', textAlign: 'center', color: '#64748b' }}>
                {vistaPrevia.tipo === 'corte-ger' ? (
                  <>
                    <div style={{ fontSize: f.title + 'px', fontWeight: 800, color: '#334155', marginBottom: '8px' }}>
                      Generando informe de gerencia…
                    </div>
                    <div style={{ fontSize: f.body + 'px', marginBottom: '6px' }}>
                      ⏳ {vistaPrevia.seg ?? 0} segundos
                    </div>
                    <div style={{ fontSize: f.sub + 'px', maxWidth: '420px', margin: '0 auto', lineHeight: 1.45 }}>
                      Consultando actas RPO y totales de costo directo. No cierre esta ventana.
                    </div>
                  </>
                ) : vistaPrevia.tipo === 'idu-html' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '14px', padding: '16px' }}>
                    <div style={{ fontSize: '48px', lineHeight: 1, userSelect: 'none', animation: 'ccSpinPulse 1.2s ease-in-out infinite' }} aria-hidden>
                      ⏳
                    </div>
                    <div style={{ fontSize: f.title + 'px', fontWeight: 800, color: '#334155' }}>
                      Generando vista previa…
                    </div>
                    <div style={{ fontSize: (f.title - 4) + 'px', fontWeight: 800, color: '#1e40af', fontVariantNumeric: 'tabular-nums' }}>
                      ⏳ {vistaPrevia.seg ?? 0} segundo{(vistaPrevia.seg ?? 0) === 1 ? '' : 's'}
                    </div>
                    <div style={{ fontSize: f.sub + 'px', maxWidth: '440px', margin: '0 auto', lineHeight: 1.45 }}>
                      Consultando las memorias del acta y los acumulados de actas anteriores. No cierre esta ventana.
                    </div>
                    <style>{'@keyframes ccSpinPulse{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(1.18);opacity:.55}}'}</style>
                  </div>
                ) : (
                  'Generando vista previa…'
                )}
              </div>
            )}

            {vistaPrevia.fase === 'progreso' && (foEo04Job || vistaPrevia.tipo === 'idu-plantilla-vacia') && (() => {
              const job = foEo04Job || {}
              const seg = vistaPrevia.seg ?? 0
              const curr = job.currentItem
              const tot = job.totalItems
              const msgBackend = String(job.msg || '').trim()
              const detalleItem =
                typeof curr === 'number' && typeof tot === 'number' && tot > 0
                  ? `Ítem ${curr} de ${tot}`
                  : typeof tot === 'number' && tot > 0
                    ? `${tot} memorias en el acta`
                    : null
              return (
                <div style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '48px 32px',
                  gap: '16px',
                }}>
                  <div style={{ fontSize: '48px', lineHeight: 1, userSelect: 'none' }} aria-hidden>
                    ⏳
                  </div>
                  <div style={{ fontWeight: '700', fontSize: (f.body + 2) + 'px', color: '#1e293b', textAlign: 'center' }}>
                    Generando memorias de cálculo
                  </div>
                  <div style={{ fontSize: (f.title - 4) + 'px', fontWeight: '800', color: '#1e40af', fontVariantNumeric: 'tabular-nums' }}>
                    {formatTiempoEsperaInformes(seg)}
                    {typeof job.pct === 'number' && job.pct > 0 ? ` · ${job.pct}%` : ''}
                  </div>
                  {msgBackend ? (
                    <div style={{ fontSize: f.body + 'px', color: '#475569', textAlign: 'center', maxWidth: '480px', lineHeight: 1.45 }}>
                      {msgBackend}
                    </div>
                  ) : null}
                  {detalleItem ? (
                    <div style={{ fontSize: f.sub + 'px', color: '#64748b', fontWeight: '600' }}>
                      {detalleItem}
                    </div>
                  ) : null}
                  <div style={{ fontSize: (f.sub - 1) + 'px', color: '#94a3b8', textAlign: 'center', maxWidth: '420px', lineHeight: 1.45 }}>
                    El proceso sigue en curso aunque el porcentaje no avance de inmediato al renderizar el PDF.
                    No cierre esta ventana.
                  </div>
                </div>
              )
            })()}

            {vistaPrevia.fase === 'error' && (
              <div style={{ padding: '16px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', color: '#b91c1c', fontSize: f.sub + 'px' }}>
                {vistaPrevia.mensaje}
              </div>
            )}

            {vistaPrevia.fase === 'ok' && vistaPrevia.pdfUrl && (
              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  borderRadius: '8px',
                  overflow: 'hidden',
                  backgroundColor: '#e2e8f0',
                }}
              >
                <iframe
                  title="Vista previa PDF"
                  src={vistaPrevia.pdfUrl}
                  style={{
                    width: '100%',
                    flex: 1,
                    minHeight: esVistaIDUEO04 ? 'min(90vh, 1600px)' : 'min(72vh, 640px)',
                    border: 'none',
                    borderRadius: '8px',
                    backgroundColor: '#ffffff',
                  }}
                />
              </div>
            )}
          </div>
        </div>
        )
      })()}
    </div>
  )
}
