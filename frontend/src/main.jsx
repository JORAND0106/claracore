import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import CcTitleTooltips from './components/CcTitleTooltips.jsx'
import { applyClaraTypography } from './typographyScale'
import { initBrowserTelemetry } from './telemetry/browserTelemetry'

try {
  applyClaraTypography(localStorage.getItem('claracore_font_size') || 'normal')
} catch {
  applyClaraTypography('normal')
}

initBrowserTelemetry()

try {
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <CcTitleTooltips />
      <App />
    </StrictMode>,
  )
  window.requestAnimationFrame(() => {
    if (typeof window.__ccOcultarArranque === 'function') window.__ccOcultarArranque()
  })
} catch (err) {
  const texto = document.getElementById('cc-arranque-texto')
  const boton = document.getElementById('cc-arranque-reintentar')
  const aviso = document.getElementById('cc-arranque')
  if (aviso) aviso.style.display = 'flex'
  if (texto) texto.textContent = 'No se pudo abrir ClaraCore. Intente de nuevo.'
  if (boton) boton.hidden = false
  console.error(err)
}
