import { isArray, isBoolean, isEmpty, isPresent, isString, Log, toNullable } from '@velaros-ai/core'
import type {
  SystemCommandResult,
  SystemCommandRunQueryOptions,
  SystemCommandRunRecord,
  SystemCommandRunStatus,
  SystemCommandScope,
} from '@velaros-ai/system'
import type BetterSqlite3 from 'better-sqlite3'

import { databaseManager } from '../../storage/core/Database'
import { Singleton } from '../../storage/core/Singleton'
import { parseCommandExecutionMetadata } from './CommandExecutionMetadata'

const DEFAULT_LIST_LIMIT = 20
const MAX_LIST_LIMIT = 100
const MAX_OUTPUT_PREVIEW_CHARS = 4_000
const log = Log.tag('CommandJournal')

type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

/** SQLite 中 command_runs 表的一行。 */
interface CommandRunRow {
  metadata_json?: string
  id: string
  session_id: Nullable<string>
  scope: SystemCommandScope
  command: string
  cwd: string
  started_at: number
  finished_at: Nullable<number>
  duration_ms: Nullable<number>
  exit_code: Nullable<number>
  signal: Nullable<string>
  timed_out: number
  success: number
  background: number
  pid: Nullable<number>
  log_path: Nullable<string>
  stdout_preview: string
  stderr_preview: string
  truncated: number
  verification_kind: SystemCommandResult['verification']['kind']
  verification_status: SystemCommandResult['verification']['status']
  verification_issues_json: string
}

/**
 * 系统命令流水存储。
 *
 * CommandRunner 和 SystemCommands 都会写这里，scope 用于区分命令来源；
 * 记录包含开始、结束、输出预览、验证摘要和后台 pid。
 */
class CommandJournal extends Singleton {
  constructor() {
    super()
  }

  /** 延迟获取数据库实例。 */
  private get db(): SQLiteDatabase {
    return databaseManager.getInstance()
  }

  /** 命令启动时插入一条 running 记录。 */
  public recordCommandStart(input: {
    id: string
    scope: SystemCommandScope
    command: string
    cwd: string
    startedAt: number
    background: boolean
    sessionId?: string
  }): void {
    this.db
      .prepare(
        `
      INSERT INTO command_runs (
        id, session_id, scope, command, cwd, started_at, finished_at, duration_ms,
        exit_code, signal, timed_out, success, background, pid, log_path,
        stdout_preview, stderr_preview, truncated,
        verification_kind, verification_status, verification_issues_json
      ) VALUES (
        ?, ?, ?, ?, ?, ?, NULL, NULL,
        NULL, NULL, 0, 0, ?, NULL, NULL,
        '', '', 0,
        'unknown', 'unknown', '[]'
      )
    `
      )
      .run(
        input.id,
        toNullable(input.sessionId?.trim()),
        input.scope,
        input.command,
        input.cwd,
        input.startedAt,
        input.background ? 1 : 0
      )
  }

  /** 命令结束后更新 exitCode、耗时、输出预览和验证摘要。 */
  public completeCommandRun(runId: string, result: SystemCommandResult): void {
    const startingBackground =
      !!result.backgroundProcess && !isPresent(result.exitCode) && result.success
    this.db
      .prepare(
        `
      UPDATE command_runs
      SET
        finished_at = ?,
        duration_ms = ?,
        exit_code = ?,
        signal = ?,
        timed_out = ?,
        success = ?,
        pid = COALESCE(?, pid),
        log_path = ?,
        stdout_preview = ?,
        stderr_preview = ?,
        truncated = ?,
        verification_kind = ?,
        verification_status = ?,
        verification_issues_json = ?
      WHERE id = ?
    `
      )
      .run(
        startingBackground ? null : Date.now(),
        result.durationMs,
        result.exitCode,
        result.signal,
        result.timedOut ? 1 : 0,
        result.success && !startingBackground ? 1 : 0,
        toNullable(result.backgroundProcess?.pid),
        toNullable(result.backgroundProcess?.logPath ?? result.logPath),
        this.truncatePreview(result.stdout),
        this.truncatePreview(result.stderr),
        result.truncated ||
          result.stdout.length > MAX_OUTPUT_PREVIEW_CHARS ||
          result.stderr.length > MAX_OUTPUT_PREVIEW_CHARS
          ? 1
          : 0,
        result.verification.kind,
        result.verification.status,
        JSON.stringify(result.verification.issues ?? []),
        runId
      )
    this.db
      .prepare(
        `
      INSERT INTO command_execution_details (run_id, metadata_json) VALUES (?, ?)
      ON CONFLICT(run_id) DO UPDATE SET metadata_json = excluded.metadata_json
    `
      )
      .run(
        runId,
        JSON.stringify({
          capture: result.capture,
          aborted: result.aborted,
          cleanupIncomplete: result.cleanupIncomplete,
          ownership: result.ownership,
          confinement: result.confinement,
        })
      )
  }

