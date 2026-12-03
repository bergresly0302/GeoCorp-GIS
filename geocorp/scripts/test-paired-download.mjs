import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import 'fake-indexeddb/auto'
import ts from 'typescript'
import initSqlJs from 'sql.js'

const SQL = await initSqlJs()
const sample = new SQL.Database(readFileSync('public/offline-demo/eilat-satellite-terrain.mbtiles'))
const image = (table) => sample.exec(`SELECT tile_data FROM ${table} WHERE zoom_level=8 AND tile_column=152 AND tile_row=150`)[0].values[0][0]
const jpg = image('tiles')
const png = image('geocorp_terrain_tiles')
sample.close()

const source = readFileSync('src/lib/rasterLayers.ts', 'utf8')
const blobDatabaseUrl = pathToFileURL(resolve('src/lib/blobDatabase.js')).href
let js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
js = js.replace("'./blobDatabase.js'", JSON.stringify(blobDatabaseUrl))
js = js.replace("'./rasterFileStore'", JSON.stringify(`data:text/javascript;base64,${Buffer.from(ts.transpileModule(readFileSync('src/lib/rasterFileStore.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText).toString('base64')}`))
js = js.replace("import('sql.js')", `import(${JSON.stringify(pathToFileURL(resolve('node_modules/sql.js/dist/sql-wasm.js')).href)})`)
js = js.replace("'/sql-wasm.wasm'", JSON.stringify(resolve('node_modules/sql.js/dist/sql-wasm.wasm')))
globalThis.window = new EventTarget()
const storage = new Map()
globalThis.localStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) }
globalThis.createImageBitmap = async () => ({ width: 256, height: 256, close() {} })
let failTerrain = false
let invalidTile = false
let transientTerrainFailures = 0
const seen = []
globalThis.fetch = async (url, options) => {
  seen.push([url, options])
  if (failTerrain && url.includes('/terrain/')) return new Response('', { status: 403 })
  if (transientTerrainFailures > 0 && url.includes('/terrain/')) { transientTerrainFailures--; throw new TypeError('network interrupted') }
  if (invalidTile) return new Response('<html>not an image</html>', { status: 200 })
  return new Response(url.includes('/terrain/') ? png : jpg, { status: 200 })
}
const { configureBlobDatabaseWasm } = await import(blobDatabaseUrl)
configureBlobDatabaseWasm(readFileSync('node_modules/@journeyapps/wa-sqlite/dist/wa-sqlite-async.wasm'))
const m = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`)
const request = {
  name: 'Test region', bounds: [34.7, 31.8, 34.8, 31.9], zMin: 0, zMax: 0,
  satelliteUrl: 'https://authorized.example/satellite/{z}/{x}/{y}?key=transient-test-secret',
  terrainUrl: 'https://authorized.example/terrain/{z}/{x}/{y}',
  satelliteAttribution: 'Satellite credit', terrainAttribution: 'Terrain credit', rightsConfirmed: true,
}
assert.equal(m.validateRegion(request.bounds, 0, 0), true)
assert.equal(m.validateRegion([170, -10, -170, 10], 0, 0), false)
assert.equal(m.validateRegion([-180, -90, 180, 90], 0, 0), false)
assert.equal(m.validateRegion(request.bounds, 2, 1), false)
assert.equal(m.countRegionTiles({ bounds: [-180, -85.05112878, 180, 85.05112878], zMin: 0, zMax: 2 }), 21)
assert.equal(m.regionTileList({ bounds: [-180, -85.05112878, 180, 85.05112878], zMin: 0, zMax: 2 }).length, 21)
await assert.rejects(m.downloadPairedRegion({ ...request, rightsConfirmed: false }, () => {}), /Confirm offline/)
await assert.rejects(m.downloadPairedRegion({ ...request, satelliteUrl: 'https://x.example/a' }, () => {}), /templates/)
await assert.rejects(m.downloadPairedRegion({ ...request, satelliteUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png' }, () => {}), /restricted/)
await assert.rejects(m.downloadPairedRegion({ ...request, satelliteUrl: 'https://maps.googleapis.com/{z}/{x}/{y}' }, () => {}), /restricted/)
await assert.rejects(m.downloadPairedRegion({ ...request, bounds: [-180, -85, 180, 85], zMax: 7 }, () => {}), /limit/)
const progress = []
transientTerrainFailures = 1
const satellite = await m.downloadPairedRegion(request, (done, total) => progress.push([done, total]))
assert.deepEqual(progress, [[1, 2], [2, 2]])
assert.equal(seen.length, 3)
assert.equal(seen.filter(([url]) => url.includes('/satellite/')).length, 1, 'completed tiles are not re-downloaded during transient retry')
assert.equal(seen[0][1].credentials, 'omit')
const layers = await m.listLayers()
const terrain = layers.find((l) => l.packageId === satellite.packageId && l.kind === 'terrain')
assert.ok(terrain)
assert.equal(m.pickLayerForKind(layers, 'terrain', satellite)?.id, terrain.id)
assert.equal(m.pickLayerForKind(layers, 'satellite', terrain)?.id, satellite.id)
assert.deepEqual(await m.getTileBytes(satellite, 0, 0, 0), jpg)
assert.deepEqual(await m.getTileBytes(terrain, 0, 0, 0), png)
const blob = await m.exportRasterPackage(terrain)
const exported = new Uint8Array(await blob.arrayBuffer())
assert.equal(Buffer.from(exported).includes(Buffer.from('transient-test-secret')), false)
const pack = new SQL.Database(exported)
assert.deepEqual(pack.exec('SELECT tile_data FROM tiles')[0].values[0][0], jpg)
assert.deepEqual(pack.exec('SELECT tile_data FROM geocorp_terrain_tiles')[0].values[0][0], png)
pack.close()
const broken = new SQL.Database(exported)
broken.run('DELETE FROM geocorp_terrain_tiles')
const brokenBytes = broken.export()
broken.close()
await assert.rejects(m.importMbtiles(new File([brokenBytes], 'broken.mbtiles')), /Invalid or incomplete/)
const imported = await m.importMbtiles(new File([blob], 'pair.mbtiles'))
const importedTerrain = (await m.listLayers()).find((l) => l.packageId === imported.packageId && l.kind === 'terrain')
assert.ok(importedTerrain)
assert.deepEqual(await m.getTileBytes(importedTerrain, 0, 0, 0), png)
// Simulate blocked site storage. A normal import fails clearly before reading;
// only an explicit temporary import remains usable in this document.
const idb = globalThis.indexedDB
const savedStorage = globalThis.localStorage
globalThis.indexedDB = undefined
await assert.rejects(m.importMbtiles({ arrayBuffer: async () => { throw new Error('should not read') } }), /storage is unavailable or blocked/i)
const temporary = await m.importMbtiles(new File([blob], 'temporary.mbtiles'), { temporary: true })
assert.equal(temporary.temporary, true)
const tempViews = (await m.listLayers()).filter((l) => l.packageId === temporary.packageId)
assert.equal(tempViews.length, 2)
assert.ok(tempViews.every((l) => l.temporary), 'both paired views are marked temporary')
assert.deepEqual(await m.getTileBytes(tempViews.find((l) => l.kind === 'terrain'), 0, 0, 0), png)
assert.equal((await m.exportRasterPackage(temporary)).size, blob.size)
globalThis.localStorage = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') }, removeItem() { throw new Error('blocked') } }
m.setActiveRasterId(temporary.id, 'satellite')
assert.equal(m.getActiveRasterId(), temporary.id, 'temporary background works without localStorage')
assert.equal(m.setBackgroundSource('terrain', tempViews.find((l) => l.kind === 'terrain').id), false)
assert.equal(m.pickLayerForKind(tempViews, 'terrain').id, tempViews.find((l) => l.kind === 'terrain').id)
await m.removeLayer(temporary.id)
assert.equal(m.getActiveRasterId(), null)
assert.equal((await m.listLayers()).some((l) => l.packageId === temporary.packageId), false)
globalThis.indexedDB = idb
globalThis.localStorage = savedStorage
m.setActiveRasterId(null)
m.setBackgroundSource('terrain', null)
assert.equal((await m.listLayers()).some((l) => l.id === temporary.id), false, 'temporary imports never appear in persistent storage')
const oldPut = IDBObjectStore.prototype.put
try {
  IDBObjectStore.prototype.put = function () { throw new DOMException('Quota exceeded', 'QuotaExceededError') }
  await assert.rejects(m.importMbtiles(new File([blob], 'quota.mbtiles')), (error) => error instanceof m.RasterStorageError && /storage quota/i.test(error.message))
} finally { IDBObjectStore.prototype.put = oldPut }
assert.equal((await m.listLayers()).some((l) => l.name === 'quota'), false, 'failed storage does not leave a partial imported layer')
m.setBackgroundSource('satellite', imported.id)
m.setBackgroundSource('terrain', importedTerrain.id)
assert.deepEqual(m.getBackgroundSources(), { satellite: imported.id, terrain: importedTerrain.id })
assert.equal(m.pickLayerForKind(await m.listLayers(), 'satellite', satellite).id, satellite.id, 'active package wins over a legacy assignment')
assert.equal(m.pickLayerForKind(await m.listLayers(), 'terrain', satellite).id, terrain.id)
m.setActiveRasterId(importedTerrain.id, 'terrain')
assert.equal(m.getActiveBackgroundKind(importedTerrain.id), 'terrain')
await m.removeLayer(imported.id)
assert.equal(m.getActiveRasterId(), null)
assert.deepEqual(m.getBackgroundSources(), {}, 'deleting a package clears both assigned views')
assert.equal((await m.listLayers()).some((l) => l.packageId === imported.packageId), false)
m.setActiveRasterId('bundled-eilat-satellite')
await m.removeLayer('bundled-eilat-satellite')
assert.equal(m.getActiveRasterId(), null)
assert.equal((await m.listLayers()).some((l) => l.id === 'bundled-eilat-satellite'), false)
assert.equal((await m.listLayers()).some((l) => l.id === 'bundled-eilat-terrain'), true, 'removing a bundled view retains its sibling')
const regional = new SQL.Database()
regional.run('CREATE TABLE tiles(zoom_level INTEGER,tile_column INTEGER,tile_row INTEGER,tile_data BLOB)')
const regionalInsert = regional.prepare('INSERT INTO tiles VALUES (12,2446,2420,?)')
regionalInsert.run([jpg]); regionalInsert.free()
const regionalBytes = regional.export(); regional.close()
const regionLayer = await m.importMbtiles(new File([regionalBytes], 'regional.mbtiles'))
assert.equal(regionLayer.minZoom, 12, 'missing zoom metadata uses actual tile zooms')
assert.equal(regionLayer.maxZoom, 12)
m.setBackgroundSource('satellite', regionLayer.id)
assert.notEqual(m.pickLayerForKind(await m.listLayers(), 'satellite').id, regionLayer.id, 'unclassified custom imports are not relabelled as satellite sources')
assert.deepEqual(await m.getTileBytes(regionLayer, 12, 2446, (2 ** 12) - 1 - 2420), jpg, 'the unclassified layer still serves its actual tile bytes')
const declaredKey = `geocorp.raster.declared-kind.v1.${regionLayer.id}`
assert.equal(await m.setDeclaredRasterKind(regionLayer.id, 'satellite'), true)
assert.equal(localStorage.getItem(declaredKey), 'satellite')
const classified = await m.getLayer(regionLayer.id)
assert.equal(classified.kind, 'custom', 'the file remains unclassified in its own metadata')
assert.equal(classified.declaredKind, 'satellite')
assert.notEqual(m.pickLayerForKind(await m.listLayers(), 'satellite', classified).id, regionLayer.id, 'legacy declarations do not determine imagery selection')
assert.deepEqual(await m.getTileBytes(classified, 12, 2446, (2 ** 12) - 1 - 2420), jpg)
assert.deepEqual(new Uint8Array(await (await m.exportRasterPackage(classified)).arrayBuffer()), regionalBytes, 'classification never changes source bytes')
const reloaded = await import(`data:text/javascript;base64,${Buffer.from(js + '\n// classification reload').toString('base64')}`)
assert.equal((await reloaded.getLayer(regionLayer.id)).declaredKind, 'satellite', 'declaration survives reload')
const direct = await m.importMbtiles(new File([regionalBytes], 'direct.mbtiles'), { temporary: true })
assert.equal(await m.setDeclaredRasterKind(direct.id, 'terrain'), true)
assert.equal((await m.getLayer(direct.id)).declaredKind, 'terrain')
assert.equal(localStorage.getItem(`geocorp.raster.declared-kind.v1.${direct.id}`), null, 'session layers do not leave persistent declarations')
assert.equal(await m.saveTemporaryRaster(direct.id), true)
assert.equal((await reloaded.getLayer(direct.id)).declaredKind, 'terrain', 'saving a direct layer carries its classification forward')
await m.removeLayer(direct.id)
assert.equal(localStorage.getItem(`geocorp.raster.declared-kind.v1.${direct.id}`), null)

const legacyDb = await new Promise((resolve, reject) => { const req = indexedDB.open('geocorp-raster', 1); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error) })
await new Promise((resolve, reject) => {
  const tx = legacyDb.transaction('layers', 'readwrite')
  const store = tx.objectStore('layers')
  const req = store.get(regionLayer.id)
  req.onsuccess = () => store.put({ ...req.result, minZoom: 0, maxZoom: 18 })
  tx.oncomplete = resolve; tx.onerror = () => reject(tx.error)
})
legacyDb.close()
const regionExtent = await m.getRasterExtent({ ...regionLayer, minZoom: 0, maxZoom: 18 })
assert.equal(regionExtent.minZoom, 12)
assert.ok(regionExtent.bounds[0] > 34 && regionExtent.bounds[2] < 36)
assert.ok(regionExtent.bounds[1] > 30 && regionExtent.bounds[3] < 32, 'TMS tile rows produce WGS84 coverage')
assert.equal((await m.getLayer(regionLayer.id)).maxZoom, 12, 'old incorrect metadata is repaired')
await m.removeLayer(regionLayer.id)
assert.equal(localStorage.getItem(declaredKey), null, 'removing a layer removes its declaration')
const before = (await m.listLayers()).length
const vector = new SQL.Database()
vector.run('CREATE TABLE metadata(name TEXT,value TEXT); CREATE TABLE tiles(zoom_level INTEGER,tile_column INTEGER,tile_row INTEGER,tile_data BLOB)')
vector.run("INSERT INTO metadata VALUES ('minzoom','0'),('maxzoom','0'),('format','pbf')")
const vectorInsert = vector.prepare('INSERT INTO tiles VALUES (0,0,0,?)')
vectorInsert.run([new Uint8Array([0x1f, 0x8b, 0x08, 0x00])]); vectorInsert.free()
const vectorBytes = vector.export(); vector.close()
await assert.rejects(m.importMbtiles(new File([vectorBytes], 'vector.mbtiles')), /vector MBTiles are not supported/)
assert.equal((await m.listLayers()).length, before, 'unsupported vector MBTiles must not be saved')
failTerrain = true
await assert.rejects(m.downloadPairedRegion(request, () => {}), /403/)
assert.equal((await m.listLayers()).length, before, 'failed downloads must not save partial packages')
failTerrain = false
invalidTile = true
await assert.rejects(m.downloadPairedRegion(request, () => {}), /not a supported/)
assert.equal((await m.listLayers()).length, before, 'invalid tiles must not save partial packages')
invalidTile = false
const wrongSize = globalThis.createImageBitmap
globalThis.createImageBitmap = async () => ({ width: 512, height: 512, close() {} })
await assert.rejects(m.downloadPairedRegion(request, () => {}), /256 by 256/)
globalThis.createImageBitmap = wrongSize
const cancelled = new AbortController()
await assert.rejects(m.downloadPairedRegion(request, (done) => { if (done === 1) cancelled.abort() }, cancelled.signal), /cancelled/)
assert.equal((await m.listLayers()).length, before)
await m.removeLayer(satellite.id)
// XYZ-to-TMS must work above the JavaScript 32-bit bitwise range.
const high = new SQL.Database()
high.run('CREATE TABLE metadata(name TEXT,value TEXT); CREATE TABLE tiles(zoom_level INTEGER,tile_column INTEGER,tile_row INTEGER,tile_data BLOB)')
high.run("INSERT INTO metadata VALUES ('minzoom','32'),('maxzoom','32'),('format','jpg')")
const insert = high.prepare('INSERT INTO tiles VALUES (?, ?, ?, ?)')
insert.run([32, 10, 2 ** 32 - 1 - 7, jpg]); insert.free()
const highBytes = high.export(); high.close()
const highLayer = await m.importMbtiles(new File([highBytes], 'high.mbtiles'))
assert.deepEqual(await m.getTileBytes(highLayer, 32, 10, 7), jpg)
await m.removeLayer(highLayer.id)
console.log('Paired download, preservation, switching, export, import, failure, cancellation and high-zoom TMS checks passed.')
