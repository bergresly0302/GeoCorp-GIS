import { Fragment, useEffect, useMemo, useState } from 'react'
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
  fieldTypeMeta,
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
 * Add / edit company panel — one unified flat list.
 *
 * Every visible field renders in definition order as a plain list (no
 * section headers). "Fields in this form" at the foot is the single
 * manager for all fields — built-in and custom alike: add, edit (including
 * type change), remove, reorder and hide. Everything is generated from one
 * ordered definition list, so a change here appears on the record, in the
 * details panel and in exports without any other change. Selection options
 * are managed through the Manage options dialog.
 *
 * Images & attachments always render as their own clearly-labelled block
 * (logo + multi-image gallery), independent of the field list — hiding or
 * removing the gallery/logo definitions can never make uploads disappear.
 */
export function CompanyForm({
  open, company, onClose, onSaved,
}: {
  open: boolean
  company: Company | null
  onClose: () => void
  onSaved?: (company: Company) => void
}) {
  const {
    categories, createCompany, updateCompany, fieldDefs, can, companies,
    addField, updateField, removeField, reorderField, setFieldHidden, addOption, removeOption,
    formLayout,
  } = useStore()
  const { form } = useStore()
  const toast = useToast()
  const guard = useGuardedAction()
  const { t, lang } = useI18n()
  const navigate = useNavigate()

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

  useEffect(() => {
    if (!open) return
    setErrors({})
    setPhotos(company?.photos ?? [])
    setPrimaryPhotoId(company?.primaryPhotoId ?? null)
    setPickerOpen(false)
    const seed: Draft = {}
    for (const def of fieldDefs) seed[def.id] = company ? readField(company, def) : null
    seed.cat = company?.categoryId ?? 'technology'
    setValues(seed)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, company])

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

  const visible = useMemo(() => fieldDefs.filter((d) => !d.hidden), [fieldDefs])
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
        (a.formLabel || t(`field.${a.key}`, a.label)).localeCompare(b.formLabel || t(`field.${b.key}`, b.label), undefined, { sensitivity: 'base' }))
    }
    return list
  }, [visible, formLayout.fieldOrder, t])
  const logoDef = fieldDefs.find((d) => d.key === 'logo')
  const latDef = fieldDefs.find((d) => d.key === 'lat')
  const lngDef = fieldDefs.find((d) => d.key === 'lng')
  const canManageOptions = can('fields.edit')

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const next: Record<string, string> = {}
    for (const def of visible) {
      const message = validateValue(def, values[def.id], (key, fallback) => t(key, fallback), (def.formLabel || t(`field.${def.key}`, def.label)))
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
      photos,
      primaryPhotoId: primaryPhotoId && photos.some((p) => p.id === primaryPhotoId) ? primaryPhotoId : photos[0]?.id ?? null,
      customFields: { ...(company?.customFields ?? {}) },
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

    if (company) {
      updateCompany(company.id, patch)
      toast(t('form.updated').replace('{name}', String(patch.name ?? company.name)))
      onSaved?.({ ...company, ...patch } as Company)
      onClose()
    } else {
      const created = createCompany(patch)
      toast(t('form.created').replace('{name}', created.name))
      onSaved?.(created)
      onClose()
      navigate(`/companies/${created.id}`)
    }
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
    if (editingField) {
      updateField(editingField.id, {
        label: draft.label.trim(),
        type: draft.type,
        required: draft.required,
        help: draft.help.trim() || undefined,
        options: fieldTypeMeta(draft.type).choice ? draft.options : undefined,
      })
      toast(t('fields.updated').replace('{name}', draft.label.trim()))
    } else {
      const created = addField(draft)
      toast(t('fields.added').replace('{name}', created.label))
    }
  }

  const deleteField = (def: CustomFieldDef) => {
    guard('fields.remove', () => {
      removeField(def.id)
      toast(t('fields.removed').replace('{name}', def.label))
    })
  }

  const moveFieldDef = (id: string, delta: number) => {
    guard('fields.edit', () => reorderField(id, delta))
  }

  const toggleFieldHidden = (id: string, hidden: boolean) => {
    guard('fields.edit', () => setFieldHidden(id, hidden))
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
        label={def.formLabel || t(`field.${def.key}`, def.label)}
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

  return (
    <Modal
      open={open}
      onClose={onClose}
      size={formLayout.columns >= 2 ? 'xl' : 'lg'}
      title={company ? t('form.editTitle').replace('{name}', company.name) : t('form.newTitle')}
      description={company ? t('form.editDesc') : t('form.newDesc')}
      footer={
        <>
          <span className="t-xs t-subtle" style={{ marginRight: 'auto' }}>
            <span className="t-num" style={{ color: 'var(--fg-muted)' }}>{pct}%</span> {t('form.progress')}
          </span>
          <Button variant="ghost" onClick={onClose}>{t('action.cancel')}</Button>
          <Button variant="primary" icon="check" onClick={submit}>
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
              <div className="t-xs t-subtle">{t('media.hint', 'Upload a company logo and as many images as you need. Replace or delete any of them at any time.')}</div>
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
            existing={fieldDefs}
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
          defs={fieldDefs}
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
