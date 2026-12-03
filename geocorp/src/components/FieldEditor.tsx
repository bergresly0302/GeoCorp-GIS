import { useState } from 'react'
import { Button, Field, Modal, useToast } from './ui/primitives'
import { Icon } from './ui/Icon'
import { useI18n, useT } from '../lib/i18n'
import { useStore } from '../lib/store'
import {
  CUSTOM_FIELD_TYPES,
  displayFieldLabel,
  fieldTypeMeta,
  companySectionTitle,
  makeField,
  optionUsage,
  validateDraft,
  type CustomFieldDef,
  type CustomFieldType,
  type FieldDraft,
} from '../lib/customFields'

/* The type starts unselected so the picker shows its placeholder. */
type EditorDraft = Omit<FieldDraft, 'type'> & { type: CustomFieldType | '' }
const EMPTY: EditorDraft = { label: '', type: '', required: false, help: '', options: [] }

/**
 * The field editor, opened from the Add Company panel.
 *
 * Two jobs in one dialog:
 *  - **New field** — name it, pick one of the 20 supported types, mark it
 *    required, add help text, and (for choice types) type the first options.
 *  - **Edit field** — same form, prefilled. Label, type, required, help and
 *    options can all change; existing values are kept and re-validated
 *    under the new type.
 */
