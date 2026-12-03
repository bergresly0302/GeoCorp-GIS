/** Real Chromium smoke test against a production build, including a browser
 * restart with the HTTP server stopped. Set CHROMIUM_PATH if not on PATH. */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile, mkdtemp, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, extname, normalize } from 'node:path'
import { chromium } from 'playwright-core'

const executablePath = process.env.CHROMIUM_PATH || undefined
const profile = await mkdtemp(join(tmpdir(), 'geocorp-offline-profile-'))
const output = resolve('node_modules/.cache/browser-smoke')
await mkdir(output, { recursive: true })
const root = resolve('dist')
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.mbtiles': 'application/octet-stream', '.webmanifest': 'application/manifest+json' }
const server = createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    if (path === '/' || (!extname(path) && !path.startsWith('/assets/'))) path = '/index.html'
    const file = resolve(root, `.${normalize(path)}`)
    if (!file.startsWith(root + '/')) throw new Error('Invalid path')
    const bytes = await readFile(file)
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(bytes)
  } catch { res.writeHead(404); res.end('not found') }
})
const launch = () => chromium.launchPersistentContext(profile, { executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'], viewport: { width: 1440, height: 900 } })
const login = async (page) => {
  await page.locator('input[type=email]').fill('elena@acme-holding.com')
  await page.locator('input[type=password]').fill('demo1234')
  await page.locator('button[type=submit]').click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 15000 })
}
let context
try {
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const base = `http://127.0.0.1:${server.address().port}`
  context = await launch()
  let page = context.pages()[0] || await context.newPage()
  const failures = []
  page.on('pageerror', (error) => failures.push(error.message))
  await page.goto(base, { waitUntil: 'domcontentloaded' })
  await login(page)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.goto(`${base}/map-data`, { waitUntil: 'domcontentloaded' })
  await page.locator('input[aria-label="Import map…"]').setInputFiles(resolve('scripts/fixtures/wgs84-points.zip'))
  const shape = page.locator('[data-layer-kind="vector"]').filter({ hasText: 'wgs84-points' })
  await shape.waitFor({ timeout: 15000 })
  assert.equal(await shape.locator('.layer-panel__use-button').getAttribute('aria-pressed'), 'false', 'imported shapefile is not activated automatically')
  await shape.locator('[data-kind=terrain]').click()
  await shape.locator('.layer-panel__use-button').click()
  const sat = page.locator('[data-layer-id="bundled-eilat-satellite"]')
  const terrain = page.locator('[data-layer-id="bundled-eilat-terrain"]')
  await sat.locator('[data-kind=satellite]').click()
  await sat.locator('.layer-panel__use-button').click()
  await terrain.locator('[data-kind=terrain]').click()
  await terrain.locator('.layer-panel__use-button').click()
  assert.equal(await sat.locator('.layer-panel__use-button').getAttribute('aria-pressed'), 'true')
  assert.equal(await terrain.locator('.layer-panel__use-button').getAttribute('aria-pressed'), 'true')
  await page.screenshot({ path: join(output, 'offline-maps.png'), fullPage: true })
  await page.goto(`${base}/map`, { waitUntil: 'domcontentloaded' })
  const buttons = page.locator('.basemap-toggle__btn')
  await buttons.filter({ hasText: 'Terrain' }).click()
  await page.locator('canvas').waitFor()
  await page.waitForTimeout(1500)
  assert.equal(await buttons.filter({ hasText: 'Terrain' }).getAttribute('aria-pressed'), 'true')
  assert.ok(await page.getByText('Natural Earth — Eilat shaded relief').count(), 'terrain source is shown')
  await page.screenshot({ path: join(output, 'terrain.png') })
  assert.deepEqual(failures, [], 'no uncaught errors during online run')
  await context.close(); context = undefined
  await new Promise((done, reject) => server.close((error) => error ? reject(error) : done()))
  // New browser process, same persistent profile; server is truly stopped.
  context = await launch()
  page = context.pages()[0] || await context.newPage()
  const offlineErrors = []
  page.on('pageerror', (error) => offlineErrors.push(error.message))
  await context.setOffline(true)
  await page.goto(`${base}/map`, { waitUntil: 'domcontentloaded', timeout: 20000 })
  if (await page.locator('input[type=email]').count()) await login(page)
  await page.goto(`${base}/map`, { waitUntil: 'domcontentloaded' })
  try {
    await page.locator('.basemap-toggle__btn').filter({ hasText: 'Terrain' }).waitFor({ timeout: 20000 })
  } catch (error) {
    console.error('Offline cold-start diagnostics — page errors:', offlineErrors)
    console.error('url:', page.url())
    console.error('body:', (await page.locator('body').innerText().catch(() => '<unreadable>')).slice(0, 800))
    throw error
  }
  assert.equal(await page.locator('.basemap-toggle__btn').filter({ hasText: 'Terrain' }).getAttribute('aria-pressed'), 'true', 'selected view survives browser restart')
  await page.locator('canvas').waitFor()
  await page.waitForTimeout(1500)
  assert.ok(await page.getByText('Natural Earth — Eilat shaded relief').count(), 'selected terrain is available in cold offline start')
  const colors = await page.locator('canvas').evaluate((canvas) => {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
    const colors = new Set()
    for (let i = 0; i < data.length; i += 400) colors.add(`${data[i]},${data[i + 1]},${data[i + 2]}`)
    return colors.size
  })
  assert.ok(colors > 10, `offline canvas contains image detail, not just a blank background (${colors} colors)`)
  await page.goto(`${base}/map-data`, { waitUntil: 'domcontentloaded' })
  const restoredShape = page.locator('[data-layer-kind="vector"]').filter({ hasText: 'wgs84-points' })
  await restoredShape.waitFor()
  assert.equal(await restoredShape.locator('.layer-panel__use-button').getAttribute('aria-pressed'), 'true', 'imported shapefile remains enabled after offline restart')
  assert.equal(await restoredShape.locator('[data-kind=terrain]').getAttribute('aria-pressed'), 'true')
  await page.goto(`${base}/map`, { waitUntil: 'domcontentloaded' })
  await page.locator('canvas').waitFor()
  await page.waitForTimeout(1000)

  assert.deepEqual(offlineErrors, [], 'no uncaught errors during offline run')
  await page.screenshot({ path: join(output, 'offline-cold-start.png') })
  console.log(`Chromium production UI and offline cold restart passed. Screenshots: ${output}`)
} finally {
  if (context) await context.close()
  if (server.listening) await new Promise((done) => server.close(done))
  await rm(profile, { recursive: true, force: true })
}
