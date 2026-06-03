/**
 * @test-meta
 * title: 聊天会话工作区载荷存储
 * summary: 持久化 · 聊天持久化：聊天会话工作区载荷存储的读写、路径与存储契约。
 * area: storage
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { WorkspaceInternalEntryNames } from '@shared/constants/workspaceVisibility'
import type { ChatSessionWorkspacePayloadSnapshot } from '@shared/types'

import { ChatPayloadStore } from '../../../main/storage/chat/PayloadStore'
import { storagePathService } from '../../../main/storage/core/PathService'

function withMockedNow<T>(initialNow: number, run: (setNow: (next: number) => void) => T): T {
  const originalNow = Date.now
  let now = initialNow
  Date.now = (): number => now

  try {
    return run((next: number): void => {
      now = next
    })
  } finally {
    Date.now = originalNow
  }
}

async function withMockedNowAsync<T>(
  initialNow: number,
  run: (setNow: (next: number) => void) => Promise<T>
): Promise<T> {
  const originalNow = Date.now
  let now = initialNow
  Date.now = (): number => now

  try {
    return await run((next: number): void => {
      now = next
    })
  } finally {
    Date.now = originalNow
  }
}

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

test('ChatPayloadStore skips async writes when normalized payload content is unchanged', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-payloads-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const store = new ChatPayloadStore()
    const filePath = join(rootDir, 'session-1', WorkspaceInternalEntryNames.CHAT_SESSION_PAYLOADS)
    const snapshot: ChatSessionWorkspacePayloadSnapshot = {
      sessionId: 'session-1',
      userMessages: {
        'msg-1': {
          role: 'user',
          textBlocks: ['hello'],
          imageAttachments: [],
          toolCalls: [],
        },
      },
      assistantMessages: {},
      toolResults: {},
    }

    await withMockedNowAsync(1000, async (setNow) => {
      await store.saveSessionPayloads(snapshot)
      const firstRaw = await readFile(filePath, 'utf-8')

      setNow(2000)
      await store.saveSessionPayloads(snapshot)
      const secondRaw = await readFile(filePath, 'utf-8')

      assert.equal(secondRaw, firstRaw)

      setNow(3000)
      await store.saveSessionPayloads({
        ...snapshot,
        userMessages: {
          ...snapshot.userMessages,
          'msg-2': {
            role: 'user',
            textBlocks: ['new'],
            imageAttachments: [],
            toolCalls: [],
          },
        },
      })
      const changedRaw = await readFile(filePath, 'utf-8')

      assert.notEqual(changedRaw, firstRaw)
    })
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatPayloadStore skips sync writes when normalized payload content is unchanged', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-payloads-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const store = new ChatPayloadStore()
    const filePath = join(rootDir, 'session-1', WorkspaceInternalEntryNames.CHAT_SESSION_PAYLOADS)
    const snapshot: ChatSessionWorkspacePayloadSnapshot = {
      sessionId: 'session-1',
      userMessages: {
        'msg-1': {
          role: 'user',
          textBlocks: ['hello'],
          imageAttachments: [],
          toolCalls: [],
        },
      },
      assistantMessages: {},
      toolResults: {},
    }

    withMockedNow(1000, (setNow) => {
      store.saveSessionPayloadsSync(snapshot)
      const firstRaw = readFileSync(filePath, 'utf-8')

      setNow(2000)
      store.saveSessionPayloadsSync(snapshot)
      const secondRaw = readFileSync(filePath, 'utf-8')

      assert.equal(secondRaw, firstRaw)

      setNow(3000)
      store.saveSessionPayloadsSync({
        ...snapshot,
        userMessages: {
          ...snapshot.userMessages,
          'msg-2': {
            role: 'user',
            textBlocks: ['new'],
            imageAttachments: [],
            toolCalls: [],
          },
        },
      })
      const changedRaw = readFileSync(filePath, 'utf-8')

      assert.notEqual(changedRaw, firstRaw)
    })
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})
