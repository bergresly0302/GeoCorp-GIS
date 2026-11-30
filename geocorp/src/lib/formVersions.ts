import type { FormDef } from './types'

/** Browser-local form-definition snapshots, not a server audit trail. */
export interface FormVersionSnapshot {
  form: FormDef
  actor: string
  recordedAt: string
  action: 'baseline' | 'published' | 'restored'
  restoredFrom?: number
}

function validForm(value: unknown): value is FormDef {
  if (!value || typeof value !== 'object') return false
  const form = value as FormDef
  return typeof form.id === 'string' && !!form.id && typeof form.name === 'string' &&
    Number.isSafeInteger(form.version) && form.version >= 0 && typeof form.updatedAt === 'string' &&
    (form.status === 'draft' || form.status === 'published') && Array.isArray(form.sections) && Array.isArray(form.fields) &&
    form.sections.every((s) => s && typeof s.id === 'string' && typeof s.title === 'string') &&
    form.fields.every((f) => f && typeof f.id === 'string' && typeof f.key === 'string' && typeof f.label === 'string' &&
      typeof f.type === 'string' && typeof f.required === 'boolean' && typeof f.sectionId === 'string' &&
      (f.options === undefined || (Array.isArray(f.options) && f.options.every((o) => typeof o === 'string'))))
}

export function parseFormVersions(value: unknown): FormVersionSnapshot[] | null {
  if (!Array.isArray(value)) return null
  const seen = new Set<number>()
  for (const item of value) {
    if (!item || !validForm(item.form) || typeof item.actor !== 'string' || typeof item.recordedAt !== 'string' ||
      !['baseline', 'published', 'restored'].includes(item.action) ||
      (item.restoredFrom !== undefined && (!Number.isSafeInteger(item.restoredFrom) || item.restoredFrom < 0)) || seen.has(item.form.version)) return null
    seen.add(item.form.version)
  }
  return value as FormVersionSnapshot[]
}

export type FormVersionResult = { ok: true; form: FormDef } | { ok: false; reason: 'denied' | 'stale' | 'storage' | 'invalid' }
export { validForm }
