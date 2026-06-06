/**
 * @test-meta
 * title: 模式提示词意图工具函数
 * summary: 渲染层 · 工具函数工具函数：模式提示词意图的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  detectGoalModePromptHint,
  detectPlanModePromptHint,
  shouldRequestGoalModePreflight,
} from '../../../renderer/src/utils/chat/planModePromptIntent.utils'

test('detectPlanModePromptHint detects plan-like requests', () => {
  assert.equal(detectPlanModePromptHint('先给我一个计划再开始改代码'), true)
  assert.equal(detectPlanModePromptHint('please make a plan before editing'), true)
})

test('detectPlanModePromptHint respects explicit negation', () => {
  assert.equal(detectPlanModePromptHint('不用计划，直接改'), false)
  assert.equal(detectPlanModePromptHint('do not use planning, just fix it'), false)
})

test('detectGoalModePromptHint detects goal-like completion requests', () => {
  assert.equal(detectGoalModePromptHint('目标模式把这个功能做完，完成前不要停'), true)
  assert.equal(detectGoalModePromptHint('一直跑到任务完成，自己验证后收尾'), true)
  assert.equal(detectGoalModePromptHint('keep going until this is fully done'), true)
  assert.equal(detectGoalModePromptHint('complete the whole goal end to end'), true)
})

test('detectGoalModePromptHint avoids ordinary target-object mentions and negation', () => {
  assert.equal(detectGoalModePromptHint('把 target mesh LOD 算对'), false)
  assert.equal(detectGoalModePromptHint('目标值先设成 42'), false)
  assert.equal(detectGoalModePromptHint('不要开启目标模式，普通改一下'), false)
  assert.equal(detectGoalModePromptHint('do not use goal mode, just patch it'), false)
})

test('shouldRequestGoalModePreflight only prompts when goal mode can be newly enabled', () => {
  const input = '一直推进直到完成再停'

  assert.equal(shouldRequestGoalModePreflight({ input, goalMode: false, enabled: true }), true)
  assert.equal(shouldRequestGoalModePreflight({ input, goalMode: true, enabled: true }), false)
  assert.equal(shouldRequestGoalModePreflight({ input, goalMode: false, enabled: false }), false)
  assert.equal(shouldRequestGoalModePreflight({ input: '普通修一下', goalMode: false, enabled: true }), false)
})
