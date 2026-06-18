/**
 * @test-meta
 * title: Solo context overflow turn runner
 * summary: 主进程 · 智能体：验证 SoloLoop 单轮模型调用在上下文超限时按恢复阶梯重试。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ContextDegradeAction } from '@velaros/agent-runtime'
import {
  executeSoloStreamTurnWithContextRecovery,
  markContextOverflowReplayUnsafe,
  recoveryRunPlanner,
} from '@velaros/agent-runtime'

test('executeSoloStreamTurnWithContextRecovery retries with a fresh executor after context recovery', async () => {
  const executors = [{ id: 'initial' }, { id: 'retry' }]
  const attemptedExecutors: string[] = []
  const appliedActions: Array<ContextDegradeAction['kind']> = []
  const recovery = recoveryRunPlanner.plan({ forcedToolChoice: undefined })
  recovery.contextOverflow.ladder = [
    { kind: 'semantic-compact', level: 1 },
    { kind: 'compact-soft', level: 2, targetPercent: 60 },
    { kind: 'surrender', level: 3 },
  ]

  const result = await executeSoloStreamTurnWithContextRecovery({
    turn: 7,
    recovery,
    abortSignal: new AbortController().signal,
    initialExecutor: executors[0],
    createExecutor: () => executors[1],
    executeStreamTurn: async ({ executor }) => {
      attemptedExecutors.push(executor.id)
      if (attemptedExecutors.length === 1) {
        throw new Error('This model maximum context length is 128000 tokens')
      }
      return { hasToolUse: true, inputTokens: 123 }
    },
    applyDegradeAction: async (action) => {
      appliedActions.push(action.kind)
      return action.kind === 'compact-soft'
    },
    log: {
      error: () => undefined,
    },
  })

  assert.deepEqual(attemptedExecutors, ['initial', 'retry'])
  assert.deepEqual(appliedActions, ['semantic-compact', 'compact-soft'])
  assert.deepEqual(result, {
    turnResult: { hasToolUse: true, inputTokens: 123 },
    executor: executors[1],
  })
})

test('executeSoloStreamTurnWithContextRecovery does not replay unsafe context overflow after output', async () => {
  const recovery = recoveryRunPlanner.plan({ forcedToolChoice: undefined })
  const error = new Error('This model maximum context length is 128000 tokens')
  markContextOverflowReplayUnsafe(error, {
    hasVisibleOutput: true,
    hasToolUse: false,
  })
  let applied = 0
  let created = 0

  await assert.rejects(
    executeSoloStreamTurnWithContextRecovery({
      turn: 8,
      recovery,
      abortSignal: new AbortController().signal,
      initialExecutor: { id: 'initial' },
      createExecutor: () => {
        created += 1
        return { id: 'retry' }
      },
      executeStreamTurn: async () => {
        throw error
      },
      applyDegradeAction: async () => {
        applied += 1
        return true
      },
      log: {
        error: () => undefined,
      },
    }),
    error
  )

  assert.equal(applied, 0)
  assert.equal(created, 0)
})
