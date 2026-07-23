import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { canClaimChatDraftInsertion } from '../../../../../../apps/desktop/src/renderer/src/utils/chat/chatDraftInsertion.utils'

function createTarget(input: {
  connected?: boolean
  disabled?: boolean
  rectCount?: number
}): Pick<HTMLTextAreaElement, 'disabled' | 'getClientRects' | 'isConnected'> {
  return {
    disabled: input.disabled ?? false,
    isConnected: input.connected ?? true,
    getClientRects: () => ({ length: input.rectCount ?? 1 }) as DOMRectList,
  }
}

void describe('chat draft insertion target', () => {
  void test('lets only the visible editable composer claim a global draft', () => {
    assert.equal(canClaimChatDraftInsertion(createTarget({})), true)
    assert.equal(canClaimChatDraftInsertion(createTarget({ connected: false })), false)
    assert.equal(canClaimChatDraftInsertion(createTarget({ disabled: true })), false)
    assert.equal(canClaimChatDraftInsertion(createTarget({ rectCount: 0 })), false)
  })
})
