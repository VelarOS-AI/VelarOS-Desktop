/**
 * @test-meta
 * title: 聊天自动记忆计划
 * summary: 渲染层 · 钩子钩子：聊天自动记忆计划的状态流转、副作用与生命周期。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatMessage } from '@shared/types'

import { buildAutoMemoryRequestPlan } from '../../../renderer/src/hooks/chat/runtime/hooks/useChat/pure'
import {
  createSession,
  makeTextBlock,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'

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

test('buildAutoMemoryRequestPlan skips when session auto memory is disabled', () => {
  const session = {
    ...completedSession('记住我以后默认用中文回答', '好的，我会记住这个偏好。'),
    autoMemoryEnabled: false,
  }

  const plan = buildAutoMemoryRequestPlan(session)

  assert.equal(plan, null)
})

test('buildAutoMemoryRequestPlan skips greetings even when assistant introduces itself', () => {
  const plan = buildAutoMemoryRequestPlan(
    completedSession('你好', '你好，我是 Codex，可以帮你写代码、运行命令、排查项目问题。')
  )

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

test('buildAutoMemoryRequestPlan skips medium project updates before extraction interval', () => {
  const plan = buildAutoMemoryRequestPlan(
    completedSessionWithTurns([
      ['修复登录异常，检查 src/auth/session.ts', '定位到 session 初始化问题，执行 bun test 通过。'],
      ['修复设置页异常，检查 src/settings/page.tsx', '根因是状态未同步，已修复并验证通过。'],
      ['修复记忆页异常，检查 src/memory/page.tsx', '根因是空数组处理不完整，已补测试。'],
    ])
  )

  assert.equal(plan, null)
})

test('buildAutoMemoryRequestPlan allows periodic project extraction at interval', () => {
  const plan = buildAutoMemoryRequestPlan(
    completedSessionWithTurns([
      ['修复登录异常，检查 src/auth/session.ts', '定位到 session 初始化问题，执行 bun test 通过。'],
      ['修复设置页异常，检查 src/settings/page.tsx', '根因是状态未同步，已修复并验证通过。'],
      ['修复记忆页异常，检查 src/memory/page.tsx', '根因是空数组处理不完整，已补测试。'],
      [
        '修复工作台异常，检查 src/workbench/page.tsx',
        '根因是事件流状态没有复位，已修复并验证通过。',
      ],
    ])
  )

  assert.ok(plan)
  assert.equal(plan.input.conversationTurnCount, 4)
  assert.equal(plan.input.userMessageId, 'user-4')
  assert.equal(plan.input.assistantMessageId, 'assistant-4')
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
