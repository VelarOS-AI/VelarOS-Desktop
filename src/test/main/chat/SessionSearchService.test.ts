/**
 * @test-meta
 * title: 会话搜索服务
 * summary: 主进程 · 聊天：验证跨会话关键词搜索、向量重排与降级行为。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { SessionSearchService } from '../../../main/chat/SessionSearchService'
import type { ChatSessionStateDiskEntry } from '../../../shared/types'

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
}): ChatSessionStateDiskEntry {
  const now = Date.now()
  return {
    sessionId: input.sessionId,
    data: JSON.stringify({
      id: input.sessionId,
      title: input.title,
      kind: input.kind ?? 'chat',
      createdAt: input.updatedAt ?? now,
      updatedAt: input.updatedAt ?? now,
      messages: (input.messages ?? []).map((message, index) => ({
        id: message.id,
        role: message.role,
        timestamp: message.timestamp ?? now + index,
        blocks: [{ type: 'text', text: message.text }],
      })),
    }),
  }
}

test('SessionSearchService finds sessions by message content', async () => {
  const service = new SessionSearchService(
    {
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
    } as any,
    {
      embedText: async () => {
        throw new Error('embedding unavailable')
      },
      embedTexts: async () => {
        throw new Error('embedding unavailable')
      },
      getRuntimeSelection: () => ({ provider: 'openai', model: 'text-embedding-3-small' }),
    } as any
  )

  const result = await service.searchSessions({ query: 'vector search' })

  assert.equal(result.groups.length, 1)
  assert.equal(result.groups[0]?.sessionId, 'session-alpha')
  assert.match(result.groups[0]?.matches[0]?.snippet ?? '', /vector search/i)
  assert.equal(result.groups[0]?.matches[0]?.matchType, 'keyword')
  assert.match(result.warning ?? '', /keyword matches only/i)
})

test('SessionSearchService merges vector rerank scores when embedding succeeds', async () => {
  const service = new SessionSearchService(
    {
      loadAllSessions: async () => [
        buildSessionEntry({
          sessionId: 'session-alpha',
          title: 'Alpha chat',
          messages: [
            { id: 'm1', role: 'user', text: 'database migration plan' },
            { id: 'm2', role: 'assistant', text: 'schema rollout checklist' },
          ],
        }),
        buildSessionEntry({
          sessionId: 'session-beta',
          title: 'Beta chat',
          messages: [{ id: 'm3', role: 'user', text: 'database migration plan details' }],
        }),
      ],
    } as any,
    {
      embedText: async () => [1, 0],
      embedTexts: async (texts: string[]) =>
        texts.map((text) => (text.includes('schema rollout') ? [0.95, 0.05] : [0.2, 0.98])),
      getRuntimeSelection: () => ({ provider: 'openai', model: 'text-embedding-3-small' }),
    } as any
  )

  const result = await service.searchSessions({ query: 'schema rollout checklist' })

  assert.ok(result.groups.length >= 1)
  assert.equal(result.groups[0]?.sessionId, 'session-alpha')
  assert.equal(result.groups[0]?.matches[0]?.matchType, 'hybrid')
  assert.ok((result.groups[0]?.topScore ?? 0) > 0)
})

test('SessionSearchService includes title-only matches', async () => {
  const service = new SessionSearchService(
    {
      loadAllSessions: async () => [
        buildSessionEntry({
          sessionId: 'session-empty',
          title: 'Deployment checklist',
          messages: [],
        }),
      ],
    } as any,
    {
      embedText: async () => [1, 0],
      embedTexts: async () => [[1, 0]],
      getRuntimeSelection: () => ({ provider: 'openai', model: 'text-embedding-3-small' }),
    } as any
  )

  const result = await service.searchSessions({ query: 'deployment checklist' })

  assert.equal(result.groups.length, 1)
  assert.equal(result.groups[0]?.sessionId, 'session-empty')
  assert.equal(result.groups[0]?.matches[0]?.snippet, 'Deployment checklist')
})
