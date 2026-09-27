import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ChatSuggestionItem } from '@velaros/ipc/protocol'

import { clearChatSuggestionItems } from '../../../../../src/renderer/src/features/chat/hooks/chatSuggestionState.pure'

void describe('chat suggestion state', () => {
  void test('clearing an empty list is referentially stable', () => {
    const empty: ChatSuggestionItem[] = []

    assert.equal(clearChatSuggestionItems(empty), empty)
  })

  void test('clearing populated suggestions produces an empty list', () => {
    const populated: ChatSuggestionItem[] = [
      {
        id: 'next',
        title: 'Next',
        prompt: 'Continue',
        reason: 'test',
        confidence: 1,
      },
    ]

    assert.deepEqual(clearChatSuggestionItems(populated), [])
  })
})
