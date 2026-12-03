import type { Feature, FeatureCollection, Geometry, Position } from 'geojson'

/** Device-local presentation for an imported WGS84 GeoJSON/TopoJSON map. */
export interface OverlaySetting { id: string; visible: boolean; opacity: number; labels: boolean }
export interface VectorOverlay extends OverlaySetting { name: string; data: FeatureCollection<Geometry>; color?: string }

export const normalizeOverlaySettings = (raw: unknown): OverlaySetting[] => {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  return raw.flatMap((v): OverlaySetting[] => {
    if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !v.id || seen.has(v.id)) return []
    seen.add(v.id)
    const opacity = typeof v.opacity === 'number' && Number.isFinite(v.opacity) ? Math.max(0, Math.min(1, v.opacity)) : 0.8
    return [{ id: v.id, visible: v.visible === true, opacity, labels: v.labels === true }]
  })
}

/** Append new maps hidden, retaining the user's order and preferences. */
export const mergeOverlaySettings = (settings: OverlaySetting[], ids: string[]): OverlaySetting[] => {
  const available = new Set(ids)
  const current = normalizeOverlaySettings(settings).filter((item) => available.has(item.id))
  const seen = new Set(current.map((item) => item.id))
  return [...current, ...ids.filter((id) => !seen.has(id)).map((id) => ({ id, visible: false, opacity: 0.8, labels: false }))]
}

/** Keep unavailable IDs in place while layer metadata is still loading. */
export const mergeRetainedOverlaySettings = (settings: OverlaySetting[], ids: string[]): OverlaySetting[] => {
  const current = normalizeOverlaySettings(settings)
  const seen = new Set(current.map((item) => item.id))
  return [...current, ...ids.filter((id) => !seen.has(id)).map((id) => ({ id, visible: false, opacity: 0.8, labels: false }))]
}

/** Move among available layers without swapping with a temporarily missing ID. */
export const moveAvailableOverlaySetting = (settings: OverlaySetting[], ids: string[], id: string, delta: -1 | 1): OverlaySetting[] => {
  const available = new Set(ids)
  const positions = settings.flatMap((setting, i) => available.has(setting.id) ? [i] : [])
  const index = positions.findIndex((i) => settings[i].id === id)
  if (index < 0 || index + delta < 0 || index + delta >= positions.length) return settings
  const next = [...settings]
  const first = positions[index], second = positions[index + delta]
  ;[next[first], next[second]] = [next[second], next[first]]
  return next
}

export const moveOverlaySetting = (settings: OverlaySetting[], id: string, delta: -1 | 1): OverlaySetting[] => {
  const i = settings.findIndex((s) => s.id === id)
  const target = i + delta
  if (i < 0 || target < 0 || target >= settings.length) return settings
  const next = [...settings]
  ;[next[i], next[target]] = [next[target], next[i]]
  return next
}

type Project = (lng: number, lat: number) => [number, number]
const validPosition = (p: Position): boolean => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 85.05112878

/**
 * Draw supported WGS84 GeoJSON geometry in the same projection as raster tiles.
 * Lines are unwrapped at the antimeridian; nearby world copies are drawn to
 * avoid a line stretching across the entire map. Features outside Web Mercator
 * or with invalid coordinates are skipped, not silently clamped.
 */
