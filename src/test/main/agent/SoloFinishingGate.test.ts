/**
 * @test-meta
 * title: Solo finishing gate
 * summary: 主进程 · 智能体：验证 SoloLoop 收尾阶段 reminder、自动验证、取消与用户引导编排。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { createSoloFinishingGateBlockTracker, runSoloFinishingGate } from '@velaros/agent-runtime'

function user(content: string): ModelMessage {
  return { role: 'user', content }
}

function logSink() {
  const logs: Array<{ level: 'debug' | 'info' | 'warn'; message: string; payload: unknown }> = []
  return {
    logs,
    log: {
      debug: (message: string, payload: unknown) => {
        logs.push({ level: 'debug', message, payload })
      },
      info: (message: string, payload: unknown) => {
        logs.push({ level: 'info', message, payload })
      },
      warn: (message: string, payload: unknown) => {
        logs.push({ level: 'warn', message, payload })
      },
    },
  }
}

test('runSoloFinishingGate injects finishing reminders before verification', async () => {
  const history: ModelMessage[] = [user('修一下代码')]
  const emitted: unknown[] = []
  const { log, logs } = logSink()
  let verificationCalls = 0

  const result = await runSoloFinishingGate({
    turn: 3,
    history,
    autoVerificationMode: 'quick',
    toolContext: {},
    events: { emitRuntime: (payload) => emitted.push(payload) },
    abortSignal: new AbortController().signal,
    emitAbort: () => {
      throw new Error('abort should not be emitted')
    },
    tickLoopReminders: async () => ['请先检查修改并准备验证。'],
    runAutomaticVerification: async () => {
      verificationCalls += 1
      return { followupMessage: null, result: null }
    },
    log,
  })

  assert.deepEqual(result, { status: 'continue', reason: 'finishing-reminder' })
  assert.equal(verificationCalls, 0)
  assert.equal(history.at(-1)?.role, 'system')
  assert.match(String(history.at(-1)?.content), /请先检查修改/)
  assert.deepEqual(emitted, [{ kind: 'turn-end', turn: 3 }])
  assert.deepEqual(
    logs.map((entry) => [entry.level, entry.message]),
    [['debug', 'turn end with post-edit reminder']]
  )
})

test('runSoloFinishingGate continues when verification needs a follow-up', async () => {
  const history: ModelMessage[] = [user('继续')]
  const emitted: unknown[] = []
  const { log } = logSink()

  const result = await runSoloFinishingGate({
    turn: 4,
    history,
    autoVerificationMode: 'standard',
    toolContext: {},
    events: { emitRuntime: (payload) => emitted.push(payload) },
    abortSignal: new AbortController().signal,
    emitAbort: () => {
      throw new Error('abort should not be emitted')
    },
    tickLoopReminders: async () => [],
    runAutomaticVerification: async () => ({
      followupMessage: '验证失败，请修复。',
      result: null,
    }),
    log,
  })

  assert.deepEqual(result, { status: 'continue', reason: 'verification-followup' })
  assert.match(String(history.at(-1)?.content), /验证失败/)
  assert.deepEqual(emitted, [{ kind: 'turn-end', turn: 4 }])
})

test('runSoloFinishingGate stops repeated final-readiness blocks', async () => {
  const history: ModelMessage[] = [user('改完就收尾')]
  const emitted: unknown[] = []
  const { log } = logSink()
  const tracker = createSoloFinishingGateBlockTracker()
  const baseInput = {
    history,
    autoVerificationMode: 'quick' as const,
    toolContext: {
      codingSession: {
        getSnapshot: () => ({
          modifiedPaths: ['src/main/chat/Service.ts'],
          hasWorkspaceEdits: true,
          hasWorkspaceInspection: true,
          needsChangeInspection: false,
          needsVerificationCommand: true,
          reminderIssuedForCurrentEdits: false,
          verificationReminderIssuedForCurrentEdits: false,
          latestVerificationStatus: null,
          activeVerificationFailure: null,
          consecutiveVerificationFailures: 0,
        }),
      },
    },
    events: { emitRuntime: (payload: unknown) => emitted.push(payload) },
    abortSignal: new AbortController().signal,
    emitAbort: () => {
      throw new Error('abort should not be emitted')
    },
    tickLoopReminders: async () => [],
    runAutomaticVerification: async () => ({ followupMessage: null, result: null }),
    finishingGateBlockTracker: tracker,
    log,
  }

  const first = await runSoloFinishingGate({ ...baseInput, turn: 9 })
  const second = await runSoloFinishingGate({ ...baseInput, turn: 10 })
  const third = await runSoloFinishingGate({ ...baseInput, turn: 11 })

  assert.deepEqual(first, { status: 'continue', reason: 'final-readiness' })
  assert.deepEqual(second, { status: 'continue', reason: 'final-readiness' })
  assert.deepEqual(third, {
    status: 'error',
    reason: 'repeated-finishing-gate',
    blockedReason: 'final-readiness',
  })
  assert.equal(history.filter((message) => message.role === 'system').length, 3)
  assert.deepEqual(emitted, [
    { kind: 'turn-end', turn: 9 },
    { kind: 'turn-end', turn: 10 },
    { kind: 'turn-end', turn: 11 },
  ])
})

test('runSoloFinishingGate keeps goal mode running until the goal reaches a terminal state', async () => {
  const history: ModelMessage[] = [user('目标模式完整实现')]
  const emitted: unknown[] = []
  const { log, logs } = logSink()
  let recordedAttempts = 0

  const result = await runSoloFinishingGate({
    turn: 7,
    history,
    autoVerificationMode: 'off',
    toolContext: {},
    events: { emitRuntime: (payload) => emitted.push(payload) },
    abortSignal: new AbortController().signal,
    emitAbort: () => {
      throw new Error('abort should not be emitted')
    },
    tickLoopReminders: async () => [],
    runAutomaticVerification: async () => ({ followupMessage: null, result: null }),
    goalMode: true,
    inspectGoalState: async () => ({
      exists: true,
      terminal: false,
      status: 'active',
      objective: '完整实现目标模式',
      blockedAuditTurns: 1,
    }),
    recordGoalCompletionAttempt: async () => {
      recordedAttempts += 1
    },
    log,
  })

  assert.deepEqual(result, { status: 'continue', reason: 'goal-status-required' })
  assert.equal(recordedAttempts, 1)
  assert.equal(history.at(-1)?.role, 'system')
  assert.match(String(history.at(-1)?.content), /update_goal/)
  assert.match(String(history.at(-1)?.content), /complete|blocked/)
  assert.deepEqual(emitted, [{ kind: 'turn-end', turn: 7 }])
  assert.equal(logs.at(-1)?.message, 'turn continued by goal status gate')
})

test('runSoloFinishingGate keeps execution plan running until all steps are terminal', async () => {
  const history: ModelMessage[] = [user('继续实现这个重构')]
  const emitted: unknown[] = []
  const { log, logs } = logSink()

  const result = await runSoloFinishingGate({
    turn: 8,
    history,
    autoVerificationMode: 'off',
    toolContext: {
      codingSession: {
        hasPromptFeatureAccess: (featureId: string) => featureId === 'plan',
      },
      execution: {
        getCurrentPlan: () => [
          {
            id: 'inspect',
            title: '审查参考实现',
            status: 'completed',
          },
          {
            id: 'wire',
            title: '接入当前内核',
            status: 'pending',
          },
        ],
      },
    },
    events: { emitRuntime: (payload) => emitted.push(payload) },
    abortSignal: new AbortController().signal,
    emitAbort: () => {
      throw new Error('abort should not be emitted')
    },
    tickLoopReminders: async () => [],
    runAutomaticVerification: async () => ({ followupMessage: null, result: null }),
    log,
  })

  assert.deepEqual(result, { status: 'continue', reason: 'execution-plan-required' })
  assert.equal(history.at(-1)?.role, 'system')
  assert.match(String(history.at(-1)?.content), /update_plan/)
  assert.match(String(history.at(-1)?.content), /接入当前内核/)
  assert.deepEqual(emitted, [{ kind: 'turn-end', turn: 8 }])
  assert.equal(logs.at(-1)?.message, 'turn continued by execution plan gate')
})

test('runSoloFinishingGate treats failed execution plan steps as terminal', async () => {
  const history: ModelMessage[] = [user('收尾')]
  const emitted: unknown[] = []
  const { log, logs } = logSink()

  const result = await runSoloFinishingGate({
    turn: 9,
    history,
    autoVerificationMode: 'off',
    toolContext: {
      codingSession: {
        hasPromptFeatureAccess: (featureId: string) => featureId === 'plan',
      },
      execution: {
        getCurrentPlan: () => [
          {
            id: 'inspect',
            title: '审查参考实现',
            status: 'completed',
          },
          {
            id: 'verify',
            title: '跑回归验证',
            status: 'failed',
          },
        ],
      },
    },
    events: { emitRuntime: (payload) => emitted.push(payload) },
    abortSignal: new AbortController().signal,
    emitAbort: () => {
      throw new Error('abort should not be emitted')
    },
    tickLoopReminders: async () => [],
    runAutomaticVerification: async () => ({ followupMessage: null, result: null }),
    log,
  })

  assert.deepEqual(result, { status: 'completed' })
  assert.equal(history.length, 1)
  assert.deepEqual(emitted, [{ kind: 'turn-end', turn: 9 }])
  assert.equal(logs.at(-1)?.message, 'agent done')
})

test('runSoloFinishingGate ignores untouched generated routing plans', async () => {
  const history: ModelMessage[] = [user('你好')]
  const emitted: unknown[] = []
  const { log, logs } = logSink()

  const result = await runSoloFinishingGate({
    turn: 2,
    history,
    autoVerificationMode: 'off',
    toolContext: {
      execution: {
        getCurrentPlan: () => [
          {
            id: 'operator-execute',
            title: '执行系统任务',
            roleId: 'operator',
            objective: '完成系统环境检查、路径/应用处理或工作区管理。',
            kind: 'prepare',
            mode: 'self',
            required: true,
            dependsOn: [],
            actionable: false,
            status: 'pending',
            taskId: null,
            updatedAt: null,
          },
        ],
      },
    },
    events: { emitRuntime: (payload) => emitted.push(payload) },
    abortSignal: new AbortController().signal,
    emitAbort: () => {
      throw new Error('abort should not be emitted')
    },
    tickLoopReminders: async () => [],
    runAutomaticVerification: async () => ({ followupMessage: null, result: null }),
    log,
  })

  assert.deepEqual(result, { status: 'completed' })
  assert.equal(history.length, 1)
  assert.deepEqual(emitted, [{ kind: 'turn-end', turn: 2 }])
  assert.equal(logs.at(-1)?.message, 'agent done')
})

test('runSoloFinishingGate rechecks abort before completing', async () => {
  const history: ModelMessage[] = [user('继续')]
  const emitted: unknown[] = []
  const abortController = new AbortController()
  const { log } = logSink()
  let abortEvents = 0

  const result = await runSoloFinishingGate({
    turn: 5,
    history,
    autoVerificationMode: 'quick',
    toolContext: {},
    events: { emitRuntime: (payload) => emitted.push(payload) },
    abortSignal: abortController.signal,
    emitAbort: () => {
      abortEvents += 1
    },
    tickLoopReminders: async () => [],
    runAutomaticVerification: async () => {
      abortController.abort()
      return { followupMessage: null, result: null }
    },
    log,
  })

  assert.deepEqual(result, { status: 'aborted' })
  assert.equal(abortEvents, 1)
  assert.deepEqual(emitted, [{ kind: 'turn-end', turn: 5 }])
})

test('runSoloFinishingGate continues when user guidance arrives before completion', async () => {
  const history: ModelMessage[] = [user('继续')]
  const emitted: unknown[] = []
  const { log, logs } = logSink()

  const result = await runSoloFinishingGate({
    turn: 6,
    history,
    autoVerificationMode: 'off',
    toolContext: {},
    events: { emitRuntime: (payload) => emitted.push(payload) },
    abortSignal: new AbortController().signal,
    emitAbort: () => {
      throw new Error('abort should not be emitted')
    },
    tickLoopReminders: async () => [],
    runAutomaticVerification: async () => ({ followupMessage: null, result: null }),
    consumeGuidance: async () => user('补充：也检查边界条件'),
    log,
  })

  assert.deepEqual(result, { status: 'continue', reason: 'user-guidance' })
  assert.deepEqual(history.at(-1), user('补充：也检查边界条件'))
  assert.deepEqual(emitted, [{ kind: 'turn-end', turn: 6 }])
  assert.equal(logs.at(-1)?.message, 'turn continued by user guidance')
})
