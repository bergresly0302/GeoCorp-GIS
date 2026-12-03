/**
 * Versions of a company that were not kept when two tabs or devices edited the
 * same record at the same time. Synchronization keeps the newest edit and
 * records the other copy here, so the user can review it and restore it with
 * one click. Stored like other app data (and therefore synchronized too).
 */
import { useSyncExternalStore } from 'react'
import type { Company } from './types'

export const SYNC_CONFLICTS_KEY = 'geocorp.syncConflicts.v1'
const EVENT = 'geocorp:sync-conflicts'
const LIMIT = 200

export interface SyncConflict {
  id: string
  at: string
  recordId: string
  name: string
  /** The version that is now in the registry. */
  keptUpdatedAt: string
  /** The version that was set aside. */
  discarded: Company
  discardedUpdatedAt: string
  /** Where the set-aside version came from, from the point of view of the device that merged. */
  discardedFrom: 'this-device' | 'other-device'
  deviceLabel?: string
}

function valid(value: unknown): value is SyncConflict[] {
  return Array.isArray(value) && value.every((item) => item && typeof item.id === 'string' && typeof item.recordId === 'string' && typeof item.at === 'string' && item.discarded && typeof item.discarded === 'object')
}

let cacheRaw: string | null | undefined
let cacheList: SyncConflict[] = []
export function readSyncConflicts(): SyncConflict[] {
  try {
    const raw = localStorage.getItem(SYNC_CONFLICTS_KEY)
    if (raw === cacheRaw) return cacheList
    cacheRaw = raw
    const parsed: unknown = raw ? JSON.parse(raw) : []
    cacheList = valid(parsed) ? parsed : []
  } catch { cacheList = [] }
  return cacheList
}

function write(next: SyncConflict[]): boolean {
  try {
    localStorage.setItem(SYNC_CONFLICTS_KEY, JSON.stringify(next.slice(-LIMIT)))
    window.dispatchEvent(new Event(EVENT))
    return true
  } catch { return false }
}

const pending: SyncConflict[] = []
let flushTimer: ReturnType<typeof setTimeout> | null = null
/**
 * Queue conflicts for saving. Mergers run inside a storage write, so the log is
 * written on the next task rather than re-entrantly. Duplicate records of the
 * same set-aside version are ignored.
 */
export function recordSyncConflicts(items: Omit<SyncConflict, 'id' | 'at'>[]) {
  if (!items.length) return
  const at = new Date().toISOString()
  for (const item of items) pending.push({ ...item, id: `sc-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`, at })
  if (flushTimer) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    const current = readSyncConflicts()
    const key = (c: SyncConflict) => `${c.recordId}|${c.discardedUpdatedAt}|${c.keptUpdatedAt}`
    const known = new Set(current.map(key))
    const fresh = pending.splice(0).filter((item) => { const k = key(item); if (known.has(k)) return false; known.add(k); return true })
    if (fresh.length) write([...current, ...fresh])
  }, 0)
}

export function dismissSyncConflict(id: string): boolean {
  const current = readSyncConflicts()
  if (!current.some((item) => item.id === id)) return true
  return write(current.filter((item) => item.id !== id))
}

export function dismissAllSyncConflicts(): boolean {
  return readSyncConflicts().length === 0 || write([])
}

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => { if (event.key === SYNC_CONFLICTS_KEY || event.key === null) listener() }
  window.addEventListener(EVENT, listener)
  window.addEventListener('storage', onStorage)
  return () => { window.removeEventListener(EVENT, listener); window.removeEventListener('storage', onStorage) }
}

export function useSyncConflicts(): SyncConflict[] {
  return useSyncExternalStore(subscribe, readSyncConflicts, readSyncConflicts)
}
