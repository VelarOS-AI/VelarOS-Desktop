import { describe, expect, it } from 'vitest'

import { findThinkingTranslationTarget } from '../src/hooks/chat/runtime/hooks/useChat/thinkingTranslationTarget.pure'
import type { ChatSession } from '../src/hooks/chat/runtime/models/chatTypes'

function createSession(id: string, messageId: string): ChatSession {
  return {
    id,
    messages: [
      {
        id: messageId,
        role: 'assistant',
        blocks: [
          {
            type: 'thinking',
            text: 'Reasoning in English.',
          },
        ],
        timestamp: 1,
      },
    ],
  } as ChatSession
}

describe('findThinkingTranslationTarget', () => {
  it('finds the owning scoped session instead of assuming the globally active session', () => {
    const globalSession = createSession('global-session', 'global-message')
    const workbenchSession = createSession('workbench-session', 'workbench-message')

    const target = findThinkingTranslationTarget(
      [globalSession, workbenchSession],
      'workbench-message',
      0
    )

    expect(target?.session).toBe(workbenchSession)
    expect(target?.block.text).toBe('Reasoning in English.')
  })

  it('rejects a block index that does not point to thinking content', () => {
    const session = createSession('session', 'message')

    expect(findThinkingTranslationTarget([session], 'message', 1)).toBeNull()
  })
})
