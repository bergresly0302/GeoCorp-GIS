/**
 * Offline basemap store.
 *
 * The app ships with a bundled world vector map (Natural Earth, via
 * world-atlas) that always works offline. On top of it the user can import
 * their own basemap — any WGS84 GeoJSON / TopoJSON file — which is kept on
 * this device (IndexedDB; small maps fall back to localStorage) and rendered
 * by the interactive map instead of the bundled one. Swapping, activating and
 * removing maps needs no network access.
 */
import { feature } from 'topojson-client'
import { gpx, kml } from '@tmcw/togeojson'
import type { FeatureCollection, Geometry } from 'geojson'

export interface StoredBasemap {
  id: string
  name: string
  /** Normalised GeoJSON FeatureCollection as text. */
  text: string
  features: number
  /** Bytes of the (normalised) payload. */
  size: number
  createdAt: string
  /** Original imported file, retained for lossless export on this device. */
  original?: Blob
  originalName?: string
}

const DB_NAME = 'geocorp-maps'
const DB_STORE = 'basemaps'
const LS_FALLBACK = 'geocorp.basemap.custom.v1'
export const ACTIVE_KEY = 'geocorp.basemap.active.v1'
export const BASEMAP_EVENT = 'geocorp:basemap'
export const BASEMAP_REVISION_KEY = 'geocorp.basemap.revision.v1'
const announceBasemap = () => {
  try { localStorage.setItem(BASEMAP_REVISION_KEY, `${Date.now()}-${Math.random()}`) } catch { /* same-window updates still work */ }
  window.dispatchEvent(new Event(BASEMAP_EVENT))
}
const MAX_BYTES = 20 * 1024 * 1024
const LS_FALLBACK_BYTES = 3.5 * 1024 * 1024

export const isIdbAvailable = () => {
  try { return typeof indexedDB !== 'undefined' } catch { return false }
}

type TopoLike = { type: 'Topology'; objects: Record<string, unknown> }

