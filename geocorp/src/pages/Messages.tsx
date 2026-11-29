import { useEffect, useRef, useState } from 'react'
import { Button, Card, ConfirmDialog, Modal, PageHeader, useToast } from '../components/ui/primitives'
import { Icon } from '../components/ui/Icon'
import { UserAvatar } from '../components/ProfilePhoto'
import { getSession, listMessageRecipients, subscribeAccounts, subscribeSession } from '../lib/auth'
import { conversationState, deleteConversation, isBlocked, isMessageRead, listOwnMessages, markConversationRead, MAX_ATTACHMENT_BYTES, MAX_MESSAGE_LENGTH, reportMessage, sendMessage, setArchived, setBlocked, subscribeSocial, type Attachment, type LocalMessage } from '../lib/localSocial'
import { useT } from '../lib/i18n'

type Folder = 'inbox' | 'sent' | 'unread' | 'archived' | 'contacts'
export function Messages() {
  const t = useT(), toast = useToast()
  const [tick, setTick] = useState(0)
  const [folder, setFolder] = useState<Folder>('inbox')
  const [selected, setSelected] = useState('')
  const [body, setBody] = useState('')
  const [query, setQuery] = useState('')
  const [attachment, setAttachment] = useState<Attachment>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<'delete' | 'block' | null>(null)
  const [reporting, setReporting] = useState<LocalMessage | null>(null)
  const [reason, setReason] = useState('')
  const [forwarding, setForwarding] = useState<LocalMessage | null>(null)
  const [forwardTo, setForwardTo] = useState('')
  const textRef = useRef<HTMLTextAreaElement>(null)
  const account = useRef(getSession()?.accountId)
  const selectedRef = useRef(selected); selectedRef.current = selected
  useEffect(() => {
    const refresh = () => setTick((n) => n + 1)
    const session = subscribeSession(() => { const id = getSession()?.accountId; if (id !== account.current) { account.current = id; setSelected(''); setBody(''); setAttachment(undefined); setReporting(null); setForwarding(null) } refresh() })
    const social = subscribeSocial(refresh), accounts = subscribeAccounts(refresh)
    return () => { session(); social(); accounts() }
  }, [])
  void tick
  const current = getSession()?.accountId
  const recipients = listMessageRecipients()
  const result = listOwnMessages()
  const messages = result.ok ? result.messages : []
  const contacts = [...recipients]
  for (const m of messages) {
    const id = m.from === current ? m.to : m.from
    if (id !== current && !contacts.some((c) => c.id === id)) contacts.push({ id, name: t('messages.unavailable') })
  }
  const other = (m: LocalMessage) => m.from === current ? m.to : m.from
  const matches = (m: LocalMessage) => !query.trim() || `${m.body} ${m.attachment?.name ?? ''}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  const filtered = contacts.filter((c) => {
    const thread = messages.filter((m) => other(m) === c.id)
    const archived = conversationState(c.id).archived
    const inFolder = folder === 'contacts' ? recipients.some((r) => r.id === c.id) : folder === 'archived' ? archived && thread.length > 0 : folder === 'sent' ? !archived && thread.some((m) => m.from === current) : folder === 'unread' ? !archived && thread.some((m) => m.to === current && !isMessageRead(m)) : !archived && thread.length > 0
    return inFolder && (!query.trim() || c.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) || thread.some(matches))
  }).sort((a, b) => {
    const last = (id: string) => messages.filter((m) => other(m) === id).at(-1)?.at ?? ''
    return last(b.id).localeCompare(last(a.id)) || a.name.localeCompare(b.name)
  })
  const contact = contacts.find((c) => c.id === selected)
  const canSend = recipients.some((c) => c.id === selected) && !isBlocked(selected)
  const conversation = messages.filter((m) => other(m) === selected && (matches(m) || contact?.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())))
  const fail = (code: string) => setError(code === 'recipient' ? t('messages.recipientError') : code === 'blocked' ? t('messages.blockedError') : code === 'message' ? t('messages.messageError') : code === 'type' ? t('messages.attachmentType') : code === 'size' ? t('messages.attachmentSize') : code === 'unauthorized' ? t('profile.sessionExpired') : t('messages.storageError'))
  const chooseContact = (id: string) => { if (selected !== id) { setBody(''); setAttachment(undefined) }; setSelected(id); setError('') }
  const send = (event: React.FormEvent) => {
    event.preventDefault()
    const r = sendMessage(selected, body, attachment)
    if (!r.ok) { fail(r.error); return }
    setBody(''); setAttachment(undefined); setError(''); toast(t('messages.sentLocal'))
  }
  const attach = (file?: File) => {
    setError('')
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain'].includes(file.type)) { setError(t('messages.attachmentType')); return }
    if (!file.size || file.size > MAX_ATTACHMENT_BYTES) { setError(t('messages.attachmentSize')); return }
    const originalUser = current, originalContact = selected
    setLoading(true)
    const reader = new FileReader()
    reader.onerror = () => { setLoading(false); setError(t('messages.attachmentError')) }
    reader.onload = () => {
      setLoading(false)
      if (getSession()?.accountId !== originalUser || selectedRef.current !== originalContact) return
      if (typeof reader.result !== 'string') { setError(t('messages.attachmentError')); return }
      setAttachment({ name: file.name.slice(0, 255), type: file.type, size: file.size, data: reader.result })
    }
    try { reader.readAsDataURL(file) } catch { setLoading(false); setError(t('messages.attachmentError')) }
  }
  const action = (result: { ok: true } | { ok: false; error: string }, success: string) => { if (!result.ok) { fail(result.error); return false }; setError(''); toast(success); return true }
  const folderItems: { id: Folder; label: string }[] = [{ id: 'inbox', label: t('messages.inbox') }, { id: 'sent', label: t('messages.sent') }, { id: 'unread', label: t('messages.unread') }, { id: 'archived', label: t('messages.archived') }, { id: 'contacts', label: t('messages.contacts') }]
  return <main className="page">
    <PageHeader eyebrow={t('nav.system')} title={t('nav.messages')} description={t('messages.description')} actions={<Button variant="primary" icon="plus" onClick={() => { setFolder('contacts'); setSelected(''); setQuery('') }}>{t('messages.new')}</Button>} />
    <div className="messages-layout">
      <Card className="messages-contacts">
        <div className="message-folders" aria-label={t('nav.messages')}>{folderItems.map((item) => <button key={item.id} type="button" aria-pressed={folder === item.id} onClick={() => { setFolder(item.id); setSelected(''); setError('') }}>{item.label}</button>)}</div>
        <label className="message-search"><Icon name="search" size={15} /><input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('messages.search')} aria-label={t('messages.search')} /></label>
        {!result.ok && <p className="auth-error" role="alert">{t('messages.storageError')}</p>}
        {filtered.length === 0 ? <p className="t-sm t-subtle">{t('messages.emptyFolder')}</p> : <ul className="messages-people">{filtered.map((c) => {
          const thread = messages.filter((m) => other(m) === c.id)
          const unread = thread.filter((m) => m.to === current && !isMessageRead(m)).length
          return <li key={c.id}><button type="button" className="messages-person" aria-pressed={selected === c.id} onClick={() => chooseContact(c.id)}><UserAvatar userId={c.id} name={c.name} /><span className="messages-person-name">{c.name}<small>{thread.at(-1)?.body || thread.at(-1)?.attachment?.name || t('messages.noMessages')}</small></span>{unread > 0 && <span className="nav-badge" aria-label={t('messages.unread')}>{unread}</span>}</button></li>
        })}</ul>}
      </Card>
      <Card className="messages-conversation">
        {!contact ? <div className="messages-placeholder"><Icon name="mail" size={28} /><h2>{t('messages.chooseTitle')}</h2><p>{t('messages.chooseHelp')}</p></div> : <>
          <div className="messages-heading"><UserAvatar userId={contact.id} name={contact.name} /><h2>{contact.name}</h2></div>
          <div className="message-toolbar">
            <Button size="sm" icon="check" onClick={() => action(markConversationRead(selected), t('messages.markedRead'))}>{t('messages.markRead')}</Button>
            <Button size="sm" icon="archive" onClick={() => { const archived = !conversationState(selected).archived; if (action(setArchived(selected, archived), archived ? t('messages.archivedDone') : t('messages.unarchivedDone'))) setFolder(archived ? 'archived' : 'inbox') }}>{conversationState(selected).archived ? t('messages.unarchive') : t('messages.archive')}</Button>
            <Button size="sm" icon="trash" onClick={() => setConfirm('delete')}>{t('messages.delete')}</Button>
            <Button size="sm" icon="shield" onClick={() => setConfirm('block')}>{isBlocked(selected) ? t('messages.unblock') : t('messages.block')}</Button>
          </div>
          <div className="messages-history" aria-live="polite" aria-label={t('messages.history')}>
            {conversation.length === 0 ? <p className="t-sm t-subtle">{t('messages.noMessages')}</p> : conversation.map((m) => <article key={m.id} className="message-row" data-own={m.from === current || undefined}>
              <UserAvatar userId={m.from} name={m.from === current ? getSession()?.name ?? '' : contact.name} />
              <div className="message-bubble" data-own={m.from === current || undefined}>
                <strong className="t-xs">{m.from === current ? getSession()?.name : contact.name}</strong><p>{m.body}</p>
                {m.attachment?.type.startsWith('image/') && <img className="message-image" src={m.attachment.data} alt={m.attachment.name} />}
                {m.attachment && <a className="message-attachment" href={m.attachment.data} download={m.attachment.name}><Icon name="download" size={14} />{m.attachment.name}</a>}
                <time dateTime={m.at}>{new Date(m.at).toLocaleString()}</time>
                {m.from === current && <span className="t-xs t-subtle">{isMessageRead(m) ? t('messages.read') : t('messages.savedLocal')}</span>}
                <div className="message-actions"><button type="button" disabled={!canSend} onClick={() => textRef.current?.focus()}>{t('messages.reply')}</button><button type="button" onClick={() => { setForwarding(m); setForwardTo('') }}>{t('messages.forward')}</button><button type="button" onClick={() => { setReporting(m); setReason('') }}>{t('messages.report')}</button></div>
              </div>
            </article>)}
          </div>
          {canSend ? <form className="messages-compose" onSubmit={send}>
            <label htmlFor="message-body">{t('messages.write')}</label>
            <textarea ref={textRef} id="message-body" className="input" rows={3} maxLength={MAX_MESSAGE_LENGTH} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t('messages.placeholder')} />
            <div className="attachment-controls"><label className="btn btn--secondary btn--sm" htmlFor="message-file"><Icon name="upload" size={15} />{t('messages.attach')}</label><input id="message-file" className="visually-hidden-file" type="file" accept="image/jpeg,image/png,image/webp,application/pdf,text/plain" disabled={loading} onChange={(e) => { attach(e.target.files?.[0]); e.target.value = '' }} />{attachment && <><span className="t-xs">{attachment.name}</span><Button size="sm" variant="ghost" onClick={() => setAttachment(undefined)}>{t('messages.removeAttachment')}</Button></>}</div>
            <p className="t-xs t-subtle">{t('messages.attachmentHint')}</p>
            {loading && <p role="status">{t('messages.loadingAttachment')}</p>}
            {error && <p className="auth-error" role="alert">{error}</p>}
            <div className="messages-compose-actions"><span className="t-xs t-subtle">{body.length} / {MAX_MESSAGE_LENGTH}</span><Button type="submit" variant="primary" icon="mail" disabled={loading || (!body.trim() && !attachment)}>{t('messages.send')}</Button></div>
          </form> : <p className="t-sm t-subtle">{isBlocked(selected) ? t('messages.youBlocked') : t('messages.cannotReply')}</p>}
          {error && !canSend && <p className="auth-error" role="alert">{error}</p>}
        </>}
      </Card>
    </div>
    <ConfirmDialog open={confirm === 'delete'} onCancel={() => setConfirm(null)} onConfirm={() => { if (action(deleteConversation(selected), t('messages.deletedDone'))) setSelected(''); setConfirm(null) }} title={t('messages.delete')} body={t('messages.deleteConfirm')} confirmLabel={t('messages.delete')} />
    <ConfirmDialog open={confirm === 'block'} onCancel={() => setConfirm(null)} onConfirm={() => { const blocking = !isBlocked(selected); action(setBlocked(selected, blocking), blocking ? t('messages.blockedDone') : t('messages.unblockedDone')); setConfirm(null) }} title={isBlocked(selected) ? t('messages.unblock') : t('messages.block')} body={isBlocked(selected) ? t('messages.unblockConfirm') : t('messages.blockConfirm')} confirmLabel={isBlocked(selected) ? t('messages.unblock') : t('messages.block')} />
    {reporting && <Modal open title={t('messages.report')} description={t('messages.reportHelp')} onClose={() => setReporting(null)} footer={<><Button variant="ghost" onClick={() => setReporting(null)}>{t('common.cancel')}</Button><Button variant="primary" disabled={!reason.trim()} onClick={() => { if (action(reportMessage(reporting.id, reason), t('messages.reported'))) setReporting(null) }}>{t('messages.report')}</Button></>}><label htmlFor="report-reason">{t('messages.reason')}</label><textarea id="report-reason" className="input" maxLength={500} rows={4} value={reason} onChange={(e) => setReason(e.target.value)} />{error && <p className="auth-error" role="alert">{error}</p>}</Modal>}
    {forwarding && <Modal open title={t('messages.forward')} description={t('messages.forwardHelp')} onClose={() => setForwarding(null)} footer={<><Button variant="ghost" onClick={() => setForwarding(null)}>{t('common.cancel')}</Button><Button variant="primary" disabled={!forwardTo} onClick={() => { if (action(sendMessage(forwardTo, forwarding.body, forwarding.attachment), t('messages.sentLocal'))) setForwarding(null) }}>{t('messages.forward')}</Button></>}><label htmlFor="forward-to">{t('messages.chooseRecipient')}</label><select id="forward-to" className="input" value={forwardTo} onChange={(e) => setForwardTo(e.target.value)}><option value="">{t('messages.chooseRecipient')}</option>{recipients.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>{error && <p className="auth-error" role="alert">{error}</p>}</Modal>}
  </main>
}
