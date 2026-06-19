/**
 * @test-meta
 * title: 聊天工作区检查点差异
 * summary: 渲染层 · 钩子纯函数：完成运行后的工作区检查点差异归属与幂等写回。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatSession } from '../../../renderer/src/hooks/chat'
import {
  createAssistantTextMessage,
  createSession,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  applyWorkspaceCheckpointDiffToRunMarker,
  resolveWorkspaceCheckpointDiffTarget,
} from '../../../renderer/src/hooks/chat/state/session/chatWorkspaceCheckpointDiff.pure'
import {
  appendCheckpoint,
  createCheckpointTimeline,
} from '../../../renderer/src/hooks/chat/state/session/conversationCheckpoints.pure'

function createCompletedSession(): ChatSession {
  const base = createSession('session-workspace-diff', 1)
  const userMessage = {
    id: 'user-1',
    role: 'user' as const,
    blocks: [],
    timestamp: 1_000,
  }
  const assistantMessage = {
    ...createAssistantTextMessage('Done'),
    id: 'assistant-1',
    timestamp: 1_100,
  }
  const checkpoint = {
    id: 'checkpoint-before-user',
    label: 'before user',
    createdAt: 1_000,
    messageCount: 2,
    cutoffTimestamp: 1_200,
    workspaceSnapshot: { roots: [{ root: '/repo', commitId: 'before' }] },
    workspaceSupported: true,
  }

  return {
    ...base,
    messages: [userMessage, assistantMessage],
    messageRunMarkers: [
      {
        messageId: 'assistant-1',
        status: 'completed',
        detail: null,
        turnCount: 1,
        turnKind: 'turn',
        timestamp: 1_200,
      },
    ],
    checkpoints: appendCheckpoint(createCheckpointTimeline(), checkpoint).timeline,
  }
}

test('resolveWorkspaceCheckpointDiffTarget matches the completed assistant boundary checkpoint', () => {
  const target = resolveWorkspaceCheckpointDiffTarget(createCompletedSession())

  assert.equal(target?.messageId, 'assistant-1')
  assert.deepEqual(target?.before, { roots: [{ root: '/repo', commitId: 'before' }] })
})

test('resolveWorkspaceCheckpointDiffTarget skips markers that already have checkpoint diff state', () => {
  const session = applyWorkspaceCheckpointDiffToRunMarker(createCompletedSession(), 'assistant-1', {
    capturedAt: 2_000,
    changes: [],
    failedRoots: [],
    error: null,
  })

  assert.equal(resolveWorkspaceCheckpointDiffTarget(session), null)
})

