import assert from 'node:assert/strict'
import { test } from 'node:test'

import { applyInteractionAnswerToSession } from '@/hooks/chat/state/session/chatExecutionActions'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import {
  applyRestoredPendingInteraction,
  isPendingConfirmationCurrent,
} from '@/utils/chat/chatSessionPendingInteraction.utils'

void test('restoring a new confirmation cannot upgrade a reply from the previous card', () => {
  const first = applyRestoredPendingInteraction(createSession({ id: 'task' }), {
    kind: 'confirmation',
    executionId: 'run',
    confirmationId: 'card-A',
    message: 'A',
    cardKind: 'confirm',
  })
  assert.equal(isPendingConfirmationCurrent(first, 'card-A'), true)
  const second = applyRestoredPendingInteraction(first, {
    kind: 'confirmation',
    executionId: 'run',
    confirmationId: 'card-B',
    message: 'B',
    cardKind: 'danger',
  })
  assert.equal(isPendingConfirmationCurrent(second, 'card-A'), false)
  assert.equal(isPendingConfirmationCurrent(second, 'card-B'), true)
  assert.equal(isPendingConfirmationCurrent(second), false)
  assert.equal(
    isPendingConfirmationCurrent(applyInteractionAnswerToSession(second), 'card-B'),
    false
  )
})

void test('a persisted wait without identity acquires one only from a fresh pending query', () => {
  const session = createSession({ id: 'task' })
  const old = {
    ...session,
    runtime: { ...session.runtime, status: 'awaiting-confirmation' as const },
  }
  assert.equal(isPendingConfirmationCurrent(old, 'card-B'), false)
  const restored = applyRestoredPendingInteraction(old, {
    kind: 'confirmation',
    executionId: 'run',
    confirmationId: 'card-B',
    message: 'current card',
    cardKind: 'choice',
  })
  assert.equal(isPendingConfirmationCurrent(restored), false)
  assert.equal(isPendingConfirmationCurrent(restored, 'card-B'), true)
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
