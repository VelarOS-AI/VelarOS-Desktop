import { expect, test } from 'bun:test'

import type { ChatMessage, StoredChatSession } from '@velaros/core/types'

import { SessionSearchService } from '../../../src/main/chat/SessionSearchService'

function message(id: string, text: string, timestamp: number): ChatMessage {
  return {
    id,
    role: 'user',
    blocks: [{ type: 'text', text }],
    timestamp,
  }
}

function session(
  id: string,
  overrides: Partial<StoredChatSession> & { folderId?: string } = {}
): StoredChatSession & { folderId?: string } {
  return {
    id,
    folderId: overrides.folderId ?? `folder-${id}`,
    kind: 'chat',
    title: id,
    createdAt: 1,
    updatedAt: 1,
    messages: [],
    ...overrides,
  }
}

function searchServiceFor(sessions: Array<StoredChatSession & { folderId?: string }>): SessionSearchService {
  return new SessionSearchService({
    loadAllSessions: async () =>
      sessions.map((entry) => ({
        sessionId: entry.id,
        data: JSON.stringify(entry),
      })),
  } as never)
}

test('empty chat session search lists all persisted chat workspaces and skips memory sessions', async () => {
  const service = searchServiceFor([
    session('chat-old', {
      folderId: 'folder-old',
      title: 'Old project workspace',
      updatedAt: 10,
    }),
    session('memory-row', {
      folderId: 'folder-memory',
      kind: 'memory',
      title: '会话记忆',
      updatedAt: 30,
    }),
    session('chat-new', {
      folderId: 'folder-new',
      title: 'New project workspace',
      updatedAt: 20,
    }),
  ])

  const result = await service.searchSessions({
    query: '  ',
    kinds: ['chat'],
    limit: 10,
  })

  expect(result.groups.map((group) => group.sessionId)).toEqual(['chat-new', 'chat-old'])
  expect(result.groups.map((group) => group.folderId)).toEqual(['folder-new', 'folder-old'])
  expect(result.groups.every((group) => group.kind === 'chat')).toBe(true)
  expect(result.groups.every((group) => group.matches.length === 0)).toBe(true)
})

test('keyword session search keeps matching workspaces after a noisy session candidate burst', async () => {
  const noisyMessages = Array.from({ length: 85 }, (_, index) =>
    message(`noisy-${index}`, 'shared keyword in noisy workspace', index + 1)
  )
  const service = searchServiceFor([
    session('noisy-session', {
      folderId: 'folder-noisy',
      title: 'shared noisy workspace',
      updatedAt: 100,
      messages: noisyMessages,
    }),
    session('quiet-session', {
      folderId: 'folder-quiet',
      title: 'Quiet workspace',
      updatedAt: 1,
      messages: [message('quiet-1', 'shared keyword in quiet workspace', 1)],
    }),
  ])

  const result = await service.searchSessions({
    query: 'shared',
    kinds: ['chat'],
    limit: 10,
  })

  expect(result.groups.map((group) => group.sessionId)).toContain('quiet-session')
})
