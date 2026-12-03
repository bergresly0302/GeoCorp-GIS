/** Local demonstration only: no client-side API can secure browser storage. */
import { getSession, listMessageRecipients, readAccounts } from './auth'

const PHOTO_PREFIX = 'geocorp.profile-photo.v1.'
const MESSAGE_PREFIX = 'geocorp.message.v1.'
const PREFIX = 'geocorp.social.v2.'
const SOCIAL_EVENT = 'geocorp:social'
export const MAX_PHOTO_BYTES = 2 * 1024 * 1024
export const MAX_ATTACHMENT_BYTES = 512 * 1024
export const MAX_MESSAGE_LENGTH = 4000
export type Attachment = { name: string; type: string; data: string; size: number }
export type LocalMessage = { id: string; from: string; to: string; body: string; at: string; attachment?: Attachment }
export type SocialError = 'unauthorized' | 'recipient' | 'message' | 'type' | 'size' | 'storage' | 'blocked' | 'missing'
export type SocialResult = { ok: true } | { ok: false; error: SocialError }
export type ConversationState = { archived: boolean; hidden: string[]; read: string[] }
export type MessageReport = { id: string; messageId: string; from: string; to: string; reporter: string; body: string; attachmentName?: string; reason: string; at: string; resolved: boolean }
const attachmentValid = (a: Attachment) => {
  if (!a || typeof a.name !== 'string' || !a.name || a.name.length > 255 || typeof a.data !== 'string' || !['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain'].includes(a.type) || !Number.isInteger(a.size) || a.size <= 0 || a.size > MAX_ATTACHMENT_BYTES) return false
  const prefix = `data:${a.type};base64,`
  if (!a.data.startsWith(prefix)) return false
  const base64 = a.data.slice(prefix.length)
  return base64.length <= Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4 && base64.length % 4 === 0 && /^[a-z0-9+/]+={0,2}$/i.test(base64) && base64.length / 4 * 3 - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0) === a.size
}
const validImage = (value: string) => /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(value)
const id = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
const signal = () => window.dispatchEvent(new Event(SOCIAL_EVENT))
const key = (...parts: string[]) => PREFIX + parts.map(encodeURIComponent).join('.')
const stateKey = (user: string, contact: string) => key('conversation', user, contact)
const emptyState = (): ConversationState => ({ archived: false, hidden: [], read: [] })
function state(user: string, contact: string): ConversationState {
  const raw = localStorage.getItem(stateKey(user, contact))
  if (!raw) return emptyState()
  const x = JSON.parse(raw) as Partial<ConversationState>
  return { archived: x.archived === true, hidden: Array.isArray(x.hidden) ? x.hidden.filter((v): v is string => typeof v === 'string') : [], read: Array.isArray(x.read) ? x.read.filter((v): v is string => typeof v === 'string') : [] }
}
function writeState(user: string, contact: string, value: ConversationState) { localStorage.setItem(stateKey(user, contact), JSON.stringify(value)); signal() }

