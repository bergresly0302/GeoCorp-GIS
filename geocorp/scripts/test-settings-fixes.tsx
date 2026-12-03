import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Simulate } from 'react-dom/test-utils'
import { MemoryRouter } from 'react-router-dom'
import { I18nProvider } from '../src/lib/i18n'
import { StoreProvider } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { Settings } from '../src/pages/Settings'
import { authenticate, startSession } from '../src/lib/auth'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/', storageQuota: 100_000_000 })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
let persistenceGranted = false
Object.defineProperty(navigator, 'storage', { configurable: true, value: { estimate: async () => ({ usage: 5 * 1024 ** 2, quota: 20 * 1024 ** 2 }), persisted: async () => persistenceGranted, persist: async () => persistenceGranted } })
const caches = new Set(['geocorp-shell-current', 'geocorp-shell-old', 'another-app'])
const removed: string[] = []
let fail = false
Object.defineProperty(window, 'caches', { configurable: true, value: {
  keys: async () => Array.from(caches),
  delete: async (name: string) => { if (fail) throw new Error('denied'); removed.push(name); return caches.delete(name) },
} })
const login = authenticate('elena@acme-holding.com', 'demo1234'); assert.ok(login.ok); startSession(login.account)
const root = createRoot(document.getElementById('root')!)
await act(async () => root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><Settings /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
const button = (text: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === text)
const click = async (text: string) => { const b = button(text); assert.ok(b, `missing button: ${text}`); await act(async () => { b.click(); await new Promise((resolve) => setTimeout(resolve, 10)) }) }
await click('Offline & storage')
assert.ok(document.body.textContent?.includes('5.0 MiB / 20.0 MiB'), 'storage values come from the browser')
assert.ok(document.body.textContent?.includes('Other devices cannot see them'), 'browser-only mode states honestly that sync covers this browser only')
assert.ok(!document.body.textContent?.includes('176 MB'), 'sample storage breakdown is removed')
await click('Request persistent browser storage')
assert.ok(document.body.textContent?.includes('The browser did not grant persistent storage.'))
persistenceGranted = true
await click('Request persistent browser storage')
assert.ok(document.body.textContent?.includes('Persistent browser storage granted for this site.'))
await click('Clear app shell cache')
assert.ok(document.body.textContent?.includes('Offline startup may stop working'))
await click('Cancel')
assert.equal(removed.length, 0, 'cancel does not remove caches')
await click('Clear app shell cache')
const confirm = document.querySelector('[role="dialog"]')!.querySelectorAll('button')
await act(async () => { Array.from(confirm).find((b) => b.textContent?.trim() === 'Clear app shell cache')!.click(); await new Promise((resolve) => setTimeout(resolve, 10)) })
assert.deepEqual(removed.sort(), ['geocorp-shell-current', 'geocorp-shell-old'])
assert.ok(caches.has('another-app'), 'other caches are untouched')
assert.ok(document.body.textContent?.includes('App shell cache cleared'))
caches.add('geocorp-shell-new'); fail = true
await click('Clear app shell cache')
await act(async () => { Array.from(document.querySelector('[role="dialog"]')!.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Clear app shell cache')!.click(); await new Promise((resolve) => setTimeout(resolve, 10)) })
assert.ok(document.body.textContent?.includes('Could not clear the app shell cache'))
assert.ok(caches.has('geocorp-shell-new'))
await click('Cancel')
await click('Organization')
const orgInput = document.querySelector<HTMLInputElement>('#org-name')!
const setInput = async (input: HTMLInputElement, value: string) => {
  await act(async () => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(input, value); Simulate.change(input) })
}
await setInput(orgInput, 'New organization')
await click('Reset')
assert.equal(orgInput.value, 'Acme Holding', 'reset discards the draft')
await setInput(orgInput, 'New organization')
await click('Save changes')
assert.equal(JSON.parse(localStorage.getItem('geocorp.organization.v1')!).name, 'New organization', 'organization is actually saved')
await setInput(orgInput, 'Another draft')
await click('Reset')
assert.equal(orgInput.value, 'New organization', 'reset returns to the last saved profile')
await click('Notifications')
assert.ok(document.body.textContent?.includes('Notification delivery preferences are not available'))
const notificationsCard = Array.from(document.querySelectorAll('.card')).find((card) => card.textContent?.includes('Notification delivery preferences are not available'))!
assert.equal(notificationsCard.querySelectorAll('[role="switch"]').length, 0, 'unimplemented notification switches are not presented as functioning')
await click('About')
let result: Blob | null = null
const oldCreate = URL.createObjectURL
URL.createObjectURL = (blob) => { result = blob as Blob; return 'blob:test' }
dom.window.HTMLAnchorElement.prototype.click = function () {}
await click('Download diagnostics')
assert.ok(result)
const diagnostic = JSON.parse(await (result as Blob).text())
assert.equal(diagnostic.siteStorageEstimate.usage, 5 * 1024 ** 2)
assert.equal(typeof diagnostic.registryRecordCount, 'number')
assert.ok(!JSON.stringify(diagnostic).includes('demo1234'))
assert.ok(!('companies' in diagnostic))
URL.createObjectURL = oldCreate
await click('Test connection')
assert.ok(document.body.textContent?.includes('service availability is not verified') || document.body.textContent?.includes('no network connection'))
await act(async () => root.unmount())
console.log('Real storage estimates, scoped cache clearing, failure handling and private diagnostics passed (jsdom).')
