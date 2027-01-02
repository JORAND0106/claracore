import { useCallback, useEffect, useMemo, useState } from "react";
import { API_BASE } from "../apiBase";
import { topoSheetStyles } from "../components/topografia/topoSheetStyles";
import { tFrom } from "../theme/adminPanelTheme";
import { CAMPOS_TIPO, NIVELES_TIPO, TIPOGRAFIA_DEFAULT, estiloTipografia, normalizarTipografia } from "../public/sitioTipografia";
import EditorVisualSitio from "./EditorVisualSitio";
import "../public/paginaInstitucional.css";

const SUBTABS = [
  { id: "textos", label: "Textos" },
  { id: "tipografia", label: "Tipografía" },
  { id: "portada", label: "Portada" },
  { id: "medios", label: "Video y vista previa" },
  { id: "servicios", label: "Servicios" },
  { id: "contacto", label: "Contacto" },
  { id: "clientes", label: "Clientes" },
];

const CAMPOS_TEXTO = [
  ["seo_titulo", "Título para buscadores"],
  ["seo_descripcion", "Descripción para buscadores"],
  ["portada_kicker", "Antetítulo de portada"],
  ["portada_titulo", "Titular de portada"],
  ["portada_frase", "Frase de portada"],
  ["quienes_somos", "Quiénes somos"],
  ["mision", "Misión"],
  ["vision", "Visión"],
  ["servicios_intro", "Introducción de servicios"],
  ["contacto_intro", "Introducción de contacto"],
  ["pie_texto", "Pie de página"],
];

