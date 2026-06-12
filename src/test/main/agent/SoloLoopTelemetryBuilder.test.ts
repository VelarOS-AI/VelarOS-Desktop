/**
 * @test-meta
 * title: Solo loop telemetry builder
 * summary: 主进程 · 智能体：验证 SoloLoop 运行态 telemetry 的纯函数映射。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildSoloToolAllocatorTelemetry,
  buildSoloToolSchemaTelemetry,
} from '@velaros/agent-runtime'

test('buildSoloToolAllocatorTelemetry normalizes missing allocator messages to null', () => {
  const telemetry = buildSoloToolAllocatorTelemetry({
    baselineToolNames: ['tool_request'],
    grantedCategoryIds: ['workspace-inspect'],
    grantedToolNames: ['ws_read', 'tool_request'],
    deniedRequests: [
      {
        operation: 'edit',
        categoryId: 'workspace-edit',
        code: 'missing_workspace',
        message: '需要先选择工作区。',
      },
    ],
    advisor: {
      called: true,
    },
    fuse: {
      tripped: false,
    },
    message: 'allocator plan',
  })

  assert.deepEqual(telemetry, {
    advisorCalled: true,
    advisorMessage: null,
    advisorError: null,
    fuseTripped: false,
    fuseMessage: null,
    grantedCategoryIds: ['workspace-inspect'],
    grantedToolCount: 2,
    deniedRequests: [
      {
        operation: 'edit',
        categoryId: 'workspace-edit',
        code: 'missing_workspace',
        message: '需要先选择工作区。',
      },
    ],
    enableToolsPerSession: 0,
    dedupeHitCount: 0,
    invisibleToolCallCount: 0,
    confirmCardsPerSession: 0,
    toolsBlockCacheInvalidationRate: null,
    turnsPerCompletedTask: null,
  })
})

test('buildSoloToolAllocatorTelemetry includes tool layer counters', () => {
  const telemetry = buildSoloToolAllocatorTelemetry({
    grantedCategoryIds: [],
    grantedToolNames: [],
    deniedRequests: [],
    advisor: {
      called: false,
    },
    fuse: {
      tripped: false,
    },
    toolLayerMetrics: {
      enableToolsPerSession: 2,
      dedupeHitCount: 3,
      invisibleToolCallCount: 4,
      confirmCardsPerSession: 5,
      toolsBlockCacheInvalidationRate: 0.5,
      turnsPerCompletedTask: 7,
    },
  })

  assert.deepEqual(telemetry, {
    advisorCalled: false,
    advisorMessage: null,
    advisorError: null,
    fuseTripped: false,
    fuseMessage: null,
    grantedCategoryIds: [],
    grantedToolCount: 0,
    deniedRequests: [],
    enableToolsPerSession: 2,
    dedupeHitCount: 3,
    invisibleToolCallCount: 4,
    confirmCardsPerSession: 5,
    toolsBlockCacheInvalidationRate: 0.5,
    turnsPerCompletedTask: 7,
  })
})

test('buildSoloToolAllocatorTelemetry returns null without an allocator plan', () => {
  assert.equal(buildSoloToolAllocatorTelemetry(null), null)
})

test('buildSoloToolSchemaTelemetry reuses current chars when current profile is direct', () => {
  let baselineEstimateCalls = 0

  const telemetry = buildSoloToolSchemaTelemetry({
    toolContext: {
      codingSession: {
        getToolSurfaceProfile: () => 'direct',
      },
    },
    allowedTools: ['tool_read'],
    estimateCurrentSerializedChars: () => 1200,
    estimateBaselineSerializedChars: () => {
      baselineEstimateCalls += 1
      return 9999
    },
  })

  assert.equal(baselineEstimateCalls, 0)
  assert.deepEqual(telemetry, {
    currentProfile: 'direct',
    baselineProfile: 'direct',
    currentSerializedChars: 1200,
    baselineSerializedChars: 1200,
    savedChars: 0,
    overheadChars: 0,
    savedPercent: 0,
    currentEstimatedTokens: 300,
    baselineEstimatedTokens: 300,
    savedTokens: 0,
  })
})
