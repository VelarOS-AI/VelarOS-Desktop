/**
 * @test-meta
 * title: 运行时类型守卫
 * summary: 架构护栏：原始运行时类型守卫的集中定义与引用。
 * area: arch-guard
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { runArchGuard } from '../../../packages/arch-guard/src/core/runner'
import { forbidRawRuntimeTypeGuards } from '../../../packages/arch-guard-velaros/src/checks/code-style/forbidRawRuntimeTypeGuards'

const TestFile = 'packages/office-tools/src/sample.ts'

async function runRawRuntimeTypeGuardCheck(source: string) {
  const root = mkdtempSync(join(tmpdir(), 'velaros-raw-runtime-type-guards-'))
  try {
    const absoluteFile = join(root, TestFile)
    mkdirSync(join(root, 'packages/office-tools/src'), { recursive: true })
    writeFileSync(absoluteFile, source)

    return await runArchGuard({
      config: {
        rootDir: root,
        plugins: [],
        checks: [forbidRawRuntimeTypeGuards as any],
      },
      reporters: [],
      logLevel: 'silent',
      ignoreBaseline: true,
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('raw runtime type guard check skips undeclared global probes', async () => {
  const result = await runRawRuntimeTypeGuardCheck(`const filename =
  typeof __filename === 'string' ? __filename : import.meta.url

export function normalize(input: unknown): string | null {
  return typeof input === 'string' ? input : null
}
`)

  assert.equal(result.aggregate.allViolations.length, 1)
  assert.match(result.aggregate.allViolations[0]!.message, /typeof input === 'string'/)
})
