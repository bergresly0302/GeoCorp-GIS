import { useCallback, useEffect, useRef, useState } from 'react'

export type MapTarget = 'satellite' | 'terrain'
export interface TargetSettings {
  enabled: Record<MapTarget, boolean>
  sources: Record<MapTarget, string | null>
  assignments: Record<string, Record<MapTarget, boolean>>
}
const KEY = 'geocorp.map.targets.v1'
const EVENT = 'geocorp:map-targets'
const defaults = (): TargetSettings => ({ enabled: { satellite: true, terrain: true }, sources: { satellite: null, terrain: null }, assignments: {} })
function read(): TargetSettings {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || '{}')
    const result = defaults()
    for (const target of ['satellite', 'terrain'] as const) {
      if (typeof value.enabled?.[target] === 'boolean') result.enabled[target] = value.enabled[target]
      if (typeof value.sources?.[target] === 'string') result.sources[target] = value.sources[target]
    }
    if (value.assignments && typeof value.assignments === 'object' && !Array.isArray(value.assignments)) {
      for (const [key, assignment] of Object.entries(value.assignments)) {
        if (assignment && typeof assignment === 'object') {
          const a = assignment as Partial<Record<MapTarget, boolean>>
          result.assignments[key] = { satellite: a.satellite !== false, terrain: a.terrain !== false }
        }
      }
    }
    return result
  } catch { return defaults() }
}
export function withRasterDefaults(settings: TargetSettings, layers: { id: string; kind: string }[]): TargetSettings {
  const assignments = { ...settings.assignments }
  for (const layer of layers) {
    const key = `raster:${layer.id}`
    if (!assignments[key] && (layer.kind === 'satellite' || layer.kind === 'terrain')) assignments[key] = { satellite: layer.kind === 'satellite', terrain: layer.kind === 'terrain' }
  }
  return { ...settings, assignments }
}
export const matchesTargets = (key: string, settings: TargetSettings): boolean => {
  const assignment = settings.assignments[key] ?? { satellite: true, terrain: true }
  return (settings.enabled.satellite && assignment.satellite) || (settings.enabled.terrain && assignment.terrain)
}
export function useMapTargets() {
  const [settings, setSettings] = useState(read)
  const current = useRef(settings)
  useEffect(() => {
    const sync = () => { current.current = read(); setSettings(current.current) }
    window.addEventListener(EVENT, sync)
    window.addEventListener('storage', sync)
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener('storage', sync) }
  }, [])
  const change = useCallback((update: (old: TargetSettings) => TargetSettings) => {
    // Read the latest persisted value so simultaneous controls do not overwrite one another.
    const next = update(current.current)
    current.current = next
    setSettings(next)
    try { localStorage.setItem(KEY, JSON.stringify(next)); window.dispatchEvent(new Event(EVENT)) } catch { /* memory only */ }
  }, [])
  const setEnabled = useCallback((target: MapTarget, enabled: boolean) => change((old) => ({ ...old, enabled: { ...old.enabled, [target]: enabled } })), [change])
  const setSource = useCallback((target: MapTarget, id: string | null) => change((old) => ({ ...old, sources: { ...old.sources, [target]: id } })), [change])
  const assign = useCallback((key: string, target: MapTarget, assigned: boolean, initial: Record<MapTarget, boolean> = { satellite: true, terrain: true }) => change((old) => ({ ...old, assignments: { ...old.assignments, [key]: { ...(old.assignments[key] ?? initial), [target]: assigned } } })), [change])
  return { settings, setEnabled, setSource, assign }
}
