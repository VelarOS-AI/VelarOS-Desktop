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

import { ChatStateStore } from '../../../main/storage/chat/StateStore'
import { storagePathService } from '../../../main/storage/core/PathService'
import type { ChatMessage } from '../../../shared/types'

async function withTempSessionStorage<T>(
  run: (dir: string) => Promise<T>
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-chat-state-'))
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  storagePathService.getRootDir = () => dir
  storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(dir, 'sessions', sessionId)

  try {
    return await run(dir)
  } finally {
    storagePathService.getRootDir = originalGetRootDir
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
