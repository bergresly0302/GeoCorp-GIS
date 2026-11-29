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

export type AccountStatus = 'pending' | 'active' | 'rejected' | 'suspended'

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
  credentialVersion?: string
}

const ACCOUNTS_KEY = 'geocorp.accounts.v1'
const SESSION_KEY = 'geocorp.session.v1'
const SESSION_EVENT = 'geocorp:session'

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

function readAccountsStrict(): Account[] {
  const raw = localStorage.getItem(ACCOUNTS_KEY)
  if (raw === null) {
    const seeded = seedAccounts()
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(seeded))
    return seeded
  }
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error('Invalid account store')
  return (parsed as Account[]).map((a) => ({ ...a, status: a.status ?? 'active' }))
}

export function readAccounts(): Account[] {
  if (getSession()?.roleId !== 'admin') return []
  try { return readAccountsStrict() } catch { return [] }
}

function writeAccounts(accounts: Account[]) {
  // Never report a successful account change if persistence fails.
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts))
  pendingListeners.forEach((listener) => { try { listener() } catch { /* committed changes remain saved */ } })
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
  | { ok: false; error: 'name' | 'email' | 'exists' | 'password' | 'storage' | 'unauthorized' }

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
  try {
    const accounts = readAccountsStrict()
    if (accounts.some((a) => a.email === email)) return { ok: false, error: 'exists' }
    // New registrations cannot choose their own privileges.
    const account = buildAccount({ ...input, roleId: 'viewer' }, 'pending')
    writeAccounts([...accounts, account])
    return { ok: true, account }
  } catch { return { ok: false, error: 'storage' } }
}

/** Administrator direct add: active immediately, no approval round-trip. */
export function createManagedAccount(input: { name: string; email: string; password: string; roleId: string }): RegisterResult {
  if (getSession()?.roleId !== 'admin') return { ok: false, error: 'unauthorized' }
  const invalid = validate(input)
  if (invalid) return invalid
  const email = input.email.trim().toLowerCase()
  try {
    const accounts = readAccountsStrict()
    if (accounts.some((a) => a.email === email)) return { ok: false, error: 'exists' }
    const account = buildAccount(input, 'active')
    writeAccounts([...accounts, account])
    return { ok: true, account }
  } catch { return { ok: false, error: 'storage' } }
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
  if (getSession()?.roleId !== 'admin') return null
  const accounts = readAccounts()
  const target = accounts.find((a) => a.id === id)
  if (!target || target.status !== 'pending') return null
  const reviewed = { ...target, roleId: 'viewer', status: 'active' as AccountStatus, reviewedAt: new Date().toISOString() }
  writeAccounts(accounts.map((a) => (a.id === id ? reviewed : a)))
  return reviewed
}

/** Reject a pending registration. The record is kept (marked rejected) so it never activates. */
export function rejectAccount(id: string): Account | null {
  if (getSession()?.roleId !== 'admin') return null
  const accounts = readAccounts()
  const target = accounts.find((a) => a.id === id)
  if (!target || target.status !== 'pending') return null
  const reviewed = { ...target, status: 'rejected' as AccountStatus, reviewedAt: new Date().toISOString() }
  writeAccounts(accounts.map((a) => (a.id === id ? reviewed : a)))
  return reviewed
}

export type AuthError = 'invalid' | 'pending' | 'rejected' | 'suspended'
export type AuthResult = { ok: true; account: Account } | { ok: false; error: AuthError }

export function authenticate(email: string, password: string): AuthResult {
  const normalized = email.trim().toLowerCase()
  let account: Account | undefined
  try { account = readAccountsStrict().find((a) => a.email === normalized) } catch { return { ok: false, error: 'invalid' } }
  if (!account || account.passHash !== hash(password, normalized)) return { ok: false, error: 'invalid' }
  if (account.status === 'pending') return { ok: false, error: 'pending' }
  if (account.status === 'rejected') return { ok: false, error: 'rejected' }
  if (account.status === 'suspended') return { ok: false, error: 'suspended' }
  return { ok: true, account }
}

export type AccountChangeResult = { ok: true } | { ok: false; error: 'not-found' | 'self' | 'last-admin' | 'password' | 'storage' | 'unauthorized' | 'current-password' }

/** These operations manage only the on-device demo account store. */
export function removeAccount(id: string): AccountChangeResult {
  if (getSession()?.roleId !== 'admin') return { ok: false, error: 'unauthorized' }
  try {
    const accounts = readAccountsStrict()
    const account = accounts.find((a) => a.id === id)
    if (!account) return { ok: false, error: 'not-found' }
    if (getSession()?.email === account.email) return { ok: false, error: 'self' }
    if (account.roleId === 'admin' && account.status === 'active' && accounts.filter((a) => a.roleId === 'admin' && a.status === 'active').length <= 1) return { ok: false, error: 'last-admin' }
    writeAccounts(accounts.filter((a) => a.id !== id))
    return { ok: true }
  } catch { return { ok: false, error: 'storage' } }
}

export function changeAccountPassword(id: string, password: string): AccountChangeResult {
  if (getSession()?.roleId !== 'admin') return { ok: false, error: 'unauthorized' }
  return setAccountPassword(id, password)
}

