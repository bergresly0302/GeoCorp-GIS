import { useEffect, useMemo, useState } from 'react'
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, IconButton, Menu, Modal, PageHeader, Toggle, useToast } from '../components/ui/primitives'
import { Icon } from '../components/ui/Icon'
import { hashColor, initials, relative } from '../lib/format'
import { useStore } from '../lib/store'
import { PERMISSIONS, PERMISSION_DOMAINS, type PermissionCode } from '../lib/permissions'
import { useGuardedAction } from '../components/ui/PermissionGate'
import { changeAccountPassword, createManagedAccount, listPendingAccounts, readAccounts, removeAccount, subscribeAccounts, updateAccount, type AccountChangeResult } from '../lib/auth'
import { PendingApprovalRow } from '../components/ApprovalButtons'
import { useT, useLabels, useI18n } from '../lib/i18n'

interface Member {
  id: string; name: string; email: string; roleId: string; status: 'active' | 'invited' | 'suspended'; lastSeen: string; devices: number; source: 'account' | 'demo'
}

// These rows are local demonstration placeholders, not sign-in accounts.
const DEMO_MEMBERS_KEY = 'geocorp.demo-members.v1'
const defaultDemoMembers: Member[] = [
  { id: 'u4', name: 'Lars Nielsen', email: 'lars@acme-holding.com', roleId: 'company-editor', status: 'active', lastSeen: '2026-11-20T13:30:00Z', devices: 1, source: 'demo' },
  { id: 'u6', name: 'Tomas Nowak', email: 'tomas@acme-holding.com', roleId: 'viewer', status: 'invited', lastSeen: '2026-11-19T09:00:00Z', devices: 0, source: 'demo' },
  { id: 'u7', name: 'Ruth Meyer', email: 'ruth@acme-holding.com', roleId: 'auditor', status: 'suspended', lastSeen: '2026-10-28T15:12:00Z', devices: 0, source: 'demo' },
]
const readDemoMembers = (): Member[] => {
  try { const raw = localStorage.getItem(DEMO_MEMBERS_KEY); if (raw === null) return defaultDemoMembers; const parsed = JSON.parse(raw); return Array.isArray(parsed) ? parsed.filter((item) => item && item.source === 'demo') : [] } catch { return [] }
}

export function Users() {
  const { actor } = useStore()
  const t = useT()
  if (actor.roleId !== 'admin') return <main className="page"><EmptyState icon="shield" title={t('users.adminOnly', 'Only administrators can manage user accounts.')} text={t('users.adminOnlyHelp', 'Contact an administrator to manage another account.')} /></main>
  return <UserManagement />
}

