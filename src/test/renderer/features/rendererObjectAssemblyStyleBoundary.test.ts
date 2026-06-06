/**
 * @test-meta
 * title: renderer object assembly 样式边界
 * summary: 渲染层 · 单属性可选字段用 optionalWhen，不写 conditional object spread。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

test('chat session persistence avoids single-property conditional spreads', () => {
  const source = readFileSync(
    resolve(RendererDir, 'hooks/chat/state/session/chatSessionPersistence.ts'),
    'utf8',
  )

  assert.equal(/\.\.\.\(\s*is(?:String|FiniteNumeric)\(record\./u.test(source), false)
})

test('context usage estimates avoid repeated same-name field copying', () => {
  const persistence = readFileSync(
    resolve(RendererDir, 'hooks/chat/state/session/chatSessionPersistence.ts'),
    'utf8',
  )
  const streamProgress = readFileSync(
    resolve(RendererDir, 'hooks/chat/state/stream/chatStreamProgressState.ts'),
    'utf8',
  )

  assert.equal(/contextWindow:\s*record\.contextWindow/u.test(persistence), false)
  assert.equal(/contextWindow:\s*payload\.contextWindow/u.test(streamProgress), false)
})
