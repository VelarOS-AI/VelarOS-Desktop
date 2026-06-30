/**
 * @test-meta
 * title: 工具空间启动调度
 * summary: 主进程 · 智能体：验证 ContextOS 工具空间的首轮预加载、侦察和去重策略。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import {
  markToolSpaceBootstrapDiscoverySatisfied,
  planToolSpaceBootstrap,
  type ToolSpaceBootstrapState,
} from '@velaros/agent-runtime'

function userMessage(text: string): ModelMessage {
  return { role: 'user', content: text }
}

function plannerInput(
  text: string,
  overrides: Partial<Parameters<typeof planToolSpaceBootstrap>[0]> = {}
): Parameters<typeof planToolSpaceBootstrap>[0] {
  return {
    messages: [userMessage(text)],
    currentVisibleToolNames: ['tool_map', 'tool_replace'],
    enabledToolCategories: ['general'],
    allowedToolCategories: [
      'general',
      'workspace-inspect',
      'workspace-edit',
      'workspace-execute',
      'browser',
      'office',
      'web',
      'knowledge',
      'memory',
    ],
    hasWorkspaceRoot: true,
    turn: 1,
    ...overrides,
  }
}

test('planToolSpaceBootstrap ignores greetings and low-signal chat', () => {
  for (const text of ['你好', '继续', 'continue']) {
    const result = planToolSpaceBootstrap(plannerInput(text))

    assert.equal(result.decision.kind, 'none')
    assert.deepEqual(result.pageInCategories, [])
    assert.equal(result.forcedToolChoice, null)
  }
})

test('planToolSpaceBootstrap preloads workspace inspection for code-reading requests', () => {
  const result = planToolSpaceBootstrap(
    plannerInput('去读代码，根据当前系统实现判断这个问题')
  )

  // 单一具体类别意图（workspace-inspect）走静默预载，不再强制先调 tool_map。
  assert.equal(result.decision.kind, 'preload')
  assert.deepEqual(result.pageInCategories, ['workspace-inspect'])
  assert.equal(result.forcedToolChoice, null)
  assert.equal(result.internalReminder, null)
})

test('planToolSpaceBootstrap adds edit and execute categories for implementation requests', () => {
  const result = planToolSpaceBootstrap(plannerInput('修一下这个 bug，然后跑测试验证'))

  // 仍是单一 workspace 域 → 预载 inspect/edit/execute，但不强制发现。
  assert.equal(result.decision.kind, 'preload')
  assert.deepEqual(result.pageInCategories.sort(), [
    'workspace-edit',
    'workspace-execute',
    'workspace-inspect',
  ])
  assert.equal(result.forcedToolChoice, null)
})

test('planToolSpaceBootstrap preloads execute tools for mutation requests that require verification', () => {
  const result = planToolSpaceBootstrap(plannerInput('修一下这个 bug'))

  assert.deepEqual(result.pageInCategories.sort(), [
    'workspace-edit',
    'workspace-execute',
    'workspace-inspect',
  ])
})

test('planToolSpaceBootstrap forces global discovery for uncertain capability requests', () => {
  const result = planToolSpaceBootstrap(
    plannerInput('我不确定需要哪个工具，帮我处理这个复杂任务')
  )

  assert.equal(result.decision.kind, 'discover')
  assert.deepEqual(result.pageInCategories, [])
  assert.equal(result.forcedToolChoice?.toolName, 'tool_map')
  assert.match(result.internalReminder ?? '', /tool_map/)
})

test('planToolSpaceBootstrap points discovery at current tool_map filters', () => {
  const result = planToolSpaceBootstrap(
    plannerInput('需要浏览器截图并生成 PPT')
  )

  assert.equal(result.forcedToolChoice?.toolName, 'tool_map')
  assert.match(result.internalReminder ?? '', /op="find"|op="map"/)
  assert.match(result.internalReminder ?? '', /domainIds|toolOsStates|categoryIds/)
  assert.doesNotMatch(result.internalReminder ?? '', /availability/)
})

test('planToolSpaceBootstrap does not duplicate the raw user message in hidden reminders', () => {
  // 用模糊意图触发强制发现，才会产出 internalReminder，用以验证不回灌原文。
  const userText = '我不确定用什么工具：分析这份报告并修复 sys_note 拼接 bug，然后跑测试验证'
  const result = planToolSpaceBootstrap(plannerInput(userText))

  assert.equal(result.forcedToolChoice?.toolName, 'tool_map')
  assert.doesNotMatch(result.internalReminder ?? '', new RegExp(userText))
})

test('planToolSpaceBootstrap uses global map while preloading concrete uncertain workspace requests', () => {
  const result = planToolSpaceBootstrap(
    plannerInput('我不确定怎么修这个复杂 bug，然后跑测试验证')
  )

  assert.equal(result.decision.kind, 'discover')
  assert.deepEqual(result.pageInCategories.sort(), [
    'workspace-edit',
    'workspace-execute',
    'workspace-inspect',
  ])
  assert.equal(result.forcedToolChoice?.toolName, 'tool_map')
  assert.match(result.internalReminder ?? '', /跨域|多能力/)
})

test('planToolSpaceBootstrap uses global map for complex multi-domain requests', () => {
  const result = planToolSpaceBootstrap(
    plannerInput('打开 localhost:3000 检查页面，然后生成一个 PPT 保存到项目里')
  )

  assert.equal(result.decision.kind, 'discover')
  assert.equal(result.forcedToolChoice?.toolName, 'tool_map')
  assert.deepEqual(result.pageInCategories.sort(), [
    'workspace-edit',
    'workspace-execute',
    'workspace-inspect',
  ])
  assert.match(result.internalReminder ?? '', /跨域/)
})

test('planToolSpaceBootstrap suppresses repeated forced discovery for the same intent', () => {
  const state: ToolSpaceBootstrapState = {
    lastDecisionFingerprint: 'discover:tool_map:去读代码',
    forcedDiscoveryCount: 2,
  }
  const result = planToolSpaceBootstrap(
    plannerInput('去读代码', {
      state,
    })
  )

  assert.equal(result.decision.kind, 'preload')
  assert.equal(result.forcedToolChoice, null)
  assert.deepEqual(result.nextState.forcedDiscoveryCount, 2)
})

test('planToolSpaceBootstrap does not preload categories outside the role boundary', () => {
  const result = planToolSpaceBootstrap(
    plannerInput('修一下这个 bug，然后跑测试验证', {
      allowedToolCategories: ['general', 'workspace-inspect'],
    })
  )

  assert.deepEqual(result.pageInCategories, ['workspace-inspect'])
  assert.equal(result.decision.kind, 'preload')
})

test('markToolSpaceBootstrapDiscoverySatisfied suppresses the next same forced discovery', () => {
  // 用模糊意图触发强制发现，再验证 mark 后同一指纹被抑制。
  const intent = '我不确定用什么工具处理这个复杂任务'
  const first = planToolSpaceBootstrap(plannerInput(intent))
  const satisfied = markToolSpaceBootstrapDiscoverySatisfied(first.nextState)
  const second = planToolSpaceBootstrap(
    plannerInput(intent, {
      state: satisfied,
    })
  )

  assert.equal(first.forcedToolChoice?.toolName, 'tool_map')
  assert.equal(second.forcedToolChoice, null)
})
