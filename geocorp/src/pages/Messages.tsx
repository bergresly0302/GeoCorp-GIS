import { useEffect, useRef, useState } from 'react'
import { Button, Card, PageHeader } from '../components/ui/primitives'
import { Icon } from '../components/ui/Icon'
import { getSession, listMessageRecipients, subscribeAccounts, subscribeSession } from '../lib/auth'
import { listOwnMessages, MAX_MESSAGE_LENGTH, sendMessage, subscribeSocial, type LocalMessage } from '../lib/localSocial'
import { useT } from '../lib/i18n'

export function Messages() {
  const t = useT()
  const [tick, setTick] = useState(0)
  const [selected, setSelected] = useState('')
  const [body, setBody] = useState('')
  const [error, setError] = useState('')
  const account = useRef(getSession()?.accountId)
  useEffect(() => {
    const refresh = () => setTick((n) => n + 1)
    const session = subscribeSession(() => { const id = getSession()?.accountId; if (id !== account.current) { account.current = id; setSelected(''); setBody('') } refresh() })
    const social = subscribeSocial(refresh)
    const accounts = subscribeAccounts(refresh)
    return () => { session(); social(); accounts() }
  }, [])
  void tick
  const current = getSession()?.accountId
  const recipients = listMessageRecipients()
  const result = listOwnMessages()
  const messages: LocalMessage[] = result.ok ? result.messages : []
  const contacts = [...recipients]
  for (const m of messages) {
    const id = m.from === current ? m.to : m.from
    if (id !== current && !contacts.some((c) => c.id === id)) contacts.push({ id, name: t('messages.unavailable') })
  }
  const contact = contacts.find((c) => c.id === selected)
  const canSend = recipients.some((c) => c.id === selected)
  const conversation = messages.filter((m) => (m.from === current && m.to === selected) || (m.to === current && m.from === selected))
  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const sent = sendMessage(selected, body)
    if (sent.ok) { setBody(''); setError(''); return }
    setError(sent.error === 'recipient' ? t('messages.recipientError') : sent.error === 'message' ? t('messages.messageError') : sent.error === 'unauthorized' ? t('profile.sessionExpired') : t('messages.storageError'))
  }
  return <main className="page">
    <PageHeader eyebrow={t('nav.system')} title={t('nav.messages')} description={t('messages.description')} />
    <div className="messages-layout">
      <Card className="messages-contacts">
        <h2>{t('messages.people')}</h2>
        <p className="t-xs t-subtle">{t('messages.peopleHelp')}</p>
        {contacts.length === 0 ? <p className="t-sm t-subtle">{t('messages.noPeople')}</p> :
          <ul className="messages-people">{contacts.map((c) => <li key={c.id}><button type="button" className="messages-person" aria-pressed={selected === c.id} onClick={() => { if (selected !== c.id) setBody(''); setSelected(c.id); setError('') }}><Icon name="user" size={16} /><span>{c.name}</span></button></li>)}</ul>}
      </Card>
      <Card className="messages-conversation">
        {!contact ? <div className="messages-placeholder"><Icon name="mail" size={28} /><h2>{t('messages.chooseTitle')}</h2><p>{t('messages.chooseHelp')}</p></div> : <>
          <div className="messages-heading"><Icon name="user" size={18} /><h2>{contact.name}</h2></div>
          {!result.ok && <p className="auth-error" role="alert">{t('messages.storageError')}</p>}
          <div className="messages-history" aria-live="polite" aria-label={t('messages.history')}>
            {conversation.length === 0 ? <p className="t-sm t-subtle">{t('messages.noMessages')}</p> : conversation.map((m) => <div key={m.id} className="message-bubble" data-own={m.from === current || undefined}>
              <p>{m.body}</p><time dateTime={m.at}>{new Date(m.at).toLocaleString()}</time>
            </div>)}
          </div>
          {canSend ? <form className="messages-compose" onSubmit={submit}>
            <label htmlFor="message-body">{t('messages.write')}</label>
            <textarea id="message-body" className="input" rows={3} maxLength={MAX_MESSAGE_LENGTH} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t('messages.placeholder')} />
            {error && <p className="auth-error" role="alert">{error}</p>}
            <div className="messages-compose-actions"><span className="t-xs t-subtle">{body.length} / {MAX_MESSAGE_LENGTH}</span><Button type="submit" variant="primary" icon="mail" disabled={!body.trim()}>{t('messages.send')}</Button></div>
          </form> : <p className="t-sm t-subtle">{t('messages.cannotReply')}</p>}
        </>}
      </Card>
    </div>
  </main>
}
