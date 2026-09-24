import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { Database } from 'bun:sqlite'
import { BackgroundTasks } from '@main/kernel/commands/BackgroundTasks'
import { processIdentityStore } from '@mods/system/main/storage/process/ProcessIdentity'
import { manageSystemProcess } from '@velaros-ai/system/execution'
import type { SystemCommandResult } from '@velaros-ai/system'

function database(): Database {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE background_tasks (
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL UNIQUE, session_id TEXT, scope TEXT NOT NULL,
    command TEXT NOT NULL, cwd TEXT NOT NULL, pid INTEGER NOT NULL, process_started_at TEXT,
    log_path TEXT, ports_json TEXT NOT NULL, reason TEXT, terminate_command TEXT,
    force_terminate_command TEXT, fallback_terminate_command TEXT, requested INTEGER NOT NULL,
    auto_started INTEGER NOT NULL, output_preview TEXT NOT NULL, started_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL);
    CREATE TABLE command_runs (id TEXT PRIMARY KEY, finished_at INTEGER, duration_ms INTEGER,
      exit_code INTEGER, signal TEXT, timed_out INTEGER, success INTEGER, verification_status TEXT);`)
  return db
}

function launchResult(pid: number): SystemCommandResult {
  return {
    command: 'fixture',
    cwd: '/fixture',
    stdout: '',
    stderr: '',
    exitCode: null,
    signal: null,
    durationMs: 0,
    timedOut: false,
    aborted: false,
    truncated: false,
    success: true,
    verification: { kind: 'unknown', status: 'unknown', issues: [] },
    backgroundProcess: {
      taskId: `fixture-${pid}`,
      pid,
      sessionId: 'session',
      logPath: null,
      ports: [],
      reason: null,
      terminateCommand: null,
      forceTerminateCommand: null,
      fallbackTerminateCommand: null,
      requested: true,
      autoStarted: false,
    },
  } as SystemCommandResult
}

test('persists real background completion and consults it before current PID status', async () => {
  const db = database()
  const child = Object.assign(new EventEmitter(), {
    pid: 500_001_001,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    unref: () => {},
  }) as unknown as ChildProcess
  const owned = manageSystemProcess(child, { platform: 'win32', terminate: async () => false })
  const tasks = new BackgroundTasks({ databaseProvider: () => db as never })
  try {
    db.prepare('INSERT INTO command_runs (id) VALUES (?)').run('run')
    tasks.recordBackgroundTask({
      runId: 'run',
      scope: 'system',
      startedAt: Date.now() - 10,
      result: launchResult(child.pid!),
    })
    child.emit('exit', 7, null)
    child.emit('close', 7, null)
    await owned.completion
    const reopened = new BackgroundTasks({
      databaseProvider: () => db as never,
      processController: {
        resolveStatus: () => {
          throw new Error('must not probe a completed PID')
        },
      },
    })
    const [task] = await reopened.listBackgroundTasks()
    assert.equal(task!.status, 'exited')
    assert.equal(task!.exitCode, 7)
    assert.equal(task!.cleanupIncomplete, false)
    assert.ok(task!.finishedAt)
    const run = db.prepare('SELECT * FROM command_runs WHERE id = ?').get('run') as Record<
      string,
      unknown
    >
    assert.equal(run.exit_code, 7)
    assert.equal(run.success, 0)
    assert.equal(run.verification_status, 'failed')
    assert.ok(run.finished_at)
  } finally {
    db.close()
  }
})

test('unknown process identity never authorizes automatic termination', async () => {
  const db = database()
  let called = false
  const tasks = new BackgroundTasks({
    databaseProvider: () => db as never,
    processController: {
      terminate: () => {
        called = true
      },
    },
  })
  try {
    tasks.recordBackgroundTask({
      runId: 'unknown',
      scope: 'system',
      startedAt: Date.now(),
      result: launchResult(process.pid),
    })
    const result = await tasks.terminateBackgroundTask({ taskId: 'unknown' })
    assert.equal(result.statusBefore, 'unknown')
    assert.equal(result.terminated, false)
    assert.equal(called, false)
    await assert.rejects(processIdentityStore.terminate(process.pid, 'SIGTERM', null), /身份/)
  } finally {
    db.close()
  }
})

test('session cleanup continues past one hundred tasks without repeating requests', async () => {
  const db = database()
  const running = new Set<number>()
  const tasks = new BackgroundTasks({
    databaseProvider: () => db as never,
    processController: {
      resolveStatus: (pid) => (running.has(pid) ? 'running' : 'exited'),
      terminate: (pid) => {
        running.delete(pid)
      },
    },
  })
  try {
    for (let index = 0; index < 103; index++) {
      const pid = 500_002_000 + index
      running.add(pid)
      tasks.recordBackgroundTask({
        runId: `run-${index}`,
        scope: 'system',
        startedAt: index,
        result: launchResult(pid),
      })
    }
    const result = await tasks.terminateSessionBackgroundTasks({ sessionId: 'session' })
    assert.equal(result.requestedCount, 103)
    assert.equal(result.terminatedCount, 103)
    assert.equal(running.size, 0)
  } finally {
    db.close()
  }
})

test('running-task pagination excludes durable completions and scans past unknown records', async () => {
  const db = database()
  const livePid = 500_003_001
  const tasks = new BackgroundTasks({
    databaseProvider: () => db as never,
    processController: {
      resolveStatus: (pid) => {
        if (pid >= 600_000_000) throw new Error('must not probe completed history')
        return pid === livePid ? 'running' : 'unknown'
      },
    },
  })
  try {
    await tasks.listBackgroundTasks({ onlyRunning: true })
    tasks.recordBackgroundTask({
      runId: 'old-running',
      scope: 'system',
      startedAt: 0,
      result: launchResult(livePid),
    })
    for (let index = 0; index < 120; index++) {
      tasks.recordBackgroundTask({
        runId: `unknown-${index}`,
        scope: 'system',
        startedAt: index + 1,
        result: launchResult(500_004_000 + index),
      })
      const runId = `completed-${index}`
      tasks.recordBackgroundTask({
        runId,
        scope: 'system',
        startedAt: index + 1_000,
        result: launchResult(600_000_000 + index),
      })
      db.prepare(
        'INSERT INTO background_task_completions (task_id, finished_at) VALUES (?, ?)'
      ).run(runId, Date.now())
    }
    const result = await tasks.listBackgroundTasks({ onlyRunning: true, limit: 1 })
    assert.deepEqual(
      result.map((task) => task.id),
      ['old-running']
    )
  } finally {
    db.close()
  }
})
