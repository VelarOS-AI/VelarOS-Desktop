/**
 * @test-meta
 * title: Solo loop tool exposure adapter
 * summary: 主进程 · 智能体：验证 SoloLoop 运行侧工具暴露适配不丢失 workspace 常驻工具。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  resolveSoloLoopProtectedTools,
  resolveSoloLoopToolCategoriesForExposure,
} from '@velaros/agent-runtime'
import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'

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
