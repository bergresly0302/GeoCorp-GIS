import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { readLayerPreference, writeLayerPreference } from '../../lib/rasterLayers'
import { readSelectedLayer } from '../../lib/layerSelection'

export type StackKind = 'raster' | 'vector'
export interface StackLayoutItem { key: string; kind: StackKind; id: string; inStack: boolean; color: string }
const KEY = 'geocorp.map.layer-stack.v1'
const EVENT = 'geocorp:layer-stack'
const defaultColor = '#ffd465'
const normalize = (value: unknown): StackLayoutItem[] => {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  return value.flatMap((v): StackLayoutItem[] => {
    if (!v || (v.kind !== 'raster' && v.kind !== 'vector') || typeof v.id !== 'string' || !v.id) return []
    const key = `${v.kind}:${v.id}`
    if (seen.has(key)) return []
    seen.add(key)
    return [{ key, kind: v.kind, id: v.id, inStack: v.inStack !== false, color: typeof v.color === 'string' && /^#[0-9a-f]{6}$/i.test(v.color) ? v.color : defaultColor }]
  })
}
const read = (): StackLayoutItem[] => { try { return normalize(JSON.parse(readLayerPreference(KEY) || '[]')) } catch { return [] } }

/** Shared ordered, reversible presentation; stored source data is not changed. */
export function useStackLayout(rasterIds: string[], vectorIds: string[]) {
  const [saved, setSaved] = useState<StackLayoutItem[]>(read)
  const current = useRef(saved)
  const forgotten = useRef(new Set<string>())
  useEffect(() => {
    const sync = () => { current.current = read(); setSaved(current.current) }
    const onStorage = (event: StorageEvent) => { if (event.key === KEY || event.key === null) sync() }
    window.addEventListener(EVENT, sync)
    window.addEventListener('storage', onStorage)
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener('storage', onStorage) }
  }, [])
  const items = useMemo(() => {
    const result = saved.filter((item) => !forgotten.current.has(item.key))
    const known = new Set(result.map((v) => v.key))
    for (const [kind, ids] of [['raster', rasterIds], ['vector', vectorIds]] as const) {
      for (const id of ids) {
        const key = `${kind}:${id}`
        if (!known.has(key) && !forgotten.current.has(key)) { known.add(key); result.push({ key, kind, id, inStack: true, color: defaultColor }) }
      }
    }
    return result
  }, [saved, rasterIds, vectorIds])
  const write = useCallback((next: StackLayoutItem[]) => {
    current.current = next
    setSaved(next)
    writeLayerPreference(KEY, JSON.stringify(next))
    window.dispatchEvent(new Event(EVENT))
  }, [])
  useEffect(() => {
    // Merge newly discovered IDs into the latest snapshot, not a stale render.
    const known = new Set(current.current.map((item) => item.key))
    const added = items.filter((item) => !known.has(item.key))
    if (added.length) {
      // Layers discovered later must not unexpectedly cover the user's last
      // explicit choice. Retain their relative order just below that choice.
      const selected = readSelectedLayer()
      const selectedIndex = selected ? current.current.findIndex((entry) => entry.key === `${selected.kind}:${selected.id}`) : -1
      if (selectedIndex < 0) write([...current.current, ...added])
      else write([...current.current.slice(0, selectedIndex), ...added, ...current.current.slice(selectedIndex)])
    }
  }, [items, write])
  const patch = useCallback((key: string, change: Partial<Pick<StackLayoutItem, 'inStack' | 'color'>>) => write(normalize(current.current.map((v) => v.key === key ? { ...v, ...change } : v))), [write])
  const move = useCallback((key: string, delta: -1 | 1, available: string[], baseKey?: string) => {
    const eligible = new Set(available)
    const latest = current.current
    const positions = latest.flatMap((v, index) => v.inStack && v.key !== baseKey && eligible.has(v.key) ? [index] : [])
    const index = positions.findIndex((i) => latest[i].key === key)
    if (index < 0 || index + delta < 0 || index + delta >= positions.length) return
    const next = [...latest]
    ;[next[positions[index]], next[positions[index + delta]]] = [next[positions[index + delta]], next[positions[index]]]
    write(next)
  }, [write])
  // Only the explicitly selected entry moves. All other entries, including
  // temporarily unavailable layers, retain their relative order and settings.
  const bringToFront = useCallback((key: string) => {
    const known = new Set(current.current.map((entry) => entry.key))
    const latest = [...current.current, ...items.filter((entry) => !known.has(entry.key) && !forgotten.current.has(entry.key))]
    const selected = latest.find((entry) => entry.key === key)
    if (!selected) return
    write([...latest.filter((entry) => entry.key !== key), { ...selected, inStack: true }])
  }, [items, write])
  const forget = useCallback((keys: string[]) => {
    keys.forEach((key) => forgotten.current.add(key))
    write(current.current.filter((item) => !forgotten.current.has(item.key)))
  }, [write])
  return { items, patch, move, bringToFront, forget }
}
