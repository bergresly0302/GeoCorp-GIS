import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { DOMParser } from '@xmldom/xmldom'
import { indexedDB } from 'fake-indexeddb'
import { File } from 'node:buffer'
globalThis.DOMParser = DOMParser
globalThis.indexedDB = indexedDB
globalThis.window = new EventTarget()
const memory = new Map()
globalThis.localStorage = { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, String(value)), removeItem: (key) => memory.delete(key) }

const compile = (path) => ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const moduleFrom = (source) => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)
const { normalizeOverlaySettings, mergeOverlaySettings, mergeRetainedOverlaySettings, moveAvailableOverlaySetting, moveOverlaySetting, drawVectorOverlays } = await moduleFrom(compile('src/lib/vectorOverlays.ts'))
const { rasterZoomBounds } = await moduleFrom(compile('src/lib/mapZoom.ts'))
const { vectorBounds, fitMercatorBounds } = await moduleFrom(compile('src/lib/layerExtent.ts'))
assert.deepEqual(vectorBounds({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [35, 31] }, { type: 'LineString', coordinates: [[34, 30], [36, 32]] }] } }] }), [34, 30, 36, 32])
const focused = fitMercatorBounds([34, 30, 36, 32], 800, 600, 12, 18)
assert.equal(focused.zoom, 12, 'regional layers without overview tiles focus at a usable zoom')
assert.ok(Number.isFinite(focused.camX) && Number.isFinite(focused.camY))
assert.equal(fitMercatorBounds([35, 31, 35, 31], 800, 600).zoom, 16, 'point layers receive a bounded local zoom')
const { rasterTileWindow, paintLayerStack, paintIndependentMap } = await moduleFrom(compile('src/lib/rasterStack.ts'))
const painted = []
paintLayerStack([
  { kind: 'raster', item: { layer: { id: 'base' }, visible: true, opacity: 1 } },
  { kind: 'vector', item: { id: 'roads', visible: true, opacity: 0.8 } },
  { kind: 'raster', item: { layer: { id: 'terrain' }, visible: true, opacity: 0.5 } },
  { kind: 'vector', item: { id: 'hidden', visible: false, opacity: 1 } },
], 'base', (v) => painted.push(v.layer.id), (v) => painted.push(v.id), (vs) => painted.push(`labels:${vs.map((v) => v.id).join(',')}`))
assert.deepEqual(painted, ['roads', 'terrain', 'labels:roads'], 'mixed geometries are painted in stack order, labels last, hidden and base excluded')
const overlays = [
  { kind: 'raster', item: { layer: { id: 'imagery' }, visible: true, opacity: 0.4 } },
  { kind: 'vector', item: { id: 'roads', visible: true, opacity: 0.7 } },
  { kind: 'vector', item: { id: 'disabled', visible: false, opacity: 1 } },
]
const paintMode = (id) => { const calls = []; paintIndependentMap({ id }, overlays, (v) => calls.push(`background:${v.id}`), (v) => calls.push(`${v.layer.id}:${v.opacity}`), (v) => calls.push(`${v.id}:${v.opacity}`), (vs) => calls.push(`labels:${vs.map((v) => v.id).join(',')}`)); return calls }
assert.deepEqual(paintMode('satellite'), ['background:satellite', 'imagery:0.4', 'roads:0.7', 'labels:roads'])
assert.deepEqual(paintMode('terrain'), ['background:terrain', 'imagery:0.4', 'roads:0.7', 'labels:roads'], 'background switches preserve actual overlay paint order and appearance')

