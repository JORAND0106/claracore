import { useEffect, useMemo, useRef, useState } from "react";
import { API_BASE } from "../apiBase";
import PaginaInstitucional from "../public/PaginaInstitucional";
import { CAMPOS_TIPO, NIVELES_TIPO, normalizarTipografia } from "../public/sitioTipografia";
import { tFrom } from "../theme/adminPanelTheme";

const TEXTOS = {
  portada_kicker: "Antetítulo de portada",
  portada_titulo: "Titular de portada",
  portada_frase: "Frase de portada",
  quienes_somos: "Quiénes somos",
  mision: "Misión",
  vision: "Visión",
  servicios_intro: "Introducción de servicios",
  contacto_intro: "Introducción de contacto",
  pie_texto: "Pie de página",
};

const TIPO_DE = {
  portada_kicker: null,
  portada_titulo: "titular",
  portada_frase: "frase",
  quienes_somos: "contenido",
  mision: "contenido",
  vision: "contenido",
  servicios_intro: "contenido",
  contacto_intro: "contenido",
  pie_texto: null,
};

function authHeaders(token, json = true) {
  return {
    ...(json ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function leerError(res) {
  const body = await res.json().catch(() => ({}));
  if (typeof body.detail === "string") return body.detail;
  return "No se pudo completar la operación.";
}

function copia(valor) {
  return JSON.parse(JSON.stringify(valor));
}

function instantanea(data) {
  return {
    config: { ...(data.config || {}), tipografia: normalizarTipografia(data.config?.tipografia_borrador || data.config?.tipografia) },
    slider: data.slider || [],
    servicios: data.servicios || [],
    lineas: data.lineas || [],
    fotos: data.fotos || [],
    contactos: data.contactos || [],
    clientes: data.clientes || [],
  };
}

function vistaSitio(borrador) {
  const config = borrador.config || {};
  return {
    config: { ...config, tipografia: normalizarTipografia(config.tipografia) },
    slider: (borrador.slider || []).filter((f) => f.activo !== false),
    servicios: (borrador.servicios || [])
      .filter((s) => s.visible !== false)
      .map((srv) => ({
        ...srv,
        fotos: (borrador.fotos || []).filter((f) => f.ambito === "servicio" && String(f.ambito_id) === String(srv.id) && f.activo !== false),
        lineas: (borrador.lineas || [])
          .filter((ln) => String(ln.servicio_id) === String(srv.id) && ln.visible !== false)
          .map((ln) => ({
            ...ln,
            fotos: (borrador.fotos || []).filter((f) => f.ambito === "linea" && String(f.ambito_id) === String(ln.id) && f.activo !== false),
          })),
      })),
    contactos: (borrador.contactos || []).filter((c) => c.visible !== false),
    clientes: config.clientes_activo ? (borrador.clientes || []).filter((c) => c.activo !== false) : [],
  };
}

export default function EditorVisualSitio({ token, theme, t: tProp, onUsarFormularios }) {
  const t = tProp && tProp.text ? tProp : tFrom(theme, null);
  const [publicado, setPublicado] = useState(null);
  const [borrador, setBorrador] = useState(null);
  const [historial, setHistorial] = useState([]);
  const [seleccion, setSeleccion] = useState("");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [ancho, setAncho] = useState("computador");
  const [temaVista, setTemaVista] = useState("light");
  const [seoAbierto, setSeoAbierto] = useState(false);
  const siguienteId = useRef(-1);

  const sucio = useMemo(() => publicado && borrador && JSON.stringify(publicado) !== JSON.stringify(borrador), [publicado, borrador]);

  useEffect(() => {
    if (!sucio || !borrador) return undefined;
    const espera = setTimeout(() => {
      fetch(`${API_BASE}/sitio-web/admin/borrador`, {
        method: "PUT",
        headers: authHeaders(token),
        body: JSON.stringify({ borrador }),
      }).catch(() => {});
    }, 700);
    return () => clearTimeout(espera);
  }, [borrador, sucio, token]);

  async function cargar() {
    const res = await fetch(`${API_BASE}/sitio-web/admin`, { headers: authHeaders(token, false) });
    if (!res.ok) throw new Error(await leerError(res));
    const data = await res.json();
    const base = instantanea(data);
    setPublicado(base);
    setBorrador(data.borrador ? copia(data.borrador) : copia(base));
    setHistorial([]);
  }

  useEffect(() => {
    cargar().catch((e) => setMsg({ type: "error", text: e.message }));
  }, [token]);

  useEffect(() => {
    const avisar = (evento) => {
      if (!sucio) return;
      evento.preventDefault();
      evento.returnValue = "";
    };
    window.addEventListener("beforeunload", avisar);
    window.__ccSitioEditorSucio = !!sucio;
    return () => {
      window.removeEventListener("beforeunload", avisar);
      window.__ccSitioEditorSucio = false;
    };
  }, [sucio]);

  function cambiar(mutador) {
    setBorrador((prev) => {
      setHistorial((h) => [...h.slice(-29), copia(prev)]);
      const next = copia(prev);
      mutador(next);
      return next;
    });
  }

  function deshacer() {
    setHistorial((h) => {
      if (!h.length) return h;
      const ultimo = h[h.length - 1];
      setBorrador(ultimo);
      return h.slice(0, -1);
    });
  }

  async function publicar() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`${API_BASE}/sitio-web/admin/publicar`, {
        method: "POST",
        headers: authHeaders(token),
        body: JSON.stringify({ borrador }),
      });
      if (!res.ok) throw new Error(await leerError(res));
      await cargar();
      setMsg({ type: "success", text: "Publicado. La página pública ya muestra lo que ve en el editor." });
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      setBusy(false);
    }
  }

  async function descartar() {
    if (sucio && !window.confirm("¿Descartar los cambios que todavía no ha publicado?")) return;
    setBusy(true);
    try {
      const res = await fetch(`${API_BASE}/sitio-web/admin/descartar`, { method: "POST", headers: authHeaders(token, false) });
      if (!res.ok) throw new Error(await leerError(res));
      await cargar();
      setSeleccion("");
      setMsg({ type: "success", text: "Se descartaron los cambios. El editor volvió a lo publicado." });
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      setBusy(false);
    }
  }

  async function subir(file, video = false) {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(`${API_BASE}/sitio-web/admin/${video ? "medio-video" : "medio"}`, {
      method: "POST",
      headers: authHeaders(token, false),
      body: fd,
    });
    if (!res.ok) throw new Error(await leerError(res));
    return res.json();
  }

  if (!borrador) return <p style={{ color: t.textMuted }}>Cargando editor…</p>;

  const temaPagina = temaVista === "auto" ? (theme === "dark" ? "dark" : theme === "rest" ? "rest" : "light") : temaVista;
  const tokens = tFrom(temaPagina === "auto" ? "light" : temaPagina, null);
  const anchoPx = ancho === "celular" ? 390 : ancho === "tableta" ? 768 : 1180;
  const btn = {
    border: `1px solid ${t.border}`,
    background: t.bgCard,
    color: t.text,
    borderRadius: 8,
    padding: "8px 10px",
    minHeight: 40,
    cursor: "pointer",
    fontSize: "var(--cc-sm)",
    fontWeight: 700,
  };

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button type="button" style={{ ...btn, background: t.primary, color: "#fff" }} disabled={busy || !sucio} onClick={publicar}>Guardar y publicar</button>
        <button type="button" style={btn} disabled={busy || !historial.length} onClick={deshacer}>Deshacer</button>
        <button type="button" style={btn} disabled={busy} onClick={descartar}>Descartar cambios</button>
        <button type="button" style={btn} onClick={() => setSeoAbierto(true)}>Buscadores y al compartir</button>
        <button type="button" style={btn} onClick={() => {
          if (sucio && !window.confirm("Hay cambios sin publicar. ¿Abrir los formularios de todos modos?")) return;
          onUsarFormularios();
        }}>Formularios</button>
        {["computador", "tableta", "celular"].map((id) => (
          <button key={id} type="button" style={{ ...btn, background: ancho === id ? t.primary : t.bgCard, color: ancho === id ? "#fff" : t.text }} onClick={() => setAncho(id)}>
            {id === "computador" ? "Computador" : id === "tableta" ? "Tableta" : "Celular"}
          </button>
        ))}
        {[["light", "Claro"], ["dark", "Oscuro"], ["auto", "Automático"], ["rest", "Descanso"]].map(([id, label]) => (
          <button key={id} type="button" style={{ ...btn, background: temaVista === id ? t.primary : t.bgCard, color: temaVista === id ? "#fff" : t.text }} onClick={() => setTemaVista(id)}>
            {label}
          </button>
        ))}
      </div>
      <p style={{ margin: 0, color: t.textMuted, fontSize: "var(--cc-sm)" }}>
        Toque un texto, una foto, el video, un servicio, un contacto o un logo para editarlo. El público sigue viendo la versión publicada hasta que pulse Guardar y publicar.
        {sucio ? " Hay cambios sin publicar." : " No hay cambios pendientes."}
      </p>
      {msg && (
        <div style={{ padding: "8px 10px", borderRadius: 8, background: msg.type === "error" ? "#FEE2E2" : "#DCFCE7", color: msg.type === "error" ? "#991B1B" : "#166534", fontSize: "var(--cc-sm)" }}>
          {msg.text}
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12, alignItems: "start" }}>
        <div style={{ overflow: "auto", border: `1px solid ${t.border}`, borderRadius: 12, background: t.bg, maxHeight: "78vh" }}>
          <div style={{ width: anchoPx, maxWidth: "100%", margin: "0 auto" }}>
            <PaginaInstitucional
              t={tokens}
              activeTheme={temaPagina}
              themeSelector={null}
              onLogin={() => {}}
              onRegistro={() => {}}
              sitioExterno={vistaSitio(borrador)}
              modoEdicion
              seleccion={seleccion}
              onEditar={setSeleccion}
            />
          </div>
        </div>
        <PanelEdicion
          t={t}
          btn={btn}
          seleccion={seleccion}
          borrador={borrador}
          cambiar={cambiar}
          subir={subir}
          siguienteId={siguienteId}
          onCerrar={() => setSeleccion("")}
        />
      </div>
      {seoAbierto && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(15,41,66,0.45)", zIndex: 40, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div style={{ width: "min(560px, 100%)", background: t.bgCard, color: t.text, borderRadius: 12, padding: 16, display: "grid", gap: 8 }}>
            <strong>Buscadores y vista previa al compartir</strong>
            <label style={{ fontSize: "var(--cc-sm)" }}>Título
              <input value={borrador.config.seo_titulo || ""} onChange={(e) => cambiar((b) => { b.config.seo_titulo = e.target.value; })} style={campo(t)} />
            </label>
            <label style={{ fontSize: "var(--cc-sm)" }}>Descripción
              <textarea value={borrador.config.seo_descripcion || ""} onChange={(e) => cambiar((b) => { b.config.seo_descripcion = e.target.value; })} rows={3} style={campo(t)} />
            </label>
            <label style={{ fontSize: "var(--cc-sm)" }}>Imagen al compartir
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const medio = await subir(file);
                  cambiar((b) => { b.config.og_image_url = medio.url; });
                } catch (err) {
                  setMsg({ type: "error", text: err.message });
                }
              }} />
            </label>
            {borrador.config.og_image_url ? <img src={borrador.config.og_image_url} alt="" style={{ width: 240, maxWidth: "100%", borderRadius: 8 }} /> : null}
            <button type="button" style={btn} onClick={() => setSeoAbierto(false)}>Cerrar</button>
          </div>
        </div>
      )}
    </div>
  );
}

