// Node simulation of the origin-private file system; not a real-browser test.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { File } from 'node:buffer'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import 'fake-indexeddb/auto'

let failArchive = false
class FileHandle {
  kind = 'file'
  constructor(name) { this.name = name; this.data = new Blob([]) }
  async getFile() { return this.data }
  async createWritable() {
    const chunks = []
    const handle = this
    const stream = new WritableStream({
      write(chunk) {
        if (failArchive && handle.name === 'archive.mbtiles') throw new DOMException('quota', 'QuotaExceededError')
        chunks.push(chunk)
      },
      close() { handle.data = new Blob(chunks) },
    })
    // The real FileSystemWritableFileStream also has convenience write/close methods.
    stream.write = async (chunk) => { if (failArchive && handle.name === 'archive.mbtiles') throw new Error('quota'); chunks.push(chunk) }
    stream.close = async () => { handle.data = new Blob(chunks) }
    return stream
  }
}
class Directory {
  kind = 'directory'
  entries = new Map()
  constructor(name) { this.name = name }
  getDirectoryHandle(name, options = {}) { return this.get(name, options, 'directory') }
  getFileHandle(name, options = {}) { return this.get(name, options, 'file') }
  async get(name, { create = false }, kind) {
    let item = this.entries.get(name)
    if (!item && create) { item = kind === 'file' ? new FileHandle(name) : new Directory(name); this.entries.set(name, item) }
    if (!item) throw new DOMException('missing', 'NotFoundError')
    if (item.kind !== kind) throw new DOMException('type', 'TypeMismatchError')
    return item
  }
  async removeEntry(name) { if (!this.entries.delete(name)) throw new DOMException('missing', 'NotFoundError') }
  async *values() { yield* this.entries.values() }
}
const origin = new Directory('origin')
let persistRequests = 0
Object.defineProperty(globalThis.navigator, 'storage', { configurable: true, value: { getDirectory: async () => origin, persist: async () => { persistRequests++; return false } } })
globalThis.window = new EventTarget()
const local = new Map()
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, String(v)), removeItem: (k) => local.delete(k) }
globalThis.createImageBitmap = async () => ({ width: 256, height: 256, close() {} })
const blobDatabaseUrl = pathToFileURL(resolve('src/lib/blobDatabase.js')).href
const { configureBlobDatabaseWasm } = await import(blobDatabaseUrl)
configureBlobDatabaseWasm(readFileSync('node_modules/@journeyapps/wa-sqlite/dist/wa-sqlite-async.wasm'))
const transpile = (p) => ts.transpileModule(readFileSync(p, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const fileStoreUrl = `data:text/javascript;base64,${Buffer.from(transpile('src/lib/rasterFileStore.ts')).toString('base64')}`
let js = transpile('src/lib/rasterLayers.ts')
js = js.replace("'./blobDatabase.js'", JSON.stringify(blobDatabaseUrl)).replace("'./rasterFileStore'", JSON.stringify(fileStoreUrl))
const load = (comment) => import(`data:text/javascript;base64,${Buffer.from(js + `\n// ${comment}`).toString('base64')}`)
const m = await load('first')
const file = new File([readFileSync('public/offline-demo/eilat-satellite-terrain.mbtiles')], 'eilat.mbtiles')
const indexed = globalThis.indexedDB
globalThis.indexedDB = undefined
const saved = await m.importMbtiles(file)
assert.equal(saved.temporary, undefined)
assert.ok(persistRequests > 0)
const reloaded = await load('reload')
const both = (await reloaded.listLayers()).filter((layer) => layer.packageId === saved.id)
assert.equal(both.length, 2, 'both paired views reappear after reload with IDB unavailable')
assert.ok((await reloaded.getTileBytes(both[0], 8, 152, 105))?.length)
assert.ok((await reloaded.getTileBytes(both[1], 8, 152, 105))?.length)
assert.equal((await reloaded.exportRasterPackage(both[1])).size, file.size)
await reloaded.removeLayer(both[1].id)
assert.equal((await reloaded.listLayers()).some((layer) => layer.packageId === saved.id), false)
// Failed writes must not create visible partial maps.
failArchive = true
await assert.rejects(m.importMbtiles(file), m.RasterStorageError)
assert.equal((await m.listLayers()).some((layer) => layer.name.includes('Eilat area')), false)
assert.equal((await origin.getDirectoryHandle('geocorp-raster-files-v1')).entries.size, 0)
failArchive = false
// A prior temporary map can be promoted while retaining its ID and paired views.
const temporary = await m.importMbtiles(file, { temporary: true })
failArchive = true
await assert.rejects(m.saveTemporaryRaster(temporary.id), m.RasterStorageError)
assert.ok((await m.getLayer(temporary.id)).temporary)
failArchive = false
await m.saveTemporaryRaster(temporary.id)
assert.equal((await reloaded.getLayer(temporary.id)).temporary, undefined)
assert.equal((await reloaded.listLayers()).filter((layer) => layer.packageId === temporary.id).length, 2)
await reloaded.removeLayer(temporary.id)
// IndexedDB failures can fall back to file storage even if IDB itself opens.
globalThis.indexedDB = indexed
const oldPut = IDBObjectStore.prototype.put
try {
  IDBObjectStore.prototype.put = () => { throw new DOMException('quota', 'QuotaExceededError') }
  const fallback = await m.importMbtiles(file)
  assert.ok((await reloaded.getLayer(fallback.id)))
  await reloaded.removeLayer(fallback.id)
} finally { IDBObjectStore.prototype.put = oldPut }
console.log('File-storage fallback, reload, paired tiles, export, cleanup and temporary-to-saved promotion passed (simulated OPFS).')
