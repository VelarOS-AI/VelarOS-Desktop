/**
 * @test-meta
 * title: 富文本插件
 * summary: 渲染层 · 工具函数：验证富文本插件的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'
test('chat markdown renderer exposes Streamdown streaming configuration', async () => {
  const module =
    (await import('../../../renderer/src/components/chat/conversation/markdown/messageMarkdownPlugins')) as Record<
      string,
      unknown
    >
  const resolveMode = module.resolveMessageStreamdownMode as
    | ((input: { isStreaming: boolean }) => string)
    | undefined
  const plugins = module.MESSAGE_STREAMDOWN_PLUGINS as Record<string, unknown> | undefined

  assert.equal(typeof resolveMode, 'function')
  assert.equal(resolveMode?.({ isStreaming: true }), 'streaming')
  assert.equal(resolveMode?.({ isStreaming: false }), 'static')
  assert.deepEqual(Object.keys(plugins ?? {}).sort(), ['cjk', 'code', 'math'])
  assert.deepEqual(module.MESSAGE_STREAMDOWN_LINK_SAFETY, { enabled: false })
  assert.deepEqual(module.MESSAGE_STREAMDOWN_CONTROLS, {
    code: { copy: true, download: true },
    mermaid: false,
    table: { copy: true, download: true, fullscreen: true },
  })
})
