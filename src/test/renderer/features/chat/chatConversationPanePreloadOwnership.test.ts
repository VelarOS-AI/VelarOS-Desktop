/**
 * @test-meta
 * title: 聊天对话面板预加载调度归属
 * summary: 渲染层 · 重面板预加载只由 conversation surface 的 landing 策略触发，避免 App 层重复挂 RAF/idle 调度。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../../renderer/src')

test('App does not schedule the chat conversation pane preload directly', () => {
  const source = readFileSync(resolve(RendererDir, 'App.tsx'), 'utf8')

  assert.equal(source.includes('scheduleChatConversationPanePreload'), false)
})

test('ChatConversationSurface owns the conversation pane preload schedule', () => {
  const source = readFileSync(
    resolve(RendererDir, 'features/chat/surfaces/ChatConversationSurface.tsx'),
    'utf8',
  )

  assert.equal(source.includes('scheduleChatConversationPanePreload'), true)
})
