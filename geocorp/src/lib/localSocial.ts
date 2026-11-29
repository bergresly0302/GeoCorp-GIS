/** Local demo-only profiles and messages. Browser storage is not a security boundary. */
import { getSession, listMessageRecipients } from './auth'

const PHOTO_PREFIX = 'geocorp.profile-photo.v1.'
const MESSAGE_PREFIX = 'geocorp.message.v1.'
const SOCIAL_EVENT = 'geocorp:social'
export const MAX_PHOTO_BYTES = 2 * 1024 * 1024
export const MAX_MESSAGE_LENGTH = 4000
export type LocalMessage = { id: string; from: string; to: string; body: string; at: string }
export type SocialError = 'unauthorized' | 'recipient' | 'message' | 'type' | 'size' | 'storage'
export type SocialResult = { ok: true } | { ok: false; error: SocialError }

export function ownPhoto(): string | null {
  const id = getSession()?.accountId
  if (!id) return null
  try {
    const value = localStorage.getItem(PHOTO_PREFIX + id)
    return value && /^data:image\/(png|jpeg|webp);base64,/i.test(value) ? value : null
  } catch { return null }
}

/** Account ID is captured before async file reading to prevent saving into a different session. */
export function saveOwnPhoto(expectedAccountId: string, data: string | null): SocialResult {
  const id = getSession()?.accountId
  if (!id || id !== expectedAccountId) return { ok: false, error: 'unauthorized' }
  if (data !== null && !/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(data)) return { ok: false, error: 'type' }
  if (data !== null && data.length > Math.ceil(MAX_PHOTO_BYTES / 3) * 4 + 32) return { ok: false, error: 'size' }
  try {
    if (data === null) localStorage.removeItem(PHOTO_PREFIX + id)
    else localStorage.setItem(PHOTO_PREFIX + id, data)
    window.dispatchEvent(new Event(SOCIAL_EVENT))
    return { ok: true }
  } catch { return { ok: false, error: 'storage' } }
}

export function listOwnMessages(): { ok: true; messages: LocalMessage[] } | { ok: false; error: 'storage' | 'unauthorized' } {
  const id = getSession()?.accountId
  if (!id) return { ok: false, error: 'unauthorized' }
  try {
    const messages: LocalMessage[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(MESSAGE_PREFIX)) continue
      try {
        const m = JSON.parse(localStorage.getItem(key) ?? '') as LocalMessage
        if (m && typeof m.id === 'string' && typeof m.from === 'string' && typeof m.to === 'string' && typeof m.body === 'string' && typeof m.at === 'string' && (m.from === id || m.to === id)) messages.push(m)
      } catch { /* ignore malformed individual entries */ }
    }
    messages.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
    return { ok: true, messages }
  } catch { return { ok: false, error: 'storage' } }
}

export function sendMessage(to: string, body: string): SocialResult {
  const from = getSession()?.accountId
  if (!from) return { ok: false, error: 'unauthorized' }
  const text = body.trim()
  if (!text || text.length > MAX_MESSAGE_LENGTH) return { ok: false, error: 'message' }
  if (!listMessageRecipients().some((recipient) => recipient.id === to)) return { ok: false, error: 'recipient' }
  const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
  const message: LocalMessage = { id, from, to, body: text, at: new Date().toISOString() }
  try {
    // Each message gets its own key so writes in different tabs cannot overwrite the conversation.
    localStorage.setItem(MESSAGE_PREFIX + id, JSON.stringify(message))
    window.dispatchEvent(new Event(SOCIAL_EVENT))
    return { ok: true }
  } catch { return { ok: false, error: 'storage' } }
}

export function subscribeSocial(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(PHOTO_PREFIX) || event.key.startsWith(MESSAGE_PREFIX) || event.key === 'geocorp.accounts.v1') listener()
  }
  window.addEventListener(SOCIAL_EVENT, listener)
  window.addEventListener('storage', onStorage)
  return () => { window.removeEventListener(SOCIAL_EVENT, listener); window.removeEventListener('storage', onStorage) }
}
