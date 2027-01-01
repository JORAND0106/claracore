import { useEffect } from 'react'
import { CLIENTES_PUBLICOS, clientesPublicosVisibles } from './clientesPublicos'
import './paginaInstitucional.css'

const CONTACTO_EMAIL = 'contactenos@claracore.co'

const SERVICIOS = [
  {
    titulo: 'Control de obra ejecutada',
    texto: 'Seguimiento de lo ejecutado en obra, con validación por niveles para sostener un control ordenado del contrato.',
  },
  {
    titulo: 'Presupuesto y programación',
    texto: 'Organización del presupuesto y de la programación de obra, para alinear el plan técnico con el avance del contrato.',
  },
  {
    titulo: 'Seguimiento y reportes',
    texto: 'Información de seguimiento y reportes oportunos, pensados para contratistas, interventorías y entidades.',
  },
  {
    titulo: 'Topografía y campo',
    texto: 'Herramientas de topografía y de campo que acompañan el trabajo técnico en el sitio de la obra.',
  },
  {
    titulo: 'Documentos y almacén',
    texto: 'Gestión documental y de almacén, para conservar el soporte del contrato con trazabilidad.',
  },
]

function themeIsDarkChrome(activeTheme) {
  return activeTheme === 'dark'
}

function ContornoFondo() {
  return (
    <svg className="pi-hero__contours" viewBox="0 0 1200 640" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="pi-horizon" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.18" />
        </linearGradient>
      </defs>
      <g fill="none" stroke="currentColor" strokeWidth="1.2">
        <path d="M-40 420 C 140 300, 260 470, 430 360 S 760 280, 980 390 S 1240 470, 1320 340" opacity="0.35" />
        <path d="M-40 470 C 160 360, 280 520, 470 410 S 790 330, 1010 440 S 1260 500, 1340 400" opacity="0.28" />
        <path d="M-40 520 C 180 430, 300 560, 500 470 S 820 390, 1040 500 S 1280 540, 1360 460" opacity="0.22" />
        <path d="M-40 250 C 180 180, 320 280, 520 210 S 860 140, 1100 230" opacity="0.18" />
        <path d="M-20 180 C 200 120, 360 210, 560 150 S 900 90, 1220 170" opacity="0.14" />
      </g>
      <path d="M0 470 L 180 390 L 340 430 L 520 350 L 760 420 L 980 360 L 1200 430 L 1200 640 L 0 640 Z" fill="url(#pi-horizon)" />
    </svg>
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
  const mostrarClientes = clientesPublicosVisibles(CLIENTES_PUBLICOS)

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
  }, [])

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
        <div className="pi-header__actions">
          <div className="pi-header__theme">{themeSelector}</div>
          <button type="button" className="pi-btn pi-btn--ghost" onClick={onRegistro}>
            Crear cuenta
          </button>
          <button type="button" className="pi-btn pi-btn--primary" onClick={onLogin}>
            Iniciar sesión
          </button>
        </div>
      </header>

      <main id="contenido">
        <section id="inicio" className="pi-hero" aria-labelledby="pi-hero-title">
          <div className="pi-hero__visual" aria-hidden="true">
            <ContornoFondo />
          </div>
          <div className="pi-hero__content">
            <img
              src="/CLARA.CORE.png"
              alt=""
              className="cc-brand-logo cc-brand-logo--landing pi-hero__logo"
              style={{ filter: dark ? 'brightness(0) invert(1)' : 'none' }}
            />
            <p className="pi-kicker">ClaraCore Solutions S.A.S.</p>
            <h1 id="pi-hero-title">Gestión inteligente de contratos de construcción</h1>
            <p className="pi-hero__lead">
              Control técnico, financiero y documental de cada contrato de obra, con información confiable y trazable.
            </p>
          </div>
        </section>

        <section id="quienes-somos" className="pi-section" aria-labelledby="pi-about-title" data-pi-reveal>
          <p className="pi-kicker">La empresa</p>
          <h2 id="pi-about-title">Quiénes somos</h2>
          <p className="pi-prose">
            ClaraCore Solutions S.A.S. es una empresa colombiana de tecnología para la construcción. Nació en la obra, de la mano de profesionales con experiencia en topografía y control de costos en proyectos de infraestructura, para resolver una necesidad real: tener el control técnico, financiero y documental de cada contrato, con información confiable y trazable.
          </p>
        </section>

        <section className="pi-section pi-section--split" aria-label="Misión y visión">
          <article id="mision" className="pi-card" data-pi-reveal>
            <p className="pi-kicker">Propósito</p>
            <h2 id="pi-mision-title">Misión</h2>
            <p className="pi-prose">
              Facilitar el control técnico, financiero y documental de los contratos de obra, entregando a contratistas, interventorías y entidades información confiable, trazable y oportuna para la toma de decisiones.
            </p>
          </article>
          <article id="vision" className="pi-card" data-pi-reveal>
            <p className="pi-kicker">Horizonte</p>
            <h2 id="pi-vision-title">Visión</h2>
            <p className="pi-prose">
              Ser la plataforma de referencia en Colombia para la gestión y el control de contratos de obra, reconocida por su rigor, su trazabilidad y su facilidad de uso.
            </p>
          </article>
        </section>

        <section id="servicios" className="pi-section" aria-labelledby="pi-servicios-title" data-pi-reveal>
          <p className="pi-kicker">Qué hacemos</p>
          <h2 id="pi-servicios-title">Servicios</h2>
          <p className="pi-prose pi-prose--lead">
            Acompañamos el contrato de obra con una visión integral, desde el control técnico hasta el soporte documental.
          </p>
          <div className="pi-services">
            {SERVICIOS.map((servicio) => (
              <article key={servicio.titulo} className="pi-card pi-card--service">
                <h3>{servicio.titulo}</h3>
                <p>{servicio.texto}</p>
              </article>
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
            {CLIENTES_PUBLICOS.map((cliente) => (
              <li key={cliente.src} className="pi-clients__item">
                <img src={cliente.src} alt={cliente.alt || ''} />
              </li>
            ))}
          </ul>
        </section>

        <section id="contacto" className="pi-section pi-section--contact" aria-labelledby="pi-contacto-title" data-pi-reveal>
          <p className="pi-kicker">Hablemos</p>
          <h2 id="pi-contacto-title">Contacto</h2>
          <p className="pi-prose">
            Para información institucional, escriba al correo de contacto de ClaraCore.
          </p>
          <a className="pi-contact" href={`mailto:${CONTACTO_EMAIL}`}>{CONTACTO_EMAIL}</a>
        </section>
      </main>

      <footer className="pi-footer">
        <p>ClaraCore Solutions S.A.S. © {year}. Todos los derechos reservados.</p>
      </footer>
    </div>
  )
}
