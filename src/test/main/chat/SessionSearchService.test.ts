/**
 * @test-meta
 * title: 会话搜索服务
 * summary: 主进程 · 聊天：验证跨会话关键词搜索与标题命中。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatSessionStateDiskEntry } from '@velaros/core/types'

import { SessionSearchService } from '../../../main/chat/SessionSearchService'

function buildSessionEntry(input: {
  sessionId: string
  title: string
  kind?: 'chat' | 'dev'
  updatedAt?: number
  messages?: Array<{
    id: string
    role: 'user' | 'assistant' | 'system'
    text: string
    timestamp?: number
  }>
  workspaceContexts?: Array<{
    id: string
    title?: string
    messages: Array<{
      id: string
      role: 'user' | 'assistant' | 'system'
      text: string
      timestamp?: number
    }>
  }>
}): ChatSessionStateDiskEntry {
  const now = Date.now()
  const buildMessages = (
    messages: NonNullable<typeof input.messages>
  ) =>
    messages.map((message, index) => ({
      id: message.id,
      role: message.role,
      timestamp: message.timestamp ?? now + index,
      blocks: [{ type: 'text', text: message.text }],
    }))

  return {
    sessionId: input.sessionId,
    data: JSON.stringify({
      id: input.sessionId,
      title: input.title,
      kind: input.kind ?? 'chat',
      createdAt: input.updatedAt ?? now,
      updatedAt: input.updatedAt ?? now,
      messages: buildMessages(input.messages ?? []),
      workspaceContexts: (input.workspaceContexts ?? []).map((context) => ({
        id: context.id,
        title: context.title ?? context.id,
        messages: buildMessages(context.messages),
      })),
    }),
  }
}

test('SessionSearchService finds sessions by message content', async () => {
  const service = new SessionSearchService({
    loadAllSessions: async () => [
      buildSessionEntry({
        sessionId: 'session-alpha',
        title: 'Alpha chat',
        messages: [
          { id: 'm1', role: 'user', text: 'How do I configure vector search?' },
          { id: 'm2', role: 'assistant', text: 'Use the embedding provider settings.' },
        ],
      }),
      buildSessionEntry({
        sessionId: 'session-beta',
        title: 'Beta chat',
        messages: [{ id: 'm3', role: 'user', text: 'Unrelated topic about CSS modules.' }],
      }),
    ],
  } as any)

  const result = await service.searchSessions({ query: 'vector search' })

  assert.equal(result.groups.length, 1)
  assert.equal(result.groups[0]?.sessionId, 'session-alpha')
  assert.match(result.groups[0]?.matches[0]?.snippet ?? '', /vector search/i)
  assert.equal(result.groups[0]?.matches[0]?.matchType, 'keyword')
})

test('SessionSearchService includes title-only matches', async () => {
  const service = new SessionSearchService({
    loadAllSessions: async () => [
      buildSessionEntry({
        sessionId: 'session-empty',
        title: 'Deployment checklist',
        messages: [],
      }),
    ],
  } as any)

  const result = await service.searchSessions({ query: 'deployment checklist' })

  assert.equal(result.groups.length, 1)
  assert.equal(result.groups[0]?.sessionId, 'session-empty')
  assert.equal(result.groups[0]?.matches[0]?.snippet, 'Deployment checklist')
})

test('SessionSearchService finds messages inside inactive workspace contexts', async () => {
  const service = new SessionSearchService({
    loadAllSessions: async () => [
      buildSessionEntry({
        sessionId: 'session-multi',
        title: 'Multi workspace chat',
        messages: [{ id: 'active-1', role: 'user', text: 'Active context has no matching term.' }],
        workspaceContexts: [
          {
            id: 'ctx-alpha',
            title: 'Alpha',
            messages: [{ id: 'ctx-alpha-1', role: 'user', text: 'Still unrelated.' }],
          },
          {
            id: 'ctx-beta',
            title: 'Beta',
            messages: [
              {
                id: 'ctx-beta-1',
                role: 'assistant',
                text: 'The hidden workspace contains vector search notes.',
              },
            ],
          },
        ],
      }),
    ],
  } as any)

  const result = await service.searchSessions({ query: 'vector search' })

  assert.equal(result.groups.length, 1)
  assert.equal(result.groups[0]?.sessionId, 'session-multi')
  assert.equal(result.groups[0]?.matches[0]?.messageId, 'ctx-beta-1')
  assert.equal(result.groups[0]?.matches[0]?.workspaceContextId, 'ctx-beta')
})
