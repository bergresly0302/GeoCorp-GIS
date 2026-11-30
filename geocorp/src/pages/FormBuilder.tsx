import { useMemo, useState } from 'react'
import clsx from 'clsx'
import {
  Badge, Button, EmptyState, Field, IconButton, Menu, Modal, PageHeader,
  Segmented, ToggleRow, useDebounced, useToast,
} from '../components/ui/primitives'
import { Icon } from '../components/ui/Icon'
import { FormDefinitionPreview } from '../components/FormDefinitionPreview'
import { useStore } from '../lib/store'
import { fieldGroups, fieldTypeMeta, fieldTypes } from '../lib/fieldTypes'
import { relative } from '../lib/format'
import type { FieldDef, FieldType, FormDef } from '../lib/types'
import { useGuardedAction } from '../components/ui/PermissionGate'
import { useT, useI18n } from '../lib/i18n'
import { fieldTypeLabel, fieldTypeDescription, FIELD_GROUP_AR } from '../lib/fieldTypes'

export function FormBuilder() {
  const t = useT()
  const { lang } = useI18n()
  const toast = useToast()
  const guard = useGuardedAction()
  const { form, publishForm } = useStore()
  const [draft, setDraft] = useState<FormDef>(form)
  const [activeSection, setActiveSection] = useState<string>(form.sections[0]?.id ?? '')
  const [selectedField, setSelectedField] = useState<string | null>(null)
  const [libraryQuery, setLibraryQuery] = useState('')
  const q = useDebounced(libraryQuery, 150)
  const [activeGroup, setActiveGroup] = useState<string>('All')
  const [preview, setPreview] = useState(false)
  const [publishOpen, setPublishOpen] = useState(false)
  const [device, setDevice] = useState<'desktop' | 'tablet' | 'mobile'>('desktop')

  const dirty = JSON.stringify(draft) !== JSON.stringify(form)

  const filteredTypes = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return fieldTypes.filter(
      (f) =>
        (activeGroup === 'All' || f.group === activeGroup) &&
        (!needle || `${f.label} ${f.group} ${f.description} ${fieldTypeLabel(f, lang)} ${fieldTypeDescription(f, lang)} ${FIELD_GROUP_AR[f.group] ?? ''}`.toLowerCase().includes(needle)),
    )
  }, [q, activeGroup, lang])

  const fields = draft.fields.filter((f) => !f.archived)
  const sectionFields = fields.filter((f) => f.sectionId === activeSection)
  const editing = draft.fields.find((f) => f.id === selectedField) ?? null
  const required = fields.filter((f) => f.required).length

  const updateField = (id: string, patch: Partial<FieldDef>) =>
    setDraft((d) => ({ ...d, fields: d.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)) }))

  const addField = (type: FieldType) => {
    const meta = fieldTypeMeta(type)
    const id = `f-${Date.now()}`
    const next: FieldDef = {
      id,
      key: `${type}_${fields.length + 1}`,
      label: meta.label,
      type,
      required: false,
      sectionId: activeSection,
      options: ['select', 'multiselect', 'radio', 'checkbox_group'].includes(type) ? ['Option 1', 'Option 2'] : undefined,
    }
    setDraft((d) => ({ ...d, fields: [...d.fields, next] }))
    setSelectedField(id)
    toast(t('fb.fieldAdded', { field: fieldTypeLabel(meta, lang), section: draft.sections.find((s) => s.id === activeSection)?.title ?? '' }))
  }

  const removeField = (id: string) => {
    setDraft((d) => ({ ...d, fields: d.fields.filter((f) => f.id !== id) }))
    if (selectedField === id) setSelectedField(null)
    toast(t('fb.fieldRemoved'), 'warning')
  }

  const moveField = (id: string, dir: -1 | 1) => {
    setDraft((d) => {
      const all = [...d.fields]
      const idx = all.findIndex((f) => f.id === id)
      const target = idx + dir
      if (idx < 0 || target < 0 || target >= all.length) return d
      ;[all[idx], all[target]] = [all[target], all[idx]]
      return { ...d, fields: all }
    })
  }

  const addSection = () => {
    const id = `sec-${Date.now()}`
    setDraft((d) => ({ ...d, sections: [...d.sections, { id, title: `Section ${d.sections.length + 1}` }] }))
    setActiveSection(id)
    toast(t('fb.sectionAdded'))
  }

  const publish = () => guard('forms.publish', () => {
    const result = publishForm(draft)
    if (!result.ok) {
      toast(t(`forms.versionError.${result.reason}`, 'Could not save this form version.'), 'error')
      return
    }
    setDraft(result.form)
    toast(t('fb.publishedToast', { v: result.form.version }))
    setPublishOpen(false)
  })

  return (
    <main className="page builder-page" style={{ maxWidth: '100%' }}>
      <PageHeader
        eyebrow={t('nav.build')}
        title={t('fb.title')}
        description={t('fb.description', { name: form.name, fields: fields.length, sections: draft.sections.length })}
        actions={
          <>
            <Badge tone={draft.status === 'published' ? 'success' : 'warning'} dot>
              {`v${draft.version} · ${t(`forms.${draft.status}`, draft.status)}`}
            </Badge>
            <Button variant="secondary" icon="eye" onClick={() => setPreview(true)}>{t('action.preview')}</Button>
            <Button variant="secondary" icon="backup" onClick={() => { setDraft(form); toast(t('fb.reverted'), 'info') }}>
              {t('fb.revert')}
            </Button>
            <Button variant="primary" icon="check" onClick={() => guard('forms.publish', () => setPublishOpen(true))}>{t('fb.publish')}</Button>
          </>
        }
      />

      <p className="t-sm t-muted" role="note">{t('forms.localDescription', 'View and version the local company form definition. The company editor uses separate field settings; publishing here does not change those settings.')}</p>
      {dirty && (
        <div className="banner" data-tone="info">
          <Icon name="edit" size={15} />
          <div style={{ flex: 1 }}>
            <strong>{t('fb.unpublished')}</strong> {t('fb.unpublishedBody', { v: draft.version + 1 })}
          </div>
          <Button size="sm" variant="primary" onClick={() => guard('forms.publish', () => setPublishOpen(true))}>{t('fb.publishNow')}</Button>
        </div>
      )}

      <div className="builder">
        {/* ------------------------------ Library ------------------------------ */}
        <aside className="builder__panel">
          <div className="builder__panel-head">
            <span className="t-xs" style={{ fontWeight: 620, textTransform: 'uppercase', letterSpacing: '0.07em' }}>{t('fb.fieldLibrary')}</span>
            <Badge tone="neutral">{fieldTypes.length}</Badge>
          </div>
          <div style={{ padding: 'var(--sp-3) var(--sp-4)' }}>
            <div className="search-field">
              <Icon name="search" size={13} />
              <input value={libraryQuery} onChange={(e) => setLibraryQuery(e.target.value)} placeholder={t('fb.findType')} aria-label={t('fb.searchTypes')} />
            </div>
          </div>
          <div className="chip-scroll">
            {[t('fb.all'), ...fieldGroups].map((g) => (
              <button key={g} className="chip" data-active={activeGroup === g} onClick={() => setActiveGroup(g)}>
                {g === t('fb.all') ? g : (lang === 'ar' ? FIELD_GROUP_AR[g] ?? g : g)}
              </button>
            ))}
          </div>
          <div className="builder__library">
            {filteredTypes.length === 0 ? (
              <div style={{ padding: 'var(--sp-5)' }}>
                <EmptyState icon="search" title={t('fb.noMatch')} text={t('fb.noMatchText')} />
              </div>
            ) : (
              filteredTypes.map((f) => (
                <button key={f.type} className="field-type" onClick={() => addField(f.type)} title={f.description}>
                  <span className="field-type__icon"><Icon name={f.icon} size={14} /></span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span className="t-sm" style={{ fontWeight: 540, display: 'block' }}>{t(`fieldType.${f.type}`, f.label)}</span>
                    <span className="t-2xs t-muted t-truncate" style={{ display: 'block' }}>{lang === 'ar' ? FIELD_GROUP_AR[f.group] ?? f.group : f.group}</span>
                  </span>
                  <span className="field-type__add" aria-hidden="true"><Icon name="plus" size={13} /></span>
                </button>
              ))
            )}
          </div>
        </aside>

        {/* ------------------------------ Canvas ------------------------------- */}
        <div className="builder__canvas">
          <div className="builder__canvas-head">
            <div className="row" style={{ gap: 'var(--sp-3)', overflowX: 'auto' }}>
              {draft.sections.map((s) => (
                <button
                  key={s.id}
                  className="section-tab"
                  data-active={activeSection === s.id}
                  onClick={() => setActiveSection(s.id)}
                >
                  {t(`formSection.${s.id}`, s.title)}
                  <span className="t-2xs t-subtle">{fields.filter((f) => f.sectionId === s.id).length}</span>
                </button>
              ))}
              <button className="section-tab section-tab--add" onClick={addSection} aria-label={t('fb.addSection')}>
                <Icon name="plus" size={13} /> {t('fb.section')}
              </button>
            </div>
          </div>

          <div className="builder__sheet">
            <div className="builder__sheet-head">
              <div>
                <div className="t-h3">{(() => { const s = draft.sections.find((x) => x.id === activeSection); return s ? t(`formSection.${s.id}`, s.title) : t('fb.section') })()}</div>
                <div className="t-xs t-subtle" style={{ marginTop: 2 }}>
                  {(() => { const s = draft.sections.find((x) => x.id === activeSection); return s ? t(`formSectionHint.${s.id}`, s.hint ?? '') : t('fb.dragHint') })()}
                </div>
              </div>
              <Badge tone="neutral">{t('fb.fieldCount', { n: sectionFields.length })}</Badge>
            </div>

            {sectionFields.length === 0 ? (
              <EmptyState
                icon="plus"
                title={t('fb.emptySection')}
                text={t('fb.emptySectionText')}
              />
            ) : (
              <div className="builder__fields">
                {sectionFields.map((f) => {
                  const meta = fieldTypeMeta(f.type)
                  return (
                    <div
                      key={f.id}
                      className={clsx('builder-field', selectedField === f.id && 'is-selected')}
                      onClick={() => setSelectedField(f.id)}
                    >
                      <span className="builder-field__grip" aria-hidden="true">
                        <Icon name="sort" size={13} />
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="row" style={{ gap: 7, flexWrap: 'wrap' }}>
                          <span className="t-sm" style={{ fontWeight: 560 }}>{t(`field.seed.${f.key}`, f.label)}</span>
                          {f.required && <span style={{ color: 'var(--danger)', fontSize: 'var(--fs-sm)' }}>*</span>}
                          <span className="badge badge--neutral" style={{ fontSize: 9 }}>{t(`fieldType.${f.type}`, fieldTypeLabel(meta, lang))}</span>
                        </div>
                        <div className="t-2xs t-subtle" style={{ marginTop: 2 }}>
                          {t('forms.key')}: <code style={{ color: 'var(--fg-muted)' }}>{f.key}</code>
                          {f.help ? ` · ${f.help}` : ''}
                        </div>
                      </div>
                      <div className="builder-field__actions">
                        <IconButton name="chevronUp" label={t('action.moveUp')} size={13} onClick={(e) => { e.stopPropagation(); moveField(f.id, -1) }} />
                        <IconButton name="chevronDown" label={t('action.moveDown')} size={13} onClick={(e) => { e.stopPropagation(); moveField(f.id, 1) }} />
                        <Menu
                          trigger={(p) => (
                            <IconButton
                              name="more"
                              label={t('fb.fieldActions', { name: t(`field.seed.${f.key}`, f.label) })}
                              size={13}
                              {...p}
                              onClick={(e) => { e.stopPropagation(); p.onClick() }}
                            />
                          )}
                        >
                          {(close) => (
                            <>
                              <button className="menu__item" onClick={() => { close(); updateField(f.id, { required: !f.required }); toast(f.required ? t('fb.setOptional') : t('fb.setRequired')) }}>
                                <Icon name={f.required ? 'x' : 'check'} size={14} />
                                {f.required ? t('fb.makeOptional') : t('fb.makeRequired')}
                              </button>
                              <button className="menu__item" onClick={() => { close(); updateField(f.id, { archived: true }); setSelectedField(null); toast(t('fb.archived'), 'warning') }}>
                                <Icon name="archive" size={14} /> {t('fb.archiveField')}
                              </button>
                              <button className="menu__item menu__item--danger" onClick={() => { close(); removeField(f.id) }}>
                                <Icon name="trash" size={14} /> {t('fb.deleteField')}
                              </button>
                            </>
                          )}
                        </Menu>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            <div className="builder__sheet-foot">
              <Button variant="secondary" icon="plus" onClick={() => guard('fields.create', () => setSelectedField(null))}>{t('action.addField')}</Button>
              <span className="t-xs t-subtle">{t('fb.localChanges')}</span>
            </div>
          </div>
        </div>

        {/* ----------------------------- Inspector ----------------------------- */}
        <aside className="builder__panel builder__panel--right">
          {editing ? (
            <>
              <div className="builder__panel-head">
                <span className="t-xs" style={{ fontWeight: 620, textTransform: 'uppercase', letterSpacing: '0.07em' }}>{t('fb.fieldSettings')}</span>
                <IconButton name="x" label={t('fb.closeSettings')} size={13} onClick={() => setSelectedField(null)} />
              </div>
              <div className="builder__inspector stack-4">
                <div className="row" style={{ gap: 8 }}>
                  <span className="field-type__icon" style={{ width: 30, height: 30 }}><Icon name={fieldTypeMeta(editing.type).icon} size={14} /></span>
                  <div>
                    <div className="t-sm" style={{ fontWeight: 600 }}>{t(`fieldType.${editing.type}`, fieldTypeLabel(fieldTypeMeta(editing.type), lang))}</div>
                    <div className="t-2xs t-subtle">{t(`fieldTypeHint.${editing.type}`, fieldTypeDescription(fieldTypeMeta(editing.type), lang))}</div>
                  </div>
                </div>
                <Field label={t('fb.label')} required htmlFor="bf-label">
                  <input id="bf-label" className="input" value={editing.label} onChange={(e) => updateField(editing.id, { label: e.target.value })} />
                </Field>
                <Field label={t('fb.fieldKey')} hint={t('fb.fieldKeyHint')} htmlFor="bf-key">
                  <input id="bf-key" className="input" value={editing.key} onChange={(e) => updateField(editing.id, { key: e.target.value.replace(/\s+/g, '_').toLowerCase() })} />
                </Field>
                <Field label={t('fb.helpText')} htmlFor="bf-help">
                  <textarea id="bf-help" className="textarea" rows={2} value={editing.help ?? ''} onChange={(e) => updateField(editing.id, { help: e.target.value })} />
                </Field>
                <Field label={t('forms.section')} htmlFor="bf-section">
                  <select id="bf-section" className="select" value={editing.sectionId} onChange={(e) => updateField(editing.id, { sectionId: e.target.value })}>
                    {draft.sections.map((s) => <option key={s.id} value={s.id}>{t(`formSection.${s.id}`, s.title)}</option>)}
                  </select>
                </Field>
                {editing.options && (
                  <Field label={t('fb.options')} hint={t('fb.optionsHint')}>
                    <textarea
                      className="textarea"
                      rows={4}
                      value={editing.options.join('\n')}
                      onChange={(e) => updateField(editing.id, { options: e.target.value.split('\n').filter(Boolean) })}
                    />
                  </Field>
                )}
                <div className="divider" />
                <ToggleRow title={t('forms.required')} description={t('fb.requiredDesc')} checked={editing.required} onChange={(v) => updateField(editing.id, { required: v })} />
                <p className="t-xs t-subtle">{t('fb.unsupportedSettings', 'Read-only, export, validation and submission settings are not implemented for these definitions.')}</p>
              </div>
            </>
          ) : (
            <>
              <div className="builder__panel-head">
                <span className="t-xs" style={{ fontWeight: 620, textTransform: 'uppercase', letterSpacing: '0.07em' }}>{t('fb.formSettings')}</span>
              </div>
              <div className="builder__inspector stack-4">
                <Field label={t('fb.formName')} htmlFor="bf-name">
                  <input id="bf-name" className="input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                </Field>
                <div className="row-between">
                  <span className="t-xs t-subtle">{t('forms.version')}</span>
                  <span className="t-sm t-num" style={{ fontWeight: 600 }}>v{draft.version}</span>
                </div>
                <div className="row-between">
                  <span className="t-xs t-subtle">{t('fb.lastPublished')}</span>
                  <span className="t-xs">{relative(draft.updatedAt)}</span>
                </div>
                <div className="row-between">
                  <span className="t-xs t-subtle">{t('fb.requiredFields')}</span>
                  <span className="t-sm t-num" style={{ fontWeight: 600 }}>{required}/{fields.length}</span>
                </div>
                <div className="divider" />
                <p className="t-xs t-subtle">{t('fb.unsupportedSettings', 'Read-only, export, validation and submission settings are not implemented for these definitions.')}</p>
                <div className="divider" />
                <div className="stack-2">
                  <span className="t-2xs t-subtle">{t('fb.archivedFields')} ({draft.fields.filter((f) => f.archived).length})</span>
                  {draft.fields.filter((f) => f.archived).map((f) => (
                    <div key={f.id} className="row-between" style={{ padding: '5px 8px', borderRadius: 6, background: 'var(--bg-raised)' }}>
                      <span className="t-xs t-muted t-truncate">{t(`field.seed.${f.key}`, f.label)}</span>
                      <button className="t-2xs" style={{ color: 'var(--accent)', background: 'none' }} onClick={() => updateField(f.id, { archived: false })}>{t('fb.restore')}</button>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </aside>
      </div>

      {/* ------------------------------- Preview ------------------------------- */}
      <Modal
        open={preview}
        onClose={() => setPreview(false)}
        size="lg"
        title={t('fb.previewTitle', { name: draft.name })}
        description={t('fb.previewDesc')}
        footer={
          <>
            <Segmented
              ariaLabel={t('fb.previewDevice')}
              value={device}
              onChange={setDevice}
              options={[
                { value: 'desktop', label: t('fb.desktop') },
                { value: 'tablet', label: t('fb.tablet') },
                { value: 'mobile', label: t('fb.mobile') },
              ]}
            />
            <span className="spacer" />
            <Button variant="ghost" onClick={() => setPreview(false)}>{t('formBuilder.close')}</Button>
            <Button variant="primary" icon="check" onClick={() => guard('forms.publish', () => { setPreview(false); setPublishOpen(true) })}>{t('fb.publish')}</Button>
          </>
        }
      >
        <FormDefinitionPreview form={draft} device={device} />
      </Modal>

      <Modal
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        title={t('fb.publishTitle', { v: draft.version + 1 })}
        description={t('fb.publishDesc')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPublishOpen(false)}>{t('formBuilder.cancel')}</Button>
            <Button variant="primary" icon="check" onClick={publish}>{t('fb.publishVersion', { v: draft.version + 1 })}</Button>
          </>
        }
      >
        <div className="stack-3">
          {[
            t('fb.summaryFields', { fields: fields.length, required }),
            t('fb.summarySections', { sections: draft.sections.length, archived: draft.fields.filter((f) => f.archived).length }),
            t('fb.rollbackNote'),
          ].map((line) => (
            <div key={line} className="row t-sm t-muted" style={{ gap: 8 }}>
              <Icon name="check" size={13} style={{ color: 'var(--success)' }} /> {line}
            </div>
          ))}
        </div>
      </Modal>
    </main>
  )
}
