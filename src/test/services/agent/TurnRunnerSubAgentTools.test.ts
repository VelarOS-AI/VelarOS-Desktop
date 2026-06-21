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

test('TurnRunner excludes parent orchestration controls from sub-agent tools', () => {
  const roles: Record<string, string> = {
    create_goal: 'control',
    update_goal: 'control',
    update_plan: 'control',
    tool_map: 'control',
    workspace_roots: 'control',
    workspace_add_root: 'control',
    workspace_switch_root: 'control',
    request_confirmation: 'control',
    show_user_action_cards: 'control',
    switch_run_profile: 'control',
    read_background_job_output: 'control',
    wait_background_jobs: 'control',
    cancel_background_job: 'control',
    workspace_delegate: 'control',
    orchestrate_thing: 'control',
    'ws.read': 'inspect',
  }
  const runner = new TurnRunner({
    names: [
      'create_goal',
      'update_goal',
      'update_plan',
      'tool_map',
      'workspace_roots',
      'workspace_add_root',
      'workspace_switch_root',
      'request_confirmation',
      'show_user_action_cards',
      'switch_run_profile',
      'read_background_job_output',
      'wait_background_jobs',
      'cancel_background_job',
      'workspace_delegate',
      'orchestrate_thing',
      'ws.read',
    ],
    getDescriptor: (name: string) => ({ categoryId: 'general', role: roles[name] }),
  } as any)

  const allowed = runner.getAllowedSubAgentTools()
  // 子 Agent 保留 ToolOS/只读自救入口，但不能改父级 goal/plan、扩根目录、发用户卡片或切换父级运行档位。
  assert.ok(!allowed.includes('create_goal'))
  assert.ok(!allowed.includes('update_goal'))
  assert.ok(!allowed.includes('update_plan'))
  assert.ok(allowed.includes('tool_map'))
  assert.ok(allowed.includes('workspace_roots'))
  assert.ok(!allowed.includes('workspace_add_root'))
  assert.ok(!allowed.includes('workspace_switch_root'))
  assert.ok(!allowed.includes('request_confirmation'))
  assert.ok(!allowed.includes('show_user_action_cards'))
  assert.ok(!allowed.includes('switch_run_profile'))
  assert.ok(!allowed.includes('read_background_job_output'))
  assert.ok(!allowed.includes('wait_background_jobs'))
  assert.ok(!allowed.includes('cancel_background_job'))
  assert.ok(!allowed.includes('workspace_delegate'))
  assert.ok(!allowed.includes('orchestrate_thing'))
  assert.ok(allowed.includes('ws.read'))
})

test('default sub-agent categories do not expose memory or knowledge search by accident', () => {
  assert.ok(!SubAgentToolCategoriesByType.explore.includes('memory'))
  assert.ok(!SubAgentToolCategoriesByType.explore.includes('knowledge'))
  assert.ok(!SubAgentToolCategoriesByType.general.includes('memory'))
  assert.ok(!SubAgentToolCategoriesByType.general.includes('knowledge'))
})

test('sub-agent tool scope allows explicitly authorized memory management', () => {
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

  assert.deepEqual(scope.allowedTools, ['search_memories', 'ws.read'])
  assert.deepEqual(scope.allowedCategories, ['memory', 'workspace-inspect'])
})

test('sub-agent tool scope ignores explicitly authorized parent orchestration tools', () => {
  const scope = resolveSubAgentToolScope({
    delegation: {
      title: 'check files',
      objective: 'inspect files',
      targetRoleId: 'coder',
      authorizedToolCategories: [],
      expectedOutput: 'task-result',
      canDelegateFurther: false,
      delegatedByRoleId: 'architect',
    },
    authorizedToolNames: [
      'create_goal',
      'update_goal',
      'workspace_add_root',
      'show_user_action_cards',
      'switch_run_profile',
      'read_background_job_output',
      'wait_background_jobs',
      'cancel_background_job',
      'workspace_delegate',
      'ws.read',
    ],
    roleResolution: {
      allowedTools: [
        'create_goal',
        'update_goal',
        'workspace_add_root',
        'show_user_action_cards',
        'switch_run_profile',
        'read_background_job_output',
        'wait_background_jobs',
        'cancel_background_job',
        'workspace_delegate',
        'ws.read',
      ],
      enabledToolCategories: ['general', 'workspace-inspect'],
      label: 'Coder',
    },
    getToolNamesForCategories: () => [],
    getAllowedSubAgentTools: (tools = []) => tools,
    getToolCategoryId: (toolName) =>
      toolName === 'ws.read' ? 'workspace-inspect' : ('general' as any),
  })

  assert.deepEqual(scope.allowedTools, ['ws.read'])
  assert.deepEqual(scope.allowedCategories, ['workspace-inspect'])
})
