import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ConversationTextNotice } from '@shared/conversation/ConversationText'
import { ConversationThinkingNotice } from '@shared/conversation/ConversationThinking'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'

type Session = ReturnType<typeof createSession>

const think = (session: Session, text: string, turnId = 'turn-1', phase = 'update') =>
  applyNoticeToSession(session, {
    type: 'notice',
    kind: ConversationThinkingNotice,
    payload: {
      id: `conversation:thinking:run-1:${turnId}`,
      runId: 'run-1',
      turnId,
      phase,
      text,
    },
  })

const answer = (session: Session, text: string, turnId = 'turn-1') =>
  applyNoticeToSession(session, {
    type: 'notice',
    kind: ConversationTextNotice,
    payload: {
      id: `conversation:run-1:${turnId}`,
      runId: 'run-1',
      turnId,
      phase: 'accepted',
      text,
    },
  })

const blocks = (session: Session) =>
  session.messages.flatMap((message) =>
    message.blocks.map((block) =>
      block.type === 'thinking' || block.type === 'text'
        ? `${block.type}:${block.text}`
        : block.type
    )
  )

void test('each turn keeps one thinking block ahead of its text, replaced in place and idempotent on replay', () => {
  let session = think(createSession(), '先看')
  session = think(session, '先看目录')
  session = answer(session, '目录里有三个文件')
  session = think(session, '再读文件', 'turn-2')
  assert.equal(session.messages.length, 1)
  assert.deepEqual(blocks(session), [
    'thinking:先看目录',
    'text:目录里有三个文件',
    'thinking:再读文件',
  ])
  assert.deepEqual(think(session, '先看目录').messages, session.messages)
})

void test('a rejected turn withdraws its thinking and a longer thinking drops the stale translation', () => {
  const session = think(createSession(), 'draft')
  assert.equal(think(session, '', 'turn-1', 'rejected').messages.length, 0)
  const translated = {
    ...session,
    messages: session.messages.map((message) => ({
      ...message,
      blocks: message.blocks.map((block) =>
        block.type === 'thinking'
          ? { ...block, translatedText: '草稿', translatedLocale: 'zh-CN' as const }
          : block
      ),
    })),
  }
  assert.deepEqual(think(translated, 'draft').messages, translated.messages)
  const grown = think(translated, 'draft, then more').messages[0]?.blocks[0]
  assert.equal(grown?.type === 'thinking' && grown.translatedText, undefined)
})

void test('malformed thinking notices cannot modify conversation messages', () => {
  const session = createSession()
  for (const payload of [
    { id: 'unrelated', runId: 'run-1', turnId: 'turn-1', phase: 'update', text: 'bad' },
    { id: 'conversation:thinking:run-1:turn-1', phase: 'update', text: 'no run identity' },
    {
      id: 'conversation:thinking:run-1:turn-1',
      runId: 'run-1',
      turnId: 'turn-1',
      phase: 'done',
      text: 'x',
    },
    {
      id: 'conversation:thinking:run-1:turn-1',
      runId: 'run-1',
      turnId: 'turn-1',
      phase: 'update',
      text: 'x'.repeat(200_001),
    },
  ])
    assert.equal(
      applyNoticeToSession(session, { type: 'notice', kind: ConversationThinkingNotice, payload }),
      session
    )
})
