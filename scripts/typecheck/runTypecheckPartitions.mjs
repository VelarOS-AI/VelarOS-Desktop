#!/usr/bin/env node
// 用途：顺序运行独立增量类型检查分区，避免整仓单 Program 占满内存。

import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { TypecheckPartitions } from './partitions.mjs'

const ScriptDirectory = dirname(fileURLToPath(import.meta.url))
const DesktopRoot = resolve(ScriptDirectory, '../..')
const NativeTypeScriptCli = resolve(DesktopRoot, 'node_modules/@typescript/native/bin/tsc')
const JavaScriptTypeScriptCli = resolve(DesktopRoot, 'node_modules/typescript/bin/tsc')

function readOption(name) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : null
}

function selectPartitions() {
  if (process.argv.includes('--changed')) {
    const changedFiles = listChangedFiles()
    const affectsEveryPartition = changedFiles.some((path) =>
      [
        'package.json',
        'bun.lock',
        'tsconfig.json',
        'scripts/typecheck/partitions.mjs',
        'scripts/typecheck/runTypecheckPartitions.mjs',
      ].includes(path)
    )
    return TypecheckPartitions.filter(
      (partition) =>
        affectsEveryPartition ||
        changedFiles.includes(partition.config) ||
        changedFiles.includes(`tsconfig.${partition.group}.json`) ||
        partition.paths.some((prefix) => changedFiles.some((path) => path.startsWith(prefix)))
    )
  }
  const requestedGroup = readOption('--group') ?? 'all'
  const requestedPartition = readOption('--partition')
  if (!['all', 'node', 'web'].includes(requestedGroup)) {
    throw new Error(`未知类型检查分组：${requestedGroup}`)
  }
  const selected = TypecheckPartitions.filter(
    (partition) =>
      (requestedGroup === 'all' || partition.group === requestedGroup) &&
      (!requestedPartition || partition.name === requestedPartition)
  )
  if (selected.length === 0) {
    throw new Error(`没有匹配的类型检查分区：${requestedPartition ?? requestedGroup}`)
  }
  return selected
}

function listChangedFiles() {
  const tracked = execFileSync('git', ['diff', '--name-only', '--diff-filter=ACMRTUXB', 'HEAD'], {
    cwd: DesktopRoot,
    encoding: 'utf8',
  })
  const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], {
    cwd: DesktopRoot,
    encoding: 'utf8',
  })
  return [
    ...new Set(
      `${tracked}\n${untracked}`
        .split(/\r?\n/u)
        .map((path) => path.trim())
        .filter(Boolean)
    ),
  ]
}

function formatDuration(milliseconds) {
  return `${(milliseconds / 1000).toFixed(1)}s`
}

const useNativeCompiler = existsSync(NativeTypeScriptCli)
if (!useNativeCompiler && !existsSync(JavaScriptTypeScriptCli)) {
  throw new Error('未安装本地 TypeScript 编译器。')
}

const selected = selectPartitions()
if (selected.length === 0) {
  process.stdout.write('typecheck: no changed TypeScript partitions\n')
  process.exit(0)
}
const startedAt = performance.now()
for (const partition of selected) {
  const partitionStartedAt = performance.now()
  const compilerLabel = useNativeCompiler ? 'native' : 'javascript fallback'
  process.stdout.write(`typecheck [${partition.name}] (${compilerLabel})\n`)
  const typecheckArguments = ['--project', partition.config, '--pretty', 'false']
  const command = process.execPath
  const commandArguments = useNativeCompiler
    ? [NativeTypeScriptCli, ...typecheckArguments]
    : ['--max-old-space-size=2048', JavaScriptTypeScriptCli, ...typecheckArguments]
  const compilerEnvironment = useNativeCompiler
    ? { ...process.env, GOMEMLIMIT: '2GiB', GOMAXPROCS: '2' }
    : process.env
  const result =
    process.platform === 'win32'
      ? spawnSync(command, commandArguments, {
          cwd: DesktopRoot,
          env: compilerEnvironment,
          stdio: 'inherit',
          timeout: 45_000,
        })
      : spawnSync('nice', ['-n', '10', command, ...commandArguments], {
          cwd: DesktopRoot,
          env: compilerEnvironment,
          stdio: 'inherit',
          timeout: 45_000,
        })
  if (result.error?.code === 'ETIMEDOUT') {
    process.stderr.write(
      `typecheck [${partition.name}] stopped after 45s resource budget; split this partition before retrying.\n`
    )
    process.exit(1)
  }
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
  process.stdout.write(
    `typecheck [${partition.name}] ok ${formatDuration(performance.now() - partitionStartedAt)}\n`
  )
}
process.stdout.write(
  `typecheck ${selected.length} partitions ok ${formatDuration(performance.now() - startedAt)}\n`
)
