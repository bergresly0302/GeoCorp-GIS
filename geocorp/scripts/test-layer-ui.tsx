import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { OfflineMaps } from '../src/pages/Misc'
import { Simulate } from 'react-dom/test-utils'
import { I18nProvider } from '../src/lib/i18n'
import { useRasterOverlays } from '../src/components/map/useRasterOverlays'
import { useStackLayout } from '../src/components/map/useStackLayout'
import { LayerRowControls } from '../src/components/map/LayerRowControls'
import { BasemapToggle } from '../src/components/map/BasemapToggle'
import { bundledLayers, getActiveRasterId, getBackgroundSources, listLayers, removeLayer, setActiveRasterId, setBackgroundSource } from '../src/lib/rasterLayers'
import { indexedDB } from 'fake-indexeddb'
import { LayerManagerDialog } from '../src/components/map/LayerManagerDialog'
import { LayerImageryControls, LayerImageryLegend } from '../src/components/map/LayerImageryControls'
import { clearSelectedLayer, readSelectedLayer, selectLayerForViewer } from '../src/lib/layerSelection'
import { useManagedLayers } from '../src/components/map/useManagedLayers'
import { saveBasemap, loadBasemaps } from '../src/lib/basemap'
import { StoreProvider } from '../src/lib/store'
import { authenticate, startSession } from '../src/lib/auth'
import { ToastProvider } from '../src/components/ui/primitives'
import { TileMap } from '../src/components/map/TileMap'
import type { RasterLayer } from '../src/lib/rasterLayers'
import type { VectorOverlay } from '../src/lib/vectorOverlays'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/' })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true, indexedDB })
const signedIn = authenticate('elena@acme-holding.com', 'demo1234')
assert.ok(signedIn.ok)
startSession(signedIn.account)
const meta = { source: 'mbtiles', kind: 'custom', attribution: '', minZoom: 0, maxZoom: 8, size: 1, createdAt: '2026', builtin: false } as const
const layers: RasterLayer[] = [{ ...meta, id: 'base', name: 'Base', builtin: true }, { ...meta, id: 'terrain', name: 'Terrain' }, { ...meta, id: 'street', name: 'Street' }]
const host = document.getElementById('root')!
function row(name: string): HTMLElement { const element = document.querySelector(`section[aria-label="${name}"]`); assert.ok(element); return element as HTMLElement }
function useButton(name: string): HTMLButtonElement { const button = document.querySelector(`button[aria-label="Use this map — ${name}"]`); assert.ok(button); return button as HTMLButtonElement }
function stopButton(name: string): HTMLButtonElement { const button = document.querySelector(`button[aria-label="Stop using this map — ${name}"]`); assert.ok(button); return button as HTMLButtonElement }
function RowHarness() {
  const [inStack, setInStack] = useState(false)
  const [visible, setVisible] = useState(false)
  return <LayerRowControls name="Roads row" inStack={inStack} visible={visible} onVisible={setVisible} onAdd={() => setInStack(true)} />
}
const rowRoot = createRoot(host)
await act(async () => rowRoot.render(<I18nProvider><RowHarness /></I18nProvider>))
assert.equal(useButton('Roads row').getAttribute('aria-pressed'), 'false')
await act(async () => useButton('Roads row').click())
assert.equal(useButton('Roads row').getAttribute('aria-pressed'), 'true', 'using a previously removed layer restores and enables it')
await act(async () => stopButton('Roads row').click())
assert.equal(useButton('Roads row').getAttribute('aria-pressed'), 'false', 'turning off does not delete the layer')
assert.ok(!document.body.textContent?.includes('Add to stack'))
assert.ok(!document.body.textContent?.includes('Visible'))
await act(async () => rowRoot.unmount())

