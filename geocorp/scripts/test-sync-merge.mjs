import { build } from 'esbuild'
import { mkdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
await mkdir('node_modules/.cache', { recursive: true })
const outfile = resolve('node_modules/.cache/test-sync-merge.mjs')
await build({ entryPoints: ['scripts/test-sync-merge.ts'], outfile, bundle: true, packages: 'external', platform: 'node', format: 'esm', target: 'node20', logLevel: 'silent' })
await import(pathToFileURL(outfile).href)
