/**
 * Offline raster layer store — satellite & terrain tiles, fully offline.
 *
 * The map engine is a Google-Maps-style Web Mercator (EPSG:3857) slippy grid:
 * every tile source is an addressable `{z}/{x}/{y}` pyramid. Two bundled demo
 * packs ship with the app (Europe, z0–6): NASA GIBS true-colour satellite and
 * the OpenTopoMap physically-shaded style — public-domain / CC-BY-SA data.
 *
 * Users can additionally:
 *  - import any MBTiles archive (the de-facto offline-map container, SQLite
 *    under the hood — read in the browser via sql.js), and
 *  - download a region directly into an on-device MBTiles pack from an open
 *    tile service (bounded, with a tile budget), for use with zero coverage.
 *
 * Everything is stored in IndexedDB; nothing is ever sent anywhere.
 */
import type { Database, SqlJsStatic } from 'sql.js'

/* ------------------------------- Types -------------------------------- */
export type RasterKind = 'satellite' | 'terrain' | 'standard' | 'custom'

export interface RasterLayer {
  id: string
  name: string
  kind: RasterKind
  /** Where the bytes live: bundled file in the app, or imported/downloaded pack in IndexedDB. */
  source: 'bundled' | 'mbtiles'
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
  tileCount?: number
}

const IDB_NAME = 'geocorp-raster'
const IDB_STORE = 'layers'
const ACTIVE_KEY = 'geocorp.raster.active.v1'
/** Set the first time the active raster id is set/cleared explicitly — stops the imagery default from re-applying. */
const IMAGERY_AUTO_KEY = 'geocorp.imagery.auto.v1'
export const RASTER_EVENT = 'geocorp:raster'
const MAX_IMPORT_BYTES = 150 * 1024 * 1024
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
]

/** Synchronous snapshot of the bundled packs — always available, no IndexedDB. */
export const bundledLayers = (): RasterLayer[] => BUNDLED.map(({ url: _u, ...meta }) => meta)

/* --------------------- Open download sources (opt-in) ------------------ */
export interface TileSource {
  id: string
  label: string
  kind: RasterKind
  attribution: string
  /** URL template with {z}/{x}/{y} — must be fetchable with CORS (both are ACAO:*). */
  template: string
}
export const DOWNLOAD_SOURCES: TileSource[] = [
  {
    id: 'gibs-satellite', label: 'NASA GIBS — Satellite true colour (VIIRS)',
    kind: 'satellite', attribution: 'NASA GIBS · VIIRS SNPP (public domain)',
    template: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_SNPP_CorrectedReflectance_TrueColor/default/default/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg',
  },
  {
    id: 'opentopo', label: 'OpenTopoMap — Terrain & landforms',
    kind: 'terrain', attribution: '© OpenTopoMap (CC-BY-SA) · © OpenStreetMap contributors',
    template: 'https://tile.opentopomap.org/{z}/{x}/{y}.png',
  },
]

/* --------------------------- Active layer ------------------------------- */
export const getActiveRasterId = (): string | null => {
  try { return localStorage.getItem(ACTIVE_KEY) || null } catch { return null }
}
export const setActiveRasterId = (id: string | null) => {
  try {
    if (id) localStorage.setItem(ACTIVE_KEY, id)
    else localStorage.removeItem(ACTIVE_KEY)
    localStorage.setItem(IMAGERY_AUTO_KEY, '1')
  } catch { /* private mode */ }
  window.dispatchEvent(new Event(RASTER_EVENT))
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
      window.dispatchEvent(new Event(RASTER_EVENT))
    }
  } catch { /* private mode / storage unavailable — viewers keep the vector basemap */ }
}

/** Best installed layer for a kind — prefers bundled demo packs, then any import. */
export const pickLayerForKind = (layers: RasterLayer[], kind: RasterKind): RasterLayer | null =>
  layers.find((l) => l.kind === kind && l.builtin) ?? layers.find((l) => l.kind === kind) ?? null

/* --------------------------- IndexedDB --------------------------------- */
interface StoredLayer extends RasterLayer { data: Blob }

const openDb = (): Promise<IDBDatabase | null> =>
  new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE, { keyPath: 'id' })
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch { resolve(null) }
  })

const idbAll = async (): Promise<StoredLayer[]> => {
  const db = await openDb()
  if (!db) return []
  return new Promise((resolve) => {
    const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).getAll()
    req.onsuccess = () => resolve((req.result as StoredLayer[]) ?? [])
    req.onerror = () => resolve([])
  })
}

