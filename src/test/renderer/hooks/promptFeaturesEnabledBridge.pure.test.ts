/**
 * @test-meta
 * title: Prompt feature 事件工作区过滤
 * summary: 渲染层 · 纯函数：带 workspace context 的 prompt feature 事件只影响当前打开的 context。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { isPromptFeaturesEnabledEventInWorkspaceContext } from '../../../renderer/src/hooks/chat/bridges/usePromptFeaturesEnabledBridge'

test('prompt feature events with a different workspace context are ignored', () => {
  assert.equal(isPromptFeaturesEnabledEventInWorkspaceContext('ctx-alpha', 'ctx-beta'), false)
})

test('prompt feature events without a workspace context remain compatible with visible actions', () => {
  assert.equal(isPromptFeaturesEnabledEventInWorkspaceContext(null, 'ctx-beta'), true)
  assert.equal(isPromptFeaturesEnabledEventInWorkspaceContext('', 'ctx-beta'), true)
})
