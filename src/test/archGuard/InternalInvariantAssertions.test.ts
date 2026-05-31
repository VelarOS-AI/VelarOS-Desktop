/**
 * @test-meta
 * title: 内部不变量断言
 * summary: 架构护栏：内部不变量断言的允许写法与检测。
 * area: arch-guard
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { runArchGuard } from '../../../packages/arch-guard/src/core/runner'
import { preferToolContextNonNullAssertion } from '../../../packages/arch-guard-velaros/src/checks/code-style/preferToolContextNonNullAssertion'

const TestFile = 'src/main/tools/sample.tool.ts'

async function runInvariantAssertionCheck(source: string): Promise<number> {
  const root = mkdtempSync(join(tmpdir(), 'velaros-invariant-assertions-'))
  try {
    const absoluteFile = join(root, TestFile)
    mkdirSync(join(root, 'src/main/tools'), { recursive: true })
    writeFileSync(absoluteFile, source)

    const result = await runArchGuard({
      config: {
        rootDir: root,
        plugins: [],
        checks: [preferToolContextNonNullAssertion as any],
      },
      reporters: [],
      logLevel: 'silent',
      ignoreBaseline: true,
    })

    return result.exitCode
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('tool context capability guard should use non-null assertion', async () => {
  const exitCode = await runInvariantAssertionCheck(`function execute(input, ctx) {
  if (!ctx.execution) {
    throw new AppError('EXECUTION_CONTEXT_MISSING', 'execution missing')
  }
  return ctx.execution.awaitConfirmation(input.message, ctx.abortSignal)
}
`)

  assert.equal(exitCode, 1)
})

test('tool context non-null assertion is accepted', async () => {
  const exitCode = await runInvariantAssertionCheck(`function execute(input, ctx) {
  const execution = ctx.execution!
  return execution.awaitConfirmation(input.message, ctx.abortSignal)
}
`)

  assert.equal(exitCode, 0)
})

test('class tool context return guard should use non-null assertion', async () => {
  const exitCode = await runInvariantAssertionCheck(`class Executor {
  ctx
  maybeWait() {
    if (!this.ctx.execution) {
      return { reason: 'execution-context-missing' }
    }
    return this.ctx.execution.awaitConfirmationDecision('continue', this.ctx.abortSignal)
  }
}
`)

  assert.equal(exitCode, 1)
})
