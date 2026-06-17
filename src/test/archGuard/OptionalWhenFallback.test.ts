/**
 * @test-meta
 * title: 可选条件回退
 * summary: 架构护栏：可选条件辅助函数与回退逻辑规范。
 * area: arch-guard
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { test } from 'bun:test'

import { runArchGuard } from '../../../packages/arch-guard/src/core/runner'
import { forbidSinglePropertyConditionalSpread } from '../../../packages/arch-guard-velaros/src/checks/code-style/forbidSinglePropertyConditionalSpread'
import { preferOptionalWhenOverConditionalUndefined } from '../../../packages/arch-guard-velaros/src/checks/code-style/preferOptionalWhenOverConditionalUndefined'

const TestFile = 'src/main/sample.ts'
const WorkspaceTestFile = 'packages/workspace/src/sample.ts'

async function runOptionalWhenFallbackFix(source: string, testFile = TestFile): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'velaros-optional-when-fallback-'))
  try {
    const absoluteFile = join(root, testFile)
    mkdirSync(dirname(absoluteFile), { recursive: true })
    writeFileSync(absoluteFile, source)

    const result = await runArchGuard({
      config: {
        rootDir: root,
        plugins: [],
        checks: [preferOptionalWhenOverConditionalUndefined as any],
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

async function runSinglePropertyConditionalSpreadFix(source: string): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'velaros-optional-when-spread-'))
  try {
    const absoluteFile = join(root, TestFile)
    mkdirSync(dirname(absoluteFile), { recursive: true })
    writeFileSync(absoluteFile, source)

    const result = await runArchGuard({
      config: {
        rootDir: root,
        plugins: [],
        checks: [forbidSinglePropertyConditionalSpread as any],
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

test('optionalWhen fallback fix moves guard-call default into the third argument', async () => {
  const fixed = await runOptionalWhenFallbackFix(`function normalize(input: Record<string, unknown>) {
  const toolName = optionalWhen(isString, input.toolName) ?? ''
  const count = optionalWhen(isFiniteNumber, input.count) ?? 0
  const maybe = optionalWhen(input.enabled, input.value) ?? 'fallback'
  return { toolName, count, maybe }
}
`)

  assert.equal(
    fixed,
    `function normalize(input: Record<string, unknown>) {
  const toolName = optionalWhen(isString, input.toolName, '')
  const count = optionalWhen(isFiniteNumber, input.count, 0)
  const maybe = optionalWhen(input.enabled, input.value) ?? 'fallback'
  return { toolName, count, maybe }
}
`
  )
})

test('optionalWhen fallback fix scans packages/workspace source files', async () => {
  const fixed = await runOptionalWhenFallbackFix(
    `function normalize(input: Record<string, unknown>) {
  return optionalWhen(isString, input.toolName) ?? ''
}
`,
    WorkspaceTestFile
  )

  assert.equal(
    fixed,
    `function normalize(input: Record<string, unknown>) {
  return optionalWhen(isString, input.toolName, '')
}
`
  )
})

test('optionalWhen fix uses guard overload for self guard ternaries', async () => {
  const fixed = await runOptionalWhenFallbackFix(`function normalize(value: unknown): unknown[] | undefined {
  return isArray(value) ? value : undefined
}
`)

  assert.equal(
    fixed,
    `function normalize(value: unknown): unknown[] | undefined {
  return optionalWhen(isArray, value)
}
`
  )
})

test('optionalWhen fix preserves ternaries that rely on truthy narrowing', async () => {
  const fixed = await runOptionalWhenFallbackFix(`function normalize(missing: { id: string } | null): Array<{ id: string }> | undefined {
  return missing ? [missing] : undefined
}
`)

  assert.equal(
    fixed,
    `function normalize(missing: { id: string } | null): Array<{ id: string }> | undefined {
  return missing ? [missing] : undefined
}
`
  )
})

test('optionalWhen fix preserves callback truthiness ternaries', async () => {
  const fixed = await runOptionalWhenFallbackFix(`function normalize(onClose: (() => void) | undefined, handleClose: () => void) {
  return onClose ? handleClose : undefined
}
`)

  assert.equal(
    fixed,
    `function normalize(onClose: (() => void) | undefined, handleClose: () => void) {
  return onClose ? handleClose : undefined
}
`
  )
})

test('conditional spread fix preserves callback truthiness conditions', async () => {
  const fixed = await runSinglePropertyConditionalSpreadFix(`function normalize(onClose: (() => void) | undefined, handleClose: () => void) {
  return {
    ...(onClose ? { onClick: handleClose } : {}),
  }
}
`)

  assert.equal(
    fixed,
    `function normalize(onClose: (() => void) | undefined, handleClose: () => void) {
  return {
    ...(onClose ? { onClick: handleClose } : {}),
  }
}
`
  )
})

test('conditional spread fix uses guard overload for TypeGuards self conditions', async () => {
  const fixed = await runSinglePropertyConditionalSpreadFix(`function normalize(label: unknown) {
  return {
    ...(isString(label) ? { label } : {}),
  }
}
`)

  assert.equal(
    fixed,
    `function normalize(label: unknown) {
  return {
    label: optionalWhen(isString, label),
  }
}
`
  )
})
