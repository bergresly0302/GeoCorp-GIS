import { useCallback, useEffect, useMemo, useState } from 'react'
import { BASEMAP_EVENT, loadBasemaps, normalizeMapText, type StoredBasemap } from '../../lib/basemap'
import { mergeOverlaySettings, moveOverlaySetting, normalizeOverlaySettings, type OverlaySetting, type VectorOverlay } from '../../lib/vectorOverlays'

const KEY = 'geocorp.map.vector-overlays.v1'
const readSettings = (): OverlaySetting[] => {
  try { return normalizeOverlaySettings(JSON.parse(localStorage.getItem(KEY) || '[]')) } catch { return [] }
}

/** Existing imported basemaps can optionally be composited on raster maps. */
export function useVectorOverlays() {
  const [maps, setMaps] = useState<StoredBasemap[]>([])
  const [settings, setSettings] = useState<OverlaySetting[]>(readSettings)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    let alive = true
    const sync = () => {
      void loadBasemaps().then((items) => {
        if (!alive) return
        setMaps(items)
        setSettings((old) => mergeOverlaySettings(old, items.map((item) => item.id)))
        setLoaded(true)
      }).catch(() => { if (alive) setLoaded(true) })
    }
    sync()
    window.addEventListener(BASEMAP_EVENT, sync)
    return () => { alive = false; window.removeEventListener(BASEMAP_EVENT, sync) }
  }, [])
  useEffect(() => {
    if (!loaded) return
    try { localStorage.setItem(KEY, JSON.stringify(settings)) } catch { /* preferences remain in memory */ }
  }, [loaded, settings])
  const overlays = useMemo(() => settings.flatMap((setting): VectorOverlay[] => {
    const map = maps.find((item) => item.id === setting.id)
    if (!map) return []
    try {
      const data = normalizeMapText(map.text)
      return [{ ...setting, name: map.name, data }]
    } catch { return [] }
  }), [maps, settings])
  const update = useCallback((id: string, patch: Partial<Pick<OverlaySetting, 'visible' | 'opacity' | 'labels'>>) => {
    setSettings((old) => normalizeOverlaySettings(old.map((item) => item.id === id ? { ...item, ...patch } : item)))
  }, [])
  const move = useCallback((id: string, delta: -1 | 1) => setSettings((old) => moveOverlaySetting(old, id, delta)), [])
  return { overlays, update, move }
}
