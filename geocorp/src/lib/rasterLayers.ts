/**
 * Offline raster layer store — satellite and terrain tiles.
 *
 * The map engine uses a Web Mercator (EPSG:3857) slippy grid. Bundled demos
 * and imported JPEG/PNG/WebP raster MBTiles are read by page from a Blob.
 * A bounded paired download uses explicitly authorized provider endpoints;
 * its image bytes are stored together in a device-local package.
 * Downloads require a network; offline startup requires an installed app shell.
 */
import type { SqlJsStatic } from 'sql.js'
import { openBlobDatabase, type BlobDatabase } from './blobDatabase.js'
import { deleteRasterFile, hasRasterFileStore, listRasterFiles, readRasterFile, saveRasterFile } from './rasterFileStore'

/* ------------------------------- Types -------------------------------- */
export type RasterKind = 'satellite' | 'terrain' | 'standard' | 'custom'

export interface RasterLayer {
  id: string
  name: string
  kind: RasterKind
  /** User-declared classification of a single unclassified raster, never inferred or embedded in the file. */
  declaredKind?: BackgroundKind
  /** Where the bytes live: bundled file in the app, or imported/downloaded pack in device-local browser storage. */
  source: 'bundled' | 'mbtiles' | 'sidecar'
  attribution: string
  minZoom: number
  maxZoom: number
  /** lon0,lat0,lon1,lat1 when the pack carries bounds metadata. */
  bounds?: [number, number, number, number]
  center?: [number, number, number]
  /** Bytes of the MBTiles payload (bundled packs: approximate, for display). */
  size: number
  createdAt: string
  builtin: boolean
  /** Session-only imports are not saved and disappear on a page reload. */
  temporary?: boolean
  tileCount?: number
  /** Layer views belonging to the same multi-layer package share this id. */
  packageId?: string
  tileTable?: 'tiles' | 'geocorp_terrain_tiles'
}

const IDB_NAME = 'geocorp-raster'
const IDB_STORE = 'layers'
const ACTIVE_KEY = 'geocorp.raster.active.v1'
const SOURCE_KEY = 'geocorp.raster.background-sources.v1'
const DECLARED_KIND_PREFIX = 'geocorp.raster.declared-kind.v1.'
const ACTIVE_KIND_KEY = 'geocorp.raster.active-background-kind.v1'
export type BackgroundKind = 'satellite' | 'terrain'
export type BackgroundSources = Partial<Record<BackgroundKind, string>>
const REMOVED_BUNDLED_KEY = 'geocorp.raster.removed-bundled.v1'
/** Set the first time the active raster id is set/cleared explicitly — stops the imagery default from re-applying. */
const IMAGERY_AUTO_KEY = 'geocorp.imagery.auto.v1'
export const RASTER_EVENT = 'geocorp:raster'
export const RASTER_REVISION_KEY = 'geocorp.raster.revision.v1'
// Local settings remain usable within this document when browser site storage
// is blocked. They are not shared across tabs and do not survive a reload.
const sessionPreferences = new Map<string, string | null>()
export const readLayerPreference = (key: string): string | null => {
  if (sessionPreferences.has(key)) return sessionPreferences.get(key) ?? null
  try { return localStorage.getItem(key) } catch { return null }
}
export const writeLayerPreference = (key: string, value: string | null): boolean => {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
    sessionPreferences.delete(key)
    return true
  } catch { sessionPreferences.set(key, value); return false }
}
const announceRaster = () => {
  try { localStorage.setItem(RASTER_REVISION_KEY, `${Date.now()}-${Math.random()}`) } catch { /* same-window updates still work */ }
  window.dispatchEvent(new Event(RASTER_EVENT))
}
// A separate safety bound for packages built in memory by the downloader;
// it is not an upload limit.
const MAX_DOWNLOADED_PACKAGE_BYTES = 150 * 1024 * 1024
const TILE_BUDGET = 1500

/* ------------------------- Bundled demo packs ------------------------- */
const BUNDLED: (RasterLayer & { url: string })[] = [
  {
    id: 'bundled-satellite-europe', name: 'Satellite — Europe (z0–6)', kind: 'satellite',
    source: 'bundled', builtin: true, minZoom: 0, maxZoom: 6,
    attribution: 'NASA GIBS · VIIRS SNPP (public domain)',
    bounds: [-12, 36, 33, 71], center: [10.5, 53.5, 4],
    size: 2_293_000, createdAt: '2026-11-25T00:00:00Z', tileCount: 177,
    url: '/offline-demo/satellite-europe.mbtiles',
  },
  {
    id: 'bundled-terrain-europe', name: 'Terrain — Europe (z0–6)', kind: 'terrain',
    source: 'bundled', builtin: true, minZoom: 0, maxZoom: 6,
    attribution: '© OpenTopoMap (CC-BY-SA) · © OpenStreetMap contributors',
    bounds: [-12, 36, 33, 71], center: [10.5, 53.5, 4],
    size: 2_469_888, createdAt: '2026-11-25T00:00:00Z', tileCount: 177,
    url: '/offline-demo/terrain-europe.mbtiles',
  },
  {
    id: 'bundled-nasa-tel-aviv-overview', name: 'NASA Blue Marble — Tel Aviv overview (z0–8)', kind: 'satellite',
    source: 'bundled', builtin: true, minZoom: 0, maxZoom: 8,
    attribution: 'NASA Earth Observatory / NASA GIBS · FreeTiler.com',
    bounds: [32.34375, 30.75127778, 36.5625, 34.30714386], center: [34.78, 32.08, 8],
    size: 942_080, createdAt: '2026-11-26T00:00:00Z', tileCount: 68,
    url: '/offline-demo/israel-tel-aviv-sample.mbtiles',
  },
  {
    id: 'bundled-eilat-satellite', name: 'NASA Blue Marble — Eilat overview (z0–8)', kind: 'satellite',
    packageId: 'bundled-eilat', tileTable: 'tiles',
    source: 'bundled', builtin: true, minZoom: 0, maxZoom: 8,
    attribution: 'NASA Earth Observatory / NASA GIBS · FreeTiler.com',
    bounds: [32.34375, 28.30438068, 36.5625, 31.95216224], center: [34.95, 29.55, 8],
    size: 2_338_816, createdAt: '2026-11-26T00:00:00Z', tileCount: 68,
    url: '/offline-demo/eilat-satellite-terrain.mbtiles',
  },
  {
    id: 'bundled-eilat-terrain', name: 'Natural Earth — Eilat shaded relief (z0–8)', kind: 'terrain',
    packageId: 'bundled-eilat', tileTable: 'geocorp_terrain_tiles',
    source: 'bundled', builtin: true, minZoom: 0, maxZoom: 8,
    attribution: 'Made with Natural Earth',
    bounds: [32.34375, 28.30438068, 36.5625, 31.95216224], center: [34.95, 29.55, 8],
    size: 2_338_816, createdAt: '2026-11-26T00:00:00Z', tileCount: 68,
    url: '/offline-demo/eilat-satellite-terrain.mbtiles',
  },
]

