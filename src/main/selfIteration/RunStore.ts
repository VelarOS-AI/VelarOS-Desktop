import { randomUUID } from 'node:crypto'

import type BetterSqlite3 from 'better-sqlite3'

import { asRecord } from '@velaros/core/utils/unknownJsonRecord'

import { AppError } from '@shared/error'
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

import { databaseManager } from '../storage/core/Database'
import { Singleton } from '../storage/core/Singleton'

import { selfIterationEventBus } from './Events'

/** 默认返回最近 run 数量。 */
const DEFAULT_RUN_LIMIT = 8
/** run 列表最大返回数量。 */
const MAX_RUN_LIMIT = 30
/** 默认返回最近事件数量。 */
const DEFAULT_EVENT_LIMIT = 80
/** 事件列表最大返回数量。 */
const MAX_EVENT_LIMIT = 200
const log = Log.tag('SelfIterationRunStore')

type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

/** self_iteration_runs 表行。 */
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
  completed_at: Nullable<number>
}

/** self_iteration_events 表行。 */
interface SelfIterationEventRow {
  id: string
  run_id: string
  kind: SelfIterationEventRecord['kind']
  title: string
  summary: Nullable<string>
  payload_json: string
  created_at: number
}

/**
 * 自迭代账本存储。
 *
 * 保存 run 和事件流水，提供快照与 resume brief，
 * 让自迭代中断后可以从最近状态继续。
 */
class SelfIterationRunStore extends Singleton {
  constructor() {
    super()
  }

  /** 获取 SQLite 连接。 */
  private get db(): SQLiteDatabase {
    return databaseManager.getInstance()
  }

  /** 创建新的自迭代 run。 */
  public createRun(input: SelfIterationCreateRunRequest): SelfIterationRunRecord {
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

    this.publishLedgerChanged('run-created', run, null)
    return run
  }