export function ownPhoto(): string | null {
  const user = getSession()?.accountId
  if (!user) return null
  try { const value = localStorage.getItem(PHOTO_PREFIX + user); return value && validImage(value) ? value : null } catch { return null }
}
export function photoVisibility(): 'private' | 'contacts' {
  const user = getSession()?.accountId
  if (!user) return 'private'
  try { return localStorage.getItem(key('photo-visibility', user)) === 'contacts' ? 'contacts' : 'private' } catch { return 'private' }
}
export function setPhotoVisibility(value: 'private' | 'contacts'): SocialResult {
  const user = getSession()?.accountId
  if (!user) return { ok: false, error: 'unauthorized' }
  try { localStorage.setItem(key('photo-visibility', user), value); signal(); return { ok: true } } catch { return { ok: false, error: 'storage' } }
}
/** Only expose another active account's photo when that account opted in. */
export function contactPhoto(user: string): string | null {
  const current = getSession()?.accountId
  if (!current) return null
  if (current === user) return ownPhoto()
  if (!listMessageRecipients().some((a) => a.id === user)) return null
  try {
    if (localStorage.getItem(key('photo-visibility', user)) !== 'contacts') return null
    const photo = localStorage.getItem(PHOTO_PREFIX + user)
    return photo && validImage(photo) ? photo : null
  } catch { return null }
}
export function saveOwnPhoto(expectedAccountId: string, data: string | null): SocialResult {
  const user = getSession()?.accountId
  if (!user || user !== expectedAccountId) return { ok: false, error: 'unauthorized' }
  if (data !== null && !validImage(data)) return { ok: false, error: 'type' }
  if (data !== null && data.length > Math.ceil(MAX_PHOTO_BYTES / 3) * 4 + 32) return { ok: false, error: 'size' }
  try { if (data === null) localStorage.removeItem(PHOTO_PREFIX + user); else localStorage.setItem(PHOTO_PREFIX + user, data); signal(); return { ok: true } } catch { return { ok: false, error: 'storage' } }
}
export function adminHasPhoto(user: string): boolean {
  if (getSession()?.roleId !== 'admin') return false
  try { return !!localStorage.getItem(PHOTO_PREFIX + user) } catch { return false }
}
export function adminRemovePhoto(user: string): SocialResult {
  if (getSession()?.roleId !== 'admin') return { ok: false, error: 'unauthorized' }
  if (!readAccounts().some((a) => a.id === user)) return { ok: false, error: 'missing' }
  try { localStorage.removeItem(PHOTO_PREFIX + user); signal(); return { ok: true } } catch { return { ok: false, error: 'storage' } }
}

