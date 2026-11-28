import { useCallback, useEffect, useMemo, useState } from 'react'
import type { RasterLayer } from '../../lib/rasterLayers'
import { mergeRetainedOverlaySettings, moveAvailableOverlaySetting, normalizeOverlaySettings, type OverlaySetting } from '../../lib/vectorOverlays'

const KEY = 'geocorp.map.raster-overlays.v1'
export interface RasterOverlay { layer: RasterLayer; visible: boolean; opacity: number }

/** The base layer is always drawn first; these independent layers are above it. */
export function useRasterOverlays(layers: RasterLayer[]) {
  const [settings, setSettings] = useState<OverlaySetting[]>(() => {
    try { return normalizeOverlaySettings(JSON.parse(localStorage.getItem(KEY) || '[]')) } catch { return [] }
  })
  // Layer lists can initially contain only bundled layers while IndexedDB loads.
  // Keep settings for temporarily missing IDs so imported-layer preferences survive.
  const merged = useMemo(() => mergeRetainedOverlaySettings(settings, layers.map((layer) => layer.id)), [layers, settings])
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(merged)) } catch { /* memory-only */ } }, [merged])
  const overlays = useMemo(() => merged.flatMap((setting): RasterOverlay[] => {
    const layer = layers.find((item) => item.id === setting.id)
    return layer ? [{ layer, visible: setting.visible, opacity: setting.opacity }] : []
  }), [layers, merged])
  const update = useCallback((id: string, patch: Partial<Pick<OverlaySetting, 'visible' | 'opacity'>>) => {
    setSettings(normalizeOverlaySettings(merged.map((item) => item.id === id ? { ...item, ...patch } : item)))
  }, [merged])
  const move = useCallback((id: string, delta: -1 | 1) => setSettings(moveAvailableOverlaySetting(merged, layers.map((layer) => layer.id), id, delta)), [merged, layers])
  return { overlays, update, move }
}
