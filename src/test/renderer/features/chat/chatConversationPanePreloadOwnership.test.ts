/**
 * @test-meta
 * title: 聊天对话面板预加载调度归属
 * summary: 渲染层 · App shell 负责聊天首屏预热，conversation surface 负责 landing 策略预热。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../../renderer/src')

test('App schedules the chat conversation pane startup prewarm directly', () => {
  const source = readFileSync(resolve(RendererDir, 'App.tsx'), 'utf8')

  assert.equal(source.includes('scheduleChatConversationPanePreload'), true)
})

test('ChatConversationSurface owns the landing conversation pane preload schedule', () => {
  const source = readFileSync(
    resolve(RendererDir, 'features/chat/surfaces/ChatConversationSurface.tsx'),
    'utf8',
  )

  assert.equal(source.includes('scheduleChatConversationPanePreload'), true)
})
