import type { Company } from './types'
import type { CustomFieldDef } from './customFields'
import { translate } from './i18n'

export const IMPORTANCE_VALUES = ['Critical', 'High', 'Medium', 'Low'] as const
export const TYPE_VALUES = ['Customer', 'Partner', 'Supplier'] as const

/** Keep requested defaults visible even with no matching records, and preserve user-defined values. */
export function classificationOptions(key: 'importance' | 'type', companies: Company[], defs: CustomFieldDef[]): string[] {
  const defaults: readonly string[] = key === 'importance' ? IMPORTANCE_VALUES : TYPE_VALUES
  const def = defs.find((item) => item.key === key)
  const extras = [...(def?.options ?? []).map((option) => def?.optionValues?.[option] ?? option), ...companies.map((company) => company[key])].filter(Boolean)
  return [...new Set([...defaults, ...extras])]
}

/** Normalize either UI language's standard labels during import; keep custom values as entered. */
export function canonicalClassification(key: 'importance' | 'type', value: string): string {
  const known: readonly string[] = key === 'importance' ? IMPORTANCE_VALUES : TYPE_VALUES
  const trimmed = value.trim()
  return known.find((item) => [item, translate('en', `${key}.${item}`, undefined, item), translate('ar', `${key}.${item}`, undefined, item)].some((label) => label.toLocaleLowerCase() === trimmed.toLocaleLowerCase())) ?? trimmed
}
