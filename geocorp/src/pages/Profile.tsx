import { useState } from 'react'
import { Button, Card, PageHeader } from '../components/ui/primitives'
import { ProfilePhotoDialog, UserAvatar } from '../components/ProfilePhoto'
import { getSession } from '../lib/auth'
import { useT } from '../lib/i18n'

export function Profile() {
  const t = useT()
  const session = getSession()
  const [open, setOpen] = useState(false)
  return <main className="page"><PageHeader eyebrow={t('header.account')} title={t('profile.pageTitle')} description={t('profile.description')} />
    <Card><div className="profile-summary"><UserAvatar name={session?.name ?? ''} large /><div><h2>{session?.name}</h2><p className="t-sm t-subtle">{session?.email}</p></div><Button icon="image" onClick={() => setOpen(true)}>{t('profile.title')}</Button></div></Card>
    {open && <ProfilePhotoDialog onClose={() => setOpen(false)} />}
  </main>
}
