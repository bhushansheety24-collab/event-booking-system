import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vite'

const apiPort = process.env.API_PORT ?? '3001'
const siteOrigin = (process.env.VITE_SITE_URL || 'http://localhost:5173').replace(/\/$/, '')

const proxy = {
  '/api': `http://127.0.0.1:${apiPort}`,
}

export default defineConfig({
  plugins: [react(), tailwindcss(), siteDiscovery(siteOrigin)],
  build: {
    sourcemap: false,
  },
  server: {
    host: true,
    port: 5173,
    proxy,
  },
  preview: {
    host: true,
    port: 4173,
    proxy,
  },
})

function siteDiscovery(origin: string): Plugin {
  const robots = [
    'User-agent: *',
    'Allow: /',
    '',
    'Disallow: /admin',
    'Disallow: /bookings',
    'Disallow: /login',
    'Disallow: /register',
    'Disallow: /events/',
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n')
  const sitemap = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    '  <url>',
    `    <loc>${escapeXml(origin)}/</loc>`,
    '    <changefreq>daily</changefreq>',
    '    <priority>1.0</priority>',
    '  </url>',
    '</urlset>',
    '',
  ].join('\n')

  function serve(url: string | undefined) {
    const path = url?.split('?')[0]
    if (path === '/robots.txt') return { type: 'text/plain; charset=utf-8', body: robots }
    if (path === '/sitemap.xml') return { type: 'application/xml; charset=utf-8', body: sitemap }
    return null
  }

  return {
    name: 'site-discovery',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = serve(req.url)
        if (!file) {
          next()
          return
        }
        res.setHeader('Content-Type', file.type)
        res.end(file.body)
      })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robots })
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap })
    },
  }
}

function escapeXml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
