import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

const compile = (path) => ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const moduleFrom = (source) => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)
const { normalizeOverlaySettings, mergeOverlaySettings, moveOverlaySetting, drawVectorOverlays } = await moduleFrom(compile('src/lib/vectorOverlays.ts'))
const { rasterZoomBounds } = await moduleFrom(compile('src/lib/mapZoom.ts'))
assert.deepEqual(rasterZoomBounds(0, 25), { min: 0, max: 28 })
assert.deepEqual(rasterZoomBounds(0, 44), { min: 0, max: 44 })
let settings = normalizeOverlaySettings([{ id: 'roads', visible: true, opacity: 9, labels: true }, { id: 'roads' }, { id: 'bad', opacity: NaN }])
assert.deepEqual(settings, [{ id: 'roads', visible: true, opacity: 1, labels: true }, { id: 'bad', visible: false, opacity: 0.8, labels: false }])
settings = mergeOverlaySettings(settings, ['roads', 'buildings'])
assert.deepEqual(settings.map((s) => s.id), ['roads', 'buildings'])
assert.equal(settings[1].visible, false)
assert.deepEqual(moveOverlaySetting(settings, 'roads', 1).map((s) => s.id), ['buildings', 'roads'])
assert.equal(moveOverlaySetting(settings, 'roads', -1), settings)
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
const before = calls.length
drawVectorOverlays(ctx, [{ ...layers[1], data: { type: 'FeatureCollection', features: [feature({ type: 'Point', coordinates: [35, 89] })] } }], (x, y) => [x, y], 360)
assert.equal(calls.slice(before).some((c) => c[0] === 'point'), false, 'invalid Mercator latitude is not silently clamped')
let base = compile('src/lib/basemap.ts')
base = base.replace("from 'topojson-client'", `from ${JSON.stringify(pathToFileURL(resolve('node_modules/topojson-client/src/index.js')).href)}`)
const { normalizeMapText } = await moduleFrom(base)
const geojson = { type: 'FeatureCollection', features: [feature({ type: 'Point', coordinates: [35, 31] })] }
assert.equal(normalizeMapText(JSON.stringify(geojson)).features.length, 1)
assert.equal(normalizeMapText(JSON.stringify({ ...geojson, crs: { type: 'name', properties: { name: 'EPSG:4326' } } })).features.length, 1)
assert.throws(() => normalizeMapText(JSON.stringify({ ...geojson, crs: { type: 'name', properties: { name: 'EPSG:3857' } } })), /Only WGS84/)
console.log('Vector overlay ordering, rendering, antimeridian and CRS checks passed.')
