#!/usr/bin/env node
// 用途：为 tsc 生成的 ESM 相对导入补齐 Node 所需扩展名。

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'

import ts from 'typescript'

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
  const sourceFile = ts.createSourceFile(filePath, original, ts.ScriptTarget.Latest, true)
  const edits = []
  const visit = (node) => {
    let specifier
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      specifier = node.moduleSpecifier
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      specifier = node.arguments[0]
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      specifier = node.argument.literal
    }
    if (specifier && ts.isStringLiteralLike(specifier) && /^\.{1,2}\//u.test(specifier.text)) {
      const rewritten = rewriteSpecifier(filePath, specifier.text)
      if (rewritten) {
        edits.push({ position: specifier.end - 1, suffix: rewritten.slice(specifier.text.length) })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  if (edits.length === 0) return
  let patched = original
  for (const { position, suffix } of edits.sort((left, right) => right.position - left.position)) {
    patched = patched.slice(0, position) + suffix + patched.slice(position)
  }
  writeFileSync(filePath, patched, 'utf-8')
  touchedFiles += 1
  touchedImports += edits.length
}

function rewriteSpecifier(fromFile, specifier) {
  if (/\.(js|mjs|cjs|json)$/.test(specifier)) return null

  const fromDirectory = dirname(fromFile)
  if (existsSync(resolve(fromDirectory, `${specifier}.js`))) return `${specifier}.js`
  if (existsSync(resolve(fromDirectory, specifier, 'index.js'))) return `${specifier}/index.js`
  return null
}
