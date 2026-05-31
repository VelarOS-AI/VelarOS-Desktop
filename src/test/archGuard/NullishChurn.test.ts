/**
 * @test-meta
 * title: 空值合并抖动
 * summary: 架构护栏：减少多余空值合并与默认值抖动写法。
 * area: arch-guard
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { runArchGuard } from '../../../packages/arch-guard/src/core/runner'
import { forbidNullishChurn } from '../../../packages/arch-guard-velaros/src/checks/code-style/forbidNullishChurn'

const TestFile = 'packages/agent-runtime/src/sample.ts'

async function runNullishChurnFix(source: string): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'velaros-nullish-churn-'))
  try {
    const absoluteFile = join(root, TestFile)
    mkdirSync(join(root, 'packages/agent-runtime/src'), { recursive: true })
    writeFileSync(absoluteFile, source)

    const result = await runArchGuard({
      config: {
        rootDir: root,
        plugins: [],
        checks: [forbidNullishChurn as any],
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

test('nullish churn fix simplifies toOptional truthy self ternary', async () => {
  const fixed = await runNullishChurnFix(`function buildArtifact(artifact: {
  capture?: string
  fallback?: string
}) {
  return {
    capture: toOptional(artifact.capture ? artifact.capture : undefined),
    fallback: toOptional(artifact.capture ? artifact.fallback : undefined),
  }
}
`)

  assert.equal(
    fixed,
    `function buildArtifact(artifact: {
  capture?: string
  fallback?: string
}) {
  return {
    capture: toOptional(artifact.capture),
    fallback: toOptional(artifact.capture ? artifact.fallback : undefined),
  }
}
`
  )
})

test('nullish churn fix simplifies toOptional number guard self ternary', async () => {
  const fixed = await runNullishChurnFix(`function buildStep(step: unknown, fallback: number) {
  return {
    step: toOptional(isNumber(step) ? step : undefined),
    fallback: toOptional(isNumber(step) ? fallback : undefined),
  }
}
`)

  assert.equal(
    fixed,
    `function buildStep(step: unknown, fallback: number) {
  return {
    step: toOptional(numberOrNull(step)),
    fallback: toOptional(isNumber(step) ? fallback : undefined),
  }
}
`
  )
})
