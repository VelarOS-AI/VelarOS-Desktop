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
// 用 --quiet 而非 --max-warnings=0：仓库刻意把 react-hooks/exhaustive-deps 停在 warn
// （它对 ref / 稳定函数的假阳性有名，一刀 error 会逼人把正确代码改坏），硬门交给
// scripts/checks/reactHookDeps.mjs 的基线棘轮承担，`bun run lint` 同样走 --quiet。
// 这里若收警告，就会因为存量 useLatest 写法把「只是碰了同一文件」的提交整笔挡住，
// 而绕过的唯一出路是 --no-verify——那会把整条 pre-commit 一起关掉，比警告本身危险。
// --fix 不受 --quiet 影响，warn 级的可自动修复项照样修。
run('bunx', ['eslint', '--fix', '--quiet', '--no-warn-ignored', '--', ...lintableFiles])
run('git', ['add', '--', ...lintableFiles])
