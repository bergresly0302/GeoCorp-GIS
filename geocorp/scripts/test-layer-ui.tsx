import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Simulate } from 'react-dom/test-utils'
import { I18nProvider } from '../src/lib/i18n'
import { VectorOverlayManager } from '../src/components/map/VectorOverlayManager'
import { useRasterOverlays } from '../src/components/map/useRasterOverlays'
import { useStackLayout } from '../src/components/map/useStackLayout'
import { LayerRowControls } from '../src/components/map/LayerRowControls'
import { BasemapToggle } from '../src/components/map/BasemapToggle'
import { getActiveRasterId, setActiveRasterId } from '../src/lib/rasterLayers'
import { indexedDB } from 'fake-indexeddb'
import { LayerManagerDialog } from '../src/components/map/LayerManagerDialog'
import { useManagedLayers } from '../src/components/map/useManagedLayers'
import { saveBasemap, loadBasemaps } from '../src/lib/basemap'
import { StoreProvider } from '../src/lib/store'
import { ToastProvider } from '../src/components/ui/primitives'
import { TileMap } from '../src/components/map/TileMap'
import type { RasterLayer } from '../src/lib/rasterLayers'
import type { VectorOverlay } from '../src/lib/vectorOverlays'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/' })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true, indexedDB })
const meta = { source: 'mbtiles', kind: 'custom', attribution: '', minZoom: 0, maxZoom: 8, size: 1, createdAt: '2026', builtin: false } as const
const layers: RasterLayer[] = [{ ...meta, id: 'base', name: 'Base', builtin: true }, { ...meta, id: 'terrain', name: 'Terrain' }, { ...meta, id: 'street', name: 'Street' }]
const vector: VectorOverlay = { id: 'roads', name: 'Roads', visible: false, opacity: 0.8, labels: false, data: { type: 'FeatureCollection', features: [] } }
const removed: string[] = []
function Harness() {
  const [active, setActive] = useState('base')
  const [vectors, setVectors] = useState([vector])
  const { overlays, update } = useRasterOverlays(layers, active)
  const layout = useStackLayout(layers.map((item) => item.id), vectors.map((item) => item.id))
  return <><button onClick={() => setActive('terrain')}>Select terrain base</button><VectorOverlayManager open onClose={() => {}} onImport={() => {}} rasterActive worldBaseVisible updateWorldBase={() => {}} overlays={vectors}
    update={(id, patch) => setVectors((old) => old.map((v) => v.id === id ? { ...v, ...patch } : v))}
    rasterOverlays={overlays} activeRasterId={active} updateRaster={update} activateRaster={setActive} layout={layout.items} patchLayout={layout.patch} moveLayout={layout.move}
    removeRaster={(item) => removed.push(item.layer.id)} removeVector={(id) => removed.push(id)} /></>
}
function row(name: string): HTMLElement { const element = document.querySelector(`section[aria-label="${name}"]`); assert.ok(element); return element as HTMLElement }
function box(name: string): HTMLInputElement { const input = row(name).querySelector('input[type="checkbox"]'); assert.ok(input); return input as HTMLInputElement }
const host = document.getElementById('root')!
const root = createRoot(host)
await act(async () => root.render(<I18nProvider><Harness /></I18nProvider>))
assert.equal(box('Base').checked, false, 'background is not automatically selected as an overlay')
assert.equal(box('Base').disabled, false, 'base can be hidden')
await act(async () => box('Terrain').click())
await act(async () => box('Street').click())
await act(async () => box('Roads').click())
assert.equal(box('Base').checked, false)
assert.equal(box('Terrain').checked, true)
assert.equal(box('Street').checked, true)
assert.equal(box('Roads').checked, true)
assert.equal(row('Base').querySelector('button[aria-label^="Delete layer"]'), null, 'bundled map is not deletable')
const down = row('Roads').querySelector('button[aria-label^="Move layer down"]') as HTMLButtonElement
await act(async () => down.click())
const order = Array.from(document.querySelectorAll('section[aria-label]')).map((node) => node.getAttribute('aria-label'))
assert.ok(order.indexOf('Roads') < order.indexOf('Street'), 'vector and raster layers can be interleaved')
const color = row('Roads').querySelector('input[type="color"]') as HTMLInputElement
const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
await act(async () => { setter.call(color, '#ff0000'); Simulate.change(color) })
assert.equal(color.value, '#ff0000')
assert.equal(JSON.parse(localStorage.getItem('geocorp.map.layer-stack.v1')!).find((item: { id: string }) => item.id === 'roads').color, '#ff0000')
await act(async () => (row('Terrain').querySelector('button[aria-label^="Remove from stack"]') as HTMLButtonElement).click())
assert.equal(document.querySelector('section[aria-label="Terrain"]'), null)
assert.equal(removed.length, 0, 'removing from stack must not delete data')
const add = Array.from(document.querySelectorAll('button')).find((button) => button.textContent?.includes('Add to stack'))!
await act(async () => add.click())
assert.equal(box('Terrain').checked, true, 'restored layer keeps visibility')
await act(async () => (row('Terrain').querySelector('button[aria-label^="Delete layer"]') as HTMLButtonElement).click())
await act(async () => (row('Roads').querySelector('button[aria-label^="Delete layer"]') as HTMLButtonElement).click())
assert.deepEqual(removed, ['terrain', 'roads'])
await act(async () => root.unmount())
const root2 = createRoot(host)
await act(async () => root2.render(<I18nProvider><Harness /></I18nProvider>))
assert.equal(box('Base').checked, false, 'base visibility survives reload')
assert.equal(box('Terrain').checked, true)
assert.equal(box('Street').checked, true)
const persistedOrder = Array.from(document.querySelectorAll('section[aria-label]')).map((node) => node.getAttribute('aria-label'))
assert.ok(persistedOrder.indexOf('Roads') < persistedOrder.indexOf('Street'), 'mixed layer ordering survives reload')
assert.equal((row('Roads').querySelector('input[type="color"]') as HTMLInputElement).value, '#ff0000')
await act(async () => (row('Roads').querySelector('button[aria-label^="Remove from stack"]') as HTMLButtonElement).click())
await act(async () => root2.unmount())
const root3 = createRoot(host)
await act(async () => root3.render(<I18nProvider><Harness /></I18nProvider>))
assert.equal(document.querySelector('section[aria-label="Roads"]'), null, 'removed stack item remains absent on reload')
assert.ok(document.body.textContent?.includes('Stored layers not in the stack'))
await act(async () => root3.unmount())
function RowHarness() {
  const [inStack, setInStack] = useState(true)
  const [visible, setVisible] = useState(false)
  return <LayerRowControls name="Roads row" inStack={inStack} visible={visible} onVisible={setVisible} onRemove={() => setInStack(false)} onAdd={() => setInStack(true)} />
}
const rowRoot = createRoot(host)
await act(async () => rowRoot.render(<I18nProvider><RowHarness /></I18nProvider>))
const rowBox = () => document.querySelector('input[aria-label="Show layer — Roads row"]') as HTMLInputElement
await act(async () => rowBox().click())
assert.equal(rowBox().checked, true)
await act(async () => (document.querySelector('button[aria-label="Remove from stack — Roads row"]') as HTMLButtonElement).click())
assert.equal(rowBox().disabled, true)
await act(async () => Array.from(document.querySelectorAll('button')).find((v) => v.textContent?.includes('Add to stack'))!.click())
assert.equal(rowBox().checked, true, 'restoring an inline row preserves visibility')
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
console.log('Layer manager, inline row and background switching passed (jsdom).')

