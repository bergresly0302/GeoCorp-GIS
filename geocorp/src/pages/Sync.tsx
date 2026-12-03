import { useMemo, useState } from 'react'
import { Badge, Button, Card, ConfirmDialog, EmptyState, PageHeader, useToast } from '../components/ui/primitives'
import { Icon } from '../components/ui/Icon'
import { useStore } from '../lib/store'
import { dateTime, relative } from '../lib/format'
import { useGuardedAction } from '../components/ui/PermissionGate'
import { useT } from '../lib/i18n'
import { SyncSummary } from '../components/SyncSummary'
import { useSyncStatus } from '../lib/syncEngine'
import { dismissAllSyncConflicts, useSyncConflicts, type SyncConflict } from '../lib/syncConflicts'
import type { Company } from '../lib/types'

/** Fields compared when showing what differs between two versions of a record. */
const COMPARED: (keyof Company)[] = ['name', 'categoryId', 'statusId', 'country', 'region', 'city', 'address', 'lat', 'lng', 'phone', 'email', 'website',
  'employees', 'revenue', 'description', 'summary', 'governorate', 'port', 'ipAddress', 'username', 'importance', 'type', 'note', 'number', 'serialNumber', 'registerCode', 'archived']

function display(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (Array.isArray(value)) return value.join(', ')
  return String(value)
}

function differences(current: Company | undefined, other: Company): { key: string; current: string; other: string }[] {
  const rows: { key: string; current: string; other: string }[] = []
  for (const key of COMPARED) {
    const a = display(current?.[key]), b = display(other[key])
    if (a !== b) rows.push({ key, current: a, other: b })
  }
  const customKeys = new Set([...Object.keys(current?.customFields ?? {}), ...Object.keys(other.customFields ?? {})])
  for (const key of customKeys) {
    const a = display(current?.customFields?.[key]), b = display(other.customFields?.[key])
    if (a !== b) rows.push({ key, current: a, other: b })
  }
  const photosA = current?.photos?.length ?? 0, photosB = other.photos?.length ?? 0
  if (photosA !== photosB) rows.push({ key: 'photos', current: String(photosA), other: String(photosB) })
  return rows
}

