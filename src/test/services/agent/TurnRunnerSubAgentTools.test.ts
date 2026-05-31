/**
 * @test-meta
 * title: TurnRunner 子 Agent 工具白名单
 * summary: dispatch_agent 不得出现在子 Agent 工具列表中。
 * area: services
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { TurnRunner } from '@velaros/agent-runtime'

test('TurnRunner excludes dispatch_agent from sub-agent tool allow list', () => {
  const runner = new TurnRunner({
    names: ['dispatch_agent', 'ws.read', 'web_search'],
    getDescriptor: () => ({ categoryId: 'general' }),
  } as any)

  const allowed = runner.getAllowedSubAgentTools()
  assert.ok(!allowed.includes('dispatch_agent'))
  assert.ok(allowed.includes('ws.read'))
})

test('TurnRunner excludes any role: control tool from sub-agent tool allow list', () => {
  const roles: Record<string, string> = {
    orchestrate_thing: 'control',
    'ws.read': 'inspect',
  }
  const runner = new TurnRunner({
    names: ['orchestrate_thing', 'ws.read'],
    getDescriptor: (name: string) => ({ categoryId: 'general', role: roles[name] }),
  } as any)

  const allowed = runner.getAllowedSubAgentTools()
  // 即便不叫 dispatch_agent，只要 role 为 control 也应被挡在子 Agent 外。
  assert.ok(!allowed.includes('orchestrate_thing'))
  assert.ok(allowed.includes('ws.read'))
})
