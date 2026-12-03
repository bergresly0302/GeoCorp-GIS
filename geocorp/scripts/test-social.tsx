import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Simulate } from 'react-dom/test-utils'
import { I18nProvider } from '../src/lib/i18n'
import { ToastProvider } from '../src/components/ui/primitives'
import { Messages } from '../src/pages/Messages'
import { OwnAvatar, ProfilePhotoDialog } from '../src/components/ProfilePhoto'
import { authenticate, createManagedAccount, endSession, listMessageRecipients, startSession, updateAccount } from '../src/lib/auth'
import { listOwnMessages, MAX_MESSAGE_LENGTH, MAX_PHOTO_BYTES, ownPhoto, saveOwnPhoto, sendMessage } from '../src/lib/localSocial'

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://example.test' })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, Event: dom.window.Event, FileReader: dom.window.FileReader, IS_REACT_ACT_ENVIRONMENT: true })
const admin = authenticate('elena@acme-holding.com', 'demo1234'); assert.ok(admin.ok); startSession(admin.account)
const make = (name: string) => { const r = createManagedAccount({ name, email: `${name.toLowerCase()}@example.test`, roleId: 'viewer', password: 'password123' }); assert.ok(r.ok); return r.account }
const alice = make('Alice'), bob = make('Bob'), eve = make('Eve')
assert.deepEqual(Object.keys(listMessageRecipients()[0]).sort(), ['id', 'name'], 'directory contains no account credentials')
startSession(alice)
assert.deepEqual(sendMessage(alice.id, 'to myself'), { ok: false, error: 'recipient' })
assert.deepEqual(sendMessage(bob.id, '  '), { ok: false, error: 'message' })
assert.deepEqual(sendMessage(bob.id, 'x'.repeat(MAX_MESSAGE_LENGTH + 1)), { ok: false, error: 'message' })
assert.deepEqual(saveOwnPhoto(bob.id, 'data:image/png;base64,YQ=='), { ok: false, error: 'unauthorized' })
assert.deepEqual(saveOwnPhoto(alice.id, 'data:image/svg+xml;base64,YQ=='), { ok: false, error: 'type' })
const root = createRoot(document.getElementById('root')!)
const render = (node: React.ReactNode) => root.render(<I18nProvider><ToastProvider>{node}</ToastProvider></I18nProvider>)
await act(async () => render(<Messages />))
const button = (text: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined
await act(async () => { assert.ok(button('Contacts')); button('Contacts')!.click() })
const person = (name: string) => Array.from(document.querySelectorAll('.messages-person')).find((b) => b.querySelector('.messages-person-name')?.textContent?.trim().startsWith(name)) as HTMLButtonElement | undefined
await act(async () => { assert.ok(person('Bob')); person('Bob')!.click() })
const text = document.querySelector('#message-body') as HTMLTextAreaElement; assert.ok(text)
await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!.call(text, 'Hello Bob!'); Simulate.change(text) })
await act(async () => { assert.ok(button('Send')); button('Send')!.click() })
assert.ok(document.body.textContent?.includes('Hello Bob!'))
await act(async () => startSession(bob))
assert.equal(document.querySelector('.message-bubble'), null, 'switching sessions clears selected conversation')
await act(async () => { assert.ok(person('Alice')); person('Alice')!.click() })
assert.ok(document.body.textContent?.includes('Hello Bob!'), 'recipient can see persisted message')
await act(async () => { assert.deepEqual(sendMessage(alice.id, 'Hello Alice!'), { ok: true }) })
await act(async () => startSession(eve))
assert.deepEqual(listOwnMessages(), { ok: true, messages: [] }, 'unrelated account cannot list messages through API')
await act(async () => root.unmount())
// Profile photo upload works per account and survives remount/sign-in.
startSession(alice)
const photoRoot = createRoot(document.getElementById('root')!)
await act(async () => photoRoot.render(<I18nProvider><ToastProvider><OwnAvatar name="Alice" /><ProfilePhotoDialog onClose={() => {}} /></ToastProvider></I18nProvider>))
const choose = async (file: File) => {
  const input = document.querySelector('#profile-photo-upload') as HTMLInputElement
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  await act(async () => { Simulate.change(input); await new Promise((resolve) => setTimeout(resolve, 30)) })
}
await choose(new dom.window.File(['bad'], 'not.txt', { type: 'text/plain' }) as unknown as File)
assert.ok(document.querySelector('[role="alert"]')?.textContent?.includes('JPEG'))
await choose(new dom.window.File([new Uint8Array(MAX_PHOTO_BYTES + 1)], 'large.png', { type: 'image/png' }) as unknown as File)
assert.ok(document.querySelector('[role="alert"]')?.textContent?.includes('2 MiB'))
Object.assign(globalThis, { Image: class { naturalWidth = 800; naturalHeight = 600; onload?: () => void; onerror?: () => void; set src(_value: string) { queueMicrotask(() => this.onload?.()) } } })
const drawCalls: number[][] = []
Object.assign(dom.window.HTMLCanvasElement.prototype, { getContext() { return { clearRect() {}, drawImage(_image: unknown, ...coords: number[]) { drawCalls.push(coords) } } }, toDataURL() { return 'data:image/jpeg;base64,YQ==' } })
await choose(new dom.window.File([new Uint8Array([137, 80, 78, 71])], 'pic.png', { type: 'image/png' }) as unknown as File)
assert.equal(ownPhoto(), null, 'photo is not saved until confirmed')
assert.ok(drawCalls.length > 0, 'crop preview is drawn')
const before = drawCalls.at(-1)!
const zoom = document.querySelector('input[type="range"]') as HTMLInputElement
await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(zoom, '2'); Simulate.change(zoom) })
assert.ok(drawCalls.at(-1)![2] > before[2], 'zoom changes the crop')
await act(async () => { assert.ok(button('Save changes')); button('Save changes')!.click() })
assert.ok(ownPhoto()?.startsWith('data:image/jpeg;base64,'))
assert.ok(document.querySelector('.profile-avatar-image'), 'avatar updates when saved')
const alicePhoto = ownPhoto()
Object.assign(globalThis, { Image: class { onerror?: () => void; set src(_value: string) { queueMicrotask(() => this.onerror?.()) } } })
await choose(new dom.window.File(['corrupt'], 'corrupt.png', { type: 'image/png' }) as unknown as File)
assert.equal(ownPhoto(), alicePhoto, 'failed image decoding preserves the saved photo')
assert.ok(document.querySelector('[role="alert"]')?.textContent?.includes('Could not read'))
await act(async () => startSession(bob))
assert.equal(ownPhoto(), null, 'another account does not inherit the photo')
await act(async () => startSession(alice))
assert.equal(ownPhoto(), alicePhoto, 'photo persists per account')
await act(async () => { assert.ok(button('Delete image')); button('Delete image')!.click() })
await act(async () => { const buttons = Array.from(document.querySelectorAll('button')).filter((b) => b.textContent?.trim() === 'Delete image'); buttons[buttons.length - 1].click() })
assert.equal(ownPhoto(), null)
await act(async () => photoRoot.unmount())
const oldSet = dom.window.Storage.prototype.setItem
startSession(alice)
dom.window.Storage.prototype.setItem = function (key, value) { if (key.startsWith('geocorp.message.v1.') || key.startsWith('geocorp.profile-photo.v1.')) throw new Error('Storage full'); return oldSet.call(this, key, value) }
try {
  assert.deepEqual(sendMessage(bob.id, 'not saved'), { ok: false, error: 'storage' })
  assert.deepEqual(saveOwnPhoto(alice.id, 'data:image/png;base64,YQ=='), { ok: false, error: 'storage' })
} finally { dom.window.Storage.prototype.setItem = oldSet }
startSession(admin.account)
assert.deepEqual(updateAccount(bob.id, { status: 'suspended' }), { ok: true })
startSession(alice)
assert.deepEqual(sendMessage(bob.id, 'no longer active'), { ok: false, error: 'recipient' })
endSession()
assert.deepEqual(listOwnMessages(), { ok: false, error: 'unauthorized' })
assert.deepEqual(sendMessage(bob.id, 'no session'), { ok: false, error: 'unauthorized' })
console.log('Local messaging and per-user photo upload, isolation, validation and storage failures passed (jsdom).')
