/** Production-build smoke test. Set CHROMIUM_PATH to a locally installed Chromium. */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, resolve, normalize } from 'node:path'
import { chromium } from 'playwright-core'
const root = resolve('dist')
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' }
const server = createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    if (path === '/' || !extname(path)) path = '/index.html'
    const file = resolve(root, `.${normalize(path)}`)
    if (!file.startsWith(root + '/')) throw new Error('invalid path')
    res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' }); res.end(await readFile(file))
  } catch { res.writeHead(404); res.end() }
})
let browser
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await context.newPage(); const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(base, { waitUntil: 'domcontentloaded' })
  await page.locator('input[type=email]').fill('elena@acme-holding.com')
  await page.locator('input[type=password]').fill('demo1234')
  await page.locator('button[type=submit]').click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'))
  await page.goto(`${base}/companies`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'New company' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New company' })
  assert.equal(await dialog.getByRole('button', { name: 'Create company' }).isDisabled(), true)
  await dialog.locator('#cf-name').fill('Mobile Test')
  page.once('dialog', (prompt) => prompt.dismiss())
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  assert.equal(await dialog.count(), 1, 'rejected discard leaves the form open')
  page.once('dialog', (prompt) => prompt.accept())
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await page.goto(`${base}/settings`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Organization', exact: true }).click()
  await page.locator('#org-name').fill('Mobile Organization')
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Organization', exact: true }).click()
  assert.equal(await page.locator('#org-name').inputValue(), 'Mobile Organization')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${base}/companies`, { waitUntil: 'domcontentloaded' })
  const row = page.locator('tbody tr').first()
  await row.waitFor()
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('geocorp.records.v1')).companies.length)
  await row.getByRole('button', { name: 'Select' }).click()
  await page.getByRole('button', { name: 'Duplicate', exact: true }).last().click()
  const draft = page.getByRole('dialog', { name: 'New company' })
  await draft.waitFor()
  assert.ok((await draft.locator('#cf-name').inputValue()).endsWith(' (copy)'))
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('geocorp.records.v1')).companies.length), before, 'duplicate is not created until saved')
  await draft.getByRole('button', { name: /Fields in this form/ }).click()
  await draft.getByRole('button', { name: 'Add field', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Add a custom field' })
  await editor.locator('#fe-label').fill('Custom reference')
  await editor.locator('#fe-type').selectOption('short_text')
  await editor.locator('#fe-width').selectOption('full')
  await editor.getByRole('button', { name: 'Add field', exact: true }).click()
  await page.getByLabel('Custom reference', { exact: true }).waitFor()
  const savedFields = await page.evaluate(() => JSON.parse(localStorage.getItem('geocorp.fields.v1')))
  assert.equal(savedFields.find((field) => field.label === 'Custom reference')?.formWidth, 'full')
  assert.deepEqual(errors, [])
  console.log('Production Chromium mobile draft, local organization persistence and duplicate workflow passed.')
} finally {
  if (browser) await browser.close()
  await new Promise((resolve) => server.close(resolve))
}
