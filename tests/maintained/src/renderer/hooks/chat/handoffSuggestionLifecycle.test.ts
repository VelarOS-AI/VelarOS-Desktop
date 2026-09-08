import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ChatSessionHandoffSuggestionState } from '../../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import { buildHandoffContinuationPrompt, decideExplicitHandoffArm } from '../../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChat/handoffSuggestion.pure'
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

describe('current handoff intent', () => {
  test('current structured goals determine continuation without a stale free-form brief', () => {
    const prompt = buildHandoffContinuationPrompt({ context: 'Current goal: ship the parser', hasActiveGoal: true,
      brief: 'Old task: replace the UI', latestRequest: 'Keep the parser API stable', sourceSessionId: 'source' })
    assert.ok(prompt.includes('ship the parser'))
    assert.ok(prompt.includes('Keep the parser API stable'))
    assert.ok(!prompt.includes('replace the UI'))
  })

  test('ordinary task continuation preserves a sourced goal when the latest request only says continue', () => {
    const prompt = buildHandoffContinuationPrompt({ context: 'Evidence index: local-ref', hasActiveGoal: false,
      brief: 'Finish the parser migration and verify the exported API', latestRequest: 'Continue', sourceSessionId: 'source' })
    assert.ok(prompt.includes('Finish the parser migration'))
    assert.ok(prompt.includes('source session source'))
    assert.ok(prompt.includes('latest user revisions'))
    assert.ok(prompt.includes('Evidence index: local-ref'))
  })
})
