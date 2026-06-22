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
  createWorkspaceContext,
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

test('disk hydrate keeps in-memory session when an inactive workspace context is running', () => {
  const diskSession: ChatSession = {
    ...createFreshSession({ id: 'session-1', createdAt: 100 }),
    updatedAt: 400,
    messages: [message('disk-message')],
  }
  const activeContext = createWorkspaceContext({
    id: 'ctx-active',
    updatedAt: 300,
  })
  const backgroundContext = createWorkspaceContext({
    id: 'ctx-background',
    updatedAt: 300,
  })
  const inMemorySession: ChatSession = {
    ...createFreshSession({ id: 'session-1', createdAt: 100 }),
    activeWorkspaceContextId: activeContext.id,
    workspaceContexts: [
      activeContext,
      {
        ...backgroundContext,
        isStreaming: true,
        runtime: {
          ...backgroundContext.runtime,
          status: 'running',
        },
      },
    ],
    updatedAt: 300,
    messages: [],
  }

  const merged = mergeDiskSessionsPreservingInMemory(
    { sessions: [inMemorySession], activeSessionId: 'session-1' },
    [diskSession]
  )

  assert.equal(
    merged[0]?.workspaceContexts.find((context) => context.id === 'ctx-background')?.isStreaming,
    true
  )
  assert.deepEqual(merged[0]?.messages, [])
})

test('disk hydrate keeps memory-only sessions with inactive workspace context content', () => {
  const activeContext = createWorkspaceContext({
    id: 'ctx-active',
  })
  const backgroundContext = createWorkspaceContext({
    id: 'ctx-background',
  })
  const inMemoryOnlySession: ChatSession = {
    ...createFreshSession({ id: 'memory-only', createdAt: 100 }),
    activeWorkspaceContextId: activeContext.id,
    workspaceContexts: [
      activeContext,
      {
        ...backgroundContext,
        messages: [message('background-message')],
      },
    ],
    messages: [],
  }

  const merged = mergeDiskSessionsPreservingInMemory(
    { sessions: [inMemoryOnlySession], activeSessionId: 'memory-only' },
    []
  )

  assert.equal(merged.length, 1)
  assert.equal(merged[0]?.id, 'memory-only')
  assert.equal(
    merged[0]?.workspaceContexts.find((context) => context.id === 'ctx-background')
      ?.messages[0]?.id,
    'background-message'
  )
})
