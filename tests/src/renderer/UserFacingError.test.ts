import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { readUserFacingErrorMessage, userFacingError } from '@shared/UserFacingError'

import { translateAppErrorMessage } from '../../../src/renderer/src/i18n/core/errorMessage'

void describe('user-facing error localization', () => {
  void test('keeps the technical message while translating its structured UI copy', () => {
    const error = userFacingError('VALIDATION', 'technical peer error', {
      key: 'errors.peer.deadlock',
      params: { sessionId: 'session-2' },
    })

    assert.equal(error.message, 'technical peer error')
    assert.deepEqual(readUserFacingErrorMessage(error), {
      key: 'errors.peer.deadlock',
      params: { sessionId: 'session-2' },
    })
    assert.equal(
      translateAppErrorMessage('zh-CN', error),
      '会话 session-2 正在等这个会话的回答，不能再把活交给它。'
    )
    assert.equal(
      translateAppErrorMessage('en-US', error),
      'Session session-2 is waiting for this session to answer, so it cannot take more work from it.'
    )
  })

  void test('falls back to the original message when no localized descriptor exists', () => {
    assert.equal(
      translateAppErrorMessage('en-US', new Error('fallback message')),
      'fallback message'
    )
  })
})
