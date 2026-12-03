import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { I18nProvider } from '../src/lib/i18n'
import { StoreProvider, useStore } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { Forms } from '../src/pages/Forms'
import { seedForm } from '../src/lib/seed'
import { authenticate, startSession, endSession } from '../src/lib/auth'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/', storageQuota: 100_000_000 })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
Object.assign(globalThis, { requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, getComputedStyle: dom.window.getComputedStyle.bind(dom.window) })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
const login = authenticate('elena@acme-holding.com', 'demo1234'); assert.ok(login.ok); startSession(login.account)
const key = 'geocorp.records.v1'
localStorage.setItem(key, JSON.stringify({ companies: [], form: seedForm }))
let store: ReturnType<typeof useStore>
function Capture() { store = useStore(); return <Forms /> }
const host = document.getElementById('root')!
let root = createRoot(host)
async function mount() { await act(async () => root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><Capture /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>)) }
async function remount() { await act(async () => root.unmount()); root = createRoot(host); await mount() }
const click = async (text: string) => { const button = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === text && !b.disabled); assert.ok(button, `Missing button ${text}`); await act(async () => button.click()) }
await mount()
assert.equal(store!.companies.length, 0, 'empty registry remains empty')
let result: ReturnType<typeof store.publishForm>
await act(async () => { result = store.publishForm({ ...store.form, name: 'Version one edited' }) })
assert.ok(result!.ok)
assert.equal(store!.formVersions?.length, 2)
const priorVersion = seedForm.version
await remount()
assert.equal(store!.form.name, 'Version one edited')
assert.equal(store!.formVersions?.length, 2)
await act(async () => { const tab = [...document.querySelectorAll('button')].find(b => b.textContent?.trim().startsWith('Versions')); assert.ok(tab); tab.click() })
const previewButton = document.querySelector(`button[aria-label="Preview version ${priorVersion}"]`) as HTMLButtonElement
assert.ok(previewButton)
await act(async () => previewButton.click())
assert.ok(document.body.textContent?.includes('Form definition preview'))
assert.ok(document.body.textContent?.includes('schematic preview'))
await click('Close')
const restoreButton = document.querySelector(`button[aria-label="Restore version ${priorVersion}"]`) as HTMLButtonElement
assert.ok(restoreButton)
await act(async () => restoreButton.click())
assert.ok(document.body.textContent?.includes('Existing company records'))
await click('Cancel')
assert.equal(store!.form.version, priorVersion + 1)
await act(async () => restoreButton.click())
await act(async () => { const confirm = [...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent?.trim() === 'Roll back') as HTMLButtonElement; assert.ok(confirm); confirm.click() })
assert.equal(store!.form.version, priorVersion + 2)
assert.equal(store!.form.name, seedForm.name)
await remount()
assert.equal(store!.formVersions?.length, 3)
assert.equal(store!.formVersions?.at(-1)?.restoredFrom, priorVersion)
// Rejected storage writes do not update state or display success.
const originalSet = dom.window.Storage.prototype.setItem
let block = true
dom.window.Storage.prototype.setItem = function(k, v) { if (block && k === key) throw new Error('quota'); return originalSet.call(this, k, v) }
const before = store!.form.version
await act(async () => { result = store.publishForm(store.form) })
assert.deepEqual(result!, { ok: false, reason: 'storage' })
assert.equal(store!.form.version, before)
block = false; dom.window.Storage.prototype.setItem = originalSet
await act(async () => endSession())
await act(async () => { result = store.publishForm(store.form) })
assert.deepEqual(result!, { ok: false, reason: 'denied' })
await act(async () => startSession(login.account))
// An external registry change must not be lost by either version or company effects.
const external = JSON.parse(localStorage.getItem(key)!)
external.form.name = 'Changed in other tab'
localStorage.setItem(key, JSON.stringify(external))
await act(async () => { result = store.publishForm(store.form) })
assert.deepEqual(result!, { ok: false, reason: 'stale' })
await act(async () => { store.createCompany({ name: 'unsaved' }, { silent: true }) })
// Company saves merge with the other tab's change instead of overwriting or dropping either.
assert.equal(JSON.parse(localStorage.getItem(key)!).form.name, 'Changed in other tab')
assert.deepEqual(JSON.parse(localStorage.getItem(key)!).companies.map((c: { name: string }) => c.name), ['unsaved'])
await remount()
// Malformed history is retained; publishing is refused.
const badHistory = JSON.parse(localStorage.getItem(key)!)
badHistory.formVersions = { future: 'unreadable' }
await act(async () => root.unmount())
localStorage.setItem(key, JSON.stringify(badHistory))
root = createRoot(host); await mount()
assert.equal(store!.formVersions, null)
await act(async () => { result = store.publishForm(store.form) })
assert.deepEqual(result!, { ok: false, reason: 'invalid' })
assert.deepEqual(JSON.parse(localStorage.getItem(key)!).formVersions, { future: 'unreadable' })
await act(async () => root.unmount())
localStorage.setItem(key, '{bad registry')
root = createRoot(host); await mount()
assert.equal(localStorage.getItem(key), '{bad registry', 'malformed registry is not replaced with seed data')
await act(async () => root.unmount())
console.log('Local form version preview, restore, permissions and persistence safeguards passed (jsdom).')
