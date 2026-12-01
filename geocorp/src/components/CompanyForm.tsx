import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Field, Modal, useToast } from './ui/primitives'
import { Icon } from './ui/Icon'
import { ImageryPicker } from './map/ImageryPicker'
import { useStore } from '../lib/store'
import type { AttachedFile, Company } from '../lib/types'
import { PhotoManager } from './PhotoManager'
import { FieldControl } from './FieldControl'
import { FieldEditor, FieldListBar } from './FieldEditor'
import { ManageOptionsDialog } from './ManageOptionsDialog'
import { ManageCategoriesDialog } from './ManageCategoriesDialog'
import { useGuardedAction } from './ui/PermissionGate'
import { useI18n } from '../lib/i18n'
import { categoryLabel } from '../lib/categoryLabels'
import {
  displayFieldLabel,
  fieldTypeMeta,
  makeField,
  moveField,
  moveFormField,
  SEED_FIELD_DEFS,
  formFieldWide,
  groupCompanyFormFields,
  companySectionTitle,
  readField,
  validateValue,
  type CustomFieldDef,
  type FieldDraft,
  type FieldValue,
} from '../lib/customFields'

/** Values are held as strings (or arrays / files for the richer types). */
type Draft = Record<string, FieldValue>

const asText = (value: FieldValue): string =>
  value === null || value === undefined ? '' : Array.isArray(value) ? value.join(', ') : String(value)

/** Selection types whose options are managed through the dialog. */
const MANAGEABLE = (type: string) => type === 'select' || type === 'radio' || type === 'multiselect'

/**
 * Add/edit company panel with a separate staged field-definition manager.
 * Field drafts do not affect the company form until applied; option and category
 * management remain separate actions. The identity and media controls remain
 * available even when legacy definitions are absent.
 */
