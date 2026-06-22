/**
 * @test-meta
 * title: 聊天记忆保存卡片工作区路由
 * summary: 渲染层 · 钩子纯函数：后台记忆完成事件按 workspace context 写回。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { MemoryBackgroundJobFinishedEvent, MemoryRecord } from '@velaros/core/types'

import { appendMemorySaveCardToSession } from '../../../renderer/src/hooks/chat/runtime/hooks/useChat/pure'
import type { ChatSession } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  createFreshSession,
  createWorkspaceContext,
  makeTextBlock,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  selectSessionWorkspaceContext,
  updateSessionWorkspaceContextProjection,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionState'

function assistantMessage(id: string, text: string): ChatSession['messages'][number] {
  return {
    id,
    role: 'assistant',
    blocks: [makeTextBlock(text)],
    timestamp: 2,
  }
}

function memoryRecord(id: string): MemoryRecord {
  return {
    id,
    kind: 'project',
    title: `Memory ${id}`,
    summary: `Summary ${id}`,
    content: `Content ${id}`,
    source: 'chat',
    tags: [],
    metadata: {},
    indexStatus: 'ready',
    indexError: '',
    chunkCount: 1,
    indexTextHash: '',
    embeddingProvider: '',
    embeddingModel: '',
    archived: false,
    createdAt: 100,
    updatedAt: 100,
    lastAccessedAt: 100,
  }
}

function finishedEvent(): MemoryBackgroundJobFinishedEvent {
  return {
    jobId: 'job-alpha-memory',
    kind: 'chat-qa',
    input: {
      sessionId: 'memory-card-session',
      workspaceContextId: 'ctx-alpha',
      userMessageId: 'user-alpha',
      assistantMessageId: 'assistant-alpha',
    },
    trigger: 'manual',
    ok: true,
    memory: memoryRecord('memory-alpha'),
    completedAt: 200,
  }
}

test('memory save cards append only to the workspace context from the finished event', () => {
  const base = createFreshSession({
    id: 'memory-card-session',
    createdAt: 1,
    projectRef: '/repo/beta',
  })
  const alpha = {
    ...createWorkspaceContext({
      id: 'ctx-alpha',
      title: 'alpha',
      rootPath: '/repo/alpha',
      createdAt: 1,
    }),
    messages: [assistantMessage('assistant-alpha', 'alpha answer')],
  }
  const beta = {
    ...createWorkspaceContext({
      id: 'ctx-beta',
      title: 'beta',
      rootPath: '/repo/beta',
      createdAt: 1,
    }),
    messages: [assistantMessage('assistant-beta', 'beta answer')],
  }
  const session: ChatSession = {
    ...base,
    activeWorkspaceContextId: 'ctx-beta',
    workspaceContexts: [alpha, beta],
    messages: beta.messages,
  }

  const updated = updateSessionWorkspaceContextProjection(session, 'ctx-alpha', (contextSession) =>
    appendMemorySaveCardToSession(contextSession, finishedEvent())
  )

  assert.equal(updated.activeWorkspaceContextId, 'ctx-beta')
  assert.deepEqual(updated.messages, beta.messages)
  assert.equal(
    selectSessionWorkspaceContext(updated, 'ctx-alpha').messages[0]?.blocks.at(-1)?.type,
    'memory-save-card'
  )
  assert.equal(
    selectSessionWorkspaceContext(updated, 'ctx-beta').messages[0]?.blocks.at(-1)?.type,
    'text'
  )
})