const idbGet = async (id: string): Promise<StoredLayer | null> => {
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(id)
    req.onsuccess = () => resolve((req.result as StoredLayer) ?? null)
    req.onerror = () => resolve(null)
  })
}

const idbPut = async (record: StoredLayer): Promise<void> => {
  const db = await openDb()
  if (!db) throw new Error('Storage unavailable')
  await new Promise<void>((resolve, reject) => {
    const req = db.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE).put(record)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(new Error('Could not store the map'))
  })
}

const idbDelete = async (id: string): Promise<void> => {
  const db = await openDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    const req = db.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE).delete(id)
    req.onsuccess = () => resolve()
    req.onerror = () => resolve()
  })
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

const dbCache = new Map<string, Promise<Database>>()
const openMbtiles = (id: string, bytes: () => Promise<Uint8Array>): Promise<Database> => {
  let cached = dbCache.get(id)
  if (!cached) {
    cached = (async () => {
      const SQL = await getSql()
      return new SQL.Database(await bytes())
    })()
    cached.catch(() => dbCache.delete(id))
    dbCache.set(id, cached)
  }
  return cached
}

const bundledBytes = (url: string) => async () => new Uint8Array(await (await fetch(url)).arrayBuffer())
const storedBytes = (id: string) => async () => {
  const record = await idbGet(id)
  if (!record) throw new Error('Layer not found')
  return new Uint8Array(await record.data.arrayBuffer())
}

const layerDb = (layer: RasterLayer) => {
  if (layer.source === 'bundled') {
    const url = BUNDLED.find((b) => b.id === layer.id)?.url
    if (!url) return Promise.reject(new Error('Bundled layer is missing'))
    return openMbtiles(layer.id, bundledBytes(url))
  }
  return openMbtiles(layer.id, storedBytes(layer.id))
}

/* --------------------------- Public API -------------------------------- */
export const listLayers = async (): Promise<RasterLayer[]> => {
  const stored = await idbAll()
  const imported: RasterLayer[] = stored.map(({ data: _d, ...meta }) => meta)
  return [
    ...BUNDLED.map(({ url: _u, ...meta }) => meta),
    ...imported.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  ]
}

export const getLayer = async (id: string): Promise<RasterLayer | null> =>
  (await listLayers()).find((l) => l.id === id) ?? null

export const removeLayer = (id: string) => idbDelete(id)

const parseMetadata = (db: Database) => {
  const meta: Record<string, string> = {}
  try {
    const res = db.exec('SELECT name, value FROM metadata')
    for (const row of res[0]?.values ?? []) meta[String(row[0])] = String(row[1])
  } catch { /* no metadata table — defaults below */ }
  return meta
}

