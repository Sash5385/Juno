import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Single source of truth for the app version (src/version.js)
function readVersion() {
  try {
    const src = readFileSync(resolve(__dirname, 'src/version.js'), 'utf8')
    const m = src.match(/"([^"]+)"/)
    return m ? m[1] : ''
  } catch {
    return ''
  }
}

// Номер термінового оновлення (src/version.js, URGENT)
function readUrgent() {
  return +(readFileSync(resolve(__dirname, 'src/version.js'), 'utf8').match(/URGENT = (\d+)/)?.[1] || 0)
}

// Публікує /version.json (з src/version.js) і вставляє в index.html тихе оновлення
// (src/updateOverlay.inline.js + src/updateGuard.inline.js): воно в самому HTML, тож рятує й застряглого клієнта.
function versionGuard() {
  let version = ''
  let overlayJs = '', guardJs = ''
  let base = '/'
  return {
    name: 'drivepad-version-guard',
    configResolved(c) { base = c.base || '/' },
    buildStart() {
      version = readVersion()
      // Анімація оновлення — окремий читабельний файл, вставляється в HTML інлайном.
      try { overlayJs = readFileSync(resolve(__dirname, 'src/updateOverlay.inline.js'), 'utf8') } catch { overlayJs = '' }
      guardJs = readFileSync(resolve(__dirname, 'src/updateGuard.inline.js'), 'utf8')
    },
    transformIndexHtml(html) {
      const guard = '<script>window.__BASE=' + JSON.stringify(base) + ';window.__VER=' + JSON.stringify(version) + ';window.__URG=' + readUrgent() + ';</script><script>' + guardJs + '</script>'
      // Функція-замінник, а не рядок: у коді анімації може бути "$", який replace трактує спеціально.
      return html.replace('</head>', () => (overlayJs ? '<script>' + overlayJs + '</script>' : '') + guard + '</head>')
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ version, urgent: readUrgent() })
      })
    }
  }
}

// Під-шлях (напр. /junoadmin/) — VITE_BASE; за замовчуванням '/' (без змін).
const BASE = process.env.VITE_BASE || '/'

// Словник перекладів (src/i18n/dict.json: { "<uk>": { en, pl, … } }) — окремим чанком на кожну мову:
// i18n-dict-<мова>.js містить лише рядки цієї мови. Раніше одним файлом ішли всі мови разом.
function i18nDictSplit() {
  const PREFIX = 'virtual:i18n-dict/'
  return {
    name: 'juno-i18n-dict-split',
    resolveId(id) { return id.startsWith(PREFIX) ? '\0i18n-dict-' + id.slice(PREFIX.length) + '.js' : null },
    load(id) {
      const m = /^\0i18n-dict-([a-z]+)\.js$/.exec(id)
      if (!m) return null
      const file = resolve(__dirname, 'src/i18n/dict.json')
      this.addWatchFile(file)
      const all = JSON.parse(readFileSync(file, 'utf8'))
      const out = {}
      for (const [k, v] of Object.entries(all)) if (v && v[m[1]]) out[k] = { [m[1]]: v[m[1]] }
      return 'export default ' + JSON.stringify(out)
    },
  }
}

export default defineConfig({
  base: BASE,
  resolve: {
    // Режим лише читання при простроченій підписці — див. src/firebaseDbGuard.js
    alias: [{ find: /^firebase\/database$/, replacement: resolve(__dirname, 'src/firebaseDbGuard.js') }],
  },
  plugins: [
    react(),
    i18nDictSplit(),
    versionGuard(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icon-192.png', 'icon-512.png'],
      manifest: {
        name: 'Juno',
        short_name: 'Juno',
        description: 'Адмінпанель майстра Juno',
        theme_color: '#0f0f14',
        background_color: '#0f0f14',
        display: 'standalone',
        orientation: 'portrait',
        lang: 'uk',
        start_url: BASE,
        scope: BASE,
        icons: [
          { src: BASE + 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: BASE + 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: BASE + 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
        ]
      },
      workbox: {
        cleanupOutdatedCaches: true,
        // Новий SW чекає, доки src/updateGuard.inline.js увімкне його в тиху мить: до того відкрита сторінка
        // бере свої старі файли з кешу. clientsClaim — щоб після ввімкнення він одразу взяв контроль.
        skipWaiting: false,
        clientsClaim: true,
        globPatterns: ['**/*.{js,css,html,svg,png,ico}'],
        // Невикористані великі картинки не завантажуємо заздалегідь при встановленні застосунку
        globIgnores: ['**/*i18n-dict-*.js', '**/coffee-bg.png', '**/logo.png'],
        // Serve navigations network-first so an online client always gets the
        // freshest index.html (and thus the freshest bundle) through the SW,
        // instead of an indefinitely stale precached shell.
        // Без navigateFallback: його відповідь із кешу ламала відкриття, якщо кеш стерли під час оновлення (ERR_FAILED).
        // Відкриття сторінок веде правило html-navigations нижче (null — інакше плагін ставить index.html сам).
        navigateFallback: null,
        runtimeCaching: [
          {
            // Словник мови вантажиться лише тим, хто її обрав, і кешується після першого разу
            urlPattern: /\/assets\/_?i18n-dict-[^/]+\.js$/,
            handler: 'CacheFirst',
            options: { cacheName: 'i18n-dict', expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 60 } }
          },
          {
            // Відкриття сторінки: з мережі (свіжа версія), без мережі за 5 с — збережена копія; якщо й її нема —
            // збережений застосунок. Порожньої помилки браузера («Немає зв'язку із сайтом») SW не віддає ніколи.
            urlPattern: ({ request, url }) => request.mode === 'navigate' && !/\/legal\//.test(url.pathname),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'html-navigations',
              networkTimeoutSeconds: 5,
              plugins: [{
                handlerDidError: async () => (await caches.match(self.registration.scope + 'index.html', { ignoreSearch: true }))
                  || fetch(self.registration.scope, { cache: 'reload' }).catch(() => Response.redirect(self.registration.scope, 302)),
              }],
            }
          },
          {
            urlPattern: /^https:\/\/firebasestorage\.googleapis\.com/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'firebase-storage',
              expiration: { maxEntries: 50, maxAgeSeconds: 60 * 60 * 24 * 7 }
            }
          }
        ]
      }
    })
  ],
  server: {
    port: 5174,
    host: true
  }
})
