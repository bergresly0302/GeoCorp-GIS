import { useCallback, useEffect, useMemo, useState } from 'react'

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
const read = (): StackLayoutItem[] => { try { return normalize(JSON.parse(localStorage.getItem(KEY) || '[]')) } catch { return [] } }

/** Shared ordered, reversible presentation; stored source data is not changed. */
export function useStackLayout(rasterIds: string[], vectorIds: string[]) {
  const [saved, setSaved] = useState<StackLayoutItem[]>(read)
  useEffect(() => {
    const sync = () => setSaved(read())
    window.addEventListener(EVENT, sync)
    window.addEventListener('storage', sync)
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener('storage', sync) }
  }, [])
  const items = useMemo(() => {
    const result = [...saved]
    const known = new Set(result.map((v) => v.key))
    for (const [kind, ids] of [['raster', rasterIds], ['vector', vectorIds]] as const) {
      for (const id of ids) {
        const key = `${kind}:${id}`
        if (!known.has(key)) { known.add(key); result.push({ key, kind, id, inStack: true, color: defaultColor }) }
      }
    }
    return result
  }, [saved, rasterIds, vectorIds])
  const write = useCallback((next: StackLayoutItem[]) => {
    setSaved(next)
    try { localStorage.setItem(KEY, JSON.stringify(next)); window.dispatchEvent(new Event(EVENT)) } catch { /* session only */ }
  }, [])
  useEffect(() => {
    if (items.length !== saved.length) write(items)
  }, [items, saved.length, write])
  const patch = useCallback((key: string, change: Partial<Pick<StackLayoutItem, 'inStack' | 'color'>>) => write(normalize(items.map((v) => v.key === key ? { ...v, ...change } : v))), [items, write])
  const move = useCallback((key: string, delta: -1 | 1, available: string[], baseKey?: string) => {
    const eligible = new Set(available)
    const positions = items.flatMap((v, index) => v.inStack && v.key !== baseKey && eligible.has(v.key) ? [index] : [])
    const index = positions.findIndex((i) => items[i].key === key)
    if (index < 0 || index + delta < 0 || index + delta >= positions.length) return
    const next = [...items]
    ;[next[positions[index]], next[positions[index + delta]]] = [next[positions[index + delta]], next[positions[index]]]
    write(next)
  }, [items, write])
  return { items, patch, move }
}
