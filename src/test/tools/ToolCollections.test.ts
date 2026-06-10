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
  ResidentBootstrapToolNamesByProfile,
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
  getToolOrchestrationMetadata,
  getToolPromptFeatureGate,
  inferToolRenderKind,
} from '@velaros/core/constants/toolMetadataCatalog'
import { WorkspaceBundleMemberIds } from '@velaros/core/constants/toolSpacePolicy'
import type { ChatPromptFeatureId } from '@velaros/core/types'
import type { ToolCategoryId } from '@velaros/core/types'

import { AgentRoleRegistry } from '../../main/agent/RoleRegistry'
import { AgentSkillRepository, BuiltinRoleProvider } from '../../main/agent/skills'
import {
  getToolCategoryId,
  getToolNamesForCategories,
  resolveToolCategoryId,
  ToolCategoryToolNames,
  ToolCollectionsByCategory,
} from '../../main/tools/ToolCollections'
import {
  CommandToolNames,
  FileChangeToolNames,
  ToolRenderToolNames,
} from '../../shared/constants/toolRendering'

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

test('ToolCollections applies category overrides consistently', () => {
  // global_search 和 get_git_commits 的产品归属由核心 metadata 覆盖到 workspace-inspect。
  assert.equal(getToolMetadataCategoryId('global_search'), 'workspace-inspect')
  assert.equal(getToolCategoryId('global_search'), 'workspace-inspect')
  assert.ok(getToolNamesForCategories(['workspace-inspect']).includes('global_search'))
  assert.equal(getToolNamesForCategories(['system-control']).includes('global_search'), false)
  assert.equal(getToolNamesForCategories(['general']).includes('global_search'), false)

  assert.equal(getToolMetadataCategoryId('get_git_commits'), 'workspace-inspect')
  assert.equal(getToolCategoryId('get_git_commits'), 'workspace-inspect')
  assert.ok(getToolNamesForCategories(['workspace-inspect']).includes('get_git_commits'))

  // workspace_roots 物理上来自 system-control，但核心工作区导航保留在 general。
  assert.equal(getToolMetadataCategoryId('workspace_roots'), 'general')
  assert.equal(getToolCategoryId('workspace_roots'), 'general')
  assert.ok(getToolNamesForCategories(['general']).includes('workspace_roots'))
  assert.equal(
    getToolNamesForCategories(['system-control']).includes('workspace_roots'),
    false
  )

  assert.equal(getToolCategoryId('run_command'), 'system-control')
  assert.ok(getToolNamesForCategories(['system-control']).includes('run_command'))
  assert.equal(getToolCategoryId('velaros_workspace_run_command'), 'workspace-execute')
  assert.ok(
    getToolNamesForCategories(['workspace-execute']).includes('velaros_workspace_run_command')
  )
})

test('getToolNamesForCategories expands virtual workspace bundle to concrete tool names', () => {
  const names = getToolNamesForCategories(['workspace'])
  assert.ok(names.includes('velaros_workspace_read'))
  assert.ok(names.includes('velaros_workspace_prepare_edit'))
  assert.ok(names.includes('velaros_workspace_run_command'))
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
    'packages/agent-runtime/src/prompts/segments.ts',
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
  for (const toolName of ToolSpaceKernelToolNames) {
    assert.equal(
      DefaultToolExposureByName[toolName]?.alwaysResident,
      true,
      `${toolName} should be resident in every profile`
    )
  }

  assert.ok(
    ToolSpaceKernelToolNames.includes('tool_batch' as (typeof ToolSpaceKernelToolNames)[number]),
    'tool_batch should be a ToolOS kernel tool'
  )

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

test('tool metadata catalog drives render, prompt feature and orchestration semantics', () => {
  assert.equal(inferToolRenderKind('velaros_workspace_prepare_edit'), 'edit-preview')
  assert.equal(inferToolRenderKind('velaros_workspace_apply_edit'), 'edit-apply')
  assert.equal(inferToolRenderKind('browser_click'), 'browser')

  assert.equal(getToolPromptFeatureGate('create_spreadsheet', 'office'), 'office-spreadsheet')
  assert.equal(getToolPromptFeatureGate('show_widget', 'general'), null)
  assert.equal(getToolPromptFeatureGate('browser_click', 'browser'), 'browser')

  assert.equal(
    getToolOrchestrationMetadata('velaros_workspace_prepare_edit')?.transactionWrite,
    true
  )
  assert.equal(getToolOrchestrationMetadata('move_file')?.nonTransactionalWorkspaceWrite, true)
  assert.equal(
    getToolOrchestrationMetadata('velaros_workspace_run_batch')?.disabledInOrchestrator,
    true
  )
})

test('tool space methods use semantic render kinds with generic wrench fallback', () => {
  assert.equal(inferToolRenderKind('tool_request'), 'tool-request')
  assert.equal(inferToolRenderKind('tool_batch'), 'tool-batch')
  assert.equal(inferToolRenderKind('tool_map'), 'tool-map')
  assert.equal(inferToolRenderKind('tool_find'), 'tool-find')
  assert.equal(inferToolRenderKind('tool_page'), 'tool-page')
  assert.equal(inferToolRenderKind('tool_read'), 'tool-read')
  assert.equal(inferToolRenderKind('tool_replace'), 'tool-replace')
  assert.equal(inferToolRenderKind('tool_reflect'), 'tool-reflect')
  assert.equal(inferToolRenderKind('unknown_future_tool'), 'generic')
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
    getRequiredPromptFeatureForTool('show_widget', getToolCategoryId('show_widget')),
    null
  )

  assert.deepEqual(getToolCategoriesForPromptFeatures(['office-pdf-edit', 'browser', 'widget']), [
    'office',
    'browser',
    'general',
  ])
  assert.deepEqual(normalizePromptFeatures(['plan', 'browser']), ['plan', 'browser'])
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
