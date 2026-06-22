/**
 * @test-meta
 * title: 会话等待交互恢复对齐
 * summary: 验证从磁盘恢复的 awaiting 壳状态可在主进程无对应执行时被清理。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'
import { Result } from '@velaros/core/result'
import type { ExecutionHasPendingInteractionRequest } from '@velaros/core/types'

import { rendererIpc } from '../../../renderer/src/ipc'
import { reconcileSessionsPendingInteractionWithMain } from '../../../renderer/src/hooks/chat/runtime/ipc/chatSessionPendingInteractionEffects'
import {
  type createRuntimeState,
  createSession,
  createWorkspaceContext,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  applyRestoredPendingInteraction,
  clearRestoredPendingInteraction,
  sessionNeedsPendingInteractionReconcile,
} from '../../../renderer/src/utils/chat/chatSessionPendingInteraction.utils'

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

test('applyRestoredPendingInteraction refreshes confirmation payload from main snapshot', () => {
  const refreshed = applyRestoredPendingInteraction(
    {
      ...createSessionWithStatus('awaiting-confirmation'),
      runtime: {
        ...createSessionWithStatus('awaiting-confirmation').runtime,
        awaitingConfirmationExecutionId: 'exec-old',
        awaitingConfirmationMessage: '旧确认',
        awaitingConfirmationUserActionCards: [
          {
            id: 'card-old',
            title: 'Old card',
            description: 'Old card description',
            tone: 'info',
            icon: 'info',
            blocking: true,
            actions: [{ kind: 'acknowledge', label: 'Old' }],
            createdAt: 1,
          },
        ],
        awaitingInputExecutionId: 'exec-input-stale',
        awaitingInputQuestion: '旧输入',
      },
    },
    {
      kind: 'confirmation',
      executionId: 'exec-current',
      message: '新确认',
      userActionCards: [
        {
          id: 'card-current',
          title: 'Current card',
          description: 'Current card description',
          tone: 'warning',
          icon: 'warning',
          blocking: true,
          actions: [{ kind: 'acknowledge', label: 'Approve' }],
          createdAt: 2,
        },
      ],
    }
  )

  assert.equal(refreshed.runtime.status, 'awaiting-confirmation')
  assert.equal(refreshed.runtime.teamPhase, 'waiting-confirmation')
  assert.equal(refreshed.runtime.awaitingConfirmationExecutionId, 'exec-current')
  assert.equal(refreshed.runtime.awaitingConfirmationMessage, '新确认')
  assert.equal(refreshed.runtime.awaitingConfirmationUserActionCards[0]?.id, 'card-current')
  assert.equal(refreshed.runtime.awaitingInputExecutionId, null)
  assert.equal(refreshed.runtime.awaitingInputQuestion, null)
  assert.equal(refreshed.isStreaming, false)
})

test('applyRestoredPendingInteraction refreshes input payload from main snapshot', () => {
  const refreshed = applyRestoredPendingInteraction(
    createSessionWithStatus('awaiting-input'),
    {
      kind: 'input',
      executionId: 'exec-input-current',
      question: '请补充路径',
    }
  )

  assert.equal(refreshed.runtime.status, 'awaiting-input')
  assert.equal(refreshed.runtime.teamPhase, 'waiting-confirmation')
  assert.equal(refreshed.runtime.awaitingInputExecutionId, 'exec-input-current')
  assert.equal(refreshed.runtime.awaitingInputQuestion, '请补充路径')
  assert.equal(refreshed.runtime.awaitingConfirmationExecutionId, null)
  assert.equal(refreshed.runtime.awaitingConfirmationMessage, null)
  assert.deepEqual(refreshed.runtime.awaitingConfirmationUserActionCards, [])
})

test('reconcileSessionsPendingInteractionWithMain clears hidden workspace context awaiting shells', async () => {
  const originalHasPendingInteraction = rendererIpc.chat.hasPendingExecutionInteraction
  const calls: ExecutionHasPendingInteractionRequest[] = []
  rendererIpc.chat.hasPendingExecutionInteraction = async (request) => {
    calls.push(request)
    return Result.ok({ available: false })
  }

  try {
    const base = createSession('session-contexts', 100, 'balanced')
    const alphaAwaiting = createSessionWithStatus('awaiting-confirmation')
    const alpha = {
      ...createWorkspaceContext({ id: 'ctx-alpha', rootPath: '/repo/alpha', createdAt: 100 }),
      isStreaming: false,
      runtime: alphaAwaiting.runtime,
    }
    const beta = createWorkspaceContext({ id: 'ctx-beta', rootPath: '/repo/beta', createdAt: 100 })
    const session = {
      ...base,
      activeWorkspaceContextId: beta.id,
      projectRef: beta.rootPath,
      workspaceContexts: [alpha, beta],
      isStreaming: false,
      runtime: beta.runtime,
    }

    const [reconciled] = await reconcileSessionsPendingInteractionWithMain([session])
    const reconciledAlpha = reconciled.workspaceContexts.find((context) => context.id === alpha.id)

    assert.equal(reconciled.activeWorkspaceContextId, beta.id)
    assert.equal(reconciled.runtime.status, 'idle')
    assert.equal(reconciledAlpha?.runtime.status, 'idle')
    assert.equal(reconciledAlpha?.runtime.awaitingConfirmationExecutionId, null)
    assert.deepEqual(calls, [
      {
        sessionId: 'session-contexts',
        workspaceContextId: 'ctx-alpha',
        kind: 'confirmation',
      },
    ])
  } finally {
    rendererIpc.chat.hasPendingExecutionInteraction = originalHasPendingInteraction
  }
})

test('reconcileSessionsPendingInteractionWithMain does not synthesize missing workspace contexts', async () => {
  const originalHasPendingInteraction = rendererIpc.chat.hasPendingExecutionInteraction
  const calls: ExecutionHasPendingInteractionRequest[] = []
  rendererIpc.chat.hasPendingExecutionInteraction = async (request) => {
    calls.push(request)
    return Result.ok({ available: false })
  }

  try {
    const session = {
      ...createSessionWithStatus('awaiting-confirmation'),
      id: 'session-missing-contexts',
      activeWorkspaceContextId: 'ctx-missing',
      workspaceContexts: [],
    }

    const [reconciled] = await reconcileSessionsPendingInteractionWithMain([session])

    assert.deepEqual(calls, [])
    assert.deepEqual(reconciled.workspaceContexts, [])
    assert.equal(reconciled.runtime.status, 'awaiting-confirmation')
  } finally {
    rendererIpc.chat.hasPendingExecutionInteraction = originalHasPendingInteraction
  }
})
