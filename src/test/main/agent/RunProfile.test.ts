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
      'show_user_action_cards',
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

  // tool-space 内核三件套（tool_map/tool_replace/tool_read）常驻。
  assert.ok(result.allowedTools.includes('tool_map'))
  assert.ok(result.allowedTools.includes('tool_replace'))
  assert.ok(result.allowedTools.includes('tool_read'))
  // 计划与目标同级常驻：启动即可用。
  assert.ok(result.allowedTools.includes('update_plan'))
  assert.ok(result.allowedTools.includes('get_plan'))
  assert.ok(result.allowedTools.includes('get_goal'))
  assert.ok(result.allowedTools.includes('create_goal'))
  assert.ok(result.allowedTools.includes('update_goal'))
  // 其余常驻高优先原语在 tiny 也保命。
  assert.ok(result.allowedTools.includes('ws_edit'))
  assert.ok(result.allowedTools.includes('bash'))
  assert.ok(result.allowedTools.includes('read'))
  assert.ok(result.allowedTools.includes('list'))
  assert.ok(result.allowedTools.includes('grep'))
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
    'workspace_roots',
    'workspace_add_root',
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
    'ws_edit',
  ]) {
    assert.ok(tiny.allowedTools.includes(toolName), `tiny should reserve ${toolName}`)
  }
  for (const toolName of nonResidentToolSpaceTools) {
    assert.equal(tiny.allowedTools.includes(toolName), false, `${toolName} should be on-demand`)
  }
  assert.equal(tiny.allowedTools.includes('show_user_action_cards'), false)
  // 计划与目标同级常驻：即使 tiny 的极紧字节预算下也保留（residents 不受字节预算裁剪）。
  assert.ok(tiny.allowedTools.includes('update_plan'))
  assert.ok(tiny.allowedTools.includes('get_plan'))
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
    'show_user_action_cards',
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

  // cold_tool 未标记 → pooled：预算紧的档位（byte≈0）容不下它，被淘汰成可换入；
  // 但 expanded 无预算上限，pooled 工具一律填满常驻，所以 cold_tool 在 expanded 会出现。
  assert.equal(tiny.allowedTools.includes('cold_tool'), false)
  assert.equal(compact.allowedTools.includes('cold_tool'), false)
  assert.equal(balanced.allowedTools.includes('cold_tool'), false)
  assert.ok(expanded.allowedTools.includes('cold_tool'))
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
  // 计数预算对可换页工具生效：换入的 protected 工具占满上限、超出的被淘汰。
  // 高优先的 pooled 工具（如 essential 档的 show_user_action_cards）可占用个别名额，故用上限而非精确值。
  assert.ok(allowedPageableTools.length <= (RunProfileDefinitions.tiny.budget.maxToolCount ?? 0))
  assert.equal(
    result.droppedTools.some((toolName) => protectedTools.includes(toolName)),
    true
  )
})

test('applyRunProfileToolExposure fills budget with enabled-category tools (page-in gate is category enablement, not per-tool hiding)', () => {
  // 新范式：一旦分类启用（工具进入候选池），预算够就把它们填成常驻，而不是默认藏起来等换入。
  // 「隐藏直到激活」的闸在维度一（分类启用），不在每个工具的 exposure 上。
  const tools = [
    'tool_map',
    'tool_replace',
    'ws_read',
    'move_file',
    'ws_run_command',
    'create_word_document',
  ]
  const toolDescriptors = [
    toolDescriptor('create_word_document', { categoryId: 'office' }),
    toolDescriptor('ws_read', { categoryId: 'workspace-inspect' }),
    toolDescriptor('move_file', { categoryId: 'workspace-edit' }),
    toolDescriptor('ws_run_command', { categoryId: 'workspace-execute' }),
  ]
  const result = applyRunProfileToolExposure(tools, 'compact', { toolDescriptors })

  // compact 预算充足（64 个名额），全部启用的候选工具都填成常驻，无一掉队。
  for (const tool of tools) {
    assert.ok(result.allowedTools.includes(tool), `${tool} should be budget-resident once enabled`)
  }
  assert.deepEqual(result.droppedTools, [])
})

test('applyRunProfileToolExposure pools uncommon tools and ranks common above situational under budget', () => {
  const tools = ['tool_map', 'tool_replace', 'custom_common_tool', 'custom_situational_tool']
  const descriptors = [
    toolDescriptor('tool_map', { exposure: { tier: 'essential', rank: 0 } }),
    toolDescriptor('tool_replace', { exposure: { tier: 'essential', rank: 2 } }),
    toolDescriptor('custom_common_tool', { exposure: { tier: 'common', rank: 100 } }),
    toolDescriptor('custom_situational_tool', { exposure: { tier: 'situational', rank: 100 } }),
  ]

  // 新范式：未标 profile 的 common/situational 工具默认进入分数队列；预算充足时都填成常驻。
  const roomy = applyRunProfileToolExposure(tools, 'balanced', { toolDescriptors: descriptors })
  assert.ok(roomy.allowedTools.includes('custom_common_tool'))
  assert.ok(roomy.allowedTools.includes('custom_situational_tool'))
  assert.deepEqual(roomy.droppedTools, [])

  // 预算收紧到只容得下一个 pooled 工具：common（低 tier=高优先）胜出，situational 掉成可换入。
  const tight = applyRunProfileToolExposure(tools, 'balanced', {
    toolDescriptors: descriptors,
    toolSchemaChars: { custom_common_tool: 50_000, custom_situational_tool: 50_000 },
    maxToolSchemaCharsOverride: 60_000,
  })
  assert.ok(tight.allowedTools.includes('custom_common_tool'))
  assert.equal(tight.allowedTools.includes('custom_situational_tool'), false)

  // 显式手动换入（protected）可无视 tier 抢回名额。
  const prepared = applyRunProfileToolExposure(tools, 'balanced', {
    protectedTools: ['custom_situational_tool'],
    toolDescriptors: descriptors,
    toolSchemaChars: { custom_common_tool: 50_000, custom_situational_tool: 50_000 },
    maxToolSchemaCharsOverride: 60_000,
  })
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

test('applyRunProfileToolExposure respects alwaysResident pin from tool definition metadata', () => {
  // 拆掉「只换入」结构层后，exposure metadata 仍生效的是 alwaysResident（钉死）与 tier/rank（优先级）。
  // 这里验证：alwaysResident 的工具无视预算保留，未标记的 pooled 工具在极紧预算下被淘汰成可换入。
  const result = applyRunProfileToolExposure(['pinned_tool', 'pooled_tool'], 'tiny', {
    toolDescriptors: [
      toolDescriptor('pinned_tool', {
        exposure: { tier: 'situational', rank: 900, profiles: { tiny: { alwaysResident: true } } },
      }),
      toolDescriptor('pooled_tool', {
        exposure: { tier: 'situational', rank: 100 },
      }),
    ],
    toolSchemaChars: { pinned_tool: 200_000, pooled_tool: 200_000 },
    maxToolSchemaCharsOverride: 1,
  })

  assert.ok(result.allowedTools.includes('pinned_tool'))
  assert.equal(result.allowedTools.includes('pooled_tool'), false)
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
