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
const changed = JSON.parse(localStorage.getItem('geocorp.records.v1')!); changed.companies[0].note = 'other tab'; localStorage.setItem('geocorp.records.v1', JSON.stringify(changed))
await act(async () => store!.updateCompany(first.id, { note: 'stale attempt' }))
assert.equal(store!.registrySaveStatus, 'conflict')
assert.equal(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies[0].note, 'other tab')
assert.ok(document.querySelector('.registry-save-warning')?.textContent?.includes('changed elsewhere'))
assert.equal(document.querySelector('.registry-save-warning button'), null, 'stale state is never retried as an overwrite')
await act(async () => root.unmount())
console.log('Automatic registry save failure, safe retry and stale conflict warnings passed.')
