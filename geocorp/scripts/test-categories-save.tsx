import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Simulate } from 'react-dom/test-utils'
import { MemoryRouter } from 'react-router-dom'
import { I18nProvider } from '../src/lib/i18n'
import { StoreProvider, useStore } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { authenticate, startSession } from '../src/lib/auth'
import { Categories } from '../src/pages/Categories'
import { ManageCategoriesDialog } from '../src/components/ManageCategoriesDialog'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/', storageQuota: 100_000_000 })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
const admin = authenticate('elena@acme-holding.com', 'demo1234'); assert.ok(admin.ok); startSession(admin.account)
let store: ReturnType<typeof useStore>
let showingDialog = false
let closed = 0
function Probe() { store = useStore(); return <><Categories />{showingDialog && <ManageCategoriesDialog onClose={() => { showingDialog = false; closed++ }} />}</> }
const render = (root: ReturnType<typeof createRoot>) => root.render(<MemoryRouter><I18nProvider><ToastProvider><StoreProvider><Probe /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>)
let root = createRoot(document.getElementById('root')!)
await act(async () => render(root))
assert.equal(localStorage.getItem('geocorp.categories.v1'), null, 'mount does not overwrite category storage')
const original = store!.categories.map(c => ({ ...c }))
const added = { id: 'cat-test', name: 'Unreferenced', color: '#abcdef', icon: 'building' as const, description: '', count: 0 }
let result: ReturnType<typeof store.saveCategories>
await act(async () => { result = store!.saveCategories([...original, added], original) })
assert.deepEqual(result!, { ok: true })
assert.ok(store!.categories.some(c => c.id === added.id), 'category change propagated to context')
assert.ok(JSON.parse(localStorage.getItem('geocorp.categories.v1')!).some((c: { id: string }) => c.id === added.id))
showingDialog = true
await act(async () => render(root))
const input = document.querySelector('[aria-label="Option name ' + store!.categories.length + '"]') as HTMLInputElement
assert.ok(input)
await act(async () => { input.value = 'Changed in dialog'; Simulate.change(input) })
const saveOptions = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Save options')!
const originalSetter = dom.window.Storage.prototype.setItem
dom.window.Storage.prototype.setItem = function (key, value) { if (key === 'geocorp.categories.v1') throw new Error('quota'); return originalSetter.call(this, key, value) }
await act(async () => saveOptions.click())
assert.equal(closed, 0, 'failed storage leaves options draft open')
assert.ok(document.body.textContent?.includes('Categories could not be saved'))
assert.equal(store!.categories.find(c => c.id === added.id)?.name, 'Unreferenced')
dom.window.Storage.prototype.setItem = originalSetter
await act(async () => saveOptions.click())
assert.equal(closed, 1)
assert.equal(store!.categories.find(c => c.id === added.id)?.name, 'Changed in dialog')
await act(async () => render(root))

assert.equal(store!.saveCategories(original, original).ok, false, 'old in-tab draft is rejected')
const before = localStorage.getItem('geocorp.categories.v1')!
const baseline = store!.categories.map(c => ({ ...c }))
const setter = dom.window.Storage.prototype.setItem
dom.window.Storage.prototype.setItem = function (key, value) { if (key === 'geocorp.categories.v1') throw new Error('quota'); return setter.call(this, key, value) }
await act(async () => { result = store!.saveCategories(baseline.map(c => c.id === added.id ? { ...c, name: 'Edited' } : c), baseline) })
assert.deepEqual(result!, { ok: false, reason: 'storage' })
assert.equal(localStorage.getItem('geocorp.categories.v1'), before)
assert.equal(store!.categories.find(c => c.id === added.id)?.name, 'Changed in dialog')
dom.window.Storage.prototype.setItem = setter
const external = JSON.parse(before); external[0].name = 'Other tab'; localStorage.setItem('geocorp.categories.v1', JSON.stringify(external))
assert.deepEqual(store!.saveCategories(baseline.filter(c => c.id !== added.id), baseline), { ok: false, reason: 'stale' })
assert.equal(JSON.parse(localStorage.getItem('geocorp.categories.v1')!)[0].name, 'Other tab')
localStorage.setItem('geocorp.categories.v1', before)
assert.deepEqual(store!.saveCategories([], baseline), { ok: false, reason: 'invalid' })
const used = store!.companies[0].categoryId
assert.deepEqual(store!.saveCategories(baseline.filter(c => c.id !== used), baseline), { ok: false, reason: 'inUse' })
const reg = localStorage.getItem('geocorp.records.v1')!; const changed = JSON.parse(reg); changed.companies[0].name = 'External edit'; localStorage.setItem('geocorp.records.v1', JSON.stringify(changed))
assert.deepEqual(store!.saveCategories(baseline.filter(c => c.id !== added.id), baseline), { ok: false, reason: 'stale' }, 'category deletion checks external registry changes')
localStorage.setItem('geocorp.records.v1', reg)
const viewer = authenticate('ana@acme-holding.com', 'demo1234'); assert.ok(viewer.ok); await act(async () => startSession(viewer.account))
assert.deepEqual(store!.saveCategories(baseline.filter(c => c.id !== added.id), baseline), { ok: false, reason: 'denied' })
await act(async () => root.unmount())
const unknownRecord = JSON.parse(localStorage.getItem('geocorp.records.v1')!)
unknownRecord.companies[0].categoryId = 'custom-unknown'
const rawUnknown = JSON.stringify(unknownRecord)
localStorage.setItem('geocorp.records.v1', rawUnknown)
localStorage.setItem('geocorp.categories.v1', '{broken json')
await act(async () => startSession(admin.account))
root = createRoot(document.getElementById('root')!)
await act(async () => render(root))
assert.equal(localStorage.getItem('geocorp.categories.v1'), '{broken json', 'corrupt category data preserved on initialization')
assert.equal(localStorage.getItem('geocorp.records.v1'), rawUnknown, 'unsafe fallback category normalization is never persisted')
assert.equal(store!.registrySaveStatus, 'conflict')
const fallback = store!.categories.map(c => ({ ...c }))
assert.deepEqual(store!.saveCategories([...fallback, added], fallback), { ok: false, reason: 'stale' })
assert.equal(localStorage.getItem('geocorp.categories.v1'), '{broken json')
await act(async () => root.unmount())
console.log('Category atomic saves, propagation, quota, stale state, permissions and corrupt-data preservation passed.')
