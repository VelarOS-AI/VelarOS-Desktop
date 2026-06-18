import type BetterSqlite3 from 'better-sqlite3'

import type {
  ScheduledTask,
  ScheduledTaskRun,
  ScheduledTaskRunStatus,
  ScheduledTaskSchedule,
} from '@velaros/core/types'

import { databaseManager } from '../storage/core/Database'

type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

interface ScheduledTaskRow {
  id: string
  name: string
  prompt: string
  schedule_json: string
  workspace_root: Nullable<string>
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

/**
 * 定时任务存储接口。服务层只依赖它，便于单测用内存假实现替换
 * （better-sqlite3 无法在 bun test 下加载）。
 */
export interface ScheduledTaskStore {
  listTasks(): ScheduledTask[]
  getTask(id: string): Nullable<ScheduledTask>
  upsertTask(task: ScheduledTask): void
  deleteTask(id: string): void
  recordRun(run: ScheduledTaskRun): void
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
    const row = this.db
      .prepare('SELECT * FROM scheduled_tasks WHERE id = ? LIMIT 1')
      .get(id) as ScheduledTaskRow | undefined
    return row ? this.mapTask(row) : null
  }

  public upsertTask(task: ScheduledTask): void {
    this.db
      .prepare(
        `INSERT INTO scheduled_tasks
           (id, name, prompt, schedule_json, workspace_root, enabled,
            next_run_at, last_run_at, last_run_status, created_at, updated_at)
         VALUES
           (@id, @name, @prompt, @schedule_json, @workspace_root, @enabled,
            @next_run_at, @last_run_at, @last_run_status, @created_at, @updated_at)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           prompt = excluded.prompt,
           schedule_json = excluded.schedule_json,
           workspace_root = excluded.workspace_root,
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
        workspace_root: task.workspaceRoot ?? null,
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

  public recordRun(run: ScheduledTaskRun): void {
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
    return {
      id: row.id,
      name: row.name,
      prompt: row.prompt,
      schedule: this.parseSchedule(row.schedule_json),
      workspaceRoot: row.workspace_root,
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
      detail: row.detail,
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
      // fall through
    }
    return { kind: 'daily', minuteOfDay: 9 * 60 }
  }

  private parseRunStatus(raw: Nullable<string>): Nullable<ScheduledTaskRunStatus> {
    return raw === 'success' || raw === 'failed' || raw === 'skipped' ? raw : null
  }
}
