/**
 * @test-meta
 * title: 会话等待交互恢复对齐
 * summary: 验证从磁盘恢复的 awaiting 壳状态可在主进程无对应执行时被清理。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { type createRuntimeState } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import { createSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  clearRestoredPendingInteraction,
  sessionNeedsPendingInteractionReconcile,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionPendingInteraction.pure'

function createSessionWithStatus(
  status: ReturnType<typeof createRuntimeState>['status']
) {
  const session = createSession('session-1', 100, 'balanced')
  return {
    ...session,
    isStreaming: false,
    runtime: {
      ...session.runtime,
      status,
      awaitingConfirmationExecutionId: status === 'awaiting-confirmation' ? 'exec-1' : null,
      awaitingConfirmationMessage: status === 'awaiting-confirmation' ? '请确认' : null,
      awaitingInputExecutionId: status === 'awaiting-input' ? 'exec-2' : null,
      awaitingInputQuestion: status === 'awaiting-input' ? '请输入' : null,
    },
  }
}

test('sessionNeedsPendingInteractionReconcile detects awaiting statuses', () => {
  assert.equal(sessionNeedsPendingInteractionReconcile(createSessionWithStatus('idle')), false)
  assert.equal(
    sessionNeedsPendingInteractionReconcile(createSessionWithStatus('awaiting-confirmation')),
    true
  )
  assert.equal(sessionNeedsPendingInteractionReconcile(createSessionWithStatus('awaiting-input')), true)
})

test('clearRestoredPendingInteraction resets awaiting shell to idle', () => {
  const cleared = clearRestoredPendingInteraction(createSessionWithStatus('awaiting-confirmation'))

  assert.equal(cleared.runtime.status, 'idle')
  assert.equal(cleared.runtime.awaitingConfirmationExecutionId, null)
  assert.equal(cleared.runtime.awaitingConfirmationMessage, null)
  assert.equal(cleared.isStreaming, false)
})
