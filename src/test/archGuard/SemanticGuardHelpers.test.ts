/**
 * @test-meta
 * title: 语义守卫辅助
 * summary: 架构护栏：语义分析类守卫的共享辅助逻辑。
 * area: arch-guard
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { runArchGuard } from '../../../packages/arch-guard/src/core/runner'
import { preferSemanticGuardHelpers } from '../../../packages/arch-guard-velaros/src/checks/code-style/preferSemanticGuardHelpers'

const TestFile = 'packages/agent-runtime/src/sample.ts'

async function runSemanticGuardFix(source: string): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'velaros-semantic-guard-helpers-'))
  try {
    const absoluteFile = join(root, TestFile)
    mkdirSync(join(root, 'packages/agent-runtime/src'), { recursive: true })
    writeFileSync(absoluteFile, source)

    const result = await runArchGuard({
      config: {
        rootDir: root,
        plugins: [],
        checks: [preferSemanticGuardHelpers as any],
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

test('semantic guard helper fix simplifies array and positive number guard chains', async () => {
  const fixed =
    await runSemanticGuardFix(`function hasChanges(record: LooseOptional<Record<string, unknown>>) {
  return (
    (isArray(record?.changedFiles) && !record.changedFiles.isEmpty) ||
    (isNumber(record?.changedFiles) && record.changedFiles > 0) ||
    (isNumber(record?.other) && record.changedFiles > 0)
  )
}
`)

  assert.equal(
    fixed,
    `function hasChanges(record: LooseOptional<Record<string, unknown>>) {
  return (
    isNonEmptyArray(record?.changedFiles) ||
    isPositiveNumber(record?.changedFiles) ||
    (isNumber(record?.other) && record.changedFiles > 0)
  )
}
`
  )
})