export const importMbtiles = async (file: File): Promise<RasterLayer> => {
  if (file.size > MAX_IMPORT_BYTES) throw new Error('The archive is larger than 150 MB')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const SQL = await getSql()
  let db: Database
  try {
    db = new SQL.Database(bytes)
  } catch {
    throw new Error('Not an MBTiles (SQLite) file')
  }
  const meta = parseMetadata(db)
  let tileCount = 0
  try {
    const res = db.exec('SELECT COUNT(*) FROM tiles')
    tileCount = Number(res[0]?.values[0]?.[0] ?? 0)
  } catch {
    db.close()
    throw new Error('The archive has no tiles table')
  }
  if (!tileCount) {
    db.close()
    throw new Error('The archive contains no tiles')
  }
  const minZoom = Number(meta.minzoom ?? 0)
  const maxZoom = Number(meta.maxzoom ?? 18)
  const bounds = meta.bounds?.split(',').map(Number) as [number, number, number, number] | undefined
  const center = meta.center?.split(',').map(Number) as [number, number, number] | undefined
  const fmt = String(meta.format ?? 'jpg').toLowerCase()
  const id = `raster-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  const record: StoredLayer = {
    id,
    name: meta.name || file.name.replace(/\.mbtiles$/i, ''),
    kind: 'custom',
    source: 'mbtiles',
    builtin: false,
    attribution: meta.attribution || 'Imported offline map',
    minZoom: Number.isFinite(minZoom) ? minZoom : 0,
    maxZoom: Number.isFinite(maxZoom) ? maxZoom : 18,
    bounds: bounds && bounds.length === 4 && bounds.every(Number.isFinite) ? bounds : undefined,
    center: center && center.length === 3 && center.every(Number.isFinite) ? center : undefined,
    size: file.size,
    createdAt: new Date().toISOString(),
    tileCount,
    data: new Blob([bytes], { type: 'application/x-sqlite3' }),
  }
  void fmt
  await idbPut(record)
  dbCache.set(id, Promise.resolve(db))
  window.dispatchEvent(new Event(RASTER_EVENT))
  const { data: _d, ...publicMeta } = record
  return publicMeta
}

/** One tile as raw bytes from an opened pack (XYZ y is flipped to TMS on the way in). */
export const getTileBytes = async (layer: RasterLayer, z: number, x: number, y: number): Promise<Uint8Array | null> => {
  try {
    const db = await layerDb(layer)
    const tmsY = (1 << z) - 1 - y
    const stmt = db.prepare('SELECT tile_data FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ?')
    try {
      stmt.bind([z, x, tmsY])
      if (stmt.step()) return stmt.getAsObject().tile_data as unknown as Uint8Array
      return null
    } finally {
      stmt.free()
    }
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

export const downloadRegion = async (
  d: RegionDownload,
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<RasterLayer> => {
  const source = DOWNLOAD_SOURCES.find((s) => s.id === d.sourceId)
  if (!source) throw new Error('Unknown tile source')
  const tiles = regionTileList(d)
  if (tiles.length > TILE_BUDGET) {
    throw new Error(`Too many tiles: ${tiles.length}. Narrow the area or lower the zoom range (limit ${TILE_BUDGET}).`)
  }
  const SQL = await getSql()
  const db = new SQL.Database()
  db.run('CREATE TABLE metadata (name TEXT, value TEXT)')
  db.run('CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_id TEXT, tile_data BLOB)')
  db.run('CREATE UNIQUE INDEX tile_index ON tiles (zoom_level, tile_column, tile_row)')
  const lon0 = d.bounds[0], lat0 = d.bounds[1], lon1 = d.bounds[2], lat1 = d.bounds[3]
  const center = `${((lon0 + lon1) / 2).toFixed(5)},${((lat0 + lat1) / 2).toFixed(5)},${d.zMax}`
  const meta: Record<string, string> = {
    name: d.name, type: 'baselayer', version: '1',
    description: `Downloaded from ${source.label}`, format: source.template.endsWith('.jpg') ? 'jpg' : 'png',
    bounds: `${lon0},${lat0},${lon1},${lat1}`, center,
    minzoom: String(d.zMin), maxzoom: String(d.zMax),
    attribution: d.attribution, json: '{}', scheme: 'tms',
  }
  const insertMeta = db.prepare('INSERT INTO metadata VALUES (?, ?)')
  for (const [k, v] of Object.entries(meta)) insertMeta.run([k, v])
  insertMeta.free()

  const insertTile = db.prepare('INSERT INTO tiles VALUES (?, ?, ?, ?, ?)')
  let done = 0
  for (const { z, x, y } of tiles) {
    if (signal?.aborted) { db.close(); throw new Error('Download cancelled') }
    const url = source.template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))
    const res = await fetch(url, { signal })
    if (!res.ok) { db.close(); throw new Error(`Tile ${z}/${x}/${y} failed (${res.status}). The download was discarded.`) }
    const bytes = new Uint8Array(await res.arrayBuffer())
    const n = 2 ** z
    insertTile.run([z, x, n - 1 - y, `${z}/${x}/${n - 1 - y}`, bytes])
    done += 1
    onProgress(done, tiles.length)
  }
  insertTile.free()
  const out = db.export()
  db.close()
  const id = `raster-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  const record: StoredLayer = {
    id, name: d.name, kind: d.kind, source: 'mbtiles', builtin: false,
    attribution: d.attribution,
    minZoom: d.zMin, maxZoom: d.zMax,
    bounds: [lon0, lat0, lon1, lat1],
    center: [(lon0 + lon1) / 2, (lat0 + lat1) / 2, d.zMax],
    size: out.length, createdAt: new Date().toISOString(),
    tileCount: tiles.length,
    data: new Blob([out.buffer as ArrayBuffer], { type: 'application/x-sqlite3' }),
  }
  await idbPut(record)
  window.dispatchEvent(new Event(RASTER_EVENT))
  const { data: _d, ...publicMeta } = record
  return publicMeta
}
