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
  resolveSoloLoopProtectedTools,
  resolveSoloLoopToolCategoriesForExposure,
  RunProfileDefinitions,
} from '@velaros/agent-runtime'
import { isRunProfileExperimentalFeatureAllowed } from '@velaros/core/constants/runProfiles'
import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'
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

function directlyExposedToolDescriptor(
  name: string,
  overrides: Partial<ToolDescriptor> = {}
): ToolDescriptor {
  const overrideExposure = overrides.exposure ?? {}
  return toolDescriptor(name, {
    ...overrides,
    exposure: {
      tier: 'common',
      rank: 100,
      ...overrideExposure,
      profiles: {
        tiny: { expose: true },
        compact: { expose: true },
        balanced: { expose: true },
        expanded: { expose: true },
        ...overrideExposure.profiles,
      },
    },
  })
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

test('applyRunProfileToolExposure gives tiny models the kernel and workspace bootstrap by default', () => {
  const result = applyRunProfileToolExposure(
    [
      'create_word_document',
      'browser_click_coordinates',
      'tool_map',
      'tool_find',
      'tool_page',
      'tool_read',
      'tool_replace',
      'tool_reflect',
      'workspace_roots',
      'show_user_action_cards',
      'switch_run_profile',
      'switch_tool_surface_profile',
      'update_plan',
      'get_plan',
      'velaros_workspace_search',
      'velaros_workspace_read',
      'velaros_workspace_prepare_edit',
      'velaros_workspace_apply_edit',
      'run_command',
      'read_any_file',
    ],
    'tiny',
    {
      maxToolSchemaCharsOverride: null,
    }
  )

  assert.ok(result.allowedTools.includes('tool_map'))
  assert.ok(result.allowedTools.includes('tool_find'))
  assert.ok(result.allowedTools.includes('tool_page'))
  assert.ok(result.allowedTools.includes('tool_read'))
  assert.ok(result.allowedTools.includes('tool_replace'))
  assert.ok(result.allowedTools.includes('tool_reflect'))
  assert.ok(result.allowedTools.includes('workspace_roots'))
  assert.equal(result.allowedTools.includes('show_user_action_cards'), false)
  assert.equal(result.allowedTools.includes('switch_run_profile'), false)
  assert.equal(result.allowedTools.includes('switch_tool_surface_profile'), false)
  assert.equal(result.allowedTools.includes('update_plan'), false)
  assert.equal(result.allowedTools.includes('get_plan'), false)
  assert.equal(result.allowedTools.includes('run_command'), false)
  assert.deepEqual(
    result.droppedTools.sort(),
    [
      'browser_click_coordinates',
      'create_word_document',
      'get_plan',
      'read_any_file',
      'run_command',
      'show_user_action_cards',
      'switch_run_profile',
      'switch_tool_surface_profile',
      'update_plan',
      'velaros_workspace_apply_edit',
      'velaros_workspace_prepare_edit',
      'velaros_workspace_read',
      'velaros_workspace_search',
    ].sort()
  )
})

test('applyRunProfileToolExposure gives page-in tools priority without bypassing schema memory', () => {
  const tools = ['tool_map', 'prepared_big', 'common_a', 'common_b']
  const result = applyRunProfileToolExposure(tools, 'balanced', {
    protectedTools: ['prepared_big'],
    toolDescriptors: tools.map((name) => directlyExposedToolDescriptor(name)),
    toolSchemaChars: {
      tool_map: 10_000,
      prepared_big: 70_000,
      common_a: 70_000,
      common_b: 70_000,
    },
    maxToolSchemaCharsOverride: 90_000,
  })

  assert.deepEqual(result.allowedTools.sort(), ['prepared_big', 'tool_map'].sort())
  assert.equal(result.droppedTools.includes('common_a'), true)
  assert.equal(result.droppedTools.includes('common_b'), true)
})

test('applyRunProfileToolExposure reserves progressively larger bootstrap sets by run profile', () => {
  const tools = [
    'tool_map',
    'tool_find',
    'tool_page',
    'tool_read',
    'tool_replace',
    'tool_reflect',
    'show_user_action_cards',
    'update_plan',
    'get_plan',
    'switch_run_profile',
    'switch_tool_surface_profile',
    'workspace_roots',
    'run_command',
    'suggest_system_tool_install',
    'cold_tool',
  ]
  const options = {
    toolDescriptors: tools.map((name) =>
      toolDescriptor(name, {
        categoryId: name === 'run_command' ? 'system-control' : 'general',
        exposure: name === 'cold_tool' ? { tier: 'common', rank: 900 } : undefined,
      })
    ),
    toolSchemaChars: Object.fromEntries(tools.map((name) => [name, 20_000])),
    maxToolSchemaCharsOverride: 1,
  } as const

  const tiny = applyRunProfileToolExposure(tools, 'tiny', options)
  const compact = applyRunProfileToolExposure(tools, 'compact', options)
  const balanced = applyRunProfileToolExposure(tools, 'balanced', options)
  const expanded = applyRunProfileToolExposure(tools, 'expanded', options)
  const kernelTools = [
    'tool_map',
    'tool_find',
    'tool_page',
    'tool_read',
    'tool_replace',
    'tool_reflect',
  ]

  for (const toolName of [...kernelTools, 'workspace_roots']) {
    assert.ok(tiny.allowedTools.includes(toolName), `tiny should reserve ${toolName}`)
  }
  assert.equal(tiny.allowedTools.includes('show_user_action_cards'), false)
  assert.equal(tiny.allowedTools.includes('run_command'), false)

  for (const toolName of [
    ...kernelTools,
    'workspace_roots',
    'show_user_action_cards',
    'switch_run_profile',
    'switch_tool_surface_profile',
  ]) {
    assert.ok(compact.allowedTools.includes(toolName), `compact should reserve ${toolName}`)
  }
  assert.equal(compact.allowedTools.includes('run_command'), false)

  assert.ok(balanced.allowedTools.includes('run_command'))
  assert.equal(balanced.allowedTools.includes('suggest_system_tool_install'), false)
  assert.ok(expanded.allowedTools.includes('suggest_system_tool_install'))

  assert.equal(tiny.allowedTools.includes('cold_tool'), false)
  assert.equal(compact.allowedTools.includes('cold_tool'), false)
  assert.equal(balanced.allowedTools.includes('cold_tool'), false)
  assert.equal(expanded.allowedTools.includes('cold_tool'), false)
})

test('applyRunProfileToolExposure uses maxToolCount as a soft guard when schema sizes exist', () => {
  const tools = Array.from({ length: 8 }, (_value, index) => `tool_${index}`)
  const result = applyRunProfileToolExposure(tools, 'tiny', {
    toolDescriptors: tools.map((name) =>
      directlyExposedToolDescriptor(name, { exposure: { tier: 'essential', rank: 100 } })
    ),
    toolSchemaChars: Object.fromEntries(tools.map((name) => [name, 500])),
    maxToolSchemaCharsOverride: 20_000,
  })

  assert.equal(result.allowedTools.length, 8)
})

test('applyRunProfileToolExposure applies strict count to pageable tools when schema sizes are missing', () => {
  const protectedTools = Array.from({ length: 8 }, (_value, index) => `browser_tool_${index}`)
  const result = applyRunProfileToolExposure(
    [
      'tool_map',
      'tool_find',
      'tool_page',
      'tool_read',
      'tool_replace',
      'tool_reflect',
      'show_user_action_cards',
      'update_plan',
      'get_plan',
      'switch_run_profile',
      ...protectedTools,
    ],
    'tiny',
    {
      protectedTools,
      maxToolSchemaCharsOverride: null,
    }
  )

  const allowedPageableTools = result.allowedTools.filter((toolName) =>
    protectedTools.includes(toolName)
  )
  assert.equal(allowedPageableTools.length, RunProfileDefinitions.tiny.budget.maxToolCount)
  assert.equal(
    result.droppedTools.some((toolName) => protectedTools.includes(toolName)),
    true
  )
})

test('applyRunProfileToolExposure keeps workspace tools hidden until page-in or capability activation', () => {
  const tools = [
    'tool_map',
    'tool_find',
    'tool_page',
    'tool_read',
    'tool_replace',
    'tool_reflect',
    'velaros_workspace_read',
    'velaros_workspace_apply_edit',
    'run_command',
    'create_word_document',
  ]
  const result = applyRunProfileToolExposure(tools, 'compact', {
    toolDescriptors: [
      toolDescriptor('create_word_document', { categoryId: 'office' }),
      toolDescriptor('velaros_workspace_read', { categoryId: 'workspace-inspect' }),
      toolDescriptor('velaros_workspace_apply_edit', { categoryId: 'workspace-edit' }),
      toolDescriptor('run_command', { categoryId: 'workspace-execute' }),
    ],
  })

  assert.deepEqual(
    result.allowedTools.sort(),
    ['tool_reflect', 'tool_map', 'tool_find', 'tool_page', 'tool_read', 'tool_replace'].sort()
  )
  assert.equal(result.allowedTools.includes('velaros_workspace_read'), false)
  assert.equal(result.allowedTools.includes('velaros_workspace_apply_edit'), false)
  assert.equal(result.allowedTools.includes('run_command'), false)
  assert.equal(result.allowedTools.includes('create_word_document'), false)

  const prepared = applyRunProfileToolExposure(tools, 'compact', {
    protectedTools: ['velaros_workspace_read'],
    toolDescriptors: [
      toolDescriptor('create_word_document', { categoryId: 'office' }),
      toolDescriptor('velaros_workspace_read', { categoryId: 'workspace-inspect' }),
      toolDescriptor('velaros_workspace_apply_edit', { categoryId: 'workspace-edit' }),
      toolDescriptor('run_command', { categoryId: 'workspace-execute' }),
    ],
  })

  assert.ok(prepared.allowedTools.includes('velaros_workspace_read'))
  assert.equal(prepared.allowedTools.includes('velaros_workspace_apply_edit'), false)
})

test('resolveSoloLoopProtectedTools keeps workspace core tools resident when workspace is enabled', () => {
  const ws = WorkspaceKernelToolNames
  const protectedTools = resolveSoloLoopProtectedTools({
    enabledToolCategories: [
      {
        category: { id: 'workspace-inspect' },
        tools: [
          { name: ws.status },
          { name: ws.read },
          { name: ws.search },
          { name: ws.diff },
        ],
      },
      {
        category: { id: 'workspace-edit' },
        tools: [{ name: ws.prepareEdit }, { name: ws.applyEdit }],
      },
      {
        category: { id: 'workspace-execute' },
        tools: [{ name: 'velaros_workspace_run_command' }, { name: 'other_workspace_tool' }],
      },
      {
        category: { id: 'system-control' },
        tools: [{ name: 'run_command' }],
      },
    ],
    budgetOverrideToolCategories: [],
    budgetOverrideToolNames: [],
  })

  assert.ok(protectedTools.includes(ws.status))
  assert.ok(protectedTools.includes(ws.read))
  assert.ok(protectedTools.includes(ws.search))
  assert.ok(protectedTools.includes(ws.diff))
  assert.ok(protectedTools.includes(ws.prepareEdit))
  assert.ok(protectedTools.includes(ws.applyEdit))
  assert.ok(protectedTools.includes('velaros_workspace_run_command'))
  assert.equal(protectedTools.includes('run_command'), false)
  assert.equal(protectedTools.includes('other_workspace_tool'), false)
})

test('resolveSoloLoopToolCategoriesForExposure recovers enabled workspace tools from runtime catalog', () => {
  const ws = WorkspaceKernelToolNames
  const categories = resolveSoloLoopToolCategoriesForExposure({
    visibleEnabledToolCategories: [
      {
        category: { id: 'general' },
        tools: [{ name: 'tool_map' }],
      },
    ],
    runtimeToolCategories: [
      {
        category: { id: 'general' },
        tools: [{ name: 'tool_map' }],
      },
      {
        category: { id: 'workspace-inspect' },
        tools: [{ name: ws.read }, { name: ws.listFiles }],
      },
      {
        category: { id: 'workspace-execute' },
        tools: [{ name: 'velaros_workspace_run_command' }],
      },
    ],
    enabledToolCategoryIds: ['general', 'workspace-inspect', 'workspace-execute'],
    budgetOverrideToolCategories: [],
  })

  assert.deepEqual(
    categories.flatMap((entry) => entry.tools.map((tool) => tool.name)),
    ['tool_map', ws.read, ws.listFiles, 'velaros_workspace_run_command']
  )
})

test('applyRunProfileToolExposure keeps uncommon tools discoverable until prepared', () => {
  const result = applyRunProfileToolExposure(
    ['tool_map', 'tool_reflect', 'custom_common_tool', 'custom_situational_tool'],
    'balanced',
    {
      toolDescriptors: [
        toolDescriptor('tool_map', {
          exposure: { tier: 'essential', rank: 0 },
        }),
        toolDescriptor('tool_reflect', {
          exposure: { tier: 'essential', rank: 2 },
        }),
        toolDescriptor('custom_common_tool', {
          exposure: { tier: 'common', rank: 100 },
        }),
        toolDescriptor('custom_situational_tool', {
          exposure: { tier: 'situational', rank: 100 },
        }),
      ],
    }
  )

  assert.deepEqual(result.allowedTools.sort(), ['tool_reflect', 'tool_map'].sort())
  assert.deepEqual(
    result.droppedTools.sort(),
    ['custom_common_tool', 'custom_situational_tool'].sort()
  )

  const prepared = applyRunProfileToolExposure(
    ['tool_map', 'tool_reflect', 'custom_common_tool', 'custom_situational_tool'],
    'balanced',
    {
      protectedTools: ['custom_situational_tool'],
      toolDescriptors: [
        toolDescriptor('tool_map', {
          exposure: { tier: 'essential', rank: 0 },
        }),
        toolDescriptor('tool_reflect', {
          exposure: { tier: 'essential', rank: 2 },
        }),
        toolDescriptor('custom_common_tool', {
          exposure: { tier: 'common', rank: 100 },
        }),
        toolDescriptor('custom_situational_tool', {
          exposure: { tier: 'situational', rank: 100 },
        }),
      ],
    }
  )

  assert.ok(prepared.allowedTools.includes('custom_situational_tool'))
})

test('applyRunProfileToolExposure penalizes large schemas when compact mode must drop tools', () => {
  const fillerTools = Array.from(
    { length: 17 },
    (_value, index) => `tool_${String(index).padStart(2, '0')}`
  )
  const candidateTools = ['aaa_big_schema_tool', 'zzz_small_schema_tool', ...fillerTools]
  const result = applyRunProfileToolExposure(candidateTools, 'compact', {
    toolDescriptors: candidateTools.map((name) => directlyExposedToolDescriptor(name)),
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
    toolDescriptors: candidateTools.map((name) => directlyExposedToolDescriptor(name)),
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

test('applyRunProfileToolExposure treats page-in tools as resident priority but still honors memory', () => {
  const candidateTools = ['protected_big', 'tool_b', 'tool_c']
  const result = applyRunProfileToolExposure(candidateTools, 'balanced', {
    protectedTools: ['protected_big'],
    toolDescriptors: candidateTools.map((name) => directlyExposedToolDescriptor(name)),
    toolSchemaChars: {
      protected_big: 200_000,
      tool_b: 50_000,
      tool_c: 50_000,
    },
  })

  // 单个超预算时仍保留一页作为可恢复的最小驻留集。
  assert.ok(result.allowedTools.includes('protected_big'))
  assert.equal(result.allowedTools.length, 1)
})

test('applyRunProfileToolExposure honors a dynamic schema byte budget override', () => {
  // maxToolSchemaCharsOverride 覆盖档位静态上限：把预算压到 60_000，只容得下 1 个 50_000 工具。
  const candidateTools = ['tool_a', 'tool_b', 'tool_c', 'tool_d']
  const result = applyRunProfileToolExposure(candidateTools, 'balanced', {
    toolDescriptors: candidateTools.map((name) => directlyExposedToolDescriptor(name)),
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
    toolDescriptors: candidateTools.map((name) => directlyExposedToolDescriptor(name)),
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
    toolDescriptors: candidateTools.map((name) => directlyExposedToolDescriptor(name)),
  })

  assert.equal(result.allowedTools.length, 4)
  assert.equal(result.droppedTools.length, 0)
})

test('applyRunProfileToolExposure respects tool definition exposure metadata', () => {
  const result = applyRunProfileToolExposure(
    ['tool_map', 'custom_tiny_tool', 'custom_discoverable_tool'],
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
  assert.equal(RunProfileDefinitions.expanded.budget.maxToolCount, 128)
  assert.equal(RunProfileDefinitions.expanded.budget.maxSystemPromptChars, null)
  assert.ok(RunProfileDefinitions.expanded.automaticToolCategories.includes('web'))
})

test('experimental run features require expanded profile', () => {
  assert.equal(isRunProfileExperimentalFeatureAllowed('expanded', 'team'), true)
  assert.equal(isRunProfileExperimentalFeatureAllowed('expanded', 'orchestrator'), true)
  assert.equal(isRunProfileExperimentalFeatureAllowed('balanced', 'team'), false)
  assert.equal(isRunProfileExperimentalFeatureAllowed('auto', 'orchestrator'), false)
})