function authHeaders(token, json = true) {
  return {
    ...(json ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function leerError(res) {
  const body = await res.json().catch(() => ({}));
  if (typeof body.detail === "string") return body.detail;
  return res.statusText || "No se pudo completar la operación.";
}

export default function SeccionSitioWeb({ token, theme, t: tProp }) {
  const t = tProp && tProp.text ? tProp : tFrom(theme, null);
  const sheet = useMemo(() => topoSheetStyles(t), [t]);
  const [sub, setSub] = useState("textos");
  const [data, setData] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [textos, setTextos] = useState({});
  const [servicioId, setServicioId] = useState(null);
  const [tipo, setTipo] = useState(TIPOGRAFIA_DEFAULT);
  const [modo, setModo] = useState("editor");

  const cargar = useCallback(async () => {
    const res = await fetch(`${API_BASE}/sitio-web/admin`, { headers: authHeaders(token, false) });
    if (!res.ok) throw new Error(await leerError(res));
    const body = await res.json();
    setData(body);
    setTextos(body.config || {});
    setTipo(normalizarTipografia(body.config?.tipografia_borrador || body.config?.tipografia));
    setServicioId((prev) => prev || body.servicios?.[0]?.id || null);
  }, [token]);

  useEffect(() => {
    cargar().catch((e) => setMsg({ type: "error", text: e.message }));
  }, [cargar]);

  async function enviar(path, options, okText) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`${API_BASE}${path}`, options);
      if (!res.ok) throw new Error(await leerError(res));
      await cargar();
      setMsg({ type: "success", text: okText || "Cambio guardado. Publique el elemento para que se vea en la página." });
    } catch (e) {
      setMsg({ type: "error", text: e.message || "Error" });
    } finally {
      setBusy(false);
    }
  }

  function mover(lista, id, delta, path) {
    const ids = lista.map((item) => item.id);
    const i = ids.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    const next = [...ids];
    [next[i], next[j]] = [next[j], next[i]];
    enviar(path, { method: "POST", headers: authHeaders(token), body: JSON.stringify({ ids: next }) });
  }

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

  if (modo === "editor") {
    return <EditorVisualSitio token={token} theme={theme} t={t} onUsarFormularios={() => setModo("formularios")} />;
  }

  if (!data) {
    return <p style={{ color: t.textMuted }}>Cargando sitio web…</p>;
  }

  const servicio = (data.servicios || []).find((s) => s.id === servicioId) || null;
  const lineas = (data.lineas || []).filter((ln) => ln.servicio_id === servicioId);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <p style={{ margin: 0, color: t.textMuted, fontSize: "var(--cc-sm)", lineHeight: 1.5 }}>
        Solo el cargo Desarrollador puede editar el sitio. Lo que no esté publicado no se ve en la página pública.
        El editor visual es la forma principal de editar. Estos formularios quedan como respaldo.
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" onClick={() => setModo("editor")} style={{ ...btn, background: t.primary, color: "#fff" }}>Volver al editor</button>
        {SUBTABS.map((item) => (
          <button key={item.id} type="button" onClick={() => setSub(item.id)} style={{ ...btn, background: sub === item.id ? t.primary : t.bgCard, color: sub === item.id ? "#fff" : t.text }}>
            {item.label}
          </button>
        ))}
      </div>
      {msg && (
        <div style={{ padding: "8px 10px", borderRadius: 8, background: msg.type === "error" ? "#FEE2E2" : "#DCFCE7", color: msg.type === "error" ? "#991B1B" : "#166534", fontSize: "var(--cc-sm)" }}>
          {msg.text}
        </div>
      )}

      {sub === "tipografia" && (
        <div style={{ display: "grid", gap: 10 }}>
          <p style={{ margin: 0, color: t.textMuted, fontSize: "var(--cc-sm)", lineHeight: 1.5 }}>
            Elija un nivel para cada texto. Guarde el borrador, ábralo en Vista previa y publíquelo cuando se vea bien.
            En celular los tamaños se ajustan solos, y el tamaño Pequeño, Medio o Grande de la plataforma se aplica encima.
          </p>
          <div style={sheet.sheetWrap} className="cc-admin-table-scroll">
            <table style={sheet.sheetTable}>
              <thead>
                <tr>
                  <th style={sheet.th}>Texto</th>
                  <th style={sheet.th}>Tamaño</th>
                </tr>
              </thead>
              <tbody>
                {CAMPOS_TIPO.map((campo) => (
                  <tr key={campo.id}>
                    <td style={sheet.td}>{campo.label}</td>
                    <td style={sheet.td}>
                      <select
                        value={tipo[campo.id]}
                        onChange={(e) => setTipo((prev) => ({ ...prev, [campo.id]: e.target.value }))}
                        style={{ width: "100%", minHeight: 40, fontSize: "var(--cc-sm)" }}
                      >
                        {NIVELES_TIPO.map((nivel) => <option key={nivel.id} value={nivel.id}>{nivel.label}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div
            className="pi-tipo-muestra"
            style={{
              ...estiloTipografia(tipo),
              "--pi-border": t.border,
              "--pi-card": t.bgCard,
              "--pi-text": t.text,
              "--pi-muted": t.textMuted,
            }}
          >
            <p style={{ margin: 0, color: t.textMuted, fontSize: "var(--cc-sm)", fontWeight: 700 }}>Vista previa de estos tamaños</p>
            <img src="/CLARA.CORE.png" alt="" className="cc-brand-logo pi-hero__logo" />
            <p className="pi-hero__titulo">Gestión inteligente de contratos de construcción</p>
            <p className="pi-hero__lead">Control técnico, financiero y documental de cada contrato de obra.</p>
            <h2 style={{ margin: 0, fontFamily: 'Literata, "Segoe UI", serif', fontSize: "clamp(18px, calc(var(--pi-base-seccion, 30px) * var(--pi-tipo-mult, 1)), 46px)" }}>Quiénes somos</h2>
            <p style={{ margin: 0, fontSize: "clamp(13px, calc(var(--pi-base-contenido, 18px) * var(--pi-tipo-mult, 1)), 24px)", lineHeight: 1.6 }}>Texto de contenido de la página.</p>
            <p style={{ margin: 0, fontSize: "clamp(12px, calc(var(--pi-base-tarjeta, 17px) * var(--pi-tipo-mult, 1)), 22px)", lineHeight: 1.5 }}>Texto de una tarjeta de servicio.</p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" disabled={busy} style={btn} onClick={() => enviar("/sitio-web/admin/config", { method: "PUT", headers: authHeaders(token), body: JSON.stringify({ tipografia_borrador: tipo }) }, "Borrador guardado. Ábralo en Vista previa antes de publicar.")}>
              Guardar borrador
            </button>
            <button type="button" disabled={busy} style={{ ...btn, background: t.primary, color: "#fff" }} onClick={() => enviar("/sitio-web/admin/config", { method: "PUT", headers: authHeaders(token), body: JSON.stringify({ tipografia: tipo, tipografia_borrador: tipo }) }, "Tipografía publicada. Ya se ve en la página pública.")}>
              Publicar tipografía
            </button>
          </div>
        </div>
      )}

      {sub === "textos" && (
        <div style={{ display: "grid", gap: 10 }}>
          {CAMPOS_TEXTO.map(([key, label]) => (
            <label key={key} style={{ display: "grid", gap: 4, color: t.text, fontSize: "var(--cc-sm)", fontWeight: 700 }}>
              {label}
              <textarea
                value={textos[key] || ""}
                onChange={(e) => setTextos((prev) => ({ ...prev, [key]: e.target.value }))}
                rows={key.includes("seo") || key.startsWith("portada") ? 2 : 4}
                style={{ width: "100%", boxSizing: "border-box", border: `1px solid ${t.border}`, borderRadius: 8, padding: 8, background: t.inputBg || t.bg, color: t.text, fontSize: "var(--cc-body)" }}
              />
            </label>
          ))}
          <button type="button" disabled={busy} style={{ ...btn, background: t.primary, color: "#fff", alignSelf: "start" }} onClick={() => enviar("/sitio-web/admin/config", { method: "PUT", headers: authHeaders(token), body: JSON.stringify(textos) })}>
            Guardar textos
          </button>
        </div>
      )}

      {sub === "medios" && (
        <div style={{ display: "grid", gap: 14 }}>
          <p style={{ margin: 0, color: t.textMuted, fontSize: "var(--cc-sm)", lineHeight: 1.5 }}>
            Prepare el video en MP4, con imagen H.264 y audio AAC, a 720p o 1080p. El tamaño recomendado es hasta 25 MB; el servidor acepta hasta 80 MB.
            El video no se descarga hasta que alguien pulsa reproducir. Después de subirlo, publíquelo para que se vea en la página.
          </p>
          <label style={{ color: t.text, fontWeight: 700, fontSize: "var(--cc-sm)" }}>
            Video promocional
            <input type="file" accept="video/mp4,video/webm" disabled={busy} onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const fd = new FormData();
              fd.append("file", file);
              enviar("/sitio-web/admin/video", { method: "POST", headers: authHeaders(token, false), body: fd });
              e.target.value = "";
            }} />
          </label>
          {data.config?.video_url ? <p style={{ margin: 0, color: t.text, fontSize: "var(--cc-sm)" }}>Video cargado. {data.config.video_publicado ? "Publicado." : "Sin publicar."}</p> : <p style={{ margin: 0, color: t.textMuted }}>Todavía no hay video.</p>}
          <button type="button" style={btn} disabled={busy || !data.config?.video_url} onClick={() => enviar("/sitio-web/admin/config", { method: "PUT", headers: authHeaders(token), body: JSON.stringify({ video_publicado: !data.config?.video_publicado }) })}>
            {data.config?.video_publicado ? "Despublicar video" : "Publicar video"}
          </button>
          <label style={{ color: t.text, fontWeight: 700, fontSize: "var(--cc-sm)" }}>
            Imagen de portada del video
            <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const fd = new FormData();
              fd.append("file", file);
              enviar("/sitio-web/admin/video/portada", { method: "POST", headers: authHeaders(token, false), body: fd });
              e.target.value = "";
            }} />
          </label>
          {data.config?.video_poster_url ? <img src={data.config.video_poster_url} alt="" style={{ width: 180, height: 100, objectFit: "cover", borderRadius: 8 }} /> : null}
          <label style={{ color: t.text, fontWeight: 700, fontSize: "var(--cc-sm)" }}>
            Imagen de vista previa al compartir
            <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const fd = new FormData();
              fd.append("file", file);
              enviar("/sitio-web/admin/og-image", { method: "POST", headers: authHeaders(token, false), body: fd });
              e.target.value = "";
            }} />
          </label>
          {data.config?.og_image_url ? <img src={data.config.og_image_url} alt="" style={{ width: 240, height: 126, objectFit: "cover", borderRadius: 8 }} /> : <p style={{ margin: 0, color: t.textMuted }}>Si no carga una imagen, se usa la vista previa institucional actual.</p>}
        </div>
      )}

      {sub === "portada" && (
        <BloqueFotos
          titulo="Fotos del slider"
          items={data.slider || []}
          sheet={sheet}
          t={t}
          btn={btn}
          busy={busy}
          onUpload={(file) => {
            const fd = new FormData();
            fd.append("file", file);
            fd.append("texto", "");
            return enviar("/sitio-web/admin/slider", { method: "POST", headers: authHeaders(token, false), body: fd });
          }}
          onPatch={(id, patch) => enviar(`/sitio-web/admin/slider/${id}`, { method: "PATCH", headers: authHeaders(token), body: JSON.stringify(patch) })}
          onDelete={(id) => enviar(`/sitio-web/admin/slider/${id}`, { method: "DELETE", headers: authHeaders(token, false) })}
          onMove={(id, delta) => mover(data.slider || [], id, delta, "/sitio-web/admin/slider/reordenar")}
          texto
        />
      )}

      {sub === "servicios" && (
        <div style={{ display: "grid", gap: 12 }}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              enviar("/sitio-web/admin/servicios", {
                method: "POST",
                headers: authHeaders(token),
                body: JSON.stringify({ nombre: fd.get("nombre"), resumen: fd.get("resumen"), icono: fd.get("icono"), publicado: false }),
              });
              e.currentTarget.reset();
            }}
            style={{ display: "grid", gap: 8 }}
          >
            <input name="nombre" required placeholder="Nombre del servicio" style={inputStyle(t)} />
            <textarea name="resumen" placeholder="Resumen" rows={2} style={inputStyle(t)} />
            <select name="icono" defaultValue="generico" style={inputStyle(t)}>
              <option value="obra">Obra</option>
              <option value="presupuesto">Presupuesto</option>
              <option value="seguimiento">Seguimiento</option>
              <option value="topografia">Topografía</option>
              <option value="documentos">Documentos</option>
              <option value="generico">General</option>
            </select>
            <button type="submit" disabled={busy} style={{ ...btn, background: t.primary, color: "#fff", justifySelf: "start" }}>Agregar servicio</button>
          </form>
          <Tabla
            sheet={sheet}
            columnas={["Servicio", "Visible", "Publicado", "Orden", ""]}
            filas={(data.servicios || []).map((s) => [
              <button key="n" type="button" onClick={() => setServicioId(s.id)} style={{ ...btn, border: "none", background: "transparent", textAlign: "left" }}>{s.nombre}</button>,
              s.visible ? "Sí" : "No",
              s.publicado ? "Sí" : "No",
              <span key="o" style={{ display: "flex", gap: 4 }}>
                <button type="button" style={btn} onClick={() => mover(data.servicios, s.id, -1, "/sitio-web/admin/servicios/reordenar")}>↑</button>
                <button type="button" style={btn} onClick={() => mover(data.servicios, s.id, 1, "/sitio-web/admin/servicios/reordenar")}>↓</button>
              </span>,
              <span key="a" style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                <button type="button" style={btn} onClick={() => enviar(`/sitio-web/admin/servicios/${s.id}`, { method: "PATCH", headers: authHeaders(token), body: JSON.stringify({ visible: !s.visible }) })}>{s.visible ? "Ocultar" : "Mostrar"}</button>
                <button type="button" style={btn} onClick={() => enviar(`/sitio-web/admin/servicios/${s.id}`, { method: "PATCH", headers: authHeaders(token), body: JSON.stringify({ publicado: !s.publicado }) })}>{s.publicado ? "Despublicar" : "Publicar"}</button>
                <button type="button" style={btn} onClick={() => enviar(`/sitio-web/admin/servicios/${s.id}`, { method: "DELETE", headers: authHeaders(token, false) })}>Eliminar</button>
              </span>,
            ])}
          />
          {servicio && (
            <div style={{ display: "grid", gap: 8 }}>
              <strong style={{ color: t.text }}>Detalle de {servicio.nombre}</strong>
              <label style={{ color: t.text, fontSize: "var(--cc-sm)" }}>
                Nombre
                <input defaultValue={servicio.nombre} key={`n-${servicio.id}`} onBlur={(e) => enviar(`/sitio-web/admin/servicios/${servicio.id}`, { method: "PATCH", headers: authHeaders(token), body: JSON.stringify({ nombre: e.target.value }) })} style={inputStyle(t)} />
              </label>
              <label style={{ color: t.text, fontSize: "var(--cc-sm)" }}>
                Resumen
                <textarea defaultValue={servicio.resumen} key={`r-${servicio.id}`} onBlur={(e) => enviar(`/sitio-web/admin/servicios/${servicio.id}`, { method: "PATCH", headers: authHeaders(token), body: JSON.stringify({ resumen: e.target.value }) })} rows={3} style={inputStyle(t)} />
              </label>
              <BloqueFotos
                titulo="Fotos del servicio"
                items={(data.fotos || []).filter((f) => f.ambito === "servicio" && f.ambito_id === servicio.id)}
                sheet={sheet}
                t={t}
                btn={btn}
                busy={busy}
                onUpload={(file) => {
                  const fd = new FormData();
                  fd.append("file", file);
                  fd.append("ambito", "servicio");
                  fd.append("ambito_id", String(servicio.id));
                  return enviar("/sitio-web/admin/fotos", { method: "POST", headers: authHeaders(token, false), body: fd });
                }}
                onPatch={(id, patch) => enviar(`/sitio-web/admin/fotos/${id}`, { method: "PATCH", headers: authHeaders(token), body: JSON.stringify(patch) })}
                onDelete={(id) => enviar(`/sitio-web/admin/fotos/${id}`, { method: "DELETE", headers: authHeaders(token, false) })}
                onMove={(id, delta) => mover((data.fotos || []).filter((f) => f.ambito === "servicio" && f.ambito_id === servicio.id), id, delta, "/sitio-web/admin/fotos/reordenar")}
              />
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  enviar("/sitio-web/admin/lineas", {
                    method: "POST",
                    headers: authHeaders(token),
                    body: JSON.stringify({ servicio_id: servicio.id, nombre: fd.get("nombre"), descripcion: fd.get("descripcion"), publicado: false }),
                  });
                  e.currentTarget.reset();
                }}
                style={{ display: "grid", gap: 8 }}
              >
                <input name="nombre" required placeholder="Línea de servicio" style={inputStyle(t)} />
                <textarea name="descripcion" placeholder="Descripción" rows={2} style={inputStyle(t)} />
                <button type="submit" disabled={busy} style={{ ...btn, justifySelf: "start" }}>Agregar línea</button>
              </form>
              {lineas.map((ln) => (
                <div key={ln.id} style={{ border: `1px solid ${t.border}`, borderRadius: 8, padding: 10, display: "grid", gap: 8 }}>
                  <strong style={{ color: t.text }}>{ln.nombre}</strong>
                  <p style={{ margin: 0, color: t.textMuted, fontSize: "var(--cc-sm)" }}>{ln.descripcion}</p>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button type="button" style={btn} onClick={() => mover(lineas, ln.id, -1, "/sitio-web/admin/lineas/reordenar")}>↑</button>
                    <button type="button" style={btn} onClick={() => mover(lineas, ln.id, 1, "/sitio-web/admin/lineas/reordenar")}>↓</button>
                    <button type="button" style={btn} onClick={() => enviar(`/sitio-web/admin/lineas/${ln.id}`, { method: "PATCH", headers: authHeaders(token), body: JSON.stringify({ visible: !ln.visible }) })}>{ln.visible ? "Ocultar" : "Mostrar"}</button>
                    <button type="button" style={btn} onClick={() => enviar(`/sitio-web/admin/lineas/${ln.id}`, { method: "PATCH", headers: authHeaders(token), body: JSON.stringify({ publicado: !ln.publicado }) })}>{ln.publicado ? "Despublicar" : "Publicar"}</button>
                    <button type="button" style={btn} onClick={() => enviar(`/sitio-web/admin/lineas/${ln.id}`, { method: "DELETE", headers: authHeaders(token, false) })}>Eliminar</button>
                  </div>
                  <BloqueFotos
                    titulo="Fotos de la línea"
                    items={(data.fotos || []).filter((f) => f.ambito === "linea" && f.ambito_id === ln.id)}
                    sheet={sheet}
                    t={t}
                    btn={btn}
                    busy={busy}
                    onUpload={(file) => {
                      const fd = new FormData();
                      fd.append("file", file);
                      fd.append("ambito", "linea");
                      fd.append("ambito_id", String(ln.id));
                      return enviar("/sitio-web/admin/fotos", { method: "POST", headers: authHeaders(token, false), body: fd });
                    }}
                    onPatch={(id, patch) => enviar(`/sitio-web/admin/fotos/${id}`, { method: "PATCH", headers: authHeaders(token), body: JSON.stringify(patch) })}
                    onDelete={(id) => enviar(`/sitio-web/admin/fotos/${id}`, { method: "DELETE", headers: authHeaders(token, false) })}
                    onMove={(id, delta) => mover((data.fotos || []).filter((f) => f.ambito === "linea" && f.ambito_id === ln.id), id, delta, "/sitio-web/admin/fotos/reordenar")}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {sub === "contacto" && (
        <div style={{ display: "grid", gap: 10 }}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              enviar("/sitio-web/admin/contactos", {
                method: "POST",
                headers: authHeaders(token),
                body: JSON.stringify({ tipo: fd.get("tipo"), etiqueta: fd.get("etiqueta"), valor: fd.get("valor"), publicado: false }),
              });
              e.currentTarget.reset();
            }}
            style={{ display: "grid", gap: 8 }}
          >
            <select name="tipo" style={inputStyle(t)}>
              <option value="correo">Correo</option>
              <option value="telefono">Teléfono</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="direccion">Dirección</option>
              <option value="red">Red social</option>
            </select>
            <input name="etiqueta" placeholder="Etiqueta, por ejemplo Comercial" style={inputStyle(t)} />
            <input name="valor" required placeholder="Dato de contacto" style={inputStyle(t)} />
            <button type="submit" disabled={busy} style={{ ...btn, background: t.primary, color: "#fff", justifySelf: "start" }}>Agregar dato</button>
          </form>
          <Tabla
            sheet={sheet}
            columnas={["Tipo", "Etiqueta", "Valor", "Publicado", "Orden", ""]}
            filas={(data.contactos || []).map((c) => [
              c.tipo,
              c.etiqueta,
              c.valor,
              c.publicado ? "Sí" : "No",
              <span key="o" style={{ display: "flex", gap: 4 }}>
                <button type="button" style={btn} onClick={() => mover(data.contactos, c.id, -1, "/sitio-web/admin/contactos/reordenar")}>↑</button>
                <button type="button" style={btn} onClick={() => mover(data.contactos, c.id, 1, "/sitio-web/admin/contactos/reordenar")}>↓</button>
              </span>,
              <span key="a" style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                <button type="button" style={btn} onClick={() => enviar(`/sitio-web/admin/contactos/${c.id}`, { method: "PATCH", headers: authHeaders(token), body: JSON.stringify({ publicado: !c.publicado }) })}>{c.publicado ? "Despublicar" : "Publicar"}</button>
                <button type="button" style={btn} onClick={() => enviar(`/sitio-web/admin/contactos/${c.id}`, { method: "DELETE", headers: authHeaders(token, false) })}>Quitar</button>
              </span>,
            ])}
          />
        </div>
      )}

      {sub === "clientes" && (
        <div style={{ display: "grid", gap: 10 }}>
          <label style={{ display: "flex", gap: 8, alignItems: "center", color: t.text, fontSize: "var(--cc-sm)" }}>
            <input
              type="checkbox"
              checked={!!textos.clientes_activo}
              onChange={(e) => {
                const clientes_activo = e.target.checked;
                setTextos((prev) => ({ ...prev, clientes_activo }));
                enviar("/sitio-web/admin/config", { method: "PUT", headers: authHeaders(token), body: JSON.stringify({ clientes_activo }) });
              }}
            />
            Mostrar la sección Clientes en la página pública
          </label>
          <BloqueFotos
            titulo="Logos de clientes"
            items={data.clientes || []}
            sheet={sheet}
            t={t}
            btn={btn}
            busy={busy}
            onUpload={(file) => {
              const fd = new FormData();
              fd.append("file", file);
              return enviar("/sitio-web/admin/clientes", { method: "POST", headers: authHeaders(token, false), body: fd });
            }}
            onPatch={(id, patch) => enviar(`/sitio-web/admin/clientes/${id}`, { method: "PATCH", headers: authHeaders(token), body: JSON.stringify(patch) })}
            onDelete={(id) => enviar(`/sitio-web/admin/clientes/${id}`, { method: "DELETE", headers: authHeaders(token, false) })}
            onMove={(id, delta) => mover(data.clientes || [], id, delta, "/sitio-web/admin/clientes/reordenar")}
          />
        </div>
      )}
    </div>
  );
}

