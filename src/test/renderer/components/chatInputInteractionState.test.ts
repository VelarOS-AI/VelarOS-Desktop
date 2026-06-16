/**
 * @test-meta
 * title: 聊天输入交互状态
 * summary: 渲染层 · 组件：验证发送提交与停止请求期间的输入锁定和按钮状态。
 * area: renderer
 */
import '@shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  resolveChatInputInteractionState,
  resolveChatInputPrimaryActionState,
  resolveChatInputPrimaryActionStopHandler,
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

test('chat input can send a draft that only contains virtual paste references', () => {
  const state = resolveChatInputInteractionState({
    disabled: false,
    fileCount: 0,
    hideSubmit: false,
    isStreaming: false,
    isSubmitting: false,
    value: '',
    virtualPasteReferenceCount: 1,
  })

  assert.equal(state.canSend, true)
  assert.equal(state.sendButtonTone, 'active')

  const primary = resolveChatInputPrimaryActionState({
    disabled: false,
    fileCount: 0,
    hideSubmit: false,
    isRunActive: false,
    isStopAvailable: false,
    isStopPending: false,
    isSubmitting: false,
    value: '',
    virtualPasteReferenceCount: 1,
  })

  assert.equal(primary.canSend, true)
  assert.equal(primary.disabled, false)
})

test('chat input primary action keeps sending state while a run is not stoppable yet', () => {
  const state = resolveChatInputPrimaryActionState({
    disabled: false,
    fileCount: 0,
    hideSubmit: false,
    isRunActive: true,
    isStopAvailable: false,
    isStopPending: false,
    isSubmitting: false,
    value: '',
  })

  assert.equal(state.kind, 'sending')
  assert.equal(state.showButton, true)
  assert.equal(state.disabled, true)
  assert.equal(state.pending, true)
})

test('chat input primary action switches to stop only when the active run is stoppable', () => {
  const state = resolveChatInputPrimaryActionState({
    disabled: false,
    fileCount: 0,
    hideSubmit: false,
    isRunActive: true,
    isStopAvailable: true,
    isStopPending: false,
    isSubmitting: false,
    value: '',
  })

  assert.equal(state.kind, 'stop')
  assert.equal(state.showButton, true)
  assert.equal(state.disabled, false)
  assert.equal(state.pending, false)
})

test('chat input disables the stop action after a stop request is sent', () => {
  const state = resolveChatInputPrimaryActionState({
    disabled: false,
    fileCount: 0,
    hideSubmit: false,
    isRunActive: true,
    isStopAvailable: true,
    isStopPending: true,
    isSubmitting: false,
    value: '',
  })

  assert.equal(state.kind, 'stop')
  assert.equal(state.showButton, true)
  assert.equal(state.disabled, true)
  assert.equal(state.pending, true)
})

test('chat input resolves the stop handler without invoking it during render', () => {
  let stopped = false
  const handler = resolveChatInputPrimaryActionStopHandler({
    onStopAvailable: true,
    handleStopRequest: () => {
      stopped = true
    },
  })

  assert.equal(stopped, false)
  assert.equal(typeof handler, 'function')

  handler?.()
  assert.equal(stopped, true)
})
