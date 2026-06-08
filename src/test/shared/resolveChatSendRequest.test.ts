/**
 * @test-meta
 * title: Chat send request resolver
 * summary: 共享 · 聊天发送：验证发送请求可选运行态字段解析。
 * area: shared
 */
import '../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveChatSendRequestOptions } from '@velaros/core/utils/resolveChatSendRequest'

test('resolveChatSendRequestOptions defaults goal mode off', () => {
  const resolved = resolveChatSendRequestOptions({
    sessionId: 'session-default-goal-mode',
    messages: [],
  })

  assert.equal(resolved.goalMode, false)
})

test('resolveChatSendRequestOptions preserves explicit goal mode', () => {
  const resolved = resolveChatSendRequestOptions({
    sessionId: 'session-goal-mode',
    messages: [],
    goalMode: true,
  })

  assert.equal(resolved.goalMode, true)
})

test('resolveChatSendRequestOptions defaults web search off', () => {
  const resolved = resolveChatSendRequestOptions({
    sessionId: 'session-default-web-search',
    messages: [],
  })

  assert.equal(resolved.webSearchEnabled, false)
})

test('resolveChatSendRequestOptions preserves explicit web search', () => {
  const resolved = resolveChatSendRequestOptions({
    sessionId: 'session-web-search',
    messages: [],
    webSearchEnabled: true,
  })

  assert.equal(resolved.webSearchEnabled, true)
})
