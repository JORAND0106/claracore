const CRAWLER = /whatsapp|facebookexternalhit|facebot|twitterbot|linkedinbot|slackbot|telegrambot|discordbot|googlebot|bingbot|applebot/i

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function setMeta(html, attr, key, value) {
  if (!value) return html
  const safe = escapeHtml(value)
  const re = new RegExp(`<meta[^>]+${attr}=["']${key}["'][^>]*>`, 'i')
  const tag = `<meta ${attr}="${key}" content="${safe}" />`
  if (re.test(html)) return html.replace(re, tag)
  return html.replace('</head>', `    ${tag}\n  </head>`)
}

function inject(html, config, origin) {
  const title = config.seo_titulo || 'ClaraCore | Gestión inteligente de contratos de construcción'
  const description = config.seo_descripcion || ''
  const image = config.og_image_url || `${origin}/og-claracore.png`
  let next = html.replace(/<title>[^<]*<\/title>/i, `<title>${escapeHtml(title)}</title>`)
  next = setMeta(next, 'name', 'description', description)
  next = setMeta(next, 'property', 'og:title', title)
  next = setMeta(next, 'property', 'og:description', description)
  next = setMeta(next, 'property', 'og:image', image)
  next = setMeta(next, 'name', 'twitter:title', title)
  next = setMeta(next, 'name', 'twitter:description', description)
  next = setMeta(next, 'name', 'twitter:image', image)
  return next
}

module.exports = async function (context, req) {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'claracore.co'
  const proto = req.headers['x-forwarded-proto'] || 'https'
  const origin = `${proto}://${host}`
  let html = ''
  try {
    const page = await fetch(`${origin}/index.html`, { headers: { 'cache-control': 'no-cache' } })
    html = await page.text()
  } catch (err) {
    context.res = { status: 502, body: 'No se pudo leer la página.' }
    return
  }
  const ua = req.headers['user-agent'] || req.headers['User-Agent'] || ''
  if (CRAWLER.test(ua)) {
    try {
      const api = process.env.CLARACORE_API_URL || 'https://claracore-backend.azurewebsites.net'
      const data = await fetch(`${api}/sitio-web`).then((r) => (r.ok ? r.json() : null))
      if (data?.config) html = inject(html, data.config, origin)
    } catch (_) {
      /* La vista previa por defecto sigue en el HTML estático. */
    }
  }
  context.res = {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    },
    body: req.method === 'HEAD' ? '' : html,
  }
}
