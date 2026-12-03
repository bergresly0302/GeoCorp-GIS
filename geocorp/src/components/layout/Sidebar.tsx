import { useRef } from 'react'
import { NavLink } from 'react-router-dom'
import clsx from 'clsx'
import { Icon } from '../ui/Icon'
import { navGroups } from './nav'
import { useStore } from '../../lib/store'
import { OwnAvatar } from '../ProfilePhoto'
import { useT } from '../../lib/i18n'
import { orderNavigation } from '../../lib/interfaceDesign'
import { useUnreadMessages } from '../../lib/useUnreadMessages'
import { useDialogFocus } from '../ui/useDialogFocus'

function NavRow({ item, pending, conflicts, pendingUsers, unreadMessages, collapsed, onNavigate }: {
  item: (typeof navGroups)[number]['items'][number]
  pending: number
  conflicts: number
  pendingUsers: number
  unreadMessages: number
  collapsed?: boolean
  onNavigate?: () => void
}) {
  const t = useT()
  const badgeValue = item.badge === 'pending' ? pending : item.badge === 'conflict' ? conflicts : item.badge === 'pendingUsers' ? pendingUsers : item.badge === 'unreadMessages' ? unreadMessages : 0
  const label = t(item.i18n, item.label)
  return (
    <NavLink
      to={item.to}
      end={item.to === '/'}
      className="nav-item"
      onClick={onNavigate}
      title={collapsed ? label : undefined}
    >
      <span className="nav-item__icon">
        <Icon name={item.icon} size={17} />
      </span>
      <span className="nav-item__label">{label}</span>
      {badgeValue > 0 && <span className="nav-badge">{badgeValue}</span>}
    </NavLink>
  )
}

export function SidebarNav({ onNavigate, collapsed = false }: { onNavigate?: () => void; collapsed?: boolean }) {
  const { pendingCount, conflictCount, pendingUsers, canAny, interfaceDesign, actor } = useStore()
  const t = useT()
  const unreadMessages = useUnreadMessages()
  /* Items the signed-in role cannot open are not rendered at all (G-2). */
  const groups = navGroups
    .map((g) => ({ ...g, items: orderNavigation(g.items.filter((i) => (!['/users', '/social-admin'].includes(i.to) || actor.roleId === 'admin') && !interfaceDesign.hiddenRoutes.includes(i.to) && canAny(i.permissions as never[])), interfaceDesign.navOrder[g.id] ?? []) }))
    .filter((g) => g.items.length > 0)
  const eligible = groups.flatMap((group) => group.items)
  const pinned = interfaceDesign.pinnedRoutes.flatMap((route) => {
    const item = eligible.find((entry) => entry.to === route)
    return item ? [item] : []
  })
  const unpinnedGroups = groups.map((group) => ({ ...group, items: group.items.filter((item) => !interfaceDesign.pinnedRoutes.includes(item.to)) })).filter((group) => group.items.length > 0)
  return (
    <nav className="sidebar__nav" aria-label={t('nav.overview', 'Main navigation')}>
      {pinned.length > 0 && <div className="nav-group">
        <div className="nav-group__label">{t('studio.pinned')}</div><div className="nav-group__divider" />
        {pinned.map((item) => <NavRow key={item.to} item={item} pending={pendingCount} conflicts={conflictCount} pendingUsers={pendingUsers} unreadMessages={unreadMessages} collapsed={collapsed} onNavigate={onNavigate} />)}
      </div>}
      {unpinnedGroups.map((group) => (
        <div key={group.id} className="nav-group">
          <div className="nav-group__label">{t(group.i18n, group.label)}</div>
          <div className="nav-group__divider" />
          {group.items.map((item) => (
            <NavRow
              key={item.to}
              item={item}
              pending={pendingCount}
              conflicts={conflictCount}
              pendingUsers={pendingUsers}
              unreadMessages={unreadMessages}
              collapsed={collapsed}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      ))}
    </nav>
  )
}

export function SidebarFooter({ onSignOut, collapsed = false }: { onSignOut?: () => void; collapsed?: boolean }) {
  const { actor, roles } = useStore()
  const t = useT()
  const roleLabel = roles.find((r) => r.id === actor.roleId)?.name ?? 'Administrator'
  return (
    <div className="sidebar__foot">
      <button className="user-chip" type="button" onClick={onSignOut} aria-label={`${actor.name} — ${t('header.account')}`}>
        <OwnAvatar name={actor.name} />
        <span className="user-chip__meta">
          <div className="t-sm t-truncate" style={{ fontWeight: 600, color: 'var(--fg)' }}>{actor.name}</div>
          <div className="t-xs t-subtle t-truncate">{t('app.org')} · {t(`role.${actor.roleId}`, roleLabel)}</div>
        </span>
        {!collapsed && <Icon name="logout" size={15} style={{ color: 'var(--fg-subtle)' }} />}
      </button>
    </div>
  )
}

export function Sidebar() {
  const { sidebarCollapsed, setSidebarCollapsed } = useStore()
  const t = useT()
  return (
    <aside className={clsx('sidebar')} aria-label={t('nav.overview', 'Sidebar')}>
      <div className="sidebar__head">
        <button
          className="icon-btn"
          onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          aria-label={sidebarCollapsed ? t('nav.expand') : t('nav.collapse')}
          title={sidebarCollapsed ? t('nav.expand') : t('nav.collapse')}
        >
          <Icon name={sidebarCollapsed ? 'chevronRight' : 'menu'} size={16} />
        </button>
        <div className="brand">
          <span className="brand__mark">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 2.5 20 7v10l-8 4.5L4 17V7l8-4.5Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
              <circle cx="12" cy="11.5" r="2.6" fill="currentColor" />
            </svg>
          </span>
          <span className="brand__text">
            <span className="brand__name">{t('app.name')}</span>
            <span className="brand__sub">{t('app.org')}</span>
          </span>
        </div>
      </div>
      <SidebarNav collapsed={sidebarCollapsed} />
      <SidebarFooter collapsed={sidebarCollapsed} />
    </aside>
  )
}

export function MobileDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  useDialogFocus(ref, open, onClose)
  if (!open) return null
  return (
    <>
      <div className="drawer-scrim" onClick={onClose} aria-hidden="true" />
      <div ref={ref} className="drawer" role="dialog" tabIndex={-1} aria-modal="true" aria-label={t('nav.openNavigation')}>
        <div className="sidebar__head">
          <div className="brand">
            <span className="brand__mark">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M12 2.5 20 7v10l-8 4.5L4 17V7l8-4.5Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                <circle cx="12" cy="11.5" r="2.6" fill="currentColor" />
              </svg>
            </span>
            <span className="brand__text">
              <span className="brand__name">{t('app.name')}</span>
              <span className="brand__sub">{t('app.org')}</span>
            </span>
          </div>
          <span className="spacer" />
          <button className="icon-btn" onClick={onClose} aria-label={t('action.close')}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <SidebarNav onNavigate={onClose} />
        <SidebarFooter />
      </div>
    </>
  )
}
