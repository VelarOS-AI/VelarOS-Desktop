import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { resolve } from 'node:path'
import { AppError } from '../../../shared/error'
import type {
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationRunRecord,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationTargetProcessState,
  SelfIterationUpdateRunRequest,
} from '../../../shared/types'
import { SelfIterationDomainService } from '../../../main/domain/selfIteration'
import { SelfIterationRunStore } from '../../../main/storage/selfIteration/SelfIterationRunStore'
import { SelfIterationTargetInspector } from '../../../main/storage/selfIteration/SelfIterationTargetInspector'
import { SelfIterationTargetProcessStore } from '../../../main/storage/selfIteration/SelfIterationTargetProcessStore'

class FakeSelfIterationRunStore {
  readonly runs = new Map<string, SelfIterationRunRecord>()
  readonly events = new Map<string, SelfIterationEventRecord[]>()
  private runIndex = 0
  private eventIndex = 0

  createRun(input: SelfIterationCreateRunRequest): SelfIterationRunRecord {
    const now = Date.now()
    const run: SelfIterationRunRecord = {
      id: `run-${++this.runIndex}`,
      sessionId: input.sessionId,
      workspaceRoot: input.workspaceRoot,
      objective: input.objective,
      status: 'running',
      phase: 'discover',
      currentStep: input.objective,
      continuationBrief: '',
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    }
    this.runs.set(run.id, run)
    return run
  }

  getRun(runId: string): SelfIterationRunRecord | null {
    return this.runs.get(runId) ?? null
  }

  getSnapshot(request: SelfIterationSnapshotRequest): SelfIterationSnapshot {
    const matchingRuns = [...this.runs.values()].filter(
      (run) => run.sessionId === request.sessionId && run.workspaceRoot === request.workspaceRoot
    )
    const activeRun = request.runId
      ? (this.runs.get(request.runId) ?? null)
      : (matchingRuns.last ?? null)

    return {
      activeRun,
      recentRuns: matchingRuns.reverse(),
      events: activeRun ? (this.events.get(activeRun.id) ?? []) : [],
      resumeBrief: activeRun ? `Self-iteration run: ${activeRun.id}` : null,
    }
  }

  appendEvent(input: SelfIterationAppendEventRequest): SelfIterationEventRecord {
    const event: SelfIterationEventRecord = {
      id: `event-${++this.eventIndex}`,
      runId: input.runId,
      kind: input.kind,
      title: input.title,
      summary: input.summary ?? null,
      payload: input.payload ?? {},
      createdAt: Date.now(),
    }
    this.events.set(input.runId, [event, ...(this.events.get(input.runId) ?? [])])
    return event
  }

  updateRun(input: SelfIterationUpdateRunRequest): SelfIterationRunRecord {
    const run = this.runs.get(input.runId)
    if (!run) {
      throw new Error(`Missing run ${input.runId}`)
    }
    const updated: SelfIterationRunRecord = {
      ...run,
      status: input.status ?? run.status,
      phase: input.phase ?? run.phase,
      currentStep: input.currentStep ?? run.currentStep,
      continuationBrief: input.continuationBrief ?? run.continuationBrief,
      updatedAt: Date.now(),
      completedAt:
        input.status === 'completed' || input.status === 'failed' || input.status === 'aborted'
          ? Date.now()
          : null,
    }
    this.runs.set(updated.id, updated)
    return updated
  }
}

const idleTarget: SelfIterationTargetProcessState = {
  status: 'idle',
  command: null,
  cwd: null,
  workspace: null,
  pid: null,
  remoteDebuggingPort: null,
  startedAt: null,
  updatedAt: null,
  exitedAt: null,
  exitCode: null,
  signal: null,
  logPath: null,
  recentOutput: '',
  error: null,
}

function withNodeEnv<T>(value: string, fn: () => T): T {
  const previous = process.env.NODE_ENV
  process.env.NODE_ENV = value
  try {
    return fn()
  } finally {
    if (previous === undefined) {
      delete process.env.NODE_ENV
    } else {
      process.env.NODE_ENV = previous
    }
  }
}

