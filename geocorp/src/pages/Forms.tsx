import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge, Button, Card, ConfirmDialog, Modal, PageHeader, Tabs, useToast } from '../components/ui/primitives'
import { Icon } from '../components/ui/Icon'
import { FormDefinitionPreview } from '../components/FormDefinitionPreview'
import { useStore } from '../lib/store'
import { fieldTypeMeta } from '../lib/fieldTypes'
import { relative } from '../lib/format'
import { useGuardedAction } from '../components/ui/PermissionGate'
import { useT } from '../lib/i18n'
import type { FormDef } from '../lib/types'
import type { FormVersionSnapshot } from '../lib/formVersions'

export function Forms() {
  const navigate = useNavigate()
  const toast = useToast()
  const t = useT()
  const guard = useGuardedAction()
  const { form, formVersions, restoreFormVersion } = useStore()
  const [tab, setTab] = useState<'library' | 'versions' | 'fields'>('library')
  const [versionsOpen, setVersionsOpen] = useState(false)
  const [preview, setPreview] = useState<FormDef | null>(null)
  const [restore, setRestore] = useState<FormVersionSnapshot | null>(null)
  const fields = form.fields.filter((f) => !f.archived)
  const archived = form.fields.filter((f) => f.archived)
  const snapshots: FormVersionSnapshot[] = formVersions ? [...formVersions] : []
  if (!snapshots.some((entry) => entry.form.version === form.version)) {
    snapshots.push({ form, actor: '', recordedAt: form.updatedAt, action: 'baseline' })
  }
  const versions = snapshots.sort((a, b) => b.form.version - a.form.version)
  const note = (entry: FormVersionSnapshot) => entry.action === 'restored'
    ? t('forms.localRestoredFrom', { version: entry.restoredFrom ?? '?' }, 'Restored from v{version}')
    : entry.action === 'baseline'
      ? t('forms.localBaseline', 'Current definition when local history began; earlier history is unavailable.')
      : t('forms.localPublished', 'Published on this device')
  const performRestore = () => guard('forms.publish', () => {
    if (!restore) return
    const result = restoreFormVersion(restore.form.version)
    if (!result.ok) { toast(t(`forms.versionError.${result.reason}`, 'Could not save this form version.'), 'error'); return }
    setRestore(null)
    toast(t('forms.restoredAsNew', { old: restore.form.version, next: result.form.version }, 'Version {old} restored as new version {next}.'))
  })
  const edit = () => guard('forms.edit', () => navigate('/form-builder'))

  return <main className="page">
    <PageHeader eyebrow={t('nav.build')} title={t('nav.forms')} description={t('forms.localDescription', 'View and version the local company form definition. The company editor uses separate field settings; publishing here does not change those settings.')}
      actions={<><Button variant="secondary" icon="history" onClick={() => setVersionsOpen(true)}>{t('forms.versionHistory')}</Button><Button variant="primary" icon="edit" onClick={edit}>{t('forms.openBuilder')}</Button></>} />
    {formVersions === null && <p role="alert">{t('forms.historyUnreadable', 'Local version history is unreadable. It has not been overwritten; publishing and restoration are unavailable.')}</p>}
    <div className="grid-dash-3">
      <Card title={t('forms.companyRegistration')} footer={<div className="row-between"><span className="t-xs t-subtle">{t('forms.updated', { when: relative(form.updatedAt) })}</span><Button size="sm" variant="secondary" iconRight="arrowRight" onClick={edit}>{t('action.edit')}</Button></div>}>
        <div className="row" style={{ gap: 'var(--sp-3)', marginBottom: 'var(--sp-4)' }}><span className="company-card__mark" style={{ background: 'color-mix(in oklab, var(--accent) 16%, transparent)', color: 'var(--accent)' }}><Icon name="list" size={15} /></span>
          <div><div className="t-sm" style={{ fontWeight: 600 }}>v{form.version} · {t(`forms.${form.status}`, form.status)}</div><div className="t-xs t-subtle">{t('forms.fieldSectionCount', { fields: fields.length, sections: form.sections.length })}</div></div>
        </div>
        <div className="stack-2">{form.sections.slice(0, 4).map((s) => <div key={s.id} className="row-between t-xs"><span className="t-muted t-truncate">{t(`formSection.${s.id}`, s.title)}</span><span className="t-num t-subtle">{form.fields.filter((f) => f.sectionId === s.id && !f.archived).length}</span></div>)}</div>
      </Card>
      <Card title={t('forms.fieldCatalogue')}><div className="row-between" style={{ marginBottom: 'var(--sp-4)' }}><span className="t-xs t-subtle">{t('forms.activeTypes')}</span><Badge tone="accent">{fields.length}</Badge></div>
        <div className="field-chip-wrap">{Array.from(new Set(fields.map((f) => f.type))).map((type) => <span key={type} className="field-pill"><Icon name={fieldTypeMeta(type).icon} size={11} />{t(`fieldType.${type}`, fieldTypeMeta(type).label)}</span>)}</div>
        <div className="divider" style={{ margin: 'var(--sp-4) 0' }} /><div className="row-between t-xs"><span className="t-subtle">{t('forms.archivedFields')}</span><span className="t-num">{archived.length}</span></div>
      </Card>
      <Card title={t('forms.localHistoryTitle', 'Local history')}><p className="t-xs t-muted">{t('forms.localHistoryHelp', 'History starts with the current definition when a new version is saved. It is stored in this browser, can be cleared, and does not include earlier versions.')}</p>
        <p className="t-xs t-muted" style={{ marginTop: 'var(--sp-3)' }}>{t('forms.submissionsUnavailable', 'Submission and rejection counts are not tracked in this demo.')}</p>
      </Card>
    </div>
    <Card flush>
      <div style={{ padding: 'var(--sp-4) var(--sp-5) 0' }}><Tabs value={tab} onChange={setTab} items={[
        { value: 'library', label: t('forms.allForms'), count: 1 }, { value: 'versions', label: t('forms.versions'), count: versions.length }, { value: 'fields', label: t('forms.fieldCatalogue'), count: form.fields.length },
      ]} /></div>
      {tab === 'library' && <div className="table-wrap"><table className="table"><thead><tr><th>{t('forms.form')}</th><th>{t('common.status')}</th><th>{t('forms.version')}</th><th className="num">{t('forms.fields')}</th><th>{t('forms.updatedCol')}</th><th>{t('common.actions')}</th></tr></thead><tbody>
        <tr><td style={{ fontWeight: 550 }}>{form.name}</td><td><Badge tone={form.status === 'published' ? 'success' : 'warning'} dot>{t(`forms.${form.status}`, form.status)}</Badge></td><td className="t-num t-muted">v{form.version}</td><td className="num t-num t-muted">{fields.length}</td><td className="t-xs t-muted">{relative(form.updatedAt)}</td><td><div className="row"><Button size="sm" variant="secondary" icon="eye" onClick={() => setPreview(form)}>{t('action.preview')}</Button><Button size="sm" variant="ghost" icon="edit" onClick={edit}>{t('action.edit')}</Button></div></td></tr>
      </tbody></table></div>}
      {tab === 'versions' && <div className="table-wrap"><table className="table"><thead><tr><th>{t('forms.version')}</th><th>{t('forms.author')}</th><th>{t('forms.changes')}</th><th>{t('forms.publishedCol')}</th><th>{t('common.actions')}</th></tr></thead><tbody>{versions.map((entry) => {
        const active = entry.form.version === form.version
        return <tr key={entry.form.version}><td><span className="row" style={{ gap: 7 }}><span className="t-num" style={{ fontWeight: 620 }}>v{entry.form.version}</span>{active && <Badge tone="success">{t('forms.live')}</Badge>}</span></td>
          <td className="t-muted">{entry.actor || t('forms.unknownActor', 'Unknown')}</td><td className="t-muted">{note(entry)}</td><td className="t-xs t-muted">{relative(entry.recordedAt)}</td>
          <td><div className="row"><Button size="sm" variant="secondary" aria-label={t('forms.previewVersion', { version: entry.form.version }, 'Preview version {version}')} onClick={() => setPreview(entry.form)}>{t('action.preview')}</Button>
            <Button size="sm" variant="ghost" disabled={active || formVersions === null} aria-label={t('forms.restoreVersion', { version: entry.form.version }, 'Restore version {version}')} onClick={() => guard('forms.publish', () => setRestore(entry))}>{active ? t('forms.current') : t('forms.rollBack')}</Button></div></td></tr>
      })}</tbody></table></div>}
      {tab === 'fields' && <div className="table-wrap"><table className="table"><thead><tr><th>{t('forms.field')}</th><th>{t('forms.key')}</th><th>{t('forms.type')}</th><th>{t('forms.section')}</th><th>{t('forms.required')}</th></tr></thead><tbody>{form.fields.map((f) => <tr key={f.id}><td style={{ fontWeight: 540 }}>{f.label}{f.archived && <Badge tone="neutral" className="ml-2">{t('forms.archived')}</Badge>}</td><td><code className="t-xs t-muted">{f.key}</code></td><td className="t-muted t-xs">{t(`fieldType.${f.type}`, fieldTypeMeta(f.type).label)}</td><td className="t-muted t-xs">{form.sections.find((s) => s.id === f.sectionId)?.title ?? '—'}</td><td>{f.required ? <Badge tone="danger">{t('forms.required')}</Badge> : <span className="t-subtle t-xs">{t('forms.optional')}</span>}</td></tr>)}</tbody></table></div>}
    </Card>
    <Modal open={versionsOpen} onClose={() => setVersionsOpen(false)} title={t('forms.versionHistory')} description={t('forms.localHistoryHelp', 'History starts with the current definition when a new version is saved. It is stored in this browser, can be cleared, and does not include earlier versions.')}
      footer={<><Button variant="secondary" onClick={() => { setVersionsOpen(false); setTab('versions') }}>{t('forms.viewVersions', 'View versions')}</Button><Button variant="ghost" onClick={() => setVersionsOpen(false)}>{t('action.close')}</Button></>}>
      <div className="stack-3">{versions.map((entry) => <div key={entry.form.version} className="row-between" style={{ padding: 'var(--sp-3)', borderRadius: 'var(--r-sm)', background: 'var(--bg-raised)' }}><div><div className="t-sm" style={{ fontWeight: 600 }}>v{entry.form.version} {entry.form.version === form.version && <Badge tone="success">{t('forms.live')}</Badge>}</div><div className="t-xs t-subtle">{note(entry)}</div></div><span className="t-xs t-subtle">{relative(entry.recordedAt)}</span></div>)}</div>
    </Modal>
    <Modal open={Boolean(preview)} onClose={() => setPreview(null)} size="lg" title={t('forms.definitionPreview', 'Form definition preview')} description={t('forms.previewScope', 'This is a schematic preview of the saved definition; it does not submit data or reflect the separate company editor configuration.')}
      footer={<Button variant="ghost" onClick={() => setPreview(null)}>{t('action.close')}</Button>}>
      {preview && <FormDefinitionPreview form={preview} />}
    </Modal>
    {restore && <ConfirmDialog open tone="primary" title={t('forms.restoreConfirmTitle', { version: restore.form.version }, 'Restore version {version}?')}
      body={t('forms.restoreConfirmBody', 'This creates a new local version from the selected snapshot. Existing company records and the separate company-field configuration are not changed.')}
      confirmLabel={t('forms.rollBack')} onCancel={() => setRestore(null)} onConfirm={performRestore} />}
  </main>
}
