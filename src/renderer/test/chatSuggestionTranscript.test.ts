import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { ChatMessage } from '@velaros/core/types'

import { buildChatSuggestionTranscript } from '@/features/chat/hooks/chatSuggestionTranscript.pure'

function message(id: string, role: ChatMessage['role'], text: string): ChatMessage {
  return { id, role, timestamp: 1, blocks: [{ type: 'text', text }] }
}

void describe('buildChatSuggestionTranscript', () => {
  void it('keeps visible user and assistant text and drops tool-only content', () => {
    const transcript = buildChatSuggestionTranscript([
      message('u', 'user', 'Please fix it'),
      {
        id: 'a',
        role: 'assistant',
        timestamp: 2,
        blocks: [
          { type: 'thinking', text: 'private reasoning' },
          { type: 'text', text: 'Fixed and tested' },
        ],
      },
    ])

    assert.equal(transcript, 'User: Please fix it\n\nAssistant: Fixed and tested')
    assert.doesNotMatch(transcript, /private reasoning/)
  })

  void it('keeps the newest tail when the transcript is too long', () => {
    const transcript = buildChatSuggestionTranscript(
      [message('u', 'user', 'old text'), message('a', 'assistant', 'new result')],
      18
    )

    assert.equal(transcript, 'istant: new result')
  })
})
