import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { I18nProvider } from '../src/lib/i18n'
import { StoreProvider, useStore, type CompanyImportOperation } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { ImportExport } from '../src/pages/ImportExport'
import { imageNameBase } from '../src/lib/dataExchange'
import { authenticate, startSession } from '../src/lib/auth'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/', storageQuota: 100_000_000 })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
const admin = authenticate('elena@acme-holding.com', 'demo1234'); assert.ok(admin.ok); startSession(admin.account)
let store: ReturnType<typeof useStore>
function Probe() { store = useStore(); return <ImportExport /> }
const root = createRoot(document.getElementById('root')!)
await act(async () => root.render(<MemoryRouter><I18nProvider><ToastProvider><StoreProvider><Probe /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
const first = store!.companies[0]
const snapshot = store!.companies
const ops: CompanyImportOperation[] = [
  { kind: 'update', id: first.id, input: { name: 'Updated from import', city: first.city, categoryId: first.categoryId, statusId: first.statusId } },
  { kind: 'create', input: { name: 'New from import', city: 'Boston', categoryId: first.categoryId, statusId: first.statusId } },
]
const before = localStorage.getItem('geocorp.records.v1')!
const setter = dom.window.Storage.prototype.setItem
dom.window.Storage.prototype.setItem = function (key, value) { if (key === 'geocorp.records.v1') throw new Error('quota'); return setter.call(this, key, value) }
let result: ReturnType<typeof store.commitCompanyImport>
await act(async () => { result = store!.commitCompanyImport(ops, snapshot) })
assert.deepEqual(result!, { ok: false, reason: 'storage' })
assert.equal(localStorage.getItem('geocorp.records.v1'), before)
assert.equal(store!.companies, snapshot)
dom.window.Storage.prototype.setItem = setter
const external = JSON.parse(before); external.companies[0].name = 'Other tab'; localStorage.setItem('geocorp.records.v1', JSON.stringify(external))
assert.deepEqual(store!.commitCompanyImport(ops, snapshot), { ok: false, reason: 'stale' })
assert.equal(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies[0].name, 'Other tab')
localStorage.setItem('geocorp.records.v1', before)
assert.deepEqual(store!.commitCompanyImport([...ops, { kind: 'create', input: { name: '', city: 'X' } }], snapshot), { ok: false, reason: 'invalid' })
assert.equal(localStorage.getItem('geocorp.records.v1'), before)
await act(async () => { result = store!.commitCompanyImport(ops, snapshot) })
assert.deepEqual(result!, { ok: true })
assert.equal(store!.companies.length, snapshot.length + 1)
assert.ok(store!.companies.some(c => c.name === 'New from import'))
assert.equal(store!.companies.find(c => c.id === first.id)?.name, 'Updated from import')
assert.deepEqual(store!.commitCompanyImport(ops, snapshot), { ok: false, reason: 'stale' })
const image = { id: 'import-logo', name: 'old.png', src: 'data:image/png;base64,QQ==', kind: 'photo' as const }
const imageOps: CompanyImportOperation[] = [{ kind: 'create', input: { name: 'Named import', city: 'Oslo', photos: [image], logo: image, primaryPhotoId: image.id }, importedPhotoIds: [image.id], naming: { enabled: true, fields: ['id', 'city', 'createdAt'] } }]
await act(async () => { result = store!.commitCompanyImport(imageOps, store!.companies) })
assert.deepEqual(result!, { ok: true })
const namedRecord = store!.companies.find(c => c.name === 'Named import')!
assert.equal(namedRecord.photos[0].name, imageNameBase(namedRecord, ['id', 'city', 'createdAt']) + '.png', 'uses final saved record id and dates')
assert.equal(namedRecord.logo?.name, namedRecord.photos[0].name, 'renamed logo remains linked')
const beforeNamingError = localStorage.getItem('geocorp.records.v1')!
const badOps: CompanyImportOperation[] = [{ ...imageOps[0], naming: { enabled: true, fields: ['custom:missing'] } }]
assert.deepEqual(store!.commitCompanyImport(badOps, store!.companies), { ok: false, reason: 'naming' })
assert.equal(localStorage.getItem('geocorp.records.v1'), beforeNamingError)
const viewer = authenticate('marco@acme-holding.com', 'demo1234'); assert.ok(viewer.ok); await act(async () => startSession(viewer.account))
// A user without data.import cannot perform a commit even by invoking the store directly.
const viewerResult = store!.commitCompanyImport(ops, store!.companies)
assert.deepEqual(viewerResult, { ok: false, reason: 'denied' })
await act(async () => startSession(admin.account))
const button = (text: string) => Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === text) as HTMLButtonElement
await act(async () => button('Load sample').click())
await act(async () => button('Validate 6 rows').click())
await act(async () => { await new Promise(resolve => setTimeout(resolve, 900)) })
assert.ok(button('Commit 6 records'), 'sample reaches review')
const beforeUi = localStorage.getItem('geocorp.records.v1')!
dom.window.Storage.prototype.setItem = function (key, value) { if (key === 'geocorp.records.v1') throw new Error('quota'); return setter.call(this, key, value) }
await act(async () => button('Commit 6 records').click())
assert.ok(button('Commit 6 records'), 'failed save keeps import review open')
assert.ok(document.body.textContent?.includes('The import could not be saved'))
assert.equal(localStorage.getItem('geocorp.records.v1'), beforeUi)
dom.window.Storage.prototype.setItem = setter
await act(async () => button('Commit 6 records').click())
assert.ok(document.body.textContent?.includes('6 records imported'))
assert.equal(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies.length, JSON.parse(beforeUi).companies.length + 6)
await act(async () => root.unmount())
console.log('Atomic import save, failures, stale state and sample UI retry passed.')
