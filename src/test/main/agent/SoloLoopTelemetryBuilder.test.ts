/**
 * @test-meta
 * title: Solo loop telemetry builder
 * summary: 主进程 · 智能体：验证 SoloLoop 运行态 telemetry 的纯函数映射。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { buildSoloToolAllocatorTelemetry } from '@velaros/agent-runtime'

test('buildSoloToolAllocatorTelemetry normalizes missing allocator messages to null', () => {
  const telemetry = buildSoloToolAllocatorTelemetry({
    baselineToolNames: ['tool_request'],
    grantedCategoryIds: ['workspace-inspect'],
    grantedToolNames: ['velaros_workspace_read', 'tool_request'],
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
  })
})

test('buildSoloToolAllocatorTelemetry returns null without an allocator plan', () => {
  assert.equal(buildSoloToolAllocatorTelemetry(null), null)
})