/** Parse any supported map file into a GeoJSON FeatureCollection. */
export function normalizeMapText(raw: string): FeatureCollection<Geometry> {
  let decoded: unknown
  if (raw.trimStart().startsWith('<')) {
    if (/<!DOCTYPE|<!ENTITY/i.test(raw)) throw new Error('XML document type declarations are not supported')
    const doc = new DOMParser().parseFromString(raw, 'application/xml')
    if (doc.getElementsByTagName('parsererror').length) throw new Error('Invalid XML map file')
    const root = doc.documentElement?.localName?.toLowerCase()
    if (root === 'kml') decoded = kml(doc)
    else if (root === 'gpx') decoded = gpx(doc)
    else throw new Error('Unsupported XML map; expected KML or GPX')
  } else decoded = JSON.parse(raw)
  const parsed = decoded as
    | { type?: string; features?: unknown[]; objects?: Record<string, unknown>; geometry?: Geometry }
    | Geometry
    | { type: 'Feature'; geometry: Geometry | null; properties?: Record<string, unknown> }
    | { type: 'Topology' }

  // GeoJSON without a legacy CRS is interpreted as WGS84. Web Mercator
  // coordinates are reprojected explicitly; other CRSs are never guessed.
  const crs = (parsed as { crs?: { type?: string; properties?: { name?: string } } }).crs
  const name = crs?.type === 'name' ? crs.properties?.name : undefined
  const wgs84 = !crs || (typeof name === 'string' && /(^EPSG:4326$|^urn:ogc:def:crs:EPSG(?::[^:]*)?:4326$|^urn:ogc:def:crs:OGC(?::[^:]*)?:CRS84$|^OGC:CRS84$)/i.test(name))
  const mercator = typeof name === 'string' && /(^EPSG:(3857|900913)$|^urn:ogc:def:crs:EPSG(?::[^:]*)?:(3857|900913)$)/i.test(name)
  if (!wgs84 && !mercator) throw new Error('Unsupported CRS. Reproject to WGS84 (EPSG:4326) or Web Mercator (EPSG:3857) before import')
  const projectCoordinates = (input: unknown): unknown => {
    if (!Array.isArray(input)) throw new Error('Invalid coordinates')
    if (input.length >= 2 && typeof input[0] === 'number' && typeof input[1] === 'number') {
      const [x, y] = input
      const limit = Math.PI * 6378137
      if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > limit + 1 || Math.abs(y) > limit + 1) throw new Error('Web Mercator coordinate outside the supported world')
      return [x / 6378137 * 180 / Math.PI, (2 * Math.atan(Math.exp(y / 6378137)) - Math.PI / 2) * 180 / Math.PI, ...input.slice(2)]
    }
    return input.map(projectCoordinates)
  }
  const projectGeometry = (geometry: Geometry): Geometry => {
    const { bbox: _bbox, ...rest } = geometry
    return rest.type === 'GeometryCollection'
      ? { ...rest, geometries: rest.geometries.map(projectGeometry) }
      : { ...rest, coordinates: projectCoordinates(rest.coordinates) } as Geometry
  }
  const asFc = (input: FeatureCollection<Geometry>): FeatureCollection<Geometry> => {
    if (!Array.isArray(input.features)) throw new Error('Invalid feature collection')
    const features = input.features.filter((f) => f && f.geometry).map((f) => {
      if (!mercator) return f
      const { bbox: _bbox, ...rest } = f
      return { ...rest, geometry: projectGeometry(f.geometry) }
    })
    if (!features.length) throw new Error('The file contains no drawable features')
    // Reprojection invalidates source-space bounding boxes, so discard them.
    return { type: 'FeatureCollection', features }
  }

  /* Decode every named TopoJSON object, not just the largest layer. */
  if ((parsed as TopoLike).type === 'Topology') {
    const topo = parsed as unknown as TopoLike
    const entries = Object.entries(topo.objects ?? {})
    if (!entries.length) throw new Error('TopoJSON contains no objects')
    const converted = entries
      .map(([key, object]) => {
        try {
          const out = feature(topo as never, object as never) as unknown as FeatureCollection<Geometry> | { type: 'Feature'; geometry: Geometry; properties?: Record<string, unknown> }
          const fc = out.type === 'FeatureCollection' ? out : { type: 'FeatureCollection' as const, features: [out as FeatureCollection<Geometry>['features'][number]] }
          return { key, fc, count: fc.features.length }
        } catch {
          return null
        }
      })
      .filter((v): v is { key: string; fc: FeatureCollection<Geometry>; count: number } => Boolean(v))
      .sort((a, b) => b.count - a.count)
    if (!converted.length) throw new Error('TopoJSON objects could not be decoded')
    return asFc({ type: 'FeatureCollection', features: converted.flatMap((item) => item.fc.features) })
  }

  const t = (parsed as { type?: string }).type
  if (t === 'FeatureCollection') {
    return asFc(parsed as unknown as FeatureCollection<Geometry>)
  }
  if (t === 'Feature') {
    const f = parsed as unknown as FeatureCollection<Geometry>['features'][number]
    if (!f.geometry) throw new Error('The feature has no geometry')
    return asFc({ type: 'FeatureCollection', features: [f] })
  }
  /* A bare geometry (Polygon, MultiPolygon…) is accepted too. */
  if (t && /^(Point|MultiPoint|LineString|MultiLineString|Polygon|MultiPolygon|GeometryCollection)$/.test(t)) {
    return asFc({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', geometry: parsed as unknown as Geometry, properties: {} }],
    })
  }
  throw new Error('Unsupported map format. Use GeoJSON or TopoJSON in WGS84 (EPSG:4326).')
}

/* ------------------------------ Storage ------------------------------ */

async function idb<T>(op: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const db = await new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE, { keyPath: 'id' })
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  if (!db) throw new Error('idb-unavailable')
  try {
    return await op(db)
  } finally {
    db.close()
  }
}

