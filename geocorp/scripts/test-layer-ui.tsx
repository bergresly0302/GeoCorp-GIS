import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { indexedDB } from 'fake-indexeddb'
import { Simulate } from 'react-dom/test-utils'
import { I18nProvider } from '../src/lib/i18n'
import { StoreProvider } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { authenticate, startSession } from '../src/lib/auth'
import { saveBasemap, loadBasemaps } from '../src/lib/basemap'
import { OfflineMaps } from '../src/pages/Misc'
import { useLayerViews } from '../src/components/map/useLayerViews'
import { TileMap } from '../src/components/map/TileMap'
import { LayerImageryControls, LayerImageryLegend } from '../src/components/map/LayerImageryControls'
import { useRasterOverlays } from '../src/components/map/useRasterOverlays'
import { useStackLayout } from '../src/components/map/useStackLayout'
import { clearSelectedLayer, readSelectedLayer, selectLayerForViewer } from '../src/lib/layerSelection'
import type { RasterLayer } from '../src/lib/rasterLayers'
import type { VectorOverlay } from '../src/lib/vectorOverlays'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/' })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true, indexedDB })
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
const signedIn = authenticate('elena@acme-holding.com', 'demo1234'); assert.ok(signedIn.ok); startSession(signedIn.account)
const original = await saveBasemap('Delete test', JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [34, 31] } }] }))
const host = document.getElementById('root')!
function Mirror({ name }: { name: string }) {
  const views = useLayerViews()
  return <><output data-testid={name}>{JSON.stringify({ view: views.view, layers: views.layers })}</output>
    <button onClick={() => { views.setLayer('vector:a', { view: 'terrain' }); views.setLayer('vector:b', { enabled: true }) }}>batch</button></>
}
const root = createRoot(host)
await act(async () => { root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><OfflineMaps /><Mirror name="first" /><Mirror name="second" /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>); await new Promise((r) => setTimeout(r, 100)) })
await act(async () => { await new Promise((r) => setTimeout(r, 150)) })
const row = document.querySelector(`[data-layer-kind="vector"][data-layer-id="${original.id}"]`) as HTMLElement
assert.ok(row)
const button = row.querySelector('.layer-panel__use-button') as HTMLButtonElement
const satellite = row.querySelector('button[data-kind="satellite"]') as HTMLButtonElement
const terrain = row.querySelector('button[data-kind="terrain"]') as HTMLButtonElement
assert.equal(button.getAttribute('aria-pressed'), 'false')
assert.equal(row.querySelectorAll('.layer-panel__use-button').length, 1)
assert.equal(satellite.disabled, false); assert.equal(terrain.disabled, false)
assert.equal(satellite.getAttribute('aria-pressed'), 'false'); assert.equal(terrain.getAttribute('aria-pressed'), 'false')
await act(async () => satellite.click())
assert.equal(button.getAttribute('aria-pressed'), 'false', 'assignment alone never activates')
await act(async () => button.click())
assert.equal(button.getAttribute('aria-pressed'), 'true')
assert.match(button.getAttribute('aria-label')!, /^Stop using this map/)
assert.equal(row.querySelectorAll('.layer-panel__use-button').length, 1, 'same button toggles both actions')
await act(async () => terrain.click())
assert.equal(button.getAttribute('aria-pressed'), 'true', 'reassignment does not disable')
assert.equal(satellite.getAttribute('aria-pressed'), 'false'); assert.equal(terrain.getAttribute('aria-pressed'), 'true')
assert.ok(!row.querySelector('input[type=range]'))
assert.ok(!row.querySelector('button[aria-label^="Move layer"]'))
const snapshot = () => JSON.parse(document.querySelector('[data-testid="second"]')!.textContent!)
assert.deepEqual(snapshot().layers[`vector:${original.id}`], { enabled: true, view: 'terrain' }, 'mounted instances synchronize')
await act(async () => (Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'batch') as HTMLButtonElement).click())
assert.deepEqual(snapshot().layers['vector:a'], { enabled: false, view: 'terrain' })
assert.deepEqual(snapshot().layers['vector:b'], { enabled: true, view: null }, 'batched writes retain both changes')
const external = JSON.parse(localStorage.getItem('geocorp.map.layer-views.v1')!)
external.view = 'terrain'
localStorage.setItem('geocorp.map.layer-views.v1', JSON.stringify(external))
await act(async () => window.dispatchEvent(new dom.window.StorageEvent('storage', { key: 'geocorp.map.layer-views.v1' })))
assert.equal(snapshot().view, 'terrain', 'cross-tab storage event synchronizes selected view')
await act(async () => button.click())
assert.equal(button.getAttribute('aria-pressed'), 'false')
assert.equal(terrain.getAttribute('aria-pressed'), 'true', 'stopping retains assignment')
assert.ok((await loadBasemaps()).some((item) => item.id === original.id))
await act(async () => button.click())
await act(async () => (row.querySelector('button[aria-label^="Delete layer"]') as HTMLButtonElement).click())
assert.ok(document.querySelector('[role="dialog"]'))
const confirm = Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent?.includes('Delete permanently')) as HTMLButtonElement
assert.ok(confirm)
await act(async () => { confirm.click(); await new Promise((r) => setTimeout(r, 150)) })
assert.ok(!(await loadBasemaps()).some((item) => item.id === original.id))
assert.equal(snapshot().layers[`vector:${original.id}`], undefined, 'deleting clears assignment')
await act(async () => root.unmount())
const remount = createRoot(host)
await act(async () => remount.render(<Mirror name="remount" />))
assert.deepEqual(JSON.parse(document.querySelector('[data-testid="remount"]')!.textContent!).layers['vector:a'], { enabled: false, view: 'terrain' }, 'assignments survive remount')
await act(async () => remount.unmount())
// Denied localStorage still synchronizes same-tab selections via the session fallback.
const oldStorage = globalThis.localStorage
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem() { throw Error('blocked') }, setItem() { throw Error('blocked') }, removeItem() { throw Error('blocked') } } })
const blocked = createRoot(host)
await act(async () => blocked.render(<><Mirror name="blocked-a" /><Mirror name="blocked-b" /></>))
await act(async () => (Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'batch') as HTMLButtonElement).click())
assert.equal(JSON.parse(document.querySelector('[data-testid="blocked-b"]')!.textContent!).layers['vector:b'].enabled, true)
await act(async () => blocked.unmount())
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: oldStorage })
console.log('Single layer toggle, assignments, synchronization, deletion, persistence and blocked-storage fallback passed (jsdom).')