export function Sync() {
  const t = useT()
  const toast = useToast()
  const guard = useGuardedAction()
  const { companies, resolveSyncConflict, syncNow, syncing } = useStore()
  const status = useSyncStatus()
  const conflicts = useSyncConflicts()
  const [open, setOpen] = useState<string | null>(null)
  const [confirmAll, setConfirmAll] = useState(false)
  const [restoring, setRestoring] = useState<SyncConflict | null>(null)
  const byId = useMemo(() => new Map(companies.map((company) => [company.id, company])), [companies])
  const ordered = useMemo(() => [...conflicts].reverse(), [conflicts])

  const restore = (conflict: SyncConflict) => {
    if (resolveSyncConflict(conflict.id, 'restore')) toast(t('syncx.restored', { name: conflict.name }))
    else toast(t('syncx.restoreFailed'), 'error')
    setRestoring(null)
  }
  const dismiss = (conflict: SyncConflict) => {
    if (resolveSyncConflict(conflict.id, 'dismiss')) toast(t('syncx.dismissed'), 'info')
    else toast(t('syncx.dismissFailed'), 'error')
  }

  return (
    <main className="page">
      <PageHeader
        eyebrow={t('nav.operations')}
        title={t('nav.sync')}
        description={t('syncx.pageDescription')}
        actions={<Button variant="primary" icon="sync" loading={syncing} onClick={() => { void syncNow() }}>{t('sync.syncNow')}</Button>}
      />

      <div className="stack-4">
      <Card title={t('syncx.statusTitle')}><SyncSummary /></Card>

      <div className="grid-2">
        <Card title={t('syncx.devicesTitle')} flush>
          {status.clients.length === 0 ? (
            <EmptyState icon="wifi" title={t('syncx.noDevicesTitle')} text={t('syncx.noDevicesText')} />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>{t('syncx.device')}</th><th>{t('syncx.lastSeen')}</th></tr></thead>
                <tbody>
                  {status.clients.map((client) => (
                    <tr key={client.id}>
                      <td>
                        <span className="row" style={{ gap: 'var(--sp-2)' }}>
                          <Icon name={client.label.includes('Android') || client.label.includes('iOS') ? 'smartphone' : 'monitor'} size={14} />
                          <span style={{ fontWeight: 550 }}>{client.label || t('syncx.unknownDevice')}</span>
                          {client.self && <Badge tone="accent">{t('sync.thisDevice')}</Badge>}
                        </span>
                      </td>
                      <td className="t-xs t-muted">{client.self ? t('syncx.now') : relative(new Date(client.lastSeen).toISOString())}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title={t('syncx.howTitle')}>
          <div className="stack-2 t-sm">
            {status.mode === 'browser' ? (
              <>
                <p style={{ margin: 0 }}>{t('syncx.howBrowser1')}</p>
                <p style={{ margin: 0 }}>{t('syncx.howBrowser2')}</p>
              </>
            ) : (
              <>
                <p style={{ margin: 0 }}>{t('syncx.howVolume1')}</p>
                <p style={{ margin: 0 }}>{t('syncx.howVolume2')}</p>
              </>
            )}
            <p className="t-xs t-muted" style={{ margin: 0 }}>{t('syncx.howLimits')}</p>
          </div>
        </Card>
      </div>

      <Card
        title={t('syncx.conflictsTitle')}
        actions={conflicts.length > 0 ? <Button size="sm" variant="ghost" onClick={() => guard('sync.manage', () => setConfirmAll(true))}>{t('syncx.dismissAll')}</Button> : undefined}
        flush
      >
        {ordered.length === 0 ? (
          <EmptyState icon="check" title={t('syncx.noConflictsTitle')} text={t('syncx.noConflictsText')} />
        ) : (
          <ul className="sync-conflicts">
            {ordered.map((conflict) => {
              const current = byId.get(conflict.recordId)
              const rows = differences(current, conflict.discarded)
              const expanded = open === conflict.id
              return (
                <li key={conflict.id} className="sync-conflict">
                  <div className="row-between" style={{ gap: 'var(--sp-3)', flexWrap: 'wrap' }}>
                    <div className="stack-1" style={{ minWidth: 0 }}>
                      <span style={{ fontWeight: 600 }}>{conflict.name}</span>
                      <span className="t-xs t-subtle">
                        {t('syncx.conflictLine', { when: dateTime(conflict.at), kept: conflict.keptUpdatedAt ? dateTime(conflict.keptUpdatedAt) : '—', other: conflict.discardedUpdatedAt ? dateTime(conflict.discardedUpdatedAt) : '—' })}
                      </span>
                      {!current && <span className="t-xs" style={{ color: 'var(--warning)' }}>{t('syncx.recordGone')}</span>}
                    </div>
                    <div className="row" style={{ gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
                      <Button size="sm" variant="ghost" icon={expanded ? 'chevronUp' : 'chevronDown'} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : conflict.id)}>
                        {expanded ? t('syncx.hideDifferences') : t('syncx.showDifferences', { n: rows.length })}
                      </Button>
                      <Button size="sm" variant="secondary" icon="history" onClick={() => guard('companies.edit', () => setRestoring(conflict))}>{t('syncx.restoreVersion')}</Button>
                      <Button size="sm" variant="ghost" icon="check" onClick={() => guard('sync.manage', () => dismiss(conflict))}>{t('syncx.keepCurrent')}</Button>
                    </div>
                  </div>
                  {expanded && (
                    rows.length === 0 ? <p className="t-xs t-muted" style={{ margin: 'var(--sp-3) 0 0' }}>{t('syncx.noDifferences')}</p> : (
                      <div className="table-wrap" style={{ marginTop: 'var(--sp-3)' }}>
                        <table className="table">
                          <thead><tr><th>{t('syncx.field')}</th><th>{t('syncx.currentVersion')}</th><th>{t('syncx.setAsideVersion')}</th></tr></thead>
                          <tbody>
                            {rows.map((row) => (
                              <tr key={row.key}>
                                <td className="t-xs">{t(`field.${row.key}`, row.key)}</td>
                                <td className="t-xs">{row.current}</td>
                                <td className="t-xs" style={{ color: 'var(--warning)' }}>{row.other}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Card>
      </div>

      <ConfirmDialog
        open={Boolean(restoring)}
        title={t('syncx.restoreTitle')}
        body={t('syncx.restoreBody', { name: restoring?.name ?? '' })}
        confirmLabel={t('syncx.restoreVersion')}
        tone="primary"
        onCancel={() => setRestoring(null)}
        onConfirm={() => { if (restoring) restore(restoring) }}
      />
      <ConfirmDialog
        open={confirmAll}
        title={t('syncx.dismissAllTitle')}
        body={t('syncx.dismissAllBody')}
        confirmLabel={t('syncx.dismissAll')}
        onCancel={() => setConfirmAll(false)}
        onConfirm={() => { setConfirmAll(false); if (dismissAllSyncConflicts()) toast(t('syncx.dismissed'), 'info'); else toast(t('syncx.dismissFailed'), 'error') }}
      />
    </main>
  )
}
