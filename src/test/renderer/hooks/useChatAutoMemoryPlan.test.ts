import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatMessage } from '@shared/types'

import { buildAutoMemoryRequestPlan } from '../../../renderer/src/hooks/chat/runtime/hooks/useChat/pure'
import { createSession, makeTextBlock } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'

function userMessage(id: string, text: string): ChatMessage {
  return {
    id,
    role: 'user',
    blocks: [makeTextBlock(text)],
    timestamp: 1,
  }
}

function assistantMessage(id: string, text: string): ChatMessage {
  return {
    id,
    role: 'assistant',
    blocks: [makeTextBlock(text)],
    timestamp: 2,
  }
}

function completedSessionWithTurns(turns: Array<[string, string]>) {
  const session = createSession('session-auto-memory', 1)
  const messages: ChatMessage[] = []
  const messageRunMarkers: ReturnType<typeof createSession>['messageRunMarkers'] = []

  turns.forEach(([question, answer], index) => {
    const turnNumber = index + 1
    const user = userMessage(`user-${turnNumber}`, question)
    const assistant = assistantMessage(`assistant-${turnNumber}`, answer)
    messages.push(user, assistant)
    messageRunMarkers.push({
      messageId: assistant.id,
      status: 'completed' as const,
      detail: null,
      turnCount: turnNumber,
      turnKind: 'totalTurns' as const,
      timestamp: turnNumber * 3,
    })
  })

  return {
    ...session,
    messages,
    messageRunMarkers,
    runtime: {
      ...session.runtime,
      status: 'completed' as const,
      lastRunFinishedAt: 4,
    },
  }
}

function completedSession(question: string, answer: string) {
  return completedSessionWithTurns([[question, answer]])
}

test('buildAutoMemoryRequestPlan skips short low-value greetings', () => {
  const plan = buildAutoMemoryRequestPlan(completedSession('你好', '你好！有什么我可以帮你的吗？'))

  assert.equal(plan, null)
})

test('buildAutoMemoryRequestPlan allows short explicit memory signals', () => {
  const plan = buildAutoMemoryRequestPlan(
    completedSession('记住我以后默认用中文回答', '好的，我会记住这个偏好。')
  )

  assert.ok(plan)
  assert.equal(plan.input.trigger, 'model')
  assert.equal(plan.input.userMessageId, 'user-1')
  assert.equal(plan.input.assistantMessageId, 'assistant-1')
  assert.equal(plan.input.conversationTurnCount, 1)
})

test('buildAutoMemoryRequestPlan allows short non-coding task decisions', () => {
  const plan = buildAutoMemoryRequestPlan(
    completedSession(
      '会议结论：以后客户周报默认用表格列出风险、负责人和截止时间。',
      '好的，这个周报格式约定后续可以复用。'
    )
  )

  assert.ok(plan)
  assert.equal(plan.input.conversationTurnCount, 1)
})

test('buildAutoMemoryRequestPlan skips explicit no-memory requests', () => {
  const plan = buildAutoMemoryRequestPlan(
    completedSession('不要把这个临时测试写入记忆', '好的，不会保存这次临时测试。')
  )

  assert.equal(plan, null)
})

test('buildAutoMemoryRequestPlan uses completed QA turns instead of raw message count', () => {
  const plan = buildAutoMemoryRequestPlan(
    completedSessionWithTurns([
      ['你好', '你好！有什么可以帮你？'],
      ['谢谢', '不客气。'],
      ['好的', '收到。'],
      ['hi', 'Hello! How can I help?'],
      ['在吗', '在的。'],
      ['你好', '你好！有什么我可以帮你的吗？'],
    ])
  )

  assert.equal(plan, null)
})
