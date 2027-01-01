import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CLIENTES_PUBLICOS, clientesPublicosVisibles } from './clientesPublicos.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = join(__dirname, '../..')

describe('página institucional pública', () => {
  it('oculta clientes mientras no haya logos autorizados', () => {
    assert.equal(CLIENTES_PUBLICOS.length, 0)
    assert.equal(clientesPublicosVisibles(), false)
    assert.equal(clientesPublicosVisibles([{ src: '/clientes/logo.png' }]), true)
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

  it('la página pública no publica nombres de clientes ni el acceso olvidé en la portada', () => {
    const src = readFileSync(join(__dirname, 'PaginaInstitucional.jsx'), 'utf8')
    assert.match(src, /Quiénes somos/)
    assert.match(src, /Iniciar sesión/)
    assert.match(src, /Crear cuenta/)
    assert.doesNotMatch(src, /Olvidé mi contraseña/)
    assert.match(src, /hidden=\{!mostrarClientes\}/)
  })
})
