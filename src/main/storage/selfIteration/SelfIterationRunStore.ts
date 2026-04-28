import { randomUUID } from 'crypto'
import BetterSqlite3 from 'better-sqlite3'
import type {
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationRunRecord,
  SelfIterationRunStatus,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationUpdateRunRequest,
} from '@shared/types'
import { databaseManager } from '../core/Database'
import { Singleton } from '../core/Singleton'

const DEFAULT_RUN_LIMIT = 8
const MAX_RUN_LIMIT = 30
const DEFAULT_EVENT_LIMIT = 80
const MAX_EVENT_LIMIT = 200

type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

interface SelfIterationRunRow {
  id: string
  session_id: string
  workspace_root: string
  objective: string
  status: SelfIterationRunRecord['status']
  phase: SelfIterationRunRecord['phase']
  current_step: string
  continuation_brief: string
  created_at: number
  updated_at: number
  completed_at: number | null
}

interface SelfIterationEventRow {
  id: string
  run_id: string
  kind: SelfIterationEventRecord['kind']
  title: string
  summary: string | null
  payload_json: string
  created_at: number
}

class SelfIterationRunStore extends Singleton {
  constructor() {
    super()
  }

  private get db(): SQLiteDatabase {
    return databaseManager.getInstance()
  }

