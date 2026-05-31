/**
 * @test-meta
 * title: 布尔字面量守卫
 * summary: 架构护栏：布尔字面量类型守卫的写法与检测。
 * area: arch-guard
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { runArchGuard } from '../../../packages/arch-guard/src/core/runner'
import { velarosCodeStyleChecks } from '../../../packages/arch-guard-velaros/src/checks/code-style'

const TestFile = 'packages/agent-runtime/src/sample.ts'

async function runBooleanLiteralGuardFix(source: string): Promise<string> {
  const check = velarosCodeStyleChecks.find(
    (candidate) => candidate.id === 'velaros/code-style/prefer-boolean-literal-guards'
  )
  assert.ok(check)

  const root = mkdtempSync(join(tmpdir(), 'velaros-boolean-literal-guards-'))
  try {
    const absoluteFile = join(root, TestFile)
    mkdirSync(join(root, 'packages/agent-runtime/src'), { recursive: true })
    writeFileSync(absoluteFile, source)

    const result = await runArchGuard({
      config: {
        rootDir: root,
        plugins: [],
        checks: [check as any],
        fix: true,
      },
      reporters: [],
      logLevel: 'silent',
      ignoreBaseline: true,
    })

    assert.equal(result.exitCode, 0)
    return readFileSync(absoluteFile, 'utf-8')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('boolean literal guard fix simplifies Object.is and readBoolean comparisons', async () => {
  const fixed =
    await runBooleanLiteralGuardFix(`function summarize(record: Record<string, unknown>, changed: Nullable<boolean>, diff: unknown) {
  if (Object.is(readBoolean(record, 'changed'), false)) return 'unchanged'
  if (Object.is(changed, true)) return 'changed'
  if (readBoolean(record, 'blocking') !== true) return 'not-blocking'
  if (isFalse(readBoolean(record, 'already'))) return 'already-false'
  return readBoolean(diff?.changed) === false
}
`)

  assert.equal(
    fixed,
    `function summarize(record: Record<string, unknown>, changed: Nullable<boolean>, diff: unknown) {
  if (isFalse(record?.changed)) return 'unchanged'
  if (isTrue(changed)) return 'changed'
  if (!isTrue(record?.blocking)) return 'not-blocking'
  if (isFalse(record?.already)) return 'already-false'
  return isFalse(diff?.changed)
}
`
  )
})
