import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { I18nProvider } from '../src/lib/i18n'
import { StoreProvider, useStore } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { Settings } from '../src/pages/Settings'
import { authenticate, startSession } from '../src/lib/auth'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/', storageQuota: 100_000_000 })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
const login = authenticate('elena@acme-holding.com', 'demo1234'); assert.ok(login.ok); startSession(login.account)
let store: ReturnType<typeof useStore>
function Probe() { store = useStore(); return <Settings /> }
const root = createRoot(document.getElementById('root')!)
await act(async () => root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><Probe /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
const first = store!.companies[0]
const previous = localStorage.getItem('geocorp.records.v1')!
const original = dom.window.Storage.prototype.setItem
dom.window.Storage.prototype.setItem = function (key: string, value: string) {
  if (key === 'geocorp.records.v1') throw new dom.window.DOMException('quota', 'QuotaExceededError')
  return original.call(this, key, value)
}
await act(async () => store!.updateCompany(first.id, { note: 'pending note' }))
assert.equal(store!.registrySaveStatus, 'failed')
assert.equal(localStorage.getItem('geocorp.records.v1'), previous, 'failed automatic write leaves prior data intact')
assert.ok(document.querySelector('.registry-save-warning')?.textContent?.includes('could not be saved'))
const openSettings = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Offline & storage')!
await act(async () => openSettings.click())
assert.ok(document.body.textContent?.includes('unfinished drafts are not automatically recovered'))
dom.window.Storage.prototype.setItem = original
const retry = document.querySelector('.registry-save-warning button') as HTMLButtonElement
await act(async () => retry.click())
assert.equal(store!.registrySaveStatus, 'saved')
assert.equal(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies.find((c: { id: string }) => c.id === first.id).note, 'pending note')
assert.equal(document.querySelector('.registry-save-warning'), null)
// Another tab edits a DIFFERENT record while this tab edits one: both changes survive.
const second = store!.companies[1]
const external = JSON.parse(localStorage.getItem('geocorp.records.v1')!)
external.companies.find((c: { id: string }) => c.id === second.id).note = 'other tab, other record'
localStorage.setItem('geocorp.records.v1', JSON.stringify(external))
await act(async () => store!.updateCompany(first.id, { note: 'merged edit' }))
assert.equal(store!.registrySaveStatus, 'saved')
const mergedStored = JSON.parse(localStorage.getItem('geocorp.records.v1')!)
const storedNote = (id: string) => mergedStored.companies.find((c: { id: string }) => c.id === id).note
assert.equal(storedNote(first.id), 'merged edit')
assert.equal(storedNote(second.id), 'other tab, other record', 'a concurrent edit of another record is kept, not overwritten')
assert.equal(store!.companies.find((c) => c.id === second.id)!.note, 'other tab, other record', 'the merged result is shown here too')
assert.equal(store!.conflictCount, 0)

// Both tabs edit the SAME record: the newest edit is kept and the other is set aside, never lost.
const same = JSON.parse(localStorage.getItem('geocorp.records.v1')!)
same.companies.find((c: { id: string }) => c.id === first.id).note = 'other tab'
same.companies.find((c: { id: string }) => c.id === first.id).updatedAt = '2001-01-01T00:00:00.000Z'
localStorage.setItem('geocorp.records.v1', JSON.stringify(same))
await act(async () => store!.updateCompany(first.id, { note: 'newest edit' }))
await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
assert.equal(store!.registrySaveStatus, 'saved')
assert.equal(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies.find((c: { id: string }) => c.id === first.id).note, 'newest edit')
const setAside = JSON.parse(localStorage.getItem('geocorp.syncConflicts.v1') ?? '[]')
assert.equal(setAside.length, 1, 'the overwritten version is kept for review')
assert.equal(setAside[0].discarded.note, 'other tab')
assert.equal(store!.conflictCount, 1)
// Restoring the set-aside version swaps it back and keeps the replaced version (reversible).
let restored = false
await act(async () => { restored = store!.resolveSyncConflict(setAside[0].id, 'restore') })
await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
assert.ok(restored)
assert.equal(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies.find((c: { id: string }) => c.id === first.id).note, 'other tab')
const afterRestore = JSON.parse(localStorage.getItem('geocorp.syncConflicts.v1')!)
assert.equal(afterRestore.length, 1)
assert.equal(afterRestore[0].discarded.note, 'newest edit')

// Changes saved by another tab arrive live (storage event) when there are no local edits.
const live = JSON.parse(localStorage.getItem('geocorp.records.v1')!)
live.companies.find((c: { id: string }) => c.id === second.id).note = 'arrived live'
localStorage.setItem('geocorp.records.v1', JSON.stringify(live))
await act(async () => { window.dispatchEvent(new dom.window.StorageEvent('storage', { key: 'geocorp.records.v1' })) })
assert.equal(store!.companies.find((c) => c.id === second.id)!.note, 'arrived live')
assert.equal(store!.registrySaveStatus, 'saved')

// Unreadable stored records are never overwritten and never retried as an overwrite.
localStorage.setItem('geocorp.records.v1', '{"companies":')
await act(async () => store!.updateCompany(first.id, { note: 'stale attempt' }))
assert.equal(store!.registrySaveStatus, 'conflict')
assert.equal(localStorage.getItem('geocorp.records.v1'), '{"companies":')
assert.ok(document.querySelector('.registry-save-warning')?.textContent?.includes('changed elsewhere'))
assert.equal(document.querySelector('.registry-save-warning button'), null, 'stale state is never retried as an overwrite')
await act(async () => root.unmount())
console.log('Automatic registry save failure, safe retry, concurrent-edit merge, set-aside restore, live adoption and unreadable-store refusal passed.')
