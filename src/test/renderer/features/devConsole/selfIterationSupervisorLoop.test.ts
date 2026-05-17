import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildSelfIterationSupervisorContinuationPrompt,
  clearSelfIterationSupervisorLoopPlan,
  createSelfIterationSupervisorLoopPlan,
  evaluateSelfIterationSupervisorLoop,
  finishSelfIterationSupervisorLoop,
  isSelfIterationSupervisorLoopActive,
  markSelfIterationSupervisorLoopDispatched,
  normalizeSelfIterationLoopMaxRounds,
  readSelfIterationSupervisorLoopPlan,
  saveSelfIterationSupervisorLoopPlan,
} from '../../../../renderer/src/features/devConsole/selfIteration/selfIterationSupervisorLoop'
import type { SelfIterationVerificationEvidence } from '../../../../renderer/src/features/devConsole/selfIteration/selfIterationVerification'
import type { SelfIterationRunRecord } from '../../../../shared/types'

import '../../../../shared/extensions'

class MemoryStorage {
  private readonly values = new Map<string, string>()

  public getItem(key: string): Nullable<string> {
    return this.values.get(key) ?? null
  }

  public setItem(key: string, value: string): void {
    this.values.set(key, value)
  }

  public removeItem(key: string): void {
    this.values.delete(key)
  }
}

const run: SelfIterationRunRecord = {
  id: 'self-run-1',
  sessionId: 'session-1',
  workspaceRoot: '/tmp/project',
  objective: 'stabilize self iteration',
  status: 'running',
  phase: 'verify',
  currentStep: 'running loop',
  continuationBrief: 'Resume from ledger.',
  createdAt: 1,
  updatedAt: 2,
  completedAt: null,
}

function evidence(overrides: Partial<SelfIterationVerificationEvidence> = {}): SelfIterationVerificationEvidence {
  return {
    traceId: 'trace-1',
    toolCallId: 'tool-1',
    toolName: 'run_command',
    command: 'bun run check',
    cwd: '/tmp/project',
    exitCode: 0,
    signal: null,
    durationMs: 1200,
    timedOut: false,
    success: true,
    verificationKind: 'test',
    verificationStatus: 'passed',
    issues: [],
    stdoutTail: '152 pass\n',
    stderrTail: null,
    error: null,
    timestamp: 5000,
    ...overrides,
  }
}

test('supervisor loop storage round-trips valid active plans', () => {
  const storage = new MemoryStorage()
  const plan = createSelfIterationSupervisorLoopPlan({
    sessionId: 'session-1',
    runId: 'self-run-1',
    workspaceRoot: '/tmp/project',
    objective: 'stabilize self iteration',
    maxRounds: 30,
    now: 100,
  })
  const dispatched = markSelfIterationSupervisorLoopDispatched(plan, {
    now: 200,
    lastVerificationTraceId: 'trace-0',
  })

  saveSelfIterationSupervisorLoopPlan(dispatched, storage)

  const restored = readSelfIterationSupervisorLoopPlan(storage)
  assert.ok(restored)
  assert.equal(restored.maxRounds, 8)
  assert.equal(restored.dispatchedRounds, 1)
  assert.equal(restored.lastVerificationTraceId, 'trace-0')
  assert.equal(isSelfIterationSupervisorLoopActive(restored), true)

  clearSelfIterationSupervisorLoopPlan(storage)
  assert.equal(readSelfIterationSupervisorLoopPlan(storage), null)
})

test('supervisor loop clamps invalid round budgets', () => {
  assert.equal(normalizeSelfIterationLoopMaxRounds(-10), 1)
  assert.equal(normalizeSelfIterationLoopMaxRounds(0), 1)
  assert.equal(normalizeSelfIterationLoopMaxRounds('3'), 3)
  assert.equal(normalizeSelfIterationLoopMaxRounds(99), 8)
  assert.equal(normalizeSelfIterationLoopMaxRounds(Number.NaN), 4)
})

test('supervisor loop dispatches another round when verification passes without model completion', () => {
  const plan = markSelfIterationSupervisorLoopDispatched(
    createSelfIterationSupervisorLoopPlan({
      sessionId: 'session-1',
      runId: 'self-run-1',
      workspaceRoot: '/tmp/project',
      objective: 'stabilize self iteration',
      maxRounds: 4,
      now: 100,
    }),
    { now: 1000 }
  )

  const decision = evaluateSelfIterationSupervisorLoop({
    plan,
    runtimeStatus: 'completed',
    isStreaming: false,
    isBusy: false,
    latestVerification: evidence({ traceId: 'trace-pass', timestamp: 5000 }),
    latestVerificationFailed: false,
    modelCompletionRequested: false,
    autoRepairStatus: null,
    now: 5000,
  })

  assert.deepEqual(decision, {
    kind: 'dispatch-next',
    nextRound: 2,
    reason:
      'Fresh verification passed, but the model did not request completion; dispatching the next supervised round within budget.',
  })
})

