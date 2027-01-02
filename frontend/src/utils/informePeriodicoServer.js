/** Consulta y confirma en el servidor el aviso diario del informe de validaciones. */

function authHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  }
}

export async function consultarInformePeriodicoAviso({ apiUrl, token, contratoId }) {
  if (!apiUrl || !token || !contratoId) return null
  const res = await fetch(
    `${apiUrl}/informe-periodico/aviso?contrato_id=${encodeURIComponent(contratoId)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  )
  if (res.status === 403) {
    return { mostrar: false, confirmado: false, elegible: false, slot_id: null }
  }
  if (!res.ok) return null
  const data = await res.json().catch(() => null)
  if (!data || typeof data !== 'object') return null
  return data
}

export async function confirmarInformePeriodicoAviso({ apiUrl, token, contratoId }) {
  if (!apiUrl || !token || !contratoId) return false
  const res = await fetch(`${apiUrl}/informe-periodico/aviso`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ contrato_id: Number(contratoId) }),
  })
  return res.ok
}

/** Registra en el servidor la copia del informe periódico. */
export function registrarInformePeriodicoCopiaServidor({ apiUrl, token, contratoId, slotId }) {
  if (!apiUrl || !token || !contratoId || !slotId) return
  fetch(`${apiUrl}/informe-periodico/copia`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({
      contrato_id: Number(contratoId),
      slot_id: String(slotId),
    }),
  }).catch(() => {
    /* la confirmación del aviso es independiente de la copia */
  })
}
