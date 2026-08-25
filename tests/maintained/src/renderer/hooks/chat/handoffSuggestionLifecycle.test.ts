import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ChatSessionHandoffSuggestionState } from '../../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import { decideExplicitHandoffArm } from '../../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChat/handoffSuggestion.pure'
import { enUSMessages } from '../../../../../../src/renderer/src/i18n/messages/en-US'
import { zhCNMessages } from '../../../../../../src/renderer/src/i18n/messages/zh-CN'

function handoffState(
  overrides: Partial<ChatSessionHandoffSuggestionState> = {}
): ChatSessionHandoffSuggestionState {
  return {
    status: 'idle',
    governanceEpoch: 0,
    snoozedAtEpoch: null,
    snoozedAtMessageCount: null,
    armedCardId: null,
    handedOffToFolderId: null,
    updatedAt: 0,
    ...overrides,
  }
}

describe('explicit handoff approval-card lifecycle', () => {
  test('arms only from an explicit idle request and reuses an existing card', () => {
    assert.equal(decideExplicitHandoffArm(handoffState(), false), 'arm')
    assert.equal(
      decideExplicitHandoffArm(
        handoffState({ status: 'armed', armedCardId: 'handoff-suggestion:session:1' }),
        true
      ),
      'reuse'
    )
  })

  test('honors rejection and completed handoff without rearming the session', () => {
    assert.equal(decideExplicitHandoffArm(handoffState({ status: 'snoozed' }), false), 'reject')
    assert.equal(decideExplicitHandoffArm(handoffState({ status: 'handed-off' }), false), 'reject')
  })

  test('uses only approve and reject action labels for the handoff card', () => {
    assert.equal(zhCNMessages.chat.handoffSuggestionApprove, '批准')
    assert.equal(zhCNMessages.chat.handoffSuggestionReject, '拒绝')
    assert.equal(enUSMessages.chat.handoffSuggestionApprove, 'Approve')
    assert.equal(enUSMessages.chat.handoffSuggestionReject, 'Reject')
  })
})
