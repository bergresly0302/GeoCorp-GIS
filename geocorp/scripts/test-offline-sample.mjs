import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import initSqlJs from 'sql.js'

const file = 'public/offline-demo/eilat-satellite-terrain.mbtiles'
const bytes = readFileSync(file)
const SQL = await initSqlJs()
const db = new SQL.Database(bytes)
assert.equal(db.exec('PRAGMA integrity_check')[0].values[0][0], 'ok')
for (const table of ['tiles', 'geocorp_terrain_tiles']) {
  assert.equal(db.exec(`SELECT COUNT(*) FROM ${table}`)[0].values[0][0], 68)
  const levels = db.exec(`SELECT zoom_level, COUNT(*) FROM ${table} GROUP BY zoom_level ORDER BY zoom_level`)[0].values
  assert.deepEqual(levels.map(([z]) => z), [0, 1, 2, 3, 4, 5, 6, 7, 8])
}
assert.equal(db.exec('SELECT COUNT(*) FROM geocorp_layers')[0].values[0][0], 2)
db.close()

// Exercise the real layer reader against the bundled file, including TMS row
// conversion, shared SQLite connection and the fixed second-table selection.
const source = readFileSync('src/lib/rasterLayers.ts', 'utf8')
let js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const blobDatabaseUrl = pathToFileURL(resolve('src/lib/blobDatabase.js')).href
js = js.replace("'./blobDatabase.js'", JSON.stringify(blobDatabaseUrl))
js = js.replace("'./rasterFileStore'", JSON.stringify(`data:text/javascript;base64,${Buffer.from(ts.transpileModule(readFileSync('src/lib/rasterFileStore.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText).toString('base64')}`))
const { configureBlobDatabaseWasm } = await import(blobDatabaseUrl)
configureBlobDatabaseWasm(readFileSync('node_modules/@journeyapps/wa-sqlite/dist/wa-sqlite-async.wasm'))
js = js.replace("import('sql.js')", `import(${JSON.stringify(pathToFileURL(resolve('node_modules/sql.js/dist/sql-wasm.js')).href)})`)
js = js.replace("'/sql-wasm.wasm'", JSON.stringify(resolve('node_modules/sql.js/dist/sql-wasm.wasm')))
let fetchCount = 0
globalThis.fetch = async (url) => {
  assert.equal(url, '/offline-demo/eilat-satellite-terrain.mbtiles')
  fetchCount++
  return { ok: true, blob: async () => new Blob([bytes]) }
}
const { bundledLayers, getTileBytes } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`)
const layers = bundledLayers()
const satellite = layers.find((l) => l.id === 'bundled-eilat-satellite')
const terrain = layers.find((l) => l.id === 'bundled-eilat-terrain')
assert.ok(satellite && terrain)
const satTile = await getTileBytes(satellite, 8, 152, 105)
const terrainTile = await getTileBytes(terrain, 8, 152, 105)
assert.deepEqual([...satTile.slice(0, 3)], [0xff, 0xd8, 0xff])
assert.deepEqual([...terrainTile.slice(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
assert.equal(fetchCount, 1, 'both views should share the downloaded database')
assert.equal(await getTileBytes(terrain, 8, 0, 0), null)
console.log('Offline Eilat satellite and terrain package checks passed.')