/** Bundled assets ship with the app; removal only removes their entries on this device. */
const removedBundled = (): string[] => {
  try { const value = JSON.parse(localStorage.getItem(REMOVED_BUNDLED_KEY) || '[]'); return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [] } catch { return [] }
}
export const bundledLayers = (): RasterLayer[] => {
  const removed = new Set(removedBundled())
  return BUNDLED.filter((layer) => !removed.has(layer.id)).map(({ url: _u, ...meta }) => meta)
}

/* --------------------------- Active layer ------------------------------- */
export const getActiveRasterId = (): string | null => readLayerPreference(ACTIVE_KEY) || null
export const setActiveRasterId = (id: string | null, kind?: BackgroundKind, context?: string) => {
  writeLayerPreference(ACTIVE_KEY, id)
  writeLayerPreference(ACTIVE_KIND_KEY, id && kind ? JSON.stringify({ id, kind, ...(context ? { context } : {}) }) : null)
  writeLayerPreference(IMAGERY_AUTO_KEY, '1')
  announceRaster()
}

/** Explicit device-local source choices; assigning a source does not switch the map. */
export const getBackgroundSources = (): BackgroundSources => {
  try {
    const value = JSON.parse(readLayerPreference(SOURCE_KEY) || '{}')
    return {
      ...(typeof value?.satellite === 'string' && value.satellite ? { satellite: value.satellite } : {}),
      ...(typeof value?.terrain === 'string' && value.terrain ? { terrain: value.terrain } : {}),
    }
  } catch { return {} }
}
export const setBackgroundSource = (kind: BackgroundKind, id: string | null): boolean => {
  const next = getBackgroundSources()
  if (id) next[kind] = id
  else delete next[kind]
  const saved = writeLayerPreference(SOURCE_KEY, JSON.stringify(next))
  announceRaster()
  return saved
}
export const getActiveBackgroundKind = (id: string | null): BackgroundKind | null => {
  try {
    const value = JSON.parse(readLayerPreference(ACTIVE_KIND_KEY) || 'null')
    return id && value?.id === id && (value.kind === 'satellite' || value.kind === 'terrain') ? value.kind : null
  } catch { return null }
}
/** Which row initiated the current background choice, when selected in Offline Maps. */
export const getActiveBackgroundContext = (id: string | null): string | null => {
  try {
    const value = JSON.parse(readLayerPreference(ACTIVE_KIND_KEY) || 'null')
    return id && value?.id === id && typeof value.context === 'string' ? value.context : null
  } catch { return null }
}
const clearRemovedBackgroundSources = (ids: string[]) => {
  try {
    const sources = getBackgroundSources()
    let changed = false
    for (const kind of ['satellite', 'terrain'] as const) {
      if (sources[kind] && ids.includes(sources[kind]!)) { delete sources[kind]; changed = true }
    }
    if (changed) writeLayerPreference(SOURCE_KEY, JSON.stringify(sources))
  } catch { /* missing IDs are safely ignored when selecting sources */ }
}

/**
 * First-run default: activate the bundled satellite pack so every map viewer
 * shows real imagery out of the box. Applies only until the user makes any
 * explicit basemap choice (vector menu item, badge clear, pack import/select).
 */
export const ensureImageryDefault = async () => {
  try {
    if (getActiveRasterId() || localStorage.getItem(IMAGERY_AUTO_KEY)) return
    localStorage.setItem(IMAGERY_AUTO_KEY, '1')
    const layers = await listLayers()
    const satellite = layers.find((l) => l.kind === 'satellite' && l.builtin) ?? layers.find((l) => l.kind === 'satellite')
    if (satellite) {
      localStorage.setItem(ACTIVE_KEY, satellite.id)
      announceRaster()
    }
  } catch { /* private mode / storage unavailable — viewers keep the vector basemap */ }
}

/** Prefer the active package's real companion, then compatible legacy assignments. */
export const pickLayerForKind = (layers: RasterLayer[], kind: RasterKind, active?: RasterLayer | null, sources: BackgroundSources = getBackgroundSources()): RasterLayer | null =>
  (active?.packageId ? layers.find((l) => l.packageId === active.packageId && l.kind === kind) : undefined)
  ?? (active && active.kind === kind ? active : undefined)
  ?? ((kind === 'satellite' || kind === 'terrain') && sources[kind] ? layers.find((l) => l.id === sources[kind] && l.kind === kind) : undefined)
  ?? layers.find((l) => l.kind === kind && l.builtin) ?? layers.find((l) => l.kind === kind) ?? null

/** Resolve a row's real matching view, or an installed background when the row
 * has no paired view. This does not classify or convert the row's source. */
