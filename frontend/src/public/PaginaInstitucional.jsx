import { useEffect, useMemo, useState } from 'react'
import { API_BASE } from '../apiBase'
import { hrefContacto, normalizarSitioWeb, SITIO_WEB_SEMILLA } from './sitioWebContenido'
import './paginaInstitucional.css'

const ICONOS = {
  obra: '▣',
  presupuesto: '▤',
  seguimiento: '◉',
  topografia: '⌖',
  documentos: '▦',
  generico: '◆',
}

function themeIsDarkChrome(activeTheme) {
  return activeTheme === 'dark'
}

function ContornoFondo() {
  return (
    <svg className="pi-hero__contours" viewBox="0 0 1200 640" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.2">
        <path d="M-40 420 C 140 300, 260 470, 430 360 S 760 280, 980 390 S 1240 470, 1320 340" opacity="0.35" />
        <path d="M-40 470 C 160 360, 280 520, 470 410 S 790 330, 1010 440 S 1260 500, 1340 400" opacity="0.28" />
        <path d="M-40 520 C 180 430, 300 560, 500 470 S 820 390, 1040 500 S 1280 540, 1360 460" opacity="0.22" />
        <path d="M-40 250 C 180 180, 320 280, 520 210 S 860 140, 1100 230" opacity="0.18" />
      </g>
    </svg>
  )
}

function aplicarSeo(config) {
  if (typeof document === 'undefined' || !config) return
  if (config.seo_titulo) document.title = config.seo_titulo
  const desc = document.querySelector('meta[name="description"]')
  if (desc && config.seo_descripcion) desc.setAttribute('content', config.seo_descripcion)
  const ogTitle = document.querySelector('meta[property="og:title"]')
  if (ogTitle && config.seo_titulo) ogTitle.setAttribute('content', config.seo_titulo)
  const ogDesc = document.querySelector('meta[property="og:description"]')
  if (ogDesc && config.seo_descripcion) ogDesc.setAttribute('content', config.seo_descripcion)
}