test('supervisor loop completes early when model requests completion after passing verification', () => {
  const plan = markSelfIterationSupervisorLoopDispatched(
    createSelfIterationSupervisorLoopPlan({
      sessionId: 'session-1',
      runId: 'self-run-1',
      workspaceRoot: '/tmp/project',
      objective: 'stabilize self iteration',
      maxRounds: 4,
      now: 100,
    }),
    { now: 1000 }
  )

  const decision = evaluateSelfIterationSupervisorLoop({
    plan,
    runtimeStatus: 'completed',
    isStreaming: false,
    isBusy: false,
    latestVerification: evidence({ traceId: 'trace-pass', timestamp: 5000 }),
    latestVerificationFailed: false,
    modelCompletionRequested: true,
    autoRepairStatus: null,
    now: 5000,
  })

  assert.deepEqual(decision, {
    kind: 'complete',
    reason: 'Model requested completion after fresh verification passed.',
  })
})

test('supervisor loop dispatches another round for failed verification while budget remains', () => {
  const plan = markSelfIterationSupervisorLoopDispatched(
    createSelfIterationSupervisorLoopPlan({
      sessionId: 'session-1',
      runId: 'self-run-1',
      workspaceRoot: '/tmp/project',
      objective: 'stabilize self iteration',
      maxRounds: 3,
      now: 100,
    }),
    { now: 1000 }
  )

  const decision = evaluateSelfIterationSupervisorLoop({
    plan,
    runtimeStatus: 'failed',
    isStreaming: false,
    isBusy: false,
    latestVerification: evidence({
      traceId: 'trace-fail',
      timestamp: 5000,
      success: false,
      verificationStatus: 'failed',
      exitCode: 1,
    }),
    latestVerificationFailed: true,
    modelCompletionRequested: false,
    autoRepairStatus: 'completed',
    now: 6000,
  })

  assert.deepEqual(decision, {
    kind: 'dispatch-next',
    nextRound: 2,
    reason: 'Fresh verification failed; dispatching the next supervised round.',
  })
})

test('supervisor loop waits while automatic repair is armed', () => {
  const plan = markSelfIterationSupervisorLoopDispatched(
    createSelfIterationSupervisorLoopPlan({
      sessionId: 'session-1',
      runId: 'self-run-1',
      workspaceRoot: '/tmp/project',
      objective: 'stabilize self iteration',
      maxRounds: 3,
      now: 100,
    }),
    { now: 1000 }
  )

  const decision = evaluateSelfIterationSupervisorLoop({
    plan,
    runtimeStatus: 'completed',
    isStreaming: false,
    isBusy: false,
    latestVerification: evidence({
      traceId: 'trace-fail',
      timestamp: 5000,
      success: false,
      verificationStatus: 'failed',
      exitCode: 1,
    }),
    latestVerificationFailed: true,
    modelCompletionRequested: false,
    autoRepairStatus: 'armed',
    now: 6000,
  })

  assert.equal(decision.kind, 'wait')
})

test('supervisor loop does not let armed auto repair block a passing verification', () => {
  const plan = {
    ...markSelfIterationSupervisorLoopDispatched(
      createSelfIterationSupervisorLoopPlan({
        sessionId: 'session-1',
        runId: 'self-run-1',
        workspaceRoot: '/tmp/project',
        objective: 'stabilize self iteration',
        maxRounds: 1,
        now: 100,
      }),
      { now: 1000 }
    ),
    dispatchedRounds: 1,
  }

  const decision = evaluateSelfIterationSupervisorLoop({
    plan,
    runtimeStatus: 'completed',
    isStreaming: false,
    isBusy: false,
    latestVerification: evidence({ traceId: 'trace-pass', timestamp: 5000 }),
    latestVerificationFailed: false,
    modelCompletionRequested: false,
    autoRepairStatus: 'armed',
    now: 6000,
  })

  assert.deepEqual(decision, {
    kind: 'complete',
    reason: 'Loop budget reached with passing verification.',
  })
})

