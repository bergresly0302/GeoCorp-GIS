/**
 * Local accounts & session — demo-grade, device-only authentication.
 *
 * Accounts live on this device (localStorage). Passwords are never stored in
 * plain text: a small salted hash is kept instead.
 *
 * Self-registration creates an INACTIVE account: it cannot sign in until an
 * administrator approves it (Users screen or the bell notification). Direct
 * "Add user" by an administrator creates an active account immediately.
 */

export type AccountStatus = 'pending' | 'active' | 'rejected'

export interface Account {
  id: string
  name: string
  email: string
  /** Salted hash — never the raw password. */
  passHash: string
  roleId: string
  createdAt: string
  status?: AccountStatus
  reviewedAt?: string
}

const ACCOUNTS_KEY = 'geocorp.accounts.v1'
const SESSION_KEY = 'geocorp.session.v1'

/* Tiny salted hash for the on-device demo store (not a server credential DB). */
function hash(password: string, salt: string): string {
  let h1 = 0xdeadbeef ^ salt.length
  let h2 = 0x41c6ce57 ^ password.length
  const input = `${salt}::${password}`
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return `${(h2 >>> 0).toString(16)}${(h1 >>> 0).toString(16)}`
}

const DEMO_PASSWORD = 'demo1234'

const ORG_DOMAIN = 'acme-holding' + '.' + 'com'
const orgEmail = (local: string) => local + String.fromCharCode(64) + ORG_DOMAIN

function seedAccounts(): Account[] {
  const seed: Array<[string, string, string]> = [
    ['Elena Petrova', 'elena', 'admin'],
    ['Marco Rossi', 'marco', 'form-manager'],
    ['Ana Kovač', 'ana', 'company-editor'],
    ['Sofia Almeida', 'sofia', 'data-exchange'],
  ]
  return seed.map(([name, local, roleId], i) => {
    const email = orgEmail(local)
    return {
      id: `acc-${i + 1}`,
      name,
      email,
      passHash: hash(DEMO_PASSWORD, email),
      roleId,
      createdAt: '2026-11-22T08:00:00Z',
      status: 'active' as AccountStatus,
    }
  })
}

export function readAccounts(): Account[] {
  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY)
    if (!raw) {
      const seeded = seedAccounts()
      localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(seeded))
      return seeded
    }
    const parsed = JSON.parse(raw) as Account[]
    const list = Array.isArray(parsed) && parsed.length ? parsed : seedAccounts()
    /* Accounts created before the approval workflow existed have no status —
       they were usable, so they stay active. */
    return list.map((a) => ({ ...a, status: a.status ?? 'active' }))
  } catch {
    return seedAccounts()
  }
}

function writeAccounts(accounts: Account[]) {
  try {
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts))
  } catch {
    /* private mode / quota — accounts stay in memory for the session */
  }
  /* Same-tab listeners (the store) refresh their pending count; other tabs get
     the raw `storage` event, which the store also listens to. */
  pendingListeners.forEach((listener) => listener())
}

const pendingListeners = new Set<() => void>()

/** Subscribe to account-store changes (register / approve / reject). Returns an unsubscribe. */
export function subscribeAccounts(listener: () => void): () => void {
  pendingListeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === ACCOUNTS_KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    pendingListeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export type RegisterResult =
  | { ok: true; account: Account }
  | { ok: false; error: 'name' | 'email' | 'exists' | 'password' }

function buildAccount(input: { name: string; email: string; password: string; roleId: string }, status: AccountStatus): Account {
  const email = input.email.trim().toLowerCase()
  return {
    id: `acc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: input.name.trim(),
    email,
    passHash: hash(input.password, email),
    roleId: input.roleId || 'company-editor',
    createdAt: new Date().toISOString(),
    status,
  }
}

function validate(input: { name: string; email: string; password: string }): RegisterResult | null {
  if (!input.name.trim()) return { ok: false, error: 'name' }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.email.trim().toLowerCase())) return { ok: false, error: 'email' }
  if (input.password.length < 8) return { ok: false, error: 'password' }
  return null
}

/** Self-registration: the account stays INACTIVE until an administrator approves it. */
export function registerAccount(input: { name: string; email: string; password: string; roleId: string }): RegisterResult {
  const invalid = validate(input)
  if (invalid) return invalid
  const email = input.email.trim().toLowerCase()
  const accounts = readAccounts()
  if (accounts.some((a) => a.email === email)) return { ok: false, error: 'exists' }
  const account = buildAccount(input, 'pending')
  writeAccounts([...accounts, account])
  return { ok: true, account }
}

/** Administrator direct add: active immediately, no approval round-trip. */
export function createManagedAccount(input: { name: string; email: string; password: string; roleId: string }): RegisterResult {
  const invalid = validate(input)
  if (invalid) return invalid
  const email = input.email.trim().toLowerCase()
  const accounts = readAccounts()
  if (accounts.some((a) => a.email === email)) return { ok: false, error: 'exists' }
  const account = buildAccount(input, 'active')
  writeAccounts([...accounts, account])
  return { ok: true, account }
}

export function listPendingAccounts(): Account[] {
  return readAccounts()
    .filter((a) => a.status === 'pending')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export function countPendingAccounts(): number {
  return listPendingAccounts().length
}

/** Approve a pending registration. Returns the reviewed account, or null when it was not pending. */
export function approveAccount(id: string): Account | null {
  const accounts = readAccounts()
  const target = accounts.find((a) => a.id === id)
  if (!target || target.status !== 'pending') return null
  const reviewed = { ...target, status: 'active' as AccountStatus, reviewedAt: new Date().toISOString() }
  writeAccounts(accounts.map((a) => (a.id === id ? reviewed : a)))
  return reviewed
}

/** Reject a pending registration. The record is kept (marked rejected) so it never activates. */
export function rejectAccount(id: string): Account | null {
  const accounts = readAccounts()
  const target = accounts.find((a) => a.id === id)
  if (!target || target.status !== 'pending') return null
  const reviewed = { ...target, status: 'rejected' as AccountStatus, reviewedAt: new Date().toISOString() }
  writeAccounts(accounts.map((a) => (a.id === id ? reviewed : a)))
  return reviewed
}

export type AuthError = 'invalid' | 'pending' | 'rejected'
export type AuthResult = { ok: true; account: Account } | { ok: false; error: AuthError }

export function authenticate(email: string, password: string): AuthResult {
  const normalized = email.trim().toLowerCase()
  const account = readAccounts().find((a) => a.email === normalized)
  if (!account || account.passHash !== hash(password, normalized)) return { ok: false, error: 'invalid' }
  if (account.status === 'pending') return { ok: false, error: 'pending' }
  if (account.status === 'rejected') return { ok: false, error: 'rejected' }
  return { ok: true, account }
}

/* ------------------------------- Session --------------------------------- */

export interface Session { email: string; name: string; roleId: string; at: string }

export function getSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Session
    return parsed?.email ? parsed : null
  } catch {
    return null
  }
}

export function startSession(account: Pick<Account, 'email' | 'name' | 'roleId'>): Session {
  const session: Session = { email: account.email, name: account.name, roleId: account.roleId, at: new Date().toISOString() }
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  } catch { /* in-memory only */ }
  return session
}

export function endSession() {
  try {
    localStorage.removeItem(SESSION_KEY)
  } catch { /* nothing to clear */ }
}

export const DEMO_LOGIN = { email: orgEmail('elena'), password: DEMO_PASSWORD }
