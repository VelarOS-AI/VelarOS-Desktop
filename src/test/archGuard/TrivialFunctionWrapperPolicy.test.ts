/**
 * @test-meta
 * title: 琐碎函数包装策略
 * summary: 架构护栏：禁止无意义的单行函数包装。
 * area: arch-guard
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { runArchGuard } from '../../../packages/arch-guard/src/core/runner'
import { forbidTrivialFunctionWrapper } from '../../../packages/arch-guard-velaros/src/checks/code-style/forbidTrivialFunctionWrapper'

const TestFile = 'src/main/sample.ts'

async function runTrivialWrapperCheck(source: string) {
  const root = mkdtempSync(join(tmpdir(), 'velaros-trivial-wrapper-'))
  try {
    const absoluteFile = join(root, TestFile)
    mkdirSync(join(root, 'src/main'), { recursive: true })
    writeFileSync(absoluteFile, source)

    return await runArchGuard({
      config: {
        rootDir: root,
        plugins: [],
        checks: [forbidTrivialFunctionWrapper as any],
      },
      reporters: [],
      logLevel: 'silent',
      ignoreBaseline: true,
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('trivial wrapper check skips imported API aliases and object method facades', async () => {
  const result = await runTrivialWrapperCheck(`import { defineToolRuntimeSpec } from '@velaros/core/tool-contract'

const registry = new Set<string>()

export function defineVelaTool(input: Record<string, unknown>) {
  return defineToolRuntimeSpec(input)
}

export function hasRegisteredTool(name: string) {
  return registry.has(name)
}

function localImpl(value: string) {
  return value
}

export function passThrough(value: string) {
  return localImpl(value)
}
`)

  assert.equal(result.aggregate.allViolations.length, 1)
  assert.match(result.aggregate.allViolations[0]!.message, /passThrough/)
})
