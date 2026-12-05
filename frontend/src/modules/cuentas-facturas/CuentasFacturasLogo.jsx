/** Ícono de Cuentas y Facturas. Distinto del de Caja Menor. */
export default function CuentasFacturasLogo({ size = 28, title = 'Cuentas y Facturas' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={title}>
      <rect x="10" y="8" width="36" height="46" rx="4" fill="#0E7490" />
      <rect x="16" y="14" width="36" height="44" rx="4" fill="#F0F9FF" stroke="#0F2942" strokeWidth="2" />
      <rect x="22" y="22" width="22" height="3" rx="1" fill="#0E7490" />
      <rect x="22" y="29" width="16" height="3" rx="1" fill="#94A3B8" />
      <rect x="22" y="36" width="18" height="3" rx="1" fill="#94A3B8" />
      <circle cx="44" cy="46" r="10" fill="#F59E0B" />
      <path d="M39.5 46.2l3 3.1 6.2-6.4" fill="none" stroke="#0F2942" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  )
}
