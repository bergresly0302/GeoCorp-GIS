/**
 * Production builds replace CACHE and SHELL with a content-versioned list of
 * all shipped assets. Installation succeeds only after all assets are cached.
 * First installation requires connectivity and sufficient browser storage.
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
  const url = new URL(request.url)
  // Local sidecar data is live, read-only and may be hundreds of GB. Never
  // cache it or treat it as available after the sidecar has stopped.
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/sidecar/')) return
  event.respondWith(
    caches.open(CACHE).then((cache) => cache.match(request)).then((hit) => {
      if (hit) return hit
      return fetch(request)
        .then(async (res) => {
          if (res.ok) {
            try { await (await caches.open(CACHE)).put(request, res.clone()) } catch { /* storage unavailable */ }
          }
          return res
        })
        .catch(() => request.mode === 'navigate'
          ? caches.open(CACHE).then((cache) => cache.match('/index.html')).then((r) => r || Response.error())
          : Response.error())
    }),
  )
})
