import {
  ConversationAgentNotice,
  type ConversationAgentProjection,
} from '@velaros-ai/host-runtime/ConversationContracts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { workerThreadConversation } from '@/components/chat/conversation/worker-threads/workerThreadConversation.pure'
import { getWorkerThreadSummaryText } from '@/components/chat/conversation/worker-threads/workerThreadPresentation.pure'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { serializeSessionForDiskSnapshot } from '@/hooks/chat/state/session/chatSessionPersistence'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'
import type { MessageKey } from '@/i18n/messages/index'
import { projectConversationWorkerThreadForUi } from '@/runtime/conversation/projectProductConversationForUi'

import { restoreChatSessionSnapshot } from '../../../../../fixtures/chatSessionSnapshot'

const t = (key: MessageKey): string => key
const priorActivity: ConversationAgentProjection['activity'] = [
  {
    kind: 'conversation-text',
    payload: {
      id: 'conversation:old:turn',
      runId: 'old',
      turnId: 'turn',
      phase: 'accepted',
      text: '合并与独立复核已完成，可开始制作。',
    },
  },
]
const previous: ConversationAgentProjection = {
  id: 'conversation:agent:old:atlas:0',
  agentId: 'atlas',
  anchorId: null,
  task: '合并与独立复核',
  profile: 'general',
  phase: 'synthesizing',
  status: 'completed',
  answer: '合并与独立复核已完成，可开始制作。',
  error: null,
  activity: priorActivity,
  startedAt: 10,
  updatedAt: 15,
}
const next: ConversationAgentProjection = {
  ...previous,
  id: 'conversation:agent:new:atlas:0',
  task: '制作Excel评审工作簿',
  status: 'running',
  phase: 'requesting-model',
  answer: '',
  startedAt: 20,
  updatedAt: 20,
}

function apply(
  session: ReturnType<typeof createSession>,
  payload: ConversationAgentProjection
): ReturnType<typeof createSession> {
  return applyNoticeToSession(session, { type: 'notice', kind: ConversationAgentNotice, payload })
}

void test('reusing an agent retains history but a new activation never shows the previous completion as live progress', () => {
  let session = apply(createSession(), previous)
  session = apply(session, next)
  const old = session.workerThreads[0]!
  const active = session.workerThreads[1]!
  assert.equal(active.agentName, old.agentName)
  assert.equal(active.title, '制作Excel评审工作簿')
  assert.equal(active.messages[0]?.timestamp, 10)
  const detail = workerThreadConversation(
    session.id,
    projectConversationWorkerThreadForUi(active),
    t
  )
  assert.equal(detail.streamingAssistantMessageId, undefined)
  assert.equal(detail.hasStreamingThinkingBlock, false)
  assert.deepEqual(detail.messageRunMarkers, [])
  assert.equal(detail.messages.at(-1)?.id, `${active.threadId}:coordinator`)
  assert.equal(detail.messages[0]?.timestamp, previous.startedAt)
  assert.equal(
    getWorkerThreadSummaryText(projectConversationWorkerThreadForUi(old), t),
    previous.answer
  )
  assert.equal(
    getWorkerThreadSummaryText(projectConversationWorkerThreadForUi(active), t),
    'status.phaseRequestingModel'
  )
  assert.equal(
    getWorkerThreadSummaryText(
      projectConversationWorkerThreadForUi({
        ...active,
        output: previous.answer,
      }),
      t
    ),
    'status.phaseRequestingModel'
  )

  session = apply(session, {
    ...next,
    activity: [
      ...priorActivity,
      {
        kind: 'conversation-text',
        payload: {
          id: 'conversation:new:turn',
          runId: 'new',
          turnId: 'turn',
          phase: 'preview',
          text: '正在整理评分公式。',
        },
      },
    ],
  })
  assert.equal(
    getWorkerThreadSummaryText(projectConversationWorkerThreadForUi(session.workerThreads[1]!), t),
    '正在整理评分公式。'
  )
  assert.equal(
    getWorkerThreadSummaryText(projectConversationWorkerThreadForUi(session.workerThreads[0]!), t),
    previous.answer
  )
  const current = workerThreadConversation(
    session.id,
    projectConversationWorkerThreadForUi(session.workerThreads[1]!),
    t
  )
  assert.equal(current.streamingAssistantMessageId, current.messages.at(-1)?.id)
  assert.equal(current.messages.at(-1)?.timestamp, next.startedAt)
  assert.equal(current.messages[1]?.id, `${active.threadId}:coordinator`)
})

void test('restored previous activations stay out of the live summary until new reasoning arrives', () => {
  const restored = restoreChatSessionSnapshot(
    serializeSessionForDiskSnapshot(
      apply(createSession({ personId: '161b34e3-8fd1-4d55-b353-b2b8369e378f' }), previous)
    )
  )
  const session = apply(restored, next)
  const active = session.workerThreads[1]!
  assert.equal(active.messages[0]?.timestamp, previous.startedAt)
  assert.equal(
    getWorkerThreadSummaryText(projectConversationWorkerThreadForUi(active), t),
    'status.phaseRequestingModel'
  )
  assert.equal(
    getWorkerThreadSummaryText(
      projectConversationWorkerThreadForUi({
        ...active,
        messages: [
          ...active.messages,
          {
            id: 'new-reasoning',
            role: 'assistant',
            timestamp: next.startedAt,
            blocks: [{ type: 'thinking', text: '检查工作簿公式之间的依赖。' }],
          },
        ],
      }),
      t
    ),
    'chat.workerThreadThinking'
  )
})