localStorage.clear()
setActiveRasterId('bundled-eilat-satellite')
localStorage.setItem('geocorp.map.raster-overlays.v2', JSON.stringify([{ id: 'roads-raster', visible: true, opacity: 0.4, labels: false }]))
localStorage.setItem('geocorp.map.vector-overlays.v1', JSON.stringify([{ id: 'roads', visible: true, opacity: 0.7, labels: true }]))
const savedRaster = localStorage.getItem('geocorp.map.raster-overlays.v2')
const savedVector = localStorage.getItem('geocorp.map.vector-overlays.v1')
const quickRoot = createRoot(host)
await act(async () => { quickRoot.render(<I18nProvider><BasemapToggle /></I18nProvider>); await new Promise((resolve) => setTimeout(resolve, 20)) })
const quick = (label: string) => Array.from(document.querySelectorAll('button')).find((button) => button.textContent?.includes(label))!
assert.equal(quick('Satellite').getAttribute('aria-pressed'), 'true')
await act(async () => { quick('Terrain').click(); await new Promise((resolve) => setTimeout(resolve, 20)) })
assert.equal(getActiveRasterId(), 'bundled-eilat-terrain', 'paired terrain is selected as background')
assert.equal(quick('Terrain').getAttribute('aria-pressed'), 'true')
assert.equal(localStorage.getItem('geocorp.map.raster-overlays.v2'), savedRaster, 'background switching does not change raster layer settings')
assert.equal(localStorage.getItem('geocorp.map.vector-overlays.v1'), savedVector, 'background switching does not change vector layer settings')
await act(async () => { quick('Satellite').click(); await new Promise((resolve) => setTimeout(resolve, 20)) })
assert.equal(getActiveRasterId(), 'bundled-eilat-satellite')
await act(async () => quickRoot.unmount())

// Legacy source assignments must not relabel unclassified rasters as imagery.
const db = await new Promise<IDBDatabase>((resolve, reject) => { const req = indexedDB.open('geocorp-raster', 1); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error) })
await new Promise<void>((resolve, reject) => {
  const tx = db.transaction('layers', 'readwrite')
  tx.objectStore('layers').put({ ...meta, id: 'custom-map', name: 'Unclassified map', data: new Blob(['map']) })
  tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error)
})
db.close()
setBackgroundSource('satellite', 'custom-map')
const legacyRoot = createRoot(host)
await act(async () => { legacyRoot.render(<I18nProvider><BasemapToggle /></I18nProvider>); await new Promise((resolve) => setTimeout(resolve, 40)) })
await act(async () => { quick('Satellite').click(); await new Promise((resolve) => setTimeout(resolve, 30)) })
assert.notEqual(getActiveRasterId(), 'custom-map', 'an unclassified layer is not relabelled by an old source assignment')
await act(async () => legacyRoot.unmount())
console.log('Layer actions and truthful background switching passed (jsdom + IndexedDB).')

// Exercise the real confirmation flow against IndexedDB, not just callbacks.

