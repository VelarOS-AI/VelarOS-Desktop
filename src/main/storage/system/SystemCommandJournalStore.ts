import BetterSqlite3 from 'better-sqlite3'
import type {
  SystemCommandResult,
  SystemCommandRunQueryOptions,
  SystemCommandRunRecord,
  SystemCommandScope,
  SystemCommandRunStatus,
} from '@shared/types'
import { databaseManager } from '../core/Database'
import { Singleton } from '../core/Singleton'

const DEFAULT_LIST_LIMIT = 20
const MAX_LIST_LIMIT = 100
const MAX_OUTPUT_PREVIEW_CHARS = 4_000

type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

interface CommandRunRow {
  id: string
  scope: SystemCommandScope
  command: string
  cwd: string
  started_at: number
  finished_at: number | null
  duration_ms: number | null
  exit_code: number | null
  signal: string | null
  timed_out: number
  success: number
  background: number
  pid: number | null
  log_path: string | null
  stdout_preview: string
  stderr_preview: string
  truncated: number
  verification_kind: SystemCommandResult['verification']['kind']
  verification_status: SystemCommandResult['verification']['status']
  verification_issues_json: string
}

class SystemCommandJournalStore extends Singleton {
  constructor() {
    super()
  }

  private get db(): SQLiteDatabase {
    return databaseManager.getInstance()
  }

  recordCommandStart(input: {
    id: string
    scope: SystemCommandScope
    command: string
    cwd: string
    startedAt: number
    background: boolean
  }): void {
    this.db
      .prepare(
        `
      INSERT INTO command_runs (
        id, scope, command, cwd, started_at, finished_at, duration_ms,
        exit_code, signal, timed_out, success, background, pid, log_path,
        stdout_preview, stderr_preview, truncated,
        verification_kind, verification_status, verification_issues_json
      ) VALUES (
        ?, ?, ?, ?, ?, NULL, NULL,
        NULL, NULL, 0, 0, ?, NULL, NULL,
        '', '', 0,
        'unknown', 'unknown', '[]'
      )
    `
      )
      .run(
        input.id,
        input.scope,
        input.command,
        input.cwd,
        input.startedAt,
        input.background ? 1 : 0
      )
  }

  completeCommandRun(runId: string, result: SystemCommandResult): void {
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
        pid = ?,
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
        Date.now(),
        result.durationMs,
        result.exitCode,
        result.signal,
        result.timedOut ? 1 : 0,
        result.success ? 1 : 0,
        result.backgroundProcess?.pid ?? null,
        result.backgroundProcess?.logPath ?? result.logPath ?? null,
        this.truncatePreview(result.stdout),
        this.truncatePreview(result.stderr),
        result.truncated ? 1 : 0,
        result.verification.kind,
        result.verification.status,
        JSON.stringify(result.verification.issues ?? []),
        runId
      )
  }

  listCommandRuns(options: SystemCommandRunQueryOptions = {}): SystemCommandRunRecord[] {
    const whereParts: string[] = []
    const params: Array<number | string> = []

    if (options.scope) {
      whereParts.push('scope = ?')
      params.push(options.scope)
    }

    if (options.onlyFailed) {
      whereParts.push('(success = 0 OR timed_out = 1)')
    }

    if (typeof options.background === 'boolean') {
      whereParts.push('background = ?')
      params.push(options.background ? 1 : 0)
    }

    const whereClause = whereParts.length ? `WHERE ${whereParts.join(' AND ')}` : ''
    const limit = this.normalizeLimit(options.limit)
    const rows = this.db
      .prepare(
        `
      SELECT *
      FROM command_runs
      ${whereClause}
      ORDER BY started_at DESC
      LIMIT ?
    `
      )
      .all(...params, limit) as unknown as CommandRunRow[]

    return rows.map((row) => this.mapCommandRunRow(row))
  }

  private mapCommandRunRow(row: CommandRunRow): SystemCommandRunRecord {
    return {
      id: row.id,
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

  private resolveStatus(row: CommandRunRow): SystemCommandRunStatus {
    if (row.finished_at == null) {
      return 'running'
    }

    if (row.timed_out === 1) {
      return 'timed-out'
    }

    return row.success === 1 ? 'passed' : 'failed'
  }

  private parseIssues(value: string): string[] {
    try {
      const parsed = JSON.parse(value)
      return Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === 'string')
        : []
    } catch {
      return []
    }
  }

  private truncatePreview(value: string): string {
    if (value.length <= MAX_OUTPUT_PREVIEW_CHARS) {
      return value
    }

    return value.slice(0, MAX_OUTPUT_PREVIEW_CHARS)
  }

  private normalizeLimit(limit?: number): number {
    return Math.max(1, Math.min(limit ?? DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT))
  }
}

export const systemCommandJournalStore = new SystemCommandJournalStore()
export type { SystemCommandJournalStore }
