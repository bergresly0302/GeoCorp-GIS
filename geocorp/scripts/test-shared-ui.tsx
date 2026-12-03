import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '../src/lib/i18n'
import { Modal, Tabs, Menu } from '../src/components/ui/primitives'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://example.test/' })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout, IS_REACT_ACT_ENVIRONMENT: true })
function Harness() {
  const [open, setOpen] = useState(false)
  const [nested, setNested] = useState(false)
  const [tab, setTab] = useState('one')
  return <I18nProvider><button onClick={() => setOpen(true)}>Launch</button>
    <Tabs value={tab} onChange={setTab} items={[{ value: 'one', label: 'One' }, { value: 'two', label: 'Two' }]} />
    <Modal open={open} title="Parent" onClose={() => setOpen(false)}>
      <button onClick={() => setNested(true)}>Nested</button>
      <Menu trigger={(props) => <button {...props}>Menu</button>}>{(close) => <button className="menu__item" onClick={close}>Item</button>}</Menu>
      <Modal open={nested} title="Child" onClose={() => setNested(false)}><button>Child action</button></Modal>
    </Modal>
  </I18nProvider>
}
const root = createRoot(document.getElementById('root')!)
const button = (label: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent === label)!
const key = async (name: string, shift = false) => act(async () => { document.activeElement!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, shiftKey: shift })) })
await act(async () => root.render(<Harness />))
const launch = button('Launch'); launch.focus()
await act(async () => launch.click())
const parent = document.querySelector('[aria-label="Parent"]') as HTMLElement
assert.equal(document.activeElement, parent)
assert.equal(document.body.style.overflow, 'hidden')
await key('Tab'); assert.equal((document.activeElement as HTMLElement).getAttribute('aria-label'), 'Close dialog')
await key('Tab', true); assert.equal(document.activeElement, button('Menu'), 'shift tab wraps')
button('Nested').focus(); await act(async () => button('Nested').click())
assert.equal((document.activeElement as HTMLElement).getAttribute('aria-label'), 'Child')
await key('Escape'); assert.equal(document.activeElement, button('Nested'), 'nested close restores parent focus')
assert.ok(document.querySelector('[aria-label="Parent"]'))
button('Menu').focus(); await act(async () => button('Menu').click())
await key('Escape'); assert.ok(document.querySelector('[aria-label="Parent"]'), 'menu escape must not close modal')
assert.equal(document.activeElement, button('Menu'))
await key('Escape'); assert.equal(document.activeElement, launch)
assert.equal(document.body.style.overflow, '')
const one = button('One'); one.focus(); await key('ArrowRight')
assert.equal(document.activeElement, button('Two')); assert.equal(button('Two').getAttribute('aria-selected'), 'true')
await key('Home'); assert.equal(document.activeElement, one)
await act(async () => root.unmount())
console.log('Shared modal focus, nested escape, menu and tab keyboard behavior passed (jsdom).')
