/**
 * @test-meta
 * title: Agent runtime capability page fault planner
 * summary: 主进程 · 智能体：验证控制面 capability pageFault 的纯判定行为。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { capabilityRunPlanner } from '@velaros/agent-runtime'
import type { ToolCategoryId, ToolDescriptor } from '@velaros/core/types'

function descriptor(name: string, categoryId: ToolCategoryId): ToolDescriptor {
  return {
    name,
    description: `${name} description`,
    permissions: [],
    categoryId,
    systemEnabled: true,
  }
}

test('resolveCapabilityPageFaults reports a forced discovery tool dropped by schema budget', () => {
  const pageFaults = capabilityRunPlanner.resolvePageFaults({
    requestedForcedToolChoice: { type: 'tool', toolName: 'tool_find' },
    resolvedForcedToolChoice: null,
    enabledToolDescriptors: [descriptor('tool_find', 'general')],
    baseAllowedToolNames: ['tool_find'],
    droppedToolNames: ['tool_find'],
    budgetOverrideToolNames: [],
  })

  assert.deepEqual(pageFaults, [
    {
      toolName: 'tool_find',
      categoryId: 'general',
      reason: 'schema-budget',
      recoveryHint: 'page-out-other-tools',
    },
  ])
})

test('resolveCapabilityPageFaults reports newly evicted page-in tools', () => {
  const collectorInputs: string[][] = []
  const pageFaults = capabilityRunPlanner.resolvePageFaults({
    requestedForcedToolChoice: null,
    resolvedForcedToolChoice: null,
    enabledToolDescriptors: [descriptor('large_tool', 'general')],
    baseAllowedToolNames: ['large_tool'],
    droppedToolNames: ['large_tool'],
    budgetOverrideToolNames: ['large_tool'],
    collectNewlyEvictedPagedInTools: (toolNames) => {
      collectorInputs.push([...toolNames])
      return toolNames
    },
  })

  assert.deepEqual(collectorInputs, [['large_tool']])
  assert.deepEqual(pageFaults, [
    {
      toolName: 'large_tool',
      categoryId: 'general',
      reason: 'schema-budget',
      recoveryHint: 'page-out-other-tools',
    },
  ])
})
