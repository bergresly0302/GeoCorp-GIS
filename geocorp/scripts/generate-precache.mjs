// Vite has emitted all content-hashed chunks by this point. Generate a complete,
// content-versioned shell rather than relying on users to visit every page online.
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

const root = 'dist'
async function files(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  return (await Promise.all(entries.map((entry) => entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]))).flat()
}
const paths = (await files(root)).filter((file) => relative(root, file) !== 'sw.js').sort()
const hash = createHash('sha256')
for (const path of paths) { hash.update(relative(root, path)); hash.update(await readFile(path)) }
const path = join(root, 'sw.js')
let sw = await readFile(path, 'utf8')
// Include the worker implementation itself, not only the assets it caches.
hash.update(sw)
const cache = `geocorp-shell-${hash.digest('hex').slice(0, 16)}`
const urls = ['/', ...paths.map((file) => '/' + relative(root, file).split(sep).map(encodeURIComponent).join('/'))]
sw = sw.replace(/const CACHE = '[^']+'/, `const CACHE = '${cache}'`)
sw = sw.replace(/const SHELL = \[[\s\S]*?\n\]/, `const SHELL = ${JSON.stringify(urls, null, 2)}`)
await writeFile(path, sw)
console.log(`Offline precache: ${urls.length} URLs, ${cache}`)
