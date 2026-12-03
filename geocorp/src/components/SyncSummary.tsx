import { Badge, Button } from './ui/primitives'
import { Icon } from './ui/Icon'
import { useStore } from '../lib/store'
import { otherClients, useSyncStatus, type SyncStatus } from '../lib/syncEngine'
import { relative } from '../lib/format'
import { useT } from '../lib/i18n'

type Translate = ReturnType<typeof useT>
export type SyncTone = 'success' | 'warning' | 'danger' | 'info'

/** One honest description of where data lives and whether it is synchronized. */
export function describeSync(status: SyncStatus, t: Translate): { tone: SyncTone; label: string; detail: string } {
  if (status.mode === 'browser') {
    return { tone: 'info', label: t('syncx.state.browser', 'This browser only'),
      detail: t('syncx.detail.browser', 'Records are saved in this browser and shared live between its open tabs. Other devices cannot see them, and clearing browser data deletes them. Start the project volume to save to disk and sync between devices.') }
  }
  if (status.state === 'failed') {
    return { tone: 'danger', label: t('syncx.state.failed', 'Reload required'),
      detail: t('syncx.detail.failed', 'This page can no longer save to the project volume. Copy any unsaved work, then reload the page.') }
  }
  if (status.state === 'offline') {
    return { tone: 'danger', label: t('syncx.state.offline', 'Volume unreachable'),
      detail: t('syncx.detail.offline', 'Changes are not being saved right now. Keep this page open: GeoCorp retries automatically and saves again as soon as the project volume is back.') }
  }
  if (status.mode === 'volume-legacy') {
    return { tone: 'warning', label: t('syncx.state.legacy', 'Saved · no live sync'),
      detail: t('syncx.detail.legacy', 'An older GeoCorp volume program is running. Records are saved, but tabs and devices are not kept in sync. Restart it with the current version.') }
  }
  return { tone: 'success', label: t('syncx.state.live', 'Synchronized'),
    detail: t('syncx.detail.live', 'Every change is saved to the project volume on this computer. Each tab or device that opens this volume receives changes within about two seconds.') }
}

/** Compact or full synchronization status with a working "Sync now" action. */
export function SyncSummary({ compact = false }: { compact?: boolean }) {
  const t = useT()
  const status = useSyncStatus()
  const { syncNow, syncing, pendingCount, conflictCount } = useStore()
  const view = describeSync(status, t)
  const others = otherClients(status)
  return (
    <div className="sync-summary stack-3" data-tone={view.tone} data-testid="sync-summary">
      <div className="row-between" style={{ gap: 'var(--sp-3)', flexWrap: 'wrap' }}>
        <div className="row" style={{ gap: 'var(--sp-2)' }}>
          <Badge tone={view.tone} dot>{view.label}</Badge>
          {status.mode !== 'browser' && (
            <span className="t-xs t-subtle">
              {others === 0 ? t('syncx.noOtherDevices', 'No other tab or device connected') : t('syncx.otherDevices', { n: others })}
            </span>
          )}
          {status.mode === 'browser' && others > 0 && (
            <span className="t-xs t-subtle">{t('syncx.otherTabs', { n: others })}</span>
          )}
        </div>
        <Button size="sm" variant="secondary" icon="sync" loading={syncing} onClick={() => { void syncNow() }}>{t('header.syncNow')}</Button>
      </div>
      <p className="t-sm t-muted" style={{ margin: 0 }}>{view.detail}</p>
      {!compact && (
        <dl className="sync-facts">
          <div><dt>{t('sync.lastSync')}</dt><dd>{status.lastSyncAt ? relative(status.lastSyncAt) : t('sync.never')}</dd></div>
          <div><dt>{t('syncx.unsaved', 'Unsaved changes')}</dt><dd className="t-num">{pendingCount}</dd></div>
          <div><dt>{t('syncx.autoMerged', 'Merged automatically')}</dt><dd className="t-num">{status.merges}</dd></div>
          <div><dt>{t('syncx.toReview', 'Versions to review')}</dt><dd className="t-num">{conflictCount}</dd></div>
        </dl>
      )}
      {status.lastError && status.state !== 'live' && (
        <p className="t-xs" style={{ margin: 0, color: 'var(--danger)' }}><Icon name="warning" size={12} /> {status.lastError}</p>
      )}
    </div>
  )
}

/**
 * Real save state of the registry, shown on records instead of the legacy
 * per-record `syncState` flag (which no longer reflects anything).
 * `attention` is true only when something needs the user's action.
 */
export function useRecordSaveState(): { tone: SyncTone; label: string; attention: boolean } {
  const t = useT()
  const { registrySaveStatus } = useStore()
  const status = useSyncStatus()
  if (registrySaveStatus !== 'saved') return { tone: 'danger', label: t('syncx.record.unsaved', 'Not saved'), attention: true }
  if (status.mode === 'browser') return { tone: 'info', label: t('syncx.record.browser', 'Saved in this browser'), attention: false }
  if (status.state !== 'live') return { tone: 'warning', label: t('syncx.record.offline', 'Saved · volume unreachable'), attention: true }
  return { tone: 'success', label: t('syncx.record.synced', 'Saved · synchronized'), attention: false }
}