export const pickRowBackground = (layers: RasterLayer[], kind: BackgroundKind, row?: RasterLayer): RasterLayer | null =>
  (row?.packageId ? layers.find((item) => item.packageId === row.packageId && item.kind === kind) : undefined)
  ?? (row?.kind === kind ? row : undefined)
  ?? pickLayerForKind(layers, kind)

/* --------------------------- IndexedDB --------------------------------- */
interface StoredLayer extends RasterLayer {
  data: Blob
  terrainView?: { name: string; attribution: string }
  storageBackend?: 'indexeddb' | 'opfs'
}

/** A save could not be completed in the available browser storage. */
export class RasterStorageError extends Error {
  constructor(message: string) { super(message); this.name = 'RasterStorageError' }
}

// A temporary layer is intentionally kept only in this JS document. Never write
// it to IndexedDB or claim it will survive a reload or be available in another tab.
const temporaryLayers = new Map<string, StoredLayer>()
const temporaryDeclaredKinds = new Map<string, BackgroundKind>()

const openDb = (): Promise<IDBDatabase | null> =>
  new Promise((resolve) => {
    let settled = false
    try {
      const req = indexedDB.open(IDB_NAME, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE, { keyPath: 'id' })
      req.onsuccess = () => {
        // A blocked request can succeed after we have already offered fallback.
        if (settled) { req.result.close(); return }
        settled = true
        req.result.onversionchange = () => req.result.close()
        resolve(req.result)
      }
      req.onerror = req.onblocked = () => { if (!settled) { settled = true; resolve(null) } }
    } catch { if (!settled) { settled = true; resolve(null) } }
  })

const storageUnavailable = () => new RasterStorageError('Browser map storage is unavailable or blocked. Open the app directly in a normal browser window, enable site storage, and try again.')

const idbAll = async (): Promise<StoredLayer[]> => {
  const db = await openDb()
  if (!db) return []
  try {
    return await new Promise((resolve) => {
      const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).getAll()
      req.onsuccess = () => resolve((req.result as StoredLayer[]) ?? [])
      req.onerror = () => resolve([])
    })
  } catch { return [] } finally { db.close() }
}

const idbGet = async (id: string): Promise<StoredLayer | null> => {
  const db = await openDb()
  if (!db) return null
  try {
    return await new Promise((resolve) => {
      const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(id)
      req.onsuccess = () => resolve((req.result as StoredLayer) ?? null)
      req.onerror = () => resolve(null)
    })
  } catch { return null } finally { db.close() }
}
const getStoredLayer = async (id: string): Promise<StoredLayer | null> => {
  if (temporaryLayers.has(id)) return temporaryLayers.get(id)!
  const record = await idbGet(id)
  return record ? { ...record, storageBackend: 'indexeddb' } : readRasterFile<StoredLayer>(id)
}

const putIndexedDb = async (record: StoredLayer, signal?: AbortSignal): Promise<void> => {
  const db = await openDb()
  if (!db) throw storageUnavailable()
  try {
    if (signal?.aborted) throw new Error('Download cancelled')
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      const abort = () => { try { tx.abort() } catch { /* transaction already ended */ } }
      signal?.addEventListener('abort', abort, { once: true })
      tx.objectStore(IDB_STORE).put(record)
      tx.oncomplete = () => { signal?.removeEventListener('abort', abort); resolve() }
      tx.onabort = tx.onerror = () => {
        signal?.removeEventListener('abort', abort)
        reject(signal?.aborted ? new Error('Download cancelled') : new RasterStorageError('Could not save the map. Check browser site storage and available storage quota.'))
      }
      if (signal?.aborted) abort()
    })
  } catch (error) {
    if (error instanceof RasterStorageError || signal?.aborted) throw error
    throw new RasterStorageError('Could not save the map. Check browser site storage and available storage quota.')
  } finally { db.close() }
}

const idbPut = async (record: StoredLayer, signal?: AbortSignal): Promise<void> => {
  if (record.storageBackend === 'opfs') {
    try { await saveRasterFile(record); return } catch { throw storageUnavailable() }
  }
  try { await putIndexedDb(record, signal); return } catch (error) {
    // Never duplicate an existing IndexedDB record into a different backend on
    // a metadata update. Downloads also retain their existing cancellation path.
    if (record.storageBackend === 'indexeddb' || signal?.aborted) throw error
    try { await saveRasterFile(record, signal); return } catch {
      if (signal?.aborted) throw new Error('Download cancelled')
      throw error
    }
  }
}

const idbDelete = async (id: string): Promise<void> => {
  const db = await openDb()
  if (!db) throw storageUnavailable()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      tx.objectStore(IDB_STORE).delete(id)
      tx.oncomplete = () => resolve()
      tx.onabort = tx.onerror = () => reject(new Error('Could not remove the map package'))
    })
  } finally { db.close() }
}

/* --------------------- MBTiles access via sql.js ---------------------- */
let sqlPromise: Promise<SqlJsStatic> | null = null
const getSql = () => {
  /* sql.js (~600 KB with the wasm wrapper) is only needed when someone actually
     opens an MBTiles pack — load it on demand instead of the main bundle. */
  if (!sqlPromise) {
    sqlPromise = import('sql.js').then((mod) => mod.default({ locateFile: () => '/sql-wasm.wasm' }))
  }
  return sqlPromise
}

const dbCache = new Map<string, Promise<BlobDatabase>>()
const openMbtiles = (id: string, blob: () => Promise<Blob>): Promise<BlobDatabase> => {
  let cached = dbCache.get(id)
  if (!cached) {
    cached = blob().then(openBlobDatabase)
    const pending = cached
    pending.catch(() => { if (dbCache.get(id) === pending) dbCache.delete(id) })
    dbCache.set(id, cached)
  }
  return cached
}

