import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Simulate } from 'react-dom/test-utils'
import { I18nProvider } from '../src/lib/i18n'
import { ToastProvider } from '../src/components/ui/primitives'
import { ChangeOwnPasswordDialog } from '../src/components/ChangeOwnPasswordDialog'
import { approveAccount, authenticate, changeOwnPassword, createManagedAccount, getSession, readAccounts, registerAccount, startSession, updateAccount } from '../src/lib/auth'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.test' })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true })
const admin = authenticate('elena@acme-holding.com', 'demo1234')
assert.ok(admin.ok)
startSession(admin.account)
const pending = registerAccount({ name: 'Pending', email: 'pending@example.test', password: 'password123', roleId: 'admin' })
assert.ok(pending.ok)
assert.equal(pending.account.roleId, 'viewer')
// Older pending registrations may have requested admin; approval still starts as viewer.
const stored = JSON.parse(localStorage.getItem('geocorp.accounts.v1')!)
stored.find((a: { id: string }) => a.id === pending.account.id).roleId = 'admin'
localStorage.setItem('geocorp.accounts.v1', JSON.stringify(stored))
assert.equal(approveAccount(pending.account.id)?.roleId, 'viewer')
const roles = ['admin', 'form-manager', 'company-editor', 'data-exchange', 'viewer', 'auditor']
const accounts = roles.map((roleId, i) => {
  const result = createManagedAccount({ name: `User ${i}`, email: `role${i}@example.test`, password: 'password123', roleId })
  assert.ok(result.ok)
  return result.account
})
for (const account of accounts) {
  startSession(account)
  assert.deepEqual(changeOwnPassword('bad', 'newpassword123'), { ok: false, error: 'current-password' })
  assert.deepEqual(changeOwnPassword('password123', 'short'), { ok: false, error: 'password' })
  assert.deepEqual(changeOwnPassword('password123', 'newpassword123'), { ok: true }, `${account.roleId} can change own password`)
  assert.equal(getSession(), null)
  assert.equal(authenticate(account.email, 'password123').ok, false)
  assert.equal(authenticate(account.email, 'newpassword123').ok, true)
}
const login = authenticate(accounts[4].email, 'newpassword123'); assert.ok(login.ok); startSession(login.account)
// Tampering with a stale role snapshot cannot grant admin in the app's guard.
const session = JSON.parse(sessionStorage.getItem('geocorp.session.v1')!)
session.roleId = 'admin'
sessionStorage.setItem('geocorp.session.v1', JSON.stringify(session))
assert.equal(getSession()?.roleId, 'viewer')
assert.deepEqual(updateAccount(admin.account.id, { roleId: 'viewer' }), { ok: false, error: 'unauthorized' })
assert.deepEqual(readAccounts(), [])
const host = document.getElementById('root')!
const root = createRoot(host)
let closed = false
await act(async () => root.render(<I18nProvider><ToastProvider><ChangeOwnPasswordDialog onClose={() => { closed = true }} /></ToastProvider></I18nProvider>))
const set = async (id: string, value: string) => { const input = document.querySelector(id) as HTMLInputElement; assert.ok(input); await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, value); Simulate.change(input) }) }
const save = async () => { const button = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Save password'); assert.ok(button); await act(async () => button.click()) }
await set('#own-current-password', 'newpassword123'); await set('#own-new-password', 'finalpassword123'); await set('#own-confirm-password', 'different'); await save()
assert.ok(document.querySelector('[role="alert"]')?.textContent?.includes('match'))
assert.equal(closed, false); assert.ok(getSession())
await set('#own-confirm-password', 'finalpassword123'); await save()
assert.equal(closed, true); assert.equal(getSession(), null)
assert.ok(authenticate(accounts[4].email, 'finalpassword123').ok)
await act(async () => root.unmount())
// Simulate independent tabs sharing local accounts but not session storage.
const other = new JSDOM('', { url: 'https://example.test' })
Object.assign(globalThis, { sessionStorage: dom.window.sessionStorage })
const renewed = authenticate(accounts[4].email, 'finalpassword123'); assert.ok(renewed.ok); startSession(renewed.account)
const tabOne = sessionStorage
Object.assign(globalThis, { sessionStorage: other.window.sessionStorage })
assert.equal(getSession(), null, 'a fresh tab does not inherit the shared session')
startSession(admin.account)
assert.equal(getSession()?.roleId, 'admin')
// A second tab signed in as the same user must become stale after a password change.
startSession(renewed.account)
Object.assign(globalThis, { sessionStorage: tabOne })
assert.equal(getSession()?.roleId, 'viewer', 'sign-in in another tab does not switch this tab')
assert.deepEqual(changeOwnPassword('finalpassword123', 'lastpassword123'), { ok: true })
assert.equal(getSession(), null)
Object.assign(globalThis, { sessionStorage: other.window.sessionStorage })
assert.equal(getSession(), null, 'password change invalidates the same account in another tab')
console.log('All roles can change their own password; registration, confirmation, stale role and separate tab checks passed (jsdom).')
