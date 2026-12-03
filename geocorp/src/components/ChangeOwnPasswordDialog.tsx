import { useState } from 'react'
import { Button, Field, Modal, useToast } from './ui/primitives'
import { changeOwnPassword } from '../lib/auth'
import { useT } from '../lib/i18n'

/** Self-service never accepts another account id. Successful changes invalidate
 * the local session, requiring the user to sign in again. */
export function ChangeOwnPasswordDialog({ onClose }: { onClose: () => void }) {
  const t = useT()
  const toast = useToast()
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const save = () => {
    if (password !== confirm) { setError(t('auth.mismatch', 'Passwords do not match.')); return }
    const result = changeOwnPassword(current, password)
    if (!result.ok) {
      setError(result.error === 'current-password' ? t('users.currentPasswordIncorrect', 'The current password is incorrect.')
        : result.error === 'password' ? t('auth.shortPassword', 'Use at least 8 characters for the password.')
          : result.error === 'unauthorized' ? t('users.sessionExpired', 'Your session has expired. Sign in and try again.')
            : t('auth.storageError', 'Account storage is unavailable. Enable site storage and try again.'))
      return
    }
    onClose()
    toast(t('users.ownPasswordChanged', 'Password changed. Please sign in again.'))
  }
  return <Modal open onClose={onClose} title={t('users.ownPasswordTitle', 'Change your password')}
    description={t('users.ownPasswordDescription', 'Enter your current password. After saving, sign in again with the new password.')}
    footer={<><Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" onClick={save}>{t('users.savePassword', 'Save password')}</Button></>}>
    <div className="stack-4">
      <Field label={t('users.currentPassword', 'Current password')} required htmlFor="own-current-password">
        <input id="own-current-password" className="input" type="password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} />
      </Field>
      <Field label={t('users.newPassword', 'New password')} required htmlFor="own-new-password" hint={t('auth.shortPassword', 'Use at least 8 characters for the password.')}>
        <input id="own-new-password" className="input" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />
      </Field>
      <Field label={t('auth.confirmPassword', 'Confirm password')} required htmlFor="own-confirm-password">
        <input id="own-confirm-password" className="input" type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} />
      </Field>
      {error && <p className="auth-error" role="alert">{error}</p>}
    </div>
  </Modal>
}
