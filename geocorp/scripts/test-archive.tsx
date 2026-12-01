import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { I18nProvider } from '../src/lib/i18n'
import { StoreProvider, useStore } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { Archive } from '../src/pages/Users'
import { authenticate, startSession } from '../src/lib/auth'
import { companies, seedForm } from '../src/lib/seed'
import { readLocalAudit } from '../src/lib/localAudit'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/', storageQuota: 100_000_000 })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
const admin = authenticate('elena@acme-holding.com', 'demo1234'); assert.ok(admin.ok); startSession(admin.account)
const archived = companies.slice(0, 3).map((c, index) => ({ ...c, id: `archive-${index}`, name: `Archived ${index}`, archived: true }))
const active = { ...companies[3], id: 'active', name: 'Active', archived: false }
localStorage.setItem('geocorp.records.v1', JSON.stringify({ companies: [...archived, active], form: seedForm, formVersions: [] }))
let store: ReturnType<typeof useStore>
function Probe() { store = useStore(); return null }
const root = createRoot(document.getElementById('root')!)
await act(async () => root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><Probe /><Archive /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
const byLabel = (label: string) => document.querySelector(`[aria-label="${label}"]`) as HTMLInputElement | HTMLButtonElement
const button = (name: string, scope: ParentNode = document) => Array.from(scope.querySelectorAll('button')).find((item) => item.textContent?.trim() === name) as HTMLButtonElement
const click = async (item: HTMLElement) => { assert.ok(item); await act(async () => item.click()) }
await click(byLabel('Select Archived 0'))
assert.equal((byLabel('Select all archived companies') as HTMLInputElement).indeterminate, true)
await click(button('Delete selected permanently'))
let dialog = document.querySelector('[role=dialog]')!
assert.ok(dialog.textContent?.includes('Archived 0'))
await click(button('Cancel', dialog))
assert.equal(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies.length, 4)
await click(button('Delete selected permanently'))
dialog = document.querySelector('[role=dialog]')!
const setter = dom.window.Storage.prototype.setItem
dom.window.Storage.prototype.setItem = function (key, value) { if (key === 'geocorp.records.v1') throw new Error('quota'); return setter.call(this, key, value) }
await click(button('Delete permanently', dialog))
assert.ok(document.querySelector('[role=dialog]'), 'failed storage keeps confirmation open')
assert.equal(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies.length, 4)
dom.window.Storage.prototype.setItem = setter
await click(button('Delete permanently', dialog))
assert.deepEqual(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies.map((c: { id: string }) => c.id), ['archive-1', 'archive-2', 'active'])
assert.ok(readLocalAudit().events.some((event) => event.action === 'removed' && event.companyId === 'archive-0'))
await click(byLabel('Delete Archived 2 permanently'))
dialog = document.querySelector('[role=dialog]')!
await click(button('Cancel', dialog))
assert.ok(store!.companies.some((company) => company.id === 'archive-2'), 'single-item delete can be cancelled')
const stale = store!.companies.find((c) => c.id === 'archive-1')!
assert.deepEqual(store!.commitArchiveAction([{ id: 'active', snapshot: JSON.stringify(active) }], 'delete'), { ok: false, reason: 'stale' }, 'cannot delete unarchived records')
const raw = localStorage.getItem('geocorp.records.v1')!
const changed = JSON.parse(raw); changed.companies[0].name = 'External edit'; localStorage.setItem('geocorp.records.v1', JSON.stringify(changed))
assert.deepEqual(store!.commitArchiveAction([{ id: stale.id, snapshot: JSON.stringify(stale) }], 'delete'), { ok: false, reason: 'stale' })
localStorage.setItem('geocorp.records.v1', raw)
await click(byLabel('Select all archived companies'))
assert.equal((byLabel('Select Archived 1') as HTMLInputElement).checked, true)
assert.equal((byLabel('Select Archived 2') as HTMLInputElement).checked, true)
await click(button('Delete selected permanently'))
dialog = document.querySelector('[role=dialog]')!
assert.ok(dialog.textContent?.includes('Archived 1') && dialog.textContent?.includes('Archived 2'))
await click(button('Delete permanently', dialog))
assert.deepEqual(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies.map((c: { id: string }) => c.id), ['active'])
const restoredCandidate = { ...active, id: 'restore-check', name: 'Restore me', archived: true }
await act(async () => store!.restoreCompanies([...store!.companies, restoredCandidate]))
const currentRestore = store!.companies.find((company) => company.id === restoredCandidate.id)!
let restoreResult: ReturnType<typeof store.commitArchiveAction>
await act(async () => { restoreResult = store!.commitArchiveAction([{ id: currentRestore.id, snapshot: JSON.stringify(currentRestore) }], 'restore') })
assert.ok(restoreResult!.ok)
assert.equal(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies.find((company: { id: string }) => company.id === restoredCandidate.id).archived, false)
const editor = authenticate('ana@acme-holding.com', 'demo1234'); assert.ok(editor.ok); await act(async () => startSession(editor.account))
const deleted = store!.commitArchiveAction([{ id: active.id, snapshot: JSON.stringify(active) }], 'delete')
assert.deepEqual(deleted, { ok: false, reason: 'denied' }, 'delete permission enforced in storage action')
// Toolbar bulk restore: hidden action appears with a selection, and selecting all switches it to "Restore all".
const bulk = [0, 1].map((index) => ({ ...companies[index], id: `bulk-${index}`, name: `Bulk ${index}`, archived: true }))
await act(async () => store!.restoreCompanies([...store!.companies, ...bulk]))
const restoreSelected = button('Restore selected')
assert.ok(restoreSelected, 'Restore selected appears in the toolbar')
assert.equal(restoreSelected.disabled, true, 'restore stays disabled with no selection')
await click(byLabel('Select all archived companies'))
const restoreAll = button('Restore all')
assert.ok(restoreAll && !restoreAll.disabled, 'selecting all shows an enabled Restore all')
await click(restoreAll)
assert.ok(store!.companies.filter((company) => company.id.startsWith('bulk-')).every((company) => !company.archived), 'Restore all unarchives every selected record')
assert.ok(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies.filter((company: { id: string }) => company.id.startsWith('bulk-')).every((company: { archived: boolean }) => !company.archived), 'bulk restore persisted to the registry')
const bulk2 = [2, 3].map((index) => ({ ...companies[index], id: `bulk-${index}`, name: `Bulk ${index}`, archived: true }))
await act(async () => store!.restoreCompanies([...store!.companies, ...bulk2]))
await click(byLabel('Select Bulk 2'))
const restoreOne = button('Restore selected')
assert.ok(restoreOne && !restoreOne.disabled, 'partial selection keeps the Restore selected label enabled')
await click(restoreOne)
assert.equal(store!.companies.find((company) => company.id === 'bulk-2')!.archived, false, 'Restore selected restores only the checked record')
assert.equal(store!.companies.find((company) => company.id === 'bulk-3')!.archived, true, 'unchecked records stay archived')
await act(async () => root.unmount())
console.log('Archive selection, confirmation, durability, stale state and audit checks passed.')
