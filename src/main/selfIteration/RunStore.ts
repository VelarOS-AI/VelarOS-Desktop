import { randomUUID } from 'node:crypto'

import type BetterSqlite3 from 'better-sqlite3'

import { AppError } from '@shared/error'
import type {
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationRunRecord,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationUpdateRunRequest,
} from '@shared/types'

import { databaseManager } from '../storage/core/Database'
import { Singleton } from '../storage/core/Singleton'

import { selfIterationEventBus } from './Events'
import {
  insertSelfIterationEvent,
  insertSelfIterationRun,
  listSelfIterationEvents,
  listSelfIterationRuns,
  listWorkspaceSelfIterationRuns,
  selectLatestSelfIterationRun,
  selectLatestWorkspaceSelfIterationRun,
  selectSelfIterationRun,
  touchSelfIterationRun,
  updateSelfIterationRun,
} from './RunStoreQueries'
import {
  buildSelfIterationResumeBrief,
  isSelfIterationTerminalStatus,
  normalizeSelfIterationRunStoreLimit,
} from './RunStoreRecords'

/** 默认返回最近 run 数量。 */
const DEFAULT_RUN_LIMIT = 8
/** run 列表最大返回数量。 */
const MAX_RUN_LIMIT = 30
/** 默认返回最近事件数量。 */
const DEFAULT_EVENT_LIMIT = 80
/** 事件列表最大返回数量。 */
const MAX_EVENT_LIMIT = 200

type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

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

    insertSelfIterationRun(this.db, run)

    this.publishLedgerChanged('run-created', run, null)
    return run
  }

  /** 按 id 查询 run。 */
  public getRun(runId: string): Nullable<SelfIterationRunRecord> {
    return selectSelfIterationRun(this.db, runId)
  }

  /** 获取当前自迭代快照：activeRun、recentRuns、events 和 resumeBrief。 */
  public getSnapshot(request: SelfIterationSnapshotRequest): SelfIterationSnapshot {
    const scope = request.scope ?? 'session'
    const runLimit = normalizeSelfIterationRunStoreLimit(
      request.runLimit,
      DEFAULT_RUN_LIMIT,
      MAX_RUN_LIMIT
    )
    const activeRun = request.runId
      ? this.getRun(request.runId)
      : scope === 'workspace'
        ? selectLatestWorkspaceSelfIterationRun(this.db, request.workspaceRoot)
        : selectLatestSelfIterationRun(this.db, request.sessionId, request.workspaceRoot)
    const recentRuns =
      scope === 'workspace'
        ? listWorkspaceSelfIterationRuns(this.db, request.workspaceRoot, runLimit)
        : listSelfIterationRuns(this.db, request.sessionId, request.workspaceRoot, runLimit)
    const events = activeRun
      ? listSelfIterationEvents(
          this.db,
          activeRun.id,
          normalizeSelfIterationRunStoreLimit(
            request.eventLimit,
            DEFAULT_EVENT_LIMIT,
            MAX_EVENT_LIMIT
          )
        )
      : []

    return {
      activeRun,
      recentRuns,
      events,
      resumeBrief: activeRun ? buildSelfIterationResumeBrief(activeRun, events) : null,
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
      summary: toNullable(input.summary),
      payload: input.payload ?? {},
      createdAt: now,
    }

    const transaction = this.db.transaction(() => {
      // 事件写入和 run touch 在一个事务里，保证快照排序不落后。
      insertSelfIterationEvent(this.db, event)
      touchSelfIterationRun(this.db, event.runId, now)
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
    const completedAt = isSelfIterationTerminalStatus(nextStatus) ? (run.completedAt ?? now) : null

    updateSelfIterationRun(this.db, {
      runId: input.runId,
      status: nextStatus,
      phase: input.phase ?? run.phase,
      currentStep: input.currentStep ?? run.currentStep,
      continuationBrief: input.continuationBrief ?? run.continuationBrief,
      updatedAt: now,
      completedAt,
    })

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

}

export { SelfIterationRunStore }
