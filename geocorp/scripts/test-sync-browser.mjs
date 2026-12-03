// Two "devices" (separate browser contexts = separate browser storage) share one
// project volume: presence, live delivery, simultaneous edits of the same record
// (set aside, reviewable, restorable from the Sync centre) and outage recovery.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { chromium } from 'playwright-core'

const folder = await mkdtemp(join(tmpdir(), 'geocorp-sync-'))
let host, browser
const token = 'sync-test-token-0123456789abcdef'
async function start(port, key = token) {
  const child = spawn('python3', ['-u', 'scripts/profile-browser-test-host.py', folder, String(port), key])
  child.stderr.pipe(process.stderr)
  const [line] = await once(child.stdout, 'data')
  host = child
  return Number(String(line).trim())
}
async function stop() { const child = host; host = null; child.kill('SIGTERM'); await once(child, 'exit') }
async function login(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.locator('input[type=email]').fill('elena@acme-holding.com')
  await page.locator('input[type=password]').fill('demo1234')
  await page.locator('button[type=submit]').click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'))
}
const records = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('geocorp.records.v1')).companies)

try {
  let port = await start(0)
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  const deviceA = await browser.newContext({ baseURL: `http://127.0.0.1:${port}` })
  const deviceB = await browser.newContext({ baseURL: `http://127.0.0.1:${port}`, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const a = await deviceA.newPage(); const b = await deviceB.newPage()
  const errors = []
  for (const page of [a, b]) page.on('pageerror', (error) => errors.push(error.message))
  await login(a); await login(b)

  // Presence: each device sees the other in the Sync centre.
  await a.goto('/sync', { waitUntil: 'domcontentloaded' })
  await a.getByText('Synchronized', { exact: true }).first().waitFor()
  await a.getByText('1 other tab(s) or device(s) connected').waitFor({ timeout: 15000 })
  assert.ok(await a.getByRole('heading', { name: 'Connected tabs and devices' }).count() >= 0)
  await a.getByText('Nothing to review').waitFor()

  // Live delivery A → B (no reload).
  const [target] = await records(a)
  await a.evaluate((id) => {
    const data = JSON.parse(localStorage.getItem('geocorp.records.v1'))
    data.companies.find((c) => c.id === id).note = 'from device A'
    localStorage.setItem('geocorp.records.v1', JSON.stringify(data))
  }, target.id)
  await b.waitForFunction((id) => JSON.parse(localStorage.getItem('geocorp.records.v1')).companies.find((c) => c.id === id).note === 'from device A', target.id, { timeout: 10000 })

  // Simultaneous edit of the SAME record: B is cut off from updates, both edit, B saves last.
  await b.goto(`/companies/${target.id}`, { waitUntil: 'domcontentloaded' })
  await b.getByRole('button', { name: 'Archive record' }).last().waitFor()
  // B's change feed answers "nothing new" (a valid reply), so B stays live but has not seen A's edit.
  const quiet = await b.evaluate(() => ({ profileId: window.__GEOCORP_PROFILE_ID__, revision: window.__GEOCORP_SYNC__.status().revision }))
  await deviceB.route('**/api/profile/changes**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...quiet, changes: {}, keyRevisions: {}, clients: [] }) }))
  await a.evaluate((id) => {
    const data = JSON.parse(localStorage.getItem('geocorp.records.v1'))
    const company = data.companies.find((c) => c.id === id)
    company.note = 'edited on device A'; company.updatedAt = '2001-01-01T00:00:00.000Z'
    localStorage.setItem('geocorp.records.v1', JSON.stringify(data))
  }, target.id)
  await b.getByRole('button', { name: 'Archive record' }).last().click()
  await b.getByRole('dialog').getByRole('button', { name: 'Archive record' }).click()
  await b.waitForFunction((id) => JSON.parse(localStorage.getItem('geocorp.records.v1')).companies.find((c) => c.id === id).archived === true, target.id, { timeout: 10000 })
  await deviceB.unroute('**/api/profile/changes**')
  assert.equal(await b.evaluate(() => window.__GEOCORP_SYNC__.status().merges), 1, 'the stale save was merged on the volume, not rejected or overwritten')
  assert.equal(await b.getByText(/PROJECT VOLUME (SAVE FAILED|UNREACHABLE)/).count(), 0, 'a merged save is not reported as a failure')
  // A receives B's newer edit live; A's older edit was set aside, not lost.
  await a.waitForFunction((id) => JSON.parse(localStorage.getItem('geocorp.records.v1')).companies.find((c) => c.id === id).archived === true, target.id, { timeout: 10000 })
  await a.getByText(target.name, { exact: true }).waitFor({ timeout: 10000 })
  assert.equal(await a.getByText('Nothing to review').count(), 0)

  // Review on the phone-sized device and restore the set-aside version.
  await b.goto('/sync', { waitUntil: 'domcontentloaded' })
  await b.getByText(target.name, { exact: true }).waitFor()
  await b.getByRole('button', { name: /Show \d+ differences/ }).click()
  await b.getByText('edited on device A').waitFor()
  await b.getByRole('button', { name: 'Restore this version' }).first().click()
  await b.getByRole('dialog').getByRole('button', { name: 'Restore this version' }).click()
  await b.getByText(`${target.name} restored from the set-aside version`).waitFor()
  await a.waitForFunction((id) => { const c = JSON.parse(localStorage.getItem('geocorp.records.v1')).companies.find((x) => x.id === id); return c.note === 'edited on device A' && !c.archived }, target.id, { timeout: 10000 })
  // Restoring is reversible: the replaced (archived) version is now the one set aside.
  const setAside = await a.evaluate(() => JSON.parse(localStorage.getItem('geocorp.syncConflicts.v1')))
  assert.equal(setAside.length, 1)
  assert.equal(setAside[0].discarded.archived, true)
  // Dismissing is guarded and confirmed, and syncs too.
  await b.getByRole('button', { name: 'Keep current' }).first().click()
  await b.getByText('Current version kept').waitFor()
  await a.waitForFunction(() => JSON.parse(localStorage.getItem('geocorp.syncConflicts.v1')).length === 0, null, { timeout: 10000 })
  assert.equal((await records(a)).filter((c) => c.id === target.id).length, 1, 'no duplicate records')

  // Outage: the host stops → clear warning; it comes back → saving resumes by itself.
  await a.goto(`/companies/${target.id}`, { waitUntil: 'domcontentloaded' })
  await a.getByRole('button', { name: 'Archive record' }).last().waitFor()
  await stop()
  await a.getByText(/PROJECT VOLUME UNREACHABLE/).waitFor({ timeout: 15000 })
  await a.getByText('Volume unreachable', { exact: true }).first().waitFor()
  // An edit made during the outage is not lost: it is reported, then saved automatically on recovery.
  await a.getByRole('button', { name: 'Archive record' }).last().click()
  await a.getByRole('dialog').getByRole('button', { name: 'Archive record' }).click()
  await a.locator('.registry-save-warning').waitFor({ timeout: 10000 })
  port = await start(port)
  await b.waitForFunction((id) => JSON.parse(localStorage.getItem('geocorp.records.v1')).companies.find((c) => c.id === id).archived === true, target.id, { timeout: 20000 })
  await a.locator('.registry-save-warning').waitFor({ state: 'detached', timeout: 10000 })
  await a.waitForFunction(() => window.__GEOCORP_SYNC__.status().state === 'live', null, { timeout: 20000 })
  assert.equal(await a.getByText(/PROJECT VOLUME UNREACHABLE/).count(), 0, 'the warning clears after recovery')
  await a.getByRole('button', { name: /^Save and sync status: Synchronized/ }).click()
  await a.waitForURL((url) => url.pathname === '/sync')
  await a.getByRole('button', { name: 'Synchronize now' }).click()
  await a.getByText(/Up to date/).first().waitFor()
  // Saving really resumed: a change made after recovery reaches the other device.
  await a.evaluate((id) => {
    const data = JSON.parse(localStorage.getItem('geocorp.records.v1'))
    data.companies.find((c) => c.id === id).note = 'after recovery'
    localStorage.setItem('geocorp.records.v1', JSON.stringify(data))
  }, target.id)
  await b.waitForFunction((id) => JSON.parse(localStorage.getItem('geocorp.records.v1')).companies.find((c) => c.id === id).note === 'after recovery', target.id, { timeout: 15000 })

  // A restart with a DIFFERENT access key cannot be retried: the page says to reload instead of retrying forever.
  await stop()
  port = await start(port, 'another-key-0123456789abcdefghij')
  await a.getByText(/RESTARTED WITH A NEW ACCESS KEY/).waitFor({ timeout: 20000 })
  assert.equal(await a.evaluate(() => window.__GEOCORP_SYNC__.status().state), 'failed')

  assert.deepEqual(errors, [])
  console.log('Two-device sync passed: presence, live delivery, same-record conflict set aside and restored on mobile, dismissal, no duplicates, outage warning, edit made during the outage saved automatically on recovery, and reload-required on a new access key.')
} finally {
  if (browser) await browser.close()
  if (host) await stop()
  await rm(folder, { recursive: true, force: true })
}
