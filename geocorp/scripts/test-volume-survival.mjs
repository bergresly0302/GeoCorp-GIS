/** Proves the project volume survives a full browsing-data clear (the
 * Ctrl+Shift+Delete equivalent): records live in the host's SQLite file, so
 * after wiping localStorage/IndexedDB/cookies/caches and reloading, the
 * registry returns from the volume. Set CHROMIUM_PATH if not on PATH. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { chromium } from 'playwright-core'

const folder = await mkdtemp(join(tmpdir(), 'geocorp-survival-'))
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
  if (!child) return
  child.kill('SIGTERM'); await once(child, 'exit')
}
async function login(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.locator('input[type=email]').fill('elena@acme-holding.com')
  await page.locator('input[type=password]').fill('demo1234')
  await page.locator('button[type=submit]').click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'))
}
try {
  const port = await start(0)
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  const ctx = await browser.newContext({ baseURL: `http://127.0.0.1:${port}` })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await login(page)
  assert.equal(await page.evaluate(() => window.__GEOCORP_PROFILE_MODE__), true, 'running against the project volume host')

  // Add a company through the real UI.
  await page.goto('/companies', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'New company' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New company' })
  await dialog.locator('#cf-name').fill('Survives Clear')
  await dialog.locator('#cf-city').fill('Boston')
  await dialog.getByRole('button', { name: 'Create company' }).click()
  await page.waitForURL((url) => /^\/companies\/c-/.test(url.pathname))
  await page.getByText('Project volume active · records auto-save locally').waitFor()
  const beforeClear = await page.evaluate(() => JSON.parse(localStorage.getItem('geocorp.records.v1')).companies.some((c) => c.name === 'Survives Clear'))
  assert.ok(beforeClear, 'company committed before the clear')

  // Ctrl+Shift+Delete equivalent: wipe every browser-side store for this origin.
  const origin = `http://127.0.0.1:${port}`
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Storage.clearDataForOrigin', {
    origin,
    storageTypes: 'local_storage,indexeddb,cookies,service_workers,cache_storage,shared_storage,file_systems,websql,appcache,shadercache',
  })
  const remaining = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name ?? ''))
  assert.ok(!remaining.some((name) => name.startsWith('geocorp')), `browser-side databases were cleared: ${JSON.stringify(remaining)}`)

  // Reload the same origin: the volume must restore the registry.
  await page.reload({ waitUntil: 'domcontentloaded' })
  if (await page.locator('input[type=email]').count()) await login(page)
  await page.goto('/companies', { waitUntil: 'domcontentloaded' })
  await page.getByText('Survives Clear').waitFor({ timeout: 15000 })
  assert.ok(await page.getByText('Project volume active · records auto-save locally').isVisible(), 'volume badge returns')
  assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem('geocorp.records.v1')).companies.some((c) => c.name === 'Survives Clear')), 'registry restored from the volume file')
  // The Settings storage card states the guarantee in volume mode.
  await page.goto('/settings', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Offline & storage' }).click()
  await page.getByText('Project volume active: companies are stored in a SQLite file').waitFor()
  assert.deepEqual(errors, [], 'no uncaught page errors')
  await page.screenshot({ path: join(folder, 'volume-survival.png') })
  console.log('Project volume registry survives a full browsing-data clear (Ctrl+Shift+Delete equivalent) passed.')
} finally {
  if (browser) await browser.close()
  await stop()
  await rm(folder, { recursive: true, force: true })
}
