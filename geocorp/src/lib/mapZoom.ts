/** Safe integer precision for Web Mercator world pixels at a 256-pixel tile size. */
export const MAX_SAFE_RASTER_VIEW_ZOOM = 44

/** Source-native tile zoom and UI magnification are distinct. */
export function rasterZoomBounds(minZoom: number, maxZoom: number): { min: number; max: number } {
  return {
    min: Math.min(minZoom, MAX_SAFE_RASTER_VIEW_ZOOM),
    max: Math.min(Math.max(minZoom, maxZoom + 3), MAX_SAFE_RASTER_VIEW_ZOOM),
  }
}
