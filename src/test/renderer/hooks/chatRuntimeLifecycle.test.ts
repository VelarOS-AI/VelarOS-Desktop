import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatSession } from '../../../renderer/src/hooks/chat'
import {
  clearInactiveStreamingFlag,
  hasStaleStreamClaim,
  isActiveChatRunStatus,
  isAwaitingInteractionRunStatus,
} from '../../../renderer/src/hooks/chat/runtime/models/chatRuntimeLifecycle'

function createSession(
  status: ChatSession['runtime']['status'],
  isStreaming: boolean
): ChatSession {
  return {
    id: 'session-1',
    kind: 'chat',
    title: 'Test',
    createdAt: 1,
    updatedAt: 1,
    teamStrategy: 'balanced',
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
      awaitingInputExecutionId: null,
      awaitingInputQuestion: null,
    },
    trace: [],
    turnContexts: [],
    executionGraph: null,
    workerThreads: [],
    messagePaging: null,
  }
}

test('chat runtime lifecycle treats only live statuses as active', () => {
  assert.equal(isActiveChatRunStatus('running'), true)
  assert.equal(isActiveChatRunStatus('awaiting-confirmation'), true)
  assert.equal(isActiveChatRunStatus('awaiting-input'), true)
  assert.equal(isActiveChatRunStatus('failed'), false)
  assert.equal(isActiveChatRunStatus('aborted'), false)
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
