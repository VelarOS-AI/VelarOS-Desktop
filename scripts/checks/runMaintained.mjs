#!/usr/bin/env node
// 用途：逐文件运行 Desktop 长期回归测试，并按测试自身契约选择 Node 或 Bun。

import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repositoryRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const maintainedTestRoot = resolve(repositoryRoot, 'tests/maintained')
const maintainedSetup = resolve(maintainedTestRoot, 'setup.ts')
const testFilePattern = /\.test\.(?:mjs|ts|tsx)$/u

function collectTestFiles(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const absolutePath = resolve(directory, entry.name)
      return entry.isDirectory() ? collectTestFiles(absolutePath) : [absolutePath]
    })
    .filter((filePath) => testFilePattern.test(filePath))
    .sort()
}

function selectRunner(filePath) {
  if (/\.tsx?$/u.test(filePath)) return 'bun'

  const relativePath = relative(repositoryRoot, filePath).split('\\').join('/')
  const source = readFileSync(filePath, 'utf8')
  if (
    relativePath.startsWith('tests/maintained/src/') ||
    /from\s+['"]bun:test['"]/u.test(source)
  )
    return 'bun'

  return 'node'
}

function runTestFile(filePath) {
  const runner = selectRunner(filePath)
  const args =
    runner === 'bun'
      ? ['test', filePath, '--preload', maintainedSetup]
      : ['--test', filePath]
  const result = spawnSync(runner, args, {
    cwd: repositoryRoot,
    encoding: 'utf8',
    env: process.env,
    maxBuffer: 64 * 1024 * 1024,
  })

  return {
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
    passed: result.status === 0,
    runner,
  }
}

const testFiles = collectTestFiles(maintainedTestRoot)
const failures = []

for (const [index, filePath] of testFiles.entries()) {
  const result = runTestFile(filePath)
  const displayPath = relative(repositoryRoot, filePath).split('\\').join('/')

  if (!result.passed) {
    failures.push(displayPath)
    console.error(`\n[maintained-tests] FAIL (${result.runner}) ${displayPath}`)
    console.error(result.output.trimEnd())
  }

  if ((index + 1) % 20 === 0) {
    console.log(
      `[maintained-tests] progress ${index + 1}/${testFiles.length}, failures=${failures.length}`
    )
  }
}

console.log(
  `[maintained-tests] complete files=${testFiles.length}, passed=${testFiles.length - failures.length}, failed=${failures.length}`
)

if (failures.length > 0) process.exitCode = 1
