import { ConversationInteractionNotice } from '@velaros-ai/host-runtime/ConversationContracts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  packDesktopConversationMessages,
  restoreDesktopConversationMessageGroups,
} from '@shared/conversation/DesktopChatPersistenceAdapter'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'
import { expireStalePendingInteractions } from '@/utils/chat/chatSessionPendingInteraction.utils'

const notice = (payload: unknown) => ({
  type: 'notice' as const,
  kind: ConversationInteractionNotice,
  payload,
})

const pending = {
  id: 'ask-1',
  runId: 'run-1',
  kind: 'choice',
  message: '选哪个？',
  options: [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
  ],
  status: 'pending',
}

void test('interaction notices add one card to the run message and update it in place', () => {
  let session = createSession({ id: 's' })
  session = applyNoticeToSession(session, notice(pending))
  session = applyNoticeToSession(
    session,
    notice({ ...pending, status: 'answered', answer: { choices: ['b'] } })
  )
  const message = session.messages.find((item) => item.id === 'conversation:run:run-1')
  assert.equal(message?.blocks.length, 1)
  const [card] = message?.blocks ?? []
  assert.equal(card?.type, 'interaction')
  if (card?.type !== 'interaction') return
  assert.equal(card.status, 'answered')
  assert.deepEqual(card.answer, { choices: ['b'] })
  assert.equal('runId' in card, false)
})

void test('malformed interaction notices leave the session untouched', () => {
  const session = createSession({ id: 's' })
  for (const payload of [
    { ...pending, kind: 'wizard' },
    { ...pending, status: 'maybe' },
    { ...pending, message: 'x'.repeat(8001) },
    { ...pending, options: [{ id: 1, label: 'A' }] },
    { ...pending, options: [{ id: 'a', label: 'A', recommended: 'yes' }] },
    { ...pending, multiple: [] },
    { ...pending, allowText: 'yes' },
    { ...pending, operation: { label: 'Run', target: {} } },
    { ...pending, fields: [{ id: 'name', label: 'Name', kind: 'text', required: 'yes' }] },
    { ...pending, fields: [{ id: 'name', label: 'Name', kind: 'text', placeholder: 1 }] },
    { ...pending, answer: { choices: [{}] } },
    { ...pending, answer: { values: { name: {} } } },
    { ...pending, runId: undefined },
  ])
    assert.equal(applyNoticeToSession(session, notice(payload)), session)
})

void test('accepted live interaction cards round trip through persistence with the notice type', () => {
  const session = applyNoticeToSession(
    createSession({ id: 's' }),
    notice({
      ...pending,
      type: 'text',
      multiple: true,
      allowText: true,
      fields: [
        { id: 'name', label: 'Name', kind: 'text', required: true, placeholder: 'Enter a name' },
      ],
      operation: { label: 'Run', target: '/project' },
      status: 'answered',
      answer: { choices: ['b'], values: { name: 'A', count: 1, enabled: true, tags: ['tag'] } },
    })
  )
  assert.equal(session.messages[0]?.blocks[0]?.type, 'interaction')
  const packed = packDesktopConversationMessages(session.messages, [])
  assert.deepEqual(
    restoreDesktopConversationMessageGroups([packed.messages], packed.payloads)[0],
    session.messages
  )
})

void test('cards the main process no longer waits on expire; the one it waits on stays', () => {
  let session = createSession({ id: 's' })
  session = applyNoticeToSession(session, notice(pending))
  session = applyNoticeToSession(session, notice({ ...pending, id: 'ask-2' }))
  const reconciled = expireStalePendingInteractions(session, new Set(['ask-2']))
  const blocks = reconciled.messages.flatMap((message) => message.blocks)
  assert.deepEqual(
    blocks.map((block) => (block.type === 'interaction' ? [block.id, block.status] : null)),
    [
      ['ask-1', 'expired'],
      ['ask-2', 'pending'],
    ]
  )
  assert.equal(expireStalePendingInteractions(reconciled, new Set(['ask-2'])), reconciled)
})
