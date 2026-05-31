/**
 * @test-meta
 * title: 运行配置档
 * summary: 主进程 · 智能体：验证运行配置档的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  applyRunProfileToolExposure,
  resolveRunProfileForRuntime,
  RunProfileDefinitions,
} from '@velaros/agent-runtime'
import { isRunProfileExperimentalFeatureAllowed } from '@velaros/core/constants/runProfiles'
import type { ToolDescriptor } from '@velaros/core/types'

function toolDescriptor(name: string, overrides: Partial<ToolDescriptor> = {}): ToolDescriptor {
  return {
    name,
    description: `${name} description`,
    permissions: [],
    categoryId: 'general',
    systemEnabled: true,
    ...overrides,
  }
}

test('resolveRunProfileForRuntime selects compact profiles from model context window', () => {
  assert.equal(resolveRunProfileForRuntime({ contextWindow: 32_768 }).profile, 'tiny')
  assert.equal(resolveRunProfileForRuntime({ contextWindow: 128_000 }).profile, 'compact')
  assert.equal(resolveRunProfileForRuntime({ contextWindow: 200_000 }).profile, 'balanced')
  assert.equal(resolveRunProfileForRuntime({ contextWindow: 500_000 }).profile, 'expanded')
  assert.deepEqual(resolveRunProfileForRuntime({ requested: 'expanded' }), {
    profile: 'expanded',
    reason: 'explicit',
  })
  assert.deepEqual(resolveRunProfileForRuntime({ requested: 'auto', contextWindow: 32_768 }), {
    profile: 'tiny',
    reason: 'context-window<=32768',
  })
})

test('applyRunProfileToolExposure gives tiny models only global fallback tools', () => {
  const result = applyRunProfileToolExposure(
    [
      'create_word_document',
      'browser_click_coordinates',
      'list_available_tools',
      'view_tool_map',
      'list_inactive_plugins',
      'show_user_action_cards',
      'update_plan',
      'get_plan',
      'switch_run_profile',
      'velaros_workspace_search',
      'velaros_workspace_read',
      'velaros_workspace_prepare_edit',
      'velaros_workspace_apply_edit',
      'run_command',
      'read_any_file',
    ],
    'tiny'
  )

  assert.ok(result.allowedTools.includes('list_available_tools'))
  assert.ok(result.allowedTools.includes('view_tool_map'))
  assert.ok(result.allowedTools.includes('show_user_action_cards'))
  assert.ok(result.allowedTools.includes('update_plan'))
  assert.ok(result.allowedTools.includes('get_plan'))
  assert.ok(result.allowedTools.includes('switch_run_profile'))
  assert.ok(result.allowedTools.length <= 6)
  assert.deepEqual(
    result.droppedTools.sort(),
    [
      'browser_click_coordinates',
      'create_word_document',
      'list_inactive_plugins',
      'velaros_workspace_apply_edit',
      'velaros_workspace_prepare_edit',
      'velaros_workspace_read',
      'velaros_workspace_search',
      'read_any_file',
      'run_command',
    ].sort()
  )
})

test('applyRunProfileToolExposure keeps explicit capability overrides beyond tiny defaults', () => {
  const result = applyRunProfileToolExposure(
    [
      'list_available_tools',
      'show_user_action_cards',
      'update_plan',
      'get_plan',
      'switch_run_profile',
      'view_tool_map',
      'browser_open',
      'browser_click_coordinates',
    ],
    'tiny',
    {
      protectedTools: ['browser_open', 'browser_click_coordinates'],
    }
  )

  assert.ok(result.allowedTools.includes('browser_open'))
  assert.ok(result.allowedTools.includes('browser_click_coordinates'))
  assert.equal(result.droppedTools.includes('browser_open'), false)
})

test('applyRunProfileToolExposure prioritizes common workspace tools before specialized tools in compact mode', () => {
  const result = applyRunProfileToolExposure(
    [
      'list_available_tools',
      'view_tool_map',
      'show_user_action_cards',
      'update_plan',
      'get_plan',
      'switch_run_profile',
      'enable_tool_categories',
      'list_inactive_plugins',
      'velaros_workspace_status',
      'velaros_workspace_read',
      'velaros_workspace_search',
      'velaros_workspace_list_files',
      'velaros_workspace_diff',
      'velaros_workspace_commit_edit',
      'velaros_workspace_prepare_edit',
      'velaros_workspace_apply_edit',
      'velaros_workspace_validate',
      'run_command',
      'run_verification_plan',
      'velaros_workspace_symbols',
      'velaros_workspace_resolve_target',
      'velaros_workspace_build_evidence',
      'create_word_document',
      'zz_experimental_probe',
    ],
    'compact',
    {
      toolDescriptors: [
        toolDescriptor('create_word_document', { categoryId: 'office' }),
        toolDescriptor('zz_experimental_probe', {
          exposure: { tier: 'experimental', rank: 0 },
        }),
      ],
    }
  )

  assert.equal(result.allowedTools.length, 18)
  assert.ok(result.allowedTools.includes('velaros_workspace_read'))
  assert.ok(result.allowedTools.includes('velaros_workspace_commit_edit'))
  assert.ok(result.allowedTools.includes('velaros_workspace_apply_edit'))
  assert.ok(result.allowedTools.includes('velaros_workspace_validate'))
  assert.ok(result.allowedTools.includes('run_command'))
  assert.equal(result.allowedTools.includes('zz_experimental_probe'), false)
  assert.equal(result.allowedTools.includes('create_word_document'), false)
})

test('applyRunProfileToolExposure penalizes large schemas when compact mode must drop tools', () => {
  const fillerTools = Array.from(
    { length: 17 },
    (_value, index) => `tool_${String(index).padStart(2, '0')}`
  )
  const candidateTools = ['aaa_big_schema_tool', 'zzz_small_schema_tool', ...fillerTools]
  const result = applyRunProfileToolExposure(candidateTools, 'compact', {
    toolDescriptors: candidateTools.map((name) =>
      toolDescriptor(name, {
        exposure: { tier: 'common', rank: 100 },
      })
    ),
    toolSchemaChars: {
      aaa_big_schema_tool: 100_000,
      zzz_small_schema_tool: 100,
    },
  })

  assert.equal(result.allowedTools.length, 18)
  assert.equal(result.allowedTools.includes('zzz_small_schema_tool'), true)
  assert.equal(result.allowedTools.includes('aaa_big_schema_tool'), false)
})

test('applyRunProfileToolExposure enforces a tool schema byte budget on balanced profile', () => {
  // balanced 不限制工具数量，但限制 schema 字节总量（120_000）。
  // 构造 4 个各 50_000 字节的工具：累计 200_000 超出预算，应淘汰最“冷”的若干个。
  const candidateTools = ['tool_a', 'tool_b', 'tool_c', 'tool_d']
  const result = applyRunProfileToolExposure(candidateTools, 'balanced', {
    toolDescriptors: candidateTools.map((name) =>
      toolDescriptor(name, { exposure: { tier: 'common', rank: 100 } })
    ),
    toolSchemaChars: {
      tool_a: 50_000,
      tool_b: 50_000,
      tool_c: 50_000,
      tool_d: 50_000,
    },
  })

  // 120_000 预算下最多容纳 2 个 50_000 的工具。
  assert.equal(result.allowedTools.length, 2)
  assert.equal(result.droppedTools.length, 2)
})

test('applyRunProfileToolExposure keeps protected tools even when they bust the schema budget', () => {
  const candidateTools = ['protected_big', 'tool_b', 'tool_c']
  const result = applyRunProfileToolExposure(candidateTools, 'balanced', {
    protectedTools: ['protected_big'],
    toolDescriptors: candidateTools.map((name) =>
      toolDescriptor(name, { exposure: { tier: 'common', rank: 100 } })
    ),
    toolSchemaChars: {
      protected_big: 200_000,
      tool_b: 50_000,
      tool_c: 50_000,
    },
  })

  // 受保护工具即便单个就超预算也必须保留。
  assert.ok(result.allowedTools.includes('protected_big'))
})

test('applyRunProfileToolExposure honors a dynamic schema byte budget override', () => {
  // maxToolSchemaCharsOverride 覆盖档位静态上限：把预算压到 60_000，只容得下 1 个 50_000 工具。
  const candidateTools = ['tool_a', 'tool_b', 'tool_c', 'tool_d']
  const result = applyRunProfileToolExposure(candidateTools, 'balanced', {
    toolDescriptors: candidateTools.map((name) =>
      toolDescriptor(name, { exposure: { tier: 'common', rank: 100 } })
    ),
    toolSchemaChars: {
      tool_a: 50_000,
      tool_b: 50_000,
      tool_c: 50_000,
      tool_d: 50_000,
    },
    maxToolSchemaCharsOverride: 60_000,
  })

  assert.equal(result.allowedTools.length, 1)
})

test('applyRunProfileToolExposure keeps hot (recently used) tools when paging out under budget', () => {
  // 同 tier/同体积下，本会话用过的“热”工具应在字节预算淘汰中优先存活。
  const candidateTools = ['tool_a', 'tool_b', 'tool_c', 'tool_d']
  const result = applyRunProfileToolExposure(candidateTools, 'balanced', {
    toolDescriptors: candidateTools.map((name) =>
      toolDescriptor(name, { exposure: { tier: 'common', rank: 100 } })
    ),
    toolSchemaChars: {
      tool_a: 50_000,
      tool_b: 50_000,
      tool_c: 50_000,
      tool_d: 50_000,
    },
    // 120_000 预算只容得下 2 个；tool_d 是热工具，应挤掉一个冷工具留下来。
    toolUsageScores: { tool_d: 9 },
  })

  assert.equal(result.allowedTools.length, 2)
  assert.ok(result.allowedTools.includes('tool_d'))
})

test('applyRunProfileToolExposure leaves balanced exposure unchanged without schema measurements', () => {
  // 不提供 toolSchemaChars 时字节预算不生效，退回旧行为（全部暴露）。
  const candidateTools = ['tool_a', 'tool_b', 'tool_c', 'tool_d']
  const result = applyRunProfileToolExposure(candidateTools, 'balanced', {
    toolDescriptors: candidateTools.map((name) =>
      toolDescriptor(name, { exposure: { tier: 'common', rank: 100 } })
    ),
  })

  assert.equal(result.allowedTools.length, 4)
  assert.equal(result.droppedTools.length, 0)
})

test('applyRunProfileToolExposure respects tool definition exposure metadata', () => {
  const result = applyRunProfileToolExposure(
    ['list_available_tools', 'custom_tiny_tool', 'custom_discoverable_tool'],
    'tiny',
    {
      toolDescriptors: [
        toolDescriptor('custom_tiny_tool', {
          exposure: {
            tier: 'common',
            rank: 5,
            profiles: { tiny: { expose: true } },
          },
        }),
        toolDescriptor('custom_discoverable_tool', {
          exposure: {
            tier: 'essential',
            rank: 1,
            profiles: { tiny: { expose: 'discoverable' } },
          },
        }),
      ],
    }
  )

  assert.ok(result.allowedTools.includes('custom_tiny_tool'))
  assert.equal(result.allowedTools.includes('custom_discoverable_tool'), false)
})

test('run profiles act as full run profile presets', () => {
  assert.deepEqual(
    {
      tiny: RunProfileDefinitions.tiny.defaults.toolSurfaceProfile,
      compact: RunProfileDefinitions.compact.defaults.toolSurfaceProfile,
      balanced: RunProfileDefinitions.balanced.defaults.toolSurfaceProfile,
      expanded: RunProfileDefinitions.expanded.defaults.toolSurfaceProfile,
    },
    {
      tiny: 'preset',
      compact: 'guided',
      balanced: 'direct',
      expanded: 'expert',
    }
  )

  assert.deepEqual(
    {
      thinkingDepth: RunProfileDefinitions.balanced.defaults.thinkingDepth,
      toolSurface: RunProfileDefinitions.balanced.defaults.toolSurfaceProfile,
      agentMode: RunProfileDefinitions.balanced.defaults.agentExperienceMode,
      orchestrator: RunProfileDefinitions.balanced.defaults.orchestratorMode,
      autoCategories: RunProfileDefinitions.balanced.automaticToolCategories,
    },
    {
      thinkingDepth: 'balanced',
      toolSurface: 'direct',
      agentMode: 'solo',
      orchestrator: 'off',
      autoCategories: [],
    }
  )
  assert.equal(RunProfileDefinitions.expanded.defaults.thinkingDepth, 'deep')
  assert.equal(RunProfileDefinitions.expanded.defaults.toolSurfaceProfile, 'expert')
  assert.equal(RunProfileDefinitions.expanded.defaults.agentExperienceMode, 'solo')
  assert.equal(RunProfileDefinitions.expanded.defaults.orchestratorMode, 'on')
  assert.equal(RunProfileDefinitions.expanded.budget.maxToolCount, null)
  assert.equal(RunProfileDefinitions.expanded.budget.maxSystemPromptChars, null)
  assert.ok(RunProfileDefinitions.expanded.automaticToolCategories.includes('web'))
})

test('experimental run features require expanded profile', () => {
  assert.equal(isRunProfileExperimentalFeatureAllowed('expanded', 'team'), true)
  assert.equal(isRunProfileExperimentalFeatureAllowed('expanded', 'orchestrator'), true)
  assert.equal(isRunProfileExperimentalFeatureAllowed('balanced', 'team'), false)
  assert.equal(isRunProfileExperimentalFeatureAllowed('auto', 'orchestrator'), false)
})