  /** 按 id 查询 run。 */
  public getRun(runId: string): Nullable<SelfIterationRunRecord> {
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

  /** 获取当前自迭代快照：activeRun、recentRuns、events 和 resumeBrief。 */
  public getSnapshot(request: SelfIterationSnapshotRequest): SelfIterationSnapshot {
    const scope = request.scope ?? 'session'
    const runLimit = this.normalizeLimit(request.runLimit, DEFAULT_RUN_LIMIT, MAX_RUN_LIMIT)
    const activeRun = request.runId
      ? this.getRun(request.runId)
      : scope === 'workspace'
        ? this.getLatestWorkspaceRun(request.workspaceRoot)
        : this.getLatestRun(request.sessionId, request.workspaceRoot)
    const recentRuns =
      scope === 'workspace'
        ? this.listWorkspaceRuns(request.workspaceRoot, runLimit)
        : this.listRuns(request.sessionId, request.workspaceRoot, runLimit)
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

  /** 追加事件，并同步刷新 run.updated_at。 */
  public appendEvent(input: SelfIterationAppendEventRequest): SelfIterationEventRecord {
    const now = Date.now()
    const event: SelfIterationEventRecord = {
      id: randomUUID(),
      runId: input.runId,
      kind: input.kind,
      title: input.title,
      summary: (toNullable(input.summary)),
      payload: input.payload ?? {},
      createdAt: now,
    }

    const transaction = this.db.transaction(() => {
      // 事件写入和 run touch 在一个事务里，保证快照排序不落后。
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
    const run = this.getRun(event.runId)
    if (run) {
      this.publishLedgerChanged('event-appended', run, event)
    }
    return event
  }

  /** 更新 run 状态、阶段、当前步骤和 continuation brief。 */
  public updateRun(input: SelfIterationUpdateRunRequest): SelfIterationRunRecord {
    const run = this.getRun(input.runId)
    if (!run) {
      throw new AppError('NOT_FOUND', `Self-iteration run not found: ${input.runId}`, undefined, {
        runId: input.runId,
      })
    }

    const now = Date.now()
    const nextStatus = input.status ?? run.status
    // 进入终态时记录 completedAt；从终态改回非终态时清空。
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

    const updated = this.getRun(input.runId)!
    this.publishLedgerChanged('run-updated', updated, null)
    return updated
  }

  private publishLedgerChanged(
    changeKind: 'run-created' | 'run-updated' | 'event-appended',
    run: SelfIterationRunRecord,
    event: Nullable<SelfIterationEventRecord>
  ): void {
    selfIterationEventBus.publishLedger({
      schemaVersion: 1,
      kind: 'velaros.selfIterationLedgerChanged',
      generatedAt: new Date().toISOString(),
      workspaceRoot: run.workspaceRoot,
      sessionId: run.sessionId,
      runId: run.id,
      changeKind,
      run,
      event,
    })
  }

  /** 查询当前会话/工作区最近一个 run。 */
  private getLatestRun(sessionId: string, workspaceRoot: string): Nullable<SelfIterationRunRecord> {
    const row = this.db
      .prepare(
        `
      SELECT *
      FROM self_iteration_runs
      WHERE session_id = ? AND workspace_root = ?
      ORDER BY updated_at DESC, created_at DESC
      LIMIT 1
    `
      )
      .get(sessionId, workspaceRoot) as SelfIterationRunRow | undefined

    return row ? this.mapRunRow(row) : null
  }

  /** 查询当前工作区最近一个 run，不限制发起会话。 */
  private getLatestWorkspaceRun(workspaceRoot: string): Nullable<SelfIterationRunRecord> {
    const row = this.db
      .prepare(
        `
      SELECT *
      FROM self_iteration_runs
      WHERE workspace_root = ?
      ORDER BY updated_at DESC, created_at DESC
      LIMIT 1
    `
      )
      .get(workspaceRoot) as SelfIterationRunRow | undefined

    return row ? this.mapRunRow(row) : null
  }

  /** 列出当前会话/工作区最近 run。 */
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
      ORDER BY updated_at DESC, created_at DESC
      LIMIT ?
    `
      )
      .all(sessionId, workspaceRoot, limit) as unknown as SelfIterationRunRow[]

    return rows.map((row) => this.mapRunRow(row))
  }

  /** 列出当前工作区最近 run，不限制发起会话。 */
  private listWorkspaceRuns(workspaceRoot: string, limit: number): SelfIterationRunRecord[] {
    const rows = this.db
      .prepare(
        `
      SELECT *
      FROM self_iteration_runs
      WHERE workspace_root = ?
      ORDER BY updated_at DESC, created_at DESC
      LIMIT ?
    `
      )
      .all(workspaceRoot, limit) as unknown as SelfIterationRunRow[]

    return rows.map((row) => this.mapRunRow(row))
  }

  /** 列出某个 run 的最近事件，按创建时间倒序。 */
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

  /** 刷新 run 的更新时间。 */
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

  /** 将数据库 run 行映射为领域记录。 */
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

  /** 将数据库 event 行映射为领域记录。 */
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

  /** 安全解析事件 payload。 */
  private parsePayload(value: string): Record<string, unknown> {
    try {
      const parsed = JSON.parse(value)
      return asRecord(parsed) ?? {}
    } catch (error) {
      log.debug('解析自迭代事件载荷失败', { error })
      return {}
    }
  }

  /** 构建给模型恢复上下文用的 brief。 */
  private buildResumeBrief(
    run: SelfIterationRunRecord,
    events: SelfIterationEventRecord[]
  ): string {
    if (run.continuationBrief.trim()) {
      // 显式 continuationBrief 优先于自动事件摘要。
      return run.continuationBrief.trim()
    }

    // 事件按数据库倒序取出，这里反转成时间正序后取最近几条。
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

  /** 判断状态是否为终态。 */
  private isTerminalStatus(status: SelfIterationRunStatus): boolean {
    return status === 'completed' || status === 'failed' || status === 'aborted'
  }

  /** 规范化列表限制。 */
  private normalizeLimit(limit: number | undefined, fallback: number, max: number): number {
    return Math.max(1, Math.min(limit ?? fallback, max))
  }
}

export { SelfIterationRunStore }
