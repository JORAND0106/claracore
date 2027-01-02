import { useClaraViewport, CLARA_BP } from '../useClaraViewport'

export function inicialesNombre(nombre) {
  const parts = String(nombre || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (!parts.length) return 'E'
  const letras = parts.slice(0, 2).map((p) => p[0]).join('')
  return letras.toUpperCase()
}

export function GrillaTarjetas({ children }) {
  const { width } = useClaraViewport()
  const cols = width <= CLARA_BP.mobileMax ? 1 : width <= 900 ? 2 : 3
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        gap: 'var(--cc-space-4, 16px)',
      }}
    >
      {children}
    </div>
  )
}

export default function TarjetaSeleccion({
  t,
  indice = 0,
  logoUrl,
  distintivo,
  titulo,
  subtitulo,
  detalle,
  pie,
  onClick,
  variante = 'normal',
}) {
  const sinEmpresa = variante === 'sin-empresa'
  return (
    <button
      type="button"
      onClick={onClick}
      className="cc-tarjeta-seleccion"
      style={{
        animationDelay: `${Math.min(indice, 8) * 45}ms`,
        textAlign: 'left',
        cursor: 'pointer',
        width: '100%',
        minHeight: 168,
        padding: 'var(--cc-space-4, 16px)',
        borderRadius: 14,
        border: `1px solid ${sinEmpresa ? t.primary : t.border}`,
        background: t.bgCard,
        color: t.text,
        boxShadow: t.shadow,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', minWidth: 0 }}>
        {logoUrl ? (
          <img
            src={logoUrl}
            alt=""
            style={{
              width: 56,
              height: 56,
              objectFit: 'contain',
              borderRadius: 12,
              background: t.inputBg,
              border: `1px solid ${t.border}`,
              flex: '0 0 auto',
            }}
          />
        ) : (
          <div
            aria-hidden="true"
            style={{
              width: 56,
              height: 56,
              borderRadius: 12,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: t.inputBg,
              color: t.primary,
              border: `1px solid ${t.border}`,
              fontSize: 'var(--cc-md)',
              fontWeight: 800,
              flex: '0 0 auto',
            }}
          >
            {distintivo}
          </div>
        )}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 'var(--cc-md)', fontWeight: 800, color: t.text, overflowWrap: 'anywhere', lineHeight: 1.25 }}>
            {titulo}
          </div>
          {subtitulo ? (
            <div style={{ marginTop: 4, fontSize: 'var(--cc-sm)', color: t.textMuted, overflowWrap: 'anywhere' }}>
              {subtitulo}
            </div>
          ) : null}
        </div>
      </div>
      {detalle ? (
        <div style={{ fontSize: 'var(--cc-sm)', color: t.text, lineHeight: 1.4, overflowWrap: 'anywhere' }}>
          {detalle}
        </div>
      ) : null}
      <div
        aria-hidden="true"
        className="cc-tarjeta-seleccion__flecha"
        style={{
          marginTop: 'auto',
          alignSelf: 'flex-end',
          width: 28,
          height: 28,
          borderRadius: 999,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: t.primary,
          background: t.inputBg,
          border: `1px solid ${t.border}`,
          fontSize: 'var(--cc-md)',
          lineHeight: 1,
          fontWeight: 700,
        }}
      >
        →
      </div>
    </button>
  )
}

export function EstilosTarjetasSeleccion() {
  return (
    <style>{`
      @keyframes ccTarjetaEntra {
        from { opacity: 0; transform: translateY(10px); }
        to { opacity: 1; transform: translateY(0); }
      }
      .cc-tarjeta-seleccion {
        animation: ccTarjetaEntra 320ms ease both;
        transition: transform 160ms ease, box-shadow 160ms ease, border-color 160ms ease;
      }
      .cc-tarjeta-seleccion:hover,
      .cc-tarjeta-seleccion:focus-visible {
        transform: translateY(-3px);
        outline: none;
      }
      .cc-tarjeta-seleccion:hover .cc-tarjeta-seleccion__flecha,
      .cc-tarjeta-seleccion:focus-visible .cc-tarjeta-seleccion__flecha {
        transform: translateX(3px);
      }
      .cc-tarjeta-seleccion__flecha {
        transition: transform 160ms ease;
      }
      .cc-tarjeta-seleccion:active {
        transform: translateY(0);
      }
      @media (prefers-reduced-motion: reduce) {
        .cc-tarjeta-seleccion {
          animation: none;
          transition: none;
        }
        .cc-tarjeta-seleccion:hover,
        .cc-tarjeta-seleccion:focus-visible,
        .cc-tarjeta-seleccion:active,
        .cc-tarjeta-seleccion:hover .cc-tarjeta-seleccion__flecha,
        .cc-tarjeta-seleccion:focus-visible .cc-tarjeta-seleccion__flecha {
          transform: none;
        }
      }
    `}</style>
  )
}
