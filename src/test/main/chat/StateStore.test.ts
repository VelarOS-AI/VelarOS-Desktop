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

import type { ChatMessage } from '@velaros/core/types'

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

test('ChatStateStore pins persisted manifest sessionId to the storage session id', async () => {
  await withTempSessionStorage(async () => {
    const store = new ChatStateStore()
    const message = textMessage('message-1', 'state store should keep the requested session id')

    await store.saveSession(
      'session-real',
      JSON.stringify({
        id: 'session-spoofed',
        activeBranchId: 'active',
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
      JSON.stringify({
        id: 'session-1',
        activeBranchId: 'active',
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
      JSON.stringify({
        id: 'session-1',
        activeBranchId: 'active',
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
      JSON.stringify({
        id: 'session-1',
        activeBranchId: 'active',
        messages: textMessages(0, 100),
      })
    )
    await store.saveSession('session-1', {
      version: 4,
      session: {
        id: 'session-1',
        activeBranchId: 'active',
        messages: [],
        messagePaging: null,
      },
      timelines: [
        {
          key: 'branch:active',
          messages: textMessages(120, 10),
          messagePaging: { loadedFromIndex: 120, totalCount: 130 },
        },
      ],
    })

    const messages = await store.loadSessionMessages('session-1')

    assert.equal(messages.length, 100)
    assert.deepEqual(
      messages.map((entry) => entry.id),
      textMessages(0, 100).map((entry) => entry.id)
    )
  })
})
