/**
 * @test-meta
 * title: 修复上下文
 * summary: 架构护栏：自动修复时的文件上下文与范围计算。
 * area: arch-guard
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { createFixContext } from '../../../packages/arch-guard/src/core/fixContext'
import { createLogger } from '../../../packages/arch-guard/src/core/logger'

test('FixContext.replaceTextRange preserves leading trivia by default', () => {
  const root = mkdtempSync(join(tmpdir(), 'velaros-arch-guard-fix-'))
  try {
    const filePath = join(root, 'sample.ts')
    const source = "if (value && typeof value === 'string') {}\n"
    writeFileSync(filePath, source)

    const ctx = createFixContext(root, createLogger('silent'))
    const start = source.indexOf(' typeof value')
    const end = source.indexOf(') {}')

    ctx.replaceTextRange('sample.ts', { start, end }, 'isString(value)')

    assert.equal(readFileSync(filePath, 'utf-8'), 'if (value && isString(value)) {}\n')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('FixContext.replaceTextRange can opt out for deletion-style fixes', () => {
  const root = mkdtempSync(join(tmpdir(), 'velaros-arch-guard-fix-'))
  try {
    const filePath = join(root, 'sample.ts')
    const source = 'const value = left && right\n'
    writeFileSync(filePath, source)

    const ctx = createFixContext(root, createLogger('silent'))
    const start = source.indexOf(' &&')
    const end = source.indexOf('\n')

    ctx.replaceTextRange('sample.ts', { start, end }, '', { preserveLeadingTrivia: false })

    assert.equal(readFileSync(filePath, 'utf-8'), 'const value = left\n')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
