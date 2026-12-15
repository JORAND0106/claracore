/**
 * Popup grande: preoperacional diario de un equipo (checklist + calificación + fotos).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, Download, ImagePlus, X } from 'lucide-react'
import CcConfirmModal from '../../components/CcConfirmModal'
import CcModalBrandHeader from '../../components/CcModalBrandHeader'
import {
  MSG_MAX_FOTOS,
  alertaPreoperacionalFila,
  calificarPreoperacional,
  contarFotos,
  emptyPreoperacional,
  flatItems,
  preoperacionalFromUso,
  preoperacionalParaPayload,
} from './bitacoraPreoperacional'
import { BitacoraClipAdjuntos } from './BitacoraAdjuntos'

function readFileAsDataUri(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(String(fr.result || ''))
    fr.onerror = () => reject(new Error('No se pudo leer el archivo'))
    fr.readAsDataURL(file)
  })
}

function EstadoBtn({ label, active, color, onClick, disabled }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      style={{
        flex: '1 1 0',
        minWidth: 64,
        minHeight: 40,
        padding: '8px 6px',
        borderRadius: 10,
        border: `2px solid ${active ? color : '#cbd5e1'}`,
        background: active ? color : '#fff',
        color: active ? '#fff' : '#334155',
        fontWeight: 800,
        fontSize: 'var(--cc-caption, 12px)',
        cursor: disabled ? 'default' : 'pointer',
        touchAction: 'manipulation',
      }}
    >
      {label}
    </button>
  )
}

function FotoThumb({ foto, api, border, onRemove, disabled }) {
  const [src, setSrc] = useState(() => foto?.data_uri || foto?.url || '')
  useEffect(() => {
    let revoked = null
    let cancelled = false
    const direct = foto?.data_uri || foto?.url || ''
    if (direct) {
      setSrc(direct)
      return undefined
    }
    const path = foto?.blob_path
    if (!path || !api?.getBitacoraMediaBlob) {
      setSrc('')
      return undefined
    }
    ;(async () => {
      try {
        const blob = await api.getBitacoraMediaBlob(path)
        if (cancelled) return
        const url = URL.createObjectURL(blob)
        revoked = url
        setSrc(url)
      } catch {
        if (!cancelled) setSrc('')
      }
    })()
    return () => {
      cancelled = true
      if (revoked) URL.revokeObjectURL(revoked)
    }
  }, [foto?.data_uri, foto?.url, foto?.blob_path, api])
  return (
    <div style={{ position: 'relative' }}>
      {src ? (
        <img
          src={src}
          alt=""
          style={{
            width: 64, height: 64, objectFit: 'cover',
            borderRadius: 8, border: `1px solid ${border}`,
          }}
        />
      ) : (
        <div style={{
          width: 64, height: 64, borderRadius: 8,
          border: `1px solid ${border}`, background: '#f1f5f9',
        }}
        />
      )}
      {!disabled && (
        <button
          type="button"
          aria-label="Quitar foto"
          onClick={onRemove}
          style={{
            position: 'absolute', top: -4, right: -4,
            width: 20, height: 20, borderRadius: 999,
            border: 'none', background: '#b91c1c', color: '#fff',
            cursor: 'pointer', fontSize: 12, lineHeight: '20px',
          }}
        >
          ×
        </button>
      )}
    </div>
  )
}

export default function BitacoraPreoperacionalModal({
  open = false,
  onClose,
  t,
  api,
  uso = null,
  usoIndex = -1,
  fecha = '',
  disabled = false,
  onSave,
}) {
  const [cfg, setCfg] = useState(null)
  const [draft, setDraft] = useState(() => emptyPreoperacional())
  const [legacyFiles, setLegacyFiles] = useState([])
  const [busy, setBusy] = useState(false)
  const [aviso, setAviso] = useState(null)
  const [error, setError] = useState('')
  const camRef = useRef(null)
  const galRef = useRef(null)
  const pendingItemRef = useRef(null)

  const border = t?.border || '#e2e8f0'
  const text = t?.text || '#0f172a'
  const muted = t?.textMuted || '#64748b'
  const primary = t?.primary || '#0077B6'
  const bgCard = t?.bgCard || '#fff'
  const inputBg = t?.inputBg || '#f8fafc'

  useEffect(() => {
    if (!open || !uso) return undefined
    setDraft(preoperacionalFromUso(uso))
    setLegacyFiles(Array.isArray(uso.preoperacionales) ? [...uso.preoperacionales] : [])
    setError('')
    let cancelled = false
    ;(async () => {
      try {
        const data = await api?.preoperacionalConfig?.({
          equipoNombre: uso.equipo_nombre || '',
          tipo: uso.tipo || '',
        })
        if (!cancelled) setCfg(data || null)
      } catch (e) {
        if (!cancelled) setError(e?.message || 'No se pudo cargar el checklist')
      }
    })()
    return () => { cancelled = true }
  }, [open, uso, api])

  const secciones = cfg?.secciones || []
  const umbral = cfg?.umbral_ponderado ?? 90
  const maxFotos = cfg?.max_fotos ?? 6

  const cal = useMemo(
    () => calificarPreoperacional(draft.respuestas || {}, {
      secciones,
      umbralPonderado: umbral,
    }),
    [draft.respuestas, secciones, umbral],
  )

  const setRespuesta = useCallback((itemId, patch) => {
    setDraft((prev) => {
      const cur = { ...(prev.respuestas?.[itemId] || { estado: '', observacion: '', fotos: [] }) }
      const next = { ...cur, ...patch }
      return {
        ...prev,
        respuestas: { ...(prev.respuestas || {}), [itemId]: next },
      }
    })
  }, [])

  const totalFotos = contarFotos(draft.respuestas)

  const attachFoto = async (itemId, file) => {
    if (!file || disabled) return
    if (totalFotos >= maxFotos) {
      setAviso({ titulo: 'Límite de fotos', mensaje: MSG_MAX_FOTOS })
      return
    }
    try {
      const dataUri = await readFileAsDataUri(file)
      setDraft((prev) => {
        const cur = { ...(prev.respuestas?.[itemId] || { estado: '', observacion: '', fotos: [] }) }
        const fotos = [...(cur.fotos || [])]
        if (contarFotos(prev.respuestas) >= maxFotos) return prev
        fotos.push({
          nombre: file.name || 'foto.jpg',
          mime_type: file.type || 'image/jpeg',
          data_uri: dataUri,
          item_id: itemId,
          created_at: new Date().toISOString(),
        })
        return {
          ...prev,
          respuestas: { ...(prev.respuestas || {}), [itemId]: { ...cur, fotos } },
        }
      })
    } catch (e) {
      setAviso({ titulo: 'No se pudo adjuntar', mensaje: e?.message || 'Intente de nuevo.' })
    }
  }

  const pedirFoto = (itemId, source) => {
    pendingItemRef.current = itemId
    if (source === 'camera') camRef.current?.click()
    else galRef.current?.click()
  }

  const guardar = () => {
    if (disabled) return
    // Validar obs/foto en regular/malo
    for (const it of flatItems(secciones)) {
      const r = draft.respuestas?.[it.id]
      const est = String(r?.estado || '')
      if (['regular', 'malo', 'no'].includes(est)) {
        if (!String(r?.observacion || '').trim()) {
          setAviso({
            titulo: 'Falta observación',
            mensaje: `Indique la observación de «${it.label}».`,
          })
          return
        }
        if (!Array.isArray(r?.fotos) || !r.fotos.length) {
          setAviso({
            titulo: 'Falta evidencia fotográfica',
            mensaje: `Adjunte una foto de soporte para «${it.label}».`,
          })
          return
        }
      }
    }
    const payload = preoperacionalParaPayload(draft, {
      secciones,
      umbralPonderado: umbral,
    })
    onSave?.({
      preoperacional: payload,
      preoperacionales: legacyFiles,
      usoIndex,
    })
    onClose?.()
  }

  const descargarPdf = async () => {
    if (!api?.exportPreoperacionalPdfBlob || !uso) return
    setBusy(true)
    setError('')
    try {
      const payload = preoperacionalParaPayload(draft, {
        secciones,
        umbralPonderado: umbral,
      })
      const { blob, filename } = await api.exportPreoperacionalPdfBlob({
        fecha,
        uso: {
          ...uso,
          preoperacional: payload,
          preoperacionales: legacyFiles,
        },
        preoperacional: payload,
      })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename || 'preoperacional.pdf'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1500)
    } catch (e) {
      setAviso({
        titulo: 'No se pudo descargar',
        mensaje: e?.message || 'Error al generar el PDF.',
      })
    } finally {
      setBusy(false)
    }
  }

  if (!open || !uso) return null

  const resColor = cal.resultado === 'apto'
    ? '#15803d'
    : cal.resultado === 'rechazado'
      ? '#b91c1c'
      : muted

  const modal = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Preoperacional de maquinaria"
      data-testid="bitacora-preoperacional-modal"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100080,
        background: 'rgba(15, 23, 42, 0.5)',
        display: 'flex',
        alignItems: 'stretch',
        justifyContent: 'center',
        padding: 8,
      }}
      onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose?.() }}
    >
      <div
        style={{
          width: 'min(980px, 100%)',
          maxHeight: '100%',
          background: bgCard,
          borderRadius: 14,
          border: `1px solid ${border}`,
          boxShadow: '0 24px 60px rgba(15,23,42,0.3)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <CcModalBrandHeader theme={t} />

        {/* Barra fija calificación */}
        <div style={{
          flex: '0 0 auto',
          padding: '10px 14px',
          borderBottom: `1px solid ${border}`,
          background: inputBg,
          display: 'flex',
          flexWrap: 'wrap',
          gap: 10,
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 800, color: text, fontSize: 'var(--cc-body, 15px)' }}>
              Preoperacional · {uso.equipo_nombre || 'Equipo'}
            </div>
            <div style={{ fontSize: 'var(--cc-caption)', color: muted, marginTop: 2 }}>
              {uso.tipo ? `${uso.tipo} · ` : ''}
              {uso.operador ? `Operador: ${uso.operador}` : 'Sin operador'}
              {fecha ? ` · ${fecha}` : ''}
            </div>
          </div>
          <div style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'center',
            fontSize: 'var(--cc-sm, 13px)',
            fontWeight: 700,
          }}
          >
            <span>Críticos: {cal.pct_criticos}%</span>
            <span>Ponderado: {cal.pct_ponderado}% (umbral {umbral}%)</span>
            <span style={{ color: resColor, fontSize: 'var(--cc-body, 15px)' }}>
              {cal.resultado === 'apto' ? 'Apto' : cal.resultado === 'rechazado' ? 'Rechazado' : '—'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => !busy && onClose?.()}
            aria-label="Cerrar"
            style={{
              width: 36, height: 36, borderRadius: 8, border: `1px solid ${border}`,
              background: 'transparent', color: text, cursor: 'pointer',
            }}
          >
            <X size={18} />
          </button>
        </div>

        {cal.motivo_rechazo ? (
          <div style={{
            padding: '8px 14px',
            background: 'rgba(185,28,28,0.08)',
            color: '#991b1b',
            fontSize: 'var(--cc-caption)',
            borderBottom: `1px solid ${border}`,
          }}
          >
            {cal.motivo_rechazo}
          </div>
        ) : null}

        <div style={{ flex: '1 1 auto', overflow: 'auto', padding: '12px 14px' }}>
          {error ? (
            <div style={{ color: '#b91c1c', marginBottom: 10 }}>{error}</div>
          ) : null}

          <label style={{
            display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 14, maxWidth: 220,
          }}
          >
            <span style={{ fontWeight: 700, fontSize: 'var(--cc-caption)', color: muted }}>
              Horómetro / kilometraje
            </span>
            <input
              value={draft.horometro || ''}
              disabled={disabled}
              onChange={(e) => setDraft((d) => ({ ...d, horometro: e.target.value }))}
              style={{
                padding: '8px 10px',
                borderRadius: 8,
                border: `1px solid ${border}`,
                background: inputBg,
                color: text,
              }}
            />
          </label>

          {!cfg ? (
            <div style={{ color: muted }}>Cargando checklist…</div>
          ) : secciones.map((sec) => (
            <section key={sec.id} style={{ marginBottom: 18 }}>
              <div style={{
                fontWeight: 800,
                color: text,
                fontSize: 'var(--cc-sm, 13px)',
                marginBottom: 8,
                paddingBottom: 4,
                borderBottom: `2px solid ${primary}`,
              }}
              >
                {sec.titulo}
              </div>
              {sec.nota ? (
                <div style={{ fontSize: 'var(--cc-caption)', color: muted, marginBottom: 8 }}>
                  {sec.nota}
                </div>
              ) : null}
              {(sec.items || []).map((it) => {
                const r = draft.respuestas?.[it.id] || {}
                const est = r.estado || ''
                const needsEvidence = ['regular', 'malo', 'no'].includes(est)
                const modoSiNo = it.modo === 'si_no'
                return (
                  <div
                    key={it.id}
                    data-testid={`preop-item-${it.id}`}
                    style={{
                      border: `1px solid ${border}`,
                      borderRadius: 10,
                      padding: 10,
                      marginBottom: 8,
                      background: it.critico
                        ? 'color-mix(in srgb, #ea580c 8%, transparent)'
                        : (t?.bg || '#fff'),
                    }}
                  >
                    <div style={{
                      display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 8,
                    }}
                    >
                      <div style={{ flex: 1, fontWeight: 700, color: text, lineHeight: 1.35 }}>
                        {it.label}
                        {it.critico ? (
                          <span style={{
                            marginLeft: 6,
                            fontSize: 10,
                            fontWeight: 800,
                            color: '#c2410c',
                            border: '1px solid #ea580c',
                            borderRadius: 999,
                            padding: '1px 6px',
                          }}
                          >
                            CRÍTICO
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {modoSiNo ? (
                        <>
                          <EstadoBtn
                            label="Sí"
                            active={est === 'si'}
                            color="#15803d"
                            disabled={disabled}
                            onClick={() => setRespuesta(it.id, { estado: 'si' })}
                          />
                          <EstadoBtn
                            label="No"
                            active={est === 'no'}
                            color="#b91c1c"
                            disabled={disabled}
                            onClick={() => setRespuesta(it.id, { estado: 'no' })}
                          />
                        </>
                      ) : (
                        <>
                          <EstadoBtn label="Bueno" active={est === 'bueno'} color="#15803d" disabled={disabled} onClick={() => setRespuesta(it.id, { estado: 'bueno' })} />
                          <EstadoBtn label="Regular" active={est === 'regular'} color="#ca8a04" disabled={disabled} onClick={() => setRespuesta(it.id, { estado: 'regular' })} />
                          <EstadoBtn label="Malo" active={est === 'malo'} color="#b91c1c" disabled={disabled} onClick={() => setRespuesta(it.id, { estado: 'malo' })} />
                          <EstadoBtn label="No aplica" active={est === 'na'} color="#64748b" disabled={disabled} onClick={() => setRespuesta(it.id, { estado: 'na' })} />
                        </>
                      )}
                    </div>
                    {needsEvidence ? (
                      <div style={{ marginTop: 8 }}>
                        <input
                          value={r.observacion || ''}
                          disabled={disabled}
                          placeholder="Observación obligatoria"
                          onChange={(e) => setRespuesta(it.id, { observacion: e.target.value })}
                          style={{
                            width: '100%',
                            boxSizing: 'border-box',
                            padding: '8px 10px',
                            borderRadius: 8,
                            border: `1px solid ${border}`,
                            background: inputBg,
                            color: text,
                            marginBottom: 6,
                          }}
                        />
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                          {!disabled && (
                            <>
                              <button
                                type="button"
                                onClick={() => pedirFoto(it.id, 'camera')}
                                style={{
                                  display: 'inline-flex', alignItems: 'center', gap: 6,
                                  padding: '6px 10px', borderRadius: 8,
                                  border: `1px dashed ${border}`, background: bgCard,
                                  color: primary, fontWeight: 700, cursor: 'pointer',
                                }}
                              >
                                <Camera size={14} /> Cámara
                              </button>
                              <button
                                type="button"
                                onClick={() => pedirFoto(it.id, 'gallery')}
                                style={{
                                  display: 'inline-flex', alignItems: 'center', gap: 6,
                                  padding: '6px 10px', borderRadius: 8,
                                  border: `1px dashed ${border}`, background: bgCard,
                                  color: primary, fontWeight: 700, cursor: 'pointer',
                                }}
                              >
                                <ImagePlus size={14} /> Galería
                              </button>
                            </>
                          )}
                          <span style={{ fontSize: 'var(--cc-caption)', color: muted }}>
                            {(r.fotos || []).length} foto(s) · total {totalFotos}/{maxFotos}
                          </span>
                        </div>
                        {(r.fotos || []).length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                            {(r.fotos || []).map((f, fi) => (
                              <FotoThumb
                                key={`${f.blob_path || f.data_uri || fi}`}
                                foto={f}
                                api={api}
                                border={border}
                                disabled={disabled}
                                onRemove={() => setRespuesta(it.id, {
                                  fotos: (r.fotos || []).filter((_, j) => j !== fi),
                                })}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </section>
          ))}

          {/* Adjuntos legacy del clip */}
          <section style={{ marginTop: 8, marginBottom: 20 }}>
            <div style={{ fontWeight: 800, marginBottom: 6, color: text }}>
              Adjuntos previos (escáner)
            </div>
            <BitacoraClipAdjuntos
              t={t}
              files={legacyFiles}
              disabled={disabled}
              title="Adjuntos preoperacional previos"
              onChange={setLegacyFiles}
            />
          </section>
        </div>

        {/* Pie fijo */}
        <div style={{
          flex: '0 0 auto',
          display: 'flex',
          flexWrap: 'wrap',
          gap: 8,
          justifyContent: 'flex-end',
          padding: '12px 14px',
          borderTop: `1px solid ${border}`,
          background: bgCard,
        }}
        >
          <button
            type="button"
            disabled={busy}
            onClick={() => void descargarPdf()}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '8px 12px', borderRadius: 8,
              border: `1px solid ${border}`, background: inputBg,
              color: text, fontWeight: 700, cursor: busy ? 'default' : 'pointer',
            }}
            data-testid="bitacora-preop-pdf-btn"
          >
            <Download size={16} /> Descargar PDF
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onClose?.()}
            style={{
              padding: '8px 12px', borderRadius: 8,
              border: `1px solid ${border}`, background: 'transparent',
              color: text, fontWeight: 700, cursor: 'pointer',
            }}
          >
            Cerrar
          </button>
          {!disabled && (
            <button
              type="button"
              disabled={busy}
              onClick={guardar}
              style={{
                padding: '8px 14px', borderRadius: 8,
                border: `1px solid ${primary}`, background: primary,
                color: '#fff', fontWeight: 800, cursor: 'pointer',
              }}
              data-testid="bitacora-preop-guardar-btn"
            >
              Guardar
            </button>
          )}
        </div>
      </div>

      <input
        ref={camRef}
        type="file"
        accept="image/*"
        capture="environment"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0]
          const id = pendingItemRef.current
          e.target.value = ''
          if (f && id) void attachFoto(id, f)
        }}
      />
      <input
        ref={galRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0]
          const id = pendingItemRef.current
          e.target.value = ''
          if (f && id) void attachFoto(id, f)
        }}
      />

      {aviso && (
        <CcConfirmModal
          theme={t}
          tipo="info"
          titulo={aviso.titulo}
          confirmar="Entendido"
          soloConfirmar
          zIndex={100090}
          onConfirm={() => setAviso(null)}
          onCancel={() => setAviso(null)}
        >
          <p style={{ margin: 0, lineHeight: 1.45 }}>{aviso.mensaje}</p>
        </CcConfirmModal>
      )}
    </div>
  )

  return createPortal(modal, document.body)
}

export { alertaPreoperacionalFila }
