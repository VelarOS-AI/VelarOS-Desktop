/**
 * @test-meta
 * title: 开发工作台闭环按钮状态
 * summary: 渲染层 · 开发工作台：验证发送和停止请求期间的主操作按钮防重入状态。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveClosedLoopToolbarState } from '../../../../renderer/src/features/devWorkbench/components/composerClosedLoopToolbarState.pure'

test('closed loop toolbar disables stop while a stop request is pending', () => {
  const state = resolveClosedLoopToolbarState({
    canRunClosedLoopAction: false,
    closedLoopActionCanStop: true,
    closedLoopActionIsSending: false,
    closedLoopActionStopPending: true,
  })

  assert.equal(state.disabled, true)
  assert.equal(state.showSpinner, true)
  assert.equal(state.tone, 'stop-pending')
})

test('closed loop toolbar keeps send enabled for a ready draft', () => {
  const state = resolveClosedLoopToolbarState({
    canRunClosedLoopAction: true,
    closedLoopActionCanStop: false,
    closedLoopActionIsSending: false,
    closedLoopActionStopPending: false,
  })

  assert.equal(state.disabled, false)
  assert.equal(state.showSpinner, false)
  assert.equal(state.tone, 'ready')
})
