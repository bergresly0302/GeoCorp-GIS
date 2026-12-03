import { build } from 'esbuild'
import { mkdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
await mkdir('node_modules/.cache', { recursive: true })
const outfile = resolve('node_modules/.cache/test-self-password.mjs')
await build({ entryPoints: ['scripts/test-self-password.tsx'], outfile, bundle: true, packages: 'external', platform: 'node', format: 'esm', jsx: 'automatic', target: 'node20', logLevel: 'silent', loader: { '.jpg': 'dataurl' } })
await import(pathToFileURL(outfile).href)
