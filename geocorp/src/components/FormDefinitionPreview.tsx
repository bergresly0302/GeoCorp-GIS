import { Badge, Field } from './ui/primitives'
import { Icon } from './ui/Icon'
import { useT } from '../lib/i18n'
import { seedForm } from '../lib/seed'
import type { FieldType, FormDef } from '../lib/types'

/** Schematic definition preview only; it never saves or submits record data. */
export function FormDefinitionPreview({ form, device = 'desktop' }: { form: FormDef; device?: 'desktop' | 'tablet' | 'mobile' }) {
  const t = useT()
  return <div className="preview-frame" data-device={device}>
    <div className="preview-frame__head"><Icon name="building" size={15} style={{ color: 'var(--accent)' }} />
      <span className="t-sm" style={{ fontWeight: 600 }}>{form.name}</span><span className="spacer" /><Badge tone="neutral">v{form.version}</Badge>
    </div>
    <div className="preview-frame__body">{form.sections.map((section) => {
      const fields = form.fields.filter((field) => !field.archived && field.sectionId === section.id)
      if (!fields.length) return null
      const seedSection = seedForm.sections.find((item) => item.id === section.id)
      const sectionTitle = seedSection?.title === section.title ? t(`formSection.${section.id}`, section.title) : section.title
      return <div key={section.id} className="stack-4"><div className="form-section-label">{sectionTitle}</div><div className="form-grid-2">
        {fields.map((field) => {
          const seeded = seedForm.fields.find((item) => item.id === field.id)
          const label = seeded?.label === field.label ? t(`field.seed.${field.key}`, field.label) : field.label
          return <Field key={field.id} label={label} required={field.required} hint={field.help} style={field.type === 'long_text' ? { gridColumn: '1 / -1' } : undefined}>
            <PreviewControl type={field.type} options={field.options} />
          </Field>
        })}
      </div></div>
    })}</div>
  </div>
}
function PreviewControl({ type, options }: { type: FieldType; options?: string[] }) {
  const t = useT()
  switch (type) {
    case 'long_text': return <textarea className="textarea" rows={2} placeholder={t('formBuilder.typeHere', 'Type here…')} />
    case 'select': return <select className="select" defaultValue=""><option value="" disabled>{t('formBuilder.select', 'Select…')}</option>{options?.map((o) => <option key={o}>{o}</option>)}</select>
    case 'boolean': return <div className="row"><span className="toggle" data-preview="true" /></div>
    case 'date': return <input className="input" type="date" />
    case 'integer': case 'decimal': case 'currency': case 'percentage': return <input className="input" inputMode="numeric" placeholder="0" />
    case 'image': case 'file': return <div className="dropzone"><Icon name="upload" size={16} /><span className="t-xs t-subtle">{t('formBuilder.dropFile')}</span></div>
    case 'coordinates': return <div className="input-group"><input className="input" placeholder={t('formBuilder.latitude')} /><input className="input" placeholder={t('formBuilder.longitude')} /></div>
    case 'rating': return <div className="row" style={{ gap: 3 }}>{[1, 2, 3, 4, 5].map((n) => <Icon key={n} name="target" size={15} style={{ color: 'var(--fg-subtle)' }} />)}</div>
    default: return <input className="input" placeholder={t('formBuilder.typeHere', 'Type here…')} />
  }
}
