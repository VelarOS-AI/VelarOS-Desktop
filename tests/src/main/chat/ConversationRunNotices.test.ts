import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { GoalState } from '@velaros-ai/velaros/contracts'

import {
  conversationDone,
  stalledMessage,
  terminalStatusMessage,
  throttledMessage,
  usageTelemetryFromProvider,
} from '@main/domain/rules/ConversationRules'

void test('ended runs without a failure explain the last failed completion check by its reason code', () => {
  assert.match(
    terminalStatusMessage('failed', 'zh-CN', 'GOAL_ACTIVE: 目标仍在推进，请继续执行'),
    /目标还没有记成完成/
  )
  assert.match(terminalStatusMessage('failed', 'en-US', 'STALE_VIEW'), /changed before/)
  assert.match(terminalStatusMessage('needs_reconcile'), /下一条消息开始前会先核对/)
  // 认不出的原因码按终态说，写给模型的说明不外露
  const unknown = terminalStatusMessage('failed', 'zh-CN', 'SOMETHING_NEW: 请重试')
  assert.equal(unknown, terminalStatusMessage('failed'))
  assert.doesNotMatch(unknown, /SOMETHING_NEW|请重试/)
})

void test('rate waits round up to whole minutes and stalls say how to continue, in the run locale', () => {
  assert.equal(throttledMessage(20), '已到每小时的模型用量上限，约 1 分钟后自动继续。')
  assert.match(throttledMessage(125_000, 'en-US'), /about 3 min/)
  assert.match(stalledMessage(9), /连续 9 步没有进展/)
  assert.match(stalledMessage(9, 'en-US'), /Reply with anything/)
})

void test('usage telemetry carries the cache reads and writes only when the provider reported them', () => {
  const context = { turn: 2, model: 'openai/gpt-5.5', timestamp: 7 }
  const cached = usageTelemetryFromProvider(
    { inputTokens: 900, outputTokens: 20, cacheReadTokens: 600, cacheWriteTokens: 100 },
    context
  )
  assert.equal(cached.inputTokens, 900)
  assert.equal(cached.totalTokens, 920)
  assert.equal(cached.cacheReadInputTokens, 600)
  assert.equal(cached.cacheWriteInputTokens, 100)
  // 没报告缓存就不带这两个数，费用估算不会把「没报告」当成零
  const plain = usageTelemetryFromProvider({ inputTokens: 900, outputTokens: 20 }, context)
  assert.equal('cacheReadInputTokens' in plain, false)
  assert.equal('cacheWriteInputTokens' in plain, false)
})

void test('a completed run reports a passed domain check and the goal it changed, nothing else', () => {
  const goal = (status: GoalState['status'], updatedAt: number): GoalState => ({
    id: 'goal',
    revision: 3,
    objective: '把测试跑通',
    status,
    reason: '',
    createdAt: 1,
    updatedAt,
  })
  // 没配领域验收器时每次完成都是未验证交付：不挂「尚未验证」
  assert.deepEqual(conversationDone({ verified: false, goal: null, startedAt: 100 }), {
    kind: 'done',
  })
  assert.deepEqual(conversationDone({ verified: true, goal: null, startedAt: 100 }), {
    kind: 'done',
    verification: { status: 'passed' },
  })
  // 这次运行完成了目标：带上 complete，界面据此给出目标完成摘要
  assert.deepEqual(
    conversationDone({ verified: false, goal: goal('complete', 150), startedAt: 100 }),
    {
      kind: 'done',
      goalStatus: 'complete',
    }
  )
  // 早先完成的目标不算这次运行的，普通回复不再重复目标完成摘要
  assert.deepEqual(
    conversationDone({ verified: false, goal: goal('complete', 50), startedAt: 100 }),
    {
      kind: 'done',
    }
  )
})
