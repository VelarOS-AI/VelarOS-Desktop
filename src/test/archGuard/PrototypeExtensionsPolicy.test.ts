/**
 * @test-meta
 * title: 原型扩展策略
 * summary: 架构护栏：全局原型扩展的装载与使用策略。
 * area: arch-guard
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { runArchGuard } from '../../../packages/arch-guard/src/core/runner'
import { preferPrototypeExtensions } from '../../../packages/arch-guard-velaros/src/checks/code-style/preferPrototypeExtensions'

const TestFile = 'src/main/sample.ts'

async function runPrototypeExtensionCheck(source: string) {
  const root = mkdtempSync(join(tmpdir(), 'velaros-prototype-extensions-'))
  try {
    const absoluteFile = join(root, TestFile)
    mkdirSync(join(root, 'src/main'), { recursive: true })
    writeFileSync(absoluteFile, source)

    return await runArchGuard({
      config: {
        rootDir: root,
        plugins: [],
        checks: [preferPrototypeExtensions as any],
      },
      reporters: [],
      logLevel: 'silent',
      ignoreBaseline: true,
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('prototype extension check skips optional chain length checks', async () => {
  const result = await runPrototypeExtensionCheck(`interface Selection {
  interactionSteps?: string[]
}

export function title(selection: Selection): string | null {
  return selection.interactionSteps?.length ? selection.interactionSteps.join(',') : null
}

export function hasItems(items: string[]): boolean {
  return items.length > 0
}
`)

  assert.equal(result.aggregate.allViolations.length, 1)
  assert.match(result.aggregate.allViolations[0]!.message, /items\.length > 0/)
})
