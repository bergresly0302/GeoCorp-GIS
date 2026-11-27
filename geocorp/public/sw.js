/**
 * Offline shell for the web (PWA) build. The sample raster and SQLite WASM are
 * precached; other app resources are cached as visited. A first launch with no
 * network is not guaranteed: install and open the needed screens while online.
 */
const CACHE = 'geocorp-shell-v4'
const SHELL = [
  '/', '/index.html', '/icon.svg', '/manifest.webmanifest',
  '/sql-wasm.wasm', '/offline-demo/israel-tel-aviv-sample.mbtiles',
  '/offline-demo/eilat-satellite-terrain.mbtiles',
]

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('geocorp-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return
  event.respondWith(
    caches.match(request).then((hit) => {
      if (hit) return hit
      return fetch(request)
        .then(async (res) => {
          if (res.ok) {
            try { await (await caches.open(CACHE)).put(request, res.clone()) } catch { /* storage unavailable */ }
          }
          return res
        })
        .catch(() => request.mode === 'navigate'
          ? caches.match('/index.html').then((r) => r || Response.error())
          : Response.error())
    }),
  )
})
