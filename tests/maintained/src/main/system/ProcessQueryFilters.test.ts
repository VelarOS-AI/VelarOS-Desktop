import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { Database } from 'bun:sqlite'

import type {
  ParsedProcessRow,
  SystemOpenPortInfo,
  SystemProcessQueryOptions,
} from '@velaros-ai/system'

import type { RendererIpcMethodTable } from '@velaros/ipc'
import { SystemToolContext } from '@mods/system/main/context/SystemTools'
import { applyOpenPortQuery } from '@mods/system/main/storage/process/Ports'
import { applyProcessQuery } from '@mods/system/main/storage/process/Processes'
import { BackgroundTasks } from '@main/kernel/commands/BackgroundTasks'

function processRow(input: {
  pid: number
  name: string
  command: string
  cpuPercent: number
}): ParsedProcessRow {
  return {
    ...input,
    ppid: 1,
    user: 'tester',
    startTime: '2026-09-06T00:00:00.000Z',
    status: 'running',
    memoryBytes: 1024,
  }
}

function portInfo(input: {
  port: number
  processName: string
  command: string
}): SystemOpenPortInfo {
  return {
    ...input,
    protocol: 'tcp',
    pid: input.port,
    address: '127.0.0.1',
    state: 'LISTEN',
    cwd: null,
  }
}

void test('process filter matches name and full command before sorting and limiting', () => {
  const result = applyProcessQuery(
    [
      processRow({ pid: 1, name: 'node', command: 'node unrelated.js', cpuPercent: 99 }),
      processRow({
        pid: 2,
        name: 'Electron',
        command: '/Applications/VelarOS.app/Contents/MacOS/VelarOS --serve',
        cpuPercent: 1,
      }),
    ],
    { filter: 'vElArOs', limit: 1 },
    null
  )

  assert.deepEqual(
    result.map((row) => row.pid),
    [2]
  )
})

void test('port filter matches the enriched full command before sorting and limiting', () => {
  const result = applyOpenPortQuery(
    [
      portInfo({ port: 3000, processName: 'node', command: 'node unrelated.js' }),
      portInfo({ port: 9000, processName: 'node', command: 'node services/NeedleServer.js' }),
    ],
    { filter: 'needleserver', limit: 1 }
  )

  assert.deepEqual(
    result.map((entry) => entry.port),
    [9000]
  )
})

void test('query defaults use 50 while an exact PID set keeps its pre-limit cardinality', () => {
  const processes = Array.from({ length: 60 }, (_, index) =>
    processRow({ pid: index + 1, name: 'node', command: `node ${index}.js`, cpuPercent: index })
  )
  const ports = Array.from({ length: 60 }, (_, index) =>
    portInfo({ port: 3000 + index, processName: 'node', command: `node ${index}.js` })
  )

  assert.equal(applyProcessQuery(processes, {}, null).length, 50)
  assert.equal(
    applyProcessQuery(processes, { pids: processes.map((process) => process.pid) }, null).length,
    60
  )
  assert.equal(applyOpenPortQuery(ports, {}).length, 50)
})

