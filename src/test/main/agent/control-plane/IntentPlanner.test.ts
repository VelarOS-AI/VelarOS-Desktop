/**
 * @test-meta
 * title: Agent runtime intent planner
 * summary: 主进程 · 智能体：验证控制面从用户请求中提取保守 intent。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { agentIntentPlanner } from '@velaros/agent-runtime'

function user(content: string): ModelMessage {
  return { role: 'user', content }
}

test('planAgentIntent treats greetings and continuations as low complexity', () => {
  for (const text of ['你好', '继续', 'continue']) {
    const intent = agentIntentPlanner.plan({ messages: [user(text)] })

    assert.equal(intent.complexity, 'low')
    assert.equal(intent.confidence, 'low')
    assert.deepEqual(intent.domains, [])
    assert.equal(intent.requiresToolDiscovery, false)
  }
})

test('planAgentIntent requires workspace evidence for code reading', () => {
  const intent = agentIntentPlanner.plan({ messages: [user('去读代码，根据当前系统实现判断')] })

  assert.deepEqual(intent.domains, ['workspace'])
  assert.equal(intent.complexity, 'single-domain')
  assert.equal(intent.requiresEvidence, true)
  assert.equal(intent.requiresWorkspaceRead, true)
  assert.equal(intent.requiresToolDiscovery, true)
})

test('planAgentIntent requires mutation and verification for fixes', () => {
  const intent = agentIntentPlanner.plan({ messages: [user('修一下这个 bug，然后跑测试验证')] })

  assert.deepEqual(intent.domains, ['workspace'])
  assert.equal(intent.requiresMutation, true)
  assert.equal(intent.requiresVerification, true)
})

test('planAgentIntent requires discovery for uncertain capability requests', () => {
  const intent = agentIntentPlanner.plan({
    messages: [user('我不确定需要哪个工具，帮我处理这个复杂任务')],
  })

  assert.deepEqual(intent.domains, ['unknown'])
  assert.equal(intent.complexity, 'single-domain')
  assert.equal(intent.confidence, 'low')
  assert.equal(intent.requiresToolDiscovery, true)
})

test('planAgentIntent keeps concrete domains while marking uncertainty', () => {
  const intent = agentIntentPlanner.plan({
    messages: [user('我不确定怎么修这个复杂 bug，然后跑测试验证')],
  })

  assert.deepEqual(intent.domains, ['workspace', 'unknown'])
  assert.equal(intent.complexity, 'multi-domain')
  assert.equal(intent.confidence, 'low')
  assert.equal(intent.requiresMutation, true)
  assert.equal(intent.requiresVerification, true)
})

test('planAgentIntent marks browser and office request as multi-domain', () => {
  const intent = agentIntentPlanner.plan({
    messages: [user('打开 localhost:3000 检查页面，然后生成一个 PPT 保存到项目里')],
  })

  assert.deepEqual(intent.domains.sort(), ['browser', 'office', 'workspace'])
  assert.equal(intent.complexity, 'multi-domain')
  assert.equal(intent.requiresToolDiscovery, true)
})