export function drawVectorOverlays(ctx: CanvasRenderingContext2D, layers: VectorOverlay[], project: Project, worldWidth: number, mode: 'both' | 'geometry' | 'labels' = 'both'): void {
  if (!Number.isFinite(worldWidth) || worldWidth <= 0) return
  const trace = (points: Position[], shift: number, close: boolean): Position | null => {
    if (!Array.isArray(points)) return null
    let previousX: number | null = null
    let first: Position | null = null
    let started = false
    for (const point of points) {
      if (!validPosition(point)) { previousX = null; started = false; continue }
      let [x, y] = project(point[0], point[1])
      if (!Number.isFinite(x) || !Number.isFinite(y)) { previousX = null; started = false; continue }
      if (previousX !== null) x += Math.round((previousX - x) / worldWidth) * worldWidth
      if (!started) { ctx.moveTo(x + shift, y); first ??= point; started = true }
      else ctx.lineTo(x + shift, y)
      previousX = x
    }
    if (close && started) ctx.closePath()
    return first
  }

  const drawPoint = (p: Position, shift: number) => {
    if (!validPosition(p)) return
    const [x, y] = project(p[0], p[1])
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    ctx.beginPath(); ctx.arc(x + shift, y, 3, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
  }
  const drawGeometry = (geometry: Geometry, shift: number): void => {
    if (!geometry || typeof geometry !== 'object') return
    if (geometry.type === 'GeometryCollection' ? !Array.isArray(geometry.geometries) : !Array.isArray(geometry.coordinates)) return
    switch (geometry.type) {
      case 'Point': drawPoint(geometry.coordinates, shift); break
      case 'MultiPoint': geometry.coordinates.forEach((p) => drawPoint(p, shift)); break
      case 'LineString': ctx.beginPath(); trace(geometry.coordinates, shift, false); ctx.stroke(); break
      case 'MultiLineString': ctx.beginPath(); geometry.coordinates.forEach((line) => trace(line, shift, false)); ctx.stroke(); break
      case 'Polygon': ctx.beginPath(); geometry.coordinates.forEach((ring) => trace(ring, shift, true)); ctx.fill('evenodd'); ctx.stroke(); break
      case 'MultiPolygon':
        for (const polygon of geometry.coordinates) { if (!Array.isArray(polygon)) continue; ctx.beginPath(); polygon.forEach((ring) => trace(ring, shift, true)); ctx.fill('evenodd'); ctx.stroke() }
        break
      case 'GeometryCollection': geometry.geometries.forEach((item) => drawGeometry(item, shift)); break
    }
  }
  const firstPosition = (geometry: Geometry): Position | null => {
    if (!geometry || typeof geometry !== 'object') return null
    if (geometry.type === 'GeometryCollection' ? !Array.isArray(geometry.geometries) : !Array.isArray(geometry.coordinates)) return null
    switch (geometry.type) {
      case 'Point': return geometry.coordinates
      case 'MultiPoint': case 'LineString': return geometry.coordinates[0] ?? null
      case 'MultiLineString': case 'Polygon': return geometry.coordinates[0]?.[0] ?? null
      case 'MultiPolygon': return geometry.coordinates[0]?.[0]?.[0] ?? null
      case 'GeometryCollection': return geometry.geometries.length ? firstPosition(geometry.geometries[0]) : null
    }
  }
  for (const layer of layers) {
    if (!layer.visible || layer.opacity <= 0) continue
    ctx.save()
    ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity))
    const color = layer.color && /^#[0-9a-f]{6}$/i.test(layer.color) ? layer.color : '#ffd465'
    ctx.strokeStyle = color; ctx.fillStyle = `${color}47`; ctx.lineWidth = 1.5
    ctx.lineJoin = 'round'; ctx.lineCap = 'round'
    for (const feature of layer.data.features as Feature<Geometry>[]) {
      if (!feature.geometry) continue
      if (mode !== 'labels') for (const shift of [-worldWidth, 0, worldWidth]) drawGeometry(feature.geometry, shift)
      if (mode !== 'geometry' && layer.labels && typeof feature.properties?.name === 'string') {
        const p = firstPosition(feature.geometry)
        if (p && validPosition(p)) {
          const [x, y] = project(p[0], p[1])
          if (Number.isFinite(x) && Number.isFinite(y)) {
            ctx.save(); ctx.font = '12px sans-serif'; ctx.lineWidth = 3; ctx.strokeStyle = '#192022'; ctx.fillStyle = '#fff'
            for (const shift of [-worldWidth, 0, worldWidth]) { ctx.strokeText(feature.properties.name, x + shift + 4, y - 4); ctx.fillText(feature.properties.name, x + shift + 4, y - 4) }
            ctx.restore()
          }
        }
      }
    }
    ctx.restore()
  }
}
