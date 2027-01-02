import { useEffect, useMemo, useRef, useState } from 'react'
import { API_BASE } from '../apiBase'
import { hrefContacto, normalizarSitioWeb, SITIO_WEB_SEMILLA } from './sitioWebContenido'
import { estiloTipografia } from './sitioTipografia'
import { seccionOculta, textoEtiqueta } from './sitioEtiquetas'
import './paginaInstitucional.css'

function themeIsDarkChrome(activeTheme) {
  return activeTheme === 'dark'
}

function Patron({ className = '' }) {
  return (
    <svg className={`pi-patron ${className}`} viewBox="0 0 640 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.4">
        <path d="M-20 250 C 80 180, 160 290, 260 220 S 460 150, 680 240" opacity="0.55" />
        <path d="M-20 290 C 90 230, 180 330, 290 260 S 490 190, 690 280" opacity="0.4" />
        <path d="M-20 210 C 70 150, 170 240, 280 180 S 470 120, 680 190" opacity="0.32" />
        <path d="M-20 330 C 110 280, 200 360, 320 310 S 520 250, 700 320" opacity="0.28" />
        <path d="M40 80 C 140 40, 240 110, 360 70 S 520 30, 640 90" opacity="0.22" />
      </g>
    </svg>
  )
}

function IconoServicio({ nombre }) {
  const comun = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      {nombre === 'topografia' && <><circle cx="12" cy="12" r="7" {...comun} /><path d="M12 5v14M5 12h14" {...comun} /></>}
      {nombre === 'presupuesto' && <><path d="M5 19V9M10 19V5M15 19v-7M20 19V8" {...comun} /></>}
      {nombre === 'seguimiento' && <><path d="M4 16l5-5 4 3 7-8" {...comun} /><path d="M4 20h16" {...comun} /></>}
      {nombre === 'documentos' && <><path d="M7 4h7l4 4v12H7z" {...comun} /><path d="M14 4v4h4" {...comun} /></>}
      {nombre === 'obra' && <><path d="M4 18h16M7 18V9l5-4 5 4v9" {...comun} /></>}
      {!['topografia', 'presupuesto', 'seguimiento', 'documentos', 'obra'].includes(nombre) && <><circle cx="12" cy="12" r="7" {...comun} /><path d="M12 8v8M8 12h8" {...comun} /></>}
    </svg>
  )
}

function aplicarSeo(config) {
  if (typeof document === 'undefined' || !config) return
  if (config.seo_titulo) document.title = config.seo_titulo
  const pares = [
    ['meta[name="description"]', config.seo_descripcion],
    ['meta[property="og:title"]', config.seo_titulo],
    ['meta[property="og:description"]', config.seo_descripcion],
    ['meta[name="twitter:title"]', config.seo_titulo],
    ['meta[name="twitter:description"]', config.seo_descripcion],
  ]
  pares.forEach(([sel, valor]) => {
    const nodo = document.querySelector(sel)
    if (nodo && valor) nodo.setAttribute('content', valor)
  })
  if (config.og_image_url) {
    document.querySelector('meta[property="og:image"]')?.setAttribute('content', config.og_image_url)
    document.querySelector('meta[name="twitter:image"]')?.setAttribute('content', config.og_image_url)
  }
}

