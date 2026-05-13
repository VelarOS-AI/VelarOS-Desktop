#!/usr/bin/env node
/**
 * Converts renderer CSS modules used by ui-foundation/ui-velar packages into one global stylesheet
 * with `.velar-*` class names, and rewrites TSX to use those strings instead of `styles.*`.
 */
import fs from 'node:fs'
import path from 'node:path'

const repoRoot = path.resolve(import.meta.dirname, '..')
const uiPackageRoots = [
  path.join(repoRoot, 'packages/ui-foundation/src'),
  path.join(repoRoot, 'packages/ui-velar/src'),
]
const stylesDir = path.join(repoRoot, 'src/renderer/src/styles/ui')
const moduleFiles = fs
  .readdirSync(stylesDir)
  .filter((f) => f.endsWith('.module.css'))

/** @param {string} fileBase e.g. "DataTable.module.css" */
function fileToBlock(fileBase) {
  const raw = fileBase.replace(/\.module\.css$/, '')
  const kebab = raw
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
    .toLowerCase()
  return `velar-${kebab}`
}

function camelToKebab(ident) {
  return ident
    .replace(/([A-Z])/g, '-$1')
    .toLowerCase()
    .replace(/^-/, '')
}

/** @param {string} cls @param {string} block */
function mapClassName(cls, block) {
  if (cls === 'root' || cls === 'base') {
    return block
  }
  return `${block}-${camelToKebab(cls)}`
}

/** @param {string} css @param {string} block */
function transformCssSelectors(css, block) {
  return css.replace(/\.([a-zA-Z_][a-zA-Z0-9_]*)/g, (full, cls) => {
    return `.${mapClassName(cls, block)}`
  })
}

function stripReferenceLine(css) {
  return css
    .split('\n')
    .filter((line) => !line.trim().startsWith('@reference'))
    .join('\n')
}

const header = `/* Generated + maintained: Velar UI global layer (override-friendly). */\n/* Tailwind @apply requires this file to be imported after tailwindcss in the app entry. */\n\n`

let combined = header

for (const file of moduleFiles.sort()) {
  const block = fileToBlock(file)
  const fullPath = path.join(stylesDir, file)
  let raw = fs.readFileSync(fullPath, 'utf8')
  raw = stripReferenceLine(raw).trim()
  if (!raw) continue
  combined += `\n/* ---- ${file} → ${block} ---- */\n`
  combined += transformCssSelectors(raw, block)
  combined += '\n'
}

const outCss = path.join(repoRoot, 'packages/ui-foundation/src/styles/components.css')
fs.mkdirSync(path.dirname(outCss), { recursive: true })
fs.writeFileSync(outCss, combined)

/** @param {string} stylesImportPath e.g. @/styles/ui/Button.module.css */
function stylesPathToBlock(importPath) {
  const m = importPath.match(/\/([\w-]+)\.module\.css['"]?$/)
  if (!m) return null
  return fileToBlock(`${m[1]}.module.css`)
}

const tsxFiles = []
function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'styles') continue
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) walk(p)
    else if (ent.name.endsWith('.tsx')) tsxFiles.push(p)
  }
}
for (const root of uiPackageRoots) walk(root)

for (const tsxPath of tsxFiles) {
  let src = fs.readFileSync(tsxPath, 'utf8')
  const importRe = /import\s+styles\s+from\s+['"]@\/styles\/ui\/([\w-]+)\.module\.css['"]\s*\n?/g
  let m
  const imports = []
  while ((m = importRe.exec(src)) !== null) {
    imports.push(m[1])
  }
  if (imports.length === 0) continue

  if (imports.length > 1) {
    console.warn('Multiple css imports in', tsxPath, imports)
  }

  const block = fileToBlock(`${imports[0]}.module.css`)
  src = src.replace(importRe, '')

  src = src.replace(/styles\.([a-zA-Z_][a-zA-Z0-9_]*)/g, (_f, cls) => {
    const name = mapClassName(cls, block)
    return `'${name}'`
  })

  fs.writeFileSync(tsxPath, src)
}

console.log('Wrote', outCss)
console.log('Rewrote', tsxFiles.length, 'tsx files scanned')
