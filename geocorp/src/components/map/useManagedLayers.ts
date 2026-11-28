import { useCallback, useEffect, useMemo, useState } from 'react'
import { pickLayerForKind, setActiveRasterId } from '../../lib/rasterLayers'
import { matchesTargets, useMapTargets, withRasterDefaults, type MapTarget } from './useMapTargets'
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
  const targetPrefs = useMapTargets()
  const settings = useMemo(() => withRasterDefaults(targetPrefs.settings, rasterLayers), [rasterLayers, targetPrefs.settings])
  const assign = useCallback((key: string, target: MapTarget, value: boolean) => targetPrefs.assign(key, target, value, settings.assignments[key]), [targetPrefs.assign, settings.assignments])
  const targets = { ...targetPrefs, settings, assign }
  const [worldBaseVisible, setWorldBaseVisible] = useState(() => {
    try { return localStorage.getItem('geocorp.map.world-base-visible.v1') !== 'false' } catch { return true }
  })
  useEffect(() => { try { localStorage.setItem('geocorp.map.world-base-visible.v1', String(worldBaseVisible)) } catch { /* memory only */ } }, [worldBaseVisible])
  const drawingStack = useMemo(() => layout.items.flatMap<{ kind: 'raster'; item: RasterOverlay } | { kind: 'vector'; item: VectorOverlay }>((entry) => {
    if (!entry.inStack || !matchesTargets(entry.key, targets.settings)) return []
    if (entry.kind === 'raster') {
      const item = raster.overlays.find((v) => v.layer.id === entry.id)
      return item ? [{ kind: 'raster' as const, item }] : []
    }
    const item = vector.overlays.find((v) => v.id === entry.id)
    return item ? [{ kind: 'vector' as const, item: { ...item, color: entry.color } }] : []
  }), [layout.items, raster.overlays, vector.overlays, targets.settings])
  const displayedRasters = drawingStack.flatMap((v) => v.kind === 'raster' ? [v.item] : [])
  const displayedVectors = drawingStack.flatMap((v) => v.kind === 'vector' ? [v.item] : [])
  const activateRaster = useCallback((id: string) => {
    const entry = layout.items.find((v) => v.kind === 'raster' && v.id === id)
    if (entry && !entry.inStack) layout.patch(entry.key, { inStack: true })
    const current = raster.overlays.find((entry) => entry.layer.id === id)
    raster.update(id, { visible: true, ...(current?.opacity === 0 ? { opacity: 1 } : {}) })
    setActiveRasterId(id)
  }, [layout.items, layout.patch, raster.update, raster.overlays])
  const sourceFor = useCallback((target: MapTarget) => {
    const id = targets.settings.sources[target]
    return (id ? rasterLayers.find((item) => item.id === id) : undefined) ?? pickLayerForKind(rasterLayers, target, activeLayer)
  }, [targets.settings.sources, rasterLayers, activeLayer])
  const chooseSource = useCallback((target: MapTarget, id: string) => {
    const entry = layout.items.find((v) => v.kind === 'raster' && v.id === id)
    if (!entry) return
    targets.setSource(target, id)
    targets.assign(entry.key, target, true)
    targets.setEnabled(target, true)
    activateRaster(id)
  }, [layout.items, targets.setSource, targets.assign, targets.setEnabled, activateRaster])
  return { rasterLayers, activeLayer, activeId, raster, vector, layout, targets, sourceFor, chooseSource, drawingStack, displayedRasters, displayedVectors, worldBaseVisible, setWorldBaseVisible, activateRaster }
}
export type ManagedLayers = ReturnType<typeof useManagedLayers>