function campo(t) {
  return { width: "100%", boxSizing: "border-box", marginTop: 4, border: `1px solid ${t.border}`, borderRadius: 8, padding: 8, background: t.inputBg || t.bg, color: t.text, fontSize: "var(--cc-body)" };
}

function PanelEdicion({ t, btn, seleccion, borrador, cambiar, subir, siguienteId, onCerrar }) {
  if (!seleccion) {
    return <aside style={{ border: `1px solid ${t.border}`, borderRadius: 12, padding: 12, color: t.textMuted, fontSize: "var(--cc-sm)" }}>Toque un elemento de la página para editarlo aquí.</aside>;
  }
  const tipoCampo = TIPO_DE[seleccion];
  const servicioId = seleccion.startsWith("servicio:") ? seleccion.slice(9) : "";
  const contactoId = seleccion.startsWith("contacto:") ? seleccion.slice(9) : "";
  const servicio = (borrador.servicios || []).find((s) => String(s.id) === String(servicioId));
  const contacto = (borrador.contactos || []).find((c) => String(c.id) === String(contactoId));

  return (
    <aside style={{ border: `1px solid ${t.border}`, borderRadius: 12, padding: 12, background: t.bgCard, color: t.text, display: "grid", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <strong style={{ fontSize: "var(--cc-sm)" }}>Editar</strong>
        <button type="button" style={btn} onClick={onCerrar}>Cerrar</button>
      </div>
      {TEXTOS[seleccion] && (
        <label style={{ fontSize: "var(--cc-sm)" }}>{TEXTOS[seleccion]}
          <textarea value={borrador.config[seleccion] || ""} onChange={(e) => cambiar((b) => { b.config[seleccion] = e.target.value; })} rows={4} style={campo(t)} />
        </label>
      )}
      {tipoCampo && (
        <label style={{ fontSize: "var(--cc-sm)" }}>Tamaño de letra
          <select value={normalizarTipografia(borrador.config.tipografia)[tipoCampo]} onChange={(e) => cambiar((b) => { b.config.tipografia = { ...normalizarTipografia(b.config.tipografia), [tipoCampo]: e.target.value }; })} style={campo(t)}>
            {NIVELES_TIPO.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
          </select>
        </label>
      )}
      {seleccion === "portada_titulo" || seleccion === "portada_kicker" ? (
        <label style={{ fontSize: "var(--cc-sm)" }}>Tamaño de la marca
          <select value={normalizarTipografia(borrador.config.tipografia).marca} onChange={(e) => cambiar((b) => { b.config.tipografia = { ...normalizarTipografia(b.config.tipografia), marca: e.target.value }; })} style={campo(t)}>
            {NIVELES_TIPO.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
          </select>
        </label>
      ) : null}
      {seleccion === "video" && (
        <>
          <label style={{ fontSize: "var(--cc-sm)" }}>Video
            <input type="file" accept="video/mp4,video/webm" onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const medio = await subir(file, true);
              cambiar((b) => { b.config.video_url = medio.video_url; b.config.video_publicado = true; });
            }} />
          </label>
          <label style={{ fontSize: "var(--cc-sm)" }}>Imagen del video
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const medio = await subir(file);
              cambiar((b) => { b.config.video_poster_url = medio.url; });
            }} />
          </label>
        </>
      )}
      {seleccion === "slider" && (
        <>
          <label style={{ fontSize: "var(--cc-sm)" }}>Agregar foto
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const medio = await subir(file);
              cambiar((b) => {
                b.slider.push({ id: siguienteId.current--, url: medio.url, thumb_url: medio.thumb_url, blob_path: medio.blob_path, texto: "", activo: true, publicado: true });
              });
            }} />
          </label>
          {(borrador.slider || []).map((foto, i) => (
            <div key={foto.id} style={{ display: "grid", gap: 4 }}>
              <img src={foto.thumb_url || foto.url} alt="" style={{ width: "100%", height: 72, objectFit: "cover", borderRadius: 8 }} />
              <input value={foto.texto || ""} onChange={(e) => cambiar((b) => { b.slider[i].texto = e.target.value; })} style={campo(t)} />
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button type="button" style={btn} onClick={() => cambiar((b) => { if (i > 0) { const x = b.slider[i - 1]; b.slider[i - 1] = b.slider[i]; b.slider[i] = x; } })}>↑</button>
                <button type="button" style={btn} onClick={() => cambiar((b) => { if (i < b.slider.length - 1) { const x = b.slider[i + 1]; b.slider[i + 1] = b.slider[i]; b.slider[i] = x; } })}>↓</button>
                <button type="button" style={btn} onClick={() => cambiar((b) => { b.slider.splice(i, 1); })}>Quitar</button>
              </div>
            </div>
          ))}
        </>
      )}
      {servicio && (
        <>
          <label style={{ fontSize: "var(--cc-sm)" }}>Nombre
            <input value={servicio.nombre || ""} onChange={(e) => cambiar((b) => { const s = b.servicios.find((x) => String(x.id) === String(servicio.id)); if (s) s.nombre = e.target.value; })} style={campo(t)} />
          </label>
          <label style={{ fontSize: "var(--cc-sm)" }}>Resumen
            <textarea value={servicio.resumen || ""} onChange={(e) => cambiar((b) => { const s = b.servicios.find((x) => String(x.id) === String(servicio.id)); if (s) s.resumen = e.target.value; })} rows={3} style={campo(t)} />
          </label>
          <label style={{ fontSize: "var(--cc-sm)" }}>Tamaño de letra de la tarjeta
            <select value={normalizarTipografia(borrador.config.tipografia).tarjeta} onChange={(e) => cambiar((b) => { b.config.tipografia = { ...normalizarTipografia(b.config.tipografia), tarjeta: e.target.value }; })} style={campo(t)}>
              {NIVELES_TIPO.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
            </select>
          </label>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button type="button" style={btn} onClick={() => cambiar((b) => { const s = b.servicios.find((x) => String(x.id) === String(servicio.id)); if (s) s.visible = s.visible === false; })}>{servicio.visible === false ? "Mostrar" : "Ocultar"}</button>
            <button type="button" style={btn} onClick={() => cambiar((b) => {
              const i = b.servicios.findIndex((x) => String(x.id) === String(servicio.id));
              if (i > 0) { const x = b.servicios[i - 1]; b.servicios[i - 1] = b.servicios[i]; b.servicios[i] = x; }
            })}>↑</button>
            <button type="button" style={btn} onClick={() => cambiar((b) => {
              const i = b.servicios.findIndex((x) => String(x.id) === String(servicio.id));
              if (i >= 0 && i < b.servicios.length - 1) { const x = b.servicios[i + 1]; b.servicios[i + 1] = b.servicios[i]; b.servicios[i] = x; }
            })}>↓</button>
            <button type="button" style={btn} onClick={() => cambiar((b) => { b.servicios = b.servicios.filter((x) => String(x.id) !== String(servicio.id)); })}>Eliminar</button>
          </div>
          <label style={{ fontSize: "var(--cc-sm)" }}>Foto del servicio
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const medio = await subir(file);
              cambiar((b) => { b.fotos.push({ id: siguienteId.current--, ambito: "servicio", ambito_id: servicio.id, url: medio.url, thumb_url: medio.thumb_url, blob_path: medio.blob_path, activo: true, publicado: true }); });
            }} />
          </label>
          <button type="button" style={btn} onClick={() => cambiar((b) => { b.lineas.push({ id: siguienteId.current--, servicio_id: servicio.id, nombre: "Nueva línea", descripcion: "", visible: true, publicado: true }); })}>Agregar línea</button>
          {(borrador.lineas || []).filter((ln) => String(ln.servicio_id) === String(servicio.id)).map((ln) => (
            <div key={ln.id} style={{ borderTop: `1px solid ${t.border}`, paddingTop: 8, display: "grid", gap: 4 }}>
              <input value={ln.nombre || ""} onChange={(e) => cambiar((b) => { const x = b.lineas.find((l) => String(l.id) === String(ln.id)); if (x) x.nombre = e.target.value; })} style={campo(t)} />
              <textarea value={ln.descripcion || ""} onChange={(e) => cambiar((b) => { const x = b.lineas.find((l) => String(l.id) === String(ln.id)); if (x) x.descripcion = e.target.value; })} rows={2} style={campo(t)} />
              <button type="button" style={btn} onClick={() => cambiar((b) => { b.lineas = b.lineas.filter((l) => String(l.id) !== String(ln.id)); })}>Quitar línea</button>
            </div>
          ))}
        </>
      )}
      {seleccion === "servicios_intro" && (
        <button type="button" style={btn} onClick={() => cambiar((b) => { b.servicios.push({ id: siguienteId.current--, nombre: "Nuevo servicio", resumen: "", icono: "generico", visible: true, publicado: true }); })}>Agregar servicio</button>
      )}
      {contacto && (
        <>
          <input value={contacto.etiqueta || ""} onChange={(e) => cambiar((b) => { const c = b.contactos.find((x) => String(x.id) === String(contacto.id)); if (c) c.etiqueta = e.target.value; })} style={campo(t)} />
          <input value={contacto.valor || ""} onChange={(e) => cambiar((b) => { const c = b.contactos.find((x) => String(x.id) === String(contacto.id)); if (c) c.valor = e.target.value; })} style={campo(t)} />
          <button type="button" style={btn} onClick={() => cambiar((b) => { b.contactos = b.contactos.filter((x) => String(x.id) !== String(contacto.id)); })}>Quitar dato</button>
        </>
      )}
      {seleccion === "contacto_intro" && (
        <button type="button" style={btn} onClick={() => cambiar((b) => { b.contactos.push({ id: siguienteId.current--, tipo: "correo", etiqueta: "Contacto", valor: "", visible: true, publicado: true }); })}>Agregar dato</button>
      )}
      {seleccion === "clientes" && (
        <>
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: "var(--cc-sm)" }}>
            <input type="checkbox" checked={!!borrador.config.clientes_activo} onChange={(e) => cambiar((b) => { b.config.clientes_activo = e.target.checked; })} />
            Mostrar clientes en la página
          </label>
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const medio = await subir(file);
            cambiar((b) => { b.clientes.push({ id: siguienteId.current--, url: medio.url, thumb_url: medio.thumb_url, blob_path: medio.blob_path, activo: true, publicado: true }); });
          }} />
          {(borrador.clientes || []).map((cli) => (
            <button key={cli.id} type="button" style={btn} onClick={() => cambiar((b) => { b.clientes = b.clientes.filter((x) => String(x.id) !== String(cli.id)); })}>Quitar logo</button>
          ))}
        </>
      )}
    </aside>
  );
}