export function CompanyForm({
  open, company, duplicate, onClose, onSaved,
}: {
  open: boolean
  company: Company | null
  duplicate?: Company | null
  onClose: () => void
  onSaved?: (company: Company) => void
}) {
  const {
    categories, saveCompanyForm, fieldDefs, can, companies,
    applyFieldDraft, updateField, addOption, removeOption,
    formLayout,
  } = useStore()
  const { form } = useStore()
  const toast = useToast()
  const guard = useGuardedAction()
  const { t, lang } = useI18n()
  const navigate = useNavigate()

  const initialDraft = useRef('')
  const initialCompany = useRef('')
  const [values, setValues] = useState<Draft>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pickerOpen, setPickerOpen] = useState(false)
  const [photos, setPhotos] = useState<AttachedFile[]>([])
  const [primaryPhotoId, setPrimaryPhotoId] = useState<string | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingField, setEditingField] = useState<CustomFieldDef | null>(null)
  const [managingField, setManagingField] = useState<CustomFieldDef | null>(null)
  const [managingCategories, setManagingCategories] = useState(false)
  const canManageCategories = can('settings.categories.manage')
  const [removingField, setRemovingField] = useState<CustomFieldDef | null>(null)
  const [fieldDraft, setFieldDraft] = useState<CustomFieldDef[]>(fieldDefs)
  const [fieldBaseline, setFieldBaseline] = useState<CustomFieldDef[]>(fieldDefs)
  const fieldDirty = JSON.stringify(fieldDraft) !== JSON.stringify(fieldBaseline)
  const fieldStale = JSON.stringify(fieldDefs) !== JSON.stringify(fieldBaseline)
  const reloadFieldDraft = () => { setFieldDraft(fieldDefs.map((d) => ({ ...d }))); setFieldBaseline(fieldDefs.map((d) => ({ ...d }))) }


  useEffect(() => {
    if (!open) return
    setErrors({})
    reloadFieldDraft()
    initialCompany.current = company ? JSON.stringify(company) : ''
    const source = company ?? duplicate
    const initialPhotos = source?.photos ?? []
    const initialPrimary = source?.primaryPhotoId ?? null
    setPhotos(initialPhotos)
    setPrimaryPhotoId(initialPrimary)
    setPickerOpen(false)
    const seed: Draft = {}
    for (const def of effectiveDefs) seed[def.id] = source ? readField(source, def) : null
    if (duplicate) {
      const name = effectiveDefs.find((d) => d.key === 'name')
      if (name) seed[name.id] = `${duplicate.name} (copy)`
    }
    seed.cat = source?.categoryId ?? 'technology'
    initialDraft.current = JSON.stringify({ values: seed, photos: initialPhotos, primaryPhotoId: initialPrimary })
    setValues(seed)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  /* A field added while the panel is open starts empty rather than undefined. */
  useEffect(() => {
    setValues((prev) => {
      let changed = false
      const next = { ...prev }
      for (const def of fieldDefs) {
        if (!(def.id in next)) {
          next[def.id] = null
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [fieldDefs])

  const setValue = (id: string) => (next: FieldValue) => setValues((v) => ({ ...v, [id]: next }))

  // Identity and media remain usable even if older saved definitions removed them.
  const effectiveDefs = useMemo(() => {
    const defs = fieldDefs.map((d) => d.key === 'name' ? { ...d, hidden: false, required: true } : d)
    for (const key of ['name', 'logo']) {
      if (!defs.some((d) => d.key === key)) {
        const fallback = SEED_FIELD_DEFS.find((d) => d.key === key)
        if (fallback) key === 'name' ? defs.unshift(fallback) : defs.push(fallback)
      }
    }
    return defs
  }, [fieldDefs])
  const visible = useMemo(() => effectiveDefs.filter((d) => !d.hidden), [effectiveDefs])
  /* Settings → Form layout controls field ordering in the panel: definition
     order (default), required fields first, or alphabetical by localized label. */
  const ordered = useMemo(() => {
    const list = visible.filter((d) => d.key !== 'photos' && d.key !== 'logo')
    if (formLayout.fieldOrder === 'required') {
      /* Stable sort; defs without an explicit `required` are falsy, not undefined. */
      return [...list].sort((a, b) => Number(Boolean(b.required)) - Number(Boolean(a.required)))
    }
    if (formLayout.fieldOrder === 'alphabetical') {
      return [...list].sort((a, b) =>
        (displayFieldLabel(a, (key, fallback) => t(key, fallback), true)).localeCompare(displayFieldLabel(b, (key, fallback) => t(key, fallback), true), undefined, { sensitivity: 'base' }))
    }
    return list
  }, [visible, formLayout.fieldOrder, t])
  const logoDef = effectiveDefs.find((d) => d.key === 'logo')
  const latDef = fieldDefs.find((d) => d.key === 'lat')
  const lngDef = fieldDefs.find((d) => d.key === 'lng')
  const canManageOptions = can('fields.edit')

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!can(company ? 'companies.edit' : 'companies.create')) {
      guard(company ? 'companies.edit' : 'companies.create', () => {})
      return
    }
    const next: Record<string, string> = {}
    for (const def of visible) {
      const message = validateValue(def, values[def.id], (key, fallback) => t(key, fallback), (displayFieldLabel(def, (key, fallback) => t(key, fallback), true)))
      if (message) next[def.id] = message
    }
    /* Coordinates come as a pair: both, or neither. */
    const latText = latDef ? asText(values[latDef.id]).trim() : ''
    const lngText = lngDef ? asText(values[lngDef.id]).trim() : ''
    if ((latText === '') !== (lngText === '')) {
      const missing = latText === '' ? latDef : lngDef
      if (missing) next[missing.id] = t('valid.coordinatesPair')
    }
    setErrors(next)
    if (Object.keys(next).length) {
      toast(t('form.errors').replace('{n}', String(Object.keys(next).length)), 'error')
      /* Move focus to the first field that needs attention. */
      const first = Object.keys(next)[0]
      document.getElementById(first)?.focus()
      return
    }

    const patch: Partial<Company> = {
      ...(duplicate ?? {}),
      photos,
      primaryPhotoId: primaryPhotoId && photos.some((p) => p.id === primaryPhotoId) ? primaryPhotoId : photos[0]?.id ?? null,
      customFields: { ...((company ?? duplicate)?.customFields ?? {}) },
    }
    for (const def of visible) {
      const raw = values[def.id]
      if (def.target === 'custom') {
        patch.customFields![def.key] =
          raw === null || raw === undefined || raw === ''
            ? null
            : Array.isArray(raw) ? raw : typeof raw === 'object' ? (raw as AttachedFile).src : raw
        continue
      }
      if (def.key === 'lat' || def.key === 'lng') {
        const num = asText(raw).trim() === '' ? null : Number(asText(raw))
        ;(patch as Record<string, unknown>)[def.key] = num
        continue
      }
      if (def.type === 'logo') {
        patch.logo = (raw as AttachedFile | null) ?? null
        if (patch.logo?.src && !photos.some((ph) => ph.src === patch.logo!.src)) {
          patch.photos = [patch.logo, ...photos]
        }
        continue
      }
      ;(patch as Record<string, unknown>)[def.key] = asText(raw)
    }
    {
      /* The logo may have been promoted into `photos` above — keep the primary valid. */
      const finalPhotos = patch.photos ?? photos
      if (patch.primaryPhotoId && !finalPhotos.some((p) => p.id === patch.primaryPhotoId)) {
        patch.primaryPhotoId = finalPhotos[0]?.id ?? null
      }
    }
    /* The logo lives in the Images & attachments block, so save it explicitly
       even when its definition is hidden in the field manager. */
    if (logoDef) {
      const rawLogo = values[logoDef.id]
      patch.logo = (rawLogo && typeof rawLogo === 'object' && !Array.isArray(rawLogo) ? rawLogo as AttachedFile : null)
      if (patch.logo?.src && !patch.photos!.some((ph) => ph.src === patch.logo!.src)) {
        patch.photos = [patch.logo, ...patch.photos!]
      }
    }
    patch.categoryId = String(values.cat ?? company?.categoryId ?? 'technology') || 'technology'
    if (!patch.statusId) patch.statusId = company?.statusId ?? 'active'

    if (duplicate) {
      // Preserve fields not represented in the editable form without copying identity.
      Object.assign(patch, { contacts: duplicate.contacts, documents: duplicate.documents })
    }
    if (fieldDirty) { toast(t('fields.applyBeforeCompany'), 'warning'); return }
    const result = saveCompanyForm(patch, company ? { id: company.id, snapshot: initialCompany.current } : undefined)
    if (!result.ok) {
      const key = result.reason === 'stale' ? 'form.saveStale' : result.reason === 'denied' ? 'form.saveDenied' : result.reason === 'invalid' ? 'form.saveInvalid' : 'form.saveStorage'
      toast(t(key), 'error')
      return
    }
    toast((company ? t('form.updated') : t('form.created')).replace('{name}', result.company.name))
    onSaved?.(result.company)
    onClose()
    if (!company) navigate(`/companies/${result.company.id}`)
  }

  /* Non-blocking guard: warn when an active record already carries the same
     name + city pair (the same rule the importer uses for duplicates). */
  const duplicateOf = useMemo(() => {
    if (company) return null
    const nameDef = fieldDefs.find((d) => d.key === 'name')
    const cityDef = fieldDefs.find((d) => d.key === 'city')
    const nameVal = (nameDef ? asText(values[nameDef.id]) : '').trim().toLowerCase()
    const cityVal = (cityDef ? asText(values[cityDef.id]) : '').trim().toLowerCase()
    if (!nameVal) return null
    return companies.find((c) => !c.archived
      && c.name.trim().toLowerCase() === nameVal
      && (!cityVal || c.city.trim().toLowerCase() === cityVal)) ?? null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company, fieldDefs, values, companies])

  const requiredDefs = visible.filter((d) => d.required)
  const filled = requiredDefs.filter((d) => {
    const v = values[d.id]
    return v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)
  }).length
  const pct = requiredDefs.length ? Math.round((filled / requiredDefs.length) * 100) : 100

  const openNewField = () => guard('fields.create', () => {
    setEditingField(null)
    setEditorOpen(true)
  })

  const openEditField = (def: CustomFieldDef) => guard('fields.edit', () => {
    setEditingField(def)
    setEditorOpen(true)
  })

  const submitField = (draft: FieldDraft) => {
    guard(editingField ? 'fields.edit' : 'fields.create', () => {
      setFieldDraft((previous) => {
        if (!editingField) return [...previous, makeField(draft, previous)]
        return previous.map((d) => {
          if (d.id !== editingField.id) {
            if ((editingField.key === 'lat' || editingField.key === 'lng') && (d.key === 'lat' || d.key === 'lng')) return { ...d, formSectionId: draft.formSectionId }
            return d
          }
          const optionValues = Object.fromEntries(draft.options.filter((option) => d.optionValues?.[option]).map((option) => [option, d.optionValues![option]]))
          return { ...d, label: draft.label.trim(), type: draft.type,
            private: d.private || d.type === 'password' || draft.type === 'password' ? true : undefined,
            required: d.key === 'name' ? true : draft.required, formWidth: draft.formWidth,
            formSectionId: draft.formSectionId, help: draft.help.trim() || undefined,
            options: fieldTypeMeta(draft.type).choice ? draft.options : undefined,
            optionValues: Object.keys(optionValues).length ? optionValues : undefined }
        })
      })
    })
  }
  const deleteField = (def: CustomFieldDef) => guard('fields.remove', () => setFieldDraft((previous) => previous.filter((d) => d.id !== def.id)))
  const moveFieldDef = (id: string, delta: number) => guard('fields.edit', () => setFieldDraft((previous) => moveField(previous, id, delta)))
  const dragFieldDef = (id: string, target: string) => guard('fields.edit', () => setFieldDraft((previous) => moveFormField(previous, id, target)))
  const toggleFieldHidden = (id: string, hidden: boolean) => guard('fields.edit', () => setFieldDraft((previous) => previous.map((d) => d.id === id ? { ...d, hidden } : d)))
  const toggleFieldRequired = (id: string, required: boolean) => guard('fields.edit', () => setFieldDraft((previous) => previous.map((d) => d.id === id && d.key !== 'name' ? { ...d, required } : d)))
  const restoreFieldDefaults = () => guard('fields.edit', () => setFieldDraft((previous) => {
    const defaults = new Map(SEED_FIELD_DEFS.map((d, i) => [d.id, { field: d, index: i }]))
    return previous.map((d) => {
      const seed = defaults.get(d.id)?.field
      return { ...d, hidden: seed ? seed.hidden : d.hidden, required: seed ? seed.required : d.required, formLabel: undefined, formPlaceholder: undefined, formHelp: undefined, formWidth: undefined, formRows: undefined, formSectionId: undefined }
    }).sort((a, b) => (defaults.get(a.id)?.index ?? Infinity) - (defaults.get(b.id)?.index ?? Infinity))
  }))
  const applyFields = () => {
    const result = applyFieldDraft(fieldBaseline, fieldDraft)
    if (!result.ok) { toast(t(`fields.draftError.${result.reason}`), 'error'); return }
    setFieldDraft(result.fields)
    setFieldBaseline(result.fields)
    toast(t('fields.draftApplied'))
  }

  const saveOptions = (def: CustomFieldDef, options: string[]) => {
    /* Keep the stored ids of options that survive under the same name. */
    const optionValues: Record<string, string> = {}
    for (const opt of options) {
      if (def.optionValues?.[opt]) optionValues[opt] = def.optionValues[opt]
    }
    updateField(def.id, {
      options,
      optionValues: Object.keys(optionValues).length ? optionValues : undefined,
    })
  }

  const renderField = (def: CustomFieldDef) => {
    const manageable = MANAGEABLE(def.type)
    const choice = fieldTypeMeta(def.type).choice
    return (
      <Field
        key={def.id}
        label={displayFieldLabel(def, (key, fallback) => t(key, fallback), true)}
        required={formLayout.showRequired ? def.required : false}
        hint={formLayout.showHints ? (def.formHelp || (def.help ? t(`help.${def.key}`, def.help) : undefined)) : undefined}
        error={errors[def.id]}
        htmlFor={def.id}
      >
        <FieldControl
          def={def}
          useFormOverrides
          idPrefix=""
          value={values[def.id]}
          error={errors[def.id]}
          onChange={setValue(def.id)}
          onAddOption={!manageable && choice ? (option) => addOption(def.id, option) : undefined}
          onRemoveOption={!manageable && choice ? (option) => removeOption(def.id, option) : undefined}
          onManageOptions={manageable && canManageOptions ? () => setManagingField(def) : undefined}
          t={(key, fallback) => t(key, fallback)}
        />
      </Field>
    )
  }

  // Newly added fields start empty; their existence alone is not a company edit.
  const initialValues = initialDraft.current ? (JSON.parse(initialDraft.current) as { values: Draft }).values : {}
  const comparableValues = Object.fromEntries(Object.entries(values).filter(([id, value]) => id in initialValues || value !== null))
  const dirty = Boolean(initialDraft.current && JSON.stringify({ values: comparableValues, photos, primaryPhotoId }) !== initialDraft.current) || fieldDirty
  useEffect(() => {
    if (!open || !dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [open, dirty])

  const requestClose = () => {
    if (dirty && !window.confirm(t('form.discardDraft', 'Discard your unsaved company and field drafts? Option and category changes are saved separately.'))) return
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={requestClose}
      closeOnBackdrop={Boolean(company)}
      size={formLayout.columns >= 2 ? 'xl' : 'lg'}
      title={company ? t('form.editTitle').replace('{name}', company.name) : t('form.newTitle')}
      description={company ? t('form.editDesc') : t('form.newDesc')}
      footer={
        <>
          <span className="t-xs t-subtle" style={{ marginRight: 'auto' }}>
            <span className="t-num" style={{ color: 'var(--fg-muted)' }}>{pct}%</span> {t('form.progress')}
          </span>
          {/* Cancel behaves like the close button: a clean draft closes right away,
              an unsaved draft asks before discarding and can be kept by declining. */}
          <Button variant="ghost" onClick={requestClose}>{t('action.cancel')}</Button>
          <Button variant="primary" icon="check" onClick={submit} disabled={!asText(values[effectiveDefs.find((d) => d.key === 'name')?.id ?? '']).trim()}>
            {company ? t('action.saveChanges') : t('action.createCompany')}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="stack-4" noValidate>
        <div className="form-progress"><span style={{ width: `${pct}%` }} /></div>

        {duplicateOf && (
          <p className="banner" data-tone="warning" role="status">
            <Icon name="warning" size={14} /> {t('form.duplicateWarning', 'A record with this name and city already exists — {name}. Saving will create a duplicate.').replace('{name}', duplicateOf.name)}
          </p>
        )}

        {/* Adjustable field layout — controlled from Settings → Form layout */}
        <div
          className="form-grid-layout"
          data-cols={formLayout.columns}
          data-size={formLayout.fieldSize}
          data-spacing={formLayout.spacing}
          data-labels={formLayout.labelPosition}
        >
        {/* Category — always first, as before */}
        <div className="form-grid-item" data-span="all">
        <Field label={t('field.categoryId')} htmlFor="company-category" hint={t('help.categoryId')}>
          <div className="row" style={{ gap: 'var(--sp-2)' }}>
            <select
              id="company-category"
              className="select"
              style={{ flex: 1 }}
              value={String(values.cat ?? 'technology')}
              onChange={(e) => setValues((v) => ({ ...v, cat: e.target.value }))}
            >
              {categories.map((c) => <option key={c.id} value={c.id}>{categoryLabel(t, c)}</option>)}
            </select>
            {canManageCategories && (
              <Button type="button" variant="ghost" size="sm" icon="settings" onClick={() => setManagingCategories(true)}>
                {t('action.manageOptions', 'Manage options')}
              </Button>
            )}
          </div>
        </Field>
        </div>

        {/* Section headings share the same grid as the fields, so responsive column
            and sizing rules remain identical to the designer preview. */}
        {groupCompanyFormFields(ordered, formLayout.sections).filter((group) => group.fields.length).map((group) => (
          <Fragment key={group.section?.id ?? 'ungrouped'}>
          {formLayout.sections.length > 0 && <div className="company-form-section form-grid-item" data-span="all"><h3>{group.section ? companySectionTitle(group.section, lang) : t('designer.ungrouped')}</h3></div>}
        {group.fields.map((def) => {
          const wide = formFieldWide(def)
          return (
            <div key={def.id} className="form-grid-item stack-4" data-span={wide ? 'all' : undefined}>
              {renderField(def)}
              {def.key === 'lng' && (
                <>
                  <button
                    type="button"
                    className="coord-trigger"
                    onClick={() => setPickerOpen((v) => !v)}
                    aria-expanded={pickerOpen}
                  >
                    <Icon name="pin" size={14} />
                    <span style={{ flex: 1, textAlign: 'start' }}>
                      <span className="t-sm" style={{ fontWeight: 560, display: 'block', color: 'var(--fg)' }}>
                        {pickerOpen ? t('map.hidePicker') : t('map.chooseLocation')}
                      </span>
                      <span className="t-2xs t-subtle">
                        {asText(values[latDef?.id ?? '']) && asText(values[lngDef?.id ?? ''])
                          ? t('map.pinnedAt').replace('{lat}', Number(asText(values[latDef?.id ?? ''])).toFixed(6)).replace('{lng}', Number(asText(values[lngDef?.id ?? ''])).toFixed(6))
                          : t('map.pickerHint')}
                      </span>
                    </span>
                    <Icon name={pickerOpen ? 'chevronUp' : 'chevronDown'} size={14} style={{ color: 'var(--fg-subtle)' }} />
                  </button>
                  {pickerOpen && (
                    <ImageryPicker
                      lat={asText(values[latDef?.id ?? '']) ? Number(asText(values[latDef?.id ?? ''])) : null}
                      lng={asText(values[lngDef?.id ?? '']) ? Number(asText(values[lngDef?.id ?? ''])) : null}
                      onChange={(la, ln) => setValues((v) => ({
                        ...v,
                        ...(latDef ? { [latDef.id]: String(la) } : {}),
                        ...(lngDef ? { [lngDef.id]: String(ln) } : {}),
                      }))}
                    />
                  )}
                </>
              )}
            </div>
          )
        })}
          </Fragment>
        ))}
        </div>

        {/* Images & attachments — always present: logo + multi-image gallery */}
        <section className="media-section" aria-label={t('section.media', 'Images & attachments')}>
          <div className="media-section__head">
            <span className="media-section__icon"><Icon name="image" size={16} /></span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="media-section__title">{t('section.media', 'Images & attachments')}</div>
              <div className="t-xs t-subtle">{t('media.limitHint', 'Upload a logo and as many gallery images as you like. Replace or remove them at any time.')}</div>
            </div>
            <span className="badge badge--neutral t-num">{photos.length} / 12</span>
          </div>

          {logoDef && (
            <Field label={t('field.logo', 'Company logo')} htmlFor={logoDef.id}>
              <FieldControl
                def={logoDef}
                idPrefix=""
                value={values[logoDef.id]}
                onChange={setValue(logoDef.id)}
                t={(key, fallback) => t(key, fallback)}
              />
            </Field>
          )}

          <div className="stack-2">
            <span className="field__label">{t('media.gallery', 'Company images')}</span>
            <PhotoManager
              permission={company ? 'companies.edit' : 'companies.create'}
              photos={photos}
              onChange={setPhotos}
              name={asText(values['cf-name']) || t('form.company')}
              onPromote={logoDef ? (photo) => setValues((v) => ({ ...v, [logoDef.id]: { ...photo, caption: photo.caption || t('field.logo') } })) : undefined}
              primaryId={primaryPhotoId}
              onSetPrimary={(id) => setPrimaryPhotoId(id)}
              logoId={(() => {
                const current = logoDef ? values[logoDef.id] : null
                return current && typeof current === 'object' && !Array.isArray(current) ? (current as AttachedFile).src : undefined
              })()}
            />
          </div>
        </section>

        {editorOpen && (
          <FieldEditor
            open={editorOpen}
            onClose={() => setEditorOpen(false)}
            existing={fieldDraft}
            editing={editingField}
            onSubmit={submitField}
            onDelete={editingField ? () => deleteField(editingField) : undefined}
          />
        )}

        {managingCategories && <ManageCategoriesDialog onClose={() => setManagingCategories(false)} />}

        {managingField && (
          <ManageOptionsDialog
            def={managingField}
            onClose={() => setManagingField(null)}
            onSave={(options) => saveOptions(managingField, options)}
          />
        )}

        {removingField && (
          <Modal
            open
            onClose={() => setRemovingField(null)}
            title={t('fields.removeTitle')}
            description={t('fields.removeBody').replace('{name}', t(`field.${removingField.key}`, removingField.label))}
            footer={
              <>
                <Button variant="ghost" onClick={() => setRemovingField(null)}>{t('action.cancel')}</Button>
                <Button
                  variant="primary"
                  icon="trash"
                  onClick={() => {
                    deleteField(removingField)
                    setRemovingField(null)
                  }}
                >
                  {t('action.remove')}
                </Button>
              </>
            }
          >
            <p className="t-sm t-muted">{t('fields.removeNote')}</p>
          </Modal>
        )}

        {/* "Fields in this form" — the single unified manager for every field */}
        <FieldListBar
          defs={fieldDraft}
          dirty={fieldDirty}
          stale={fieldStale}
          onApply={applyFields}
          onDiscard={reloadFieldDraft}
          onRestore={restoreFieldDefaults}
          onDragMove={dragFieldDef}
          onToggleRequired={toggleFieldRequired}
          onAdd={openNewField}
          onEdit={openEditField}
          onRemove={(def) => setRemovingField(def)}
          onMove={moveFieldDef}
          onToggleHidden={toggleFieldHidden}
        />

        <p className="t-2xs t-subtle">{t('form.versionNote').replace('{v}', String(form.version))}</p>
      </form>
    </Modal>
  )
}
