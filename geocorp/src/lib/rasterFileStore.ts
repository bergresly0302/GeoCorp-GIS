/** Alternative origin-private file storage for raster archives when IndexedDB
 * rejects a large Blob. Metadata is written last, so incomplete copies are never
 * listed as saved maps. Both stores are still subject to browser quota/policy. */
const ROOT = 'geocorp-raster-files-v1'

type StoredFile = { id: string; data: Blob; storageBackend?: 'indexeddb' | 'opfs' }
type DirectoryWithValues = FileSystemDirectoryHandle & { values(): AsyncIterableIterator<FileSystemHandle> }

const root = async (create: boolean): Promise<FileSystemDirectoryHandle | null> => {
  if (!navigator.storage?.getDirectory) return null
  try {
    const origin = await navigator.storage.getDirectory()
    return await origin.getDirectoryHandle(ROOT, { create })
  } catch (error) {
    if (!create && error instanceof DOMException && error.name === 'NotFoundError') return null
    throw error
  }
}

export async function hasRasterFileStore(): Promise<boolean> {
  try { return Boolean(await root(true)) } catch { return false }
}

export async function saveRasterFile<T extends StoredFile>(record: T, signal?: AbortSignal): Promise<void> {
  const parent = await root(true)
  if (!parent || typeof (parent as DirectoryWithValues).values !== 'function') throw new Error('File storage unavailable')
  const dir = await parent.getDirectoryHandle(record.id, { create: true })
  const updating = record.storageBackend === 'opfs'
  try {
    if (!updating) {
      const file = await dir.getFileHandle('archive.mbtiles', { create: true })
      const writer = await file.createWritable()
      await record.data.stream().pipeTo(writer, { signal })
    }
    const { data: _data, ...metadata } = record
    const manifest = await dir.getFileHandle('metadata.json', { create: true })
    const writer = await manifest.createWritable()
    try {
      if (signal?.aborted) throw new Error('Download cancelled')
      await writer.write(JSON.stringify({ ...metadata, storageBackend: 'opfs' }))
      if (signal?.aborted) throw new Error('Download cancelled')
      await writer.close()
    } catch (error) { await writer.abort().catch(() => {}); throw error }
  } catch (error) {
    // A new directory is not considered committed until its metadata is closed.
    if (!updating) await parent.removeEntry(record.id, { recursive: true }).catch(() => {})
    throw error
  }
}

export async function readRasterFile<T extends StoredFile>(id: string): Promise<T | null> {
  try {
    const parent = await root(false)
    if (!parent) return null
    const dir = await parent.getDirectoryHandle(id)
    const meta = JSON.parse(await (await (await dir.getFileHandle('metadata.json')).getFile()).text())
    if (meta?.id !== id || meta?.storageBackend !== 'opfs') return null
    const data = await (await dir.getFileHandle('archive.mbtiles')).getFile()
    return { ...meta, data } as T
  } catch { return null }
}

export async function listRasterFiles<T extends StoredFile>(): Promise<T[]> {
  try {
    const parent = await root(false)
    if (!parent) return []
    const found: T[] = []
    for await (const entry of (parent as DirectoryWithValues).values()) {
      if (entry.kind === 'directory') {
        const record = await readRasterFile<T>(entry.name)
        if (record) found.push(record)
      }
    }
    return found
  } catch { return [] }
}

export async function deleteRasterFile(id: string): Promise<void> {
  const parent = await root(false)
  if (!parent) throw new Error('File storage unavailable')
  await parent.removeEntry(id, { recursive: true })
}
