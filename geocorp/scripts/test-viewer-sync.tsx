import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { File } from 'node:buffer'
import initSqlJs from 'sql.js'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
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
import { ImageryPicker } from '../src/components/map/ImageryPicker'
import { getActiveRasterId, getTileBytes, listLayers, setActiveRasterId } from '../src/lib/rasterLayers'
import { configureBlobDatabaseWasm } from '../src/lib/blobDatabase.js'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/' })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true, indexedDB, ResizeObserver: class { observe() {} disconnect() {} } })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
const signedIn = authenticate('elena@acme-holding.com', 'demo1234')
assert.ok(signedIn.ok)
startSession(signedIn.account)
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
const contexts = new Map<HTMLCanvasElement, { arcs: number; images: number; png: number }>()
Object.defineProperty(dom.window.HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: function (this: HTMLCanvasElement) {
  const state = contexts.get(this) ?? { arcs: 0, images: 0, png: 0 }; contexts.set(this, state)
  return { globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 1, setTransform() {}, fillRect() {}, strokeRect() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, fill() {}, stroke() {}, strokeText() {}, fillText() {}, arc() { state.arcs++ }, drawImage(image: { mime?: string }) { state.images++; if (image.mime === 'image/png') state.png++ } }
} })
configureBlobDatabaseWasm(readFileSync('node_modules/@journeyapps/wa-sqlite/dist/wa-sqlite-async.wasm'))
Object.assign(globalThis, { Image: class { onload?: () => void; onerror?: () => void; mime?: string; set src(url: string) { this.mime = url.slice(5); queueMicrotask(() => this.onload?.()) } }, createImageBitmap: async () => ({ width: 256, height: 256, close() {} }) })
URL.createObjectURL = (blob) => `blob:${blob.type}`
URL.revokeObjectURL = () => {}
const bytes = readFileSync('public/offline-demo/eilat-satellite-terrain.mbtiles')
globalThis.fetch = async () => new Response(new Blob([bytes]))
const root = createRoot(document.getElementById('root')!)
function LocationProbe() { const location = useLocation(); return <output data-testid="location">{location.pathname + location.search}</output> }
function AllViewers() {
  return <><div data-viewer="import"><OfflineMaps /></div><div data-viewer="main"><MapView /></div><div data-viewer="dashboard"><Dashboard /></div><div data-viewer="company"><CompanyDetail /></div><div data-viewer="picker"><ImageryPicker lat={29.55} lng={34.95} onChange={() => {}} /></div></>
}
setActiveRasterId(null)
await act(async () => root.render(<MemoryRouter initialEntries={['/companies/c-101']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><Routes><Route path="/companies/:id" element={<AllViewers />} /><Route path="/map" element={<><MapView /><LocationProbe /></>} /></Routes></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
await act(async () => { await new Promise((r) => setTimeout(r, 150)) })
const company = document.querySelector('[data-viewer="company"]')!
const showMap = Array.from(company.querySelectorAll('button')).find((button) => button.textContent?.includes('Show on map'))
assert.ok(showMap, 'company detail map tab is available')
await act(async () => { showMap.click(); await new Promise((r) => setTimeout(r, 100)) })
const input = document.querySelector('[data-viewer="import"] input[aria-label="Import map…"]') as HTMLInputElement
assert.ok(input)
const vectorText = JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'Test point' }, geometry: { type: 'Point', coordinates: [34.95, 29.55] } }] })
// A Blob can be structured-cloned by IndexedDB while exposing the File API used by import.
const vectorFile = new Blob([vectorText], { type: 'application/geo+json' }) as Blob & { name: string }
vectorFile.name = 'sync-test.geojson'
Object.defineProperty(input, 'files', { configurable: true, value: [vectorFile] })
await act(async () => { Simulate.change(input); await new Promise((r) => setTimeout(r, 200)) })
const vectorSetting = JSON.parse(localStorage.getItem('geocorp.map.vector-overlays.v1') || '[]').find((v: { visible: boolean }) => v.visible)
assert.ok(vectorSetting, 'import enables the vector without a separate action')
const overlay = (name: string) => document.querySelector(`[data-viewer="${name}"] [data-map-overlay="${vectorSetting.id}"]`)
for (const name of ['main', 'dashboard', 'company', 'picker']) assert.ok(overlay(name), `${name} renders imported vector in vector mode`)
// A deliberately empty background keeps the test focused on imported overlays.
const idb = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open('geocorp-raster', 1); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
await new Promise<void>((resolve, reject) => { const tx = idb.transaction('layers', 'readwrite'); tx.objectStore('layers').put({ id: 'test-background', name: 'Test background', kind: 'custom', source: 'mbtiles', builtin: false, attribution: '', minZoom: 1, maxZoom: 0, size: 0, createdAt: '2026', data: new Blob([]) }); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error) })
idb.close()
// Turning it off updates all already-mounted viewers without deleting data.
const vectorUse = document.querySelector('[data-viewer="import"] button[aria-label="Use this map — sync-test"]') as HTMLButtonElement
assert.ok(vectorUse, 'a user-imported vector has a working layer control')
assert.equal(vectorUse.getAttribute('aria-pressed'), 'true')
await act(async () => { vectorUse.click(); await new Promise((r) => setTimeout(r, 100)) })
assert.equal(vectorUse.getAttribute('aria-pressed'), 'false')
for (const name of ['main', 'dashboard', 'company', 'picker']) assert.equal(overlay(name), null, `${name} hides disabled vector`)
await act(async () => { vectorUse.click(); setActiveRasterId('test-background'); await new Promise((r) => setTimeout(r, 400)) })
assert.equal(vectorUse.getAttribute('aria-pressed'), 'true', 'the imported vector can be shown again')
for (const name of ['main', 'dashboard', 'company', 'picker']) {
  const canvas = document.querySelector(`[data-viewer="${name}"] canvas`) as HTMLCanvasElement
  assert.ok(canvas, `${name} renders a raster viewer`)
  assert.ok((contexts.get(canvas)?.arcs ?? 0) > 0, `${name} draws enabled vector on the raster canvas`)
}
// Import an actual raster with a global z0 tile through the Offline Maps UI.
// The background remains separate; every viewer must paint the enabled overlay.
const SQL = await initSqlJs()
const sample = new SQL.Database(bytes)
const png = sample.exec('SELECT tile_data FROM geocorp_terrain_tiles LIMIT 1')[0].values[0][0] as Uint8Array
sample.close()
const archive = new SQL.Database()
archive.run('CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB)')
archive.run('INSERT INTO tiles VALUES (0,0,0,?)', [png])
const rasterBytes = archive.export(); archive.close()
const rasterInput = document.querySelector('[data-viewer="import"] input[aria-label="Import MBTiles…"]') as HTMLInputElement
Object.defineProperty(rasterInput, 'files', { configurable: true, value: [new File([rasterBytes], 'raster-test.mbtiles', { type: 'application/x-sqlite3' })] })
await act(async () => { Simulate.change(rasterInput); await new Promise((r) => setTimeout(r, 400)) })
await act(async () => { await new Promise((r) => setTimeout(r, 400)) })
const rasterSetting = JSON.parse(localStorage.getItem('geocorp.map.raster-overlays.v2') || '[]').find((v: { visible: boolean }) => v.visible)
assert.ok(rasterSetting, 'import enables the raster overlay')
assert.equal(getActiveRasterId(), 'test-background', 'import does not change the independently selected background')
for (const name of ['main', 'dashboard', 'company', 'picker']) {
  const canvas = document.querySelector(`[data-viewer="${name}"] canvas`) as HTMLCanvasElement
  assert.ok((contexts.get(canvas)?.png ?? 0) > 0, `${name} paints the imported raster tile`)
}
// A user-added raster can choose either installed imagery background directly,
// without a classification. The layer remains an independent overlay.
const main = document.querySelector('[data-viewer="main"]')!
assert.equal(main.querySelector('#map-layer-panel'), null, 'Interactive Maps has no layers panel')
assert.equal(main.querySelector('.imagery-legend'), null)
assert.equal(main.querySelector('.basemap-toggle'), null, 'Interactive Maps has no satellite/terrain button pair')
const offline = document.querySelector('[data-viewer="import"]')!
const customSatellite = offline.querySelector('button[aria-label="Satellite background for raster-test"]') as HTMLButtonElement
const customTerrain = offline.querySelector('button[aria-label="Terrain background for raster-test"]') as HTMLButtonElement
assert.ok(customSatellite && customTerrain && !customSatellite.disabled && !customTerrain.disabled)
assert.equal(offline.textContent?.includes('This raster contains'), false)
await act(async () => { customTerrain.click(); await new Promise((r) => setTimeout(r, 400)) })
assert.equal(getActiveRasterId(), 'bundled-terrain-europe', 'terrain chooses real installed terrain as background')
assert.equal(customTerrain.getAttribute('aria-pressed'), 'true')
await act(async () => { customSatellite.click(); await new Promise((r) => setTimeout(r, 400)) })
assert.equal(getActiveRasterId(), 'bundled-satellite-europe')
assert.equal(customSatellite.getAttribute('aria-pressed'), 'true')
assert.equal(JSON.parse(localStorage.getItem('geocorp.map.raster-overlays.v2')!).find((v: { id: string }) => v.id === rasterSetting.id).visible, true, 'background selection preserves the overlay setting')
for (const name of ['main', 'dashboard', 'company', 'picker']) assert.ok((contexts.get(document.querySelector(`[data-viewer="${name}"] canvas`) as HTMLCanvasElement)?.png ?? 0) > 0, `${name} paints raster content`)
const vectorSatellite = offline.querySelector('button[aria-label="Satellite background for sync-test"]') as HTMLButtonElement
const vectorTerrain = offline.querySelector('button[aria-label="Terrain background for sync-test"]') as HTMLButtonElement
assert.ok(vectorSatellite && vectorTerrain && !vectorSatellite.disabled && !vectorTerrain.disabled)
await act(async () => { vectorTerrain.click(); await new Promise((r) => setTimeout(r, 400)) })
assert.equal(getActiveRasterId(), 'bundled-terrain-europe', 'vector row uses actual terrain background')
assert.equal(vectorTerrain.getAttribute('aria-pressed'), 'true')
await act(async () => { vectorSatellite.click(); await new Promise((r) => setTimeout(r, 400)) })
assert.equal(getActiveRasterId(), 'bundled-satellite-europe', 'vector row uses actual satellite background')
// Restore an empty background so hiding the raster can be checked independently.
await act(async () => { setActiveRasterId('test-background'); await new Promise((r) => setTimeout(r, 250)) })
const beforeHide = new Map(['main', 'dashboard', 'company', 'picker'].map((name) => {
  const canvas = document.querySelector(`[data-viewer="${name}"] canvas`) as HTMLCanvasElement
  return [canvas, contexts.get(canvas)?.png ?? 0]
}))
await act(async () => {
  const settings = JSON.parse(localStorage.getItem('geocorp.map.raster-overlays.v2')!)
  settings.find((entry: { id: string }) => entry.id === rasterSetting.id).visible = false
  localStorage.setItem('geocorp.map.raster-overlays.v2', JSON.stringify(settings))
  window.dispatchEvent(new Event('geocorp:raster-overlay-settings'))
  await new Promise((r) => setTimeout(r, 100))
})
for (const [canvas, count] of beforeHide) assert.equal(contexts.get(canvas)?.png, count, 'disabling the raster stops painting it in every viewer')
// An imported two-view package supplies real selectable satellite and terrain tiles.
Object.defineProperty(rasterInput, 'files', { configurable: true, value: [new File([bytes], 'my-pair.mbtiles', { type: 'application/x-sqlite3' })] })
await act(async () => { Simulate.change(rasterInput); await new Promise((r) => setTimeout(r, 500)) })
const pair = (await listLayers()).filter((layer) => !layer.builtin && layer.packageId)
const importedSatellite = pair.find((layer) => layer.kind === 'satellite')
const importedTerrain = pair.find((layer) => layer.kind === 'terrain')
assert.ok(importedSatellite && importedTerrain)
assert.notDeepEqual(await getTileBytes(importedSatellite, 0, 0, 0), await getTileBytes(importedTerrain, 0, 0, 0), 'the paired buttons address distinct real tile tables')
const pairedButton = offline.querySelector(`button[aria-label="Satellite background for ${importedSatellite.name}"]`) as HTMLButtonElement
assert.ok(pairedButton)
const importedButtons = pairedButton.parentElement!.querySelectorAll('.layer-panel__kind-button')
assert.equal(importedButtons.length, 2)
assert.ok(!importedButtons[0].hasAttribute('disabled') && !importedButtons[1].hasAttribute('disabled'))
await act(async () => { (importedButtons[1] as HTMLButtonElement).click(); await new Promise((r) => setTimeout(r, 400)) })
assert.equal(getActiveRasterId(), importedTerrain.id, 'user-added paired terrain button selects its own tile table')
assert.equal(importedButtons[1].getAttribute('aria-pressed'), 'true')
await act(async () => { (importedButtons[0] as HTMLButtonElement).click(); await new Promise((r) => setTimeout(r, 400)) })
assert.equal(getActiveRasterId(), importedSatellite.id, 'user-added paired satellite button selects its own tile table')
assert.equal(importedButtons[0].getAttribute('aria-pressed'), 'true')
// Advanced display settings remain available outside Interactive Maps; zoom
// carries the imported layer to the map rather than reopening the old panel.
const settings = offline.querySelector('details.map-layer-settings') as HTMLDetailsElement
assert.ok(settings)
await act(async () => { settings.open = true; Simulate.toggle(settings); await new Promise((r) => setTimeout(r, 100)) })
const advanced = settings.querySelector('#map-layer-panel')!
assert.ok(advanced && advanced.textContent?.includes('Opacity'))
const zoom = advanced.querySelector('button[aria-label="Zoom to layer — sync-test"]') as HTMLButtonElement
assert.ok(zoom)
await act(async () => { zoom.click(); await new Promise((r) => setTimeout(r, 300)) })
assert.ok(document.querySelector('[data-testid="location"]')?.textContent?.startsWith('/map?layerKind=vector&layerId='))
assert.equal(document.querySelector('#map-layer-panel'), null, 'zoom does not restore the Interactive Maps panel')
await act(async () => root.unmount())
console.log('Main map, dashboard, company map and picker synchronize enabled imported maps in vector and raster modes (jsdom).')