localStorage.clear()
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
const saved = await saveBasemap('Delete test', JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [34, 31] } }] }))
function Mirror() {
  const state = useManagedLayers()
  return <output data-testid="mirror-stack">{JSON.stringify(state.drawingStack.map((entry) => entry.kind === 'vector' ? { id: entry.item.id, visible: entry.item.visible } : { id: entry.item.layer.id, visible: entry.item.visible }))}</output>
}
const zoomRequests: string[] = []
function DeleteHarness() {
  const state = useManagedLayers()
  return <><output data-testid="render-stack">{JSON.stringify(state.drawingStack.map((entry) => entry.kind === 'vector' ? { id: entry.item.id, visible: entry.item.visible, opacity: entry.item.opacity, color: entry.item.color } : { id: entry.item.layer.id, visible: entry.item.visible, opacity: entry.item.opacity }))}</output><Mirror /><LayerManagerDialog state={state} onImport={() => {}} onZoom={(kind, id) => zoomRequests.push(`${kind}:${id}`)} /></>
}
const confirmRoot = createRoot(host)
await act(async () => confirmRoot.render(<I18nProvider><ToastProvider><StoreProvider><DeleteHarness /></StoreProvider></ToastProvider></I18nProvider>))
await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
const panel = document.querySelector('#map-layer-panel') as HTMLElement
assert.ok(panel && !panel.hidden, 'layers appear in a persistent non-modal panel')
assert.equal(panel.querySelector('button[aria-label="Close layers panel"]'), null, 'panel cannot be dismissed')
assert.equal(document.querySelector('[role="dialog"]'), null, 'opening layer controls does not block the map')
assert.equal(document.querySelector('select[aria-label="Satellite source"]'), null, 'separate source selectors are absent')
assert.equal(document.querySelector('select[aria-label="Terrain source"]'), null)
assert.equal(useButton('Delete test').parentElement?.nextElementSibling?.getAttribute('role'), 'group', 'imagery choices are immediately beside Use this map')
const unknownRow = row('Unclassified map')
assert.equal(unknownRow.querySelector('select'), null, 'no classification is required')
const customSatellite = unknownRow.querySelector('button[aria-label="Satellite background for Unclassified map"]') as HTMLButtonElement
const customTerrain = unknownRow.querySelector('button[aria-label="Terrain background for Unclassified map"]') as HTMLButtonElement
assert.ok(!customSatellite.disabled && !customTerrain.disabled)
await act(async () => { customSatellite.click(); await new Promise((resolve) => setTimeout(resolve, 50)) })
assert.equal(getActiveRasterId(), 'bundled-satellite-europe', 'an unclassified raster uses installed satellite imagery as background')
assert.equal(customSatellite.getAttribute('aria-pressed'), 'true')
await act(async () => { customTerrain.click(); await new Promise((resolve) => setTimeout(resolve, 50)) })
assert.equal(getActiveRasterId(), 'bundled-terrain-europe')
assert.equal(customTerrain.getAttribute('aria-pressed'), 'true')
await act(async () => useButton('Unclassified map').click())
assert.equal(useButton('Unclassified map').getAttribute('aria-pressed'), 'true', 'custom layer visibility is independently usable')
const vectorSatellite = row('Delete test').querySelector('button[aria-label="Satellite background for Delete test"]') as HTMLButtonElement
const vectorTerrain = row('Delete test').querySelector('button[aria-label="Terrain background for Delete test"]') as HTMLButtonElement
assert.ok(!vectorSatellite.disabled && !vectorTerrain.disabled, 'vector rows can select real installed imagery behind the vector')
await act(async () => { vectorTerrain.click(); await new Promise((resolve) => setTimeout(resolve, 40)) })
assert.equal(getActiveRasterId(), 'bundled-terrain-europe')
assert.equal(vectorTerrain.getAttribute('aria-pressed'), 'true')
assert.equal(customTerrain.getAttribute('aria-pressed'), 'false', 'only the row used to select the background is marked')
const pairedName = 'NASA Blue Marble — Eilat overview (z0–8)'
const pairedSatellite = row(pairedName).querySelector('button[aria-label="Satellite background for NASA Blue Marble — Eilat overview (z0–8)"]') as HTMLButtonElement
const pairedTerrain = row(pairedName).querySelector('button[aria-label="Terrain background for NASA Blue Marble — Eilat overview (z0–8)"]') as HTMLButtonElement
assert.ok(!pairedSatellite.disabled && !pairedTerrain.disabled, 'paired package exposes both available views')
assert.equal(pairedSatellite.dataset.kind, 'satellite')
assert.equal(pairedTerrain.dataset.kind, 'terrain')
assert.ok(pairedSatellite.querySelector('svg') && pairedTerrain.querySelector('svg'), 'each option has a distinct identifying icon')
assert.ok(panel.textContent?.includes('Blue · satellite imagery') && panel.textContent?.includes('Green · terrain / relief'), 'the key explains colors and imagery')
await act(async () => { pairedTerrain.click(); await new Promise((resolve) => setTimeout(resolve, 40)) })
assert.equal(getActiveRasterId(), 'bundled-eilat-terrain', 'a layer segment selects the corresponding paired background')
assert.equal(pairedTerrain.getAttribute('aria-pressed'), 'true')
assert.ok(pairedTerrain.querySelector('.layer-panel__kind-check'), 'selected state includes a check icon')
assert.equal(pairedSatellite.querySelector('.layer-panel__kind-check'), null)
await act(async () => { pairedSatellite.click(); await new Promise((resolve) => setTimeout(resolve, 40)) })
assert.equal(getActiveRasterId(), 'bundled-eilat-satellite')
assert.equal(pairedSatellite.getAttribute('aria-pressed'), 'true')
assert.ok(pairedSatellite.querySelector('.layer-panel__kind-check'))
assert.equal(pairedTerrain.querySelector('.layer-panel__kind-check'), null)
const unpairedTerrain = row('Satellite — Europe (z0–6)').querySelector('button[aria-label="Terrain background for Satellite — Europe (z0–6)"]') as HTMLButtonElement
assert.equal(unpairedTerrain.disabled, false, 'unpaired rows can choose an installed terrain background')
assert.ok(unpairedTerrain.title.includes('Terrain — Europe'), 'the actual source is disclosed')
const stackEntry = () => JSON.parse(document.querySelector('[data-testid="render-stack"]')!.textContent!).find((item: { id: string }) => item.id === saved.id)
assert.equal(stackEntry().visible, false)
await act(async () => (row('Delete test').querySelector('button[aria-label="Zoom to layer — Delete test"]') as HTMLButtonElement).click())
assert.deepEqual(zoomRequests, [`vector:${saved.id}`], 'zoom action identifies the requested imported layer')
await act(async () => useButton('Delete test').click())
assert.equal(stackEntry().visible, true, 'the manager updates the actual drawing stack')
const mirrorEntry = () => JSON.parse(document.querySelector('[data-testid="mirror-stack"]')!.textContent!).find((item: { id: string }) => item.id === saved.id)
assert.equal(mirrorEntry().visible, true, 'visibility changes reach another map instance')
const opacity = row('Delete test').querySelector('input[type="range"]') as HTMLInputElement
const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
await act(async () => { setValue.call(opacity, '40'); Simulate.change(opacity) })
assert.equal(stackEntry().opacity, 0.4, 'layer opacity changes reach the drawing stack')
const beforeSwitch = JSON.stringify(stackEntry())
await act(async () => { setActiveRasterId('bundled-eilat-terrain'); await new Promise((resolve) => setTimeout(resolve, 30)) })
assert.equal(JSON.stringify(stackEntry()), beforeSwitch, 'background switching preserves the displayed overlay and its appearance')
await act(async () => stopButton('Delete test').click())
assert.equal(stackEntry().visible, false, 'stop using hides the layer without deleting it')
assert.ok((await loadBasemaps()).some((item) => item.id === saved.id))
await act(async () => useButton('Delete test').click())
assert.equal(stackEntry().visible, true)
const trash = document.querySelector('button[aria-label="Delete layer — Delete test"]') as HTMLButtonElement
assert.ok(trash, 'imported layer exposes delete')
await act(async () => trash.click())
assert.ok(document.querySelector('[aria-label="Permanently delete this layer?"]'), 'delete requires confirmation')
assert.ok((await loadBasemaps()).some((item) => item.id === saved.id), 'opening confirmation does not delete the data')
await act(async () => Array.from(document.querySelectorAll('button')).find((button) => button.textContent === 'Cancel')!.click())
assert.ok((await loadBasemaps()).some((item) => item.id === saved.id), 'cancel preserves stored data')
await act(async () => (document.querySelector('button[aria-label="Delete layer — Delete test"]') as HTMLButtonElement).click())
await act(async () => { Array.from(document.querySelectorAll('button')).find((button) => button.textContent === 'Delete permanently')!.click(); await new Promise((resolve) => setTimeout(resolve, 40)) })
assert.equal((await loadBasemaps()).some((item) => item.id === saved.id), false, 'confirmation deletes the stored layer')
assert.equal(mirrorEntry(), undefined, 'deleted data disappears from other map instances')
assert.equal(readSelectedLayer(), null, 'deleting the selected layer clears the focus request')
assert.equal(JSON.parse(localStorage.getItem('geocorp.map.layer-stack.v1') || '[]').some((item: { id: string }) => item.id === saved.id), false, 'deleted layer stack settings are removed')
assert.equal(JSON.parse(localStorage.getItem('geocorp.map.vector-overlays.v1') || '[]').some((item: { id: string }) => item.id === saved.id), false, 'deleted layer display settings are removed')
const satelliteName = 'Satellite — Europe (z0–6)'
const terrainName = 'Terrain — Europe (z0–6)'
await act(async () => { useButton(satelliteName).click(); useButton(terrainName).click() })
assert.equal(useButton(satelliteName).getAttribute('aria-pressed'), 'true')
assert.equal(useButton(terrainName).getAttribute('aria-pressed'), 'true')
assert.ok(row(terrainName).querySelector('[aria-label^="Showing "]'), 'last selected layer is marked as showing')
assert.equal(row(satelliteName).querySelector('[aria-label^="Showing "]'), null)
const mirrorItems = () => JSON.parse(document.querySelector('[data-testid="mirror-stack"]')!.textContent!)
assert.equal(mirrorItems().find((item: { id: string }) => item.id === 'bundled-satellite-europe').visible, true)
assert.equal(mirrorItems().find((item: { id: string }) => item.id === 'bundled-terrain-europe').visible, true)
await act(async () => useButton(satelliteName).click())
assert.equal(useButton(satelliteName).getAttribute('aria-pressed'), 'true', 'reselecting an active layer keeps it active')
assert.equal(mirrorItems().filter((item: { visible: boolean }) => item.visible).at(-1).id, 'bundled-satellite-europe', 'reselected layer is on top')
assert.ok(row(satelliteName).querySelector('[aria-label^="Showing "]'))
await act(async () => stopButton(satelliteName).click())
assert.equal(useButton(satelliteName).getAttribute('aria-pressed'), 'false')
assert.equal(useButton(terrainName).getAttribute('aria-pressed'), 'true', 'disabling one layer leaves the other enabled')
assert.ok(!(document.body.textContent || '').includes('Manage layers'))
assert.ok(!(document.body.textContent || '').includes('Add to stack'))
assert.ok(!(document.body.textContent || '').includes('Visible'))
const bundledId = 'bundled-eilat-satellite'
assert.ok(bundledLayers().some((layer) => layer.id === bundledId))
await act(async () => (document.querySelector('button[aria-label="Delete layer — NASA Blue Marble — Eilat overview (z0–8)"]') as HTMLButtonElement).click())
assert.ok(document.querySelector('[aria-label="Remove bundled layer?"]'))
assert.ok(document.body.textContent?.includes('bundled file remains'))
await act(async () => Array.from(document.querySelectorAll('button')).find((button) => button.textContent === 'Cancel')!.click())
assert.ok((await listLayers()).some((layer) => layer.id === bundledId), 'cancel retains bundled layer')
await act(async () => (document.querySelector('button[aria-label="Delete layer — NASA Blue Marble — Eilat overview (z0–8)"]') as HTMLButtonElement).click())
await act(async () => { Array.from(document.querySelectorAll('button')).find((button) => button.textContent === 'Remove')!.click(); await new Promise((resolve) => setTimeout(resolve, 40)) })
assert.ok(!(await listLayers()).some((layer) => layer.id === bundledId), 'bundled entry is removed persistently')
assert.ok((await listLayers()).some((layer) => layer.id === 'bundled-eilat-terrain'), 'other bundled view remains available')
await act(async () => confirmRoot.unmount())
await removeLayer('custom-map')
assert.deepEqual(getBackgroundSources(), {}, 'deletion clears legacy assignments')
console.log('Layer deletion confirmation and stored-data removal passed (jsdom + IndexedDB).')