void test('background-task keyset scan keeps a stable snapshot across page-boundary writes', async () => {
  const temporaryDirectory = mkdtempSync(join(tmpdir(), 'velaros-background-tasks-'))
  const databasePath = join(temporaryDirectory, 'tasks.sqlite')
  const reader = new Database(databasePath)
  const writer = new Database(databasePath)

  try {
    reader.exec('PRAGMA journal_mode = WAL')
    writer.exec('PRAGMA journal_mode = WAL')
    writer.exec(`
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
      ) STRICT
    `)
    const insert = writer.prepare(`
      INSERT INTO background_tasks (
        id, run_id, session_id, scope, command, cwd, pid, process_started_at,
        log_path, ports_json, reason, terminate_command, force_terminate_command,
        fallback_terminate_command, requested, auto_started, output_preview, started_at, updated_at
      ) VALUES (?, ?, ?, 'system', ?, '/workspace', ?, NULL, NULL, '[]', NULL, NULL, NULL, NULL, 1, 0, '', ?, ?)
    `)
    const insertTask = (id: string, command: string, pid: number, startedAt: number): void => {
      insert.run(id, id, 'session-1', command, pid, startedAt, startedAt)
    }

    for (let index = 0; index <= 100; index += 1) {
      const id = `same-${String(index).padStart(3, '0')}`
      const command = index === 0 ? 'node services/NeedleWorker.js' : `node noise-${index}.js`
      insertTask(id, command, index + 1, 100)
    }
    insertTask('older-match', 'node services/NeedleArchive.js', 102, 90)

    let pageReads = 0
    let wroteAcrossBoundary = false
    const database = {
      exec: (sql: string) => reader.exec(sql),
      prepare: (sql: string) => {
        const statement = reader.prepare(sql)
        return {
          get: (...params: Array<string | number>) => statement.get(...params),
          all: (...params: Array<string | number>) => {
            const rows = statement.all(...params)
            if (sql.includes('LIMIT ?')) {
              pageReads += 1
              if (!wroteAcrossBoundary) {
                wroteAcrossBoundary = true
                writer.prepare('DELETE FROM background_tasks WHERE id = ?').run('same-100')
                insertTask('newer-insert', 'node services/NeedleNew.js', 201, 200)
                insertTask('same-0000-insert', 'node services/NeedleTie.js', 202, 100)
                insertTask('backdated-insert', 'node services/NeedleOld.js', 203, 80)
              }
            }
            return rows
          },
        }
      },
      transaction: (operation: () => unknown) => () => {
        reader.exec('BEGIN DEFERRED')
        try {
          const result = operation()
          reader.exec('COMMIT')
          return result
        } catch (error) {
          reader.exec('ROLLBACK')
          throw error
        }
      },
    }
    const tasks = new BackgroundTasks({
      databaseProvider: () => database as never,
      processController: {
        captureProcessStartedAt: () => null,
        resolveStatus: () => 'running',
        terminate: () => undefined,
      },
    })

    const result = await tasks.listBackgroundTasks({ filter: 'nEeDlE', limit: 4 })

    assert.deepEqual(
      result.map((record) => record.id),
      ['same-000', 'older-match']
    )
    assert.equal(pageReads, 2)

    const exactResult = await tasks.listBackgroundTasks({ taskId: 'older-match', limit: 1 })
    assert.deepEqual(
      exactResult.map((record) => record.id),
      ['older-match']
    )

    const defaultResult = await tasks.listBackgroundTasks()
    assert.equal(defaultResult.length, 50)
  } finally {
    writer.close()
    reader.close()
    rmSync(temporaryDirectory, { recursive: true, force: true })
  }
})

void test('system tool context forwards filter to every system:processes provider', async () => {
  const received: Record<string, unknown> = {}
  const systemDomainService = {
    listProcesses: async (options?: SystemProcessQueryOptions) => {
      received.processes = options
      return []
    },
    listOpenPorts: async (options?: unknown) => {
      received.ports = options
      return []
    },
    listBackgroundTasks: async (options?: unknown) => {
      received.tasks = options
      return []
    },
  }
  const system = new SystemToolContext().buildSystem({
    abortSignal: new AbortController().signal,
    sessionId: 'session-1',
    systemDomainService: systemDomainService as never,
    allowBackgroundCommands: true,
    unattended: false,
  })

  await system.listProcesses({
    filter: 'needle',
    limit: 2,
    pid: 42,
    name: 'node',
    includeCwd: true,
  } as Parameters<typeof system.listProcesses>[0] & { filter: string })
  await system.listOpenPorts({
    filter: 'needle',
    limit: 2,
    pid: 42,
    processName: 'node',
    port: 9000,
    includeCwd: true,
  } as Parameters<typeof system.listOpenPorts>[0] & { filter: string })
  await system.listBackgroundTasks({
    filter: 'needle',
    limit: 2,
    taskId: 'task-1',
    onlyRunning: true,
  } as Parameters<typeof system.listBackgroundTasks>[0] & { filter: string })

  assert.deepEqual(received, {
    processes: {
      filter: 'needle',
      limit: 2,
      pid: 42,
      name: 'node',
      includeCwd: true,
    },
    ports: {
      filter: 'needle',
      limit: 2,
      pid: 42,
      processName: 'node',
      port: 9000,
      includeCwd: true,
    },
    tasks: {
      filter: 'needle',
      limit: 2,
      taskId: 'task-1',
      onlyRunning: true,
      sessionId: 'session-1',
    },
  })
})

void test('global background-task IPC keeps the shared filter query contract', () => {
  const options: Parameters<RendererIpcMethodTable['listAllBackgroundTasks']>[0] = {
    filter: 'needle',
    limit: 2,
    taskId: 'task-1',
  }
  assert.equal(options.filter, 'needle')
  assert.equal(options.taskId, 'task-1')
})
