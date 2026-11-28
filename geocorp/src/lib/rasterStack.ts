import type { RasterLayer } from './rasterLayers'
import type { VectorOverlay } from './vectorOverlays'
import type { RasterOverlay } from '../components/map/useRasterOverlays'

export type DrawingLayer = { kind: 'raster'; item: RasterOverlay } | { kind: 'vector'; item: VectorOverlay }

/** Paint geometries in stack order, then all overlay labels above the stack. */
export function paintLayerStack(stack: DrawingLayer[], baseId: string | null, drawRaster: (item: RasterOverlay) => void, drawVector: (item: VectorOverlay) => void, drawLabels: (items: VectorOverlay[]) => void): void {
  const vectors: VectorOverlay[] = []
  for (const entry of stack) {
    if (!entry.item.visible || entry.item.opacity <= 0) continue
    if (entry.kind === 'raster') { if (entry.item.layer.id !== baseId) drawRaster(entry.item) }
    else { drawVector(entry.item); vectors.push(entry.item) }
  }
  drawLabels(vectors)
}

/** The background is independent: every enabled overlay keeps its own order,
 * opacity and visibility even when the background source changes. */
export function paintIndependentMap(background: RasterLayer, stack: DrawingLayer[], drawBackground: (layer: RasterLayer) => void, drawRaster: (item: RasterOverlay) => void, drawVector: (item: VectorOverlay) => void, drawLabels: (items: VectorOverlay[]) => void): void {
  drawBackground(background)
  paintLayerStack(stack, null, drawRaster, drawVector, drawLabels)
}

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
