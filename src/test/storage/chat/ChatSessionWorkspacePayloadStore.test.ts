import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { ChatSessionWorkspacePayloadSnapshot } from '@shared/types'
import { ChatSessionWorkspacePayloadStore } from '../../../main/storage/chat/ChatSessionWorkspacePayloadStore'
import { storagePathService } from '../../../main/storage/core/PathService'

test('ChatSessionWorkspacePayloadStore saves, loads, and clears session payload files', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-payloads-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const store = new ChatSessionWorkspacePayloadStore()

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
