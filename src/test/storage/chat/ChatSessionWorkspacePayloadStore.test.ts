import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { ChatSessionWorkspacePayloadSnapshot } from '@shared/types'
import { WorkspaceInternalEntryNames } from '../../../shared/constants/workspaceVisibility'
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
      toolResults: {},
    })

    assert.deepEqual(await store.loadSessionPayloads('session-1'), {
      sessionId: 'session-1',
      userMessages: {},
      toolResults: {},
    })
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatSessionWorkspacePayloadStore ignores legacy payload versions', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-payloads-'))
  const sessionId = 'session-1'
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (currentSessionId: string) =>
      join(rootDir, currentSessionId)

    const store = new ChatSessionWorkspacePayloadStore()

    await mkdir(join(rootDir, sessionId), { recursive: true })
    await writeFile(
      join(rootDir, sessionId, WorkspaceInternalEntryNames.CHAT_SESSION_PAYLOADS),
      JSON.stringify({
        version: 1,
        savedAt: Date.now(),
        userMessages: {},
        toolResults: {
          'tool-1': {
            stdout: 'a'.repeat(20_000),
          },
        },
      }),
      'utf-8'
    )

    const loaded = await store.loadSessionPayloads(sessionId)
    assert.deepEqual(loaded, {
      sessionId,
      userMessages: {},
      toolResults: {},
    })
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})
