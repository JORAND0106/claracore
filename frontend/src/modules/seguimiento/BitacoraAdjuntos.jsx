import { useEffect, useRef, useState } from 'react'
import CcModalBrandHeader from '../../components/CcModalBrandHeader'
import EsquemaEditorModal from '../../components/esquema/EsquemaEditorModal'
import { applyEsquemaSaveBundle } from '../../components/esquema/applyEsquemaSaveBundle'
import { presentEsquemaExportPopup } from '../../components/esquema/esquemaExportHost'
import EsquemaEditIcon from '../../components/esquema/EsquemaEditIcon'
import EsquemaArchivosMenu from '../../components/esquema/EsquemaArchivosMenu'
import { hasEditableEsquemaScene, parseEsquemaScene } from '../../components/esquema/esquemaScenePersist'
import { repairEsquemaRegistroList } from '../../components/esquema/esquemaRegistroAdjuntos'
import { esquemaDraftRebind } from '../../components/esquema/esquemaDraft'
import { consumeEsquemaEditorPendingReopen } from '../../components/esquema/esquemaEditorLifecycle'
import AdjuntosMediaSlider from '../../components/adjuntos/AdjuntosMediaSlider'
import { slidesFromImagenes } from '../../components/adjuntos/adjuntosMedia'
import BitacoraAuthThumb from './BitacoraAuthThumb'
import { MAX_FOTOS_BITACORA } from './bitacoraConstants'
import { bitacoraSheetStyles } from './bitacoraSheetStyles'
import { imagenSrc } from './imagenUtils'

/**
 * Adjuntos en una sola línea de íconos (archivo | galería | Ctrl+V | esquema)
 * + miniaturas compactas. Máx. 4 fotos por entrada.
 *
 * Archivo y Ctrl+V abren vista previa opcional con pie de foto antes de confirmar.
 * La detección de duplicados del backend no se modifica.
 */
