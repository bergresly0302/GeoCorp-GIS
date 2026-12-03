import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Icon } from '../ui/Icon'
import { ApprovalButtons } from '../ApprovalButtons'
import { Badge, Button, IconButton, Menu } from '../ui/primitives'
import { useStore } from '../../lib/store'
import { relative } from '../../lib/format'
import { LANGS, useI18n } from '../../lib/i18n'
import { endSession } from '../../lib/auth'
import { OwnAvatar, ProfilePhotoDialog } from '../ProfilePhoto'
import { useUnreadMessages } from '../../lib/useUnreadMessages'
import { ChangeOwnPasswordDialog } from '../ChangeOwnPasswordDialog'
import { otherClients, useSyncStatus } from '../../lib/syncEngine'
import { describeSync } from '../SyncSummary'

export function Header({ onOpenDrawer }: { onOpenDrawer: () => void }) {
  const navigate = useNavigate()
  const {
    online, syncing, lastSyncAt, pendingCount, conflictCount,
    theme, toggleTheme, notifications, markAllRead,
    actor, roles, permissions, syncNow,
  } = useStore()
  const { t, lang, setLang } = useI18n()
  const syncStatus = useSyncStatus()
  const syncView = describeSync(syncStatus, t)
  const syncPeers = otherClients(syncStatus)
  const pillState = syncing ? 'syncing' : syncView.tone === 'danger' ? 'offline' : syncView.tone === 'success' ? 'online' : 'local'
  const [query, setQuery] = useState('')
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [photoOpen, setPhotoOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  /* Notifications addressed to administrators are hidden from other roles. */
  const visibleNotifications = useMemo(
    () => notifications.filter((n) => (n.audience !== 'admin' && n.action?.kind !== 'account-approval') || actor.roleId === 'admin'),
    [notifications, actor.roleId],
  )
  const unreadMessages = useUnreadMessages()
  const unread = visibleNotifications.filter((n) => !n.read).length

  /* "/" focuses global search unless the user is typing */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null
      const typing =
        el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
      if (e.key === '/' && !typing) {
        e.preventDefault()
        inputRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (query.trim()) navigate(`/companies?q=${encodeURIComponent(query.trim())}`)
  }

  return (
    <header className="header">
      <button className="icon-btn mobile-nav-trigger" onClick={onOpenDrawer} aria-label={t('nav.openNavigation')}>
        <Icon name="menu" size={18} />
      </button>

      <div className="hide-sm" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Badge tone="neutral">{t('app.org')}</Badge>
      </div>

      <form className="header__search" onSubmit={submit} role="search">
        <div className="search-field">
          <Icon name="search" size={14} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('header.search')}
            aria-label={t('header.globalSearch')}
          />
          <span className="kbd">/</span>
        </div>
      </form>

      <span className="spacer" />

      <button
        type="button"
        className="status-pill hide-sm"
        data-state={pillState}
        onClick={() => navigate('/sync')}
        title={syncView.detail}
        aria-label={t('header.syncStatus', { state: syncing ? t('header.syncing') : syncView.label })}
      >
        <span className="status-pill__dot" />
        {syncing ? t('header.syncing') : syncView.label}
        {syncPeers > 0 && <span className="t-num" aria-hidden="true">· {syncPeers + 1}</span>}
      </button>

      <span className="t-xs t-subtle hide-sm" style={{ whiteSpace: 'nowrap' }}>
        {lastSyncAt ? t('header.syncedAgo', { when: relative(lastSyncAt) }) : t('header.neverSynced')}
      </span>

      <Button
        size="sm"
        variant="secondary"
        icon="sync"
        loading={syncing}
        onClick={() => { void syncNow() }}
        title={t('header.syncNow')}
      >
        <span className="hide-sm">{t('header.syncNow')}</span>
        {pendingCount > 0 && <span className="nav-badge" style={{ marginLeft: 2 }}>{pendingCount}</span>}
      </Button>

      <IconButton
        name={theme === 'dark' ? 'sun' : 'moon'}
        label={t('header.theme')}
        onClick={toggleTheme}
      />

      {/* Language switcher: instant, applies to the whole interface, persisted. */}
      <div className="lang-switch" role="group" aria-label={t('header.language')}>
        {LANGS.map((l) => (
          <button
            key={l.id}
            type="button"
            className="lang-switch__btn"
            data-active={lang === l.id || undefined}
            aria-pressed={lang === l.id}
            onClick={() => setLang(l.id)}
            title={l.label}
          >
            {l.id === 'ar' ? 'ع' : 'EN'}
          </button>
        ))}
      </div>


      <Menu
        trigger={(p) => (
          <button className="icon-btn pos-rel" {...p} aria-label={t('header.alerts')}>
            <Icon name="bell" size={17} />
            {unread > 0 && (
              <span
                style={{
                  position: 'absolute', top: 5, right: 5, width: 7, height: 7,
                  borderRadius: 999, background: 'var(--danger)',
                  boxShadow: '0 0 0 2px var(--bg-app)',
                }}
              />
            )}
          </button>
        )}
      >
        {(close) => (
          <>
            <div className="menu__label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>{t('nav.notifications')}</span>
              <button
                className="t-2xs"
                style={{ color: 'var(--accent)', fontSize: 'var(--fs-2xs)', background: 'none' }}
                onClick={() => { markAllRead(); close() }}
              >
                {t('header.markAllRead')}
              </button>
            </div>
            <button type="button" className="menu__item" style={{ color: pendingCount > 0 || syncView.tone === 'danger' ? 'var(--warning)' : 'var(--success)' }} onClick={() => { close(); navigate('/sync') }}>
              <Icon name={pendingCount > 0 || syncView.tone === 'danger' ? 'sync' : 'check'} size={14} />
              {syncView.label}{pendingCount > 0 ? ` · ${t('header.unsavedCount', { n: pendingCount })}` : ''}{conflictCount > 0 ? ` · ${t('header.reviewCount', { n: conflictCount })}` : ''}
            </button>
            {!online && (
              <div className="menu__note">
                <Icon name="cloudOff" size={14} />
                {t('header.offlineHint')}
              </div>
            )}
            <div className="menu__sep" />
            {visibleNotifications.slice(0, 4).map((n) => { const action = n.action; return (
              action?.kind === 'account-approval' ? (
                <div key={n.id} className="notif-approval">
                  <div className="notif-approval__head">
                    <span className="notif-approval__dot" aria-hidden="true" />
                    <div className="notif-approval__body">
                      <div className="notif-approval__title">{n.title}</div>
                      <div className="notif-approval__text">{n.body}</div>
                    </div>
                  </div>
                  <div className="notif-approval__foot">
                    <span className="notif-approval__time">{relative(n.at)}</span>
                    <ApprovalButtons accountId={action.accountId} name={action.name} size="xs" />
                  </div>
                </div>
              ) : action?.kind === 'company-added' ? (
                <button key={n.id} className="menu__item" onClick={() => { close(); navigate(`/companies/${action.companyId}`) }}>
                  <Icon name={n.read ? 'check' : 'building'} size={14} />
                  <span className="t-truncate" style={{ flex: 1 }}>{n.title}</span>
                  <span className="t-xs t-subtle">{relative(n.at)}</span>
                </button>
              ) : (
                <button key={n.id} className="menu__item" onClick={() => { close(); navigate('/notifications') }}>
                  <Icon name={n.read ? 'check' : 'info'} size={14} />
                  <span className="t-truncate" style={{ flex: 1 }}>{n.title}</span>
                  <span className="t-xs t-subtle">{relative(n.at)}</span>
                </button>
              )
            )})}
            <div className="menu__sep" />
            <button className="menu__item" onClick={() => { close(); navigate('/notifications') }}>
              <Icon name="arrowRight" size={14} />
              {t('action.viewAll')}
            </button>
          </>
        )}
      </Menu>

      <button className="icon-btn pos-rel" type="button" aria-label={t('messages.unreadCount', { count: unreadMessages })} title={t('nav.messages')} onClick={() => navigate('/messages')}>
        <Icon name="mail" size={17} />{unreadMessages > 0 && <span className="message-header-badge">{unreadMessages}</span>}
      </button>
      <IconButton name="settings" label={t('nav.settings')} onClick={() => navigate('/settings')} />

      <Menu
        trigger={(p) => (
          <button className="user-chip" style={{ width: 'auto', padding: 4, gap: 6 }} {...p} aria-label={t('header.account')}>
            <OwnAvatar name={actor.name} />
            <Icon name="chevronDown" size={13} style={{ color: 'var(--fg-subtle)' }} />
          </button>
        )}
      >
        {(close) => (
          <>
            <div style={{ padding: '8px 12px 10px' }}>
              <div className="t-sm" style={{ fontWeight: 600 }}>{actor.name}</div>
              <div className="t-xs t-subtle">{actor.email}</div>
              <div className="role-chip">
                <Icon name="shield" size={12} />
                {t(`role.${actor.roleId}`, roles.find((r) => r.id === actor.roleId)?.name ?? '')}
                <span className="t-num">{permissions.size}/34</span>
              </div>
            </div>
            <div className="menu__sep" />
            <button className="menu__item" onClick={() => { close(); navigate('/profile') }}>
              <Icon name="user" size={14} /> {t('profile.pageTitle')}
            </button>
            <button className="menu__item" onClick={() => { close(); setPhotoOpen(true) }}>
              <Icon name="image" size={14} /> {t('profile.title')}
            </button>
            <button className="menu__item" onClick={() => { close(); navigate('/messages') }}>
              <Icon name="mail" size={14} /> {t('nav.messages')}
            </button>
            <button className="menu__item" onClick={() => { close(); setPasswordOpen(true) }}>
              <Icon name="shield" size={14} /> {t('users.ownPasswordTitle', 'Change your password')}
            </button>
            <button className="menu__item" onClick={() => { close(); navigate('/notifications') }}>
              <Icon name="bell" size={14} /> {t('nav.notifications')}
              {unread > 0 && <span className="nav-badge" style={{ marginLeft: 'auto' }}>{unread}</span>}
            </button>
            {actor.roleId === 'admin' && <button className="menu__item" onClick={() => { close(); navigate('/users') }}>
              <Icon name="user" size={14} /> {t('nav.users')}
            </button>}
            <button className="menu__item" onClick={() => { close(); navigate('/settings') }}>
              <Icon name="settings" size={14} /> {t('nav.settings')}
            </button>
            <div className="menu__sep" />
            <button
              className="menu__item menu__item--danger"
              onClick={() => { close(); endSession(); navigate('/login') }}
            >
              <Icon name="logout" size={14} /> {t('header.signOut')}
            </button>
          </>
        )}
      </Menu>

      {photoOpen && <ProfilePhotoDialog onClose={() => setPhotoOpen(false)} />}
      {passwordOpen && <ChangeOwnPasswordDialog onClose={() => setPasswordOpen(false)} />}

      {/* The conflict badge is folded into the notifications button below 1180 px,
          so the header never pushes past the viewport. */}
      {conflictCount > 0 && (
        <button type="button" className="hide-md header-review" onClick={() => navigate('/sync')} aria-label={t('header.reviewCount', { n: conflictCount })}>
          <Badge tone="warning" dot>{t('header.reviewCount', { n: conflictCount })}</Badge>
        </button>
      )}
    </header>
  )
}