// Mount the actual canvas component and observe its drawing calls as props change.
const arcs: { alpha: number; x: number; y: number }[] = []
const ctx = {
  globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 1, lineJoin: '', lineCap: '',
  setTransform() {}, fillRect() {}, strokeRect() {}, save() {}, restore() {}, beginPath() {}, closePath() {},
  moveTo() {}, lineTo() {}, fill() {}, stroke() {}, drawImage() {}, strokeText() {}, fillText() {},
  arc(x: number, y: number) { arcs.push({ alpha: this.globalAlpha, x, y }) },
}
Object.defineProperty(dom.window.HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: () => ctx })
Object.assign(globalThis, { ResizeObserver: class { observe() {} disconnect() {} } })
const mapRoot = createRoot(host)
// No background tiles are available at this zoom; the canvas test focuses on overlay drawing.
const mapLayer = { ...meta, id: 'missing-satellite', name: 'Background satellite', kind: 'satellite' as const, minZoom: 1, maxZoom: 0 }
const terrainLayer = { ...mapLayer, id: 'missing-terrain', name: 'Background terrain', kind: 'terrain' as const }
const roads: VectorOverlay = { id: 'canvas-roads', name: 'Canvas roads', visible: true, opacity: 0.42, labels: false, color: '#ff0000', data: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [34, 31] } }] } }
const renderMap = async (background: RasterLayer, overlay: VectorOverlay) => {
  arcs.length = 0
  await act(async () => mapRoot.render(<I18nProvider><TileMap layer={background} anchorIsBase independentBackground preserveViewOnLayerChange drawingStack={[{ kind: 'vector', item: overlay }]} rasterOverlays={[]} companies={[]} categories={[]} statuses={[]} selectedId={null} onSelect={() => {}} labels={false} height={300} /></I18nProvider>))
}
await renderMap(mapLayer, roads)
assert.ok(arcs.some((item) => item.alpha === 0.42), 'visible overlay reaches the actual map canvas')
const firstPoints = arcs.slice(-3).map(({ x, y }) => [x, y])
await renderMap(terrainLayer, roads)
assert.deepEqual(arcs.map(({ x, y }) => [x, y]), firstPoints, 'switching background keeps the overlay at the same map position')
assert.ok(arcs.some((item) => item.alpha === 0.42), 'switching background preserves overlay opacity')
await renderMap(terrainLayer, { ...roads, visible: false })
assert.equal(arcs.length, 0, 'disabling an overlay removes it from canvas drawing')
arcs.length = 0
await act(async () => mapRoot.render(<I18nProvider><TileMap layer={terrainLayer} anchorIsBase={false} preserveViewOnLayerChange layerFocus={{ bounds: [34, 31, 34, 31], token: 1 }} drawingStack={[{ kind: 'vector', item: roads }]} rasterOverlays={[]} companies={[]} categories={[]} statuses={[]} selectedId={null} onSelect={() => {}} labels={false} height={300} /></I18nProvider>))
assert.ok(arcs.some(({ x, y }) => Math.abs(x - 400) < 1 && Math.abs(y - 150) < 1), 'zoom to layer centers imported geometry in the actual canvas')
await act(async () => mapRoot.unmount())
console.log('Interactive raster map canvas responds to overlay visibility and background changes (jsdom).')

