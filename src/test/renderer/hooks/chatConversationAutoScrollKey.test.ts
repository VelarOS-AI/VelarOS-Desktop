/**
 * @test-meta
 * title: 聊天自动滚动触发键
 * summary: 渲染层 · 聊天：验证 preflight、sticky dock 和等待确认卡片进入消息列时会触发贴底滚动。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { resolveChatConversationScrollScopeKey } from '../../../renderer/src/hooks/chat/conversation/useChatConversationViewModel'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ViewModelPath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/conversation/useChatConversationViewModel.ts'
)

function readViewModelSource(): string {
  return readFileSync(ViewModelPath, 'utf8')
}

test('conversation scroll key includes user-decision and dock card revisions', () => {
  const source = readViewModelSource()

  assert.match(source, /preflightUserActionCardId/u)
  assert.match(source, /lastStickyDockItem/u)
  assert.match(source, /lastAwaitingConfirmationUserActionCard/u)
  assert.match(source, /runtime\.stickyDockItems\.length/u)
  assert.match(source, /runtime\.awaitingConfirmationUserActionCards\.length/u)
})

test('conversation auto-scroll reset key includes the latest outbound user message', () => {
  const source = readViewModelSource()

  assert.match(source, /lastOutboundMessage/u)
  assert.match(source, /autoScrollResetKey/u)
  assert.match(
    source,
    /useScrollToBottom<HTMLDivElement>\(\s*scrollKey,\s*autoScrollResetKey,/u
  )
})

test('conversation scroll position scope includes the active workspace context', () => {
  assert.equal(
    resolveChatConversationScrollScopeKey({
      id: 'session-scroll',
      activeWorkspaceContextId: 'ctx-alpha',
    }),
    'session-scroll:workspace:ctx-alpha'
  )
  assert.equal(
    resolveChatConversationScrollScopeKey({
      id: 'session-scroll',
      activeWorkspaceContextId: 'ctx-beta',
    }),
    'session-scroll:workspace:ctx-beta'
  )
  assert.equal(
    resolveChatConversationScrollScopeKey({
      id: 'session-scroll',
      activeWorkspaceContextId: '   ',
    }),
    'session-scroll'
  )
})

test('conversation scroll position is persisted by active workspace context', () => {
  const source = readViewModelSource()

  assert.match(source, /readChatConversationScrollPosition/u)
  assert.match(source, /saveChatConversationScrollPosition/u)
  assert.match(source, /resolveChatConversationScrollScopeKey\(currentSession\)/u)
  assert.match(source, /restoreKey:\s*scrollScopeKey/u)
  assert.match(
    source,
    /useScrollToBottom<HTMLDivElement>\(\s*scrollKey,\s*autoScrollResetKey,\s*\{/u
  )
})
