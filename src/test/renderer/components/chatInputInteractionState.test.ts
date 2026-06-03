/**
 * @test-meta
 * title: 聊天输入交互状态
 * summary: 渲染层 · 组件：验证发送提交与停止请求期间的输入锁定和按钮状态。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  resolveChatInputInteractionState,
  resolveChatInputStopState,
} from '../../../renderer/src/components/chat/composer/chatInputInteractionState.pure'

test('chat input locks the draft controls while a send submission is pending', () => {
  const state = resolveChatInputInteractionState({
    disabled: false,
    fileCount: 0,
    hideSubmit: false,
    isStreaming: false,
    isSubmitting: true,
    value: 'ship this',
  })

  assert.equal(state.composerDisabled, true)
  assert.equal(state.canSend, false)
  assert.equal(state.sendButtonTone, 'submitting')
})

test('chat input keeps normal send behavior when not submitting', () => {
  const state = resolveChatInputInteractionState({
    disabled: false,
    fileCount: 0,
    hideSubmit: false,
    isStreaming: false,
    isSubmitting: false,
    value: 'ship this',
  })

  assert.equal(state.composerDisabled, false)
  assert.equal(state.canSend, true)
  assert.equal(state.sendButtonTone, 'active')
})

test('chat input disables the stop action after a stop request is sent', () => {
  const state = resolveChatInputStopState({
    isStreaming: true,
    isStopPending: true,
    onStopAvailable: true,
  })

  assert.equal(state.showStopButton, true)
  assert.equal(state.stopButtonDisabled, true)
  assert.equal(state.stopButtonPending, true)
})
