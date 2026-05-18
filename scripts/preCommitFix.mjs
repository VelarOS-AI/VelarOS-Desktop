#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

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

const stagedFiles = read('git', [
  'diff',
  '--cached',
  '--name-only',
  '--diff-filter=ACMR',
  '-z',
])
  .split('\0')
  .filter(Boolean)

if (stagedFiles.length === 0) {
  console.info('pre-commit: no staged files to check.')
  process.exit(0)
}

console.info('pre-commit: running lint:fix before full check.')
run('bun', ['run', 'lint:fix'])

const filesToRestage = stagedFiles.filter((filePath) => existsSync(filePath))
if (filesToRestage.length > 0) {
  run('git', ['add', '--', ...filesToRestage])
}
