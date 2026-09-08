import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createSession } from '@hooks/chat/state/session/chatSessionFactories'
import { applyConfirmationResolveToSession } from '@hooks/chat/state/session/chatExecutionActions'
import {
  applyRestoredPendingInteraction,
  isPendingConfirmationCurrent,
} from '@utils/chat/chatSessionPendingInteraction.utils'

void test('restoring a new confirmation cannot upgrade a reply from the previous card', () => {
  const first = applyRestoredPendingInteraction(createSession({ id: 'task' }), {
    kind: 'confirmation',
    executionId: 'run',
    confirmationId: 'card-A',
    message: 'A',
  })
  assert.equal(isPendingConfirmationCurrent(first, 'card-A'), true)
  const second = applyRestoredPendingInteraction(first, {
    kind: 'confirmation',
    executionId: 'run',
    confirmationId: 'card-B',
    message: 'B',
  })
  assert.equal(isPendingConfirmationCurrent(second, 'card-A'), false)
  assert.equal(isPendingConfirmationCurrent(second, 'card-B'), true)
  assert.equal(isPendingConfirmationCurrent(second), false)
  assert.equal(
    isPendingConfirmationCurrent(applyConfirmationResolveToSession(second), 'card-B'),
    false
  )
})

void test('a persisted legacy card acquires identity only from a fresh pending query', () => {
  const old = applyRestoredPendingInteraction(createSession({ id: 'task' }), {
    kind: 'confirmation',
    executionId: 'run',
    message: 'legacy card',
  })
  assert.equal(isPendingConfirmationCurrent(old, 'card-B'), false)
  const restored = applyRestoredPendingInteraction(old, {
    kind: 'confirmation',
    executionId: 'run',
    confirmationId: 'card-B',
    message: 'current card',
  })
  assert.equal(isPendingConfirmationCurrent(restored), false)
  assert.equal(isPendingConfirmationCurrent(restored, 'card-B'), true)
})
