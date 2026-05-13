import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../shared/extensions'
import {
  createSession,
  getMostRecentSessionByKind,
  restoreSessionFromDisk,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionState'
import type {
  ChatState,
  StoredChatSession,
} from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'

test('chat sessions keep chat and dev kinds separate', () => {
  const chatSession = createSession('chat-1', 100, 'balanced', '', 'chat')
  const devSession = createSession('dev-1', 200, 'deep', '', 'dev')
  const state: ChatState = {
    sessions: [devSession, chatSession],
    activeSessionId: devSession.id,
  }

  assert.equal(chatSession.kind, 'chat')
  assert.equal(devSession.kind, 'dev')
  assert.equal(getMostRecentSessionByKind(state, 'chat')?.id, 'chat-1')
  assert.equal(getMostRecentSessionByKind(state, 'dev')?.id, 'dev-1')
})

test('persisted legacy sessions without a kind restore as normal chat sessions', () => {
  const legacySession = createSession('legacy-1', 100, 'balanced')
  const { kind: _kind, turnContexts: _turnContexts, executionGraph: _executionGraph, ...stored } =
    legacySession
  const restored = restoreSessionFromDisk(stored as StoredChatSession)

  assert.equal(restored.id, 'legacy-1')
  assert.equal(restored.kind, 'chat')
})

test('disk-restored active sessions clear stale streaming runtime state', () => {
  const runningSession = createSession('stuck-1', 100, 'balanced')
  const stuckPayload: StoredChatSession = {
    ...runningSession,
    isStreaming: true,
    runtime: {
      ...runningSession.runtime,
      status: 'awaiting-confirmation',
      activeTurn: 2,
      awaitingConfirmationExecutionId: 'execution-1',
      awaitingConfirmationMessage: 'Approve?',
    },
  }

  const restored = restoreSessionFromDisk(stuckPayload)
  assert.equal(restored.id, 'stuck-1')
  assert.equal(restored.isStreaming, false)
  assert.equal(restored.runtime.status, 'idle')
  assert.equal(restored.runtime.activeTurn, null)
  assert.equal(restored.runtime.awaitingConfirmationExecutionId, null)
  assert.equal(restored.runtime.awaitingConfirmationMessage, null)
})
