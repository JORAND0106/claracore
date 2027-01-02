import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SITIO_WEB_SEMILLA, hrefContacto, normalizarSitioWeb } from './sitioWebContenido.js'
import { estiloTipografia, normalizarTipografia } from './sitioTipografia.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = join(__dirname, '../..')

describe('página institucional pública', () => {
  it('conserva los textos actuales y oculta clientes mientras no haya logos', () => {
    assert.equal(SITIO_WEB_SEMILLA.clientes.length, 0)
    assert.equal(SITIO_WEB_SEMILLA.config.clientes_activo, false)
    assert.equal(SITIO_WEB_SEMILLA.servicios.length, 5)
    assert.match(SITIO_WEB_SEMILLA.config.quienes_somos, /ClaraCore Solutions S\.A\.S\./)
    assert.equal(normalizarSitioWeb(null).contactos[0].valor, 'contactenos@claracore.co')
  })

  it('arma enlaces de contacto sin inventar datos', () => {
    assert.equal(hrefContacto({ tipo: 'correo', valor: 'contactenos@claracore.co' }), 'mailto:contactenos@claracore.co')
    assert.equal(hrefContacto({ tipo: 'whatsapp', valor: '+57 300 000 0000' }), 'https://wa.me/573000000000')
  })

  it('index.html expone título, descripción, vista previa y datos de organización', () => {
    const html = readFileSync(join(root, 'index.html'), 'utf8')
    assert.match(html, /<title>ClaraCore \| Gestión inteligente de contratos de construcción<\/title>/)
    assert.match(html, /name="description"/)
    assert.match(html, /property="og:image"/)
    assert.match(html, /og-claracore\.png/)
    assert.match(html, /application\/ld\+json/)
    assert.match(html, /ClaraCore Solutions S\.A\.S\./)
    assert.match(html, /contactenos@claracore\.co/)
    assert.match(html, /rel="canonical"/)
    assert.equal(existsSync(join(root, 'public/og-claracore.png')), true)
    assert.equal(existsSync(join(root, 'public/robots.txt')), true)
    assert.equal(existsSync(join(root, 'public/sitemap.xml')), true)
  })

  it('la página pública mantiene el acceso y lee el contenido publicado', () => {
    const src = readFileSync(join(__dirname, 'PaginaInstitucional.jsx'), 'utf8')
    const etiquetas = readFileSync(join(__dirname, 'sitioEtiquetas.js'), 'utf8')
    assert.match(etiquetas, /Quiénes somos/)
    assert.match(etiquetas, /Iniciar sesión/)
    assert.match(etiquetas, /Crear cuenta/)
    assert.match(src, /textoEtiqueta/)
    assert.doesNotMatch(src, /Olvidé mi contraseña/)
    assert.match(src, /\/sitio-web/)
    assert.match(src, /Reproducir video/)
    assert.match(src, /preload="none"/)
    assert.match(src, /hidden=\{!mostrarClientes\}/)
    assert.match(src, /pi-hero__logo/)
    assert.match(src, /estiloTipografia/)
    assert.match(src, /if \(token\) setSitio\(normalizarSitioWeb\(armarVistaPrevia\(data\)\)\)/)
    assert.match(src, /sitioExterno/)
    assert.match(src, /modoEdicion/)
  })

  it('limita los niveles de tipografía y deja el multiplicador a la hoja de estilos', () => {
    const limpia = normalizarTipografia({ marca: 'gigante', titular: 'pequeno', extra: 'grande' })
    assert.equal(limpia.marca, 'grande')
    assert.equal(limpia.titular, 'pequeno')
    assert.equal(limpia.frase, 'pequeno')
    assert.equal(estiloTipografia(limpia)['--pi-base-marca'], '420px')
    assert.equal(estiloTipografia({ marca: 'muy_grande' })['--pi-base-marca'], '500px')
    const css = readFileSync(join(__dirname, 'paginaInstitucional.css'), 'utf8')
    assert.match(css, /--cc-font-mult, 1/)
    const escala = readFileSync(join(__dirname, '../typographyScale.js'), 'utf8')
    assert.match(escala, /--cc-font-mult/)
    assert.match(css, /--pi-tipo-vista: 0\.88/)
    assert.match(css, /clamp\(15px/)
    assert.match(css, /clamp\(200px/)
  })
})
