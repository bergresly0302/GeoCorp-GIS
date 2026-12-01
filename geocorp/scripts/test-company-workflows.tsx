import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Simulate } from 'react-dom/test-utils'
import { MemoryRouter } from 'react-router-dom'
import { I18nProvider } from '../src/lib/i18n'
import { StoreProvider, useStore } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { CompanyForm } from '../src/components/CompanyForm'
import { authenticate, startSession } from '../src/lib/auth'
import { companies } from '../src/lib/seed'
import { SEED_FIELD_DEFS, makeField } from '../src/lib/customFields'
import { buildExport } from '../src/lib/dataExchange'
import { readZip, entryToDataUrl } from '../src/lib/zip'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/', storageQuota: 100_000_000 })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
const login = authenticate('elena@acme-holding.com', 'demo1234'); assert.ok(login.ok); startSession(login.account)
// Legacy definitions may have removed name or logo. Both controls must recover.
localStorage.setItem('geocorp.fields.v1', JSON.stringify(SEED_FIELD_DEFS.filter((d) => !['name', 'logo'].includes(d.key))))
const root = createRoot(document.getElementById('root')!)
let closed = 0
let currentStore: ReturnType<typeof useStore>
function Probe() { currentStore = useStore(); return null }
const render = async (duplicate: typeof companies[number] | null, open = true) => act(async () => root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><Probe /><CompanyForm open={open} company={null} duplicate={duplicate} onClose={() => { closed++ }} /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
await render(null)
const name = document.querySelector<HTMLInputElement>('#cf-name')!
assert.ok(name, 'name recovered after removal')
assert.ok(document.querySelector('#cf-logo'), 'logo recovered after removal')
const create = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Create company')!
assert.ok(create.disabled, 'empty name cannot be submitted')
let prompts = 0
window.confirm = () => { prompts++; return false }
// A clean draft has nothing to lose: Cancel closes it without prompting.
await act(async () => { Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Cancel')!.click() })
assert.equal(prompts, 0); assert.equal(closed, 1, 'Cancel closes a clean draft without prompting')
await render(null)
const name2 = document.querySelector<HTMLInputElement>('#cf-name')!
const create2 = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Create company')!
await act(async () => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(name2, 'Draft'); Simulate.change(name2) })
assert.equal(create2.disabled, false)
// A dirty draft asks before discarding; declining keeps it open and unchanged.
await act(async () => { Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Cancel')!.click() })
assert.equal(prompts, 1); assert.equal(closed, 1, 'declining Cancel confirmation keeps the draft open')
assert.equal(name2.value, 'Draft')
await act(async () => { document.querySelector('.overlay')!.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true })) })
assert.equal(closed, 1, 'clicking the backdrop does not close the add dialog')
await act(async () => { (document.querySelector('button[aria-label="Close dialog"]') as HTMLButtonElement).click() })
assert.equal(prompts, 2); assert.equal(closed, 1, 'declining explicit close keeps the draft')
window.confirm = () => true
await act(async () => { (document.querySelector('button[aria-label="Close dialog"]') as HTMLButtonElement).click() })
assert.equal(closed, 2)
await render(null, false)
await render(companies[0])
assert.equal(document.querySelector<HTMLInputElement>('#cf-name')!.value, `${companies[0].name} (copy)`, 'duplicate opens as editable new draft')
const before = JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies.length
assert.equal(before, companies.length, 'opening duplication has not created a record')
// A failed browser write must leave the draft open and not mutate the registry.
const originalSetItem = dom.window.Storage.prototype.setItem
dom.window.Storage.prototype.setItem = function (key: string, value: string) {
  if (key === 'geocorp.records.v1') throw new dom.window.DOMException('quota', 'QuotaExceededError')
  return originalSetItem.call(this, key, value)
}
const createDuplicate = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Create company')!
await act(async () => createDuplicate.click())
assert.equal(closed, 2, 'failed save keeps the duplicate draft open')
assert.equal(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies.length, before)
assert.ok(document.body.textContent?.includes('Could not save this company on this device'))
dom.window.Storage.prototype.setItem = originalSetItem
await act(async () => createDuplicate.click())
assert.equal(closed, 3, 'successful durable save closes the form')
assert.equal(JSON.parse(localStorage.getItem('geocorp.records.v1')!).companies.length, before + 1)
const saved = currentStore!.companies[0]
const snapshot = JSON.stringify(saved)
await act(async () => { currentStore!.updateCompany(saved.id, { note: 'Edited in another panel' }) })
const staleEdit = currentStore!.saveCompanyForm({ name: 'Old edit' }, { id: saved.id, snapshot })
assert.deepEqual(staleEdit, { ok: false, reason: 'stale' }, 'a newer same-tab edit cannot be overwritten')
assert.equal(currentStore!.companies[0].note, 'Edited in another panel')
const photos = [
  { id: 'first', name: 'first.jpg', src: 'data:image/jpeg;base64,QQ==', kind: 'photo' as const },
  { id: 'second', name: 'second.jpg', src: 'data:image/jpeg;base64,Qg==', kind: 'photo' as const },
]
let savedWithPrimary: ReturnType<typeof currentStore.saveCompanyForm>
await act(async () => { savedWithPrimary = currentStore!.saveCompanyForm({ name: 'Primary test', photos, primaryPhotoId: 'second' }) })
assert.ok(savedWithPrimary!.ok)
if (savedWithPrimary!.ok) assert.equal(savedWithPrimary!.company.primaryPhotoId, 'second', 'selected primary survives creation')
const secret = makeField({ label: 'Secret', type: 'password', options: [], required: false, help: '' }, [])
assert.equal(secret.private, true, 'new password fields are private')
const normal = makeField({ label: 'Reference', type: 'short_text', options: [], required: false, help: '' }, [secret])
const record = { ...companies[0], customFields: { [secret.key]: 'hidden-secret-value', [normal.key]: 'safe-reference', removed_field: 'unknown-secret-value' } }
for (const format of ['csv', 'json'] as const) {
  const exported = await buildExport([record], { format, fields: ['name'], includePhotos: false, includeDocuments: false, includeCustomFields: true }, [secret, normal])
  const text = await exported.blob.text()
  assert.ok(text.includes('safe-reference'), `${format} includes known public values`)
  assert.ok(!text.includes('hidden-secret-value') && !text.includes('unknown-secret-value'), `${format} excludes secrets and unknown fields`)
}
const bmpPhoto = { id: 'bmp', name: 'logo.bmp', src: 'data:image/bmp;base64,Qk0=', kind: 'photo' as const }
for (const imageNaming of [undefined, { enabled: true, fields: ['name'] }]) {
  const withBmp = { ...companies[0], photos: [bmpPhoto], primaryPhotoId: bmpPhoto.id }
  const exported = await buildExport([withBmp], { format: 'json', fields: ['name'], includePhotos: true, includeDocuments: false, includeCustomFields: false, imageNaming })
  const zip = await readZip(await exported.blob.arrayBuffer())
  const image = [...zip.values()].find((entry) => entry.name.startsWith('images/') && entry.name.endsWith('.bmp'))
  assert.ok(image, 'BMP export keeps the correct extension in both naming modes')
  assert.equal(entryToDataUrl(image), bmpPhoto.src, 'import reconstructs BMP with its correct MIME type')
}
await act(async () => root.unmount())
console.log('Company required identity, media recovery, unsaved draft and duplicate workflow passed (jsdom).')
