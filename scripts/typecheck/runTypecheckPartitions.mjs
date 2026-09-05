#!/usr/bin/env node
// 用途：顺序运行独立增量类型检查分区，避免整仓单 Program 占满内存。

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { selectTypecheckPartitions } from './selection.mjs'

const ScriptDirectory = dirname(fileURLToPath(import.meta.url))
const DesktopRoot = resolve(ScriptDirectory, '../..')
const NativeTypeScriptCli = resolve(DesktopRoot, 'node_modules/@typescript/native/bin/tsc')
const JavaScriptTypeScriptCli = resolve(DesktopRoot, 'node_modules/typescript/bin/tsc')

function formatDuration(milliseconds) {
  return `${(milliseconds / 1000).toFixed(1)}s`
}

const useNativeCompiler = existsSync(NativeTypeScriptCli)
if (!useNativeCompiler && !existsSync(JavaScriptTypeScriptCli)) {
  throw new Error('未安装本地 TypeScript 编译器。')
}

const { partitions: selected, scope } = selectTypecheckPartitions({
  root: DesktopRoot,
  argv: process.argv.slice(2),
})
process.stdout.write(`typecheck scope: ${scope}\n`)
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