function VideoPortada({ videoUrl, posterUrl, vacio, modoEdicion, onEditar, seleccion }) {
  const videoRef = useRef(null)
  const [reproduciendo, setReproduciendo] = useState(false)
  const hayVideo = Boolean(videoUrl)

  function iniciar() {
    if (!hayVideo) return
    setReproduciendo(true)
  }

  useEffect(() => {
    if (!reproduciendo || !videoRef.current) return
    const nodo = videoRef.current
    nodo.play().catch(() => {})
  }, [reproduciendo])

  return (
    <div className={`pi-video${hayVideo ? '' : ' pi-video--vacio'}`}>
      {reproduciendo && hayVideo ? (
        <video
          ref={videoRef}
          className="pi-video__media"
          src={videoUrl}
          poster={posterUrl || undefined}
          controls
          playsInline
          preload="none"
        >
          Su navegador no puede reproducir este video.
        </video>
      ) : (
        <>
          {posterUrl ? (
            <img className="pi-video__poster" src={posterUrl} alt="" />
          ) : (
            <Patron />
          )}
          <div className="pi-video__veil" />
          {hayVideo ? (
            <button type="button" className="pi-video__play" onClick={iniciar} aria-label="Reproducir video">
              <span aria-hidden="true">▶</span>
            </button>
          ) : (
            <p className={`pi-video__hint${seleccion === 'etiqueta:video_vacio' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => { e.preventDefault(); e.stopPropagation(); onEditar('etiqueta:video_vacio') } } : {})}>{vacio}</p>
          )}
        </>
      )}
    </div>
  )
}

function FranjaFotos({ fotos, kicker, modoEdicion, onEditar, seleccion }) {
  const pista = useRef(null)
  function desplazar(dir) {
    pista.current?.scrollBy({ left: dir * Math.min(pista.current.clientWidth * 0.8, 420), behavior: 'smooth' })
  }
  return (
    <section className="pi-franja" aria-label="Fotografías">
      <div className="pi-franja__bar">
        <p className={`pi-kicker${seleccion === 'etiqueta:franja_kicker' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => { e.preventDefault(); e.stopPropagation(); onEditar('etiqueta:franja_kicker') } } : {})}>{kicker}</p>
        {fotos.length > 1 && (
          <div className="pi-franja__nav">
            <button type="button" onClick={() => desplazar(-1)} aria-label="Fotos anteriores">‹</button>
            <button type="button" onClick={() => desplazar(1)} aria-label="Fotos siguientes">›</button>
          </div>
        )}
      </div>
      <div className="pi-franja__pista" ref={pista}>
        {(fotos.length ? fotos : [0, 1, 2]).map((foto, i) => (
          <figure key={foto.id || foto.url || i} className="pi-franja__item">
            {foto.url ? (
              <img src={foto.thumb_url || foto.url} alt={foto.texto || ''} loading="lazy" decoding="async" />
            ) : (
              <Patron />
            )}
            {foto.texto ? <figcaption>{foto.texto}</figcaption> : null}
          </figure>
        ))}
      </div>
    </section>
  )
}

function Mosaico({ fotos, kicker, titulo, modoEdicion, onEditar, seleccion }) {
  const piezas = fotos.length ? fotos.slice(0, 5) : [null, null, null, null, null]
  return (
    <section className="pi-section" aria-label="Mosaico de fotografías" data-pi-reveal>
      <p className={`pi-kicker${seleccion === 'etiqueta:mosaico_kicker' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => { e.preventDefault(); onEditar('etiqueta:mosaico_kicker') } } : {})}>{kicker}</p>
      <h2 className={seleccion === 'etiqueta:mosaico_titulo' ? 'pi-editando' : undefined} {...(modoEdicion ? { onClick: (e) => { e.preventDefault(); onEditar('etiqueta:mosaico_titulo') } } : {})}>{titulo}</h2>
      <div className="pi-mosaico">
        {piezas.map((foto, i) => (
          <figure key={foto?.id || foto?.url || i} className={`pi-mosaico__pieza pi-mosaico__pieza--${i + 1}`}>
            {foto?.url ? (
              <img src={foto.thumb_url || foto.url} alt="" loading="lazy" decoding="async" />
            ) : (
              <Patron />
            )}
          </figure>
        ))}
      </div>
    </section>
  )
}

function Galeria({ fotos }) {
  if (!fotos?.length) return null
  return (
    <ul className="pi-gallery">
      {fotos.map((foto) => (
        <li key={foto.id || foto.url}>
          <img src={foto.thumb_url || foto.url} alt="" loading="lazy" decoding="async" />
        </li>
      ))}
    </ul>
  )
}

export default function PaginaInstitucional({ t, activeTheme, themeSelector, onLogin, onRegistro, sitioExterno = null, modoEdicion = false, onEditar = null, seleccion = '' }) {
  const dark = themeIsDarkChrome(activeTheme)
  const year = new Date().getFullYear()
  const [sitioInterno, setSitio] = useState(SITIO_WEB_SEMILLA)
  const sitio = sitioExterno || sitioInterno
  const [servicioAbierto, setServicioAbierto] = useState(null)
  const config = sitio.config || {}
  const et = (clave) => textoEtiqueta(config.etiquetas, clave)
  const oculta = (clave) => !modoEdicion && seccionOculta(config.etiquetas, clave)
  const mostrarClientes = modoEdicion || (config.clientes_activo === true && sitio.clientes.length > 0)
  const fotosServicio = useMemo(
    () => sitio.servicios.flatMap((s) => [...(s.fotos || []), ...(s.lineas || []).flatMap((ln) => ln.fotos || [])]),
    [sitio.servicios],
  )

  useEffect(() => {
    if (sitioExterno) return undefined
    let vivo = true
    const previa = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('vista') === 'previa'
    const token = previa ? (localStorage.getItem('cc_token') || sessionStorage.getItem('cc_token')) : null
    const url = token ? `${API_BASE}/sitio-web/admin` : `${API_BASE}/sitio-web`
    fetch(url, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!vivo || !data) return
        if (token) setSitio(normalizarSitioWeb(armarVistaPrevia(data)))
        else setSitio(normalizarSitioWeb(data))
      })
      .catch(() => {})
    return () => { vivo = false }
  }, [sitioExterno])

  useEffect(() => { aplicarSeo(config) }, [config])

  useEffect(() => {
    if (!servicioAbierto) return undefined
    const onKey = (e) => { if (e.key === 'Escape') setServicioAbierto(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [servicioAbierto])

  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll('[data-pi-reveal]'))
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce || typeof IntersectionObserver === 'undefined') {
      nodes.forEach((node) => node.classList.add('is-visible'))
      return undefined
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return
        entry.target.classList.add('is-visible')
        observer.unobserve(entry.target)
      })
    }, { threshold: 0.14, rootMargin: '0px 0px -6% 0px' })
    nodes.forEach((node) => observer.observe(node))
    return () => observer.disconnect()
  }, [sitio])

  const pie = useMemo(() => {
    const texto = (config.pie_texto || '').trim()
    return texto ? `${texto} © ${year}` : `ClaraCore Solutions S.A.S. © ${year}. Todos los derechos reservados.`
  }, [config.pie_texto, year])

  const videoVisible = Boolean(config.video_url) || Boolean(config.video_poster_url)
  const editar = (clave, evento) => {
    if (!modoEdicion || !onEditar) return
    evento.preventDefault()
    evento.stopPropagation()
    onEditar(clave)
  }
  const marca = (clave) => (modoEdicion ? { 'data-pi-edit': clave, onClick: (evento) => editar(clave, evento), className: seleccion === clave ? 'pi-editando' : undefined } : {})

  return (
    <div
      className={`pi-page${dark ? ' pi-page--dark' : ''}${activeTheme === 'rest' ? ' pi-page--rest' : ''}`}
      style={{
        '--pi-bg': t.bg,
        '--pi-card': t.bgCard,
        '--pi-border': t.border,
        '--pi-text': t.text,
        '--pi-muted': t.textMuted,
        '--pi-primary': t.primary,
        '--pi-primary-light': t.primaryLight,
        '--pi-header': t.headerBg,
        '--pi-shadow': t.shadow,
        '--pi-landing': t.landingBg,
        ...estiloTipografia(config.tipografia),
        background: t.bg,
        color: t.text,
      }}
    >
      <a className={`pi-skip${seleccion === 'etiqueta:saltar' ? ' pi-editando' : ''}`} href="#contenido" {...(modoEdicion ? { onClick: (e) => editar('etiqueta:saltar', e) } : {})}>{et('saltar')}</a>
      <header className="pi-header">
        <a className="pi-header__brand" href="#inicio" aria-label="ClaraCore, inicio">
          <img src="/CLARA.CORE.png" alt="ClaraCore" className="cc-brand-logo pi-header__logo" style={{ filter: dark ? 'brightness(0) invert(1)' : 'none' }} />
        </a>
        <div className="pi-header__theme">{themeSelector}</div>
        <div className="pi-header__actions">
          <button type="button" className={`pi-btn pi-btn--ghost${seleccion === 'etiqueta:btn_crear' ? ' pi-editando' : ''}`} onClick={(e) => { if (modoEdicion) { editar('etiqueta:btn_crear', e); return } onRegistro() }}>{et('btn_crear')}</button>
          <button type="button" className={`pi-btn pi-btn--primary${seleccion === 'etiqueta:btn_ingresar' ? ' pi-editando' : ''}`} onClick={(e) => { if (modoEdicion) { editar('etiqueta:btn_ingresar', e); return } onLogin() }}>{et('btn_ingresar')}</button>
        </div>
      </header>

      <main id="contenido">
        <section id="inicio" className="pi-hero" aria-labelledby="pi-hero-title">
          <div className="pi-hero__copy">
            <p className="pi-hero__marca">
              <img
                src="/CLARA.CORE.png"
                alt="ClaraCore"
                className="cc-brand-logo pi-hero__logo"
                style={{ filter: dark ? 'brightness(0) invert(1)' : 'none' }}
              />
            </p>
            <p className="pi-kicker" {...marca('portada_kicker')}>{config.portada_kicker}</p>
            <h1 id="pi-hero-title" className={`pi-hero__titulo${seleccion === 'portada_titulo' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('portada_titulo', e) } : {})}>{config.portada_titulo}</h1>
            <p className={`pi-hero__lead${seleccion === 'portada_frase' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('portada_frase', e) } : {})}>{config.portada_frase}</p>
          </div>
          <div {...marca('video')}>
            <VideoPortada videoUrl={videoVisible ? config.video_url : ''} posterUrl={config.video_poster_url || ''} vacio={et('video_vacio')} modoEdicion={modoEdicion} onEditar={onEditar} seleccion={seleccion} />
          </div>
        </section>

        {!oculta('ocultar_franja') && (
        <div {...marca('slider')}>
          <FranjaFotos fotos={sitio.slider} kicker={et('franja_kicker')} modoEdicion={modoEdicion} onEditar={onEditar} seleccion={seleccion} />
        </div>
        )}

        {!oculta('ocultar_empresa') && (
        <section id="quienes-somos" className="pi-section pi-section--papel" aria-labelledby="pi-about-title" data-pi-reveal>
          <p className={`pi-kicker${seleccion === 'etiqueta:empresa_kicker' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:empresa_kicker', e) } : {})}>{et('empresa_kicker')}</p>
          <h2 id="pi-about-title" className={seleccion === 'etiqueta:empresa_titulo' ? 'pi-editando' : undefined} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:empresa_titulo', e) } : {})}>{et('empresa_titulo')}</h2>
          <p className={`pi-prose${seleccion === 'quienes_somos' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('quienes_somos', e) } : {})}>{config.quienes_somos}</p>
        </section>
        )}

        {!oculta('ocultar_proposito') && (
        <section className="pi-section pi-section--split" aria-label="Misión y visión">
          <article id="mision" className="pi-card" data-pi-reveal>
            <p className={`pi-kicker${seleccion === 'etiqueta:mision_kicker' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:mision_kicker', e) } : {})}>{et('mision_kicker')}</p>
            <h2 className={seleccion === 'etiqueta:mision_titulo' ? 'pi-editando' : undefined} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:mision_titulo', e) } : {})}>{et('mision_titulo')}</h2>
            <p className={`pi-prose${seleccion === 'mision' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('mision', e) } : {})}>{config.mision}</p>
          </article>
          <article id="vision" className="pi-card" data-pi-reveal>
            <p className={`pi-kicker${seleccion === 'etiqueta:vision_kicker' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:vision_kicker', e) } : {})}>{et('vision_kicker')}</p>
            <h2 className={seleccion === 'etiqueta:vision_titulo' ? 'pi-editando' : undefined} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:vision_titulo', e) } : {})}>{et('vision_titulo')}</h2>
            <p className={`pi-prose${seleccion === 'vision' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('vision', e) } : {})}>{config.vision}</p>
          </article>
        </section>
        )}

        {!oculta('ocultar_servicios') && (
        <section id="servicios" className="pi-section pi-section--papel" aria-labelledby="pi-servicios-title" data-pi-reveal>
          <p className={`pi-kicker${seleccion === 'etiqueta:servicios_kicker' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:servicios_kicker', e) } : {})}>{et('servicios_kicker')}</p>
          <h2 id="pi-servicios-title" className={seleccion === 'etiqueta:servicios_titulo' ? 'pi-editando' : undefined} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:servicios_titulo', e) } : {})}>{et('servicios_titulo')}</h2>
          <p className={`pi-prose pi-prose--lead${seleccion === 'servicios_intro' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('servicios_intro', e) } : {})}>{config.servicios_intro}</p>
          <div className="pi-services">
            {sitio.servicios.map((servicio) => {
              const foto = servicio.fotos?.[0]
              return (
                <button key={servicio.id || servicio.nombre} type="button" className={`pi-card pi-card--service${seleccion === `servicio:${servicio.id}` ? ' pi-editando' : ''}`} onClick={(e) => { if (modoEdicion) { editar(`servicio:${servicio.id}`, e); return } setServicioAbierto(servicio) }}>
                  <span className="pi-card__media">
                    {foto?.url ? <img src={foto.thumb_url || foto.url} alt="" loading="lazy" decoding="async" /> : <Patron />}
                  </span>
                  <span className="pi-card__icon"><IconoServicio nombre={servicio.icono} /></span>
                  <h3>{servicio.nombre}</h3>
                  <p>{servicio.resumen}</p>
                  <span className={`pi-card__more${seleccion === 'etiqueta:ver_detalle' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:ver_detalle', e) } : {})}>{et('ver_detalle')}</span>
                </button>
              )
            })}
          </div>
        </section>
        )}

        {!oculta('ocultar_mosaico') && (
        <Mosaico fotos={fotosServicio} kicker={et('mosaico_kicker')} titulo={et('mosaico_titulo')} modoEdicion={modoEdicion} onEditar={onEditar} seleccion={seleccion} />
        )}

        <section id="clientes" className="pi-section" aria-labelledby="pi-clientes-title" hidden={!mostrarClientes} data-pi-reveal {...marca('clientes')}>
          <p className={`pi-kicker${seleccion === 'etiqueta:clientes_kicker' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:clientes_kicker', e) } : {})}>{et('clientes_kicker')}</p>
          <h2 id="pi-clientes-title" className={seleccion === 'etiqueta:clientes_titulo' ? 'pi-editando' : undefined} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:clientes_titulo', e) } : {})}>{et('clientes_titulo')}</h2>
          <ul className="pi-clients">
            {sitio.clientes.map((cliente) => (
              <li key={cliente.id || cliente.url} className="pi-clients__item">
                <img src={cliente.thumb_url || cliente.url} alt="" loading="lazy" decoding="async" />
              </li>
            ))}
          </ul>
        </section>

        {!oculta('ocultar_contacto') && (
        <section id="contacto" className="pi-section pi-section--contact" aria-labelledby="pi-contacto-title" data-pi-reveal>
          <p className={`pi-kicker${seleccion === 'etiqueta:contacto_kicker' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:contacto_kicker', e) } : {})}>{et('contacto_kicker')}</p>
          <h2 id="pi-contacto-title" className={seleccion === 'etiqueta:contacto_titulo' ? 'pi-editando' : undefined} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:contacto_titulo', e) } : {})}>{et('contacto_titulo')}</h2>
          <p className={`pi-prose${seleccion === 'contacto_intro' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('contacto_intro', e) } : {})}>{config.contacto_intro}</p>
          <ul className="pi-contact-list">
            {sitio.contactos.map((item) => {
              const href = hrefContacto(item)
              return (
                <li key={item.id || `${item.tipo}-${item.valor}`} {...(modoEdicion ? { onClick: (e) => editar(`contacto:${item.id}`, e) } : {})}>
                  {item.etiqueta ? <span>{item.etiqueta}</span> : null}
                  {href ? (
                    <a className="pi-contact" href={href} target={item.tipo === 'red' || item.tipo === 'whatsapp' ? '_blank' : undefined} rel="noreferrer">{item.valor}</a>
                  ) : (
                    <strong className="pi-contact">{item.valor}</strong>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
        )}

        {!oculta('ocultar_cierre') && (
        <section className="pi-cierre" aria-label="Ingreso a la plataforma">
          <div>
            <p className={`pi-kicker${seleccion === 'etiqueta:cierre_kicker' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:cierre_kicker', e) } : {})}>{et('cierre_kicker')}</p>
            <h2 className={seleccion === 'etiqueta:cierre_titulo' ? 'pi-editando' : undefined} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:cierre_titulo', e) } : {})}>{et('cierre_titulo')}</h2>
            <p className={seleccion === 'etiqueta:cierre_texto' ? 'pi-editando' : undefined} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:cierre_texto', e) } : {})}>{et('cierre_texto')}</p>
          </div>
          <div className="pi-cierre__acciones">
            <button type="button" className={`pi-btn pi-btn--primary${seleccion === 'etiqueta:btn_ingresar' ? ' pi-editando' : ''}`} onClick={(e) => { if (modoEdicion) { editar('etiqueta:btn_ingresar', e); return } onLogin() }}>{et('btn_ingresar')}</button>
            <button type="button" className={`pi-btn pi-btn--ghost${seleccion === 'etiqueta:btn_crear' ? ' pi-editando' : ''}`} onClick={(e) => { if (modoEdicion) { editar('etiqueta:btn_crear', e); return } onRegistro() }}>{et('btn_crear')}</button>
          </div>
        </section>
        )}
      </main>

      <footer className={`pi-footer${seleccion === 'pie_texto' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('pie_texto', e) } : {})}><p>{pie}</p></footer>

      {servicioAbierto && (
        <div className="pi-detail" role="dialog" aria-modal="true" aria-labelledby="pi-detail-title" onClick={() => setServicioAbierto(null)}>
          <div className="pi-detail__panel" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="pi-detail__close" onClick={() => setServicioAbierto(null)} aria-label="Cerrar detalle">×</button>
            <p className={`pi-kicker${seleccion === 'etiqueta:detalle_kicker' ? ' pi-editando' : ''}`} {...(modoEdicion ? { onClick: (e) => editar('etiqueta:detalle_kicker', e) } : {})}>{et('detalle_kicker')}</p>
            <h2 id="pi-detail-title">{servicioAbierto.nombre}</h2>
            <p className="pi-prose">{servicioAbierto.resumen}</p>
            <Galeria fotos={servicioAbierto.fotos} />
            {(servicioAbierto.lineas || []).map((linea) => (
              <article key={linea.id || linea.nombre} className="pi-detail__line">
                <h3>{linea.nombre}</h3>
                <p>{linea.descripcion}</p>
                <Galeria fotos={linea.fotos} />
              </article>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function armarVistaPrevia(admin) {
  const servicios = (admin.servicios || [])
    .filter((s) => s.visible !== false)
    .map((srv) => ({
      ...srv,
      fotos: (admin.fotos || []).filter((f) => f.ambito === 'servicio' && f.ambito_id === srv.id && f.activo !== false),
      lineas: (admin.lineas || [])
        .filter((ln) => ln.servicio_id === srv.id && ln.visible !== false)
        .map((ln) => ({
          ...ln,
          fotos: (admin.fotos || []).filter((f) => f.ambito === 'linea' && f.ambito_id === ln.id && f.activo !== false),
        })),
    }))
  return {
    config: {
      ...(admin.config || {}),
      tipografia: admin.config?.tipografia_borrador || admin.config?.tipografia,
    },
    slider: (admin.slider || []).filter((s) => s.activo !== false),
    servicios,
    contactos: (admin.contactos || []).filter((c) => c.visible !== false),
    clientes: admin.config?.clientes_activo ? (admin.clientes || []).filter((c) => c.activo !== false) : [],
  }
}
