/**
 * @test-meta
 * title: 聊天会话回退
 * summary: 渲染层 · 钩子钩子：聊天会话回退的状态流转、副作用与生命周期。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatMessage } from '@velaros/core/types'

import type { ConversationCheckpoint } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import { makeTextBlock } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  createSession,
  rewindSessionBeforeMessage,
  rewindSessionWorkspaceContextBeforeMessage,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionState'

function createMessage(id: string, role: ChatMessage['role'], timestamp: number): ChatMessage {
  return {
    id,
    role,
    blocks: [makeTextBlock(`${role}:${id}`)],
    timestamp,
  }
}

function createCheckpoint(id: string, messageCount: number, cutoffTimestamp: number): ConversationCheckpoint {
  return {
    id,
    label: id,
    createdAt: cutoffTimestamp,
    messageCount,
    cutoffTimestamp,
    workspaceSnapshot: { roots: [{ root: '/repo', commitId: `commit-${id}` }] },
    workspaceSupported: true,
  }
}

test('rewindSessionBeforeMessage drops the selected turn and later runtime state', () => {
  const session = {
    ...createSession('session-1', 100),
    title: 'old title',
    messages: [
      createMessage('user-1', 'user', 1_000),
      createMessage('assistant-1', 'assistant', 1_100),
      createMessage('user-2', 'user', 2_000),
      createMessage('assistant-2', 'assistant', 2_100),
    ],
    messageRunMarkers: [
      {
        messageId: 'assistant-1',
        status: 'completed' as const,
        detail: null,
        turnCount: 1,
        turnKind: 'turn' as const,
        timestamp: 1_150,
      },
      {
        messageId: 'assistant-2',
        status: 'completed' as const,
        detail: null,
        turnCount: 1,
        turnKind: 'turn' as const,
        timestamp: 2_150,
      },
    ],
    isStreaming: true,
    runtime: {
      ...createSession('runtime-source', 100).runtime,
      status: 'running' as const,
      activeTurn: 2,
      completedTurns: 1,
      lastRunStartedAt: 2_000,
    },
    trace: [
      { id: 'trace-1', kind: 'run-start' as const, timestamp: 1_020 },
      { id: 'trace-2', kind: 'run-start' as const, timestamp: 2_020 },
    ],
    turnContexts: [
      {
        id: 'context-1',
        timestamp: 1_030,
        turn: 1,
        roleId: null,
        roleLabel: null,
        roleDescription: null,
        workflowType: null,
        roleExpectedOutput: null,
        roleSkillMarkdown: null,
        roleRouteNote: null,
        roleRuntimeModel: null,
        systemPrompt: '',
        devEnvironmentContext: null,
        stableCutoff: 0,
        promptSegments: [],
        skippedPromptSegments: [],
        recalledMemories: [],
        messages: [],
        allowedTools: [],
        enabledToolCategories: [],
        clientRequest: null,
        assistantResponse: null,
      },
      {
        id: 'context-2',
        timestamp: 2_030,
        turn: 1,
        roleId: null,
        roleLabel: null,
        roleDescription: null,
        workflowType: null,
        roleExpectedOutput: null,
        roleSkillMarkdown: null,
        roleRouteNote: null,
        roleRuntimeModel: null,
        systemPrompt: '',
        devEnvironmentContext: null,
        stableCutoff: 0,
        promptSegments: [],
        skippedPromptSegments: [],
        recalledMemories: [],
        messages: [],
        allowedTools: [],
        enabledToolCategories: [],
        clientRequest: null,
        assistantResponse: null,
      },
    ],
    executionGraph: {
      kind: 'execution-graph' as const,
      executionId: 'execution-1',
      sourceSessionId: 'session-1',
      status: 'running' as const,
      currentTaskId: null,
      currentRecommendedAction: null,
      currentExecutionAdvice: null,
      planView: null,
      roleId: null,
      roleLabel: null,
      tasks: [],
      events: [],
    },
  }

  const result = rewindSessionBeforeMessage(session, 'user-2', 3_000)

  assert.ok(result)
  assert.equal(result.cutoffTimestamp, 2_000)
  assert.equal(result.removedMessageCount, 2)
  assert.deepEqual(
    result.removedMessages.map((message) => message.id),
    ['user-2', 'assistant-2']
  )
  assert.deepEqual(
    result.session.messages.map((message) => message.id),
    ['user-1', 'assistant-1']
  )
  assert.deepEqual(
    result.session.messageRunMarkers.map((marker) => marker.messageId),
    ['assistant-1']
  )
  assert.deepEqual(
    result.session.trace.map((event) => event.id),
    ['trace-1']
  )
  assert.deepEqual(
    result.session.turnContexts.map((context) => context.id),
    ['context-1']
  )
  assert.equal(result.session.isStreaming, false)
  assert.equal(result.session.runtime.status, 'idle')
  assert.equal(result.session.executionGraph, null)
  assert.equal(result.session.updatedAt, 3_000)
  assert.equal(result.workspaceCheckpoint, null)
})

test('rewindSessionBeforeMessage returns the checkpoint captured before the selected message', () => {
  const session = {
    ...createSession('session-1', 100),
    messages: [
      createMessage('user-1', 'user', 1_000),
      createMessage('assistant-1', 'assistant', 1_100),
      createMessage('user-2', 'user', 2_000),
      createMessage('assistant-2', 'assistant', 2_100),
    ],
    checkpoints: {
      checkpoints: [
        createCheckpoint('cp-before-user-1', 0, 900),
        createCheckpoint('cp-before-user-2', 2, 1_900),
        createCheckpoint('cp-after-user-2', 3, 2_050),
      ],
      activeCheckpointId: null,
    },
  }

  const result = rewindSessionBeforeMessage(session, 'user-2', 3_000)

  assert.ok(result)
  assert.equal(result.workspaceCheckpoint?.id, 'cp-before-user-2')
  assert.deepEqual(
    result.session.checkpoints.checkpoints.map((checkpoint) => checkpoint.id),
    ['cp-before-user-1', 'cp-before-user-2']
  )
  assert.deepEqual(
    result.evictedCheckpoints.map((checkpoint) => checkpoint.id),
    ['cp-after-user-2']
  )
  assert.deepEqual(result.workspaceCheckpoint?.workspaceSnapshot.roots, [
    { root: '/repo', commitId: 'commit-cp-before-user-2' },
  ])
})

test('rewindSessionBeforeMessage returns null for an unknown message', () => {
  const session = {
    ...createSession('session-1', 100),
    messages: [createMessage('user-1', 'user', 1_000)],
  }

  assert.equal(rewindSessionBeforeMessage(session, 'missing'), null)
})

test('rewindSessionWorkspaceContextBeforeMessage rewinds only the target workspace context', () => {
  const base = createSession('session-1', 100)
  const template = base.workspaceContexts[0]!
  const alphaMessages = [
    createMessage('alpha-user-1', 'user', 1_000),
    createMessage('alpha-assistant-1', 'assistant', 1_100),
    createMessage('alpha-user-2', 'user', 2_000),
    createMessage('alpha-assistant-2', 'assistant', 2_100),
  ]
  const betaMessages = [
    createMessage('beta-user-1', 'user', 1_200),
    createMessage('beta-assistant-1', 'assistant', 1_300),
  ]
  const session = {
    ...base,
    activeWorkspaceContextId: 'ctx-beta',
    messages: betaMessages,
    workspaceContexts: [
      {
        ...template,
        id: 'ctx-alpha',
        title: 'Alpha',
        rootPath: '/repo/alpha',
        messages: alphaMessages,
      },
      {
        ...template,
        id: 'ctx-beta',
        title: 'Beta',
        rootPath: '/repo/beta',
        messages: betaMessages,
      },
    ],
  }

  const result = rewindSessionWorkspaceContextBeforeMessage(
    session,
    'ctx-alpha',
    'alpha-user-2',
    3_000
  )

  assert.ok(result)
  assert.deepEqual(
    result.removedMessages.map((message) => message.id),
    ['alpha-user-2', 'alpha-assistant-2']
  )
  assert.deepEqual(
    result.session.messages.map((message) => message.id),
    ['beta-user-1', 'beta-assistant-1']
  )
  assert.deepEqual(
    result.session.workspaceContexts
      .find((context) => context.id === 'ctx-alpha')
      ?.messages.map((message) => message.id),
    ['alpha-user-1', 'alpha-assistant-1']
  )
  assert.deepEqual(
    result.session.workspaceContexts
      .find((context) => context.id === 'ctx-beta')
      ?.messages.map((message) => message.id),
    ['beta-user-1', 'beta-assistant-1']
  )
})
