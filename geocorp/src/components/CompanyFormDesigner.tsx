import { Fragment, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Button, Card, Field, IconButton, useToast } from './ui/primitives'
import { Icon } from './ui/Icon'
import { FieldControl } from './FieldControl'
import { useStore } from '../lib/store'
import { useI18n } from '../lib/i18n'
import { displayFieldLabel, fieldTypeMeta, formFieldWide, groupCompanyFormFields, companySectionTitle, mergeFieldDesign, moveFormField, SEED_FIELD_DEFS, type CustomFieldDef, type CompanyFormSection } from '../lib/customFields'

/** A draft editor for the actual company field definitions, not the separate form catalogue. */
export function CompanyFormDesigner() {
  const { fieldDefs, formLayout, setFormLayout, applyFieldDesign, can } = useStore()
  const { t, lang } = useI18n()
  const toast = useToast()
  const [draft, setDraft] = useState<CustomFieldDef[]>(() => fieldDefs.map((d) => ({ ...d })))
  const [sections, setSections] = useState<CompanyFormSection[]>(() => formLayout.sections.map((section) => ({ ...section })))
  const snapshot = (defs: CustomFieldDef[], groups: CompanyFormSection[]) => JSON.stringify({ defs, groups })
  const [baseline, setBaseline] = useState(() => snapshot(fieldDefs, formLayout.sections))
  const [selectedId, setSelectedId] = useState(() => fieldDefs.find((d) => d.key !== 'logo' && d.key !== 'photos')?.id ?? '')
  const [dragged, setDragged] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const pointerDrag = useRef<{ id: string; x: number; y: number; active: boolean; target: string | null } | null>(null)
  const editable = can('fields.edit')
  const stale = baseline !== snapshot(fieldDefs, formLayout.sections)
  const dirty = snapshot(draft, sections) !== baseline
  const invalidSections = sections.some((section) => !section.titleEn.trim() && !section.titleAr.trim())
  const fields = draft.filter((d) => d.key !== 'logo' && d.key !== 'photos')
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  const selected = fields.find((d) => d.id === selectedId)
  const label = (d: CustomFieldDef) => displayFieldLabel(d, (key, fallback) => t(key, fallback), true)
  const patch = (id: string, update: Partial<CustomFieldDef>) => setDraft((prev) => prev.map((d) => d.id === id ? { ...d, ...update } : d))
  const reload = () => {
    setDraft(fieldDefs.map((d) => ({ ...d })))
    setSections(formLayout.sections.map((section) => ({ ...section })))
    setBaseline(snapshot(fieldDefs, formLayout.sections))
  }
  const move = (id: string, toId: string) => setDraft((prev) => {
    const source = prev.find((d) => d.id === id)
    const target = prev.find((d) => d.id === toId)
    if (!source || !target) return prev
    const next = moveFormField(prev, id, toId)
    if (source.formSectionId === target.formSectionId) return next
    return next.map((d) => d.id === id || ((source.key === 'lat' || source.key === 'lng') && (d.key === 'lat' || d.key === 'lng'))
      ? { ...d, formSectionId: target.formSectionId } : d)
  })
  const changeSection = (def: CustomFieldDef, sectionId: string) => setDraft((prev) => prev.map((d) =>
    d.id === def.id || ((def.key === 'lat' || def.key === 'lng') && (d.key === 'lat' || d.key === 'lng'))
      ? { ...d, formSectionId: sectionId || undefined } : d))
  const addSection = () => {
    const n = sections.length + 1
    setSections((prev) => [...prev, { id: `section-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`, titleEn: `Section ${n}`, titleAr: `القسم ${n}` }])
  }
  const moveSection = (index: number, delta: number) => setSections((prev) => {
    const target = index + delta
    if (target < 0 || target >= prev.length) return prev
    const next = [...prev]; [next[index], next[target]] = [next[target], next[index]]
    return next
  })
  const removeSection = (id: string) => {
    if (!window.confirm(t('designer.removeSectionConfirm'))) return
    setSections((prev) => prev.filter((section) => section.id !== id))
    setDraft((prev) => prev.map((d) => d.formSectionId === id ? { ...d, formSectionId: undefined } : d))
  }
  // Pointer capture allows the same drag handle to work with mouse, pen and touch.
  const startCanvasDrag = (event: ReactPointerEvent<HTMLButtonElement>, id: string) => {
    if (!editable || event.button !== 0) return
    setSelectedId(id)
    pointerDrag.current = { id, x: event.clientX, y: event.clientY, active: false, target: null }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const updateCanvasDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = pointerDrag.current
    if (!drag) return
    if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return
    drag.active = true
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-designer-field]')?.dataset.designerField ?? null
    drag.target = target
    setDragged(drag.id)
    setDropTarget(target && target !== drag.id ? target : null)
  }
  const endCanvasDrag = (cancelled = false) => {
    const drag = pointerDrag.current
    if (!cancelled && editable && drag?.active && drag.target && drag.target !== drag.id) move(drag.id, drag.target)
    pointerDrag.current = null
    setDragged(null)
    setDropTarget(null)
  }
  const restore = () => {
    // Restore presentation defaults only. Keep field membership, options and saved record data.
    const defaults = new Map(SEED_FIELD_DEFS.map((d) => [d.id, d]))
    const reset = draft.map((d) => {
      const original = defaults.get(d.id)
      return { ...d, formLabel: undefined, formPlaceholder: undefined, formHelp: undefined, formWidth: undefined, formRows: undefined, formSectionId: undefined,
        hidden: original ? original.hidden : d.hidden, required: original ? original.required : d.required }
    })
    const order = new Map(SEED_FIELD_DEFS.map((d, i) => [d.id, i]))
    setSections([])
    setDraft(reset.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity)))
  }
  const save = () => {
    if (!editable || stale || invalidSections) return
    applyFieldDesign(draft)
    setFormLayout({ fieldOrder: 'builder', sections })
    // Use the same merge as the store, including property order and normalization,
    // so the just-saved draft does not look stale after a successful apply.
    const next = mergeFieldDesign(fieldDefs, draft)
    setDraft(next)
    setBaseline(snapshot(next, sections))
    toast(t('designer.saved'))
  }

  return (
    <Card title={t('designer.title')}>
      <div className="designer stack-4">
        <div className="designer__intro">
          <div><p className="t-sm t-muted">{t('designer.description')}</p><p className="t-xs t-subtle">{t('designer.scope')}</p></div>
          <span className="designer__status" role="status">{dirty ? t('designer.unsaved') : t('designer.upToDate')}</span>
        </div>
        {!editable && <p className="banner" data-tone="warning">{t('designer.permission')}</p>}
        {stale && <div className="banner" data-tone="warning" role="alert">{t('designer.stale')} <Button size="sm" variant="secondary" onClick={reload}>{t('designer.reload')}</Button></div>}
        <section className="designer__sections" aria-label={t('designer.sections')}>
          <div className="designer__sections-head"><div><strong>{t('designer.sections')}</strong><p className="t-xs t-subtle">{t('designer.sectionsHint')}</p></div><Button size="sm" variant="secondary" icon="plus" disabled={!editable} onClick={addSection}>{t('designer.addSection')}</Button></div>
          {sections.map((section, i) => <div className="designer__section-row" key={section.id}>
            <div className="designer__section-inputs">
              <Field label={t('designer.sectionEnglish')} htmlFor={`section-en-${section.id}`}><input id={`section-en-${section.id}`} className="input" dir="ltr" style={{ textAlign: 'left' }} value={section.titleEn} disabled={!editable} onChange={(e) => setSections((prev) => prev.map((s) => s.id === section.id ? { ...s, titleEn: e.target.value } : s))} /></Field>
              <Field label={t('designer.sectionArabic')} htmlFor={`section-ar-${section.id}`}><input id={`section-ar-${section.id}`} className="input" dir="rtl" value={section.titleAr} disabled={!editable} onChange={(e) => setSections((prev) => prev.map((s) => s.id === section.id ? { ...s, titleAr: e.target.value } : s))} /></Field>
            </div>
            <div className="designer__section-actions">
              <IconButton name="chevronUp" label={t('designer.moveSectionUp', { name: companySectionTitle(section, lang) || t('designer.untitled') })} disabled={!editable || i === 0} onClick={() => moveSection(i, -1)} />
              <IconButton name="chevronDown" label={t('designer.moveSectionDown', { name: companySectionTitle(section, lang) || t('designer.untitled') })} disabled={!editable || i === sections.length - 1} onClick={() => moveSection(i, 1)} />
              <IconButton name="trash" label={t('designer.removeSection', { name: companySectionTitle(section, lang) || t('designer.untitled') })} disabled={!editable} onClick={() => removeSection(section.id)} />
            </div>
          </div>)}
          {invalidSections && <p className="t-xs" role="alert" style={{ color: 'var(--danger)' }}>{t('designer.sectionRequired')}</p>}
        </section>
        <div className="designer__workspace">
          <section className="designer__preview" aria-label={t('settings.preview')}>
            <div className="designer__heading"><strong>{t('designer.canvas')}</strong><span className="t-xs t-subtle">{t('designer.canvasHint')}</span></div>
            <div className="designer__preview-fields">
              <div className="form-grid-layout" data-cols={formLayout.columns} data-size={formLayout.fieldSize} data-spacing={formLayout.spacing} data-labels={formLayout.labelPosition}>
                <div className="form-grid-item designer__fixed" data-span="all" aria-hidden="true"><Field label={t('field.categoryId')}><select className="select" disabled><option>{t('field.selectOption')}</option></select></Field></div>
                {groupCompanyFormFields(fields.filter((d) => !d.hidden), sections).map((group) => (
                  <Fragment key={group.section?.id ?? 'ungrouped'}>
                    {sections.length > 0 && <div className="company-form-section form-grid-item" data-span="all"><h3>{group.section ? companySectionTitle(group.section, lang) : t('designer.ungrouped')}</h3></div>}
                    {group.fields.map((d, i, visibleFields) => (
                  <div key={d.id} className="form-grid-item designer__tile" data-span={formFieldWide(d) ? 'all' : undefined} data-designer-field={d.id} data-selected={selectedId === d.id || undefined} data-dragging={dragged === d.id || undefined} data-drop={dropTarget === d.id || undefined}>
                    <div className="designer__tile-toolbar">
                      <button type="button" className="designer__handle" aria-label={t('designer.dragField', { name: label(d) })} title={t('designer.dragHint')} disabled={!editable}
                        onPointerDown={(e) => startCanvasDrag(e, d.id)} onPointerMove={updateCanvasDrag} onPointerUp={() => endCanvasDrag()} onPointerCancel={() => endCanvasDrag(true)}><Icon name="sort" size={15} /></button>
                      <button type="button" className="designer__tile-name" onClick={() => setSelectedId(d.id)} aria-pressed={selectedId === d.id}>{label(d)}</button>
                      <IconButton name="chevronUp" size={13} label={t('fields.moveUp', { name: label(d) })} disabled={!editable || i === 0} onClick={() => move(d.id, visibleFields[i - 1].id)} />
                      <IconButton name="chevronDown" size={13} label={t('fields.moveDown', { name: label(d) })} disabled={!editable || i === visibleFields.length - 1} onClick={() => move(d.id, visibleFields[i + 1].id)} />
                    </div>
                    <div className="designer__tile-body">
                      <fieldset disabled aria-hidden="true" className="designer__mock"><Field label={label(d)} required={formLayout.showRequired && d.required} hint={formLayout.showHints ? (d.formHelp || (d.help ? t(`help.${d.key}`, d.help) : undefined)) : undefined}><FieldControl def={d} useFormOverrides idPrefix="design-preview" value={null} onChange={() => {}} t={(key, fallback) => t(key, fallback)} /></Field></fieldset>
                      <button type="button" className="designer__tile-overlay" onClick={() => setSelectedId(d.id)} aria-label={t('designer.selectNamed', { name: label(d) })} aria-pressed={selectedId === d.id} />
                    </div>
                  </div>
                    ))}
                  </Fragment>
                ))}
              </div>
            </div>
          </section>
          <section className="designer__inspector" aria-label={t('designer.properties')}>
            <div className="designer__heading"><strong>{t('designer.properties')}</strong><span className="t-xs t-subtle">{selected ? label(selected) : t('designer.selectField')}</span></div>
            {selected && <fieldset className="designer__fieldset stack-3" disabled={!editable}>
              <Field label={t('designer.label')} hint={t('designer.overrideHint')} htmlFor="designer-label"><input id="designer-label" className="input" value={selected.formLabel ?? ''} placeholder={t(`field.${selected.key}`, selected.label)} onChange={(e) => patch(selected.id, { formLabel: e.target.value || undefined })} /></Field>
              <Field label={t('designer.placeholder')} htmlFor="designer-placeholder"><input id="designer-placeholder" className="input" value={selected.formPlaceholder ?? ''} placeholder={selected.placeholder ? t(`ph.${selected.key}`, selected.placeholder) : ''} onChange={(e) => patch(selected.id, { formPlaceholder: e.target.value || undefined })} /></Field>
              <Field label={t('designer.help')} htmlFor="designer-help"><textarea id="designer-help" className="textarea" rows={2} value={selected.formHelp ?? ''} placeholder={selected.help ? t(`help.${selected.key}`, selected.help) : ''} onChange={(e) => patch(selected.id, { formHelp: e.target.value || undefined })} /></Field>
              <Field label={t('designer.section')} htmlFor="designer-section"><select id="designer-section" className="select" value={sections.some((s) => s.id === selected.formSectionId) ? selected.formSectionId : ''} onChange={(e) => changeSection(selected, e.target.value)}><option value="">{t('designer.ungrouped')}</option>{sections.map((section) => <option key={section.id} value={section.id}>{companySectionTitle(section, lang) || t('designer.untitled')}</option>)}</select></Field>
              <Field label={t('designer.width')} htmlFor="designer-width"><select id="designer-width" className="select" value={selected.formWidth ?? 'auto'} onChange={(e) => patch(selected.id, { formWidth: e.target.value as CustomFieldDef['formWidth'] })}><option value="auto">{t('designer.widthAuto')}</option><option value="standard">{t('designer.widthStandard')}</option><option value="full">{t('designer.widthFull')}</option></select></Field>
              {selected.type === 'long_text' && <Field label={t('designer.height')} htmlFor="designer-rows"><select id="designer-rows" className="select" value={selected.formRows ?? ''} onChange={(e) => patch(selected.id, { formRows: e.target.value ? Number(e.target.value) : undefined })}><option value="">{t('designer.heightAuto')}</option>{[2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{t('designer.heightRows', { n })}</option>)}</select></Field>}
              <label className="checkbox"><input type="checkbox" checked={!selected.hidden} disabled={selected.key === 'name'} onChange={(e) => { const hidden = !e.target.checked; if (selected.key === 'lat' || selected.key === 'lng') setDraft((prev) => prev.map((d) => d.key === 'lat' || d.key === 'lng' ? { ...d, hidden } : d)); else patch(selected.id, { hidden }) }} />{t('designer.visible')}</label>
              <label className="checkbox"><input type="checkbox" checked={Boolean(selected.required)} disabled={selected.key === 'name'} onChange={(e) => patch(selected.id, { required: e.target.checked })} />{t('common.required')}</label>
              {selected.key === 'name' && <p className="t-xs t-subtle">{t('designer.nameRequired')}</p>}
              {(selected.key === 'lat' || selected.key === 'lng') && <p className="t-xs t-subtle">{t('designer.coordinatePair')}</p>}
            </fieldset>}
          </section>
        </div>
          <details className="designer__list" aria-label={t('designer.fields')}>
            <summary className="designer__heading"><strong>{t('designer.allFields')}</strong><span className="t-xs t-subtle">{t('designer.hiddenHint')}</span></summary>
            <ol className="designer__rows">
              {fields.map((d, i) => (
                <li key={d.id} className="designer__row" data-selected={selectedId === d.id || undefined} data-hidden={d.hidden || undefined}
                  draggable={editable} onDragStart={() => setDragged(d.id)} onDragEnd={() => setDragged(null)}
                  onDragOver={(e) => { if (editable) e.preventDefault() }}
                  onDrop={(e) => { e.preventDefault(); if (editable && dragged) move(dragged, d.id); setDragged(null) }}>
                  <Icon name="sort" size={14} />
                  <button type="button" className="designer__select" onClick={() => setSelectedId(d.id)} aria-pressed={selectedId === d.id}>
                    <span>{label(d)}</span><small>{d.hidden ? t('fields.hidden') : t(`fieldType.${d.type}`, fieldTypeMeta(d.type).label)}</small>
                  </button>
                  <IconButton name="chevronUp" size={13} label={t('fields.moveUp', { name: label(d) })} disabled={!editable || i === 0} onClick={() => move(d.id, fields[i - 1].id)} />
                  <IconButton name="chevronDown" size={13} label={t('fields.moveDown', { name: label(d) })} disabled={!editable || i === fields.length - 1} onClick={() => move(d.id, fields[i + 1].id)} />
                </li>
              ))}
            </ol>
          </details>
        <div className="designer__actions">
          <Button variant="ghost" disabled={!editable} onClick={restore}>{t('designer.restore')}</Button>
          <span className="spacer" />
          <Button variant="secondary" disabled={!dirty} onClick={reload}>{t('designer.discard')}</Button>
          <Button variant="primary" icon="check" disabled={!editable || !dirty || stale || invalidSections} onClick={save}>{t('designer.apply')}</Button>
        </div>
      </div>
    </Card>
  )
}
