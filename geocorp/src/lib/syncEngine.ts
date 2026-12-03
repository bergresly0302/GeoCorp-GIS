/**
 * Synchronization facade used by the UI.
 *
 * - Project-volume mode: the volume bootstrap (sidecar/profile_bootstrap.js)
 *   keeps every tab and device that opened the same volume in sync through a
 *   change feed. This module reads its status and registers the merge rules.
 * - Browser-only mode: the browser keeps tabs of the same browser in sync
 *   (storage events). There is no second device to reach; the status says so.
 *
 * Nothing here pretends to sync with a remote server.
 */
import { useSyncExternalStore } from 'react'
import { mergeJsonList, mergeJsonLog, mergeJsonObject, mergeRegistry } from './syncMerge'
import { recordSyncConflicts, SYNC_CONFLICTS_KEY } from './syncConflicts'

export type SyncMode = 'volume' | 'volume-legacy' | 'browser'
export interface SyncClient { id: string; label: string; lastSeen: number; self: boolean }
export interface SyncStatus {
  mode: SyncMode
  /** live = connected; offline = volume unreachable (retrying); failed = must reload; local = browser-only. */
  state: 'live' | 'offline' | 'failed' | 'local'
  lastSyncAt: string | null
  lastRemoteChangeAt: string | null
  clients: SyncClient[]
  merges: number
  remoteChanges: number
  lastError: string
}

interface VolumeSyncApi {
  mode: 'volume' | 'volume-legacy'
  clientId: string
  label: string
  status(): Omit<SyncStatus, 'mode'> & { state: 'live' | 'offline' | 'failed'; revision: number }
  subscribe(fn: () => void): () => void
  syncNow(): Promise<boolean>
  registerMerger(test: (key: string) => boolean, merge: (base: string | null, ours: string | null, theirs: string | null) => string | null | undefined): void
}
declare global { interface Window { __GEOCORP_SYNC__?: VolumeSyncApi } }

const volume = (): VolumeSyncApi | undefined => (typeof window !== 'undefined' ? window.__GEOCORP_SYNC__ : undefined)

/* --------------------------- browser-only mode ---------------------------- */
const listeners = new Set<() => void>()
const tabId = Math.random().toString(36).slice(2, 12)
const tabs = new Map<string, number>()
let browserStatus: SyncStatus = {
  mode: 'browser', state: 'local', lastSyncAt: null, lastRemoteChangeAt: null,
  clients: [], merges: 0, remoteChanges: 0, lastError: '',
}
let channel: BroadcastChannel | null = null
let pingTimer: ReturnType<typeof setInterval> | null = null
let browserStarted = false
type Unrefable = { unref?: () => void }
/** Announce this tab to the others only while someone displays the tab list. */
function openTabChannel() {
  if (channel || typeof BroadcastChannel !== 'function') return
  try {
    channel = new BroadcastChannel('geocorp-tabs-v1')
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; id?: string }
      if (!data || typeof data.id !== 'string' || data.id === tabId) return
      if (data.type === 'bye') tabs.delete(data.id)
      else { const isNew = !tabs.has(data.id); tabs.set(data.id, Date.now()); if (data.type === 'hello' && isNew) channel?.postMessage({ type: 'ping', id: tabId }) }
      publishBrowser({})
    }
    channel.postMessage({ type: 'hello', id: tabId })
    pingTimer = setInterval(() => { channel?.postMessage({ type: 'ping', id: tabId }); publishBrowser({}) }, 5000)
    // Never keep a non-browser runtime (tests, tooling) alive just for presence.
    ;(channel as unknown as Unrefable).unref?.()
    ;(pingTimer as unknown as Unrefable).unref?.()
  } catch { channel = null }
}
function closeTabChannel() {
  if (pingTimer) clearInterval(pingTimer)
  pingTimer = null
  if (!channel) return
  try { channel.postMessage({ type: 'bye', id: tabId }); channel.close() } catch { /* already closed */ }
  channel = null
  tabs.clear()
}
function browserLabel() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  return `${browser} · tab`
}
function publishBrowser(patch: Partial<SyncStatus>) {
  const now = Date.now()
  for (const [id, seen] of tabs) if (now - seen > 12000) tabs.delete(id)
  const clients: SyncClient[] = [{ id: tabId, label: browserLabel(), lastSeen: now, self: true },
    ...[...tabs].map(([id, seen]) => ({ id, label: browserLabel(), lastSeen: seen, self: false }))]
  browserStatus = { ...browserStatus, ...patch, clients }
  for (const fn of [...listeners]) fn()
}
function startBrowserMode() {
  if (browserStarted || typeof window === 'undefined') return
  browserStarted = true
  window.addEventListener('storage', (event) => {
    if (event.key && !event.key.startsWith('geocorp.')) return
    const at = new Date().toISOString()
    publishBrowser({ lastSyncAt: at, lastRemoteChangeAt: at, remoteChanges: browserStatus.remoteChanges + 1 })
  })
  window.addEventListener('pagehide', () => channel?.postMessage({ type: 'bye', id: tabId }))
  publishBrowser({ lastSyncAt: new Date().toISOString() })
}

