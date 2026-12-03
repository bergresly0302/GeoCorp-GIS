// Pure three-way merge rules used by tab/device synchronization.
import assert from 'node:assert/strict'
import { canonicalCompany, mergeJsonList, mergeJsonLog, mergeJsonObject, mergeListById, mergeRegistry, newerCompany, stableStringify } from '../src/lib/syncMerge'
import type { Company } from '../src/lib/types'

const c = (id: string, note: string, updatedAt = '2026-01-01T00:00:00.000Z', extra: Partial<Company> = {}) => ({ id, name: id.toUpperCase(), note, updatedAt, ...extra }) as unknown as Company
const reg = (companies: Company[], form: unknown = { version: 1 }, formVersions: unknown = [1]) => JSON.stringify({ companies, form, formVersions })
const parsed = (raw: string) => JSON.parse(raw) as { companies: Company[]; form: { version: number }; formVersions: unknown }
const notes = (raw: string) => Object.fromEntries(parsed(raw).companies.map((x) => [x.id, x.note]))

assert.equal(stableStringify({ b: 1, a: [1, { d: 2, c: undefined }] }), stableStringify({ a: [1, { d: 2 }], b: 1 }))

// Different records edited on each side: both kept, no conflict.
const base = reg([c('a', 'base'), c('b', 'base'), c('c', 'base')])
let m = mergeRegistry(base, reg([c('a', 'mine'), c('b', 'base'), c('c', 'base')]), reg([c('a', 'base'), c('b', 'theirs'), c('c', 'base')]))!
assert.deepEqual(notes(m.value), { a: 'mine', b: 'theirs', c: 'base' })
assert.equal(m.conflicts.length, 0)

// Both sides add new records: both kept (no duplicates, ids differ).
m = mergeRegistry(base, reg([c('n1', 'new mine'), c('a', 'base'), c('b', 'base'), c('c', 'base')]), reg([c('a', 'base'), c('b', 'base'), c('c', 'base'), c('n2', 'new theirs')]))!
assert.deepEqual(parsed(m.value).companies.map((x) => x.id).sort(), ['a', 'b', 'c', 'n1', 'n2'])

// Same record edited on both sides: newest kept, other reported.
m = mergeRegistry(base, reg([c('a', 'mine', '2026-02-01T00:00:00.000Z'), c('b', 'base'), c('c', 'base')]), reg([c('a', 'theirs', '2026-03-01T00:00:00.000Z'), c('b', 'base'), c('c', 'base')]))!
assert.equal(notes(m.value).a, 'theirs')
assert.equal(m.conflicts.length, 1)
assert.equal(m.conflicts[0].keptSide, 'theirs')
assert.equal(m.conflicts[0].discarded.note, 'mine')

// Delete on one side, edit on the other: the edit survives.
m = mergeRegistry(base, reg([c('b', 'base'), c('c', 'base')]), reg([c('a', 'edited there'), c('b', 'base'), c('c', 'base')]))!
assert.equal(notes(m.value).a, 'edited there')
// Delete on one side only (other unchanged): deleted.
m = mergeRegistry(base, reg([c('b', 'base'), c('c', 'base')]), base)!
assert.deepEqual(Object.keys(notes(m.value)).sort(), ['b', 'c'])

// Reorder on one side is preserved.
m = mergeRegistry(base, reg([c('c', 'base'), c('a', 'base'), c('b', 'base')]), reg([c('a', 'base'), c('b', 'theirs'), c('c', 'base')]))!
assert.deepEqual(parsed(m.value).companies.map((x) => x.id), ['c', 'a', 'b'])
assert.equal(notes(m.value).b, 'theirs')

// Inline photo vs stored media reference is not a change.
const inline = c('a', 'x', undefined, { photos: [{ id: 'p', src: 'data:image/png;base64,AAAA' }] } as Partial<Company>)
const ref = c('a', 'x', undefined, { photos: [{ id: 'p', src: 'geocorp-media://m1' }] } as Partial<Company>)
assert.equal(canonicalCompany(inline), canonicalCompany(ref))

// Ties fall back to record version, then the stored copy.
assert.equal(newerCompany(c('a', '', '2026-01-01T00:00:00.000Z', { recordVersion: 3 } as Partial<Company>), c('a', '', '2026-01-01T00:00:00.000Z', { recordVersion: 2 } as Partial<Company>)), 'ours')
assert.equal(newerCompany(c('a', ''), c('a', '')), 'theirs')

// Form: the side that changed it wins; versions follow the chosen form.
m = mergeRegistry(base, reg([c('a', 'base'), c('b', 'base'), c('c', 'base')], { version: 2 }, [1, 2]), reg([c('a', 'base'), c('b', 'x'), c('c', 'base')]))!
assert.equal(parsed(m.value).form.version, 2)
assert.deepEqual(parsed(m.value).formVersions, [1, 2])

// Unreadable values are never merged.
assert.equal(mergeRegistry(base, '{"companies":', base), undefined)
assert.equal(mergeRegistry(base, base, '{bad'), undefined)
assert.equal(mergeRegistry(base, base, JSON.stringify({ companies: [{ name: 'no id' }] })), undefined)

// Id lists (categories, fields, accounts): additions from both sides survive, deletions apply.
const lb = JSON.stringify([{ id: '1', n: 'a' }, { id: '2', n: 'b' }])
assert.deepEqual(JSON.parse(mergeJsonList(lb, JSON.stringify([{ id: '1', n: 'a' }, { id: '2', n: 'b' }, { id: '3', n: 'mine' }]), JSON.stringify([{ id: '1', n: 'A' }]))!), [{ id: '1', n: 'A' }, { id: '3', n: 'mine' }])
assert.equal(mergeJsonList(lb, '[1,2]', lb), undefined)
assert.equal(mergeListById([], [{ id: 'x' }], [{ id: 'x' }]).list.length, 1, 'same new id on both sides is not duplicated')

// Logs: union by id, time order, limit.
const log = mergeJsonLog(null, JSON.stringify([{ id: 'a', at: '1' }, { id: 'c', at: '3' }]), JSON.stringify([{ id: 'b', at: '2' }, { id: 'a', at: '1' }]), 2)!
assert.deepEqual(JSON.parse(log).map((x: { id: string }) => x.id), ['b', 'c'])

// Settings objects: per-key merge.
assert.deepEqual(JSON.parse(mergeJsonObject(JSON.stringify({ theme: 'dark', lang: 'en' }), JSON.stringify({ theme: 'light', lang: 'en' }), JSON.stringify({ theme: 'dark', lang: 'ar' }))!), { theme: 'light', lang: 'ar' })
assert.equal(mergeJsonObject(null, '[]', '{}'), undefined)

console.log('Sync merge rules passed: per-record merge, conflict set-aside, delete-vs-edit, ordering, media equivalence, form versions, lists, logs and settings.')