localStorage.clear()
function SyncHarness() {
  const first = useRasterOverlays(layers, null)
  const second = useRasterOverlays(layers, null)
  const [ids, setIds] = useState(() => layers.map((item) => item.id))
  const layout = useStackLayout(ids, [])
  return <>
    <button onClick={() => { first.update('terrain', { visible: true }); first.update('street', { visible: true }) }}>Enable both</button>
    <button onClick={() => { layout.patch('raster:terrain', { inStack: false }); layout.patch('raster:street', { inStack: false }) }}>Remove both</button>
    <button onClick={() => { layout.bringToFront('raster:terrain'); selectLayerForViewer('raster', 'terrain') }}>Select terrain</button>
    <button onClick={() => setIds((value) => [...value, 'late'])}>Discover another</button>
    <output data-testid="raster-mirror">{JSON.stringify(second.overlays.map((item) => ({ id: item.layer.id, visible: item.visible })))}</output>
    <output data-testid="layout-mirror">{JSON.stringify(layout.items)}</output>
  </>
}
const syncRoot = createRoot(host)
await act(async () => syncRoot.render(<SyncHarness />))
await act(async () => Array.from(document.querySelectorAll('button')).find((button) => button.textContent === 'Enable both')!.click())
const visible = JSON.parse(document.querySelector('[data-testid="raster-mirror"]')!.textContent!)
assert.equal(visible.find((v: { id: string }) => v.id === 'terrain').visible, true)
assert.equal(visible.find((v: { id: string }) => v.id === 'street').visible, true, 'batched visibility changes remain independent across instances')
await act(async () => Array.from(document.querySelectorAll('button')).find((button) => button.textContent === 'Remove both')!.click())
const layout = JSON.parse(document.querySelector('[data-testid="layout-mirror"]')!.textContent!)
assert.equal(layout.find((v: { id: string }) => v.id === 'terrain').inStack, false)
assert.equal(layout.find((v: { id: string }) => v.id === 'street').inStack, false, 'batched removals must not undo one another')
await act(async () => Array.from(document.querySelectorAll('button')).find((button) => button.textContent === 'Select terrain')!.click())
await act(async () => Array.from(document.querySelectorAll('button')).find((button) => button.textContent === 'Discover another')!.click())
const lateLayout = JSON.parse(document.querySelector('[data-testid="layout-mirror"]')!.textContent!)
assert.equal(lateLayout.at(-1).id, 'terrain', 'later-discovered layers do not cover the selected layer')
assert.equal(lateLayout.find((v: { id: string }) => v.id === 'terrain').inStack, true)
assert.equal(lateLayout.find((v: { id: string }) => v.id === 'street').inStack, false)
clearSelectedLayer('raster', 'terrain')
await act(async () => syncRoot.unmount())
console.log('Layer changes synchronize across map instances and batched actions (jsdom).')

