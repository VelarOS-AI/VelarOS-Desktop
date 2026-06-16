/**
 * @test-meta
 * title: 目标工具块渲染模型
 * summary: 渲染层 · 工具函数：验证目标模式工具块可复用计划卡片的活动态与步骤解析。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ToolCallBlock } from '@velaros/core/types'

import {
  getGoalToolBlockObjective,
  getGoalToolBlockSignature,
  isGoalToolBlockActive,
  isGoalToolStateToolName,
} from '../../../renderer/src/utils/tool/goalToolBlock.utils'
import { getPlanToolBlockSteps } from '../../../renderer/src/utils/tool/planToolBlock.utils'

function createToolBlock(
  toolName: string,
  id: string,
  overrides: Partial<ToolCallBlock> = {}
): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId: id,
    toolName,
    args: {},
    ...overrides,
  }
}

test('goal tool blocks expose one objective for the dock card', () => {
  const block = createToolBlock('create_goal', 'goal-1', {
    args: {
      objective: '修复目标模式顶部卡片',
      steps: [{ step: '定位现有计划卡', status: 'completed' }],
    },
    result: {
      status: 'active',
      goal: {
        objective: '让目标模式复用顶部消息栏卡片',
        status: 'active',
        steps: [
          { step: '定位现有计划卡', status: 'completed' },
          { step: '接入目标工具块', status: 'in_progress' },
        ],
      },
    },
  })

  assert.equal(getGoalToolBlockObjective(block), '让目标模式复用顶部消息栏卡片')
})

test('plan helpers do not coerce goal steps into plan phases', () => {
  const block = createToolBlock('create_goal', 'goal-1', {
    args: {
      objective: '修复目标模式顶部卡片',
      steps: [{ step: '定位现有计划卡', status: 'completed' }],
    },
    result: {
      status: 'active',
      goal: {
        objective: '让目标模式复用顶部消息栏卡片',
        status: 'active',
        steps: [
          { step: '定位现有计划卡', status: 'completed' },
          { step: '接入目标工具块', status: 'in_progress' },
        ],
      },
    },
  })

  assert.deepEqual(
    getPlanToolBlockSteps(block).map((step) => [step.title, step.status]),
    []
  )
})

test('goal tool active state follows create and terminal update results', () => {
  assert.equal(isGoalToolStateToolName('create_goal'), true)
  assert.equal(isGoalToolStateToolName('get_goal'), false)

  const activeCreate = createToolBlock('create_goal', 'goal-create', {
    result: {
      status: 'active',
      goal: { objective: '完成目标卡片', status: 'active' },
    },
  })
  const terminalUpdate = createToolBlock('update_goal', 'goal-complete', {
    args: { status: 'complete' },
    result: {
      status: 'complete',
      goal: { objective: '完成目标卡片', status: 'complete' },
    },
  })

  assert.equal(isGoalToolBlockActive(activeCreate), true)
  assert.equal(isGoalToolBlockActive(terminalUpdate), false)
})

test('goal tool signature changes when objective or status changes', () => {
  const first = createToolBlock('create_goal', 'goal-1', {
    result: {
      status: 'active',
      goal: { objective: '目标一', status: 'active' },
    },
  })
  const second = createToolBlock('create_goal', 'goal-1', {
    result: {
      status: 'complete',
      goal: { objective: '目标二', status: 'complete' },
    },
  })

  assert.notEqual(getGoalToolBlockSignature(first), getGoalToolBlockSignature(second))
})
