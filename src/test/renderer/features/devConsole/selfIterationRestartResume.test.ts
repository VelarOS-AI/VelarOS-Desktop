import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildSelfIterationRestartResumePrompt,
  clearPendingSelfIterationRestartResume,
  readPendingSelfIterationRestartResume,
  savePendingSelfIterationRestartResume,
  type SelfIterationRestartResumeIntent,
} from '../../../../renderer/src/features/devConsole/selfIteration/selfIterationRestartResume'
import type { SelfIterationVerificationEvidence } from '../../../../renderer/src/features/devConsole/selfIteration/selfIterationVerification'
import type { SelfIterationRunRecord } from '../../../../shared/types'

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

  assert.ok(prompt.includes('[Self Lab / 控制端重启续接]'))
  assert.ok(prompt.includes('运行账本：self-run-1'))
  assert.ok(prompt.includes('把这次任务视为控制端重启前同一轮自迭代的续接'))
  assert.ok(prompt.includes('项目文档与规范'))
  assert.ok(prompt.includes('docs/harness/documentation-sync.md'))
  assert.ok(prompt.includes('bun run check:architecture 完整架构测试'))
  assert.ok(prompt.includes('同步更新对应文档'))
  assert.ok(prompt.includes('账本续接摘要：\nResume after relaunch.'))
  assert.ok(prompt.includes('最新验证摘要：bun run check · failed · 退出 1'))
  assert.ok(prompt.includes('命令：bun run check'))
  assert.ok(prompt.includes('分身运行快照：不可用'))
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
