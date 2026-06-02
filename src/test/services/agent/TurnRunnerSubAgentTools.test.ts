/**
 * @test-meta
 * title: TurnRunner 子 Agent 工具白名单
 * summary: dispatch_agent 不得出现在子 Agent 工具列表中。
 * area: services
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveSubAgentToolScope, TurnRunner } from '@velaros/agent-runtime'
import { SubAgentToolCategoriesByType } from '@velaros/core/constants/subAgent'

test('TurnRunner excludes dispatch_agent from sub-agent tool allow list', () => {
  const runner = new TurnRunner({
    names: ['dispatch_agent', 'ws.read', 'web_search'],
    getDescriptor: () => ({ categoryId: 'general' }),
  } as any)

  const allowed = runner.getAllowedSubAgentTools()
  assert.ok(!allowed.includes('dispatch_agent'))
  assert.ok(allowed.includes('ws.read'))
})

test('TurnRunner excludes control tools except parent capability requests', () => {
  const roles: Record<string, string> = {
    tool_map: 'control',
    workspace_roots: 'control',
    show_user_action_cards: 'control',
    switch_run_profile: 'control',
    switch_tool_surface_profile: 'control',
    orchestrate_thing: 'control',
    'ws.read': 'inspect',
  }
  const runner = new TurnRunner({
    names: [
      'tool_map',
      'workspace_roots',
      'show_user_action_cards',
      'switch_run_profile',
      'switch_tool_surface_profile',
      'orchestrate_thing',
      'ws.read',
    ],
    getDescriptor: (name: string) => ({ categoryId: 'general', role: roles[name] }),
  } as any)

  const allowed = runner.getAllowedSubAgentTools()
  // 子 Agent 可以使用 resident bootstrap/control 入口脱困，但不能拿到任意编排工具。
  assert.ok(allowed.includes('tool_map'))
  assert.ok(allowed.includes('workspace_roots'))
  assert.ok(allowed.includes('show_user_action_cards'))
  assert.ok(allowed.includes('switch_run_profile'))
  assert.ok(allowed.includes('switch_tool_surface_profile'))
  assert.ok(!allowed.includes('orchestrate_thing'))
  assert.ok(allowed.includes('ws.read'))
})

test('default sub-agent categories do not expose memory or knowledge search by accident', () => {
  assert.ok(!SubAgentToolCategoriesByType.explore.includes('memory'))
  assert.ok(!SubAgentToolCategoriesByType.explore.includes('knowledge'))
  assert.ok(!SubAgentToolCategoriesByType.general.includes('memory'))
  assert.ok(!SubAgentToolCategoriesByType.general.includes('knowledge'))
})

test('sub-agent tool scope blocks memory even when a parent tries to authorize it', () => {
  const toolCategories: Record<string, string> = {
    search_memories: 'memory',
    'ws.read': 'workspace-inspect',
  }
  const scope = resolveSubAgentToolScope({
    delegation: {
      title: 'memory check',
      objective: 'read memory and workspace',
      targetRoleId: 'coder',
      authorizedToolCategories: ['memory', 'workspace-inspect'],
      expectedOutput: 'task-result',
      canDelegateFurther: false,
      delegatedByRoleId: 'architect',
    },
    roleResolution: {
      allowedTools: ['search_memories', 'ws.read', 'tool_map'],
      enabledToolCategories: ['memory', 'workspace-inspect'],
      label: 'Coder',
    },
    getToolNamesForCategories: (categories) =>
      categories.flatMap((category) => {
        if (category === 'memory') return ['search_memories']
        if (category === 'workspace-inspect') return ['ws.read']
        return []
      }),
    getAllowedSubAgentTools: (tools = []) => tools,
    getToolCategoryId: (toolName) => (toolCategories[toolName] as any) ?? null,
  })

  assert.deepEqual(scope.allowedTools, ['ws.read'])
  assert.deepEqual(scope.allowedCategories, ['workspace-inspect'])
})
