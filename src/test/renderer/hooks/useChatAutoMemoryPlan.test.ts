/**
 * @test-meta
 * title: 聊天自动记忆计划
 * summary: 渲染层 · 钩子钩子：聊天自动记忆计划的状态流转、副作用与生命周期。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatMessage } from '@velaros/core/types'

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

function completedSessionWithTurns(
  turns: Array<[string, string]>,
  workspaceSourceRoot: Nullable<string> = null
) {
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
    workspaceSourceRoot,
  }
}

function completedSession(question: string, answer: string) {
  return completedSessionWithTurns([[question, answer]])
}

function completedProjectSessionWithTurns(turns: Array<[string, string]>) {
  return {
    ...completedSessionWithTurns(turns, '/work/velaros'),
    activeWorkspaceContextId: 'ctx-auto-memory',
  }
}

function completedMemoryGraphSessionWithTurns(turns: Array<[string, string]>) {
  return {
    ...completedProjectSessionWithTurns(turns),
    kind: 'memory' as const,
  }
}

test('buildAutoMemoryRequestPlan skips before the automatic memory window is full', () => {
  const plan = buildAutoMemoryRequestPlan(
    completedSession('记住我以后默认用中文回答', '好的，我会记住这个偏好。')
  )

  assert.equal(plan, null)
})

test('buildAutoMemoryRequestPlan ignores legacy session auto memory disable flags', () => {
  const session = {
    ...completedProjectSessionWithTurns([
      ['记录项目背景', '当前项目是 VelarOS。'],
      ['记录任务状态', '自动记忆正在重构。'],
      ['记录验证方式', '后续会运行 targeted tests。'],
      ['记录实现结论', '项目记忆应按工作区写入。'],
    ]),
    autoMemoryEnabled: false,
  }

  const plan = buildAutoMemoryRequestPlan(session)

  assert.notEqual(plan, null)
})

test('buildAutoMemoryRequestPlan skips when no project workspace is active', () => {
  const plan = buildAutoMemoryRequestPlan(
    completedSessionWithTurns([
      ['记录项目背景', '当前项目是 VelarOS。'],
      ['记录任务状态', '自动记忆正在重构。'],
      ['记录验证方式', '后续会运行 targeted tests。'],
      ['记录实现结论', '项目记忆应按工作区写入。'],
    ])
  )

  assert.equal(plan, null)
})

test('buildAutoMemoryRequestPlan skips memory graph chat sessions', () => {
  const plan = buildAutoMemoryRequestPlan(
    completedMemoryGraphSessionWithTurns([
      ['解释这个记忆节点', '这个节点来自项目记忆。'],
      ['继续分析关联节点', '关联节点描述了上下文预算。'],
      ['给出建议', '建议按项目作用域合并。'],
      ['总结一下', '这是记忆图谱内的局部问答，不应再次自动写入记忆。'],
    ])
  )

  assert.equal(plan, null)
})

test('buildAutoMemoryRequestPlan no longer uses content heuristics when a project workspace is active', () => {
  const plan = buildAutoMemoryRequestPlan(
    completedProjectSessionWithTurns([
      ['记录项目背景', '当前项目是 VelarOS。'],
      ['记录任务状态', '自动记忆正在重构。'],
      ['记录验证方式', '后续会运行 targeted tests。'],
      ['不要把这个临时测试写入记忆', '好的，服务层会做最终安全判定。'],
    ])
  )

  assert.ok(plan)
  assert.equal(plan.input.targetKind, 'project')
  assert.equal(plan.input.workspaceRoot, '/work/velaros')
})

test('buildAutoMemoryRequestPlan skips project updates before extraction window', () => {
  const plan = buildAutoMemoryRequestPlan(
    completedProjectSessionWithTurns([
      ['修复登录异常，检查 src/auth/session.ts', '定位到 session 初始化问题，执行 bun test 通过。'],
      ['修复设置页异常，检查 src/settings/page.tsx', '根因是状态未同步，已修复并验证通过。'],
      ['修复记忆页异常，检查 src/memory/page.tsx', '根因是空数组处理不完整，已补测试。'],
    ])
  )

  assert.equal(plan, null)
})

test('buildAutoMemoryRequestPlan builds a compact four-turn extraction window', () => {
  const plan = buildAutoMemoryRequestPlan(
    completedProjectSessionWithTurns([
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
  assert.equal(plan.key, 'session-auto-memory:ctx-auto-memory:user-1:assistant-4')
  assert.equal(plan.input.workspaceContextId, 'ctx-auto-memory')
  assert.equal(plan.input.trigger, 'model')
  assert.equal(plan.input.targetKind, 'project')
  assert.equal(plan.input.workspaceRoot, '/work/velaros')
  assert.equal(plan.input.conversationTurnCount, 4)
  assert.equal(plan.input.userMessageId, 'user-1')
  assert.equal(plan.input.assistantMessageId, 'assistant-4')
  assert.deepEqual(plan.input.sourceMessageIds, [
    'user-1',
    'assistant-1',
    'user-2',
    'assistant-2',
    'user-3',
    'assistant-3',
    'user-4',
    'assistant-4',
  ])
  assert.match(plan.input.question, /第 1 轮用户：\n修复登录异常/)
  assert.match(plan.input.question, /第 4 轮用户：\n修复工作台异常/)
  assert.match(plan.input.answer, /第 1 轮助手：\n定位到 session 初始化问题/)
  assert.match(plan.input.answer, /第 4 轮助手：\n根因是事件流状态没有复位/)
})

test('buildAutoMemoryRequestPlan scopes model memory jobs to the active workspace context', () => {
  const plan = buildAutoMemoryRequestPlan({
    ...completedProjectSessionWithTurns([
      ['修复 alpha 登录异常', '定位到 alpha session 初始化问题，执行 bun test 通过。'],
      ['修复 alpha 设置页异常', '根因是 alpha 状态未同步，已修复并验证通过。'],
      ['修复 alpha 记忆页异常', '根因是 alpha 空数组处理不完整，已补测试。'],
      ['总结 alpha 实现结论', 'alpha 项目记忆必须只写回 alpha 工作区上下文。'],
    ]),
    activeWorkspaceContextId: 'ctx-alpha',
  })

  assert.ok(plan)
  assert.equal(plan.input.workspaceContextId, 'ctx-alpha')
  assert.equal(plan.key, 'session-auto-memory:ctx-alpha:user-1:assistant-4')
})

test('buildAutoMemoryRequestPlan truncates long window turns before model request', () => {
  const longQuestion = `${'用户上下文'.repeat(300)}QUESTION_TAIL`
  const longAnswer = `${'助手回答'.repeat(500)}ANSWER_TAIL`
  const plan = buildAutoMemoryRequestPlan(
    completedProjectSessionWithTurns([
      [longQuestion, longAnswer],
      [longQuestion, longAnswer],
      [longQuestion, longAnswer],
      [longQuestion, longAnswer],
    ])
  )

  assert.ok(plan)
  assert.ok(plan.input.question.length < 4_500)
  assert.ok(plan.input.answer.length < 6_500)
  assert.doesNotMatch(plan.input.question, /QUESTION_TAIL/)
  assert.doesNotMatch(plan.input.answer, /ANSWER_TAIL/)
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
