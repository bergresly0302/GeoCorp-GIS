/** Proves `npm run dev` is the whole stack: the orchestrator starts the
 * project-volume host and Vite together, the page boots in volume mode
 * through the dev proxy (records auto-save to SQLite, browser copy mirrors),
 * and Ctrl+C leaves no orphan processes. Set CHROMIUM_PATH if not on PATH. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import net from 'node:net'
import { once } from 'node:events'
import { chromium } from 'playwright-core'

async function freePort() {
  const server = net.createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return port
}
async function refused(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500) })
    return response.ok ? false : false // any HTTP answer means still listening
  } catch { return true }
}

const vitePort = await freePort()
const hostPort = await freePort()
const logs = []
const dev = spawn(process.execPath, ['scripts/dev-volume.mjs', '--port', String(vitePort), '--strictPort'], {
  env: { ...process.env, GEOCORP_DEV_VOLUME_PORT: String(hostPort) },
  stdio: ['ignore', 'pipe', 'pipe'],
})
dev.stdout.on('data', (chunk) => logs.push(String(chunk)))
dev.stderr.on('data', (chunk) => logs.push(String(chunk)))

let browser
try {
  // Wait for the dev server to answer (cold optimizeDeps can take a while).
  const deadline = Date.now() + 90000
  for (;;) {
    if (dev.exitCode !== null) throw new Error(`dev stack exited early (${dev.exitCode}):\n${logs.join('')}`)
    try {
      const response = await fetch(`http://127.0.0.1:${vitePort}/`, { signal: AbortSignal.timeout(2000) })
      if (response.ok) break
    } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error(`dev stack did not start:\n${logs.join('')}`)
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  assert.ok(logs.join('').includes('volume/geocorp-profile.sqlite3'), `orchestrator reported the volume:\n${logs.join('')}`)

  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  const page = await browser.newPage({ baseURL: `http://127.0.0.1:${vitePort}` })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/', { waitUntil: 'domcontentloaded' })

  // Volume mode through the Vite proxy: bootstrap ran, host answered.
  assert.equal(await page.evaluate(() => window.__GEOCORP_PROFILE_MODE__), true, 'dev page boots in project-volume mode')
  assert.equal(await page.evaluate(() => window.__GEOCORP_PROFILE_BOOT_FAILED__), undefined, 'volume opened without fallback')
  await page.getByText('Project volume active · records auto-save locally').waitFor()
  // Vite is still the one serving the app (dev modules, not the built shell).
  assert.ok(await page.locator('script[type="module"][src*="/src/main.tsx"]').count(), 'Vite serves the dev entry module')

  // Login and add a company: writes go through the proxy into SQLite. Wait
  // for the dashboard rather than a URL: the dev server may full-reload once
  // while optimizing dependencies, and same-document navigations race it.
  await page.locator('input[type=email]').fill('elena@acme-holding.com')
  await page.locator('input[type=password]').fill('demo1234')
  await page.locator('button[type=submit]').click()
  try {
    await page.getByText('Operations dashboard').first().waitFor({ timeout: 30000 })
  } catch (error) {
    throw new Error(`${error.message}\nurl=${page.url()}\nbody=${(await page.evaluate(() => document.body.innerText)).slice(0, 500)}`)
  }
  await page.goto('/companies', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'New company' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New company' })
  const companyName = `Dev Stack Co ${Date.now()}`
  await dialog.locator('#cf-name').fill(companyName)
  await dialog.locator('#cf-city').fill('Boston')
  await dialog.getByRole('button', { name: 'Create company' }).click()
  try {
    await page.waitForURL((url) => /^\/companies\/c-/.test(url.pathname), { timeout: 30000 })
  } catch (error) {
    throw new Error(`${error.message}\nurl=${page.url()}\nbody=${(await page.evaluate(() => document.body.innerText)).slice(0, 700)}`)
  }

  // Reload: the record comes back from the volume file, not the browser.
  await page.goto('/companies', { waitUntil: 'domcontentloaded' })
  await page.getByText(companyName).first().waitFor({ timeout: 15000 })

  // The best-effort browser copy mirror reports a completed save.
  await page.getByText('Browser copy saved').waitFor({ timeout: 20000 })
  assert.deepEqual(errors, [], 'no uncaught page errors')
  console.log('npm run dev full stack (volume host + Vite proxy, auto-save and mirror) passed.')
} finally {
  if (browser) await browser.close()
  dev.kill('SIGTERM')
  await Promise.race([once(dev, 'exit'), new Promise((resolve) => setTimeout(resolve, 8000))])
  if (dev.exitCode === null) dev.kill('SIGKILL')
  // The orchestrator must not leave the volume host behind.
  assert.ok(await refused(hostPort), 'volume host stopped with the dev stack')
  assert.ok(await refused(vitePort), 'vite stopped with the dev stack')
}
