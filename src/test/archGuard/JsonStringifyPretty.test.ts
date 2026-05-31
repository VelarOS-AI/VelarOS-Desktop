/**
 * @test-meta
 * title: 数据格式化序列化
 * summary: 架构护栏：统一数据美化序列化的使用方式。
 * area: arch-guard
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { runArchGuard } from '../../../packages/arch-guard/src/core/runner'
import { preferJsonStringifyPretty } from '../../../packages/arch-guard-velaros/src/checks/code-style/preferJsonStringifyPretty'

const TestFile = 'src/main/sample.ts'

async function runJsonStringifyPrettyFix(source: string): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'velaros-json-stringify-pretty-'))
  try {
    const absoluteFile = join(root, TestFile)
    mkdirSync(join(root, 'src/main'), { recursive: true })
    writeFileSync(absoluteFile, source)

    const result = await runArchGuard({
      config: {
        rootDir: root,
        plugins: [],
        checks: [preferJsonStringifyPretty as any],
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

test('JSON stringify pretty fix replaces null two-space formatting', async () => {
  const fixed = await runJsonStringifyPrettyFix(`function render(result: unknown): string {
  return JSON.stringify(result, null, 2)
}
`)

  assert.equal(
    fixed,
    `function render(result: unknown): string {
  return JSON.stringifyPretty(result)
}
`
  )
})

test('JSON stringify pretty fix preserves template envelopes', async () => {
  const fixed = await runJsonStringifyPrettyFix(`function render(result: unknown): string {
  return \`\${JSON.stringify(result, null, 2)}\\n\`
}
`)

  assert.equal(
    fixed,
    `function render(result: unknown): string {
  return \`\${JSON.stringifyPretty(result)}\\n\`
}
`
  )
})