// Exercise the real confirmation flow against IndexedDB, not just callbacks.

localStorage.clear()
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
const saved = await saveBasemap('Delete test', JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [34, 31] } }] }))
function Mirror() {
  const state = useManagedLayers()
  return <output data-testid="mirror-stack">{JSON.stringify(state.drawingStack.map((entry) => entry.kind === 'vector' ? { id: entry.item.id, visible: entry.item.visible } : { id: entry.item.layer.id, visible: entry.item.visible }))}</output>
}
function DeleteHarness() {
  const state = useManagedLayers()
  return <><output data-testid="render-stack">{JSON.stringify(state.drawingStack.map((entry) => entry.kind === 'vector' ? { id: entry.item.id, visible: entry.item.visible, opacity: entry.item.opacity, color: entry.item.color } : { id: entry.item.layer.id, visible: entry.item.visible, opacity: entry.item.opacity }))}</output><Mirror /><LayerManagerDialog state={state} open onClose={() => {}} onImport={() => {}} /></>
}
const confirmRoot = createRoot(host)
await act(async () => confirmRoot.render(<I18nProvider><ToastProvider><StoreProvider><DeleteHarness /></StoreProvider></ToastProvider></I18nProvider>))
await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
const stackEntry = () => JSON.parse(document.querySelector('[data-testid="render-stack"]')!.textContent!).find((item: { id: string }) => item.id === saved.id)
assert.equal(stackEntry().visible, false)
await act(async () => box('Delete test').click())
assert.equal(stackEntry().visible, true, 'the manager updates the actual drawing stack')
const mirrorEntry = () => JSON.parse(document.querySelector('[data-testid="mirror-stack"]')!.textContent!).find((item: { id: string }) => item.id === saved.id)
assert.equal(mirrorEntry().visible, true, 'visibility changes reach another map instance')
const beforeSwitch = JSON.stringify(stackEntry())
await act(async () => { setActiveRasterId('bundled-eilat-terrain'); await new Promise((resolve) => setTimeout(resolve, 30)) })
assert.equal(JSON.stringify(stackEntry()), beforeSwitch, 'background switching preserves the displayed overlay and its appearance')
await act(async () => (row('Delete test').querySelector('button[aria-label^="Remove from stack"]') as HTMLButtonElement).click())
assert.equal(stackEntry(), undefined, 'remove takes the layer out of the actual drawing stack')
assert.ok((await loadBasemaps()).some((item) => item.id === saved.id), 'remove retains stored data')
await act(async () => Array.from(document.querySelectorAll('button')).find((button) => button.textContent?.includes('Add to stack'))!.click())
assert.equal(stackEntry().visible, true, 'restoring a layer preserves its visibility')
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
assert.equal(JSON.parse(localStorage.getItem('geocorp.map.layer-stack.v1') || '[]').some((item: { id: string }) => item.id === saved.id), false, 'deleted layer stack settings are removed')
assert.equal(JSON.parse(localStorage.getItem('geocorp.map.vector-overlays.v1') || '[]').some((item: { id: string }) => item.id === saved.id), false, 'deleted layer display settings are removed')
await act(async () => confirmRoot.unmount())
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
await act(async () => mapRoot.unmount())
console.log('Interactive raster map canvas responds to overlay visibility and background changes (jsdom).')

localStorage.clear()
function SyncHarness() {
  const first = useRasterOverlays(layers, null)
  const second = useRasterOverlays(layers, null)
  const layout = useStackLayout(layers.map((item) => item.id), [])
  return <>
    <button onClick={() => { first.update('terrain', { visible: true }); first.update('street', { visible: true }) }}>Enable both</button>
    <button onClick={() => { layout.patch('raster:terrain', { inStack: false }); layout.patch('raster:street', { inStack: false }) }}>Remove both</button>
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
await act(async () => syncRoot.unmount())
console.log('Layer changes synchronize across map instances and batched actions (jsdom).')