// Layer actions still survive route/component remounts when localStorage throws.
const realStorage = globalThis.localStorage
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') }, removeItem() { throw new Error('blocked') },
} })
const blockedRoot = createRoot(host)
await act(async () => blockedRoot.render(<SyncHarness />))
await act(async () => Array.from(document.querySelectorAll('button')).find((button) => button.textContent === 'Enable both')!.click())
const temporarySettings = JSON.parse(document.querySelector('[data-testid="raster-mirror"]')!.textContent!)
assert.ok(temporarySettings.find((v: { id: string }) => v.id === 'terrain').visible, 'blocked site storage still syncs layer visibility within this tab')
selectLayerForViewer('raster', 'terrain')
assert.equal(readSelectedLayer()?.id, 'terrain', 'selected layer works in memory when storage is blocked')
clearSelectedLayer('raster', 'terrain')
assert.equal(readSelectedLayer(), null)
await act(async () => blockedRoot.unmount())
const remountRoot = createRoot(host)
await act(async () => remountRoot.render(<SyncHarness />))
const remountedSettings = JSON.parse(document.querySelector('[data-testid="raster-mirror"]')!.textContent!)
assert.ok(remountedSettings.find((v: { id: string }) => v.id === 'terrain').visible, 'temporary visibility survives route remounts')
await act(async () => remountRoot.unmount())
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: realStorage })
console.log('Layer settings work within the current tab when site storage is blocked (jsdom).')

