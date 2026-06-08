/**
 * @test-meta
 * title: 聊天运行时
 * summary: 渲染层 · 钩子钩子：聊天运行时的状态流转、副作用与生命周期。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatSession } from '../../../renderer/src/hooks/chat'
import {
  ACTIVE_CHAT_RUN_STATUSES,
  clearInactiveStreamingFlag,
  hasStaleUserAbortForFreshSend,
  hasStaleStreamClaim,
  isAwaitingInteractionRunStatus,
  shouldStartPreparedChatExecution,
} from '../../../renderer/src/hooks/chat/runtime/models/chatRuntimeLifecycle'

function createSession(
  status: ChatSession['runtime']['status'],
  isStreaming: boolean
): ChatSession {
  return {
    id: 'session-1',
    kind: 'chat',
    title: 'Test',
    titleManuallyEdited: false,
    createdAt: 1,
    updatedAt: 1,
    autoMemoryEnabled: true,
    goalMode: false,
    pureChatMode: false,
    webSearchEnabled: true,
    workspaceSandboxEnabled: false,
    runProfile: 'balanced',
    permissionApprovalMode: 'low-risk',
    selectedProvider: null,
    selectedModel: '',
    workspaceVersion: 0,
    messages: [],
    messageRunMarkers: [],
    isStreaming,
    contextView: null,
    contextViewStore: {
      activeViewId: null,
      views: [],
      maxViews: 8,
    },
    runtime: {
      status,
      teamPhase: null,
      activeTurn: null,
      completedTurns: 0,
      isContextCompacting: false,
      contextCompaction: {
        status: 'idle',
        requestedAt: null,
        startedAt: null,
        finishedAt: null,
        error: null,
      },
      lastContextCompactionAt: null,
      lastContextUsageEstimate: null,
      usageTelemetry: [],
      evidenceLedger: [],
      lastError: null,
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetryMessage: null,
      lastRunStartedAt: null,
      lastRunFinishedAt: null,
      awaitingConfirmationExecutionId: null,
      awaitingConfirmationMessage: null,
      awaitingConfirmationUserActionCards: [],
      awaitingInputExecutionId: null,
      awaitingInputQuestion: null,
      stickyDockItems: [],
    },
    trace: [],
    turnContexts: [],
    executionGraph: null,
    workerThreads: [],
    checkpoints: { checkpoints: [], activeCheckpointId: null },
    headSnapshot: null,
    branches: [
      {
        id: 'branch-main',
        name: 'main',
        parentBranchId: null,
        forkedFromCheckpointId: null,
        createdAt: 1,
        updatedAt: 1,
        worktreePath: null,
        state: null,
      },
    ],
    activeBranchId: 'branch-main',
    workspaceSourceRoot: null,
    messagePaging: null,
  }
}

test('chat runtime lifecycle treats only live statuses as active', () => {
  assert.equal(ACTIVE_CHAT_RUN_STATUSES.has('running'), true)
  assert.equal(ACTIVE_CHAT_RUN_STATUSES.has('awaiting-confirmation'), true)
  assert.equal(ACTIVE_CHAT_RUN_STATUSES.has('awaiting-input'), true)
  assert.equal(ACTIVE_CHAT_RUN_STATUSES.has('failed'), false)
  assert.equal(ACTIVE_CHAT_RUN_STATUSES.has('aborted'), false)
})

test('chat runtime lifecycle identifies awaiting interaction statuses', () => {
  assert.equal(isAwaitingInteractionRunStatus('awaiting-confirmation'), true)
  assert.equal(isAwaitingInteractionRunStatus('awaiting-input'), true)
  assert.equal(isAwaitingInteractionRunStatus('running'), false)
  assert.equal(isAwaitingInteractionRunStatus('failed'), false)
})

test('stale stream claim covers terminal or detached streaming flags', () => {
  assert.equal(hasStaleStreamClaim(createSession('failed', true)), true)
  assert.equal(hasStaleStreamClaim(createSession('running', false)), true)
  assert.equal(hasStaleStreamClaim(createSession('awaiting-input', true)), false)
})

test('clearing inactive streaming flag preserves active sessions', () => {
  const failedSession = createSession('failed', true)
  const cleared = clearInactiveStreamingFlag(failedSession)

  assert.equal(cleared.isStreaming, false)
  assert.equal(cleared.runtime.status, 'failed')
  assert.notEqual(cleared, failedSession)

  const runningSession = createSession('running', true)
  assert.equal(clearInactiveStreamingFlag(runningSession), runningSession)
})

test('prepared chat execution does not start after a user abort', () => {
  const runningSession = createSession('running', true)

  assert.equal(shouldStartPreparedChatExecution(runningSession, false), true)
  assert.equal(shouldStartPreparedChatExecution(runningSession, true), false)
  assert.equal(shouldStartPreparedChatExecution(createSession('aborted', false), false), false)
  assert.equal(shouldStartPreparedChatExecution(null, false), false)
})

test('stale user abort is cleared only for inactive fresh sends', () => {
  assert.equal(hasStaleUserAbortForFreshSend(createSession('aborted', false), true), true)
  assert.equal(hasStaleUserAbortForFreshSend(createSession('failed', false), true), true)
  assert.equal(hasStaleUserAbortForFreshSend(createSession('running', true), true), false)
  assert.equal(hasStaleUserAbortForFreshSend(createSession('running', true), false), false)
})
