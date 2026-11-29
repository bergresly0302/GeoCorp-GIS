// Check dictionary parity and interpolation contracts without a browser.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const path = 'src/lib/i18n.tsx'
const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const dictionaries = {}
const errors = []
function visit(node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && ['en', 'ar'].includes(node.name.text) && node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
    const entries = new Map()
    for (const prop of node.initializer.properties) {
      if (!ts.isPropertyAssignment(prop) || !ts.isStringLiteral(prop.name) || !ts.isStringLiteral(prop.initializer)) continue
      const key = prop.name.text
      if (entries.has(key)) errors.push(`${node.name.text}: duplicate key ${key}`)
      entries.set(key, prop.initializer.text)
    }
    dictionaries[node.name.text] = entries
  }
  ts.forEachChild(node, visit)
}
visit(source)
if (!dictionaries.en || !dictionaries.ar) throw new Error('Translation dictionaries not found')
const { en, ar } = dictionaries
const placeholders = (value) => [...new Set([...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort().join(',')
for (const [key, value] of en) {
  if (!ar.has(key)) errors.push(`Arabic missing: ${key}`)
  else if (placeholders(value) !== placeholders(ar.get(key))) errors.push(`Placeholder mismatch: ${key} (en: ${placeholders(value)}; ar: ${placeholders(ar.get(key))})`)
}
for (const key of ar.keys()) if (!en.has(key)) errors.push(`English missing: ${key}`)

// Permission labels and help text use computed keys, so validate the registry
// explicitly rather than letting missing Arabic entries fall back to English.
const permissions = readFileSync('src/lib/permissions.ts', 'utf8')
const codes = [...permissions.matchAll(/\{ code: '([^']+)', label: /g)].map((match) => match[1])
if (!codes.length) errors.push('No permission definitions found')
for (const code of codes) for (const prefix of ['permLabel.', 'permWhere.']) {
  for (const [lang, entries] of Object.entries(dictionaries)) {
    if (!entries.has(prefix + code)) errors.push(`${lang}: missing ${prefix + code}`)
  }
}

// A literal key in a t() call must exist. Computed keys are checked by the
// owning component/registry instead, since they may refer to user-created data.
function checkFile(file) {
  const ast = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  function check(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 't' && node.arguments.length && ts.isStringLiteral(node.arguments[0])) {
      const key = node.arguments[0].text
      if (!key.endsWith('.') && !en.has(key)) errors.push(`${file}:${ast.getLineAndCharacterOfPosition(node.getStart()).line + 1}: unknown key ${key}`)
    }
    ts.forEachChild(node, check)
  }
  check(ast)
}
function walk(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, item.name)
    if (item.isDirectory()) walk(file)
    else if (/\.tsx?$/.test(file) && file !== path) checkFile(file)
  }
}
walk('src')
if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
} else console.log(`Translation checks passed: ${en.size} keys in each language.`)