function createService(
  store: FakeSelfIterationRunStore,
  target: SelfIterationTargetProcessState = idleTarget
): SelfIterationDomainService {
  const targetWorkspaceStore = {
    prepare: async () => ({
      mode: 'worktree' as const,
      sourceRoot: process.cwd(),
      targetRoot: process.cwd(),
      branchName: 'self-iteration/test',
      baseBranch: 'main',
      baseCommit: 'abc123',
      dirtySource: false,
      reused: false,
      createdAt: Date.now(),
    }),
    createSourceWorkspace: () => ({
      mode: 'source' as const,
      sourceRoot: process.cwd(),
      targetRoot: process.cwd(),
      branchName: null,
      baseBranch: null,
      baseCommit: null,
      dirtySource: false,
      reused: true,
      createdAt: Date.now(),
    }),
  }
  const targetProcessStore = {
    start: async () => target,
    stop: () => target,
    getState: () => target,
    dispose: () => undefined,
  }
  const targetInspector = {
    inspect: async () => ({
      generatedAt: Date.now(),
      target: idleTarget,
      debugPort: null,
      pages: [],
      selectedPageId: null,
      title: null,
      url: null,
      readyState: null,
      viewport: null,
      screenshot: null,
      domOutline: [],
      consoleEntries: [],
      runtimeErrors: [],
      error: 'Target is idle.',
    }),
  }

  return new SelfIterationDomainService(
    store as unknown as SelfIterationRunStore,
    targetProcessStore as unknown as SelfIterationTargetProcessStore,
    targetInspector as unknown as SelfIterationTargetInspector,
    targetWorkspaceStore as never
  )
}

test('SelfIterationDomainService creates runs only inside the development workspace', () => {
  withNodeEnv('development', () => {
    const store = new FakeSelfIterationRunStore()
    const service = createService(store)
    const run = service.createRun({
      sessionId: 'session-1',
      workspaceRoot: process.cwd(),
      objective: '  Improve Self Lab  ',
    })

    assert.equal(run.objective, 'Improve Self Lab')
    assert.equal(run.workspaceRoot, process.cwd())
    assert.equal(store.events.get(run.id)?.[0].kind, 'created')
    assert.equal(store.events.get(run.id)?.[0].payload.workspaceRoot, process.cwd())
  })
})

test('SelfIterationDomainService rejects workspaces outside the current project root', () => {
  withNodeEnv('development', () => {
    const service = createService(new FakeSelfIterationRunStore())

    assert.throws(
      () =>
        service.getSnapshot({
          sessionId: 'session-1',
          workspaceRoot: resolve(process.cwd(), '..'),
        }),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === 'PERMISSION' &&
        error.message.includes('locked to the current development workspace')
    )
  })
})

test('SelfIterationDomainService is unavailable outside development mode', () => {
  withNodeEnv('production', () => {
    const service = createService(new FakeSelfIterationRunStore())

    assert.throws(
      () =>
        service.createRun({
          sessionId: 'session-1',
          workspaceRoot: process.cwd(),
          objective: 'Should be blocked',
        }),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === 'PERMISSION' &&
        error.message.includes('only available in development mode')
    )
  })
})

test('SelfIterationDomainService reports stale runtime target watchdog state', () => {
  withNodeEnv('development', () => {
    const staleStartedAt = Date.now() - 60_000
    const staleTarget: SelfIterationTargetProcessState = {
      ...idleTarget,
      status: 'starting',
      command: 'bun run build && electron .',
      cwd: process.cwd(),
      pid: 1234,
      remoteDebuggingPort: 9222,
      startedAt: staleStartedAt,
      updatedAt: staleStartedAt,
      workspace: {
        mode: 'worktree',
        sourceRoot: process.cwd(),
        targetRoot: process.cwd(),
        branchName: 'self-iteration/run1234',
        sessionBranchName: 'self-iteration/test-session/main',
        baseBranch: 'main',
        baseCommit: 'abc123',
        dirtySource: false,
        reused: false,
        createdAt: staleStartedAt,
      },
    }
    const service = createService(new FakeSelfIterationRunStore(), staleTarget)
    const diagnostic = service.diagnoseTarget({ workspaceRoot: process.cwd() })

    assert.equal(diagnostic.watchdog.status, 'stale')
    assert.equal(diagnostic.watchdog.canRestart, true)
    assert.ok(diagnostic.risks.some((risk) => risk.includes('watchdog threshold')))
    assert.ok(diagnostic.resumePrompt.includes('Watchdog: stale'))
  })
})
