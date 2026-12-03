import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BASEMAP_EVENT, BASEMAP_REVISION_KEY, loadBasemaps, normalizeMapText, type StoredBasemap } from '../../lib/basemap'
import { readLayerPreference, writeLayerPreference } from '../../lib/rasterLayers'
import { mergeRetainedOverlaySettings, moveOverlaySetting, normalizeOverlaySettings, type OverlaySetting, type VectorOverlay } from '../../lib/vectorOverlays'

const KEY = 'geocorp.map.vector-overlays.v1'
const EVENT = 'geocorp:vector-overlay-settings'
const readSettings = (): OverlaySetting[] => {
  try { return normalizeOverlaySettings(JSON.parse(readLayerPreference(KEY) || '[]')) } catch { return [] }
}

/** Imported maps and their presentation settings are shared between viewers. */
export function useVectorOverlays() {
  const [maps, setMaps] = useState<StoredBasemap[]>([])
  const [settings, setSettings] = useState<OverlaySetting[]>(readSettings)
  const current = useRef(settings)
  useEffect(() => {
    let alive = true
    let request = 0
    const syncMaps = () => {
      const sequence = ++request
      void loadBasemaps().then((items) => {
        // An older import/delete request must not replace a newer snapshot.
        if (alive && sequence === request) setMaps(items)
      }).catch(() => { /* keep the last known maps on read failure */ })
    }
    const syncSettings = () => {
      try { current.current = normalizeOverlaySettings(JSON.parse(readLayerPreference(KEY) || '[]')); setSettings(current.current) } catch { /* keep session settings */ }
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === KEY || event.key === null) syncSettings()
      if (event.key === BASEMAP_REVISION_KEY || event.key === null) syncMaps()
    }
    syncMaps()
    window.addEventListener(BASEMAP_EVENT, syncMaps)
    window.addEventListener(EVENT, syncSettings)
    window.addEventListener('storage', onStorage)
    return () => { alive = false; window.removeEventListener(BASEMAP_EVENT, syncMaps); window.removeEventListener(EVENT, syncSettings); window.removeEventListener('storage', onStorage) }
  }, [])
  const merged = useMemo(() => mergeRetainedOverlaySettings(settings, maps.map((item) => item.id)), [maps, settings])
  const overlays = useMemo(() => merged.flatMap((setting): VectorOverlay[] => {
    const map = maps.find((item) => item.id === setting.id)
    if (!map) return []
    try {
      const data = normalizeMapText(map.text)
      return [{ ...setting, name: map.name, data }]
    } catch { return [] }
  }), [maps, merged])
  const write = useCallback((next: OverlaySetting[]) => {
    current.current = next
    setSettings(next)
    writeLayerPreference(KEY, JSON.stringify(next))
    window.dispatchEvent(new Event(EVENT))
  }, [])
  const update = useCallback((id: string, patch: Partial<Pick<OverlaySetting, 'visible' | 'opacity' | 'labels'>>) => {
    const latest = mergeRetainedOverlaySettings(current.current, [...maps.map((item) => item.id), id])
    write(normalizeOverlaySettings(latest.map((item) => item.id === id ? { ...item, ...patch } : item)))
  }, [maps, write])
  const move = useCallback((id: string, delta: -1 | 1) => write(moveOverlaySetting(mergeRetainedOverlaySettings(current.current, maps.map((item) => item.id)), id, delta)), [maps, write])
  const forget = useCallback((ids: string[]) => {
    const removed = new Set(ids)
    write(current.current.filter((item) => !removed.has(item.id)))
  }, [write])
  return { overlays, update, move, forget }
}
