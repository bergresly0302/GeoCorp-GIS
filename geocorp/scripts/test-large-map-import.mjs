// Integration test: a >1 GiB SQLite archive with one real tile and padding.
// Padding exercises large file offsets/storage, not the performance of a dense tile set.
// The temporary fixture is created under ignored node_modules/.cache and removed.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFile, mkdir, open, readFile, rm, truncate } from 'node:fs/promises'
import { openAsBlob } from 'node:fs'
import { File } from 'node:buffer'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import 'fake-indexeddb/auto'

const directory = resolve('node_modules/.cache')
const fixture = resolve(directory, `large-map-${process.pid}.mbtiles`)
const sparseFixture = resolve(directory, `sparse-map-${process.pid}.mbtiles`)
await mkdir(directory, { recursive: true })
try {
  const python = `import sqlite3,sys
src=sqlite3.connect('public/offline-demo/eilat-satellite-terrain.mbtiles')
tile=src.execute('SELECT tile_data FROM tiles LIMIT 1').fetchone()[0]
src.close()
db=sqlite3.connect(sys.argv[1])
db.executescript('CREATE TABLE tiles(zoom_level INTEGER,tile_column INTEGER,tile_row INTEGER,tile_data BLOB); CREATE TABLE padding(data BLOB);')
db.execute('INSERT INTO tiles VALUES (0,0,0,?)',(tile,))
for _ in range(2): db.execute('INSERT INTO padding VALUES (zeroblob(?))',(512*1024*1024,))
db.commit(); db.close()`
  const created = spawnSync('python3', ['-c', python, fixture], { encoding: 'utf8' })
  assert.equal(created.status, 0, created.stderr)
  globalThis.window = new EventTarget()
  const storage = new Map()
  globalThis.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: (key) => storage.delete(key) }
  globalThis.createImageBitmap = async () => ({ width: 256, height: 256, close() {} })
  const blobDatabaseUrl = pathToFileURL(resolve('src/lib/blobDatabase.js')).href
  let js = ts.transpileModule(await readFile('src/lib/rasterLayers.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  js = js.replace("'./blobDatabase.js'", JSON.stringify(blobDatabaseUrl))
  js = js.replace("'./rasterFileStore'", JSON.stringify(`data:text/javascript;base64,${Buffer.from(ts.transpileModule(await readFile('src/lib/rasterFileStore.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText).toString('base64')}`))
  js = js.replace("import('sql.js')", `import(${JSON.stringify(pathToFileURL(resolve('node_modules/sql.js/dist/sql-wasm.js')).href)})`)
  js = js.replace("'/sql-wasm.wasm'", JSON.stringify(resolve('node_modules/sql.js/dist/sql-wasm.wasm')))
  const { configureBlobDatabaseWasm } = await import(blobDatabaseUrl)
  configureBlobDatabaseWasm(await readFile('node_modules/@journeyapps/wa-sqlite/dist/wa-sqlite-async.wasm'))
  const m = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`)
  await assert.rejects(m.importMbtiles(new File(['not sqlite'], 'invalid.mbtiles')), /unreadable|SQLite|tiles table/i)
  const unreadable = new File([new Uint8Array(4096)], 'unreadable.mbtiles')
  unreadable.slice = () => ({ arrayBuffer: async () => { throw new Error('I/O failure') } })
  await assert.rejects(m.importMbtiles(unreadable), /unreadable|SQLite|tiles table/i)
  const blob = await openAsBlob(fixture)
  const file = new File([blob], 'large.mbtiles', { type: 'application/x-sqlite3' })
  assert.ok(file.size > 1024 * 1024 * 1024)
  let reads = 0, maxRead = 0, totalRead = 0
  const slice = file.slice.bind(file)
  file.arrayBuffer = async () => { throw new Error('full archive read forbidden') }
  file.slice = (start, end, type) => {
    const piece = slice(start, end, type)
    const read = piece.arrayBuffer.bind(piece)
    piece.arrayBuffer = () => { reads++; maxRead = Math.max(maxRead, piece.size); totalRead += piece.size; return read() }
    return piece
  }
  const layer = await m.importMbtiles(file)
  assert.equal(layer.size, file.size)
  assert.ok(reads > 0 && maxRead <= 65536 && totalRead < 5 * 1024 * 1024, `unexpected reads: ${reads}, ${maxRead}, ${totalRead}`)
  assert.ok((await m.listLayers()).some((item) => item.id === layer.id))
  assert.ok((await m.getTileBytes(layer, 0, 0, 0)).length > 0)
  assert.equal((await m.exportRasterPackage(layer)).size, file.size)
  const reloaded = await import(`data:text/javascript;base64,${Buffer.from(js + '\n// second session').toString('base64')}`)
  const loaded = await reloaded.getLayer(layer.id)
  assert.ok(loaded)
  const tiles = await Promise.all(Array.from({ length: 12 }, () => reloaded.getTileBytes(loaded, 0, 0, 0)))
  assert.ok(tiles.every((tile) => tile && tile.length > 0))
  await m.removeLayer(layer.id)
  assert.ok(!(await m.listLayers()).some((item) => item.id === layer.id))
  const idb = globalThis.indexedDB
  globalThis.indexedDB = undefined
  try {
    const temporary = await m.importMbtiles(file, { temporary: true })
    assert.equal(temporary.temporary, true)
    assert.ok((await m.getTileBytes(temporary, 0, 0, 0)).length > 0)
    assert.equal((await m.exportRasterPackage(temporary)).size, file.size)
    await m.removeLayer(temporary.id)
  } finally { globalThis.indexedDB = idb }
  // Logical size test only: sparse trailing bytes do not represent a dense 200 GiB map.
  await copyFile('public/offline-demo/satellite-europe.mbtiles', sparseFixture)
  await truncate(sparseFixture, 201 * 1024 ** 3)
  // Node's openAsBlob truncates the reported size at 1 GiB here, so emulate
  // browser File.slice using bounded fs.read calls; this is not a browser test.
  const handle = await open(sparseFixture, 'r')
  try {
    let sparseReads = 0, sparseMaxRead = 0
    const sparseFile = {
      name: 'sparse-201g.mbtiles', size: 201 * 1024 ** 3,
      arrayBuffer: async () => { throw new Error('full archive read forbidden') },
      slice(start, end) {
        const size = Math.max(0, Math.min(this.size, end) - start)
        sparseReads++; sparseMaxRead = Math.max(sparseMaxRead, size)
        return { async arrayBuffer() { const buffer = new Uint8Array(size); const { bytesRead } = await handle.read(buffer, 0, size, start); return buffer.slice(0, bytesRead).buffer } }
      },
    }
    const sparseLayer = await m.importMbtiles(sparseFile, { temporary: true })
    assert.equal(sparseLayer.size, 201 * 1024 ** 3)
    assert.ok((await m.getTileBytes(sparseLayer, 0, 0, 0)).length > 0)
    assert.ok(sparseReads > 0 && sparseMaxRead <= 65536, 'sparse logical 201 GiB file must be read in bounded slices')
    await m.removeLayer(sparseLayer.id)
    console.log(`Direct-opened and queried an emulated File backed by a sparse 201 GiB logical file; max slice ${sparseMaxRead} bytes. This does not test a dense 201 GiB map or browser behavior.`)
  } finally { await handle.close() }
  console.log(`Imported, reloaded, concurrently read, exported and removed a ${(file.size / 1024 / 1024).toFixed(1)} MiB mostly padded MBTiles archive in persistent and temporary modes. Import read ${totalRead} bytes in slices of at most ${maxRead} bytes.`)
} finally {
  await rm(fixture, { force: true })
  await rm(sparseFixture, { force: true })
}
