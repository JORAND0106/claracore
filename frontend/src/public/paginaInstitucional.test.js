import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SITIO_WEB_SEMILLA, hrefContacto, normalizarSitioWeb } from './sitioWebContenido.js'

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
    assert.match(src, /Quiénes somos/)
    assert.match(src, /Iniciar sesión/)
    assert.match(src, /Crear cuenta/)
    assert.doesNotMatch(src, /Olvidé mi contraseña/)
    assert.match(src, /\/sitio-web/)
    assert.match(src, /Reproducir video/)
    assert.match(src, /preload="none"/)
    assert.match(src, /hidden=\{!mostrarClientes\}/)
  })
})
