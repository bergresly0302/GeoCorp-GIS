import { useEffect, useRef, useState } from 'react'
import { initials } from '../lib/format'
import { getSession, subscribeSession } from '../lib/auth'
import { contactPhoto, MAX_PHOTO_BYTES, ownPhoto, photoVisibility, saveOwnPhoto, setPhotoVisibility, subscribeSocial } from '../lib/localSocial'
import { useT } from '../lib/i18n'
import { Button, ConfirmDialog, Modal } from './ui/primitives'

export function UserAvatar({ userId, name, large = false }: { userId?: string; name: string; large?: boolean }) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const refresh = () => setTick((value) => value + 1)
    const social = subscribeSocial(refresh), session = subscribeSession(refresh)
    return () => { social(); session() }
  }, [])
  const photo = userId ? contactPhoto(userId) : ownPhoto()
  return <span className={`avatar ${large ? 'avatar--lg' : 'avatar--md'}`} aria-hidden="true">{photo ? <img className="profile-avatar-image" src={photo} alt="" /> : initials(name)}</span>
}
export function OwnAvatar({ name }: { name: string }) { return <UserAvatar name={name} /> }

export function ProfilePhotoDialog({ onClose }: { onClose: () => void }) {
  const t = useT()
  const accountId = useRef(getSession()?.accountId)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [photo, setPhoto] = useState(ownPhoto)
  const [visibility, setVisibility] = useState(photoVisibility)
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  const [zoom, setZoom] = useState(1)
  const [x, setX] = useState(0)
  const [y, setY] = useState(0)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  useEffect(() => subscribeSession(() => { if (getSession()?.accountId !== accountId.current) onClose() }), [onClose])
  useEffect(() => {
    if (!image || !canvas.current) return
    const context = canvas.current.getContext('2d')
    if (!context) return
    const scale = Math.max(512 / image.naturalWidth, 512 / image.naturalHeight) * zoom
    const width = image.naturalWidth * scale, height = image.naturalHeight * scale
    context.clearRect(0, 0, 512, 512)
    context.drawImage(image, (512 - width) * (x + 1) / 2, (512 - height) * (y + 1) / 2, width, height)
  }, [image, zoom, x, y])
  const upload = (file?: File) => {
    setError(''); setStatus('')
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { setError(t('profile.invalidType')); return }
    if (file.size > MAX_PHOTO_BYTES || !file.size) { setError(t('profile.invalidSize')); return }
    setBusy(true)
    const reader = new FileReader()
    reader.onerror = () => { setBusy(false); setError(t('profile.readError')) }
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => { setBusy(false); setError(t('profile.readError')) }
      img.onload = () => { setBusy(false); if (!img.naturalWidth || !img.naturalHeight) { setError(t('profile.readError')); return }; setImage(img); setZoom(1); setX(0); setY(0) }
      img.src = typeof reader.result === 'string' ? reader.result : ''
    }
    try { reader.readAsDataURL(file) } catch { setBusy(false); setError(t('profile.readError')) }
  }
  const save = () => {
    if (!image || !canvas.current || !accountId.current) return
    try {
      if (!canvas.current.getContext('2d')) { setError(t('profile.readError')); return }
      const result = saveOwnPhoto(accountId.current, canvas.current.toDataURL('image/jpeg', 0.86))
      if (!result.ok) { setError(result.error === 'unauthorized' ? t('profile.sessionExpired') : t('profile.storageError')); return }
      setPhoto(ownPhoto()); setImage(null); setError(''); setStatus(t('profile.saved'))
    } catch { setError(t('profile.readError')) }
  }
  const remove = () => {
    setConfirm(false)
    const result = accountId.current ? saveOwnPhoto(accountId.current, null) : { ok: false as const, error: 'unauthorized' as const }
    if (!result.ok) { setError(result.error === 'unauthorized' ? t('profile.sessionExpired') : t('profile.storageError')); return }
    setPhoto(null); setImage(null); setError(''); setStatus(t('profile.deleted'))
  }
  const savePrivacy = (value: 'private' | 'contacts') => {
    if (getSession()?.accountId !== accountId.current) { setError(t('profile.sessionExpired')); return }
    const result = setPhotoVisibility(value)
    if (!result.ok) { setError(t('profile.storageError')); return }
    setVisibility(value); setError(''); setStatus(t('profile.privacySaved'))
  }
  return <>
    <Modal open onClose={onClose} title={t('profile.title')} description={t('profile.description')}
      footer={<><Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>{photo && <Button variant="danger" disabled={busy} onClick={() => setConfirm(true)}>{t('profile.deleteImage')}</Button>}<Button variant="primary" disabled={!image || busy} onClick={save}>{t('profile.saveChanges')}</Button></>}>
      <div className="profile-photo-editor">
        {image ? <canvas ref={canvas} width={512} height={512} className="crop-preview" aria-label={t('profile.cropPreview')} /> : <div className="profile-photo-preview">{photo ? <img src={photo} alt={t('profile.preview')} /> : <UserAvatar name={getSession()?.name ?? ''} large />}</div>}
        <label className="btn btn--secondary profile-upload" htmlFor="profile-photo-upload">{photo ? t('profile.changeImage') : t('profile.uploadImage')}</label>
        <input id="profile-photo-upload" className="visually-hidden-file" type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} />
        <p className="t-xs t-subtle">{t('profile.cropHint')}</p>
        {image && <div className="crop-controls">
          <label>{t('profile.zoom')} <input type="range" min="1" max="3" step="0.01" value={zoom} onChange={(e) => setZoom(Number(e.target.value))} /></label>
          <label>{t('profile.horizontal')} <input type="range" min="-1" max="1" step="0.01" value={x} onChange={(e) => setX(Number(e.target.value))} /></label>
          <label>{t('profile.vertical')} <input type="range" min="-1" max="1" step="0.01" value={y} onChange={(e) => setY(Number(e.target.value))} /></label>
        </div>}
        <label htmlFor="profile-visibility">{t('profile.visibility')}</label>
        <select id="profile-visibility" className="input" value={visibility} onChange={(e) => savePrivacy(e.target.value as 'private' | 'contacts')}><option value="private">{t('profile.private')}</option><option value="contacts">{t('profile.contacts')}</option></select>
        <p className="t-xs t-subtle">{t('profile.privacyNote')}</p>
        {busy && <p className="t-xs" role="status">{t('profile.reading')}</p>}
        {status && <p className="t-sm" role="status">{status}</p>}
        {error && <p className="auth-error" role="alert">{error}</p>}
      </div>
    </Modal>
    <ConfirmDialog open={confirm} onCancel={() => setConfirm(false)} onConfirm={remove} title={t('profile.deleteImage')} body={t('profile.deleteConfirm')} confirmLabel={t('profile.deleteImage')} />
  </>
}
