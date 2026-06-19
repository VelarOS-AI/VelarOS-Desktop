/**
 * @test-meta
 * title: 后台任务存储
 * summary: Main · System：后台任务必须用 pid + 进程启动时间识别真实进程，避免 pid 复用误判和误杀。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { SystemCommandResult } from '@velaros/core/types'

import { StorageMigrations } from '../../../main/storage/migrations'
import { BackgroundTasks } from '../../../main/system/storage/commands/BackgroundTasks'
import { ProcessIdentityStore } from '../../../main/system/storage/process/ProcessIdentity'

interface SQLiteStatement {
  run: (...params: any[]) => unknown
  get: (...params: any[]) => unknown
}

interface SQLiteDatabase {
  exec: (sql: string) => void
  prepare: (sql: string) => SQLiteStatement
  close: () => void
}

type SqliteDatabaseConstructor = new (filename: string) => SQLiteDatabase

const ORIGINAL_PROCESS_START = 'Mon Jun  1 10:00:00 2026'
const REUSED_PROCESS_START = 'Mon Jun  1 10:05:00 2026'

async function loadSqliteDatabase(): Promise<SqliteDatabaseConstructor> {
  const runtimeModuleSpecifier = 'bun:sqlite'
  const sqlite = (await import(runtimeModuleSpecifier)) as unknown as {
    Database: SqliteDatabaseConstructor
  }
  return sqlite.Database
}

async function createMigratedDatabase(): Promise<SQLiteDatabase> {
  const Database = await loadSqliteDatabase()
  const db = new Database(':memory:')
  db.exec(`
    CREATE TABLE command_runs (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      command TEXT NOT NULL,
      cwd TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      success INTEGER NOT NULL DEFAULT 0,
      background INTEGER NOT NULL DEFAULT 0
    ) STRICT;

    CREATE TABLE background_tasks (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL UNIQUE,
      session_id TEXT,
      scope TEXT NOT NULL,
      command TEXT NOT NULL,
      cwd TEXT NOT NULL,
      pid INTEGER NOT NULL,
      process_started_at TEXT,
      log_path TEXT,
      ports_json TEXT NOT NULL DEFAULT '[]',
      reason TEXT,
      terminate_command TEXT,
      force_terminate_command TEXT,
      fallback_terminate_command TEXT,
      requested INTEGER NOT NULL DEFAULT 1,
      auto_started INTEGER NOT NULL DEFAULT 0,
      output_preview TEXT NOT NULL DEFAULT '',
      started_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    ) STRICT;
  `)
  return db
}

function insertCommandRun(db: SQLiteDatabase, runId: string): void {
  db.prepare(
    `
    INSERT INTO command_runs (
      id, scope, command, cwd, started_at, success, background
    ) VALUES (
      ?, 'system', 'bun run dev', '/project', ?, 1, 1
    )
  `
  ).run(runId, Date.now())
}

function createBackgroundResult(
  runId: string,
  pid: number,
  sessionId = 'session-a'
): SystemCommandResult {
  return {
    command: 'bun run dev',
    cwd: '/project',
    exitCode: 0,
    signal: null,
    stdout: '',
    stderr: '',
    durationMs: 12,
    timedOut: false,
    aborted: false,
    truncated: false,
    success: true,
    backgroundProcess: {
      taskId: runId,
      sessionId,
      pid,
      logPath: null,
      ports: [],
      reason: null,
      terminateCommand: `kill -TERM ${pid}`,
      forceTerminateCommand: `kill -KILL ${pid}`,
      fallbackTerminateCommand: null,
      requested: true,
      autoStarted: false,
    },
    verification: {
      kind: 'unknown',
      status: 'unknown',
      issues: [],
    },
    systemToolSuggestion: null,
  }
}

test('StorageMigrations includes the background task process identity migration', () => {
  const migration = StorageMigrations.find((entry) => entry.version === 4)

  assert.equal(migration?.name, 'background_task_process_identity')
  assert.match(migration?.upSql ?? '', /process_started_at/u)
  assert.match(migration?.upSql ?? '', /idx_background_tasks_pid_process_started_at/u)
})

test('BackgroundTasks stores process identity and does not treat a reused pid as running', async () => {
  const db = await createMigratedDatabase()
  let currentProcessStart = ORIGINAL_PROCESS_START
  const store = new BackgroundTasks({
    databaseProvider: () => db as any,
    processController: {
      captureProcessStartedAt: () => currentProcessStart,
      resolveStatus: (_pid, expectedStartedAt) =>
        expectedStartedAt === currentProcessStart ? 'running' : 'exited',
    },
  })

  try {
    insertCommandRun(db, 'run-identity')
    store.recordBackgroundTask({
      runId: 'run-identity',
      scope: 'system',
      startedAt: Date.now(),
      result: createBackgroundResult('run-identity', 4242),
    })

    currentProcessStart = REUSED_PROCESS_START

    const row = db
      .prepare('SELECT process_started_at FROM background_tasks WHERE id = ?')
      .get('run-identity') as { process_started_at: Nullable<string> }
    assert.equal(row.process_started_at, ORIGINAL_PROCESS_START)

    const tasks = await store.listBackgroundTasks({ limit: 10 })
    assert.equal(tasks[0]?.status, 'exited')

    const runningTasks = await store.listBackgroundTasks({ onlyRunning: true, limit: 10 })
    assert.equal(runningTasks.length, 0)
  } finally {
    db.close()
  }
})

test('BackgroundTasks can filter running tasks for multiple sessions in one query', async () => {
  const db = await createMigratedDatabase()
  const store = new BackgroundTasks({
    databaseProvider: () => db as any,
    processController: {
      captureProcessStartedAt: () => ORIGINAL_PROCESS_START,
      resolveStatus: () => 'running',
    },
  })

  try {
    insertCommandRun(db, 'run-session-a')
    insertCommandRun(db, 'run-session-b')
    insertCommandRun(db, 'run-session-c')
    store.recordBackgroundTask({
      runId: 'run-session-a',
      scope: 'system',
      startedAt: Date.now(),
      result: createBackgroundResult('run-session-a', 7001, 'session-a'),
    })
    store.recordBackgroundTask({
      runId: 'run-session-b',
      scope: 'system',
      startedAt: Date.now(),
      result: createBackgroundResult('run-session-b', 7002, 'session-b'),
    })
    store.recordBackgroundTask({
      runId: 'run-session-c',
      scope: 'system',
      startedAt: Date.now(),
      result: createBackgroundResult('run-session-c', 7003, 'session-c'),
    })

    const tasks = await store.listBackgroundTasks({
      sessionIds: ['session-a', 'session-c'],
      onlyRunning: true,
      limit: 10,
    })

    assert.deepEqual(
      tasks.map((task) => task.sessionId).sort(),
      ['session-a', 'session-c']
    )
  } finally {
    db.close()
  }
})

test('BackgroundTasks publishes change events when tasks are recorded and terminated', async () => {
  const db = await createMigratedDatabase()
  const events: Array<{ sessionId: Nullable<string>; taskIds: string[]; changeKind: string }> = []
  const store = new BackgroundTasks({
    databaseProvider: () => db as any,
    processController: {
      captureProcessStartedAt: () => ORIGINAL_PROCESS_START,
      resolveStatus: () => 'running',
      terminate: () => {},
    },
  })

  try {
    const unsubscribe = store.subscribeChanges((event) => {
      events.push({
        sessionId: event.sessionId,
        taskIds: event.taskIds,
        changeKind: event.changeKind,
      })
    })

    insertCommandRun(db, 'run-events')
    store.recordBackgroundTask({
      runId: 'run-events',
      scope: 'system',
      startedAt: Date.now(),
      result: createBackgroundResult('run-events', 6161),
    })
    store.terminateBackgroundTask({ taskId: 'run-events', sessionId: 'session-a' })
    unsubscribe()

    assert.deepEqual(events, [
      { sessionId: 'session-a', taskIds: ['run-events'], changeKind: 'recorded' },
      { sessionId: 'session-a', taskIds: ['run-events'], changeKind: 'terminated' },
    ])
  } finally {
    db.close()
  }
})

test('BackgroundTasks does not terminate a process when pid identity no longer matches', async () => {
  const db = await createMigratedDatabase()
  let currentProcessStart = ORIGINAL_PROCESS_START
  let killCount = 0
  const store = new BackgroundTasks({
    databaseProvider: () => db as any,
    processController: {
      captureProcessStartedAt: () => currentProcessStart,
      resolveStatus: (_pid, expectedStartedAt) =>
        expectedStartedAt === currentProcessStart ? 'running' : 'exited',
      terminate: () => {
        killCount += 1
      },
    },
  })

  try {
    insertCommandRun(db, 'run-no-kill')
    store.recordBackgroundTask({
      runId: 'run-no-kill',
      scope: 'system',
      startedAt: Date.now(),
      result: createBackgroundResult('run-no-kill', 5151),
    })

    currentProcessStart = REUSED_PROCESS_START

    const result = store.terminateBackgroundTask({ taskId: 'run-no-kill' })

    assert.equal(result.statusBefore, 'exited')
    assert.equal(result.statusAfter, 'exited')
    assert.equal(result.terminated, false)
    assert.equal(killCount, 0)
  } finally {
    db.close()
  }
})

test('ProcessIdentityStore terminates background process groups before falling back to pid', () => {
  const originalKill = process.kill
  const calls: Array<{ pid: number; signal: NodeJS.Signals | number | undefined }> = []
  ;(process as any).kill = (pid: number, signal?: NodeJS.Signals | number): true => {
    calls.push({ pid, signal })
    return true
  }

  try {
    new ProcessIdentityStore().terminate(5151, 'SIGTERM')

    assert.equal(calls[0]?.pid, process.platform === 'win32' ? 5151 : -5151)
    assert.equal(calls[0]?.signal, 'SIGTERM')
    assert.equal(calls.length, 1)
  } finally {
    process.kill = originalKill
  }
})

test('ProcessIdentityStore terminates Windows process trees with taskkill', () => {
  const calls: Array<{ file: string; args: string[] }> = []
  const store = new ProcessIdentityStore({
    platform: 'win32',
    execFileSync: ((file: string, args: string[]) => {
      calls.push({ file, args })
      return ''
    }) as any,
  })

  store.terminate(5151, 'SIGKILL')

  assert.deepEqual(calls, [
    {
      file: 'taskkill',
      args: ['/PID', '5151', '/T', '/F'],
    },
  ])
})