const idbAll = (): Promise<StoredBasemap[]> =>
  idb((db) => new Promise((resolve, reject) => {
    const store = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE)
    const req = store.getAll()
    req.onsuccess = () => resolve((req.result as StoredBasemap[]).sort((a, b) => b.createdAt.localeCompare(a.createdAt)))
    req.onerror = () => reject(new Error('read failed'))
  }))

const idbPut = (record: StoredBasemap): Promise<void> =>
  idb((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite')
    tx.objectStore(DB_STORE).put(record)
    tx.oncomplete = () => resolve()
    tx.onabort = tx.onerror = () => reject(new Error('write failed'))
  }))

const idbDelete = (id: string): Promise<void> =>
  idb((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite')
    tx.objectStore(DB_STORE).delete(id)
    tx.oncomplete = () => resolve()
    tx.onerror = tx.onabort = () => reject(new Error('delete failed'))
  }))

const lsRead = (): StoredBasemap[] => {
  try {
    const raw = localStorage.getItem(LS_FALLBACK)
    return raw ? (JSON.parse(raw) as StoredBasemap[]) : []
  } catch {
    return []
  }
}
const lsWrite = (list: StoredBasemap[]) => {
  localStorage.setItem(LS_FALLBACK, JSON.stringify(list))
}

export async function loadBasemaps(): Promise<StoredBasemap[]> {
  const fallback = lsRead()
  try {
    const stored = await idbAll()
    const ids = new Set(stored.map((item) => item.id))
    return [...stored, ...fallback.filter((item) => !ids.has(item.id))].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  } catch {
    return fallback
  }
}

export async function saveBasemap(name: string, rawText: string, original?: File): Promise<StoredBasemap> {
  if (rawText.length > MAX_BYTES) {
    throw new Error('The file exceeds the 20 MB limit')
  }
  const fc = normalizeMapText(rawText)
  const text = JSON.stringify(fc)
  const record: StoredBasemap = {
    id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    name: name.trim() || 'My map',
    text,
    features: fc.features.length,
    size: text.length,
    createdAt: new Date().toISOString(),
    original,
    originalName: original?.name,
  }
  try {
    await idbPut(record)
  } catch {
    // localStorage cannot faithfully persist a Blob. Never report success after
    // silently losing an original file (including when quota is exceeded).
    if (original) throw new Error('Could not save the map and original file; check device storage and quota')
    /* localStorage fallback only for small maps */
    if (text.length > LS_FALLBACK_BYTES) throw new Error('The map is too large for browser storage')
    lsWrite([...lsRead().filter((r) => r.id !== record.id), record])
  }
  announceBasemap()
  return record
}

export async function removeBasemap(id: string): Promise<void> {
  const fallback = lsRead()
  const inFallback = fallback.some((record) => record.id === id)
  try {
    await idbDelete(id)
  } catch (error) {
    if (!inFallback) throw error
  }
  // A layer saved in fallback storage remains discoverable even after IndexedDB
  // becomes available again, and must be removed from both locations.
  if (inFallback) lsWrite(fallback.filter((record) => record.id !== id))
  if (getActiveBasemapId() === id) setActiveBasemapId(null)
  announceBasemap()
}

export const getActiveBasemapId = (): string | null => {
  try {
    return localStorage.getItem(ACTIVE_KEY)
  } catch {
    return null
  }
}

export const setActiveBasemapId = (id: string | null): void => {
  try {
    if (id) localStorage.setItem(ACTIVE_KEY, id)
    else localStorage.removeItem(ACTIVE_KEY)
  } catch { /* session keeps it in memory via the event */ }
  announceBasemap()
}

export async function getActiveBasemap(): Promise<StoredBasemap | null> {
  const id = getActiveBasemapId()
  if (!id) return null
  const all = await loadBasemaps()
  return all.find((r) => r.id === id) ?? null
}
