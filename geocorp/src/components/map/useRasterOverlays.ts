import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
      const old = normalizeOverlaySettings(JSON.parse(localStorage.getItem(OLD_KEY) || '[]'))
      // The previously selected base was always visible regardless of v1 settings.
      if (!activeId) return old
      const migrated = mergeRetainedOverlaySettings(old, [activeId])
      return migrated.map((item) => item.id === activeId ? { ...item, visible: true, opacity: 1 } : item)
    } catch { return [] }
  })
  const lastActive = useRef(activeId)
  // Choosing a new base explicitly enables that source; a later manual toggle
  // can still hide it without changing the selected reference grid or camera.
  useEffect(() => {
    if (activeId === lastActive.current) return
    lastActive.current = activeId
    if (!activeId) return
    setSettings((old) => mergeRetainedOverlaySettings(old, [activeId]).map((item) => item.id === activeId ? { ...item, visible: true } : item))
  }, [activeId])
  const merged = useMemo(() => mergeRetainedOverlaySettings(settings, layers.map((layer) => layer.id)), [layers, settings])
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(merged)) } catch { /* memory-only */ } }, [merged])
  const overlays = useMemo(() => merged.flatMap((setting): RasterOverlay[] => {
    const layer = layers.find((item) => item.id === setting.id)
    return layer ? [{ layer, visible: setting.visible, opacity: setting.opacity }] : []
  }), [layers, merged])
  const update = useCallback((id: string, patch: Partial<Pick<OverlaySetting, 'visible' | 'opacity'>>) => {
    setSettings(normalizeOverlaySettings(merged.map((item) => item.id === id ? { ...item, ...patch } : item)))
  }, [merged])
  const move = useCallback((id: string, delta: -1 | 1) => setSettings(moveAvailableOverlaySetting(merged, layers.filter((layer) => layer.id !== activeId).map((layer) => layer.id), id, delta)), [merged, layers, activeId])
  return { overlays, update, move }
}
