/**
 * @test-meta
 * title: 计划工具块渲染模型
 * summary: 渲染层 · 工具函数：验证计划工具块的终态与 Dock 活跃态判断。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ToolCallBlock } from '@velaros/core/types'

import {
  arePlanToolStepsCompleted,
  isPlanToolBlockComplete,
} from '../../../renderer/src/utils/tool/planToolBlock.utils'

function createPlanBlock(overrides: Partial<ToolCallBlock> = {}): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId: 'plan-1',
    toolName: 'update_plan',
    args: {},
    ...overrides,
  }
}

test('plan tool blocks are complete when every step is terminal', () => {
  assert.equal(
    arePlanToolStepsCompleted([
      { id: 'done', title: '已完成', objective: null, status: 'completed' },
      { id: 'skip', title: '已跳过', objective: null, status: 'skipped' },
      { id: 'fail', title: '已失败', objective: null, status: 'failed' },
    ]),
    true
  )
})

test('failed update_plan tool blocks are complete for Dock eligibility', () => {
  const failedBlock = createPlanBlock({
    args: {
      plan: [
        { id: 'inspect', step: '核对当前实现', status: 'in_progress' },
        { id: 'verify', step: '跑回归验证', status: 'pending' },
      ],
    },
    error: 'complete_step evidence is not backed by host-observed evidence',
  })

  assert.equal(isPlanToolBlockComplete(failedBlock), true)
})