export function FieldEditor({
  open, onClose, existing, editing, onSubmit, onDelete,
}: {
  open: boolean
  onClose: () => void
  existing: CustomFieldDef[]
  /** Present when editing; absent when creating. */
  editing?: CustomFieldDef | null
  onSubmit: (draft: FieldDraft) => void
  onDelete?: () => void
}) {
  const { t, lang } = useI18n()
  const toast = useToast()
  const { formLayout, companies } = useStore()
  const [draft, setDraft] = useState<EditorDraft>(EMPTY)
  const [optionsText, setOptionsText] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [seededFor, setSeededFor] = useState<string | null>(null)

  /* Seed the form when the dialog opens for a different field. */
  const key = open ? editing?.id ?? 'new' : null
  if (key !== seededFor) {
    setSeededFor(key)
    setDraft(
      editing
        ? {
            label: editing.label,
            type: editing.type,
            required: Boolean(editing.required),
            help: editing.help ?? '',
            options: editing.options ?? [],
            formWidth: editing.formWidth,
            formSectionId: editing.formSectionId,
          }
        : EMPTY,
    )
    setOptionsText((editing?.options ?? []).join(', '))
    setErrors({})
    setConfirmDelete(false)
  }

  const meta = draft.type ? fieldTypeMeta(draft.type) : null
  const choice = Boolean(meta?.choice)

  const submit = () => {
    if (!draft.type) {
      setErrors({ type: t('fields.typeRequired') })
      toast(t('form.errors').replace('{n}', '1'), 'error')
      return
    }
    const options = choice
      ? Array.from(new Set(optionsText.split(',').map((o) => o.trim()).filter(Boolean)))
      : []
    const next = validateDraft({ ...draft, type: draft.type, options }, existing, editing?.id)
    setErrors(next)
    if (Object.keys(next).length) { toast(t('form.errors').replace('{n}', String(Object.keys(next).length)), 'error'); return }
    if (editing) {
      const removed = (editing.options ?? []).filter((option) => !options.some((nextOption) => nextOption.toLowerCase() === option.toLowerCase()))
      const used = removed.filter((option) => optionUsage(companies, editing, option) > 0)
      if (used.length && !window.confirm(t('fields.optionsInUse', { list: used.join(', ') }))) return
    }
    onSubmit({ ...draft, type: draft.type, options })
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title={editing ? t('fields.editTitle', { name: editing.label }) : t('fields.newTitle')}
      description={editing ? t('fields.editDesc') : t('fields.newDesc')}
      footer={
        <>
          {editing && !editing.builtin && onDelete && (
            <Button
              variant="ghost"
              icon="trash"
              onClick={() => {
                if (!confirmDelete) {
                  setConfirmDelete(true)
                  return
                }
                onDelete()
                onClose()
              }}
              style={confirmDelete ? { color: 'var(--danger)', borderColor: 'var(--danger)' } : undefined}
            >
              {confirmDelete ? t('fields.deleteConfirm') : t('fields.delete')}
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>{t('action.cancel')}</Button>
          <Button variant="primary" icon="check" onClick={submit}>
            {editing ? t('action.saveField') : t('action.addField')}
          </Button>
        </>
      }
    >
      <div className="stack-4">
        <Field label={t('field.formLabel')} required error={errors.label} htmlFor="fe-label">
          <input
            id="fe-label"
            className="input"
            autoFocus
            value={draft.label}
            placeholder={t('field.namePlaceholder')}
            onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit() } }}
          />
        </Field>

        <Field
          label={t('field.formType')}
          hint={meta?.hint}
          error={errors.type}
          htmlFor="fe-type"
        >
          <select
            id="fe-type"
            className="select"
            value={draft.type}
            onChange={(e) => setDraft((d) => ({ ...d, type: e.target.value as CustomFieldType }))}
          >
            <option value="">{t('fields.typePlaceholder')}</option>
            {CUSTOM_FIELD_TYPES.map((meta2) => (
              <option key={meta2.type} value={meta2.type}>{t(`fieldType.${meta2.type}`, meta2.label)} — {t(`fieldTypeHint.${meta2.type}`, meta2.hint)}</option>
            ))}
          </select>
        </Field>

        {choice && (
          <Field
            label={t('field.formOptions')}
            error={errors.options}
            hint={t('field.optionsHint')}
            htmlFor="fe-options"
          >
            <input
              id="fe-options"
              className="input"
              value={optionsText}
              placeholder={t('field.optionsPlaceholder')}
              onChange={(e) => setOptionsText(e.target.value)}
            />
          </Field>
        )}

        <Field label={t('field.formHelp')} hint={t('common.optional')} htmlFor="fe-help">
          <input
            id="fe-help"
            className="input"
            value={draft.help ?? ''}
            placeholder={t('field.helpPlaceholder')}
            onChange={(e) => setDraft((d) => ({ ...d, help: e.target.value }))}
          />
        </Field>

        <div className="form-grid-2">
          <Field label={t('designer.section')} htmlFor="fe-section">
            <select id="fe-section" className="select" value={formLayout.sections.some((section) => section.id === draft.formSectionId) ? draft.formSectionId : ''} onChange={(e) => setDraft((d) => ({ ...d, formSectionId: e.target.value || undefined }))}>
              <option value="">{t('designer.ungrouped')}</option>
              {formLayout.sections.map((section) => <option key={section.id} value={section.id}>{companySectionTitle(section, lang) || t('designer.untitled')}</option>)}
            </select>
          </Field>
          <Field label={t('designer.width')} htmlFor="fe-width">
            <select id="fe-width" className="select" value={draft.formWidth ?? 'auto'} onChange={(e) => setDraft((d) => ({ ...d, formWidth: e.target.value as CustomFieldDef['formWidth'] }))}>
              <option value="auto">{t('designer.widthAuto')}</option><option value="standard">{t('designer.widthStandard')}</option><option value="full">{t('designer.widthFull')}</option>
            </select>
          </Field>
        </div>

        <label className="checkbox">
          <input
            type="checkbox"
            checked={editing?.key === 'name' || Boolean(draft.required)}
            disabled={editing?.key === 'name'}
            onChange={(e) => setDraft((d) => ({ ...d, required: e.target.checked }))}
          />
          {t('field.formRequired')}
        </label>

        {draft.label.trim() && draft.type && meta && (
          <div className="field-preview">
            <span className="t-2xs t-subtle">{t('field.storageKey')}</span>
            <code>{makeField({ ...draft, type: draft.type, options: [] }, existing.filter((d) => d.id !== editing?.id)).key}</code>
            <span className="t-2xs t-subtle">·</span>
            <span className="t-2xs">{t(`fieldType.${meta.type}`, meta.label)}</span>
          </div>
        )}
      </div>
    </Modal>
  )
}

/**
 * "Fields in this form" — the collapsible manager at the foot of the panel.
 *
 * Lists every field definition (built-in and custom) in order, with
 * reorder (up/down), edit (including type change), hide/show and remove
 * per row, plus Add field. This is the single unified manager — there is
 * no separate custom-fields section.
 */
