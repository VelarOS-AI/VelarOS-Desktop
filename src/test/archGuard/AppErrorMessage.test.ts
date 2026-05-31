/**
 * @test-meta
 * title: 应用错误文案规则
 * summary: 架构护栏：应用层错误信息的格式与文案规范。
 * area: arch-guard
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { runArchGuard } from '../../../packages/arch-guard/src/core/runner'
import { preferAppErrorMessage } from '../../../packages/arch-guard-velaros/src/checks/code-style/preferAppErrorMessage'

const TestFile = 'src/main/sample.ts'

async function runAppErrorMessageFix(source: string): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'velaros-app-error-message-'))
  try {
    const absoluteFile = join(root, TestFile)
    mkdirSync(join(root, 'src/main'), { recursive: true })
    writeFileSync(absoluteFile, source)

    const result = await runArchGuard({
      config: {
        rootDir: root,
        plugins: [],
        checks: [preferAppErrorMessage as any],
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

test('AppError message fix replaces instanceof Error message ternaries', async () => {
  const fixed = await runAppErrorMessageFix(`function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
`)

  assert.equal(
    fixed,
    `function messageOf(error: unknown): string {
  return AppError.getMessage(error)
}
`
  )
})

test('AppError message fix preserves empty-string nullish fallback', async () => {
  const fixed = await runAppErrorMessageFix(`function messageOf(input: { error?: unknown }): string {
  return input.error instanceof Error ? input.error.message : String(input.error ?? "")
}
`)

  assert.equal(
    fixed,
    `function messageOf(input: { error?: unknown }): string {
  return AppError.getMessage(input.error ?? "")
}
`
  )
})
