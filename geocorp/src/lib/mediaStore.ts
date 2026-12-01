/**
 * Photo bytes outside the registry JSON.
 *
 * The registry value (localStorage / the project profile) only holds small
 * text, so the number of photos per company is not limited by browser storage
 * quotas or the profile's per-value cap. Two backends:
 *
 * - Project-volume mode: the injected `window.__GEOCORP_MEDIA__` API writes
 *   into the volume's SQLite media table (device files), then mirrors each
 *   image best-effort into IndexedDB so a standalone session can still show it.
 * - Browser-only mode: IndexedDB (`geocorp-media-v1`), which is far larger
 *   than localStorage and independent of the registry's quota.
 *
 * Persisted records store `geocorp-media://<id>` references; the store
 * hydrates them back to data URLs after load and tracks which ids are safely
 * on disk so saves can keep writing references.
 */
import type { AttachedFile } from './types'

export const MEDIA_REF_PREFIX = 'geocorp-media://'
export const mediaRef = (id: string): string => `${MEDIA_REF_PREFIX}${id}`
/** The media id inside a persisted reference, or null when src is not one. */
export const mediaRefId = (src: string): string | null =>
  src.startsWith(MEDIA_REF_PREFIX) ? src.slice(MEDIA_REF_PREFIX.length) : null

type VolumeMedia = {
  put: (id: string, dataUrl: string) => Promise<void>
  get: (id: string) => Promise<string | null>
  remove: (id: string) => Promise<void>
}

const volumeMedia = (): VolumeMedia | null => {
  const api = (globalThis as { __GEOCORP_MEDIA__?: Partial<VolumeMedia> }).__GEOCORP_MEDIA__
  return api && typeof api.put === 'function' && typeof api.get === 'function' ? api as VolumeMedia : null
}

const DB_NAME = 'geocorp-media-v1'
const STORE = 'photos'
let dbPromise: Promise<IDBDatabase> | null = null

function openMediaDb(): Promise<IDBDatabase> {
  let pending = dbPromise
  if (!pending) {
    pending = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return }
      const request = indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' })
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => { db.close(); dbPromise = null }
        resolve(db)
      }
      request.onerror = () => { reject(request.error || new Error('Browser database unavailable')) }
      request.onblocked = () => { reject(new Error('Browser database blocked')) }
    }).catch((error) => { dbPromise = null; throw error })
    dbPromise = pending
  }
  return pending
}

function idbWrite(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<void> {
  return openMediaDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    run(tx.objectStore(STORE))
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error || new Error('Media database write failed'))
    tx.onabort = () => reject(tx.error || new Error('Media database write failed'))
  }))
}

const idbPut = (id: string, dataUrl: string) => idbWrite('readwrite', (store) => store.put({ id, dataUrl }))

function idbGet(id: string): Promise<string | null> {
  return openMediaDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const request = tx.objectStore(STORE).get(id)
    request.onsuccess = () => {
      const row = request.result as { dataUrl?: unknown } | undefined
      resolve(typeof row?.dataUrl === 'string' ? row.dataUrl : null)
    }
    request.onerror = () => reject(request.error || new Error('Media database read failed'))
  }))
}

const idbRemove = (id: string) => idbWrite('readwrite', (store) => store.delete(id))

/** Ids whose bytes are confirmed in a media store (safe to persist as references). */
const tracked = new Set<string>()
const inFlight = new Map<string, Promise<boolean>>()

export const isMediaStored = (id: string): boolean => tracked.has(id)
/** Mark an id as stored without writing (used after resolving a reference on load). */
export const trackMedia = (id: string): void => { tracked.add(id) }

/**
 * Store photo bytes ahead of the registry write. Returns false when the bytes
 * are not in a media store — the caller must keep the inline data URL so the
 * save still works (small registries behave exactly as before).
 */
export function rememberMedia(file: Pick<AttachedFile, 'id' | 'src'>): Promise<boolean> {
  if (!file.src.startsWith('data:')) return Promise.resolve(false)
  if (tracked.has(file.id)) return Promise.resolve(true)
  const pending = inFlight.get(file.id)
  if (pending) return pending
  const task = (async () => {
    const volume = volumeMedia()
    if (volume) {
      // The volume write must succeed; the browser copy is best-effort.
      await volume.put(file.id, file.src)
      tracked.add(file.id)
      try { await idbPut(file.id, file.src) } catch { /* volume remains authoritative */ }
      return true
    }
    await idbPut(file.id, file.src)
    tracked.add(file.id)
    return true
  })().catch(() => false).finally(() => { inFlight.delete(file.id) })
  inFlight.set(file.id, task)
  return task
}

/** Resolve stored bytes for a reference id; null when unavailable. */
export async function getMedia(id: string): Promise<string | null> {
  const volume = volumeMedia()
  if (volume) {
    try {
      const fromVolume = await volume.get(id)
      if (fromVolume) return fromVolume
    } catch { /* fall back to the browser copy */ }
  }
  try { return await idbGet(id) } catch { return null }
}

/** Best-effort removal from every backend. */
export async function removeMedia(id: string): Promise<void> {
  tracked.delete(id)
  const volume = volumeMedia()
  if (volume) { try { await volume.remove(id) } catch { /* best effort */ } }
  try { await idbRemove(id) } catch { /* best effort */ }
}

/** After a successful save, drop bytes no record references any more. */
export function releaseUnusedMedia(referenced: ReadonlySet<string>): void {
  for (const id of [...tracked]) if (!referenced.has(id)) void removeMedia(id)
}

/** Every photo/logo id referenced across the in-memory registry. */
export function referencedMediaIds(companies: { photos: AttachedFile[]; logo?: AttachedFile | null }[]): Set<string> {
  const ids = new Set<string>()
  for (const company of companies) {
    for (const photo of company.photos) ids.add(photo.id)
    if (company.logo) ids.add(company.logo.id)
  }
  return ids
}
