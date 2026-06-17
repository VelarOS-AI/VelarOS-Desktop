/**
 * @test-meta
 * title: Chat disk hydrate merge
 * summary: 渲染层 · 聊天：验证磁盘恢复不会被空的内存会话壳覆盖。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { mergeDiskSessionsPreservingInMemory } from '../../../renderer/src/hooks/chat/runtime/hooks/useChat/chatDiskHydrateMerge.pure'
import type { ChatSession, ChatState } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  createFreshSession,
  makeTextBlock,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'

function message(id: string, text = id): ChatSession['messages'][number] {
  return {
    id,
    role: 'user',
    blocks: [makeTextBlock(text)],
    timestamp: 100,
  }
}

test('disk hydrate keeps disk transcript when newer in-memory session has no messages', () => {
  const diskSession: ChatSession = {
    ...createFreshSession({ id: 'session-1', createdAt: 100 }),
    updatedAt: 200,
    messages: [message('disk-message')],
  }
  const emptyInMemoryShell: ChatSession = {
    ...createFreshSession({ id: 'session-1', createdAt: 100 }),
    updatedAt: 300,
    messages: [],
    messagePaging: null,
  }
  const prev: ChatState = {
    sessions: [emptyInMemoryShell],
    activeSessionId: 'session-1',
  }

  const merged = mergeDiskSessionsPreservingInMemory(prev, [diskSession])

  assert.deepEqual(merged[0]?.messages.map((entry) => entry.id), ['disk-message'])
})

test('disk hydrate keeps newer in-memory transcript when it has messages', () => {
  const diskSession: ChatSession = {
    ...createFreshSession({ id: 'session-1', createdAt: 100 }),
    updatedAt: 200,
    messages: [message('disk-message')],
  }
  const inMemorySession: ChatSession = {
    ...createFreshSession({ id: 'session-1', createdAt: 100 }),
    updatedAt: 300,
    messages: [message('memory-message')],
  }

  const merged = mergeDiskSessionsPreservingInMemory(
    { sessions: [inMemorySession], activeSessionId: 'session-1' },
    [diskSession]
  )

  assert.deepEqual(merged[0]?.messages.map((entry) => entry.id), ['memory-message'])
})

test('disk hydrate keeps active streaming in-memory session even before visible output', () => {
  const diskSession: ChatSession = {
    ...createFreshSession({ id: 'session-1', createdAt: 100 }),
    updatedAt: 200,
    messages: [message('disk-message')],
  }
  const streamingSession: ChatSession = {
    ...createFreshSession({ id: 'session-1', createdAt: 100 }),
    updatedAt: 300,
    isStreaming: true,
    messages: [],
    runtime: {
      ...diskSession.runtime,
      status: 'running',
    },
  }

  const merged = mergeDiskSessionsPreservingInMemory(
    { sessions: [streamingSession], activeSessionId: 'session-1' },
    [diskSession]
  )

  assert.equal(merged[0]?.isStreaming, true)
  assert.deepEqual(merged[0]?.messages, [])
})