const lower = rasterTileWindow({ minZoom: 0, maxZoom: 2 }, 4, 1024, 1024, 500, 500)
const upper = rasterTileWindow({ minZoom: 0, maxZoom: 4 }, 4, 1024, 1024, 500, 500)
assert.equal(lower.minX * lower.pixelSize, upper.minX * upper.pixelSize, 'different source zooms align on shared world coordinates')
assert.equal(lower.pixelSize, 1024)
assert.equal(upper.pixelSize, 256)
assert.equal(rasterTileWindow({ minZoom: 20, maxZoom: 24 }, 0, 0, 0, 1000, 1000), null, 'do not enumerate huge high-minzoom sources when zoomed out')
assert.deepEqual(rasterZoomBounds(0, 25), { min: 0, max: 28 })
assert.deepEqual(rasterZoomBounds(0, 44), { min: 0, max: 44 })
let settings = normalizeOverlaySettings([{ id: 'roads', visible: true, opacity: 9, labels: true }, { id: 'roads' }, { id: 'bad', opacity: NaN }])
assert.deepEqual(settings, [{ id: 'roads', visible: true, opacity: 1, labels: true }, { id: 'bad', visible: false, opacity: 0.8, labels: false }])
settings = mergeOverlaySettings(settings, ['roads', 'buildings'])
assert.deepEqual(settings.map((s) => s.id), ['roads', 'buildings'])
assert.equal(settings[1].visible, false)
assert.deepEqual(moveOverlaySetting(settings, 'roads', 1).map((s) => s.id), ['buildings', 'roads'])
assert.equal(moveOverlaySetting(settings, 'roads', -1), settings)
const retained = mergeRetainedOverlaySettings([{ id: 'a', visible: true, opacity: 0.5, labels: false }, { id: 'temporarily-missing', visible: true, opacity: 0.3, labels: false }, { id: 'b', visible: false, opacity: 0.8, labels: false }], ['a', 'b'])
assert.deepEqual(moveAvailableOverlaySetting(retained, ['a', 'b'], 'a', 1).map((s) => s.id), ['b', 'temporarily-missing', 'a'])
assert.equal(retained[1].visible, true, 'preferences for imported layers survive asynchronous list loading')
const calls = []
const ctx = { save: () => calls.push(['save']), restore: () => calls.push(['restore']), beginPath: () => {}, closePath: () => {}, moveTo: (x, y) => calls.push(['move', x, y]), lineTo: (x, y) => calls.push(['line', x, y]), arc: (x, y) => calls.push(['point', x, y]), fill: (...args) => calls.push(['fill', ...args]), stroke: () => calls.push(['stroke']), strokeText: (text) => calls.push(['strokeText', text]), fillText: (text) => calls.push(['fillText', text]) }
const feature = (geometry, name = 'Main road') => ({ type: 'Feature', properties: { name }, geometry })
const layers = [
  { id: 'hidden', name: 'hidden', visible: false, opacity: 1, labels: true, data: { type: 'FeatureCollection', features: [feature({ type: 'Point', coordinates: [0, 0] }, 'Hidden')] } },
  { id: 'roads', name: 'roads', visible: true, opacity: 0.5, labels: true, data: { type: 'FeatureCollection', features: [feature({ type: 'LineString', coordinates: [[179, 1], [-179, 1]] }), feature({ type: 'Point', coordinates: [35, 31] }, 'Point'), feature({ type: 'Polygon', coordinates: [[[34, 30], [36, 30], [36, 32], [34, 30]]] }, 'Building')] } },
]
drawVectorOverlays(ctx, layers, (lng, lat) => [lng, lat], 360)
assert.ok(calls.some((c) => c[0] === 'line' && c[1] === 181), 'antimeridian line should unwrap rather than span the world')
assert.ok(calls.some((c) => c[0] === 'fill' && c[1] === 'evenodd'))
assert.ok(calls.some((c) => c[0] === 'fillText' && c[1] === 'Main road'))
assert.ok(!calls.some((c) => c[1] === 'Hidden'))
const geometryCalls = []
const geometryCtx = { ...ctx, strokeText: (text) => geometryCalls.push(['text', text]), fillText: (text) => geometryCalls.push(['text', text]), stroke: () => geometryCalls.push(['geometry']) }
drawVectorOverlays(geometryCtx, layers, (lng, lat) => [lng, lat], 360, 'geometry')
assert.ok(geometryCalls.some((call) => call[0] === 'geometry'))
assert.ok(!geometryCalls.some((call) => call[0] === 'text'), 'labels are deferred until after all overlay geometries')
const labelCalls = []
const labelCtx = { ...ctx, strokeText: (text) => labelCalls.push(['text', text]), fillText: (text) => labelCalls.push(['text', text]), stroke: () => labelCalls.push(['geometry']) }
drawVectorOverlays(labelCtx, layers, (lng, lat) => [lng, lat], 360, 'labels')
assert.ok(labelCalls.some((call) => call[0] === 'text'))
assert.ok(!labelCalls.some((call) => call[0] === 'geometry'))
const before = calls.length
drawVectorOverlays(ctx, [{ ...layers[1], data: { type: 'FeatureCollection', features: [feature({ type: 'Point', coordinates: [35, 89] })] } }], (x, y) => [x, y], 360)
assert.equal(calls.slice(before).some((c) => c[0] === 'point'), false, 'invalid Mercator latitude is not silently clamped')
let base = compile('src/lib/basemap.ts')
base = base.replace("from 'topojson-client'", `from ${JSON.stringify(pathToFileURL(resolve('node_modules/topojson-client/src/index.js')).href)}`)
base = base.replace("from '@tmcw/togeojson'", `from ${JSON.stringify(pathToFileURL(resolve('node_modules/@tmcw/togeojson/dist/togeojson.es.mjs')).href)}`)
const { normalizeMapText, saveBasemap, loadBasemaps, removeBasemap } = await moduleFrom(base)
const geojson = { type: 'FeatureCollection', features: [feature({ type: 'Point', coordinates: [35, 31] })] }
assert.equal(normalizeMapText(JSON.stringify(geojson)).features.length, 1)
assert.equal(normalizeMapText(JSON.stringify({ ...geojson, crs: { type: 'name', properties: { name: 'EPSG:4326' } } })).features.length, 1)
const mercator = { type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:3857' } }, features: [feature({ type: 'Point', coordinates: [3896182.1777645745, 3632749.143384426, 7] })] }
const point = normalizeMapText(JSON.stringify(mercator)).features[0].geometry.coordinates
assert.ok(Math.abs(point[0] - 35) < 1e-8 && Math.abs(point[1] - 31) < 1e-8)
assert.equal(point[2], 7)
assert.throws(() => normalizeMapText(JSON.stringify({ ...geojson, crs: { type: 'name', properties: { name: 'EPSG:32636' } } })), /Unsupported CRS/)
const topo = { type: 'Topology', objects: { first: { type: 'Point', coordinates: [10, 10], properties: { name: 'one' } }, second: { type: 'Point', coordinates: [20, 20], properties: { name: 'two' } } }, arcs: [] }
assert.deepEqual(normalizeMapText(JSON.stringify(topo)).features.map((f) => f.properties.name).sort(), ['one', 'two'])
const kml = '<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>Site</name><Point><coordinates>35,31,10</coordinates></Point></Placemark></Document></kml>'
const kmlFeature = normalizeMapText(kml).features[0]
assert.equal(kmlFeature.properties.name, 'Site')
assert.deepEqual(kmlFeature.geometry.coordinates, [35, 31, 10])
const gpx = '<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1"><wpt lat="31" lon="35"><name>Waypoint</name></wpt></gpx>'
const gpxFeature = normalizeMapText(gpx).features[0]
assert.equal(gpxFeature.properties.name, 'Waypoint')
assert.deepEqual(gpxFeature.geometry.coordinates, [35, 31])
assert.throws(() => normalizeMapText('<!DOCTYPE gpx><gpx/>'), /declarations/)
const original = new File([kml], 'site.kml', { type: 'application/vnd.google-earth.kml+xml' })
const saved = await saveBasemap('site', kml, original)
const restored = (await loadBasemaps()).find((item) => item.id === saved.id)
assert.equal(restored.originalName, 'site.kml')
assert.deepEqual(new Uint8Array(await restored.original.arrayBuffer()), new Uint8Array(await original.arrayBuffer()))
await removeBasemap(saved.id)
assert.equal((await loadBasemaps()).length, 0)
globalThis.indexedDB = undefined
const fallback = await saveBasemap('fallback', JSON.stringify(geojson))
assert.ok((await loadBasemaps()).some((item) => item.id === fallback.id))
globalThis.indexedDB = indexedDB
assert.ok((await loadBasemaps()).some((item) => item.id === fallback.id), 'fallback remains accessible after IndexedDB recovers')
await removeBasemap(fallback.id)
const largeVector = JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { note: 'x'.repeat(20 * 1024 * 1024) }, geometry: { type: 'Point', coordinates: [35, 31] } }] })
const largeSaved = await saveBasemap('large vector', largeVector)
assert.ok(largeSaved.size > 20 * 1024 * 1024, 'vector imports are not rejected by the old 20 MiB text limit')
await removeBasemap(largeSaved.id)
assert.equal((await loadBasemaps()).some((item) => item.id === fallback.id), false)
assert.equal(JSON.parse(localStorage.getItem('geocorp.basemap.custom.v1')).some((item) => item.id === fallback.id), false, 'deletion also removes the fallback copy')
console.log('Vector overlay ordering, rendering, antimeridian, CRS, KML/GPX and original-file storage checks passed.')
