#!/usr/bin/env node
// 用途：对可 lint 的暂存文件运行 pre-commit 自动修复。

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const LintableExtensions = new Set(['.cjs', '.js', '.mjs', '.ts', '.tsx'])
const IgnoredPrefixes = ['scripts/', 'tests/']
const IgnoredSegments = [
  '/.git/',
  '/.husky/',
  '/.vite/',
  '/.velaros/',
  '/build/',
  '/dist/',
  '/node_modules/',
  '/out/',
  // vendor 生成产物(eslint 配置里同样 ignore,传给 eslint 只会产生 ignored 警告)
  '/vendor/',
]

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    ...options,
  })
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

function read(command, args) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
  return result.stdout
}

function extensionOf(filePath) {
  const dotIndex = filePath.lastIndexOf('.')
  return dotIndex === -1 ? '' : filePath.slice(dotIndex)
}

function isIgnored(filePath) {
  if (IgnoredPrefixes.some((prefix) => filePath.startsWith(prefix))) return true
  const normalized = `/${filePath.replaceAll('\\', '/')}`
  return IgnoredSegments.some((segment) => normalized.includes(segment))
}

const stagedFiles = read('git', [
  'diff',
  '--cached',
  '--name-only',
  '--diff-filter=ACMR',
  '-z',
])
  .split('\0')
  .filter(Boolean)

const lintableFiles = stagedFiles.filter(
  (filePath) =>
    existsSync(filePath) &&
    !isIgnored(filePath) &&
    LintableExtensions.has(extensionOf(filePath))
)

if (lintableFiles.length === 0) {
  console.info('pre-commit: no staged JS/TS files to auto-fix.')
  process.exit(0)
}

console.info(`pre-commit: auto-fixing ${lintableFiles.length} staged JS/TS file(s).`)
run('bunx', [
  'eslint',
  '--fix',
  '--max-warnings=0',
  '--no-warn-ignored',
  '--',
  ...lintableFiles,
])
run('git', ['add', '--', ...lintableFiles])
