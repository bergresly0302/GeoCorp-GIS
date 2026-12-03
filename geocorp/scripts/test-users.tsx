import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { Simulate } from 'react-dom/test-utils'
import { I18nProvider, useI18n } from '../src/lib/i18n'
import { StoreProvider } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { Users } from '../src/pages/Users'
import { permissionsFor } from '../src/lib/permissions'
import { authenticate, changeAccountPassword, changeOwnPassword, createManagedAccount, getSession, readAccounts, removeAccount, startSession, updateAccount } from '../src/lib/auth'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/' })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
Object.assign(globalThis, { requestAnimationFrame: (_callback: FrameRequestCallback) => 1, cancelAnimationFrame: (_id: number) => {}, getComputedStyle: dom.window.getComputedStyle.bind(dom.window) })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
const adminResult = authenticate('elena@acme-holding.com', 'demo1234')
assert.ok(adminResult.ok)
const admin = adminResult.account
startSession(admin)
const created = createManagedAccount({ name: 'Test User', email: 'test@example.test', password: 'oldpass123', roleId: 'viewer' })
assert.ok(created.ok)
const id = created.account.id
assert.ok(authenticate('test@example.test', 'oldpass123').ok)
function Language() { const { setLang } = useI18n(); return <button onClick={() => setLang('ar')}>Arabic test</button> }
const host = document.getElementById('root')!
const root = createRoot(host)
await act(async () => root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><Language /><Users /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
const byText = (text: string) => Array.from(document.querySelectorAll('button')).find((el) => el.textContent?.trim() === text) as HTMLButtonElement | undefined
const click = async (text: string) => { const el = byText(text); assert.ok(el, `button ${text}`); await act(async () => el.click()) }
const actions = async (name: string) => { const el = document.querySelector(`button[aria-label="Actions for ${name}"]`) as HTMLButtonElement; assert.ok(el); await act(async () => el.click()) }
const setInput = async (selector: string, value: string) => { const input = document.querySelector(selector) as HTMLInputElement; assert.ok(input); await act(async () => { const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!; setter.call(input, value); Simulate.change(input) }) }
await actions('Test User')
await click('Change password')
await setInput('#change-password', 'newpass123')
await setInput('#confirm-change-password', 'different')
await click('Save password')
assert.ok(authenticate('test@example.test', 'oldpass123').ok, 'mismatch leaves the old password intact')
await setInput('#confirm-change-password', 'newpass123')
await click('Save password')
assert.equal(authenticate('test@example.test', 'oldpass123').ok, false)
assert.equal(authenticate('test@example.test', 'newpass123').ok, true)
assert.ok(!localStorage.getItem('geocorp.accounts.v1')!.includes('newpass123'), 'password is not stored verbatim')
const changed = readAccounts().find((a) => a.id === id)!
await act(async () => startSession(changed))
assert.ok(getSession())
assert.deepEqual(readAccounts(), [], 'non-admin cannot enumerate accounts via the app API')
assert.deepEqual(changeAccountPassword(admin.id, 'compromised123'), { ok: false, error: 'unauthorized' })
assert.deepEqual(removeAccount(admin.id), { ok: false, error: 'unauthorized' })
assert.deepEqual(updateAccount(admin.id, { roleId: 'viewer' }), { ok: false, error: 'unauthorized' })
assert.deepEqual(changeOwnPassword('wrong', 'anotherpass'), { ok: false, error: 'current-password' })
await act(async () => { assert.deepEqual(changeOwnPassword('newpass123', 'anotherpass'), { ok: true }) })
assert.equal(getSession(), null, 'password change invalidates an existing session')
await act(async () => startSession(admin))
await act(async () => { assert.deepEqual(updateAccount(id, { roleId: 'company-editor' }), { ok: true }) })
assert.equal(readAccounts().find((a) => a.id === id)?.roleId, 'company-editor')
await act(async () => { assert.deepEqual(updateAccount(id, { status: 'suspended' }), { ok: true }) })
assert.deepEqual(authenticate('test@example.test', 'anotherpass'), { ok: false, error: 'suspended' })
await act(async () => { assert.deepEqual(updateAccount(id, { status: 'active' }), { ok: true }) })
assert.ok(authenticate('test@example.test', 'anotherpass').ok)
assert.equal(permissionsFor({ name: 'Unknown', email: 'unknown@example.test', roleId: 'nonexistent' }).size, 0, 'unknown role does not become an administrator')
await actions('Test User')
await click('Remove member')
await click('Cancel')
assert.ok(readAccounts().some((a) => a.id === id), 'cancelling does not delete the account')
await actions('Test User')
await click('Remove member')
await click('Remove member')
assert.ok(!readAccounts().some((a) => a.id === id))
assert.equal(authenticate('test@example.test', 'anotherpass').ok, false)
assert.deepEqual(removeAccount(admin.id), { ok: false, error: 'self' })
assert.deepEqual(updateAccount(admin.id, { roleId: 'viewer' }), { ok: false, error: 'last-admin' })
const oldSet = dom.window.Storage.prototype.setItem
dom.window.Storage.prototype.setItem = function (key, value) { if (key === 'geocorp.accounts.v1') throw new DOMException('Quota', 'QuotaExceededError'); return oldSet.call(this, key, value) }
try {
  assert.deepEqual(changeOwnPassword('demo1234', 'newadmin123'), { ok: false, error: 'storage' })
  assert.ok(authenticate(admin.email, 'demo1234').ok)
  assert.deepEqual(createManagedAccount({ name: 'Fail', email: 'fail@example.test', password: 'password123', roleId: 'viewer' }), { ok: false, error: 'storage' })
} finally { dom.window.Storage.prototype.setItem = oldSet }
await actions('Lars Nielsen')
await click('Remove member')
await click('Remove member')
assert.ok(!document.body.textContent?.includes('lars@acme-holding.com'), 'demo-only member is removed')
await click('Arabic test')
await click('تعديل الصلاحيات')
assert.ok(document.body.textContent?.includes('عرض الشركات'), 'permission label is translated')
assert.ok(document.body.textContent?.includes('السجل والخريطة والتفاصيل والأرشيف'), 'permission usage is translated')
await act(async () => root.unmount())
const remount = createRoot(host)
await act(async () => remount.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><Users /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
assert.ok(!document.body.textContent?.includes('test@example.test'), 'removed account does not return after remount')
assert.ok(!document.body.textContent?.includes('lars@acme-holding.com'), 'removed demo-only member does not return')
await act(async () => remount.unmount())
localStorage.setItem('geocorp.accounts.v1', '[]')
assert.deepEqual(readAccounts(), [], 'an empty stored account list must not re-seed demo accounts')
console.log('Permission translations, durable account removal, password change, session invalidation and storage failure checks passed (jsdom).')
