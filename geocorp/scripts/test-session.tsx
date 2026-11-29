import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { App } from '../src/App'
import { I18nProvider } from '../src/lib/i18n'
import { StoreProvider } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { authenticate, changeOwnPassword, createManagedAccount, startSession } from '../src/lib/auth'
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/' })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} disconnect() {} } })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
Object.assign(globalThis, { requestAnimationFrame: (_callback: FrameRequestCallback) => 1, cancelAnimationFrame: (_id: number) => {} })
window.scrollTo = () => {}
Object.assign(dom.window.HTMLElement.prototype, { attachEvent() {}, detachEvent() {} })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
localStorage.setItem('geocorp.imagery.auto.v1', '1')
const adminLogin = authenticate('elena@acme-holding.com', 'demo1234')
assert.ok(adminLogin.ok)
startSession(adminLogin.account)
const user = createManagedAccount({ name: 'Session User', email: 'session@example.test', password: 'password123', roleId: 'viewer' })
assert.ok(user.ok)
startSession(user.account)
const root = createRoot(document.getElementById('root')!)
await act(async () => root.render(<MemoryRouter initialEntries={['/users']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><App /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
await act(async () => { await new Promise((r) => setTimeout(r, 100)) })
assert.equal(document.querySelector('.auth-page'), null, 'valid session enters app')
assert.ok(document.querySelector('.perm-denied') || document.body.textContent?.includes('Only administrators'), 'non-admin cannot access user management route')
assert.ok(!document.body.textContent?.includes('elena@acme-holding.com'), 'other accounts are not rendered')
const accountButton = document.querySelector('button[aria-label="Account"]') as HTMLButtonElement
assert.ok(accountButton)
await act(async () => accountButton.click())
assert.ok(document.body.textContent?.includes('Change your password'), 'own password action is available')
assert.ok(document.body.textContent?.includes('Profile photo'), 'profile photo action is available')
assert.ok(document.querySelector('a[href="/messages"]'), 'messages navigation is available to viewers')
assert.ok(!document.body.textContent?.includes('Switch role'), 'role switching is unavailable')
assert.ok(!document.body.textContent?.includes('Switch account'), 'account switching is unavailable')
await act(async () => { assert.deepEqual(changeOwnPassword('password123', 'changed123'), { ok: true }); await new Promise((r) => setTimeout(r, 40)) })
assert.ok(document.querySelector('.auth-page'), 'password change redirects the active session to sign-in')
await act(async () => root.unmount())
// Simulate another tab removing the currently signed-in account.
const refreshed = authenticate('session@example.test', 'changed123')
assert.ok(refreshed.ok)
startSession(refreshed.account)
const second = createRoot(document.getElementById('root')!)
await act(async () => second.render(<MemoryRouter initialEntries={['/']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><App /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
await act(async () => { await new Promise((r) => setTimeout(r, 100)) })
await act(async () => {
  const next = JSON.parse(localStorage.getItem('geocorp.accounts.v1')!).filter((a: { id: string }) => a.id !== user.account.id)
  localStorage.setItem('geocorp.accounts.v1', JSON.stringify(next))
  window.dispatchEvent(new dom.window.StorageEvent('storage', { key: 'geocorp.accounts.v1' }))
  await new Promise((r) => setTimeout(r, 40))
})
assert.ok(document.querySelector('.auth-page'), 'removal in another tab redirects the active session to sign-in')
await act(async () => second.unmount())
console.log('Password changes and external account removal invalidate active app sessions (jsdom).')
