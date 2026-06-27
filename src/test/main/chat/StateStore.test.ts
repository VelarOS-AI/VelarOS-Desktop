/**
 * @test-meta
 * title: Chat state store
 * summary: 主进程 · 聊天：验证会话状态存储的 sessionId 边界与 timeline chunk 读写。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import type { ChatMessage, ChatSessionStateSaveSnapshot } from '@velaros/core/types'

import { ChatStateStore } from '../../../main/storage/chat/StateStore'
import { storagePathService } from '../../../main/storage/core/PathService'

async function withTempSessionStorage<T>(
  run: (dir: string) => Promise<T>
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-chat-state-'))
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  storagePathService.getRootDir = () => dir
  storagePathService.getSessionWorkspacePath = (sessionId: string) => join(dir, 'sessions', sessionId)
  storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(dir, 'sessions', sessionId)

  try {
    return await run(dir)
  } finally {
    storagePathService.getRootDir = originalGetRootDir
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(dir, { recursive: true, force: true })
  }
}

function textMessage(id: string, text: string): ChatMessage {
  return {
    id,
    role: 'user',
    blocks: [{ type: 'text', text }],
    timestamp: 123,
  }
}

function textMessages(start: number, count: number): ChatMessage[] {
  return Array.from({ length: count }, (_, index) => {
    const messageIndex = start + index
    return textMessage(`message-${messageIndex}`, `message ${messageIndex}`)
  })
}

function sessionSnapshot(args: {
  sessionId: string
  storedSessionId?: string
  branchId: string
  messages: ChatMessage[]
  messagePaging?: ChatSessionStateSaveSnapshot['timelines'][number]['messagePaging']
  workerThreads?: ChatSessionStateSaveSnapshot['workerThreads']
}): ChatSessionStateSaveSnapshot {
  const workspaceContextId = `ctx-${args.sessionId}`

  return {
    version: 4,
    session: {
      id: args.storedSessionId ?? args.sessionId,
      activeBranchId: args.branchId,
      activeWorkspaceContextId: workspaceContextId,
      messages: [],
      messagePaging: null,
      workspaceContexts: [
        {
          id: workspaceContextId,
          title: args.sessionId,
          space: 'project',
          rootPath: null,
          activeBranchId: args.branchId,
          messages: [],
          messagePaging: null,
          branches: [],
        },
      ],
    },
    timelines: [
      {
        key: `branch:${args.branchId}`,
        messages: args.messages,
        messagePaging: args.messagePaging ?? null,
      },
      {
        key: `workspace:${workspaceContextId}:branch:${args.branchId}`,
        messages: args.messages,
        messagePaging: args.messagePaging ?? null,
      },
    ],
    workerThreads: args.workerThreads ?? [],
  }
}

test('ChatStateStore pins persisted manifest sessionId to the storage session id', async () => {
  await withTempSessionStorage(async () => {
    const store = new ChatStateStore()
    const message = textMessage('message-1', 'state store should keep the requested session id')

    await store.saveSession(
      'session-real',
      sessionSnapshot({
        sessionId: 'session-real',
        storedSessionId: 'session-spoofed',
        branchId: 'active',
        messages: [message],
      })
    )

    const messages = await store.loadSessionMessages('session-real')

    assert.deepEqual(messages.map((entry) => entry.id), ['message-1'])
  })
})

test('ChatStateStore treats missing async message chunks as empty instead of failing load', async () => {
  await withTempSessionStorage(async (dir) => {
    const store = new ChatStateStore()

    await store.saveSession(
      'session-1',
      sessionSnapshot({
        sessionId: 'session-1',
        branchId: 'active',
        messages: [textMessage('message-1', 'message persisted before chunk loss')],
      })
    )
    await rm(join(dir, 'sessions', 'session-1', 'messages'), {
      recursive: true,
      force: true,
    })

    const messages = await store.loadSessionMessages('session-1')

    assert.deepEqual(messages, [])
  })
})

test('ChatStateStore loads a single message by active timeline index', async () => {
  await withTempSessionStorage(async () => {
    const store = new ChatStateStore()

    await store.saveSession(
      'session-1',
      sessionSnapshot({
        sessionId: 'session-1',
        branchId: 'active',
        messages: textMessages(0, 130),
      })
    )

    const message = await store.loadSessionMessage('session-1', 72)
    const missing = await store.loadSessionMessage('session-1', 999)

    assert.equal(message?.id, 'message-72')
    assert.equal(missing, null)
  })
})

test('ChatStateStore ignores partial windows that would create timeline index gaps', async () => {
  await withTempSessionStorage(async () => {
    const store = new ChatStateStore()

    await store.saveSession(
      'session-1',
      sessionSnapshot({
        sessionId: 'session-1',
        branchId: 'active',
        messages: textMessages(0, 100),
      })
    )
    await store.saveSession(
      'session-1',
      sessionSnapshot({
        sessionId: 'session-1',
        branchId: 'active',
        messages: textMessages(120, 10),
        messagePaging: { loadedFromIndex: 120, totalCount: 130 },
      })
    )

    const messages = await store.loadSessionMessages('session-1')

    assert.equal(messages.length, 100)
    assert.deepEqual(
      messages.map((entry) => entry.id),
      textMessages(0, 100).map((entry) => entry.id)
    )
  })
})

test('ChatStateStore restores worker thread cards into the startup active workspace context', async () => {
  await withTempSessionStorage(async () => {
    const store = new ChatStateStore()
    const sessionId = 'session-worker-startup'
    const workspaceContextId = `ctx-${sessionId}`

    await store.saveSession(
      sessionId,
      sessionSnapshot({
        sessionId,
        branchId: 'active',
        messages: [textMessage('message-1', 'dispatch sub agent')],
        workerThreads: [
          {
            threadId: 'thread-1',
            workspaceContextId,
            title: 'Scan project',
            agentName: 'Scout',
            startedAt: 10,
            updatedAt: 20,
            status: 'completed',
            messages: [],
          },
        ],
      }),
      { activeSessionId: sessionId }
    )

    const startup = await store.loadStartupSessionState()
    const data = JSON.parse(startup.activeEntry?.data ?? '{}') as {
      workerThreads?: Array<{ threadId?: string }>
      workspaceContexts?: Array<{
        id?: string
        workerThreads?: Array<{ threadId?: string }>
      }>
    }
    const activeContext = data.workspaceContexts?.find((context) => context.id === workspaceContextId)

    assert.deepEqual(data.workerThreads?.map((thread) => thread.threadId), ['thread-1'])
    assert.deepEqual(activeContext?.workerThreads?.map((thread) => thread.threadId), ['thread-1'])
  })
})
