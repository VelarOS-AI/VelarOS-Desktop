/**
 * @test-meta
 * title: 聊天对话面板懒加载策略
 * summary: 渲染层 · 启动性能：landing 首屏延后重面板加载，但仍自动预热，避免用户首次发送时才加载。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  resolveChatConversationPanePreloadTiming,
  shouldMountChatConversationPaneLoader,
  shouldScheduleChatConversationPanePreload,
} from '../../../../renderer/src/features/chat/hooks/chatConversationPaneLazyLoadPolicy.pure'

test('landing startup schedules conversation pane preload without mounting the heavy loader', () => {
  const input = { isLanding: true, hasPreflightUserActionCard: false }

  assert.equal(shouldMountChatConversationPaneLoader(input), false)
  assert.equal(shouldScheduleChatConversationPanePreload(input), true)
})

test('active conversations mount the conversation pane loader immediately', () => {
  const input = { isLanding: false, hasPreflightUserActionCard: false }

  assert.equal(shouldMountChatConversationPaneLoader(input), true)
  assert.equal(shouldScheduleChatConversationPanePreload(input), false)
})

test('landing with a preflight card mounts the conversation pane loader immediately', () => {
  const input = { isLanding: true, hasPreflightUserActionCard: true }

  assert.equal(shouldMountChatConversationPaneLoader(input), true)
  assert.equal(shouldScheduleChatConversationPanePreload(input), false)
})

test('landing preload starts before the startup intro clears so restored transcripts are ready', () => {
  const timing = resolveChatConversationPanePreloadTiming()

  assert.equal(timing.waitForStartupIntro, false)
  assert.ok(timing.postStartupStableDelayMs <= 250)
  assert.ok(timing.idleTimeoutMs >= timing.postStartupStableDelayMs)
})
