import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const source = readFileSync('src/lib/interfaceDesign.ts', 'utf8')
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { normalizeInterfaceDesign, orderNavigation } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`)
const design = normalizeInterfaceDesign({ buttonSize: 'spacious', cardSpacing: 'invalid', tableSpacing: 'compact', hiddenRoutes: ['/', '/settings', '/map', '/map', 12], pinnedRoutes: ['/companies', '/companies', 12], navOrder: { overview: ['/map', '/unknown', '/map'] } })
assert.equal(design.buttonSize, 'spacious')
assert.equal(design.cardSpacing, 'default')
assert.equal(design.tableSpacing, 'compact')
assert.deepEqual(design.hiddenRoutes, ['/map'])
assert.deepEqual(design.pinnedRoutes, ['/companies'])
assert.deepEqual(normalizeInterfaceDesign({}).pinnedRoutes, [], 'legacy preferences have no pinned routes')
assert.deepEqual(design.navOrder.overview, ['/map', '/unknown'])
assert.deepEqual(normalizeInterfaceDesign(null).hiddenRoutes, [])
const items = [{ to: '/' }, { to: '/map' }, { to: '/companies' }]
assert.deepEqual(orderNavigation(items, ['/unknown', '/companies', '/map']).map((i) => i.to), ['/companies', '/map', '/'])
assert.deepEqual(items.map((i) => i.to), ['/', '/map', '/companies'])
console.log('Interface design checks passed.')
