import { normalizeExecutionModes } from '@velaros-ai/agent/chat'
import type {
  ChatPromptFeatureId,
  ExecutionModeId,
  ReasoningLevel,
} from '@velaros-ai/agent/protocol'
import { normalizePromptFeatures } from '@velaros-ai/agent/protocol'
import { parseOptionalReasoningLevel } from '@velaros-ai/agent/protocol'
import {
  isArray,
  isBlank,
  isFiniteNumber,
  isObject,
  isString,
  Log,
  optionalWhen,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ChatProviderId } from '@velaros-ai/model'
import type BetterSqlite3 from 'better-sqlite3'

import type {
  ScheduledTask,
  ScheduledTaskAttachment,
  ScheduledTaskRun,
  ScheduledTaskRunStatus,
  ScheduledTaskSchedule,
  ScheduledTaskSerializedImageAttachment,
} from '@velaros/ipc'

import {
  parseOptionalWorkspaceSpaceKind,
  WorkspaceSpaceKind,
} from '@shared/capabilities/DesktopCapabilityScopes'

import { databaseManager } from '../../../../main/platform/bootstrap/assembly/SharedResources'
import type { StorageCommittedReceipt } from '../../../../main/platform/domain/types/StorageTypes'

import { parseScheduledTaskRunStatus } from './ScheduledTaskRunState'

type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

interface ScheduledTaskRow {
  id: string
  name: string
  prompt: string
  schedule_json: string
  space: Nullable<string>
  workspace_root: Nullable<string>
  browser_url: Nullable<string>
  provider: Nullable<string>
  model: Nullable<string>
  reasoning_level: Nullable<string>
  prompt_features_json: Nullable<string>
  execution_modes_json: Nullable<string>
  attachments_json: Nullable<string>
  image_attachments_json: Nullable<string>
  enabled: number
  next_run_at: Nullable<number>
  last_run_at: Nullable<number>
  last_run_status: Nullable<string>
  created_at: number
  updated_at: number
}

interface ScheduledTaskRunRow {
  id: string
  task_id: string
  started_at: number
  finished_at: Nullable<number>
  status: string
  detail: Nullable<string>
}

const MaxRunsPerTask = 50
const log = Log.tag('ScheduledTaskRepository')

/**
 * 定时任务存储接口。服务层只依赖它，便于单测用内存假实现替换
 * （better-sqlite3 无法在 bun test 下加载）。
 */
export interface ScheduledTaskStore {
  listTasks(): ScheduledTask[]
  getTask(id: string): Nullable<ScheduledTask>
  upsertTask(task: ScheduledTask): void
  deleteTask(id: string): void
  recordRun(run: ScheduledTaskRun): StorageCommittedReceipt
  listRuns(taskId: string, limit: number): ScheduledTaskRun[]
}

/** 定时任务的 SQLite 存储；DB provider 可注入，便于运行期替换。 */
export class ScheduledTaskRepository implements ScheduledTaskStore {
  private readonly databaseProvider: () => SQLiteDatabase

  constructor(options: { databaseProvider?: () => SQLiteDatabase } = {}) {
    this.databaseProvider = options.databaseProvider ?? (() => databaseManager.getInstance())
  }

  public listTasks(): ScheduledTask[] {
    const rows = this.db
      .prepare('SELECT * FROM scheduled_tasks ORDER BY created_at ASC')
      .all() as ScheduledTaskRow[]
    return rows.map((row) => this.mapTask(row))
  }

  public getTask(id: string): Nullable<ScheduledTask> {
    const row = this.db.prepare('SELECT * FROM scheduled_tasks WHERE id = ? LIMIT 1').get(id) as
      ScheduledTaskRow | undefined
    return row ? this.mapTask(row) : null
  }

