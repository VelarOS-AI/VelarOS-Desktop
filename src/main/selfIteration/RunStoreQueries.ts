import type BetterSqlite3 from 'better-sqlite3'

import type { SelfIterationEventRecord, SelfIterationRunRecord } from '@shared/types'

import {
  mapSelfIterationEventRow,
  mapSelfIterationRunRow,
  type SelfIterationEventRow,
  type SelfIterationRunRow,
} from './RunStoreRecords'

type SQLiteDatabase = InstanceType<typeof BetterSqlite3>

interface UpdateSelfIterationRunRowInput {
  runId: string
  status: SelfIterationRunRecord['status']
  phase: SelfIterationRunRecord['phase']
  currentStep: string
  continuationBrief: string
  updatedAt: number
  completedAt: Nullable<number>
}

function insertSelfIterationRun(db: SQLiteDatabase, run: SelfIterationRunRecord): void {
  db.prepare(
    `
      INSERT INTO self_iteration_runs (
        id, session_id, workspace_root, objective, status, phase, current_step,
        continuation_brief, created_at, updated_at, completed_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, NULL
      )
    `
  ).run(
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
}

function selectSelfIterationRun(
  db: SQLiteDatabase,
  runId: string
): Nullable<SelfIterationRunRecord> {
  const row = db
    .prepare(
      `
      SELECT *
      FROM self_iteration_runs
      WHERE id = ?
    `
    )
    .get(runId) as SelfIterationRunRow | undefined

  return row ? mapSelfIterationRunRow(row) : null
}

function selectLatestSelfIterationRun(
  db: SQLiteDatabase,
  sessionId: string,
  workspaceRoot: string
): Nullable<SelfIterationRunRecord> {
  const row = db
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

  return row ? mapSelfIterationRunRow(row) : null
}

function selectLatestWorkspaceSelfIterationRun(
  db: SQLiteDatabase,
  workspaceRoot: string
): Nullable<SelfIterationRunRecord> {
  const row = db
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

  return row ? mapSelfIterationRunRow(row) : null
}

function listSelfIterationRuns(
  db: SQLiteDatabase,
  sessionId: string,
  workspaceRoot: string,
  limit: number
): SelfIterationRunRecord[] {
  const rows = db
    .prepare(
      `
      SELECT *
      FROM self_iteration_runs
      WHERE session_id = ? AND workspace_root = ?
      ORDER BY updated_at DESC, created_at DESC
      LIMIT ?
    `
    )
    .all(sessionId, workspaceRoot, limit) as SelfIterationRunRow[]

  return rows.map((row) => mapSelfIterationRunRow(row))
}

function listWorkspaceSelfIterationRuns(
  db: SQLiteDatabase,
  workspaceRoot: string,
  limit: number
): SelfIterationRunRecord[] {
  const rows = db
    .prepare(
      `
      SELECT *
      FROM self_iteration_runs
      WHERE workspace_root = ?
      ORDER BY updated_at DESC, created_at DESC
      LIMIT ?
    `
    )
    .all(workspaceRoot, limit) as SelfIterationRunRow[]

  return rows.map((row) => mapSelfIterationRunRow(row))
}

function insertSelfIterationEvent(db: SQLiteDatabase, event: SelfIterationEventRecord): void {
  db.prepare(
    `
        INSERT INTO self_iteration_events (
          id, run_id, kind, title, summary, payload_json, created_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?
        )
      `
  ).run(
    event.id,
    event.runId,
    event.kind,
    event.title,
    event.summary,
    JSON.stringify(event.payload),
    event.createdAt
  )
}

function listSelfIterationEvents(
  db: SQLiteDatabase,
  runId: string,
  limit: number
): SelfIterationEventRecord[] {
  const rows = db
    .prepare(
      `
      SELECT *
      FROM self_iteration_events
      WHERE run_id = ?
      ORDER BY created_at DESC
      LIMIT ?
    `
    )
    .all(runId, limit) as SelfIterationEventRow[]

  return rows.map((row) => mapSelfIterationEventRow(row))
}

function updateSelfIterationRun(db: SQLiteDatabase, input: UpdateSelfIterationRunRowInput): void {
  db.prepare(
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
  ).run(
    input.status,
    input.phase,
    input.currentStep,
    input.continuationBrief,
    input.updatedAt,
    input.completedAt,
    input.runId
  )
}

function touchSelfIterationRun(db: SQLiteDatabase, runId: string, updatedAt: number): void {
  db.prepare(
    `
      UPDATE self_iteration_runs
      SET updated_at = ?
      WHERE id = ?
    `
  ).run(updatedAt, runId)
}

export {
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
}