  createRun(input: SelfIterationCreateRunRequest): SelfIterationRunRecord {
    const now = Date.now()
    const run: SelfIterationRunRecord = {
      id: randomUUID(),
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

    this.db
      .prepare(
        `
      INSERT INTO self_iteration_runs (
        id, session_id, workspace_root, objective, status, phase, current_step,
        continuation_brief, created_at, updated_at, completed_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, NULL
      )
    `
      )
      .run(
        run.id,
        run.sessionId,
        run.workspaceRoot,
        run.objective,
        run.status,
        run.phase,
        run.currentStep,
        run.continuationBrief,
        run.createdAt,
        run.updatedAt
      )

    return run
  }

  getRun(runId: string): SelfIterationRunRecord | null {
    const row = this.db
      .prepare(
        `
      SELECT *
      FROM self_iteration_runs
      WHERE id = ?
    `
      )
      .get(runId) as SelfIterationRunRow | undefined

    return row ? this.mapRunRow(row) : null
  }

  getSnapshot(request: SelfIterationSnapshotRequest): SelfIterationSnapshot {
    const activeRun = request.runId
      ? this.getRun(request.runId)
      : this.getLatestRun(request.sessionId, request.workspaceRoot)
    const recentRuns = this.listRuns(
      request.sessionId,
      request.workspaceRoot,
      this.normalizeLimit(request.runLimit, DEFAULT_RUN_LIMIT, MAX_RUN_LIMIT)
    )
    const events = activeRun
      ? this.listEvents(
          activeRun.id,
          this.normalizeLimit(request.eventLimit, DEFAULT_EVENT_LIMIT, MAX_EVENT_LIMIT)
        )
      : []

    return {
      activeRun,
      recentRuns,
      events,
      resumeBrief: activeRun ? this.buildResumeBrief(activeRun, events) : null,
    }
  }

  appendEvent(input: SelfIterationAppendEventRequest): SelfIterationEventRecord {
    const now = Date.now()
    const event: SelfIterationEventRecord = {
      id: randomUUID(),
      runId: input.runId,
      kind: input.kind,
      title: input.title,
      summary: input.summary ?? null,
      payload: input.payload ?? {},
      createdAt: now,
    }

    const transaction = this.db.transaction(() => {
      this.db
        .prepare(
          `
        INSERT INTO self_iteration_events (
          id, run_id, kind, title, summary, payload_json, created_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?
        )
      `
        )
        .run(
          event.id,
          event.runId,
          event.kind,
          event.title,
          event.summary,
          JSON.stringify(event.payload),
          event.createdAt
        )

      this.touchRun(event.runId, now)
    })

    transaction()
    return event
  }

  updateRun(input: SelfIterationUpdateRunRequest): SelfIterationRunRecord {
    const run = this.getRun(input.runId)
    if (!run) {
      throw new Error(`Self-iteration run not found: ${input.runId}`)
    }

    const now = Date.now()
    const nextStatus = input.status ?? run.status
    const completedAt = this.isTerminalStatus(nextStatus) ? (run.completedAt ?? now) : null

    this.db
      .prepare(
        `
      UPDATE self_iteration_runs
      SET
        status = ?,
        phase = ?,
        current_step = ?,
        continuation_brief = ?,
        updated_at = ?,
        completed_at = ?
      WHERE id = ?
    `
      )
      .run(
        nextStatus,
        input.phase ?? run.phase,
        input.currentStep ?? run.currentStep,
        input.continuationBrief ?? run.continuationBrief,
        now,
        completedAt,
        input.runId
      )

    return this.getRun(input.runId)!
  }

  private getLatestRun(sessionId: string, workspaceRoot: string): SelfIterationRunRecord | null {
    const row = this.db
      .prepare(
        `
      SELECT *
      FROM self_iteration_runs
      WHERE session_id = ? AND workspace_root = ?
      ORDER BY updated_at DESC
      LIMIT 1
    `
      )
      .get(sessionId, workspaceRoot) as SelfIterationRunRow | undefined

    return row ? this.mapRunRow(row) : null
  }

  private listRuns(
    sessionId: string,
    workspaceRoot: string,
    limit: number
  ): SelfIterationRunRecord[] {
    const rows = this.db
      .prepare(
        `
      SELECT *
      FROM self_iteration_runs
      WHERE session_id = ? AND workspace_root = ?
      ORDER BY updated_at DESC
      LIMIT ?
    `
      )
      .all(sessionId, workspaceRoot, limit) as unknown as SelfIterationRunRow[]

    return rows.map((row) => this.mapRunRow(row))
  }

  private listEvents(runId: string, limit: number): SelfIterationEventRecord[] {
    const rows = this.db
      .prepare(
        `
      SELECT *
      FROM self_iteration_events
      WHERE run_id = ?
      ORDER BY created_at DESC
      LIMIT ?
    `
      )
      .all(runId, limit) as unknown as SelfIterationEventRow[]

    return rows.map((row) => this.mapEventRow(row))
  }

  private touchRun(runId: string, updatedAt: number): void {
    this.db
      .prepare(
        `
      UPDATE self_iteration_runs
      SET updated_at = ?
      WHERE id = ?
    `
      )
      .run(updatedAt, runId)
  }

  private mapRunRow(row: SelfIterationRunRow): SelfIterationRunRecord {
    return {
      id: row.id,
      sessionId: row.session_id,
      workspaceRoot: row.workspace_root,
      objective: row.objective,
      status: row.status,
      phase: row.phase,
      currentStep: row.current_step,
      continuationBrief: row.continuation_brief,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      completedAt: row.completed_at,
    }
  }

  private mapEventRow(row: SelfIterationEventRow): SelfIterationEventRecord {
    return {
      id: row.id,
      runId: row.run_id,
      kind: row.kind,
      title: row.title,
      summary: row.summary,
      payload: this.parsePayload(row.payload_json),
      createdAt: row.created_at,
    }
  }

  private parsePayload(value: string): Record<string, unknown> {
    try {
      const parsed = JSON.parse(value)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch {
      return {}
    }
  }

  private buildResumeBrief(
    run: SelfIterationRunRecord,
    events: SelfIterationEventRecord[]
  ): string {
    if (run.continuationBrief.trim()) {
      return run.continuationBrief.trim()
    }

    const recentEvents = [...events]
      .reverse()
      .slice(-8)
      .map(
        (event) => `- ${event.kind}: ${event.title}${event.summary ? ` - ${event.summary}` : ''}`
      )
      .join('\n')

    return [
      `Self-iteration run: ${run.id}`,
      `Workspace: ${run.workspaceRoot}`,
      `Objective: ${run.objective}`,
      `Status: ${run.status}`,
      `Phase: ${run.phase}`,
      `Current step: ${run.currentStep || '-'}`,
      recentEvents ? `Recent events:\n${recentEvents}` : 'Recent events: none',
      'Continue from this ledger, inspect the current diff before editing, and run relevant verification before concluding.',
    ].join('\n')
  }

  private isTerminalStatus(status: SelfIterationRunStatus): boolean {
    return status === 'completed' || status === 'failed' || status === 'aborted'
  }

  private normalizeLimit(limit: number | undefined, fallback: number, max: number): number {
    return Math.max(1, Math.min(limit ?? fallback, max))
  }
}

export { SelfIterationRunStore }
