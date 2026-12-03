import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { File } from 'node:buffer'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { Simulate } from 'react-dom/test-utils'
import { indexedDB } from 'fake-indexeddb'
import { I18nProvider } from '../src/lib/i18n'
import { StoreProvider } from '../src/lib/store'
import { authenticate, startSession } from '../src/lib/auth'
import { ToastProvider } from '../src/components/ui/primitives'
import { OfflineMaps } from '../src/pages/Misc'
import { Dashboard } from '../src/pages/Dashboard'
import { CompanyDetail } from '../src/pages/CompanyDetail'
import { MapView } from '../src/pages/MapView'
import { useManagedLayers } from '../src/components/map/useManagedLayers'
import { ImageryPicker } from '../src/components/map/ImageryPicker'
import { getTileBytes, listLayers, setActiveRasterId } from '../src/lib/rasterLayers'
import { configureBlobDatabaseWasm } from '../src/lib/blobDatabase.js'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/' })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true, indexedDB, ResizeObserver: class { observe() {} disconnect() {} } })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
const signedIn = authenticate('elena@acme-holding.com', 'demo1234')
assert.ok(signedIn.ok)
startSession(signedIn.account)
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
const contexts = new Map<HTMLCanvasElement, { arcs: number; images: number; png: number; frames: string[][] }>()
Object.defineProperty(dom.window.HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: function (this: HTMLCanvasElement) {
  const state = contexts.get(this) ?? { arcs: 0, images: 0, png: 0, frames: [] }; contexts.set(this, state)
  return { globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 1, setTransform() {}, fillRect() { if (this.fillStyle === '#0d141d') state.frames.push([]) }, strokeRect() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, fill() {}, stroke() {}, strokeText() {}, fillText() {}, arc() { state.arcs++ }, drawImage(image: { mime?: string }) { state.images++; if (image.mime === 'image/png') state.png++; if (image.mime) state.frames[state.frames.length - 1]?.push(image.mime) } }
} })
configureBlobDatabaseWasm(readFileSync('node_modules/@journeyapps/wa-sqlite/dist/wa-sqlite-async.wasm'))
Object.assign(globalThis, { Image: class { onload?: () => void; onerror?: () => void; mime?: string; set src(url: string) { this.mime = url.slice(5); queueMicrotask(() => this.onload?.()) } }, createImageBitmap: async () => ({ width: 256, height: 256, close() {} }) })
URL.createObjectURL = (blob) => `blob:${blob.type}`
URL.revokeObjectURL = () => {}
const bytes = readFileSync('public/offline-demo/eilat-satellite-terrain.mbtiles')
globalThis.fetch = async () => new Response(new Blob([bytes]))
const root = createRoot(document.getElementById('root')!)
function LayerProbe() {
  const state = useManagedLayers()
  return <output data-testid="layer-stack">{JSON.stringify(state.drawingStack.map((entry) => entry.kind === 'vector'
    ? { kind: entry.kind, id: entry.item.id, visible: entry.item.visible, opacity: entry.item.opacity, color: entry.item.color, labels: entry.item.labels }
    : { kind: entry.kind, id: entry.item.layer.id, visible: entry.item.visible, opacity: entry.item.opacity }))}</output>
}
function AllViewers() {
  return <><LayerProbe /><div data-viewer="import"><OfflineMaps /></div><div data-viewer="main"><MapView /></div><div data-viewer="dashboard"><Dashboard /></div><div data-viewer="company"><CompanyDetail /></div><div data-viewer="picker"><ImageryPicker lat={29.55} lng={34.95} onChange={() => {}} /></div></>
}
// Even a legacy active background and visible overlays must not bypass explicit activation.
setActiveRasterId('bundled-eilat-satellite')
localStorage.setItem('geocorp.map.raster-overlays.v2', JSON.stringify([{ id: 'bundled-eilat-satellite', visible: true, opacity: 1 }]))
await act(async () => { root.render(<MemoryRouter initialEntries={['/companies/c-101']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><Routes><Route path="/companies/:id" element={<AllViewers />} /></Routes></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>); await new Promise((r) => setTimeout(r, 200)) })
const offline = document.querySelector('[data-viewer="import"]')!
const main = document.querySelector('[data-viewer="main"]')!
const importanceSelect = main.querySelector('select[aria-label="Importance"]') as HTMLSelectElement
const typeSelect = main.querySelector('select[aria-label="Type"]') as HTMLSelectElement
assert.deepEqual([...importanceSelect.options].slice(1, 5).map((o) => o.textContent), ['Critical', 'High', 'Medium', 'Low'])
assert.deepEqual([...typeSelect.options].slice(1, 4).map((o) => o.textContent), ['Customer', 'Partner', 'Supplier'])
const statusSelect = main.querySelector('select[aria-label="Status"]') as HTMLSelectElement
assert.deepEqual([...statusSelect.options].slice(1).map((o) => o.textContent), ['Active', 'Under Review', 'In Preparation', 'Inactive', 'Needs Review'])

const stack = () => JSON.parse(document.querySelector('[data-testid="layer-stack"]')!.textContent!) as Array<{ kind: string; id: string; visible: boolean }>
assert.deepEqual(stack(), [], 'old background and visibility never implicitly enable layers')
assert.ok(main.querySelector('[data-testid="empty-layer-view"]'))
const showMap = Array.from(document.querySelectorAll('[data-viewer="company"] button')).find((button) => button.textContent?.includes('Show on map'))!
await act(async () => { showMap.click(); await new Promise((r) => setTimeout(r, 100)) })
const rasterInput = offline.querySelector('input[aria-label="Import MBTiles…"]') as HTMLInputElement
Object.defineProperty(rasterInput, 'files', { configurable: true, value: [new File([bytes], 'my-pair.mbtiles', { type: 'application/x-sqlite3' })] })
await act(async () => { Simulate.change(rasterInput); await new Promise((r) => setTimeout(r, 600)) })
const pair = (await listLayers()).filter((layer) => !layer.builtin && layer.packageId)
const satellite = pair.find((layer) => layer.kind === 'satellite')!
const terrain = pair.find((layer) => layer.kind === 'terrain')!
assert.ok(satellite && terrain)
assert.notDeepEqual(await getTileBytes(satellite, 0, 0, 0), await getTileBytes(terrain, 0, 0, 0))
assert.deepEqual(stack(), [], 'import does not activate either view')
const row = (id: string) => offline.querySelector(`[data-layer-kind="raster"][data-layer-id="${id}"]`) as HTMLElement
const satRow = row(satellite.id), terRow = row(terrain.id)
assert.ok(satRow && terRow)
const assign = (element: HTMLElement, kind: string) => element.querySelector(`button[data-kind="${kind}"]`) as HTMLButtonElement
const toggle = (element: HTMLElement) => element.querySelector('.layer-panel__use-button') as HTMLButtonElement
await act(async () => { assign(satRow, 'satellite').click(); assign(terRow, 'terrain').click() })
assert.deepEqual(stack(), [], 'assignment alone does not enable layers')
assert.equal(assign(satRow, 'satellite').getAttribute('aria-pressed'), 'true')
assert.equal(assign(terRow, 'terrain').getAttribute('aria-pressed'), 'true')
await act(async () => { toggle(satRow).click(); await new Promise((r) => setTimeout(r, 700)) })
assert.equal(toggle(satRow).getAttribute('aria-pressed'), 'true')
assert.match(toggle(satRow).textContent!, /Stop using/)
assert.deepEqual(stack().map((item) => item.id), [satellite.id])
const canvas = main.querySelector('canvas') as HTMLCanvasElement
assert.ok(canvas)
assert.ok(contexts.get(canvas)!.frames.some((frame) => frame.includes('image/jpeg')), 'satellite view draws actual satellite tile data')
await act(async () => { toggle(terRow).click(); await new Promise((r) => setTimeout(r, 300)) })
assert.equal(toggle(terRow).getAttribute('aria-pressed'), 'true')
assert.deepEqual(stack().map((item) => item.id), [satellite.id], 'terrain is active but not drawn in satellite view')
const viewerButton = (kind: string) => Array.from(main.querySelectorAll('.basemap-toggle__btn')).find((b) => b.textContent?.trim() === kind) as HTMLButtonElement
await act(async () => { viewerButton('Terrain').click(); await new Promise((r) => setTimeout(r, 700)) })
assert.deepEqual(stack().map((item) => item.id), [terrain.id], 'switching views displays only terrain assignment')
assert.equal(toggle(satRow).getAttribute('aria-pressed'), 'true', 'satellite stays enabled')
assert.equal(toggle(terRow).getAttribute('aria-pressed'), 'true', 'terrain stays enabled')
assert.ok(contexts.get(main.querySelector('canvas') as HTMLCanvasElement)!.frames.some((frame) => frame.includes('image/png')), 'terrain view draws actual terrain tile data')
// Reassigning the active satellite layer to Terrain changes only its placement.
await act(async () => { assign(satRow, 'terrain').click(); await new Promise((r) => setTimeout(r, 400)) })
assert.deepEqual(stack().map((item) => item.id), [satellite.id, terrain.id], 'both enabled layers are present in their assigned view')
assert.ok(main.querySelector('[data-testid="layer-covered-warning"]'), 'opaque raster overlap is disclosed without changing settings')
assert.equal(toggle(satRow).getAttribute('aria-pressed'), 'true')
await act(async () => { assign(satRow, 'satellite').click(); await new Promise((r) => setTimeout(r, 200)) })
assert.deepEqual(stack().map((item) => item.id), [terrain.id])
assert.equal(main.querySelector('[data-testid="layer-covered-warning"]'), null)

for (const name of ['main', 'dashboard', 'company', 'picker']) assert.ok(document.querySelector(`[data-viewer="${name}"] canvas`), `${name} uses assigned raster view`)
await act(async () => { toggle(terRow).click(); await new Promise((r) => setTimeout(r, 200)) })
assert.equal(toggle(terRow).getAttribute('aria-pressed'), 'false')
assert.match(toggle(terRow).textContent!, /Use this map/)
assert.deepEqual(stack(), [], 'turning off terrain removes it without activating other layers')
assert.ok(main.querySelector('[data-testid="empty-layer-view"]'))
await act(async () => { viewerButton('Satellite').click(); await new Promise((r) => setTimeout(r, 300)) })
assert.deepEqual(stack().map((item) => item.id), [satellite.id])
// A vector import is inactive and can be assigned independently without imagery conversion.
const vectorInput = offline.querySelector('input[aria-label="Import map…"]') as HTMLInputElement
const vectorFile = new Blob([JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [34.95, 29.55] } }] })], { type: 'application/geo+json' }) as Blob & { name: string }
vectorFile.name = 'roads.geojson'
Object.defineProperty(vectorInput, 'files', { configurable: true, value: [vectorFile] })
await act(async () => { Simulate.change(vectorInput); await new Promise((r) => setTimeout(r, 250)) })
const vectorRow = offline.querySelector('[data-layer-kind="vector"]') as HTMLElement
assert.ok(vectorRow)
assert.deepEqual(stack().map((item) => item.id), [satellite.id], 'vector import is not enabled')
await act(async () => { assign(vectorRow, 'terrain').click(); toggle(vectorRow).click(); await new Promise((r) => setTimeout(r, 150)) })
assert.deepEqual(stack().map((item) => item.id), [satellite.id])
await act(async () => { viewerButton('Terrain').click(); await new Promise((r) => setTimeout(r, 200)) })
assert.equal(stack().length, 1)
assert.equal(stack()[0].kind, 'vector')
for (const name of ['main', 'dashboard', 'company', 'picker']) assert.ok(document.querySelector(`[data-viewer="${name}"] [data-map-overlay="${stack()[0].id}"]`), `${name} renders the assigned vector`)
assert.equal(toggle(satRow).getAttribute('aria-pressed'), 'true')
await act(async () => root.unmount())
const remountRoot = createRoot(document.getElementById('root')!)
await act(async () => { remountRoot.render(<MemoryRouter initialEntries={['/companies/c-101']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><Routes><Route path="/companies/:id" element={<AllViewers />} /></Routes></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>); await new Promise((r) => setTimeout(r, 150)) })
await act(async () => { await new Promise((r) => setTimeout(r, 250)) })
assert.equal(stack().length, 1)
assert.equal(stack()[0].kind, 'vector', 'view selection and enabled assignment persist after remount')
await act(async () => remountRoot.unmount())
console.log('View assignments, independent toggles, real paired tile painting and shared viewers passed (jsdom).')
