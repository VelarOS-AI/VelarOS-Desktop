#!/usr/bin/env node
// 用途：为 tsc 生成的 ESM 相对导入补齐 Node 所需扩展名。

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'

const targetArg = process.argv[2]
const distDir = targetArg ? resolve(process.cwd(), targetArg) : resolve(process.cwd(), 'dist')

if (!existsSync(distDir)) {
  console.error(`fix-esm-extensions: dist directory not found at ${distDir}`)
  process.exit(1)
}

let touchedFiles = 0
let touchedImports = 0

walk(distDir)

console.info(
  `fix-esm-extensions: rewrote ${touchedImports} imports in ${touchedFiles} files under ${distDir}.`
)

function walk(directory) {
  for (const entry of readdirSync(directory)) {
    const fullPath = resolve(directory, entry)
    const stats = statSync(fullPath)
    if (stats.isDirectory()) {
      walk(fullPath)
      continue
    }
    const extension = extname(fullPath)
    if (extension !== '.js' && extension !== '.ts') continue
    fixFile(fullPath)
  }
}

function fixFile(filePath) {
  const original = readFileSync(filePath, 'utf-8')
  let updatedImports = 0
  const patched = original.replace(
    /(\bfrom\s+['"]|\bimport\(\s*['"]|\bexport\s+(?:\*|\{[^}]*\}|type\s+\*|type\s+\{[^}]*\})\s+from\s+['"])(\.{1,2}\/[^'"]+)(['"])/g,
    (match, prefix, specifier, suffix) => {
      const rewritten = rewriteSpecifier(filePath, specifier)
      if (!rewritten) return match
      updatedImports += 1
      return `${prefix}${rewritten}${suffix}`
    }
  )
  if (updatedImports === 0) return
  writeFileSync(filePath, patched, 'utf-8')
  touchedFiles += 1
  touchedImports += updatedImports
}

function rewriteSpecifier(fromFile, specifier) {
  if (/\.(js|mjs|cjs|json)$/.test(specifier)) return null

  const fromDirectory = dirname(fromFile)
  if (existsSync(resolve(fromDirectory, `${specifier}.js`))) return `${specifier}.js`
  if (existsSync(resolve(fromDirectory, specifier, 'index.js'))) return `${specifier}/index.js`
  return null
}