test('supervisor loop does not let armed auto repair block missing verification evidence', () => {
  const plan = {
    ...markSelfIterationSupervisorLoopDispatched(
      createSelfIterationSupervisorLoopPlan({
        sessionId: 'session-1',
        runId: 'self-run-1',
        workspaceRoot: '/tmp/project',
        objective: 'stabilize self iteration',
        maxRounds: 1,
        now: 100,
      }),
      { now: 1000 }
    ),
    dispatchedRounds: 1,
  }

  const decision = evaluateSelfIterationSupervisorLoop({
    plan,
    runtimeStatus: 'completed',
    isStreaming: false,
    isBusy: false,
    latestVerification: null,
    latestVerificationFailed: false,
    modelCompletionRequested: false,
    autoRepairStatus: 'armed',
    now: 6000,
  })

  assert.deepEqual(decision, {
    kind: 'fail',
    reason: 'Loop budget exhausted without fresh verification evidence.',
  })
})

test('supervisor loop fails once budget is exhausted without fresh verification', () => {
  const plan = {
    ...markSelfIterationSupervisorLoopDispatched(
      createSelfIterationSupervisorLoopPlan({
        sessionId: 'session-1',
        runId: 'self-run-1',
        workspaceRoot: '/tmp/project',
        objective: 'stabilize self iteration',
        maxRounds: 1,
        now: 100,
      }),
      { now: 1000 }
    ),
    dispatchedRounds: 1,
  }

  const decision = evaluateSelfIterationSupervisorLoop({
    plan,
    runtimeStatus: 'completed',
    isStreaming: false,
    isBusy: false,
    latestVerification: null,
    latestVerificationFailed: false,
    modelCompletionRequested: false,
    autoRepairStatus: null,
    now: 6000,
  })

  assert.deepEqual(decision, {
    kind: 'fail',
    reason: 'Loop budget exhausted without fresh verification evidence.',
  })
})

test('supervisor loop completes at budget when latest verification passes', () => {
  const plan = {
    ...markSelfIterationSupervisorLoopDispatched(
      createSelfIterationSupervisorLoopPlan({
        sessionId: 'session-1',
        runId: 'self-run-1',
        workspaceRoot: '/tmp/project',
        objective: 'stabilize self iteration',
        maxRounds: 1,
        now: 100,
      }),
      { now: 1000 }
    ),
    dispatchedRounds: 1,
  }

  const decision = evaluateSelfIterationSupervisorLoop({
    plan,
    runtimeStatus: 'completed',
    isStreaming: false,
    isBusy: false,
    latestVerification: evidence({ traceId: 'trace-pass', timestamp: 5000 }),
    latestVerificationFailed: false,
    modelCompletionRequested: false,
    autoRepairStatus: null,
    now: 6000,
  })

  assert.deepEqual(decision, {
    kind: 'complete',
    reason: 'Loop budget reached with passing verification.',
  })
})

test('supervisor continuation prompt carries loop constraints and evidence', () => {
  const prompt = buildSelfIterationSupervisorContinuationPrompt({
    run,
    objective: 'stabilize self iteration',
    workspaceRoot: '/tmp/project',
    nextRound: 2,
    maxRounds: 4,
    resumeBrief: 'Previous round edited Dev Console.',
    latestVerification: evidence({
      traceId: 'trace-fail',
      success: false,
      verificationStatus: 'failed',
      exitCode: 1,
      stderrTail: 'type error',
    }),
    latestVerificationFailed: true,
    targetDiagnostic: null,
    targetRuntimeSnapshot: null,
  })

  assert.ok(prompt.includes('轮次：2/4'))
  assert.ok(prompt.includes('最新用户指令（最高优先级）：stabilize self iteration'))
  assert.ok(prompt.includes('不要触碰模型路由'))
  assert.ok(prompt.includes('项目文档与规范'))
  assert.ok(prompt.includes('docs/self-iteration-workbench.md'))
  assert.ok(prompt.includes('bun run check:architecture 完整架构测试'))
  assert.ok(prompt.includes('同步更新对应文档'))
  assert.ok(prompt.includes('账本续接摘要：\nPrevious round edited Dev Console.'))
  assert.ok(prompt.includes('命令：bun run check'))
  assert.ok(prompt.includes('最近验证评估：失败'))

  const finished = finishSelfIterationSupervisorLoop(
    createSelfIterationSupervisorLoopPlan({
      sessionId: 'session-1',
      runId: 'self-run-1',
      workspaceRoot: '/tmp/project',
      objective: 'stabilize self iteration',
      maxRounds: 4,
      now: 100,
    }),
    'stopped',
    'User stopped the supervised loop.',
    200
  )
  assert.equal(isSelfIterationSupervisorLoopActive(finished), false)
})
