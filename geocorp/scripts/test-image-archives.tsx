import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { autoMapColumns, buildExport, imageNameBase, parseImportFile, renameImportedImages } from '../src/lib/dataExchange'
import { readZip } from '../src/lib/zip'
import { companies, categories } from '../src/lib/seed'
import { makeField } from '../src/lib/customFields'
import { classificationOptions, canonicalClassification } from '../src/lib/classification'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.test/' })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage })
const field = makeField({ label: 'Reference', type: 'short_text', options: [], required: false, help: '' }, [])
const secret = makeField({ label: 'Secret', type: 'password', options: [], required: false, help: '' }, [field])
const logo = { id: 'logo', name: 'logo.bmp', src: 'data:image/bmp;base64,Qk0=', kind: 'photo' as const }
const first = { id: 'first', name: 'one.png', src: 'data:image/png;base64,QQ==', kind: 'photo' as const }
const second = { id: 'second', name: 'two.jpg', src: 'data:image/jpeg;base64,Qg==', kind: 'photo' as const }
const record = { ...companies[0], id: 'a', name: 'Acme', city: 'Boston', categoryId: 'manufacturing', importance: 'High', photos: [first, second], logo, primaryPhotoId: 'second', customFields: { [field.key]: 'REF 9', [secret.key]: 'nope' } }
const duplicate = { ...record, id: 'b', photos: [first], logo: null, primaryPhotoId: 'first' }
const defs = [field, secret]
const naming = { enabled: true, fields: ['city', 'name', 'importance', `custom:${field.key}`] }
assert.equal(imageNameBase(record, naming.fields, defs, categories), 'Boston_Acme_High_REF_9')
assert.equal(imageNameBase(record, ['categoryId', 'statusId'], defs, categories), 'Manufacturing_Active')
assert.throws(() => imageNameBase(record, [`custom:${secret.key}`], defs), /no longer available/)
assert.throws(() => imageNameBase({ ...record, name: 'س'.repeat(60), city: 'ش'.repeat(60) }, ['name', 'city'], defs), /too long/)
// The requested example: case kept, dots kept inside IP and password values.
const passRecord = { id: 'p1', name: 'Acme Holding', city: 'Sofia', username: 'U100', ipAddress: '192.168.0.1', password: 's3cr3t.pass', photos: [], documents: [], tags: [], customFields: {} }
assert.equal(
  imageNameBase(passRecord, ['name', 'city', 'username', 'ipAddress', 'password'], defs, categories),
  'Acme_Holding_Sofia_U100_192.168.0.1_s3cr3t.pass',
)
assert.equal(imageNameBase({ ...passRecord, name: 'Weird/Name: \"Q\"?' }, ['name'], defs, categories), 'WeirdName_Q', 'path-hostile characters are removed')
assert.equal(imageNameBase({ ...passRecord, name: '  ..  ' }, ['name'], defs, categories), 'na', 'dot-only values fall back safely')
assert.deepEqual(renameImportedImages([first, second], record, naming, defs, categories).map(p => p.name), ['Boston_Acme_High_REF_9_01.png', 'Boston_Acme_High_REF_9_02.jpg'])
for (const format of ['csv', 'xlsx', 'json', 'geojson', 'kml', 'kmz', 'zip'] as const) {
  for (const imageNaming of [undefined, naming]) {
    const result = await buildExport([record, duplicate], { format, fields: ['city'], includePhotos: true, includeDocuments: false, includeCustomFields: true, imageNaming, zipParts: ['csv', 'kmz'] }, defs, categories)
    const zip = await readZip(await result.blob.arrayBuffer())
    assert.ok(zip.has('All_images/') && zip.has('images/'), `${format} exports both directories`)
    const manifest = JSON.parse(new TextDecoder().decode(zip.get('All_images/manifest.json')!.data))
    assert.equal(manifest.a.length, 3, 'logo and all gallery images are in the archive')
    assert.equal(manifest.b.length, 1)
    assert.equal(manifest.a.filter((p: { primary?: boolean }) => p.primary).length, 1)
    assert.equal(manifest.a.filter((p: { logo?: boolean }) => p.logo).length, 1)
    for (const item of [...manifest.a, ...manifest.b]) assert.ok(zip.has(item.src))
    const primaries = [...zip.values()].filter(entry => /^images\/[^/]+\.(jpg|png|bmp)$/.test(entry.name))
    assert.equal(primaries.length, 2)
    assert.ok(primaries.some(p => new TextDecoder().decode(p.data) === 'B'), 'selected primary bytes copied to images')
    if (imageNaming) {
      assert.ok(primaries.some(p => p.name === 'images/Boston_Acme_High_REF_9.jpg'))
      assert.ok(primaries.some(p => p.name === 'images/Boston_Acme_High_REF_9.png'))
    }
    if (format === 'zip') {
      const nested = [...zip.values()].find(entry => entry.name.endsWith('.kmz'))!
      const kmz = await readZip(nested.data.slice().buffer)
      assert.ok(kmz.has(manifest.a[0].src), 'nested KMZ has image files used by its KML')
    }
    if (format === 'csv' || format === 'zip' || format === 'json') {
      const file = new File([result.blob], result.filename, { type: result.blob.type })
      const parsed = await parseImportFile(file)
      if (format === 'json') assert.equal(autoMapColumns(parsed.columns, defs).customFields, 'customFields')
      assert.equal(parsed.photos?.a.length, 3, 'manifest images recovered')
      assert.equal(parsed.logos?.a.src, logo.src, 'company logo designation recovered')
      assert.equal(parsed.photos?.a.find(p => p.primary)?.src, second.src)
    }
  }
}
await assert.rejects(() => buildExport([{ ...record, photos: [{ ...first, src: '/missing.png' }], logo: null }], { format: 'json', fields: ['name'], includePhotos: true, includeDocuments: false, includeCustomFields: false }), /could not be read/)
const duplicateSameExt = { ...record, id: 'same', logo: null, photos: [second], primaryPhotoId: second.id }
const collisions = await buildExport([record, duplicateSameExt], { format: 'json', fields: ['name'], includePhotos: true, includeDocuments: false, includeCustomFields: false, imageNaming: naming }, defs, categories)
const collisionZip = await readZip(await collisions.blob.arrayBuffer())
assert.ok(collisionZip.has('images/Boston_Acme_High_REF_9.jpg') && collisionZip.has('images/Boston_Acme_High_REF_9-2.jpg'))
const logoOnly = { ...record, id: 'logo-only', photos: [], primaryPhotoId: null }
const logoArchive = await buildExport([logoOnly], { format: 'json', fields: ['name'], includePhotos: true, includeDocuments: false, includeCustomFields: false })
const logoZip = await readZip(await logoArchive.blob.arrayBuffer())
assert.ok([...logoZip.keys()].some(key => key.startsWith('images/') && key.endsWith('.bmp')), 'logo-only records include a primary')
const withoutImages = await buildExport([record], { format: 'zip', fields: ['name'], includePhotos: false, includeDocuments: false, includeCustomFields: false, zipParts: ['csv'] })
assert.equal([...await readZip(await withoutImages.blob.arrayBuffer())].some(([key]) => key.startsWith('images/') || key.startsWith('All_images/')), false, 'explicit image opt-out honored')
assert.deepEqual(classificationOptions('importance', [], []), ['Critical', 'High', 'Medium', 'Low'])
assert.deepEqual(classificationOptions('type', [], []), ['Customer', 'Partner', 'Supplier'])
assert.equal(canonicalClassification('importance', 'عالية'), 'High')
assert.equal(canonicalClassification('type', 'مورد'), 'Supplier')
assert.equal(canonicalClassification('type', 'Custom'), 'Custom')
console.log('Image folders, all fields, custom privacy, collisions, primary/logo, archive formats and import round trips passed.')
