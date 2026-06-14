/**
 * @test-meta
 * title: 批量自动修复
 * summary: 架构护栏：门禁自动修复批处理与上下文应用逻辑。
 * area: arch-guard
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { type Check,defineCheck } from '../../../packages/arch-guard/src/core/defineCheck'
import { runArchGuard } from '../../../packages/arch-guard/src/core/runner'

const TestFile = 'sample.ts'

function createOffsetReplaceCheck({
  id,
  phase,
  needle,
  replacement,
}: {
  id: string
  phase: number
  needle: string
  replacement: string
}): Check {
  return defineCheck({
    id,
    title: id,
    description: 'Test-only fixed-offset replacement check.',
    verifies: ['Reports a replacement with the offset captured during the current check pass.'],
    run({ context, report }) {
      const source = readFileSync(join(context.rootDir, TestFile), 'utf-8')
      const start = source.indexOf(needle)
      if (start === -1) return

      report.section('Fix').add({
        ruleId: 'replace',
        file: TestFile,
        line: 1,
        message: `${id} replaces ${needle}`,
        fingerprintInput: id,
        fixPhase: phase,
        fixStartOffset: start,
        applyFix(ctx) {
          const text = ctx.readTextFile(TestFile)
          ctx.writeTextFile(
            TestFile,
            `${text.slice(0, start)}${replacement}${text.slice(start + needle.length)}`
          )
        },
      })
    },
  })
}

test('arch-guard fix reruns between file phases before applying later stale offsets', async () => {
  const root = mkdtempSync(join(tmpdir(), 'velaros-arch-guard-apply-fixes-'))
  try {
    writeFileSync(
      join(root, TestFile),
      [
        "const readBoolean = (value: unknown) => typeof value === 'boolean' ? value : null",
        'const prompted = readBoolean(loginGate?.prompted) ?? false',
        '',
      ].join('\n')
    )

    const result = await runArchGuard({
      config: {
        rootDir: root,
        plugins: [],
        checks: [
          createOffsetReplaceCheck({
            id: 'test/raw-boolean',
            phase: 0,
            needle: "typeof value === 'boolean'",
            replacement: 'isBoolean(value)',
          }),
          createOffsetReplaceCheck({
            id: 'test/nullish-false',
            phase: 30,
            needle: 'readBoolean(loginGate?.prompted) ?? false',
            replacement: '!!readBoolean(loginGate?.prompted)',
          }),
        ],
        fix: true,
      },
      reporters: [],
      logLevel: 'silent',
    })

    assert.equal(result.exitCode, 0)
    assert.equal(
      readFileSync(join(root, TestFile), 'utf-8'),
      [
        'const readBoolean = (value: unknown) => isBoolean(value) ? value : null',
        'const prompted = !!readBoolean(loginGate?.prompted)',
        '',
      ].join('\n')
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('arch-guard fix skips duplicate same-pass file offsets before they corrupt rewritten text', async () => {
  const root = mkdtempSync(join(tmpdir(), 'velaros-arch-guard-duplicate-fixes-'))
  try {
    writeFileSync(join(root, TestFile), "const label = 'old'\n")

    const result = await runArchGuard({
      config: {
        rootDir: root,
        plugins: [],
        checks: [
          createOffsetReplaceCheck({
            id: 'test/replace-old-a',
            phase: 0,
            needle: "'old'",
            replacement: "'newer'",
          }),
          createOffsetReplaceCheck({
            id: 'test/replace-old-b',
            phase: 0,
            needle: "'old'",
            replacement: "'newer'",
          }),
        ],
        fix: true,
      },
      reporters: [],
      logLevel: 'silent',
    })

    assert.equal(result.exitCode, 0)
    assert.equal(readFileSync(join(root, TestFile), 'utf-8'), "const label = 'newer'\n")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
