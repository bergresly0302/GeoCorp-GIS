import { useEffect, useState } from 'react'
import { initials } from '../lib/format'
import { getSession, subscribeSession } from '../lib/auth'
import { MAX_PHOTO_BYTES, ownPhoto, saveOwnPhoto, subscribeSocial } from '../lib/localSocial'
import { useT } from '../lib/i18n'
import { Button, Modal } from './ui/primitives'

export function OwnAvatar({ name }: { name: string }) {
  const [photo, setPhoto] = useState(ownPhoto)
  useEffect(() => {
    const refresh = () => setPhoto(ownPhoto())
    const social = subscribeSocial(refresh)
    const session = subscribeSession(refresh)
    return () => { social(); session() }
  }, [])
  return <span className="avatar avatar--md">{photo ? <img className="profile-avatar-image" src={photo} alt="" /> : initials(name)}</span>
}

export function ProfilePhotoDialog({ onClose }: { onClose: () => void }) {
  const t = useT()
  const [photo, setPhoto] = useState(ownPhoto)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const accountId = getSession()?.accountId
    return subscribeSession(() => {
      if (getSession()?.accountId !== accountId) onClose()
    })
  }, [onClose])
  const upload = (file?: File) => {
    setError('')
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { setError(t('profile.invalidType')); return }
    if (file.size > MAX_PHOTO_BYTES || !file.size) { setError(t('profile.invalidSize')); return }
    const accountId = getSession()?.accountId
    if (!accountId) { setError(t('profile.sessionExpired')); return }
    setBusy(true)
    const reader = new FileReader()
    reader.onerror = () => { setBusy(false); setError(t('profile.readError')) }
    reader.onload = () => {
      const data = typeof reader.result === 'string' ? reader.result : ''
      // Decode first so renamed/corrupt files do not replace a working avatar.
      const image = new Image()
      image.onerror = () => { setBusy(false); setError(t('profile.readError')) }
      image.onload = () => {
        setBusy(false)
        const result = saveOwnPhoto(accountId, data)
        if (!result.ok) { setError(result.error === 'unauthorized' ? t('profile.sessionExpired') : result.error === 'type' ? t('profile.invalidType') : result.error === 'size' ? t('profile.invalidSize') : t('profile.storageError')); return }
        setPhoto(ownPhoto())
      }
      image.src = data
    }
    try { reader.readAsDataURL(file) } catch { setBusy(false); setError(t('profile.readError')) }
  }
  const remove = () => {
    const id = getSession()?.accountId
    const result = id ? saveOwnPhoto(id, null) : { ok: false as const, error: 'unauthorized' as const }
    if (!result.ok) { setError(result.error === 'unauthorized' ? t('profile.sessionExpired') : t('profile.storageError')); return }
    setPhoto(null); setError('')
  }
  return <Modal open onClose={onClose} title={t('profile.title')} description={t('profile.description')}
    footer={<><Button variant="ghost" onClick={onClose}>{t('action.close')}</Button>{photo && <Button variant="danger" disabled={busy} onClick={remove}>{t('profile.remove')}</Button>}</>}>
    <div className="profile-photo-editor">
      <div className="profile-photo-preview">{photo ? <img src={photo} alt={t('profile.preview')} /> : <span><OwnAvatar name={getSession()?.name ?? ''} /></span>}</div>
      <label className="field__label" htmlFor="profile-photo-upload">{t('profile.choose')}</label>
      <input id="profile-photo-upload" type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} />
      <p className="t-xs t-subtle">{t('profile.hint')}</p>
      {busy && <p className="t-xs">{t('profile.reading')}</p>}
      {error && <p className="auth-error" role="alert">{error}</p>}
    </div>
  </Modal>
}