/* ------------------------------- public API ------------------------------- */
let cached: SyncStatus | null = null
let cachedFrom: unknown = null
export function getSyncStatus(): SyncStatus {
  const api = volume()
  if (!api) { startBrowserMode(); return browserStatus }
  const raw = api.status()
  const key = JSON.stringify(raw)
  if (cached && cachedFrom === key) return cached
  cachedFrom = key
  cached = { mode: api.mode, state: raw.state, lastSyncAt: raw.lastSyncAt, lastRemoteChangeAt: raw.lastRemoteChangeAt, clients: raw.clients, merges: raw.merges, remoteChanges: raw.remoteChanges, lastError: raw.lastError }
  return cached
}

export function subscribeSync(fn: () => void): () => void {
  const api = volume()
  if (api) return api.subscribe(fn)
  startBrowserMode()
  listeners.add(fn)
  openTabChannel()
  return () => { listeners.delete(fn); if (!listeners.size) closeTabChannel() }
}

/** Pull the latest changes now. Resolves to whether anything new arrived. */
export async function syncNow(): Promise<boolean> {
  const api = volume()
  if (api) return api.syncNow()
  // Browser storage is already shared by this browser's tabs; nothing to pull.
  publishBrowser({ lastSyncAt: new Date().toISOString() })
  return false
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribeSync, getSyncStatus, getSyncStatus)
}

/** Number of other tabs/devices currently connected to the same data. */
export const otherClients = (status: SyncStatus) => status.clients.filter((client) => !client.self).length

let installed = false
/**
 * Register merge rules with the volume bootstrap. Must run before the first
 * storage write. Keys without a rule use "this write wins" on a conflict.
 */
export function installSyncMergers() {
  const api = volume()
  if (!api || installed) return
  installed = true
  const label = api.label
  api.registerMerger((key) => key === 'geocorp.records.v1', (base, ours, theirs) => {
    const result = mergeRegistry(base, ours, theirs)
    if (!result) return undefined
    recordSyncConflicts(result.conflicts.map((conflict) => ({
      recordId: conflict.id,
      name: conflict.kept.name || conflict.discarded.name || conflict.id,
      keptUpdatedAt: conflict.kept.updatedAt,
      discarded: conflict.discarded,
      discardedUpdatedAt: conflict.discarded.updatedAt,
      discardedFrom: conflict.keptSide === 'ours' ? 'other-device' : 'this-device',
      deviceLabel: label,
    })))
    return result.value
  })
  const lists = new Set(['geocorp.categories.v1', 'geocorp.fields.v1', 'geocorp.accounts.v1', 'geocorp.notifications.v1', SYNC_CONFLICTS_KEY])
  api.registerMerger((key) => lists.has(key), mergeJsonList)
  api.registerMerger((key) => key === 'geocorp.local-audit.v1', (base, ours, theirs) => mergeJsonLog(base, ours, theirs, 5000))
  const objects = new Set(['geocorp.prefs.v1', 'geocorp.rolePermissions.v1', 'geocorp.organization.v1'])
  api.registerMerger((key) => objects.has(key), mergeJsonObject)
}
