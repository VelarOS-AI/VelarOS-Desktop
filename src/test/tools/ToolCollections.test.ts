import assert from 'node:assert/strict'
import test from 'node:test'
import type { ToolCategoryId } from '../../shared/types'
import { CommandToolNames, FileChangeToolNames } from '../../shared/constants/toolRendering'
import { AgentRoleRegistry } from '../../main/agent/roles/AgentRoleRegistry'
import { AgentSkillRepository, BuiltInRoleSkillProvider } from '../../main/agent/skills'
import { builtinTools } from '../../main/tools/ToolHelper'
import {
  getToolCategoryId,
  getToolNamesForCategories,
  resolveToolCategoryId,
  ToolCategoryToolNames,
  ToolCollectionsByCategory,
} from '../../main/tools/ToolCollections'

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
  assert.equal(getToolCategoryId('global_search'), 'general')
  assert.ok(getToolNamesForCategories(['general']).includes('global_search'))
  assert.equal(getToolNamesForCategories(['system-control']).includes('global_search'), false)
})

test('Agent role tool allow-lists only reference registered tool collection names', () => {
  const registry = new AgentRoleRegistry(new AgentSkillRepository([new BuiltInRoleSkillProvider()]))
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

  for (const toolName of [...FileChangeToolNames, ...CommandToolNames]) {
    assert.ok(allToolNames.has(toolName), `tool rendering references unknown tool ${toolName}`)
    assert.doesNotThrow(
      () => getToolCategoryId(toolName),
      `tool rendering references uncategorized tool ${toolName}`
    )
  }
})

test('open_url prompt makes external-browser intent explicit', () => {
  assert.match(builtinTools.open_url.description, /外部浏览器专用工具/)
  assert.match(builtinTools.open_url.description, /不是默认的“打开网站”工具/)
  assert.match(builtinTools.open_url.description, /默认调用 enter_browser_site/)
})
