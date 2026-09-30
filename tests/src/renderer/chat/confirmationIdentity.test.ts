import assert from 'node:assert/strict'
import { test } from 'node:test'

import { applyInteractionAnswerToSession } from '@/hooks/chat/state/session/chatExecutionActions'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { applyRestoredPendingInteraction } from '@/utils/chat/chatSessionPendingInteraction.utils'

void test('restoring a new confirmation replaces the card the session is waiting on', () => {
  const first = applyRestoredPendingInteraction(createSession({ id: 'task' }), {
    kind: 'confirmation',
    executionId: 'run',
    confirmationId: 'card-A',
    message: 'A',
    cardKind: 'confirm',
  })
  assert.equal(first.runtime.status, 'awaiting-confirmation')
  assert.equal(first.runtime.awaitingConfirmationId, 'card-A')
  const second = applyRestoredPendingInteraction(first, {
    kind: 'confirmation',
    executionId: 'run',
    confirmationId: 'card-B',
    message: 'B',
    cardKind: 'danger',
  })
  assert.equal(second.runtime.status, 'awaiting-confirmation')
  assert.equal(second.runtime.awaitingConfirmationId, 'card-B')
  const answered = applyInteractionAnswerToSession(second)
  assert.equal(answered.runtime.status, 'running')
  assert.equal(answered.runtime.awaitingConfirmationId, null)
})

void test('a persisted wait without identity acquires one only from a fresh pending query', () => {
  const session = createSession({ id: 'task' })
  const old = {
    ...session,
    runtime: { ...session.runtime, status: 'awaiting-confirmation' as const },
  }
  assert.equal(old.runtime.awaitingConfirmationId, null)
  const restored = applyRestoredPendingInteraction(old, {
    kind: 'confirmation',
    executionId: 'run',
    confirmationId: 'card-B',
    message: 'current card',
    cardKind: 'choice',
  })
  assert.equal(restored.runtime.awaitingConfirmationId, 'card-B')
})

void test('answering clears both kinds of wait and puts the session back to running', () => {
  const waiting = applyRestoredPendingInteraction(createSession({ id: 'task' }), {
    kind: 'input',
    executionId: 'run',
    requestId: 'ask-1',
    question: '文件在哪？',
  })
  assert.equal(waiting.runtime.status, 'awaiting-input')
  const answered = applyInteractionAnswerToSession(waiting)
  assert.equal(answered.runtime.status, 'running')
  assert.equal(answered.isStreaming, true)
  assert.equal(answered.runtime.awaitingInputQuestion, null)
  assert.equal(answered.runtime.awaitingConfirmationId, null)
})
