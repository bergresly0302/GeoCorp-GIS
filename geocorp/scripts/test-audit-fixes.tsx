import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '../src/lib/i18n'
import { StoreProvider, useStore } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { authenticate, startSession } from '../src/lib/auth'
import { DEFAULT_EXPORT_FIELDS } from '../src/lib/dataExchange'
import { readNaming } from '../src/components/ImageNamingControl'
import { readLocalAudit, appendLocalAudit } from '../src/lib/localAudit'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/', storageQuota: 100_000_000 })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
const login = authenticate('elena@acme-holding.com', 'demo1234')
assert.ok(login.ok)
startSession(login.account)
assert.ok(!DEFAULT_EXPORT_FIELDS.includes('password'), 'company password is not exported by default')
localStorage.setItem('geocorp.imageNaming.v1', JSON.stringify({ enabled: true, fields: ['name', 'password'] }))
assert.equal(readNaming().enabled, true, 'legacy naming preference remains enabled')
assert.ok(!readNaming().fields.includes('password'), 'default filenames omit passwords')
localStorage.setItem('geocorp.notifications.v1', JSON.stringify([
  { id: 'n3', title: 'Backup verified', body: 'sample', at: '2026-11-21T02:00:00Z', read: false },
  { id: 'real', title: 'Real local event', body: 'test', at: '2026-11-21T02:00:00Z', read: false },
]))
function Harness() {
  const store = useStore()
  const item = store.companies.find((c) => c.name === 'New local company')
  return <>
    <button onClick={() => store.setRolePermissions('viewer', ['companies.view'])}>Save role</button>
    <button onClick={() => store.createCompany({ name: 'New local company' }, { silent: true })}>Create</button>
    <button onClick={() => { if (item) store.updateCompany(item.id, { city: 'Test City', password: 'secret' }) }}>Update</button>
    <button onClick={() => { if (item) store.archiveCompany(item.id) }}>Archive</button>
    <button onClick={() => { if (item) store.restoreCompany(item.id) }}>Restore</button>
    <button onClick={store.syncNow}>Sync</button>
    <button onClick={() => store.pushNotification({ title: 'Test notification', body: 'body' })}>Notify</button>
    <button onClick={() => { const n = store.notifications.find((v) => v.title === 'Test notification'); if (n) store.clearNotification(n.id) }}>Clear</button>
    <output id="role">{JSON.stringify(store.roles.find((v) => v.id === 'viewer')?.permissions)}</output>
    <output id="company">{item?.syncState ?? ''}</output>
    <output id="notification">{String(store.notifications.some((n) => n.title === 'Test notification'))}</output>
  </>
}
const host = document.getElementById('root')!
const render = (root: ReturnType<typeof createRoot>) => act(async () => root.render(<I18nProvider><ToastProvider><StoreProvider><Harness /></StoreProvider></ToastProvider></I18nProvider>))
const click = (text: string) => act(async () => { const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === text); assert.ok(btn); btn.click() })
const get = (id: string) => document.getElementById(id)!.textContent
const root = createRoot(host)
await render(root)
assert.ok(!localStorage.getItem('geocorp.notifications.v1')!.includes('Backup verified'), 'misleading legacy sample is removed')
assert.ok(localStorage.getItem('geocorp.notifications.v1')!.includes('Real local event'), 'actual local events are retained')
await click('Save role')
await click('Create')
assert.equal(get('company'), 'pending', 'new local changes do not claim a remote sync')
assert.deepEqual(readLocalAudit().events.map((e) => e.action), ['created'])
await click('Update')
await click('Archive')
await click('Restore')
assert.deepEqual(readLocalAudit().events.map((e) => e.action), ['created', 'updated', 'archived', 'restored'])
assert.ok(!localStorage.getItem('geocorp.local-audit.v1')!.includes('secret'), 'history does not expose field values')
await click('Sync')
assert.equal(get('company'), 'pending', 'sync does not mark local data as remotely synchronized')
await click('Notify')
assert.equal(get('notification'), 'true')
await click('Clear')
assert.equal(get('notification'), 'false')
await act(async () => root.unmount())
const root2 = createRoot(host)
await render(root2)
assert.equal(get('role'), '["companies.view"]', 'permissions persist on this device')
assert.equal(get('company'), 'pending', 'new record survives remount')
assert.equal(get('notification'), 'false', 'cleared notification stays removed')
assert.equal(readLocalAudit().events.length, 4, 'activity persists after remount')
await act(async () => root2.unmount())
localStorage.setItem('geocorp.local-audit.v1', '{bad')
assert.equal(readLocalAudit().error, true)
assert.equal(appendLocalAudit([{ id: 'x', at: 'now', actor: 'x', action: 'updated', companyId: 'x', companyName: 'x' }]), false)
assert.equal(localStorage.getItem('geocorp.local-audit.v1'), '{bad', 'unreadable history is not overwritten')
console.log('Password-safe defaults, role persistence, local sync honesty and notification clearing passed (jsdom).')
