import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { UserAvatar } from '../components/ProfilePhoto'
import { Button, Card, ConfirmDialog, PageHeader, useToast } from '../components/ui/primitives'
import { getSession, readAccounts, subscribeAccounts } from '../lib/auth'
import { adminHasPhoto, adminRemovePhoto, listReports, resolveReport, subscribeSocial } from '../lib/localSocial'
import { useT } from '../lib/i18n'

export function SocialAdmin() {
  const t = useT(), navigate = useNavigate(), toast = useToast()
  const [, setTick] = useState(0)
  const [remove, setRemove] = useState<{ id: string; name: string } | null>(null)
  useEffect(() => { const refresh = () => setTick((n) => n + 1); const a = subscribeSocial(refresh), b = subscribeAccounts(refresh); return () => { a(); b() } }, [])
  if (getSession()?.roleId !== 'admin') return <main className="page"><p role="alert">{t('users.adminOnly')}</p></main>
  const users = readAccounts()
  const reports = listReports()
  const name = (id: string) => users.find((u) => u.id === id)?.name ?? t('messages.unavailable')
  return <main className="page">
    <PageHeader eyebrow={t('nav.operations')} title={t('socialAdmin.title')} description={t('socialAdmin.description')} actions={<Button icon="users" onClick={() => navigate('/users')}>{t('nav.users')}</Button>} />
    <div className="social-admin-grid"><Card title={t('socialAdmin.reports')}>
      {!reports.length ? <p className="t-sm t-subtle">{t('socialAdmin.noReports')}</p> : <div className="social-admin-list">{reports.map((r) => <article className="social-report" key={r.id}>
        <div className="social-report-head"><strong>{name(r.reporter)}</strong><span className="t-xs t-subtle">{new Date(r.at).toLocaleString()} · {r.resolved ? t('socialAdmin.resolved') : t('socialAdmin.open')}</span></div>
        <p className="t-xs t-subtle">{t('socialAdmin.reportBetween', { from: name(r.from), to: name(r.to) })}</p>
        <p><strong>{t('messages.reason')}:</strong> {r.reason}</p><p className="social-report-body">{r.body || r.attachmentName || t('messages.noMessages')}</p>
        {r.attachmentName && r.body && <p className="t-xs t-subtle">{t('messages.attach')}: {r.attachmentName}</p>}
        {!r.resolved && <Button size="sm" icon="check" onClick={() => { const result = resolveReport(r.id); toast(result.ok ? t('socialAdmin.resolvedDone') : t('messages.storageError'), result.ok ? 'success' : 'error') }}>{t('socialAdmin.resolve')}</Button>}
      </article>)}</div>}
    </Card><Card title={t('socialAdmin.photos')}><p className="t-xs t-subtle">{t('socialAdmin.photoHelp')}</p><ul className="social-admin-list">{users.map((u) => <li key={u.id} className="social-admin-user"><UserAvatar userId={u.id} name={u.name} /><span>{u.name}</span><Button size="sm" variant="ghost" icon="trash" disabled={!adminHasPhoto(u.id)} onClick={() => setRemove({ id: u.id, name: u.name })}>{t('profile.deleteImage')}</Button></li>)}</ul></Card></div>
    <ConfirmDialog open={!!remove} onCancel={() => setRemove(null)} title={t('profile.deleteImage')} body={t('socialAdmin.removeConfirm', { name: remove?.name ?? '' })} confirmLabel={t('profile.deleteImage')} onConfirm={() => { if (!remove) return; const result = adminRemovePhoto(remove.id); toast(result.ok ? t('profile.deleted') : t('profile.storageError'), result.ok ? 'success' : 'error'); setRemove(null) }} />
  </main>
}
