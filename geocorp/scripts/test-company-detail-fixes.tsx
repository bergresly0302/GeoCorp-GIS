import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Simulate } from 'react-dom/test-utils'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { I18nProvider } from '../src/lib/i18n'
import { StoreProvider } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { CompanyDetail } from '../src/pages/CompanyDetail'
import { companies, seedForm } from '../src/lib/seed'
import { authenticate, startSession } from '../src/lib/auth'
import { buildExport } from '../src/lib/dataExchange'
import { readZip } from '../src/lib/zip'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/', storageQuota: 100_000_000 })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, FileReader: dom.window.FileReader, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, getComputedStyle: dom.window.getComputedStyle.bind(dom.window) })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
let copied = ''
Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => { copied = value } } })
const login = authenticate('elena@acme-holding.com', 'demo1234'); assert.ok(login.ok); startSession(login.account)
const record = { ...companies[0], id: 'test-detail', name: 'Test company', photos: [], documents: [{ id: 'sample', name: 'missing.pdf', src: '', kind: 'document' as const }], contacts: [], archived: false }
localStorage.setItem('geocorp.records.v1', JSON.stringify({ companies: [record], form: seedForm }))
const root = createRoot(document.getElementById('root')!)
await act(async () => root.render(<MemoryRouter initialEntries={['/companies/test-detail']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><Routes><Route path="/companies/:id" element={<CompanyDetail />} /></Routes></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
const button = (text: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined
const click = async (text: string) => { const b = button(text); assert.ok(b, `missing button ${text}`); await act(async () => b.click()) }
const input = async (id: string, value: string) => { const el = document.getElementById(id) as HTMLInputElement; assert.ok(el); await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(el, value); Simulate.change(el) }) }
const more = document.querySelector('button[aria-label="More actions"]') as HTMLButtonElement; assert.ok(more)
await act(async () => more.click())
await click('Copy share link')
assert.equal(copied, 'https://example.test/companies/test-detail')
assert.ok(document.body.textContent?.includes('stored on this device'))
const contactsTab = Array.from(document.querySelectorAll('[role=tab]')).find((el) => el.textContent?.includes('Contacts')) as HTMLElement | undefined; assert.ok(contactsTab)
await act(async () => contactsTab.click())
await click('Add contact')
await click('Save')
assert.ok(document.body.textContent?.includes('Enter a name'))
await input('contact-name', 'Test Person')
await input('contact-email', 'person@example.test')
await input('contact-phone', '+123456')
await click('Save')
assert.ok(document.body.textContent?.includes('Test Person'))
assert.equal(document.querySelector('a[aria-label="Call Test Person"]')?.getAttribute('href'), 'tel:+123456')
const saved = JSON.parse(localStorage.getItem('geocorp.records.v1')!)
assert.equal(saved.companies[0].contacts[0].name, 'Test Person')
assert.equal(saved.companies[0].syncState, 'pending')
const docsTab = Array.from(document.querySelectorAll('[role=tab]')).find((el) => el.textContent?.includes('Documents')) as HTMLElement | undefined; assert.ok(docsTab)
await act(async () => docsTab.click())
assert.ok((document.querySelector('button[aria-label="Download missing.pdf"]') as HTMLButtonElement).disabled, 'sample without bytes cannot be downloaded')
const fileInput = document.querySelector('input[type=file][aria-label="Upload"]') as HTMLInputElement
assert.ok(fileInput)
const upload = async (file: File) => {
  Object.defineProperty(fileInput, 'files', { configurable: true, value: [file] })
  await act(async () => { Simulate.change(fileInput); await new Promise((resolve) => setTimeout(resolve, 30)) })
}
await upload(new dom.window.File(['proof'], 'evidence.txt', { type: 'text/plain' }) as unknown as File)
let documentRecord = JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies[0]
assert.equal(documentRecord.documents.length, 2)
assert.ok(documentRecord.documents[1].src.startsWith('data:text/plain;base64,'))
assert.equal(documentRecord.syncState, 'pending')
const exported = await buildExport([documentRecord], { format: 'json', fields: ['name'], includePhotos: false, includeDocuments: true, includeCustomFields: false })
const zip = await readZip(await exported.blob.arrayBuffer())
const manifest = JSON.parse(new TextDecoder().decode(zip.get('documents/manifest.json')!.data))
assert.equal(manifest[0].available, false)
assert.equal(manifest[0].path, null)
assert.equal(manifest[1].available, true)
assert.equal(new TextDecoder().decode(zip.get(manifest[1].path)!.data), 'proof', 'export includes actual document bytes')
const hostile = { ...documentRecord, documents: [
  { id: 'bad1', name: '../nested/unsafe.txt', src: 'data:text/plain;base64,cHJvb2Y=', kind: 'document' },
  { id: 'bad2', name: '../nested/unsafe.txt', src: 'data:text/plain;base64,Yg==', kind: 'document' },
  { id: 'url', name: 'external', src: 'https://example.test/private', kind: 'document' },
] }
const hostileZip = await readZip(await (await buildExport([hostile], { format: 'json', fields: ['name'], includePhotos: false, includeDocuments: true, includeCustomFields: false })).blob.arrayBuffer())
const hostileManifest = JSON.parse(new TextDecoder().decode(hostileZip.get('documents/manifest.json')!.data))
assert.ok(hostileManifest[0].path.startsWith('documents/'))
assert.ok(!hostileManifest[0].path.includes('..') && !hostileManifest[0].path.includes('nested/unsafe'), 'archive paths cannot traverse or create uncontrolled folders')
assert.notEqual(hostileManifest[0].path, hostileManifest[1].path, 'duplicate document names have unique paths')
assert.equal(hostileManifest[2].available, false, 'external document URLs are not fetched or falsely reported as exported')
let downloaded: Blob | null = null
const oldCreate = URL.createObjectURL
URL.createObjectURL = (value) => { downloaded = value as Blob; return 'blob:test' }
const oldClick = dom.window.HTMLAnchorElement.prototype.click
dom.window.HTMLAnchorElement.prototype.click = function () {}
await act(async () => (document.querySelector('button[aria-label="Download evidence.txt"]') as HTMLButtonElement).click())
assert.ok(downloaded)
assert.equal(await (downloaded as Blob).text(), 'proof')
URL.createObjectURL = oldCreate
dom.window.HTMLAnchorElement.prototype.click = oldClick
await act(async () => (document.querySelector('button[aria-label="Delete evidence.txt"]') as HTMLButtonElement).click())
await click('Cancel')
assert.equal(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies[0].documents.length, 2)
await act(async () => (document.querySelector('button[aria-label="Delete evidence.txt"]') as HTMLButtonElement).click())
await click('Remove')
assert.equal(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies[0].documents.length, 1, 'confirmed deletion persists')
const originalSetItem = dom.window.Storage.prototype.setItem
dom.window.Storage.prototype.setItem = function (key: string, value: string) {
  if (key === 'geocorp.records.v1') throw new dom.window.DOMException('quota', 'QuotaExceededError')
  return originalSetItem.call(this, key, value)
}
await upload(new dom.window.File(['blocked'], 'blocked.txt', { type: 'text/plain' }) as unknown as File)
dom.window.Storage.prototype.setItem = originalSetItem
assert.equal(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies[0].documents.length, 1, 'storage failure leaves the record unchanged')
assert.ok(document.body.textContent?.includes('Could not save the document'))
await upload(new dom.window.File([new Uint8Array(1024 * 1024 + 1)], 'large.bin') as unknown as File)
assert.equal(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies[0].documents.length, 1, 'oversized upload is rejected')
assert.ok(document.body.textContent?.includes('Choose a non-empty file'))
const historyTab = Array.from(document.querySelectorAll('[role=tab]')).find((el) => el.textContent?.includes('History')) as HTMLElement | undefined; assert.ok(historyTab)
await act(async () => historyTab.click())
assert.ok(document.body.textContent?.includes('updated'), 'detail shows recorded local history')
assert.ok(!document.body.textContent?.includes('changed the status to Active'), 'detail does not show fabricated history')
await act(async () => root.unmount())
console.log('Contacts, local sharing, document upload, download, export, deletion and storage failures passed (jsdom).')
