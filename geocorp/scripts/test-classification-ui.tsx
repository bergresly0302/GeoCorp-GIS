import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { Simulate } from 'react-dom/test-utils'
import { I18nProvider, useI18n } from '../src/lib/i18n'
import { StoreProvider } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { Companies } from '../src/pages/Companies'
import { ImportExport } from '../src/pages/ImportExport'
import { companies, seedForm } from '../src/lib/seed'
import { makeField, SEED_FIELD_DEFS } from '../src/lib/customFields'
import { authenticate, startSession } from '../src/lib/auth'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/', storageQuota: 100_000_000 })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, getComputedStyle: dom.window.getComputedStyle.bind(dom.window) })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
const login = authenticate('elena@acme-holding.com', 'demo1234'); assert.ok(login.ok); startSession(login.account)
const custom = makeField({ label: 'Asset reference', type: 'short_text', options: [], required: false, help: '' }, SEED_FIELD_DEFS)
const hiddenSecret = makeField({ label: 'Secret token', type: 'password', options: [], required: false, help: '' }, [custom])
localStorage.setItem('geocorp.fields.v1', JSON.stringify([...SEED_FIELD_DEFS, custom, hiddenSecret]))
const records = [
  { ...companies[0], id: 'x', name: 'Filter alpha', categoryId: 'manufacturing', importance: 'High', type: 'Customer', statusId: 'pending', archived: false, photos: [], documents: [] },
  { ...companies[1], id: 'y', name: 'Filter beta', categoryId: 'retail', importance: 'Low', type: 'Supplier', statusId: 'inactive', archived: false, photos: [], documents: [] },
]
localStorage.setItem('geocorp.records.v1', JSON.stringify({ companies: records, form: seedForm }))
function Language() { const { setLang } = useI18n(); return <button onClick={() => setLang('ar')}>Arabic</button> }
const root = createRoot(document.getElementById('root')!)
await act(async () => root.render(<MemoryRouter><I18nProvider><ToastProvider><StoreProvider><Language /><div id="registry"><Companies /></div><div id="exchange"><ImportExport /></div></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)) })
const registry = document.querySelector('#registry')!
const exchange = document.querySelector('#exchange')!
const select = (label: string) => registry.querySelector(`select[aria-label="${label}"]`) as HTMLSelectElement
assert.deepEqual([...select('Importance').options].map(o => o.textContent), ['All importance', 'Critical', 'High', 'Medium', 'Low'])
assert.deepEqual([...select('Type').options].map(o => o.textContent), ['All types', 'Customer', 'Partner', 'Supplier'])
assert.deepEqual([...select('Status').options].slice(1).map(o => o.textContent), ['Active', 'Under Review', 'In Preparation', 'Inactive', 'Needs Review'])
const setSelect = async (label: string, value: string) => { const s = select(label); await act(async () => { s.value = value; Simulate.change(s) }) }
await setSelect('Category', 'manufacturing')
await setSelect('Importance', 'High')
await setSelect('Type', 'Customer')
await setSelect('Status', 'pending')
assert.ok(registry.textContent?.includes('Filter alpha'))
assert.ok(!registry.textContent?.includes('Filter beta'))
const exportTab = Array.from(exchange.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Export')!
await act(async () => exportTab.click())
for (const label of ['Critical', 'High', 'Medium', 'Low', 'Customer', 'Partner', 'Supplier', 'Active', 'Under Review', 'In Preparation', 'Inactive', 'Needs Review']) assert.ok(Array.from(exchange.querySelectorAll('button.chip')).some(b => b.textContent?.trim() === label), label)
const naming = Array.from(exchange.querySelectorAll('label')).find(label => label.textContent?.includes('Name attached images from field values'))!
await act(async () => (naming.querySelector('input') as HTMLInputElement).click())
assert.ok(exchange.textContent?.includes('Asset reference'))
assert.ok(!exchange.querySelector('.naming-control')?.textContent?.includes('Secret token'), 'private custom fields cannot be exposed in filenames')
await act(async () => Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Arabic')!.click())
assert.deepEqual([...select('الأهمية').options].slice(1, 5).map(o => o.textContent), ['حرجة', 'عالية', 'متوسطة', 'منخفضة'])
assert.deepEqual([...select('النوع').options].slice(1, 4).map(o => o.textContent), ['عميل', 'شريك', 'مورد'])
assert.ok(Array.from(exchange.querySelectorAll('button.chip')).some(b => b.textContent?.trim() === 'قيد المراجعة'))
assert.ok(exchange.textContent?.includes('الحقول المخصصة'))
assert.ok(registry.textContent?.includes('Filter alpha') && !registry.textContent?.includes('Filter beta'), 'changing language preserves selected filters')
await act(async () => root.unmount())
console.log('Registry and export classification filters, custom naming options, Arabic labels and combined filtering passed.')
