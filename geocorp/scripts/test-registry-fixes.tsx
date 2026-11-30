import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { I18nProvider } from '../src/lib/i18n'
import { StoreProvider } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { Companies } from '../src/pages/Companies'
import { companies, seedForm } from '../src/lib/seed'
import { authenticate, startSession } from '../src/lib/auth'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/', storageQuota: 100_000_000 })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
Object.assign(globalThis, { requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, getComputedStyle: dom.window.getComputedStyle.bind(dom.window) })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
const login = authenticate('elena@acme-holding.com', 'demo1234'); assert.ok(login.ok); startSession(login.account)
const list = Array.from({ length: 60 }, (_, i) => ({ ...companies[0], id: `test-${i}`, name: `Test ${String(i).padStart(2, '0')}`, photos: [], documents: [], archived: false, healthScore: i % 2 ? 90 : 40 }))
localStorage.setItem('geocorp.records.v1', JSON.stringify({ companies: list, form: seedForm }))
const root = createRoot(document.getElementById('root')!)
await act(async () => { root.render(<MemoryRouter initialEntries={['/companies?health=low']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><Companies /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>); })
await act(async () => { await new Promise((resolve) => setTimeout(resolve, 500)) })
assert.ok(document.body.textContent?.includes('Health below 60'))
assert.ok(document.body.textContent?.includes('Page 1 of 2 · 30 records'))
const checkbox = document.querySelector('input[aria-label="Select this page"]') as HTMLInputElement
assert.ok(checkbox)
await act(async () => checkbox.click())
assert.ok(document.body.textContent?.includes('25 selected'), 'select-all selects only the current page')
const click = async (text: string) => { const el = Array.from(document.querySelectorAll('button')).find((button) => button.textContent?.trim() === text && !button.disabled); assert.ok(el, text); await act(async () => el.click()) }
await click('Next')
assert.ok(document.body.textContent?.includes('Page 2 of 2 · 30 records'))
assert.ok(document.body.textContent?.includes('25 selected'), 'page navigation preserves selection')
await click('Clear')
assert.ok(!document.body.textContent?.includes('Health below 60'))
assert.ok(document.body.textContent?.includes('Page 1 of 3 · 60 records'))
await act(async () => root.unmount())
console.log('Low-health filter, pagination and page-scoped selection passed (jsdom).')