function inputStyle(t) {
  return { width: "100%", boxSizing: "border-box", border: `1px solid ${t.border}`, borderRadius: 8, padding: 8, background: t.inputBg || t.bg, color: t.text, fontSize: "var(--cc-body)" };
}

function Tabla({ sheet, columnas, filas }) {
  return (
    <div style={sheet.sheetWrap} className="cc-admin-table-scroll">
      <table style={sheet.sheetTable}>
        <thead>
          <tr>{columnas.map((c) => <th key={c} style={sheet.th}>{c}</th>)}</tr>
        </thead>
        <tbody>
          {filas.map((fila, i) => (
            <tr key={i}>{fila.map((celda, j) => <td key={j} style={sheet.td}>{celda}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BloqueFotos({ titulo, items, sheet, t, btn, busy, onUpload, onPatch, onDelete, onMove, texto }) {
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <strong style={{ color: t.text }}>{titulo}</strong>
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp"
        disabled={busy}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onUpload(file);
          e.target.value = "";
        }}
      />
      <Tabla
        sheet={sheet}
        columnas={texto ? ["Miniatura", "Texto", "Activa", "Publicada", "Orden", ""] : ["Miniatura", "Activa", "Publicada", "Orden", ""]}
        filas={items.map((item) => {
          const cells = [
            <img key="i" src={item.thumb_url || item.url} alt="" style={{ width: 72, height: 48, objectFit: "cover", borderRadius: 6 }} />,
          ];
          if (texto) {
            cells.push(
              <input
                key="t"
                defaultValue={item.texto || ""}
                onBlur={(e) => onPatch(item.id, { texto: e.target.value })}
                style={inputStyle(t)}
              />,
            );
          }
          cells.push(
            item.activo ? "Sí" : "No",
            item.publicado ? "Sí" : "No",
            <span key="o" style={{ display: "flex", gap: 4 }}>
              <button type="button" style={btn} onClick={() => onMove(item.id, -1)}>↑</button>
              <button type="button" style={btn} onClick={() => onMove(item.id, 1)}>↓</button>
            </span>,
            <span key="a" style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              <button type="button" style={btn} onClick={() => onPatch(item.id, { activo: !item.activo })}>{item.activo ? "Desactivar" : "Activar"}</button>
              <button type="button" style={btn} onClick={() => onPatch(item.id, { publicado: !item.publicado })}>{item.publicado ? "Despublicar" : "Publicar"}</button>
              <button type="button" style={btn} onClick={() => onDelete(item.id)}>Quitar</button>
            </span>,
          );
          return cells;
        })}
      />
    </div>
  );
}
