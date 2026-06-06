/**
 * @test-meta
 * title: renderer control-flow 样式边界
 * summary: 渲染层 · 重复枚举分支使用 switch，避免连续 if 手写映射表。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

test('branch limit messages use switch for explicit outcomes', () => {
  const source = readFileSync(
    resolve(RendererDir, 'hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionBranches.ts'),
    'utf8',
  )

  assert.equal(/if\s*\(\s*reason\s*===\s*['"]max-depth['"]\s*\)/u.test(source), false)
  assert.equal(/if\s*\(\s*reason\s*===\s*['"]max-count['"]\s*\)/u.test(source), false)
})
