import { serializeSessionForDiskSnapshot } from '@/hooks/chat/state/session/chatSessionPersistence'
import {
  ConversationActivityNotice,
  ConversationTextNotice,
  ConversationThinkingNotice,
} from '@velaros-ai/host-runtime/ConversationContracts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  applyOptimisticUserMessageToSession,
  applySendStartToSession,
} from '@/hooks/chat/state/session/chatExecutionActions'
import { applyStreamStateToSession } from '@/hooks/chat/state/stream/chatStreamRuntimeState'
import { projectConversationRuntimeForUi } from '@/runtime/conversation/projectProductConversationForUi'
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

void test('a rejected turn withdraws its thinking', () => {
  const session = think(createSession(), 'draft')
  assert.equal(think(session, '', 'turn-1', 'rejected').messages.length, 0)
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

void test('the centered opening indicator spans optimistic send, preflight and handoff without flashing main progress', () => {
  let session = applyOptimisticUserMessageToSession(createSession(), {
    id: 'opening',
    role: 'user',
    timestamp: 1,
    blocks: [{ type: 'text', text: '整理图片' }],
  })
  const activity = () => projectConversationRuntimeForUi(session.runtime).taskActivity
  assert.equal(activity(), 'orient')
  session = applySendStartToSession(session, '整理图片')
  assert.equal(activity(), 'orient')
  session = applyStreamStateToSession(session, { kind: 'phase', teamPhase: 'preparing' }).session
  assert.equal(activity(), 'orient')
  for (const state of ['orient', 'preparing-tools', null]) {
    session = applyNoticeToSession(session, {
      type: 'notice',
      kind: ConversationActivityNotice,
      payload: { activity: state },
    })
    assert.equal(activity(), state ?? 'orient')
  }
  session = applyStreamStateToSession(session, { kind: 'turn-start', turn: 1 }).session
  assert.equal(activity(), null)
})

void test('task activity stays local to the live session and never creates a transcript entry', () => {
  const session = createSession()
  const apply = (current: Session, activity: unknown) =>
    applyNoticeToSession(current, {
      type: 'notice',
      kind: ConversationActivityNotice,
      payload: { activity },
    })
  const planning = apply(session, 'orient')
  assert.equal(planning.runtime.taskActivity, 'orient')
  assert.equal(apply(planning, 'orient'), planning)
  assert.equal(apply(planning, 'raw model output'), planning)
  const preparing = apply(planning, 'preparing-tools')
  assert.equal(preparing.runtime.taskActivity, 'preparing-tools')
  assert.equal(preparing.messages, session.messages)
  assert.equal(preparing.workerThreads, session.workerThreads)
  assert.doesNotMatch(JSON.stringify(serializeSessionForDiskSnapshot(preparing)), /"taskActivity"/u)
  assert.equal(apply(preparing, null).runtime.taskActivity, null)
})
