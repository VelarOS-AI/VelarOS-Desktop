/**
 * @test-meta
 * title: 会话分区工具函数
 * summary: 渲染层 · 工具函数工具函数：会话分区的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { createChatSessionWebviewPartition } from '../../../renderer/src/utils/browser/browserSessionPartition.utils'

test('chat session webview partition is stable and persistent', () => {
  assert.equal(
    createChatSessionWebviewPartition('session-abc-123'),
    'persist:velaros-chat-session-session-abc-123'
  )
  assert.equal(
    createChatSessionWebviewPartition('session-abc-123'),
    createChatSessionWebviewPartition('session-abc-123')
  )
})

test('chat session webview partition isolates different sessions', () => {
  assert.notEqual(
    createChatSessionWebviewPartition('session-one'),
    createChatSessionWebviewPartition('session-two')
  )
})

test('chat session webview partition normalizes unsafe characters', () => {
  assert.equal(
    createChatSessionWebviewPartition('Session A/中文?x=1'),
    'persist:velaros-chat-session-Session-A-x-1'
  )
})

test('chat session webview partition never falls back to default session', () => {
  assert.equal(createChatSessionWebviewPartition('   '), 'persist:velaros-chat-session-session')
})