function setAccountPassword(id: string, password: string): AccountChangeResult {
  if (password.length < 8) return { ok: false, error: 'password' }
  try {
    const accounts = readAccountsStrict()
    const account = accounts.find((a) => a.id === id)
    if (!account) return { ok: false, error: 'not-found' }
    const credentialVersion = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    writeAccounts(accounts.map((a) => a.id === id ? { ...a, passHash: hash(password, a.email), credentialVersion } : a))
    return { ok: true }
  } catch { return { ok: false, error: 'storage' } }
}

/** The target is always the signed-in account; a current password is required. */
export function changeOwnPassword(currentPassword: string, newPassword: string): AccountChangeResult {
  const session = getSession()
  if (!session?.accountId) return { ok: false, error: 'unauthorized' }
  if (newPassword.length < 8) return { ok: false, error: 'password' }
  try {
    const account = readAccountsStrict().find((a) => a.id === session.accountId)
    if (!account || account.status !== 'active') return { ok: false, error: 'unauthorized' }
    if (account.passHash !== hash(currentPassword, account.email)) return { ok: false, error: 'current-password' }
    return setAccountPassword(account.id, newPassword)
  } catch { return { ok: false, error: 'storage' } }
}

export function updateAccount(id: string, changes: { roleId?: string; status?: 'active' | 'suspended' }): AccountChangeResult {
  if (getSession()?.roleId !== 'admin') return { ok: false, error: 'unauthorized' }
  try {
    const accounts = readAccountsStrict()
    const account = accounts.find((a) => a.id === id)
    if (!account) return { ok: false, error: 'not-found' }
    if (changes.status === 'suspended' && getSession()?.email === account.email) return { ok: false, error: 'self' }
    if (account.roleId === 'admin' && account.status === 'active' && (changes.status === 'suspended' || (changes.roleId && changes.roleId !== 'admin')) && accounts.filter((a) => a.roleId === 'admin' && a.status === 'active').length <= 1) return { ok: false, error: 'last-admin' }
    writeAccounts(accounts.map((a) => a.id === id ? { ...a, ...changes } : a))
    return { ok: true }
  } catch { return { ok: false, error: 'storage' } }
}

/* ------------------------------- Session --------------------------------- */

export interface Session { email: string; name: string; roleId: string; at: string; accountId?: string; credentialVersion?: string }

export function getSession(): Session | null {
  try {
    let raw = sessionStorage.getItem(SESSION_KEY)
    if (!raw) {
      // Migrate a pre-existing localStorage session into this tab only.
      raw = localStorage.getItem(SESSION_KEY)
      if (raw) { sessionStorage.setItem(SESSION_KEY, raw); localStorage.removeItem(SESSION_KEY) }
    }
    if (!raw) return null
    const parsed = JSON.parse(raw) as Session
    if (!parsed?.email) return null
    const account = readAccountsStrict().find((item) => item.email === parsed.email)
    if (!account || account.status !== 'active' || (parsed.accountId && parsed.accountId !== account.id) || (account.credentialVersion ?? '') !== (parsed.credentialVersion ?? '')) {
      sessionStorage.removeItem(SESSION_KEY)
      return null
    }
    if (!parsed.accountId) {
      parsed.accountId = account.id
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(parsed))
    }
    return { ...parsed, name: account.name, roleId: account.roleId }
  } catch {
    return null
  }
}

/** Same-tab and other-tab changes to the account or session. */
export function subscribeSession(listener: () => void): () => void {
  const unsubscribe = subscribeAccounts(listener)
  const onStorage = (event: StorageEvent) => { if (event.key === SESSION_KEY || event.key === null) listener() }
  window.addEventListener(SESSION_EVENT, listener)
  window.addEventListener('storage', onStorage)
  return () => { unsubscribe(); window.removeEventListener(SESSION_EVENT, listener); window.removeEventListener('storage', onStorage) }
}

export function startSession(account: Pick<Account, 'id' | 'email' | 'name' | 'roleId' | 'credentialVersion'>): Session {
  const session: Session = { accountId: account.id, email: account.email, name: account.name, roleId: account.roleId, credentialVersion: account.credentialVersion, at: new Date().toISOString() }
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session))
  // Do not allow a stale legacy shared session to replace a later sign-out.
  try { localStorage.removeItem(SESSION_KEY) } catch { /* best effort */ }
  window.dispatchEvent(new Event(SESSION_EVENT))
  return session
}

export function endSession() {
  try {
    sessionStorage.removeItem(SESSION_KEY)
    localStorage.removeItem(SESSION_KEY)
  } catch { /* nothing to clear */ }
  window.dispatchEvent(new Event(SESSION_EVENT))
}

export const DEMO_LOGIN = { email: orgEmail('elena'), password: DEMO_PASSWORD }

/** Minimal directory for addressing local messages; never returns account credentials. */
export function listMessageRecipients(): Array<{ id: string; name: string }> {
  const session = getSession()
  if (!session?.accountId) return []
  try {
    return readAccountsStrict().filter((a) => a.status === 'active' && a.id !== session.accountId)
      .map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
  } catch { return [] }
}
