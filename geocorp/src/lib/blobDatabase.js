// Read-only SQLite over Blob.slice(). SQLite only loads requested pages, not the
// entire MBTiles archive. A separate Asyncify instance serializes each archive's
// queries, so concurrent tile requests cannot overlap a suspended WASM call.
import SQLiteFactory from '@journeyapps/wa-sqlite/dist/wa-sqlite-async.mjs'
import * as SQLite from '@journeyapps/wa-sqlite/src/sqlite-api.js'
import * as VFS from '@journeyapps/wa-sqlite/src/VFS.js'
import { FacadeVFS } from '@journeyapps/wa-sqlite/src/FacadeVFS.js'

let testWasmBytes
export function configureBlobDatabaseWasm(bytes) { testWasmBytes = bytes }

export async function openBlobDatabase(blob) {
  const module = await SQLiteFactory(testWasmBytes ? { wasmBinary: testWasmBytes } : {})
  const sqlite = SQLite.Factory(module)
  class BlobVFS extends FacadeVFS {
    constructor() { super('geocorp-blob', module); this.openFiles = new Set() }
    jOpen(name, id, _flags, out) {
      if (!name?.endsWith('/map')) return VFS.SQLITE_CANTOPEN
      this.openFiles.add(id); out.setInt32(0, VFS.SQLITE_OPEN_READONLY, true); return VFS.SQLITE_OK
    }
    jClose(id) { this.openFiles.delete(id); return VFS.SQLITE_OK }
    async jRead(id, buffer, offset) {
      if (!this.openFiles.has(id)) return VFS.SQLITE_IOERR_READ
      try {
        const bytes = new Uint8Array(await blob.slice(offset, offset + buffer.length).arrayBuffer())
        buffer.set(bytes)
        if (bytes.length < buffer.length) { buffer.fill(0, bytes.length); return VFS.SQLITE_IOERR_SHORT_READ }
        return VFS.SQLITE_OK
      } catch { return VFS.SQLITE_IOERR_READ }
    }
    jFileSize(id, out) { if (!this.openFiles.has(id)) return VFS.SQLITE_IOERR; out.setBigInt64(0, BigInt(blob.size), true); return VFS.SQLITE_OK }
    jAccess(name, _flags, out) { out.setInt32(0, name?.endsWith('/map') ? 1 : 0, true); return VFS.SQLITE_OK }
    jDeviceCharacteristics() { return VFS.SQLITE_IOCAP_IMMUTABLE }
  }
  const vfs = new BlobVFS()
  sqlite.vfs_register(vfs, true)
  const handle = await sqlite.open_v2('/map', SQLite.SQLITE_OPEN_READONLY, 'geocorp-blob')
  let queue = Promise.resolve()
  let closing = false
  return {
    query(sql, bindings = []) {
      if (closing) return Promise.reject(new Error('Database is closed'))
      const task = queue.then(async () => {
        const values = []
        for await (const stmt of sqlite.statements(handle, sql)) {
          if (bindings.length) sqlite.bind_collection(stmt, bindings)
          while (await sqlite.step(stmt) === SQLite.SQLITE_ROW) values.push(sqlite.row(stmt))
        }
        return values
      })
      queue = task.catch(() => {})
      return task
    },
    async close() {
      if (closing) return
      closing = true
      await queue
      await sqlite.close(handle)
    },
  }
}
