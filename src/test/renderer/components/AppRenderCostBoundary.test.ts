/**
 * @test-meta
 * title: 应用壳渲染成本边界
 * summary: 渲染层 · App shell 不在每次 render 中复制反转完整消息列表。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const AppSourcePath = resolve(TestDir, '../../../renderer/src/App.tsx')

test('main app resolves the latest user message without clone-reversing messages', () => {
  const source = readFileSync(AppSourcePath, 'utf8')

  assert.equal(/\[\s*\.\.\.messages\s*\]\.reverse\(\)\.find/u.test(source), false)
  assert.match(source, /function\s+getLatestUserMessageId/u)
  assert.match(source, /for\s*\(\s*let\s+index\s*=\s*messages\.length\s*-\s*1/u)
})
