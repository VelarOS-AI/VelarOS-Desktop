import {
  type BackgroundTaskProcessController,
  processIdentityStore,
} from '@mods/system/main/storage/process/ProcessIdentity'
import { isArray, isEmpty, isNumber, isObject, isPresent, Log, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type {
  SystemBackgroundTaskRecord,
  SystemBackgroundTaskStatus,
  SystemBackgroundTaskTerminateRequest,
  SystemBackgroundTaskTerminateResult,
  SystemCommandResult,
  SystemCommandScope,
} from '@velaros-ai/system'
import type BetterSqlite3 from 'better-sqlite3'
import { getManagedSystemProcess } from '@velaros-ai/system/execution'

import type {
  DesktopBackgroundTaskQueryOptions,
  SystemSessionBackgroundTasksTerminateRequest,
  SystemSessionBackgroundTasksTerminateResult,
} from '@velaros/ipc'
import type { SystemBackgroundTasksChangedEvent } from '@velaros/ipc'

import { databaseManager } from '../../platform/bootstrap/assembly/SharedResources'
import { commandOutputStore } from '../../platform/bootstrap/assembly/SharedResources'

const DEFAULT_LIST_LIMIT = 50
const MAX_LIST_LIMIT = 100
const MAX_RECENT_OUTPUT_BYTES = 4_000
const log = Log.tag('BackgroundTasks')

type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

/** SQLite 中 background_tasks 表的一行。 */
interface BackgroundTaskRow {
  id: string
  run_id: string
  session_id: Nullable<string>
  scope: SystemCommandScope
  command: string
  cwd: string
  pid: number
  process_started_at: Nullable<string>
  log_path: Nullable<string>
  ports_json: string
  reason: Nullable<string>
  terminate_command: Nullable<string>
  force_terminate_command: Nullable<string>
  fallback_terminate_command: Nullable<string>
  requested: number
  auto_started: number
  output_preview: string
  started_at: number
  updated_at: number
}

interface SelectedBackgroundTaskRow {
  row: BackgroundTaskRow
  status?: SystemBackgroundTaskStatus
}

interface BackgroundTasksOptions {
  databaseProvider?: () => SQLiteDatabase
  processController?: Partial<BackgroundTaskProcessController>
}

type BackgroundTasksChangeListener = (event: SystemBackgroundTasksChangedEvent) => void

/**
 * 系统后台任务存储。
 *
 * 前台命令只存在于命令流水表；后台命令还需要保留 pid、日志路径和终止命令，
 * 方便 UI 随时展示当前任务状态和最近输出。
 */
interface BackgroundCompletionRow {
  exit_code: Nullable<number>
  signal: Nullable<string>
  finished_at: number
  cleanup_incomplete: number
  spawn_error: Nullable<string>
}

class BackgroundTasks {
  private readonly completionSchemas = new WeakMap<object, boolean>()
  private readonly databaseProvider: () => SQLiteDatabase
  private readonly processController: BackgroundTaskProcessController
  private readonly changeListeners = new Set<BackgroundTasksChangeListener>()

  constructor(options: BackgroundTasksOptions = {}) {
    this.databaseProvider = options.databaseProvider ?? (() => databaseManager.getInstance())
    this.processController = {
      captureProcessStartedAt:
        options.processController?.captureProcessStartedAt ??
        ((pid) => processIdentityStore.captureProcessStartedAt(pid)),
      resolveStatus:
        options.processController?.resolveStatus ??
        ((pid, expectedStartedAt) => processIdentityStore.resolveStatus(pid, expectedStartedAt)),
      terminate:
        options.processController?.terminate ??
        ((pid, signal, identity) => processIdentityStore.terminate(pid, signal, identity)),
    }
  }

  /** 延迟获取数据库实例，避免模块加载顺序影响初始化。 */
  private get db(): SQLiteDatabase {
    return this.databaseProvider()
  }

  /** 记录一次成功启动的后台命令。 */
  public recordBackgroundTask(input: {
    runId: string
    scope: SystemCommandScope
    startedAt: number
    result: SystemCommandResult
  }): void {
    const processInfo = input.result.backgroundProcess
    if (!processInfo?.pid) return

    // runId 同时作为任务 id，便于和 command_runs 表互相跳转。
    this.db
      .prepare(
        `
      INSERT INTO background_tasks (
        id, run_id, session_id, scope, command, cwd, pid, process_started_at,
        log_path, ports_json, reason,
        terminate_command, force_terminate_command, fallback_terminate_command,
        requested, auto_started, output_preview, started_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?, ?
      )
      ON CONFLICT(id) DO UPDATE SET
        run_id = excluded.run_id,
        session_id = excluded.session_id,
        scope = excluded.scope,
        command = excluded.command,
        cwd = excluded.cwd,
        pid = excluded.pid,
        process_started_at = excluded.process_started_at,
        log_path = excluded.log_path,
        ports_json = excluded.ports_json,
        reason = excluded.reason,
        terminate_command = excluded.terminate_command,
        force_terminate_command = excluded.force_terminate_command,
        fallback_terminate_command = excluded.fallback_terminate_command,
        requested = excluded.requested,
        auto_started = excluded.auto_started,
        output_preview = excluded.output_preview,
        started_at = excluded.started_at,
        updated_at = excluded.updated_at
    `
      )
      .run(
        input.runId,
        input.runId,
        toNullable(processInfo.sessionId),
        input.scope,
        input.result.command,
        input.result.cwd,
        processInfo.pid,
        toNullable(getManagedSystemProcess(processInfo.pid)?.identity),
        processInfo.logPath,
        JSON.stringify(processInfo.ports ?? []),
        processInfo.reason,
        processInfo.terminateCommand,
        processInfo.forceTerminateCommand,
        processInfo.fallbackTerminateCommand,
        processInfo.requested ? 1 : 0,
        processInfo.autoStarted ? 1 : 0,
        this.buildOutputPreview(input.result),
        input.startedAt,
        Date.now()
      )

    const owned = getManagedSystemProcess(processInfo.pid)
    if (owned)
      void owned.completion
        .then((completion) => {
          if (!this.ensureCompletionSchema()) return
          const finishedAt = Date.now()
          this.db
            .prepare(
              `INSERT OR REPLACE INTO background_task_completions
        (task_id, exit_code, signal, finished_at, cleanup_incomplete, spawn_error)
        VALUES (?, ?, ?, ?, ?, ?)`
            )
            .run(
              input.runId,
              completion.exitCode,
              completion.signal,
              finishedAt,
              completion.cleanupIncomplete ? 1 : 0,
              toNullable(completion.spawnError?.message)
            )
          const success =
            completion.exitCode === 0 &&
            !completion.aborted &&
            !completion.timedOut &&
            !completion.cleanupIncomplete &&
            !completion.spawnError
          this.db
            .prepare(
              `UPDATE command_runs SET finished_at = ?, duration_ms = ?, exit_code = ?, signal = ?,
        timed_out = ?, success = ?, verification_status = ? WHERE id = ?`
            )
            .run(
              finishedAt,
              finishedAt - input.startedAt,
              completion.exitCode,
              completion.signal,
              completion.timedOut ? 1 : 0,
              success ? 1 : 0,
              completion.aborted
                ? 'aborted'
                : completion.timedOut
                  ? 'timed-out'
                  : success
                    ? 'passed'
                    : 'failed',
              input.runId
            )
          this.publishChange({
            changeKind: 'terminated',
            sessionId: toNullable(processInfo.sessionId),
            taskIds: [input.runId],
          })
        })
        .catch((error) => log.warn('后台任务完成记录保存失败', error))

    this.publishChange({
      changeKind: 'recorded',
      sessionId: toNullable(processInfo.sessionId),
      taskIds: [input.runId],
    })
  }

  public subscribeChanges(listener: BackgroundTasksChangeListener): () => void {
    this.changeListeners.add(listener)
    return () => {
      this.changeListeners.delete(listener)
    }
  }

  /**
   * 列出最近后台任务。
   *
   * filter 与 onlyRunning 都必须先于结果上限执行。整个 keyset 扫描放在同一个 SQLite
   * 只读快照里，避免并发插入或删除让页边界漂移；相同 started_at 再按 id 稳定排序。
   */
  public async listBackgroundTasks(
    options: DesktopBackgroundTaskQueryOptions = {}
  ): Promise<SystemBackgroundTaskRecord[]> {
    const limit = this.normalizeLimit(options.limit)
    const normalizedFilter = options.filter?.trim().toLowerCase() || null
    const whereParts: string[] = []
    const params: Array<string | number> = []
    const sessionIds = this.normalizeSessionIds(options.sessionIds)

    if (options.sessionIds && isEmpty(sessionIds)) return []

    if (options.onlyRunning && this.ensureCompletionSchema()) {
      whereParts.push(
        'NOT EXISTS (SELECT 1 FROM background_task_completions WHERE task_id = background_tasks.id)'
      )
    }

    if (options.sessionId) {
      whereParts.push('session_id = ?')
      params.push(options.sessionId)
    }

    if (options.taskId) {
      whereParts.push('id = ?')
      params.push(options.taskId)
    }

    if (!isEmpty(sessionIds)) {
      whereParts.push(`session_id IN (${sessionIds.map(() => '?').join(', ')})`)
      params.push(...sessionIds)
    }

    const database = this.db
    const whereClause = !isEmpty(whereParts) ? `WHERE ${whereParts.join(' AND ')}` : ''
    const cursorWhereParts = [...whereParts, '(started_at < ? OR (started_at = ? AND id < ?))']
    const cursorWhereClause = `WHERE ${cursorWhereParts.join(' AND ')}`
    const firstPageStatement = database.prepare(
      `
        SELECT *
        FROM background_tasks
        ${whereClause}
        ORDER BY started_at DESC, id DESC
        LIMIT ?
      `
    )
    const nextPageStatement = database.prepare(
      `
        SELECT *
        FROM background_tasks
        ${cursorWhereClause}
        ORDER BY started_at DESC, id DESC
        LIMIT ?
      `
    )

    const selectRows = database.transaction((): SelectedBackgroundTaskRow[] => {
      const selected: SelectedBackgroundTaskRow[] = []
      let cursor: Nullable<Pick<BackgroundTaskRow, 'id' | 'started_at'>> = null

      while (options.onlyRunning || selected.length < limit) {
        const rows = (
          cursor
            ? nextPageStatement.all(
                ...params,
                cursor.started_at,
                cursor.started_at,
                cursor.id,
                MAX_LIST_LIMIT
              )
            : firstPageStatement.all(...params, MAX_LIST_LIMIT)
        ) as BackgroundTaskRow[]
        if (isEmpty(rows)) break

        for (const row of rows) {
          if (normalizedFilter && !row.command.toLowerCase().includes(normalizedFilter)) continue

          selected.push({ row })
          if (!options.onlyRunning && selected.length >= limit) break
        }

        if ((!options.onlyRunning && selected.length >= limit) || rows.length < MAX_LIST_LIMIT)
          break
        const lastRow = rows.at(-1)
        if (!lastRow) break
        cursor = { id: lastRow.id, started_at: lastRow.started_at }
      }

      return selected
    })

    const selected: SelectedBackgroundTaskRow[] = []
    for (const { row } of selectRows()) {
      const status = await this.resolveStatus(row)
      if (options.onlyRunning && status !== 'running') continue
      selected.push({ row, status })
      if (selected.length >= limit) break
    }
    return Promise.all(selected.map(({ row, status }) => this.mapBackgroundTaskRow(row, status)))
  }

  /** 终止单个受管后台任务。 */
  public async terminateBackgroundTask(
    request: SystemBackgroundTaskTerminateRequest
  ): Promise<SystemBackgroundTaskTerminateResult> {
    const taskId = request.taskId.trim()
    if (!taskId) {
      throw new AppError('VALIDATION', '后台任务 id 不能为空。')
    }

    const row = this.db.prepare('SELECT * FROM background_tasks WHERE id = ?').get(taskId) as
      BackgroundTaskRow | undefined

    if (!row) {
      throw new AppError('NOT_FOUND', `未找到后台任务：${taskId}`)
    }

    if (request.sessionId && row.session_id !== request.sessionId) {
      throw new AppError('PERMISSION', '后台任务不属于当前会话。', undefined, {
        taskId,
        sessionId: request.sessionId,
        ownerSessionId: row.session_id,
      })
    }

    const statusBefore = await this.resolveStatus(row)
    const signal = request.force ? 'SIGKILL' : 'SIGTERM'
    let terminated = false
    let message =
      statusBefore === 'running'
        ? '后台进程已确认退出。'
        : statusBefore === 'unknown'
          ? '后台进程身份不可确认，未执行终止。'
          : '后台进程已经不在运行。'

    if (statusBefore === 'running') {
      try {
        await this.processController.terminate(row.pid, signal, row.process_started_at)
        terminated = true
      } catch (error) {
        if (this.isProcessMissingError(error)) {
          message = '后台进程已经退出。'
        } else {
          throw new AppError('PLATFORM', '终止后台进程失败。', error, {
            taskId,
            pid: row.pid,
            signal,
          })
        }
      }
    }

    this.db
      .prepare('UPDATE background_tasks SET updated_at = ? WHERE id = ?')
      .run(Date.now(), row.id)

    const statusAfter = await this.resolveStatus(row)
    this.publishChange({
      changeKind: 'terminated',
      sessionId: row.session_id,
      taskIds: [row.id],
    })

    return {
      taskId: row.id,
      sessionId: row.session_id,
      pid: row.pid,
      signal,
      statusBefore,
      statusAfter,
      terminated,
      message,
    }
  }

  /** 终止某个会话下所有仍在运行的受管后台任务。 */
  public async terminateSessionBackgroundTasks(
    request: SystemSessionBackgroundTasksTerminateRequest
  ): Promise<SystemSessionBackgroundTasksTerminateResult> {
    const sessionId = request.sessionId.trim()
    if (!sessionId) {
      throw new AppError('VALIDATION', '会话 id 不能为空。')
    }

    const results: SystemBackgroundTaskTerminateResult[] = []
    const attempted = new Set<string>()
    while (true) {
      const tasks = (
        await this.listBackgroundTasks({ sessionId, onlyRunning: true, limit: MAX_LIST_LIMIT })
      ).filter((task) => !attempted.has(task.id))
      if (isEmpty(tasks)) break
      for (const task of tasks) attempted.add(task.id)
      results.push(
        ...(await Promise.all(
          tasks.map((task) =>
            this.terminateBackgroundTask({
              taskId: task.id,
              sessionId,
              force: request.force,
            })
          )
        ))
      )
    }

    return {
      sessionId,
      requestedCount: attempted.size,
      terminatedCount: results.filter((result) => result.terminated).length,
      results,
    }
  }

  /** 把数据库行转换成领域记录，并补充实时状态和最近输出。 */
  private async mapBackgroundTaskRow(
    row: BackgroundTaskRow,
    resolvedStatus?: SystemBackgroundTaskStatus
  ): Promise<SystemBackgroundTaskRecord> {
    const recentOutput = await this.readRecentOutput(row.log_path, row.output_preview)

    return {
      id: row.id,
      runId: row.run_id,
      sessionId: row.session_id,
      scope: row.scope,
      command: row.command,
      cwd: row.cwd,
      pid: row.pid,
      logPath: row.log_path,
      ports: this.parsePorts(row.ports_json),
      reason: row.reason,
      terminateCommand: row.terminate_command,
      forceTerminateCommand: row.force_terminate_command,
      fallbackTerminateCommand: row.fallback_terminate_command,
      requested: row.requested === 1,
      autoStarted: row.auto_started === 1,
      startedAt: row.started_at,
      updatedAt: row.updated_at,
      status: resolvedStatus ?? (await this.resolveStatus(row)),
      ...this.completionFields(row),
      recentOutput,
    }
  }

  /**
   * 解析后台任务真实运行态。
   * 新任务会记录 process_started_at，因此 pid 被系统复用时不会被当成原任务。
   * 缺少身份或当前宿主已丢失受管句柄时返回 unknown，禁止仅凭 PID 自动终止。
   */
  private async resolveStatus(
    row: Pick<BackgroundTaskRow, 'id' | 'pid' | 'process_started_at'>
  ): Promise<SystemBackgroundTaskStatus> {
    const completion = this.readCompletion(row.id)
    if (completion) return completion.cleanup_incomplete ? 'unknown' : 'exited'
    return this.processController.resolveStatus(row.pid, row.process_started_at)
  }

  private ensureCompletionSchema(): boolean {
    const db = this.db
    const existing = this.completionSchemas.get(db)
    if (isPresent(existing)) return existing
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS background_task_completions (
        task_id TEXT PRIMARY KEY, exit_code INTEGER, signal TEXT, finished_at INTEGER NOT NULL,
        cleanup_incomplete INTEGER NOT NULL DEFAULT 0, spawn_error TEXT
      )`)
      this.completionSchemas.set(db, true)
      return true
    } catch (error) {
      this.completionSchemas.set(db, false)
      log.warn('后台任务完成记录存储不可用', error)
      return false
    }
  }

  private readCompletion(taskId: string): Nullable<BackgroundCompletionRow> {
    if (!this.ensureCompletionSchema()) return null
    return toNullable(
      this.db
        .prepare('SELECT * FROM background_task_completions WHERE task_id = ?')
        .get(taskId) as LooseOptional<BackgroundCompletionRow>
    )
  }

  private completionFields(row: BackgroundTaskRow) {
    const stored = this.readCompletion(row.id)
    if (stored)
      return {
        exitCode: stored.exit_code,
        signal: stored.signal,
        finishedAt: stored.finished_at,
        cleanupIncomplete: !!stored.cleanup_incomplete,
      }
    const owned = getManagedSystemProcess(row.pid)
    if (owned?.identity !== row.process_started_at || !owned.result) return {}
    return {
      exitCode: owned.result.exitCode,
      signal: owned.result.signal,
      cleanupIncomplete: owned.result.cleanupIncomplete,
    }
  }

  private isProcessMissingError(error: unknown): boolean {
    return isObject(error) && String((error as { code?: unknown }).code) === 'ESRCH'
  }

  /**
   * 读取后台日志尾部。
   *
   * logPath 不存在或读取失败时，回退到命令结束时保存的 outputPreview。
   */
  private async readRecentOutput(
    logPath: Nullable<string>,
    fallbackOutput: string
  ): Promise<Nullable<string>> {
    if (!logPath) return fallbackOutput.trim() || null

    return (
      (await commandOutputStore.readTail(logPath, MAX_RECENT_OUTPUT_BYTES)) || fallbackOutput.trim() || null
    )
  }

  /** 创建数据库里的短输出预览，优先保存 stderr。 */
  private buildOutputPreview(result: SystemCommandResult): string {
    const stderr = result.stderr.trim()
    if (stderr) return stderr.slice(0, MAX_RECENT_OUTPUT_BYTES)

    return result.stdout.trim().slice(0, MAX_RECENT_OUTPUT_BYTES)
  }

  /** 解析后台任务关联端口列表，脏数据返回空数组。 */
  private parsePorts(value: string): number[] {
    try {
      const parsed = JSON.parse(value)
      return isArray(parsed)
        ? parsed.filter(
            (item: any): item is number => isNumber(item) && Number.isInteger(item) && item > 0
          )
        : []
    } catch (error) {
      log.debug('解析后台任务端口失败', { error })
      return []
    }
  }

  /** 限制后台任务列表长度。 */
  private normalizeLimit(limit?: number): number {
    return Math.max(1, Math.min(limit ?? DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT))
  }

  private normalizeSessionIds(sessionIds?: string[]): string[] {
    if (!sessionIds) return []

    return [...new Set(sessionIds.map((sessionId) => sessionId.trim()).filter(Boolean))]
  }

  private publishChange(
    input: Omit<SystemBackgroundTasksChangedEvent, 'kind' | 'changedAt'>
  ): void {
    if (this.changeListeners.size === 0) return

    const event: SystemBackgroundTasksChangedEvent = {
      kind: 'velaros.systemBackgroundTasksChanged',
      changedAt: Date.now(),
      ...input,
    }

    for (const listener of this.changeListeners) {
      try {
        listener(event)
      } catch (error) {
        log.warn('failed to publish background task change event', error)
      }
    }
  }
}

export const systemBackgroundTaskStore = new BackgroundTasks()
export { BackgroundTasks }