  public upsertTask(task: ScheduledTask): void {
    this.db
      .prepare(
        `INSERT INTO scheduled_tasks
           (id, name, prompt, schedule_json, space, workspace_root, browser_url,
            provider, model, reasoning_level, prompt_features_json, execution_modes_json,
            attachments_json, image_attachments_json, enabled,
            next_run_at, last_run_at, last_run_status, created_at, updated_at)
         VALUES
           (@id, @name, @prompt, @schedule_json, @space, @workspace_root, @browser_url,
            @provider, @model, @reasoning_level, @prompt_features_json, @execution_modes_json,
            @attachments_json, @image_attachments_json, @enabled,
            @next_run_at, @last_run_at, @last_run_status, @created_at, @updated_at)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           prompt = excluded.prompt,
           schedule_json = excluded.schedule_json,
           space = excluded.space,
           workspace_root = excluded.workspace_root,
           browser_url = excluded.browser_url,
           provider = excluded.provider,
           model = excluded.model,
           reasoning_level = excluded.reasoning_level,
           prompt_features_json = excluded.prompt_features_json,
           execution_modes_json = excluded.execution_modes_json,
           attachments_json = excluded.attachments_json,
           image_attachments_json = excluded.image_attachments_json,
           enabled = excluded.enabled,
           next_run_at = excluded.next_run_at,
           last_run_at = excluded.last_run_at,
           last_run_status = excluded.last_run_status,
           updated_at = excluded.updated_at`
      )
      .run({
        id: task.id,
        name: task.name,
        prompt: task.prompt,
        schedule_json: JSON.stringify(task.schedule),
        space: this.resolveTaskSpace(task),
        workspace_root: task.workspaceRoot ?? null,
        browser_url: task.browserUrl ?? null,
        provider: task.provider ?? null,
        model: task.model ?? null,
        reasoning_level: task.reasoningLevel ?? null,
        prompt_features_json: JSON.stringify(normalizePromptFeatures(task.promptFeatures ?? [])),
        execution_modes_json: JSON.stringify(normalizeExecutionModes(task.executionModes)),
        attachments_json: JSON.stringify(task.attachments ?? []),
        image_attachments_json: JSON.stringify(task.serializedImageAttachments ?? []),
        enabled: task.enabled ? 1 : 0,
        next_run_at: task.nextRunAt ?? null,
        last_run_at: task.lastRunAt ?? null,
        last_run_status: task.lastRunStatus ?? null,
        created_at: task.createdAt,
        updated_at: task.updatedAt,
      })
  }

  public deleteTask(id: string): void {
    this.db.prepare('DELETE FROM scheduled_tasks WHERE id = ?').run(id)
  }

  public recordRun(run: ScheduledTaskRun): StorageCommittedReceipt {
    this.db
      .prepare(
        `INSERT INTO scheduled_task_runs (id, task_id, started_at, finished_at, status, detail)
         VALUES (@id, @task_id, @started_at, @finished_at, @status, @detail)
         ON CONFLICT(id) DO UPDATE SET
           finished_at = excluded.finished_at,
           status = excluded.status,
           detail = excluded.detail`
      )
      .run({
        id: run.id,
        task_id: run.taskId,
        started_at: run.startedAt,
        finished_at: run.finishedAt ?? null,
        status: run.status,
        detail: run.detail ?? null,
      })
    // 每个任务只保留最近 MaxRunsPerTask 条运行历史，避免无限增长。
    this.db
      .prepare(
        `DELETE FROM scheduled_task_runs
         WHERE task_id = ?
           AND id NOT IN (
             SELECT id FROM scheduled_task_runs
             WHERE task_id = ?
             ORDER BY started_at DESC
             LIMIT ?
           )`
      )
      .run(run.taskId, run.taskId, MaxRunsPerTask)
    return { status: 'committed' }
  }

