import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Simulate } from 'react-dom/test-utils'
import { I18nProvider } from '../src/lib/i18n'
import { VectorOverlayManager } from '../src/components/map/VectorOverlayManager'
import { useRasterOverlays } from '../src/components/map/useRasterOverlays'
import { useStackLayout } from '../src/components/map/useStackLayout'
import type { RasterLayer } from '../src/lib/rasterLayers'
import type { VectorOverlay } from '../src/lib/vectorOverlays'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/' })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true })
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
assert.equal(box('Base').checked, true, 'new selected base starts enabled')
assert.equal(box('Base').disabled, false, 'base can be hidden')
await act(async () => box('Base').click())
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
console.log('Layer manager UI toggling, composition, order, removal controls and persistence checks passed (jsdom).')
