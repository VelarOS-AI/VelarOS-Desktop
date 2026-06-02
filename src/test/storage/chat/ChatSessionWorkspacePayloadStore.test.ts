/**
 * @test-meta
 * title: 聊天会话工作区载荷存储
 * summary: 持久化 · 聊天持久化：聊天会话工作区载荷存储的读写、路径与存储契约。
 * area: storage
 */
import '../../../shared/extensions'

import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import type { ChatSessionWorkspacePayloadSnapshot } from '@shared/types'

import { ChatPayloadStore } from '../../../main/storage/chat/PayloadStore'
import { storagePathService } from '../../../main/storage/core/PathService'

test('ChatPayloadStore saves, loads, and clears session payload files', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-payloads-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const store = new ChatPayloadStore()

    const snapshot: ChatSessionWorkspacePayloadSnapshot = {
      sessionId: 'session-1',
      userMessages: {
        'msg-1': {
          role: 'user',
          textBlocks: ['hello'],
          imageAttachments: [
            {
              id: 'img-1',
              kind: 'image',
              filename: 'demo.png',
              mediaType: 'image/png',
              data: 'base64',
              size: 4,
            },
          ],
          toolCalls: [],
        },
      },
      assistantMessages: {},
      toolResults: {
        'tool-1': {
          serializedResult: '{"stdout":"ok"}',
          displayResult: {
            stdout: 'ok',
          },
        },
      },
    }

    await store.saveSessionPayloads(snapshot)

    assert.deepEqual(await store.loadSessionPayloads('session-1'), snapshot)

    await store.saveSessionPayloads({
      sessionId: 'session-1',
      userMessages: {},
      assistantMessages: {},
      toolResults: {},
    })

    assert.deepEqual(await store.loadSessionPayloads('session-1'), {
      sessionId: 'session-1',
      userMessages: {},
      assistantMessages: {},
      toolResults: {},
    })
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatPayloadStore can preserve content-addressed tool payloads across renderer overwrites', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-payloads-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const store = new ChatPayloadStore()
    const serializedResult = '{"full":"payload"}'
    const hash = createHash('sha256').update(serializedResult).digest('hex')
    const payloadRef = `ctx-payload:session-1:${hash}`

    await store.saveSessionPayloads({
      sessionId: 'session-1',
      userMessages: {},
      assistantMessages: {},
      toolResults: {
        [payloadRef]: {
          serializedResult,
          displayResult: serializedResult,
          toolCallId: 'call_1',
          toolName: 'tool_find',
          payloadRef,
          hash,
        },
      },
    })

    await store.saveSessionPayloads(
      {
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {
          call_1: {
            serializedResult,
            displayResult: serializedResult,
          },
        },
      },
      { preserveContentAddressedToolResults: true }
    )

    const loaded = await store.loadSessionPayloads('session-1')
    assert.equal(
      loaded.toolResults[payloadRef]?.serializedResult,
      serializedResult
    )
    assert.equal(loaded.toolResults.call_1?.serializedResult, serializedResult)
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})
