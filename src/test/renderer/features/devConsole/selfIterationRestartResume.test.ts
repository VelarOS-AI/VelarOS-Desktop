import assert from 'node:assert/strict'
import test from 'node:test'
import type { SelfIterationRunRecord } from '../../../../shared/types'
import {
  buildSelfIterationRestartResumePrompt,
  clearPendingSelfIterationRestartResume,
  readPendingSelfIterationRestartResume,
  savePendingSelfIterationRestartResume,
  type SelfIterationRestartResumeIntent,
} from '../../../../renderer/src/features/devConsole/selfIterationRestartResume'
import type { SelfIterationVerificationEvidence } from '../../../../renderer/src/features/devConsole/selfIterationVerification'

const run: SelfIterationRunRecord = {
  id: 'self-run-1',
  sessionId: 'session-1',
  workspaceRoot: '/tmp/project',
  objective: 'Finish the self-iteration loop',
  status: 'paused',
  phase: 'paused',
  currentStep: 'control app restarting',
  continuationBrief: 'Previous brief',
  createdAt: 1,
  updatedAt: 2,
  completedAt: null,
}

const failedVerification: SelfIterationVerificationEvidence = {
  traceId: 'trace-1',
  toolCallId: 'tool-1',
  toolName: 'run_command',
  command: 'bun run check',
  cwd: '/tmp/project',
  exitCode: 1,
  signal: null,
  durationMs: 1000,
  timedOut: false,
  success: false,
  verificationKind: 'test',
  verificationStatus: 'failed',
  issues: ['1 failing test'],
  stdoutTail: null,
  stderrTail: 'test failed',
  error: null,
  timestamp: 10,
}

function withFakeLocalStorage(fn: () => void): void {
  const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const storage = new Map<string, string>()
  const fakeWindow = {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value)
      },
      removeItem: (key: string) => {
        storage.delete(key)
      },
    },
  }

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: fakeWindow,
  })

  try {
    fn()
  } finally {
    if (originalWindowDescriptor) {
      Object.defineProperty(globalThis, 'window', originalWindowDescriptor)
    } else {
      Reflect.deleteProperty(globalThis, 'window')
    }
  }
}

test('buildSelfIterationRestartResumePrompt carries ledger, verification, and restart instructions', () => {
  const prompt = buildSelfIterationRestartResumePrompt({
    run,
    workspaceRoot: '/tmp/project',
    resumeBrief: 'Resume after relaunch.',
    latestVerification: failedVerification,
    targetDiagnostic: null,
    targetRuntimeSnapshot: null,
  })

  assert.ok(prompt.includes('[Self Lab / control app restarted continuation]'))
  assert.ok(prompt.includes('Run ledger: self-run-1'))
  assert.ok(prompt.includes('Treat this as the same self-iteration run'))
  assert.ok(prompt.includes('Ledger resume brief:\nResume after relaunch.'))
  assert.ok(prompt.includes('Latest verification summary: bun run check · failed · exit 1'))
  assert.ok(prompt.includes('Command: bun run check'))
  assert.ok(prompt.includes('Target runtime snapshot: unavailable'))
})

test('pending self-iteration restart resume intent round-trips through local storage', () => {
  withFakeLocalStorage(() => {
    const intent: SelfIterationRestartResumeIntent = {
      version: 1,
      sessionId: 'session-1',
      runId: 'run-1',
      workspaceRoot: '/tmp/project',
      objective: 'Continue',
      prompt: 'Resume prompt',
      autoDispatch: true,
      createdAt: 123,
    }

    assert.equal(readPendingSelfIterationRestartResume(), null)
    savePendingSelfIterationRestartResume(intent)
    assert.deepEqual(readPendingSelfIterationRestartResume(), intent)
    clearPendingSelfIterationRestartResume()
    assert.equal(readPendingSelfIterationRestartResume(), null)
  })
})
