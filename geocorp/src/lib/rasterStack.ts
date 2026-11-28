import type { RasterLayer } from './rasterLayers'

export interface RasterTileWindow {
  zoom: number
  pixelSize: number
  minX: number
  maxX: number
  minY: number
  maxY: number
}

/** Tile window on the same world-pixel grid as the camera, at each source's
 * own available tile zoom. No tiles exist when zoomed out below its minimum. */
export function rasterTileWindow(source: Pick<RasterLayer, 'minZoom' | 'maxZoom'>, viewZoom: number, left: number, top: number, width: number, height: number): RasterTileWindow | null {
  if (viewZoom < source.minZoom - 0.5) return null
  const zoom = Math.min(source.maxZoom, Math.max(source.minZoom, Math.round(viewZoom)))
  const pixelSize = 256 * 2 ** (viewZoom - zoom)
  const n = 2 ** zoom
  return {
    zoom, pixelSize,
    minX: Math.max(0, Math.floor(left / pixelSize)),
    maxX: Math.min(n - 1, Math.floor((left + width - 1) / pixelSize)),
    minY: Math.max(0, Math.floor(top / pixelSize)),
    maxY: Math.min(n - 1, Math.floor((top + height - 1) / pixelSize)),
  }
}
