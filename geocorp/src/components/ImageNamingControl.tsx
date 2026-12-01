import { useEffect, useMemo, useState } from 'react'
import { useT } from '../lib/i18n'
import { EXPORT_FIELDS, imageNameBase, namingCustomDefs } from '../lib/dataExchange'
import { useStore } from '../lib/store'
import type { Category } from '../lib/types'
import type { CustomFieldDef } from '../lib/customFields'
import type { Company } from '../lib/types'

export const NAMING_KEY = 'geocorp.imageNaming.v2'

export interface NamingState {
  enabled: boolean
  /** Import-side selection of fields used to rename attachments (both screens use this separate selection). */
  fields: string[]
}

/* Do not put passwords into filenames by default. */
const DEFAULT_STATE: NamingState = { enabled: false, fields: ['name', 'city', 'username'] }

export function readNaming(): NamingState {
  try {
    const current = localStorage.getItem(NAMING_KEY)
    const raw = current ?? localStorage.getItem('geocorp.imageNaming.v1')
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<NamingState>
      return {
        enabled: Boolean(parsed.enabled),
        fields: Array.isArray(parsed.fields) ? parsed.fields.filter((f) => (current !== null || f !== 'password') && (EXPORT_FIELDS.some((d) => d.key === f) || (current !== null && typeof f === 'string' && f.startsWith('custom:')))) : DEFAULT_STATE.fields,
      }
    }
  } catch {
    /* private mode */
  }
  return { ...DEFAULT_STATE }
}

function writeNaming(state: NamingState) {
  try {
    localStorage.setItem(NAMING_KEY, JSON.stringify(state))
  } catch {
    /* private mode */
  }
}

/**
 * Shared state for the field-based image naming feature. Both the import and
 * the export tab render from the same persisted document.
 */
export function useImageNaming(): [NamingState, (update: Partial<NamingState> | ((prev: NamingState) => Partial<NamingState>)) => void] {
  const [state, setState] = useState<NamingState>(readNaming)
  useEffect(() => { writeNaming(state) }, [state])
  const update = (patch: Partial<NamingState> | ((prev: NamingState) => Partial<NamingState>)) =>
    setState((prev) => ({ ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) }))
  return [state, update]
}

const GROUPS = ['Identity', 'Classification', 'Address', 'Geolocation', 'Contact', 'Access', 'Business', 'Record'] as const

/** The live example basename built from a real record when one is provided. */
function useExample(preview: Partial<Company> | undefined, fields: string[], defs: CustomFieldDef[], categories: Category[]): { value: string; error: string } {
  return useMemo(() => {
    try { return { value: imageNameBase(preview ?? { id: 'example', name: 'Acme Holding', city: 'Sofia', username: 'sofia', photos: [], documents: [], tags: [], customFields: {} }, fields, defs, categories), error: '' } }
    catch (error) { return { value: '', error: error instanceof Error ? error.message : '' } }
  }, [preview, fields, defs, categories])
}

/**
 * The one naming control: choose (and persist) which fields rename attached
 * images — used identically on export and on import.
 */
export function ImageNamingControl({ preview, value, onChange }: {
  preview?: Company
  /** Controlled by the parent so export/import read the same state. */
  value: NamingState
  onChange: (patch: Partial<NamingState> | ((prev: NamingState) => Partial<NamingState>)) => void
}) {
  const t = useT()
  const { fieldDefs, categories } = useStore()
  const custom = namingCustomDefs(fieldDefs)
  const unavailable = value.fields.filter((key) => key.startsWith('custom:') && !custom.some((def) => `custom:${def.key}` === key))
  const state = value
  const setState = onChange
  const example = useExample(preview, state.fields, fieldDefs, categories)
  const toggle = (key: string) =>
    setState((prev) => ({
      fields: prev.fields.includes(key) ? prev.fields.filter((f) => f !== key) : [...prev.fields, key],
    }))

  return (
    <div className="naming-control" data-on={state.enabled || undefined}>
      <label className="export-fields__row" data-on={state.enabled} style={{ cursor: 'pointer' }}>
        <input type="checkbox" checked={state.enabled} onChange={(e) => setState({ enabled: e.target.checked })} />
        <span>
          <span style={{ display: 'block', fontWeight: 560 }}>{t('io.namingTitle', 'Name attached images from field values')}</span>
          <span className="t-2xs t-subtle" style={{ display: 'block', marginTop: 2 }}>
            {t('io.namingDesc', 'Attachments are renamed to the record values of the chosen fields, joined with “_” (e.g. name_city_username.jpg).')}
          </span>
        </span>
      </label>
      {state.enabled && (
        <div className="naming-control__body">
          <div className="export-fields naming-control__fields">
            {GROUPS.map((group) => {
              const list = EXPORT_FIELDS.filter((f) => f.group === group)
              if (!list.length) return null
              return (
                <div key={group} className="export-fields__group">
                  <div className="export-fields__head">
                    <span>{t(`export.group.${group.toLowerCase()}`)}</span>
                    <button
                      type="button"
                      className="export-fields__all"
                      onClick={() => {
                        const keys = list.map((f) => f.key)
                        const allOn = keys.every((k) => state.fields.includes(k))
                        setState({
                          fields: allOn
                            ? state.fields.filter((k) => !keys.includes(k))
                            : [...new Set([...state.fields, ...keys])],
                        })
                      }}
                    >
                      {list.every((f) => state.fields.includes(f.key)) ? t('io.groupNone', 'None') : t('io.groupAll', 'All')}
                    </button>
                  </div>
                  {list.map((f) => (
                    <label key={f.key} className="export-fields__row" data-on={state.fields.includes(f.key)}>
                      <input type="checkbox" checked={state.fields.includes(f.key)} onChange={() => toggle(f.key)} />
                      <span>{t(`export.col.${f.key}`, f.label)}</span>
                    </label>
                  ))}
                </div>
              )
            })}
          </div>
          {custom.length > 0 && <div className="export-fields__group">
            <div className="export-fields__head">{t('io.namingCustomFields', 'Custom fields')}</div>
            {custom.map((def) => <label key={def.key} className="export-fields__row" data-on={state.fields.includes(`custom:${def.key}`)}>
              <input type="checkbox" checked={state.fields.includes(`custom:${def.key}`)} onChange={() => toggle(`custom:${def.key}`)} /><span>{def.label}</span>
            </label>)}
          </div>}
          {unavailable.map((key) => <button type="button" key={key} onClick={() => toggle(key)}>{t('io.namingRemoveUnavailable', 'Remove unavailable naming field')}: {key.slice(7)}</button>)}
          <p className="t-2xs t-subtle">{t('io.namingLimits', 'Empty values are omitted. Names are made filesystem-safe; very long combinations must be shortened. Private custom fields are excluded.')}</p>
          <div className="naming-control__example" dir="ltr">
            <span className="t-2xs t-subtle">{t('io.namingExample', 'Example')}</span>
            <code>{example.value ? `${example.value}.jpg` : example.error || t('io.namingUnavailable', 'A selected naming field is no longer available. Review the field selection.')}</code>
          </div>
          {state.fields.includes('password') && (
            <p className="naming-control__warn">{t('io.namingPasswordWarn', 'The selection includes the password column — it will appear verbatim in file names.')}</p>
          )}
        </div>
      )}
    </div>
  )
}
