/**
 * @test-meta
 * title: renderer memo 样式边界
 * summary: 渲染层 · 轻量对象装配不使用 useMemo 维护无意义依赖链。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

test('chat composer execution control is built directly', () => {
  const source = readFileSync(
    resolve(RendererDir, 'hooks/chat/composer/useChatComposerOptions.ts'),
    'utf8',
  )

  assert.equal(/const\s+execution\s*=\s*useMemo/u.test(source), false)
})
