/**
 * @test-meta
 * title: 工具集合
 * summary: 工具注册：验证工具集合的核心行为与回归场景。
 * area: tools
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'

import { applyRunProfileToolExposure } from '@velaros/agent-runtime'
import {
  DefaultEnabledPromptFeatures,
  getPromptFeatureLabel,
  getRequiredPromptFeatureForTool,
  getToolCategoriesForPromptFeatures,
  normalizePromptFeatures,
  PluginPromptFeatures,
  PromptFeatureManifests,
} from '@velaros/core/constants/promptFeatures'
import {
  HiddenToolSpaceToolNames,
  isHiddenToolSpaceToolName,
  ResidentBootstrapToolNames,
  ResidentBootstrapToolNamesByProfile,
  ResidentControlToolNames,
  ToolSpaceKernelToolNames,
} from '@velaros/core/constants/residentTools'
import {
  DefaultLoadableToolCategories,
  DefaultOpenToolCategories,
  DefaultResidentToolCategories,
  ToolCategoryDefinitions,
  ToolCategoryDomainValues,
  ToolOsStateValues,
} from '@velaros/core/constants/toolCategories'
import {
  DefaultToolExposureByName,
  DefaultToolMetadataByName,
  getToolMetadataCategoryId,
  getToolPromptFeatureGate,
  inferToolRenderKind,
} from '@velaros/core/constants/toolMetadataCatalog'
import { WorkspaceBundleMemberIds } from '@velaros/core/constants/toolSpacePolicy'
import type { ChatPromptFeatureId } from '@velaros/core/types'
import type { ToolCategoryId } from '@velaros/core/types'

import { AgentRoleRegistry } from '../../main/agent/RoleRegistry'
import { AgentSkillRepository, BuiltinRoleProvider } from '../../main/agent/skills'
import { BuiltinProvider } from '../../main/tools/BuiltinProvider'
import {
  getToolCategoryId,
  getToolNamesForCategories,
  resolveToolCategoryId,
  ToolCategoryToolNames,
  ToolCollectionsByCategory,
} from '../../main/tools/ToolCollections'
import { ToolRegistry } from '../../main/tools/ToolRegistry'
import {
  CommandToolNames,
  FileChangeToolNames,
  ToolRenderToolNames,
} from '../../shared/constants/toolRendering'

// 已注册工具描述（model-face）总字符软上限，用于控制每轮注入提示词的体积。
// 这是可调阈值、不是硬约束：当确需补充准确的工具描述或参数说明时，可在权衡提示词
// 开销后上调本值。优先保证「描述与实际行为一致」，不要为压字数而牺牲描述准确性。
// 2026-06-28：接入 7 个 loadable 项目发现/诊断工具(不进每轮常驻面、仅 tool_map 浏览时出现)后 44500→46000。
// 2026-07-01：新增常驻 ask_user(专门的"提问卡")后 46000→46500。
// 2026-07-02：新增常驻 distill_context(蒸馏折叠,与 recall_context 配对)后 46500→47000。
// 2026-07-03：新增 browser_performance + emulate 节流参数(吸收自 chrome-devtools-mcp)后 47000→47500。
// 2026-07-03：新增 browser_screencast(页面录屏合成 GIF)后 47500→48000。
// 2026-07-05：工具例子补全一轮(browser_act/save_memory/browser 套件/office 结构化/wait_for_observation
//   等补多场景例子,提高"看到就会用";同期删 4 个仪式感事务工具净减一部分)后 48000→54000,留出继续补参数说明的余量。
const MaxRegisteredToolDescriptionChars = 54_000
// 已注册工具总数软上限(含 loadable)。同样可调:接入有价值的 loadable 工具时按需上调。
// 2026-06-28 接入项目发现/开发诊断 7 个 loadable 工具(discover_projects 等)后 129→136。
// 2026-07-02 新增常驻 distill_context(蒸馏折叠,与 recall_context 配对)后 136→137。
// 2026-07-03 新增 browser_performance(trace/insight/堆快照,吸收自 chrome-devtools-mcp)后 137→138。
// 2026-07-03 新增 browser_screencast(页面录屏合成 GIF)后 138→139。
const MaxRegisteredToolCount = 139
// 收窄 tool_read 为技能读取、退役工具页 schema 预览与 ToolPageReadLedger 后,Categories.ts 缩到 ~2113,
// 棘轮相应收紧。schema 仍在 ToolSpaceSchemas.ts(下方 doesNotMatch 断言守住真正意图)。
const MaxToolSpaceRuntimeModuleLines = 2160

function createSnapshotToolContext() {
  const activeCategories = Object.keys(ToolCollectionsByCategory) as ToolCategoryId[]
  return {
    abortSignal: new AbortController().signal,
    log: Log.tag('ToolCollectionsSnapshotTest'),
    grantedPermissions: new Set(),
    hasWorkspaceRoot: () => true,
    isBrowserModeActive: () => false,
    isToolSystemEnabled: () => true,
    getEnabledToolCategories: () => activeCategories,
    listToolCategories: () => [],
    setCurrentVisibleToolSurfaceProfiles: () => undefined,
    codingSession: {
      hasToolCategoryAccess: (categoryId: ToolCategoryId) => activeCategories.includes(categoryId),
      isToolCategoryAllowed: () => true,
      hasActiveToolCategoryAccess: (categoryId: ToolCategoryId) =>
        activeCategories.includes(categoryId),
      hasPromptFeatureAccess: () => true,
      getToolSurfaceProfile: () => 'guided',
      getBudgetOverrideToolNames: () => [],
    },
    role: {
      id: 'coder',
      label: 'coder',
      description: 'coder',
      nextAllowedRoles: [],
    },
    browser: {
      isActive: () => false,
      getContext: () => null,
    },
    system: {
      listWorkspaceRoots: () => [
        {
          path: '/tmp/workspace',
          active: true,
          exists: true,
          removable: true,
          source: 'project',
        },
      ],
    },
    workspace: {},
    memory: {},
    knowledge: {},
    governance: {},
    activeContext: {},
    conversation: {},
  } as any
}

function createBuiltinToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry()
  registry.registerProvider(new BuiltinProvider())
  return registry
}

function collectToolCollectionSnapshot() {
  const rows = Object.entries(ToolCollectionsByCategory).map(([categoryId, tools]) => ({
    categoryId,
    count: Object.keys(tools).length,
    descriptionChars: Object.values(tools).reduce(
      (total, tool) => total + tool.description.length,
      0
    ),
  }))

  return {
    rows,
    totalCount: rows.reduce((total, row) => total + row.count, 0),
    totalDescriptionChars: rows.reduce((total, row) => total + row.descriptionChars, 0),
  }
}

function resolveBalancedToolExposure(
  registry: ToolRegistry,
  ctx: ReturnType<typeof createSnapshotToolContext>
) {
  const descriptors = registry.listAvailable(ctx)
  const toolSchemaChars = registry.estimateToolSerializedCharsByName(ctx)
  return applyRunProfileToolExposure(
    descriptors.map((descriptor) => descriptor.name),
    'balanced',
    {
      toolDescriptors: descriptors,
      toolSchemaChars,
      maxToolSchemaCharsOverride: null,
    }
  )
}

test('ToolCollections derives category name catalog from registered collections', () => {
  for (const [fallbackCategoryId, tools] of Object.entries(ToolCollectionsByCategory)) {
    for (const toolName of Object.keys(tools)) {
      const categoryId = resolveToolCategoryId(toolName, fallbackCategoryId as ToolCategoryId)

      assert.equal(getToolCategoryId(toolName), categoryId)
      assert.ok(
        ToolCategoryToolNames[categoryId].includes(toolName),
        `${toolName} should be listed under ${categoryId}`
      )
    }
  }
})

test('ToolCollections keeps the catalog bounded and balanced model face under budget', () => {
  const registry = createBuiltinToolRegistry()
  const ctx = createSnapshotToolContext()
  const snapshot = collectToolCollectionSnapshot()
  const balancedExposure = resolveBalancedToolExposure(registry, ctx)

  assert.ok(
    registry.names.length <= MaxRegisteredToolCount,
    `registered tool catalog should stay <=${MaxRegisteredToolCount} while long-tail tools remain sub-agent callable, got ${registry.names.length}`
  )
  assert.equal(snapshot.totalCount, registry.names.length)
  assert.ok(
    snapshot.totalDescriptionChars <= MaxRegisteredToolDescriptionChars,
    `registered tool descriptions should stay <=${MaxRegisteredToolDescriptionChars} chars, got ${snapshot.totalDescriptionChars}`
  )
  // 新范式：balanced 会把工具 schema 字节预算尽量填满常驻，不再是旧的极简 bootstrap（≤24）。
  // 真正的硬上限是字节预算（resolveBalancedToolExposure 传入的 360k），数量只是次级护栏——
  // 所以断言「填进了一个健康的集合，但仍被预算限制在合理上限内」。
  assert.ok(
    balancedExposure.allowedTools.length >= 24 && balancedExposure.allowedTools.length <= 100,
    `balanced should fill the schema budget yet stay bounded, got ${balancedExposure.allowedTools.length}`
  )
})

test('ToolRegistry keeps resident prefix stable when dynamic tools are appended', () => {
  const registry = createBuiltinToolRegistry()
  const ctx = createSnapshotToolContext()
  const balancedExposure = resolveBalancedToolExposure(registry, ctx)

  // 拆掉结构层后没有「保证不在预算集」的工具了，改用「先从基线里挪走一个非常驻工具、再作为动态换入
  // 追加回去」来模拟 page-in：验证追加不扰动前面已缓存的常驻前缀、且新工具落在末尾（供 provider 前缀缓存）。
  const pagedInTool = 'ws_symbols'
  const baseTools = balancedExposure.allowedTools.filter((name) => name !== pagedInTool)
  const firstNames = Object.keys(registry.toAiTools(ctx, baseTools))
  const secondNames = Object.keys(registry.toAiTools(ctx, baseTools))

  assert.deepEqual(secondNames, firstNames)
  assert.equal(firstNames.includes(pagedInTool), false)

  const withDynamicTool = [...baseTools, pagedInTool]
  const appendedNames = Object.keys(registry.toAiTools(ctx, withDynamicTool))
  assert.deepEqual(appendedNames.slice(0, firstNames.length), firstNames)
  assert.equal(appendedNames.at(-1), pagedInTool)
})

test('ToolCollections keeps legacy ToolOS lease helpers out of the default builtin surface', () => {
  const legacyToolNames = [
    'tool_request',
    'tool_batch',
    'tool_find',
    'tool_page',
    'tool_reflect',
    'call_tool_chain',
    'call_tool_with_timeout',
  ]
  const generalToolNames = Object.keys(ToolCollectionsByCategory.general)

  assert.deepEqual(
    legacyToolNames.filter((toolName) => generalToolNames.includes(toolName)),
    [],
    'legacy tool lease and reflection helpers should not be registered by default'
  )
  assert.ok(generalToolNames.includes('tool_map'))
  assert.ok(generalToolNames.includes('tool_replace'))
  assert.ok(generalToolNames.includes('tool_read'))
})

test('ToolCollections does not keep an env switch for retired ToolOS helpers', () => {
  const collectionSource = readFileSync(
    join(process.cwd(), 'src/main/tools/collections/builtin/Collection.ts'),
    'utf8'
  )

  assert.doesNotMatch(collectionSource, /VELAROS_LEGACY_TOOL_LEASE/)
  assert.doesNotMatch(collectionSource, /CategoriesLegacy\.tool/)
  assert.doesNotMatch(collectionSource, /TimedToolCall\.tool/)
  assert.doesNotMatch(collectionSource, /legacyCategoriesTools|timedToolCallTools/)
})

test('current tool docs do not advertise retired ToolOS entrypoints', () => {
  const docs = [
    'docs/run-profiles.md',
    'docs/prompt-architecture.md',
    'docs/modules/tools.md',
  ]

  for (const relativePath of docs) {
    const source = readFileSync(join(process.cwd(), relativePath), 'utf8')

    assert.doesNotMatch(
      source,
      /tool_request|tool_batch|tool_find|tool_page|availability:"all"|availability 使用/,
      `${relativePath} should describe tool_map/tool_replace instead of retired helper entrypoints`
    )
  }
})

test('ToolCollections applies category overrides consistently', () => {
  assert.equal(getToolCategoryId('grep'), 'system-control')
  assert.ok(getToolNamesForCategories(['system-control']).includes('grep'))
  assert.equal(getToolNamesForCategories(['workspace-inspect']).includes('grep'), false)

  assert.equal(getToolMetadataCategoryId('get_git_commits'), 'workspace-inspect')
  assert.equal(getToolCategoryId('get_git_commits'), 'workspace-inspect')
  assert.ok(getToolNamesForCategories(['workspace-inspect']).includes('get_git_commits'))

  // workspace_roots 物理上来自 system-control，但核心工作区导航保留在 general。
  assert.equal(getToolMetadataCategoryId('workspace_roots'), 'general')
  assert.equal(getToolCategoryId('workspace_roots'), 'general')
  assert.ok(getToolNamesForCategories(['general']).includes('workspace_roots'))
  assert.equal(getToolMetadataCategoryId('workspace_add_root'), 'general')
  assert.equal(getToolCategoryId('workspace_add_root'), 'general')
  assert.ok(getToolNamesForCategories(['general']).includes('workspace_add_root'))
  assert.equal(
    getToolNamesForCategories(['system-control']).includes('workspace_roots'),
    false
  )
  assert.equal(
    getToolNamesForCategories(['system-control']).includes('workspace_add_root'),
    false
  )

  assert.equal(getToolCategoryId('bash'), 'system-control')
  assert.ok(getToolNamesForCategories(['system-control']).includes('bash'))
  assert.equal(getToolCategoryId('ws_run_command'), 'workspace-execute')
  assert.ok(
    getToolNamesForCategories(['workspace-execute']).includes('ws_run_command')
  )
})

test('memory category exposes one canonical query tool instead of parallel recall tools', () => {
  const memoryToolNames = getToolNamesForCategories(['memory'])

  assert.ok(memoryToolNames.includes('save_memory'))
  assert.ok(memoryToolNames.includes('search_memories'))
  assert.ok(memoryToolNames.includes('get_memory'))
  assert.ok(memoryToolNames.includes('archive_memory'))

  for (const retiredToolName of [
    'recall_memory',
    'browse_memory',
    'lookup_entity',
    'get_user_profile',
  ]) {
    assert.equal(memoryToolNames.includes(retiredToolName), false)
  }
})

test('getToolNamesForCategories expands virtual workspace bundle to concrete tool names', () => {
  const names = getToolNamesForCategories(['workspace'])
  assert.ok(names.includes('ws_read'))
  assert.ok(names.includes('ws_edit'))
  assert.ok(names.includes('ws_run_command'))
})

test('workspace tool collections expose compact ws-prefixed canonical tool names', () => {
  const names = getToolNamesForCategories([
    'workspace-inspect',
    'workspace-edit',
    'workspace-execute',
  ])

  assert.ok(names.includes('ws_read'))
  assert.ok(names.includes('ws_edit'))
  assert.ok(names.includes('ws_run_command'))
  assert.equal(
    names.some((name) => name.startsWith('velaros_workspace_')),
    false
  )
})

test('code intelligence exposes one graph primitive instead of parallel code_* tools', () => {
  const names = getToolNamesForCategories(['code-intelligence'])
  const legacyLanguageServiceTools = [
    'analyze_symbol_impact',
    'find_importers',
    'find_imports',
    'find_references',
    'find_symbols',
    'find_unused_exports',
    'list_exports',
    'read_symbol',
  ]

  assert.deepEqual(names, ['code_graph'])
  assert.equal(getToolCategoryId('code_graph'), 'code-intelligence')
  assert.equal(inferToolRenderKind('code_graph'), 'search')
  assert.equal(DefaultToolExposureByName.code_graph?.tier, 'situational')
  assert.equal(
    names.some((name) => name.startsWith('code_') && name !== 'code_graph'),
    false
  )
  for (const toolName of legacyLanguageServiceTools) {
    assert.equal(
      getToolNamesForCategories(['workspace-inspect']).includes(toolName),
      false,
      `${toolName} should be routed through code_graph`
    )
  }
})

test('overlapping tool descriptions draw callable bidirectional boundaries', () => {
  const systemTools = ToolCollectionsByCategory['system-control']
  const workspaceInspect = ToolCollectionsByCategory['workspace-inspect']
  const workspaceExecute = ToolCollectionsByCategory['workspace-execute']
  const codeIntelligence = ToolCollectionsByCategory['code-intelligence']

  assert.match(systemTools.read.description, /ws_read/)
  assert.match(workspaceInspect.ws_read.description, /\bread\b/)
  assert.match(systemTools.grep.description, /ws_search/)
  assert.match(workspaceInspect.ws_search.description, /\bgrep\b/)
  assert.match(systemTools.bash.description, /ws_run_command/)
  assert.match(systemTools.bash.description, /sandbox/)
  assert.match(systemTools.bash.description, /workspace-space-isolation/)
  assert.match(workspaceExecute.ws_run_command.description, /\bbash\b/)
  assert.match(workspaceInspect.get_project_info.description, /monorepo/)
  assert.match(workspaceInspect.get_project_info.description, /cwd/)
  assert.match(workspaceInspect.get_project_info.description, /package\.json/)

  assert.doesNotMatch(
    [
      systemTools.read.description,
      systemTools.grep.description,
      systemTools.bash.description,
      workspaceInspect.ws_read.description,
      workspaceInspect.ws_search.description,
      workspaceExecute.ws_run_command.description,
      codeIntelligence.code_graph.description,
    ].join('\n'),
    /velaros_workspace_|workspace-execute\b|find_symbols|analyze_symbol_impact/
  )
})

test('tool category definitions are centralized in the core category catalog', () => {
  for (const categoryId of Object.keys(ToolCollectionsByCategory)) {
    assert.ok(
      categoryId in ToolCategoryDefinitions,
      `${categoryId} should be defined in core tool category catalog`
    )
  }

  assert.deepEqual(WorkspaceBundleMemberIds, [
    'workspace-inspect',
    'workspace-edit',
    'workspace-execute',
  ])
  assert.deepEqual(DefaultResidentToolCategories, ['general'])
})

test('tool categories expose ToolOS domain and state metadata directly', () => {
  assert.equal(ToolCategoryDefinitions.general.toolOs.domain, 'core')
  assert.equal(ToolCategoryDefinitions.workspace.toolOs.domain, 'workspace')
  assert.equal(ToolCategoryDefinitions['workspace-inspect'].toolOs.defaultState, 'loadable')
  assert.equal(ToolCategoryDefinitions['workspace-edit'].toolOs.defaultState, 'needs_setup')
  assert.equal(ToolCategoryDefinitions.web.toolOs.domain, 'research')
})

test('default-open tool categories are explicit low-risk capability defaults', () => {
  assert.deepEqual(ToolCategoryDomainValues, [
    'core',
    'workspace',
    'research',
    'memory',
    'artifacts',
    'browser',
    'system',
  ])
  assert.deepEqual(ToolOsStateValues, ['resident', 'loadable', 'needs_setup', 'unavailable'])
  assert.deepEqual(DefaultResidentToolCategories, ['general'])
  assert.deepEqual(DefaultLoadableToolCategories, ['workspace-inspect', 'web'])
  assert.deepEqual(DefaultOpenToolCategories, ['general', 'workspace-inspect', 'web'])
  assert.equal(ToolCategoryDefinitions.general.toolOs.domain, 'core')
  assert.equal(ToolCategoryDefinitions.general.toolOs.defaultState, 'resident')
  assert.equal(ToolCategoryDefinitions['workspace-inspect'].toolOs.domain, 'workspace')
  assert.equal(ToolCategoryDefinitions['workspace-inspect'].toolOs.defaultState, 'loadable')
  assert.equal(ToolCategoryDefinitions.web.toolOs.domain, 'research')
  assert.equal(ToolCategoryDefinitions.web.toolOs.defaultState, 'loadable')
  assert.equal(ToolCategoryDefinitions.browser.toolOs.domain, 'browser')
  assert.equal(ToolCategoryDefinitions.browser.toolOs.defaultState, 'needs_setup')
})

test('ToolOS runtime code derives category defaults from toolOs metadata', () => {
  const sourceFiles = [
    'packages/core/src/constants/toolCategories.ts',
    'packages/core/src/types/tool.ts',
    'packages/agent-runtime/src/tools/discovery-availability.ts',
    'packages/agent-runtime/src/tools/index.ts',
    'packages/agent-runtime/src/tools/registry.ts',
    'packages/agent-runtime/src/agent/CodingSessionTracker.ts',
    'packages/agent-runtime/src/agent/PromptState.ts',
    'packages/agent-runtime/src/prompts/segments/runtime.ts',
    'src/main/agent/AgentSurfaceProfile.ts',
    'src/main/tools/collections/builtin/Categories.ts',
  ]
  const legacyPattern = new RegExp(
    [
      ['Default', 'Enabled', 'Tool', 'Categories'],
      ['\\.', 'default', 'Enabled'],
      ['\\.', 'requires', 'Explicit', 'Enable'],
    ]
      .map((parts) => parts.join(''))
      .join('|')
  )

  for (const relativePath of sourceFiles) {
    const source = readFileSync(join(process.cwd(), relativePath), 'utf8')
    assert.doesNotMatch(
      source,
      legacyPattern,
      `${relativePath} should use ToolOS metadata instead of legacy category flags`
    )
  }
})

test('tool metadata category overrides reference registered tools and core categories', () => {
  const allToolNames = new Set(Object.values(ToolCategoryToolNames).flat())

  for (const [toolName, metadata] of Object.entries(DefaultToolMetadataByName)) {
    if (!metadata.categoryId) {
      continue
    }

    assert.ok(
      allToolNames.has(toolName),
      `metadata category override references unknown tool ${toolName}`
    )
    assert.ok(
      metadata.categoryId in ToolCategoryDefinitions,
      `${toolName} references unknown metadata category ${metadata.categoryId}`
    )
    assert.equal(getToolCategoryId(toolName), metadata.categoryId)
  }
})

test('internal tool exposure policy is centralized in the exposure catalog', () => {
  const allToolNames = new Set(Object.values(ToolCategoryToolNames).flat())

  for (const toolName of Object.keys(DefaultToolExposureByName)) {
    assert.ok(allToolNames.has(toolName), `exposure catalog references unknown tool ${toolName}`)
  }

  for (const [categoryId, tools] of Object.entries(ToolCollectionsByCategory)) {
    for (const [toolName, tool] of Object.entries(tools)) {
      assert.equal(
        (tool as any).exposure,
        undefined,
        `${categoryId}.${toolName} should use ToolMetadataCatalog instead of inline exposure`
      )
    }
  }
})

test('resident tool constants are backed by profile exposure metadata', () => {
  assert.deepEqual(
    [...ToolSpaceKernelToolNames],
    ['tool_map', 'tool_replace'],
    'the resident ToolOS kernel should stay to one catalog tool and one change tool'
  )

  for (const toolName of ToolSpaceKernelToolNames) {
    assert.equal(
      DefaultToolExposureByName[toolName]?.alwaysResident,
      true,
      `${toolName} should be resident in every profile`
    )
  }

  for (const legacyToolName of ['tool_request', 'tool_batch', 'tool_find', 'tool_page']) {
    assert.equal(
      DefaultToolExposureByName[legacyToolName],
      undefined,
      `${legacyToolName} should not have default exposure metadata after leaving the default surface`
    )
  }

  assert.deepEqual([...ResidentBootstrapToolNames], [
    'read',
    'write',
    'edit',
    'list',
    'grep',
    'bash',
    'ps',
    'open',
    'get_goal',
    'create_goal',
    'update_goal',
    'recall_context',
    'distill_context',
    'request_confirmation',
    'show_user_action_cards',
    'ask_user',
    'dispatch_agent',
    'workspace_roots',
    'workspace_add_root',
    'ws_read',
    'ws_search',
    'ws_edit',
    'ws_run_command',
    'git_status',
    'git_diff',
    'suggest_system_tool_install',
  ])
  assert.deepEqual([...ResidentControlToolNames].slice(0, 5), [
    'tool_map',
    'tool_replace',
    'read',
    'write',
    'edit',
  ])
  assert.deepEqual(ResidentBootstrapToolNamesByProfile.tiny, [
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
  ])
  assert.equal(ResidentBootstrapToolNamesByProfile.tiny.includes('update_plan' as never), false)
  assert.equal(ResidentBootstrapToolNamesByProfile.tiny.includes('get_plan' as never), false)
  assert.ok(ResidentBootstrapToolNamesByProfile.tiny.includes('create_goal'))
  assert.ok(ResidentBootstrapToolNamesByProfile.compact.includes('create_goal'))
  assert.ok(ResidentBootstrapToolNamesByProfile.compact.includes('ws_read'))
  assert.ok(ResidentBootstrapToolNamesByProfile.compact.includes('git_diff'))
  assert.ok(ResidentBootstrapToolNamesByProfile.balanced.includes('dispatch_agent'))
  assert.ok(ResidentBootstrapToolNamesByProfile.balanced.includes('ws_edit'))
  assert.ok(ResidentBootstrapToolNamesByProfile.balanced.includes('ws_run_command'))

  for (const hiddenToolName of HiddenToolSpaceToolNames) {
    assert.equal(
      ToolSpaceKernelToolNames.includes(
        hiddenToolName as (typeof ToolSpaceKernelToolNames)[number]
      ),
      false,
      `${hiddenToolName} should not be a resident kernel tool`
    )
    assert.equal(isHiddenToolSpaceToolName(hiddenToolName), true)
    assert.equal(DefaultToolExposureByName[hiddenToolName]?.alwaysResident, false)
  }

  for (const [profile, toolNames] of Object.entries(ResidentBootstrapToolNamesByProfile)) {
    for (const toolName of toolNames) {
      assert.equal(
        DefaultToolExposureByName[toolName]?.profiles?.[
          profile as keyof typeof ResidentBootstrapToolNamesByProfile
        ]?.alwaysResident,
        true,
        `${toolName} should be resident in ${profile}`
      )
    }
  }
})

test('Agent role allow-lists keep workspace root entry directly available', () => {
  const registry = new AgentRoleRegistry(new AgentSkillRepository([new BuiltinRoleProvider()]))
  const roles = registry.buildRoleMap()

  for (const roleId of ['chat', 'operator', 'architect', 'coder'] as const) {
    assert.ok(
      roles.get(roleId)?.toolNames.includes('workspace_roots'),
      `${roleId} should include workspace_roots`
    )
    assert.ok(
      roles.get(roleId)?.toolNames.includes('workspace_add_root'),
      `${roleId} should include workspace_add_root`
    )
  }
})

test('Agent role tool allow-lists only reference registered tool collection names', () => {
  const registry = new AgentRoleRegistry(new AgentSkillRepository([new BuiltinRoleProvider()]))
  const allToolNames = new Set(Object.values(ToolCategoryToolNames).flat())

  for (const role of registry.buildRoleMap().values()) {
    for (const toolName of role.toolNames) {
      assert.ok(allToolNames.has(toolName), `${role.id} references unknown tool ${toolName}`)
      assert.doesNotThrow(
        () => getToolCategoryId(toolName),
        `${role.id} references uncategorized tool ${toolName}`
      )
    }
  }
})

test('tool rendering name lists only reference registered tools', () => {
  const allToolNames = new Set(Object.values(ToolCategoryToolNames).flat())

  for (const toolName of [...FileChangeToolNames, ...CommandToolNames, ...ToolRenderToolNames]) {
    assert.ok(allToolNames.has(toolName), `tool rendering references unknown tool ${toolName}`)
    assert.doesNotThrow(
      () => getToolCategoryId(toolName),
      `tool rendering references uncategorized tool ${toolName}`
    )
  }
})

test('tool metadata catalog drives render and prompt feature semantics', () => {
  // ws_edit=编辑文件→铅笔(file-change)，ws_list_files=列出文件→文件夹(list-files)，语义图标。
  assert.equal(inferToolRenderKind('ws_edit'), 'file-change')
  assert.equal(inferToolRenderKind('ws_list_files'), 'list-files')
  assert.equal(inferToolRenderKind('browser_click'), 'browser')

  assert.equal(getToolPromptFeatureGate('create_spreadsheet', 'office'), 'office-spreadsheet')
  assert.equal(getToolPromptFeatureGate('show_widget', 'general'), null)
  assert.equal(getToolPromptFeatureGate('browser_click', 'browser'), null)
})

test('tool space methods use semantic render kinds with generic wrench fallback', () => {
  assert.equal(inferToolRenderKind('tool_map'), 'tool-map')
  assert.equal(inferToolRenderKind('tool_read'), 'tool-read')
  assert.equal(inferToolRenderKind('tool_replace'), 'tool-replace')
  assert.equal(inferToolRenderKind('tool_reflect'), 'tool-reflect')
  assert.equal(inferToolRenderKind('unknown_future_tool'), 'generic')
})

test('builtin tool-space implementation keeps schemas split out of the runtime module', () => {
  const categoriesSource = readFileSync(
    join(process.cwd(), 'src/main/tools/collections/builtin/Categories.ts'),
    'utf8'
  )
  const schemaSource = readFileSync(
    join(process.cwd(), 'src/main/tools/collections/builtin/ToolSpaceSchemas.ts'),
    'utf8'
  )

  assert.ok(
    categoriesSource.split('\n').length < MaxToolSpaceRuntimeModuleLines,
    'Categories.ts should stay focused on tool-space runtime behavior'
  )
  assert.match(schemaSource, /toolSpaceQueryMethodSchema/)
  assert.match(schemaSource, /toolBatchMethodSchema/)
  assert.doesNotMatch(categoriesSource, /const toolSpaceBaseSchema = z\.object/)
  assert.doesNotMatch(categoriesSource, /const toolBatchSchema = z\.object/)
})

test('prompt feature manifests only reference registered tools and categories', () => {
  for (const feature of PromptFeatureManifests) {
    assert.equal(getPromptFeatureLabel(feature.id), feature.label)

    for (const categoryId of feature.toolCategoryIds) {
      assert.ok(
        categoryId in ToolCategoryToolNames,
        `${feature.id} references unknown tool category ${categoryId}`
      )
    }
  }

  assert.equal(
    getRequiredPromptFeatureForTool(
      'create_word_document',
      getToolCategoryId('create_word_document')
    ),
    'office-document'
  )
  assert.equal(
    getRequiredPromptFeatureForTool(
      'convert_pdf_to_word',
      getToolCategoryId('convert_pdf_to_word')
    ),
    'office-pdf-convert'
  )
  assert.equal(
    getRequiredPromptFeatureForTool(
      'convert_document_to_markdown',
      getToolCategoryId('convert_document_to_markdown')
    ),
    'office'
  )
  assert.equal(
    getRequiredPromptFeatureForTool('show_widget', getToolCategoryId('show_widget')),
    null
  )

  assert.deepEqual(getToolCategoriesForPromptFeatures(['office-pdf-edit', 'widget']), [
    'office',
    'general',
  ])
  assert.deepEqual(normalizePromptFeatures(['plan']), ['plan'])
  assert.equal(PluginPromptFeatures.includes('plan'), false)
  assert.equal(PluginPromptFeatures.includes('widget'), false)
})

test('workspace sandbox is not part of prompt feature manifests', () => {
  const legacyFeatureId = 'workspace-sandbox'

  assert.deepEqual(normalizePromptFeatures([legacyFeatureId as ChatPromptFeatureId]), [])
  assert.equal(PluginPromptFeatures.includes(legacyFeatureId as never), false)
  assert.equal(DefaultEnabledPromptFeatures.includes(legacyFeatureId as never), false)
  assert.deepEqual(getToolCategoriesForPromptFeatures([legacyFeatureId as ChatPromptFeatureId]), [])
})

// 历史上还有一个 open_url 工具用于显式调用系统浏览器打开 URL，已被下线，
// 关联的描述断言一并删除。
