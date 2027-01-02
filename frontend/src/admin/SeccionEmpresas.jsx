import { useEffect, useMemo, useState } from "react";
import { comprimirImagenADataUrl } from "../comprimirImagen";
import { usuariosSheetCssVars, usuariosSheetStyles } from "./usuariosSheetStyles";

const FORM_EMPRESA = { nombre: "", nit: "", logo_url: "", administrador_usuario_id: "" };
const FORM_EMPLEADOR = { nombre: "", nit: "" };
const FORM_CONTRATO = {
  numero: "",
  objeto: "",
  contratista: "",
  nit: "",
  interventoria: "",
  entidad: "",
};

export default function SeccionEmpresas({ call, theme, t }) {
  const sheet = usuariosSheetStyles(t || {});
  const vars = usuariosSheetCssVars(t || {});
  const [data, setData] = useState({ empresas: [], contratos_sin_empresa: [] });
  const [usuarios, setUsuarios] = useState([]);
  const [selId, setSelId] = useState(null);
  const [form, setForm] = useState(FORM_EMPRESA);
  const [empleador, setEmpleador] = useState(FORM_EMPLEADOR);
  const [contratoNuevo, setContratoNuevo] = useState(FORM_CONTRATO);
  const [marcados, setMarcados] = useState({});
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const empresa = useMemo(
    () => (data.empresas || []).find((e) => Number(e.id) === Number(selId)) || null,
    [data, selId],
  );

  async function cargar() {
    const [emp, usr] = await Promise.all([
      call("GET", "/admin/empresas"),
      call("GET", "/admin/empresas/usuarios-opciones"),
    ]);
    setData(emp || { empresas: [], contratos_sin_empresa: [] });
    setUsuarios(Array.isArray(usr) ? usr : []);
  }

  useEffect(() => {
    cargar().catch((err) => setMsg({ type: "error", text: err?.message || "No se pudieron cargar las empresas." }));
  }, []);

  async function crearEmpresa() {
    setBusy(true);
    setMsg(null);
    try {
      const creada = await call("POST", "/admin/empresas", {
        nombre: form.nombre,
        nit: form.nit,
        logo_url: form.logo_url || null,
        administrador_usuario_id: form.administrador_usuario_id ? Number(form.administrador_usuario_id) : null,
      });
      setForm(FORM_EMPRESA);
      await cargar();
      if (creada?.id) setSelId(creada.id);
      setMsg({ type: "ok", text: "Empresa creada. Los contratos siguen sin asignar hasta que marques y confirmes." });
    } catch (err) {
      setMsg({ type: "error", text: err?.message || "No se pudo crear la empresa." });
    } finally {
      setBusy(false);
    }
  }

  async function generarCodigo() {
    if (!empresa) return;
    setBusy(true);
    setMsg(null);
    try {
      await call("POST", `/admin/empresas/${empresa.id}/codigo-acceso`);
      await cargar();
      setMsg({ type: "ok", text: "Código de acceso actualizado. El código anterior ya no sirve." });
    } catch (err) {
      setMsg({ type: "error", text: err?.message || "No se pudo generar el código." });
    } finally {
      setBusy(false);
    }
  }

  async function guardarEmpresa() {
    if (!empresa) return;
    setBusy(true);
    setMsg(null);
    try {
      await call("PUT", `/admin/empresas/${empresa.id}`, {
        nombre: form.nombre || empresa.nombre,
        nit: form.nit,
        logo_url: form.logo_url,
        administrador_usuario_id: form.administrador_usuario_id ? Number(form.administrador_usuario_id) : null,
      });
      await cargar();
      setMsg({ type: "ok", text: "Empresa actualizada." });
    } catch (err) {
      setMsg({ type: "error", text: err?.message || "No se pudo actualizar la empresa." });
    } finally {
      setBusy(false);
    }
  }

  async function agregarEmpleador() {
    if (!empresa) return;
    setBusy(true);
    setMsg(null);
    try {
      await call("POST", `/admin/empresas/${empresa.id}/empleadores`, empleador);
      setEmpleador(FORM_EMPLEADOR);
      await cargar();
    } catch (err) {
      setMsg({ type: "error", text: err?.message || "No se pudo agregar el empleador." });
    } finally {
      setBusy(false);
    }
  }

  async function asignar() {
    if (!empresa) return;
    const ids = Object.keys(marcados).filter((id) => marcados[id]).map((id) => Number(id));
    if (!ids.length) {
      setMsg({ type: "error", text: "Marca al menos un contrato sin empresa." });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await call("POST", `/admin/empresas/${empresa.id}/contratos`, { contrato_ids: ids });
      setMarcados({});
      await cargar();
      setMsg({ type: "ok", text: "Contratos asignados." });
    } catch (err) {
      setMsg({ type: "error", text: err?.message || "No se pudieron asignar los contratos." });
    } finally {
      setBusy(false);
    }
  }

  async function agregarContrato() {
    if (!empresa) return;
    setBusy(true);
    setMsg(null);
    try {
      await call("POST", `/admin/empresas/${empresa.id}/contratos/nuevo`, contratoNuevo);
      setContratoNuevo(FORM_CONTRATO);
      await cargar();
      setMsg({ type: "ok", text: "Contrato creado dentro de la empresa." });
    } catch (err) {
      setMsg({ type: "error", text: err?.message || "No se pudo crear el contrato." });
    } finally {
      setBusy(false);
    }
  }

  async function onLogo(ev) {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    const dataUrl = await comprimirImagenADataUrl(file);
    setForm((f) => ({ ...f, logo_url: dataUrl }));
  }

  function elegirEmpresa(emp) {
    setSelId(emp.id);
    setForm({
      nombre: emp.nombre || "",
      nit: emp.nit || "",
      logo_url: emp.logo_url || "",
      administrador_usuario_id: emp.administrador_usuario_id || "",
    });
    setMarcados({});
  }

  const inputStyle = {
    width: "100%",
    boxSizing: "border-box",
    background: t?.inputBg,
    color: t?.text,
    border: `1px solid ${sheet.border}`,
    padding: "6px 8px",
    fontSize: "var(--cc-sm)",
  };

  return (
    <div style={{ ...vars, color: t?.text }}>
      <div style={{ fontSize: "var(--cc-title)", fontWeight: 800, color: t?.primary, marginBottom: 8 }}>
        Empresas
      </div>
      <p style={{ fontSize: "var(--cc-sm)", color: t?.textMuted, marginTop: 0 }}>
        Función exclusiva del Desarrollador. Un contrato sin empresa sigue funcionando como hoy.
        No asignes contratos hasta aprobar la agrupación.
      </p>
      {msg && (
        <div style={{ fontSize: "var(--cc-sm)", marginBottom: 8, color: msg.type === "error" ? t?.primary : t?.text }}>
          {msg.text}
        </div>
      )}

      <div style={{ ...sheet.sheetWrap, marginBottom: 16 }}>
        <table style={sheet.sheetTable}>
          <thead>
            <tr>
              {["Empresa", "NIT", "Administrador", "Código de acceso", "Empleadores", "Contratos", ""].map((h) => (
                <th key={h || "abrir"} style={sheet.th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(data.empresas || []).length === 0 && (
              <tr><td style={sheet.td} colSpan={7}>Todavía no hay empresas.</td></tr>
            )}
            {(data.empresas || []).map((emp) => (
              <tr key={emp.id}>
                <td style={sheet.td}>{emp.nombre}</td>
                <td style={sheet.td}>{emp.nit || "—"}</td>
                <td style={sheet.td}>{emp.administrador_usuario_id || "—"}</td>
                <td style={sheet.td}>{emp.codigo_acceso || "Sin código"}</td>
                <td style={sheet.td}>{(emp.empleadores || []).length}</td>
                <td style={sheet.td}>{(emp.contratos || []).length}</td>
                <td style={sheet.td}>
                  <button type="button" onClick={() => elegirEmpresa(emp)} style={{ fontSize: "var(--cc-sm)", cursor: "pointer" }}>
                    Abrir
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ ...sheet.sheetWrap, marginBottom: 16 }}>
        <table style={{ ...sheet.sheetTable, minWidth: 0 }}>
          <tbody>
            <tr>
              <td style={{ ...sheet.tdLabel, width: 180 }}>Nombre o razón social</td>
              <td style={sheet.td} colSpan={3}>
                <input
                  style={{ ...inputStyle, minHeight: 40, fontSize: "var(--cc-body)" }}
                  value={form.nombre}
                  onChange={(e) => setForm({ ...form, nombre: e.target.value })}
                  placeholder="Razón social completa"
                />
              </td>
            </tr>
            <tr>
              <td style={sheet.tdLabel}>NIT</td>
              <td style={sheet.td}>
                <input
                  style={{ ...inputStyle, minHeight: 40 }}
                  value={form.nit}
                  onChange={(e) => setForm({ ...form, nit: e.target.value })}
                  placeholder="901253213-6"
                />
              </td>
              <td style={sheet.tdLabel}>Administrador</td>
              <td style={sheet.td}>
                <select
                  style={{ ...inputStyle, minHeight: 40 }}
                  value={form.administrador_usuario_id}
                  onChange={(e) => setForm({ ...form, administrador_usuario_id: e.target.value })}
                >
                  <option value="">Sin asignar</option>
                  {usuarios.map((u) => (
                    <option key={u.id} value={u.id}>{u.nombre} · {u.email}</option>
                  ))}
                </select>
              </td>
            </tr>
            <tr>
              <td style={sheet.tdLabel}>Logo</td>
              <td style={sheet.td} colSpan={3}>
                <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                  <input type="file" accept="image/*" onChange={onLogo} />
                  {form.logo_url ? <img src={form.logo_url} alt="" style={{ height: 48, width: 48, objectFit: "contain", border: `1px solid ${sheet.border}`, background: t?.inputBg }} /> : null}
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
        <button type="button" disabled={busy} onClick={crearEmpresa} style={{ fontSize: "var(--cc-sm)", cursor: "pointer", padding: "8px 14px" }}>Crear empresa</button>
        {empresa && (
          <button type="button" disabled={busy} onClick={guardarEmpresa} style={{ fontSize: "var(--cc-sm)", cursor: "pointer", padding: "8px 14px" }}>Guardar empresa abierta</button>
        )}
      </div>

      {empresa && (
        <>
          <div style={{ fontSize: "var(--cc-md)", fontWeight: 800, marginBottom: 8 }}>Código de acceso de {empresa.nombre}</div>
          <div style={{ ...sheet.sheetWrap, marginBottom: 8 }}>
            <table style={sheet.sheetTable}>
              <tbody>
                <tr>
                  <td style={sheet.tdLabel}>Código</td>
                  <td style={sheet.td}>
                    <span style={{ fontWeight: 800, letterSpacing: "0.08em" }}>{empresa.codigo_acceso || "Todavía no tiene código"}</span>
                  </td>
                  <td style={sheet.td}>
                    <button
                      type="button"
                      disabled={!empresa.codigo_acceso}
                      onClick={() => navigator.clipboard?.writeText(empresa.codigo_acceso)}
                      style={{ fontSize: "var(--cc-sm)", cursor: "pointer", minHeight: 36 }}
                    >
                      Copiar
                    </button>
                  </td>
                  <td style={sheet.td}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={generarCodigo}
                      style={{ fontSize: "var(--cc-sm)", cursor: "pointer", minHeight: 36 }}
                    >
                      {empresa.codigo_acceso ? "Regenerar código" : "Generar código"}
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p style={{ fontSize: "var(--cc-sm)", color: t?.textMuted, marginTop: 0 }}>
            Al regenerar, el código anterior deja de funcionar. El resto de datos de la empresa no cambia.
          </p>
          <div style={{ fontSize: "var(--cc-md)", fontWeight: 800, marginBottom: 8 }}>Empleadores de {empresa.nombre}</div>
          <div style={{ ...sheet.sheetWrap, marginBottom: 8 }}>
            <table style={sheet.sheetTable}>
              <thead>
                <tr>
                  <th style={sheet.th}>Empleador</th>
                  <th style={sheet.th}>NIT</th>
                </tr>
              </thead>
              <tbody>
                {(empresa.empleadores || []).length === 0 && (
                  <tr><td style={sheet.td} colSpan={2}>Sin empleadores.</td></tr>
                )}
                {(empresa.empleadores || []).map((em) => (
                  <tr key={em.id}>
                    <td style={sheet.td}>{em.nombre}</td>
                    <td style={sheet.td}>{em.nit}</td>
                  </tr>
                ))}
                <tr>
                  <td style={sheet.td}><input style={inputStyle} placeholder="Nombre" value={empleador.nombre} onChange={(e) => setEmpleador({ ...empleador, nombre: e.target.value })} /></td>
                  <td style={sheet.td}><input style={inputStyle} placeholder="NIT" value={empleador.nit} onChange={(e) => setEmpleador({ ...empleador, nit: e.target.value })} /></td>
                </tr>
              </tbody>
            </table>
          </div>
          <button type="button" disabled={busy} onClick={agregarEmpleador} style={{ fontSize: "var(--cc-sm)", cursor: "pointer", marginBottom: 16 }}>Agregar empleador</button>

          <div style={{ fontSize: "var(--cc-md)", fontWeight: 800, marginBottom: 8 }}>Contratos de {empresa.nombre}</div>
          <div style={{ ...sheet.sheetWrap, marginBottom: 16 }}>
            <table style={sheet.sheetTable}>
              <thead>
                <tr>
                  <th style={sheet.th}>Contrato</th>
                  <th style={sheet.th}>Contratista</th>
                  <th style={sheet.th}>NIT</th>
                  <th style={sheet.th}>Interventoría</th>
                </tr>
              </thead>
              <tbody>
                {(empresa.contratos || []).length === 0 && (
                  <tr><td style={sheet.td} colSpan={4}>Esta empresa todavía no tiene contratos.</td></tr>
                )}
                {(empresa.contratos || []).map((c) => (
                  <tr key={c.id}>
                    <td style={sheet.td}>{c.numero}</td>
                    <td style={sheet.td}>{c.contratista}</td>
                    <td style={sheet.td}>{c.nit}</td>
                    <td style={sheet.td}>{c.interventoria}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ fontSize: "var(--cc-md)", fontWeight: 800, marginBottom: 8 }}>Contratos sin empresa</div>
          <div style={{ ...sheet.sheetWrap, marginBottom: 8 }}>
            <table style={sheet.sheetTable}>
              <thead>
                <tr>
                  <th style={sheet.th}>Marcar</th>
                  <th style={sheet.th}>Contrato</th>
                  <th style={sheet.th}>Contratista</th>
                  <th style={sheet.th}>NIT</th>
                  <th style={sheet.th}>Interventoría</th>
                </tr>
              </thead>
              <tbody>
                {(data.contratos_sin_empresa || []).map((c) => (
                  <tr key={c.id}>
                    <td style={sheet.td}>
                      <input
                        type="checkbox"
                        checked={!!marcados[c.id]}
                        onChange={(e) => setMarcados({ ...marcados, [c.id]: e.target.checked })}
                      />
                    </td>
                    <td style={sheet.td}>{c.numero}</td>
                    <td style={sheet.td}>{c.contratista}</td>
                    <td style={sheet.td}>{c.nit}</td>
                    <td style={sheet.td}>{c.interventoria}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" disabled={busy} onClick={asignar} style={{ fontSize: "var(--cc-sm)", cursor: "pointer", marginBottom: 16 }}>
            Asignar contratos marcados
          </button>

          <div style={{ fontSize: "var(--cc-md)", fontWeight: 800, marginBottom: 8 }}>Agregar contrato a {empresa.nombre}</div>
          <div style={{ ...sheet.sheetWrap, marginBottom: 8 }}>
            <table style={sheet.sheetTable}>
              <tbody>
                {[
                  ["numero", "Número"],
                  ["objeto", "Objeto"],
                  ["contratista", "Contratista"],
                  ["nit", "NIT"],
                  ["interventoria", "Interventoría"],
                  ["entidad", "Entidad"],
                ].map(([key, label]) => (
                  <tr key={key}>
                    <td style={sheet.tdLabel}>{label}</td>
                    <td style={sheet.td}>
                      <input style={inputStyle} value={contratoNuevo[key]} onChange={(e) => setContratoNuevo({ ...contratoNuevo, [key]: e.target.value })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" disabled={busy} onClick={agregarContrato} style={{ fontSize: "var(--cc-sm)", cursor: "pointer" }}>
            Agregar contrato
          </button>
        </>
      )}
    </div>
  );
}