function UserManagement() {
  const t = useT()
  const { role: roleLabel } = useLabels()
  const toast = useToast()
  const guard = useGuardedAction()
  const { roles, setRolePermissions, actor } = useStore()
  const [demoMembers, setDemoMembers] = useState<Member[]>(readDemoMembers)
  const [pendingTick, setPendingTick] = useState(0)
  useEffect(() => {
    const syncDemo = (event: StorageEvent) => { if (event.key === DEMO_MEMBERS_KEY || event.key === null) setDemoMembers(readDemoMembers()) }
    const unsubscribe = subscribeAccounts(() => setPendingTick((n) => n + 1))
    window.addEventListener('storage', syncDemo)
    return () => { unsubscribe(); window.removeEventListener('storage', syncDemo) }
  }, [])
  const accounts = useMemo(() => readAccounts(), [pendingTick])
  const members: Member[] = [
    ...accounts.filter((a) => a.status === 'active' || a.status === 'suspended').map((a): Member => ({ id: a.id, name: a.name, email: a.email, roleId: a.roleId, status: a.status === 'suspended' ? 'suspended' : 'active', lastSeen: '', devices: 0, source: 'account' })),
    ...demoMembers.filter((m) => !accounts.some((a) => a.email.toLowerCase() === m.email.toLowerCase())),
  ]
  const saveDemoMembers = (next: Member[]): boolean => {
    try { localStorage.setItem(DEMO_MEMBERS_KEY, JSON.stringify(next)); setDemoMembers(next); return true }
    catch { toast(t('auth.storageError', 'Account storage is unavailable. Enable site storage and try again.'), 'error'); return false }
  }
  const accountError = (result: AccountChangeResult) => {
    if (result.ok) return false
    const message = result.error === 'unauthorized' ? t('users.adminOnly', 'Only administrators can manage user accounts.')
      : result.error === 'self' ? t('users.cannotSelf', 'You cannot remove or suspend your current account.')
      : result.error === 'last-admin' ? t('users.lastAdmin', 'Keep at least one active administrator.')
        : result.error === 'password' ? t('auth.shortPassword', 'Use at least 8 characters for the password.')
          : result.error === 'not-found' ? t('users.accountMissing', 'This account no longer exists.')
            : t('auth.storageError', 'Account storage is unavailable. Enable site storage and try again.')
    toast(message, 'error')
    return true
  }
  const [inviteOpen, setInviteOpen] = useState(false)
  const [invite, setInvite] = useState({ email: '', roleId: 'company-editor' })
  const [addOpen, setAddOpen] = useState(false)
  const [newUser, setNewUser] = useState({ name: '', email: '', password: '', roleId: 'company-editor' })
  const [showPassword, setShowPassword] = useState(false)

  /* Direct addition: the account is created active and can sign in at once. */
  const addUser = () => guard('settings.users.manage', () => {
    if (!newUser.name.trim()) { toast(t('auth.nameRequired', 'Enter your full name.'), 'error'); return }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newUser.email.trim())) { toast(t('valid.email'), 'error'); return }
    if (newUser.password.length < 8) { toast(t('auth.shortPassword', 'Use at least 8 characters for the password.'), 'error'); return }
    if (members.some((m) => m.email.toLowerCase() === newUser.email.trim().toLowerCase())) {
      toast(t('users.exists', 'A member with this email already exists.'), 'error'); return
    }
    const result = createManagedAccount({ name: newUser.name, email: newUser.email, password: newUser.password, roleId: newUser.roleId })
    if (!result.ok) {
      toast(result.error === 'exists' ? t('users.exists', 'A member with this email already exists.') : result.error === 'storage' ? t('auth.storageError', 'Account storage is unavailable. Enable site storage and try again.') : t('valid.email'), 'error')
      return
    }
    setAddOpen(false)
    setNewUser({ name: '', email: '', password: '', roleId: 'company-editor' })
    toast(t('users.added', 'User {name} added — they can sign in now.').replace('{name}', result.account.name))
  })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pendingAccounts = useMemo(() => listPendingAccounts(), [pendingTick])
  const [editingRole, setEditingRole] = useState<string | null>(null)
  const roleName = (id: string) => roles.find((r) => r.id === id)?.name ?? id
  const [removeTarget, setRemoveTarget] = useState<Member | null>(null)
  const [roleTarget, setRoleTarget] = useState<Member | null>(null)
  const [passwordTarget, setPasswordTarget] = useState<Member | null>(null)
  const [passwordDraft, setPasswordDraft] = useState({ password: '', confirm: '' })
  const closePassword = () => { setPasswordTarget(null); setPasswordDraft({ password: '', confirm: '' }) }
  const savePassword = () => guard('settings.users.manage', () => {
    if (!passwordTarget || passwordTarget.source !== 'account') return
    if (passwordDraft.password !== passwordDraft.confirm) { toast(t('auth.mismatch', 'Passwords do not match.'), 'error'); return }
    const result = changeAccountPassword(passwordTarget.id, passwordDraft.password)
    if (accountError(result)) return
    toast(t('users.passwordChanged', 'Password changed on this device. The account must sign in again.'))
    closePassword()
  })

  const sendInvite = () => guard('settings.users.manage', () => {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(invite.email)) { toast(t('valid.email'), 'error'); return }
    if (members.some((m) => m.email.toLowerCase() === invite.email.trim().toLowerCase())) { toast(t('users.exists', 'A member with this email already exists.'), 'error'); return }
    if (!saveDemoMembers([...demoMembers, {
      id: `u${Date.now()}`, name: invite.email.split('@')[0].replace('.', ' '), email: invite.email.trim(),
      roleId: invite.roleId, status: 'invited', lastSeen: new Date().toISOString(), devices: 0, source: 'demo',
    }])) return
    setInviteOpen(false)
    setInvite({ email: '', roleId: 'company-editor' })
    toast(t('users.inviteLocal', 'Invitation recorded on this device only; no email was sent.'), 'info')
  })

  return (
    <main className="page">
      <PageHeader
        eyebrow={t('nav.administration')}
        title={t('nav.users')}
        description={t('users.description')}
        actions={(
          <>
            <Button variant="secondary" icon="mail" onClick={() => guard('settings.users.manage', () => setInviteOpen(true))}>{t('users.invite')}</Button>
            <Button variant="primary" icon="plus" onClick={() => guard('settings.users.manage', () => setAddOpen(true))}>{t('users.add', 'Add user')}</Button>
          </>
        )}
      />

      {pendingAccounts.length > 0 && (
        <div className="pending-panel" role="region" aria-label={t('users.pendingApprovals', 'Pending registrations')}>
          <div className="pending-panel__head">
            <Icon name="warning" size={14} />
            {t('users.pendingApprovals', 'Pending registrations')}
            <span className="nav-badge" style={{ position: 'static' }}>{pendingAccounts.length}</span>
          </div>
          <div className="pending-panel__hint">{t('users.pendingApprovalsHint', 'These people requested an account. They cannot sign in until you approve them.')}</div>
          {pendingAccounts.map((account) => (
            <PendingApprovalRow key={account.id} account={account} roleName={(id) => t(`role.${id}`, roles.find((r) => r.id === id)?.name ?? id)} />
          ))}
        </div>
      )}

      <p className="t-xs t-muted">{t('users.localAccountsNote', 'Accounts and permissions are a device-local demo, not secure organization-wide access control. Do not use real passwords. Demo-only members and invitations cannot sign in. No invitation email is sent.')}</p>
      <div className="grid-4">
        <Card><div className="row-between"><span className="t-xs t-subtle">{t('users.members')}</span><span className="t-sm t-num" style={{ fontWeight: 640 }}>{members.length}</span></div></Card>
        <Card><div className="row-between"><span className="t-xs t-subtle">{t('users.activeNow')}</span><span className="t-sm t-subtle">—</span></div></Card>
        <Card><div className="row-between"><span className="t-xs t-subtle">{t('users.pendingInvites')}</span><span className="t-sm t-num" style={{ fontWeight: 640 }}>{members.filter((m) => m.status === 'invited').length}</span></div></Card>
        <Card><div className="row-between"><span className="t-xs t-subtle">{t('users.rolesConfigured')}</span><span className="t-sm t-num" style={{ fontWeight: 640 }}>{roles.length}</span></div></Card>
      </div>

      <Card>
        {members.length === 0 ? (
          <EmptyState icon="users" title={t('users.noMembers')} text={t('users.noMembersText')} action={<Button variant="primary" onClick={() => guard('settings.users.manage', () => setInviteOpen(true))}>{t('users.invite')}</Button>} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{t('users.member')}</th><th>{t('users.role')}</th><th>{t('common.status')}</th><th className="num">{t('users.devices')}</th><th>{t('users.lastActive')}</th><th style={{ width: 44 }} /></tr></thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <div className="row" style={{ gap: 9 }}>
                        <span className="avatar avatar--sm" style={{ background: `color-mix(in oklab, ${hashColor(m.name)} 22%, transparent)`, color: hashColor(m.name) }}>
                          {initials(m.name)}
                        </span>
                        <div className="stack-1">
                          <span style={{ fontWeight: 550 }}>{m.name} {m.source === 'demo' && <Badge tone="neutral">{t('users.demoOnly', 'Demo only')}</Badge>}</span>
                          <span className="t-xs t-subtle">{m.email}</span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <button className="badge badge--neutral" style={{ cursor: 'pointer' }} onClick={() => guard('settings.users.manage', () => setRoleTarget(m))}>
                        {roleLabel(m.roleId, roleName(m.roleId))} <Icon name="chevronDown" size={10} />
                      </button>
                    </td>
                    <td>
                      <Badge tone={m.status === 'active' ? 'success' : m.status === 'invited' ? 'warning' : 'danger'} dot>
                        {t(`memberStatus.${m.status}`, m.status)}
                      </Badge>
                    </td>
                    <td className="num t-num t-muted">{m.source === 'account' ? '—' : m.devices}</td>
                    <td className="t-xs t-muted">{m.status === 'invited' ? t('users.invitePending') : m.lastSeen ? relative(m.lastSeen) : '—'}</td>
                    <td>
                      <Menu trigger={(p) => <IconButton name="more" label={t('users.memberActions', { name: m.name })} {...p} />}>
                        {(close) => (
                          <>
                            <button className="menu__item" onClick={() => { close(); guard('settings.users.manage', () => setRoleTarget(m)) }}>
                              <Icon name="shield" size={14} /> {t('users.changeRole')}
                            </button>
                            {m.source === 'account' && <button className="menu__item" onClick={() => { close(); guard('settings.users.manage', () => { setPasswordDraft({ password: '', confirm: '' }); setPasswordTarget(m) }) }}>
                              <Icon name="shield" size={14} /> {t('users.changePassword', 'Change password')}
                            </button>}
                            <button className="menu__item" onClick={() => { close(); guard('settings.users.manage', () => {
                              const status = m.status === 'suspended' ? 'active' : 'suspended'
                              if (m.source === 'account') { if (accountError(updateAccount(m.id, { status }))) return }
                              else if (!saveDemoMembers(demoMembers.map((item) => item.id === m.id ? { ...item, status } : item))) return
                              toast(status === 'active' ? t('users.reactivated', { name: m.name }) : t('users.suspended', { name: m.name }), 'warning')
                            }) }}>
                              <Icon name={m.status === 'suspended' ? 'check' : 'pause'} size={14} />
                              {m.status === 'suspended' ? t('users.reactivate') : t('users.suspend')}
                            </button>
                            <div className="menu__sep" />
                            <button className="menu__item menu__item--danger" onClick={() => { close(); guard('settings.users.manage', () => setRemoveTarget(m)) }}>
                              <Icon name="trash" size={14} /> {t('users.remove')}
                            </button>
                          </>
                        )}
                      </Menu>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        title={t('users.rolesPermissions')}
        actions={<Badge tone="neutral">{t('users.rolesCodes', { n: roles.length })}</Badge>}
        flush
      >
        <p className="t-xs t-muted role-grid__lead">
          {t('users.rolesLead')}
        </p>
        <div className="role-grid">
          {roles.map((r) => {
            const isActor = r.id === actor.roleId
            const open = editingRole === r.id
            return (
              <div key={r.id} className="role-card" data-active={isActor}>
                <div className="role-card__head">
                  <div style={{ minWidth: 0 }}>
                    <div className="row" style={{ gap: 6 }}>
                      <span className="t-sm" style={{ fontWeight: 620 }}>{roleLabel(r.id, r.name)}</span>
                      {r.kind === 'seeded' && <Badge tone="accent">{t('users.seeded')}</Badge>}
                      {r.kind === 'template' && <Badge tone="neutral">{t('users.template')}</Badge>}
                      {isActor && <Badge tone="success" dot>{t('users.you')}</Badge>}
                    </div>
                    <p className="t-xs t-muted" style={{ marginTop: 3 }}>{t(`roleDesc.${r.id}`, r.description)}</p>
                  </div>
                  <div className="role-card__count t-num">{r.permissions.length}<span className="t-2xs t-subtle">/34</span></div>
                </div>

                <div className="role-card__bar" aria-hidden="true">
                  <span style={{ width: `${(r.permissions.length / PERMISSIONS.length) * 100}%` }} />
                </div>

                <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 'var(--sp-3)' }}>
                  <Button size="sm" variant={open ? 'primary' : 'secondary'} icon={open ? 'chevronUp' : 'split'} onClick={() => guard('settings.roles.manage', () => setEditingRole(open ? null : r.id))}>
                    {open ? t('users.closeEditor') : t('users.editPermissions')}
                  </Button>
                  <Button size="sm" variant="ghost" icon="users" onClick={() => toast(t('users.membersHold', { n: members.filter((m) => m.roleId === r.id).length, role: roleLabel(r.id, r.name) }))}>
                    {t('users.memberCount', { n: members.filter((m) => m.roleId === r.id).length })}
                  </Button>
                </div>

                {open && (
                  <div className="role-card__domains">
                    {PERMISSION_DOMAINS.map((domain) => {
                      const codes = PERMISSIONS.filter((p) => p.domain === domain)
                      const held = codes.filter((c) => r.permissions.includes(c.code)).length
                      return (
                        <span key={domain} className="role-domain" data-full={held === codes.length}>
                          <span>{t(`permDomain.${domain}`, domain)}</span>
                          <span className="t-num">{held}/{codes.length}</span>
                        </span>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </Card>

      <Modal
        open={Boolean(editingRole)}
        onClose={() => setEditingRole(null)}
        size="lg"
        title={editingRole ? t('users.permTitle', { role: roleLabel(editingRole, roleName(editingRole)) }) : t('users.permissions')}
        description={t('users.permDesc')}
        footer={
          <>
            <span className="t-xs t-subtle" style={{ marginRight: 'auto' }}>
              {t('users.codesGranted', { n: editingRole ? roles.find((r) => r.id === editingRole)?.permissions.length ?? 0 : 0, total: PERMISSIONS.length })}
            </span>
            <Button variant="primary" onClick={() => setEditingRole(null)}>{t('action.done')}</Button>
          </>
        }
      >
        {editingRole && (() => {
          const r = roles.find((x) => x.id === editingRole)!
          const toggle = (code: PermissionCode, on: boolean) => {
            guard('settings.roles.manage', () => setRolePermissions(r.id, on ? r.permissions.filter((x) => x !== code) : [...r.permissions, code]))
          }
          return (
            <div className="perm-editor">
              {PERMISSION_DOMAINS.map((domain) => {
                const codes = PERMISSIONS.filter((p) => p.domain === domain)
                const held = codes.filter((c) => r.permissions.includes(c.code)).length
                return (
                  <section key={domain} className="perm-editor__group">
                    <header className="perm-editor__head">
                      <span>{t(`permDomain.${domain}`, domain)}</span>
                      <span className="t-2xs t-num t-subtle">{held}/{codes.length}</span>
                      <button
                        className="perm-editor__all"
                        onClick={() => {
                          const all = held === codes.length
                          guard('settings.roles.manage', () => setRolePermissions(r.id, all
                            ? r.permissions.filter((x) => !codes.some((c) => c.code === x))
                            : [...new Set([...r.permissions, ...codes.map((c) => c.code)])]))
                        }}
                      >
                        {held === codes.length ? t('users.clearAll') : t('users.grantAll')}
                      </button>
                    </header>
                    {codes.map((c) => {
                      const on = r.permissions.includes(c.code)
                      return (
                        <label key={c.code} className="perm-row" data-on={on}>
                          <input type="checkbox" checked={on} onChange={() => toggle(c.code, on)} />
                          <span className="perm-row__body">
                            <span className="perm-row__label">{t(`permLabel.${c.code}`, c.label)}</span>
                            <code className="perm-row__code">{c.code}</code>
                            <span className="perm-row__where">{t(`permWhere.${c.code}`, c.enforcedAt)}</span>
                          </span>
                        </label>
                      )
                    })}
                  </section>
                )
              })}
            </div>
          )
        })()}
      </Modal>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={t('users.addTitle', 'Add user')}
        description={t('users.addDesc', 'Create the account directly — the user is active immediately and can sign in with this password. No invitation is sent.')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>{t('action.cancel', 'Cancel')}</Button>
            <Button variant="primary" icon="check" onClick={addUser}>{t('users.add', 'Add user')}</Button>
          </>
        }
      >
        <div className="stack-4">
          <Field label={t('auth.fullName', 'Full name')} required htmlFor="add-name">
            <input id="add-name" className="input" value={newUser.name} onChange={(e) => setNewUser({ ...newUser, name: e.target.value })} placeholder="e.g. Sara Levi" autoFocus />
          </Field>
          <Field label={t('field.email')} required htmlFor="add-email">
            <input id="add-email" className="input" type="email" dir="ltr" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} placeholder="name@company.com" />
          </Field>
          <Field label={t('auth.password', 'Password')} required htmlFor="add-password" hint={t('users.passwordHint', 'At least 8 characters. Share it with the user so they can sign in.')}>
            <div className="control-with-add">
              <input id="add-password" className="input" dir="ltr" type={showPassword ? 'text' : 'password'} value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} placeholder="••••••••" autoComplete="new-password" />
              <button type="button" className="btn btn--ghost btn--sm option-add-btn" aria-pressed={showPassword} onClick={() => setShowPassword((v) => !v)}>
                <Icon name={showPassword ? 'eyeOff' : 'eye'} size={13} /> {showPassword ? t('action.hide', 'Hide') : t('action.show', 'Show')}
              </button>
            </div>
          </Field>
          <Field label={t('users.role')} hint={t('users.roleHint')}>
            <div className="stack-2">
              {roles.map((r) => (
                <label key={r.id} className="role-option" data-active={newUser.roleId === r.id}>
                  <input type="radio" name="add-role" checked={newUser.roleId === r.id} onChange={() => setNewUser({ ...newUser, roleId: r.id })} />
                  <span style={{ flex: 1 }}>
                    <span className="t-sm" style={{ fontWeight: 550, display: 'block' }}>{roleLabel(r.id, r.name)}</span>
                    <span className="t-2xs t-subtle">{t('users.permCount', { n: r.permissions.length })} · {t(`roleDesc.${r.id}`, r.description)}</span>
                  </span>
                  {newUser.roleId === r.id && <Icon name="check" size={14} style={{ color: 'var(--accent)' }} />}
                </label>
              ))}
            </div>
          </Field>
        </div>
      </Modal>

      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title={t('users.inviteTitle')}
        description={t('users.inviteDesc')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setInviteOpen(false)}>{t('common.cancel')}</Button>
            <Button variant="primary" icon="mail" onClick={sendInvite}>{t('users.sendInvitation')}</Button>
          </>
        }
      >
        <div className="stack-4">
          <Field label={t('field.email')} required htmlFor="inv-email">
            <input id="inv-email" className="input" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} placeholder="name@company.com" autoFocus />
          </Field>
          <Field label={t('users.role')} hint={t('users.roleHint')}>
            <div className="stack-2">
              {roles.map((r) => (
                <label key={r.id} className="role-option" data-active={invite.roleId === r.id}>
                  <input type="radio" name="role" checked={invite.roleId === r.id} onChange={() => setInvite({ ...invite, roleId: r.id })} />
                  <span style={{ flex: 1 }}>
                    <span className="t-sm" style={{ fontWeight: 550, display: 'block' }}>{roleLabel(r.id, r.name)}</span>
                    <span className="t-2xs t-subtle">{t('users.permCount', { n: r.permissions.length })} · {t(`roleDesc.${r.id}`, r.description)}</span>
                  </span>
                  {invite.roleId === r.id && <Icon name="check" size={14} style={{ color: 'var(--accent)' }} />}
                </label>
              ))}
            </div>
          </Field>
        </div>
      </Modal>

      <Modal
        open={Boolean(roleTarget)}
        onClose={() => setRoleTarget(null)}
        title={t('users.changeRoleTitle', { name: roleTarget?.name ?? '' })}
        footer={<Button variant="ghost" onClick={() => setRoleTarget(null)}>{t('action.done')}</Button>}
      >
        <div className="stack-2">
          {roles.map((r) => (
            <button
              key={r.id}
              className="role-option"
              data-active={roleTarget?.roleId === r.id}
              onClick={() => guard('settings.users.manage', () => {
                if (!roleTarget) return
                if (roleTarget.source === 'account') { if (accountError(updateAccount(roleTarget.id, { roleId: r.id }))) return }
                else if (!saveDemoMembers(demoMembers.map((item) => item.id === roleTarget.id ? { ...item, roleId: r.id } : item))) return
                toast(t('users.nowRole', { name: roleTarget.name, role: roleLabel(r.id, r.name) }))
                setRoleTarget(null)
              })}
            >
              <span style={{ flex: 1, textAlign: 'start' }}>
                <span className="t-sm" style={{ fontWeight: 550, display: 'block' }}>{roleLabel(r.id, r.name)}</span>
                <span className="t-2xs t-subtle">{t('users.permCount', { n: r.permissions.length })}</span>
              </span>
              {roleTarget?.roleId === r.id && <Icon name="check" size={14} style={{ color: 'var(--accent)' }} />}
            </button>
          ))}
        </div>
      </Modal>

      <Modal open={Boolean(passwordTarget)} onClose={closePassword}
        title={t('users.changePasswordTitle', { name: passwordTarget?.name ?? '' })}
        description={t('users.changePasswordDesc', 'Change this account password on this device. No email is sent. The account must sign in again.')}
        footer={<><Button variant="ghost" onClick={closePassword}>{t('common.cancel')}</Button><Button variant="primary" onClick={savePassword}>{t('users.savePassword', 'Save password')}</Button></>}>
        <div className="stack-4">
          <Field label={t('users.newPassword', 'New password')} required htmlFor="change-password" hint={t('auth.shortPassword', 'Use at least 8 characters for the password.')}>
            <input id="change-password" className="input" type="password" autoComplete="new-password" value={passwordDraft.password} onChange={(e) => setPasswordDraft({ ...passwordDraft, password: e.target.value })} />
          </Field>
          <Field label={t('auth.confirmPassword', 'Confirm password')} required htmlFor="confirm-change-password">
            <input id="confirm-change-password" className="input" type="password" autoComplete="new-password" value={passwordDraft.confirm} onChange={(e) => setPasswordDraft({ ...passwordDraft, confirm: e.target.value })} />
          </Field>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title={t('users.removeTitle', { name: removeTarget?.name ?? '' })}
        body={t('users.removeBody')}
        confirmLabel={t('users.remove')}
        onConfirm={() => guard('settings.users.manage', () => {
          if (!removeTarget) return
          if (removeTarget.source === 'account') { if (accountError(removeAccount(removeTarget.id))) return }
          else if (!saveDemoMembers(demoMembers.filter((item) => item.id !== removeTarget.id))) return
          toast(t('users.removed', { name: removeTarget.name }), 'warning')
          setRemoveTarget(null)
        })}
        onCancel={() => setRemoveTarget(null)}
      />
    </main>
  )
}

export function AuditHistory() {
  const t = useT()
  const { locale } = useI18n()
  const toast = useToast()
  const [filter, setFilter] = useState('all')
  const events = [
    { actor: 'Elena Petrova', action: t('audit.archivedCompany'), target: 'Ural Machinery', at: '2026-11-21T15:22:00Z', kind: 'record', tone: 'warning' },
    { actor: 'Lars Nielsen', action: t('audit.publishedForm', { v: 3 }), target: t('forms.companyRegistration'), at: '2026-11-21T18:05:00Z', kind: 'form', tone: 'info' },
    { actor: 'Ana Kovač', action: t('audit.imported', { n: 128 }), target: t('nav.companies'), at: '2026-11-22T07:40:00Z', kind: 'data', tone: 'info' },
    { actor: 'Marco Rossi', action: t('audit.changedRole', { name: 'Ruth Meyer' }), target: t('role.company-editor', 'Manager'), at: '2026-11-20T11:03:00Z', kind: 'access', tone: 'neutral' },
    { actor: t('audit.system'), action: t('audit.completedBackup'), target: t('app.org'), at: '2026-11-21T02:00:00Z', kind: 'system', tone: 'success' },
    { actor: 'Sofia Almeida', action: t('audit.capturedOffline'), target: 'Lumen Health Partners', at: '2026-11-22T07:25:00Z', kind: 'record', tone: 'info' },
    { actor: t('audit.system'), action: t('audit.syncConflict'), target: 'MediCore Labs', at: '2026-11-22T09:10:00Z', kind: 'system', tone: 'danger' },
    { actor: 'Elena Petrova', action: t('audit.exported', { n: 42 }), target: t('cat.logistics', 'Logistics'), at: '2026-11-20T16:44:00Z', kind: 'data', tone: 'neutral' },
  ]
  const filtered = filter === 'all' ? events : events.filter((e) => e.kind === filter)

  return (
    <main className="page">
      <PageHeader
        eyebrow={t('nav.operations')}
        title={t('nav.audit')}
        description={t('audit.description')}
        actions={<Button variant="secondary" icon="download" onClick={() => toast(t('audit.exportedLog'))}>{t('audit.exportLog')}</Button>}
      />
      <Card flush>
        <div className="toolbar">
          <select className="select select--sm" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={t('audit.filterEvents')} style={{ width: 'auto' }}>
            <option value="all">{t('audit.allEvents')}</option>
            <option value="record">{t('audit.recordChanges')}</option>
            <option value="form">{t('audit.formChanges')}</option>
            <option value="data">{t('audit.dataChanges')}</option>
            <option value="access">{t('audit.accessChanges')}</option>
            <option value="system">{t('audit.systemEvents')}</option>
          </select>
          <span className="t-xs t-subtle">{t('audit.events', { n: filtered.length })}</span>
        </div>
        <div className="timeline" style={{ padding: 'var(--sp-4) var(--sp-5)' }}>
          {filtered.map((e, i) => (
            <div key={i} className="timeline__item">
              <span className="timeline__dot" data-tone={e.tone} />
              <div style={{ flex: 1 }}>
                <div className="t-sm">
                  <strong style={{ fontWeight: 580 }}>{e.actor}</strong>{' '}
                  <span className="t-muted">{e.action}</span>{' '}
                  <span>{e.target}</span>
                </div>
                <div className="t-xs t-subtle" style={{ marginTop: 1 }}>{new Date(e.at).toLocaleString(locale)}</div>
              </div>
              <Badge tone="neutral">{t(`audit.kind.${e.kind}`, e.kind)}</Badge>
            </div>
          ))}
        </div>
      </Card>
    </main>
  )
}

export function Archive() {
  const t = useT()
  const toast = useToast()
  const { companies, restoreCompany } = useStore()
  const rows = companies
    .filter((c) => c.archived)
    .map((c) => ({
      id: c.id,
      name: c.name,
      city: c.city,
      at: c.updatedAt,
      reason: c.id === 'c-139' ? t('archive.divestment') : c.id === 'c-110' ? t('archive.contractEnded') : t('archive.byUser'),
    }))

  return (
    <main className="page">
      <PageHeader
        eyebrow={t('nav.operations')}
        title={t('nav.archive')}
        description={t('archive.description')}
        actions={<Button variant="secondary" icon="download" onClick={() => toast(t('archive.manifestExported'))}>{t('archive.exportManifest')}</Button>}
      />
      <Card flush>
        {rows.length === 0 ? (
          <EmptyState icon="archive" title={t('archive.nothing')} text={t('archive.nothingText')} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{t('archive.record')}</th><th>{t('common.city')}</th><th>{t('archive.reason')}</th><th>{t('archive.archivedCol')}</th><th style={{ width: 110 }} /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td style={{ fontWeight: 550 }}>{r.name}</td>
                    <td className="t-muted">{r.city}</td>
                    <td className="t-xs t-muted">{r.reason}</td>
                    <td className="t-xs t-muted">{relative(r.at)}</td>
                    <td>
                      <Button size="sm" variant="ghost" icon="backup" onClick={() => { restoreCompany(r.id); toast(t('archive.restored', { name: r.name })) }}>
                        {t('archive.restore')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </main>
  )
}

export { Toggle }
