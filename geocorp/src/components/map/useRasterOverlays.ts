import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { readLayerPreference, writeLayerPreference, type RasterLayer } from '../../lib/rasterLayers'
import { mergeRetainedOverlaySettings, moveAvailableOverlaySetting, normalizeOverlaySettings, type OverlaySetting } from '../../lib/vectorOverlays'

const KEY = 'geocorp.map.raster-overlays.v2'
const OLD_KEY = 'geocorp.map.raster-overlays.v1'
const EVENT = 'geocorp:raster-overlay-settings'
export interface RasterOverlay { layer: RasterLayer; visible: boolean; opacity: number }

function initialSettings(activeId: string | null): OverlaySetting[] {
  try {
    const current = readLayerPreference(KEY)
    if (current !== null) return normalizeOverlaySettings(JSON.parse(current))
    const previous = readLayerPreference(OLD_KEY)
    const old = normalizeOverlaySettings(JSON.parse(previous || '[]'))
    // Only migrate an existing v1 base; a new background is not implicitly an overlay.
    if (!activeId || previous === null) return old
    return mergeRetainedOverlaySettings(old, [activeId]).map((item) => item.id === activeId ? { ...item, visible: true, opacity: 1 } : item)
  } catch { return [] }
}

export function useRasterOverlays(layers: RasterLayer[], activeId: string | null) {
  const [settings, setSettings] = useState<OverlaySetting[]>(() => initialSettings(activeId))
  const current = useRef(settings)
  useEffect(() => {
    const sync = () => {
      try {
        const raw = readLayerPreference(KEY)
        if (raw === null) return
        current.current = normalizeOverlaySettings(JSON.parse(raw))
        setSettings(current.current)
      } catch { /* keep session settings */ }
    }
    const onStorage = (event: StorageEvent) => { if (event.key === KEY || event.key === null) sync() }
    window.addEventListener(EVENT, sync)
    window.addEventListener('storage', onStorage)
    try {
      // Persist a v1 migration once without overwriting another instance's work.
      if (readLayerPreference(KEY) === null) writeLayerPreference(KEY, JSON.stringify(current.current))
      else sync()
    } catch { /* settings remain in memory */ }
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener('storage', onStorage) }
  }, [])
  const merged = useMemo(() => mergeRetainedOverlaySettings(settings, layers.map((layer) => layer.id)), [layers, settings])
  const overlays = useMemo(() => merged.flatMap((setting): RasterOverlay[] => {
    const layer = layers.find((item) => item.id === setting.id)
    return layer ? [{ layer, visible: setting.visible, opacity: setting.opacity }] : []
  }), [layers, merged])
  const write = useCallback((next: OverlaySetting[]) => {
    current.current = next
    setSettings(next)
    writeLayerPreference(KEY, JSON.stringify(next))
    window.dispatchEvent(new Event(EVENT))
  }, [])
  const update = useCallback((id: string, patch: Partial<Pick<OverlaySetting, 'visible' | 'opacity'>>) => {
    const latest = mergeRetainedOverlaySettings(current.current, [...layers.map((layer) => layer.id), id])
    write(normalizeOverlaySettings(latest.map((item) => item.id === id ? { ...item, ...patch } : item)))
  }, [layers, write])
  const move = useCallback((id: string, delta: -1 | 1) => {
    const latest = mergeRetainedOverlaySettings(current.current, layers.map((layer) => layer.id))
    write(moveAvailableOverlaySetting(latest, layers.filter((layer) => layer.id !== activeId).map((layer) => layer.id), id, delta))
  }, [layers, activeId, write])
  const forget = useCallback((ids: string[]) => {
    const removed = new Set(ids)
    write(current.current.filter((item) => !removed.has(item.id)))
  }, [write])
  return { overlays, update, move, forget }
}