export function listOwnMessages(): { ok: true; messages: LocalMessage[] } | { ok: false; error: 'storage' | 'unauthorized' } {
  const user = getSession()?.accountId
  if (!user) return { ok: false, error: 'unauthorized' }
  try {
    const messages: LocalMessage[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (!k?.startsWith(MESSAGE_PREFIX)) continue
      let m: LocalMessage
      const raw = localStorage.getItem(k)
      try { m = JSON.parse(raw ?? '') as LocalMessage } catch { continue }
      if (!m || typeof m.id !== 'string' || typeof m.from !== 'string' || typeof m.to !== 'string' || typeof m.body !== 'string' || typeof m.at !== 'string' || (m.from !== user && m.to !== user)) continue
      if (state(user, m.from === user ? m.to : m.from).hidden.includes(m.id)) continue
      if (m.attachment && !attachmentValid(m.attachment)) m = { ...m, attachment: undefined }
      messages.push(m)
    }
    messages.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
    return { ok: true, messages }
  } catch { return { ok: false, error: 'storage' } }
}
export function conversationState(contact: string): ConversationState {
  const user = getSession()?.accountId
  if (!user) return emptyState()
  try { return state(user, contact) } catch { return emptyState() }
}
export function isMessageRead(message: LocalMessage): boolean {
  const user = getSession()?.accountId
  if (!user || (user !== message.from && user !== message.to)) return false
  try { return state(message.to, message.from).read.includes(message.id) } catch { return false }
}
export function unreadCount(): number {
  const user = getSession()?.accountId
  const result = listOwnMessages()
  return result.ok ? result.messages.filter((m) => m.to === user && !isMessageRead(m)).length : 0
}
export function markConversationRead(contact: string): SocialResult {
  const user = getSession()?.accountId
  if (!user) return { ok: false, error: 'unauthorized' }
  const all = listOwnMessages()
  if (!all.ok) return { ok: false, error: all.error }
  try {
    const s = state(user, contact)
    const read = all.messages.filter((m) => m.from === contact && m.to === user).map((m) => m.id)
    writeState(user, contact, { ...s, read: [...new Set([...s.read, ...read])] })
    return { ok: true }
  } catch { return { ok: false, error: 'storage' } }
}
export function setArchived(contact: string, archived: boolean): SocialResult {
  const user = getSession()?.accountId
  if (!user) return { ok: false, error: 'unauthorized' }
  try { writeState(user, contact, { ...state(user, contact), archived }); return { ok: true } } catch { return { ok: false, error: 'storage' } }
}
/** Delete from this participant's inbox, not from the other person's or browser storage. */
export function deleteConversation(contact: string): SocialResult {
  const user = getSession()?.accountId
  if (!user) return { ok: false, error: 'unauthorized' }
  const all = listOwnMessages()
  if (!all.ok) return { ok: false, error: all.error }
  try {
    const s = state(user, contact)
    const ids = all.messages.filter((m) => m.from === contact || m.to === contact).map((m) => m.id)
    writeState(user, contact, { ...s, archived: false, hidden: [...new Set([...s.hidden, ...ids])] })
    return { ok: true }
  } catch { return { ok: false, error: 'storage' } }
}
export function isBlocked(contact: string): boolean {
  const user = getSession()?.accountId
  if (!user) return false
  try { return localStorage.getItem(key('block', user, contact)) === '1' } catch { return false }
}
export function setBlocked(contact: string, blocked: boolean): SocialResult {
  const user = getSession()?.accountId
  if (!user) return { ok: false, error: 'unauthorized' }
  if (!contact || user === contact) return { ok: false, error: 'recipient' }
  try { if (blocked) localStorage.setItem(key('block', user, contact), '1'); else localStorage.removeItem(key('block', user, contact)); signal(); return { ok: true } } catch { return { ok: false, error: 'storage' } }
}
export function sendMessage(to: string, body: string, attachment?: Attachment): SocialResult {
  const from = getSession()?.accountId
  if (!from) return { ok: false, error: 'unauthorized' }
  const text = body.trim()
  if ((!text && !attachment) || text.length > MAX_MESSAGE_LENGTH) return { ok: false, error: 'message' }
  if (!listMessageRecipients().some((recipient) => recipient.id === to)) return { ok: false, error: 'recipient' }
  if (attachment && !attachmentValid(attachment)) return { ok: false, error: attachment.size > MAX_ATTACHMENT_BYTES ? 'size' : 'type' }
  try {
    if (localStorage.getItem(key('block', from, to)) === '1' || localStorage.getItem(key('block', to, from)) === '1') return { ok: false, error: 'blocked' }
    const message: LocalMessage = { id: id(), from, to, body: text, at: new Date().toISOString(), ...(attachment ? { attachment } : {}) }
    localStorage.setItem(MESSAGE_PREFIX + message.id, JSON.stringify(message))
    signal()
    return { ok: true }
  } catch { return { ok: false, error: 'storage' } }
}
export function reportMessage(messageId: string, reason: string): SocialResult {
  const user = getSession()?.accountId
  if (!user) return { ok: false, error: 'unauthorized' }
  if (!reason.trim() || reason.length > 500) return { ok: false, error: 'message' }
  const all = listOwnMessages()
  if (!all.ok) return { ok: false, error: all.error }
  const m = all.messages.find((item) => item.id === messageId)
  if (!m) return { ok: false, error: 'missing' }
  const report: MessageReport = { id: id(), messageId, from: m.from, to: m.to, reporter: user, body: m.body, attachmentName: m.attachment?.name, reason: reason.trim(), at: new Date().toISOString(), resolved: false }
  try { localStorage.setItem(key('report', report.id), JSON.stringify(report)); signal(); return { ok: true } } catch { return { ok: false, error: 'storage' } }
}
export function listReports(): MessageReport[] {
  if (getSession()?.roleId !== 'admin') return []
  try {
    const reports: MessageReport[] = []
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(key('report') + '.')) { try { reports.push(JSON.parse(localStorage.getItem(k) ?? '')) } catch { /* ignore */ } } }
    return reports.filter((r) => r && typeof r.id === 'string').sort((a, b) => b.at.localeCompare(a.at))
  } catch { return [] }
}
export function resolveReport(reportId: string): SocialResult {
  if (getSession()?.roleId !== 'admin') return { ok: false, error: 'unauthorized' }
  try { const k = key('report', reportId); const raw = localStorage.getItem(k); if (!raw) return { ok: false, error: 'missing' }; const report = JSON.parse(raw) as MessageReport; localStorage.setItem(k, JSON.stringify({ ...report, resolved: true })); signal(); return { ok: true } } catch { return { ok: false, error: 'storage' } }
}
export function subscribeSocial(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => { if (event.key === null || event.key.startsWith(PHOTO_PREFIX) || event.key.startsWith(MESSAGE_PREFIX) || event.key.startsWith(PREFIX) || event.key === 'geocorp.accounts.v1') listener() }
  window.addEventListener(SOCIAL_EVENT, listener); window.addEventListener('storage', onStorage)
  return () => { window.removeEventListener(SOCIAL_EVENT, listener); window.removeEventListener('storage', onStorage) }
}
