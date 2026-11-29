import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { Simulate } from 'react-dom/test-utils'
import { authenticate, createManagedAccount, startSession } from '../src/lib/auth'
import { adminRemovePhoto, contactPhoto, conversationState, deleteConversation, isBlocked, isMessageRead, listOwnMessages, listReports, markConversationRead, reportMessage, resolveReport, saveOwnPhoto, sendMessage, setArchived, setBlocked, setPhotoVisibility, unreadCount } from '../src/lib/localSocial'
import { I18nProvider } from '../src/lib/i18n'
import { ToastProvider } from '../src/components/ui/primitives'
import { Messages } from '../src/pages/Messages'
import { SocialAdmin } from '../src/pages/SocialAdmin'
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://example.test' })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, FileReader: dom.window.FileReader, IS_REACT_ACT_ENVIRONMENT: true })
Object.assign(dom.window.HTMLElement.prototype, { attachEvent() {}, detachEvent() {} })
const admin = authenticate('elena@acme-holding.com', 'demo1234'); assert.ok(admin.ok); startSession(admin.account)
const make = (name: string) => { const r = createManagedAccount({ name, email: `${name.toLowerCase()}@example.test`, roleId: 'viewer', password: 'password123' }); assert.ok(r.ok); return r.account }
const alice = make('Alice'), bob = make('Bob'), eve = make('Eve')
startSession(alice)
const photo = 'data:image/png;base64,YQ=='
assert.deepEqual(saveOwnPhoto(alice.id, photo), { ok: true })
startSession(bob)
assert.equal(contactPhoto(alice.id), null, 'existing photos default to only-me')
assert.deepEqual(adminRemovePhoto(alice.id), { ok: false, error: 'unauthorized' })
startSession(alice)
assert.deepEqual(setPhotoVisibility('contacts'), { ok: true })
const attachment = { name: 'note.txt', type: 'text/plain', size: 1, data: 'data:text/plain;base64,YQ==' }
assert.deepEqual(sendMessage(bob.id, 'Hello Bob', attachment), { ok: true })
const sent = listOwnMessages(); assert.ok(sent.ok); const first = sent.messages[0]
assert.equal(isMessageRead(first), false)
assert.deepEqual(sendMessage(bob.id, '', { ...attachment, size: 2 }), { ok: false, error: 'type' }, 'forged file length is rejected')
assert.deepEqual(sendMessage(bob.id, '', { ...attachment, type: 'text/html', data: 'data:text/html;base64,YQ==' }), { ok: false, error: 'type' })
const storageSet = dom.window.Storage.prototype.setItem
dom.window.Storage.prototype.setItem = function (key, value) { if (key.startsWith('geocorp.social.v2.')) throw new Error('Storage full'); return storageSet.call(this, key, value) }
try {
  assert.deepEqual(setArchived(bob.id, true), { ok: false, error: 'storage' })
  assert.equal(conversationState(bob.id).archived, false, 'failed archive does not claim success')
  assert.deepEqual(reportMessage(first.id, 'report'), { ok: false, error: 'storage' })
  assert.deepEqual(setPhotoVisibility('private'), { ok: false, error: 'storage' })
} finally { dom.window.Storage.prototype.setItem = storageSet }
startSession(bob)
assert.equal(contactPhoto(alice.id), photo, 'opted-in photo appears to another local account')
assert.equal(unreadCount(), 1)
assert.deepEqual(markConversationRead(alice.id), { ok: true })
assert.equal(unreadCount(), 0)
assert.equal(isMessageRead(first), true)
assert.deepEqual(reportMessage(first.id, '  abusive content  '), { ok: true })
assert.equal(listReports().length, 0, 'report list is admin-only')
assert.deepEqual(resolveReport('any'), { ok: false, error: 'unauthorized' })
assert.deepEqual(setArchived(alice.id, true), { ok: true })
assert.equal(conversationState(alice.id).archived, true)
assert.deepEqual(deleteConversation(alice.id), { ok: true })
assert.equal(listOwnMessages().ok && (listOwnMessages() as { ok: true; messages: unknown[] }).messages.length, 0)
startSession(alice)
assert.equal(isMessageRead(first), true, 'sender can see recipient read receipt')
assert.equal(conversationState(bob.id).archived, false, 'archive is per user')
const visible = listOwnMessages(); assert.ok(visible.ok); assert.equal(visible.messages.length, 1, 'delete does not remove recipient copy')
assert.deepEqual(sendMessage(bob.id, 'New message'), { ok: true })
startSession(bob)
const after = listOwnMessages(); assert.ok(after.ok); assert.deepEqual(after.messages.map((m) => m.body), ['New message'], 'new messages appear after deletion')
assert.deepEqual(setBlocked(alice.id, true), { ok: true }); assert.equal(isBlocked(alice.id), true)
assert.deepEqual(sendMessage(alice.id, 'Blocked'), { ok: false, error: 'blocked' })
startSession(alice)
assert.deepEqual(sendMessage(bob.id, 'Blocked'), { ok: false, error: 'blocked' }, 'recipient block is enforced in local API')
startSession(bob); assert.deepEqual(setBlocked(alice.id, false), { ok: true })
startSession(admin.account)
const reports = listReports(); assert.equal(reports.length, 1); assert.equal(reports[0].reason, 'abusive content'); assert.equal(reports[0].attachmentName, 'note.txt')
assert.deepEqual(resolveReport(reports[0].id), { ok: true }); assert.equal(listReports()[0].resolved, true)
assert.deepEqual(adminRemovePhoto(alice.id), { ok: true })
startSession(alice); assert.equal(contactPhoto(alice.id), null)
// End-to-end folder, search, read and report controls using the UI.
startSession(bob)
const host = document.getElementById('root')!, root = createRoot(host)
await act(async () => root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><Messages /></ToastProvider></I18nProvider></MemoryRouter>))
const button = (s: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === s) as HTMLButtonElement | undefined
const click = async (s: string) => { assert.ok(button(s), `button: ${s}`); await act(async () => button(s)!.click()) }
const person = (s: string) => Array.from(document.querySelectorAll('.messages-person')).find((b) => b.querySelector('.messages-person-name')?.textContent?.startsWith(s)) as HTMLButtonElement | undefined
await click('Unread'); assert.ok(person('Alice'))
await act(async () => person('Alice')!.click())
assert.ok(document.body.textContent?.includes('New message'))
await click('Mark as read'); assert.equal(unreadCount(), 0)
await click('Archive'); assert.equal(conversationState(alice.id).archived, true)
assert.ok(document.body.textContent?.includes('New message'))
await click('Unarchive'); assert.equal(conversationState(alice.id).archived, false)
await click('Reply'); assert.equal(document.activeElement?.id, 'message-body')
await click('Forward')
const forwardSelect = document.querySelector('#forward-to') as HTMLSelectElement
await act(async () => { forwardSelect.value = eve.id; Simulate.change(forwardSelect) })
await act(async () => { const dialog = document.querySelector('[role="dialog"]')!; const forward = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Forward')!; forward.click() })
assert.ok(!document.querySelector('#forward-to'), 'forward dialog closes on success')
await click('Report message')
const reportInput = document.querySelector('#report-reason') as HTMLTextAreaElement
await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!.call(reportInput, 'UI report'); Simulate.change(reportInput) })
await act(async () => { const dialog = document.querySelector('[role="dialog"]')!; Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Report message')!.click() })
assert.ok(!document.querySelector('#report-reason'), 'report dialog closes on success')
await click('Block user')
await act(async () => { const dialog = document.querySelector('[role="dialog"]')!; Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Block user')!.click() })
assert.equal(isBlocked(alice.id), true); assert.ok(document.body.textContent?.includes('You blocked this user'))
await click('Unblock user')
await act(async () => { const dialog = document.querySelector('[role="dialog"]')!; Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Unblock user')!.click() })
assert.equal(isBlocked(alice.id), false)
const fileInput = document.querySelector('#message-file') as HTMLInputElement
Object.defineProperty(fileInput, 'files', { configurable: true, value: [new dom.window.File(['note'], 'memo.txt', { type: 'text/plain' })] })
await act(async () => { Simulate.change(fileInput); await new Promise((resolve) => setTimeout(resolve, 40)) })
assert.ok(document.body.textContent?.includes('memo.txt'))
await click('Send')
assert.ok(document.querySelector('a[download="memo.txt"]'), 'attachment can be downloaded')
await act(async () => { assert.deepEqual(sendMessage(alice.id, 'PRIVATE-UNREPORTED'), { ok: true }) })
const search = document.querySelector('input[aria-label="Search conversations and messages"]') as HTMLInputElement
await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(search, 'no such text'); Simulate.change(search) })
assert.ok(document.body.textContent?.includes('No conversations found'))
await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(search, ''); Simulate.change(search) })
await click('Delete conversation')
await act(async () => { const dialog = document.querySelector('[role="dialog"]')!; Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Delete conversation')!.click() })
assert.equal(document.querySelector('.message-bubble'), null, 'confirmed deletion hides this account’s conversation')
await act(async () => root.unmount())
// Admin screen presents report queue, not all unreported communications.
startSession(admin.account)
const second = createRoot(host)
await act(async () => second.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><SocialAdmin /></ToastProvider></I18nProvider></MemoryRouter>))
assert.ok(document.body.textContent?.includes('abusive content'))
assert.ok(document.body.textContent?.includes('Hello Bob'))
assert.ok(!document.body.textContent?.includes('PRIVATE-UNREPORTED'), 'unreported messages are not shown in moderation UI')
await act(async () => second.unmount())
startSession(eve)
const third = createRoot(host)
await act(async () => third.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><I18nProvider><ToastProvider><SocialAdmin /></ToastProvider></I18nProvider></MemoryRouter>))
assert.ok(document.body.textContent?.includes('Only administrators'))
assert.ok(!document.body.textContent?.includes('abusive content'))
await act(async () => third.unmount())
console.log('Unread, archive, deletion, blocking, reports, attachments, photo visibility and moderation passed (jsdom).')
