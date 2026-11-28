import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Simulate } from 'react-dom/test-utils'
import { I18nProvider } from '../src/lib/i18n'
import { VectorOverlayManager } from '../src/components/map/VectorOverlayManager'
import { useRasterOverlays } from '../src/components/map/useRasterOverlays'
import { useStackLayout } from '../src/components/map/useStackLayout'
import { useMapTargets, matchesTargets, withRasterDefaults } from '../src/components/map/useMapTargets'
import { LayerRowControls } from '../src/components/map/LayerRowControls'
import { RasterVisibilityControls } from '../src/components/map/RasterVisibilityControls'
import type { ManagedLayers } from '../src/components/map/useManagedLayers'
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
  const targets = useMapTargets()
  return <><button onClick={() => setActive('terrain')}>Select terrain base</button><VectorOverlayManager open onClose={() => {}} onImport={() => {}} rasterActive worldBaseVisible updateWorldBase={() => {}} overlays={vectors}
    update={(id, patch) => setVectors((old) => old.map((v) => v.id === id ? { ...v, ...patch } : v))}
    rasterOverlays={overlays} activeRasterId={active} updateRaster={update} activateRaster={setActive} layout={layout.items} patchLayout={layout.patch} moveLayout={layout.move}
    removeRaster={(item) => removed.push(item.layer.id)} removeVector={(id) => removed.push(id)} targets={targets.settings} assignTarget={targets.assign} sourceFor={(target) => layers.find((item) => item.id === targets.settings.sources[target]) ?? null} chooseSource={targets.setSource} /></>
}
function row(name: string): HTMLElement { const element = document.querySelector(`section[aria-label="${name}"]`); assert.ok(element); return element as HTMLElement }
function box(name: string): HTMLInputElement { const input = row(name).querySelector('input[type="checkbox"]'); assert.ok(input); return input as HTMLInputElement }
const host = document.getElementById('root')!
const root = createRoot(host)
await act(async () => root.render(<I18nProvider><Harness /></I18nProvider>))
assert.equal(box('Base').checked, true, 'new selected base starts enabled')
assert.equal(box('Base').disabled, false, 'base can be hidden')
const terrainAssignment = row('Roads').querySelector('input[aria-label="Show in Terrain — Roads"]') as HTMLInputElement
assert.equal(terrainAssignment.checked, true)
await act(async () => terrainAssignment.click())
assert.equal(terrainAssignment.checked, false, 'each layer can be excluded from terrain')
const sourceSelect = Array.from(document.querySelectorAll('select')).find((element) => element.parentElement?.textContent?.includes('Satellite source'))!
await act(async () => { sourceSelect.value = 'street'; Simulate.change(sourceSelect) })
assert.equal(sourceSelect.value, 'street', 'a specific installed raster source can be selected')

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
assert.equal((row('Roads').querySelector('input[aria-label="Show in Terrain — Roads"]') as HTMLInputElement).checked, false, 'layer target persists after reload')
assert.equal((Array.from(document.querySelectorAll('select')).find((element) => element.parentElement?.textContent?.includes('Satellite source')) as HTMLSelectElement).value, 'street', 'source choice persists after reload')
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
const imageryLayers: RasterLayer[] = [
  { ...meta, id: 'sat', name: 'Satellite sample', kind: 'satellite', packageId: 'pair' },
  { ...meta, id: 'terrain', name: 'Terrain sample', kind: 'terrain', packageId: 'pair' },
]
const filtered = withRasterDefaults({ enabled: { satellite: true, terrain: false }, sources: { satellite: null, terrain: null }, assignments: {} }, imageryLayers)
assert.equal(matchesTargets('raster:sat', filtered), true)
assert.equal(matchesTargets('raster:terrain', filtered), false, 'terrain source defaults to the terrain target')
assert.equal(matchesTargets('vector:roads', filtered), true, 'vectors default to both targets')
function QuickHarness() {
  const targets = useMapTargets()
  const state = { targets, sourceFor: (target: string) => imageryLayers.find((l) => l.id === (target === 'satellite' ? 'sat' : 'terrain')) } as unknown as ManagedLayers
  return <><RasterVisibilityControls state={state} /><output data-testid="roads">{String(matchesTargets('vector:roads', targets.settings))}</output>
    <button onClick={() => targets.assign('vector:roads', 'terrain', false)}>Satellite only</button>
    <button onClick={() => targets.assign('vector:roads', 'satellite', false)}>Neither</button>
    <button onClick={() => targets.assign('vector:roads', 'terrain', true)}>Terrain also</button></>
}
const quick = (name: string) => document.querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement
const shown = () => document.querySelector('[data-testid="roads"]')!.textContent
const quickRoot = createRoot(host)
await act(async () => quickRoot.render(<I18nProvider><QuickHarness /></I18nProvider>))
assert.equal(quick('Satellite').getAttribute('aria-pressed'), 'true')
assert.equal(quick('Terrain').getAttribute('aria-pressed'), 'true')
await act(async () => buttonByText('Satellite only').click())
await act(async () => quick('Satellite').click())
assert.equal(shown(), 'false', 'terrain view does not show a satellite-only layer')
assert.equal(quick('Terrain').getAttribute('aria-pressed'), 'true')
await act(async () => quick('Satellite').click())
assert.equal(shown(), 'true')
await act(async () => { buttonByText('Neither').click(); buttonByText('Terrain also').click() })
assert.equal(shown(), 'true', 'batched assignment changes are retained')
await act(async () => quickRoot.unmount())
const quickRoot2 = createRoot(host)
await act(async () => quickRoot2.render(<I18nProvider><QuickHarness /></I18nProvider>))
assert.equal(shown(), 'true', 'assignments persist after reload')
await act(async () => quick('Terrain').click())
assert.equal(shown(), 'false', 'only the terrain-assigned layer is filtered')
await act(async () => quickRoot2.unmount())
function buttonByText(label: string) { return Array.from(document.querySelectorAll('button')).find((b) => b.textContent === label)! }
console.log('Layer manager, inline rows and map-target assignment passed (jsdom).')
