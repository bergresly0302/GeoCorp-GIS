import { useCallback, useEffect, useState } from 'react'
import { readLayerPreference, writeLayerPreference, type BackgroundKind } from '../../lib/rasterLayers'

export type LayerView = BackgroundKind
interface Entry { enabled: boolean; view: LayerView | null }
interface ViewState { view: LayerView; layers: Record<string, Entry> }
const KEY = 'geocorp.map.layer-views.v1'
const EVENT = 'geocorp:layer-views'
const empty = (): ViewState => ({ view: 'satellite', layers: {} })
function read(): ViewState {
  try {
    const raw = JSON.parse(readLayerPreference(KEY) || 'null')
    if (!raw || typeof raw !== 'object') return empty()
    const layers: Record<string, Entry> = {}
    if (raw.layers && typeof raw.layers === 'object') for (const [key, value] of Object.entries(raw.layers)) {
      if (!/^(raster|vector):.+/.test(key) || !value || typeof value !== 'object') continue
      const item = value as Entry
      layers[key] = { enabled: item.enabled === true, view: item.view === 'satellite' || item.view === 'terrain' ? item.view : null }
    }
    return { view: raw.view === 'terrain' ? 'terrain' : 'satellite', layers }
  } catch { return empty() }
}
function write(next: ViewState) {
  writeLayerPreference(KEY, JSON.stringify(next))
  window.dispatchEvent(new Event(EVENT))
}
/** Unmentioned layers are inactive and unassigned, including existing and new imports. */
export function useLayerViews() {
  const [state, setState] = useState(read)
  useEffect(() => {
    const sync = () => setState(read())
    const storage = (event: StorageEvent) => { if (event.key === KEY || event.key === null) sync() }
    window.addEventListener(EVENT, sync)
    window.addEventListener('storage', storage)
    sync()
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener('storage', storage) }
  }, [])
  const setView = useCallback((view: LayerView) => write({ ...read(), view }), [])
  const setLayer = useCallback((key: string, patch: Partial<Entry>) => {
    const latest = read()
    const old = latest.layers[key] ?? { enabled: false, view: null }
    write({ ...latest, layers: { ...latest.layers, [key]: { ...old, ...patch } } })
  }, [])
  const forget = useCallback((keys: string[]) => {
    const latest = read()
    keys.forEach((key) => delete latest.layers[key])
    write(latest)
  }, [])
  return { ...state, setView, setLayer, forget }
}
