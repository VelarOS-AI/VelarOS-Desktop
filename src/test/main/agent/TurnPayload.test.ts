/**
 * @test-meta
 * title: 轮次载荷
 * summary: 主进程 · 智能体：验证轮次载荷的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { createInternalFollowUpMessage } from '@velaros/agent-runtime'

import { TurnPayload } from '../../../main/agent/context/TurnPayload'

test('TurnPayload hides internal follow-up messages from debug payloads', () => {
  const payload = new TurnPayload().build({
    turn: 2,
    roleResolution: {
      id: 'coder',
      label: 'Coder',
      description: '',
      workflowType: 'coding-task',
      contract: { expectedOutputKind: 'implementation' },
      skillMarkdown: '',
      routeNote: '',
    } as any,
    roleRuntimeModel: null,
    systemPrompt: 'system',
    devEnvironmentContext: null,
    stableCutoff: 0,
    promptSegments: [],
    skippedPromptSegments: [],
    history: [{ role: 'user', content: '开始' }, createInternalFollowUpMessage('内部续跑')],
    toolContext: {
      listTools: () => [],
      getEnabledToolCategories: () => [],
      isBrowserModeActive: () => false,
      hasWorkspaceRoot: () => true,
      codingSession: {
        getActiveToolCategories: () => [],
      },
    } as any,
  })

  assert.deepEqual(payload.messages, [{ role: 'user', content: '开始' }])
})

test('TurnPayload elides old long user prompts on repeated debug payloads', () => {
  const originalPrompt = `请处理这个很长的任务 ${'x'.repeat(8_000)}`
  const payload = new TurnPayload().build({
    turn: 6,
    roleResolution: {
      id: 'coder',
      label: 'Coder',
      description: '',
      workflowType: 'coding-task',
      contract: { expectedOutputKind: 'implementation' },
      skillMarkdown: '',
      routeNote: '',
    } as any,
    roleRuntimeModel: null,
    systemPrompt: 'system',
    devEnvironmentContext: null,
    stableCutoff: 0,
    promptSegments: [],
    skippedPromptSegments: [],
    history: [
      { role: 'user', content: originalPrompt },
      { role: 'assistant', content: '我先检查项目。' },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'tool-1',
            toolName: 'run_command',
            output: { type: 'text', value: '{"success":true}' },
          },
        ],
      },
    ],
    toolContext: {
      listTools: () => [],
      getEnabledToolCategories: () => [],
      isBrowserModeActive: () => false,
      hasWorkspaceRoot: () => true,
      codingSession: {
        getActiveToolCategories: () => [],
      },
    } as any,
  })

  assert.equal(payload.messages[0]?.role, 'user')
  assert.match(String(payload.messages[0]?.content), /已从重复调试载荷中省略/)
  assert.doesNotMatch(String(payload.messages[0]?.content), /x{200}/)
})

test('TurnPayload preserves tool allocator and turn planning telemetry', () => {
  const payload = new TurnPayload().build({
    turn: 3,
    roleResolution: {
      id: 'coder',
      label: 'Coder',
      description: '',
      workflowType: 'coding-task',
      contract: { expectedOutputKind: 'implementation' },
      skillMarkdown: '',
      routeNote: '',
    } as any,
    roleRuntimeModel: null,
    systemPrompt: 'system',
    devEnvironmentContext: null,
    stableCutoff: 0,
    promptSegments: [],
    skippedPromptSegments: [],
    history: [{ role: 'user', content: '继续' }],
    allowedTools: ['tool_request'],
    toolAllocatorTelemetry: {
      advisorCalled: true,
      advisorMessage: 'granted',
      advisorError: null,
      fuseTripped: false,
      fuseMessage: null,
      grantedCategoryIds: ['workspace-inspect'],
      grantedToolCount: 1,
      deniedRequests: [],
      enableToolsPerSession: 2,
      dedupeHitCount: 3,
      invisibleToolCallCount: 4,
      confirmCardsPerSession: 5,
      toolsBlockCacheInvalidationRate: 0.5,
      turnsPerCompletedTask: 6,
    },
    turnPlanningTelemetry: {
      turn: 3,
      runProfile: 'balanced',
      cacheHit: true,
      signature: 'stable-signature',
      durationMs: 2,
      categoryListCalls: 0,
      schemaEstimateCalls: 0,
      runtimeToolCategoryCount: 1,
      allocatorCatalogCategoryCount: 1,
      visibleEnabledCategoryCount: 1,
      toolSchemaCandidateCount: 1,
      estimatedToolSchemaChars: 100,
      toolSchemaBudgetScale: 0.85,
      residentToolCount: 1,
      droppedToolCount: 0,
      expiredToolNameLeases: [],
      categorySummary: [{ id: 'general', toolCount: 1 }],
    },
    toolContext: {
      listTools: () => [{ name: 'tool_request' }, { name: 'tool_find' }],
      isBrowserModeActive: () => false,
      hasWorkspaceRoot: () => true,
      codingSession: {
        getActiveToolCategories: () => ['general'],
      },
    } as any,
  })

  assert.deepEqual(payload.allowedTools, ['tool_request'])
  assert.equal(payload.toolAllocatorTelemetry?.advisorCalled, true)
  assert.equal(payload.toolAllocatorTelemetry?.enableToolsPerSession, 2)
  assert.equal(payload.toolAllocatorTelemetry?.dedupeHitCount, 3)
  assert.equal(payload.toolAllocatorTelemetry?.invisibleToolCallCount, 4)
  assert.equal(payload.toolAllocatorTelemetry?.confirmCardsPerSession, 5)
  assert.equal(payload.toolAllocatorTelemetry?.toolsBlockCacheInvalidationRate, 0.5)
  assert.equal(payload.toolAllocatorTelemetry?.turnsPerCompletedTask, 6)
  assert.equal(payload.turnPlanningTelemetry?.cacheHit, true)
  assert.equal(payload.turnPlanningTelemetry?.estimatedToolSchemaChars, 100)
  assert.equal(payload.turnPlanningTelemetry?.categorySummary[0]?.toolCount, 1)
})
