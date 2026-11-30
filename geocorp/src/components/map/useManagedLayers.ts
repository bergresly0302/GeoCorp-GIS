import { useCallback, useEffect, useMemo, useState } from 'react'
import { readLayerPreference, setActiveRasterId, writeLayerPreference } from '../../lib/rasterLayers'
import { useRasterLayers } from './useRasterLayers'
import { useRasterOverlays, type RasterOverlay } from './useRasterOverlays'
import type { VectorOverlay } from '../../lib/vectorOverlays'
import { useVectorOverlays } from './useVectorOverlays'
import { useStackLayout } from './useStackLayout'
import { clearSelectedLayer, selectLayerForViewer } from '../../lib/layerSelection'

/** One view model shared by Offline Maps and the main map. */
export function useManagedLayers() {
  const { layers: rasterLayers, activeLayer, activeId } = useRasterLayers()
  const raster = useRasterOverlays(rasterLayers, activeId)
  const vector = useVectorOverlays()
  const layout = useStackLayout(rasterLayers.map((v) => v.id), vector.overlays.map((v) => v.id))
  const worldBaseKey = 'geocorp.map.world-base-visible.v1'
  const worldBaseEvent = 'geocorp:world-base-visible'
  const [worldBaseVisible, setWorldBaseState] = useState(() => readLayerPreference(worldBaseKey) !== 'false')
  useEffect(() => {
    const sync = () => setWorldBaseState(readLayerPreference(worldBaseKey) !== 'false')
    const onStorage = (event: StorageEvent) => { if (event.key === worldBaseKey || event.key === null) sync() }
    window.addEventListener(worldBaseEvent, sync)
    window.addEventListener('storage', onStorage)
    sync()
    return () => { window.removeEventListener(worldBaseEvent, sync); window.removeEventListener('storage', onStorage) }
  }, [])
  const setWorldBaseVisible = useCallback((visible: boolean) => {
    writeLayerPreference(worldBaseKey, String(visible))
    window.dispatchEvent(new Event(worldBaseEvent))
  }, [])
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
  const referenceRaster = activeLayer ?? displayedRasters.find((entry) => entry.visible && entry.opacity > 0)?.layer ?? null
  // Only an explicit layer activation changes its presentation priority; other
  // layers stay enabled and background imagery remains a separate selection.
  const selectLayer = useCallback((kind: 'raster' | 'vector', id: string) => {
    layout.bringToFront(`${kind}:${id}`)
    selectLayerForViewer(kind, id)
  }, [layout.bringToFront])
  // Choosing a background never changes any layer's visibility or stack settings.
  const activateRaster = useCallback((id: string) => setActiveRasterId(id), [])
  const forgetDeletedVector = useCallback((id: string) => {
    clearSelectedLayer('vector', id)
    layout.forget([`vector:${id}`])
    vector.forget([id])
  }, [layout.forget, vector.forget])
  const forgetDeletedRaster = useCallback((id: string) => {
    const layer = rasterLayers.find((item) => item.id === id)
    const ids = layer?.packageId && !layer.builtin ? rasterLayers.filter((item) => item.packageId === layer.packageId).map((item) => item.id) : [id]
    ids.forEach((value) => clearSelectedLayer('raster', value))
    layout.forget(ids.map((value) => `raster:${value}`))
    raster.forget(ids)
  }, [rasterLayers, layout.forget, raster.forget])
  return { rasterLayers, activeLayer, activeId, referenceRaster, raster, vector, layout, drawingStack, displayedRasters, displayedVectors, worldBaseVisible, setWorldBaseVisible, activateRaster, selectLayer, forgetDeletedVector, forgetDeletedRaster }
}
export type ManagedLayers = ReturnType<typeof useManagedLayers>
