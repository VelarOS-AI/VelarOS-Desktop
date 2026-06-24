/**
 * @test-meta
 * title: 运行配置档
 * summary: 主进程 · 智能体：验证运行配置档的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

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

test('tool exposure policies are keyed by the run profile type', () => {
  const toolTypesSource = readFileSync('packages/core/src/types/tool.ts', 'utf8')
  const residentToolsSource = readFileSync('packages/core/src/constants/residentTools.ts', 'utf8')
  const metadataCatalogSource = readFileSync(
    'packages/core/src/constants/toolMetadataCatalog.ts',
    'utf8'
  )

  assert.doesNotMatch(toolTypesSource, /ToolExposureProfileId/u)
  assert.match(toolTypesSource, /profiles\?: Partial<Record<RunProfileId, ToolExposureProfilePolicy>>/u)
  assert.doesNotMatch(residentToolsSource, /ToolExposureProfileId/u)
  assert.match(residentToolsSource, /Record<RunProfileId, readonly string\[\]>/u)
  assert.doesNotMatch(metadataCatalogSource, /ToolExposureProfileId/u)
  assert.match(metadataCatalogSource, /const AllExposureProfiles: RunProfileId\[\]/u)
})

test('resolveRunProfileForRuntime selects profiles from model-scale context windows', () => {
  assert.equal(resolveRunProfileForRuntime({ contextWindow: 127_999 }).profile, 'tiny')
  assert.equal(resolveRunProfileForRuntime({ contextWindow: 128_000 }).profile, 'compact')
  assert.equal(resolveRunProfileForRuntime({ contextWindow: 191_999 }).profile, 'compact')
  assert.equal(resolveRunProfileForRuntime({ contextWindow: 192_000 }).profile, 'balanced')
  assert.equal(resolveRunProfileForRuntime({ contextWindow: 200_000 }).profile, 'balanced')
  assert.equal(resolveRunProfileForRuntime({ contextWindow: 500_000 }).profile, 'balanced')
  assert.equal(resolveRunProfileForRuntime({ contextWindow: 999_999 }).profile, 'balanced')
  assert.equal(resolveRunProfileForRuntime({ contextWindow: 1_000_000 }).profile, 'expanded')
  assert.deepEqual(resolveRunProfileForRuntime({ requested: 'expanded' }), {
    profile: 'expanded',
    reason: 'explicit',
  })
  assert.deepEqual(resolveRunProfileForRuntime({ requested: 'auto', contextWindow: 127_999 }), {
    profile: 'tiny',
    reason: 'context-window<128000',
  })
})

test('resolveRunProfileForRuntime falls back to model catalog context windows', () => {
  assert.deepEqual(
    resolveRunProfileForRuntime({ requested: 'auto', model: 'gpt-5.3-codex-spark' }),
    {
      profile: 'compact',
      reason: 'model-context-window<192000',
    }
  )
  assert.deepEqual(
    resolveRunProfileForRuntime({ requested: 'auto', model: 'anthropic/claude-sonnet-4.5' }),
    {
      profile: 'balanced',
      reason: 'model-context-window-default',
    }
  )
  assert.deepEqual(
    resolveRunProfileForRuntime({ requested: 'auto', model: 'claude-sonnet-4-6' }),
    {
      profile: 'expanded',
      reason: 'model-context-window>=1000000',
    }
  )
  assert.deepEqual(resolveRunProfileForRuntime({ requested: 'auto', model: 'unknown-model' }), {
    profile: 'compact',
    reason: 'model-context-window<192000',
  })
})

test('applyRunProfileToolExposure gives tiny models the resident primitive bootstrap by default', () => {
  const result = applyRunProfileToolExposure(
    [
      'create_word_document',
      'browser_click_coordinates',
      'tool_batch',
      'tool_map',
      'tool_find',
      'tool_page',
      'tool_read',
      'tool_replace',
      'tool_reflect',
      'workspace_roots',
      'workspace_add_root',
      'workspace_switch_root',
      'show_user_action_cards',
      'switch_run_profile',
      'update_plan',
      'get_plan',
      'get_goal',
      'create_goal',
      'update_goal',
      'ws_search',
      'ws_read',
      'ws_edit',
      'ws_prepare_edit',
      'ws_apply_edit',
      'bash',
      'read',
      'list',
      'grep',
    ],
    'tiny',
    {
      maxToolSchemaCharsOverride: null,
    }
  )

  assert.ok(result.allowedTools.includes('tool_map'))
  assert.ok(result.allowedTools.includes('tool_replace'))
  assert.equal(result.allowedTools.includes('tool_batch'), false)
  assert.equal(result.allowedTools.includes('tool_find'), false)
  assert.equal(result.allowedTools.includes('tool_page'), false)
  assert.equal(result.allowedTools.includes('tool_read'), false)
  assert.equal(result.allowedTools.includes('tool_reflect'), false)
  assert.ok(result.allowedTools.includes('workspace_roots'))
  assert.ok(result.allowedTools.includes('workspace_add_root'))
  assert.ok(result.allowedTools.includes('workspace_switch_root'))
  assert.equal(result.allowedTools.includes('show_user_action_cards'), false)
  assert.equal(result.allowedTools.includes('switch_run_profile'), false)
  assert.equal(result.allowedTools.includes('update_plan'), false)
  assert.equal(result.allowedTools.includes('get_plan'), false)
  assert.ok(result.allowedTools.includes('get_goal'))
  assert.ok(result.allowedTools.includes('create_goal'))
  assert.ok(result.allowedTools.includes('update_goal'))
  assert.ok(result.allowedTools.includes('ws_edit'))
  assert.ok(result.allowedTools.includes('bash'))
  assert.ok(result.allowedTools.includes('read'))
  assert.ok(result.allowedTools.includes('list'))
  assert.ok(result.allowedTools.includes('grep'))
  assert.deepEqual(
    result.droppedTools.sort(),
    [
      'browser_click_coordinates',
      'create_word_document',
      'get_plan',
      'update_plan',
      'show_user_action_cards',
      'switch_run_profile',
      'tool_batch',
      'tool_find',
      'tool_page',
      'tool_read',
      'tool_reflect',
      'ws_apply_edit',
      'ws_prepare_edit',
      'ws_read',
      'ws_search',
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

test('applyRunProfileToolExposure keeps show_widget resident without tool map page-in', () => {
  const tools = ['tool_map', 'tool_replace', 'visualize_read_me', 'show_widget', 'cold_tool']
  const result = applyRunProfileToolExposure(tools, 'tiny', {
    toolDescriptors: tools.map((name) => toolDescriptor(name)),
    toolSchemaChars: Object.fromEntries(tools.map((name) => [name, 20_000])),
    maxToolSchemaCharsOverride: 1,
  })

  assert.ok(result.allowedTools.includes('visualize_read_me'))
  assert.ok(result.allowedTools.includes('show_widget'))
  assert.equal(result.droppedTools.includes('visualize_read_me'), false)
  assert.equal(result.droppedTools.includes('show_widget'), false)
  assert.equal(result.allowedTools.includes('cold_tool'), false)
})

test('applyRunProfileToolExposure reserves progressively larger bootstrap sets by run profile', () => {
  const tools = [
    'tool_batch',
    'tool_map',
    'tool_find',
    'tool_page',
    'tool_read',
    'tool_replace',
    'tool_reflect',
    'show_user_action_cards',
    'update_plan',
    'get_plan',
    'get_goal',
    'create_goal',
    'update_goal',
    'request_confirmation',
    'switch_run_profile',
    'workspace_roots',
    'workspace_add_root',
    'workspace_switch_root',
    'bash',
    'read',
    'list',
    'grep',
    'edit',
    'write',
    'ps',
    'open',
    'dispatch_agent',
    'ws_read',
    'ws_search',
    'git_status',
    'git_diff',
    'ws_edit',
    'ws_run_command',
    'suggest_system_tool_install',
    'cold_tool',
  ]
  const options = {
    toolDescriptors: tools.map((name) =>
      toolDescriptor(name, {
        categoryId: name === 'bash' ? 'system-control' : 'general',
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
  const kernelTools = ['tool_map', 'tool_replace']
  const nonResidentToolSpaceTools = ['tool_batch', 'tool_find', 'tool_page']

  for (const toolName of [
    ...kernelTools,
    'read',
    'list',
    'grep',
    'bash',
    'get_goal',
    'create_goal',
    'update_goal',
    'workspace_roots',
    'workspace_add_root',
    'workspace_switch_root',
    'ws_edit',
  ]) {
    assert.ok(tiny.allowedTools.includes(toolName), `tiny should reserve ${toolName}`)
  }
  for (const toolName of nonResidentToolSpaceTools) {
    assert.equal(tiny.allowedTools.includes(toolName), false, `${toolName} should be on-demand`)
  }
  assert.equal(tiny.allowedTools.includes('show_user_action_cards'), false)
  assert.equal(tiny.allowedTools.includes('update_plan'), false)
  assert.equal(tiny.allowedTools.includes('get_plan'), false)
  assert.equal(tiny.allowedTools.includes('edit'), false)

  for (const toolName of [
    ...kernelTools,
    'read',
    'list',
    'grep',
    'bash',
    'edit',
    'ps',
    'open',
    'request_confirmation',
    'workspace_roots',
    'workspace_add_root',
    'workspace_switch_root',
    'show_user_action_cards',
    'switch_run_profile',
    'ws_read',
    'ws_search',
    'git_status',
    'git_diff',
    'ws_edit',
  ]) {
    assert.ok(compact.allowedTools.includes(toolName), `compact should reserve ${toolName}`)
  }
  for (const toolName of nonResidentToolSpaceTools) {
    assert.equal(compact.allowedTools.includes(toolName), false, `${toolName} should be on-demand`)
  }
  assert.equal(compact.allowedTools.includes('write'), false)
  assert.equal(compact.allowedTools.includes('dispatch_agent'), false)
  assert.equal(compact.allowedTools.includes('ws_run_command'), false)

  assert.ok(balanced.allowedTools.includes('write'))
  assert.ok(balanced.allowedTools.includes('dispatch_agent'))
  assert.ok(balanced.allowedTools.includes('ws_edit'))
  assert.ok(balanced.allowedTools.includes('ws_run_command'))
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
  const protectedTools = Array.from({ length: 24 }, (_value, index) => `browser_tool_${index}`)
  const result = applyRunProfileToolExposure(
    [
      'tool_batch',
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

test('applyRunProfileToolExposure keeps nonresident workspace tools hidden until page-in or capability activation', () => {
  const tools = [
    'tool_batch',
    'tool_map',
    'tool_find',
    'tool_page',
    'tool_read',
    'tool_replace',
    'tool_reflect',
    'ws_read',
    'ws_apply_edit',
    'ws_run_command',
    'create_word_document',
  ]
  const result = applyRunProfileToolExposure(tools, 'compact', {
    toolDescriptors: [
      toolDescriptor('create_word_document', { categoryId: 'office' }),
      toolDescriptor('ws_read', { categoryId: 'workspace-inspect' }),
      toolDescriptor('ws_apply_edit', { categoryId: 'workspace-edit' }),
      toolDescriptor('ws_run_command', { categoryId: 'workspace-execute' }),
    ],
  })

  assert.deepEqual(
    result.allowedTools.sort(),
    ['tool_map', 'tool_replace', 'ws_read'].sort()
  )
  assert.equal(result.allowedTools.includes('ws_read'), true)
  assert.equal(result.allowedTools.includes('ws_apply_edit'), false)
  assert.equal(result.allowedTools.includes('ws_run_command'), false)
  assert.equal(result.allowedTools.includes('create_word_document'), false)

  const prepared = applyRunProfileToolExposure(tools, 'compact', {
    protectedTools: ['ws_read'],
    toolDescriptors: [
      toolDescriptor('create_word_document', { categoryId: 'office' }),
      toolDescriptor('ws_read', { categoryId: 'workspace-inspect' }),
      toolDescriptor('ws_apply_edit', { categoryId: 'workspace-edit' }),
      toolDescriptor('ws_run_command', { categoryId: 'workspace-execute' }),
    ],
  })

  assert.ok(prepared.allowedTools.includes('ws_read'))
  assert.equal(prepared.allowedTools.includes('ws_apply_edit'), false)
})

test('applyRunProfileToolExposure keeps workspace transaction protocol discoverable until page-in', () => {
  const tools = [
    'tool_map',
    'tool_replace',
    'ws_edit',
    'ws_prepare_edit',
    'ws_amend_edit',
    'ws_commit_edit',
    'ws_apply_edit',
    'ws_validate',
    'ws_rollback',
    'ws_run_batch',
  ]
  const descriptors = tools.map((name) =>
    toolDescriptor(name, {
      categoryId: name.startsWith('ws_') ? 'workspace-edit' : 'general',
    })
  )

  const result = applyRunProfileToolExposure(tools, 'balanced', {
    toolDescriptors: descriptors,
    maxToolSchemaCharsOverride: null,
  })

  assert.ok(result.allowedTools.includes('ws_edit'))
  for (const transactionTool of [
    'ws_prepare_edit',
    'ws_amend_edit',
    'ws_commit_edit',
    'ws_apply_edit',
    'ws_validate',
    'ws_rollback',
    'ws_run_batch',
  ]) {
    assert.equal(
      result.allowedTools.includes(transactionTool),
      false,
      `${transactionTool} should require explicit page-in`
    )
  }

  const prepared = applyRunProfileToolExposure(tools, 'balanced', {
    protectedTools: ['ws_prepare_edit'],
    toolDescriptors: descriptors,
    maxToolSchemaCharsOverride: null,
  })

  assert.ok(prepared.allowedTools.includes('ws_prepare_edit'))
  assert.equal(prepared.allowedTools.includes('ws_commit_edit'), false)
})

test('applyRunProfileToolExposure keeps uncommon tools discoverable until prepared', () => {
  const result = applyRunProfileToolExposure(
    ['tool_map', 'tool_replace', 'custom_common_tool', 'custom_situational_tool'],
    'balanced',
    {
      toolDescriptors: [
        toolDescriptor('tool_map', {
          exposure: { tier: 'essential', rank: 0 },
        }),
        toolDescriptor('tool_replace', {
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

  assert.deepEqual(result.allowedTools.sort(), ['tool_replace', 'tool_map'].sort())
  assert.deepEqual(
    result.droppedTools.sort(),
    ['custom_common_tool', 'custom_situational_tool'].sort()
  )

  const prepared = applyRunProfileToolExposure(
    ['tool_map', 'tool_replace', 'custom_common_tool', 'custom_situational_tool'],
    'balanced',
    {
      protectedTools: ['custom_situational_tool'],
      toolDescriptors: [
        toolDescriptor('tool_map', {
          exposure: { tier: 'essential', rank: 0 },
        }),
        toolDescriptor('tool_replace', {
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
      aaa_big_schema_tool: 230_000,
      zzz_small_schema_tool: 100,
    },
  })

  assert.equal(result.allowedTools.length, 18)
  assert.equal(result.allowedTools.includes('zzz_small_schema_tool'), true)
  assert.equal(result.allowedTools.includes('aaa_big_schema_tool'), false)
})

test('applyRunProfileToolExposure enforces a tool schema byte budget on balanced profile', () => {
  // balanced 是 192k-1M 的稳定档，放宽到 360_000 schema 字节预算但仍有硬上限。
  // 构造 8 个各 50_000 字节的工具：累计 400_000 超出预算，应淘汰最“冷”的若干个。
  const candidateTools = ['tool_a', 'tool_b', 'tool_c', 'tool_d', 'tool_e', 'tool_f', 'tool_g', 'tool_h']
  const result = applyRunProfileToolExposure(candidateTools, 'balanced', {
    toolDescriptors: candidateTools.map((name) => directlyExposedToolDescriptor(name)),
    toolSchemaChars: {
      tool_a: 50_000,
      tool_b: 50_000,
      tool_c: 50_000,
      tool_d: 50_000,
      tool_e: 50_000,
      tool_f: 50_000,
      tool_g: 50_000,
      tool_h: 50_000,
    },
  })

  // 360_000 预算下最多容纳 7 个 50_000 的工具。
  assert.equal(result.allowedTools.length, 7)
  assert.equal(result.droppedTools.length, 1)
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
  assert.equal(result.allowedTools.length, 3)
})

test('applyRunProfileToolExposure tightens balanced schema budget with a smaller dynamic override', () => {
  // maxToolSchemaCharsOverride 小于档位静态上限时按更小的动态窗口预算执行。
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

test('applyRunProfileToolExposure caps non-expanded dynamic schema budget at profile limit', () => {
  const candidateTools = ['tool_a', 'tool_b', 'tool_c', 'tool_d', 'tool_e', 'tool_f', 'tool_g', 'tool_h']
  const result = applyRunProfileToolExposure(candidateTools, 'balanced', {
    toolDescriptors: candidateTools.map((name) => directlyExposedToolDescriptor(name)),
    toolSchemaChars: Object.fromEntries(candidateTools.map((name) => [name, 50_000])),
    maxToolSchemaCharsOverride: 1_000_000,
  })

  assert.equal(result.allowedTools.length, 7)
  assert.equal(result.droppedTools.length, 1)
})

test('applyRunProfileToolExposure leaves expanded schema budget fully open', () => {
  const candidateTools = ['tool_a', 'tool_b', 'tool_c', 'tool_d']
  const result = applyRunProfileToolExposure(candidateTools, 'expanded', {
    toolDescriptors: candidateTools.map((name) => directlyExposedToolDescriptor(name)),
    toolSchemaChars: Object.fromEntries(candidateTools.map((name) => [name, 50_000])),
    maxToolSchemaCharsOverride: 1,
  })

  assert.deepEqual(result.allowedTools.sort(), candidateTools.sort())
  assert.deepEqual(result.droppedTools, [])
})

test('applyRunProfileToolExposure keeps hot (recently used) tools when paging out under budget', () => {
  // 同 tier/同体积下，本会话用过的“热”工具应在字节预算淘汰中优先存活。
  const candidateTools = ['tool_a', 'tool_b', 'tool_c', 'tool_d', 'tool_e', 'tool_f', 'tool_g', 'tool_h']
  const result = applyRunProfileToolExposure(candidateTools, 'balanced', {
    toolDescriptors: candidateTools.map((name) => directlyExposedToolDescriptor(name)),
    toolSchemaChars: {
      tool_a: 50_000,
      tool_b: 50_000,
      tool_c: 50_000,
      tool_d: 50_000,
      tool_e: 50_000,
      tool_f: 50_000,
      tool_g: 50_000,
      tool_h: 50_000,
    },
    // balanced 的 360_000 预算只容得下 7 个；tool_f 是热工具，应挤掉一个冷工具留下来。
    toolUsageScores: { tool_f: 9 },
  })

  assert.equal(result.allowedTools.length, 7)
  assert.ok(result.allowedTools.includes('tool_f'))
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
      requestPolicy: RunProfileDefinitions.balanced.defaults.modelRequestPolicy,
      autoCategories: RunProfileDefinitions.balanced.automaticToolCategories,
    },
    {
      thinkingDepth: 'balanced',
      toolSurface: 'direct',
      requestPolicy: {
        temperature: 0.2,
        topP: 0.9,
        maxOutputTokens: 16_384,
      },
      autoCategories: [],
    }
  )
  assert.equal(RunProfileDefinitions.expanded.defaults.thinkingDepth, 'deep')
  assert.equal(RunProfileDefinitions.expanded.defaults.toolSurfaceProfile, 'expert')
  assert.deepEqual(RunProfileDefinitions.expanded.defaults.modelRequestPolicy, {
    temperature: 0.25,
    topP: 0.95,
    maxOutputTokens: 32_768,
  })
  assert.equal(RunProfileDefinitions.tiny.budget.maxToolCount, 20)
  assert.equal(RunProfileDefinitions.tiny.budget.maxSystemPromptChars, 24_000)
  assert.equal(RunProfileDefinitions.tiny.budget.maxToolSchemaChars, 96_000)
  assert.equal(RunProfileDefinitions.tiny.defaults.modelRequestPolicy.maxOutputTokens, 4_096)
  assert.equal(RunProfileDefinitions.compact.budget.maxToolCount, 64)
  assert.equal(RunProfileDefinitions.compact.budget.maxSystemPromptChars, 80_000)
  assert.equal(RunProfileDefinitions.compact.budget.maxToolSchemaChars, 220_000)
  assert.equal(RunProfileDefinitions.compact.defaults.modelRequestPolicy.maxOutputTokens, 8_192)
  assert.equal(RunProfileDefinitions.balanced.budget.maxToolCount, 160)
  assert.equal(RunProfileDefinitions.balanced.budget.maxSystemPromptChars, 220_000)
  assert.equal(RunProfileDefinitions.balanced.budget.maxToolSchemaChars, 360_000)
  assert.equal(RunProfileDefinitions.balanced.defaults.modelRequestPolicy.maxOutputTokens, 16_384)
  assert.equal(RunProfileDefinitions.expanded.budget.maxToolCount, null)
  assert.equal(RunProfileDefinitions.expanded.budget.maxSystemPromptChars, null)
  assert.equal(RunProfileDefinitions.expanded.budget.maxToolSchemaChars, null)
  assert.ok(RunProfileDefinitions.expanded.automaticToolCategories.includes('web'))
})

test('experimental run features require expanded profile', () => {
  assert.equal(isRunProfileExperimentalFeatureAllowed('expanded', 'orchestrator'), true)
  assert.equal(isRunProfileExperimentalFeatureAllowed('auto', 'orchestrator'), false)
})