  /**
   * 查询命令流水。
   *
   * 支持按 scope、失败状态、是否后台过滤，默认按开始时间倒序返回。
   */
  public listCommandRuns(options: SystemCommandRunQueryOptions = {}): SystemCommandRunRecord[] {
    const whereParts: string[] = []
    const params: Array<number | string> = []

    if (options.scope) {
      whereParts.push('scope = ?')
      params.push(options.scope)
    }

    if (options.sessionId) {
      whereParts.push('session_id = ?')
      params.push(options.sessionId)
    }

    if (options.onlyFailed) {
      whereParts.push('(success = 0 OR timed_out = 1)')
    }

    if (isBoolean(options.background)) {
      whereParts.push('background = ?')
      params.push(options.background ? 1 : 0)
    }

    const whereClause = !isEmpty(whereParts) ? `WHERE ${whereParts.join(' AND ')}` : ''
    const limit = this.normalizeLimit(options.limit)
    const rows = this.db
      .prepare(
        `
      SELECT command_runs.*, command_execution_details.metadata_json
      FROM command_runs
      LEFT JOIN command_execution_details ON command_execution_details.run_id = command_runs.id
      ${whereClause}
      ORDER BY started_at DESC
      LIMIT ?
    `
      )
      .all(...params, limit) as CommandRunRow[]

    return rows.map((row) => this.mapCommandRunRow(row))
  }

  /** 把数据库行转换成前端/诊断使用的命令记录。 */
  private mapCommandRunRow(row: CommandRunRow): SystemCommandRunRecord {
    return {
      ...parseCommandExecutionMetadata(row.metadata_json),
      id: row.id,
      sessionId: row.session_id,
      scope: row.scope,
      command: row.command,
      cwd: row.cwd,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      durationMs: row.duration_ms,
      exitCode: row.exit_code,
      signal: row.signal,
      timedOut: row.timed_out === 1,
      success: row.success === 1,
      background: row.background === 1,
      pid: row.pid,
      logPath: row.log_path,
      stdoutPreview: row.stdout_preview,
      stderrPreview: row.stderr_preview,
      truncated: row.truncated === 1,
      status: this.resolveStatus(row),
      verification: {
        kind: row.verification_kind,
        status: row.verification_status,
        issues: this.parseIssues(row.verification_issues_json),
      },
    }
  }

  /** 根据 finished/timedOut/success 推导命令状态。 */
  private resolveStatus(row: CommandRunRow): SystemCommandRunStatus {
    if (!isPresent(row.finished_at)) return 'running'

    if (row.timed_out === 1) return 'timed-out'

    return row.success === 1 ? 'passed' : 'failed'
  }

  /** 解析验证问题列表，异常数据按空数组处理。 */
  private parseIssues(value: string): string[] {
    try {
      const parsed = JSON.parse(value)
      return isArray(parsed) ? parsed.filter((item): item is string => isString(item)) : []
    } catch (error) {
      log.debug('解析命令验证问题列表失败，按空列表处理', {
        error: String(error),
      })
      return []
    }
  }

  /** 输出预览只保留前 4000 字符，完整输出依赖 logPath。 */
  private truncatePreview(value: string): string {
    if (value.length <= MAX_OUTPUT_PREVIEW_CHARS) return value

    const boundary = value.charCodeAt(MAX_OUTPUT_PREVIEW_CHARS - 1)
    const next = value.charCodeAt(MAX_OUTPUT_PREVIEW_CHARS)
    const end =
      boundary >= 0xd800 && boundary <= 0xdbff && next >= 0xdc00 && next <= 0xdfff
        ? MAX_OUTPUT_PREVIEW_CHARS - 1
        : MAX_OUTPUT_PREVIEW_CHARS
    return value.slice(0, end)
  }

  /** 限制查询数量。 */
  private normalizeLimit(limit?: number): number {
    return Math.max(1, Math.min(limit ?? DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT))
  }
}

export const systemCommandJournalStore = new CommandJournal()
export type { CommandJournal }
