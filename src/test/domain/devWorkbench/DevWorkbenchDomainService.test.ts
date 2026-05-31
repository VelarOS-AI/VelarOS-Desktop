/**
 * @test-meta
 * title: 开发工作台领域服务
 * summary: 领域 · 开发工作台：验证开发工作台领域服务的核心行为与回归场景。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { DevWorkbenchDomainService } from '../../../main/execution/devWorkbench/Domain'
import { AppError } from '../../../shared/error'
import type {
  DevWorkbenchAppendEventRequest,
  DevWorkbenchCreateRunRequest,
  DevWorkbenchEventRecord,
  DevWorkbenchRunRecord,
  DevWorkbenchSnapshot,
  DevWorkbenchSnapshotRequest,
  DevWorkbenchUpdateRunRequest,
} from '../../../shared/types'

class FakeDevWorkbenchRunStore {
  readonly runs = new Map<string, DevWorkbenchRunRecord>()
  readonly events = new Map<string, DevWorkbenchEventRecord[]>()
  private runIndex = 0
  private eventIndex = 0

  public createRun(input: DevWorkbenchCreateRunRequest): DevWorkbenchRunRecord {
    const now = Date.now()
    const run: DevWorkbenchRunRecord = {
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

  public getRun(runId: string): Nullable<DevWorkbenchRunRecord> {
    return this.runs.get(runId) ?? null
  }

  public getSnapshot(request: DevWorkbenchSnapshotRequest): DevWorkbenchSnapshot {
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
      resumeBrief: activeRun ? `Dev workbench run: ${activeRun.id}` : null,
    }
  }

  public appendEvent(input: DevWorkbenchAppendEventRequest): DevWorkbenchEventRecord {
    const event: DevWorkbenchEventRecord = {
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

  public updateRun(input: DevWorkbenchUpdateRunRequest): DevWorkbenchRunRecord {
    const run = this.runs.get(input.runId)
    if (!run) {
      throw new Error(`Missing run ${input.runId}`)
    }
    const updated: DevWorkbenchRunRecord = {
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

function createService(store: FakeDevWorkbenchRunStore): DevWorkbenchDomainService {
  const targetWorkspaceStore = {
    prepare: async () => ({
      mode: 'worktree' as const,
      sourceRoot: process.cwd(),
      targetRoot: process.cwd(),
      branchName: 'dev-workbench/test',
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
  return new DevWorkbenchDomainService(
    store as any,
    targetWorkspaceStore as any
  )
}

test('DevWorkbenchDomainService creates runs for the requested workspace in development mode', () => {
  withNodeEnv('development', () => {
    const store = new FakeDevWorkbenchRunStore()
    const service = createService(store)
    const run = service.createRun({
      sessionId: 'session-1',
      workspaceRoot: process.cwd(),
      objective: '  Improve Dev Workbench  ',
    })

    assert.equal(run.objective, 'Improve Dev Workbench')
    assert.equal(run.workspaceRoot, process.cwd())
    assert.equal(store.events.get(run.id)?.[0].kind, 'created')
    assert.equal(store.events.get(run.id)?.[0].payload.workspaceRoot, process.cwd())
  })
})

test('DevWorkbenchDomainService accepts workspace roots outside the VelarOS cwd', () => {
  withNodeEnv('development', () => {
    const externalRoot = mkdtempSync(join(tmpdir(), 'velaros-dev-workbench-external-'))
    const store = new FakeDevWorkbenchRunStore()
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

test('DevWorkbenchDomainService can observe latest workspace runs across sessions', () => {
  withNodeEnv('development', () => {
    const store = new FakeDevWorkbenchRunStore()
    const service = createService(store)
    const localRun = service.createRun({
      sessionId: 'session-1',
      workspaceRoot: process.cwd(),
      objective: 'Observe local run',
    })
    const gatewayRun = service.createRun({
      sessionId: 'gateway:task-1',
      workspaceRoot: process.cwd(),
      objective: 'Workspace-scoped run',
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

test('DevWorkbenchDomainService aborts runs through an auditable control result', () => {
  withNodeEnv('development', () => {
    const store = new FakeDevWorkbenchRunStore()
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
    })
    const abortEvent = store.events.get(run.id)?.[0]

    assert.equal(result.kind, 'velaros.devWorkbenchRunAbortResult')
    assert.equal(result.aborted, true)
    assert.equal(result.run.status, 'aborted')
    assert.equal(result.run.phase, 'paused')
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

test('DevWorkbenchDomainService is unavailable outside development mode', () => {
  withNodeEnv('production', () => {
    const service = createService(new FakeDevWorkbenchRunStore())

    assert.throws(
      () =>
        service.createRun({
          sessionId: 'session-1',
          workspaceRoot: process.cwd(),
          objective: 'Should be blocked',
        }),
      (error: any) =>
        error instanceof AppError &&
        error.code === 'PERMISSION' &&
        error.message.includes('only available in development mode')
    )
  })
})
