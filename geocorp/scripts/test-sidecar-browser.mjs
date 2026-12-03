import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { mkdtemp, rm, copyFile, truncate } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
const findPort = () => new Promise((resolvePort, reject) => { const s = createServer(); s.on('error', reject); s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolvePort(port)) }) })
const port = await findPort()
const profile = await mkdtemp(join(tmpdir(), 'geocorp-sidecar-profile-'))
// Optional logical-size fixture; opt in only on a filesystem known to support sparse files.
const sparse = join(profile, 'sparse-201g.mbtiles')
await copyFile(resolve('public/offline-demo/eilat-satellite-terrain.mbtiles'), sparse)
const largeSparse = process.env.GEOCORP_TEST_SPARSE === '1'
if (largeSparse) {
  if (process.platform !== 'linux') throw new Error('Sparse fixture is only supported on tested Linux filesystems')
  await truncate(sparse, 201 * 1024 ** 3)
}
const processHandle = spawn('python3', ['-u', 'sidecar/geocorp_sidecar.py', '--map', sparse, '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] })
let context
try {
  await new Promise((done, reject) => {
    const timer = setTimeout(() => reject(new Error('Sidecar did not start')), 10000)
    processHandle.on('exit', (code) => { clearTimeout(timer); reject(new Error(`Sidecar exited: ${code}`)) })
    processHandle.stdout.on('data', (data) => { if (String(data).includes('http://')) { clearTimeout(timer); done() } })
  })
  const base = `http://127.0.0.1:${port}`
  context = await chromium.launchPersistentContext(profile, { executablePath: process.env.CHROMIUM_PATH || undefined, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'], viewport: { width: 1440, height: 900 } })
  const page = context.pages()[0] || await context.newPage()
  await page.goto(base, { waitUntil: 'domcontentloaded' })
  await page.locator('input[type=email]').fill('elena@acme-holding.com')
  await page.locator('input[type=password]').fill('demo1234')
  await page.locator('button[type=submit]').click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'))
  await page.goto(`${base}/map-data`, { waitUntil: 'domcontentloaded' })
  const row = page.locator('[data-layer-id^="sidecar-"]')
  await row.waitFor()
  assert.match(await row.textContent(), /Local sidecar · read-only/)
  if (largeSparse) assert.match(await row.textContent(), /201\.00 GiB/, 'logical sparse file size reaches the real browser')
  assert.equal(await row.locator('button[aria-label^="Delete layer"]').count(), 0)
  await row.locator('[data-kind=satellite]').click()
  await row.locator('.layer-panel__use-button').click()
  await page.goto(`${base}/map`, { waitUntil: 'domcontentloaded' })
  await page.locator('canvas').waitFor()
  await page.waitForTimeout(1000)
  assert.ok(await page.getByText('Eilat area — NASA Blue Marble satellite overview').count(), 'the user-selected sidecar source is displayed')
  const colors = await page.locator('canvas').evaluate((canvas) => { const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data; const values = new Set(); for (let i = 0; i < pixels.length; i += 400) values.add(`${pixels[i]},${pixels[i+1]},${pixels[i+2]}`); return values.size })
  assert.ok(colors > 10, 'sidecar tiles actually reach the canvas')
  const cached = await page.evaluate(async () => { const names = await caches.keys(); for (const name of names) { const keys = await (await caches.open(name)).keys(); if (keys.some((item) => new URL(item.url).pathname.startsWith('/api/sidecar/'))) return true } return false })
  assert.equal(cached, false, 'sidecar APIs are never cached by the service worker')
  console.log(`Live Chromium sidecar discovery, tile rendering and cache isolation passed${largeSparse ? ' with a sparse logical 201 GiB file (not a dense 200 GiB test)' : ''}.`)
} finally {
  if (context) await context.close()
  processHandle.kill('SIGTERM')
  await rm(profile, { recursive: true, force: true })
}