// The actual Offline Maps upload offers retry, not a temporary import.
Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: undefined })
const uploadRoot = createRoot(host)
await act(async () => uploadRoot.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><OfflineMaps /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
assert.equal(document.querySelector('select[aria-label="Satellite source"]'), null, 'Offline Maps no longer exposes source selectors')
const offlineUse = useButton('Satellite — Europe (z0–6)')
assert.equal(offlineUse.parentElement?.nextElementSibling?.getAttribute('role'), 'group', 'Offline Maps puts imagery choices next to each layer action')
await act(async () => { setActiveRasterId('bundled-satellite-europe', 'satellite'); await new Promise((resolve) => setTimeout(resolve, 20)) })
localStorage.setItem('geocorp.raster.active.v1', 'bundled-terrain-europe')
localStorage.setItem('geocorp.raster.active-background-kind.v1', JSON.stringify({ id: 'bundled-terrain-europe', kind: 'terrain', context: 'raster:bundled-terrain-europe' }))
await act(async () => { window.dispatchEvent(new dom.window.StorageEvent('storage', { key: 'geocorp.raster.revision.v1' })); await new Promise((resolve) => setTimeout(resolve, 40)) })
const offlineTerrain = document.querySelector('button[aria-label="Terrain background for Terrain — Europe (z0–6)"]') as HTMLButtonElement
assert.equal(offlineTerrain.getAttribute('aria-pressed'), 'true', 'Offline Maps responds to cross-tab background changes')

const uploadInput = document.querySelector('input[aria-label="Import MBTiles…"]') as HTMLInputElement
assert.ok(uploadInput)
Object.defineProperty(uploadInput, 'files', { configurable: true, value: [{ name: 'map.mbtiles', type: 'application/x-sqlite3' }] })
await act(async () => { Simulate.change(uploadInput); await new Promise((resolve) => setTimeout(resolve, 20)) })
assert.ok(document.querySelector('[aria-label="Map storage is unavailable"]'), 'failed persistent upload offers a clear choice')
assert.ok(document.body.textContent?.includes('not saved'))
assert.ok(Array.from(document.querySelectorAll('button')).some((button) => button.textContent === 'Retry saving'))
assert.ok(!Array.from(document.querySelectorAll('button')).some((button) => button.textContent === 'Use temporarily'))
await act(async () => { Array.from(document.querySelectorAll('button')).find((button) => button.textContent === 'Retry saving')!.click(); await new Promise((resolve) => setTimeout(resolve, 20)) })
assert.ok(document.querySelector('[aria-label="Map storage is unavailable"]'), 'retry keeps the original file and reports storage failure again')
await act(async () => Array.from(document.querySelectorAll('button')).find((button) => button.textContent === 'Cancel')!.click())
assert.equal(document.querySelector('[aria-label="Map storage is unavailable"]'), null, 'cancel does not start a temporary import')
await act(async () => uploadRoot.unmount())
Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB })
console.log('Blocked-storage upload offers a retry and is cancellable (jsdom).')

