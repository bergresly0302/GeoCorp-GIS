import { build } from 'esbuild'
import { mkdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
await mkdir('node_modules/.cache', { recursive: true })
const outfile = resolve('node_modules/.cache/test-classification-ui.mjs')
await build({ entryPoints: ['scripts/test-classification-ui.tsx'], outfile, bundle: true, packages: 'external', platform: 'node', format: 'esm', jsx: 'automatic', target: 'node20', logLevel: 'silent', loader: { '.jpg': 'dataurl' }, plugins: [{ name: 'bundle-world-data', setup(build) { build.onResolve({ filter: /^world-atlas\/countries-110m\.json$/ }, () => ({ path: resolve('node_modules/world-atlas/countries-110m.json') })) } }] })
await import(pathToFileURL(outfile).href)
