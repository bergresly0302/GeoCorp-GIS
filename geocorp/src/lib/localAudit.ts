import { useEffect, useState } from 'react'

/** Best-effort, device-local activity history. It is not tamper-resistant. */
export type LocalAuditAction = 'created' | 'updated' | 'archived' | 'restored' | 'removed'
export interface LocalAuditEvent {
  id: string
  at: string
  actor: string
  action: LocalAuditAction
  companyId: string
  companyName: string
}
const KEY = 'geocorp.local-audit.v1'
const EVENT = 'geocorp:local-audit'
const LIMIT = 5000
const validAction = new Set<LocalAuditAction>(['created', 'updated', 'archived', 'restored', 'removed'])
export function readLocalAudit(): { events: LocalAuditEvent[]; error: boolean } {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { events: [], error: false }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed) || !parsed.every((v) => v && typeof v.id === 'string' && typeof v.at === 'string' && typeof v.actor === 'string' && validAction.has(v.action) && typeof v.companyId === 'string' && typeof v.companyName === 'string')) return { events: [], error: true }
    return { events: parsed as LocalAuditEvent[], error: false }
  } catch { return { events: [], error: true } }
}
export function appendLocalAudit(events: LocalAuditEvent[]): boolean {
  if (!events.length) return true
  const current = readLocalAudit()
  if (current.error) return false // Never overwrite an unreadable history.
  try {
    localStorage.setItem(KEY, JSON.stringify([...current.events, ...events].slice(-LIMIT)))
    window.dispatchEvent(new Event(EVENT))
    return true
  } catch { return false }
}
export function useLocalAudit() {
  const [state, setState] = useState(readLocalAudit)
  useEffect(() => {
    const update = () => setState(readLocalAudit())
    const onStorage = (event: StorageEvent) => { if (event.key === KEY || event.key === null) update() }
    window.addEventListener(EVENT, update)
    window.addEventListener('storage', onStorage)
    update()
    return () => { window.removeEventListener(EVENT, update); window.removeEventListener('storage', onStorage) }
  }, [])
  return state
}