// A legacy user declaration cannot invent an imagery source; no matching
// installed imagery means the controls are unavailable rather than misleading.
const absentRoot = createRoot(host)
const customOnly: RasterLayer = { ...meta, id: 'declared-only', name: 'Declared only', declaredKind: 'terrain' }
await act(async () => absentRoot.render(<I18nProvider><LayerImageryControls name="Declared only" context="raster:declared-only" layer={customOnly} layers={[customOnly]} activeId={null} /></I18nProvider>))
assert.ok([...document.querySelectorAll('.layer-panel__kind-button')].every((button) => (button as HTMLButtonElement).disabled))
await act(async () => absentRoot.unmount())

// Verify translated key and controls in the RTL document without relying on colour alone.
localStorage.setItem('geocorp.lang.v1', 'ar')
const rtlRoot = createRoot(host)
const pair = bundledLayers()
await act(async () => rtlRoot.render(<I18nProvider><LayerImageryLegend /><LayerImageryControls name="طبقة" context="raster:rtl" layer={pair.find((item) => item.id === 'bundled-terrain-europe')} layers={pair} activeId={null} /></I18nProvider>))
assert.equal(document.documentElement.dir, 'rtl')
assert.ok(document.body.textContent?.includes('الأزرق') && document.body.textContent?.includes('الأخضر'))
const rtlGroup = document.querySelector('[role="group"]')!
const rtlButtons = rtlGroup.querySelectorAll('button')
assert.equal(rtlButtons[0].disabled, false)
assert.equal(rtlButtons[1].disabled, false)
await act(async () => rtlButtons[1].click())
assert.equal(getActiveRasterId(), 'bundled-terrain-europe')
await act(async () => rtlRoot.unmount())
const rtlOfflineRoot = createRoot(host)
await act(async () => { rtlOfflineRoot.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><OfflineMaps /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>) })
await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)) })
assert.equal(document.querySelector('.layer-display-controls'), null, 'ordering and display controls are absent in Arabic too')
assert.ok(document.querySelector('.layer-panel__kind-button'), 'imagery choices remain available in Arabic')
await act(async () => rtlOfflineRoot.unmount())
localStorage.setItem('geocorp.lang.v1', 'en')
console.log('Bilingual imagery key, icons, selected state and RTL controls passed (jsdom).')
