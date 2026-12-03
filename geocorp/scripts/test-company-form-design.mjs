import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

// Compile the pure module in memory so tests work without a TS runtime or build artifacts.
const source = readFileSync('src/lib/customFields.ts', 'utf8')
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { mergeFieldDesign, formFieldWide, moveFormField, groupCompanyFormFields, companySectionTitle, displayFieldLabel, SEED_FIELD_DEFS } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`)
const seedName = SEED_FIELD_DEFS.find((field) => field.key === 'name')
assert.equal(displayFieldLabel(seedName, () => 'Translated'), 'Translated')
assert.equal(displayFieldLabel({ ...seedName, label: 'Renamed' }, () => 'Translated'), 'Renamed')
assert.equal(displayFieldLabel({ ...seedName, formLabel: 'Form label' }, () => 'Translated', true), 'Form label')
const name = { id: 'name', key: 'name', target: 'name', type: 'short_text', label: 'Name', required: true }
const note = { id: 'note', key: 'note', target: 'custom', type: 'long_text', label: 'Note', options: ['kept'] }
const extra = { id: 'extra', key: 'extra', target: 'custom', type: 'short_text', label: 'Extra' }
const result = mergeFieldDesign([name, note, extra], [
  { ...note, key: 'wrong', options: ['lost'], formLabel: 'Remarks', formWidth: 'standard', formRows: 6, hidden: true },
  { ...name, hidden: true, required: false },
  { ...note }, // Duplicate or removed entries cannot duplicate/create fields.
  { id: 'unknown', key: 'unknown' },
])
assert.deepEqual(result.map((d) => d.id), ['note', 'name', 'extra'])
assert.equal(result[0].key, 'note')
assert.deepEqual(result[0].options, ['kept'])
assert.equal(result[0].formLabel, 'Remarks')
assert.equal(result[0].hidden, true)
assert.equal(result[0].formRows, 6)
assert.equal(mergeFieldDesign([note], [{ ...note, formRows: 50 }])[0].formRows, undefined)
assert.equal(result[1].hidden, false)
assert.equal(result[1].required, true)
assert.equal(formFieldWide(note), true)
assert.equal(formFieldWide({ ...note, formWidth: 'standard' }), false)
assert.equal(formFieldWide({ ...extra, formWidth: 'full' }), true)
assert.equal(formFieldWide({ ...extra, key: 'lng' }), true)
const fields = [name, note, extra]
assert.deepEqual(moveFormField(fields, 'name', 'extra').map((d) => d.id), ['note', 'extra', 'name'])
assert.deepEqual(moveFormField(fields, 'extra', 'name').map((d) => d.id), ['extra', 'name', 'note'])
assert.equal(moveFormField(fields, 'name', 'missing'), fields)
assert.deepEqual(fields.map((d) => d.id), ['name', 'note', 'extra'])
const sections = [{ id: 'a', titleEn: 'Details', titleAr: 'التفاصيل' }, { id: 'b', titleEn: 'Notes', titleAr: '' }]
const grouped = groupCompanyFormFields([name, { ...note, formSectionId: 'b' }, { ...extra, formSectionId: 'missing' }], sections)
assert.deepEqual(grouped.map((g) => g.fields.map((d) => d.id)), [['name', 'extra'], [], ['note']])
assert.equal(companySectionTitle(sections[0], 'ar'), 'التفاصيل')
assert.equal(companySectionTitle(sections[1], 'ar'), 'Notes')
assert.equal(mergeFieldDesign([note], [{ ...note, formSectionId: 'b' }])[0].formSectionId, 'b')
console.log('Company form design checks passed.')
