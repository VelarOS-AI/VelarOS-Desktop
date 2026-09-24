import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

import { AppError } from '@velaros-ai/core/error'

import {
  buildCommandSandboxSpawnSpec,
  FailClosedCommandSandboxSpec,
} from '@main/kernel/commands/CommandSandbox'

const ShellSpec = { file: '/bin/sh', args: ['-lc', 'pwd'] }

function readRepositorySource(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(`../../../../../${relativePath}`, import.meta.url)), 'utf8')
}

function countOccurrences(source: string, pattern: RegExp): number {
  return source.match(pattern)?.length ?? 0
}

void test('缺省沙箱档位是最严档，不是裸进程', () => {
  assert.equal(FailClosedCommandSandboxSpec.mode, 'read-only')
})

void test('缺省沙箱档位在没有后端的平台上 fail-closed 而不是静默降级', () => {
  assert.throws(
    () =>
      buildCommandSandboxSpawnSpec(ShellSpec, {
        ...FailClosedCommandSandboxSpec,
        platform: 'win32',
      }),
    (error: unknown) =>
      error instanceof AppError && error.code === 'SYSTEM_PROCESS_CONFINEMENT_UNAVAILABLE'
  )
})

void test('进程执行核心不再把缺省档兜底成 mode: off', () => {
  const source = readRepositorySource('src/main/kernel/commands/ProcessRunner.ts')

  assert.doesNotMatch(source, /\?\?\s*\{\s*mode:\s*'off'/u)
  // sandbox 必填：忘记声明档位应当在编译期就炸掉，而不是退化成裸进程。
  assert.match(source, /^\s{2}sandbox: CommandSandboxSpec$/mu)
})

void test('每个命令执行调用点都显式声明了沙箱档位', () => {
  for (const relativePath of [
    'src/mods/project/main/storage/commands/Runner.ts',
    'src/mods/system/main/storage/commands/Runner.ts',
  ]) {
    const source = readRepositorySource(relativePath)
    const callSites = countOccurrences(
      source,
      /this\.processRunner\.(?:runForeground|launchBackground)\(/gu
    )
    const declarations = countOccurrences(source, /^\s+sandbox: /gmu)

    assert.ok(callSites > 0, `${relativePath} 应当存在命令执行调用点`)
    assert.equal(declarations, callSites, `${relativePath} 存在未显式声明沙箱档位的调用点`)
  }
})
