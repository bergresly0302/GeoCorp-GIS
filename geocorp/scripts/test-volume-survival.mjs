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
const watchdog = setTimeout(async () => {
  console.error('[volume-survival] watchdog: exceeded 150s — cleaning up')
  try { if (browser) await browser.close() } catch { /* already gone */ }
  try { if (host) host.kill('SIGTERM') } catch { /* already gone */ }
  process.exit(2)
}, 150000)
const step = (message) => console.log(`[volume-survival] ${message}`)
try {
  const port = await start(0)
  step(`host on ${port}`)
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  step('browser launched')
  const ctx = await browser.newContext({ baseURL: `http://127.0.0.1:${port}` })
  const page = await ctx.newPage()
  step('page created')
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await login(page)
  step('logged in')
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
  step('company created')
  // Let the browser-copy mirror finish its write: clearing IndexedDB while a
  // transaction is open can wedge indexedDB.databases() in Chromium.
  await page.getByText('Browser copy saved').waitFor({ timeout: 20000 })
  step('mirror settled')

  // Ctrl+Shift+Delete equivalent: wipe every browser-side store for this origin.
  const origin = `http://127.0.0.1:${port}`
  const cdp = await ctx.newCDPSession(page)
  // cdp.send has no default timeout; bound it so a wedged browser cannot
  // hang the suite (the watchdog would catch it later anyway).
  await Promise.race([
    cdp.send('Storage.clearDataForOrigin', {
      origin,
      storageTypes: 'local_storage,indexeddb,cookies,service_workers,cache_storage,shared_storage,file_systems,websql,appcache,shadercache',
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('clearDataForOrigin timed out after 20s')), 20000)),
  ])
  // A successful clearDataForOrigin reply is the wipe proof. Do not call
  // indexedDB.databases() on this page afterwards: in headless Chromium it
  // never answers once the origin has been cleared (the reload below runs on
  // a fresh renderer and the restore assertions are the decisive check).
  step('origin data cleared')

  // Reload the same origin: the volume must restore the registry.
  await page.reload({ waitUntil: 'domcontentloaded' })
  step('reloaded after clear')
  if (await page.locator('input[type=email]').count()) await login(page)
  step('post-clear session ready')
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
  clearTimeout(watchdog)
  if (browser) await browser.close()
  await stop()
  await rm(folder, { recursive: true, force: true })
}
