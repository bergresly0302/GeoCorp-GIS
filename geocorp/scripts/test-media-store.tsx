import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { indexedDB } from 'fake-indexeddb'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { Simulate } from 'react-dom/test-utils'
import { I18nProvider } from '../src/lib/i18n'
import { StoreProvider, useStore } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { PhotoManager } from '../src/components/PhotoManager'
import { authenticate, startSession } from '../src/lib/auth'
import { companies, seedForm } from '../src/lib/seed'
import { getMedia, mediaRef, rememberMedia } from '../src/lib/mediaStore'
import { readLocalAudit } from '../src/lib/localAudit'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/', storageQuota: 100_000_000 })
Object.assign(globalThis, {
  window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage,
  sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, FileReader: dom.window.FileReader,
  File: dom.window.File, indexedDB, IS_REACT_ACT_ENVIRONMENT: true,
  requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
})
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
// Decoding stub: fileToAttachment validates dimensions through Image.
Object.assign(globalThis, {
  Image: class {
    onload?: () => void
    onerror?: () => void
    naturalWidth = 8
    naturalHeight = 8
    set src(_value: string) { queueMicrotask(() => this.onload?.()) }
  },
})

const login = authenticate('elena@acme-holding.com', 'demo1234'); assert.ok(login.ok); startSession(login.account)

const PAYLOAD = 'QUFBQUFBQUFB'
const photo = { id: 'p-media-1', name: 'one.png', src: `data:image/png;base64,${PAYLOAD}`, kind: 'photo' as const }
const record = { ...companies[0], id: 'media-co', photos: [photo], logo: null, primaryPhotoId: photo.id, archived: false }
localStorage.setItem('geocorp.records.v1', JSON.stringify({ companies: [record], form: seedForm }))

let store: ReturnType<typeof useStore>
function Probe() { store = useStore(); return null }
/** Fresh root per phase: React cannot re-render an unmounted root. */
async function mount(child: React.ReactNode) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const localRoot = createRoot(host)
  await act(async () => localRoot.render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <I18nProvider><ToastProvider><StoreProvider><Probe />{child}</StoreProvider></ToastProvider></I18nProvider>
    </MemoryRouter>,
  ))
  return {
    unmount: async () => { await act(async () => localRoot.unmount()); host.remove() },
  }
}
const settle = (ms = 80) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })

let phase = await mount(null)
await settle()

// 1. Bytes are stored once, ahead of the registry write; the save persists a reference.
assert.equal(await rememberMedia(photo), true)
assert.equal(await getMedia(photo.id), photo.src, 'media store keeps the image bytes')
await act(async () => { store.updateCompany('media-co', { note: 'touched' }) })
const raw = localStorage.getItem('geocorp.records.v1')!
assert.ok(raw.includes(mediaRef(photo.id)), 'registry holds a geocorp-media reference')
assert.ok(!raw.includes(PAYLOAD), 'image bytes are not inside the registry value')

// 2. A reload resolves references back to data URLs without audited edits.
const eventsBefore = readLocalAudit().events.length
await phase.unmount()
phase = await mount(null)
await settle()
const reloaded = store.companies.find((company) => company.id === 'media-co')!
assert.equal(reloaded.photos[0].src, photo.src, 'reference hydrates back to the image')
assert.equal(reloaded.photos[0].id, photo.id, 'photo identity survives the round trip')
assert.equal(readLocalAudit().events.length, eventsBefore, 'hydration is not audited as an edit')

// 3. No limit on the number of photos: fifteen save in one checked write.
const many = Array.from({ length: 15 }, (_, index) => ({
  id: `many-${index}`, name: `${index}.png`, src: `data:image/png;base64,QQ${index}`, kind: 'photo' as const,
}))
let manySave: { ok: boolean } | undefined
await act(async () => { manySave = store.saveCompanyForm({ name: 'Many photos', city: 'Oslo', photos: many }) })
assert.equal(manySave?.ok, true, 'a fifteen-photo company saves')
assert.equal((manySave as { company?: { photos?: unknown[] } }).company?.photos?.length, 15)
assert.equal(store.companies.find((company) => company.name === 'Many photos')!.photos.length, 15)

// 4. Removing the last reference deletes the stored bytes (checked after save).
await act(async () => { store.removePhoto('media-co', photo.id) })
await settle()
assert.equal(store.companies.find((company) => company.id === 'media-co')!.photos.length, 0)
assert.equal(await getMedia(photo.id), null, 'unreferenced bytes are removed after the save')

// 5. PhotoManager accepts more than the old twelve-photo cap.
let added: unknown[] = []
await phase.unmount()
phase = await mount(<PhotoManager photos={[]} onChange={(next) => { added = next }} name="Bulk" />)
const input = document.querySelector<HTMLInputElement>('input[type="file"][multiple]')!
assert.ok(input, 'upload input is present')
const files = Array.from({ length: 13 }, (_, index) => new dom.window.File(['x'], `f${index}.png`, { type: 'image/png' }))
Object.defineProperty(input, 'files', { configurable: true, value: files })
await act(async () => { Simulate.change(input) })
await settle(400)
assert.equal(added.length, 13, 'thirteen photos are accepted in one selection')
await phase.unmount()
console.log('Media-store references, hydration, GC, unlimited photo count and upload flow passed (jsdom).')
