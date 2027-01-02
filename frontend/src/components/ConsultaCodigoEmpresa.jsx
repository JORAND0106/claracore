import { useEffect, useState } from "react";
import { API_BASE } from "../apiBase";
import { tokenParaUi } from "../auth/tokenParaUi";

export default function ConsultaCodigoEmpresa({ t, usuario }) {
  const [empresas, setEmpresas] = useState([]);
  const [copiado, setCopiado] = useState("");

  useEffect(() => {
    if (!usuario) {
      setEmpresas([]);
      return undefined;
    }
    let vivo = true;
    const token = tokenParaUi();
    if (!token) return undefined;
    fetch(`${API_BASE}/empresas/codigo-acceso-consulta`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : { empresas: [] }))
      .then((data) => {
        if (vivo) setEmpresas(Array.isArray(data?.empresas) ? data.empresas : []);
      })
      .catch(() => {
        if (vivo) setEmpresas([]);
      });
    return () => {
      vivo = false;
    };
  }, [usuario]);

  if (!empresas.length) return null;

  return (
    <div
      style={{
        margin: "8px 12px 0",
        padding: "10px 12px",
        border: `1px solid ${t.border}`,
        borderRadius: 10,
        background: t.bgCard,
        color: t.text,
        fontSize: "var(--cc-sm)",
      }}
    >
      {empresas.map((emp) => (
        <div key={`${emp.nombre}-${emp.codigo_acceso}`} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span>
            Código de acceso de {emp.nombre}: <strong style={{ letterSpacing: "0.06em" }}>{emp.codigo_acceso}</strong>
          </span>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(emp.codigo_acceso).then(() => setCopiado(emp.codigo_acceso)).catch(() => {});
            }}
            style={{
              border: `1px solid ${t.border}`,
              background: t.bg,
              color: t.text,
              borderRadius: 8,
              padding: "6px 10px",
              minHeight: 36,
              cursor: "pointer",
              fontSize: "var(--cc-sm)",
            }}
          >
            {copiado === emp.codigo_acceso ? "Copiado" : "Copiar"}
          </button>
        </div>
      ))}
      <p style={{ margin: "6px 0 0", color: t.textMuted, fontSize: "var(--cc-label)" }}>
        Solo consulta. Para cambiarlo, pídalo al Desarrollador.
      </p>
    </div>
  );
}
