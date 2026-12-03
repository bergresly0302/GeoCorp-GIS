import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const handlers = new Map()
const stored = new Map([['/index.html', new Response('<html>offline</html>', { status: 200, headers: { 'Content-Type': 'text/html' } })]])
const deleted = []
const writes = []
const caches = {
  match: async (request) => stored.get(typeof request === 'string' ? request : new URL(request.url).pathname),
  open: async () => ({ addAll: async () => {}, match: async (request) => stored.get(typeof request === 'string' ? request : new URL(request.url).pathname), put: async (request, response) => { writes.push(new URL(request.url).pathname); stored.set(new URL(request.url).pathname, response) } }),
  keys: async () => ['geocorp-shell-v2', 'geocorp-shell-v4', 'unrelated-app-cache'],
  delete: async (key) => { deleted.push(key); return true },
}
let network = async () => { throw new Error('offline') }
const self = { location: { origin: 'https://example.test' }, clients: { claim: async () => {} }, skipWaiting: async () => {}, addEventListener: (event, handler) => handlers.set(event, handler) }
vm.runInNewContext(readFileSync('public/sw.js', 'utf8'), { self, caches, fetch: (...args) => network(...args), URL, Response, Promise })
let pending
handlers.get('activate')({ waitUntil: (p) => { pending = p } })
await pending
assert.deepEqual(deleted, ['geocorp-shell-v2'])
const request = async (path, mode = 'cors') => {
  let response
  handlers.get('fetch')({ request: { method: 'GET', url: `https://example.test${path}`, mode }, respondWith: (p) => { response = p } })
  return response
}
assert.equal(await request('/api/profile/records'), undefined, 'project profile API never uses the cache')
assert.equal((await request('/missing.js')).type, 'error', 'missing binary resources must not receive the HTML shell')
assert.match(await (await request('/offline-route', 'navigate')).text(), /offline/)
network = async () => new Response('module', { status: 200 })
assert.equal(await (await request('/module.js')).text(), 'module')
assert.deepEqual(writes, ['/module.js'])
network = async () => new Response('not found', { status: 404 })
assert.equal((await request('/missing-404')).status, 404)
assert.deepEqual(writes, ['/module.js'], 'failed responses must not be cached')
console.log('Service worker offline fallback and cache isolation checks passed.')
