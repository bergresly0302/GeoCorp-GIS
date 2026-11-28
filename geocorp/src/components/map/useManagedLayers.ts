import { useCallback, useEffect, useMemo, useState } from 'react'
import { setActiveRasterId } from '../../lib/rasterLayers'
import { useRasterLayers } from './useRasterLayers'
import { useRasterOverlays, type RasterOverlay } from './useRasterOverlays'
import type { VectorOverlay } from '../../lib/vectorOverlays'
import { useVectorOverlays } from './useVectorOverlays'
import { useStackLayout } from './useStackLayout'

/** One view model shared by Offline Maps and the main map. */
export function useManagedLayers() {
  const { layers: rasterLayers, activeLayer, activeId } = useRasterLayers()
  const raster = useRasterOverlays(rasterLayers, activeId)
  const vector = useVectorOverlays()
  const layout = useStackLayout(rasterLayers.map((v) => v.id), vector.overlays.map((v) => v.id))
  const [worldBaseVisible, setWorldBaseVisible] = useState(() => {
    try { return localStorage.getItem('geocorp.map.world-base-visible.v1') !== 'false' } catch { return true }
  })
  useEffect(() => { try { localStorage.setItem('geocorp.map.world-base-visible.v1', String(worldBaseVisible)) } catch { /* memory only */ } }, [worldBaseVisible])
  const drawingStack = useMemo(() => layout.items.flatMap<{ kind: 'raster'; item: RasterOverlay } | { kind: 'vector'; item: VectorOverlay }>((entry) => {
    if (!entry.inStack) return []
    if (entry.kind === 'raster') {
      const item = raster.overlays.find((v) => v.layer.id === entry.id)
      return item ? [{ kind: 'raster' as const, item }] : []
    }
    const item = vector.overlays.find((v) => v.id === entry.id)
    return item ? [{ kind: 'vector' as const, item: { ...item, color: entry.color } }] : []
  }), [layout.items, raster.overlays, vector.overlays])
  const displayedRasters = drawingStack.flatMap((v) => v.kind === 'raster' ? [v.item] : [])
  const displayedVectors = drawingStack.flatMap((v) => v.kind === 'vector' ? [v.item] : [])
  // Choosing a background never changes any layer's visibility or stack settings.
  const activateRaster = useCallback((id: string) => setActiveRasterId(id), [])
  const forgetDeletedVector = useCallback((id: string) => {
    layout.forget([`vector:${id}`])
    vector.forget([id])
  }, [layout.forget, vector.forget])
  const forgetDeletedRaster = useCallback((id: string) => {
    const layer = rasterLayers.find((item) => item.id === id)
    const ids = layer?.packageId && !layer.builtin ? rasterLayers.filter((item) => item.packageId === layer.packageId).map((item) => item.id) : [id]
    layout.forget(ids.map((value) => `raster:${value}`))
    raster.forget(ids)
  }, [rasterLayers, layout.forget, raster.forget])
  return { rasterLayers, activeLayer, activeId, raster, vector, layout, drawingStack, displayedRasters, displayedVectors, worldBaseVisible, setWorldBaseVisible, activateRaster, forgetDeletedVector, forgetDeletedRaster }
}
export type ManagedLayers = ReturnType<typeof useManagedLayers>