export default function BitacoraAdjuntos({
  t,
  api,
  imagenes = [],
  onChange,
  onUploadPersisted,
  disabled = false,
  sealed = false,
  entradaId = null,
  singleLine = true,
  contratoId = null,
  mapLocation = null,
  token = null,
}) {
  const ui = bitacoraSheetStyles(t)
  const [esquemaOpen, setEsquemaOpen] = useState(false)
  const [editScene, setEditScene] = useState(null)
  const [editTargetIdx, setEditTargetIdx] = useState(null)
  const [slideIdx, setSlideIdx] = useState(0)
  const [galeriaOpen, setGaleriaOpen] = useState(false)
  const [galeriaItems, setGaleriaItems] = useState([])
  const [galeriaQ, setGaleriaQ] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(null) // { dataUri, nombre, mime, origen, pie }
  const fileRef = useRef(null)
  const pasteZoneRef = useRef(null)
  const prevEntradaIdRef = useRef(entradaId)

  // Al pasar de borrador → entrada guardada, el esquema queda ligado al id real.
  useEffect(() => {
    const prev = prevEntradaIdRef.current
    prevEntradaIdRef.current = entradaId
    if (entradaId == null || entradaId === '' || entradaId === 'draft') return
    if (prev != null && prev !== '' && prev !== 'draft' && String(prev) === String(entradaId)) return
    if (prev != null && prev !== '' && prev !== 'draft') return
    void esquemaDraftRebind({
      module: 'bitacora',
      fromEntityId: 'draft',
      toEntityId: entradaId,
      contratoId,
    })
  }, [entradaId, contratoId])

  // C-OUT-14: recuperar ventana tras kill de página en el mismo lugar.
  useEffect(() => {
    if (esquemaOpen || disabled || sealed) return undefined
    const pending = consumeEsquemaEditorPendingReopen({
      module: 'bitacora',
      entityId: entradaId || 'draft',
      contratoId,
    })
    if (!pending) return undefined
    setEditScene(null)
    setEditTargetIdx(null)
    setEsquemaOpen(true)
    return undefined
  }, [entradaId, contratoId, disabled, sealed, esquemaOpen])

  const [dragOver, setDragOver] = useState(false)

  // C-OUT-13: oculta DXF/PDF-paquete mal guardados; el registro muestra PNG.
  const list = repairEsquemaRegistroList(Array.isArray(imagenes) ? imagenes : [])
  const full = list.length >= MAX_FOTOS_BITACORA

  const pushLocal = (im) => {
    if (list.length >= MAX_FOTOS_BITACORA) {
      setError(`Máximo ${MAX_FOTOS_BITACORA} fotografías por entrada`)
      return false
    }
    setError('')
    onChange?.([...list, im])
    return true
  }

  const fileToDataUri = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsDataURL(file)
  })

  const commitImage = async ({ dataUri, nombre, mime, origen, pie, kind, scene, esquema_scene }) => {
    const pieTxt = String(pie || '').trim()
    const kindVal = kind || undefined
    const sceneVal = scene || esquema_scene || undefined
    if (entradaId != null && onUploadPersisted) {
      setBusy(true)
      setError('')
      try {
        await onUploadPersisted({
          nombre: nombre || `foto-${Date.now()}.png`,
          data_base64: dataUri,
          mime_type: mime || 'image/png',
          origen: origen || 'archivo',
          ...(kindVal ? { kind: kindVal } : {}),
          ...(pieTxt ? { pie: pieTxt } : {}),
          ...(sceneVal ? { esquema_scene: sceneVal, scene: sceneVal } : {}),
        })
      } catch (e) {
        setError(e.message || 'No se pudo adjuntar')
        throw e
      } finally {
        setBusy(false)
      }
      return
    }
    pushLocal({
      nombre: nombre || `foto-${Date.now()}.png`,
      data_uri: dataUri,
      mime_type: mime || 'image/png',
      origen: origen || 'archivo',
      ...(kindVal ? { kind: kindVal } : {}),
      pending: true,
      created_at: new Date().toISOString(),
      ...(pieTxt ? { pie: pieTxt } : {}),
      ...(sceneVal ? { esquema_scene: sceneVal, scene: sceneVal } : {}),
    })
  }

  /** Abre popup de vista previa (archivo / pegar). */
  const openPreviewFromFile = async (file, origen = 'archivo') => {
    if (!file || !String(file.type || '').startsWith('image/')) return
    if (disabled || full) return
    const dataUri = await fileToDataUri(file)
    setPreview({
      dataUri,
      nombre: file.name || `foto-${Date.now()}.png`,
      mime: file.type || 'image/png',
      origen,
      pie: '',
    })
  }

  const confirmPreview = async () => {
    if (!preview) return
    try {
      await commitImage(preview)
      setPreview(null)
    } catch {
      /* error ya en state */
    }
  }

  const onPasteClipboard = async () => {
    try {
      const items = await navigator.clipboard.read()
      for (const item of items) {
        const type = item.types.find((x) => x.startsWith('image/'))
        if (!type) continue
        const blob = await item.getType(type)
        await openPreviewFromFile(new File([blob], `pegar-${Date.now()}.png`, { type }), 'pegar')
        return
      }
      setError('No hay imagen en el portapapeles')
    } catch {
      pasteZoneRef.current?.focus()
      setError('Use Ctrl+V sobre la zona de pegado')
    }
  }

  const acceptDroppedFiles = (fileList, origen = 'archivo') => {
    if (disabled || full) return
    const files = Array.from(fileList || []).filter((f) => String(f.type || '').startsWith('image/'))
    files.forEach((f) => { void openPreviewFromFile(f, origen) })
  }

  const onDragEnter = (e) => {
    if (disabled || full) return
    e.preventDefault()
    e.stopPropagation()
    setDragOver(true)
  }
  const onDragOver = (e) => {
    if (disabled || full) return
    e.preventDefault()
    e.stopPropagation()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    setDragOver(true)
  }
  const onDragLeave = (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (e.currentTarget.contains(e.relatedTarget)) return
    setDragOver(false)
  }
  const onDrop = (e) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
    if (disabled || full) return
    acceptDroppedFiles(e.dataTransfer?.files, 'archivo')
  }

  const onZonePaste = (e) => {
    if (disabled || full || esquemaOpen || galeriaOpen || preview) return
    const items = e.clipboardData?.items
    if (!items?.length) return
    for (const item of items) {
      if (item.type?.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) {
          e.preventDefault()
          e.stopPropagation()
          void openPreviewFromFile(file, 'pegar')
        }
        break
      }
    }
  }

  const openGaleria = async () => {
    setGaleriaOpen(true)
    try {
      const rows = await api.listBitacoraGaleria(galeriaQ)
      setGaleriaItems(Array.isArray(rows) ? rows : [])
    } catch {
      setGaleriaItems([])
    }
  }

  const iconBtn = (label, title, onClick, extra = {}) => (
    <button
      type="button"
      title={title}
      disabled={disabled || busy || full}
      onClick={onClick}
      style={{
        ...ui.clipBtn,
        border: `1px solid ${ui.border}`,
        borderRadius: 4,
        padding: '4px 8px',
        fontSize: 13,
        background: t.bg,
        opacity: (disabled || busy || full) ? 0.5 : 1,
        cursor: (disabled || busy || full) ? 'not-allowed' : 'pointer',
        ...extra,
      }}
    >
      {label}
    </button>
  )

  return (
    <div
      ref={pasteZoneRef}
      tabIndex={disabled ? undefined : 0}
      onPaste={onZonePaste}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      title={disabled ? undefined : 'Arrastre una imagen aquí o use Ctrl+V con el foco en esta zona'}
      style={{
        outline: 'none',
        borderRadius: 8,
        border: dragOver
          ? `2px dashed ${t.primary || '#0077B6'}`
          : '2px dashed transparent',
        background: dragOver ? `${t.primary || '#0077B6'}12` : 'transparent',
        padding: dragOver ? 4 : 0,
        transition: 'background 0.12s ease, border-color 0.12s ease',
      }}
    >
      <div style={{
        display: 'flex',
        flexWrap: singleLine ? 'nowrap' : 'wrap',
        alignItems: 'center',
        gap: 6,
        overflowX: singleLine ? 'auto' : 'visible',
      }}
      >
        <span style={{ fontWeight: 700, color: t.text, fontSize: 'var(--cc-sm)', whiteSpace: 'nowrap' }}>
          Adjuntos ({list.length}/{MAX_FOTOS_BITACORA})
        </span>
        {!disabled && (
          <>
            {iconBtn('📁', 'Cargar archivo', () => fileRef.current?.click())}
            {iconBtn('🖼', 'Galería Bitácora', () => void openGaleria())}
            {iconBtn('⌘V', 'Pegar del portapapeles', () => void onPasteClipboard())}
            {iconBtn('✎', 'Dibujar esquema', () => setEsquemaOpen(true))}
          </>
        )}
        {list.length > 0 && !disabled && (
          <button
            type="button"
            title="Quitar adjunto visible"
            onClick={() => {
              const i = Math.min(slideIdx, list.length - 1)
              onChange?.(list.filter((_, j) => j !== i))
              setSlideIdx((prev) => Math.max(0, Math.min(prev, list.length - 2)))
            }}
            style={{
              ...ui.clipBtn,
              border: `1px solid ${ui.border}`,
              borderRadius: 4,
              padding: '4px 8px',
              fontSize: 13,
              background: t.bg,
              color: '#B91C1C',
              cursor: 'pointer',
            }}
          >
            ×
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            Array.from(e.target.files || []).forEach((f) => { void openPreviewFromFile(f, 'archivo') })
            e.target.value = ''
          }}
        />
      </div>
      {list.length > 0 && (
        <div style={{ marginTop: 8, position: 'relative' }}>
          <AdjuntosMediaSlider
            t={t}
            items={slidesFromImagenes(list)}
            index={Math.min(slideIdx, list.length - 1)}
            height={160}
            onIndexChange={setSlideIdx}
            resolveItemUrl={async (slide) => {
              const im = slide?.source || slide
              const direct = imagenSrc(im) || slide?.url
              if (direct) return direct
              if (im?.blob_path && api?.getBitacoraMediaBlob) {
                const blob = await api.getBitacoraMediaBlob(im.blob_path)
                return URL.createObjectURL(blob)
              }
              return null
            }}
            renderImage={(slide) => (
              <BitacoraAuthThumb
                api={api}
                im={slide.source || list[slideIdx]}
                width="100%"
                height="100%"
                style={{ objectFit: 'contain' }}
                interactive={false}
              />
            )}
          />
          {(() => {
            const im = list[Math.min(slideIdx, list.length - 1)]
            const isEsquema = String(im?.origen || '') === 'esquema' || String(im?.kind || '') === 'esquema'
            if (!isEsquema) return null
            const scene = parseEsquemaScene(im?.esquema_scene || im?.scene)
            return (
              <div style={{
                position: 'absolute', top: 6, right: 6, display: 'flex', gap: 6, zIndex: 2,
              }}
              >
                <EsquemaEditIcon
                  hasScene={hasEditableEsquemaScene(im) || !!scene}
                  canEdit={!disabled}
                  sealed={!!sealed}
                  onClick={() => {
                    setEditScene(scene)
                    setEditTargetIdx(Math.min(slideIdx, list.length - 1))
                    setEsquemaOpen(true)
                  }}
                />
                <EsquemaArchivosMenu
                  token={token || api?.token}
                  contratoId={contratoId}
                  modulo="bitacora"
                  registroId={entradaId}
                  files={Array.isArray(im?.esquema_files) ? im.esquema_files : null}
                />
              </div>
            )
          })()}
        </div>
      )}
      {error && (
        <div style={{ color: '#B91C1C', fontSize: 11, marginTop: 4 }}>{error}</div>
      )}

      {preview && (
        <div
          style={{
            position: 'fixed', inset: 0, zIndex: 14000,
            background: 'rgba(15,23,42,0.5)',
            display: 'grid', placeItems: 'center', padding: 16,
          }}
          role="dialog"
          aria-modal="true"
          aria-label="Vista previa de fotografía"
        >
          <div style={{
            width: 'min(480px, 100%)',
            background: t.bgCard || '#fff',
            borderRadius: 12,
            border: `1px solid ${t.border}`,
            padding: 16,
            boxShadow: '0 20px 50px rgba(0,0,0,0.25)',
          }}
          >
            <CcModalBrandHeader theme={t} />
            <div style={{ fontWeight: 800, color: t.text, marginBottom: 10, fontSize: 'var(--cc-sm)' }}>
              Vista previa
            </div>
            <div style={{
              border: `1px solid ${ui.border}`,
              borderRadius: 8,
              overflow: 'hidden',
              background: t.bg || '#f8fafc',
              textAlign: 'center',
              maxHeight: 280,
            }}
            >
              <img
                src={preview.dataUri}
                alt={preview.nombre}
                style={{ maxWidth: '100%', maxHeight: 280, objectFit: 'contain', display: 'block', margin: '0 auto' }}
              />
            </div>
            <label style={{
              display: 'block', marginTop: 12, fontSize: 12, fontWeight: 700, color: t.textMuted,
            }}
            >
              Pie de foto (opcional)
              <textarea
                value={preview.pie}
                onChange={(e) => setPreview((p) => (p ? { ...p, pie: e.target.value } : p))}
                placeholder="Ej. Frente norte — avance de concreto"
                rows={2}
                style={{
                  display: 'block', width: '100%', marginTop: 6, boxSizing: 'border-box',
                  border: `1px solid ${ui.border}`, borderRadius: 8, padding: 8,
                  fontSize: 13, color: t.text, background: t.bg || '#fff',
                  fontFamily: 'inherit', resize: 'vertical',
                }}
              />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button
                type="button"
                disabled={busy}
                onClick={() => setPreview(null)}
                style={{
                  border: `1px solid ${t.border}`, background: t.bg || '#fff', color: t.text,
                  borderRadius: 8, padding: '8px 14px', cursor: 'pointer', fontWeight: 600,
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void confirmPreview()}
                style={{
                  border: 'none', background: t.primary, color: '#fff',
                  borderRadius: 8, padding: '8px 14px', cursor: 'pointer', fontWeight: 700,
                }}
              >
                {busy ? '…' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {esquemaOpen && (
        <EsquemaEditorModal
          t={t}
          title="Esquema · Bitácora"
          esquemaNombre={
            String(editScene?.title || list[editTargetIdx]?.nombre || list[editTargetIdx]?.name || '').trim()
          }
          contratoId={contratoId}
          mapLocation={mapLocation}
          iaDoc={{ ambito: 'bitacora', docKey: `bitacora-${entradaId != null ? entradaId : 'draft'}` }}
          draftModule="bitacora"
          draftEntityId={entradaId != null ? entradaId : 'draft'}
          initialSceneSnapshot={editScene}
          onClose={() => {
            setEsquemaOpen(false)
            setEditScene(null)
            setEditTargetIdx(null)
          }}
          onSave={async (dataUrl, extras) => {
            // PNG + escena en la entrada; no descargar al PC.
            // keepDraft si falla: C-OUT-14 no borra el borrador del editor.
            if (!dataUrl) return { keepDraft: true }
            try {
              const tok = token || api?.token
              await applyEsquemaSaveBundle(dataUrl, extras, {
                commitImage: async (payload) => {
                  // Al reeditar, el PNG principal reemplaza la entrada del mismo índice.
                  if (
                    editTargetIdx != null
                    && payload?.origen === 'esquema'
                    && payload?.kind === 'esquema'
                    && list[editTargetIdx]
                    && typeof onChange === 'function'
                    && !(entradaId != null && onUploadPersisted)
                  ) {
                    const next = [...list]
                    const nombreNuevo = String(extras?.title || '').trim()
                      || String(payload?.nombre || '').replace(/\.png$/i, '').trim()
                      || next[editTargetIdx].nombre
                      || next[editTargetIdx].name
                    next[editTargetIdx] = {
                      ...next[editTargetIdx],
                      data_uri: payload.dataUri,
                      mime_type: payload.mime || 'image/png',
                      origen: 'esquema',
                      kind: 'esquema',
                      ...(nombreNuevo ? { nombre: nombreNuevo, name: nombreNuevo } : {}),
                      esquema_scene: payload.scene || payload.esquema_scene || extras?.scene || null,
                      scene: payload.scene || payload.esquema_scene || extras?.scene || null,
                      updated_at: new Date().toISOString(),
                    }
                    onChange(next)
                    return
                  }
                  await commitImage({
                    dataUri: payload.dataUri,
                    nombre: payload.nombre,
                    mime: payload.mime,
                    origen: payload.origen || 'esquema',
                    kind: payload.kind,
                    pie: payload.pie || '',
                    ...(payload.scene || payload.esquema_scene
                      ? {
                        esquema_scene: payload.scene || payload.esquema_scene,
                        scene: payload.scene || payload.esquema_scene,
                      }
                      : {}),
                  })
                },
                uploadToCloud: !!(tok && contratoId != null),
                token: tok,
                folder: {
                  contratoId,
                  modulo: 'bitacora',
                  reporteId: null,
                  reporteNombre: 'entrada',
                  registroId: entradaId,
                  registroNombre: extras?.title || 'esquema',
                },
              })
              // Exportar: si PDF/DXF van en segundo plano (exportsPending), el editor
              // muestra el popup al terminar — no bloquear Guardar aquí.
              if (!extras?.exportsPending) {
                await presentEsquemaExportPopup({
                  t,
                  title: extras?.title || 'Esquema',
                  pdf: extras?.exports?.pdf || null,
                  dxf: extras?.exports?.dxf || null,
                })
              }
              setEsquemaOpen(false)
              setEditScene(null)
              setEditTargetIdx(null)
              return { keepDraft: false }
            } catch {
              return { keepDraft: true }
            }
          }}
        />
      )}

      {galeriaOpen && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 13000,
          background: 'rgba(15,23,42,0.45)',
          display: 'grid', placeItems: 'center', padding: 16,
        }}
        >
          <div style={{
            width: 'min(720px, 100%)', maxHeight: '80vh', overflow: 'auto',
            background: t.bgCard, borderRadius: 12, border: `1px solid ${t.border}`, padding: 16,
          }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
              <div style={{ fontWeight: 700, color: t.text }}>Galería Bitácora</div>
              <button type="button" onClick={() => setGaleriaOpen(false)} style={ui.clipBtn}>✕</button>
            </div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <input
                value={galeriaQ}
                onChange={(e) => setGaleriaQ(e.target.value)}
                placeholder="Buscar…"
                style={{ flex: 1, ...ui.cellInp, border: `1px solid ${ui.border}`, height: 32 }}
              />
              <button
                type="button"
                onClick={() => void openGaleria()}
                style={{
                  background: t.primary, color: '#fff', border: 'none', borderRadius: 6,
                  padding: '6px 12px', fontWeight: 700, cursor: 'pointer',
                }}
              >
                Buscar
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))', gap: 8 }}>
              {galeriaItems.map((it, i) => (
                <button
                  key={`${it.blob_path || i}`}
                  type="button"
                  onClick={() => {
                    if (full) {
                      setError(`Máximo ${MAX_FOTOS_BITACORA} fotografías`)
                      return
                    }
                    pushLocal({
                      nombre: it.nombre || 'galeria.png',
                      blob_path: it.blob_path,
                      data_uri: it.data_uri,
                      url: it.url,
                      mime_type: it.mime_type || 'image/png',
                      content_hash: it.content_hash,
                      origen: 'galeria',
                      created_at: new Date().toISOString(),
                      ...(it.pie ? { pie: it.pie } : {}),
                    })
                    setGaleriaOpen(false)
                  }}
                  style={{
                    border: `1px solid ${ui.border}`, borderRadius: 6, padding: 0,
                    background: t.bg, cursor: 'pointer', overflow: 'hidden',
                  }}
                >
                  <BitacoraAuthThumb
                    api={api}
                    im={it}
                    width="100%"
                    height={72}
                    interactive={false}
                  />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function fileMatchesAccept(file, accept) {
  const a = String(accept || '*/*').trim()
  if (!a || a === '*/*') return true
  const type = String(file?.type || '')
  const name = String(file?.name || '').toLowerCase()
  return a.split(',').map((s) => s.trim()).some((token) => {
    if (!token) return false
    if (token.endsWith('/*')) {
      const prefix = token.slice(0, -1)
      return type.startsWith(prefix)
    }
    if (token.startsWith('.')) return name.endsWith(token.toLowerCase())
    return type === token
  })
}

/** Clip genérico para adjuntar uno o varios archivos (vales / preoperacionales / remisión). */
export function BitacoraClipAdjuntos({
  t,
  files = [],
  onChange,
  disabled = false,
  accept = 'image/*,application/pdf',
  title = 'Adjuntar',
}) {
  const ui = bitacoraSheetStyles(t)
  const ref = useRef(null)
  const zoneRef = useRef(null)
  const [dragOver, setDragOver] = useState(false)
  const list = Array.isArray(files) ? files : []

  const addFiles = (fileList, origen = 'archivo') => {
    if (disabled) return
    const filtered = Array.from(fileList || []).filter((f) => fileMatchesAccept(f, accept))
    if (!filtered.length) return
    const readers = filtered.map((file) => new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve({
        nombre: file.name || `adjunto-${Date.now()}`,
        data_uri: reader.result,
        mime_type: file.type || 'application/octet-stream',
        origen,
        pending: true,
        created_at: new Date().toISOString(),
        kind: 'adjunto',
      })
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(file)
    }))
    Promise.all(readers).then((rows) => {
      const ok = rows.filter(Boolean)
      if (ok.length) onChange?.([...list, ...ok])
    })
  }

  const onDragEnter = (e) => {
    if (disabled) return
    e.preventDefault()
    e.stopPropagation()
    setDragOver(true)
  }
  const onDragOver = (e) => {
    if (disabled) return
    e.preventDefault()
    e.stopPropagation()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    setDragOver(true)
  }
  const onDragLeave = (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (e.currentTarget.contains(e.relatedTarget)) return
    setDragOver(false)
  }
  const onDrop = (e) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
    if (disabled) return
    addFiles(e.dataTransfer?.files, 'archivo')
  }

  const onPaste = (e) => {
    if (disabled) return
    const items = e.clipboardData?.items
    if (!items?.length) return
    const files = []
    for (const item of items) {
      const file = item.getAsFile?.()
      if (file && fileMatchesAccept(file, accept)) files.push(file)
    }
    if (!files.length) return
    e.preventDefault()
    e.stopPropagation()
    addFiles(files, 'pegar')
  }

  return (
    <div
      ref={zoneRef}
      tabIndex={disabled ? undefined : 0}
      onPaste={onPaste}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      title={disabled ? title : `${title} · arrastre o Ctrl+V`}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        justifyContent: 'center',
        outline: 'none',
        borderRadius: 6,
        border: dragOver
          ? `2px dashed ${t.primary || '#0077B6'}`
          : '2px dashed transparent',
        background: dragOver ? `${t.primary || '#0077B6'}14` : 'transparent',
        padding: 2,
      }}
    >
      <button
        type="button"
        title={title}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation()
          if (!disabled) ref.current?.click()
        }}
        style={{
          ...ui.clipBtn,
          color: list.length ? (t.primary || '#2563eb') : t.textMuted,
          fontWeight: list.length ? 800 : 500,
        }}
      >
        📎{list.length > 0 ? ` ${list.length}` : ''}
      </button>
      {!disabled && list.length > 0 && (
        <button
          type="button"
          title="Quitar último"
          onClick={(e) => {
            e.stopPropagation()
            onChange?.(list.slice(0, -1))
          }}
          style={{ ...ui.clipBtn, fontSize: 11, color: '#B91C1C' }}
        >
          ×
        </button>
      )}
      <input
        ref={ref}
        type="file"
        accept={accept}
        multiple
        hidden
        onChange={(e) => {
          addFiles(e.target.files, 'archivo')
          e.target.value = ''
        }}
      />
    </div>
  )
}
