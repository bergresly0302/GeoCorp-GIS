import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { File } from 'node:buffer'
import { readShapefileZip } from '../src/lib/shapefileImport'
import { createZip, readZip } from '../src/lib/zip'

const source = await readFile('scripts/fixtures/wgs84-points.zip')
const file = new File([source], 'points.zip') as unknown as globalThis.File
const result = await readShapefileZip(file)
assert.equal(result.features.length, 2)
assert.equal(result.features[0].geometry.type, 'Point')
assert.deepEqual((result.features[0].geometry as { coordinates: number[] }).coordinates, [34.95, 29.55])
assert.equal(result.features[0].properties?.NAME, 'Eilat')
const files = await readZip(Uint8Array.from(source).buffer)
const enc = new TextEncoder()
const rebuild = async (change: (entries: { name: string; data: Uint8Array }[]) => void) => {
  const entries = [...files.values()].map((e) => ({ name: e.name, data: e.data.slice() }))
  change(entries)
  const blob = createZip(entries)
  return new File([await blob.arrayBuffer()], 'test.zip') as unknown as globalThis.File
}
await assert.rejects(() => rebuild((entries) => entries.splice(entries.findIndex((e) => e.name.endsWith('.prj')), 1)).then(readShapefileZip), /matching .prj/)
await assert.rejects(() => rebuild((entries) => { entries.find((e) => e.name.endsWith('.prj'))!.data = enc.encode('GEOGCS["NAD83",DATUM["North_American_Datum_1983",SPHEROID["GRS 1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]') }).then(readShapefileZip), /Only WGS84/)
await assert.rejects(() => rebuild((entries) => { entries.push({ name: 'other.shp', data: entries[0].data }) }).then(readShapefileZip), /exactly one/)
await assert.rejects(() => rebuild((entries) => { entries[0].name = '../bad.shp' }).then(readShapefileZip), /Unsafe/)
const corrupt = Uint8Array.from(source); corrupt[40] ^= 0xff
await assert.rejects(() => readShapefileZip(new File([corrupt], 'bad.zip') as unknown as globalThis.File))
await assert.rejects(() => readShapefileZip({ size: 64 * 1024 * 1024 + 1 } as globalThis.File), /64 MiB/)
console.log('WGS84 zipped shapefile geometry, attributes, CRS validation and archive safety passed.')
