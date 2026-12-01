import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { chromium } from 'playwright-core'

const folder = await mkdtemp(join(tmpdir(), 'geocorp-profile-'))
let host, browser
async function start(port) {
  const child = spawn('python3', ['-u', 'scripts/profile-browser-test-host.py', folder, String(port)])
  child.stderr.pipe(process.stderr)
  const [line] = await once(child.stdout, 'data')
  const number = Number(String(line).trim())
  assert.ok(number > 0)
  host = child
  return number
}
async function stop() {
  const child = host; host = null
  child.kill('SIGTERM'); await once(child, 'exit')
}
async function login(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.locator('input[type=email]').fill('elena@acme-holding.com')
  await page.locator('input[type=password]').fill('demo1234')
  await page.locator('button[type=submit]').click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'))
}
async function openDraft(page, name) {
  await page.goto('/companies', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'New company' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New company' })
  await dialog.locator('#cf-name').fill(name)
  await dialog.locator('#cf-city').fill('New York')
  return dialog
}
try {
  const port = await start(0)
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  const blocked = await browser.newContext({ baseURL: `http://127.0.0.1:${port}` })
  await blocked.route('**/api/profile/records', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }))
  const blockedPage = await blocked.newPage()
  await blockedPage.goto('/', { waitUntil: 'domcontentloaded' })
  await blockedPage.getByText(/PROJECT VOLUME COULD NOT BE OPENED/).waitFor()
  assert.equal(await blockedPage.evaluate(() => window.__GEOCORP_PROFILE_BOOT_FAILED__), true)
  assert.equal(await blockedPage.locator('#root').innerText(), '', 'app does not start using browser storage when the volume cannot be read')
  await blocked.close()
  const ctx = await browser.newContext({ baseURL: `http://127.0.0.1:${port}` })
  let page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await login(page)
  assert.equal(await page.evaluate(() => window.__GEOCORP_PROFILE_MODE__), true)
  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), 0, 'profile host does not register an offline service worker')
  assert.ok(await page.getByText('Project volume active · records auto-save locally').isVisible())
  const draft = await openDraft(page, 'Volume Company')
  const bmp = Buffer.alloc(70)
  bmp.write('BM', 0); bmp.writeUInt32LE(70, 2); bmp.writeUInt32LE(54, 10)
  bmp.writeUInt32LE(40, 14); bmp.writeInt32LE(2, 18); bmp.writeInt32LE(2, 22)
  bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28); bmp.writeUInt32LE(16, 34); bmp.fill(255, 54)
  await draft.locator('#cf-logo input[type=file]').setInputFiles({ name: 'volume.bmp', mimeType: 'image/bmp', buffer: bmp })
  await draft.getByText('volume.bmp', { exact: true }).waitFor()
  await draft.getByRole('button', { name: 'Create company' }).click()
  await page.waitForURL((url) => /^\/companies\/c-/.test(url.pathname))
  assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem('geocorp.records.v1')).companies.some((c) => c.name === 'Volume Company')))
  await page.evaluate(() => localStorage.setItem('geocorp.test.large', 'x'.repeat(7 * 1024 * 1024)))
  assert.equal(await page.evaluate(() => localStorage.getItem('geocorp.test.large').length), 7 * 1024 * 1024, 'project volume can save a value larger than a typical browser localStorage quota')
  const browserRecord = await page.evaluate(() => {
    const frame = document.createElement('iframe'); document.body.appendChild(frame)
    const record = frame.contentWindow.localStorage.getItem('geocorp.records.v1'); frame.remove(); return record
  })
  assert.equal(browserRecord, null, 'record is not placed in browser localStorage')
  await ctx.close()
  await stop()
  await start(port)
  const ctx2 = await browser.newContext({ baseURL: `http://127.0.0.1:${port}` })
  page = await ctx2.newPage()
  await login(page)
  assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem('geocorp.records.v1')).companies.some((c) => c.name === 'Volume Company')), 'saved record survives browser and host restart')
  assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem('geocorp.records.v1')).companies.find((c) => c.name === 'Volume Company').logo.src.startsWith('data:image/bmp;base64,')), 'logo survives restart')
  assert.ok(await page.evaluate(() => (localStorage.getItem('geocorp.local-audit.v1') || '').includes('Volume Company')), 'available local history is saved in the profile')
  assert.equal(await page.evaluate(() => localStorage.getItem('geocorp.test.large').length), 7 * 1024 * 1024, 'large entry survives restart')
  await page.evaluate(() => localStorage.removeItem('geocorp.test.large'))
  const second = await ctx2.newPage()
  await login(second)
  const stale = await openDraft(second, 'Stale Company')
  const fresh = await openDraft(page, 'Fresh Company')
  await fresh.getByRole('button', { name: 'Create company' }).click()
  await page.waitForURL((url) => /^\/companies\/c-/.test(url.pathname))
  await stale.getByRole('button', { name: 'Create company' }).click()
  await second.getByText(/PROJECT VOLUME SAVE FAILED OR CHANGED IN ANOTHER TAB/).waitFor()
  assert.ok(await stale.isVisible(), 'conflicting draft is kept open')
  await ctx2.close()
  const ctx3 = await browser.newContext({ baseURL: `http://127.0.0.1:${port}` })
  page = await ctx3.newPage(); await login(page)
  const records = await page.evaluate(() => JSON.parse(localStorage.getItem('geocorp.records.v1')).companies.map((c) => c.name))
  assert.ok(records.includes('Fresh Company') && !records.includes('Stale Company'))
  const unsaved = await openDraft(page, 'Offline Company')
  await stop()
  await unsaved.getByRole('button', { name: 'Create company' }).click()
  await page.getByText(/PROJECT VOLUME SAVE FAILED OR CHANGED IN ANOTHER TAB/).waitFor()
  assert.ok(await unsaved.isVisible(), 'host failure keeps company draft open')
  await start(port)
  const ctx4 = await browser.newContext({ baseURL: `http://127.0.0.1:${port}` })
  const page4 = await ctx4.newPage(); await login(page4)
  assert.ok(!await page4.evaluate(() => JSON.parse(localStorage.getItem('geocorp.records.v1')).companies.some((c) => c.name === 'Offline Company')))
  await stop()
  await page4.getByText(/PROJECT VOLUME SAVE FAILED OR CHANGED IN ANOTHER TAB/).waitFor({ timeout: 15000 })
  assert.equal(await page4.getByText('Project volume active · records auto-save locally').count(), 0, 'the active indicator is removed when the host becomes unreachable')
  await ctx4.close()
  assert.deepEqual(errors, [])
  await ctx3.close()
  console.log('Project volume browser saves, restarts, conflicts and host failures passed.')
} finally {
  if (browser) await browser.close()
  if (host) await stop()
  await rm(folder, { recursive: true, force: true })
}
