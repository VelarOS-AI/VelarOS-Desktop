/**
 * @test-meta
 * title: renderer trivial wrapper 样式边界
 * summary: 渲染层 · 纯透传导出使用别名，不保留无意义函数包装。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

test('renderer helper exports avoid trivial function wrappers', () => {
  const persistencePolicy = readFileSync(
    resolve(RendererDir, 'hooks/chat/state/session/chatSessionPersistencePolicy.pure.ts'),
    'utf8',
  )
  const localStorageStore = readFileSync(
    resolve(RendererDir, 'utils/storage/localStorageStore.ts'),
    'utf8',
  )

  assert.equal(/return\s+sessionHasPersistableConversation\(session\)/u.test(persistencePolicy), false)
  assert.equal(/return\s+isTrue\(value\)/u.test(localStorageStore), false)
})
