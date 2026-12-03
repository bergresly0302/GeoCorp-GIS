import type { FeatureCollection, Geometry } from 'geojson'

export type LayerBounds = [number, number, number, number]
export interface LayerFocus { bounds: LayerBounds; minZoom?: number; maxZoom?: number; token: number }

/** Bounds for drawable WGS84 positions; invalid and unsupported polar points are ignored. */
export function vectorBounds(data: FeatureCollection<Geometry>): LayerBounds | null {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity
  const coordinates = (value: unknown): void => {
    if (!Array.isArray(value)) return
    if (typeof value[0] === 'number' && typeof value[1] === 'number') {
      const [lng, lat] = value
      if (Number.isFinite(lng) && Number.isFinite(lat) && lng >= -180 && lng <= 180 && lat >= -85.05112878 && lat <= 85.05112878) {
        west = Math.min(west, lng); east = Math.max(east, lng); south = Math.min(south, lat); north = Math.max(north, lat)
      }
    } else value.forEach(coordinates)
  }
  const geometry = (value: Geometry | null): void => {
    if (!value) return
    if (value.type === 'GeometryCollection') value.geometries.forEach(geometry)
    else coordinates(value.coordinates)
  }
  data.features.forEach((feature) => geometry(feature.geometry))
  return Number.isFinite(west) ? [west, south, east, north] : null
}

/** Fit a WGS84 extent to a Web Mercator viewport, with room around the data. */
export function fitMercatorBounds(bounds: LayerBounds, width: number, height: number, minZoom = 0, maxZoom = 22) {
  const [west, south, east, north] = bounds
  const x = (lng: number) => (lng + 180) / 360
  const y = (lat: number) => {
    const sin = Math.sin(Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI / 180)
    return 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)
  }
  const x0 = x(west), x1 = x(east), y0 = y(north), y1 = y(south)
  const availableWidth = Math.max(1, width - 100), availableHeight = Math.max(1, height - 100)
  // A single point gets a useful local view rather than an unbounded zoom.
  const ideal = Math.min(Math.log2(availableWidth / (256 * Math.max(x1 - x0, 1e-12))), Math.log2(availableHeight / (256 * Math.max(y1 - y0, 1e-12))), 16)
  const zoom = Math.max(0, Math.min(44, Math.max(minZoom, Math.min(maxZoom, ideal))))
  const scale = 256 * 2 ** zoom
  return { camX: (x0 + x1) / 2 * scale, camY: (y0 + y1) / 2 * scale, zoom }
}