const meta = { source: 'mbtiles', kind: 'custom', attribution: '', minZoom: 0, maxZoom: 8, size: 1, createdAt: '2026', builtin: false } as const
const layers: RasterLayer[] = [{ ...meta, id: 'base', name: 'Base', builtin: true }, { ...meta, id: 'terrain', name: 'Terrain' }, { ...meta, id: 'street', name: 'Street' }]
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
const realStorage2 = globalThis.localStorage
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
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: realStorage2 })
console.log('Layer settings work within the current tab when site storage is blocked (jsdom).')

Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: undefined })
const uploadRoot = createRoot(host)
await act(async () => uploadRoot.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><StoreProvider><OfflineMaps /></StoreProvider></ToastProvider></I18nProvider></MemoryRouter>))
await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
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


// Arabic assignments use text and check marks, not colour alone.
localStorage.setItem('geocorp.lang.v1', 'ar')
function ArabicHarness() {
  const [view, setView] = useState<'satellite' | 'terrain' | null>(null)
  return <I18nProvider><LayerImageryLegend /><LayerImageryControls name="طبقة" view={view} onSelect={setView} /></I18nProvider>
}
const rtlRoot = createRoot(host)
await act(async () => rtlRoot.render(<ArabicHarness />))
assert.equal(document.documentElement.dir, 'rtl')
const rtlButtons = document.querySelectorAll('.layer-panel__kind-button')
assert.equal(rtlButtons.length, 2)
await act(async () => (rtlButtons[1] as HTMLButtonElement).click())
assert.equal(rtlButtons[1].getAttribute('aria-pressed'), 'true')
assert.ok(rtlButtons[1].querySelector('svg.layer-panel__kind-check'))
await act(async () => rtlRoot.unmount())
localStorage.setItem('geocorp.lang.v1', 'en')
console.log('Arabic RTL view assignment and non-color selected state passed (jsdom).')
