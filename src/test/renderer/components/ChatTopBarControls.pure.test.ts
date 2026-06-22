/**
 * @test-meta
 * title: 聊天顶栏工作区上下文状态
 * summary: 渲染层 · 聊天：验证 workspace context tab 对非当前工作区运行状态的可见性派生。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  type ChatTopBarWorkspaceContextSummary,
  isWorkspaceContextActivityVisible,
  isWorkspaceContextSelectionDisabled,
} from '../../../renderer/src/features/chat/surfaces/ChatTopBarControls'

function context(
  runtimeStatus: ChatTopBarWorkspaceContextSummary['runtimeStatus'],
  isStreaming = false
): ChatTopBarWorkspaceContextSummary {
  return {
    id: `ctx-${runtimeStatus}`,
    title: runtimeStatus,
    rootPath: `/repo/${runtimeStatus}`,
    isStreaming,
    runtimeStatus,
  }
}

test('workspace context tabs show activity for every active run status', () => {
  assert.equal(isWorkspaceContextActivityVisible(context('running')), true)
  assert.equal(isWorkspaceContextActivityVisible(context('awaiting-input')), true)
  assert.equal(isWorkspaceContextActivityVisible(context('awaiting-confirmation')), true)
})

test('workspace context tabs keep completed and idle contexts visually quiet', () => {
  assert.equal(isWorkspaceContextActivityVisible(context('completed')), false)
  assert.equal(isWorkspaceContextActivityVisible(context('idle')), false)
  assert.equal(isWorkspaceContextActivityVisible(context('failed')), false)
})

test('workspace context tabs show activity when a background crew lane is streaming', () => {
  assert.equal(isWorkspaceContextActivityVisible(context('idle', true)), true)
})

test('workspace context tabs remain selectable while workspace project switching is locked', () => {
  assert.equal(
    isWorkspaceContextSelectionDisabled({
      workspaceSwitchLocked: true,
    }),
    false
  )
})
