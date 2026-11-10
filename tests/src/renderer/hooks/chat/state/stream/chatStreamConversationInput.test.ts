import { expect, test } from 'bun:test'

import { ConversationInputNotice } from '@shared/conversation/ConversationInput'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'

test('durable Team task input replays once with Leader attribution before assistant output', () => {
  const session = createSession({
    folderId: null,
    personId: 'a8d73829-cb2b-42c9-afcf-d6917ad16e94',
  })
  const input = {
    type: 'notice' as const,
    kind: ConversationInputNotice,
    payload: {
      id: 'task-input',
      text: 'Produce the requested artifact',
      timestamp: session.createdAt + 1,
      origin: { teamId: 'team', personId: 'leader', sessionId: 'leader-session', title: 'Leader' },
    },
  }
  const restored = applyNoticeToSession(session, input)
  expect(restored.messages).toHaveLength(1)
  expect(restored.messages[0]).toMatchObject({
    id: 'task-input',
    role: 'user',
    conversationKind: 'turn-input',
    teamOrigin: input.payload.origin,
    serialized: { messageId: 'task-input', textBlocks: ['Produce the requested artifact'] },
  })
  expect(applyNoticeToSession(restored, input)).toBe(restored)
})
