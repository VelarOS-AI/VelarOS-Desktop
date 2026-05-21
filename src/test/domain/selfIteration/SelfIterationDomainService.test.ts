import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { type SelfIterationTargetInspector } from '@velaros/agent-runtime'

import { SelfIterationDomainService } from '../../../main/selfIteration/Domain'
import { type SelfIterationRunStore } from '../../../main/selfIteration/RunStore'
import { type TargetProcessStore } from '../../../main/selfIteration/TargetProcess'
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

class FakeSelfIterationRunStore {
  readonly runs = new Map<string, SelfIterationRunRecord>()
  readonly events = new Map<string, SelfIterationEventRecord[]>()
  private runIndex = 0
  private eventIndex = 0

  public createRun(input: SelfIterationCreateRunRequest): SelfIterationRunRecord {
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

  public getRun(runId: string): Nullable<SelfIterationRunRecord> {
    return this.runs.get(runId) ?? null
  }

  public getSnapshot(request: SelfIterationSnapshotRequest): SelfIterationSnapshot {
    const matchingRuns = [...this.runs.values()].filter(
      (run) =>
        run.workspaceRoot === request.workspaceRoot &&
        (request.scope === 'workspace' || run.sessionId === request.sessionId)
    )
    const activeRun = request.runId
      ? (this.runs.get(request.runId) ?? null)
      : (matchingRuns[matchingRuns.length - 1] ?? null)

    return {
      activeRun,
      recentRuns: matchingRuns.reverse(),
      events: activeRun ? (this.events.get(activeRun.id) ?? []) : [],
      resumeBrief: activeRun ? `Self-iteration run: ${activeRun.id}` : null,
    }
  }

  public appendEvent(input: SelfIterationAppendEventRequest): SelfIterationEventRecord {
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

  public updateRun(input: SelfIterationUpdateRunRequest): SelfIterationRunRecord {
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
    targetProcessStore as unknown as TargetProcessStore,
    targetInspector as unknown as SelfIterationTargetInspector,
    targetWorkspaceStore as never
  )
}

test('SelfIterationDomainService creates runs for the requested workspace in development mode', () => {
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

test('SelfIterationDomainService accepts workspace roots outside the VelarOS cwd', () => {
  withNodeEnv('development', () => {
    const externalRoot = mkdtempSync(join(tmpdir(), 'velaros-self-iteration-external-'))
    const store = new FakeSelfIterationRunStore()
    const service = createService(store)

    try {
      const run = service.createRun({
        sessionId: 'session-1',
        workspaceRoot: externalRoot,
        objective: 'Inspect external project',
      })
      const snapshot = service.getSnapshot({
        sessionId: 'session-1',
        workspaceRoot: externalRoot,
      })

      assert.equal(run.workspaceRoot, externalRoot)
      assert.equal(snapshot.activeRun?.id, run.id)
      assert.equal(snapshot.recentRuns[0]?.workspaceRoot, externalRoot)
    } finally {
      rmSync(externalRoot, { recursive: true, force: true })
    }
  })
})

test('SelfIterationDomainService can observe latest workspace runs across sessions', () => {
  withNodeEnv('development', () => {
    const store = new FakeSelfIterationRunStore()
    const service = createService(store)
    const localRun = service.createRun({
      sessionId: 'session-1',
      workspaceRoot: process.cwd(),
      objective: 'Observe local run',
    })
    const gatewayRun = service.createRun({
      sessionId: 'gateway:task-1',
      workspaceRoot: process.cwd(),
      objective: 'External AI task',
    })

    const sessionSnapshot = service.getSnapshot({
      sessionId: 'session-1',
      workspaceRoot: process.cwd(),
    })
    const workspaceSnapshot = service.getSnapshot({
      sessionId: 'session-1',
      workspaceRoot: process.cwd(),
      scope: 'workspace',
    })

    assert.equal(sessionSnapshot.activeRun?.id, localRun.id)
    assert.equal(workspaceSnapshot.activeRun?.id, gatewayRun.id)
    assert.deepEqual(
      workspaceSnapshot.recentRuns.map((run) => run.id),
      [gatewayRun.id, localRun.id]
    )
  })
})

test('SelfIterationDomainService aborts runs through an auditable control result', () => {
  withNodeEnv('development', () => {
    const store = new FakeSelfIterationRunStore()
    const service = createService(store)
    const run = service.createRun({
      sessionId: 'gateway:self-task-1',
      workspaceRoot: process.cwd(),
      objective: 'Repair failed quality run',
    })

    const result = service.abortRun({
      runId: run.id,
      workspaceRoot: process.cwd(),
      reason: 'External evaluator stopped this run.',
      requestedBy: 'external-ai',
      stopTarget: false,
    })
    const abortEvent = store.events.get(run.id)?.[0]

    assert.equal(result.kind, 'velaros.selfIterationRunAbortResult')
    assert.equal(result.aborted, true)
    assert.equal(result.run.status, 'aborted')
    assert.equal(result.run.phase, 'paused')
    assert.equal(result.targetStop.requested, false)
    assert.equal(abortEvent?.kind, 'abort')
    assert.equal(abortEvent?.summary, 'External evaluator stopped this run.')
    assert.equal(abortEvent?.payload.action, 'abort-run')
    assert.equal(abortEvent?.payload.requestedBy, 'external-ai')
    assert.equal(abortEvent?.payload.delivery, 'ledger-only')

    const repeated = service.abortRun({
      runId: run.id,
      workspaceRoot: process.cwd(),
      reason: 'Second abort should be idempotent.',
    })

    assert.equal(repeated.aborted, false)
    assert.equal(repeated.event, null)
    assert.equal(store.events.get(run.id)?.filter((event) => event.kind === 'abort').length, 1)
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
