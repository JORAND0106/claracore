import { useCallback, useEffect, useRef, useState } from 'react'
import { getActiveInformePeriodicoSlotId } from '../utils/informePeriodicoSchedule'
import {
  confirmarInformePeriodicoAviso,
  consultarInformePeriodicoAviso,
  registrarInformePeriodicoCopiaServidor,
} from '../utils/informePeriodicoServer'
import { usuarioDebeVerInformePeriodicoPopup } from '../utils/permisosContrato'

const AVISO_CHANNEL = 'cc_informe_periodico_aviso'

/**
 * Aviso diario del informe de validaciones.
 * Elegible: crear o editar reportes de cantidades, sin rol gerencial excluido.
 * La confirmación (OK, clic fuera o Escape) queda en el servidor, por usuario y contrato.
 */
export function useInformePeriodicoReminder({
  usuario,
  contratoId,
  apiUrl,
  getAuthToken,
  moduloActivo,
  showAdmin,
  showContabilidad,
}) {
  const [open, setOpen] = useState(false)
  const [copiedInModal, setCopiedInModal] = useState(false)
  const slotRef = useRef(null)
  const confirmadoSlotRef = useRef(null)
  const genRef = useRef(0)

  const eligible = usuarioDebeVerInformePeriodicoPopup(usuario, contratoId)

  const tokenActual = useCallback(() => {
    return typeof getAuthToken === 'function' ? getAuthToken() : null
  }, [getAuthToken])

  const cerrarSiConfirmadoEnOtroLado = useCallback(async () => {
    if (!eligible || !contratoId) return
    const token = tokenActual()
    const estado = await consultarInformePeriodicoAviso({ apiUrl, token, contratoId })
    if (estado?.confirmado && estado.slot_id) {
      confirmadoSlotRef.current = estado.slot_id
      setOpen(false)
    }
  }, [eligible, contratoId, apiUrl, tokenActual])

  const evaluarYMostrar = useCallback(async () => {
    const gen = ++genRef.current
    if (!eligible || !usuario?.id || !contratoId) {
      slotRef.current = null
      setOpen(false)
      return
    }
    const slotLocal = getActiveInformePeriodicoSlotId(new Date())
    slotRef.current = slotLocal
    if (!slotLocal) {
      setOpen(false)
      return
    }
    if (confirmadoSlotRef.current === slotLocal) {
      setOpen(false)
      return
    }
    const estado = await consultarInformePeriodicoAviso({
      apiUrl,
      token: tokenActual(),
      contratoId,
    })
    if (gen !== genRef.current) return
    if (!estado || estado.elegible === false || !estado.mostrar) {
      if (estado?.confirmado && estado.slot_id) confirmadoSlotRef.current = estado.slot_id
      setOpen(false)
      return
    }
    if (estado.slot_id) slotRef.current = estado.slot_id
    setCopiedInModal(false)
    setOpen(true)
  }, [eligible, usuario?.id, contratoId, apiUrl, tokenActual])

  useEffect(() => {
    void evaluarYMostrar()
  }, [evaluarYMostrar])

  useEffect(() => {
    void evaluarYMostrar()
  }, [moduloActivo, showAdmin, showContabilidad, evaluarYMostrar])

  useEffect(() => {
    const tick = () => {
      const prev = slotRef.current
      const next = getActiveInformePeriodicoSlotId(new Date())
      if (next && next !== prev) {
        void evaluarYMostrar()
        return
      }
      if (open) void cerrarSiConfirmadoEnOtroLado()
      else if (!next) setOpen(false)
    }
    const id = window.setInterval(tick, 15_000)
    const onFocus = () => {
      if (open) void cerrarSiConfirmadoEnOtroLado()
      else void evaluarYMostrar()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    let channel = null
    try {
      channel = new BroadcastChannel(AVISO_CHANNEL)
      channel.onmessage = (ev) => {
        const data = ev?.data
        if (!data || Number(data.contratoId) !== Number(contratoId)) return
        if (usuario?.id && Number(data.userId) !== Number(usuario.id)) return
        if (data.slotId) confirmadoSlotRef.current = data.slotId
        setOpen(false)
      }
    } catch {
      channel = null
    }
    return () => {
      window.clearInterval(id)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
      try { channel?.close() } catch { /* noop */ }
    }
  }, [open, contratoId, usuario?.id, evaluarYMostrar, cerrarSiConfirmadoEnOtroLado])

  const confirmarAviso = useCallback(async () => {
    const slotId = slotRef.current || getActiveInformePeriodicoSlotId(new Date())
    const ok = await confirmarInformePeriodicoAviso({
      apiUrl,
      token: tokenActual(),
      contratoId,
    })
    if (!ok) return
    setOpen(false)
    if (slotId) confirmadoSlotRef.current = slotId
    try {
      const channel = new BroadcastChannel(AVISO_CHANNEL)
      channel.postMessage({
        userId: usuario?.id,
        contratoId,
        slotId,
      })
      channel.close()
    } catch {
      /* BroadcastChannel no disponible */
    }
  }, [usuario?.id, contratoId, apiUrl, tokenActual])

  const onCopySuccess = useCallback(() => {
    const slotId = slotRef.current || getActiveInformePeriodicoSlotId(new Date())
    if (contratoId && slotId) {
      registrarInformePeriodicoCopiaServidor({
        apiUrl,
        token: tokenActual(),
        contratoId,
        slotId,
      })
    }
    setCopiedInModal(true)
  }, [contratoId, apiUrl, tokenActual])

  return {
    open: open && eligible,
    copiedInModal,
    dismissWithoutCopy: confirmarAviso,
    onCopySuccess,
    onOk: confirmarAviso,
  }
}
