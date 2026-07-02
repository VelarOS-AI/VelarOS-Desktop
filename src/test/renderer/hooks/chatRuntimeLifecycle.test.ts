/**
 * @test-meta
 * title: Chat 交互状态单一真值
 * summary: 渲染层 · 状态：resolveChatInteractionState 真值表（等待交互优先）与旧组合判断的等价性。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  ACTIVE_CHAT_RUN_STATUSES,
  hasStaleStreamClaim,
  isChatInteractionAwaiting,
  isChatInteractionBusy,
  isChatInteractionRunActive,
  isChatSessionBusy,
  resolveChatInteractionState,
} from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import type { ChatRunStatus } from '@hooks/chat/runtime/models/chatTypes'

const AllRunStatuses: ChatRunStatus[] = [
  'idle',
  'running',
  'completed',
  'aborted',
  'failed',
  'awaiting-confirmation',
  'awaiting-input',
]

test('等待交互优先于 isStreaming：残留的流式标记不会盖掉阻塞交互态', () => {
  assert.equal(resolveChatInteractionState(true, 'awaiting-confirmation'), 'awaiting-confirmation')
  assert.equal(resolveChatInteractionState(true, 'awaiting-input'), 'awaiting-input')
  assert.equal(resolveChatInteractionState(false, 'awaiting-confirmation'), 'awaiting-confirmation')
})

test('流式/运行/空闲的基础真值表', () => {
  assert.equal(resolveChatInteractionState(true, 'running'), 'streaming')
  assert.equal(resolveChatInteractionState(true, 'idle'), 'streaming')
  assert.equal(resolveChatInteractionState(true, 'completed'), 'streaming')
  assert.equal(resolveChatInteractionState(false, 'running'), 'running')
  assert.equal(resolveChatInteractionState(false, 'idle'), 'idle')
  assert.equal(resolveChatInteractionState(false, 'completed'), 'idle')
  assert.equal(resolveChatInteractionState(false, 'failed'), 'idle')
  assert.equal(resolveChatInteractionState(false, 'aborted'), 'idle')
})

test('isChatInteractionBusy 与旧组合判断 isStreaming || ACTIVE.has(status) 全真值表等价', () => {
  for (const status of AllRunStatuses) {
    for (const isStreaming of [true, false]) {
      const legacy = isStreaming || ACTIVE_CHAT_RUN_STATUSES.has(status)
      assert.equal(
        isChatInteractionBusy(resolveChatInteractionState(isStreaming, status)),
        legacy,
        `status=${status} isStreaming=${isStreaming}`
      )
    }
  }
})

test('isChatSessionBusy 是 hasStaleStreamClaim 之外的另一半：busy ⇔ 非陈旧声明或仍有活跃 status', () => {
  for (const status of AllRunStatuses) {
    for (const isStreaming of [true, false]) {
      const session = { isStreaming, runtime: { status } } as Parameters<typeof isChatSessionBusy>[0]
      // 非陈旧声明（isStreaming 且 status 活跃）必然 busy。
      if (!hasStaleStreamClaim(session)) {
        assert.equal(isChatSessionBusy(session), true)
      }
    }
  }
})

test('runActive 与 awaiting 互斥且并集为 busy', () => {
  for (const status of AllRunStatuses) {
    for (const isStreaming of [true, false]) {
      const state = resolveChatInteractionState(isStreaming, status)
      const runActive = isChatInteractionRunActive(state)
      const awaiting = isChatInteractionAwaiting(state)
      assert.equal(runActive && awaiting, false)
      assert.equal(runActive || awaiting, isChatInteractionBusy(state))
    }
  }
})