export function FieldListBar({
  defs, dirty, stale, onApply, onDiscard, onRestore, onDragMove, onToggleRequired, onAdd, onEdit, onRemove, onMove, onToggleHidden,
}: {
  defs: CustomFieldDef[]
  dirty: boolean
  stale: boolean
  onApply: () => void
  onDiscard: () => void
  onRestore: () => void
  onDragMove: (id: string, target: string) => void
  onToggleRequired: (id: string, required: boolean) => void
  onAdd: () => void
  onEdit: (def: CustomFieldDef) => void
  onRemove: (def: CustomFieldDef) => void
  onMove: (id: string, delta: number) => void
  onToggleHidden: (id: string, hidden: boolean) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [dragged, setDragged] = useState<string | null>(null)
  const customCount = defs.filter((d) => !d.builtin).length

  return (
    <div className="field-admin">
      <button
        type="button"
        className="field-admin__toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
        {t('fields.title')}
        {dirty && <span className="field-admin__tag" role="status">{t('designer.unsaved')}</span>}
        <span className="t-2xs">{t('fields.count', { n: defs.length, custom: customCount })}</span>
      </button>
      {open && (
        <div className="field-admin__body">
          <p className="field-admin__hint t-xs t-muted">{t('fields.draftHint')}</p>
          {stale && <div className="field-admin__hint banner" data-tone="warning" role="alert">{t('designer.stale')} <Button size="sm" variant="secondary" onClick={onDiscard}>{t('designer.reload')}</Button></div>}
          <ul className="field-admin__list" role="list">
            {defs.map((def, i) => {
              const name = displayFieldLabel(def, (key, fallback) => t(key, fallback))
              return (
                <li key={def.id} data-hidden={def.hidden ? '' : undefined}
                  draggable={!stale} onDragStart={() => setDragged(def.id)} onDragEnd={() => setDragged(null)}
                  onDragOver={(event) => { if (!stale && dragged) event.preventDefault() }}
                  onDrop={(event) => { event.preventDefault(); if (!stale && dragged) onDragMove(dragged, def.id); setDragged(null) }}
                  onKeyDown={(event) => { if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) { event.preventDefault(); onMove(def.id, event.key === 'ArrowUp' ? -1 : 1) } }}>
                  <span className="field-admin__name">
                    <Icon name="sort" size={13} />
                    <span className="t-truncate">{name}</span>
                    {def.builtin && <span className="field-admin__tag">{t('fields.builtIn')}</span>}
                    {def.hidden && <span className="field-admin__tag">{t('fields.hidden')}</span>}
                  </span>
                  <span className="field-admin__type">
                    {t(`fieldType.${def.type}`, fieldTypeMeta(def.type).label)}
                  </span>
                  <label className="field-admin__required"><input type="checkbox" checked={Boolean(def.required) || def.key === 'name'} disabled={def.key === 'name' || stale} onChange={(event) => onToggleRequired(def.id, event.target.checked)} aria-label={t('fields.requiredNamed', { name })} /><span>{t('common.required')}</span></label>
                  <span className="field-admin__actions">
                    <button
                      type="button"
                      aria-label={t('fields.moveUp', { name })}
                      disabled={stale || i === 0}
                      onClick={() => onMove(def.id, -1)}
                    >
                      <Icon name="chevronUp" size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label={t('fields.moveDown', { name })}
                      disabled={stale || i === defs.length - 1}
                      onClick={() => onMove(def.id, 1)}
                    >
                      <Icon name="chevronDown" size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label={t('fields.edit', { name })}
                      disabled={stale}
                      onClick={() => onEdit(def)}
                    >
                      <Icon name="edit" size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label={t(def.hidden ? 'fields.show' : 'fields.hide', { name })}
                      disabled={stale || def.key === 'name'}
                      title={def.key === 'name' ? t('designer.nameRequired') : undefined}
                      onClick={() => onToggleHidden(def.id, !def.hidden)}
                    >
                      <Icon name={def.hidden ? 'eyeOff' : 'eye'} size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label={t('fields.remove', { name })}
                      disabled={stale || def.key === 'name'}
                      title={def.key === 'name' ? t('designer.nameRequired') : undefined}
                      onClick={() => onRemove(def)}
                    >
                      <Icon name="trash" size={13} />
                    </button>
                  </span>
                </li>
              )
            })}
          </ul>
          <div className="field-admin__foot">
            <Button type="button" variant="ghost" size="sm" icon="plus" disabled={stale} onClick={onAdd}>{t('fields.add')}</Button>
            <Button type="button" variant="ghost" size="sm" disabled={stale} onClick={onRestore}>{t('designer.restore')}</Button>
            <span className="spacer" />
            <Button type="button" variant="secondary" size="sm" disabled={!dirty && !stale} onClick={onDiscard}>{t('designer.discard')}</Button>
            <Button type="button" variant="primary" size="sm" disabled={!dirty || stale} onClick={onApply}>{t('designer.apply')}</Button>
          </div>
        </div>
      )}
    </div>
  )
}
