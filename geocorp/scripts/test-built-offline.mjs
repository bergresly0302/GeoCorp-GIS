// Simulate install then a network-free restart against the actual production
// service worker and emitted files. This is not a substitute for a browser test.
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import vm from 'node:vm'

const root = 'dist'
async function files(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  return (await Promise.all(entries.map((e) => e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]))).flat()
}
const emitted = (await files(root)).filter((f) => relative(root, f) !== 'sw.js').map((f) => '/' + relative(root, f))
const handlers = new Map()
const data = new Map()
const origin = 'https://offline.example'
let online = true
const diskFetch = async (input) => {
  if (!online) throw new Error('offline')
  const pathname = new URL(typeof input === 'string' ? input : input.url, origin).pathname
  const path = pathname === '/' ? '/index.html' : pathname
  try { return new Response(await readFile(join(root, path.slice(1))), { status: 200 }) }
  catch { return new Response('not found', { status: 404 }) }
}
const cache = {
  addAll: async (urls) => {
    for (const url of urls) {
      const response = await diskFetch(url)
      assert.equal(response.status, 200, `precache missing ${url}`)
      data.set(url, response)
    }
  },
  match: async (request) => {
    const pathname = typeof request === 'string' ? request : new URL(request.url).pathname
    return data.get(pathname)?.clone()
  },
  put: async (request, response) => data.set(new URL(request.url).pathname, response),
}
const caches = { open: async () => cache, keys: async () => [], delete: async () => true }
const self = { location: { origin }, clients: { claim: async () => {} }, skipWaiting: async () => {}, addEventListener: (event, handler) => handlers.set(event, handler) }
const worker = await readFile(join(root, 'sw.js'), 'utf8')
assert.match(worker, /geocorp-shell-[a-f0-9]{16}/)
vm.runInNewContext(worker, { self, caches, fetch: diskFetch, URL, Response, Promise })
let install
handlers.get('install')({ waitUntil: (p) => { install = p } })
await install
for (const path of emitted) assert.ok(data.has(path), `unprecached output: ${path}`)
online = false
async function request(path, mode = 'cors') {
  let result
  handlers.get('fetch')({ request: { method: 'GET', url: origin + path, mode }, respondWith: (p) => { result = p } })
  return result
}
assert.equal((await request('/map', 'navigate')).status, 200)
for (const path of emitted) assert.equal((await request(path)).status, 200, `offline request failed: ${path}`)
assert.equal((await request('/not-shipped.js')).type, 'error')
console.log(`Production offline shell simulation passed for ${emitted.length} assets.`)
