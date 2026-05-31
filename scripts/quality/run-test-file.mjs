#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, relative, resolve } from 'node:path'

import { findProjectRoot, normalizePath } from './common.mjs'
import { classifyTestFile } from './test-file-classify.mjs'

function usage() {
  console.info('Usage: node scripts/quality/run-test-file.mjs <repo-relative-test-path>')
  console.info('')
  console.info('Examples:')
  console.info('  node scripts/quality/run-test-file.mjs src/test/shared/extensions.test.ts')
  console.info('  node scripts/quality/run-test-file.mjs packages/workspace/test/workspace.test.mjs')
}

function runCommand(label, command, args, options) {
  console.info(`\n[run-test-file] ${label}`)
  console.info(`[run-test-file] ${command} ${args.join(' ')}\n`)

  const result = spawnSync(command, args, {
    stdio: 'inherit',
    ...options,
  })

  if (result.error) {
    console.error(`[run-test-file] 启动失败：${String(result.error)}`)
    process.exit(1)
  }

  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

const rootDir = findProjectRoot()
const inputPath = process.argv[2]

if (!inputPath || inputPath === '--help' || inputPath === '-h') {
  usage()
  process.exit(inputPath ? 0 : 1)
}

const relativePath = normalizePath(inputPath)
const absolutePath = resolve(rootDir, relativePath)

if (!existsSync(absolutePath)) {
  console.error(`[run-test-file] 文件不存在：${relativePath}`)
  process.exit(1)
}

if (!/\.test\.(ts|mjs)$/.test(relativePath) && !/\.eval\.test\.ts$/.test(relativePath)) {
  console.error(`[run-test-file] 不是测试文件：${relativePath}`)
  process.exit(1)
}

const classification = classifyTestFile(relativePath)

if (classification.runner === 'bun') {
  runCommand('Bun 单文件', 'bun', ['test', relativePath], { cwd: rootDir })
  process.exit(0)
}

if (classification.runner === 'node') {
  const packageDir = resolve(rootDir, classification.packageDir)
  const testFileName = basename(relativePath)
  const testRelative = normalizePath(relative(packageDir, absolutePath))

  runCommand('Package build', 'npm', ['run', 'build'], { cwd: packageDir, shell: process.platform === 'win32' })
  runCommand('node:test 单文件', 'node', ['--test', testRelative], { cwd: packageDir })
  process.exit(0)
}

console.error(`[run-test-file] 未知 runner：${relativePath}`)
process.exit(1)
