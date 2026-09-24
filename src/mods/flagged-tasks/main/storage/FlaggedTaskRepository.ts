/**
 * FlaggedTaskRepository — 项目问题收集的 SQLite 持久层。
 *
 * Agent 顺手发现经 `task:flag` 沉淀的建议任务按 workspaceRoot 归档；
 * 指纹（workspaceRoot + 归一化标题）支撑重复发现去重。执行过程
 * transcript 在终态时整体写入 transcript_json 供 workbench 回放。
 */
import { isArray, isString } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type BetterSqlite3 from 'better-sqlite3'

import type { FlaggedTaskRecord } from '@velaros/ipc'
import { type FlaggedTaskStatus, type ScheduledTaskTranscriptBlock } from '@velaros/ipc'

import { parseOptionalWorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import { databaseManager } from '../../../../main/platform/bootstrap/assembly/SharedResources'
import type { StorageCommittedReceipt } from '../../../../main/platform/domain/types/StorageTypes'

type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

export interface FlaggedTaskRunCommitReceipt extends StorageCommittedReceipt {
  record: FlaggedTaskRecord
}

interface FlaggedTaskRow {
  id: string
  workspace_root: string | null
  space: string | null
  title: string
  tldr: string
  prompt: string
  files_json: string
  fingerprint: string
  duplicate_count: number
  status: string
  summary: string | null
  transcript_json: string | null
  source_session_id: string
  created_at: number
  updated_at: number
}

const FlaggedTaskStatuses: readonly FlaggedTaskStatus[] = [
  'pending',
  'dismissed',
  'queued',
  'running',
  'completed',
  'failed',
]

function parseStatus(value: string): FlaggedTaskStatus {
  return (FlaggedTaskStatuses as readonly string[]).includes(value)
    ? (value as FlaggedTaskStatus)
    : 'failed'
}

function parseJsonArray<T>(value: Nullable<string>): T[] {
  if (!value) return []
  try {
    const parsed: unknown = JSON.parse(value)
    return isArray(parsed) ? (parsed as T[]) : []
  } catch {
    // arch-guard:silent-catch-ok 单行损坏不应让整库读取失败，按空数组降级。
    return []
  }
}

function missingFlaggedTask(): AppError {
  return new AppError('NOT_FOUND', '改进项不存在或已被清理。')
}

export class FlaggedTaskRepository {
  private readonly databaseProvider: () => SQLiteDatabase

  constructor(options: { databaseProvider?: () => SQLiteDatabase } = {}) {
    this.databaseProvider = options.databaseProvider ?? (() => databaseManager.getInstance())
  }

  private get db(): SQLiteDatabase {
    return this.databaseProvider()
  }

  public insert(record: FlaggedTaskRecord, fingerprint: string): void {
    this.db
      .prepare(
        `INSERT INTO flagged_tasks
           (id, workspace_root, space, title, tldr, prompt, files_json, fingerprint,
            duplicate_count, status, summary, transcript_json, source_session_id,
            created_at, updated_at)
         VALUES
           (@id, @workspace_root, @space, @title, @tldr, @prompt, @files_json, @fingerprint,
            @duplicate_count, @status, @summary, NULL, @source_session_id,
            @created_at, @updated_at)`
      )
      .run({
        id: record.suggestion.id,
        workspace_root: record.suggestion.workspaceRoot,
        space: record.suggestion.space,
        title: record.suggestion.title,
        tldr: record.suggestion.tldr,
        prompt: record.suggestion.prompt,
        files_json: JSON.stringify(record.suggestion.files),
        fingerprint,
        duplicate_count: record.duplicateCount,
        status: record.status,
        summary: record.summary,
        source_session_id: record.sessionId,
        created_at: record.suggestion.createdAt,
        updated_at: record.updatedAt,
      })
  }

  public get(taskId: string): Nullable<FlaggedTaskRecord> {
    const row = this.db.prepare('SELECT * FROM flagged_tasks WHERE id = ? LIMIT 1').get(taskId) as
      FlaggedTaskRow | undefined
    return row ? this.mapRecord(row) : null
  }

  /** 指纹命中的未终结条目（pending/queued/running），用于重复发现合并。 */
  public findOpenByFingerprint(fingerprint: string): Nullable<FlaggedTaskRecord> {
    const row = this.db
      .prepare(
        `SELECT * FROM flagged_tasks
         WHERE fingerprint = ? AND status IN ('pending', 'queued', 'running')
         ORDER BY created_at ASC LIMIT 1`
      )
      .get(fingerprint) as FlaggedTaskRow | undefined
    return row ? this.mapRecord(row) : null
  }

  public listBySourceSession(sessionId: string): FlaggedTaskRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM flagged_tasks WHERE source_session_id = ? ORDER BY created_at ASC')
      .all(sessionId) as FlaggedTaskRow[]
    return rows.map((row) => this.mapRecord(row))
  }

  public listAll(): FlaggedTaskRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM flagged_tasks ORDER BY updated_at DESC')
      .all() as FlaggedTaskRow[]
    return rows.map((row) => this.mapRecord(row))
  }

  public listByWorkspaceRoot(workspaceRoot: Nullable<string>): FlaggedTaskRecord[] {
    const rows = (
      workspaceRoot
        ? this.db
            .prepare(
              'SELECT * FROM flagged_tasks WHERE workspace_root = ? ORDER BY updated_at DESC'
            )
            .all(workspaceRoot)
        : this.db
            .prepare(
              'SELECT * FROM flagged_tasks WHERE workspace_root IS NULL ORDER BY updated_at DESC'
            )
            .all()
    ) as FlaggedTaskRow[]
    return rows.map((row) => this.mapRecord(row))
  }

  public countPendingBySourceSession(sessionId: string): number {
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM flagged_tasks WHERE source_session_id = ? AND status = 'pending'"
      )
      .get(sessionId) as { count: number }
    return row.count
  }

  public updateStatus(
    taskId: string,
    status: FlaggedTaskStatus,
    summary: Nullable<string>,
    updatedAt: number
  ): FlaggedTaskRecord {
    const result = this.db
      .prepare(
        `UPDATE flagged_tasks
         SET status = @status,
             summary = COALESCE(@summary, summary),
             updated_at = MAX(@updated_at, updated_at + 1)
         WHERE id = @id`
      )
      .run({ id: taskId, status, summary, updated_at: updatedAt })
    if (result.changes !== 1) throw missingFlaggedTask()
    const record = this.get(taskId)
    if (!record) throw missingFlaggedTask()
    return record
  }

  public incrementDuplicateCount(taskId: string, updatedAt: number): Nullable<FlaggedTaskRecord> {
    this.db
      .prepare(
        'UPDATE flagged_tasks SET duplicate_count = duplicate_count + 1, updated_at = ? WHERE id = ?'
      )
      .run(updatedAt, taskId)
    return this.get(taskId)
  }

  /** 正文与终态属于同一行；回执只在 SQLite 事务提交后产生。 */
  public finishRun(input: {
    taskId: string
    status: 'completed' | 'failed'
    summary: string
    blocks: ScheduledTaskTranscriptBlock[]
    updatedAt: number
  }): FlaggedTaskRunCommitReceipt {
    const db = this.db
    const record = db.transaction(() => {
      const result = db
        .prepare(
          `UPDATE flagged_tasks
         SET transcript_json = @transcript_json,
             status = @status,
             summary = @summary,
             updated_at = MAX(@updated_at, updated_at + 1)
         WHERE id = @id`
        )
        .run({
          id: input.taskId,
          transcript_json: JSON.stringify(input.blocks),
          status: input.status,
          summary: input.summary,
          updated_at: input.updatedAt,
        })
      if (result.changes !== 1) throw missingFlaggedTask()
      const row = db
        .prepare('SELECT * FROM flagged_tasks WHERE id = ? LIMIT 1')
        .get(input.taskId) as FlaggedTaskRow | undefined
      if (!row) throw missingFlaggedTask()
      return this.mapRecord(row)
    })()
    return { status: 'committed', record }
  }

  public getTranscript(taskId: string): ScheduledTaskTranscriptBlock[] {
    const row = this.db
      .prepare('SELECT transcript_json FROM flagged_tasks WHERE id = ? LIMIT 1')
      .get(taskId) as Pick<FlaggedTaskRow, 'transcript_json'> | undefined
    return parseJsonArray<ScheduledTaskTranscriptBlock>(row?.transcript_json ?? null)
  }

  /** 启动回灌：进程终止会中断 queued/running，统一落 failed。 */
  public failInterruptedRuns(updatedAt: number): void {
    this.db
      .prepare(
        `UPDATE flagged_tasks
         SET status = 'failed',
             summary = '应用重启中断了执行，可在问题面板重新发起修复。',
             updated_at = ?
         WHERE status IN ('queued', 'running')`
      )
      .run(updatedAt)
  }

  private mapRecord(row: FlaggedTaskRow): FlaggedTaskRecord {
    return {
      suggestion: {
        id: row.id,
        title: row.title,
        tldr: row.tldr,
        prompt: row.prompt,
        files: parseJsonArray<string>(row.files_json).filter((file) => isString(file)),
        workspaceRoot: row.workspace_root,
        space: parseOptionalWorkspaceSpaceKind(row.space) ?? null,
        createdAt: row.created_at,
      },
      sessionId: row.source_session_id,
      status: parseStatus(row.status),
      summary: row.summary,
      duplicateCount: row.duplicate_count,
      updatedAt: row.updated_at,
    }
  }
}