  public listRuns(taskId: string, limit: number): ScheduledTaskRun[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM scheduled_task_runs WHERE task_id = ? ORDER BY started_at DESC LIMIT ?'
      )
      .all(taskId, limit) as ScheduledTaskRunRow[]
    return rows.map((row) => this.mapRun(row))
  }

  private get db(): SQLiteDatabase {
    return this.databaseProvider()
  }

  private mapTask(row: ScheduledTaskRow): ScheduledTask {
    const space = this.parseWorkspaceSpace(row.space, row.workspace_root, row.browser_url)
    return {
      id: row.id,
      name: row.name,
      prompt: row.prompt,
      schedule: this.parseSchedule(row.schedule_json),
      space,
      workspaceRoot: row.workspace_root,
      browserUrl: row.browser_url,
      provider: this.parseProvider(row.provider),
      model: row.model?.trim() || null,
      reasoningLevel: this.parseReasoningLevel(row.reasoning_level),
      promptFeatures: this.parsePromptFeatures(row.prompt_features_json),
      executionModes: this.parseExecutionModes(row.execution_modes_json),
      attachments: this.parseAttachments(row.attachments_json),
      serializedImageAttachments: this.parseImageAttachments(row.image_attachments_json),
      enabled: row.enabled === 1,
      nextRunAt: row.next_run_at,
      lastRunAt: row.last_run_at,
      lastRunStatus: this.parseRunStatus(row.last_run_status),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  private mapRun(row: ScheduledTaskRunRow): ScheduledTaskRun {
    return {
      id: row.id,
      taskId: row.task_id,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      status: this.parseRunStatus(row.status) ?? 'failed',
      detail: row.detail ?? (row.status === 'aborted' ? '该运行已终止。' : null),
    }
  }

  private parseSchedule(raw: string): ScheduledTaskSchedule {
    // 历史/损坏数据回退为一个安全的每日调度，避免单条坏记录拖垮整表读取。
    try {
      const parsed = JSON.parse(raw) as ScheduledTaskSchedule
      if (parsed.kind === 'interval' && Number.isFinite(parsed.everyMs)) return parsed
      if (parsed.kind === 'daily' && Number.isFinite(parsed.minuteOfDay)) return parsed
      if (parsed.kind === 'rrule' && !!parsed.rrule && !!parsed.timezone) return parsed
    } catch {
      // arch-guard:silent-catch-ok 历史/损坏调度数据回退到下方安全每日默认，避免单条坏记录拖垮整表读取。
    }
    return { kind: 'daily', minuteOfDay: 9 * 60 }
  }

  private parseRunStatus(raw: Nullable<string>): Nullable<ScheduledTaskRunStatus> {
    return parseScheduledTaskRunStatus(raw)
  }

  private resolveTaskSpace(task: ScheduledTask): WorkspaceSpaceKind {
    return (
      task.space ??
      (task.browserUrl
        ? WorkspaceSpaceKind.Browser
        : task.workspaceRoot
          ? WorkspaceSpaceKind.Project
          : WorkspaceSpaceKind.System)
    )
  }

  private parseWorkspaceSpace(
    raw: Nullable<string>,
    workspaceRoot: Nullable<string>,
    browserUrl: Nullable<string>
  ): WorkspaceSpaceKind {
    return (
      parseOptionalWorkspaceSpaceKind(raw) ??
      (browserUrl
        ? WorkspaceSpaceKind.Browser
        : workspaceRoot
          ? WorkspaceSpaceKind.Project
          : WorkspaceSpaceKind.System)
    )
  }

  private parseProvider(raw: Nullable<string>): Nullable<ChatProviderId> {
    return (raw?.trim() || null) as Nullable<ChatProviderId>
  }

  private parseReasoningLevel(raw: Nullable<string>): Nullable<ReasoningLevel> {
    return parseOptionalReasoningLevel(raw) ?? null
  }

  private parsePromptFeatures(raw: Nullable<string>): ChatPromptFeatureId[] {
    if (!raw?.trim()) return []
    try {
      const parsed = JSON.parse(raw) as unknown
      if (!isArray(parsed)) return []
      const features = parsed.filter(
        (entry): entry is ChatPromptFeatureId => isString(entry) && !isBlank(entry.trim())
      )
      return normalizePromptFeatures(features)
    } catch (error) {
      log.warn('定时任务提示功能数据损坏，已按空列表恢复', {
        error: AppError.getMessage(error),
      })
      return []
    }
  }

  private parseExecutionModes(raw: Nullable<string>): ExecutionModeId[] {
    if (!raw?.trim()) return []
    try {
      const parsed = JSON.parse(raw) as unknown
      return isArray(parsed) ? normalizeExecutionModes(parsed) : []
    } catch (error) {
      log.warn('定时任务执行模式数据损坏，已按空列表恢复', {
        error: AppError.getMessage(error),
      })
      return []
    }
  }

  private parseAttachments(raw: Nullable<string>): ScheduledTaskAttachment[] {
    if (!raw?.trim()) return []
    try {
      const parsed = JSON.parse(raw) as unknown
      if (!isArray(parsed)) return []
      return parsed.flatMap((entry): ScheduledTaskAttachment[] => {
        if (!entry || !isObject(entry)) return []
        const record = entry as Record<string, unknown>
        const kind = record.kind === 'image' || record.kind === 'file' ? record.kind : null
        if (!kind) return []
        const id = isString(record.id) ? record.id : ''
        const name = isString(record.name) ? record.name : ''
        const mediaType = isString(record.mediaType) ? record.mediaType : ''
        const size = isFiniteNumber(record.size) ? record.size : 0
        if (isBlank(id) || isBlank(name)) return []

        return [
          {
            id,
            kind,
            name,
            mediaType: mediaType || 'application/octet-stream',
            size,
            path: optionalWhen(isString, record.path),
            lastModified: optionalWhen(isFiniteNumber, record.lastModified),
          },
        ]
      })
    } catch {
      // arch-guard:silent-catch-ok 持久化 JSON 损坏按空列表处理，修复交由下次写入覆盖
      return []
    }
  }

  private parseImageAttachments(raw: Nullable<string>): ScheduledTaskSerializedImageAttachment[] {
    if (!raw?.trim()) return []
    try {
      const parsed = JSON.parse(raw) as unknown
      if (!isArray(parsed)) return []
      return parsed.flatMap((entry): ScheduledTaskSerializedImageAttachment[] => {
        if (!entry || !isObject(entry)) return []
        const record = entry as Record<string, unknown>
        const id = isString(record.id) ? record.id : ''
        const filename = isString(record.filename) ? record.filename : ''
        const mediaType = isString(record.mediaType) ? record.mediaType : ''
        const data = isString(record.data) ? record.data : ''
        const size = isFiniteNumber(record.size) ? record.size : 0
        if (isBlank(id) || isBlank(filename) || isBlank(data)) return []

        return [
          {
            id,
            kind: 'image',
            filename,
            mediaType: mediaType || 'image/png',
            data,
            size,
          },
        ]
      })
    } catch {
      // arch-guard:silent-catch-ok 持久化 JSON 损坏按空列表处理，修复交由下次写入覆盖
      return []
    }
  }
}
