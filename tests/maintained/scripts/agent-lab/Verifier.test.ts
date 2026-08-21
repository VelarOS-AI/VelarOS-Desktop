import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { lastAssistantVisibleText } from '../../../../src/devtools/agent-lab/Verifier'

describe('Agent Lab verifier transcript projection', () => {
  test('keeps visible assistant text and excludes collapsible reasoning', () => {
    const transcript = [
      {
        id: 'user-1:text-0',
        messageId: 'user-1',
        role: 'user' as const,
        kind: 'text' as const,
        text: 'do the task',
      },
      {
        id: 'assistant-1:unknown-0',
        messageId: 'assistant-1',
        role: 'assistant' as const,
        kind: 'unknown' as const,
        text: 'I should call system__read.',
      },
      {
        id: 'assistant-1:text-1',
        messageId: 'assistant-1',
        role: 'assistant' as const,
        kind: 'text' as const,
        text: '已用 system:read 完成。',
      },
    ]

    assert.equal(lastAssistantVisibleText(transcript), '已用 system:read 完成。')
  })
})
