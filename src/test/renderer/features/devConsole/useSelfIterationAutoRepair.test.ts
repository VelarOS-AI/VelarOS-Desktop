import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildSelfIterationRepairObjective,
  buildSelfIterationRepairPrompt,
  hasSelfIterationRunSettled,
  shouldSkipArmedAutoRepairPlan,
} from '../../../../renderer/src/features/devConsole/hooks/selfIterationAutoRepair/selfIterationAutoRepair.pure'
import type { SelfIterationVerificationEvidence } from '../../../../renderer/src/features/devConsole/selfIteration/selfIterationVerification'
import type { SelfIterationRunRecord } from '../../../../shared/types'

import '../../../../shared/extensions'

const run: SelfIterationRunRecord = {
  id: 'self-run-1',
  sessionId: 'session-1',
  workspaceRoot: '/tmp/project',
  objective: 'Repair failed verification',
  status: 'running',
  phase: 'repair',
  currentStep: 'repairing failed verification',
  continuationBrief: 'Existing continuation brief',
  createdAt: 1,
  updatedAt: 2,
  completedAt: null,
}

const failedEvidence: SelfIterationVerificationEvidence = {
  traceId: 'trace-1',
  toolCallId: 'tool-1',
  toolName: 'run_command',
  command: 'bun run check',
  cwd: '/tmp/project',
  exitCode: 1,
  signal: null,
  durationMs: 1200,
  timedOut: false,
  success: false,
  verificationKind: 'typecheck',
  verificationStatus: 'failed',
  issues: ['error TS2322: Type mismatch'],
  stdoutTail: '139 pass\n',
  stderrTail: 'src/example.ts: error TS2322\n',
  error: null,
  timestamp: 10,
}

test('buildSelfIterationRepairPrompt keeps manual repair bounded and evidence-rich', () => {
  const prompt = buildSelfIterationRepairPrompt({
    run,
    evidence: failedEvidence,
    lockedWorkspaceRoot: '/tmp/project',
    resumeBrief: 'Resume from persisted ledger.',
    targetDiagnostic: null,
    targetRuntimeSnapshot: null,
    isAutomatic: false,
  })

  assert.ok(prompt.includes('运行账本：self-run-1'))
  assert.ok(prompt.includes('锁定工作区：/tmp/project'))
  assert.ok(prompt.includes('修复一次后停止'))
  assert.ok(!prompt.includes('唯一一次自动修复尝试'))
  assert.ok(prompt.includes('账本续接摘要：\nResume from persisted ledger.'))
  assert.ok(prompt.includes('命令：bun run check'))
  assert.ok(prompt.includes('- error TS2322: Type mismatch'))
  assert.ok(prompt.includes('项目文档与规范'))
  assert.ok(prompt.includes('docs/harness/documentation-sync.md'))
  assert.ok(prompt.includes('bun run check:architecture 完整架构测试'))
  assert.ok(prompt.includes('同步更新对应文档'))
  assert.ok(
    prompt.includes(
      '修复目标：让 bun run check 通过，并通过 bun run check:architecture，避免大范围重构。'
    )
  )
})

test('buildSelfIterationRepairPrompt adds stricter guardrails for automatic repair', () => {
  const prompt = buildSelfIterationRepairPrompt({
    run,
    evidence: failedEvidence,
    lockedWorkspaceRoot: '/tmp/project',
    resumeBrief: null,
    targetDiagnostic: {
      generatedAt: 10,
      health: 'healthy',
      watchdog: {
        status: 'ok',
        headline: 'Watchdog reports no blocking issue.',
        issues: [],
        processAgeMs: 9,
        idleMs: 0,
        canRestart: true,
        generatedAt: 10,
      },
      headline: 'Target is running',
      target: {
        status: 'running',
        command: 'bun run dev',
        cwd: '/tmp/project',
        workspace: null,
        pid: 123,
        remoteDebuggingPort: 9222,
        startedAt: 1,
        updatedAt: 10,
        exitedAt: null,
        exitCode: null,
        signal: null,
        logPath: '/tmp/target.log',
        recentOutput: '',
        error: null,
      },
      risks: [],
      suggestedNextStep: 'Inspect runtime snapshot.',
      resumePrompt: 'Runtime target diagnostic: healthy.',
    },
    targetRuntimeSnapshot: null,
    isAutomatic: true,
  })

  assert.ok(prompt.includes('这是当前闭环任务唯一一次自动修复尝试'))
  assert.ok(
    prompt.includes('如果失败原因不明确、需要破坏性操作或超出锁定工作区，立刻停止。')
  )
  assert.ok(prompt.includes('Runtime target diagnostic: healthy.'))
})

test('self-iteration repair helpers resolve objectives and settled statuses', () => {
  assert.equal(
    buildSelfIterationRepairObjective(failedEvidence),
    '修复失败验证：bun run check'
  )
  assert.equal(
    buildSelfIterationRepairObjective({
      ...failedEvidence,
      command: null,
      toolName: null,
      traceId: 'trace-fallback',
    }),
    '修复失败验证：trace-fallback'
  )

  assert.equal(hasSelfIterationRunSettled('completed'), true)
  assert.equal(hasSelfIterationRunSettled('failed'), true)
  assert.equal(hasSelfIterationRunSettled('max-steps'), true)
  assert.equal(hasSelfIterationRunSettled('running'), false)
  assert.equal(hasSelfIterationRunSettled('awaiting-confirmation'), false)
})

test('armed auto repair is skipped after a passing settled verification', () => {
  const passingEvidence: SelfIterationVerificationEvidence = {
    ...failedEvidence,
    traceId: 'trace-pass',
    exitCode: 0,
    success: true,
    verificationStatus: 'passed',
    issues: [],
    error: null,
    timestamp: 20,
  }

  assert.equal(
    shouldSkipArmedAutoRepairPlan({
      plan: {
        runId: 'self-run-1',
        objective: 'Repair failed verification',
        armedAt: 10,
        status: 'armed',
        sourceTraceId: null,
        repairDispatchedAt: null,
      },
      latestVerification: passingEvidence,
      latestVerificationFailed: false,
      runtimeStatus: 'completed',
      isStreaming: false,
      isBusy: false,
    }),
    true
  )

  assert.equal(
    shouldSkipArmedAutoRepairPlan({
      plan: {
        runId: 'self-run-1',
        objective: 'Repair failed verification',
        armedAt: 10,
        status: 'armed',
        sourceTraceId: null,
        repairDispatchedAt: null,
      },
      latestVerification: {
        ...passingEvidence,
        success: false,
        verificationStatus: 'failed',
      },
      latestVerificationFailed: true,
      runtimeStatus: 'completed',
      isStreaming: false,
      isBusy: false,
    }),
    false
  )

  assert.equal(
    shouldSkipArmedAutoRepairPlan({
      plan: {
        runId: 'self-run-1',
        objective: 'Repair failed verification',
        armedAt: 30,
        status: 'armed',
        sourceTraceId: null,
        repairDispatchedAt: null,
      },
      latestVerification: passingEvidence,
      latestVerificationFailed: false,
      runtimeStatus: 'completed',
      isStreaming: false,
      isBusy: false,
    }),
    false
  )
})
