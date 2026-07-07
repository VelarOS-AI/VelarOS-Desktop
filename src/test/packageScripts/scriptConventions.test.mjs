/**
 * @test-meta
 * title: Scripts 目录规范
 * summary: 锁定 scripts 目录只使用 JS/MJS 脚本，并禁止依赖 VelarOS 原型扩展或全局 helper。
 * area: meta
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { extname, relative, resolve, sep } from 'node:path'

import { test } from 'bun:test'

const repoRoot = resolve(import.meta.dirname, '../../..')
const scriptsRoot = resolve(repoRoot, 'scripts')
const scriptExtensions = new Set(['.js', '.mjs'])
const forbiddenPatterns = [
  /@velaros\/core\/extensions/u,
  /@velaros\/core\/src\/extensions/u,
  /\b(?:String|Number|Array|Boolean|Object)\.prototype\./u,
  /\bglobalThis\./u,
  /\.(?:isEmpty|isNotEmpty|isBlank|isPresent)\b/u,
]

function normalizePath(filePath) {
  return relative(repoRoot, filePath).split(sep).join('/')
}

function collectFiles(directory, results = []) {
  if (!existsSync(directory)) return results

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = resolve(directory, entry.name)
    if (entry.isDirectory()) {
      collectFiles(fullPath, results)
      continue
    }

    results.push(fullPath)
  }

  return results
}

test('scripts use only JS/MJS entry files', () => {
  const invalid = collectFiles(scriptsRoot)
    .filter((filePath) => ['.js', '.mjs', '.ts'].includes(extname(filePath)))
    .filter((filePath) => !scriptExtensions.has(extname(filePath)))
    .map(normalizePath)
    .sort()

  assert.deepEqual(invalid, [])
})

test('scripts do not depend on VelarOS prototype extensions or global helpers', () => {
  const violations = collectFiles(scriptsRoot)
    .filter((filePath) => scriptExtensions.has(extname(filePath)))
    .flatMap((filePath) => {
      const source = readFileSync(filePath, 'utf8')
      return forbiddenPatterns
        .filter((pattern) => pattern.test(source))
        .map((pattern) => `${normalizePath(filePath)} matches ${pattern}`)
    })
    .sort()

  assert.deepEqual(violations, [])
})
