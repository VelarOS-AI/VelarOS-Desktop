/**
 * @test-meta
 * title: Solo context degrade action executor
 * summary: 主进程 · 智能体：验证 SoloLoop 上下文超限降级动作的具体执行行为。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { applySoloContextDegradeAction, contextRunPlanner } from '@velaros/agent-runtime'
import type { ToolDescriptor } from '@velaros/core/types'

function descriptor(name: string): ToolDescriptor {
  return {
    name,
    description: `${name} description`,
    permissions: [],
    categoryId: 'general',
    systemEnabled: true,
  }
}

test('applySoloContextDegradeAction narrows visible tools for solo context overflow', async () => {
  const baseAllowedTools = [
    'tool_map',
    'tool_find',
    'tool_page',
    'tool_read',
    'tool_replace',
    'tool_reflect',
    'create_word_document',
    'browser_click_coordinates',
    'velaros_workspace_apply_edit',
  ]
  const visibleToolSnapshots: string[][] = []
  const narrowedSnapshots: string[][] = []
  const contextPlan = contextRunPlanner.plan({
    model: 'gpt-test',
    contextWindow: 128_000,
    toolSchemaChars: Object.fromEntries(baseAllowedTools.map((toolName) => [toolName, 10_000])),
  })

  const changed = await applySoloContextDegradeAction(
    { kind: 'narrow-tools', level: 4, narrowToProfile: 'tiny' },
    {
      loopHistory: {
        emergencyCompact: () => {
          throw new Error('unexpected emergency compaction')
        },
        semanticCompact: () => {
          throw new Error('unexpected semantic compaction')
        },
        dropHistoryToFallback: () => {
          throw new Error('unexpected history drop')
        },
      },
      toolRegistry: {
        estimateToolSerializedCharsByName: () =>
          Object.fromEntries(baseAllowedTools.map((toolName) => [toolName, 10_000])),
      },
      log: {
        warn: () => undefined,
      },
      roleRuntime: { model: 'gpt-test' },
      systemPrompt: '',
      history: [] as ModelMessage[],
      turn: 3,
      events: {},
      contextUsageOptions: {},
      baseAllowedTools,
      protectedTools: [],
      enabledToolDescriptors: baseAllowedTools.map(descriptor),
      zoneAllocation: contextPlan.zoneAllocation,
      toolContext: {
        setCurrentVisibleToolNames: (toolNames: string[]) => {
          visibleToolSnapshots.push([...toolNames])
        },
        codingSession: {
          getToolUsageScores: () => ({}),
        },
      },
      currentAllowedTools: baseAllowedTools,
      summarize: async () => null,
      signal: new AbortController().signal,
      onToolsNarrowed: (toolNames) => {
        narrowedSnapshots.push([...toolNames])
      },
    }
  )

  assert.equal(changed, true)
  assert.deepEqual(visibleToolSnapshots, [narrowedSnapshots[0]])
  assert.ok(narrowedSnapshots[0].length < baseAllowedTools.length)
  assert.ok(narrowedSnapshots[0].includes('tool_map'))
})
