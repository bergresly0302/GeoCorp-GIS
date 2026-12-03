/**
 * Three-way merges used by synchronization.
 *
 * Every function receives the value this page last saw (`base`), the value it
 * is trying to save (`ours`) and the newer value saved by another tab or device
 * (`theirs`), all as stored strings. Records changed on only one side are taken
 * from that side; records changed on both sides are resolved deterministically
 * and the version that was not kept is reported so nothing is silently lost.
 *
 * Pure functions: no storage, no React. Returning `undefined` means "cannot be
 * merged safely" — the caller must keep the stored value and report a conflict.
 */
import type { Company } from './types'

type WithId = { id: string }

/** Stable JSON: object keys sorted, so equal data compares equal whatever its key order. */
export function stableStringify(value: unknown): string {
  if (value === undefined) return 'undefined'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).filter((key) => record[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`
}

function parse(raw: string | null): { ok: true; value: unknown } | { ok: false } {
  if (raw === null) return { ok: true, value: null }
  try { return { ok: true, value: JSON.parse(raw) } } catch { return { ok: false } }
}

export interface ListConflict<T> { id: string; kept: T; discarded: T; keptSide: 'ours' | 'theirs' }

/**
 * Merge two edited copies of an id-keyed list against their common base.
 * - changed on one side only → that side (including deletion);
 * - deleted on one side, edited on the other → the edited record is kept;
 * - edited on both sides → `resolve` chooses, and the other copy is reported.
 * Order follows the side that reordered the list (or theirs), with records new
 * on the other side inserted after their nearest surviving predecessor.
 */
export function mergeListById<T extends WithId>(
  base: T[], ours: T[], theirs: T[],
  resolve: (ours: T, theirs: T) => 'ours' | 'theirs' = () => 'ours',
  canonical: (item: T) => string = stableStringify,
): { list: T[]; conflicts: ListConflict<T>[] } {
  const map = (list: T[]) => new Map(list.map((item) => [item.id, item]))
  const b = map(base), o = map(ours), t = map(theirs)
  const same = (x: T | undefined, y: T | undefined) => x === y || (x !== undefined && y !== undefined && canonical(x) === canonical(y))
  const conflicts: ListConflict<T>[] = []
  const decide = (id: string): T | undefined => {
    const bo = b.get(id), oo = o.get(id), to = t.get(id)
    if (same(oo, bo)) return to
    if (same(to, bo)) return oo
    if (same(oo, to)) return oo
    if (oo === undefined) return to // deleted here, edited there: keep the edit
    if (to === undefined) return oo // deleted there, edited here: keep the edit
    const side = resolve(oo, to)
    conflicts.push({ id, keptSide: side, kept: side === 'ours' ? oo : to, discarded: side === 'ours' ? to : oo })
    return side === 'ours' ? oo : to
  }
  const common = new Set([...b.keys()].filter((id) => o.has(id) && t.has(id)))
  const relative = (list: T[]) => list.filter((item) => common.has(item.id)).map((item) => item.id).join('\u0000')
  const oursReordered = relative(ours) !== relative(base)
  const theirsReordered = relative(theirs) !== relative(base)
  const [primary, secondary] = oursReordered && !theirsReordered ? [ours, theirs] : [theirs, ours]
  const result: T[] = []
  const placed = new Set<string>()
  for (const item of primary) {
    if (placed.has(item.id)) continue
    placed.add(item.id)
    const value = decide(item.id)
    if (value !== undefined) result.push(value)
  }
  let previous: string | null = null
  for (const item of secondary) {
    if (!placed.has(item.id)) {
      placed.add(item.id)
      const value = decide(item.id)
      if (value !== undefined) {
        const at = previous === null ? -1 : result.findIndex((entry) => entry.id === previous)
        result.splice(at + 1, 0, value)
      }
    }
    if (result.some((entry) => entry.id === item.id)) previous = item.id
  }
  // Ids only in base were deleted on both sides (or never re-added): dropped.
  return { list: result, conflicts }
}

const mediaCanonical = (src: unknown) => typeof src === 'string' && (src.startsWith('data:') || src.startsWith('geocorp-media://')) ? '<media>' : src
/** Compare companies ignoring whether a photo is inline or a media reference. */
export function canonicalCompany(company: Company): string {
  return stableStringify({
    ...company,
    photos: Array.isArray(company.photos) ? company.photos.map((photo) => ({ ...photo, src: mediaCanonical(photo?.src) })) : company.photos,
    logo: company.logo ? { ...company.logo, src: mediaCanonical(company.logo.src) } : company.logo,
  })
}

/** Newest edit wins; ties prefer the higher record version, then the stored copy. */
export function newerCompany(ours: Company, theirs: Company): 'ours' | 'theirs' {
  const a = Date.parse(ours.updatedAt ?? '') || 0
  const b = Date.parse(theirs.updatedAt ?? '') || 0
  if (a !== b) return a > b ? 'ours' : 'theirs'
  const av = Number(ours.recordVersion) || 0
  const bv = Number(theirs.recordVersion) || 0
  return av > bv ? 'ours' : 'theirs'
}

interface RegistryShape { companies?: Company[]; form?: { version?: number } & Record<string, unknown>; formVersions?: unknown }

export interface RegistryMerge { value: string; conflicts: ListConflict<Company>[] }

/** Merge the company registry (`geocorp.records.v1`). */
export function mergeRegistry(baseRaw: string | null, oursRaw: string | null, theirsRaw: string | null): RegistryMerge | undefined {
  if (oursRaw === null) return theirsRaw === null ? undefined : { value: theirsRaw, conflicts: [] }
  if (theirsRaw === null) return { value: oursRaw, conflicts: [] }
  const pb = parse(baseRaw), po = parse(oursRaw), pt = parse(theirsRaw)
  if (!po.ok || !pt.ok) return undefined
  const ours = po.value as RegistryShape | null
  const theirs = pt.value as RegistryShape | null
  if (!ours || !theirs || typeof ours !== 'object' || typeof theirs !== 'object' || !Array.isArray(ours.companies) || !Array.isArray(theirs.companies)) return undefined
  const base = (pb.ok && pb.value && typeof pb.value === 'object' ? pb.value : {}) as RegistryShape
  const baseCompanies = Array.isArray(base.companies) ? base.companies : []
  const valid = (list: Company[]) => list.every((company) => company && typeof company.id === 'string')
  if (!valid(ours.companies) || !valid(theirs.companies) || !valid(baseCompanies)) return undefined
  const { list, conflicts } = mergeListById(baseCompanies, ours.companies, theirs.companies, newerCompany, canonicalCompany)
  const eq = (x: unknown, y: unknown) => stableStringify(x) === stableStringify(y)
  let formSide: 'ours' | 'theirs'
  if (eq(ours.form, base.form)) formSide = 'theirs'
  else if (eq(theirs.form, base.form)) formSide = 'ours'
  else formSide = (Number(ours.form?.version) || 0) > (Number(theirs.form?.version) || 0) ? 'ours' : 'theirs'
  const form = formSide === 'ours' ? ours.form : theirs.form
  // Version history must stay consistent with the chosen form definition.
  let formVersions: unknown
  if (eq(ours.formVersions, base.formVersions)) formVersions = theirs.formVersions
  else if (eq(theirs.formVersions, base.formVersions)) formVersions = ours.formVersions
  else formVersions = formSide === 'ours' ? ours.formVersions : theirs.formVersions
  return { value: JSON.stringify({ ...theirs, companies: list, form, formVersions }), conflicts }
}

/** Merge a JSON array of `{ id }` records; the writing side wins true conflicts. */
export function mergeJsonList(baseRaw: string | null, oursRaw: string | null, theirsRaw: string | null): string | undefined {
  if (oursRaw === null || theirsRaw === null) return oursRaw ?? theirsRaw ?? undefined
  const pb = parse(baseRaw), po = parse(oursRaw), pt = parse(theirsRaw)
  if (!po.ok || !pt.ok) return undefined
  const isList = (value: unknown): value is WithId[] => Array.isArray(value) && value.every((item) => item && typeof item === 'object' && typeof (item as WithId).id === 'string')
  if (!isList(po.value) || !isList(pt.value)) return undefined
  const base = pb.ok && isList(pb.value) ? pb.value : []
  return JSON.stringify(mergeListById(base, po.value, pt.value).list)
}

/** Append-only logs (history): union by id, ordered by time, newest kept within `limit`. */
export function mergeJsonLog(baseRaw: string | null, oursRaw: string | null, theirsRaw: string | null, limit = 5000): string | undefined {
  if (oursRaw === null || theirsRaw === null) return oursRaw ?? theirsRaw ?? undefined
  const po = parse(oursRaw), pt = parse(theirsRaw)
  if (!po.ok || !pt.ok || !Array.isArray(po.value) || !Array.isArray(pt.value)) return undefined
  const seen = new Map<string, { id: string; at?: string }>()
  for (const item of [...(pt.value as { id: string; at?: string }[]), ...(po.value as { id: string; at?: string }[])]) {
    if (!item || typeof item.id !== 'string') return undefined
    if (!seen.has(item.id)) seen.set(item.id, item)
  }
  const merged = [...seen.values()].sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')))
  void baseRaw
  return JSON.stringify(merged.slice(-limit))
}

/** Plain JSON objects: three-way merge per top-level property; the writer wins true conflicts. */
export function mergeJsonObject(baseRaw: string | null, oursRaw: string | null, theirsRaw: string | null): string | undefined {
  if (oursRaw === null || theirsRaw === null) return oursRaw ?? theirsRaw ?? undefined
  const pb = parse(baseRaw), po = parse(oursRaw), pt = parse(theirsRaw)
  const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
  if (!po.ok || !pt.ok || !isObject(po.value) || !isObject(pt.value)) return undefined
  const base = pb.ok && isObject(pb.value) ? pb.value : {}
  const ours = po.value, theirs = pt.value
  const out: Record<string, unknown> = {}
  for (const key of new Set([...Object.keys(theirs), ...Object.keys(ours), ...Object.keys(base)])) {
    const b = stableStringify(base[key]), o = stableStringify(ours[key]), t = stableStringify(theirs[key])
    const value = o === b ? theirs[key] : t === b ? ours[key] : ours[key]
    if (value !== undefined) out[key] = value
  }
  return JSON.stringify(out)
}
