import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../../shared/extensions'
import type { SelfIterationRunRecord } from '../../../../shared/types'
import {
  buildSelfIterationRepairObjective,
  buildSelfIterationRepairPrompt,
  hasSelfIterationRunSettled,
} from '../../../../renderer/src/features/devConsole/useSelfIterationAutoRepair'
import type { SelfIterationVerificationEvidence } from '../../../../renderer/src/features/devConsole/selfIterationVerification'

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

  assert.ok(prompt.includes('Run ledger: self-run-1'))
  assert.ok(prompt.includes('Locked workspace: /tmp/project'))
  assert.ok(prompt.includes('Stop after one repair attempt'))
  assert.ok(!prompt.includes('only automatic repair attempt'))
  assert.ok(prompt.includes('Ledger resume brief:\nResume from persisted ledger.'))
  assert.ok(prompt.includes('Command: bun run check'))
  assert.ok(prompt.includes('- error TS2322: Type mismatch'))
  assert.ok(prompt.includes('Repair objective: make bun run check pass without broad refactors.'))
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

  assert.ok(prompt.includes('This is the only automatic repair attempt'))
  assert.ok(
    prompt.includes(
      'Stop if the failure is ambiguous, destructive, or outside the locked workspace.'
    )
  )
  assert.ok(prompt.includes('Runtime target diagnostic: healthy.'))
})

test('self-iteration repair helpers resolve objectives and settled statuses', () => {
  assert.equal(
    buildSelfIterationRepairObjective(failedEvidence),
    'Repair failed verification: bun run check'
  )
  assert.equal(
    buildSelfIterationRepairObjective({
      ...failedEvidence,
      command: null,
      toolName: null,
      traceId: 'trace-fallback',
    }),
    'Repair failed verification: trace-fallback'
  )

  assert.equal(hasSelfIterationRunSettled('completed'), true)
  assert.equal(hasSelfIterationRunSettled('failed'), true)
  assert.equal(hasSelfIterationRunSettled('max-steps'), true)
  assert.equal(hasSelfIterationRunSettled('running'), false)
  assert.equal(hasSelfIterationRunSettled('awaiting-confirmation'), false)
})
