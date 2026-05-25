import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import type { Check } from '../../../packages/arch-guard/src/core/defineCheck'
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
        checks: [preferSemanticGuardHelpers as unknown as Check],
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
    hasArrayItems(record?.changedFiles) ||
    isPositiveNumber(record?.changedFiles) ||
    (isNumber(record?.other) && record.changedFiles > 0)
  )
}
`
  )
})
