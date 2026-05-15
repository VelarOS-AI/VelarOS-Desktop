import assert from 'node:assert/strict'

import { test } from 'bun:test'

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
  getPromptFeatureLabel,
  getRequiredPromptFeatureForTool,
  getToolCategoriesForPromptFeatures,
  PluginPromptFeatures,
  PromptFeatureManifests,
} from '../../shared/constants/promptFeatures'
import {
  CommandToolNames,
  FileChangeToolNames,
  ToolRenderToolNames,
} from '../../shared/constants/toolRendering'
import type { ToolCategoryId } from '../../shared/types'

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
  // global_search 和 get_git_commits 已覆盖到 workspace-inspect
  assert.equal(getToolCategoryId('global_search'), 'workspace-inspect')
  assert.ok(getToolNamesForCategories(['workspace-inspect']).includes('global_search'))
  assert.equal(getToolNamesForCategories(['system-control']).includes('global_search'), false)
  assert.equal(getToolNamesForCategories(['general']).includes('global_search'), false)

  assert.equal(getToolCategoryId('get_git_commits'), 'workspace-inspect')
  assert.ok(getToolNamesForCategories(['workspace-inspect']).includes('get_git_commits'))

  // manage_workspace_roots 保留在 general
  assert.equal(getToolCategoryId('manage_workspace_roots'), 'general')
  assert.ok(getToolNamesForCategories(['general']).includes('manage_workspace_roots'))
  assert.equal(
    getToolNamesForCategories(['system-control']).includes('manage_workspace_roots'),
    false
  )
})

test('getToolNamesForCategories expands virtual workspace bundle to concrete tool names', () => {
  const names = getToolNamesForCategories(['workspace'])
  assert.ok(names.includes('velaros_workspace_read'))
  assert.ok(names.includes('velaros_workspace_prepare_edit'))
  assert.ok(names.includes('run_command'))
})

test('Agent role allow-lists keep workspace root management directly available', () => {
  const registry = new AgentRoleRegistry(new AgentSkillRepository([new BuiltinRoleProvider()]))
  const roles = registry.buildRoleMap()

  for (const roleId of ['chat', 'operator', 'architect', 'coder'] as const) {
    assert.ok(
      roles.get(roleId)?.toolNames.includes('manage_workspace_roots'),
      `${roleId} should include manage_workspace_roots`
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

test('prompt feature manifests only reference registered tools and categories', () => {
  const allToolNames = new Set(Object.values(ToolCategoryToolNames).flat())

  for (const feature of PromptFeatureManifests) {
    assert.equal(getPromptFeatureLabel(feature.id), feature.label)

    for (const categoryId of feature.toolCategoryIds) {
      assert.ok(
        categoryId in ToolCategoryToolNames,
        `${feature.id} references unknown tool category ${categoryId}`
      )
    }

    for (const toolName of feature.requiredToolNames ?? []) {
      assert.ok(allToolNames.has(toolName), `${feature.id} references unknown tool ${toolName}`)
      assert.equal(
        getRequiredPromptFeatureForTool(toolName, getToolCategoryId(toolName)),
        feature.id,
        `${toolName} should require ${feature.id}`
      )
    }
  }

  assert.deepEqual(getToolCategoriesForPromptFeatures(['office-pdf-edit', 'browser', 'widget']), [
    'office',
    'browser',
    'general',
  ])
  assert.equal(PluginPromptFeatures.includes('plan'), false)
})

// 历史上还有一个 open_url 工具用于显式调用系统浏览器打开 URL，已被下线，
// 关联的描述断言一并删除。