function SliderPortada({ slides }) {
  const [indice, setIndice] = useState(0)
  const [inicioX, setInicioX] = useState(null)
  const reduce = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches

  useEffect(() => {
    if (slides.length < 2 || reduce) return undefined
    const id = window.setInterval(() => {
      setIndice((prev) => (prev + 1) % slides.length)
    }, 6500)
    return () => window.clearInterval(id)
  }, [slides.length, reduce])

  if (!slides.length) return null
  const actual = slides[Math.min(indice, slides.length - 1)]

  function ir(delta) {
    setIndice((prev) => (prev + delta + slides.length) % slides.length)
  }

  return (
    <div
      className="pi-slider"
      onTouchStart={(e) => setInicioX(e.changedTouches[0]?.clientX ?? null)}
      onTouchEnd={(e) => {
        if (inicioX == null) return
        const dx = (e.changedTouches[0]?.clientX ?? inicioX) - inicioX
        if (Math.abs(dx) > 40) ir(dx < 0 ? 1 : -1)
        setInicioX(null)
      }}
    >
      <img src={actual.url} alt={actual.texto || 'Imagen de portada'} />
      {actual.texto ? <p className="pi-slider__caption">{actual.texto}</p> : null}
      {slides.length > 1 && (
        <>
          <button type="button" className="pi-slider__nav pi-slider__nav--prev" onClick={() => ir(-1)} aria-label="Foto anterior">‹</button>
          <button type="button" className="pi-slider__nav pi-slider__nav--next" onClick={() => ir(1)} aria-label="Foto siguiente">›</button>
          <div className="pi-slider__dots" role="tablist" aria-label="Fotos de portada">
            {slides.map((slide, i) => (
              <button
                key={slide.id || slide.url}
                type="button"
                className={i === indice ? 'is-active' : ''}
                aria-label={`Foto ${i + 1}`}
                aria-selected={i === indice}
                onClick={() => setIndice(i)}
              />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function Galeria({ fotos }) {
  if (!fotos?.length) return null
  return (
    <ul className="pi-gallery">
      {fotos.map((foto) => (
        <li key={foto.id || foto.url}>
          <img src={foto.thumb_url || foto.url} alt="" />
        </li>
      ))}
    </ul>
  )
}

export default function PaginaInstitucional({
  t,
  activeTheme,
  themeSelector,
  onLogin,
  onRegistro,
}) {
  const dark = themeIsDarkChrome(activeTheme)
  const year = new Date().getFullYear()
  const [sitio, setSitio] = useState(SITIO_WEB_SEMILLA)
  const [servicioAbierto, setServicioAbierto] = useState(null)
  const config = sitio.config
  const mostrarClientes = config.clientes_activo === true && sitio.clientes.length > 0

  useEffect(() => {
    let vivo = true
    const previa = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('vista') === 'previa'
    const token = previa
      ? (localStorage.getItem('cc_token') || sessionStorage.getItem('cc_token'))
      : null
    const url = token ? `${API_BASE}/sitio-web/admin` : `${API_BASE}/sitio-web`
    fetch(url, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!vivo || !data) return
        if (token && data.servicios && !data.servicios[0]?.lineas) {
          setSitio(normalizarSitioWeb(armarVistaPrevia(data)))
        } else {
          setSitio(normalizarSitioWeb(data))
        }
      })
      .catch(() => {})
    return () => { vivo = false }
  }, [])

  useEffect(() => {
    aplicarSeo(config)
  }, [config])

  useEffect(() => {
    if (!servicioAbierto) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') setServicioAbierto(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [servicioAbierto])

  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll('[data-pi-reveal]'))
    const reduce = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce || typeof IntersectionObserver === 'undefined') {
      nodes.forEach((node) => node.classList.add('is-visible'))
      return undefined
    }
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return
          entry.target.classList.add('is-visible')
          observer.unobserve(entry.target)
        })
      },
      { threshold: 0.16, rootMargin: '0px 0px -8% 0px' },
    )
    nodes.forEach((node) => observer.observe(node))
    return () => observer.disconnect()
  }, [sitio])

  const pie = useMemo(() => {
    const texto = (config.pie_texto || '').trim()
    return texto ? `${texto} © ${year}` : `ClaraCore Solutions S.A.S. © ${year}. Todos los derechos reservados.`
  }, [config.pie_texto, year])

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
        background: t.bg,
        color: t.text,
      }}
    >
      <a className="pi-skip" href="#contenido">Saltar al contenido</a>

      <header className="pi-header">
        <a className="pi-header__brand" href="#inicio" aria-label="ClaraCore, inicio">
          <img
            src="/CLARA.CORE.png"
            alt="ClaraCore"
            className="cc-brand-logo pi-header__logo"
            style={{ filter: dark ? 'brightness(0) invert(1)' : 'none' }}
          />
        </a>
        <div className="pi-header__theme">{themeSelector}</div>
        <div className="pi-header__actions">
          <button type="button" className="pi-btn pi-btn--ghost" onClick={onRegistro}>
            Crear cuenta
          </button>
          <button type="button" className="pi-btn pi-btn--primary" onClick={onLogin}>
            Iniciar sesión
          </button>
        </div>
      </header>

      <main id="contenido">
        <section id="inicio" className={`pi-hero${sitio.slider.length ? ' pi-hero--slider' : ''}`} aria-labelledby="pi-hero-title">
          {sitio.slider.length ? <SliderPortada slides={sitio.slider} /> : (
            <div className="pi-hero__visual" aria-hidden="true">
              <ContornoFondo />
            </div>
          )}
          <div className="pi-hero__content">
            <p className="pi-kicker">{config.portada_kicker}</p>
            <h1 id="pi-hero-title">{config.portada_titulo}</h1>
            <p className="pi-hero__lead">{config.portada_frase}</p>
          </div>
        </section>

        <section id="quienes-somos" className="pi-section pi-section--tint" aria-labelledby="pi-about-title" data-pi-reveal>
          <p className="pi-kicker">La empresa</p>
          <h2 id="pi-about-title">Quiénes somos</h2>
          <p className="pi-prose">{config.quienes_somos}</p>
        </section>

        <section className="pi-section pi-section--split" aria-label="Misión y visión">
          <article id="mision" className="pi-card" data-pi-reveal>
            <p className="pi-kicker">Propósito</p>
            <h2 id="pi-mision-title">Misión</h2>
            <p className="pi-prose">{config.mision}</p>
          </article>
          <article id="vision" className="pi-card" data-pi-reveal>
            <p className="pi-kicker">Horizonte</p>
            <h2 id="pi-vision-title">Visión</h2>
            <p className="pi-prose">{config.vision}</p>
          </article>
        </section>

        <section id="servicios" className="pi-section pi-section--tint" aria-labelledby="pi-servicios-title" data-pi-reveal>
          <p className="pi-kicker">Qué hacemos</p>
          <h2 id="pi-servicios-title">Servicios</h2>
          <p className="pi-prose pi-prose--lead">{config.servicios_intro}</p>
          <div className="pi-services">
            {sitio.servicios.map((servicio) => (
              <button
                key={servicio.id || servicio.nombre}
                type="button"
                className="pi-card pi-card--service"
                onClick={() => setServicioAbierto(servicio)}
              >
                <span className="pi-card__icon" aria-hidden="true">{ICONOS[servicio.icono] || ICONOS.generico}</span>
                <h3>{servicio.nombre}</h3>
                <p>{servicio.resumen}</p>
                <span className="pi-card__more">Ver detalle</span>
              </button>
            ))}
          </div>
        </section>

        <section
          id="clientes"
          className="pi-section"
          aria-labelledby="pi-clientes-title"
          hidden={!mostrarClientes}
          data-pi-reveal
        >
          <p className="pi-kicker">Confianza</p>
          <h2 id="pi-clientes-title">Clientes</h2>
          <ul className="pi-clients">
            {sitio.clientes.map((cliente) => (
              <li key={cliente.id || cliente.url} className="pi-clients__item">
                <img src={cliente.thumb_url || cliente.url} alt="" />
              </li>
            ))}
          </ul>
        </section>

        <section id="contacto" className="pi-section pi-section--contact" aria-labelledby="pi-contacto-title" data-pi-reveal>
          <p className="pi-kicker">Hablemos</p>
          <h2 id="pi-contacto-title">Contacto</h2>
          <p className="pi-prose">{config.contacto_intro}</p>
          <ul className="pi-contact-list">
            {sitio.contactos.map((item) => {
              const href = hrefContacto(item)
              return (
                <li key={item.id || `${item.tipo}-${item.valor}`}>
                  {item.etiqueta ? <span>{item.etiqueta}</span> : null}
                  {href ? (
                    <a className="pi-contact" href={href} target={item.tipo === 'red' || item.tipo === 'whatsapp' ? '_blank' : undefined} rel="noreferrer">
                      {item.valor}
                    </a>
                  ) : (
                    <strong className="pi-contact">{item.valor}</strong>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      </main>

      <footer className="pi-footer">
        <p>{pie}</p>
      </footer>

      {servicioAbierto && (
        <div className="pi-detail" role="dialog" aria-modal="true" aria-labelledby="pi-detail-title" onClick={() => setServicioAbierto(null)}>
          <div className="pi-detail__panel" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="pi-detail__close" onClick={() => setServicioAbierto(null)} aria-label="Cerrar detalle">×</button>
            <p className="pi-kicker">Servicio</p>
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
    config: admin.config,
    slider: (admin.slider || []).filter((s) => s.activo !== false),
    servicios,
    contactos: (admin.contactos || []).filter((c) => c.visible !== false),
    clientes: admin.config?.clientes_activo ? (admin.clientes || []).filter((c) => c.activo !== false) : [],
  }
}
