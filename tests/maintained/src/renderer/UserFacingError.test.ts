import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  readUserFacingErrorMessage,
  userFacingError,
} from '@shared/errors/UserFacingError'

import { translateAppErrorMessage } from '../../../../src/renderer/src/i18n/core/errorMessage'

void describe('user-facing error localization', () => {
  void test('keeps the technical message while translating its structured UI copy', () => {
    const error = userFacingError('CONFLICT', 'technical mod error', {
      key: 'errors.mod.bundledCannotToggle',
      params: { id: 'agent-engines' },
    })

    assert.equal(error.message, 'technical mod error')
    assert.deepEqual(readUserFacingErrorMessage(error), {
      key: 'errors.mod.bundledCannotToggle',
      params: { id: 'agent-engines' },
    })
    assert.equal(
      translateAppErrorMessage('zh-CN', error),
      '内置基础 Mod「agent-engines」不支持启用或停用。'
    )
    assert.equal(
      translateAppErrorMessage('en-US', error),
      'Built-in core mod "agent-engines" cannot be enabled or disabled.'
    )
  })

  void test('falls back to the original message when no localized descriptor exists', () => {
    assert.equal(translateAppErrorMessage('en-US', new Error('fallback message')), 'fallback message')
  })
})
