import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { App } from '../src/App'
import { I18nProvider } from '../src/lib/i18n'
import { StoreProvider } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { changeAccountPassword, createManagedAccount, readAccounts, startSession } from '../src/lib/auth'
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/' })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} disconnect() {} } })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
window.scrollTo = () => {}
Object.assign(dom.window.HTMLElement.prototype, { attachEvent() {}, detachEvent() {} })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
localStorage.setItem('geocorp.imagery.auto.v1', '1')
const user = createManagedAccount({ name: 'Session User', email: 'session@example.test', password: 'password123', roleId: 'viewer' })
assert.ok(user.ok)
startSession(user.account)
const root = createRoot(document.getElementById('root')!)
await act(async () => root.render(<MemoryRouter initialEntries={['/']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><App /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
await act(async () => { await new Promise((r) => setTimeout(r, 100)) })
assert.equal(document.querySelector('.auth-page'), null, 'valid session enters app')
await act(async () => { assert.deepEqual(changeAccountPassword(user.account.id, 'changed123'), { ok: true }); await new Promise((r) => setTimeout(r, 40)) })
assert.ok(document.querySelector('.auth-page'), 'password change redirects the active session to sign-in')
await act(async () => root.unmount())
// Simulate another tab removing the currently signed-in account.
const refreshed = readAccounts().find((a) => a.id === user.account.id)!
startSession(refreshed)
const second = createRoot(document.getElementById('root')!)
await act(async () => second.render(<MemoryRouter initialEntries={['/']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><App /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
await act(async () => { await new Promise((r) => setTimeout(r, 100)) })
await act(async () => {
  const next = readAccounts().filter((a) => a.id !== user.account.id)
  localStorage.setItem('geocorp.accounts.v1', JSON.stringify(next))
  window.dispatchEvent(new dom.window.StorageEvent('storage', { key: 'geocorp.accounts.v1' }))
  await new Promise((r) => setTimeout(r, 40))
})
assert.ok(document.querySelector('.auth-page'), 'removal in another tab redirects the active session to sign-in')
await act(async () => second.unmount())
console.log('Password changes and external account removal invalidate active app sessions (jsdom).')
