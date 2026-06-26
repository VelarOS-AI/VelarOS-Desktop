/**
 * @test-meta
 * title: 聊天排队消息按 workspace context 隔离
 * summary: 渲染层 · 纯函数：验证同一 session 内的延迟提交不会跨 workspace context 泄漏或提前 drain。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

import {
  selectQueuedSubmissionsForWorkspaceContext,
  shouldDrainQueuedSubmission,
} from '../../../renderer/src/hooks/chat/runtime/hooks/useChat/useChatQueuedSubmissionDrain'
import {
  getChatStreamConsumer,
  isAnyChatStreamActiveForSourceSession,
  listChatStreamScopeIdsForSourceSession,
} from '../../../renderer/src/hooks/chat/runtime/models/chatStreamingStore'
import type {
  QueuedChatSubmission,
} from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import { makeTextBlock } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'

const UseChatIndexSourcePath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChat/index.tsx'
)
const ChatExecutionSendMessagePath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionSendMessage.ts'
)
const ChatStreamingStorePath = resolve(
  'src/renderer/src/hooks/chat/runtime/models/chatStreamingStore.ts'
)

function createQueuedSubmission(
  id: string,
  workspaceContextId: string
): QueuedChatSubmission {
  return {
    id,
    sessionId: 'session-1',
    workspaceContextId,
    message: {
      id: `message-${id}`,
      role: 'user',
      blocks: [makeTextBlock(id)],
      timestamp: 100,
    },
    submission: {
      displayText: id,
      summary: id,
      attachments: [],
      serialized: {
        role: 'user',
        textBlocks: [id],
        toolCalls: [],
      },
    },
  }
}

test('queued submissions are visible only in their workspace context', () => {
  const queue: Record<string, QueuedChatSubmission[]> = {
    'session-1': [
      createQueuedSubmission('alpha-1', 'ctx-alpha'),
      createQueuedSubmission('beta-1', 'ctx-beta'),
      createQueuedSubmission('alpha-2', 'ctx-alpha'),
    ],
  }

  assert.deepEqual(
    selectQueuedSubmissionsForWorkspaceContext(queue, 'session-1', 'ctx-alpha').map(
      (entry) => entry.id
    ),
    ['alpha-1', 'alpha-2']
  )
  assert.deepEqual(
    selectQueuedSubmissionsForWorkspaceContext(queue, 'session-1', 'ctx-beta').map(
      (entry) => entry.id
    ),
    ['beta-1']
  )
})

test('queued submissions wait only for their workspace context stream', () => {
  const nextQueuedSubmission = createQueuedSubmission('beta-1', 'ctx-beta')

  assert.equal(
    shouldDrainQueuedSubmission({
      nextQueuedSubmission,
      isDraining: false,
      activeWorkspaceContextStreamActive: true,
      runtimeStatus: 'idle',
      contextCompactionStatus: 'idle',
    }),
    false
  )
  assert.equal(
    shouldDrainQueuedSubmission({
      nextQueuedSubmission,
      isDraining: false,
      activeWorkspaceContextStreamActive: false,
      runtimeStatus: 'idle',
      contextCompactionStatus: 'idle',
    }),
    true
  )
})

test('session stream activity detects active streams in any workspace context', () => {
  const sessionId = 'session-queued-any-context-stream'
  const contextStream = getChatStreamConsumer(sessionId, 'ctx-alpha')

  contextStream.activate()
  assert.equal(isAnyChatStreamActiveForSourceSession(sessionId), true)

  contextStream.markTerminal('completed')
  assert.equal(isAnyChatStreamActiveForSourceSession(sessionId), false)
})

test('session stream scope listing does not synthesize legacy session-level streams', () => {
  assert.deepEqual(
    listChatStreamScopeIdsForSourceSession('session-queued-no-scoped-streams'),
    []
  )
})

test('session list items do not synthesize missing workspace contexts', () => {
  const source = readFileSync(UseChatIndexSourcePath, 'utf8')

  assert.doesNotMatch(source, /contextIds\.isEmpty[\s\S]*activeWorkspaceContextId/u)
  assert.doesNotMatch(source, /workspaceContextId:\s*session\.activeWorkspaceContextId/u)
})

test('chat streaming store has no legacy session-level migration path', () => {
  const source = readFileSync(ChatStreamingStorePath, 'utf8')

  assert.doesNotMatch(source, /sessionKernels/u)
  assert.doesNotMatch(source, /locallyInterruptedSessionIds/u)
  assert.doesNotMatch(source, /migrateLegacyLocalInterrupts/u)
  assert.doesNotMatch(source, /legacyConsumers/u)
})

test('queued drain is blocked only by the active workspace context stream', () => {
  const source = readFileSync(UseChatIndexSourcePath, 'utf8')

  assert.match(source, /const activeWorkspaceContextStreamScopeId\s*=\s*getChatStreamScopeId/u)
  assert.match(
    source,
    /activeWorkspaceContextStreamActive:\s*isSessionStreaming\(activeWorkspaceContextStreamScopeId\)/u
  )
  assert.doesNotMatch(
    source,
    /sessionStreamActive:\s*isAnyChatStreamActiveForSourceSession\(currentSession\.id\)/u
  )
})

test('queued drain reads the active workspace context runtime, not the source session runtime', () => {
  const source = readFileSync(UseChatIndexSourcePath, 'utf8')

  assert.match(source, /runtimeStatus:\s*currentWorkspaceSession\.runtime\.status/u)
  assert.match(
    source,
    /contextCompactionStatus:\s*currentWorkspaceSession\.runtime\.contextCompaction\.status/u
  )
  assert.doesNotMatch(source, /runtimeStatus:\s*currentSession\.runtime\.status/u)
  assert.doesNotMatch(
    source,
    /contextCompactionStatus:\s*currentSession\.runtime\.contextCompaction\.status/u
  )
})

test('direct send queues only behind the active workspace context stream', () => {
  const source = readFileSync(ChatExecutionSendMessagePath, 'utf8')

  assert.match(source, /const activeWorkspaceContextStreamActive\s*=/u)
  assert.match(source, /isChatStreamActive\(sessionId,\s*activeWorkspaceContextId\)/u)
  assert.match(source, /if \(activeWorkspaceContextStreamActive && submission\.isGuidance\)/u)
  assert.doesNotMatch(source, /isAnyChatStreamActiveForSourceSession\(sessionId\)/u)
  assert.doesNotMatch(source, /const hasActiveStream\s*=\s*streamingRef\.current/u)
})
