import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { File } from 'node:buffer'
import initSqlJs from 'sql.js'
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
import { getActiveRasterId, getTileBytes, listLayers, setActiveRasterId } from '../src/lib/rasterLayers'
import { configureBlobDatabaseWasm } from '../src/lib/blobDatabase.js'
import { fitMercatorBounds } from '../src/lib/layerExtent'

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
setActiveRasterId(null)
await act(async () => root.render(<MemoryRouter initialEntries={['/companies/c-101']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><Routes><Route path="/companies/:id" element={<AllViewers />} /><Route path="/map" element={<MapView />} /></Routes></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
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
await act(async () => { (document.querySelector('[data-viewer="import"] button[aria-label="Stop using this map — sync-test"]') as HTMLButtonElement).click(); await new Promise((r) => setTimeout(r, 100)) })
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
const noMetadataLayer = (await listLayers()).find((layer) => layer.id === rasterSetting.id)!
assert.equal(noMetadataLayer.bounds, undefined)
await act(async () => { (document.querySelector('[data-viewer="import"] button[aria-label="Use this map — raster-test"]') as HTMLButtonElement).click(); await new Promise((r) => setTimeout(r, 200)) })
assert.ok(document.body.textContent?.includes('coverage is unknown'), 'missing bounds are disclosed without scanning the archive')
for (const name of ['main', 'dashboard', 'company', 'picker']) {
  const canvas = document.querySelector(`[data-viewer="${name}"] canvas`) as HTMLCanvasElement
  assert.ok((contexts.get(canvas)?.png ?? 0) > 0, `${name} paints the imported raster tile`)
}
// A user-added raster can choose either installed imagery background directly,
// without a classification. The layer remains an independent overlay.
const main = document.querySelector('[data-viewer="main"]')!
assert.equal(main.querySelector('#map-layer-panel'), null, 'Interactive Maps has no layers panel')
assert.equal(main.querySelector('.imagery-legend'), null)
assert.ok(main.querySelector('[data-testid=background-covered-warning]'), 'a visible raster that may cover the background is explained')
await act(async () => { setActiveRasterId(rasterSetting.id); await new Promise((r) => setTimeout(r, 200)) })
assert.equal(main.querySelector('[data-testid=background-covered-warning]'), null, 'the background itself does not trigger a covering-layer warning')
await act(async () => { setActiveRasterId('test-background'); await new Promise((r) => setTimeout(r, 200)) })
const mainToggle = main.querySelector('.basemap-toggle')!
assert.ok(mainToggle, 'Interactive Maps restores the imagery buttons')
const viewerButtons = [...mainToggle.querySelectorAll('button')]
assert.equal(viewerButtons.length, 2)
assert.ok(viewerButtons[0].textContent?.includes('Satellite') && viewerButtons[1].textContent?.includes('Terrain'))
const viewerRasterSettings = localStorage.getItem('geocorp.map.raster-overlays.v2')
await act(async () => { viewerButtons[1].click(); await new Promise((r) => setTimeout(r, 300)) })
assert.equal(getActiveRasterId(), 'bundled-terrain-europe')
assert.equal(viewerButtons[1].getAttribute('aria-pressed'), 'true')
await act(async () => { viewerButtons[0].click(); await new Promise((r) => setTimeout(r, 300)) })
assert.equal(getActiveRasterId(), 'bundled-satellite-europe')
assert.equal(viewerButtons[0].getAttribute('aria-pressed'), 'true')
assert.equal(localStorage.getItem('geocorp.map.raster-overlays.v2'), viewerRasterSettings, 'viewer clicks do not change visible raster layers')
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
assert.equal(main.querySelector('[data-testid=background-covered-warning]'), null, 'warning clears when the covering raster is hidden')
// An imported two-view package supplies real selectable satellite and terrain tiles.
Object.defineProperty(rasterInput, 'files', { configurable: true, value: [new File([bytes], 'my-pair.mbtiles', { type: 'application/x-sqlite3' })] })
await act(async () => { Simulate.change(rasterInput); await new Promise((r) => setTimeout(r, 500)) })
const pair = (await listLayers()).filter((layer) => !layer.builtin && layer.packageId)
const importedSatellite = pair.find((layer) => layer.kind === 'satellite')
const importedTerrain = pair.find((layer) => layer.kind === 'terrain')
assert.ok(importedSatellite && importedTerrain)
assert.notDeepEqual(await getTileBytes(importedSatellite, 0, 0, 0), await getTileBytes(importedTerrain, 0, 0, 0), 'the paired buttons address distinct real tile tables')
// Selecting each individual layer must display that exact layer on top while
// leaving earlier selections active. This uses actual distinct PNG/JPEG tiles.
const satelliteRow = offline.querySelector(`[data-layer-kind="raster"][data-layer-id="${importedSatellite.id}"]`) as HTMLElement
const terrainRow = offline.querySelector(`[data-layer-kind="raster"][data-layer-id="${importedTerrain.id}"]`) as HTMLElement
assert.ok(satelliteRow && terrainRow)
const satelliteUse = satelliteRow.querySelector('button[aria-label^="Use this map"]') as HTMLButtonElement
const terrainUse = terrainRow.querySelector('button[aria-label^="Use this map"]') as HTMLButtonElement
const sharedStack = () => JSON.parse(document.querySelector('[data-testid="layer-stack"]')!.textContent!) as Array<{ id: string; visible: boolean; opacity: number }>
const mainCanvas = main.querySelector('canvas') as HTMLCanvasElement
let startFrame = contexts.get(mainCanvas)!.frames.length
await act(async () => { satelliteUse.click(); await new Promise((r) => setTimeout(r, 600)) })
assert.equal(satelliteUse.getAttribute('aria-pressed'), 'true')
assert.equal(sharedStack().filter((item) => item.visible).at(-1)?.id, importedSatellite.id)
assert.ok(contexts.get(mainCanvas)!.frames.slice(startFrame).some((frame) => frame.at(-1) === 'image/jpeg'), 'selected satellite is painted on top')
assert.ok(satelliteRow.querySelector('[aria-label^="Showing "]'))
assert.ok(importedSatellite.bounds)
const expectedZoom = fitMercatorBounds(importedSatellite.bounds, 800, 620, importedSatellite.minZoom, importedSatellite.maxZoom + 3).zoom.toFixed(1)
assert.equal(main.querySelector('.map-readout .t-num')?.textContent, expectedZoom, 'the viewer fits the selected layer using its metadata bounds')
startFrame = contexts.get(mainCanvas)!.frames.length
await act(async () => { terrainUse.click(); await new Promise((r) => setTimeout(r, 600)) })
assert.equal(satelliteUse.getAttribute('aria-pressed'), 'true', 'the previously selected satellite remains active')
assert.equal(terrainUse.getAttribute('aria-pressed'), 'true', 'terrain is also active')
assert.equal(sharedStack().filter((item) => item.visible).at(-1)?.id, importedTerrain.id)
assert.ok(contexts.get(mainCanvas)!.frames.slice(startFrame).some((frame) => frame.at(-1) === 'image/png'), 'selected terrain is painted on top')
assert.ok(terrainRow.querySelector('[aria-label^="Showing "]'))
assert.equal(satelliteRow.querySelector('[aria-label^="Showing "]'), null)
startFrame = contexts.get(mainCanvas)!.frames.length
await act(async () => { satelliteUse.click(); await new Promise((r) => setTimeout(r, 600)) })
assert.equal(terrainUse.getAttribute('aria-pressed'), 'true', 'reselecting satellite keeps terrain active')
assert.equal(sharedStack().filter((item) => item.visible).at(-1)?.id, importedSatellite.id)
assert.ok(contexts.get(mainCanvas)!.frames.slice(startFrame).some((frame) => frame.at(-1) === 'image/jpeg'), 'reselecting an active layer shows its imagery again')
assert.equal(JSON.parse(localStorage.getItem('geocorp.map.selected-layer.v1')!).id, importedSatellite.id)
await act(async () => { vectorUse.click(); await new Promise((r) => setTimeout(r, 200)) })
assert.equal(sharedStack().filter((item) => item.visible).at(-1)?.id, vectorSetting.id, 'the same action selects a user-added vector above active rasters')
assert.equal(satelliteUse.getAttribute('aria-pressed'), 'true')
assert.equal(terrainUse.getAttribute('aria-pressed'), 'true')
await act(async () => { satelliteUse.click(); await new Promise((r) => setTimeout(r, 200)) })

const stopSatellite = satelliteRow.querySelector('button[aria-label^="Stop using this map"]') as HTMLButtonElement
await act(async () => { stopSatellite.click(); await new Promise((r) => setTimeout(r, 100)) })
assert.equal(satelliteUse.getAttribute('aria-pressed'), 'false')
assert.equal(terrainUse.getAttribute('aria-pressed'), 'true', 'stopping satellite does not disable terrain')
assert.ok((await listLayers()).some((layer) => layer.id === importedSatellite.id), 'stopping never removes the data')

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
const overlaysBeforeViewerToggle = localStorage.getItem('geocorp.map.raster-overlays.v2')
const mapCanvas = main.querySelector('canvas') as HTMLCanvasElement
const frameBeforeTerrain = contexts.get(mapCanvas)!.frames.length
await act(async () => { viewerButtons[1].click(); await new Promise((r) => setTimeout(r, 400)) })
assert.equal(getActiveRasterId(), importedTerrain.id, 'the restored map button switches to the active package terrain')
assert.equal(viewerButtons[1].getAttribute('aria-pressed'), 'true')
assert.equal(importedButtons[1].getAttribute('aria-pressed'), 'true', 'the corresponding layer row follows the viewer selection')
assert.ok(contexts.get(mapCanvas)!.frames.slice(frameBeforeTerrain).some((frame) => frame[0] === 'image/png'), 'the terrain tile is painted as the map background')
const frameBeforeSatellite = contexts.get(mapCanvas)!.frames.length
await act(async () => { viewerButtons[0].click(); await new Promise((r) => setTimeout(r, 400)) })
assert.equal(getActiveRasterId(), importedSatellite.id, 'the restored map button switches back to satellite')
assert.equal(importedButtons[0].getAttribute('aria-pressed'), 'true', 'the layer row follows the satellite selection')
assert.ok(contexts.get(mapCanvas)!.frames.slice(frameBeforeSatellite).some((frame) => frame[0] === 'image/jpeg'), 'the satellite tile is painted as the map background')
assert.equal(localStorage.getItem('geocorp.map.raster-overlays.v2'), overlaysBeforeViewerToggle, 'viewer switching preserves layer visibility and opacity')
// Ordering and display controls are absent without removing saved settings.
const vectorRow = offline.querySelector(`[data-layer-kind="vector"][data-layer-id="${vectorSetting.id}"]`) as HTMLElement
const rasterRow = offline.querySelector(`[data-layer-kind="raster"][data-layer-id="${rasterSetting.id}"]`) as HTMLElement
assert.ok(vectorRow && rasterRow)
for (const row of [vectorRow, rasterRow]) {
  assert.equal(row.querySelector('.layer-display-controls'), null)
  assert.equal(row.querySelector('button[aria-label^="Move layer up"]'), null)
  assert.equal(row.querySelector('button[aria-label^="Move layer down"]'), null)
  assert.equal(row.querySelector('summary[aria-label^="Display settings"]'), null)
  assert.ok(row.querySelector('.layer-panel__kind'), 'layer imagery choices remain available')
}
assert.ok(offline.querySelector(`[data-layer-id="${importedSatellite.id}"]`)?.textContent?.includes('Export package'))
await act(async () => { terrainUse.click(); await new Promise((r) => setTimeout(r, 250)) })
assert.equal(JSON.parse(localStorage.getItem('geocorp.map.selected-layer.v1')!).id, importedTerrain.id)
await act(async () => root.unmount())
const reloadedRoot = createRoot(document.getElementById('root')!)
await act(async () => reloadedRoot.render(<MemoryRouter initialEntries={['/map']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><LayerProbe /><MapView /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
await act(async () => { await new Promise((r) => setTimeout(r, 600)) })
const reloadedStack = JSON.parse(document.querySelector('[data-testid="layer-stack"]')!.textContent!) as Array<{ id: string; visible: boolean }>
assert.equal(reloadedStack.filter((item) => item.visible).at(-1)?.id, importedTerrain.id, 'selected layer order survives a reload')
assert.equal(document.querySelector('.map-readout .t-num')?.textContent, expectedZoom, 'the viewer restores focus for the chosen layer')
await act(async () => reloadedRoot.unmount())
console.log('Main map, dashboard, company map and picker synchronize enabled imported maps in vector and raster modes (jsdom).')