const layerDb = (layer: RasterLayer) => {
  if (layer.source === 'bundled') {
    const url = BUNDLED.find((b) => b.id === layer.id)?.url
    if (!url) return Promise.reject(new Error('Bundled layer is missing'))
    return openMbtiles(`bundled:${url}`, async () => {
      const response = await fetch(url)
      if (!response.ok) throw new Error('Could not read bundled package')
      return response.blob()
    })
  }
  const recordId = layer.packageId ?? layer.id
  return openMbtiles(recordId, async () => {
    const record = await getStoredLayer(recordId)
    if (!record) throw new Error('Layer not found')
    return record.data
  })
}

/** Sidecar is discovered only at the current origin; there is no browser call
 * to another host. Normal deployments return no valid sidecar metadata. */
async function getSidecarLayer(): Promise<RasterLayer | null> {
  try {
    const response = await fetch('/api/sidecar/layer', { cache: 'no-store' })
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return null
    const v = await response.json()
    if (!v || v.source !== 'sidecar' || typeof v.id !== 'string' || !/^sidecar-[0-9a-f]{24}$/.test(v.id) || typeof v.name !== 'string' || typeof v.attribution !== 'string' || !Number.isInteger(v.minZoom) || !Number.isInteger(v.maxZoom) || v.minZoom < 0 || v.maxZoom > 44 || v.minZoom > v.maxZoom || !Number.isSafeInteger(v.size) || v.size < 0) return null
    return v as RasterLayer
  } catch { return null }
}

/* --------------------------- Public API -------------------------------- */
export const listLayers = async (): Promise<RasterLayer[]> => {
  const indexed = (await idbAll()).map((record) => ({ ...record, storageBackend: 'indexeddb' as const }))
  const ids = new Set(indexed.map((record) => record.id))
  const stored = [...indexed, ...(await listRasterFiles<StoredLayer>()).filter((record) => !ids.has(record.id)), ...temporaryLayers.values()]
  const imported: RasterLayer[] = stored.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).flatMap((record) => {
    const { data: _d, terrainView, storageBackend: _backend, ...meta } = record
    if (!terrainView) {
      const declared = meta.kind === 'custom' ? (meta.temporary ? temporaryDeclaredKinds.get(meta.id) : readLayerPreference(DECLARED_KIND_PREFIX + meta.id)) : null
      return [{ ...meta, ...(declared === 'satellite' || declared === 'terrain' ? { declaredKind: declared } : {}) }]
    }
    return [
      { ...meta, packageId: record.id, tileTable: 'tiles' as const },
      { ...meta, id: `${record.id}:terrain`, name: terrainView.name, kind: 'terrain' as const,
        attribution: terrainView.attribution, packageId: record.id, tileTable: 'geocorp_terrain_tiles' as const },
    ]
  })
  const sidecar = await getSidecarLayer()
  return [...bundledLayers(), ...imported, ...(sidecar ? [sidecar] : [])]
}

export const getLayer = async (id: string): Promise<RasterLayer | null> =>
  (await listLayers()).find((l) => l.id === id) ?? null

/** Explicit user classification for a single imported raster; no tile data is modified.
 * Returns whether the preference was saved across reloads. */
export const setDeclaredRasterKind = async (id: string, kind: BackgroundKind | null): Promise<boolean> => {
  if (kind !== null && kind !== 'satellite' && kind !== 'terrain') throw new Error('Invalid imagery kind')
  const layer = await getLayer(id)
  if (!layer || layer.builtin || layer.packageId || layer.kind !== 'custom') throw new Error('Layer cannot be classified')
  let saved = true
  if (layer.temporary) {
    if (kind) temporaryDeclaredKinds.set(id, kind)
    else temporaryDeclaredKinds.delete(id)
  } else saved = writeLayerPreference(DECLARED_KIND_PREFIX + id, kind)
  if (getActiveRasterId() === id) setActiveRasterId(id, kind ?? undefined)
  else announceRaster()
  return saved
}

export const removeLayer = async (id: string) => {
  const layer = await getLayer(id)
  if (!layer) throw new Error('Layer not found')
  if (layer.builtin) {
    // App assets cannot be deleted from the server by a browser. Persist removal
    // of this one entry without affecting other views that share its file.
    localStorage.setItem(REMOVED_BUNDLED_KEY, JSON.stringify([...new Set([...removedBundled(), id])]))
    clearRemovedBackgroundSources([id])
    if (getActiveRasterId() === id) setActiveRasterId(null)
    announceRaster()
    return
  }
  const recordId = layer.packageId ?? id
  if (temporaryLayers.has(recordId)) temporaryLayers.delete(recordId)
  else {
    const record = await getStoredLayer(recordId)
    if (record?.storageBackend === 'opfs') await deleteRasterFile(recordId)
    else await idbDelete(recordId)
  }
  clearRemovedBackgroundSources([recordId, `${recordId}:terrain`])
  temporaryDeclaredKinds.delete(recordId)
  writeLayerPreference(DECLARED_KIND_PREFIX + recordId, null)
  const db = dbCache.get(recordId)
  dbCache.delete(recordId)
  if (db) void db.then((opened) => opened.close()).catch(() => {})
  const active = getActiveRasterId()
  if (active === recordId || active === `${recordId}:terrain`) setActiveRasterId(null)
  announceRaster()
}

/** Export the single stored SQLite package. */
export const exportRasterPackage = async (layer: RasterLayer): Promise<Blob> => {
  if (layer.source === 'bundled') {
    const url = BUNDLED.find((b) => b.id === layer.id)?.url
    if (!url) throw new Error('Bundled layer is missing')
    const response = await fetch(url)
    if (!response.ok) throw new Error('Could not read bundled package')
    return response.blob()
  }
  const record = await getStoredLayer(layer.packageId ?? layer.id)
  if (!record) throw new Error('Layer not found')
  return record.data
}

const parseMetadata = async (db: BlobDatabase) => {
  const meta: Record<string, string> = {}
  try {
    const res = await db.query('SELECT name, value FROM metadata')
    for (const row of res) meta[String(row[0])] = String(row[1])
  } catch { /* no metadata table — defaults below */ }
  return meta
}

