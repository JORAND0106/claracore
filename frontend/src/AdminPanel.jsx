import { useState, useEffect, useCallback, useRef, useMemo, startTransition, Fragment } from "react";
import { createPortal } from "react-dom";
import * as XLSX from "xlsx";
import mapboxgl from "mapbox-gl";
import { API_BASE } from "./apiBase";
import { mergeExportPalette, EXPORT_PALETTE_DEFAULTS } from "./utils/exportPalette";
import { formatCOP } from "./utils/formatCOP";
import { sanitizePlanoFeatureCollection } from "./geoPlanoSanitize";
import { clearContratoPlanoGeojsonCache } from "./contratoPlanoGeojsonCache";
import { addMapboxGeolocateControl } from "./mapboxSafe";
import CompetenciaSelect from "./components/CompetenciaSelect";
import CcModalBrandHeader from "./components/CcModalBrandHeader";
import CcTipChrome from "./components/CcTipChrome";
import { CC_TOOLTIP_HELP_CHARS } from "./components/ccTooltipTheme";
import TopoExcelSheet from "./components/topografia/TopoExcelSheet";
import { topoSheetStyles } from "./components/topografia/topoSheetStyles";
import { RefreshCw, Trash2 } from "lucide-react";
import { consumeAdminNavIntent } from "./openAdminListadoPrecios";
import { comprimirImagenADataUrl, prepararImagenParaUpload } from "./comprimirImagen";
import ContratoEditModal from "./ContratoEditModal";
import { ContratoDocumentosMatriz } from "./ContratoDocumentosContractuales";
import { ContratoOrdenesPagoAlertasDev } from "./ContratoOrdenesPagoAlertasDev";
import { ADMIN_THEME as THEME, tFrom, isDarkMode, isRestMode, isLightTheme, mapboxStyleForTheme } from "./theme/adminPanelTheme";
import { useClaraViewport } from "./useClaraViewport";
import { esDesarrolladorUsuario } from "./utils/permisosContrato";
import { PERMISOS_ADMIN_TODOS } from "./admin/catalogoInsumosPermisos";
import SeccionAlmacenamientoAzure from "./admin/SeccionAlmacenamientoAzure";
import SeccionSitioWeb from "./admin/SeccionSitioWeb";
import SeccionEmpresas from "./admin/SeccionEmpresas";
import SeccionIntegridadListado from "./admin/SeccionIntegridadListado";
import SeccionUsuarios from "./admin/SeccionUsuarios";
import { notifyListadoMetaChanged } from "./cache/listadoMetaEvents";
import SeccionSubcontratistas from "./modules/subcontratistas";
import { formatFechaLogBogota } from "./utils/fechaColombia";
import SeccionLogs from "./admin/SeccionLogs";
import ListadoPrecioEliminarDialogs from "./admin/ListadoPrecioEliminarUi";
import ListadoAgrupadorMultiPicker from "./admin/ListadoAgrupadorMultiPicker";
import {
  filasHojaListadoPrecios,
  filasHojaProgramacionWbs,
} from "./admin/listadoPreciosExcelExport";

// ─── CONFIG ────────────────────────────────────────────────────────────────
const API = API_BASE;

/** JSON para pegar en Cursor/soporte sin capturas de pantalla. */
function truncParaPortapapeles(val, max = 2000) {
  if (val == null) return null
  const s = typeof val === "string" ? val : JSON.stringify(val)
  return s.length <= max ? s : `${s.slice(0, max)}…(truncado)`
}

function buildPortapapelesDiagnostico(data) {
  const clone = JSON.parse(JSON.stringify(data || {}))
  const acortaDetalle = (rows) => {
    if (!Array.isArray(rows)) return rows
    return rows.map((r) => {
      const o = { ...r }
      if (o.detalle != null) o.detalle = truncParaPortapapeles(o.detalle, 2500)
      return o
    })
  }
  if (clone.errores_sistema) clone.errores_sistema = acortaDetalle(clone.errores_sistema)
  if (clone.alertas) clone.alertas = acortaDetalle(clone.alertas)
  const payload = {
    _tipo: "claracore_diagnostico_plataforma",
    _version: 2,
    _pegar: "Copiar este bloque completo en el chat de soporte o en Cursor para diagnóstico.",
    exportado_en_cliente_utc: new Date().toISOString(),
    cliente: typeof window !== "undefined"
      ? {
          origin: window.location.origin,
          path: window.location.pathname,
          userAgent: typeof navigator !== "undefined" ? navigator.userAgent : null,
        }
      : {},
    diagnostico: clone,
  }
  return JSON.stringify(payload, null, 2)
}

const ACCIONES = ["ver", "crear", "editar", "eliminar", "validar", "exportar"];

/** Icono sugerido según tipo de novedad (módulo Inicio) */
const NOVEDAD_ICONO_POR_TIPO = {
  actualización: "📢",
  mejora: "✨",
  corrección: "🔧",
  aviso: "⚠️",
};
/** Catálogo amplio para elegir en el panel (emoji Unicode) */
const NOVEDAD_ICONOS_CATALOGO = [
  "📢", "✨", "🔧", "⚠️", "🎉", "📣", "💡", "🔍", "📊", "🏗️", "🛠️", "✅", "📌",
  "🚀", "📄", "🔐", "🌟", "💬", "📝", "🎯", "🔗", "☁️", "📋", "🦺", "⛑️",
  "🌍", "🚧", "📐", "🔔", "💼", "📈", "🧭", "⚙️", "🗂️", "📎", "🏁", "⭐",
];

// ─── TOKENS DE COLOR (objeto t del dashboard o clave de tema) ─────────────
const C = (themeOrT) => {
  let t;
  if (typeof themeOrT === "string") t = THEME[themeOrT] || THEME.light;
  else if (themeOrT && themeOrT.text) t = themeOrT;
  else t = THEME.light;
  return {
    textPrimary:   t.text,
    textSecondary: t.textMuted,
    textMuted:     t.textMuted,
    textTable:     t.text,
    bgCard:        t.bgCard,
    bgInput:       t.inputBg,
    borderColor:   t.border,
  }
}

// ─── ESTILOS BASE: tipografía = var(--cc-*) (Pequeña / Mediana / Grande) ───
const S = {
  overlay: {
    position: "fixed", inset: 0, zIndex: 9999,
    background: "rgba(10,18,25,0.82)",
    backdropFilter: "blur(6px)",
    display: "flex", alignItems: "center", justifyContent: "center",
    fontFamily: "'DM Sans', 'Segoe UI', sans-serif",
    fontSize: "var(--cc-body)",
    lineHeight: 1.35,
  },
  panel: (m, t, wide = false) => {
    const tok = tFrom(m, t);
    return {
      width: wide ? "min(1716px, 98vw)" : "min(1320px, 98vw)",
      height: "min(900px, 96vh)",
      background: isDarkMode(m) ? "#0e1c24" : tok.bg,
      borderRadius: 12,
      display: "flex",
      overflow: "hidden",
      boxShadow: isDarkMode(m) ? "0 32px 80px rgba(0,0,0,0.6), 0 0 0 1px rgba(0,175,197,0.15)" : `0 24px 64px ${isRestMode(m) ? "rgba(42,35,24,0.2)" : "rgba(0,0,0,0.12)"}, 0 0 0 1px ${tok.border}99`,
    };
  },
  sidebar: (m, t) => {
    const tok = tFrom(m, t);
    const bg = isDarkMode(m) ? "#081318" : isRestMode(m) ? "#D9CEC0" : "#E0F2FE";
    return {
      width: 200, minWidth: 200,
      background: bg,
      borderRight: `1px solid ${tok.border}`,
      display: "flex", flexDirection: "column",
      padding: "14px 0",
    };
  },
  sidebarHeader: (m, t) => {
    const tok = tFrom(m, t);
    return {
      padding: "0 16px 14px",
      borderBottom: `1px solid ${isDarkMode(m) ? "rgba(0,175,197,0.1)" : tok.border}88`,
      marginBottom: 10,
    };
  },
  logoSub: (m, t) => ({ fontSize: "var(--cc-caption)", color: tFrom(m, t).textMuted, letterSpacing: 1, marginTop: 2 }),
  navItem: (active, m, t) => {
    const tok = tFrom(m, t);
    return {
      display: "flex", alignItems: "center", gap: 8,
      padding: "6px 14px", cursor: "pointer",
      background: active ? (isRestMode(m) ? "rgba(14,116,144,0.12)" : "rgba(0,119,182,0.1)") : "transparent",
      borderLeft: active ? `3px solid ${tok.primary}` : "3px solid transparent",
      color: active ? tok.primary : tok.textMuted,
      fontSize: "var(--cc-sm)", fontWeight: active ? 600 : 500,
      transition: "all 0.18s", userSelect: "none",
    };
  },
  navDot: (active, m, t) => ({
    width: 6, height: 6, borderRadius: "50%",
    background: active ? tFrom(m, t).primary : tFrom(m, t).textMuted,
    flexShrink: 0, opacity: active ? 1 : 0.5,
  }),
  sidebarFooter: (m, t) => {
    const tok = tFrom(m, t);
    return {
      marginTop: "auto", padding: "10px 14px",
      borderTop: `1px solid ${isDarkMode(m) ? "rgba(0,175,197,0.08)" : tok.border}66`,
    };
  },
  userTag: (m, t) => ({ fontSize: "var(--cc-caption)", color: tFrom(m, t).textMuted }),
  userName: (m, t) => ({ fontSize: "var(--cc-sm)", color: tFrom(m, t).text, fontWeight: 600, marginTop: 2 }),
  content: {
    flex: 1, display: "flex", flexDirection: "column", overflow: "hidden",
  },
  contentHeader: (m, t) => {
    const tok = tFrom(m, t);
    return {
      padding: "8px 18px 8px",
      borderBottom: `1px solid ${tok.border}`,
      display: "flex", alignItems: "center", justifyContent: "space-between",
      background: isDarkMode(m) ? "#0b1920" : tok.bgCard,
    };
  },
  contentTitle: (m, t) => {
    const tok = tFrom(m, t);
    return {
      fontSize: "var(--cc-h2)", fontWeight: 700, color: tok.text,
      fontFamily: "'Rajdhani', sans-serif", letterSpacing: 0.4,
    };
  },
  contentSub: (m, t) => {
    const tok = tFrom(m, t);
    return {
      fontSize: "var(--cc-sm)", color: tok.textMuted, marginTop: 2, lineHeight: 1.35,
    };
  },
  closeBtn: (m, t) => {
    const tok = tFrom(m, t);
    return {
      width: 32, height: 32, borderRadius: 6,
      background: isDarkMode(m) ? "rgba(0,175,197,0.08)" : (isRestMode(m) ? "rgba(14,116,144,0.1)" : "rgba(0,119,182,0.08)"),
      border: `1px solid ${tok.border}`,
      color: tok.primary, fontSize: "var(--cc-md)", cursor: "pointer",
      display: "flex", alignItems: "center", justifyContent: "center", transition: "all 0.15s",
    };
  },
  scrollArea: (m, t) => {
    const tok = tFrom(m, t);
    return {
      flex: 1, overflowY: "auto", padding: "10px 16px",
      scrollbarWidth: "thin", scrollbarColor: isDarkMode(m) ? "#1e3a44 transparent" : `${tok.border} transparent`,
      background: isDarkMode(m) ? "transparent" : isRestMode(m) ? "#EEE8DF" : "#F8FAFC",
    };
  },
  table: { width: "100%", borderCollapse: "collapse", fontSize: "var(--cc-sm)", lineHeight: 1.3 },
  th: (m, t) => {
    const tok = tFrom(m, t);
    if (isRestMode(m)) {
      return {
        textAlign: "left", padding: "4px 8px",
        background: "#2E2A25", color: "rgba(242,235,224,0.9)",
        fontSize: "var(--cc-label)", fontWeight: 600, letterSpacing: 0.5,
        textTransform: "uppercase",
        borderBottom: `1px solid ${tok.border}`,
      };
    }
    if (!isDarkMode(m)) {
      return {
        textAlign: "left", padding: "4px 8px",
        background: "#081318", color: "#4a8a96",
        fontSize: "var(--cc-label)", fontWeight: 600, letterSpacing: 0.5,
        textTransform: "uppercase",
        borderBottom: "1px solid rgba(0,175,197,0.12)",
      };
    }
    return {
      textAlign: "left", padding: "4px 8px",
      background: "#020617", color: "#4a8a96",
      fontSize: "var(--cc-label)", fontWeight: 600, letterSpacing: 0.5,
      textTransform: "uppercase",
      borderBottom: "1px solid rgba(0,175,197,0.12)",
    };
  },
  td: (m, t) => {
    const tok = tFrom(m, t);
    return {
      padding: "5px 8px", fontSize: "var(--cc-sm)",
      color: tok.text,
      borderBottom: isDarkMode(m) ? "1px solid rgba(255,255,255,0.04)" : `1px solid ${isRestMode(m) ? "rgba(201,184,164,0.45)" : "#E0F2FE"}`,
      verticalAlign: "middle",
    };
  },
  badge: (estado) => ({
    display: "inline-block", padding: "2px 8px", borderRadius: 20,
    fontSize: "var(--cc-caption)", fontWeight: 600,
    background: estado === "pendiente" ? "rgba(245,158,11,0.15)"
      : estado === "aprobado" ? "rgba(34,197,94,0.15)"
      : "rgba(239,68,68,0.15)",
    color: estado === "pendiente" ? "#f59e0b"
      : estado === "aprobado" ? "#22c55e"
      : "#ef4444",
  }),
  btn: (variant = "primary", sm = false) => ({
    padding: sm ? "4px 10px" : "6px 14px",
    borderRadius: 6, cursor: "pointer",
    fontSize: sm ? "var(--cc-caption)" : "var(--cc-sm)", fontWeight: 600,
    border: "1px solid",
    transition: "all 0.15s",
    ...(variant === "primary" ? {
      background: "#00afc5", borderColor: "#00afc5", color: "#081318",
    } : variant === "success" ? {
      background: "rgba(34,197,94,0.12)", borderColor: "rgba(34,197,94,0.4)", color: "#22c55e",
    } : variant === "danger" ? {
      background: "rgba(239,68,68,0.12)", borderColor: "rgba(239,68,68,0.4)", color: "#ef4444",
    } : variant === "ghost" ? {
      background: "transparent", borderColor: "rgba(0,175,197,0.2)", color: "#8acdd8",
    } : {
      background: "rgba(0,175,197,0.08)", borderColor: "rgba(0,175,197,0.2)", color: "#00afc5",
    }),
  }),
  input: {
    background: "#081318", border: "1px solid rgba(0,175,197,0.2)",
    borderRadius: 6, color: "#c0dde3", fontSize: "var(--cc-input)",
    padding: "5px 10px", outline: "none", width: "100%",
  },
  select: {
    background: "#081318", border: "1px solid rgba(0,175,197,0.2)",
    borderRadius: 6, color: "#c0dde3", fontSize: "var(--cc-sm)",
    padding: "4px 8px", outline: "none", cursor: "pointer",
  },
  card: {
    background: "#0b1920", border: "1px solid rgba(0,175,197,0.1)",
    borderRadius: 8, padding: "12px 16px", marginBottom: 10,
  },
  cardTitle: { fontSize: "var(--cc-sm)", fontWeight: 600, color: "#8acdd8", marginBottom: 8 },
  chip: (active) => ({
    display: "inline-flex", alignItems: "center", gap: 4,
    padding: "2px 8px", borderRadius: 20, cursor: "pointer",
    fontSize: "var(--cc-caption)", fontWeight: 600, userSelect: "none",
    border: "1px solid",
    transition: "all 0.15s",
    background: active ? "rgba(0,175,197,0.18)" : "rgba(255,255,255,0.03)",
    borderColor: active ? "#00afc5" : "rgba(255,255,255,0.1)",
    color: active ? "#00afc5" : "#4a7a87",
  }),
  alert: (type) => ({
    padding: "8px 12px", borderRadius: 6, fontSize: "var(--cc-sm)",
    marginBottom: 12,
    background: type === "success" ? "rgba(34,197,94,0.1)" : "rgba(239,68,68,0.1)",
    border: `1px solid ${type === "success" ? "rgba(34,197,94,0.3)" : "rgba(239,68,68,0.3)"}`,
    color: type === "success" ? "#22c55e" : "#ef4444",
  }),
  empty: {
    textAlign: "center", padding: "28px 0",
    color: "#2a4a54", fontSize: "var(--cc-body)",
  },
};

/** Select sincronizado con tema (claro / oscuro / descanso / automático). */
function themedSelect(m, t, extra = {}) {
  const tok = tFrom(m, t);
  return {
    background: tok.inputBg,
    border: `1px solid ${tok.border}`,
    borderRadius: 6,
    color: tok.text,
    fontSize: "var(--cc-sm)",
    padding: "4px 8px",
    outline: "none",
    cursor: "pointer",
    ...extra,
  };
}

// ─── HOOK: llamadas a la API ───────────────────────────────────────────────
/** Fallos de red / timeout: el navegador suele mostrar CORS aunque el origen esté permitido. Azure en frío puede tardar >1 min en la 1.ª respuesta. */
function _esFalloRedTransitorio(e) {
  if (!e) return false;
  if (e instanceof TypeError) return true;
  if (e.name === "AbortError") return true;
  const msg = String(e.message || "");
  if (msg.includes("Failed to fetch")) return true;
  if (msg.includes("NetworkError") || msg.includes("Network request failed")) return true;
  return false;
}

function _sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Timeout de fetch: AbortSignal.timeout si existe; si no, AbortController (evita quedar en «Procesando…» sin límite). */
function _abortSignalAfter(ms) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(ms);
  }
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), ms);
  return ctrl.signal;
}

function useApi(token, opts = {}) {
  const { maxRetries = 5, timeoutMs = 55000 } = opts;
  /** body puede ser null; reqOpts opcional: { timeoutMs, maxRetries } por petición (p. ej. cierre de acta RPO que puede tardar minutos). */
  const call = useCallback(async (method, path, body = null, reqOpts = null) => {
    const url = `${API}${path}`;
    const optsFetch = {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    };
    if (body) optsFetch.body = JSON.stringify(body);
    const intentos = reqOpts?.maxRetries ?? maxRetries;
    const timeoutPorIntentoMs =
      reqOpts && typeof reqOpts.timeoutMs === "number" ? reqOpts.timeoutMs : timeoutMs;
    let res;
    for (let i = 0; i < intentos; i++) {
      const intentoOpts = { signal: reqOpts?.signal || _abortSignalAfter(timeoutPorIntentoMs) };
      try {
        res = await fetch(url, { ...optsFetch, ...intentoOpts });
        break;
      } catch (e) {
        if (!_esFalloRedTransitorio(e) || i === intentos - 1) {
          const raw = e && e.message ? String(e.message) : String(e);
          if (e?.name === "AbortError") {
            throw new Error(
              `Tiempo de espera agotado (${Math.round(timeoutPorIntentoMs / 1000)} s). ` +
                `Si el contrato tiene muchos registros SICOE, el cierre puede seguir en el servidor: recarga la lista de actas en 1–2 minutos y comprueba si las fechas cambiaron.`,
            );
          }
          if (_esFalloRedTransitorio(e)) {
            throw new Error(
              `Sin conexión con el backend (${url}). Si es la primera carga del día, el servidor en Azure puede tardar más de un minuto en despertar: espera y vuelve a abrir el panel. ` +
                `Comprueba también red/VPN, bloqueadores y que el despliegue use la misma URL de API (VITE_API_URL).`,
            );
          }
          throw e instanceof Error ? e : new Error(raw);
        }
        await _sleep(1200 * (i + 1) + Math.random() * 400);
      }
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }));
      // detail puede ser string (mensaje) o lista de objetos (errores de validación Pydantic)
      let msg = "Error del servidor";
      if (typeof err.detail === "string") msg = err.detail;
      else if (Array.isArray(err.detail)) msg = err.detail.map(e => e.msg).join(", ");
      else if (err.detail && typeof err.detail === "object") {
        msg = err.detail.message || err.detail.code || "Error del servidor";
        const e = new Error(msg);
        e.detail = err.detail;
        e.status = res.status;
        throw e;
      }
      else if (err.message) msg = err.message;
      throw new Error(msg);
    }
    const raw = await res.text();
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      if (raw.trim().startsWith("<!")) {
        throw new Error(
          "El servidor devolvió HTML en lugar de JSON. Si trabajas en local, comprueba el proxy de Vite (ruta reenviada a FastAPI) o que VITE_API_URL apunte al API.",
        );
      }
      throw new Error("Respuesta no válida (no es JSON).");
    }
  }, [token, maxRetries, timeoutMs]);
  return call;
}

// ─── SECCIÓN 1: Gestión de Usuarios ───────────────────────────────────────
// Implementación: ./admin/SeccionUsuarios.jsx (tabla Excel + ficha popup).

// ─── SECCIÓN 2: CRUD Cargos ────────────────────────────────────────────────
function SeccionCargos({ call, cargos, recargarCargos, theme }) {
  const [nuevo, setNuevo] = useState("");
  const [msg, setMsg] = useState(null);
  const [eliminando, setEliminando] = useState(null);
  const [editId, setEditId] = useState(null);
  const [editNombre, setEditNombre] = useState("");
  const [guardando, setGuardando] = useState(false);
  const col = C(theme);
  const tdStyle = S.td(theme);
  const tTok = tFrom(theme);

  const crear = async () => {
    const nombre = nuevo.trim();
    if (!nombre) return;
    try {
      await call("POST", "/admin/cargos", { nombre });
      setMsg({ type: "success", text: `Cargo "${nombre}" creado.` });
      setNuevo("");
      recargarCargos();
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    }
  };

  const iniciarEdicion = (c) => {
    setEditId(c.id);
    setEditNombre(c.nombre || "");
    setMsg(null);
  };

  const cancelarEdicion = () => {
    setEditId(null);
    setEditNombre("");
    setGuardando(false);
  };

  const guardarNombre = async (id) => {
    const nombre = editNombre.trim().replace(/\s+/g, " ");
    if (!nombre) {
      setMsg({ type: "error", text: "El nombre del cargo no puede quedar vacío." });
      return;
    }
    const actual = (cargos || []).find((x) => x.id === id);
    if (actual && (actual.nombre || "").trim() === nombre) {
      cancelarEdicion();
      return;
    }
    const dup = (cargos || []).find(
      (x) => x.id !== id && (x.nombre || "").trim().toLowerCase() === nombre.toLowerCase(),
    );
    if (dup) {
      setMsg({ type: "error", text: `Ya existe un cargo llamado "${dup.nombre}".` });
      return;
    }
    setGuardando(true);
    try {
      await call("PUT", `/admin/cargos/${id}`, { nombre });
      setMsg({ type: "success", text: `Cargo renombrado a "${nombre}".` });
      cancelarEdicion();
      recargarCargos();
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      setGuardando(false);
    }
  };

  const eliminar = async (id, nombre) => {
    if (!window.confirm(`¿Eliminar el cargo "${nombre}"? Los usuarios con este cargo perderán el acceso.`)) return;
    setEliminando(id);
    try {
      await call("DELETE", `/admin/cargos/${id}`);
      setMsg({ type: "success", text: `Cargo "${nombre}" eliminado.` });
      if (editId === id) cancelarEdicion();
      recargarCargos();
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      setEliminando(null);
    }
  };

  const iconBtn = (title, onClick, disabled, children, danger = false) => (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: 32,
        height: 32,
        padding: 0,
        borderRadius: 8,
        border: `1px solid ${danger ? "#dc262688" : tTok.border}`,
        background: tTok.inputBg || "transparent",
        color: danger ? "#ef4444" : tTok.text,
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.45 : 0.75,
        flexShrink: 0,
        fontSize: "var(--cc-body, 15px)",
        lineHeight: 1,
      }}
    >
      {children}
    </button>
  );

  return (
    <div>
      {msg && (
        <div style={S.alert(msg.type)}>
          {msg.text}
          <span onClick={() => setMsg(null)} style={{ float: "right", cursor: "pointer", opacity: 0.6 }}>✕</span>
        </div>
      )}
      <div style={S.card}>
        <div style={S.cardTitle}>Nuevo cargo</div>
        <div style={{ display: "flex", gap: 10 }}>
          <input
            style={{ ...S.input, flex: 1 }}
            placeholder="Nombre del cargo (ej: Residente de obra)"
            value={nuevo}
            onChange={e => setNuevo(e.target.value)}
            onKeyDown={e => e.key === "Enter" && crear()}
          />
          <button style={{ ...S.btn("primary"), whiteSpace: "nowrap" }} onClick={crear}>
            + Agregar
          </button>
        </div>
      </div>
      <table style={S.table}>
        <thead>
          <tr>
            {["#", "Nombre del cargo", "Acción"].map(h => <th key={h} style={S.th(theme)}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {cargos.map((c, i) => (
            <tr key={c.id}>
              <td style={{ ...tdStyle, color: col.textMuted, width: 40 }}>{i + 1}</td>
              <td style={tdStyle}>
                {editId === c.id ? (
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <input
                      autoFocus
                      style={{ ...S.input, flex: 1, minWidth: 160, maxWidth: 360 }}
                      value={editNombre}
                      disabled={guardando}
                      onChange={(e) => setEditNombre(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") guardarNombre(c.id);
                        if (e.key === "Escape") cancelarEdicion();
                      }}
                      aria-label="Nuevo nombre del cargo"
                    />
                    {iconBtn("Guardar nombre", () => guardarNombre(c.id), guardando, guardando ? "…" : "✓")}
                    {iconBtn("Cancelar", cancelarEdicion, guardando, "✕")}
                  </div>
                ) : (
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ color: col.textTable }}>{c.nombre}</span>
                    {iconBtn("Editar nombre del cargo", () => iniciarEdicion(c), eliminando === c.id || guardando, "✎")}
                  </div>
                )}
              </td>
              <td style={tdStyle}>
                <button
                  style={S.btn("danger", true)}
                  disabled={eliminando === c.id || editId === c.id}
                  onClick={() => eliminar(c.id, c.nombre)}
                >
                  {eliminando === c.id ? "..." : "Eliminar"}
                </button>
              </td>
            </tr>
          ))}
          {cargos.length === 0 && (
            <tr><td colSpan={3} style={{ ...tdStyle, ...S.empty }}>Sin cargos registrados.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

const FUNCIONES_PERMISOS_OCULTAS = new Set([
  'sst documental',
  'ensayos pip',
  'integración nube claracore',
]);

function _filtrarFuncionesPermisos(lista) {
  return (lista || []).filter(
    (f) => !FUNCIONES_PERMISOS_OCULTAS.has((f.nombre || '').trim().toLowerCase()),
  );
}

// ─── SECCIÓN 3: Control de accesos ─────────────────────────────────────────
function SeccionPermisos({ call, cargos, contratos, user, theme }) {
  const [cargoId, setCargoId] = useState("");
  const [contratoPermId, setContratoPermId] = useState(() => {
    const c = user?.contrato_id;
    return c != null && c !== "" ? String(c) : "";
  });
  const [funciones, setFunciones] = useState([]);
  const [permisos, setPermisos] = useState({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);
  const col = C(theme);
  const isDev = esDesarrolladorUsuario(user);
  const sel = (extra) => themedSelect(theme, col, extra);

  const cargarPermisos = useCallback(async (id, opts = {}) => {
    if (!id || !contratoPermId) return;
    const { silent = false } = opts;
    if (!silent) setLoading(true);
    try {
      const [fns, perms] = await Promise.all([
        call("GET", "/funciones").catch(() => []),
        call("GET", `/admin/permisos/${id}?contrato_id=${contratoPermId}`).catch(() => []),
      ]);
      setFunciones(_filtrarFuncionesPermisos(fns));
      const mapa = {};
      fns.forEach(f => {
        mapa[f.id] = {};
        ACCIONES.forEach(a => { mapa[f.id][a] = false; });
      });
      perms.forEach(p => {
        if (mapa[p.funcion_id]) {
          ACCIONES.forEach(a => {
            if (p[a] !== undefined) mapa[p.funcion_id][a] = p[a];
          });
        }
      });
      setPermisos(mapa);
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      if (!silent) setLoading(false);
    }
  }, [call, contratoPermId]);

  useEffect(() => {
    if (!cargoId) return;
    cargarPermisos(cargoId);
  }, [cargoId, contratoPermId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (contratoPermId || !contratos?.length) return;
    if (isDev || contratos.length === 1) {
      setContratoPermId(String(contratos[0].id));
    } else if (user?.contrato_id) {
      setContratoPermId(String(user.contrato_id));
    }
  }, [contratos, isDev, user?.contrato_id, contratoPermId]);

  const togglePermiso = (funcion_id, accion) => {
    setPermisos(p => ({ ...p, [funcion_id]: { ...p[funcion_id], [accion]: !p[funcion_id][accion] } }));
  };

  const toggleFilaCompleta = (funcion_id) => {
    const fila = permisos[funcion_id] || {};
    const todoActivo = ACCIONES.every(a => fila[a]);
    setPermisos(p => ({ ...p, [funcion_id]: Object.fromEntries(ACCIONES.map(a => [a, !todoActivo])) }));
  };

  const guardar = async () => {
    if (!cargoId || !contratoPermId) {
      setMsg({ type: "error", text: "Selecciona contrato y cargo antes de guardar." });
      return;
    }
    setSaving(true);
    try {
      const payload = funciones.map(f => ({
        cargo_id: parseInt(cargoId),
        funcion_id: f.id,
        contrato_id: parseInt(contratoPermId, 10),
        ...Object.fromEntries(ACCIONES.map(a => [a, permisos[f.id]?.[a] ?? false])),
      }));
      await call("POST", "/admin/permisos", payload);
      setMsg({ type: "success", text: "Permisos guardados correctamente." });
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      setSaving(false);
    }
  };

  const accionColor = {
    ver: "#8acdd8", crear: "#22c55e", editar: "#f59e0b",
    eliminar: "#ef4444", validar: "#a78bfa", exportar: "#38bdf8",
  };

  const tdStyle = S.td(theme);
  const headBg = isDarkMode(theme) ? "#06101a" : (isRestMode(theme) ? "#2E2A25" : "#081318");
  const stickyBg = isDarkMode(theme) ? "#081318" : (isRestMode(theme) ? "#F2EDE4" : "#F8FAFC");

  return (
    <div>
      {msg && (
        <div style={S.alert(msg.type)}>
          {msg.text}
          <span onClick={() => setMsg(null)} style={{ float: "right", cursor: "pointer", opacity: 0.6 }}>✕</span>
        </div>
      )}
      {isDev && (
        <div style={{ ...S.card, marginBottom: 16, padding: '12px 16px', borderLeft: '3px solid #22c55e' }}>
          <strong>Cargo Desarrollador:</strong> acceso total a todas las funciones del sistema (ver, crear, editar, eliminar, validar, exportar).
          No requiere configuración en esta matriz.
        </div>
      )}
      <div style={{ ...S.card, marginBottom: 16, padding: '12px 16px', borderLeft: '3px solid #00afc5' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
          <strong>Rol Administrativo</strong>
          <span style={{ fontSize: 12, color: col.textMuted }}>
            (asignable en Usuarios · no es un cargo)
          </span>
        </div>
        <div style={{ fontSize: 13, color: col.textSecondary, marginBottom: 10, lineHeight: 1.45 }}>
          No abre módulos por sí solo. Solo permite ver valores económicos (salarios, nómina y liquidación)
          dentro de Recursos Humanos cuando el cargo del usuario tiene RRHH habilitado en esta matriz.
          El acceso a cada módulo (incl. RRHH) se define exclusivamente por cargo.
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span style={{ fontSize: 12, color: isDarkMode(theme) ? '#8acdd8' : col.textPrimary, fontWeight: 600, minWidth: 120 }}>
            Recursos Humanos
          </span>
          <span
            style={{
              fontSize: 11,
              padding: '3px 10px',
              borderRadius: 6,
              background: `${accionColor.ver}18`,
              border: `1px solid ${accionColor.ver}44`,
              color: accionColor.ver,
              fontWeight: 600,
            }}
            title="Ver valores económicos si el cargo tiene RRHH·ver"
          >
            Ver valores económicos ✓
          </span>
        </div>
      </div>
      <div style={{ ...S.card, display: "flex", alignItems: "center", gap: 16, marginBottom: 20, flexWrap: "wrap" }}>
        {(isDev || (contratos && contratos.length > 1)) && (
          <>
            <div style={{ color: col.textSecondary, fontSize: 13, whiteSpace: "nowrap" }}>Contrato:</div>
            <select style={sel({ flex: 1, maxWidth: 220, minHeight: 44, fontSize: 16 })} value={contratoPermId} onChange={e => setContratoPermId(e.target.value)}>
              <option value="">-- Contrato --</option>
              {(contratos || []).map(c => <option key={c.id} value={c.id}>{c.numero || c.id}</option>)}
            </select>
          </>
        )}
        <div style={{ color: col.textSecondary, fontSize: 13, whiteSpace: "nowrap" }}>Cargo a configurar:</div>
        <select style={sel({ flex: 1, maxWidth: 280, minHeight: 44, fontSize: 16 })} value={cargoId} onChange={e => setCargoId(e.target.value)}>
          <option value="">-- Selecciona un cargo --</option>
          {cargos.filter(c => c.nombre.toLowerCase() !== "desarrollador").map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
        {cargoId && contratoPermId && (
          <>
            <button
              type="button"
              style={{ ...S.btn("secondary", true), minHeight: 44, padding: "10px 14px", display: "inline-flex", alignItems: "center", gap: 8 }}
              onClick={() => cargarPermisos(cargoId)}
              disabled={loading || saving}
              title="Recargar matriz desde el servidor"
            >
              <RefreshCw size={16} aria-hidden />
              Actualizar
            </button>
            <button type="button" style={{ ...S.btn("primary", true), minHeight: 44, padding: "10px 14px" }} onClick={guardar} disabled={saving}>
              {saving ? "Guardando..." : "Guardar"}
            </button>
          </>
        )}
      </div>
      {cargoId && !loading && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
          {ACCIONES.map(a => (
            <span key={a} style={{ fontSize: 11, padding: "3px 10px", borderRadius: 20, background: `${accionColor[a]}18`, border: `1px solid ${accionColor[a]}44`, color: accionColor[a], fontWeight: 600, textTransform: "capitalize" }}>
              {a}
            </span>
          ))}
        </div>
      )}
      {!cargoId ? (
        <div style={S.empty}>Selecciona un cargo para configurar su control de accesos.</div>
      ) : loading ? (
        <div style={S.empty}><div style={{ color: "#00afc5" }}>Cargando permisos...</div></div>
      ) : funciones.length === 0 ? (
        <div style={S.empty}>No hay funciones registradas en el sistema.</div>
      ) : (
        <div className="cc-admin-perm-matrix" style={{ background: isDarkMode(theme) ? "#081318" : stickyBg, borderRadius: 8, border: `1px solid ${isDarkMode(theme) ? "rgba(0,175,197,0.1)" : col.borderColor}`, overflow: "hidden", display: "flex", flexDirection: "column" }}>
          <div className="cc-admin-perm-scroll">
            <div className="cc-admin-perm-grid-head" style={{ background: headBg, borderBottom: "1px solid rgba(0,175,197,0.15)", position: "sticky", top: 0, zIndex: 3 }}>
              <div className="cc-admin-perm-sticky" style={{ ...S.th(theme), padding: "12px 16px", background: headBg }}>{/* columna fija: función */}Función</div>
              {ACCIONES.map(a => (
                <div key={a} style={{ ...S.th(theme), textAlign: "center", padding: "12px 4px", color: accionColor[a] }}>{a}</div>
              ))}
              <div style={{ ...S.th(theme), textAlign: "center" }}>Todo</div>
            </div>
            {funciones.map((f, idx) => {
              const fila = permisos[f.id] || {};
              const todoActivo = ACCIONES.every(a => fila[a]);
              const rowBg = idx % 2 === 0 ? (isDarkMode(theme) ? "#081318" : stickyBg) : (isDarkMode(theme) ? "rgba(0,175,197,0.04)" : "rgba(0,119,182,0.04)");
              return (
                <div key={f.id} className="cc-admin-perm-grid-row" style={{ background: rowBg, borderBottom: "1px solid rgba(255,255,255,0.03)" }}>
                  <div className="cc-admin-perm-sticky" style={{ ...tdStyle, padding: "10px 16px", background: rowBg }}>
                    <span style={{ color: isDarkMode(theme) ? "#8acdd8" : col.textPrimary, fontSize: 13 }}>{f.nombre}</span>
                    {f.descripcion && <div style={{ fontSize: 11, color: col.textMuted, marginTop: 1 }}>{f.descripcion}</div>}
                  </div>
                  {ACCIONES.map(a => (
                    <div key={a} style={{ textAlign: "center", padding: "8px 4px" }}>
                      <div
                        role="button"
                        tabIndex={0}
                        className="cc-admin-perm-toggle"
                        onClick={() => togglePermiso(f.id, a)}
                        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") togglePermiso(f.id, a); }}
                        style={{
                          width: 22, height: 22, borderRadius: 5, margin: "0 auto", cursor: "pointer",
                          border: `1.5px solid ${fila[a] ? accionColor[a] : "rgba(255,255,255,0.1)"}`,
                          background: fila[a] ? `${accionColor[a]}22` : "transparent",
                          display: "flex", alignItems: "center", justifyContent: "center",
                          fontSize: 13, color: accionColor[a], transition: "all 0.15s",
                          boxSizing: "border-box",
                        }}
                      >
                        {fila[a] ? "✓" : ""}
                      </div>
                    </div>
                  ))}
                  <div style={{ textAlign: "center", padding: "8px 4px" }}>
                    <div
                      role="button"
                      tabIndex={0}
                      className="cc-admin-perm-toggle"
                      onClick={() => toggleFilaCompleta(f.id)}
                      title={todoActivo ? "Desactivar todos" : "Activar todos"}
                      style={{
                        width: 22, height: 22, borderRadius: 5, margin: "0 auto", cursor: "pointer",
                        border: `1.5px solid ${todoActivo ? "#00afc5" : "rgba(255,255,255,0.12)"}`,
                        background: todoActivo ? "rgba(0,175,197,0.2)" : "transparent",
                        display: "flex", alignItems: "center", justifyContent: "center",
                        fontSize: 11, color: "#00afc5", transition: "all 0.15s",
                        boxSizing: "border-box",
                      }}
                    >
                      {todoActivo ? "★" : "☆"}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── SECCIÓN PÁGINA DE INICIO (novedades) ─────────────────────────────────────
function SeccionInicioNovedades({ call, theme, token, isDeveloper, user, contratos = [] }) {
  const col = C(theme);
  const esAdminSolo = !isDeveloper && (user?.cargo_nombre || "").toLowerCase() === "administrador";
  const emptyForm = () => ({
    titulo: "",
    resumen: "",
    tipo: "actualización",
    fecha: "",
    autor: "Equipo ClaraCore",
    icono: NOVEDAD_ICONO_POR_TIPO["actualización"],
    color: "#00B4C6",
    imagen_url: "",
    alcance: "global",
    contrato_id: "",
  });
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState(null);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [mejorandoResumen, setMejorandoResumen] = useState(false);

  const cargar = useCallback(async () => {
    setLoading(true);
    try {
      const data = await call("GET", "/admin/inicio/novedades");
      setItems(Array.isArray(data) ? data : []);
    } catch (e) {
      setMsg({ type: "error", text: e.message || "No se pudieron cargar las novedades (¿tabla inicio_novedades en Supabase?)" });
    }
    setLoading(false);
  }, [call]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const abrirNueva = () => {
    setEditing("new");
    setForm(emptyForm());
    setMsg(null);
  };

  const abrirEditar = (row) => {
    setEditing(row.id);
    const tipoR = row.tipo || "actualización";
    const cid = row.contrato_id;
    setForm({
      titulo: row.titulo || "",
      resumen: row.resumen || "",
      tipo: tipoR,
      fecha: (row.fecha && String(row.fecha).slice(0, 10)) || "",
      autor: row.autor || "Equipo ClaraCore",
      icono: row.icono || NOVEDAD_ICONO_POR_TIPO[tipoR] || "📢",
      color: row.color || "#00B4C6",
      imagen_url: row.imagen_url || "",
      alcance: cid == null || cid === "" ? "global" : "contrato",
      contrato_id: cid != null && cid !== "" ? String(cid) : "",
    });
    setMsg(null);
  };

  const cerrarForm = () => {
    setEditing(null);
    setForm(emptyForm());
  };

  const guardar = async () => {
    if (!form.titulo.trim()) {
      setMsg({ type: "error", text: "El título es obligatorio." });
      return;
    }
    if (isDeveloper && form.alcance === "contrato" && !form.contrato_id) {
      setMsg({ type: "error", text: "Elige un contrato o deja la novedad como global." });
      return;
    }
    setSaving(true);
    setMsg(null);
    const payload = {
      titulo: form.titulo.trim(),
      resumen: (form.resumen || "").trim(),
      tipo: form.tipo || "actualización",
      fecha: form.fecha ? form.fecha.slice(0, 10) : null,
      autor: (form.autor || "").trim() || "Equipo ClaraCore",
      icono: (form.icono || NOVEDAD_ICONO_POR_TIPO[form.tipo] || "📢").trim() || "📢",
      color: form.color || "#00B4C6",
      imagen_url: (form.imagen_url || "").trim() || null,
    };
    if (isDeveloper) {
      if (form.alcance === "global") payload.contrato_id = null;
      else if (form.contrato_id) payload.contrato_id = parseInt(form.contrato_id, 10);
      else payload.contrato_id = null;
    }
    try {
      if (editing === "new") {
        await call("POST", "/admin/inicio/novedades", payload);
      } else {
        await call("PATCH", `/admin/inicio/novedades/${editing}`, payload);
      }
      cerrarForm();
      await cargar();
      setMsg({ type: "success", text: "Guardado correctamente." });
    } catch (e) {
      setMsg({ type: "error", text: e.message || "Error al guardar" });
    }
    setSaving(false);
  };

  const eliminar = async (id) => {
    if (!window.confirm("¿Eliminar esta novedad de la página de inicio?")) return;
    try {
      await call("DELETE", `/admin/inicio/novedades/${id}`);
      if (editing === id) cerrarForm();
      await cargar();
      setMsg({ type: "success", text: "Novedad eliminada." });
    } catch (e) {
      setMsg({ type: "error", text: e.message || "Error al eliminar" });
    }
  };

  const subirImagen = async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    try {
      const prepared = await prepararImagenParaUpload(file);
      fd.append("file", prepared);
      const res = await fetch(`${API_BASE}/admin/inicio/novedades/imagen`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const errBody = await res.json().catch(() => ({}));
      if (!res.ok) {
        const d = errBody.detail;
        throw new Error(typeof d === "string" ? d : res.statusText);
      }
      if (errBody.url) setForm((p) => ({ ...p, imagen_url: errBody.url }));
    } catch (e) {
      setMsg({ type: "error", text: e.message || "Error al subir imagen" });
    }
    ev.target.value = "";
  };

  const mejorarResumenIa = async () => {
    const borrador = (form.resumen || "").trim();
    if (!borrador) {
      setMsg({ type: "error", text: "Escribe un borrador en el resumen antes de usar la IA." });
      return;
    }
    setMejorandoResumen(true);
    setMsg(null);
    try {
      const res = await call("POST", "/admin/inicio/novedades/mejorar-texto", { texto: borrador });
      if (res.texto) setForm((p) => ({ ...p, resumen: res.texto }));
      if (res.sin_ia) {
        setMsg({
          type: "error",
          text: "El servidor no tiene ANTHROPIC_API_KEY; no se puede mejorar el texto. Revisa la configuración del backend.",
        });
      } else {
        setMsg({ type: "success", text: "Redacción actualizada. Revísala antes de guardar." });
      }
    } catch (e) {
      setMsg({ type: "error", text: e.message || "Error al mejorar el texto" });
    }
    setMejorandoResumen(false);
  };

  const fmtCreada = (iso) => formatFechaLogBogota(iso);

  const labelStyle = { fontSize: 11, color: col.textMuted, marginBottom: 4, fontWeight: 600 };
  const inputStyle = {
    width: "100%",
    padding: "8px 10px",
    borderRadius: 6,
    border: `1px solid ${col.borderColor}`,
    background: col.bgInput,
    color: col.textTable,
    fontSize: 13,
    boxSizing: "border-box",
  };

  const labelAlcance = (row) => {
    if (row.contrato_id == null || row.contrato_id === "") return "Todos los contratos";
    const c = contratos.find((x) => String(x.id) === String(row.contrato_id));
    return c ? `Contrato ${c.numero || row.contrato_id}` : `Contrato #${row.contrato_id}`;
  };

  const puedeEditarFila = (row) => {
    if (isDeveloper) return true;
    if (esAdminSolo && row.contrato_id != null) return true;
    return false;
  };

  return (
    <div>
      <div
        style={{
          marginBottom: 16,
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <span style={{ fontSize: 12, color: col.textSecondary, flex: "1 1 220px", lineHeight: 1.45 }}>
          {isDeveloper
            ? "Como Desarrollador, las novedades sin contrato se muestran en todos los contratos. El administrador del contrato publica solo para su equipo."
            : "Las novedades que crees solo las verá tu contrato. Las globales (equipo ClaraCore) las gestiona el Desarrollador."}
        </span>
        <button type="button" onClick={abrirNueva} style={{ ...S.btn("primary"), flexShrink: 0, padding: "8px 14px", fontSize: 13 }}>
          ＋ Nueva novedad
        </button>
      </div>
      {msg && (
        <div
          style={{
            ...S.alert(msg.type),
            marginBottom: 14,
          }}
        >
          {msg.text}
        </div>
      )}

      {editing !== null && (
        <div
          style={{
            background: col.bgCard,
            border: `1px solid ${col.borderColor}`,
            borderRadius: 10,
            padding: 16,
            marginBottom: 20,
          }}
        >
          <div style={{ fontWeight: 700, color: col.textPrimary, marginBottom: 12 }}>
            {editing === "new" ? "Nueva novedad" : `Editar novedad #${editing}`}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div style={{ gridColumn: "1 / -1" }}>
              <div style={labelStyle}>Título *</div>
              <input style={inputStyle} value={form.titulo} onChange={(e) => setForm((p) => ({ ...p, titulo: e.target.value }))} />
            </div>
            {isDeveloper && (
              <div style={{ gridColumn: "1 / -1" }}>
                <div style={labelStyle}>Alcance de publicación</div>
                <select
                  style={inputStyle}
                  value={form.alcance}
                  onChange={(e) => setForm((p) => ({ ...p, alcance: e.target.value, contrato_id: e.target.value === "global" ? "" : p.contrato_id }))}
                >
                  <option value="global">Todos los contratos (novedad global)</option>
                  <option value="contrato">Solo un contrato</option>
                </select>
                {form.alcance === "contrato" && (
                  <select
                    style={{ ...inputStyle, marginTop: 8 }}
                    value={form.contrato_id}
                    onChange={(e) => setForm((p) => ({ ...p, contrato_id: e.target.value }))}
                  >
                    <option value="">— Elegir contrato —</option>
                    {contratos.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.numero || c.id}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
            {!isDeveloper && esAdminSolo && user?.contrato_id && (
              <div style={{ gridColumn: "1 / -1", fontSize: 12, color: col.textSecondary, padding: "6px 0" }}>
                Se publicará para usuarios de <strong style={{ color: col.textTable }}>tu contrato asignado</strong> (administrador de contrato).
              </div>
            )}
            <div style={{ gridColumn: "1 / -1" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 4 }}>
                <div style={labelStyle}>Resumen</div>
                <button
                  type="button"
                  onClick={mejorarResumenIa}
                  disabled={mejorandoResumen}
                  style={{
                    ...S.btn("ghost"),
                    fontSize: 12,
                    padding: "6px 12px",
                    opacity: mejorandoResumen ? 0.65 : 1,
                    cursor: mejorandoResumen ? "wait" : "pointer",
                  }}
                >
                  {mejorandoResumen ? "⏳ Mejorando…" : "✨ Mejorar redacción (IA)"}
                </button>
              </div>
              <textarea
                style={{ ...inputStyle, minHeight: 96, resize: "vertical" }}
                value={form.resumen}
                onChange={(e) => setForm((p) => ({ ...p, resumen: e.target.value }))}
                placeholder="Describe el cambio o la novedad; puedes pulsar el botón de IA para pulir el texto."
              />
            </div>
            <div>
              <div style={labelStyle}>Tipo</div>
              <select
                style={inputStyle}
                value={form.tipo}
                onChange={(e) => {
                  const tipo = e.target.value;
                  setForm((p) => ({
                    ...p,
                    tipo,
                    icono: NOVEDAD_ICONO_POR_TIPO[tipo] ?? p.icono,
                  }));
                }}
              >
                {["actualización", "mejora", "corrección", "aviso"].map((x) => (
                  <option key={x} value={x}>
                    {x} {NOVEDAD_ICONO_POR_TIPO[x] ? ` ${NOVEDAD_ICONO_POR_TIPO[x]}` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div style={labelStyle}>Fecha</div>
              <input type="date" style={inputStyle} value={form.fecha} onChange={(e) => setForm((p) => ({ ...p, fecha: e.target.value }))} />
            </div>
            <div>
              <div style={labelStyle}>Autor</div>
              <input style={inputStyle} value={form.autor} onChange={(e) => setForm((p) => ({ ...p, autor: e.target.value }))} />
            </div>
            <div style={{ gridColumn: "1 / -1" }}>
              <div style={labelStyle}>
                Icono{" "}
                <span style={{ fontWeight: 400, opacity: 0.85 }}>
                  (sugerido al cambiar el tipo; elige otro del catálogo si quieres)
                </span>
              </div>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 6,
                  padding: "10px 8px",
                  borderRadius: 8,
                  border: `1px solid ${col.borderColor}`,
                  background: col.bgInput,
                  maxHeight: 140,
                  overflowY: "auto",
                }}
              >
                {NOVEDAD_ICONOS_CATALOGO.map((em) => (
                  <button
                    key={em}
                    type="button"
                    title={em}
                    onClick={() => setForm((p) => ({ ...p, icono: em }))}
                    style={{
                      fontSize: 22,
                      lineHeight: 1,
                      width: 40,
                      height: 40,
                      padding: 0,
                      cursor: "pointer",
                      border:
                        form.icono === em
                          ? "2px solid #00afc5"
                          : `1px solid ${col.borderColor}`,
                      borderRadius: 8,
                      background: form.icono === em ? "rgba(0,175,197,0.12)" : "transparent",
                    }}
                  >
                    {em}
                  </button>
                ))}
              </div>
              <div style={{ marginTop: 6, fontSize: 11, color: col.textMuted }}>
                Seleccionado: <strong style={{ color: col.textTable }}>{form.icono || "—"}</strong> · Por tipo «{form.tipo}»:{" "}
                {NOVEDAD_ICONO_POR_TIPO[form.tipo] || "—"}
              </div>
            </div>
            <div>
              <div style={labelStyle}>Color acento</div>
              <input type="color" style={{ ...inputStyle, height: 36, padding: 4 }} value={form.color} onChange={(e) => setForm((p) => ({ ...p, color: e.target.value }))} />
            </div>
            <div style={{ gridColumn: "1 / -1" }}>
              <div style={labelStyle}>Imagen de contexto (opcional)</div>
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <label style={{ ...S.btn("ghost"), cursor: "pointer", margin: 0 }}>
                  Subir imagen
                  <input type="file" accept="image/*" style={{ display: "none" }} onChange={subirImagen} />
                </label>
                {form.imagen_url ? (
                  <span style={{ fontSize: 11, color: col.textMuted, wordBreak: "break-all" }}>{form.imagen_url}</span>
                ) : null}
                {form.imagen_url ? (
                  <button type="button" style={{ ...S.btn("ghost"), fontSize: 12 }} onClick={() => setForm((p) => ({ ...p, imagen_url: "" }))}>
                    Quitar imagen
                  </button>
                ) : null}
              </div>
              {form.imagen_url ? (
                <img
                  src={form.imagen_url}
                  alt=""
                  style={{ marginTop: 8, maxWidth: 320, maxHeight: 160, objectFit: "cover", borderRadius: 8, border: `1px solid ${col.borderColor}` }}
                />
              ) : null}
            </div>
          </div>
          <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
            <button type="button" style={S.btn("primary")} disabled={saving} onClick={guardar}>
              {saving ? "Guardando…" : "Guardar"}
            </button>
            <button type="button" style={S.btn("ghost")} onClick={cerrarForm}>
              Cancelar
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div style={S.empty}>Cargando…</div>
      ) : items.length === 0 ? (
        <div style={S.empty}>No hay novedades. Crea una con el botón superior.</div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={S.table}>
            <thead>
              <tr>
                <th style={S.th(theme)}>Creada</th>
                <th style={S.th(theme)}>Fecha (aviso)</th>
                <th style={S.th(theme)}>Título</th>
                <th style={S.th(theme)}>Tipo</th>
                <th style={S.th(theme)}>Alcance</th>
                <th style={{ ...S.th(theme), textAlign: "right" }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.id}>
                  <td style={S.td(theme)}>{fmtCreada(row.created_at)}</td>
                  <td style={S.td(theme)}>{row.fecha ? String(row.fecha).slice(0, 10) : "—"}</td>
                  <td style={S.td(theme)}>{row.titulo}</td>
                  <td style={S.td(theme)}>{row.tipo}</td>
                  <td style={S.td(theme)}>{labelAlcance(row)}</td>
                  <td style={{ ...S.td(theme), textAlign: "right", whiteSpace: "nowrap" }}>
                    {puedeEditarFila(row) ? (
                      <>
                        <button type="button" style={{ ...S.btn("ghost"), fontSize: 12, padding: "4px 10px" }} onClick={() => abrirEditar(row)}>
                          Editar
                        </button>
                        <button
                          type="button"
                          style={{ ...S.btn("ghost"), fontSize: 12, padding: "4px 10px", color: "#ef4444", borderColor: "rgba(239,68,68,0.35)" }}
                          onClick={() => eliminar(row.id)}
                        >
                          Eliminar
                        </button>
                      </>
                    ) : (
                      <span style={{ fontSize: 11, color: col.textSecondary }}>Solo Desarrollador</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Licencias ClaraCAD (solo Desarrollador) ─────────────────────────────────
function formatCodigoClaraCAD(codigo) {
  const s = String(codigo || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase()
  if (s.length !== 16) return codigo || "—"
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}`
}

function SeccionLicenciasClaraCAD({ call, theme }) {
  const col = C(theme)
  const [lista, setLista] = useState([])
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState(null)
  const [correo, setCorreo] = useState("")
  const [generando, setGenerando] = useState(false)
  const [ultimoCodigo, setUltimoCodigo] = useState(null)

  const cargar = useCallback(async () => {
    setLoading(true)
    setMsg(null)
    try {
      const rows = await call("GET", "/claracad/activaciones")
      setLista(Array.isArray(rows) ? rows : [])
    } catch (e) {
      setMsg({ type: "err", text: e?.message || String(e) })
      setLista([])
    } finally {
      setLoading(false)
    }
  }, [call])

  useEffect(() => {
    void cargar()
  }, [cargar])

  const generar = async () => {
    const email = (correo || "").trim()
    if (!email || !email.includes("@")) {
      setMsg({ type: "warn", text: "Ingrese un correo válido." })
      return
    }
    setGenerando(true)
    setMsg(null)
    try {
      const j = await call("POST", "/claracad/activaciones/generar", { correo: email })
      const fmt = j?.codigo_formateado || formatCodigoClaraCAD(j?.codigo)
      setUltimoCodigo(fmt)
      setCorreo("")
      setMsg({ type: "ok", text: `Código generado: ${fmt}` })
      await cargar()
    } catch (e) {
      setMsg({ type: "err", text: e?.message || String(e) })
    } finally {
      setGenerando(false)
    }
  }

  const revocar = async (id) => {
    if (!window.confirm("¿Revocar este código de activación?")) return
    setMsg(null)
    try {
      await call("DELETE", `/claracad/activaciones/${id}`)
      setMsg({ type: "ok", text: "Código revocado." })
      await cargar()
    } catch (e) {
      setMsg({ type: "err", text: e?.message || String(e) })
    }
  }

  const estadoColor = (estado) => {
    const e = String(estado || "").toLowerCase()
    if (e === "activo") return { bg: "#10B98122", fg: "#059669" }
    if (e === "revocado") return { bg: "#EF444422", fg: "#DC2626" }
    return { bg: "#F59E0B22", fg: "#D97706" }
  }

  const thS = { textAlign: "left", fontSize: 10, color: col.textMuted, textTransform: "uppercase", padding: "8px 10px", borderBottom: `1px solid ${col.borderColor}` }
  const tdS = { fontSize: 12, padding: "8px 10px", borderBottom: `1px solid ${col.borderColor}88`, color: col.textTable, verticalAlign: "top" }

  return (
    <div style={{ padding: "8px 4px 24px", maxWidth: 1100 }}>
      <div style={{ fontWeight: 800, fontSize: "var(--cc-h3)", color: col.textPrimary, marginBottom: 4 }}>
        Licencias ClaraCAD
      </div>
      <div style={{ fontSize: 12, color: col.textMuted, marginBottom: 16, lineHeight: 1.45 }}>
        Genere códigos de activación para el instalador ClaraCAD. Cada código es de un solo uso y queda vinculado al correo del destinatario.
      </div>

      {msg && <div style={S.alert(msg.type === "ok" ? "success" : "error")}>{msg.text}</div>}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end", marginBottom: 20, padding: 16, background: col.bgCard, border: `1px solid ${col.borderColor}`, borderRadius: 10 }}>
        <div style={{ flex: "1 1 240px" }}>
          <label style={{ display: "block", fontSize: 11, color: col.textMuted, marginBottom: 4 }}>Correo destinatario</label>
          <input
            type="email"
            value={correo}
            onChange={(e) => setCorreo(e.target.value)}
            placeholder="usuario@empresa.com"
            style={{ ...S.input, minHeight: 44, fontSize: 16, padding: "10px 12px" }}
          />
        </div>
        <button type="button" onClick={() => void generar()} disabled={generando} style={{ ...S.btn("primary"), minHeight: 44 }}>
          {generando ? "Generando…" : "Generar código"}
        </button>
        <button type="button" onClick={() => void cargar()} disabled={loading} style={{ ...S.btn("ghost"), minHeight: 44 }}>
          Actualizar
        </button>
      </div>

      {ultimoCodigo && (
        <div style={{ marginBottom: 16, padding: 12, background: "#10B98118", border: "1px solid #10B98144", borderRadius: 8, fontSize: 13, color: col.textTable }}>
          Último código: <strong style={{ fontFamily: "monospace", letterSpacing: "0.08em" }}>{ultimoCodigo}</strong>
        </div>
      )}

      {loading ? (
        <div style={{ textAlign: "center", padding: 40, color: col.textMuted }}>Cargando códigos…</div>
      ) : (
        <div className="cc-admin-table-scroll" style={{ overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
          <table style={{ ...S.table, minWidth: 720 }}>
            <thead>
              <tr>
                {["Correo", "Código", "Estado", "Generado", "Activado", "IP", "Equipo", ""].map((h) => (
                  <th key={h || "acc"} style={thS}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lista.length === 0 ? (
                <tr><td colSpan={8} style={{ ...tdS, textAlign: "center", padding: 32, color: col.textMuted }}>Sin códigos generados</td></tr>
              ) : lista.map((row) => {
                const ec = estadoColor(row.estado)
                return (
                  <tr key={row.id}>
                    <td style={tdS}>{row.correo_destinatario}</td>
                    <td style={{ ...tdS, fontFamily: "monospace", letterSpacing: "0.06em" }}>
                      {row.codigo_formateado || formatCodigoClaraCAD(row.codigo)}
                    </td>
                    <td style={tdS}>
                      <span style={{ background: ec.bg, color: ec.fg, padding: "2px 8px", borderRadius: 6, fontSize: 11, fontWeight: 700 }}>
                        {row.estado}
                      </span>
                    </td>
                    <td style={{ ...tdS, fontSize: 11, color: col.textMuted }}>{row.generado_at ? formatFechaLogBogota(row.generado_at) : "—"}</td>
                    <td style={{ ...tdS, fontSize: 11, color: col.textMuted }}>{row.activado_at ? formatFechaLogBogota(row.activado_at) : "—"}</td>
                    <td style={{ ...tdS, fontSize: 11, color: col.textMuted }}>{row.ip_activacion || "—"}</td>
                    <td style={{ ...tdS, fontSize: 11, color: col.textMuted, maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis" }} title={row.equipo_info || ""}>{row.equipo_info || "—"}</td>
                    <td style={tdS}>
                      {row.estado === "pendiente" && (
                        <button type="button" onClick={() => void revocar(row.id)} style={S.btn("danger")}>Revocar</button>
                      )}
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

// ─── Diagnóstico plataforma (solo Desarrollador) ─────────────────────────────
function SeccionDiagnosticoPlataforma({ call, theme }) {
  const col = C(theme)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState(null)
  const [copiaBanner, setCopiaBanner] = useState(null)

  /** Relativo al umbral del middleware (sin guardar nada en BD). */
  const severidadLentitud = (duracionMs, umbralMs) => {
    const u = Number(umbralMs)
    const m = Number(duracionMs)
    const um = Number.isFinite(u) && u > 0 ? u : 8000
    if (!Number.isFinite(m) || m < 0) return { label: "—", bg: "#64748B", fg: "#fff" }
    const ratio = m / um
    if (ratio < 3) return { label: "Moderado", bg: "#CA8A04", fg: "#fff" }
    if (ratio < 15) return { label: "Grave", bg: "#EA580C", fg: "#fff" }
    return { label: "Crítico", bg: "#991B1B", fg: "#fff" }
  }

  const pillSeveridad = (label, bg, fg) => (
    <span
      style={{
        display: "inline-block",
        fontSize: 10,
        fontWeight: 800,
        letterSpacing: "0.04em",
        textTransform: "uppercase",
        padding: "3px 8px",
        borderRadius: 6,
        background: bg,
        color: fg,
        whiteSpace: "nowrap",
      }}
    >
      {label}
    </span>
  )

  const cargar = useCallback(async () => {
    setLoading(true)
    setErr(null)
    setCopiaBanner(null)
    try {
      const j = await call("GET", "/admin/diagnostico-plataforma")
      setData(j)
    } catch (e) {
      setErr(e?.message || String(e))
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [call])

  useEffect(() => {
    void cargar()
  }, [cargar])

  const copiarDiagnosticoPortapapeles = useCallback(async () => {
    if (!data) {
      setCopiaBanner({ variant: "warn", text: "Primero cargue el diagnóstico (Actualizar)." })
      window.setTimeout(() => setCopiaBanner(null), 6000)
      return
    }
    const txt = buildPortapapelesDiagnostico(data)
    try {
      await navigator.clipboard.writeText(txt)
      setCopiaBanner({ variant: "ok", text: "Listo: JSON copiado. Pégalo en Cursor o en el chat de soporte." })
    } catch {
      setCopiaBanner({
        variant: "err",
        text: "No se pudo usar el portapapeles. Use HTTPS o conceda permiso de portapapeles al sitio.",
      })
    }
    window.setTimeout(() => setCopiaBanner(null), 7000)
  }, [data])

  const card = (bg) => ({
    background: bg || col.bgCard,
    border: `1px solid ${col.borderColor}`,
    borderRadius: 10,
    padding: "14px 16px",
    marginBottom: 14,
  })
  const th = { textAlign: "left", fontSize: 10, color: col.textMuted, textTransform: "uppercase", padding: "6px 8px", borderBottom: `1px solid ${col.borderColor}` }
  const td = { fontSize: 12, padding: "8px", borderBottom: `1px solid ${col.borderColor}88`, color: col.textTable, verticalAlign: "top" }

  return (
    <div style={{ padding: "8px 4px 24px", maxWidth: 1100, position: "relative" }}>
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 12,
          marginBottom: 12,
          flexWrap: "wrap",
        }}
      >
        <div style={{ flex: "1 1 200px", minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: "var(--cc-h3)", color: col.textPrimary, marginBottom: 4 }}>
            Diagnóstico plataforma
          </div>
          <div style={{ fontSize: 12, color: col.textMuted, lineHeight: 1.4 }}>
            Use <strong>Copiar JSON</strong> (arriba a la derecha) y péguelo en el chat: incluye rutas lentas, errores,
            alertas y contexto del navegador, sin capturas.
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => void cargar()}
            disabled={loading}
            style={{
              background: col.textPrimary,
              color: "#fff",
              border: "none",
              borderRadius: 8,
              padding: "8px 14px",
              fontWeight: 700,
              cursor: loading ? "wait" : "pointer",
              opacity: loading ? 0.75 : 1,
            }}
          >
            {loading ? "Actualizando…" : "↻ Actualizar"}
          </button>
          <button
            type="button"
            onClick={() => void copiarDiagnosticoPortapapeles()}
            disabled={loading || !data}
            title="Copia JSON completo para pegar en Cursor o soporte (equivalente a copiar bloque de código)."
            aria-label="Copiar diagnóstico JSON al portapapeles"
            style={{
              background: col.bgInput,
              color: col.textPrimary,
              border: `2px solid ${col.borderColor}`,
              borderRadius: 8,
              padding: "8px 12px",
              fontWeight: 700,
              cursor: loading || !data ? "not-allowed" : "pointer",
              opacity: loading || !data ? 0.55 : 1,
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <span aria-hidden>⎘</span>
            Copiar JSON
          </button>
        </div>
      </div>
      {data?.generated_at && (
        <div style={{ fontSize: 12, color: col.textMuted, marginBottom: 14 }}>
          Generado: {formatFechaLogBogota(data.generated_at)} · hora Colombia (Bogotá)
        </div>
      )}
      {copiaBanner && (
        <div
          style={{
            fontSize: 13,
            fontWeight: 600,
            borderRadius: 8,
            padding: "10px 14px",
            marginBottom: 14,
            ...(copiaBanner.variant === "ok"
              ? { color: "#166534", background: "#DCFCE7", border: "1px solid #86EFAC" }
              : copiaBanner.variant === "warn"
                ? { color: "#92400E", background: "#FEF3C7", border: "1px solid #FCD34D" }
                : { color: "#991B1B", background: "#FEE2E2", border: "1px solid #FCA5A5" }),
          }}
        >
          {copiaBanner.text}
        </div>
      )}
      {err && (
        <div style={{ ...card("#FEF2F2"), color: "#B91C1C", marginBottom: 16 }}>{err}</div>
      )}
      {loading && !data && !err && (
        <div style={{ textAlign: "center", padding: 32, color: col.textMuted }}>Cargando diagnóstico…</div>
      )}
      {data && (
        <>
          <div style={{ ...card(), borderLeft: `4px solid ${data.supabase?.ok ? "#16A34A" : "#DC2626"}` }}>
            <div style={{ fontWeight: 800, color: col.textPrimary, marginBottom: 8 }}>Estado rápido</div>
            <div style={{ fontSize: 13, color: col.textTable, lineHeight: 1.5 }}>
              <strong>API (worker):</strong> {data.api_worker?.ok ? "✓ Responde" : "✗"} — {data.api_worker?.nota || ""}
              <br />
              <strong>Supabase (ping):</strong>{" "}
              {data.supabase?.ok ? `✓ ~${data.supabase.latency_ms ?? "—"} ms` : "✗ Falló"}
              {!data.supabase?.ok && data.supabase?.error && (
                <span style={{ color: "#B91C1C" }}> — {String(data.supabase.error).slice(0, 200)}</span>
              )}
              <br />
              <strong>Umbral respuesta lenta:</strong> {data.umbral_respuesta_lenta_ms ?? "—"} ms (middleware)
              <br />
              {data.version_deploy && (
                <>
                  <strong>Versión despliegue:</strong> <code style={{ fontSize: 11 }}>{data.version_deploy}</code>
                </>
              )}
            </div>
          </div>

          {data.resumen && (
            <div style={{ ...card(), borderLeft: "4px solid #6366F1" }}>
              <div style={{ fontWeight: 800, color: col.textPrimary, marginBottom: 8 }}>
                Resumen para lentitud / SICOE
              </div>
              <div style={{ fontSize: 13, color: col.textTable, lineHeight: 1.55 }}>
                <strong>Muestras:</strong>{" "}
                {data.resumen.n_respuestas_lentas_listadas ?? 0} lentos (últ.{" "}
                {data.resumen.ventana_respuestas_lentas_h ?? 48} h) ·{" "}
                {data.resumen.n_errores_sistema_listados ?? 0} errores · {data.resumen.n_alertas_listadas ?? 0}{" "}
                alertas
                <br />
                <strong>Peor duración (lentos listados):</strong>{" "}
                {data.resumen.peor_duracion_ms_respuestas_lentas != null
                  ? `${data.resumen.peor_duracion_ms_respuestas_lentas} ms`
                  : "—"}
                <br />
                <strong>IDs contrato en rutas /sicoe-obra/…</strong> (lentos + errores):{" "}
                {Array.isArray(data.resumen.sicoe_contrato_ids_en_endpoints) &&
                data.resumen.sicoe_contrato_ids_en_endpoints.length
                  ? data.resumen.sicoe_contrato_ids_en_endpoints.join(", ")
                  : "—"}
              </div>
              {Array.isArray(data.resumen.rutas_mas_repetidas_en_lentas) &&
                data.resumen.rutas_mas_repetidas_en_lentas.length > 0 && (
                  <div style={{ marginTop: 12 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: col.textMuted, marginBottom: 6 }}>
                      Rutas más repetidas en lentos (top {data.resumen.rutas_mas_repetidas_en_lentas.length})
                    </div>
                    <ol
                      style={{
                        margin: 0,
                        paddingLeft: 18,
                        fontSize: 12,
                        fontFamily: "ui-monospace, monospace",
                        color: col.textTable,
                        lineHeight: 1.5,
                      }}
                    >
                      {data.resumen.rutas_mas_repetidas_en_lentas.map((row, i) => (
                        <li key={i}>
                          ({row.veces}×) {row.ruta}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
            </div>
          )}

          <div style={card()}>
            <div style={{ fontWeight: 800, color: col.textPrimary, marginBottom: 6 }}>Auditoría por módulo (24 h)</div>
            <div style={{ fontSize: 11, color: col.textMuted, marginBottom: 10 }}>{data.auditoria_por_modulo_nota}</div>
            {(!data.auditoria_por_modulo || data.auditoria_por_modulo.length === 0) ? (
              <div style={{ color: col.textMuted, fontSize: 13 }}>Sin datos en la muestra.</div>
            ) : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                {data.auditoria_por_modulo.map((m) => (
                  <div
                    key={m.modulo}
                    style={{
                      background: col.bgInput,
                      border: `1px solid ${col.borderColor}`,
                      borderRadius: 8,
                      padding: "8px 12px",
                      minWidth: 120,
                    }}
                  >
                    <div style={{ fontSize: 11, color: col.textMuted }}>{m.modulo}</div>
                    <div style={{ fontSize: 18, fontWeight: 800, color: col.textPrimary }}>{m.eventos}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={card()}>
            <div style={{ fontWeight: 800, color: col.textPrimary, marginBottom: 8 }}>Respuestas lentas recientes (48 h)</div>
            <div style={{ fontSize: 11, color: col.textMuted, marginBottom: 8, lineHeight: 1.4 }}>
              Severidad calculada solo en pantalla respecto al umbral ({data.umbral_respuesta_lenta_ms ?? 8000} ms):{" "}
              <strong>Moderado</strong> &lt; 3× · <strong>Grave</strong> 3–15× · <strong>Crítico</strong> &gt; 15×.
            </div>
            {data.respuestas_lentas?.length ? (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr>
                      <th style={th}>Severidad</th>
                      <th style={th}>Cuándo</th>
                      <th style={th}>Endpoint</th>
                      <th style={{ ...th, textAlign: "right" }}>Ms</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.respuestas_lentas.map((r) => {
                      const sev = severidadLentitud(r.duracion_ms, data.umbral_respuesta_lenta_ms)
                      return (
                        <tr key={r.id}>
                          <td style={td}>{pillSeveridad(sev.label, sev.bg, sev.fg)}</td>
                          <td style={td}>{formatFechaLogBogota(r.created_at)}</td>
                          <td style={{ ...td, fontFamily: "monospace", fontSize: 11 }}>{r.metodo_http || ""} {r.endpoint || "—"}</td>
                          <td style={{ ...td, textAlign: "right", fontWeight: 700 }}>{r.duracion_ms ?? "—"}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ color: col.textMuted, fontSize: 13 }}>No hay registros de lentitud en la muestra.</div>
            )}
          </div>

          <div style={card()}>
            <div style={{ fontWeight: 800, color: col.textPrimary, marginBottom: 8 }}>Errores de sistema (48 h)</div>
            {data.errores_sistema?.length ? (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr>
                      <th style={th}>Severidad</th>
                      <th style={th}>Cuándo</th>
                      <th style={th}>Endpoint / módulo</th>
                      <th style={th}>Acción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.errores_sistema.map((r) => {
                      const s = String(r.severidad || "ERROR").toUpperCase()
                      const sev =
                        s === "ERROR"
                          ? { label: "Error", bg: "#991B1B", fg: "#fff" }
                          : s === "WARNING"
                            ? { label: "Advertencia", bg: "#CA8A04", fg: "#fff" }
                            : { label: s || "—", bg: "#475569", fg: "#fff" }
                      return (
                        <tr key={r.id}>
                          <td style={td}>{pillSeveridad(sev.label, sev.bg, sev.fg)}</td>
                          <td style={td}>{formatFechaLogBogota(r.created_at)}</td>
                          <td style={{ ...td, fontSize: 11 }}>
                            <div style={{ fontFamily: "monospace" }}>{r.endpoint || "—"}</div>
                            <div style={{ color: col.textMuted }}>{r.modulo || ""}</div>
                          </td>
                          <td style={td}>{r.accion || "—"}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ color: col.textMuted, fontSize: 13 }}>Sin errores de sistema recientes en la muestra.</div>
            )}
          </div>

          <div style={card()}>
            <div style={{ fontWeight: 800, color: col.textPrimary, marginBottom: 8 }}>Alertas marcadas</div>
            {data.alertas?.length ? (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr>
                      <th style={th}>Tipo</th>
                      <th style={th}>Cuándo</th>
                      <th style={th}>Módulo / acción</th>
                      <th style={th}>Usuario</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.alertas.map((r) => {
                      const s = String(r.severidad || "").toUpperCase()
                      const sev =
                        s === "ERROR"
                          ? { label: "Alerta", bg: "#B91C1C", fg: "#fff" }
                          : { label: "Alerta", bg: "#7C3AED", fg: "#fff" }
                      return (
                        <tr key={r.id}>
                          <td style={td}>{pillSeveridad(sev.label, sev.bg, sev.fg)}</td>
                          <td style={td}>{formatFechaLogBogota(r.created_at)}</td>
                          <td style={td}>
                            {r.modulo || "—"} · <strong>{r.accion || "—"}</strong>
                          </td>
                          <td style={td}>{r.usuario_nombre || "—"}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ color: col.textMuted, fontSize: 13 }}>Sin alertas recientes.</div>
            )}
          </div>

          <p style={{ fontSize: 12, color: col.textMuted, lineHeight: 1.45, marginTop: 8 }}>
            Las fechas de las tablas y «Generado» se muestran en <strong>hora Colombia</strong> (zona{" "}
            <code style={{ fontSize: 11 }}>America/Bogota</code>). Si el registro en base venía sin huso, se interpreta como{" "}
            <strong>UTC</strong> antes de convertir — coherente con cómo suele guardar Postgres.
            <br />
            Para profundidad use también «Logs del Sistema» o el monitor del proveedor (Azure, etc.).
          </p>
        </>
      )}
    </div>
  )
}

// ─── SECCIÓN 4: Reset de Claves ────────────────────────────────────────────
function SeccionResets({ call, theme }) {
  const [solicitudes, setSolicitudes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tempPasswords, setTempPasswords] = useState({});
  const [autorizandoId, setAutorizandoId] = useState(null);
  const [generandoId, setGenerandoId] = useState(null);
  const [ultimoResultado, setUltimoResultado] = useState(null); // { email, contrasena_temporal, email_enviado, email_error }
  const [msg, setMsg] = useState(null);
  const col = C(theme);
  const tdStyle = S.td(theme);

  const cargar = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try { setSolicitudes(await call("GET", "/admin/reset-requests")); }
    catch (e) { if (!silent) setMsg({ type: "error", text: e.message }); }
    finally { if (!silent) setLoading(false); }
  }, [call]);

  useEffect(() => { cargar(); }, [cargar]);

  const generar = async (id) => {
    setGenerandoId(id);
    setMsg(null);
    try {
      const data = await call("POST", "/admin/reset-password/generar", {});
      const pwd = data?.contrasena_temporal || "";
      if (!pwd) throw new Error("No se generó contraseña");
      setTempPasswords((p) => ({ ...p, [id]: pwd }));
      setMsg({ type: "success", text: "Contraseña PRO generada. Pulsa Autorizar para enviarla por correo (o déjala vacía y Autorizar genera una nueva al instante)." });
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      setGenerandoId(null);
    }
  };

  const autorizar = async (id) => {
    const temp = (tempPasswords[id] || "").trim();
    setAutorizandoId(id);
    setMsg(null);
    try {
      const payload = temp.length >= 8 ? { contrasena_temporal: temp } : {};
      const data = await call("PUT", `/admin/reset-requests/${id}/autorizar`, payload);
      const enviada = !!data?.email_enviado;
      const pwd = data?.contrasena_temporal || temp;
      setUltimoResultado({
        email: solicitudes.find((s) => s.id === id)?.email || "",
        contrasena_temporal: pwd,
        email_enviado: enviada,
        email_error: data?.email_error || null,
      });
      setMsg({
        type: enviada ? "success" : "error",
        text: enviada
          ? "Autorizado. Se envió al correo del usuario la contraseña temporal y el enlace para completar el cambio."
          : (data?.mensaje || data?.email_error || "Autorizado, pero el correo no se envió. Copia la contraseña temporal de abajo."),
      });
      setTempPasswords((p) => {
        const n = { ...p };
        delete n[id];
        return n;
      });
      cargar();
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      setAutorizandoId(null);
    }
  };

  return (
    <div>
      <p style={{ fontSize: 13, color: col.textMuted, lineHeight: 1.5, marginBottom: 14 }}>
        Al pulsar <strong>Autorizar</strong>, el sistema genera (si no hay una) una contraseña temporal segura,
        la envía por correo al usuario con un enlace que abre el popup de cambio (temporal / nueva / confirmar).
        Opcionalmente puedes previsualizar con <strong>Generar</strong> antes de autorizar.
      </p>
      {msg && <div style={S.alert(msg.type)}>{msg.text}<span onClick={() => setMsg(null)} style={{ float: "right", cursor: "pointer", opacity: 0.6 }}>✕</span></div>}
      {ultimoResultado && (
        <div style={{
          ...S.alert(ultimoResultado.email_enviado ? "success" : "error"),
          marginBottom: 12,
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
          fontSize: 13,
        }}>
          <div style={{ fontFamily: "inherit", marginBottom: 6 }}>
            Última autorización · {ultimoResultado.email || "usuario"}
            {ultimoResultado.email_enviado ? " · correo enviado" : " · correo no enviado"}
          </div>
          <div style={{ wordBreak: "break-all" }}>
            Temporal: <strong>{ultimoResultado.contrasena_temporal}</strong>
          </div>
          {ultimoResultado.email_error && (
            <div style={{ marginTop: 6, opacity: 0.85 }}>{ultimoResultado.email_error}</div>
          )}
          <span onClick={() => setUltimoResultado(null)} style={{ float: "right", cursor: "pointer", opacity: 0.6 }}>✕</span>
        </div>
      )}
      {loading ? <div style={S.empty}>Cargando...</div>
      : solicitudes.length === 0 ? (
        <div style={S.empty}><div style={{ fontSize: 32, marginBottom: 8 }}>✓</div>No hay solicitudes de reset pendientes.</div>
      ) : (
        <table style={S.table}>
          <thead><tr>{["Correo", "Fecha solicitud", "Contraseña (opcional)", "Acción"].map(h => <th key={h} style={S.th(theme)}>{h}</th>)}</tr></thead>
          <tbody>
            {solicitudes.map(s => (
              <tr key={s.id}>
                <td style={tdStyle}><div style={{ color: col.textPrimary, fontWeight: 500 }}>{s.email}</div></td>
                <td style={tdStyle}><span style={{ color: col.textSecondary }}>{new Date(s.created_at).toLocaleDateString("es-CO")}</span></td>
                <td style={tdStyle}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <input style={{ ...S.input, maxWidth: 200 }} type="text" placeholder="Vacío = auto al autorizar"
                      value={tempPasswords[s.id] || ""}
                      onChange={e => setTempPasswords(p => ({ ...p, [s.id]: e.target.value }))} />
                    <button
                      type="button"
                      style={S.btn("secondary", true)}
                      disabled={generandoId === s.id || autorizandoId === s.id}
                      onClick={() => generar(s.id)}
                    >
                      {generandoId === s.id ? "…" : "🎲 Generar"}
                    </button>
                  </div>
                </td>
                <td style={tdStyle}>
                  <button
                    type="button"
                    style={S.btn("success", true)}
                    disabled={autorizandoId === s.id || generandoId === s.id}
                    onClick={() => autorizar(s.id)}
                  >
                    {autorizandoId === s.id ? "Enviando…" : "✓ Autorizar y enviar correo"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ─── SECCIÓN 5: Contratos ──────────────────────────────────────────────────
/** Etiquetas de niveles SICOE (panel admin → configuración por contrato). */
const SICOE_NIVELES_VALIDACION_ADMIN_LABELS = {
  1: "Nivel 1",
  2: "Nivel 2",
  3: "Nivel 3",
  4: "Nivel 4",
  5: "Nivel 5",
  6: "Nivel 6",
};

/** Defaults de plataforma: nivel → rol_id (alineado con backend DEFAULT_ROLES_POR_NIVEL). */
const SICOE_DEFAULT_ROLES_POR_NIVEL = {
  1: 5, // Operativo Contratista
  2: 3, // Contratista
  3: 7, // Contratista Gerencial
  4: 2, // Interventoría
  5: 8, // Interventoría Gerencial
  6: 4, // Supervisor Externo
};

/** GET/PUT/POST de contrato con `plano_geojson` grande (decenas de MB): el timeout por defecto del panel (~48 s) corta con "signal timed out" antes de terminar. */
const CONTRATO_API_PLANO_TIMEOUT = { timeoutMs: 30 * 60 * 1000, maxRetries: 1 };

function SeccionContratos({ call, contratos, recargarContratos, onContratosMutated, perms = { crear: false, editar: false }, isDeveloper = false, token = null, theme = "dark", t = null, openContratoRequest = null, onOpenContratoHandled = null }) {
  const ENTIDADES = ["IDU", "ICCU", "ENEL", "EAB", "OTRA"];
  const FORM_VACIO = {
    numero: '', objeto: '', contratista: '', nit: '', interventoria: '',
    numero_interventoria: '',
    entidad: '', entidad_otra: '', logo_entidad: '', plano_geojson: null, centro_lat: null, centro_lng: null,
    logo_contratista: '', logo_interventoria: '', aiu: '', iva: '',
    anticipo: '', amortizacion_pct: '',
    valor_componente_ambiental: '', valor_componente_social: '', valor_componente_pmt: '', costo_directo_contrato: '',
    costos_adicionales_lista: [],
    bitacora_horario: null,
    export_palette: { ...EXPORT_PALETTE_DEFAULTS },
  };
  const [form, setForm] = useState(FORM_VACIO);
  const [editandoId, setEditandoId] = useState(null); // null = crear, number = editar
  const [modalMode, setModalMode] = useState(null); // null | 'create' | 'edit'
  const [modalInitialTab, setModalInitialTab] = useState("info");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);
  const [togglingFase, setTogglingFase] = useState(null); // id del contrato en proceso
  const [reseteandoSicoe, setReseteandoSicoe] = useState(null); // id del contrato en proceso
  const [planoArchivoLabel, setPlanoArchivoLabel] = useState(null); // nombre local o leyenda servidor
  const [pkIdsCount, setPkIdsCount] = useState(null);
  const [pkIdsSicoeRefs, setPkIdsSicoeRefs] = useState(null); // { reportes, registros, total }
  const [pkIdsReemplazoBloqueado, setPkIdsReemplazoBloqueado] = useState(false);
  const [pkCsvUploading, setPkCsvUploading] = useState(false);
  const [pkCsvPending, setPkCsvPending] = useState(null); // { file, name, filasEstimadas }
  const [pkCsvReplaceConfirm, setPkCsvReplaceConfirm] = useState(false);
  const [pkCsvResult, setPkCsvResult] = useState(null); // { type: 'success'|'error', titulo, children }
  const [pkPanoramaOpen, setPkPanoramaOpen] = useState(false);
  const [pkPanoramaData, setPkPanoramaData] = useState(null);
  const [pkPanoramaLoading, setPkPanoramaLoading] = useState(false);
  const [pkPanoramaError, setPkPanoramaError] = useState(null);
  const [pkPanoramaTitulo, setPkPanoramaTitulo] = useState("Panorama maestro PK-ID");
  const [pkPanoramaSubtitulo, setPkPanoramaSubtitulo] = useState(null);
  const [pkPanoramaModo, setPkPanoramaModo] = useState("maestro"); // maestro | comparar
  const [pkPanoramaEliminando, setPkPanoramaEliminando] = useState(false);
  const pkCsvFileInputRef = useRef(null);
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const planoFileInputRef = useRef(null);
  const [nivelesActivosEdit, setNivelesActivosEdit] = useState([1, 2, 3]);
  const [rolesPorNivelEdit, setRolesPorNivelEdit] = useState({ ...SICOE_DEFAULT_ROLES_POR_NIVEL });
  const [rolesCatalogo, setRolesCatalogo] = useState([]);
  const [vistaContratosDev, setVistaContratosDev] = useState("gestion"); // gestion | matriz-documentos

  /** Límites y centro en una pasada (sin arrays enormes). Math.min(...array) falla con muchos vértices (>~65k args). */
  function boundsDesdeGeojson(geojson) {
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    let n = 0;
    const considerar = (lng, lat) => {
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
      n += 1;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    };
    const recorrerCoords = (node) => {
      if (!Array.isArray(node)) return;
      if (typeof node[0] === "number" && typeof node[1] === "number") {
        considerar(node[0], node[1]);
        return;
      }
      for (let i = 0; i < node.length; i++) recorrerCoords(node[i]);
    };
    const walk = (geom) => {
      if (!geom || !geom.type) return;
      if (geom.type === "Feature") return walk(geom.geometry);
      if (geom.type === "FeatureCollection") {
        const feats = geom.features || [];
        for (let i = 0; i < feats.length; i++) walk(feats[i]);
        return;
      }
      if (geom.type === "GeometryCollection") {
        const geoms = geom.geometries || [];
        for (let i = 0; i < geoms.length; i++) walk(geoms[i]);
        return;
      }
      const c = geom.coordinates;
      if (c) recorrerCoords(c);
    };
    walk(geojson);
    if (!n) return null;
    return {
      minLng,
      maxLng,
      minLat,
      maxLat,
      centroLng: (minLng + maxLng) / 2,
      centroLat: (minLat + maxLat) / 2,
      vertexCount: n,
    };
  }

  async function handleLogo(campo, e) {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const dataUrl = await comprimirImagenADataUrl(file);
      setForm(f => ({ ...f, [campo]: dataUrl }));
    } catch {
      const reader = new FileReader();
      reader.onload = ev => setForm(f => ({ ...f, [campo]: ev.target.result }));
      reader.readAsDataURL(file);
    }
    e.target.value = "";
  }

  function llenarFormDesdeContrato(d) {
    if (!d || typeof d !== 'object') return;
    let costos_adicionales_lista = [];
    if (Array.isArray(d.costos_adicionales_lista) && d.costos_adicionales_lista.length) {
      costos_adicionales_lista = d.costos_adicionales_lista.map((x) => {
        const c = String(x.concepto_contractual ?? x.concepto ?? '').trim();
        let vm = x.valor_mensual;
        let tm = x.tiempo_meses;
        if ((x.valor_mensual == null || x.valor_mensual === '') && x.valor != null && x.valor !== '') {
          const tot = Number(x.valor);
          const mes = Number(x.tiempo_meses) > 0 ? Number(x.tiempo_meses) : 1;
          vm = Number.isFinite(tot) && Number.isFinite(mes) && mes > 0 ? String(tot / mes) : String(x.valor);
          tm = x.tiempo_meses != null && x.tiempo_meses !== '' ? String(x.tiempo_meses) : '1';
        }
        return {
          concepto_contractual: c,
          valor_mensual: vm != null && vm !== '' && String(vm) !== 'null' ? String(vm) : '',
          tiempo_meses: tm != null && tm !== '' && String(tm) !== 'null' ? String(tm) : '',
        };
      });
    } else if (d.costos_adicionales != null && d.costos_adicionales !== '') {
      costos_adicionales_lista = [
        { concepto_contractual: 'Importe histórico (sin desglose)', valor_mensual: String(d.costos_adicionales), tiempo_meses: '1' },
      ];
    }
    const planoParsed = (() => {
      const pg = d.plano_geojson;
      if (pg == null || pg === '') return null;
      if (typeof pg === 'string') {
        try {
          return JSON.parse(pg);
        } catch {
          return null;
        }
      }
      return pg;
    })();
    const planoLimpio = planoParsed
      ? sanitizePlanoFeatureCollection(
          planoParsed.type === 'FeatureCollection' && Array.isArray(planoParsed.features)
            ? planoParsed
            : planoParsed.type === 'Feature' && planoParsed.geometry
              ? { type: 'FeatureCollection', features: [planoParsed] }
              : { type: 'FeatureCollection', features: [] }
        )
      : null;
    setForm({
      numero: d.numero || '',
      objeto: d.objeto || '',
      contratista: d.contratista || '',
      nit: d.nit || '',
      interventoria: d.interventoria || '',
      numero_interventoria: d.numero_interventoria || d.numero_contrato_interventoria || '',
      entidad: d.entidad || '',
      entidad_otra: d.entidad_otra || '',
      logo_entidad: d.logo_entidad || '',
      plano_geojson: planoLimpio,
      centro_lat: d.centro_lat ?? null,
      centro_lng: d.centro_lng ?? null,
      logo_contratista: d.logo_contratista || '',
      logo_interventoria: d.logo_interventoria || '',
      aiu: d.aiu != null ? String(d.aiu) : '',
      iva: d.iva != null ? String(d.iva) : '',
      anticipo: d.anticipo != null ? String(d.anticipo) : '',
      amortizacion_pct: d.amortizacion_pct != null ? String(d.amortizacion_pct) : '',
      valor_componente_ambiental: d.valor_componente_ambiental != null ? String(d.valor_componente_ambiental) : '',
      valor_componente_social: d.valor_componente_social != null ? String(d.valor_componente_social) : '',
      valor_componente_pmt: d.valor_componente_pmt != null ? String(d.valor_componente_pmt) : '',
      costo_directo_contrato: d.costo_directo_contrato != null ? String(d.costo_directo_contrato) : '',
      costos_adicionales_lista,
      bitacora_horario: d.bitacora_horario || null,
      export_palette: mergeExportPalette(d.export_palette),
    });
    setPlanoArchivoLabel(planoLimpio && (planoLimpio.features || []).length ? 'Plano guardado en servidor' : null);
  }

  function quitarPlanoGeojson() {
    setForm((f) => ({ ...f, plano_geojson: null, centro_lat: null, centro_lng: null }));
    setPlanoArchivoLabel(null);
    if (planoFileInputRef.current) planoFileInputRef.current.value = '';
  }

  function abrirSelectorPlanoGeojson() {
    const el = planoFileInputRef.current;
    if (el) el.value = '';
    el?.click();
  }

  async function cargarResumenPkIds(contratoId) {
    if (!contratoId) {
      setPkIdsCount(null);
      setPkIdsSicoeRefs(null);
      setPkIdsReemplazoBloqueado(false);
      return;
    }
    try {
      const res = await call("GET", `/admin/contratos/${contratoId}/pk-ids/resumen`);
      setPkIdsCount(typeof res?.total_pk_ids === "number" ? res.total_pk_ids : null);
      setPkIdsSicoeRefs(res?.sicoe_refs ?? null);
      setPkIdsReemplazoBloqueado(Boolean(res?.reemplazo_bloqueado));
    } catch {
      setPkIdsCount(null);
      setPkIdsSicoeRefs(null);
      setPkIdsReemplazoBloqueado(false);
    }
  }

  function abrirSelectorPkCsv() {
    const el = pkCsvFileInputRef.current;
    if (el) el.value = "";
    el?.click();
  }

  async function handlePkCsvFile(e) {
    const file = e.target.files?.[0];
    if (!file || !editandoId) return;
    e.target.value = "";
    let text = "";
    try {
      text = await file.text();
    } catch {
      setMsg({ type: "error", text: "No se pudo leer el archivo CSV." });
      return;
    }
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) {
      setMsg({
        type: "error",
        text: "El archivo debe incluir encabezado y al menos una fila de datos.",
      });
      return;
    }
    const headerNorm = lines[0].toUpperCase().replace(/\s/g, "_");
    const cols = headerNorm.split(/[,;]/).map((c) => c.trim()).filter(Boolean);
    if (!cols.includes("CAPA")) {
      setMsg({
        type: "error",
        text:
          "El CSV no tiene la columna obligatoria CAPA (código PK). " +
          "Columnas esperadas: CAPA, CIV, TRAMO, INFRAESTRUCTURA, COSTADO, UBICACION, ABS_INICIO, ABS_FINAL, CALZADA.",
      });
      return;
    }
    setPkCsvPending({ file, name: file.name, filasEstimadas: Math.max(0, lines.length - 1), comparacionResumen: null, comparacionLoading: true });
    setMsg(null);
    void cargarComparacionPkCsv(file, editandoId);
  }

  async function cargarComparacionPkCsv(file, contratoId) {
    if (!file || !contratoId) return;
    try {
      const fd = new FormData();
      fd.append("archivo", file);
      const res = await fetch(`${API}/admin/contratos/${contratoId}/pk-ids/comparar-csv`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const detail = typeof data.detail === "string" ? data.detail : data.error || res.statusText;
        throw new Error(detail || "Error al comparar CSV");
      }
      setPkCsvPending((prev) =>
        prev?.file === file
          ? { ...prev, comparacionResumen: data.resumen, comparacionLoading: false, comparacionError: null }
          : prev,
      );
    } catch (err) {
      setPkCsvPending((prev) =>
        prev?.file === file
          ? { ...prev, comparacionLoading: false, comparacionError: err?.message || "No se pudo comparar el CSV." }
          : prev,
      );
    }
  }

  async function abrirPanoramaMaestroPkIds() {
    if (!editandoId) return;
    setPkPanoramaModo("maestro");
    setPkPanoramaTitulo("Panorama maestro PK-ID");
    setPkPanoramaSubtitulo("SICOE (naranja) · Presupuesto (índigo). PK sin vínculos se pueden eliminar.");
    setPkPanoramaOpen(true);
    setPkPanoramaLoading(true);
    setPkPanoramaError(null);
    setPkPanoramaData(null);
    try {
      const data = await call("GET", `/admin/contratos/${editandoId}/pk-ids/panorama`);
      setPkPanoramaData(data);
    } catch (err) {
      setPkPanoramaError(err?.message || "No se pudo cargar el panorama.");
    } finally {
      setPkPanoramaLoading(false);
    }
  }

  async function recargarPanoramaPkIds() {
    if (!editandoId || !pkPanoramaOpen) return;
    if (pkPanoramaModo === "comparar" && pkCsvPending?.file) {
      await abrirComparacionPkCsv(true);
    } else {
      await abrirPanoramaMaestroPkIds();
    }
  }

  async function abrirComparacionPkCsv(silent = false) {
    if (!pkCsvPending?.file || !editandoId) return;
    setPkPanoramaModo("comparar");
    if (!silent) {
      setPkPanoramaTitulo("Comparar CSV con maestro");
      setPkPanoramaSubtitulo(
        `Archivo: ${pkCsvPending.name} · M = maestro · C = CSV · SICOE / PPTO resaltados por color`,
      );
      setPkPanoramaOpen(true);
    }
    setPkPanoramaLoading(true);
    setPkPanoramaError(null);
    if (!silent) setPkPanoramaData(null);
    try {
      const fd = new FormData();
      fd.append("archivo", pkCsvPending.file);
      const res = await fetch(`${API}/admin/contratos/${editandoId}/pk-ids/comparar-csv`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const detail = typeof data.detail === "string" ? data.detail : data.error || res.statusText;
        throw new Error(detail || "Error al comparar CSV");
      }
      setPkPanoramaData(data);
      setPkCsvPending((prev) =>
        prev ? { ...prev, comparacionResumen: data.resumen, comparacionLoading: false, comparacionError: null } : prev,
      );
    } catch (err) {
      const msgErr = err?.message || "No se pudo comparar el CSV.";
      setPkPanoramaError(msgErr);
      if (!silent) {
        setPkCsvPending((prev) => (prev ? { ...prev, comparacionLoading: false, comparacionError: msgErr } : prev));
      }
    } finally {
      setPkPanoramaLoading(false);
    }
  }

  async function eliminarPkIdsSinUso() {
    if (!editandoId) return;
    setPkPanoramaEliminando(true);
    try {
      const data = await call("POST", `/admin/contratos/${editandoId}/pk-ids/eliminar-sin-uso`);
      setMsg({
        type: "success",
        text: data?.eliminados
          ? `${data.eliminados} PK eliminados del maestro (sin uso en SICOE ni Presupuesto).`
          : data?.mensaje || "No había PK eliminables.",
      });
      setPkIdsCount(data?.total_despues ?? pkIdsCount);
      void cargarResumenPkIds(editandoId);
      await recargarPanoramaPkIds();
    } catch (err) {
      setMsg({ type: "error", text: err?.message || "No se pudieron eliminar los PK." });
    } finally {
      setPkPanoramaEliminando(false);
    }
  }

  async function eliminarPkIdMaestro(pkMaestroId, pkCode) {
    if (!editandoId || !pkMaestroId) return;
    setPkPanoramaEliminando(true);
    try {
      await call("DELETE", `/admin/contratos/${editandoId}/pk-ids/${pkMaestroId}`);
      setMsg({ type: "success", text: `PK ${pkCode || pkMaestroId} eliminado del maestro.` });
      void cargarResumenPkIds(editandoId);
      await recargarPanoramaPkIds();
    } catch (err) {
      setMsg({ type: "error", text: err?.message || "No se pudo eliminar el PK." });
    } finally {
      setPkPanoramaEliminando(false);
    }
  }

  function cerrarPanoramaPkIds() {
    setPkPanoramaOpen(false);
    setPkPanoramaData(null);
    setPkPanoramaError(null);
    setPkPanoramaLoading(false);
    setPkPanoramaEliminando(false);
  }

  async function ejecutarImportPkCsv(modo) {
    if (!pkCsvPending?.file || !editandoId) return;
    setPkCsvReplaceConfirm(false);
    const pending = pkCsvPending;
    setPkCsvPending(null);
    setPkCsvUploading(true);
    try {
      const fd = new FormData();
      fd.append("archivo", pending.file);
      fd.append("modo", modo);
      const res = await fetch(`${API}/admin/contratos/${editandoId}/pk-ids/importar-csv`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const detail = typeof data.detail === "string" ? data.detail : data.error || res.statusText;
        throw new Error(detail || "Error al importar maestro PK-ID");
      }
      const modoLabel =
        modo === "reemplazar" ? "Reemplazo completo" : modo === "sincronizar" ? "Sincronización" : "Agregar";
      const lineas = [
        `Archivo: ${pending.name}`,
      ];
      if (modo === "sincronizar") {
        lineas.push(
          `${data.actualizados ?? 0} PK actualizados · ${data.insertados ?? 0} PK nuevos · Total en maestro: ${data.total_despues ?? "—"}`,
        );
      } else {
        lineas.push(`${data.insertados ?? 0} PK insertados · Total en maestro: ${data.total_despues ?? "—"}`);
      }
      if (modo === "agregar" && (data.omitidos_existentes ?? 0) > 0) {
        lineas.push(
          `${data.omitidos_existentes} PK omitidos (CAPA ya existe — no se revisaron otras columnas; use Sincronizar si cambió COSTADO, UBICACION, etc.)`,
        );
      }
      if (modo === "reemplazar" && (data.eliminados_previos ?? 0) > 0) {
        lineas.push(`${data.eliminados_previos} PK anteriores eliminados`);
      }
      if ((data.duplicados_capa_en_archivo ?? 0) > 0) {
        lineas.push(`${data.duplicados_capa_en_archivo} filas duplicadas en el CSV (se usó la última por CAPA)`);
      }
      setMsg({ type: "success", text: `Maestro PK-ID cargado correctamente (${modoLabel}).` });
      setPkIdsCount(data.total_despues ?? pkIdsCount);
      void cargarResumenPkIds(editandoId);
      setPkCsvResult({
        type: "success",
        titulo: "Carga exitosa",
        lineas,
        modoLabel,
      });
    } catch (err) {
      const errMsg = err?.message || "Error al cargar maestro PK-ID.";
      setMsg({ type: "error", text: errMsg });
      setPkCsvResult({
        type: "error",
        titulo: "Error al cargar maestro PK-ID",
        lineas: [errMsg],
      });
    } finally {
      setPkCsvUploading(false);
    }
  }

  function solicitarReemplazoPkCsv() {
    if (!pkCsvPending?.file) return;
    setPkCsvReplaceConfirm(true);
  }

  function handlePlanoGeojson(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setMsg({ type: "success", text: `Procesando "${file.name}" (${(file.size / (1024 * 1024)).toFixed(2)} MB)…` });
    const reader = new FileReader();
    reader.onerror = () => {
      setMsg({ type: "error", text: "No se pudo leer el archivo. Reintenta o comprueba permisos." });
    };
    reader.onload = (ev) => {
      try {
        const raw = JSON.parse(String(ev.target?.result || "{}"));
        const asFc =
          raw.type === "FeatureCollection" && Array.isArray(raw.features)
            ? raw
            : raw.type === "Feature" && raw.geometry
              ? { type: "FeatureCollection", features: [raw] }
              : null;
        if (!asFc) throw new Error("Se espera un FeatureCollection GeoJSON o una Feature.");
        const parsed = sanitizePlanoFeatureCollection(asFc);
        const b = boundsDesdeGeojson(parsed);
        if (!b) throw new Error("El archivo no contiene coordenadas válidas (GeoJSON vacío o tipos no soportados).");
        setForm((f) => ({
          ...f,
          plano_geojson: parsed,
          centro_lng: Number(b.centroLng.toFixed(6)),
          centro_lat: Number(b.centroLat.toFixed(6)),
        }));
        setPlanoArchivoLabel(file.name);
        setMsg({ type: "success", text: `Plano GeoJSON cargado (${b.vertexCount.toLocaleString()} vértices), geometría saneada para el mapa y centrado automático.` });
      } catch (err) {
        setMsg({ type: "error", text: `GeoJSON inválido: ${err.message}` });
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  async function iniciarEdicion(c, { tabInicial = "info" } = {}) {
    setEditandoId(c.id);
    setModalMode("edit");
    setModalInitialTab(tabInicial);
    let d = c;
    try {
      const detalle = await call("GET", `/contratos/${c.id}?include_plano=1`, null, CONTRATO_API_PLANO_TIMEOUT);
      d = { ...c, ...(detalle && typeof detalle === "object" ? detalle : {}) };
    } catch {
      d = c;
    }
    try {
      const nv = await call("GET", `/sicoe-obra/${c.id}/niveles-validacion`);
      const na = Array.isArray(nv?.niveles_activos) && nv.niveles_activos.length
        ? [...nv.niveles_activos]
            .map((x) => parseInt(x, 10))
            .filter((x) => Number.isFinite(x) && x >= 1 && x <= 6)
            .sort((a, b) => a - b)
        : [1, 2, 3];
      setNivelesActivosEdit(na);
      const rpm = { ...SICOE_DEFAULT_ROLES_POR_NIVEL };
      const src = nv?.roles_por_nivel && typeof nv.roles_por_nivel === "object" ? nv.roles_por_nivel : {};
      Object.entries(src).forEach(([k, v]) => {
        const nivel = parseInt(k, 10);
        const rid = parseInt(v, 10);
        if (Number.isFinite(nivel) && nivel >= 1 && nivel <= 6 && Number.isFinite(rid) && rid > 0) {
          rpm[nivel] = rid;
        }
      });
      setRolesPorNivelEdit(rpm);
    } catch {
      setNivelesActivosEdit([1, 2, 3]);
      setRolesPorNivelEdit({ ...SICOE_DEFAULT_ROLES_POR_NIVEL });
    }
    if (!d || typeof d !== "object") d = c;
    llenarFormDesdeContrato(d);
    setMsg(null);
    void cargarResumenPkIds(c.id);
  }

  useEffect(() => {
    if (!openContratoRequest?.id) return;
    const cid = Number(openContratoRequest.id);
    if (!Number.isFinite(cid)) {
      onOpenContratoHandled?.();
      return;
    }
    const c = contratos.find((x) => Number(x.id) === cid) || { id: cid };
    setVistaContratosDev("gestion");
    void iniciarEdicion(c, { tabInicial: openContratoRequest.tab || "info" });
    onOpenContratoHandled?.();
  }, [openContratoRequest]);

  useEffect(() => {
    let cancelled = false;
    call("GET", "/roles")
      .then((rows) => {
        if (!cancelled) setRolesCatalogo(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        if (!cancelled) setRolesCatalogo([]);
      });
    return () => { cancelled = true; };
  }, [call]);

  function iniciarCreacion() {
    setEditandoId(null);
    setForm(FORM_VACIO);
    setNivelesActivosEdit([1, 2, 3]);
    setRolesPorNivelEdit({ ...SICOE_DEFAULT_ROLES_POR_NIVEL });
    setPlanoArchivoLabel(null);
    if (planoFileInputRef.current) planoFileInputRef.current.value = "";
    setModalMode("create");
    setModalInitialTab("info");
    setMsg(null);
  }

  function cancelarEdicion() {
    setEditandoId(null);
    setPkCsvPending(null);
    setPkCsvReplaceConfirm(false);
    setPkCsvResult(null);
    cerrarPanoramaPkIds();
    setPkIdsCount(null);
    setPkIdsSicoeRefs(null);
    setPkIdsReemplazoBloqueado(false);
    setModalMode(null);
    setForm(FORM_VACIO);
    setNivelesActivosEdit([1, 2, 3]);
    setRolesPorNivelEdit({ ...SICOE_DEFAULT_ROLES_POR_NIVEL });
    setPlanoArchivoLabel(null);
    if (planoFileInputRef.current) planoFileInputRef.current.value = "";
    setMsg(null);
  }

  async function toggleFase(c) {
    const nuevaFase = (c.fase || 'PRESUPUESTO') === 'PRESUPUESTO' ? 'LIQUIDACION' : 'PRESUPUESTO';
    if (!window.confirm(`¿Cambiar el contrato "${c.numero}" a fase ${nuevaFase}?\n\n${nuevaFase === 'LIQUIDACION' ? 'Activará el tab de Análisis de Liquidación en el Dashboard.' : 'Desactivará el tab de Análisis de Liquidación.'}`)) return;
    setTogglingFase(c.id);
    try {
      await call("PUT", `/contratos/${c.id}`, { fase: nuevaFase });
      setMsg({ type: 'success', text: `Contrato "${c.numero}" cambiado a fase ${nuevaFase}` });
      recargarContratos();
    } catch (e) {
      setMsg({ type: 'error', text: e.message || 'Error al cambiar fase' });
    } finally { setTogglingFase(null); }
  }

  async function resetSicoeContadores(c) {
    const ok = window.confirm(
      `¿Resetear contadores SICOE del contrato "${c.numero}"?\n\n` +
      `• Activa numeración desde 1 (solo este contrato).\n` +
      `• Renumera reportes y registros existentes del 1 en adelante.\n` +
      `• Sincroniza los contadores internos para que el siguiente reporte/registro sea consecutivo.\n\n` +
      `No elimina datos de obra; solo corrige la numeración.`
    );
    if (!ok) return;
    setReseteandoSicoe(c.id);
    try {
      const res = await call("POST", `/admin/contratos/${c.id}/reset-sicoe-contadores`, { renumerar_existentes: true });
      setMsg({
        type: 'success',
        text: `Contadores SICOE reseteados en "${c.numero}". `
          + `Reportes: ${res.reportes_renumerados ?? 0} (máx. #${res.max_numero_reporte ?? 0}, siguiente #${res.siguiente_numero_reporte ?? 1}). `
          + `Registros: ${res.registros_renumerados ?? 0} (máx. #${res.max_numero_registro ?? 0}, siguiente #${res.siguiente_numero_registro ?? 1}).`,
      });
      recargarContratos();
    } catch (e) {
      setMsg({ type: 'error', text: e.message || 'Error al resetear contadores SICOE' });
    } finally {
      setReseteandoSicoe(null);
    }
  }

  function _numONull(s) {
    if (s === '' || s == null) return null;
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : null;
  }

  async function handleGuardar() {
    if (!form.numero || !form.contratista) { setMsg({ type: 'error', text: 'Número y contratista son obligatorios' }); return; }
    if (!form.entidad) { setMsg({ type: 'error', text: 'La entidad es obligatoria' }); return; }
    if (form.entidad === "OTRA" && !form.entidad_otra?.trim()) { setMsg({ type: 'error', text: 'Debes indicar cuál es la otra entidad' }); return; }
    if (editandoId) {
      const naSel = (nivelesActivosEdit || [])
        .map((x) => parseInt(x, 10))
        .filter((x) => Number.isFinite(x) && x >= 1 && x <= 6);
      const naUniq = [...new Set(naSel)].sort((a, b) => a - b);
      if (naUniq.length < 2) {
        setMsg({ type: 'error', text: 'Debe seleccionar al menos 2 niveles de validación.' });
        return;
      }
    }
    setSaving(true); setMsg(null);
    try {
      const costos_adicionales_lista = (form.costos_adicionales_lista || [])
        .map((row) => ({
          concepto_contractual: (row.concepto_contractual || '').trim(),
          valor_mensual: _numONull(row.valor_mensual),
          tiempo_meses: _numONull(row.tiempo_meses),
        }))
        .filter((row) => row.concepto_contractual);
      const payload = { ...form,
        aiu: _numONull(form.aiu),
        iva: _numONull(form.iva),
        anticipo: _numONull(form.anticipo),
        amortizacion_pct: _numONull(form.amortizacion_pct),
        valor_componente_ambiental: _numONull(form.valor_componente_ambiental),
        valor_componente_social: _numONull(form.valor_componente_social),
        valor_componente_pmt: _numONull(form.valor_componente_pmt),
        costo_directo_contrato: _numONull(form.costo_directo_contrato),
        costos_adicionales_lista,
      };
      delete payload.costos_adicionales;
      if (editandoId) {
        await call("PUT", `/contratos/${editandoId}`, payload, CONTRATO_API_PLANO_TIMEOUT);
        clearContratoPlanoGeojsonCache(editandoId);
        const naPut = [...new Set(
          (nivelesActivosEdit || [])
            .map((x) => parseInt(x, 10))
            .filter((x) => Number.isFinite(x) && x >= 1 && x <= 6),
        )].sort((a, b) => a - b);
        const rolesPut = {};
        const rpmSrc = rolesPorNivelEdit || {};
        naPut.forEach((n) => {
          const rid = parseInt(rpmSrc[n] ?? SICOE_DEFAULT_ROLES_POR_NIVEL[n], 10);
          rolesPut[String(n)] = Number.isFinite(rid) && rid > 0 ? rid : SICOE_DEFAULT_ROLES_POR_NIVEL[n];
        });
        const rolesUniq = Object.values(rolesPut);
        if (new Set(rolesUniq).size !== rolesUniq.length) {
          setMsg({ type: "error", text: "Cada nivel activo debe tener un rol distinto." });
          setSaving(false);
          return;
        }
        await call("PUT", `/sicoe-obra/${editandoId}/niveles-validacion`, {
          niveles_activos: naPut,
          roles_por_nivel: rolesPut,
        });
        setMsg({ type: 'success', text: 'Contrato actualizado correctamente' });
        try {
          const fresh = await call("GET", `/contratos/${editandoId}?include_plano=1`, null, CONTRATO_API_PLANO_TIMEOUT);
          llenarFormDesdeContrato(fresh);
        } catch {
          llenarFormDesdeContrato({
            ...form,
            aiu: payload.aiu,
            iva: payload.iva,
            anticipo: payload.anticipo,
            amortizacion_pct: payload.amortizacion_pct,
            valor_componente_ambiental: payload.valor_componente_ambiental,
            valor_componente_social: payload.valor_componente_social,
            valor_componente_pmt: payload.valor_componente_pmt,
            costo_directo_contrato: payload.costo_directo_contrato,
            costos_adicionales_lista: payload.costos_adicionales_lista,
          });
        }
        /* Sigue en modo edición: no vaciar el formulario (era la causa de “no guarda”). */
      } else {
        await call("POST", "/contratos", payload, CONTRATO_API_PLANO_TIMEOUT);
        setMsg({ type: 'success', text: 'Contrato creado correctamente' });
        setForm(FORM_VACIO);
        setEditandoId(null);
        setModalMode(null);
        setPlanoArchivoLabel(null);
        if (planoFileInputRef.current) planoFileInputRef.current.value = "";
      }
      recargarContratos();
      onContratosMutated?.();
    } catch (e) {
      setMsg({ type: 'error', text: e.message || 'Error al guardar contrato' });
    } finally { setSaving(false); }
  }

  useEffect(() => {
    const token = import.meta.env.VITE_MAPBOX_TOKEN;

    const destruirMapaPreview = () => {
      if (mapRef.current) {
        try {
          mapRef.current.remove();
        } catch {
          /* ignore */
        }
        mapRef.current = null;
      }
    };

    if (!form.plano_geojson || !token) {
      destruirMapaPreview();
      return;
    }

    if (!mapContainerRef.current) {
      destruirMapaPreview();
      return;
    }

    let plano = form.plano_geojson;
    if (typeof plano === "string") {
      try {
        plano = JSON.parse(plano);
      } catch {
        destruirMapaPreview();
        return;
      }
    }

    mapboxgl.accessToken = token;
    const mapStyle = mapboxStyleForTheme(theme);
    if (mapRef.current && mapRef.current._contratoMapStyle !== mapStyle) {
      destruirMapaPreview();
    }
    if (!mapRef.current) {
      mapRef.current = new mapboxgl.Map({
        container: mapContainerRef.current,
        style: mapStyle,
        center: [form.centro_lng || -74.08175, form.centro_lat || 4.60971],
        zoom: 11,
      });
      mapRef.current._contratoMapStyle = mapStyle;
      mapRef.current.addControl(new mapboxgl.NavigationControl(), "top-right");
      addMapboxGeolocateControl(mapRef.current);
    }

    const map = mapRef.current;
    const sourceId = "contrato-plano-source";
    const fillId = "contrato-plano-fill";
    const lineId = "contrato-plano-line";
    const labelId = "contrato-plano-labels";

    const renderPlano = () => {
      if (!map.getSource(sourceId)) {
        map.addSource(sourceId, { type: "geojson", data: plano });
        map.addLayer({ id: fillId, type: "fill", source: sourceId, paint: { "fill-color": "#00afc5", "fill-opacity": 0.18, "fill-antialias": true } });
        map.addLayer({ id: lineId, type: "line", source: sourceId, paint: { "line-color": "#00afc5", "line-width": 3 } });
        map.addLayer({
          id: labelId,
          type: "symbol",
          source: sourceId,
          filter: [">", ["length", ["to-string", ["coalesce", ["get", "etiqueta"], ["to-string", ["get", "pk_id"]], ["to-string", ["get", "PK_ID"]], ""]]], 0],
          layout: {
            "text-field": ["to-string", ["coalesce", ["get", "etiqueta"], ["get", "pk_id"], ["get", "PK_ID"], ""]],
            "text-size": 10,
            "text-anchor": "center",
            "text-allow-overlap": false,
            "text-ignore-placement": false,
          },
          paint: {
            "text-color": "#ffffff",
            "text-halo-color": "rgba(0,0,0,0.75)",
            "text-halo-width": 1.2,
          },
        });
      } else {
        map.getSource(sourceId).setData(plano);
      }

      const b = boundsDesdeGeojson(plano);
      if (b) {
        map.fitBounds(
          [[b.minLng, b.minLat], [b.maxLng, b.maxLat]],
          { padding: 40, maxZoom: 17, duration: 320 }
        );
        const clng = form.centro_lng;
        const clat = form.centro_lat;
        if (Number.isFinite(clng) && Number.isFinite(clat)) {
          map.once("idle", () => {
            const z = map.getZoom();
            map.easeTo({ center: [clng, clat], zoom: z, duration: 280 });
          });
        }
      }
    };

    if (map.isStyleLoaded()) renderPlano();
    else map.once("load", renderPlano);

    return () => {
      map.off("load", renderPlano);
    };
  }, [form.plano_geojson, form.centro_lng, form.centro_lat, theme]);

  useEffect(() => () => {
    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }
  }, []);

  const _fmtCOP0 = (n) => {
    if (n == null || n === '' || !Number.isFinite(Number(n))) return '—';
    return formatCOP(n);
  };

  function tasaYmontosResumenListado(c) {
    if (!c || typeof c !== 'object') return null;
    const partes = [];
    if (c.aiu != null && c.aiu !== '' && !Number.isNaN(Number(c.aiu))) {
      partes.push(`AIU ${(Number(c.aiu) * 100).toFixed(4).replace(/\.?0+$/, '')}%`);
    }
    if (c.iva != null && c.iva !== '' && !Number.isNaN(Number(c.iva))) {
      partes.push(`IVA ${(Number(c.iva) * 100).toFixed(2).replace(/\.?0+$/, '')}%`);
    }
    const cop = (v) => (v != null && v !== '' && !Number.isNaN(Number(v)) ? formatCOP(v) : null);
    if (c.costo_directo_contrato != null && c.costo_directo_contrato !== '') { const t = cop(c.costo_directo_contrato); if (t) partes.push(`CD contrato: ${t}`); }
    if (c.valor_componente_ambiental != null && c.valor_componente_ambiental !== '') { const t = cop(c.valor_componente_ambiental); if (t) partes.push(`A: ${t}`); }
    if (c.valor_componente_social != null && c.valor_componente_social !== '') { const t = cop(c.valor_componente_social); if (t) partes.push(`S: ${t}`); }
    if (c.valor_componente_pmt != null && c.valor_componente_pmt !== '') { const t = cop(c.valor_componente_pmt); if (t) partes.push(`PMT: ${t}`); }
    if (c.costos_adicionales != null && c.costos_adicionales !== '') { const t = cop(c.costos_adicionales); if (t) partes.push(`Adic. (otros, suma): ${t}`); }
    if (!partes.length) return null;
    return partes.join(' · ');
  }

  async function abrirContratoDesdeMatriz(contratoId) {
    const c = contratos.find((x) => Number(x.id) === Number(contratoId));
    if (!c) {
      setMsg({ type: "error", text: "Contrato no encontrado en la lista cargada." });
      return;
    }
    setVistaContratosDev("gestion");
    await iniciarEdicion(c, { tabInicial: "licencia" });
    setMsg({ type: "success", text: `Contrato ${c.numero} abierto en pestaña «Contrato de licenciamiento».` });
  }

  const col = C(t || theme);
  const tok = tFrom(theme, t);
  const sheet = useMemo(() => topoSheetStyles(tFrom(theme, t)), [theme, t]);
  const cardListBg = tok.bgCard;
  const cardListBorder = tok.border;
  const cardListHighlight = isDarkMode(theme)
    ? "rgba(0,175,197,0.08)"
    : isRestMode(theme)
      ? "rgba(14,116,144,0.1)"
      : "rgba(0,119,182,0.08)";

  const btnSheet = (opts = {}) => ({
    background: opts.bg || "transparent",
    border: `1px solid ${opts.border || sheet.border}`,
    borderRadius: 4,
    padding: "4px 8px",
    color: opts.color || tok.primary,
    fontSize: "var(--cc-caption)",
    fontWeight: opts.bold ? 700 : 500,
    cursor: opts.disabled ? "wait" : "pointer",
    whiteSpace: "nowrap",
    fontFamily: "inherit",
    opacity: opts.disabled ? 0.65 : 1,
    lineHeight: 1.2,
  });

  return (
    <div style={{ padding: "var(--cc-space-4, 16px)", fontSize: "var(--cc-body)" }}>
      {isDeveloper && (
        <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
          {[
            { id: "gestion", label: "Gestión de contratos" },
            { id: "matriz-documentos", label: "Control documentos contractuales" },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setVistaContratosDev(opt.id)}
              style={{
                background: vistaContratosDev === opt.id ? cardListHighlight : "transparent",
                border: `1px solid ${vistaContratosDev === opt.id ? `${tok.primary}88` : sheet.border}`,
                borderRadius: 4,
                padding: "6px 12px",
                color: vistaContratosDev === opt.id ? tok.primary : tok.textMuted,
                fontSize: "var(--cc-caption)",
                fontWeight: vistaContratosDev === opt.id ? 800 : 500,
                cursor: "pointer",
                textTransform: "uppercase",
                letterSpacing: "0.03em",
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}

      {isDeveloper && vistaContratosDev === "matriz-documentos" ? (
        <ContratoDocumentosMatriz
          call={call}
          token={token}
          contratos={contratos}
          theme={theme}
          t={t}
          onIrAContrato={(id) => void abrirContratoDesdeMatriz(id)}
        />
      ) : (
      <>
      {msg && !modalMode && (
        <div style={{ background: msg.type === "error" ? (isDarkMode(theme) ? "#2a0a0a" : "#FEE2E2") : (isDarkMode(theme) ? "#0a2a1a" : "#ECFDF5"), color: msg.type === "error" ? (isDarkMode(theme) ? "#f87171" : "#DC2626") : "var(--cc-color-success)", borderRadius: 4, padding: "8px 12px", fontSize: "var(--cc-body)", marginBottom: 12, border: `1px solid ${sheet.border}` }}>
          {msg.text}
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, flexWrap: "wrap", gap: 10 }}>
        <div style={{ fontSize: "var(--cc-title)", fontWeight: 800, color: tok.primary }}>📋 Contratos registrados</div>
        {perms?.crear && (
          <button
            type="button"
            onClick={iniciarCreacion}
            style={btnSheet({ bg: cardListHighlight, border: `${tok.primary}88`, color: tok.primary, bold: true })}
          >
            ➕ Nuevo contrato
          </button>
        )}
      </div>

      <div style={{ ...sheet.sheetWrap, maxHeight: "min(72vh, 720px)" }} className="cc-admin-table-scroll">
        <table style={{ ...sheet.sheetTable, tableLayout: "auto", minWidth: 960 }}>
          <thead>
            <tr>
              {["Número", "Contratista", "Entidad", "Interventoría", "Fase", "Financiero", "Logos", "Acciones"].map((h) => (
                <th key={h} style={sheet.th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {contratos.length === 0 ? (
              <tr>
                <td colSpan={8} style={{ ...sheet.td, color: tok.textMuted, textAlign: "center", padding: 16 }}>
                  No hay contratos registrados
                </td>
              </tr>
            ) : contratos.map((c) => {
              const resumenCtz = tasaYmontosResumenListado(c);
              const cardSelected = modalMode === "edit" && editandoId === c.id;
              const faseLiq = (c.fase || "PRESUPUESTO") === "LIQUIDACION";
              const entidadTxt = c.entidad === "OTRA" ? (c.entidad_otra || "OTRA") : (c.entidad || "—");
              return (
                <tr
                  key={c.id}
                  style={{ background: cardSelected ? cardListHighlight : undefined, cursor: perms?.editar ? "pointer" : "default" }}
                  onClick={perms?.editar ? () => void iniciarEdicion(c) : undefined}
                >
                  <td style={{ ...sheet.td, fontWeight: 800, color: tok.primary, whiteSpace: "nowrap" }}>{c.numero || "—"}</td>
                  <td style={sheet.td}>{c.contratista || "—"}</td>
                  <td style={sheet.td}>{entidadTxt}</td>
                  <td style={sheet.td}>{c.interventoria || "—"}</td>
                  <td style={sheet.td}>
                    {perms?.editar ? (
                      <div style={{ display: "inline-flex", border: `1px solid ${sheet.border}`, borderRadius: 4, overflow: "hidden" }} onClick={(e) => e.stopPropagation()}>
                        {["PRESUPUESTO", "LIQUIDACION"].map((fase) => {
                          const activo = (c.fase || "PRESUPUESTO") === fase;
                          const colFase = fase === "LIQUIDACION" ? "#F59E0B" : tok.primary;
                          return (
                            <button
                              key={fase}
                              type="button"
                              disabled={activo || togglingFase === c.id}
                              onClick={() => toggleFase(c)}
                              style={{
                                background: activo ? `${colFase}22` : "transparent",
                                color: activo ? colFase : tok.textMuted,
                                border: "none",
                                borderRight: fase === "PRESUPUESTO" ? `1px solid ${sheet.border}` : "none",
                                padding: "4px 8px",
                                fontSize: "var(--cc-caption)",
                                fontWeight: activo ? 800 : 400,
                                cursor: activo ? "default" : "pointer",
                                whiteSpace: "nowrap",
                                fontFamily: "inherit",
                              }}
                            >
                              {fase === "PRESUPUESTO" ? "📋 Presupuesto" : "⚖️ Liquidación"}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <span style={{ fontWeight: 700, color: faseLiq ? "#F59E0B" : tok.primary, fontSize: "var(--cc-caption)" }}>
                        {faseLiq ? "⚖️ LIQUIDACIÓN" : "📋 PRESUPUESTO"}
                      </span>
                    )}
                  </td>
                  <td style={{ ...sheet.td, fontSize: "var(--cc-caption)", color: tok.textMuted, maxWidth: 280 }} title={resumenCtz || undefined}>
                    {resumenCtz || "—"}
                  </td>
                  <td style={sheet.td}>
                    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                      {c.logo_entidad && <img key={`le-${c.id}`} src={c.logo_entidad} alt="" style={{ height: 22, borderRadius: 2, background: "#fff", padding: 1, border: `1px solid ${sheet.border}` }} />}
                      {c.logo_contratista && <img key={`lc-${c.id}`} src={c.logo_contratista} alt="" style={{ height: 22, borderRadius: 2, background: "#fff", padding: 1, border: `1px solid ${sheet.border}` }} />}
                      {c.logo_interventoria && <img key={`li-${c.id}`} src={c.logo_interventoria} alt="" style={{ height: 22, borderRadius: 2, background: "#fff", padding: 1, border: `1px solid ${sheet.border}` }} />}
                      {!c.logo_entidad && !c.logo_contratista && !c.logo_interventoria ? "—" : null}
                    </div>
                  </td>
                  <td style={sheet.td} onClick={(e) => e.stopPropagation()}>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                      {perms?.editar && (
                        <button
                          type="button"
                          disabled={reseteandoSicoe === c.id}
                          onClick={() => resetSicoeContadores(c)}
                          title="Numeración SICOE desde 1 y sincronización de contadores"
                          style={btnSheet({ border: "rgba(245,158,11,0.45)", color: "#F59E0B", disabled: reseteandoSicoe === c.id })}
                        >
                          {reseteandoSicoe === c.id ? "⏳…" : "🔢 Reset SICOE"}
                        </button>
                      )}
                      {perms?.editar && (
                        <button type="button" onClick={() => void iniciarEdicion(c)} style={btnSheet({ border: `${tok.primary}55`, color: tok.primary })}>
                          ✏️ Abrir
                        </button>
                      )}
                      {perms?.eliminar && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!window.confirm(`¿Eliminar contrato ${c.numero}? Esta acción no se puede deshacer.`)) return;
                            try {
                              await call("DELETE", `/contratos/${c.id}`);
                              clearContratoPlanoGeojsonCache(c.id);
                              recargarContratos();
                            } catch (e) { setMsg({ type: "error", text: e.message }); }
                          }}
                          style={btnSheet({ border: "rgba(239,68,68,0.35)", color: "#ef4444" })}
                        >
                          🗑
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ContratoEditModal
        open={!!modalMode}
        mode={modalMode === "create" ? "create" : "edit"}
        contratoId={editandoId}
        contratoNumero={form.numero || contratos.find((c) => c.id === editandoId)?.numero}
        isDeveloper={isDeveloper}
        onClose={cancelarEdicion}
        onGuardar={() => void handleGuardar()}
        saving={saving}
        msg={modalMode ? msg : null}
        form={form}
        setForm={setForm}
        nivelesActivosEdit={nivelesActivosEdit}
        setNivelesActivosEdit={setNivelesActivosEdit}
        rolesPorNivelEdit={rolesPorNivelEdit}
        setRolesPorNivelEdit={setRolesPorNivelEdit}
        rolesCatalogo={rolesCatalogo}
        planoArchivoLabel={planoArchivoLabel}
        planoFileInputRef={planoFileInputRef}
        mapContainerRef={mapContainerRef}
        handleLogo={handleLogo}
        handlePlanoGeojson={handlePlanoGeojson}
        abrirSelectorPlanoGeojson={abrirSelectorPlanoGeojson}
        quitarPlanoGeojson={quitarPlanoGeojson}
        pkIdsCount={pkIdsCount}
        pkIdsSicoeRefs={pkIdsSicoeRefs}
        pkIdsReemplazoBloqueado={pkIdsReemplazoBloqueado}
        pkCsvUploading={pkCsvUploading}
        pkCsvPending={pkCsvPending}
        pkCsvReplaceConfirm={pkCsvReplaceConfirm}
        pkCsvResult={pkCsvResult}
        pkCsvFileInputRef={pkCsvFileInputRef}
        abrirSelectorPkCsv={abrirSelectorPkCsv}
        handlePkCsvFile={handlePkCsvFile}
        onPkCsvModoAgregar={() => void ejecutarImportPkCsv("agregar")}
        onPkCsvModoSincronizar={() => void ejecutarImportPkCsv("sincronizar")}
        onPkCsvModoReemplazar={solicitarReemplazoPkCsv}
        onPkCsvReplaceConfirm={() => void ejecutarImportPkCsv("reemplazar")}
        onPkCsvReplaceCancel={() => setPkCsvReplaceConfirm(false)}
        onPkCsvCancelPending={() => setPkCsvPending(null)}
        onPkCsvResultClose={() => setPkCsvResult(null)}
        onAbrirPanoramaMaestroPkIds={() => void abrirPanoramaMaestroPkIds()}
        onAbrirComparacionPkCsv={() => void abrirComparacionPkCsv()}
        pkPanoramaOpen={pkPanoramaOpen}
        pkPanoramaData={pkPanoramaData}
        pkPanoramaLoading={pkPanoramaLoading}
        pkPanoramaError={pkPanoramaError}
        pkPanoramaTitulo={pkPanoramaTitulo}
        pkPanoramaSubtitulo={pkPanoramaSubtitulo}
        onCerrarPanoramaPkIds={cerrarPanoramaPkIds}
        onEliminarPkIdsSinUso={() => eliminarPkIdsSinUso()}
        onEliminarPkIdMaestro={(id, code) => eliminarPkIdMaestro(id, code)}
        onRecargarPanoramaPkIds={() => recargarPanoramaPkIds()}
        pkPanoramaEliminando={pkPanoramaEliminando}
        editandoContratoId={editandoId}
        ENTIDADES={ENTIDADES}
        nivelesLabels={SICOE_NIVELES_VALIDACION_ADMIN_LABELS}
        perms={perms}
        numONull={_numONull}
        call={call}
        token={token}
        theme={theme}
        t={t}
        initialTab={modalInitialTab}
      />
      </>
      )}
    </div>
  );
}



const MODAL_AGRUPADOR_ANCHO_CREAR = 1196; // 920px + 30%
const LISTADO_PRECIOS_PAGE = 100;

/** Un solo tip de descripción activo en el modal agrupador (evita duplicados / tips pegados en iPad). */
let _agrupadorDescTipCloser = null;

function cerrarAgrupadorDescTipActivo() {
  if (typeof _agrupadorDescTipCloser === "function") {
    try { _agrupadorDescTipCloser(); } catch { /* ignore */ }
  }
  _agrupadorDescTipCloser = null;
  // Oculta también el tip global por si quedó un title residual encima.
  const globalTip = typeof document !== "undefined" ? document.getElementById("cc-title-tooltip") : null;
  if (globalTip) {
    globalTip.style.display = "none";
    globalTip.innerHTML = "";
    globalTip.setAttribute("aria-hidden", "true");
  }
}

/** Preferir costado de la fila para no tapar la lista del agrupador. */
function placeAgrupadorDescTip(anchorRect, tipSize, viewport) {
  const gap = 10;
  const pad = 10;
  const vw = viewport.width;
  const vh = viewport.height;
  const tw = tipSize.width;
  const th = tipSize.height;
  let left = anchorRect.right + gap;
  let top = Math.min(Math.max(pad, anchorRect.top), Math.max(pad, vh - pad - th));
  if (left + tw > vw - pad) {
    left = anchorRect.left - tw - gap;
  }
  if (left < pad) {
    // Viewport estrecho: arriba o abajo, sin centrar sobre la fila.
    left = Math.min(Math.max(pad, anchorRect.left), Math.max(pad, vw - pad - tw));
    top = anchorRect.top - th - gap;
    if (top < pad) top = anchorRect.bottom + gap;
  }
  left = Math.min(Math.max(pad, left), Math.max(pad, vw - pad - tw));
  top = Math.min(Math.max(pad, top), Math.max(pad, vh - pad - th));
  return { left, top };
}

function agrupadorPointerEsFino() {
  try {
    return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  } catch {
    return true;
  }
}

/**
 * Fila del modal agrupador: tip único con descripción si el texto está truncado (hasta 2 líneas).
 * - Escritorio: hover / mouseleave.
 * - Táctil: long-press en la descripción; se cierra al tocar fuera, scroll, seleccionar o repetir.
 * - El primer toque corto en la fila no abre tip (permite seleccionar).
 */
function FilaTooltipDescripcionTruncada({
  descripcion,
  rowStyle,
  theme,
  children,
  onActivate,
  tipId,
}) {
  const rowRef = useRef(null);
  const descRef = useRef(null);
  const tipMeasureRef = useRef(null);
  const timerRef = useRef(null);
  const longPressRef = useRef(null);
  const tipOpenRef = useRef(false);
  const [tip, setTip] = useState(null);
  void theme;

  const tipKey = tipId != null ? String(tipId) : "row";

  const limpiarTimers = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (longPressRef.current) {
      clearTimeout(longPressRef.current);
      longPressRef.current = null;
    }
  }, []);

  const ocultarTipPropio = useCallback(() => {
    limpiarTimers();
    const estabaAbierto = tipOpenRef.current;
    tipOpenRef.current = false;
    setTip(null);
    if (estabaAbierto) _agrupadorDescTipCloser = null;
  }, [limpiarTimers]);

  useEffect(() => () => {
    limpiarTimers();
    if (tipOpenRef.current) {
      tipOpenRef.current = false;
      _agrupadorDescTipCloser = null;
    }
  }, [limpiarTimers]);

  const estaTruncada = useCallback(() => {
    const el = descRef.current;
    if (!el) return false;
    return el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
  }, []);

  const colocarTip = useCallback((txt) => {
    const anchor = descRef.current || rowRef.current;
    if (!anchor || !txt) return;
    const probe = tipMeasureRef.current;
    let tw = Math.min(360, window.innerWidth - 24);
    let th = 72;
    if (probe) {
      const r = probe.getBoundingClientRect();
      if (r.width > 0) tw = r.width;
      if (r.height > 0) th = r.height;
    }
    const pos = placeAgrupadorDescTip(
      anchor.getBoundingClientRect(),
      { width: tw, height: th },
      { width: window.innerWidth, height: window.innerHeight },
    );
    const variant = txt.length > CC_TOOLTIP_HELP_CHARS || txt.includes("\n") ? "help" : "short";
    setTip({ text: txt, left: pos.left, top: pos.top, variant });
  }, []);

  const mostrarTooltip = useCallback(() => {
    const txt = (descripcion || "").trim();
    if (!txt || !estaTruncada()) return;
    cerrarAgrupadorDescTipActivo();
    tipOpenRef.current = true;
    _agrupadorDescTipCloser = () => {
      tipOpenRef.current = false;
      setTip(null);
    };
    const variant = txt.length > CC_TOOLTIP_HELP_CHARS || txt.includes("\n") ? "help" : "short";
    setTip({ text: txt, left: -9999, top: -9999, variant, measuring: true });
  }, [descripcion, estaTruncada]);

  useEffect(() => {
    if (!tip?.measuring || !tip.text) return undefined;
    const txt = tip.text;
    const id = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!tipOpenRef.current) return;
        colocarTip(txt);
      });
    });
    return () => cancelAnimationFrame(id);
  }, [tip?.measuring, tip?.text, colocarTip]);

  const onMouseEnter = () => {
    if (!agrupadorPointerEsFino()) return;
    limpiarTimers();
    timerRef.current = setTimeout(mostrarTooltip, 280);
  };

  const onMouseLeave = () => {
    if (!agrupadorPointerEsFino()) return;
    ocultarTipPropio();
  };

  const onDescPointerDown = (e) => {
    if (e.pointerType !== "touch" && e.pointerType !== "pen") return;
    limpiarTimers();
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    longPressRef.current = setTimeout(() => {
      longPressRef.current = null;
      mostrarTooltip();
    }, 420);
    const cancelLongPress = (ev) => {
      if (ev.pointerId !== pointerId) return;
      if (longPressRef.current) {
        const dx = Math.abs(ev.clientX - startX);
        const dy = Math.abs(ev.clientY - startY);
        if (dx > 10 || dy > 10) {
          clearTimeout(longPressRef.current);
          longPressRef.current = null;
        }
      }
    };
    const endLongPress = (ev) => {
      if (ev.pointerId !== pointerId) return;
      if (longPressRef.current) {
        clearTimeout(longPressRef.current);
        longPressRef.current = null;
      }
      window.removeEventListener("pointermove", cancelLongPress);
      window.removeEventListener("pointerup", endLongPress);
      window.removeEventListener("pointercancel", endLongPress);
    };
    window.addEventListener("pointermove", cancelLongPress);
    window.addEventListener("pointerup", endLongPress);
    window.addEventListener("pointercancel", endLongPress);
  };

  const onDescClick = (e) => {
    // Toggle tip en táctil si ya estaba abierto (mismo ítem otra vez).
    if (agrupadorPointerEsFino()) return;
    if (tipOpenRef.current && tip) {
      e.preventDefault();
      e.stopPropagation();
      ocultarTipPropio();
      _agrupadorDescTipCloser = null;
    }
  };

  useEffect(() => {
    if (!tip || tip.measuring) return undefined;
    const onPointerDownDoc = (e) => {
      const row = rowRef.current;
      if (row && (row === e.target || row.contains(e.target))) return;
      ocultarTipPropio();
      _agrupadorDescTipCloser = null;
    };
    const onScroll = () => {
      ocultarTipPropio();
      _agrupadorDescTipCloser = null;
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        ocultarTipPropio();
        _agrupadorDescTipCloser = null;
      }
    };
    document.addEventListener("pointerdown", onPointerDownDoc, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDownDoc, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
      document.removeEventListener("keydown", onKey);
    };
  }, [tip, ocultarTipPropio]);

  const handleActivate = (e) => {
    if (!onActivate) return;
    // No activar si el click fue en un control accionable.
    if (e?.target?.closest?.("button, a, input, select, [data-cc-tip-action]")) return;
    cerrarAgrupadorDescTipActivo();
    onActivate(e);
  };

  const tipEl = tip && String(tip.text || "").trim() ? (
    <div
      ref={tipMeasureRef}
      data-cc-agrupador-desc-tip={tipKey}
      style={{
        position: "fixed",
        left: tip.left,
        top: tip.top,
        zIndex: 2147483001,
        maxWidth: Math.min(360, window.innerWidth - 24),
        pointerEvents: "none",
        visibility: tip.measuring ? "hidden" : "visible",
      }}
    >
      <CcTipChrome variant={tip.variant === "help" ? "help" : "short"}>
        {tip.text}
      </CcTipChrome>
    </div>
  ) : null;

  return (
    <>
      <div
        ref={rowRef}
        style={rowStyle}
        data-cc-agrupador-item-row={tipKey}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        onClick={handleActivate}
      >
        {typeof children === "function"
          ? children(descRef, { onDescPointerDown, onDescClick })
          : children}
      </div>
      {tipEl && createPortal(tipEl, document.body)}
    </>
  );
}


// ─── SECCIÓN 6: Listado de Precios ────────────────────────────────────────
function SeccionListadoPrecios({ call, user, perms, theme, modoCantidad = "calculadas", modoVista = "lista", onModoVistaChange }) {
  const contratoId = user?.contrato_id;
  const [items,            setItems]            = useState([]);
  const [agrupadores,      setAgrupadores]      = useState([]);
  const [cantidades,       setCantidades]       = useState([]);
  const [sinAgruparCount,  setSinAgruparCount]  = useState(0);
  const [totalPreciosCount, setTotalPreciosCount] = useState(null);
  const [cargandoResto,    setCargandoResto]    = useState(false);
  const [loading,          setLoading]          = useState(false);
  const contratoCargaGenRef = useRef(0);
  const [msg,              setMsg]              = useState(null);
  const [popup,            setPopup]            = useState(null);
  const [popupOriginal,    setPopupOriginal]    = useState(null);
  const [popupAgrupadorIds, setPopupAgrupadorIds] = useState([]);
  const [popupAgrupadorIdsIniciales, setPopupAgrupadorIdsIniciales] = useState([]);
  const [showAgrupadorPicker, setShowAgrupadorPicker] = useState(false);
  const [stats,            setStats]            = useState(null);
  const [statsLoading,     setStatsLoading]     = useState(false);
  const [saving,           setSaving]           = useState(false);
  const [recalculando,     setRecalculando]     = useState(false);
  const [recalcMsg,        setRecalcMsg]        = useState(null);
  const [metaImpacto,      setMetaImpacto]      = useState(null);
  const [metaImpactoLoading, setMetaImpactoLoading] = useState(false);
  const [showCrear,        setShowCrear]        = useState(false);
  const [crearForm,        setCrearForm]        = useState({ capitulo:"",item_numero:"",descripcion:"",unidad:"",competencia:"",tipo_precio:"",precio_unitario:"",especificacion_tecnica:"",acta_fijacion:"",acta_modificatoria:"",observaciones:"",tipo_calculo:"",agrupador_id:"" });
  const [creating,         setCreating]         = useState(false);
  const [showAgrupador,    setShowAgrupador]    = useState(null);
  const [agrupadorForm,    setAgrupadorForm]    = useState({ capitulo:"", nombre:"" });
  const [agrupadorItemsSel,setAgrupadorItemsSel]= useState([]);
  const [agrupadorBusqueda,setAgrupadorBusqueda]= useState("");
  const [agrupadorSaving,  setAgrupadorSaving]  = useState(false);
  const [eliminarAgConfirm, setEliminarAgConfirm] = useState(null);
  const [eliminarAgPreview, setEliminarAgPreview] = useState(null);
  const [eliminandoAg,      setEliminandoAg]      = useState(false);
  const [usoLoadingId,      setUsoLoadingId]      = useState(null);
  const [eliminarPrecioConfirm, setEliminarPrecioConfirm] = useState(null);
  const [eliminarPrecioBloqueo, setEliminarPrecioBloqueo] = useState(null);
  const [eliminandoPrecio,  setEliminandoPrecio]  = useState(false);
  const [agDropdown,        setAgDropdown]        = useState(null);
  const [reasignandoAg,     setReasignandoAg]     = useState(false);
  const [uModoCustomC,     setUModoCustomC]     = useState(false);
  const [uModoCustomP,     setUModoCustomP]     = useState(false);
  const [uCustomC,         setUCustomC]         = useState("");
  const [uCustomP,         setUCustomP]         = useState("");
  const [capModoCustomP,   setCapModoCustomP]   = useState(false);
  const [capCustomP,       setCapCustomP]       = useState("");
  const [capModoCustomC,   setCapModoCustomC]   = useState(false);
  const [capCustomC,       setCapCustomC]       = useState("");
  const [filtroTexto,      setFiltroTexto]      = useState("");
  const [filtroCapitulo,   setFiltroCapitulo]   = useState("");
  const [filtroEstado,     setFiltroEstado]     = useState("");

  const col    = C(theme);
  const tdStyle = S.td(theme);
  const itemRowTd = { ...tdStyle, fontSize: "var(--cc-caption)" };
  const tTok   = tFrom(theme);

  const UNIDADES    = ["CM","GL","HORA","KG","KM-CARRIL","LT","M","M2","M3","M3-KM","ML","TON","TRAMO","UN","UN/ME","UND"];

  const fmt     = (v) => v != null ? `$${Math.round(Number(v)).toLocaleString("es-CO")}` : "—";
  const cmpNatural = (a, b) => {
    const num = s => parseFloat((s||"").match(/^(\d+(\.\d+)?)/)?.[1] ?? "9999");
    const na = num(a), nb = num(b);
    if (na !== nb) return na - nb;
    return (a||"").localeCompare(b||"", "es");
  };
  const cmpItemNumero = (a, b) =>
    (a || "").localeCompare(b || "", "es", { numeric: true, sensitivity: "base" });
  const itemsOrdenados = [...items].sort((a, b) => {
    const cc = cmpNatural(a.capitulo, b.capitulo);
    if (cc !== 0) return cc;
    const ck = (a.competencia||"").localeCompare(b.competencia||"", "es");
    if (ck !== 0) return ck;
    return cmpItemNumero(a.item_numero, b.item_numero);
  });
  const itemsFiltrados = itemsOrdenados.filter(i => {
    if (filtroTexto    && !((i.descripcion||"")+" "+(i.item_numero||"")).toLowerCase().includes(filtroTexto.toLowerCase())) return false;
    if (filtroCapitulo && (i.capitulo||"") !== filtroCapitulo) return false;
    if (filtroEstado   && (i.estado_precio||"Pendiente") !== filtroEstado) return false;
    return true;
  });
  const capitulosUnicos = [...new Set([
    ...items.map(i => i.capitulo),
    ...agrupadores.map(a => a.capitulo),
  ].filter(Boolean))].sort(cmpNatural);
  const fmtCant = (v) => v != null ? Number(v).toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—";

  const cantidadesById = useMemo(() => {
    const m = {};
    for (const c of cantidades) m[c.item_id] = c;
    return m;
  }, [cantidades]);

  const esModoAprobadas = modoCantidad === "aprobadas";
  const esVistaWbs = modoVista === "wbs";

  const cantidadItem = (item) => {
    const c = cantidadesById[item.id];
    if (!c) return 0;
    return esModoAprobadas ? (c.cant_aprobada ?? 0) : (c.cant_calculada ?? 0);
  };
  const valorTotalItem = (item) => {
    const c = cantidadesById[item.id];
    if (!c) return 0;
    return esModoAprobadas ? (c.valor_aprobado ?? 0) : (c.valor_calculado ?? 0);
  };
  const deltaCantItem = (item) => cantidadesById[item.id]?.delta_cantidad ?? 0;

  const sumHijos = (hijos, fn) => hijos.reduce((s, i) => s + (Number(fn(i)) || 0), 0);

  const headersTabla = useMemo(() => {
    const base = ["Capítulo / Agrupador", "Competencia", "Ítem", "Descripción", "Unidad", "Valor Unitario"];
    const extra = esModoAprobadas
      ? ["Cantidad", "Valor Total", "Delta"]
      : ["Cantidad", "Valor Total"];
    const cols = [...base, ...extra, "Estado / WBS"];
    if (perms?.eliminar) cols.push("");
    return cols;
  }, [esModoAprobadas, perms?.eliminar]);
  const numColsTabla = headersTabla.length;

  const CeldaCantidad = ({ item }) => (
    <td style={{ ...itemRowTd, textAlign: "right", color: col.textSecondary }}>
      {fmtCant(cantidadItem(item))}
    </td>
  );
  const CeldaValorTotal = ({ item }) => (
    <td style={{ ...itemRowTd, textAlign: "right", color: "#22c55e", fontWeight: 600 }}>
      {fmt(valorTotalItem(item))}
    </td>
  );
  const CeldaDelta = ({ item }) => {
    const d = deltaCantItem(item);
    const color = d > 0 ? "#f59e0b" : d < 0 ? "#3b82f6" : col.textMuted;
    return (
      <td style={{ ...itemRowTd, textAlign: "right", color, fontWeight: d !== 0 ? 600 : 400 }}>
        {d === 0 ? "—" : fmtCant(d)}
      </td>
    );
  };

  const agrupadoresPorCapitulo = useMemo(() => {
    const map = {};
    for (const ag of agrupadores) {
      const esTx = Boolean(ag.es_transversal) || String(ag.codigo_wbs || "").toUpperCase().startsWith("T.");
      const cap = esTx ? "Transversales" : (ag.capitulo || "");
      if (!map[cap]) map[cap] = [];
      map[cap].push({ ...ag, es_transversal: esTx, capitulo: cap });
    }
    Object.values(map).forEach(list =>
      list.sort((a, b) =>
        cmpNatural(a.codigo_wbs || "", b.codigo_wbs || "")
        || (a.orden ?? 0) - (b.orden ?? 0)
        || cmpNatural(a.nombre, b.nombre),
      ),
    );
    return map;
  }, [agrupadores]);

  const agrupadorById = useMemo(() => {
    const m = {};
    for (const ag of agrupadores) {
      m[ag.id] = ag;
      const n = Number(ag.id);
      if (!Number.isNaN(n)) m[n] = ag;
    }
    return m;
  }, [agrupadores]);

  const treeCapitulos = useMemo(() => {
    // Solo capítulos con agrupadores (orden natural); Transversales al final.
    const capsCapitulo = [
      ...new Set(
        agrupadores
          .filter(a => !(a.es_transversal || String(a.codigo_wbs || "").toUpperCase().startsWith("T.")))
          .map(a => a.capitulo || "")
          .filter(Boolean),
      ),
    ].sort(cmpNatural);
    const hayTx = agrupadores.some(
      a => a.es_transversal || String(a.codigo_wbs || "").toUpperCase().startsWith("T.") || a.capitulo === "Transversales",
    );
    return hayTx ? [...capsCapitulo, "Transversales"] : capsCapitulo;
  }, [agrupadores]);

  const capitulosVistaLista = useMemo(() =>
    [...new Set(itemsFiltrados.map(i => i.capitulo || "").filter(Boolean))].sort(cmpNatural),
  [itemsFiltrados]);

  const abrirAgrupadorModal = (mode, data = null) => {
    if (mode === "edit" && data) {
      // Fuente de verdad: item_ids del bridge N:N (aunque el ítem aún no esté
      // en la página cargada). Fallback legado solo si no viene item_ids.
      let assignedIds;
      if (Array.isArray(data.item_ids)) {
        assignedIds = data.item_ids.map(Number).filter(id => Number.isFinite(id));
      } else {
        assignedIds = items
          .filter(i => i.agrupador_id != null && String(i.agrupador_id) === String(data.id))
          .map(i => i.id);
      }
      const esTx = Boolean(data.es_transversal)
        || String(data.codigo_wbs || "").toUpperCase().startsWith("T.")
        || data.capitulo === "Transversales";
      // Capítulos reales para el selector (no el sentinel Transversales)
      const capBrowse = esTx
        ? (capitulosUnicos[0] || "")
        : (data.capitulo || "");
      setAgrupadorForm({
        capitulo: capBrowse,
        nombre: data.nombre || "",
      });
      setAgrupadorItemsSel(assignedIds);
      setAgrupadorBusqueda("");
      setShowAgrupador({
        mode: "edit",
        id: data.id,
        codigo_wbs: data.codigo_wbs || "",
        es_transversal: esTx,
        item_ids_iniciales: assignedIds.map(Number),
      });
    } else {
      setAgrupadorForm({
        capitulo: data?.capitulo || filtroCapitulo || capitulosUnicos[0] || "",
        nombre: "",
      });
      setAgrupadorItemsSel([]);
      setAgrupadorBusqueda("");
      setShowAgrupador({ mode: "create" });
    }
  };

  const itemsById = useMemo(() => {
    const m = {};
    for (const it of items) {
      m[it.id] = it;
      m[String(it.id)] = it;
    }
    return m;
  }, [items]);

  const itemsSeleccionadosAgrupador = useMemo(() =>
    agrupadorItemsSel
      .map(id => {
        const known = itemsById[id] || itemsById[String(id)];
        if (known) return known;
        // Ítem en el bridge pero aún no paginado en `items`: stub para no vaciar el modal.
        return {
          id,
          item_numero: String(id),
          descripcion: "Ítem pendiente de cargar en la vista",
          unidad: "—",
          precio_unitario: null,
          capitulo: agrupadorForm.capitulo || "",
          _stub: true,
        };
      })
      .sort((a, b) => cmpItemNumero(a.item_numero, b.item_numero)),
  [agrupadorItemsSel, itemsById, agrupadorForm.capitulo]);

  const totalSeleccionadosAgrupador = useMemo(() =>
    itemsSeleccionadosAgrupador.reduce((s, i) => s + (Number(i.precio_unitario) || 0), 0),
  [itemsSeleccionadosAgrupador]);

  const capituloDesdeSeleccion = useMemo(() => {
    const caps = [...new Set(itemsSeleccionadosAgrupador.map(i => (i.capitulo || "").trim()).filter(Boolean))];
    return caps.length === 1 ? caps[0] : caps.length > 1 ? "__mixto__" : "";
  }, [itemsSeleccionadosAgrupador]);

  const busquedaAgrupadorActiva = Boolean(agrupadorBusqueda.trim());

  const listaPanelIzquierdo = useMemo(() => {
    const q = agrupadorBusqueda.trim().toLowerCase();
    if (q) {
      return items
        .filter(i => {
          const haystack = `${i.item_numero || ""} ${i.descripcion || ""} ${i.capitulo || ""}`.toLowerCase();
          return haystack.includes(q);
        })
        .sort((a, b) => {
          const cc = cmpNatural(a.capitulo, b.capitulo);
          if (cc !== 0) return cc;
          return cmpItemNumero(a.item_numero, b.item_numero);
        });
    }
    // Capítulos reales del listado (no el sentinel «Transversales»)
    const cap = agrupadorForm.capitulo || "";
    if (!cap || cap === "Transversales") return [];
    return items
      .filter(i => (i.capitulo || "") === cap)
      .sort((a, b) => cmpItemNumero(a.item_numero, b.item_numero));
  }, [items, agrupadorBusqueda, agrupadorForm.capitulo]);

  const agrupadorItemsSelSet = useMemo(
    () => new Set(agrupadorItemsSel.map(id => String(id))),
    [agrupadorItemsSel],
  );

  const intentarAgregarItemAgrupador = (item) => {
    cerrarAgrupadorDescTipActivo();
    if (!item || agrupadorItemsSelSet.has(String(item.id))) return;
    // N:N: un ítem puede pertenecer a varios agrupadores; se agrega sin reasignar.
    setAgrupadorItemsSel(prev => [...prev, item.id]);
  };

  /** Otros agrupadores del ítem (capítulo o transversal), excluyendo el que se edita. */
  const otrosAgrupadoresDeItem = (item) => {
    if (!item) return [];
    const editAgId = showAgrupador?.mode === "edit" ? showAgrupador.id : null;
    const out = [];
    for (const ag of agrupadores) {
      if (editAgId != null && String(ag.id) === String(editAgId)) continue;
      const ids = Array.isArray(ag.item_ids) ? ag.item_ids.map(String) : null;
      const pertenece = ids
        ? ids.includes(String(item.id))
        : item.agrupador_id != null && String(item.agrupador_id) === String(ag.id);
      if (pertenece) out.push(ag);
    }
    return out;
  };

  /** Ítems del listado que no pertenecen a ningún agrupador (bridge N:N). */
  const idsEnAlgunAgrupador = useMemo(() => {
    const s = new Set();
    for (const ag of agrupadores) {
      if (Array.isArray(ag.item_ids)) {
        for (const id of ag.item_ids) s.add(String(id));
      }
    }
    return s;
  }, [agrupadores]);

  const itemsSinAgrupadorTodos = useMemo(() => {
    const hasBridge = agrupadores.some(a => Array.isArray(a.item_ids));
    return itemsFiltrados
      .filter(i => {
        if (hasBridge || idsEnAlgunAgrupador.size > 0) {
          return !idsEnAlgunAgrupador.has(String(i.id));
        }
        const agId = i.agrupador_id;
        return agId == null || agId === "";
      })
      .sort((a, b) => {
        const cc = cmpNatural(a.capitulo, b.capitulo);
        if (cc !== 0) return cc;
        return cmpItemNumero(a.item_numero, b.item_numero);
      });
  }, [itemsFiltrados, idsEnAlgunAgrupador, agrupadores]);

  const quitarItemAgrupador = (itemId) => {
    cerrarAgrupadorDescTipActivo();
    setAgrupadorItemsSel(prev => prev.filter(id => String(id) !== String(itemId)));
  };

  const seraTransversal = capituloDesdeSeleccion === "__mixto__";
  const puedeCrearAgrupador = Boolean(
    agrupadorForm.nombre?.trim() &&
    agrupadorItemsSel.length > 0 &&
    capituloDesdeSeleccion
  );

  const puedeGuardarAgrupadorEdit = Boolean(
    agrupadorForm.nombre?.trim() &&
    agrupadorItemsSel.length > 0
  );

  const cerrarAgrupadorModal = () => {
    cerrarAgrupadorDescTipActivo();
    setShowAgrupador(null);
    setAgrupadorItemsSel([]);
    setAgrupadorForm({ capitulo: "", nombre: "" });
    setAgrupadorBusqueda("");
    setAgrupadorSaving(false);
  };

  const guardarAgrupador = async () => {
    if (agrupadorSaving) return;
    if (showAgrupador?.mode === "edit") {
      if (!puedeGuardarAgrupadorEdit) {
        setMsg({ type: "error", text: "Indique nombre y al menos un ítem asignado." });
        return;
      }
      const agId = showAgrupador.id;
      const idsSel = new Set(agrupadorItemsSel.map(id => String(id)));
      const prevIdsArr = Array.isArray(showAgrupador.item_ids_iniciales)
        ? showAgrupador.item_ids_iniciales.map(Number)
        : (agrupadores.find(a => String(a.id) === String(agId))?.item_ids || []).map(Number);
      const quitarIds = prevIdsArr.filter(id => !idsSel.has(String(id)));
      let liberarLineas = false;
      if (quitarIds.length > 0) {
        try {
          const prev = await call(
            "POST",
            `/listado-precios/agrupadores/${agId}/preview-quitar-items`,
            { item_ids: quitarIds },
          );
          const nLineas = Number(prev?.lineas) || 0;
          if (nLineas > 0) {
            const ok = window.confirm(
              `Al quitar ${quitarIds.length} ítem(s) se liberarán ${nLineas} línea(s) programada(s) en versiones en borrador. ¿Continuar?`,
            );
            if (!ok) return;
            liberarLineas = true;
          }
        } catch {
          /* si falla el preview, igual permite guardar sin liberar */
        }
      }
      setAgrupadorSaving(true);
      try {
        const res = await call("PUT", `/listado-precios/agrupadores/${agId}`, {
          nombre: agrupadorForm.nombre.trim(),
          item_ids: agrupadorItemsSel,
          liberar_lineas_borrador: liberarLineas,
        });
        const nLib = Number(res.lineas_liberadas) || 0;
        setMsg({
          type: "success",
          text: nLib > 0
            ? `✅ Agrupador actualizado (${res.items_asignados ?? agrupadorItemsSel.length} ítem(s); ${nLib} línea(s) liberada(s) en borrador).`
            : `✅ Agrupador "${agrupadorForm.nombre.trim()}" actualizado con ${res.items_asignados ?? agrupadorItemsSel.length} ítem(s).`,
        });
        const sumaPrecios = items
          .filter(i => idsSel.has(String(i.id)))
          .reduce((s, i) => s + (Number(i.precio_unitario) || 0), 0);
        const prevIds = new Set(prevIdsArr.map(String));
        let sinDelta = 0;
        for (const id of prevIds) {
          if (!idsSel.has(id)) {
            // Solo cuenta como «sin agrupador» si no queda en ningún otro AG
            const quedaEnOtro = agrupadores.some(a =>
              String(a.id) !== String(agId)
              && Array.isArray(a.item_ids)
              && a.item_ids.map(String).includes(id),
            );
            if (!quedaEnOtro) sinDelta += 1;
          }
        }
        for (const id of idsSel) {
          if (!prevIds.has(id) && !idsEnAlgunAgrupador.has(id)) sinDelta -= 1;
        }
        const esTx = Boolean(res.es_transversal) || String(res.codigo_wbs || "").toUpperCase().startsWith("T.");
        setAgrupadores(prev => prev.map(a => (
          String(a.id) === String(agId)
            ? {
              ...a,
              nombre: agrupadorForm.nombre.trim(),
              capitulo: res.capitulo || (esTx ? "Transversales" : a.capitulo),
              codigo_wbs: res.codigo_wbs || a.codigo_wbs,
              es_transversal: esTx,
              items_total: res.items_asignados ?? idsSel.size,
              items_count: res.items_asignados ?? idsSel.size,
              item_ids: agrupadorItemsSel.map(Number),
              precio_unitario_suma_hijos: sumaPrecios,
            }
            : a
        )));
        // N:N: marcar primario solo si el ítem no tenía agrupador; limpiar primario si se quitó y era este AG.
        setItems(prev => prev.map(i => {
          const sid = String(i.id);
          if (idsSel.has(sid) && !i.agrupador_id) return { ...i, agrupador_id: agId };
          if (!idsSel.has(sid) && String(i.agrupador_id) === String(agId)) {
            return { ...i, agrupador_id: null };
          }
          return i;
        }));
        if (sinDelta !== 0) setSinAgruparCount(prev => Math.max(0, prev + sinDelta));
        cerrarAgrupadorModal();
      } catch (e) {
        setMsg({ type: "error", text: e.message });
      } finally {
        setAgrupadorSaving(false);
      }
      return;
    }
    if (!puedeCrearAgrupador) return;
    setAgrupadorSaving(true);
    try {
      const capPayload = seraTransversal ? "Transversales" : capituloDesdeSeleccion;
      const res = await call("POST", `/listado-precios/${contratoId}/agrupadores`, {
        capitulo: capPayload,
        nombre: agrupadorForm.nombre.trim(),
        item_ids: agrupadorItemsSel,
      });
      const cod = res.codigo_wbs || "WBS";
      const esTx = Boolean(res.es_transversal) || String(cod).toUpperCase().startsWith("T.");
      setMsg({
        type: "success",
        text: esTx
          ? `✅ Agrupador transversal "${agrupadorForm.nombre.trim()}" creado como ${cod} con ${res.items_asignados ?? agrupadorItemsSel.length} ítem(s).`
          : `✅ Agrupador "${agrupadorForm.nombre.trim()}" creado como ${cod} con ${res.items_asignados ?? agrupadorItemsSel.length} ítem(s).`,
      });
      const agId = res.id;
      const idsSel = new Set(agrupadorItemsSel.map(id => String(id)));
      const sumaPrecios = items
        .filter(i => idsSel.has(String(i.id)))
        .reduce((s, i) => s + (Number(i.precio_unitario) || 0), 0);
      if (agId) {
        const agIdStr = String(agId);
        setAgrupadores(prev => {
          const nuevo = {
            ...res,
            capitulo: esTx ? "Transversales" : capituloDesdeSeleccion,
            es_transversal: esTx,
            nombre: agrupadorForm.nombre.trim(),
            items_total: res.items_asignados ?? idsSel.size,
            items_count: res.items_asignados ?? idsSel.size,
            item_ids: agrupadorItemsSel.map(Number),
            precio_unitario_suma_hijos: sumaPrecios,
          };
          return prev.some(a => String(a.id) === agIdStr)
            ? prev.map(a => (String(a.id) === agIdStr ? { ...a, ...nuevo } : a))
            : [...prev, nuevo];
        });
        setItems(prev => prev.map(i => (
          idsSel.has(String(i.id)) && !i.agrupador_id ? { ...i, agrupador_id: agId } : i
        )));
        setSinAgruparCount(prev => Math.max(0, prev - [...idsSel].filter(id => {
          const it = items.find(x => String(x.id) === id);
          return it && !it.agrupador_id;
        }).length));
      }
      onModoVistaChange?.("wbs");
      cerrarAgrupadorModal();
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      setAgrupadorSaving(false);
    }
  };

  const agrupadoresDelCapitulo = (cap) => agrupadoresPorCapitulo[cap] || [];

  const normAgId = (v) => (v == null || v === "" ? null : Number(v));

  const itemsDeAgrupador = (agId) => {
    const ag = agrupadorById[agId] || agrupadorById[Number(agId)];
    const bridgeIds = Array.isArray(ag?.item_ids)
      ? new Set(ag.item_ids.map(String))
      : null;
    return itemsFiltrados
      .filter(i => bridgeIds
        ? bridgeIds.has(String(i.id))
        : normAgId(i.agrupador_id) === normAgId(agId))
      .sort((a, b) => {
        const ck = (a.competencia || "").localeCompare(b.competencia || "", "es");
        if (ck !== 0) return ck;
        return cmpItemNumero(a.item_numero, b.item_numero);
      });
  };

  const itemsSinAgruparCap = (cap) =>
    itemsSinAgrupadorTodos.filter(i => (i.capitulo || "") === cap);

  const hayContenidoCapitulo = (cap) => {
    // «Sin agrupador» ya no vive dentro de cada capítulo; solo AGs del bloque.
    if (cap === "Transversales") {
      const ags = agrupadoresDelCapitulo(cap);
      return ags.length > 0;
    }
    const ags = agrupadoresDelCapitulo(cap);
    if (ags.some(ag => {
      const n = Array.isArray(ag.item_ids) ? ag.item_ids.length : itemsDeAgrupador(ag.id).length;
      return n > 0 || (!filtroTexto && !filtroEstado);
    })) return true;
    if (!filtroTexto && !filtroEstado && ags.length > 0) return true;
    return false;
  };

  // ── Carga (primera página al instante; resto en segundo plano) ─────────────
  const cargarRestoEnSegundoPlano = useCallback(async (gen, desde, total) => {
    setCargandoResto(true);
    let offset = desde;
    try {
      while (offset < total) {
        if (contratoCargaGenRef.current !== gen) return;
        const batch = await call(
          "GET",
          `/listado-precios/${contratoId}?limit=${LISTADO_PRECIOS_PAGE}&offset=${offset}`,
        );
        if (contratoCargaGenRef.current !== gen) return;
        const chunk = Array.isArray(batch) ? batch : [];
        if (!chunk.length) break;
        setItems((prev) => [...prev, ...chunk]);
        offset += chunk.length;
        if (chunk.length < LISTADO_PRECIOS_PAGE) break;
      }
    } catch {
      /* Mantener ítems ya mostrados; el usuario puede pulsar Actualizar. */
    } finally {
      if (contratoCargaGenRef.current === gen) setCargandoResto(false);
    }
  }, [contratoId, call]);

  const fetchSinAgruparCount = useCallback(async () => {
    try {
      const sin = await call("GET", `/listado-precios/${contratoId}/sin-agrupar/count`);
      return sin?.count ?? 0;
    } catch {
      try {
        const sin = await call("GET", `/listado-precios/${contratoId}/sin-agrupar`);
        return sin?.count ?? 0;
      } catch {
        return 0;
      }
    }
  }, [contratoId, call]);

  const cargar = useCallback(async (opts = {}) => {
    const silent = opts?.silent === true;
    const completo = opts?.completo === true;
    if (!contratoId) return false;
    const gen = ++contratoCargaGenRef.current;
    if (!silent) setLoading(true);
    else setCargandoResto(false);
    try {
      if (completo) {
        const [itemsData, agrData, sinCount, cantData, countData] = await Promise.all([
          call("GET", `/listado-precios/${contratoId}`),
          call("GET", `/listado-precios/${contratoId}/agrupadores`).catch(() => null),
          fetchSinAgruparCount(),
          call("GET", `/listado-precios/${contratoId}/cantidades`).catch(() => []),
          call("GET", `/listado-precios/${contratoId}/count`).catch(() => ({ count: 0 })),
        ]);
        if (gen !== contratoCargaGenRef.current) return false;
        setItems(itemsData || []);
        setTotalPreciosCount(countData?.count ?? (itemsData || []).length);
        if (agrData !== null) setAgrupadores(agrData || []);
        setSinAgruparCount(sinCount);
        setCantidades(cantData || []);
        return true;
      }

      const [countData, firstPage, agrData, sinCount, cantData] = await Promise.all([
        call("GET", `/listado-precios/${contratoId}/count`).catch(() => ({ count: 0 })),
        call("GET", `/listado-precios/${contratoId}?limit=${LISTADO_PRECIOS_PAGE}&offset=0`),
        call("GET", `/listado-precios/${contratoId}/agrupadores`).catch(() => null),
        fetchSinAgruparCount(),
        call("GET", `/listado-precios/${contratoId}/cantidades`).catch(() => []),
      ]);
      if (gen !== contratoCargaGenRef.current) return false;

      const total = countData?.count ?? (firstPage?.length ?? 0);
      setTotalPreciosCount(total);
      setItems(firstPage || []);
      if (agrData !== null) setAgrupadores(agrData || []);
      setSinAgruparCount(sinCount);
      setCantidades(cantData || []);

      if (total > LISTADO_PRECIOS_PAGE) {
        void cargarRestoEnSegundoPlano(gen, LISTADO_PRECIOS_PAGE, total);
      }
      return true;
    } catch (e) {
      setMsg({ type: "error", text: e.message });
      return false;
    } finally {
      if (gen === contratoCargaGenRef.current && !silent) setLoading(false);
    }
  }, [contratoId, call, cargarRestoEnSegundoPlano, fetchSinAgruparCount]);

  const actualizarListado = useCallback(async () => {
    const ok = await cargar({ silent: false, completo: true });
    if (ok) setMsg({ type: "success", text: "Listado actualizado" });
  }, [cargar]);

  const cargarRef = useRef(cargar);
  useEffect(() => { cargarRef.current = cargar; }, [cargar]);

  useEffect(() => {
    if (!contratoId) {
      setItems([]);
      setAgrupadores([]);
      setCantidades([]);
      setSinAgruparCount(0);
      setTotalPreciosCount(null);
      setCargandoResto(false);
      return;
    }
    void cargarRef.current({ silent: false });
  }, [contratoId]);

  useEffect(() => {
    if (!agDropdown) return;
    const cerrar = (e) => {
      if (e.key === "Escape") setAgDropdown(null);
    };
    window.addEventListener("keydown", cerrar);
    return () => window.removeEventListener("keydown", cerrar);
  }, [agDropdown]);

  const contarHijosAg = (agId) =>
    items.filter(i => normAgId(i.agrupador_id) === normAgId(agId)).length;

  const solicitarEliminarAgrupador = async (ag) => {
    setEliminarAgConfirm(ag);
    setEliminarAgPreview(null);
    try {
      const prev = await call("GET", `/listado-precios/agrupadores/${ag.id}/eliminar-preview`);
      setEliminarAgPreview(prev);
    } catch {
      setEliminarAgPreview({
        items_asignados: contarHijosAg(ag.id),
        actividades_programadas: 0,
      });
    }
  };

  const confirmarEliminarAgrupador = async () => {
    if (!eliminarAgConfirm || eliminandoAg) return;
    setEliminandoAg(true);
    try {
      const res = await call("DELETE", `/listado-precios/agrupadores/${eliminarAgConfirm.id}`);
      const n = res?.items_desasignados ?? contarHijosAg(eliminarAgConfirm.id);
      setMsg({
        type: "success",
        text: `✅ Agrupador "${eliminarAgConfirm.nombre}" eliminado.${n ? ` ${n} ítem(s) quedaron sin agrupador.` : ""}`,
      });
      setEliminarAgConfirm(null);
      setEliminarAgPreview(null);
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      setEliminandoAg(false);
    }
  };

  const solicitarEliminarPrecio = async (item) => {
    if (!perms?.eliminar || usoLoadingId || eliminandoPrecio) return;
    setUsoLoadingId(item.id);
    setMsg(null);
    try {
      const uso = await call("GET", `/listado-precios/item/${item.id}/uso`);
      if (uso?.puede_eliminar) setEliminarPrecioConfirm(item);
      else setEliminarPrecioBloqueo({ item, uso });
    } catch (e) {
      if (e?.detail?.code === "precio_en_uso") setEliminarPrecioBloqueo({ item, uso: e.detail });
      else setMsg({ type: "error", text: e.message });
    } finally {
      setUsoLoadingId(null);
    }
  };

  const confirmarEliminarPrecio = async () => {
    const item = eliminarPrecioConfirm;
    if (!item || eliminandoPrecio) return;
    setEliminandoPrecio(true);
    try {
      await call("DELETE", `/listado-precios/item/${item.id}`);
      setItems(prev => prev.filter(i => String(i.id) !== String(item.id)));
      setTotalPreciosCount(prev => (prev == null ? prev : Math.max(0, prev - 1)));
      if (!item.agrupador_id) setSinAgruparCount(prev => Math.max(0, prev - 1));
      else {
        setAgrupadores(prev => prev.map(a => (
          String(a.id) === String(item.agrupador_id)
            ? { ...a, items_total: Math.max(0, (Number(a.items_total) || 0) - 1) }
            : a
        )));
      }
      if (popup && String(popup.id) === String(item.id)) setPopup(null);
      if (contratoId) notifyListadoMetaChanged(contratoId);
      setMsg({ type: "success", text: `Precio ${item.item_numero || ""} eliminado.` });
      setEliminarPrecioConfirm(null);
    } catch (e) {
      if (e?.detail?.code === "precio_en_uso" || e?.status === 409) {
        setEliminarPrecioConfirm(null);
        setEliminarPrecioBloqueo({ item, uso: e.detail || {} });
      } else {
        setMsg({ type: "error", text: e.message });
      }
    } finally {
      setEliminandoPrecio(false);
    }
  };

  const agrupadoresOpcionesItem = (item) => {
    const cap = (item.capitulo || "").trim();
    const lista = cap
      ? (agrupadoresPorCapitulo[cap] || [])
      : [...agrupadores].sort((a, b) => cmpNatural(a.capitulo, b.capitulo) || (a.orden ?? 0) - (b.orden ?? 0));
    return lista;
  };

  const abrirDropdownAgrupador = (item, e) => {
    e.stopPropagation();
    if (!perms?.editar || reasignandoAg) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ancho = 280;
    setAgDropdown({
      item,
      top: rect.bottom + 4,
      left: Math.min(Math.max(rect.right - ancho, 8), window.innerWidth - ancho - 8),
    });
  };

  const reasignarItemAgrupador = async (item, nuevoAgId) => {
    if (reasignandoAg) return;
    if (normAgId(item.agrupador_id) === normAgId(nuevoAgId)) {
      setAgDropdown(null);
      return;
    }
    setReasignandoAg(true);
    try {
      await call("PUT", `/listado-precios/item/${item.id}/agrupador`, {
        agrupador_id: nuevoAgId ?? null,
      });
      const ag = nuevoAgId ? agrupadorById[nuevoAgId] : null;
      const etiqueta = ag
        ? (ag.codigo_wbs ? `${ag.codigo_wbs} · ${ag.nombre}` : ag.nombre)
        : "Sin agrupador";
      setMsg({ type: "success", text: `✅ Ítem ${item.item_numero || ""} → ${etiqueta}`.trim() });
      setAgDropdown(null);
      setItems(prev => prev.map(i => (
        i.id === item.id ? { ...i, agrupador_id: nuevoAgId ?? null } : i
      )));
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      setReasignandoAg(false);
    }
  };

  const agrupadoresIdsDeItemLocal = (item) => {
    if (!item) return [];
    const fromBridge = agrupadores
      .filter((ag) => Array.isArray(ag.item_ids) && ag.item_ids.map(String).includes(String(item.id)))
      .map((ag) => Number(ag.id))
      .filter((id) => Number.isFinite(id));
    if (fromBridge.length) return [...new Set(fromBridge)];
    if (item.agrupador_id != null && item.agrupador_id !== "") {
      return [Number(item.agrupador_id)];
    }
    return [];
  };

  // ── Popup detalle ──────────────────────────────────────────────────────────
  const abrirDetalle = async (item) => {
    const snap = { ...item };
    const agIds = agrupadoresIdsDeItemLocal(item);
    setPopup(snap);
    setPopupAgrupadorIds(agIds);
    setPopupAgrupadorIdsIniciales(agIds);
    setShowAgrupadorPicker(false);
    setPopupOriginal({
      item_numero: snap.item_numero || "",
      descripcion: snap.descripcion || "",
      unidad: snap.unidad || "",
    });
    setMetaImpacto(null);
    setStats(null);
    setRecalcMsg(null);
    setUModoCustomP(false);
    setUCustomP("");
    setStatsLoading(true);
    try { setStats(await call("GET", `/listado-precios/item/${item.id}/stats`)); }
    catch { setStats(null); }
    finally { setStatsLoading(false); }
  };

  const camposMetaCambiados = (actual, original) => {
    if (!actual || !original) return [];
    const keys = ["item_numero", "descripcion", "unidad"];
    return keys.filter((k) => String(actual[k] ?? "").trim() !== String(original[k] ?? "").trim());
  };

  const ejecutarGuardadoPrecio = async ({ confirmMeta = false } = {}) => {
    if (!popup) return;
    setSaving(true);
    try {
      const idsSel = [...new Set((popupAgrupadorIds || []).map(Number).filter((n) => Number.isFinite(n)))];
      const idsIni = new Set((popupAgrupadorIdsIniciales || []).map(String));
      const idsSelSet = new Set(idsSel.map(String));
      const quitarAgIds = [...idsIni].filter((id) => !idsSelSet.has(String(id))).map(Number);
      let liberarLineas = false;
      if (quitarAgIds.length > 0) {
        try {
          const prev = await call(
            "POST",
            `/listado-precios/item/${popup.id}/preview-quitar-agrupadores`,
            { agrupador_ids: quitarAgIds },
          );
          const nLineas = Number(prev?.lineas) || 0;
          if (nLineas > 0) {
            const ok = window.confirm(
              `Al quitar el ítem de ${quitarAgIds.length} agrupador(es) se liberarán ${nLineas} línea(s) programada(s) en versiones en borrador. ¿Continuar?`,
            );
            if (!ok) {
              setSaving(false);
              return;
            }
            liberarLineas = true;
          }
        } catch {
          /* preview opcional: permite guardar sin liberar */
        }
      }

      const payload = { ...popup };
      // Membership N:N: el set completo se sincroniza en backend.
      payload.agrupador_ids = idsSel;
      payload.liberar_lineas_borrador = liberarLineas;
      delete payload.agrupador_id;
      // El backend recalcula estado_precio; no forzar el valor stale del formulario.
      delete payload.estado_precio;
      const qs = confirmMeta ? "?confirm_meta=true" : "";
      const saved = await call("PUT", `/listado-precios/item/${popup.id}${qs}`, payload);
      const nLib = Number(saved?.lineas_liberadas) || 0;
      setMsg({
        type: "success",
        text: nLib > 0
          ? `✅ Precio actualizado (${nLib} línea(s) liberada(s) en borrador).`
          : "✅ Precio actualizado correctamente.",
      });
      const [freshStats, freshCant] = await Promise.all([
        call("GET", `/listado-precios/item/${popup.id}/stats`).catch(() => null),
        call("GET", `/listado-precios/${contratoId}/cantidades`).catch(() => []),
      ]);
      const fromServer = saved && typeof saved === "object" && saved.id ? saved : {};
      const finalAgIds = Array.isArray(fromServer.agrupador_ids)
        ? fromServer.agrupador_ids.map(Number)
        : idsSel;
      const mergedBase = { ...popup, ...payload, ...fromServer, agrupador_id: fromServer.agrupador_id ?? (finalAgIds[0] ?? null) };
      if (mergedBase.tipo_precio === "Precio Contractual") {
        mergedBase.acta_fijacion = "Contractual";
        mergedBase.acta_modificatoria = "";
      }
      mergedBase.estado_precio = fromServer.estado_precio || resolverEstadoPrecioGuardado(mergedBase);
      const {
        ok: _okIgnored,
        propagados: _p,
        campos_meta_cambiados: _c,
        agrupadores_actualizados: agUpdates,
        lineas_liberadas: _lib,
        agrupador_ids: _aids,
        liberar_lineas_borrador: _llb,
        ...merged
      } = mergedBase;
      setItems((prev) => prev.map((i) => (i.id === popup.id ? { ...i, ...merged } : i)));
      // Actualizar membership local en agrupadores (ítem entra/sale; reclasificación si vino del server).
      const itemIdNum = Number(popup.id);
      const updById = {};
      if (Array.isArray(agUpdates) || Array.isArray(fromServer.agrupadores_actualizados)) {
        for (const u of (agUpdates || fromServer.agrupadores_actualizados || [])) {
          if (u?.id != null) updById[String(u.id)] = u;
        }
      }
      setAgrupadores((prev) => prev.map((ag) => {
        const sid = String(ag.id);
        const inSel = idsSelSet.has(sid);
        const had = Array.isArray(ag.item_ids) && ag.item_ids.map(String).includes(String(itemIdNum));
        let itemIds = Array.isArray(ag.item_ids) ? [...ag.item_ids] : (had ? [itemIdNum] : []);
        if (inSel && !itemIds.map(String).includes(String(itemIdNum))) itemIds.push(itemIdNum);
        if (!inSel) itemIds = itemIds.filter((id) => String(id) !== String(itemIdNum));
        const u = updById[sid];
        const next = {
          ...ag,
          item_ids: itemIds,
          items_count: itemIds.length,
          items_total: itemIds.length,
        };
        if (u) {
          if (u.capitulo != null) next.capitulo = u.capitulo;
          if (u.codigo_wbs != null) next.codigo_wbs = u.codigo_wbs;
          if (u.es_transversal != null) next.es_transversal = u.es_transversal;
        }
        if (had !== inSel) {
          const delta = Number(merged.precio_unitario) || 0;
          const prevSuma = Number(ag.precio_unitario_suma_hijos) || 0;
          next.precio_unitario_suma_hijos = Math.max(0, prevSuma + (inSel ? delta : -delta));
        }
        return next;
      }));
      const teniaAg = (popupAgrupadorIdsIniciales || []).length > 0;
      const tieneAg = finalAgIds.length > 0;
      if (teniaAg && !tieneAg) setSinAgruparCount((c) => c + 1);
      else if (!teniaAg && tieneAg) setSinAgruparCount((c) => Math.max(0, c - 1));
      setPopupAgrupadorIds(finalAgIds);
      setPopupAgrupadorIdsIniciales(finalAgIds);
      if (freshCant?.length) setCantidades(freshCant);
      setPopup({ ...merged });
      setPopupOriginal({
        item_numero: merged.item_numero || "",
        descripcion: merged.descripcion || "",
        unidad: merged.unidad || "",
      });
      setMetaImpacto(null);
      if (freshStats) setStats(freshStats);
      if (contratoId) notifyListadoMetaChanged(contratoId);
    } catch (e) {
      const detail = e?.detail || e?.response?.data?.detail;
      if (detail?.code === "confirm_meta_required" && detail?.impacto) {
        setMetaImpacto(detail.impacto);
      } else {
        setMsg({ type:"error", text:e.message });
      }
    } finally {
      setSaving(false);
    }
  };

  const setPopupField = (k, v) => setPopup(p => ({ ...p, [k]: v }));

  const cambiarTipoPopup = (tipo) => {
    if (tipo === "Precio Contractual")
      setPopup(p => ({ ...p, tipo_precio:tipo, acta_fijacion:"Contractual", acta_modificatoria:"", estado_precio:"Aprobado" }));
    else
      setPopup(p => ({ ...p, tipo_precio:tipo, acta_fijacion:"", acta_modificatoria:"", estado_precio:"Pendiente" }));
  };

  const resolverEstadoPrecioGuardado = (p) => {
    if (!p) return "Pendiente";
    if (p.tipo_precio === "Precio Contractual") return "Aprobado";
    if (p.tipo_precio === "Precio No Previsto") {
      const f = parseFloat(p.acta_fijacion) || 0;
      const m = parseFloat(p.acta_modificatoria) || 0;
      return f > 0 && m > 0 ? "Aprobado" : "Pendiente";
    }
    return p.estado_precio || "Pendiente";
  };

  const guardarEdicion = async () => {
    if (!popup) return;
    const cambiados = camposMetaCambiados(popup, popupOriginal);
    if (cambiados.length === 0) {
      await ejecutarGuardadoPrecio({ confirmMeta: false });
      return;
    }
    setMetaImpactoLoading(true);
    try {
      const impacto = await call("GET", `/listado-precios/item/${popup.id}/impacto-edicion-meta`);
      setMetaImpacto({ ...impacto, campos_cambiados: cambiados });
    } catch (e) {
      setMsg({ type: "error", text: e.message || "No se pudo calcular el impacto del cambio." });
    } finally {
      setMetaImpactoLoading(false);
    }
  };

  const confirmarGuardadoMeta = async () => {
    await ejecutarGuardadoPrecio({ confirmMeta: true });
  };

  const recalcular = async () => {
    if (!popup) return;
    if (!window.confirm(
      "¿Recalcular el costo directo de todos los registros de este ítem con el valor unitario vigente?\n\n"
      + "No se modificarán cantidades. Los registros de actas ya firmadas quedarán excluidos."
    )) return;
    setRecalculando(true);
    setRecalcMsg(null);
    try {
      const res = await call("POST", `/listado-precios/item/${popup.id}/recalcular`);
      const n = Number(res?.recalculados || 0);
      const omitFirm = Number(res?.omitidos_acta_firmada || 0);
      const omitSell = Number(res?.omitidos_sellados || 0);
      const partes = [`✅ ${n} registro(s) actualizados con el valor unitario vigente.`];
      if (omitFirm > 0) partes.push(`${omitFirm} omitido(s) por pertenecer a actas firmadas.`);
      if (omitSell > 0) partes.push(`${omitSell} omitido(s) por estar sellados.`);
      if (n === 0 && omitFirm === 0 && omitSell === 0) {
        partes.length = 0;
        partes.push("No había registros pendientes de recálculo para este ítem (ya estaban al día).");
      }
      const text = partes.join(" ");
      setRecalcMsg({ type: "success", text });
      setMsg({ type: "success", text });
      try {
        const freshStats = await call("GET", `/listado-precios/item/${popup.id}/stats`);
        if (freshStats) setStats(freshStats);
      } catch { /* ignore */ }
    } catch (e) {
      const text = e?.message || "No se pudo recalcular los cobros.";
      setRecalcMsg({ type: "error", text });
      setMsg({ type: "error", text });
    } finally {
      setRecalculando(false);
    }
  };

  // ── Plantilla CSV ──────────────────────────────────────────────────────────
  const descargarPlantilla = () => {
    const filas = [
      "capitulo,competencia,item_numero,descripcion,unidad,precio_unitario,tipo_precio,especificacion_tecnica,acta_fijacion,acta_modificatoria,observaciones,tipo_calculo,agrupador_nombre,codigo_wbs",
      "1.PRELIMINARES,IDU,1.01,REPLANTEO GENERAL,M2,601,Precio Contractual,Descripción técnica del ítem,,,AIU,,",
      "2.EXCAVACIONES,IDU,2.01,EXCAVACION MECANICA,M3,4819,Precio No Previsto,Descripción técnica,15,3,Ítem adicional aprobado,IVA,Capas Granulares,2.A",
    ].join("\n");
    const blob = new Blob(["\uFEFF" + filas], { type:"text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href=url; a.download="plantilla_listado_precios.csv"; a.click();
    URL.revokeObjectURL(url);
  };

  // ── CSV import ─────────────────────────────────────────────────────────────
  const uploadCSV = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const raw = ev.target.result.replace(/\r\n/g,"\n").replace(/\r/g,"\n");
        const lines = raw.split("\n").filter(l => l.trim());
        if (lines.length < 2) { setMsg({ type:"error", text:"El CSV no tiene datos." }); return; }
        const sep = lines[0].includes(";") ? ";" : ",";
        const parseRow = (line) => {
          const vals=[]; let cur=""; let inQ=false;
          for (let i=0;i<line.length;i++){
            const ch=line[i];
            if(ch==='"'){inQ=!inQ;}
            else if(ch===sep&&!inQ){vals.push(cur.trim());cur="";}
            else{cur+=ch;}
          }
          vals.push(cur.trim());
          return vals.map(v=>v.replace(/^"|"$/g,"").trim());
        };
        const CAMPOS={"capitulo":"capitulo","capítulo":"capitulo","competencia":"competencia","item_numero":"item_numero","ítem":"item_numero","item":"item_numero","nro":"item_numero","descripcion":"descripcion","descripción":"descripcion","unidad":"unidad","und":"unidad","precio_unitario":"precio_unitario","precio unitario":"precio_unitario","precio":"precio_unitario","valor":"precio_unitario","valorunitario":"precio_unitario","valor unitario":"precio_unitario","tipo_precio":"tipo_precio","tipo de precio":"tipo_precio","tipoprecio":"tipo_precio","especificacion_tecnica":"especificacion_tecnica","especificación técnica":"especificacion_tecnica","especificacion tecnica":"especificacion_tecnica","acta_fijacion":"acta_fijacion","acta de fijación":"acta_fijacion","acta fijacion":"acta_fijacion","acta_modificatoria":"acta_modificatoria","acta modificatoria":"acta_modificatoria","observaciones":"observaciones","estado_precio":"estado_precio","agrupador":"agrupador_nombre","agrupador_nombre":"agrupador_nombre","nombre agrupador":"agrupador_nombre","codigo_wbs":"agrupador_codigo_wbs","código wbs":"agrupador_codigo_wbs","codigo wbs":"agrupador_codigo_wbs","wbs":"agrupador_codigo_wbs"};
        const rawHeaders=parseRow(lines[0]).map(h=>h.toLowerCase());
        const headers=rawHeaders.map(h=>CAMPOS[h]||h);
        const parsed=lines.slice(1).map(line=>{
          const vals=parseRow(line); const obj={};
          headers.forEach((h,i)=>{if(vals[i]!==undefined&&vals[i]!=="")obj[h]=vals[i];});
          return obj;
        }).filter(r=>r.descripcion||r.item_numero);
        await call("POST",`/listado-precios/${contratoId}/bulk`,parsed);
        setMsg({type:"success",text:`✅ ${parsed.length} ítems cargados correctamente.`});
        if (contratoId) notifyListadoMetaChanged(contratoId);
        void cargar({ silent: false, completo: true });
      } catch(ex){setMsg({type:"error",text:ex.message});}
    };
    reader.readAsText(file,"UTF-8");
    e.target.value="";
  };

  // ── XLSX export ────────────────────────────────────────────────────────────
  const exportarXLSX = async () => {
    if (!items.length) return;
    // Leer membership vigente al momento de descargar (creaciones/ediciones/asignaciones).
    let agsExport = agrupadores;
    try {
      const fresh = await call("GET", `/listado-precios/${contratoId}/agrupadores`);
      if (Array.isArray(fresh)) {
        agsExport = fresh;
        setAgrupadores(fresh);
      }
    } catch {
      /* usa estado local */
    }
    const data = filasHojaListadoPrecios(items, agsExport);
    const ws = XLSX.utils.json_to_sheet(data);
    // Agrupador más ancho: puede listar varios códigos+nombres N:N
    ws["!cols"] = [{wch:24},{wch:42},{wch:18},{wch:16},{wch:10},{wch:48},{wch:10},{wch:16},{wch:12},{wch:20},{wch:42},{wch:16},{wch:18},{wch:30},{wch:14}];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Listado de Precios");
    const wbsRows = filasHojaProgramacionWbs(items, agsExport);
    if (wbsRows.length) {
      const wsWbs = XLSX.utils.json_to_sheet(wbsRows);
      wsWbs["!cols"] = [
        { wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 28 }, { wch: 20 },
        { wch: 12 }, { wch: 48 }, { wch: 8 }, { wch: 14 }, { wch: 14 }, { wch: 14 },
      ];
      XLSX.utils.book_append_sheet(wb, wsWbs, "Programación WBS");
    }
    XLSX.writeFile(wb, `listado_precios_${contratoId}.xlsx`);
    call("POST", `/listado-precios/${contratoId}/log-exportar`).catch(() => {});
  };

  // ── Crear precio ───────────────────────────────────────────────────────────
  const setCF = (k, v) => setCrearForm(p => ({ ...p, [k]: v }));

  const cambiarTipoCrear = (tipo) => {
    if (tipo === "Precio Contractual")
      setCrearForm(p => ({ ...p, tipo_precio:tipo, acta_fijacion:"Contractual", acta_modificatoria:"" }));
    else
      setCrearForm(p => ({ ...p, tipo_precio:tipo, acta_fijacion:"", acta_modificatoria:"" }));
  };

  const crearPrecio = async () => {
    const { item_numero, descripcion, unidad, tipo_precio, precio_unitario, especificacion_tecnica, tipo_calculo } = crearForm;
    if (!item_numero||!descripcion||!unidad||!tipo_precio||!precio_unitario||!especificacion_tecnica||!tipo_calculo) {
      setMsg({ type:"error", text:"Complete todos los campos obligatorios (*)." }); return;
    }
    setCreating(true);
    try {
      await call("POST", `/listado-precios/${contratoId}/item`, {
        ...crearForm,
        precio_unitario: parseFloat(crearForm.precio_unitario) || 0,
        agrupador_id: crearForm.agrupador_id ? parseInt(crearForm.agrupador_id, 10) : null,
      });
      setMsg({ type:"success", text:"✅ Precio creado correctamente." });
      setShowCrear(false);
      setCrearForm({ capitulo:"",item_numero:"",descripcion:"",unidad:"",competencia:"",tipo_precio:"",precio_unitario:"",especificacion_tecnica:"",acta_fijacion:"",acta_modificatoria:"",observaciones:"",tipo_calculo:"",agrupador_id:"" });
      setUModoCustomC(false); setUCustomC("");
      if (contratoId) notifyListadoMetaChanged(contratoId);
      void cargar({ silent: false, completo: true });
    } catch(e){ setMsg({ type:"error", text:e.message }); }
    finally { setCreating(false); }
  };

  // ── Variables derivadas ────────────────────────────────────────────────────
  const popupEsContractual = popup?.tipo_precio === "Precio Contractual";
  const popupEsAprobado    = popup?.estado_precio === "Aprobado";
  const crearEsContractual = crearForm.tipo_precio === "Precio Contractual";
  const puedeAprobarNP     = popup && !popupEsContractual &&
    popup.acta_fijacion && popup.acta_fijacion !== "0" &&
    popup.acta_modificatoria && popup.acta_modificatoria !== "0";

  // ── Estilos locales reutilizables (tema claro y descanso usan tokens; oscuro, capa fija) ─
  const labelStyle   = { fontSize: "var(--cc-caption)", color: col.textSecondary, marginBottom: 5 };
  const inputStyle   = !isDarkMode(theme) ? { ...S.input, background: tTok.inputBg, color: tTok.text, border: `1px solid ${tTok.border}` } : S.input;
  const selectStyle  = themedSelect(theme, tTok, { width: "100%" });
  const overlayStyle = { position: "fixed", inset: 0, zIndex: 10001, background: "rgba(5,12,18,0.92)", backdropFilter: "blur(8px)", display: "flex", alignItems: "center", justifyContent: "center" };
  const modalStyle   = (w) => ({
    width: `min(${w}px,95vw)`, maxHeight: "92vh", borderRadius: 14,
    background: isDarkMode(theme) ? "#0b1920" : tTok.bg, border: `1px solid ${tTok.border}`,
    boxShadow: isRestMode(theme) ? "0 32px 56px rgba(42,35,24,0.2)" : "0 40px 100px rgba(0,0,0,0.7)", overflow: "hidden", display: "flex", flexDirection: "column",
  });
  const modalHeadBg  = isDarkMode(theme) ? "#081318" : (isRestMode(theme) ? tTok.headerBg : "#E0F2FE");
  const modalHead    = { padding: "12px 20px 10px", borderBottom: `1px solid ${isDarkMode(theme) ? "rgba(0,175,197,0.12)" : tTok.border}`, background: modalHeadBg, display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0 };
  const modalScroll  = { flex: 1, overflowY: "auto", padding: "14px 20px", scrollbarWidth: "thin", scrollbarColor: isDarkMode(theme) ? "#1e3a44 transparent" : `${tTok.border}44`, background: isDarkMode(theme) ? "transparent" : (isRestMode(theme) ? tTok.bgCard : "#F8FAFC") };
  const modalFoot    = { padding: "10px 20px", borderTop: `1px solid ${isDarkMode(theme) ? "rgba(0,175,197,0.1)" : tTok.border}`, background: modalHeadBg, display: "flex", justifyContent: "flex-end", gap: 10, flexShrink: 0 };
  const secTitle     = { fontSize: "var(--cc-caption)", color: tTok.primary, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase", marginBottom: 10 };
  const divider      = { borderTop: isDarkMode(theme) ? "1px solid rgba(0,175,197,0.1)" : `1px solid ${tTok.border}`, paddingTop: 12, marginBottom: 12 };

  const agTypo = {
    modalTitle: { fontSize: "var(--cc-title)", fontWeight: 700, color: col.textPrimary, fontFamily: "'Rajdhani',sans-serif" },
    modalSub: { fontSize: "var(--cc-caption)", color: col.textSecondary, marginTop: 2 },
    panelTitle: { fontSize: "var(--cc-sm)", fontWeight: 700, color: tTok.primary, marginBottom: 8 },
    itemNum: { fontSize: "var(--cc-sm)", fontWeight: 700, color: col.textSecondary },
    itemDesc: {
      fontSize: "var(--cc-sm)",
      color: col.textTable,
      overflow: "hidden",
      display: "-webkit-box",
      WebkitBoxOrient: "vertical",
      WebkitLineClamp: 2,
      lineHeight: 1.35,
      wordBreak: "break-word",
      overflowWrap: "anywhere",
      minWidth: 0,
    },
    itemUnit: { fontSize: "var(--cc-caption)", color: col.textMuted, textAlign: "center", alignSelf: "center" },
    itemPrice: { fontSize: "var(--cc-sm)", color: "#22c55e", fontWeight: 600, textAlign: "right", alignSelf: "center" },
    badge: {
      fontSize: "var(--cc-caption)", fontWeight: 700, whiteSpace: "nowrap",
      padding: "2px 8px", borderRadius: 999, color: tTok.primary,
      background: isDarkMode(theme) ? "rgba(0,175,197,0.15)" : "rgba(0,175,197,0.1)",
      border: `1px solid ${isDarkMode(theme) ? "rgba(0,175,197,0.3)" : "rgba(0,175,197,0.25)"}`,
    },
    empty: { fontSize: "var(--cc-sm)", color: col.textMuted },
    meta: { fontSize: "var(--cc-caption)", color: col.textMuted },
    totalLabel: { fontSize: "var(--cc-sm)", fontWeight: 700, color: col.textPrimary },
    totalValue: { fontSize: "var(--cc-md)", fontWeight: 700, color: "#22c55e" },
    check: { color: "#22c55e", fontWeight: 700, fontSize: "var(--cc-md)", textAlign: "center" },
    warnBox: { fontSize: "var(--cc-sm)", color: "#ef4444" },
  };

  const WbsChip = ({ agrupadorId, onClick, clickable }) => {
    const ag = agrupadorById[agrupadorId] || agrupadorById[normAgId(agrupadorId)];
    if (!ag?.codigo_wbs) return null;
    const baseStyle = {
      display: "inline-block",
      ...agTypo.badge,
      cursor: clickable ? "pointer" : "default",
      border: clickable
        ? `1px solid ${isDarkMode(theme) ? "rgba(0,175,197,0.45)" : "rgba(0,119,182,0.35)"}`
        : agTypo.badge.border,
    };
    if (clickable) {
      return (
        <button
          type="button"
          title={`${ag.nombre} — clic para reasignar`}
          onClick={onClick}
          style={{ ...baseStyle, background: "inherit", font: "inherit", padding: agTypo.badge.padding }}
        >
          [{ag.codigo_wbs}]
        </button>
      );
    }
    return (
      <span title={ag.nombre} style={baseStyle}>
        [{ag.codigo_wbs}]
      </span>
    );
  };

  const CeldaEstadoItem = ({ item }) => {
    const puedeReasignar = Boolean(perms?.editar);
    return (
      <td style={itemRowTd} onClick={e => agDropdown?.item?.id === item.id && e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 6, flexWrap: "wrap" }}>
          <span style={S.badge(item.estado_precio === "Aprobado" ? "aprobado" : "pendiente")}>
            {item.estado_precio || "Pendiente"}
          </span>
          {normAgId(item.agrupador_id) ? (
            <WbsChip
              agrupadorId={item.agrupador_id}
              clickable={puedeReasignar}
              onClick={puedeReasignar ? (e) => abrirDropdownAgrupador(item, e) : undefined}
            />
          ) : puedeReasignar ? (
            <button
              type="button"
              title="Sin agrupador — clic para asignar"
              onClick={(e) => abrirDropdownAgrupador(item, e)}
              style={{
                border: "none", background: "transparent", padding: 0, cursor: "pointer",
                color: "#f59e0b", fontSize: "var(--cc-caption)", lineHeight: 1,
              }}
            >
              ⚠
            </button>
          ) : (
            <span title="Sin agrupador" style={{ color: "#f59e0b", fontSize: "var(--cc-caption)", lineHeight: 1 }}>⚠</span>
          )}
        </div>
      </td>
    );
  };

  const UnidadSelector = ({ value, onChange, modoCustom, setModoCustom, uCustom, setUCustom }) => (
    <div>
      {!modoCustom ? (
        <select style={{ ...S.select, width:"100%" }} value={UNIDADES.includes(value)?value:(value?"__prev__":"")}
          onChange={e => {
            if (e.target.value === "__custom__") { setModoCustom(true); setUCustom(""); onChange(""); }
            else if (e.target.value === "__prev__") { /* mantiene valor */ }
            else onChange(e.target.value);
          }}>
          <option value="">-- Selecciona --</option>
          {UNIDADES.map(u => <option key={u} value={u}>{u}</option>)}
          {value && !UNIDADES.includes(value) && <option value="__prev__">{value}</option>}
          <option value="__custom__">+ Agregar unidad...</option>
        </select>
      ) : (
        <div style={{ display:"flex",gap:6 }}>
          <input style={{ ...S.input,padding:"5px 8px",fontSize:12 }} placeholder="Nueva unidad" value={uCustom}
            onChange={e => setUCustom(e.target.value)}
            onKeyDown={e => { if(e.key==="Enter"&&uCustom.trim()){ onChange(uCustom.trim().toUpperCase()); setModoCustom(false); }}} />
          <button style={S.btn("primary",true)} onClick={() => { if(uCustom.trim()){ onChange(uCustom.trim().toUpperCase()); setModoCustom(false); }}}>+</button>
          <button style={S.btn("ghost",true)} onClick={() => setModoCustom(false)}>✕</button>
        </div>
      )}
    </div>
  );

  if (!contratoId) return <div style={S.empty}>No hay contrato activo en tu sesión.</div>;

  const filaItemPrecio = (item, { paddingLeft = 20, hoverBg = "rgba(0,175,197,0.05)" } = {}) => (
    <tr
      key={item.id}
      onClick={() => abrirDetalle(item)}
      style={{ cursor: "pointer", transition: "background 0.15s" }}
      onMouseEnter={e => { e.currentTarget.style.background = hoverBg; }}
      onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}
    >
      <td style={{ ...itemRowTd, paddingLeft, color: col.textMuted }}>{item.capitulo || "—"}</td>
      <td style={{ ...itemRowTd, color: col.textMuted }}>{item.competencia || "—"}</td>
      <td style={{ ...itemRowTd, color: col.textSecondary, fontWeight: 600 }}>{item.item_numero || "—"}</td>
      <td style={{ ...itemRowTd, color: col.textTable }}>{item.descripcion}</td>
      <td style={{ ...itemRowTd, color: col.textSecondary }}>{item.unidad || "—"}</td>
      <td style={{ ...itemRowTd, color: "#22c55e", fontWeight: 600, textAlign: "right" }}>
        {item.precio_unitario ? `$${Math.round(item.precio_unitario).toLocaleString("es-CO")}` : "—"}
      </td>
      <CeldaCantidad item={item} />
      <CeldaValorTotal item={item} />
      {esModoAprobadas && <CeldaDelta item={item} />}
      <CeldaEstadoItem item={item} />
      {perms?.eliminar && (
        <td
          style={{ ...itemRowTd, textAlign: "center", width: 36 }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            title={usoLoadingId === item.id ? "Verificando uso del precio" : "Eliminar precio"}
            aria-label={`Eliminar precio ${item.item_numero || ""}`.trim()}
            disabled={usoLoadingId === item.id || eliminandoPrecio}
            onClick={() => solicitarEliminarPrecio(item)}
            style={{
              background: "transparent",
              border: "none",
              padding: 2,
              lineHeight: 0,
              display: "inline-flex",
              color: "#ef4444",
              cursor: usoLoadingId === item.id || eliminandoPrecio ? "wait" : "pointer",
              opacity: usoLoadingId === item.id ? 0.45 : 1,
            }}
          >
            <Trash2 size={15} strokeWidth={2} aria-hidden />
          </button>
        </td>
      )}
    </tr>
  );

  return (
    <div>
      {msg && (
        <div style={S.alert(msg.type)}>
          {msg.text}
          <span onClick={() => setMsg(null)} style={{ float:"right",cursor:"pointer",opacity:0.6 }}>✕</span>
        </div>
      )}

      {/* ── Barra de acciones ── */}
      <div style={{ display:"flex",gap:10,marginBottom:20,flexWrap:"wrap",alignItems:"center" }}>
        <button
          type="button"
          style={{
            ...S.btn("ghost", true),
            padding: "6px 8px",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
          }}
          onClick={() => void actualizarListado()}
          disabled={loading}
          title="Actualizar listado"
        >
          <RefreshCw size={16} color="#00afc5" strokeWidth={2.25} />
        </button>
        {perms?.crear && <button style={S.btn("primary",true)} onClick={() => setShowCrear(true)}>+ Crear Precio</button>}
        {perms?.crear && esVistaWbs && (
          <button style={S.btn("ghost",true)} onClick={() => abrirAgrupadorModal("create")}>+ Crear Agrupador</button>
        )}
        {perms?.crear && (
          <label style={{ ...S.btn("ghost",true),cursor:"pointer",display:"inline-flex",alignItems:"center",gap:4 }}>
            ⬆ Importar CSV
            <input type="file" accept=".csv" style={{ display:"none" }} onChange={uploadCSV} />
          </label>
        )}
        {perms?.exportar && items.length > 0 && (
          <button style={S.btn("ghost",true)} onClick={exportarXLSX}>⬇ Exportar XLSX</button>
        )}
        <button style={S.btn("ghost",true)} onClick={descargarPlantilla} title="Descarga un CSV de ejemplo con todos los campos">📋 Plantilla</button>
        {(itemsSinAgrupadorTodos.length > 0 || sinAgruparCount > 0) && (
          <span
            style={{ fontSize:12,color:"#f59e0b",fontWeight:600,display:"inline-flex",alignItems:"center",gap:4 }}
            data-cc-tooltip="Ítems del Listado que no pertenecen a ningún agrupador WBS"
            data-cc-tooltip-variant="help"
          >
            ⚠ {(itemsSinAgrupadorTodos.length || sinAgruparCount).toLocaleString("es-CO")} ítem{(itemsSinAgrupadorTodos.length || sinAgruparCount) !== 1 ? "s" : ""} sin agrupar
          </span>
        )}
        {(totalPreciosCount != null || items.length > 0) && (
          <span style={{ marginLeft:"auto",fontSize:12,color:col.textMuted }}>
            {totalPreciosCount != null && items.length < totalPreciosCount
              ? `${items.length.toLocaleString("es-CO")} / ${totalPreciosCount.toLocaleString("es-CO")} precios`
              : `${(totalPreciosCount ?? items.length).toLocaleString("es-CO")} precios`}
            {cargandoResto ? " · cargando resto…" : ""}
            {" · "}{agrupadores.length.toLocaleString("es-CO")} agrupadores
          </span>
        )}
      </div>

      {/* ── Filtros ── */}
      {items.length > 0 && !loading && (
        <div style={{ display:"flex",gap:10,flexWrap:"wrap",marginBottom:14,alignItems:"center" }}>
          <input style={{ ...S.input,padding:"10px 12px",fontSize:16,flex:"1 1 180px",maxWidth:360,minHeight:44 }}
            placeholder="🔍 Buscar descripción o ítem..." value={filtroTexto}
            onChange={e=>setFiltroTexto(e.target.value)} />
          <select style={{ ...S.select, minWidth:160, minHeight:44, fontSize:16 }} value={filtroCapitulo}
            onChange={e=>setFiltroCapitulo(e.target.value)}>
            <option value="">Todos los capítulos</option>
            {capitulosUnicos.map(c=><option key={c} value={c}>{c}</option>)}
          </select>
          <select style={{ ...S.select, minWidth:130, minHeight:44, fontSize:16 }} value={filtroEstado}
            onChange={e=>setFiltroEstado(e.target.value)}>
            <option value="">Todos los estados</option>
            <option value="Aprobado">✓ Aprobado</option>
            <option value="Pendiente">⏳ Pendiente</option>
          </select>
          {(filtroTexto||filtroCapitulo||filtroEstado) && (
            <button style={S.btn("ghost",true)} onClick={()=>{setFiltroTexto("");setFiltroCapitulo("");setFiltroEstado("");}}>✕ Limpiar</button>
          )}
          {(filtroTexto||filtroCapitulo||filtroEstado) && (
            <span style={{ fontSize:12,color:col.textMuted }}>
              {itemsFiltrados.length.toLocaleString("es-CO")} de {items.length.toLocaleString("es-CO")} precios
            </span>
          )}
        </div>
      )}

      {/* ── Grilla (no vaciar la tabla si ya hay ítems en pantalla) ── */}
      {loading && items.length === 0 ? (
        <div style={S.empty}><span style={{ color:"#00afc5" }}>Cargando...</span></div>
      ) : items.length === 0 ? (
        <div style={S.empty}>No hay precios cargados para este contrato.<br/><span style={{ fontSize:12,color:col.textMuted }}>Usa "Crear Precio" o "Importar CSV".</span></div>
      ) : itemsFiltrados.length === 0 ? (
        <div style={S.empty}>Ningún precio coincide con los filtros aplicados.<br/><span style={{ fontSize:12,color:col.textMuted }}>Prueba ajustando los criterios de búsqueda.</span></div>
      ) : (
        <div className="cc-admin-table-scroll" style={{ overflowX:"auto", WebkitOverflowScrolling: "touch" }}>
          <table style={{ ...S.table, minWidth: 720 }}>
            <thead>
              <tr>
                {headersTabla.map((h, i) => (
                  <th key={i} style={S.th(theme)}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {esVistaWbs ? (
                treeCapitulos.filter(hayContenidoCapitulo).map(cap => (
                  <Fragment key={`cap-block-${cap}`}>
                    <tr key={`cap-${cap}`} style={{ background: isDarkMode(theme) ? "rgba(0,175,197,0.08)" : "rgba(0,175,197,0.06)" }}>
                      <td colSpan={numColsTabla} style={{ ...tdStyle, fontWeight:700, color: tTok.primary, fontSize:13, padding:"10px 12px" }}>
                        {cap === "Transversales" ? "⊞ Transversales" : `📁 ${cap}`}
                        {perms?.crear && cap !== "Transversales" && (
                          <button style={{ ...S.btn("ghost",true), marginLeft:10, fontSize:11, padding:"2px 8px" }}
                            onClick={(e) => { e.stopPropagation(); abrirAgrupadorModal("create", { capitulo: cap }); }}>
                            + Agrupador
                          </button>
                        )}
                      </td>
                    </tr>
                    {agrupadoresDelCapitulo(cap).map(ag => {
                      const hijos = itemsDeAgrupador(ag.id);
                      const nHijosBridge = Array.isArray(ag.item_ids)
                        ? ag.item_ids.length
                        : (ag.items_count ?? ag.items_total ?? hijos.length);
                      if (nHijosBridge === 0 && hijos.length === 0 && (filtroTexto || filtroEstado)) return null;
                      return (
                        <Fragment key={`ag-block-${ag.id}`}>
                          <tr key={`ag-${ag.id}`} style={{ background: isDarkMode(theme) ? "rgba(0,175,197,0.04)" : "rgba(0,175,197,0.03)" }}>
                            <td style={{ ...tdStyle, paddingLeft:28, fontWeight:600, color: col.textPrimary }}>
                              <span style={{ color: tTok.primary }}>└──</span> {ag.codigo_wbs ? `${ag.codigo_wbs} · ` : ""}{ag.nombre}
                              <span style={{ fontSize:11, color:col.textMuted, marginLeft:8 }}>({nHijosBridge} ítem{nHijosBridge !== 1 ? "s" : ""}{hijos.length < nHijosBridge ? " · cargando…" : ""})</span>
                              {perms?.editar && (
                                <button
                                  type="button"
                                  style={{ ...S.btn("ghost", true), marginLeft: 8, fontSize: 10, padding: "1px 6px" }}
                                  data-cc-tooltip="Editar: agregar o quitar ítems del agrupador"
                                  data-cc-tooltip-variant="help"
                                  aria-label="Editar agrupador"
                                  onClick={(e) => { e.stopPropagation(); abrirAgrupadorModal("edit", ag); }}
                                >
                                  ✎
                                </button>
                              )}
                              {perms?.eliminar && (
                                <button
                                  type="button"
                                  style={{ ...S.btn("ghost", true), marginLeft: 4, fontSize: 11, padding: "1px 6px", color: "#ef4444" }}
                                  data-cc-tooltip="Eliminar agrupador"
                                  data-cc-tooltip-variant="short"
                                  aria-label="Eliminar agrupador"
                                  onClick={(e) => { e.stopPropagation(); solicitarEliminarAgrupador(ag); }}
                                >
                                  🗑
                                </button>
                              )}
                            </td>
                            <td style={tdStyle} colSpan={4} />
                            <td style={{ ...tdStyle, color:"#22c55e", fontWeight:700, fontSize:12, textAlign:"right" }}>
                              {fmt(ag.precio_unitario_suma_hijos)}
                            </td>
                            <td style={{ ...tdStyle, fontSize:12, textAlign:"right", color:col.textSecondary, fontWeight:600 }}>
                              {fmtCant(sumHijos(hijos, cantidadItem))}
                            </td>
                            <td style={{ ...tdStyle, fontSize:12, textAlign:"right", color:"#22c55e", fontWeight:700 }}>
                              {fmt(sumHijos(hijos, valorTotalItem))}
                            </td>
                            {esModoAprobadas && (
                              <td style={{ ...tdStyle, fontSize:12, textAlign:"right", color: sumHijos(hijos, deltaCantItem) !== 0 ? "#f59e0b" : col.textMuted, fontWeight:600 }}>
                                {sumHijos(hijos, deltaCantItem) === 0 ? "—" : fmtCant(sumHijos(hijos, deltaCantItem))}
                              </td>
                            )}
                            <td style={tdStyle}><span style={{ fontSize:11, color:col.textMuted }}>Σ hijos</span></td>
                            {perms?.eliminar && <td style={tdStyle} />}
                          </tr>
                          {hijos.map(item => filaItemPrecio(item, { paddingLeft: 48 }))}
                        </Fragment>
                      );
                    })}
                  </Fragment>
                )).concat(
                  itemsSinAgrupadorTodos.length > 0 ? [
                    <Fragment key="sin-agrupador-global">
                      <tr style={{ background: isDarkMode(theme) ? "rgba(245,158,11,0.08)" : "rgba(245,158,11,0.1)" }}>
                        <td
                          colSpan={numColsTabla}
                          style={{ ...tdStyle, fontWeight:700, color:"#b45309", fontSize:13, padding:"10px 12px" }}
                          data-cc-tooltip={`Ítems del Listado sin ningún agrupador WBS (${itemsSinAgrupadorTodos.length})`}
                          data-cc-tooltip-variant="help"
                        >
                          ⚠ Sin agrupador ({itemsSinAgrupadorTodos.length})
                        </td>
                      </tr>
                      {[...new Set(itemsSinAgrupadorTodos.map(i => i.capitulo || "").filter(Boolean))]
                        .sort(cmpNatural)
                        .map(capSin => (
                          <Fragment key={`sin-cap-${capSin}`}>
                            <tr style={{ background: isDarkMode(theme) ? "rgba(245,158,11,0.04)" : "rgba(245,158,11,0.05)" }}>
                              <td colSpan={numColsTabla} style={{ ...tdStyle, paddingLeft:28, fontSize:12, color:"#b45309", fontWeight:600 }}>
                                📁 {capSin}
                                <span style={{ fontSize:11, color:col.textMuted, marginLeft:8, fontWeight:500 }}>
                                  ({itemsSinAgruparCap(capSin).length})
                                </span>
                              </td>
                            </tr>
                            {itemsSinAgruparCap(capSin).map(item => filaItemPrecio(item, {
                              paddingLeft: 48,
                              hoverBg: "rgba(245,158,11,0.06)",
                            }))}
                          </Fragment>
                        ))}
                    </Fragment>,
                  ] : [],
                )
              ) : (
                capitulosVistaLista.map(cap => {
                  const capsItems = itemsFiltrados.filter(i => (i.capitulo || "") === cap);
                  if (capsItems.length === 0) return null;
                  return (
                    <Fragment key={`lista-cap-${cap}`}>
                      <tr style={{ background: isDarkMode(theme) ? "rgba(0,175,197,0.08)" : "rgba(0,175,197,0.06)" }}>
                        <td colSpan={numColsTabla} style={{ ...tdStyle, fontWeight:700, color: tTok.primary, fontSize:13, padding:"10px 12px" }}>
                          📁 {cap}
                        </td>
                      </tr>
                      {capsItems.map(item => filaItemPrecio(item, { paddingLeft: 28 }))}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* ══════════════ SELECTOR AGRUPADORES (independiente; no apila sobre detalle) ══════════════ */}
      {popup && showAgrupadorPicker && (
        <ListadoAgrupadorMultiPicker
          theme={theme}
          tTok={tTok}
          overlayStyle={overlayStyle}
          modalStyle={modalStyle}
          labelStyle={labelStyle}
          inputStyle={inputStyle}
          S={S}
          item={popup}
          agrupadores={agrupadores}
          selectedIds={popupAgrupadorIds}
          fmt={fmt}
          onCancel={() => setShowAgrupadorPicker(false)}
          onConfirm={(ids) => {
            setPopupAgrupadorIds(ids);
            setShowAgrupadorPicker(false);
          }}
        />
      )}

      {/* ══════════════ POPUP DETALLE ══════════════ */}
      {popup && !showAgrupadorPicker && (
        <div style={overlayStyle} onClick={e => e.target===e.currentTarget && (setPopup(null), setShowAgrupadorPicker(false))}>
          <div style={modalStyle(1100)}>
            <CcModalBrandHeader theme={theme} />
<div style={modalHead}>
              <div>
                <div style={{ fontSize:10,color:col.textSecondary,letterSpacing:1,textTransform:"uppercase",marginBottom:3 }}>Detalle del Precio</div>
                <div style={{ fontSize:17,fontWeight:700,color:col.textPrimary,fontFamily:"'Rajdhani',sans-serif" }}>
                  {popup.item_numero} — {(popup.descripcion||"").substring(0,55)}{(popup.descripcion||"").length>55?"...":""}
                </div>
              </div>
              <div style={{ display:"flex",alignItems:"center",gap:12 }}>
                <span style={{ ...S.badge(popupEsAprobado?"aprobado":"pendiente"),fontSize:12,padding:"5px 14px" }}>
                  {popupEsAprobado?"✓ Aprobado":"⏳ Pendiente"}
                </span>
                <button style={S.closeBtn(theme)} onClick={() => { setPopup(null); setShowAgrupadorPicker(false); }}>✕</button>
              </div>
            </div>

            <div style={{display:"flex",flex:1,overflow:"hidden"}}>

              {/* ── Panel izquierdo: formulario ── */}
              <div style={{flex:"0 0 56%",padding:"10px 14px",overflowY:"auto",borderRight:`1px solid ${tTok.border}`}}>
                <div style={{...secTitle,marginBottom:10}}>Información del Precio</div>

                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:10}}>
                  <div>
                    <div style={labelStyle}>Capítulo</div>
                    {perms?.editar ? (
                      !capModoCustomP ? (
                        <select style={selectStyle} value={capitulosUnicos.includes(popup.capitulo||"")?popup.capitulo||"":""}
                          onChange={e=>{if(e.target.value==="__custom__"){setCapModoCustomP(true);setCapCustomP("");}else setPopupField("capitulo",e.target.value);}}>
                          <option value="">-- Selecciona --</option>
                          {capitulosUnicos.map(c=><option key={c} value={c}>{c}</option>)}
                          {popup.capitulo && !capitulosUnicos.includes(popup.capitulo) && <option value={popup.capitulo}>{popup.capitulo}</option>}
                          <option value="__custom__">+ Agregar capítulo...</option>
                        </select>
                      ) : (
                        <div style={{display:"flex",gap:6}}>
                          <input style={inputStyle} placeholder="Nuevo capítulo" value={capCustomP} onChange={e=>setCapCustomP(e.target.value)}
                            onKeyDown={e=>{if(e.key==="Enter"&&capCustomP.trim()){setPopupField("capitulo",capCustomP.trim());setCapModoCustomP(false);}}} />
                          <button style={S.btn("primary",true)} onClick={()=>{if(capCustomP.trim()){setPopupField("capitulo",capCustomP.trim());setCapModoCustomP(false);}}}>+</button>
                          <button style={S.btn("ghost",true)} onClick={()=>setCapModoCustomP(false)}>✕</button>
                        </div>
                      )
                    ) : (
                      <input style={{...inputStyle,opacity:0.55}} value={popup.capitulo||""} disabled />
                    )}
                  </div>
                  <div>
                    <div style={labelStyle}>Competencia</div>
                    <CompetenciaSelect
                      contratoId={contratoId}
                      call={call}
                      value={popup.competencia || ""}
                      disabled={!perms?.editar}
                      onChange={v => setPopupField("competencia", v)}
                      style={{ ...selectStyle, opacity: perms?.editar ? 1 : 0.55, width: "100%" }}
                    />
                  </div>
                </div>

                <div style={{marginBottom:10}}>
                  <div style={labelStyle}>Agrupador WBS</div>
                  {(() => {
                    const assigned = (popupAgrupadorIds || [])
                      .map((id) => agrupadorById[id] || agrupadorById[String(id)])
                      .filter(Boolean);
                    const codesLabel = assigned
                      .map((ag) => ag.codigo_wbs || ag.nombre)
                      .filter(Boolean)
                      .join(" · ");
                    const namesTip = assigned
                      .map((ag) => (ag.codigo_wbs ? `${ag.codigo_wbs} · ${ag.nombre}` : ag.nombre))
                      .join(" · ");
                    if (!perms?.editar) {
                      return (
                        <div style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 38 }}>
                          {assigned.length ? (
                            <span
                              style={{ ...inputStyle, opacity: 0.55, display: "block", flex: 1 }}
                              data-cc-tooltip={namesTip}
                              data-cc-tooltip-variant="help"
                            >
                              {codesLabel}
                            </span>
                          ) : (
                            <span
                              style={{ color: "#f59e0b", fontSize: 16, lineHeight: 1 }}
                              data-cc-tooltip="Sin agrupador asignado"
                              data-cc-tooltip-variant="help"
                              aria-label="Sin agrupador"
                            >⚠</span>
                          )}
                        </div>
                      );
                    }
                    return (
                      <button
                        type="button"
                        style={{
                          ...selectStyle,
                          width: "100%",
                          textAlign: "left",
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          minHeight: 38,
                        }}
                        onClick={() => setShowAgrupadorPicker(true)}
                        data-cc-tooltip={assigned.length ? namesTip : "Asignar agrupadores WBS"}
                        data-cc-tooltip-variant="help"
                        aria-label="Agrupador WBS"
                      >
                        {assigned.length ? (
                          <span style={{ fontWeight: 600, color: tTok.primary }}>{codesLabel}</span>
                        ) : (
                          <span
                            style={{ color: "#f59e0b", fontSize: 16, lineHeight: 1 }}
                            data-cc-tooltip="Sin agrupador — toque para asignar"
                            data-cc-tooltip-variant="help"
                            aria-label="Sin agrupador"
                          >⚠</span>
                        )}
                        <span style={{ color: col.textMuted, fontSize: 12 }}>▾</span>
                      </button>
                    );
                  })()}
                </div>

                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:10}}>
                  <div>
                    <div style={labelStyle}>Ítem *</div>
                    <input style={{...inputStyle,opacity:perms?.editar?1:0.55}} value={popup.item_numero||""} disabled={!perms?.editar} onChange={e=>setPopupField("item_numero",e.target.value)} />
                  </div>
                  <div>
                    <div style={labelStyle}>Tipo de Precio *</div>
                    <select style={{...selectStyle,opacity:perms?.editar?1:0.55}} value={popup.tipo_precio||""} disabled={!perms?.editar} onChange={e=>cambiarTipoPopup(e.target.value)}>
                      <option value="">-- Selecciona --</option>
                      <option value="Precio Contractual">Precio Contractual</option>
                      <option value="Precio No Previsto">Precio No Previsto</option>
                    </select>
                  </div>
                </div>

                <div style={{marginBottom:10}}>
                  <div style={labelStyle}>Descripción *</div>
                  <input style={{...inputStyle,opacity:perms?.editar?1:0.55}} value={popup.descripcion||""} disabled={!perms?.editar} onChange={e=>setPopupField("descripcion",e.target.value)} />
                </div>

                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:10,marginBottom:10}}>
                  <div>
                    <div style={labelStyle}>Unidad *</div>
                    {perms?.editar ? (
                      <UnidadSelector value={popup.unidad||""} onChange={v=>setPopupField("unidad",v)}
                        modoCustom={uModoCustomP} setModoCustom={setUModoCustomP}
                        uCustom={uCustomP} setUCustom={setUCustomP} />
                    ) : (
                      <input style={{...inputStyle,opacity:0.55}} value={popup.unidad||""} disabled />
                    )}
                  </div>
                  <div>
                    <div style={labelStyle}>Valor Unitario *</div>
                    <input style={{...inputStyle,opacity:perms?.editar?1:0.55}} type="number" value={popup.precio_unitario||""} disabled={!perms?.editar} onChange={e=>setPopupField("precio_unitario",parseFloat(e.target.value)||0)} />
                  </div>
                  <div>
                    <div style={labelStyle}>Costo Directo</div>
                    <div style={{...inputStyle,opacity:0.5,pointerEvents:"none",color:"#22c55e",fontWeight:600}}>
                      {statsLoading?"...":fmt(stats?Math.round((stats.cant_presupuestada||0)*(popup.precio_unitario||0)):null)}
                    </div>
                  </div>
                </div>

                <div style={{marginBottom:10}}>
                  <div style={labelStyle}>Especificación Técnica *</div>
                  <textarea style={{...inputStyle,resize:"vertical",minHeight:54,opacity:perms?.editar?1:0.55}} value={popup.especificacion_tecnica||""} disabled={!perms?.editar} onChange={e=>setPopupField("especificacion_tecnica",e.target.value)} />
                </div>

                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:10}}>
                  <div>
                    <div style={labelStyle}>Acta de Fijación {!popupEsContractual?"*":""}</div>
                    <input style={{...inputStyle,opacity:(!perms?.editar||popupEsContractual)?0.45:1}}
                      value={popup.acta_fijacion||""} disabled={!perms?.editar||popupEsContractual}
                      placeholder={popupEsContractual?"Contractual (automático)":"Número de acta"}
                      onChange={e=>setPopupField("acta_fijacion",e.target.value.replace(/[^0-9]/g,""))} />
                  </div>
                  <div>
                    <div style={labelStyle}>Acta Modificatoria {!popupEsContractual?"*":""}</div>
                    <input style={{...inputStyle,opacity:(!perms?.editar||popupEsContractual)?0.45:1}}
                      value={popup.acta_modificatoria||""} disabled={!perms?.editar||popupEsContractual}
                      placeholder={popupEsContractual?"N/A":"Número de acta modificatoria"}
                      onChange={e=>setPopupField("acta_modificatoria",e.target.value.replace(/[^0-9]/g,""))} />
                  </div>
                </div>

                <div style={{marginBottom:10}}>
                  <div style={labelStyle}>Tipo de Cálculo *</div>
                  <select style={{...selectStyle,opacity:perms?.editar?1:0.55}} value={popup.tipo_calculo||""} disabled={!perms?.editar} onChange={e=>setPopupField("tipo_calculo",e.target.value)}>
                    <option value="">-- Selecciona --</option>
                    <option value="AIU">AIU</option>
                    <option value="IVA">IVA</option>
                  </select>
                </div>
                <div>
                  <div style={labelStyle}>Observaciones</div>
                  <textarea style={{...inputStyle,resize:"vertical",minHeight:46,opacity:perms?.editar?1:0.55}} value={popup.observaciones||""} disabled={!perms?.editar} onChange={e=>setPopupField("observaciones",e.target.value)} />
                </div>
              </div>

              {/* ── Panel derecho: balance + validación ── */}
              <div style={{flex:"0 0 44%",padding:"14px 20px",overflowY:"auto",display:"flex",flexDirection:"column",gap:18}}>

                <div>
                  <div style={{...secTitle,marginBottom:10}}>Balance Presupuesto vs Cobro</div>
                  {statsLoading ? (
                    <div style={{color:"#4a7a87",fontSize:13,padding:"6px 0"}}>Calculando estadísticas...</div>
                  ) : stats ? (
                    (() => {
                    const CardBalance = ({label, cant, costo, color, bg, border}) => (
                      <div style={{background:bg,border:`1px solid ${border}`,borderRadius:8,padding:"8px 12px",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                        <div>
                          <div style={{fontSize:9,color:"#4a7a87",letterSpacing:0.8,textTransform:"uppercase",marginBottom:2}}>{label}</div>
                          <div style={{fontSize:16,fontWeight:700,color}}>{fmtCant(cant)}</div>
                          <div style={{fontSize:10,color:"#4a7a87",marginTop:1}}>{popup.unidad||""}</div>
                        </div>
                        <div style={{textAlign:"right"}}>
                          <div style={{fontSize:9,color:"#4a7a87",marginBottom:2}}>Costo Directo</div>
                          <div style={{fontSize:13,fontWeight:700,color}}>{fmt(costo)}</div>
                        </div>
                      </div>
                    );
                    const bPptoCant  = stats.balance_cant;
                    const bLiqCant   = stats.balance_liq_cant ?? 0;
                    const hayLiq     = (stats.cant_liquidacion ?? 0) > 0;
                    return (
                      <div style={{display:"flex",flexDirection:"column",gap:6}}>
                        {/* ── Grupo 1: Presupuesto vs Cobro ── */}
                        <div style={{fontSize:9,color:"#00afc5",fontWeight:700,letterSpacing:1,textTransform:"uppercase",marginBottom:2}}>📋 Presupuesto de Obra vs Cobro</div>
                        <CardBalance label="Presupuestado"
                          cant={stats.cant_presupuestada} costo={stats.costo_presupuestado}
                          color="#00afc5" bg="rgba(0,175,197,0.06)" border="rgba(0,175,197,0.2)" />
                        <CardBalance label="Cobrado"
                          cant={stats.cant_cobrada} costo={stats.costo_cobrado}
                          color="#22c55e" bg="rgba(34,197,94,0.06)" border="rgba(34,197,94,0.2)" />
                        <CardBalance
                          label={bPptoCant>=0?"Disponible por cobrar":"Excedido"}
                          cant={bPptoCant} costo={stats.balance_costo}
                          color={bPptoCant>=0?"#22c55e":"#ef4444"}
                          bg={bPptoCant>=0?"rgba(34,197,94,0.06)":"rgba(239,68,68,0.06)"}
                          border={bPptoCant>=0?"rgba(34,197,94,0.2)":"rgba(239,68,68,0.2)"} />

                        {/* ── Grupo 2: Liquidación vs Cobro ── */}
                        <div style={{fontSize:9,color:"#a78bfa",fontWeight:700,letterSpacing:1,textTransform:"uppercase",marginTop:6,marginBottom:2}}>⚖️ Obra Ejecutada vs Cobro</div>
                        <CardBalance label="Liquidación (Obra Ejecutada)"
                          cant={stats.cant_liquidacion??0} costo={stats.costo_liquidacion??0}
                          color="#a78bfa" bg="rgba(167,139,250,0.06)" border="rgba(167,139,250,0.2)" />
                        <CardBalance
                          label={bLiqCant>=0?"Por Cobrar":"Por Devolución"}
                          cant={bLiqCant} costo={stats.balance_liq_costo??0}
                          color={bLiqCant>=0?"#22c55e":"#f59e0b"}
                          bg={bLiqCant>=0?"rgba(34,197,94,0.06)":"rgba(245,158,11,0.06)"}
                          border={bLiqCant>=0?"rgba(34,197,94,0.2)":"rgba(245,158,11,0.2)"} />
                        {!hayLiq && (
                          <div style={{fontSize:11,color:"#4a7a87",fontStyle:"italic",textAlign:"center",paddingTop:4}}>
                            Sin registros de Obra Ejecutada para este ítem
                          </div>
                        )}
                      </div>
                    );
                  })()
                  ) : (
                    <div style={{color:"#4a7a87",fontSize:13}}>No se pudieron cargar las estadísticas.</div>
                  )}
                </div>

                <div style={{borderTop:`1px solid ${tTok.border}`,paddingTop:10}}>
                  <div style={{...secTitle,marginBottom:10}}>Validación del Precio</div>
                  <div style={{display:"flex",flexDirection:"column",gap:12,alignItems:"flex-start"}}>
                    <span style={{...S.badge(popupEsAprobado?"aprobado":"pendiente"),fontSize:13,padding:"6px 16px"}}>
                      {popupEsAprobado?"✓ Precio Aprobado":"⏳ Pendiente de Aprobación"}
                    </span>
                    {perms?.validar && !popupEsAprobado && !popupEsContractual && (
                      <span style={{fontSize:12,color:puedeAprobarNP?"#22c55e":"#f59e0b",lineHeight:1.6}}>
                        {puedeAprobarNP
                          ? "✓ Condiciones cumplidas — guarda los cambios para aprobar"
                          : "⚠ Complete Acta de Fijación y Acta Modificatoria (número > 0) para aprobar"}
                      </span>
                    )}
                    {perms?.validar && popupEsAprobado && (
                      <div style={{display:"flex",flexDirection:"column",gap:8,width:"100%",alignItems:"flex-start"}}>
                        <button style={S.btn("primary",true)} onClick={recalcular} disabled={recalculando}>
                          {recalculando?"Recalculando...":"⟳ Recalcular Cobros"}
                        </button>
                        {recalcMsg && (
                          <div
                            style={{
                              ...S.alert(recalcMsg.type),
                              width: "100%",
                              boxSizing: "border-box",
                              margin: 0,
                            }}
                          >
                            {recalcMsg.text}
                            <span
                              onClick={() => setRecalcMsg(null)}
                              style={{ float: "right", cursor: "pointer", opacity: 0.6 }}
                            >
                              ✕
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

              </div>
            </div>

            <div style={modalFoot}>
              <button style={S.btn("ghost")} onClick={() => { setPopup(null); setPopupOriginal(null); setMetaImpacto(null); setShowAgrupadorPicker(false); }}>Cerrar</button>
              {perms?.editar && (
                <button style={S.btn("primary")} onClick={guardarEdicion} disabled={saving || metaImpactoLoading}>
                  {metaImpactoLoading ? "Calculando impacto..." : saving ? "Guardando..." : "💾 Guardar cambios"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Advertencia institucional: impacto ítem / descripción / unidad ── */}
      {metaImpacto && (
        <div
          style={{ ...overlayStyle, zIndex: 10050 }}
          onClick={(e) => e.target === e.currentTarget && !saving && setMetaImpacto(null)}
        >
          <div style={{ ...modalStyle(560), padding: 0 }} onClick={(e) => e.stopPropagation()}>
            <CcModalBrandHeader theme={theme} />
<div style={{
              ...modalHead,
              background: isDarkMode(theme) ? "rgba(180,83,9,0.18)" : "rgba(254,243,199,0.95)",
              borderBottom: `1px solid ${isDarkMode(theme) ? "rgba(245,158,11,0.35)" : "#f59e0b"}`,
            }}>
              <div>
                <div style={{ fontSize: 17, fontWeight: 700, color: col.textPrimary, fontFamily: "'Rajdhani',sans-serif" }}>
                  Advertencia: cambio en ficha del ítem
                </div>
                <div style={{ fontSize: 11, color: col.textSecondary, marginTop: 2 }}>
                  Ítem · descripción · unidad se resuelven en vivo desde el listado
                </div>
              </div>
              <button type="button" style={S.closeBtn(theme)} onClick={() => !saving && setMetaImpacto(null)} disabled={saving}>✕</button>
            </div>
            <div style={{ ...modalScroll, padding: "16px 20px" }}>
              <p style={{ fontSize: "var(--cc-sm)", color: col.textPrimary, lineHeight: 1.55, margin: "0 0 12px" }}>
                Está por modificar{" "}
                <strong>
                  {(metaImpacto.campos_cambiados || []).map((c) => (
                    c === "item_numero" ? "número de ítem"
                      : c === "descripcion" ? "descripción"
                        : c === "unidad" ? "unidad" : c
                  )).join(", ") || "la ficha del ítem"}
                </strong>
                {" "}del ítem <strong>{popup?.item_numero || metaImpacto.item_numero}</strong>.
                Los registros asociados en Presupuesto y SicoeObra reflejarán el cambio de inmediato.
                {" "}<strong>Esta acción no se puede deshacer.</strong>
              </p>
              <div style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 8,
                marginBottom: 14,
              }}>
                {[
                  { label: "Registros Presupuesto", value: metaImpacto.presupuesto_count ?? 0 },
                  { label: "Registros SicoeObra", value: metaImpacto.sicoe_registros_count ?? 0 },
                  { label: "Actas RPO", value: metaImpacto.actas_rpo_count ?? 0 },
                  { label: "Reportes", value: metaImpacto.reportes_count ?? 0 },
                ].map((card) => (
                  <div key={card.label} style={{
                    border: `1px solid ${tTok.border}`,
                    borderRadius: 8,
                    padding: "10px 12px",
                    background: isDarkMode(theme) ? "rgba(0,175,197,0.06)" : "rgba(14,116,144,0.04)",
                  }}>
                    <div style={{ fontSize: 10, color: col.textSecondary, textTransform: "uppercase", letterSpacing: 0.6 }}>{card.label}</div>
                    <div style={{ fontSize: 22, fontWeight: 700, color: tTok.primary, fontFamily: "'Rajdhani',sans-serif" }}>
                      {Number(card.value).toLocaleString("es-CO")}
                    </div>
                  </div>
                ))}
              </div>

              {(metaImpacto.actas_rpo || []).length > 0 && (
                <div style={{ marginBottom: 12 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: col.textPrimary, marginBottom: 6 }}>Actas RPO afectadas</div>
                  <div style={{
                    maxHeight: 120,
                    overflowY: "auto",
                    border: `1px solid ${tTok.border}`,
                    borderRadius: 8,
                    padding: "6px 10px",
                    fontSize: "var(--cc-sm)",
                  }}>
                    {(metaImpacto.actas_rpo || []).map((a) => (
                      <div key={a.id} style={{ padding: "4px 0", borderBottom: `1px solid ${tTok.border}55` }}>
                        Acta RPO {a.numero_rpo ?? a.id}
                        {a.firmada ? " · firmada" : ""}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(metaImpacto.reportes || []).length > 0 && (
                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: col.textPrimary, marginBottom: 6 }}>Reportes afectados</div>
                  <div style={{
                    maxHeight: 140,
                    overflowY: "auto",
                    border: `1px solid ${tTok.border}`,
                    borderRadius: 8,
                    padding: "6px 10px",
                    fontSize: "var(--cc-sm)",
                  }}>
                    {(metaImpacto.reportes || []).slice(0, 80).map((r) => (
                      <div key={r.id} style={{ padding: "4px 0", borderBottom: `1px solid ${tTok.border}55` }}>
                        Reporte {r.numero_reporte ?? r.id}
                        {r.numero_rpo != null ? ` · Acta RPO ${r.numero_rpo}` : ""}
                        {r.estado ? ` · ${r.estado}` : ""}
                      </div>
                    ))}
                    {(metaImpacto.reportes || []).length > 80 && (
                      <div style={{ paddingTop: 6, color: col.textSecondary }}>
                        … y {(metaImpacto.reportes.length - 80).toLocaleString("es-CO")} más
                      </div>
                    )}
                  </div>
                </div>
              )}

              {(metaImpacto.presupuesto_count ?? 0) === 0
                && (metaImpacto.sicoe_registros_count ?? 0) === 0 && (
                <p style={{ fontSize: "var(--cc-sm)", color: col.textSecondary, margin: "8px 0 0" }}>
                  No hay registros asociados actualmente; el cambio solo afecta la ficha del listado.
                </p>
              )}
            </div>
            <div style={modalFoot}>
              <button type="button" style={S.btn("ghost")} onClick={() => setMetaImpacto(null)} disabled={saving}>
                Cancelar
              </button>
              <button type="button" style={S.btn("danger")} onClick={confirmarGuardadoMeta} disabled={saving}>
                {saving ? "Guardando..." : "Confirmar y guardar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════ MODAL CREAR PRECIO ══════════════ */}
      {showCrear && (
        <div style={overlayStyle} onClick={e => e.target===e.currentTarget && setShowCrear(false)}>
          <div style={modalStyle(760)}>
            <CcModalBrandHeader theme={theme} />
<div style={modalHead}>
              <div>
                <div style={{ fontSize:17,fontWeight:700,color:col.textPrimary,fontFamily:"'Rajdhani',sans-serif" }}>Crear Nuevo Precio</div>
                <div style={{ fontSize:11,color:col.textSecondary,marginTop:2 }}>Complete los campos para agregar un precio al listado</div>
              </div>
              <button style={S.closeBtn(theme)} onClick={() => setShowCrear(false)}>✕</button>
            </div>

            <div style={modalScroll}>
              <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:14,marginBottom:14 }}>
                <div>
                  <div style={labelStyle}>Capítulo</div>
                  {!capModoCustomC ? (
                    <select style={selectStyle} value={capitulosUnicos.includes(crearForm.capitulo)?crearForm.capitulo:""}
                      onChange={e=>{if(e.target.value==="__custom__"){setCapModoCustomC(true);setCapCustomC("");}else setCF("capitulo",e.target.value);}}>
                      <option value="">-- Selecciona --</option>
                      {capitulosUnicos.map(c=><option key={c} value={c}>{c}</option>)}
                      <option value="__custom__">+ Agregar capítulo...</option>
                    </select>
                  ) : (
                    <div style={{display:"flex",gap:6}}>
                      <input style={inputStyle} placeholder="Nuevo capítulo" value={capCustomC} onChange={e=>setCapCustomC(e.target.value)}
                        onKeyDown={e=>{if(e.key==="Enter"&&capCustomC.trim()){setCF("capitulo",capCustomC.trim());setCapModoCustomC(false);}}} />
                      <button style={S.btn("primary",true)} onClick={()=>{if(capCustomC.trim()){setCF("capitulo",capCustomC.trim());setCapModoCustomC(false);}}}>+</button>
                      <button style={S.btn("ghost",true)} onClick={()=>setCapModoCustomC(false)}>✕</button>
                    </div>
                  )}
                </div>
                <div>
                  <div style={labelStyle}>Competencia</div>
                  <CompetenciaSelect
                    contratoId={contratoId}
                    call={call}
                    value={crearForm.competencia}
                    onChange={v => setCF("competencia", v)}
                    style={selectStyle}
                  />
                </div>
              </div>

              <div style={{ marginBottom:14 }}>
                <div style={labelStyle}>Agrupador WBS</div>
                <select style={selectStyle} value={crearForm.agrupador_id || ""}
                  onChange={e => setCF("agrupador_id", e.target.value)}>
                  <option value="">— Sin agrupador —</option>
                  {(agrupadoresPorCapitulo[crearForm.capitulo || ""] || []).map(ag => (
                    <option key={ag.id} value={ag.id}>
                      {ag.codigo_wbs ? `${ag.codigo_wbs} · ` : ""}{ag.nombre}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:14,marginBottom:14 }}>
                <div>
                  <div style={labelStyle}>Ítem *</div>
                  <input style={inputStyle} value={crearForm.item_numero} onChange={e=>setCF("item_numero",e.target.value)} placeholder="Ej: 1.01" />
                </div>
                <div>
                  <div style={labelStyle}>Tipo de Precio *</div>
                  <select style={selectStyle} value={crearForm.tipo_precio} onChange={e=>cambiarTipoCrear(e.target.value)}>
                    <option value="">-- Selecciona --</option>
                    <option value="Precio Contractual">Precio Contractual</option>
                    <option value="Precio No Previsto">Precio No Previsto</option>
                  </select>
                </div>
              </div>

              <div style={{ marginBottom:14 }}>
                <div style={labelStyle}>Descripción *</div>
                <input style={inputStyle} value={crearForm.descripcion} onChange={e=>setCF("descripcion",e.target.value)} />
              </div>

              <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:14,marginBottom:14 }}>
                <div>
                  <div style={labelStyle}>Unidad *</div>
                  <UnidadSelector value={crearForm.unidad} onChange={v=>setCF("unidad",v)}
                    modoCustom={uModoCustomC} setModoCustom={setUModoCustomC}
                    uCustom={uCustomC} setUCustom={setUCustomC} />
                </div>
                <div>
                  <div style={labelStyle}>Valor Unitario *</div>
                  <input style={inputStyle} type="number" value={crearForm.precio_unitario} onChange={e=>setCF("precio_unitario",e.target.value)} placeholder="0" />
                </div>
              </div>

              <div style={{ marginBottom:14 }}>
                <div style={labelStyle}>Especificación Técnica *</div>
                <textarea style={{...inputStyle,resize:"vertical",minHeight:80}} value={crearForm.especificacion_tecnica} onChange={e=>setCF("especificacion_tecnica",e.target.value)} />
              </div>

              <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:14,marginBottom:14 }}>
                <div>
                  <div style={labelStyle}>Acta de Fijación {!crearEsContractual?"*":""}</div>
                  <input style={{...inputStyle,opacity:crearEsContractual?0.45:1}}
                    value={crearForm.acta_fijacion} disabled={crearEsContractual}
                    placeholder={crearEsContractual?"Contractual (automático)":"Número de acta"}
                    onChange={e=>setCF("acta_fijacion",e.target.value.replace(/[^0-9]/g,""))} />
                </div>
                <div>
                  <div style={labelStyle}>Acta Modificatoria {!crearEsContractual?"*":""}</div>
                  <input style={{...inputStyle,opacity:crearEsContractual?0.45:1}}
                    value={crearForm.acta_modificatoria} disabled={crearEsContractual}
                    placeholder={crearEsContractual?"N/A":"Número de acta modificatoria"}
                    onChange={e=>setCF("acta_modificatoria",e.target.value.replace(/[^0-9]/g,""))} />
                </div>
              </div>

              <div style={{ marginBottom:14 }}>
                <div style={labelStyle}>Tipo de Cálculo *</div>
                <select style={selectStyle} value={crearForm.tipo_calculo} onChange={e=>setCF("tipo_calculo",e.target.value)}>
                  <option value="">-- Selecciona --</option>
                  <option value="AIU">AIU</option>
                  <option value="IVA">IVA</option>
                </select>
              </div>
              <div style={{ marginBottom:8 }}>
                <div style={labelStyle}>Observaciones</div>
                <textarea style={{...inputStyle,resize:"vertical",minHeight:60}} value={crearForm.observaciones} onChange={e=>setCF("observaciones",e.target.value)} />
              </div>
            </div>
            <div style={modalFoot}>
              <button style={S.btn("ghost")} onClick={() => setShowCrear(false)}>Cancelar</button>
              <button style={S.btn("primary")} onClick={crearPrecio} disabled={creating}>{creating?"Creando...":"✓ Crear Precio"}</button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════ MODAL AGRUPADOR ══════════════ */}
      {showAgrupador && (
        <div style={overlayStyle} onClick={e => e.target===e.currentTarget && cerrarAgrupadorModal()}>
          <div style={modalStyle(MODAL_AGRUPADOR_ANCHO_CREAR)} onClick={e => e.stopPropagation()}>
            <CcModalBrandHeader theme={theme} />
<form onSubmit={(e) => e.preventDefault()}>
            <div style={modalHead}>
              <div>
                <div style={agTypo.modalTitle}>
                  {showAgrupador.mode === "edit" ? "Editar Agrupador" : "Crear Agrupador"}
                </div>
                <div style={agTypo.modalSub}>
                  {showAgrupador.mode === "create"
                    ? "El código WBS se asigna automáticamente. Ítems de un capítulo → 1.A…; de varios → transversal T.A…"
                    : "Modifique el nombre y los ítems. Si mezcla capítulos, pasa a transversal (nuevo código T.*)."}
                </div>
              </div>
              <button type="button" style={S.closeBtn(theme)} onClick={cerrarAgrupadorModal}>✕</button>
            </div>
            <div style={modalScroll}>
              {showAgrupador.mode === "edit" && showAgrupador.codigo_wbs && (
                <div style={{ marginBottom:14 }}>
                  <div style={labelStyle}>Código WBS</div>
                  <input
                    style={{ ...inputStyle, opacity:0.55, fontWeight:600 }}
                    value={showAgrupador.codigo_wbs}
                    disabled
                  />
                </div>
              )}
              <div style={{ marginBottom:16 }}>
                <div style={labelStyle}>Nombre del agrupador *</div>
                <input style={inputStyle} value={agrupadorForm.nombre}
                  onChange={e => setAgrupadorForm(p => ({ ...p, nombre: e.target.value }))}
                  placeholder="Ej: Capas Granulares"
                  autoFocus={showAgrupador.mode === "create"} />
              </div>

              {seraTransversal && (
                <div style={{
                  marginBottom:12, padding:"8px 12px", borderRadius:8,
                  background: isDarkMode(theme) ? "rgba(0,175,197,0.1)" : "rgba(0,119,182,0.08)",
                  border: `1px solid ${tTok.border}`,
                  display:"flex", alignItems:"center", gap:8, fontSize:"var(--cc-sm)", color:tTok.text,
                }}>
                  <span
                    data-cc-tooltip="Ítems de varios capítulos: se creará/actualizará como agrupador transversal (código T.A, T.B…)"
                    data-cc-tooltip-variant="help"
                    style={{ fontWeight:800, color:tTok.primary, cursor:"help" }}
                    aria-label="Transversal"
                  >⊞</span>
                  <span><strong>Transversal</strong> — código propio fuera de los capítulos</span>
                </div>
              )}

              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:16, minHeight:380 }}>
                {/* ── Panel izquierdo: ítems del capítulo / búsqueda ── */}
                <div style={{
                  border:`1px solid ${tTok.border}`, borderRadius:10,
                  display:"flex", flexDirection:"column", overflow:"hidden",
                  background: isDarkMode(theme) ? "rgba(0,0,0,0.15)" : "rgba(248,250,252,0.6)",
                }}>
                  <div style={{
                    padding:"10px 12px", borderBottom:`1px solid ${tTok.border}`,
                    background: modalHeadBg, flexShrink:0,
                  }}>
                    <div style={agTypo.panelTitle}>
                      {busquedaAgrupadorActiva ? "Resultados de búsqueda" : "Ítems del capítulo"}
                    </div>
                    {!busquedaAgrupadorActiva && (
                      <select
                        style={{ ...selectStyle, marginBottom:8 }}
                        value={agrupadorForm.capitulo === "Transversales" ? "" : agrupadorForm.capitulo}
                        onChange={e => setAgrupadorForm(p => ({ ...p, capitulo: e.target.value }))}
                      >
                        <option value="">-- Capítulo --</option>
                        {capitulosUnicos.map(c => <option key={c} value={c}>{c}</option>)}
                      </select>
                    )}
                    {showAgrupador.mode === "edit" && (
                      <div style={{ ...agTypo.meta, marginBottom:8 }}>
                        Puede cambiar de capítulo para agregar ítems; los ya seleccionados se conservan.
                      </div>
                    )}
                    <input
                      style={{ ...inputStyle, padding:"7px 10px" }}
                      value={agrupadorBusqueda}
                      onChange={e => setAgrupadorBusqueda(e.target.value)}
                      placeholder="Buscar... 🔍"
                    />
                  </div>
                  <div
                    style={{ flex:1, overflowY:"auto", maxHeight:320, fontSize:"var(--cc-sm)" }}
                    onScroll={() => cerrarAgrupadorDescTipActivo()}
                  >
                    {!busquedaAgrupadorActiva && (!agrupadorForm.capitulo || agrupadorForm.capitulo === "Transversales") ? (
                      <div style={{ ...agTypo.empty, padding:16 }}>
                        Seleccione un capítulo para ver sus ítems, o use la búsqueda.
                      </div>
                    ) : listaPanelIzquierdo.length === 0 ? (
                      <div style={{ ...agTypo.empty, padding:16 }}>
                        {busquedaAgrupadorActiva
                          ? `No se encontraron ítems para "${agrupadorBusqueda.trim()}".`
                          : "No hay ítems en este capítulo."}
                      </div>
                    ) : (
                      listaPanelIzquierdo.map((item, idx) => {
                        const seleccionado = agrupadorItemsSelSet.has(String(item.id));
                        const otros = otrosAgrupadoresDeItem(item);
                        const tipOtros = otros
                          .map(ag => (ag.codigo_wbs ? `[${ag.codigo_wbs}] ${ag.nombre}` : ag.nombre))
                          .filter(Boolean)
                          .join(" · ");
                        return (
                          <FilaTooltipDescripcionTruncada
                            key={item.id}
                            tipId={`izq-${item.id}`}
                            descripcion={item.descripcion}
                            theme={theme}
                            onActivate={!seleccionado ? () => intentarAgregarItemAgrupador(item) : undefined}
                            rowStyle={{
                              display:"grid",
                              gridTemplateColumns:"28px 64px 1fr 44px 88px auto",
                              gap:8,
                              alignItems:"start",
                              padding:"8px 10px",
                              borderBottom: idx < listaPanelIzquierdo.length - 1 ? `1px solid ${tTok.border}` : "none",
                              cursor: !seleccionado ? "pointer" : "default",
                              background: seleccionado
                                ? (isDarkMode(theme) ? "rgba(34,197,94,0.1)" : "rgba(34,197,94,0.08)")
                                : "transparent",
                            }}
                          >
                            {(descRef, tipHandlers = {}) => (
                              <>
                                {seleccionado ? (
                                  <span style={{ ...agTypo.check, alignSelf:"center" }} title="Asignado" data-cc-tooltip-variant="short">✓</span>
                                ) : (
                                  <button
                                    type="button"
                                    style={{ ...S.btn("ghost", true), padding:"1px 6px", color:tTok.primary, fontWeight:700, alignSelf:"center" }}
                                    onClick={(e) => { e.stopPropagation(); intentarAgregarItemAgrupador(item); }}
                                    title="Agregar al agrupador"
                                    data-cc-tooltip-variant="short"
                                  >+</button>
                                )}
                                <span style={{ ...agTypo.itemNum, alignSelf:"center" }}>{item.item_numero || "—"}</span>
                                <span
                                  ref={descRef}
                                  style={agTypo.itemDesc}
                                  onPointerDown={tipHandlers.onDescPointerDown}
                                  onClick={tipHandlers.onDescClick}
                                >
                                  {item.descripcion || "—"}
                                </span>
                                <span style={agTypo.itemUnit}>{item.unidad || "—"}</span>
                                <span style={agTypo.itemPrice}>
                                  {item.precio_unitario ? `$${Math.round(item.precio_unitario).toLocaleString("es-CO")}` : "—"}
                                </span>
                                {otros.length > 0 ? (
                                  <span
                                    data-cc-tooltip={tipOtros || "En otro agrupador"}
                                    data-cc-tooltip-variant="help"
                                    aria-label={tipOtros || "En otro agrupador"}
                                    style={{ ...agTypo.badge, alignSelf:"center", cursor:"help" }}
                                  >
                                    ⊞
                                  </span>
                                ) : busquedaAgrupadorActiva && item.capitulo ? (
                                  <span style={{ ...agTypo.meta, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis", maxWidth:72, alignSelf:"center" }}>
                                    {(item.capitulo || "").split(".")[0] || item.capitulo}
                                  </span>
                                ) : (
                                  <span />
                                )}
                              </>
                            )}
                          </FilaTooltipDescripcionTruncada>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* ── Panel derecho: asignados + total ── */}
                <div style={{
                  border:`1px solid ${tTok.border}`, borderRadius:10,
                  display:"flex", flexDirection:"column", overflow:"hidden",
                  background: isDarkMode(theme) ? "rgba(0,175,197,0.04)" : "rgba(0,175,197,0.03)",
                }}>
                  <div style={{
                    padding:"10px 12px", borderBottom:`1px solid ${tTok.border}`,
                    background: modalHeadBg, ...agTypo.panelTitle, marginBottom:0,
                  }}>
                    {showAgrupador.mode === "edit"
                      ? `Asignados (${itemsSeleccionadosAgrupador.length})`
                      : `Seleccionados (${itemsSeleccionadosAgrupador.length})`}
                  </div>
                  <div
                    style={{ flex:1, overflowY:"auto", maxHeight:280, fontSize:"var(--cc-sm)" }}
                    onScroll={() => cerrarAgrupadorDescTipActivo()}
                  >
                    {itemsSeleccionadosAgrupador.length === 0 ? (
                      <div style={{ ...agTypo.empty, padding:16, textAlign:"center" }}>
                        Agregue ítems con el botón + del panel izquierdo.
                      </div>
                    ) : (
                      itemsSeleccionadosAgrupador.map((item, idx) => {
                        const capFull = (item.capitulo || "").trim();
                        const capShort = (capFull.match(/^(\d+)/) || [])[1] || capFull.split(".")[0] || capFull || "—";
                        return (
                        <FilaTooltipDescripcionTruncada
                          key={item.id}
                          tipId={`sel-${item.id}`}
                          descripcion={item.descripcion}
                          theme={theme}
                          rowStyle={{
                            display:"grid",
                            gridTemplateColumns:"36px 64px 1fr 44px 88px 28px",
                            gap:8,
                            alignItems:"start",
                            padding:"8px 10px",
                            borderBottom: idx < itemsSeleccionadosAgrupador.length - 1 ? `1px solid ${tTok.border}` : "none",
                          }}
                        >
                          {(descRef, tipHandlers = {}) => (
                            <>
                              <span
                                style={{ ...agTypo.badge, alignSelf:"center", fontWeight:700 }}
                                data-cc-tooltip={capFull || "Capítulo"}
                                data-cc-tooltip-variant="help"
                                title={capFull || "Capítulo"}
                              >
                                {capShort}
                              </span>
                              <span style={{ ...agTypo.itemNum, alignSelf:"center" }}>{item.item_numero || "—"}</span>
                              <span
                                ref={descRef}
                                style={agTypo.itemDesc}
                                onPointerDown={tipHandlers.onDescPointerDown}
                                onClick={tipHandlers.onDescClick}
                              >
                                {item.descripcion || "—"}
                              </span>
                              <span style={agTypo.itemUnit}>{item.unidad || "—"}</span>
                              <span style={agTypo.itemPrice}>
                                {item.precio_unitario ? `$${Math.round(item.precio_unitario).toLocaleString("es-CO")}` : "—"}
                              </span>
                              <button
                                type="button"
                                style={{ ...S.btn("ghost", true), padding:"1px 5px", color:"#ef4444", alignSelf:"center" }}
                                onClick={(e) => { e.stopPropagation(); quitarItemAgrupador(item.id); }}
                                title="Quitar ítem"
                                data-cc-tooltip-variant="short"
                              >✕</button>
                            </>
                          )}
                        </FilaTooltipDescripcionTruncada>
                        );
                      })
                    )}
                  </div>
                  <div style={{
                    borderTop:`1px solid ${tTok.border}`,
                    padding:"10px 12px",
                    background: modalHeadBg,
                    flexShrink:0,
                  }}>
                    <div style={{ borderTop:`1px dashed ${tTok.border}`, marginBottom:8 }} />
                    <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                      <span style={agTypo.totalLabel}>Total agrupador:</span>
                      <span style={agTypo.totalValue}>
                        {fmt(totalSeleccionadosAgrupador)}
                      </span>
                    </div>
                    {capituloDesdeSeleccion && capituloDesdeSeleccion !== "__mixto__" && (
                      <div style={{ ...agTypo.meta, marginTop:6 }}>
                        Capítulo: {capituloDesdeSeleccion}
                      </div>
                    )}
                    {seraTransversal && (
                      <div style={{ ...agTypo.meta, marginTop:6, color: tTok.primary }}>
                        Quedará como transversal (T.*)
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
            <div style={modalFoot}>
              <button type="button" style={S.btn("ghost")} onClick={cerrarAgrupadorModal}>Cancelar</button>
              <button
                type="button"
                style={S.btn("primary")}
                onClick={guardarAgrupador}
                disabled={agrupadorSaving || (showAgrupador.mode === "create" ? !puedeCrearAgrupador : !puedeGuardarAgrupadorEdit)}
              >
                {agrupadorSaving ? "Guardando..." : showAgrupador.mode === "edit" ? "💾 Guardar" : "✓ Crear"}
              </button>
            </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Confirmación eliminar agrupador ── */}
      {eliminarAgConfirm && (
        <div style={overlayStyle} onClick={e => e.target === e.currentTarget && !eliminandoAg && (setEliminarAgConfirm(null), setEliminarAgPreview(null))}>
          <div style={{ ...modalStyle(480), padding: 0 }} onClick={e => e.stopPropagation()}>
            <CcModalBrandHeader theme={theme} />
<div style={modalHead}>
              <div style={agTypo.modalTitle}>Eliminar agrupador</div>
              <button type="button" style={S.closeBtn(theme)} onClick={() => !eliminandoAg && (setEliminarAgConfirm(null), setEliminarAgPreview(null))} disabled={eliminandoAg}>✕</button>
            </div>
            <div style={{ ...modalScroll, padding: "16px 20px" }}>
              <p style={{ fontSize: "var(--cc-sm)", color: col.textPrimary, lineHeight: 1.55, margin: 0 }}>
                ¿Eliminar el agrupador <strong>{eliminarAgConfirm.nombre}</strong>?
                {" "}Los{" "}
                <strong>{(eliminarAgPreview?.items_asignados ?? contarHijosAg(eliminarAgConfirm.id)).toLocaleString("es-CO")}</strong>
                {" "}ítem{(eliminarAgPreview?.items_asignados ?? contarHijosAg(eliminarAgConfirm.id)) !== 1 ? "s" : ""} asignados quedarán sin agrupador y mostrarán alerta ⚠️.
                {" "}Esta acción no elimina los ítems del listado de precios.
              </p>
              {(eliminarAgPreview?.actividades_programadas ?? 0) > 0 && (
                <p style={{ fontSize: "var(--cc-sm)", color: "#b45309", lineHeight: 1.55, margin: "12px 0 0", fontWeight: 600 }}>
                  ⚠ Este agrupador tiene {eliminarAgPreview.actividades_programadas} actividad
                  {eliminarAgPreview.actividades_programadas !== 1 ? "es" : ""} programada
                  {eliminarAgPreview.actividades_programadas !== 1 ? "s" : ""}. Al eliminarlo, esas actividades perderán su agrupador pero las fechas se conservan.
                </p>
              )}
            </div>
            <div style={modalFoot}>
              <button type="button" style={S.btn("ghost")} onClick={() => { setEliminarAgConfirm(null); setEliminarAgPreview(null); }} disabled={eliminandoAg}>Cancelar</button>
              <button type="button" style={S.btn("danger")} onClick={confirmarEliminarAgrupador} disabled={eliminandoAg}>
                {eliminandoAg ? "Eliminando..." : "🗑 Eliminar agrupador"}
              </button>
            </div>
          </div>
        </div>
      )}

      <ListadoPrecioEliminarDialogs
        theme={tTok}
        confirmItem={eliminarPrecioConfirm}
        bloqueo={eliminarPrecioBloqueo}
        eliminando={eliminandoPrecio}
        onCancelConfirm={() => { if (!eliminandoPrecio) setEliminarPrecioConfirm(null); }}
        onConfirm={confirmarEliminarPrecio}
        onCloseBloqueo={() => setEliminarPrecioBloqueo(null)}
      />

      {/* ── Dropdown reasignar agrupador (WBS) ── */}
      {agDropdown && createPortal(
        <>
          <div
            style={{ position: "fixed", inset: 0, zIndex: 10040 }}
            onClick={() => !reasignandoAg && setAgDropdown(null)}
          />
          <div
            style={{
              position: "fixed",
              top: agDropdown.top,
              left: agDropdown.left,
              width: 280,
              zIndex: 10041,
              borderRadius: 10,
              overflow: "hidden",
              background: isDarkMode(theme) ? "#0b1920" : tTok.bgCard,
              border: `1px solid ${tTok.border}`,
              boxShadow: isDarkMode(theme) ? "0 12px 40px rgba(0,0,0,0.55)" : "0 12px 32px rgba(0,0,0,0.15)",
            }}
            onClick={e => e.stopPropagation()}
          >
            <button
              type="button"
              disabled={reasignandoAg}
              onClick={() => reasignarItemAgrupador(agDropdown.item, null)}
              style={{
                display: "block", width: "100%", textAlign: "left", border: "none", cursor: "pointer",
                padding: "10px 12px", fontSize: "var(--cc-sm)", color: col.textPrimary,
                background: !normAgId(agDropdown.item.agrupador_id)
                  ? (isDarkMode(theme) ? "rgba(0,175,197,0.12)" : "rgba(0,119,182,0.1)")
                  : "transparent",
              }}
            >
              Sin agrupador ⚠️
            </button>
            <div style={{ borderTop: `1px solid ${tTok.border}`, margin: "0 8px" }} />
            {agrupadoresOpcionesItem(agDropdown.item).length === 0 ? (
              <div style={{ ...agTypo.empty, padding: "12px" }}>No hay agrupadores en este capítulo.</div>
            ) : (
              agrupadoresOpcionesItem(agDropdown.item).map(ag => {
                const activo = normAgId(agDropdown.item.agrupador_id) === normAgId(ag.id);
                const etiqueta = `${ag.codigo_wbs ? `${ag.codigo_wbs} · ` : ""}${ag.nombre}`;
                return (
                  <button
                    key={ag.id}
                    type="button"
                    disabled={reasignandoAg}
                    onClick={() => reasignarItemAgrupador(agDropdown.item, ag.id)}
                    style={{
                      display: "block", width: "100%", textAlign: "left", border: "none", cursor: "pointer",
                      padding: "10px 12px", fontSize: "var(--cc-sm)", color: col.textPrimary,
                      background: activo
                        ? (isDarkMode(theme) ? "rgba(0,175,197,0.12)" : "rgba(0,119,182,0.1)")
                        : "transparent",
                      fontWeight: activo ? 600 : 400,
                    }}
                  >
                    {etiqueta}
                  </button>
                );
              })
            )}
          </div>
        </>,
        document.body
      )}
    </div>
  );
}

// ─── CalPicker: selector de fecha reutilizable (nivel módulo) ─────────────
function _actaFechaAISO(v) {
  if (v == null || v === "") return "";
  const s = String(v).trim();
  const p10 = s.length >= 10 ? s.slice(0, 10) : s;
  if (/^\d{4}-\d{2}-\d{2}/.test(p10)) return p10;
  const t = Date.parse(s);
  return Number.isNaN(t) ? "" : new Date(t).toISOString().slice(0, 10);
}

function ActasCalPicker({ value, onChange, isOpen, onToggle, theme }) {
  const col = C(theme);
  const tt = tFrom(theme);
  const vIso = _actaFechaAISO(value);
  const [vd, setVd] = useState(() => {
    if (!vIso) return new Date();
    const t = vIso + "T12:00:00";
    const d = new Date(t);
    return Number.isNaN(d.getTime()) ? new Date() : d;
  });
  const MES = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
  useEffect(() => {
    if (!vIso) return;
    const t = vIso + "T12:00:00";
    const d = new Date(t);
    if (!Number.isNaN(d.getTime())) setVd(d);
  }, [vIso]);
  const y = vd.getFullYear(), m = vd.getMonth();
  const fd = new Date(y,m,1).getDay(), dim = new Date(y,m+1,0).getDate();
  const dias = [...Array(fd).fill(null), ...Array.from({length:dim},(_,i) => i+1)];
  const iso = d => `${y}-${String(m+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
  const disp = (v) => {
    const s = _actaFechaAISO(v);
    if (!s) return "Seleccionar fecha";
    const p = s.split("-");
    if (p.length < 3) return s;
    return `${parseInt(p[2], 10)} ${MES[parseInt(p[1], 10) - 1]}, ${p[0]}`;
  };
  const iS = !isDarkMode(theme) ? { ...S.input, background: tt.inputBg, color: tt.text, border: `1px solid ${tt.border}` } : S.input;
  return (
  <div style={{position:"relative"}}>
      <div onClick={onToggle} style={{...iS,cursor:"pointer",padding:"8px 12px",display:"flex",alignItems:"center",gap:8}}>
        <span>📅</span><span style={{fontSize:"var(--cc-sm)",color:value?col.textPrimary:col.textMuted}}>{disp(value)}</span>
      </div>
      {isOpen && (
        <div style={{position:"absolute",top:"calc(100% + 4px)",left:0,zIndex:10010,background:isDarkMode(theme)?"#0b1920":tt.bgCard,border:`1px solid ${isDarkMode(theme)?"rgba(0,175,197,0.3)":tt.border}`,borderRadius:10,padding:14,boxShadow:isRestMode(theme)?"0 16px 40px rgba(42,35,24,0.2)":"0 20px 50px rgba(0,0,0,0.5)",minWidth:260}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
            <button style={{...S.btn("ghost",true),padding:"4px 10px"}} onClick={()=>setVd(new Date(y,m-1,1))}>◄</button>
            <span style={{fontSize:14,fontWeight:700,color:col.textPrimary}}>{MES[m]} <span style={{color:"#00afc5"}}>{y}</span></span>
            <button style={{...S.btn("ghost",true),padding:"4px 10px"}} onClick={()=>setVd(new Date(y,m+1,1))}>►</button>
          </div>
          <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:2,marginBottom:6}}>
            {["dom","lun","mar","mié","jue","vie","sáb"].map(d=><div key={d} style={{textAlign:"center",fontSize:9,color:"#4a7a87",fontWeight:700,padding:"2px 0"}}>{d}</div>)}
            {dias.map((d,i) => {
              if (!d) return <div key={i}/>;
              const h=new Date().toISOString().slice(0,10), di=iso(d), isSel=di===vIso, isHoy=di===h;
              return <div key={i} onClick={()=>{onChange(di);onToggle();}} style={{textAlign:"center",padding:"5px 2px",borderRadius:6,cursor:"pointer",fontSize:12,fontWeight:isSel?700:400,background:isSel?"#00afc5":isHoy?"rgba(0,175,197,0.15)":"transparent",color:isSel?"#081318":col.textPrimary,border:isHoy&&!isSel?"1px solid rgba(0,175,197,0.4)":"1px solid transparent"}} onMouseEnter={e=>{if(!isSel)e.currentTarget.style.background="rgba(0,175,197,0.1)";}} onMouseLeave={e=>{if(!isSel)e.currentTarget.style.background=isHoy?"rgba(0,175,197,0.15)":"transparent";}}>{d}</div>;
            })}
          </div>
          <div style={{display:"flex",justifyContent:"space-between",borderTop:"1px solid rgba(0,175,197,0.1)",paddingTop:8}}>
            <button style={{...S.btn("ghost",true),fontSize:10}} onClick={()=>{onChange(new Date().toISOString().slice(0,10));onToggle();}}>↖ hoy</button>
            <button style={{...S.btn("danger",true),fontSize:10}} onClick={()=>{onChange("");onToggle();}}>— borrar</button>
            <button style={{...S.btn("ghost",true),fontSize:10}} onClick={onToggle}>✕ cerrar</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── SECCIÓN: Actas (formulario completo + catálogo tipos + cierre RPO) ────
function _actaEmptyForm() {
  return {
    consecutivo: "",
    tipo_grupo: "RPO",
    tipo_acta_id: "",
    observacion: "",
    asignado_a: "",
    fecha_asignacion: "",
    enlace: "",
    numero_rpo: "",
    fecha_inicio: "",
    fecha_fin: "",
    valor_comp_ambiental: "",
    calificacion_ambiental: "",
    valor_comp_social: "",
    calificacion_social: "",
    valor_comp_pmt: "",
    calificacion_pmt: "",
    valor_cobrado_adicional: "",
    ajuste_iccp: "",
    ajuste_icociv: "",
    ajuste_ipc: "",
    pct_proyectado_ajustes: "",
  };
}

function _actaRowToForm(a) {
  const s = (v) => (v != null && v !== "" ? String(v) : "");
  const f = (k) => s(a[k]);
  const d10 = (k) => _actaFechaAISO(a[k]);
  return {
    consecutivo: s(a.consecutivo),
    tipo_grupo: (a.tipo_grupo || "administrativa"),
    tipo_acta_id: a.tipo_acta_id != null ? String(a.tipo_acta_id) : "",
    observacion: a.observacion || "",
    asignado_a: a.asignado_a != null ? String(a.asignado_a) : "",
    fecha_asignacion: d10("fecha_asignacion"),
    enlace: a.enlace || "",
    numero_rpo: a.numero_rpo != null ? String(a.numero_rpo) : "",
    fecha_inicio: d10("fecha_inicio"),
    fecha_fin: d10("fecha_fin"),
    valor_comp_ambiental: f("valor_comp_ambiental"),
    calificacion_ambiental: f("calificacion_ambiental"),
    valor_comp_social: f("valor_comp_social"),
    calificacion_social: f("calificacion_social"),
    valor_comp_pmt: f("valor_comp_pmt"),
    calificacion_pmt: f("calificacion_pmt"),
    valor_cobrado_adicional: f("valor_cobrado_adicional"),
    ajuste_iccp: f("ajuste_iccp"),
    ajuste_icociv: f("ajuste_icociv"),
    ajuste_ipc: f("ajuste_ipc"),
    pct_proyectado_ajustes: f("pct_proyectado_ajustes"),
  };
}

function _parseOptNum(v) {
  if (v === "" || v == null) return undefined;
  const n = parseFloat(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}

function SeccionActasRpo({ call, user, contratos, theme }) {
  const col = C(theme);
  const tTok = tFrom(theme);
  const sheet = useMemo(() => topoSheetStyles(tFrom(theme)), [theme]);
  const { isMobile, isLandscapeMobile, isNavDrawer } = useClaraViewport();
  const formCompact = !!(isNavDrawer || isMobile || isLandscapeMobile);
  const isDev = esDesarrolladorUsuario(user);

  const [contratoId, setContratoId] = useState(user?.contrato_id || null);
  const [actasTodas, setActasTodas] = useState([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState(null);
  const [filtroTipo, setFiltroTipo] = useState("todos");
  const [modalCerrar, setModalCerrar] = useState(null);
  const [fechaCierre, setFechaCierre] = useState(() => new Date().toISOString().slice(0, 10));
  const [cerrando, setCerrando] = useState(false);
  const [cerrandoSeg, setCerrandoSeg] = useState(0);
  const cerrarAbortRef = useRef(null);
  const [calCierreOpen, setCalCierreOpen] = useState(false);

  const [modalForm, setModalForm] = useState(false);
  const [editingActaId, setEditingActaId] = useState(null);
  const [formActa, setFormActa] = useState(() => _actaEmptyForm());
  const [proximoCons, setProximoCons] = useState(1);
  const [guardandoActa, setGuardandoActa] = useState(false);
  const [actasTipos, setActasTipos] = useState([]);
  const [usuariosContrato, setUsuariosContrato] = useState([]);
  const [calIniOpen, setCalIniOpen] = useState(false);
  const [calFinOpen, setCalFinOpen] = useState(false);
  const [calFaOpen, setCalFaOpen] = useState(false);
  const [mostrarCatalogoTipos, setMostrarCatalogoTipos] = useState(true);
  const [modalNuevoTipo, setModalNuevoTipo] = useState(false);
  const [nuevoTipoNom, setNuevoTipoNom] = useState("");
  const [nuevoTipoCobro, setNuevoTipoCobro] = useState(false);
  const [creandoTipo, setCreandoTipo] = useState(false);
  const [rpoDetalle, setRpoDetalle] = useState({
    open: false,
    acta: null,
    data: null,
    err: null,
    load: false,
  });
  /** Evita que un sync en background pise la lista tras cambiar de contrato o un cargar nuevo. */
  const actasCargaGenRef = useRef(0);

  const setF = (field, val) => setFormActa((p) => ({ ...p, [field]: val }));

  useEffect(() => {
    if (!user?.contrato_id && contratos?.length) {
      setContratoId(contratos[0].id);
    }
  }, [user?.contrato_id, contratos]);

  const cargarTipos = useCallback(async () => {
    if (!contratoId) return;
    try {
      const tipos = await call("GET", `/actas-tipos/${contratoId}`).catch(() => []);
      setActasTipos(Array.isArray(tipos) ? tipos : []);
    } catch { setActasTipos([]); }
  }, [call, contratoId]);

  const cargar = useCallback(async () => {
    if (!contratoId) return;
    const gen = ++actasCargaGenRef.current;
    const cid = contratoId;
    setLoading(true);
    try {
      const rows = await call("GET", `/actas/${contratoId}/lista`);
      if (actasCargaGenRef.current === gen) {
        setActasTodas(Array.isArray(rows) ? rows : []);
      }
    } catch (e) {
      if (actasCargaGenRef.current === gen) {
        setMsg({ type: "error", text: e.message });
      }
    } finally {
      if (actasCargaGenRef.current === gen) {
        setLoading(false);
      }
    }
    // Sincronización por vencimiento en segundo plano (no bloquea la tabla ni el spinner)
    void (async () => {
      try {
        await call("POST", `/actas/${cid}/rpo/sincronizar-vencimiento`, null, {
          timeoutMs: 180_000,
          maxRetries: 1,
        });
        if (actasCargaGenRef.current !== gen) return;
        const rows2 = await call("GET", `/actas/${cid}/lista`);
        if (actasCargaGenRef.current !== gen) return;
        if (Array.isArray(rows2)) setActasTodas(rows2);
      } catch (_) {
        /* best-effort; la lista ya se mostró con el primer GET */
      }
    })();
  }, [call, contratoId]);

  useEffect(() => {
    cargar();
    cargarTipos();
  }, [cargar, cargarTipos]);

  const maxNumeroRpo = () => {
    const nums = actasTodas
      .filter((a) => a.numero_rpo != null && a.numero_rpo !== "")
      .map((a) => Number(a.numero_rpo));
    return nums.length ? Math.max(...nums) : 0;
  };

  const abrirCrear = async () => {
    if (!contratoId) return;
    setMsg(null);
    try {
      const [pc, users] = await Promise.all([
        call("GET", `/actas/${contratoId}/proximo-consecutivo`),
        call("GET", `/actas/${contratoId}/usuarios-contrato`).catch(() => []),
      ]);
      await cargarTipos();
      setProximoCons(pc?.proximo ?? 1);
      setUsuariosContrato(Array.isArray(users) ? users : []);
      setEditingActaId(null);
      setFormActa({
        ..._actaEmptyForm(),
        consecutivo: String(pc?.proximo ?? 1),
        numero_rpo: String(maxNumeroRpo() + 1),
        tipo_grupo: "RPO",
      });
      setCalIniOpen(false);
      setCalFinOpen(false);
      setCalFaOpen(false);
      setModalForm(true);
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    }
  };

  const abrirEditar = async (a) => {
    if (!a?.id) return;
    setMsg(null);
    try {
      const [users] = await Promise.all([
        call("GET", `/actas/${contratoId}/usuarios-contrato`).catch(() => []),
        cargarTipos(),
      ]);
      setUsuariosContrato(Array.isArray(users) ? users : []);
      setEditingActaId(a.id);
      setFormActa(_actaRowToForm(a));
      setCalIniOpen(false);
      setCalFinOpen(false);
      setCalFaOpen(false);
      setModalForm(true);
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    }
  };

  const buildPayloadActa = () => {
    const c = parseInt(String(formActa.consecutivo || "").trim(), 10);
    if (!Number.isFinite(c) || c < 1) throw new Error("Consecutivo inválido.");
    const rawTg = String(formActa.tipo_grupo || "administrativa");
    const tipoGrupoNorm = rawTg.toUpperCase() === "RPO" ? "RPO" : "administrativa";
    const tg = tipoGrupoNorm.toLowerCase();
    const payload = { consecutivo: c, tipo_grupo: tipoGrupoNorm };
    if (formActa.tipo_acta_id) payload.tipo_acta_id = parseInt(formActa.tipo_acta_id, 10);
    if (formActa.observacion?.trim()) payload.observacion = formActa.observacion.trim();
    if (formActa.asignado_a) payload.asignado_a = parseInt(formActa.asignado_a, 10);
    if (formActa.fecha_asignacion) payload.fecha_asignacion = formActa.fecha_asignacion;
    if (formActa.enlace?.trim()) payload.enlace = formActa.enlace.trim();
    if (tg === "rpo") {
      const nr = parseInt(String(formActa.numero_rpo || "").trim(), 10);
      if (!nr || Number.isNaN(nr)) throw new Error("Número RPO obligatorio para actas RPO.");
      if (!formActa.fecha_inicio || !formActa.fecha_fin) throw new Error("Fecha inicio y fin obligatorias para RPO.");
      if (formActa.fecha_inicio > formActa.fecha_fin) throw new Error("La fecha fin debe ser ≥ fecha inicio.");
      payload.numero_rpo = nr;
      payload.fecha_inicio = formActa.fecha_inicio;
      payload.fecha_fin = formActa.fecha_fin;
    }
    // administrativa: sin RPO, período ni montos (solo catálogo + general)
    const numKeys = [
      "valor_comp_ambiental", "calificacion_ambiental", "valor_comp_social", "calificacion_social",
      "valor_comp_pmt", "calificacion_pmt", "valor_cobrado_adicional", "ajuste_iccp", "ajuste_icociv", "ajuste_ipc", "pct_proyectado_ajustes",
    ];
    if (tipoGrupoNorm !== "administrativa") {
      for (const k of numKeys) {
        const x = _parseOptNum(formActa[k]);
        if (x !== undefined) payload[k] = x;
      }
    }
    return payload;
  };

  const guardarActa = async () => {
    if (!contratoId) return;
    setGuardandoActa(true);
    try {
      const payload = buildPayloadActa();
      if (editingActaId) {
        await call("PUT", `/actas/${editingActaId}`, payload);
        setMsg({ type: "success", text: "Acta actualizada." });
      } else {
        await call("POST", `/actas/${contratoId}`, payload);
        setMsg({ type: "success", text: "Acta creada." });
      }
      setModalForm(false);
      setEditingActaId(null);
      cargar();
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      setGuardandoActa(false);
    }
  };

  const crearTipoCatalogo = async () => {
    if (!contratoId || !nuevoTipoNom.trim()) return;
    setCreandoTipo(true);
    try {
      await call("POST", `/actas-tipos/${contratoId}`, { nombre: nuevoTipoNom.trim(), es_cobro: false });
      setModalNuevoTipo(false);
      setNuevoTipoNom("");
      setNuevoTipoCobro(false);
      await cargarTipos();
      setMsg({ type: "success", text: "Tipo de acta agregado al catálogo." });
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      setCreandoTipo(false);
    }
  };

  const hoy = new Date().toISOString().slice(0, 10);
  /** Única acta RPO «en período» (mismo criterio que API): calendario + desempate si solapan en un día. */
  const actaRpoEnPeriodoId = useMemo(() => {
    const rpos = actasTodas.filter((x) => {
      if (String(x.tipo_grupo || "").toUpperCase() !== "RPO") return false;
      const fi = x.fecha_inicio?.slice(0, 10);
      const ff = x.fecha_fin?.slice(0, 10);
      if (!fi || !ff) return false;
      return fi <= hoy && ff >= hoy;
    });
    if (rpos.length === 0) return null;
    rpos.sort((a, b) => {
      const ai = a.fecha_inicio?.slice(0, 10) || "";
      const bi = b.fecha_inicio?.slice(0, 10) || "";
      if (ai !== bi) return bi.localeCompare(ai);
      const na = a.numero_rpo != null ? Number(a.numero_rpo) : NaN;
      const nb = b.numero_rpo != null ? Number(b.numero_rpo) : NaN;
      if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return nb - na;
      return (Number(b.id) || 0) - (Number(a.id) || 0);
    });
    return rpos[0]?.id ?? null;
  }, [actasTodas, hoy]);
  const esVigente = (a) => actaRpoEnPeriodoId != null && Number(a.id) === Number(actaRpoEnPeriodoId);

  const labelTipoFila = (a) => {
    const g = String(a.tipo_grupo || "").toLowerCase();
    if (g === "rpo") return "RPO";
    if (g === "cobro") return "Cobro";
    return "Administrativa";
  };

  const actasFiltradas = actasTodas.filter((a) => {
    if (filtroTipo === "todos") return true;
    const g = String(a.tipo_grupo || "").toLowerCase();
    if (filtroTipo === "rpo") return g === "rpo";
    if (filtroTipo === "admin") return g === "administrativa";
    return true;
  });

  const fmtM = (v) => {
    if (v == null || v === "") return "—";
    const n = Number(v);
    if (Number.isNaN(n)) return "—";
    return `$${Math.round(n).toLocaleString("es-CO")}`;
  };

  const abrirDetalleRpo = async (a) => {
    if (!a?.id) return;
    setRpoDetalle({ open: true, acta: a, data: null, err: null, load: true });
    try {
      const d = await call("GET", `/actas/${a.id}/rpo-costo-conciliacion`);
      setRpoDetalle((p) => ({ ...p, data: d, load: false, err: null }));
    } catch (e) {
      setRpoDetalle((p) => ({ ...p, load: false, err: e.message || String(e) }));
    }
  };

  const cerrarDetalleRpo = () => {
    setRpoDetalle({ open: false, acta: null, data: null, err: null, load: false });
  };

  const abrirCerrar = (a) => {
    setModalCerrar(a);
    setFechaCierre(hoy);
    setCalCierreOpen(false);
    setCerrando(false);
    setCerrandoSeg(0);
    setMsg(null);
  };

  useEffect(() => {
    if (!cerrando) {
      setCerrandoSeg(0);
      return undefined;
    }
    const t0 = Date.now();
    const id = window.setInterval(() => {
      setCerrandoSeg(Math.floor((Date.now() - t0) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [cerrando]);

  useEffect(() => () => {
    cerrarAbortRef.current?.abort?.();
  }, []);

  const confirmarCerrar = async () => {
    if (!modalCerrar || !contratoId) return;
    cerrarAbortRef.current?.abort?.();
    const ctrl = new AbortController();
    cerrarAbortRef.current = ctrl;
    setCerrando(true);
    setCerrandoSeg(0);
    try {
      const res = await call(
        "POST",
        `/actas/${contratoId}/rpo/cerrar-y-siguiente`,
        {
          fecha_cierre: fechaCierre,
          acta_id: modalCerrar.id,
        },
        { timeoutMs: 300_000, maxRetries: 1, signal: ctrl.signal },
      );
      const creada = res.acta_creada || {};
      const per = res.periodo_siguiente || {};
      const n = res.registros_movidos_residual ?? 0;
      const reu = !!res.reutilizo_acta_existente;
      const enBg = !!res.movimiento_en_segundo_plano;
      setMsg({
        type: "success",
        text:
          (reu
            ? `Período cerrado. Acta siguiente ya existía — RPO #${creada.numero_rpo ?? "—"} (${per.fecha_inicio ?? ""} → ${per.fecha_fin ?? ""}). `
            : `Período cerrado. Acta RPO #${creada.numero_rpo ?? "—"} (${per.fecha_inicio ?? ""} → ${per.fecha_fin ?? ""}). `) +
          (enBg
            ? "Los registros residuales se reasignan en segundo plano (1–3 min); recarga la lista si hace falta."
            : `${n} registro(s) residual(es) reasignado(s).`),
      });
      setModalCerrar(null);
      cargar();
    } catch (e) {
      const raw = e?.message || String(e);
      const isTimeout = /timed out|timeout|abort/i.test(raw);
      const pareceCors =
        /Failed to fetch|NetworkError|ERR_FAILED|CORS|Access-Control/i.test(raw) ||
        (e instanceof TypeError && /fetch/i.test(raw));
      setMsg({
        type: "error",
        text: pareceCors
          ? "El navegador no recibió respuesta del servidor (suele ser timeout de Azure, no un fallo de permisos). Despliega el backend actualizado, espera 1–2 minutos y recarga la lista de actas: si las fechas ya cambiaron, el cierre sí se aplicó."
          : isTimeout
            ? `Tiempo de espera agotado. Recarga la lista de actas en 1–2 minutos; si las fechas cambiaron, el cierre quedó aplicado. Detalle: ${raw}`
            : raw,
      });
    } finally {
      cerrarAbortRef.current = null;
      setCerrando(false);
    }
  };

  const cancelarEsperaCierre = () => {
    cerrarAbortRef.current?.abort?.();
    cerrarAbortRef.current = null;
    setCerrando(false);
    setMsg({
      type: "error",
      text:
        "Se canceló la espera en el navegador. Si el servidor ya terminó, recarga la lista de actas; si no, intenta de nuevo tras desplegar el backend actualizado.",
    });
  };

  const labelStyle = { fontSize: "var(--cc-label)", color: col.textSecondary, marginBottom: 4 };
  const inputStyle = !isDarkMode(theme)
    ? { ...S.input, background: tTok.inputBg, color: tTok.text, border: `1px solid ${tTok.border}`, width: "100%" }
    : { ...S.input, width: "100%" };
  /** Actas administrativas: solo catálogo, observación, asignación y enlace (sin RPO ni montos). */
  const esActaAdministrativa = String(formActa.tipo_grupo || "").toLowerCase() === "administrativa";

  return (
    <div style={{ padding: 0, maxWidth: "100%" }}>
      {msg && (
        <div style={S.alert(msg.type)}>
          {msg.text}
          <span onClick={() => setMsg(null)} style={{ float: "right", cursor: "pointer", opacity: 0.6 }}>✕</span>
        </div>
      )}

      <div style={{ marginBottom: 12, display: "flex", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div style={{ flex: "1 1 280px" }}>
          <div style={{ fontSize: "var(--cc-md)", fontWeight: 700, color: col.textPrimary }}>📋 Actas del contrato</div>
            <div style={{ fontSize: "var(--cc-sm)", color: col.textMuted, marginTop: 4, lineHeight: 1.4 }}>
            <strong>Crear / editar acta:</strong> formulario completo con componentes (ambiental, social, PMT), ajustes (ICCP, ICOCIV, IPC), enlaces y asignación.
            {" "}<strong>Costo (validación)</strong>: suma SICOE con ítem asignado y <strong>último nivel activo del contrato en «Aprobado»</strong> (misma regla que el dashboard de validación / valores sellados), no solo N1–N3.
            {" "}<strong>Cerrar acta</strong> (solo RPO en período): acorta fechas; residuales sin N3 van al acta siguiente (existente o nuevo desde día después del cierre hasta fin de mes).
            {" "}Al cargar, la lista aparece al instante y en segundo plano se ejecuta la sincronización por <strong>vencimiento de fechas</strong> (residuales si el período ya pasó sin cierre manual).
          </div>
        </div>
        {contratoId && (
          <button type="button" style={S.btn("primary")} onClick={abrirCrear}>
            ➕ Crear acta
          </button>
        )}
      </div>

      {isDev && contratos?.length > 0 && (
        <div style={{ marginBottom: 18 }}>
          <div style={labelStyle}>Contrato</div>
          <select
            style={{ ...inputStyle, maxWidth: 400 }}
            value={contratoId || ""}
            onChange={(e) => setContratoId(e.target.value ? parseInt(e.target.value, 10) : null)}
          >
            {!contratoId && <option value="">— Selecciona —</option>}
            {contratos.map((c) => (
              <option key={c.id} value={c.id}>{c.numero}</option>
            ))}
          </select>
        </div>
      )}

      {!contratoId ? (
        <div style={S.empty}>Sin contrato asignado.</div>
      ) : loading ? (
        <div style={S.empty}><span style={{ color: "#00afc5" }}>Cargando actas…</span></div>
      ) : actasTodas.length === 0 ? (
        <div style={S.empty}>
          No hay actas registradas. Usa <strong>Crear acta</strong> para el primer RPO o una administrativa.
        </div>
      ) : (
        <>
          <div style={{ marginBottom: 12, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            <div style={labelStyle}>Filtrar por tipo</div>
            <select
              style={{ ...inputStyle, maxWidth: 220 }}
              value={filtroTipo}
              onChange={(e) => setFiltroTipo(e.target.value)}
            >
              <option value="todos">Todos</option>
              <option value="rpo">RPO</option>
              <option value="admin">Administrativa</option>
            </select>
          </div>
          {actasFiltradas.length === 0 ? (
            <div style={S.empty}>Ninguna acta coincide con el filtro.</div>
          ) : (
            <>
            <div className="cc-admin-acta-table cc-admin-table-scroll" style={{ ...sheet.sheetWrap, maxHeight: "min(70vh, 640px)" }}>
            <table style={{ ...sheet.sheetTable, tableLayout: "auto", minWidth: 860 }}>
              <thead>
                <tr>
                  {["Tipo", "RPO", "Período", "Consec.", "Tipo doc. / uso", "Costo (validación)", "Estado / Notas", "Acción"].map((h) => (
                    <th key={h} style={sheet.th}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {actasFiltradas.map((a) => {
                  const esRpo = String(a.tipo_grupo || "").toUpperCase() === "RPO" && a.numero_rpo != null;
                  return (
                    <tr key={a.id}>
                      <td style={sheet.td}>{labelTipoFila(a)}</td>
                      <td style={sheet.td}>
                        {esRpo ? (
                          <button
                            type="button"
                            onClick={() => abrirDetalleRpo(a)}
                            title="Ver desglose por capítulo (costo directo SICOE)"
                            style={{
                              background: "none",
                              border: "none",
                              padding: 0,
                              font: "inherit",
                              fontWeight: 700,
                              color: tTok.primary || "#00afc5",
                              cursor: "pointer",
                              textDecoration: "underline",
                              textUnderlineOffset: 3,
                            }}
                          >
                            #{a.numero_rpo}
                          </button>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td style={sheet.td}>
                        {(a.fecha_inicio || "—").slice(0, 10)} → {(a.fecha_fin || "—").slice(0, 10)}
                      </td>
                      <td style={sheet.td}>{a.consecutivo ?? "—"}</td>
                      <td style={sheet.td}>
                        <span style={{ fontSize: "var(--cc-caption)", color: col.textMuted, display: "inline-block", maxWidth: 160 }}>
                          {a.tipo_nombre || "—"}
                          {a.es_cobro ? (
                            <span style={{ marginLeft: 4, ...S.badge("pendiente"), textTransform: "none", fontSize: 9 }}>cobro</span>
                          ) : null}
                        </span>
                      </td>
                      <td style={sheet.td}>{fmtM(a.valor_total_acta)}</td>
                      <td style={sheet.td}>
                        {esRpo ? (
                          esVigente(a) ? (
                            <span style={{ ...S.badge("aprobado"), textTransform: "none" }}>En período</span>
                          ) : (
                            <span style={{ ...S.badge("pendiente"), textTransform: "none" }}>Historial</span>
                          )
                        ) : (
                          <span style={{ fontSize: "var(--cc-caption)", color: col.textMuted, maxWidth: 180, display: "inline-block" }}>
                            {(a.observacion || "—").slice(0, 72)}
                            {(a.observacion || "").length > 72 ? "…" : ""}
                          </span>
                        )}
                      </td>
                      <td style={sheet.td}>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                          <button type="button" style={S.btn("ghost", true)} onClick={() => abrirEditar(a)}>
                            Editar
                          </button>
                          {esRpo && esVigente(a) && (
                            <button
                              type="button"
                              style={S.btn("danger", true)}
                              onClick={() => abrirCerrar(a)}
                            >
                              Cerrar acta
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
            <div className="cc-admin-acta-cards">
              {actasFiltradas.map((a) => {
                const esRpo = String(a.tipo_grupo || "").toUpperCase() === "RPO" && a.numero_rpo != null;
                return (
                  <div
                    key={`acta-card-${a.id}`}
                    className="cc-admin-acta-card"
                    style={{
                      background: tTok.bgCard,
                      border: `1px solid ${tTok.border}`,
                      boxShadow: tTok.shadow,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
                      <div>
                        <div style={{ fontWeight: 700, color: col.textPrimary, fontSize: "var(--cc-body)" }}>{labelTipoFila(a)}</div>
                        {esRpo ? (
                          <button type="button" onClick={() => abrirDetalleRpo(a)} style={{ background: "none", border: "none", color: "#00afc5", fontWeight: 700, fontSize: "var(--cc-md)", padding: "4px 0", cursor: "pointer" }}>
                            RPO #{a.numero_rpo}
                          </button>
                        ) : (
                          <div style={{ fontSize: "var(--cc-sm)", color: col.textMuted, marginTop: 4 }}>{a.tipo_nombre || "Administrativa"}</div>
                        )}
                      </div>
                      {esRpo ? (
                        esVigente(a) ? <span style={{ ...S.badge("aprobado"), textTransform: "none" }}>En período</span>
                          : <span style={{ ...S.badge("pendiente"), textTransform: "none" }}>Historial</span>
                      ) : null}
                    </div>
                    <div style={{ fontSize: "var(--cc-sm)", color: col.textSecondary, lineHeight: 1.4 }}>
                      <div>Período: {(a.fecha_inicio || "—").slice(0, 10)} → {(a.fecha_fin || "—").slice(0, 10)}</div>
                      <div>Consec.: {a.consecutivo ?? "—"} · Costo: {fmtM(a.valor_total_acta)}</div>
                    </div>
                    <div className="cc-admin-acta-card-actions">
                      <button type="button" style={{ ...S.btn("ghost", false), minHeight: 44, flex: 1 }} onClick={() => abrirEditar(a)}>
                        Editar
                      </button>
                      {esRpo && (
                        <button type="button" style={{ ...S.btn("primary", false), minHeight: 44, flex: 1 }} onClick={() => abrirDetalleRpo(a)}>
                          Ver detalle
                        </button>
                      )}
                      {esRpo && esVigente(a) && (
                        <button type="button" style={{ ...S.btn("danger", false), minHeight: 44, flex: "1 1 100%" }} onClick={() => abrirCerrar(a)}>
                          Cerrar acta
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            </>
          )}
        </>
      )}

      {contratoId && (
        <div style={{ marginTop: 12, paddingTop: 8, borderTop: `1px solid ${isDarkMode(theme) ? "rgba(0,175,197,0.15)" : tTok.border}` }}>
          <button
            type="button"
            onClick={() => setMostrarCatalogoTipos((v) => !v)}
            style={{ ...S.btn("ghost"), marginBottom: mostrarCatalogoTipos ? 12 : 0 }}
          >
            {mostrarCatalogoTipos ? "▼" : "▶"} Catálogo de tipos de acta administrativa
          </button>
          {mostrarCatalogoTipos && (
            <>
              <div style={{ fontSize: 12, color: col.textMuted, marginBottom: 10, lineHeight: 1.45 }}>
                Tipos usados al clasificar actas administrativas / cobro. El listado refleja los registrados para este contrato (y globales).
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
                <button type="button" style={S.btn("primary", true)} onClick={() => { setModalNuevoTipo(true); setNuevoTipoNom(""); setNuevoTipoCobro(false); }}>
                  ➕ Nuevo tipo
                </button>
              </div>
              {actasTipos.length === 0 ? (
                <div style={{ fontSize: 12, color: col.textMuted }}>Aún no hay tipos. Crea uno para vincularlo al crear actas administrativas.</div>
              ) : (
                <div style={{ ...sheet.sheetWrap, maxHeight: "min(280px, 40vh)", maxWidth: 720 }}>
                <table style={{ ...sheet.sheetTable, tableLayout: "auto" }}>
                  <thead>
                    <tr>
                      {["Nombre", "Es cobro", "Usos en actas"].map((h) => (
                        <th key={h} style={sheet.th}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {actasTipos.map((t) => {
                      const usos = actasTodas.filter((a) => a.tipo_acta_id != null && Number(a.tipo_acta_id) === Number(t.id)).length;
                      return (
                        <tr key={t.id}>
                          <td style={sheet.td}>{t.nombre || `—`}</td>
                          <td style={sheet.td}>{t.es_cobro ? "Sí" : "No"}</td>
                          <td style={sheet.td}>{usos}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {modalForm && (
        <div
          className="cc-admin-modal-overlay-fs"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 10020,
            background: "rgba(5,12,18,0.88)",
            backdropFilter: "blur(6px)",
            display: "flex",
            alignItems: formCompact ? "stretch" : "center",
            justifyContent: formCompact ? "stretch" : "center",
            padding: formCompact ? 0 : 16,
          }}
          onClick={(e) => e.target === e.currentTarget && !guardandoActa && setModalForm(false)}
        >
          <div
            className="cc-admin-modal-fs"
            style={{
              width: formCompact ? "100%" : "min(1120px, 98vw)",
              maxHeight: formCompact ? "100dvh" : "94vh",
              height: formCompact ? "100%" : undefined,
              overflowY: "auto",
              WebkitOverflowScrolling: "touch",
              background: isDarkMode(theme) ? "#0b1920" : tTok.bg,
              border: formCompact ? "none" : "1px solid rgba(0,175,197,0.25)",
              borderRadius: formCompact ? 0 : 14,
              padding: 0,
              boxShadow: formCompact ? "none" : "0 32px 80px rgba(0,0,0,0.55)",
              display: "flex",
              flexDirection: "column",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <CcModalBrandHeader theme={theme} />
            <div style={{
              padding: formCompact ? "12px 14px 8px" : "16px 22px 10px",
              borderBottom: `1px solid ${sheet.border}`,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              gap: 10,
              flexShrink: 0,
            }}>
              <div>
                <div style={{ fontSize: "var(--cc-md)", fontWeight: 800, color: col.textPrimary }}>
                  {editingActaId ? "Editar acta" : "Crear acta"}
                </div>
                <div style={{ fontSize: "var(--cc-caption)", color: col.textMuted, marginTop: 4 }}>
                  {!editingActaId ? (
                    <>Consecutivo sugerido: <strong>{proximoCons}</strong>. Puedes ajustarlo si hace falta.</>
                  ) : (
                    <>Puedes corregir el consecutivo si hubo un error; evita duplicar el mismo número en otra acta del contrato.</>
                  )}
                </div>
              </div>
              <button
                type="button"
                style={S.closeBtn(theme)}
                disabled={guardandoActa}
                onClick={() => { setModalForm(false); setEditingActaId(null); }}
                aria-label="Cerrar"
              >
                ✕
              </button>
            </div>

            <div style={{ padding: formCompact ? "12px 14px 18px" : "14px 22px 22px", flex: 1, overflowY: "auto" }}>
              <div style={{ marginBottom: 12 }}>
                <div style={labelStyle}>Tipo de acta *</div>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  {[
                    ["RPO", "RPO (período SICOE)"],
                    ["administrativa", "Administrativa"],
                  ].map(([val, lab]) => {
                    const raw = String(formActa.tipo_grupo || "");
                    const sel = val === "RPO"
                      ? raw.toUpperCase() === "RPO"
                      : raw.toLowerCase() === val;
                    return (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setF("tipo_grupo", val)}
                        style={{
                          ...S.chip(sel),
                          padding: formCompact ? "10px 14px" : "8px 14px",
                          fontSize: "var(--cc-sm)",
                          minHeight: formCompact ? 44 : undefined,
                        }}
                      >
                        {lab}
                      </button>
                    );
                  })}
                </div>
              </div>

              <TopoExcelSheet
                t={tTok}
                sheet={sheet}
                compact={formCompact}
                title="Identificación"
                columns={[
                  { key: "consecutivo", label: "Consecutivo *", width: "22%" },
                  ...(actasTipos.length > 0
                    ? [{ key: "tipo_doc", label: "Tipo documental (catálogo)", width: "78%" }]
                    : []),
                ]}
                cells={[
                  <input
                    key="consecutivo"
                    style={sheet.cellInp}
                    type="number"
                    min={1}
                    value={formActa.consecutivo}
                    onChange={(e) => setF("consecutivo", e.target.value)}
                  />,
                  ...(actasTipos.length > 0
                    ? [
                        <select
                          key="tipo_doc"
                          style={sheet.cellSelect}
                          value={formActa.tipo_acta_id}
                          onChange={(e) => setF("tipo_acta_id", e.target.value)}
                        >
                          <option value="">—</option>
                          {actasTipos.map((t) => (
                            <option key={t.id} value={t.id}>{t.nombre || `Tipo ${t.id}`}</option>
                          ))}
                        </select>,
                      ]
                    : []),
                ]}
              />

              <TopoExcelSheet
                t={tTok}
                sheet={sheet}
                compact={formCompact}
                title="General"
                columns={[
                  { key: "observacion", label: "Observación", width: "40%", compactFull: true },
                  { key: "asignado", label: "Asignado a", width: "22%" },
                  { key: "fecha_asig", label: "Fecha asignación", width: "18%" },
                  { key: "enlace", label: "Enlace (URL)", width: "20%", compactFull: true },
                ].filter((c) => c.key !== "asignado" || usuariosContrato.length > 0)}
                cells={[
                  <textarea
                    key="observacion"
                    style={{ ...sheet.cellInp, resize: "vertical", minHeight: formCompact ? 56 : 48, height: "auto" }}
                    value={formActa.observacion}
                    onChange={(e) => setF("observacion", e.target.value)}
                    placeholder="Notas o referencia"
                  />,
                  ...(usuariosContrato.length > 0
                    ? [
                        <select
                          key="asignado"
                          style={sheet.cellSelect}
                          value={formActa.asignado_a}
                          onChange={(e) => setF("asignado_a", e.target.value)}
                        >
                          <option value="">—</option>
                          {usuariosContrato.map((u) => (
                            <option key={u.id} value={u.id}>{u.nombre} {u.apellidos || ""}</option>
                          ))}
                        </select>,
                      ]
                    : []),
                  <ActasCalPicker
                    key="fecha_asig"
                    value={formActa.fecha_asignacion}
                    onChange={(v) => setF("fecha_asignacion", v || "")}
                    isOpen={calFaOpen}
                    onToggle={() => { setCalFaOpen((o) => !o); setCalIniOpen(false); setCalFinOpen(false); }}
                    theme={theme}
                  />,
                  <input
                    key="enlace"
                    style={sheet.cellInp}
                    type="url"
                    value={formActa.enlace}
                    onChange={(e) => setF("enlace", e.target.value)}
                    placeholder="https://…"
                  />,
                ]}
              />

              {!esActaAdministrativa && (
                <>
                  <TopoExcelSheet
                    t={tTok}
                    sheet={sheet}
                    compact={formCompact}
                    title="RPO / período"
                    columns={[
                      { key: "numero_rpo", label: `Número RPO${String(formActa.tipo_grupo || "").toUpperCase() === "RPO" ? " *" : ""}`, width: "28%" },
                      { key: "fecha_inicio", label: `Fecha inicio${String(formActa.tipo_grupo || "").toUpperCase() === "RPO" ? " *" : ""}`, width: "36%" },
                      { key: "fecha_fin", label: `Fecha fin${String(formActa.tipo_grupo || "").toUpperCase() === "RPO" ? " *" : ""}`, width: "36%" },
                    ]}
                    cells={[
                      <input
                        key="numero_rpo"
                        style={sheet.cellInp}
                        type="number"
                        min={1}
                        value={formActa.numero_rpo}
                        onChange={(e) => setF("numero_rpo", e.target.value)}
                      />,
                      <ActasCalPicker
                        key="fecha_inicio"
                        value={formActa.fecha_inicio}
                        onChange={(v) => setF("fecha_inicio", v || "")}
                        isOpen={calIniOpen}
                        onToggle={() => { setCalIniOpen((o) => !o); setCalFinOpen(false); setCalFaOpen(false); }}
                        theme={theme}
                      />,
                      <ActasCalPicker
                        key="fecha_fin"
                        value={formActa.fecha_fin}
                        onChange={(v) => setF("fecha_fin", v || "")}
                        isOpen={calFinOpen}
                        onToggle={() => { setCalFinOpen((o) => !o); setCalIniOpen(false); setCalFaOpen(false); }}
                        theme={theme}
                      />,
                    ]}
                  />

                  <TopoExcelSheet
                    t={tTok}
                    sheet={sheet}
                    compact={formCompact}
                    title="Componentes y valores"
                    columns={[
                      ["valor_comp_ambiental", "Valor ambiental"],
                      ["calificacion_ambiental", "Calif. ambiental"],
                      ["valor_comp_social", "Valor social"],
                      ["calificacion_social", "Calif. social"],
                      ["valor_comp_pmt", "Valor PMT"],
                      ["calificacion_pmt", "Calif. PMT"],
                      ["valor_cobrado_adicional", "Cobrado adicional"],
                    ].map(([k, lab]) => ({ key: k, label: lab }))}
                    cells={[
                      "valor_comp_ambiental",
                      "calificacion_ambiental",
                      "valor_comp_social",
                      "calificacion_social",
                      "valor_comp_pmt",
                      "calificacion_pmt",
                      "valor_cobrado_adicional",
                    ].map((k) => (
                      <input
                        key={k}
                        style={sheet.cellInp}
                        type="text"
                        inputMode="decimal"
                        value={formActa[k]}
                        onChange={(e) => setF(k, e.target.value)}
                      />
                    ))}
                  />

                  <TopoExcelSheet
                    t={tTok}
                    sheet={sheet}
                    compact={formCompact}
                    title="Ajustes"
                    columns={[
                      ["ajuste_iccp", "Ajuste ICCP"],
                      ["ajuste_icociv", "Ajuste ICOCIV"],
                      ["ajuste_ipc", "Ajuste IPC"],
                      ["pct_proyectado_ajustes", "% proyectado ajustes"],
                    ].map(([k, lab]) => ({ key: k, label: lab }))}
                    cells={[
                      "ajuste_iccp",
                      "ajuste_icociv",
                      "ajuste_ipc",
                      "pct_proyectado_ajustes",
                    ].map((k) => (
                      <input
                        key={k}
                        style={sheet.cellInp}
                        type="text"
                        inputMode="decimal"
                        value={formActa[k]}
                        onChange={(e) => setF(k, e.target.value)}
                      />
                    ))}
                  />
                </>
              )}

              <div style={{
                display: "flex",
                justifyContent: formCompact ? "stretch" : "flex-end",
                flexDirection: formCompact ? "column-reverse" : "row",
                gap: 10,
                marginTop: 8,
                paddingTop: 12,
                borderTop: `1px solid ${sheet.border}`,
              }}>
                <button
                  type="button"
                  style={{ ...S.btn("ghost"), minHeight: formCompact ? 44 : undefined, width: formCompact ? "100%" : undefined }}
                  disabled={guardandoActa}
                  onClick={() => { setModalForm(false); setEditingActaId(null); }}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  style={{ ...S.btn("primary"), minHeight: formCompact ? 44 : undefined, width: formCompact ? "100%" : undefined }}
                  disabled={guardandoActa}
                  onClick={guardarActa}
                >
                  {guardandoActa ? "Guardando…" : editingActaId ? "Guardar cambios" : "Crear acta"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {modalNuevoTipo && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 10025,
            background: "rgba(5,12,18,0.88)",
            backdropFilter: "blur(6px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
          onClick={(e) => e.target === e.currentTarget && !creandoTipo && setModalNuevoTipo(false)}
        >
          <div
            style={{
              width: "min(420px, 96vw)",
              background: isDarkMode(theme) ? "#0b1920" : tTok.bg,
              border: "1px solid rgba(0,175,197,0.25)",
              borderRadius: 14,
              padding: "22px 26px",
              boxShadow: "0 32px 80px rgba(0,0,0,0.55)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ fontSize: 15, fontWeight: 700, color: col.textPrimary, marginBottom: 12 }}>Nuevo tipo de acta</div>
            <div style={{ marginBottom: 12 }}>
              <div style={labelStyle}>Nombre *</div>
              <input style={inputStyle} value={nuevoTipoNom} onChange={(e) => setNuevoTipoNom(e.target.value)} placeholder="Ej. Modificación contractual" />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button type="button" style={S.btn("ghost")} disabled={creandoTipo} onClick={() => setModalNuevoTipo(false)}>Cancelar</button>
              <button type="button" style={S.btn("primary")} disabled={creandoTipo || !nuevoTipoNom.trim()} onClick={crearTipoCatalogo}>
                {creandoTipo ? "Guardando…" : "Crear tipo"}
              </button>
            </div>
          </div>
        </div>
      )}

      {modalCerrar && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 10020,
            background: "rgba(5,12,18,0.88)",
            backdropFilter: "blur(6px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
          onClick={(e) => e.target === e.currentTarget && !cerrando && setModalCerrar(null)}
        >
          <div
            style={{
              width: "min(440px, 96vw)",
              background: isDarkMode(theme) ? "#0b1920" : tTok.bg,
              border: "1px solid rgba(0,175,197,0.25)",
              borderRadius: 14,
              padding: "22px 26px",
              boxShadow: "0 32px 80px rgba(0,0,0,0.55)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ fontSize: 16, fontWeight: 700, color: col.textPrimary, marginBottom: 8 }}>
              Cerrar Acta RPO #{modalCerrar.numero_rpo}
            </div>
            <div style={{ fontSize: 12, color: col.textMuted, marginBottom: 16, lineHeight: 1.45 }}>
              El acta quedará con último día <strong>{fechaCierre}</strong>. Se creará o reutilizará el acta desde el día siguiente hasta fin de mes. Los registros residuales se reasignan en segundo plano (la respuesta es rápida).
            </div>
            {cerrando && (
              <div style={{ fontSize: 12, color: "#B45309", marginBottom: 12, lineHeight: 1.45 }}>
                Procesando… {cerrandoSeg > 0 ? `${cerrandoSeg} s` : ""} — con muchos registros SICOE puede tardar 1–3 minutos.
              </div>
            )}
            <div style={{ marginBottom: 16 }}>
              <div style={labelStyle}>Fecha de cierre *</div>
              <ActasCalPicker
                value={fechaCierre}
                onChange={(v) => setFechaCierre(v || hoy)}
                isOpen={calCierreOpen}
                onToggle={() => setCalCierreOpen((o) => !o)}
                theme={theme}
              />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, flexWrap: "wrap" }}>
              {cerrando ? (
                <button type="button" style={S.btn("ghost")} onClick={cancelarEsperaCierre}>
                  Dejar de esperar
                </button>
              ) : (
                <button type="button" style={S.btn("ghost")} onClick={() => setModalCerrar(null)}>
                  Cancelar
                </button>
              )}
              <button type="button" style={S.btn("primary")} disabled={cerrando} onClick={confirmarCerrar}>
                {cerrando ? "Procesando…" : "Confirmar cierre"}
              </button>
            </div>
          </div>
        </div>
      )}

      {rpoDetalle.open && rpoDetalle.acta && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 10030,
            background: "rgba(5,12,18,0.9)",
            backdropFilter: "blur(8px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
          onClick={(e) => e.target === e.currentTarget && !rpoDetalle.load && cerrarDetalleRpo()}
        >
          <div
            style={{
              width: "min(1020px, 98vw)",
              maxHeight: "min(88vh, 900px)",
              display: "flex",
              flexDirection: "column",
              background: isDarkMode(theme) ? "linear-gradient(180deg, #0d1f28 0%, #0b1920 40%)" : (isRestMode(theme) ? "linear-gradient(180deg, #EDE6DC 0%, #E8E0D5 35%, #F2EDE4 100%)" : "linear-gradient(180deg, #E0F2FE 0%, #F0F9FF 30%, #F8FAFC 100%)"),
              border: "1px solid rgba(0,175,197,0.28)",
              borderRadius: 16,
              boxShadow: "0 32px 90px rgba(0,0,0,0.55), 0 0 0 1px rgba(0,175,197,0.12)",
              overflow: "hidden",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                padding: "20px 22px 12px",
                background: isDarkMode(theme) ? "rgba(0,175,197,0.1)" : (isRestMode(theme) ? "rgba(14,116,144,0.1)" : "rgba(0,175,197,0.14)"),
                borderBottom: "1px solid rgba(0,175,197,0.2)",
                display: "flex",
                alignItems: "flex-start",
                justifyContent: "space-between",
                gap: 10,
              }}
            >
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1, color: "#00afc5", textTransform: "uppercase" }}>
                  Costo directo RPO
                </div>
                <div style={{ fontSize: 20, fontWeight: 800, color: col.textPrimary, marginTop: 2 }}>
                  Acta RPO #{rpoDetalle.acta.numero_rpo}
                  {rpoDetalle.acta.consecutivo != null && (
                    <span style={{ fontSize: 13, fontWeight: 600, color: col.textMuted, marginLeft: 8 }}>consec. {rpoDetalle.acta.consecutivo}</span>
                  )}
                </div>
                <div style={{ fontSize: 12, color: col.textMuted, marginTop: 6, lineHeight: 1.4 }}>
                  {rpoDetalle.data?.periodo?.fecha_inicio || (rpoDetalle.acta.fecha_inicio || "—").slice(0, 10)}
                  {" "}
                  →
                  {rpoDetalle.data?.periodo?.fecha_fin || (rpoDetalle.acta.fecha_fin || "—").slice(0, 10)}
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6 }}>
                <button
                  type="button"
                  style={{ ...S.btn("ghost", true), fontSize: 18, lineHeight: 1, padding: "2px 8px" }}
                  title="Cerrar"
                  disabled={rpoDetalle.load}
                  onClick={cerrarDetalleRpo}
                >
                  ✕
                </button>
                <button
                  type="button"
                  style={S.btn("ghost", true)}
                  disabled={rpoDetalle.load}
                  onClick={() => abrirDetalleRpo(rpoDetalle.acta)}
                >
                  ⟳ Actualizar
                </button>
              </div>
            </div>
            <div style={{ padding: 18, overflow: "auto", flex: 1, minHeight: 0 }}>
              {rpoDetalle.load && (
                <div style={{ textAlign: "center", padding: "32px 12px", color: col.textMuted, fontSize: 14 }}>Cargando desglose…</div>
              )}
              {!rpoDetalle.load && rpoDetalle.err && (
                <div style={{ ...S.alert("error") }}>{rpoDetalle.err}</div>
              )}
              {!rpoDetalle.load && !rpoDetalle.err && rpoDetalle.data && (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "minmax(220px, 1fr) minmax(240px, 1.4fr)",
                      gap: 14,
                      marginBottom: 12,
                    }}
                  >
                    <div
                      style={{
                        borderRadius: 10,
                        padding: "12px 14px",
                        background: isDarkMode(theme) ? "rgba(0,30,40,0.5)" : (isRestMode(theme) ? "rgba(250,246,239,0.85)" : "rgba(255,255,255,0.9)"),
                        border: "1px solid rgba(0,175,197,0.2)",
                      }}
                    >
                      <div style={{ fontSize: 10, color: col.textMuted, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>Total (N1·N2·N3 aprob. — matriz SICOE)</div>
                      <div style={{ fontSize: "var(--cc-h1)", fontWeight: 800, color: isDarkMode(theme) ? "#5ee4f7" : tTok.primary, marginTop: 4, letterSpacing: 0.2 }}>
                        {fmtM(rpoDetalle.data.costo_directo_total)}
                      </div>
                      <div style={{ fontSize: 11, color: col.textMuted, marginTop: 6 }}>
                        {rpoDetalle.data.registros_cascade_interventoria ?? rpoDetalle.data.registros_n3_aprobado ?? 0} línea(s) SICOE · acta {rpoDetalle.data.numero_rpo ?? "—"}
                      </div>
                    </div>
                    <div
                      style={{
                        fontSize: 10,
                        color: col.textMuted,
                        lineHeight: 1.4,
                        padding: "6px 4px 0 0",
                        maxHeight: 100,
                        overflow: "auto",
                        opacity: 0.88,
                      }}
                    >
                      {rpoDetalle.data.criterio}
                    </div>
                  </div>
                  {(!rpoDetalle.data.por_capitulo || rpoDetalle.data.por_capitulo.length === 0) &&
                    !(
                      rpoDetalle.data.secciones
                      && Object.values(rpoDetalle.data.secciones).some((s) => s && (s.subtotal > 0 || (s.por_capitulo && s.por_capitulo.length > 0)))
                    ) && (
                    <div style={{ fontSize: 13, color: col.textMuted, textAlign: "center", padding: 20 }}>
                      Sin desglose: no hay filas SICOE con N1, N2 y N3 aprobado en este acta o sin ítem asignado.
                    </div>
                  )}
                  {(() => {
                    const s = rpoDetalle.data.secciones || {};
                    const order = ["obra_ejecutada_directo_sin_aiu", "ensayos_sondeos_directo_sin_iva"];
                    const hasMatriz = order.some(
                      (k) => s[k] && (Number(s[k].subtotal) > 0 || (s[k].por_capitulo && s[k].por_capitulo.length > 0)),
                    );
                    const thC = (h) => ({
                      textAlign: h === "Capítulo" ? "left" : "right",
                      padding: "6px 8px",
                      fontSize: 9,
                      textTransform: "uppercase",
                      letterSpacing: 0.35,
                      color: col.textMuted,
                      fontWeight: 800,
                      borderBottom: "1px solid rgba(0,175,197,0.2)",
                    });
                    const wrap = {
                      border: `1px solid ${isDarkMode(theme) ? "rgba(0,175,197,0.2)" : (isRestMode(theme) ? "rgba(201,184,164,0.5)" : "rgba(14,165,233,0.22)")}`,
                      borderRadius: 8,
                      overflow: "auto",
                      maxHeight: "min(46vh, 480px)",
                      background: isDarkMode(theme) ? "rgba(0,0,0,0.2)" : (isRestMode(theme) ? "rgba(242,237,228,0.6)" : "rgba(255,255,255,0.5)"),
                    };
                    const tbl = (filas) => (
                      <table
                        style={{
                          width: "100%",
                          borderCollapse: "collapse",
                          fontSize: 12,
                          tableLayout: "fixed",
                        }}
                      >
                        <colgroup>
                          <col style={{ width: 22, maxWidth: 26 }} />
                          <col style={{ width: "auto" }} />
                          <col style={{ width: 72, maxWidth: 80 }} />
                          <col style={{ width: 120, minWidth: 100 }} />
                        </colgroup>
                        <thead>
                          <tr
                            style={{
                              background: isDarkMode(theme) ? "rgba(0,175,197,0.12)" : (isRestMode(theme) ? "rgba(14,116,144,0.15)" : "rgba(0,175,197,0.2)"),
                              position: "sticky",
                              top: 0,
                              zIndex: 1,
                            }}
                          >
                            {["#", "Capítulo", "%", "Costo directo"].map((h) => (
                              <th key={h} style={thC(h)}>{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {filas.map((row, j) => {
                            const pct = Number(row.porcentaje) || 0;
                            return (
                              <tr
                                key={`${row.capitulo}-${j}`}
                                style={{
                                  background: j % 2 === 0
                                    ? (isDarkMode(theme) ? "rgba(0,0,0,0.1)" : (isRestMode(theme) ? "rgba(255,255,255,0.5)" : "rgba(255,255,255,0.4)"))
                                    : "transparent",
                                }}
                              >
                                <td
                                  style={{
                                    width: 22,
                                    minWidth: 20,
                                    maxWidth: 26,
                                    padding: "3px 2px",
                                    color: col.textMuted,
                                    textAlign: "center",
                                    fontSize: 10,
                                    fontVariantNumeric: "tabular-nums",
                                  }}
                                >
                                  {j + 1}
                                </td>
                                <td
                                  style={{
                                    padding: "4px 8px",
                                    color: col.textPrimary,
                                    fontWeight: 600,
                                    lineHeight: 1.3,
                                    wordBreak: "break-word",
                                    verticalAlign: "top",
                                    fontSize: 11,
                                  }}
                                >
                                  {row.capitulo}
                                </td>
                                <td
                                  style={{
                                    padding: "4px 6px",
                                    textAlign: "right",
                                    color: isDarkMode(theme) ? "#5ee4f7" : tTok.primary,
                                    fontWeight: 800,
                                    fontSize: 11,
                                    fontVariantNumeric: "tabular-nums",
                                  }}
                                >
                                  {pct.toFixed(1).replace(".", ",")}%
                                </td>
                                <td
                                  style={{
                                    padding: "4px 8px",
                                    textAlign: "right",
                                    color: col.textPrimary,
                                    fontWeight: 700,
                                    fontVariantNumeric: "tabular-nums",
                                    fontSize: 11,
                                  }}
                                >
                                  {fmtM(row.costo_directo)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    );
                    if (hasMatriz) {
                      return (
                        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                          {order.map((key) => {
                            const sec = s[key];
                            if (!sec) return null;
                            const n = sec.subtotal;
                            if (!(Number(n) > 0 || (sec.por_capitulo && sec.por_capitulo.length > 0))) return null;
                            return (
                              <div key={key}>
                                <div style={{ fontSize: 11, fontWeight: 800, color: col.textPrimary, marginBottom: 4, lineHeight: 1.35 }}>{sec.titulo || key}</div>
                                <div style={{ fontSize: 12, fontWeight: 700, color: "#00afc5", marginBottom: 6 }}>Subtotal: {fmtM(n)}</div>
                                {sec.por_capitulo && sec.por_capitulo.length > 0 && <div style={wrap}>{tbl(sec.por_capitulo)}</div>}
                              </div>
                            );
                          })}
                        </div>
                      );
                    }
                    if (rpoDetalle.data.por_capitulo && rpoDetalle.data.por_capitulo.length > 0) {
                      return (
                        <div>
                          <div
                            style={{
                              fontSize: 11,
                              fontWeight: 700,
                              color: col.textPrimary,
                              marginBottom: 6,
                            }}
                          >
                            Desglose por capítulo (total acta, orden SICOE)
                          </div>
                          <div style={wrap}>{tbl(rpoDetalle.data.por_capitulo)}</div>
                        </div>
                      );
                    }
                    return null;
                  })()}
                </>
              )}
            </div>
            <div style={{ padding: "10px 18px 16px", borderTop: "1px solid rgba(0,175,197,0.12)", display: "flex", justifyContent: "flex-end" }}>
              <button type="button" style={S.btn("primary", true)} disabled={rpoDetalle.load} onClick={cerrarDetalleRpo}>
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── COMPONENTE PRINCIPAL ──────────────────────────────────────────────────
// ─── MAPA: qué funciones habilitan cada tab del panel ─────────────────────────
// El nombre debe coincidir (case-insensitive) con el campo funcion_nombre en permisos
const TAB_FUNCIONES = {
  usuarios:        ["aprobar usuarios", "crear usuarios"],
  cargos:          ["panel de administración"],
  permisos:        ["panel de administración"],
  contratos:       ["contratos"],
  precios:         ["listado de precios"],
  subcontratistas: ["subcontratistas"],
  resets:          ["panel de administración"],
  actas:           ["actas"],
};

function _permisoTabVisible(p) {
  return !!(p && (p.ver || p.crear || p.editar || p.eliminar || p.validar || p.exportar));
}

/** Clave de orden A–Z ignorando emoji o símbolos al inicio del label. */
function _adminTabLabelOrden(label = "") {
  return String(label)
    .replace(/^[\s\p{Extended_Pictographic}\p{Emoji_Presentation}]+/gu, "")
    .trim()
    .toLocaleLowerCase("es");
}

/** Orden del panel admin (ids deben coincidir con TAB_FUNCIONES y el contenido renderizado). */
const ADMIN_PANEL_TABS = [
  { id: "usuarios",  label: "Gestión de Usuarios" },
  { id: "cargos",    label: "Gestión de cargos"   },
  { id: "permisos",  label: "Control de accesos"  },
  { id: "contratos", label: "Contratos"            },
  { id: "precios",          label: "Listado de Precios"   },
  { id: "integridad-listado", label: "Revisión vs listado", soloAdmin: true },
  { id: "subcontratistas",  label: "Subcontratistas"       },
  { id: "resets",           label: "Reset Claves"          },
  { id: "actas",       label: "Actas", soloAdmin: false },
  { id: "logs",      label: "📋 Logs del Sistema", soloAdmin: true },
  { id: "empresas", label: "Empresas", soloDeveloper: true },
  { id: "diagnostico", label: "📊 Diagnóstico plataforma", soloDeveloper: true },
  { id: "licencias-claracad", label: "Licencias ClaraCAD", soloDeveloper: true },
  { id: "almacenamiento", label: "Almacenamiento Azure", soloDeveloper: true },
  { id: "sitio-web", label: "Sitio web", soloDeveloper: true },
];

export default function AdminPanel({ user, token, onClose, onContratosMutated, activeTheme, t: tProp, onAbrirRegistro }) {
  const call = useApi(token, { maxRetries: 3, timeoutMs: 48000 });
  const [cargos, setCargos] = useState([]);
  const [contratos, setContratos] = useState([]);
  const t = tProp && tProp.text ? tProp : tFrom(activeTheme, null);
  const { isMobile: vpMobile, isLandscapeMobile } = useClaraViewport();
  const adminCompact = vpMobile || isLandscapeMobile;

  const isDeveloper = esDesarrolladorUsuario(user);
  // Solo Desarrollador obtiene todas las acciones de admin por defecto.
  // Cargo Administrador usa la matriz (Control de accesos) como el resto.
  const permsDevOAdmin = isDeveloper ? PERMISOS_ADMIN_TODOS : null;

  const TABS = useMemo(() => {
    const filtered = ADMIN_PANEL_TABS.filter((tabItem) => {
      if (isDeveloper) return true;
      if (tabItem.soloDeveloper) return false;
      const funciones = TAB_FUNCIONES[tabItem.id] || [];
      if (
        funciones.some((fname) =>
          (user?.permisos || []).some(
            (p) => p.funcion_nombre?.toLowerCase() === fname && _permisoTabVisible(p)
          )
        )
      ) {
        return true;
      }
      if (tabItem.soloAdmin) return false;
      return false;
    });
    return filtered.sort((a, b) =>
      _adminTabLabelOrden(a.label).localeCompare(_adminTabLabelOrden(b.label), "es", { sensitivity: "base" }),
    );
  }, [user?.permisos, user?.cargo_nombre, isDeveloper]);

  const [tab, setTab] = useState(() => ADMIN_PANEL_TABS[0]?.id || "usuarios");
  const [openContratoRequest, setOpenContratoRequest] = useState(null);
  const [focusUsuarioId, setFocusUsuarioId] = useState(null);
  const [modoCantidadPrecios, setModoCantidadPrecios] = useState(() => {
    try {
      const v = sessionStorage.getItem("cc_listado_precios_modo_cantidad");
      return v === "aprobadas" ? "aprobadas" : "calculadas";
    } catch {
      return "calculadas";
    }
  });
  const [modoVistaPrecios, setModoVistaPrecios] = useState(() => {
    try {
      const v = sessionStorage.getItem("cc_listado_precios_modo_vista");
      return v === "wbs" ? "wbs" : "lista";
    } catch {
      return "lista";
    }
  });

  const setModoCantidadPreciosPersist = (modo) => {
    setModoCantidadPrecios(modo);
    try { sessionStorage.setItem("cc_listado_precios_modo_cantidad", modo); } catch {}
  };

  const setModoVistaPreciosPersist = (modo) => {
    setModoVistaPrecios(modo);
    try { sessionStorage.setItem("cc_listado_precios_modo_vista", modo); } catch {}
  };

  useEffect(() => {
    if (TABS.length && !TABS.some((x) => x.id === tab)) {
      startTransition(() => setTab(TABS[0].id));
    }
  }, [TABS, tab]);

  useEffect(() => {
    const nav = consumeAdminNavIntent();
    if (nav?.tab && TABS.some((x) => x.id === nav.tab)) {
      setTab(nav.tab);
    }
    if (nav?.modoVista === "wbs") {
      setModoVistaPreciosPersist("wbs");
    }
    if (nav?.usuarioId != null && nav.usuarioId !== "") {
      setFocusUsuarioId(String(nav.usuarioId));
    }
  }, [TABS]);

  /** Contratos visibles: Desarrollador o quien tenga función «contratos» ve todos; resto solo el suyo. */
  const contratosVisibles = useMemo(() => {
    const tieneContratos = (user?.permisos || []).some(
      (p) => (p.funcion_nombre || "").toLowerCase() === "contratos" && _permisoTabVisible(p),
    );
    if (isDeveloper || tieneContratos) return contratos;
    const cid = user?.contrato_id;
    if (cid == null || cid === "") return [];
    const n = Number(cid);
    return contratos.filter((c) => Number(c.id) === n);
  }, [contratos, isDeveloper, user?.permisos, user?.contrato_id]);

  const TITULOS = {
    usuarios:  { title: "Gestión de usuarios",    sub: "Pendientes y aprobados; rechazar los archiva fuera del sistema" },
    cargos:    { title: "Gestión de cargos",      sub: "Crea, renombra y elimina cargos del sistema" },
    permisos:  { title: "Control de accesos",     sub: "Configura qué puede hacer cada cargo" },
    contratos: { title: "Contratos",              sub: "Crea y gestiona contratos del sistema" },
    precios:          { title: "Listado de Precios",    sub: "Edita, carga y descarga el listado de precios por contrato" },
    "integridad-listado": {
      title: "Revisión vs listado de precios",
      sub: "Registros que no coinciden con el listado de precios. Solo consulta.",
    },
    subcontratistas:  { title: "Subcontratistas",       sub: "Gestión de subcontratistas, cortes de facturación y precios por contrato" },
    resets:           { title: "Reset Claves",          sub: "Autoriza el reset: genera contraseña PRO y la envía por correo con enlace" },
    actas:       { title: "Actas", sub: "Crear actas RPO y administrativas; cierre anticipado y traslado de residuales (RPO)" },
    inicio:    { title: "Página de inicio",       sub: "Novedades, textos e imagen de contexto en el módulo Inicio" },
    logs:      { title: "Logs del Sistema",       sub: "Auditoría completa de acciones en la plataforma" },
    empresas: {
      title: "Empresas",
      sub: "Capa Empresa: empleadores, contratos y asignación. Solo Desarrollador.",
    },
    diagnostico: {
      title: "Diagnóstico plataforma",
      sub: "Resumen técnico: salud de API/BD, lentitudes, errores de sistema y uso por módulo (solo Desarrollador).",
    },
    "licencias-claracad": {
      title: "Licencias ClaraCAD",
      sub: "Genere y revoque códigos de activación para el instalador del Agent de escritorio.",
    },
    "sitio-web": {
      title: "Sitio web",
      sub: "Textos, fotos, servicios y contacto de la página institucional. Solo Desarrollador.",
    },
  };

  const cargarCargos = useCallback(async () => {
    try { setCargos(await call("GET", "/cargos")); } catch {}
  }, [call]);

  const cargarContratos = useCallback(async () => {
    try {
      setContratos(await call("GET", "/contratos"));
    } catch {}
  }, [call]);

  const irAlContratoOrdenesPago = useCallback((contratoId) => {
    setTab("contratos");
    setOpenContratoRequest({ id: Number(contratoId), tab: "ordenes", ts: Date.now() });
  }, []);

  const contratosPanelFetchRef = useRef(false);

  useEffect(() => {
    cargarCargos();
  }, [cargarCargos]);

  useEffect(() => {
    const needContratos = ["contratos", "precios", "integridad-listado", "subcontratistas", "actas", "inicio"].includes(tab);
    if (needContratos && !contratosPanelFetchRef.current) {
      contratosPanelFetchRef.current = true;
      void cargarContratos();
    }
  }, [tab, cargarContratos]);

  // Permisos del usuario sobre "Listado de Precios" para pasar a la sección
  const precioPerms = (user?.permisos || []).find(
    p => p.funcion_nombre?.toLowerCase() === "listado de precios"
  ) || {};

  const subPerms = (user?.permisos || []).find(
    p => p.funcion_nombre?.toLowerCase() === "subcontratistas"
  ) || {};

  return (
    <div
      className="cc-admin-overlay"
      style={S.overlay}
      onClick={e => e.target === e.currentTarget && onClose()}
    >
      <div
        className="cc-admin-panel"
        style={{
          ...S.panel(activeTheme, t, tab === "precios"),
          ...(adminCompact ? {
            width: "100%",
            height: "100%",
            maxHeight: "100%",
            borderRadius: 0,
            flexDirection: "column",
          } : {}),
        }}
        onClick={e => e.stopPropagation()}
      >

        {/* SIDEBAR — oculto en móvil vía CSS; en desktop/tablet se muestra */}
        <div className="cc-admin-sidebar" style={S.sidebar(activeTheme, t)}>
          <div style={S.sidebarHeader(activeTheme, t)}>
            <img
              src="/CLARA.CORE.png"
              alt="ClaraCore"
              className="cc-brand-logo cc-brand-logo--admin"
              style={{ filter: isLightTheme(activeTheme) ? "none" : "brightness(0) invert(1)" }}
            />
            <div style={S.logoSub(activeTheme, t)}>PANEL ADMIN</div>
          </div>

          {TABS.map((it) => (
            <div key={it.id} style={S.navItem(tab === it.id, activeTheme, t)} onClick={() => setTab(it.id)}>
              <div style={S.navDot(tab === it.id, activeTheme, t)} />
              <span>{it.label}</span>
            </div>
          ))}

          <div style={S.sidebarFooter(activeTheme, t)}>
            <div style={S.userTag(activeTheme, t)}>Sesión activa</div>
            <div style={S.userName(activeTheme, t)}>{user?.nombre} {user?.apellidos}</div>
            <div style={{ ...S.userTag(activeTheme, t), marginTop: 2 }}>{user?.cargo_nombre}</div>
          </div>
        </div>

        {/* CONTENIDO */}
        <div style={S.content}>
          {/* Nav horizontal móvil */}
          <div
            className="cc-admin-mobile-nav"
            style={{
              display: adminCompact ? "flex" : "none",
              background: isDarkMode(activeTheme) ? "#081318" : t.bgCard,
              borderBottom: `1px solid ${t.border}`,
            }}
          >
            {TABS.map((it) => {
              const active = tab === it.id;
              return (
                <button
                  key={it.id}
                  type="button"
                  className="cc-admin-mobile-nav-item"
                  onClick={() => setTab(it.id)}
                  style={{
                    background: active ? `${t.primary}22` : "transparent",
                    borderColor: active ? t.primary : t.border,
                    color: active ? t.primary : t.textMuted,
                  }}
                >
                  {it.label}
                </button>
              );
            })}
          </div>

          <div className="cc-admin-content-header" style={S.contentHeader(activeTheme, t)}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={S.contentTitle(activeTheme, t)}>{TITULOS[tab]?.title}</div>
              {(!adminCompact || tab === "integridad-listado") && TITULOS[tab]?.sub && (
                <div style={S.contentSub(activeTheme, t)}>{TITULOS[tab]?.sub}</div>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", justifyContent: "flex-end" }}>
              {tab === "precios" && (
                <>
                  <div style={{
                    display: "inline-flex", borderRadius: 8, overflow: "hidden",
                    border: `1px solid ${t.border}`, background: isDarkMode(activeTheme) ? "rgba(0,175,197,0.06)" : "rgba(0,119,182,0.06)",
                  }}>
                    {[
                      { id: "lista", label: adminCompact ? "Lista" : "📋 Lista de precios" },
                      { id: "wbs", label: adminCompact ? "WBS" : "🗂 Programación WBS" },
                    ].map(opt => {
                      const active = modoVistaPrecios === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setModoVistaPreciosPersist(opt.id)}
                          style={{
                            border: "none", cursor: "pointer", padding: adminCompact ? "10px 12px" : "6px 12px",
                            minHeight: adminCompact ? 44 : undefined,
                            fontSize: "var(--cc-sm)", fontWeight: active ? 700 : 500,
                            background: active ? (isDarkMode(activeTheme) ? "rgba(0,175,197,0.22)" : "rgba(0,119,182,0.14)") : "transparent",
                            color: active ? t.primary : t.textMuted,
                            transition: "all 0.15s", whiteSpace: "nowrap",
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  <div style={{
                    display: "inline-flex", borderRadius: 8, overflow: "hidden",
                    border: `1px solid ${t.border}`, background: isDarkMode(activeTheme) ? "rgba(0,175,197,0.06)" : "rgba(0,119,182,0.06)",
                  }}>
                    {[
                      { id: "calculadas", label: "Calculadas" },
                      { id: "aprobadas", label: "Aprobadas" },
                    ].map(opt => {
                      const active = modoCantidadPrecios === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setModoCantidadPreciosPersist(opt.id)}
                          style={{
                            border: "none", cursor: "pointer", padding: adminCompact ? "10px 12px" : "6px 14px",
                            minHeight: adminCompact ? 44 : undefined,
                            fontSize: "var(--cc-sm)", fontWeight: active ? 700 : 500,
                            background: active ? (isDarkMode(activeTheme) ? "rgba(0,175,197,0.22)" : "rgba(0,119,182,0.14)") : "transparent",
                            color: active ? t.primary : t.textMuted,
                            transition: "all 0.15s",
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
              <button className="cc-admin-close-btn" style={S.closeBtn(activeTheme, t)} onClick={() => {
                if (window.__ccSitioEditorSucio && !window.confirm("Hay cambios del sitio web sin publicar. ¿Cerrar de todos modos?")) return;
                onClose();
              }} title="Cerrar" type="button">✕</button>
            </div>
          </div>

          <div className="cc-admin-scroll-area" style={S.scrollArea(activeTheme, t)}>
            {tab === "usuarios"  && <SeccionUsuarios  call={call} cargos={cargos} theme={activeTheme} userId={user?.id} focusUsuarioId={focusUsuarioId} />}
            {tab === "cargos"    && <SeccionCargos    call={call} cargos={cargos} recargarCargos={cargarCargos} theme={activeTheme} />}
            {tab === "permisos"  && <SeccionPermisos  call={call} cargos={cargos} contratos={contratosVisibles} user={user} theme={activeTheme} />}
            {tab === "contratos" && <SeccionContratos call={call} contratos={contratosVisibles} recargarContratos={cargarContratos}
            onContratosMutated={onContratosMutated}
            theme={activeTheme}
            t={t}
            isDeveloper={isDeveloper}
            token={token}
            openContratoRequest={openContratoRequest}
            onOpenContratoHandled={() => setOpenContratoRequest(null)}
            perms={isDeveloper ? { ver: true, crear: true, editar: true, eliminar: true, exportar: true, validar: true } :
              (() => {
                const p = (user?.permisos || []).find(p => p.funcion_nombre?.toLowerCase() === "contratos");
                return {
                  ver:      p?.ver      || false,
                  crear:    p?.crear    || false,
                  editar:   p?.editar   || false,
                  eliminar: p?.eliminar || false,
                  exportar: p?.exportar || false,
                };
              })()
            }
          />}
            {tab === "precios"          && <SeccionListadoPrecios call={call} user={user} perms={permsDevOAdmin || precioPerms} theme={activeTheme} modoCantidad={modoCantidadPrecios} modoVista={modoVistaPrecios} onModoVistaChange={setModoVistaPreciosPersist} />}
            {tab === "integridad-listado" && (
              <SeccionIntegridadListado
                call={call}
                contratos={contratosVisibles}
                theme={t}
                token={token}
                onAbrirRegistro={onAbrirRegistro}
              />
            )}
            {tab === "subcontratistas"  && <SeccionSubcontratistas call={call} user={user} perms={permsDevOAdmin || subPerms} theme={activeTheme} token={token} />}
            {tab === "actas"            && <SeccionActasRpo call={call} user={user} contratos={contratosVisibles} theme={activeTheme} />}
            {tab === "resets"           && <SeccionResets    call={call} theme={activeTheme} />}
              {tab === "logs"      && <SeccionLogs      call={call} theme={activeTheme} t={t} user={user} />}
              {tab === "empresas" && <SeccionEmpresas call={call} theme={activeTheme} t={t} />}
              {tab === "diagnostico" && <SeccionDiagnosticoPlataforma call={call} theme={activeTheme} />}
              {tab === "licencias-claracad" && <SeccionLicenciasClaraCAD call={call} theme={activeTheme} />}
              {tab === "almacenamiento" && <SeccionAlmacenamientoAzure call={call} theme={activeTheme} />}
              {tab === "sitio-web" && isDeveloper && <SeccionSitioWeb token={token} theme={activeTheme} t={t} />}
          </div>
        </div>
      </div>

      <ContratoOrdenesPagoAlertasDev
        call={call}
        isDeveloper={isDeveloper}
        theme={activeTheme}
        t={t}
        onIrAlContrato={irAlContratoOrdenesPago}
      />

      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Rajdhani:wght@600;700&family=DM+Sans:wght@400;500;600&display=swap');
        @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:.4} }
      `}</style>
    </div>
  );
}

