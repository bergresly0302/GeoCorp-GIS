import { useCallback, useEffect, useMemo, useState } from 'react'
import type { RasterLayer } from '../../lib/rasterLayers'
import { mergeRetainedOverlaySettings, moveAvailableOverlaySetting, normalizeOverlaySettings, type OverlaySetting } from '../../lib/vectorOverlays'

const KEY = 'geocorp.map.raster-overlays.v2'
const OLD_KEY = 'geocorp.map.raster-overlays.v1'
export interface RasterOverlay { layer: RasterLayer; visible: boolean; opacity: number }

export function useRasterOverlays(layers: RasterLayer[], activeId: string | null) {
  const [settings, setSettings] = useState<OverlaySetting[]>(() => {
    try {
      const current = localStorage.getItem(KEY)
      if (current !== null) return normalizeOverlaySettings(JSON.parse(current))
      const previous = localStorage.getItem(OLD_KEY)
      const old = normalizeOverlaySettings(JSON.parse(previous || '[]'))
      // Only migrate an existing v1 base; a new background is not implicitly an overlay.
      if (!activeId || previous === null) return old
      const migrated = mergeRetainedOverlaySettings(old, [activeId])
      return migrated.map((item) => item.id === activeId ? { ...item, visible: true, opacity: 1 } : item)
    } catch { return [] }
  })
  const merged = useMemo(() => mergeRetainedOverlaySettings(settings, layers.map((layer) => layer.id)), [layers, settings])
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(merged)) } catch { /* memory-only */ } }, [merged])
  const overlays = useMemo(() => merged.flatMap((setting): RasterOverlay[] => {
    const layer = layers.find((item) => item.id === setting.id)
    return layer ? [{ layer, visible: setting.visible, opacity: setting.opacity }] : []
  }), [layers, merged])
  const update = useCallback((id: string, patch: Partial<Pick<OverlaySetting, 'visible' | 'opacity'>>) => {
    setSettings((old) => normalizeOverlaySettings(mergeRetainedOverlaySettings(old, [...layers.map((layer) => layer.id), id]).map((item) => item.id === id ? { ...item, ...patch } : item)))
  }, [layers])
  const move = useCallback((id: string, delta: -1 | 1) => setSettings(moveAvailableOverlaySetting(merged, layers.filter((layer) => layer.id !== activeId).map((layer) => layer.id), id, delta)), [merged, layers, activeId])
  return { overlays, update, move }
}