export const importMbtiles = async (file: File, options: { temporary?: boolean } = {}): Promise<RasterLayer> => {
  if (!options.temporary) {
    // Fail fast when site storage is blocked, before validating a large file.
    const db = await openDb()
    if (db) db.close()
    else if (!await hasRasterFileStore()) throw storageUnavailable()
  }
  // Request eviction protection when available; denial does not prevent a
  // successful device-local save, but the browser may still evict site data.
  if (!options.temporary) { try { await navigator.storage?.persist?.() } catch { /* best effort */ } }
  let db: BlobDatabase
  try { db = await openBlobDatabase(file) }
  catch { throw new Error('Could not open the MBTiles archive. Check that it is a readable SQLite file and that browser resources are available.') }
  let retained = false
  try {
    const meta = await parseMetadata(db)
    let tileCount = 0
    try {
      const res = await db.query('SELECT COUNT(*) FROM tiles')
      tileCount = Number(res[0]?.[0] ?? 0)
    } catch {
      throw new Error('The archive is unreadable or has no tiles table')
    }
    if (!tileCount) {
      throw new Error('The archive contains no tiles')
    }
    // Tile tables are authoritative: metadata is optional and can be stale.
    const zoomRows = (await db.query('SELECT MIN(zoom_level), MAX(zoom_level) FROM tiles'))[0]
    const minZoom = Number(zoomRows?.[0])
    const maxZoom = Number(zoomRows?.[1])
    // The canvas world-pixel calculation must remain within safe integer precision.
    if (!Number.isInteger(minZoom) || !Number.isInteger(maxZoom) || minZoom < 0 || minZoom > maxZoom || maxZoom > 44) {
      throw new Error('Unsupported or invalid zoom metadata (this renderer supports z0–44)')
    }
    const bounds = meta.bounds?.split(',').map(Number) as [number, number, number, number] | undefined
    const center = meta.center?.split(',').map(Number) as [number, number, number] | undefined
    let paired: { name: string; attribution: string; satelliteName: string; satelliteAttribution: string } | null = null
    if (meta.geocorp_layers_version === '1') {
      try {
        const rows = await db.query('SELECT kind, name, tile_table, format, attribution FROM geocorp_layers')
        const sat = rows.find((r) => r[0] === 'satellite' && r[2] === 'tiles')
        const terrain = rows.find((r) => r[0] === 'terrain' && r[2] === 'geocorp_terrain_tiles')
        const formats = ['jpg', 'png', 'webp']
        if (!sat || !terrain || !formats.includes(String(sat[3])) || !formats.includes(String(terrain[3]))) throw new Error('Invalid layer metadata')
        const missing = (await db.query('SELECT COUNT(*) FROM (SELECT zoom_level,tile_column,tile_row FROM tiles EXCEPT SELECT zoom_level,tile_column,tile_row FROM geocorp_terrain_tiles)'))[0][0]
        const extra = (await db.query('SELECT COUNT(*) FROM (SELECT zoom_level,tile_column,tile_row FROM geocorp_terrain_tiles EXCEPT SELECT zoom_level,tile_column,tile_row FROM tiles)'))[0][0]
        const terrainCount = (await db.query('SELECT COUNT(*) FROM geocorp_terrain_tiles'))[0][0]
        if (missing !== 0 || extra !== 0 || terrainCount !== tileCount) throw new Error('Mismatched layer coverage')
        paired = { satelliteName: String(sat[1]), satelliteAttribution: String(sat[4]), name: String(terrain[1]), attribution: String(terrain[4]) }
      } catch {
        throw new Error('Invalid or incomplete paired map package')
      }
    }
    // MBTiles can also contain vector PBF tiles. Inspect and decode an actual
    // sample from each raster table rather than treating the extension as proof.
    try {
      for (const table of paired ? ['tiles', 'geocorp_terrain_tiles'] : ['tiles']) {
        const sample = (await db.query(`SELECT tile_data FROM ${table} LIMIT 1`))[0]?.[0]
        if (!(sample instanceof Uint8Array)) throw new Error('No raster tile data')
        const format = imageFormat(sample)
        if (!format) throw new Error('Not a JPEG, PNG or WebP raster tile')
        await validateImage(sample, format)
      }
    } catch {
      throw new Error('Unsupported MBTiles content: import 256-pixel JPEG, PNG or WebP raster tiles; vector MBTiles are not supported')
    }
    const id = `raster-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    const record: StoredLayer = {
      id,
      name: paired?.satelliteName || meta.name || file.name.replace(/\.mbtiles$/i, ''),
      kind: paired ? 'satellite' : 'custom',
      source: 'mbtiles',
      builtin: false,
      ...(options.temporary ? { temporary: true } : {}),
      attribution: paired?.satelliteAttribution || meta.attribution || 'Imported offline map',
      minZoom: Number.isFinite(minZoom) ? minZoom : 0,
      maxZoom: Number.isFinite(maxZoom) ? maxZoom : 18,
      bounds: bounds && bounds.length === 4 && bounds.every(Number.isFinite) ? bounds : undefined,
      center: center && center.length === 3 && center.every(Number.isFinite) ? center : undefined,
      size: file.size,
      createdAt: new Date().toISOString(),
      tileCount,
      terrainView: paired ? { name: paired.name, attribution: paired.attribution } : undefined,
      // Persist the original file instead of copying the entire byte array again.
      data: file,
    }
    if (options.temporary) temporaryLayers.set(id, record)
    else await idbPut(record)
    dbCache.set(id, Promise.resolve(db))
    retained = true
    announceRaster()
    const { data: _d, terrainView: _v, storageBackend: _backend, ...publicMeta } = record
    return paired ? { ...publicMeta, packageId: id, tileTable: 'tiles' } : publicMeta
  } finally {
    if (!retained) await db.close()
  }
}

/** Persist a previously explicitly-created temporary layer without changing its id. */
export const saveTemporaryRaster = async (id: string): Promise<boolean> => {
  const layer = await getLayer(id)
  const recordId = layer?.packageId ?? id
  const record = temporaryLayers.get(recordId)
  if (!record) throw new Error('Temporary map not found')
  const { temporary: _temporary, ...saved } = record
  try { await navigator.storage?.persist?.() } catch { /* best effort */ }
  await idbPut(saved)
  temporaryLayers.delete(recordId)
  const declared = temporaryDeclaredKinds.get(recordId)
  temporaryDeclaredKinds.delete(recordId)
  const classificationSaved = declared ? writeLayerPreference(DECLARED_KIND_PREFIX + recordId, declared) : true
  announceRaster()
  return classificationSaved
}

/** Find an existing layer's coverage and real zooms, even when its metadata is missing. */
export const getRasterExtent = async (layer: RasterLayer): Promise<{ bounds: [number, number, number, number]; minZoom: number; maxZoom: number }> => {
  if (layer.source === 'sidecar') { if (!layer.bounds) throw new Error('Coverage metadata is unavailable'); return { bounds: layer.bounds, minZoom: layer.minZoom, maxZoom: layer.maxZoom } }
  const db = await layerDb(layer)
  const table = layer.tileTable === 'geocorp_terrain_tiles' ? 'geocorp_terrain_tiles' : 'tiles'
  const zooms = (await db.query(`SELECT MIN(zoom_level), MAX(zoom_level) FROM ${table}`))[0]
  const minZoom = Number(zooms?.[0]), maxZoom = Number(zooms?.[1])
  if (!Number.isInteger(minZoom) || !Number.isInteger(maxZoom) || minZoom < 0 || maxZoom > 44 || minZoom > maxZoom) throw new Error('The layer has no usable tile zooms')
  // Repair metadata for previously imported archives that lacked or misstated
  // zoom metadata, so drawing uses tile levels that actually exist.
  if (!layer.builtin && (layer.minZoom !== minZoom || layer.maxZoom !== maxZoom)) {
    const record = await getStoredLayer(layer.packageId ?? layer.id)
    if (record) {
      const corrected = { ...record, minZoom, maxZoom }
      if (temporaryLayers.has(record.id)) temporaryLayers.set(record.id, corrected)
      else await idbPut(corrected)
      announceRaster()
    }
  }
  const supplied = layer.bounds
  if (supplied && supplied.every(Number.isFinite) && supplied[0] >= -180 && supplied[2] <= 180 && supplied[0] < supplied[2] && supplied[1] >= -85.05112878 && supplied[3] <= 85.05112878 && supplied[1] < supplied[3]) return { bounds: supplied, minZoom, maxZoom }
  const row = (await db.query(`SELECT MIN(tile_column), MIN(tile_row), MAX(tile_column), MAX(tile_row) FROM ${table} WHERE zoom_level = ${maxZoom}`))[0]
  if (!row || row.some((v) => typeof v !== 'number' || !Number.isFinite(v))) throw new Error('The layer has no usable tile bounds')
  const [x0, y0, x1, y1] = row as number[]
  const n = 2 ** maxZoom
  if (x0 < 0 || y0 < 0 || x1 >= n || y1 >= n) throw new Error('The layer has invalid tile coordinates')
  const longitude = (x: number) => x / n * 360 - 180
  const latitude = (xyzY: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * xyzY / n))) * 180 / Math.PI
  // MBTiles rows are TMS (south-origin), the map uses XYZ (north-origin).
  return { bounds: [longitude(x0), latitude(n - y0), longitude(x1 + 1), latitude(n - 1 - y1)], minZoom, maxZoom }
}

/** One tile as raw bytes from an opened pack (XYZ y is flipped to TMS on the way in). */
export const getTileBytes = async (layer: RasterLayer, z: number, x: number, y: number): Promise<Uint8Array | null> => {
  try {
    if (layer.source === 'sidecar') {
      if (![z, x, y].every(Number.isSafeInteger) || z < layer.minZoom || z > layer.maxZoom || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) return null
      const response = await fetch(`/api/sidecar/tile/${layer.id}/${z}/${x}/${y}`, { cache: 'no-store' })
      return response.ok ? new Uint8Array(await response.arrayBuffer()) : null
    }
    const db = await layerDb(layer)
    // Exponentiation avoids JavaScript's signed 32-bit bitwise overflow at z31+.
    const tmsY = (2 ** z) - 1 - y
    // The bundled Eilat package stores a second raster layer in a fixed,
    // GeoCorp-specific table. Ordinary MBTiles and imports use `tiles`.
    const sql = layer.tileTable === 'geocorp_terrain_tiles'
      ? 'SELECT tile_data FROM geocorp_terrain_tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ?'
      : 'SELECT tile_data FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ?'
    const tile = (await db.query(sql, [z, x, tmsY]))[0]?.[0]
    return tile instanceof Uint8Array ? tile : null
  } catch {
    return null
  }
}

/* ------------------- Region download → MBTiles ------------------------- */
export interface RegionDownload {
  sourceId: string
  name: string
  kind: RasterKind
  attribution: string
  bounds: [number, number, number, number] // lon0,lat0,lon1,lat1
  zMin: number
  zMax: number
}

/** Exact tile counts for the download UI (kept separate from the cheap estimator). */
export const regionTileList = (d: Pick<RegionDownload, 'bounds' | 'zMin' | 'zMax'>) => {
  const [lon0, lat0, lon1, lat1] = d.bounds
  const yFor = (lat: number, n: number) => {
    const r = (lat * Math.PI) / 180
    return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)
  }
  const tiles: { z: number; x: number; y: number }[] = []
  for (let z = d.zMin; z <= d.zMax; z++) {
    const n = 2 ** z
    const x0 = Math.floor(((lon0 + 180) / 360) * n)
    const x1 = Math.floor(((lon1 + 180) / 360) * n)
    const y0 = yFor(lat1, n)
    const y1 = yFor(lat0, n)
    for (let x = Math.max(0, x0); x <= Math.min(n - 1, x1); x++) {
      for (let y = Math.max(0, y0); y <= Math.min(n - 1, y1); y++) tiles.push({ z, x, y })
    }
  }
  return tiles
}


/** Tile count for a region/zoom — closed-form per zoom level (cheap estimate). */
export const countRegionTiles = (d: Pick<RegionDownload, 'bounds' | 'zMin' | 'zMax'>): number => {
  const [lon0, lat0, lon1, lat1] = d.bounds
  const yFor = (lat: number, n: number) => {
    const r = (lat * Math.PI) / 180
    return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)
  }
  let total = 0
  for (let z = d.zMin; z <= d.zMax; z++) {
    const n = 2 ** z
    const x0 = clampInt(Math.floor(((lon0 + 180) / 360) * n), 0, n - 1)
    const x1 = clampInt(Math.floor(((lon1 + 180) / 360) * n), 0, n - 1)
    const yTop = clampInt(yFor(lat1, n), 0, n - 1)
    const yBot = clampInt(yFor(lat0, n), 0, n - 1)
    if (x1 >= x0 && yBot >= yTop) total += (x1 - x0 + 1) * (yBot - yTop + 1)
  }
  return total
}
const clampInt = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export const TILE_BUDGET_LIMIT = TILE_BUDGET


/** Two provider-authorized XYZ raster sources, stored together as one SQLite file. */
export interface PairedDownload {
  name: string
  bounds: [number, number, number, number]
  zMin: number
  zMax: number
  satelliteUrl: string
  terrainUrl: string
  satelliteAttribution: string
  terrainAttribution: string
  rightsConfirmed: boolean
}

const MAX_MERCATOR_LAT = 85.05112878
const MAX_TILE_BYTES = 2 * 1024 * 1024
const MAX_PACK_BYTES = 120 * 1024 * 1024

/** Validate before tile enumeration (including before showing an estimate). */
export const validateRegion = (bounds: number[], zMin: number, zMax: number): boolean => {
  if (bounds.length !== 4 || !bounds.every(Number.isFinite)) return false
  const [west, south, east, north] = bounds
  return west >= -180 && east <= 180 && west < east && south >= -MAX_MERCATOR_LAT && north <= MAX_MERCATOR_LAT && south < north
    && Number.isInteger(zMin) && Number.isInteger(zMax) && zMin >= 0 && zMax <= 18 && zMin <= zMax
}

const validateTemplate = (template: string): boolean => {
  if (!['{z}', '{x}', '{y}'].every((token) => template.includes(token))) return false
  try {
    const url = new URL(template.replaceAll('{z}', '0').replaceAll('{x}', '0').replaceAll('{y}', '0'))
    const host = url.hostname.toLowerCase()
    // These standard public services do not provide generic offline bulk rights.
    const restricted = ['google.com', 'googleapis.com', 'googleusercontent.com', 'gstatic.com'].some((domain) => host === domain || host.endsWith(`.${domain}`))
      || host === 'tile.openstreetmap.org' || host.endsWith('.tile.openstreetmap.org')
      || host === 'tile.opentopomap.org' || host.endsWith('.tile.opentopomap.org')
    return url.protocol === 'https:' && !url.username && !url.password && !restricted
  } catch { return false }
}

type TileFormat = 'jpg' | 'png' | 'webp'
const imageFormat = (b: Uint8Array): TileFormat | null => {
  if (b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255) return 'jpg'
  if (b.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => b[i] === v)) return 'png'
  if (b.length >= 12 && [82, 73, 70, 70].every((v, i) => b[i] === v) && [87, 69, 66, 80].every((v, i) => b[i + 8] === v)) return 'webp'
  return null
}

/** Verify image decoding and tile dimensions without changing the downloaded bytes. */
const validateImage = async (bytes: Uint8Array, format: TileFormat): Promise<void> => {
  const mime = format === 'jpg' ? 'image/jpeg' : `image/${format}`
  const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: mime })
  if (typeof createImageBitmap === 'function') {
    const image = await createImageBitmap(blob)
    try { if (image.width !== 256 || image.height !== 256) throw new Error('Tiles must be 256 by 256 pixels') }
    finally { image.close() }
  } else {
    const url = URL.createObjectURL(blob)
    try {
      const image = new Image()
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve()
        image.onerror = () => reject(new Error('A tile could not be decoded'))
        image.src = url
      })
      if (image.naturalWidth !== 256 || image.naturalHeight !== 256) throw new Error('Tiles must be 256 by 256 pixels')
    } finally { URL.revokeObjectURL(url) }
  }
}

/** Retry transient failures while the page stays open. Completed tiles remain in
 * the in-memory package; this is not durable resume after a browser restart. */
const fetchTileWithRetry = async (url: string, signal?: AbortSignal): Promise<Response> => {
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw new Error('Download cancelled')
    try {
      const response = await fetch(url, { signal, credentials: 'omit', redirect: 'error', cache: 'no-store', mode: 'cors' })
      if (attempt >= 3 || (response.status !== 408 && response.status !== 429 && response.status < 500)) return response
      await response.body?.cancel().catch(() => {})
    } catch (error) {
      if (signal?.aborted) throw new Error('Download cancelled')
      if (attempt >= 3) throw error
    }
    await new Promise<void>((resolve, reject) => {
      const abort = () => { clearTimeout(timer); reject(new Error('Download cancelled')) }
      const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve() }, 250 * 2 ** attempt)
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) abort()
    })
  }
}

export const downloadPairedRegion = async (
  d: PairedDownload,
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<RasterLayer> => {
  if (!d.rightsConfirmed) throw new Error('Confirm offline and redistribution rights for both providers')
  if (!validateRegion(d.bounds, d.zMin, d.zMax)) throw new Error('Invalid bounds or zoom range')
  if (!validateTemplate(d.satelliteUrl) || !validateTemplate(d.terrainUrl)) throw new Error('Use authorized HTTPS XYZ templates with {z}, {x}, and {y}; restricted public tile services are not supported')
  if (!d.satelliteAttribution.trim() || !d.terrainAttribution.trim()) throw new Error('Both source attributions are required')
  const count = countRegionTiles(d) * 2
  if (!Number.isSafeInteger(count) || count < 2 || count > TILE_BUDGET) throw new Error(`Choose a smaller area or zoom range; the combined tile limit is ${TILE_BUDGET}`)
  const tiles = regionTileList(d)
  const SQL = await getSql()
  const db = new SQL.Database()
  try {
    db.run('CREATE TABLE metadata (name TEXT, value TEXT); CREATE UNIQUE INDEX metadata_index ON metadata(name);')
    db.run('CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB); CREATE UNIQUE INDEX tile_index ON tiles(zoom_level,tile_column,tile_row);')
    db.run('CREATE TABLE geocorp_terrain_tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB); CREATE UNIQUE INDEX terrain_tile_index ON geocorp_terrain_tiles(zoom_level,tile_column,tile_row);')
    db.run('CREATE TABLE geocorp_layers (kind TEXT PRIMARY KEY, name TEXT, tile_table TEXT, format TEXT, attribution TEXT, source TEXT, description TEXT)')
    const name = d.name.trim() || 'Offline map'
    let done = 0, totalBytes = 0
    const formats: TileFormat[] = []
    for (const [table, template] of [['tiles', d.satelliteUrl], ['geocorp_terrain_tiles', d.terrainUrl]] as const) {
      const insert = db.prepare(`INSERT INTO ${table} VALUES (?, ?, ?, ?)`)
      let layerFormat: TileFormat | null = null
      try {
        for (const { z, x, y } of tiles) {
          if (signal?.aborted) throw new Error('Download cancelled')
          const url = template.replaceAll('{z}', String(z)).replaceAll('{x}', String(x)).replaceAll('{y}', String(y))
          // Never send browser cookies or follow redirects to an unexpected origin.
          const res = await fetchTileWithRetry(url, signal)
          if (!res.ok) throw new Error(`Tile ${z}/${x}/${y} failed (${res.status}); nothing was saved`)
          const length = Number(res.headers.get('content-length') || 0)
          if (length > MAX_TILE_BYTES) throw new Error('A tile exceeds the per-tile size limit')
          const bytes = new Uint8Array(await res.arrayBuffer())
          if (bytes.length > MAX_TILE_BYTES) throw new Error('A tile exceeds the per-tile size limit')
          const format = imageFormat(bytes)
          if (!format) throw new Error(`Tile ${z}/${x}/${y} is not a supported JPEG, PNG, or WebP image`)
          if (layerFormat && layerFormat !== format) throw new Error('A source returned mixed tile formats')
          await validateImage(bytes, format)
          if (signal?.aborted) throw new Error('Download cancelled')
          layerFormat = format
          totalBytes += bytes.length
          if (totalBytes > MAX_PACK_BYTES) throw new Error('The package exceeds the 120 MiB tile data limit')
          insert.run([z, x, (2 ** z) - 1 - y, bytes])
          onProgress(++done, count)
        }
      } finally { insert.free() }
      if (!layerFormat) throw new Error('No tiles returned')
      formats.push(layerFormat)
    }
    const [west, south, east, north] = d.bounds
    const metadata: Record<string, string> = {
      name, type: 'baselayer', version: '1', format: formats[0], bounds: d.bounds.join(','),
      center: `${(west + east) / 2},${(south + north) / 2},${d.zMax}`,
      minzoom: String(d.zMin), maxzoom: String(d.zMax), attribution: d.satelliteAttribution.trim(),
      scheme: 'tms', geocorp_layers_version: '1',
      description: 'GeoCorp paired offline raster package. Image tiles are stored without transcoding.',
    }
    const insertMeta = db.prepare('INSERT INTO metadata VALUES (?, ?)')
    try { for (const [key, value] of Object.entries(metadata)) insertMeta.run([key, value]) } finally { insertMeta.free() }
    const insertLayer = db.prepare('INSERT INTO geocorp_layers VALUES (?, ?, ?, ?, ?, ?, ?)')
    try {
      insertLayer.run(['satellite', `${name} — Satellite`, 'tiles', formats[0], d.satelliteAttribution.trim(), '', 'Original downloaded tile bytes'])
      insertLayer.run(['terrain', `${name} — Terrain`, 'geocorp_terrain_tiles', formats[1], d.terrainAttribution.trim(), '', 'Original downloaded tile bytes'])
    } finally { insertLayer.free() }
    if (signal?.aborted) throw new Error('Download cancelled')
    const out = db.export()
    if (out.length > MAX_DOWNLOADED_PACKAGE_BYTES) throw new Error('The downloaded package exceeds the 150 MiB in-memory download limit')
    const id = `raster-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    const record: StoredLayer = {
      id, name: `${name} — Satellite`, kind: 'satellite', source: 'mbtiles', builtin: false,
      attribution: d.satelliteAttribution.trim(), minZoom: d.zMin, maxZoom: d.zMax,
      bounds: d.bounds, center: [(west + east) / 2, (south + north) / 2, d.zMax],
      size: out.length, createdAt: new Date().toISOString(), tileCount: tiles.length,
      terrainView: { name: `${name} — Terrain`, attribution: d.terrainAttribution.trim() },
      data: new Blob([out.slice().buffer as ArrayBuffer], { type: 'application/x-sqlite3' }),
    }
    if (signal?.aborted) throw new Error('Download cancelled')
    await idbPut(record, signal)
    announceRaster()
    const { data: _d, terrainView: _v, ...meta } = record
    return { ...meta, packageId: id, tileTable: 'tiles' }
  } finally { db.close() }
}
