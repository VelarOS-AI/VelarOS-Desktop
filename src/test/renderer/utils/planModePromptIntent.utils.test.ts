/**
 * @test-meta
 * title: 模式提示词意图工具函数
 * summary: 渲染层 · 工具函数工具函数：模式提示词意图的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { detectPlanModePromptHint } from '../../../renderer/src/utils/chat/planModePromptIntent.utils'

test('detectPlanModePromptHint detects plan-like requests', () => {
  assert.equal(detectPlanModePromptHint('先给我一个计划再开始改代码'), true)
  assert.equal(detectPlanModePromptHint('please make a plan before editing'), true)
})

test('detectPlanModePromptHint respects explicit negation', () => {
  assert.equal(detectPlanModePromptHint('不用计划，直接改'), false)
  assert.equal(detectPlanModePromptHint('do not use planning, just fix it'), false)
})
