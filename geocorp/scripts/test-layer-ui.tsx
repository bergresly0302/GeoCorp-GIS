import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '../src/lib/i18n'
import { VectorOverlayManager } from '../src/components/map/VectorOverlayManager'
import { useRasterOverlays } from '../src/components/map/useRasterOverlays'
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
  const { overlays, update, move } = useRasterOverlays(layers, active)
  return <><button onClick={() => setActive('terrain')}>Select terrain base</button><VectorOverlayManager open onClose={() => {}} onImport={() => {}} rasterActive worldBaseVisible updateWorldBase={() => {}} overlays={vectors}
    update={(id, patch) => setVectors((old) => old.map((v) => v.id === id ? { ...v, ...patch } : v))} move={() => {}}
    rasterOverlays={overlays} activeRasterId={active} updateRaster={update} moveRaster={move}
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
assert.equal(row('Base').querySelector('button[aria-label^="Remove"]'), null, 'bundled map is not deletable')
const up = row('Terrain').querySelector('button[aria-label^="Move layer up"]') as HTMLButtonElement
await act(async () => up.click())
const order = Array.from(document.querySelectorAll('section[aria-label]')).map((node) => node.getAttribute('aria-label'))
assert.ok(order.indexOf('Street') < order.indexOf('Terrain'), 'raster reorder changes displayed stack')
await act(async () => (row('Terrain').querySelector('button[aria-label^="Remove"]') as HTMLButtonElement).click())
await act(async () => (row('Roads').querySelector('button[aria-label^="Remove"]') as HTMLButtonElement).click())
assert.deepEqual(removed, ['terrain', 'roads'])
await act(async () => root.unmount())
const root2 = createRoot(host)
await act(async () => root2.render(<I18nProvider><Harness /></I18nProvider>))
assert.equal(box('Base').checked, false, 'base visibility survives reload')
assert.equal(box('Terrain').checked, true)
assert.equal(box('Street').checked, true)
await act(async () => root2.unmount())
console.log('Layer manager UI toggling, composition, order, removal controls and persistence checks passed (jsdom).')
