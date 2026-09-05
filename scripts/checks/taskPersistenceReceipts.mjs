#!/usr/bin/env bun
// 用途：验证存储 owner 回执、后台任务确认顺序与 SQLite 终态原子提交；只使用临时文件/内存库。
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { mock } from 'bun:test'

import { AgentScheduledTaskRunner } from '../../src/mods/scheduled-tasks/main/runtime/AgentTaskRunner'
import { ScheduledTaskService } from '../../src/mods/scheduled-tasks/main/runtime/ScheduledTaskService'
import { ScheduledTaskTranscriptFileStore } from '../../src/mods/scheduled-tasks/main/storage/ScheduledTaskTranscriptStore'
import { FlaggedTaskRepository } from '../../src/mods/flagged-tasks/main/storage/FlaggedTaskRepository'
import { storagePathService } from '../../src/main/storage/core/PathService'
import { ChatStateStore } from '../../src/main/storage/chat/StateStore'
import { SidecarChannelRouter } from '../../src/sidecar-host/SidecarChannelRouter'
import { createSession } from '../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { serializeSessionForDiskSnapshot } from '../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import { IpcChannel } from '@velaros/ipc'

const notifications = []
mock.module('../../src/main/ipc/TypedIpc', () => ({
  typedIpc: { renderer: { broadcast: (_channel, payload) => notifications.push(payload) } },
}))
const { FlaggedTaskService } =
  await import('../../src/mods/flagged-tasks/main/runtime/FlaggedTaskService')

const root = await mkdtemp(join(tmpdir(), 'velaros-commit-receipts-'))
process.env.VELAROS_DATA_ROOT = root
const config = { provider: 'openai', model: 'probe', apiKey: 'probe', baseURL: '' }
const configService = { chatConfig: config, systemConfig: { thinkingDepth: 'medium' } }
const committed = { status: 'committed' }
const checks = []
function check(name, run) {
  checks.push([name, run])
}
function gate() {
  let resolve
  const promise = new Promise((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function scheduledFixture({
  finalTranscriptFails = false,
  finalRunFails = false,
  ackGate,
  executionGate,
} = {}) {
  const tasks = new Map()
  const runs = new Map()
  const order = []
  const confirming = gate()
  const started = gate()
  let calls = 0
  let confirmations = 0
  let reads = 0
  let nextId = 0
  let signal
  const transcriptStore = {
    save(transcript) {
      if (transcript.finishedAt === null) return committed
      if (finalTranscriptFails) return { status: 'not-committed', reason: 'write-failed' }
      order.push('transcript-committed')
      return committed
    },
    load(runId) {
      reads += 1
      // 陈旧的“成功终态”不能代替本次保存回执。
      return { runId, finishedAt: 123, status: 'success' }
    },
    delete() {},
    prune() {},
  }
  const stream = {
    start() {
      return {
        confirmPersisted: async () => {
          confirmations += 1
          order.push('confirm-start')
          confirming.resolve()
          if (ackGate) await ackGate.promise
          order.push('confirm-end')
        },
      }
    },
    emitAgent() {},
    emitRuntime() {},
    async closeSession() {
      order.push('journal-closed')
    },
    reopenSession() {
      order.push('journal-opened')
    },
  }
  const runner = new AgentScheduledTaskRunner(
    {
      async run(params) {
        calls += 1
        signal = params.abortSignal
        started.resolve()
        if (executionGate) await executionGate.promise
        params.events.emitTextDelta('完成。')
      },
    },
    configService,
    transcriptStore,
    {
      resolveExecutionChatConfig: () => config,
      ledgerSummarizer: {},
      stream,
    }
  )
  const repository = {
    getTask: (id) => tasks.get(id) ?? null,
    listTasks: () => [...tasks.values()],
    upsertTask(task) {
      tasks.set(task.id, task)
      order.push('task-committed')
    },
    deleteTask(id) {
      tasks.delete(id)
      order.push('task-deleted')
    },
    listRuns: (id) => [...runs.values()].filter((run) => run.taskId === id),
    recordRun(run) {
      if (run.finishedAt !== null && run.status !== 'skipped') {
        if (finalRunFails) throw new Error('probe final recordRun failed')
        order.push('run-committed')
      }
      runs.set(run.id, run)
      return committed
    },
  }
  const service = new ScheduledTaskService(repository, runner, {
    transcriptStore,
    stream,
    now: () => 100,
    idFactory: () => `run-${++nextId}`,
    sessionAccess: { authenticated: true, assertAuthenticated() {} },
  })
  const task = service.createTask({
    idempotencyKey: 'probe-task',
    name: 'probe',
    prompt: 'probe',
    enabled: false,
    schedule: { kind: 'interval', everyMs: 60_000 },
  })
  return {
    service,
    task,
    order,
    confirming,
    started,
    calls: () => calls,
    confirmations: () => confirmations,
    reads: () => reads,
    signal: () => signal,
  }
}

function flaggedFixture({ failTerminal = false, ackGate } = {}) {
  const db = new Database(':memory:', { strict: true })
  db.exec(`CREATE TABLE flagged_tasks (
    id TEXT PRIMARY KEY, workspace_root TEXT, space TEXT, title TEXT, tldr TEXT, prompt TEXT,
    files_json TEXT, fingerprint TEXT, duplicate_count INTEGER, status TEXT, summary TEXT,
    transcript_json TEXT, source_session_id TEXT, created_at INTEGER, updated_at INTEGER
  )`)
  if (failTerminal)
    db.exec(`CREATE TRIGGER reject_terminal BEFORE UPDATE OF status ON flagged_tasks
    WHEN NEW.id = 'one' AND NEW.status IN ('completed', 'failed')
    BEGIN SELECT RAISE(ABORT, 'probe terminal transaction failed'); END`)
  const repository = new FlaggedTaskRepository({ databaseProvider: () => db })
  for (const id of ['one', 'two']) {
    repository.insert(
      {
        suggestion: {
          id,
          title: id,
          prompt: id,
          tldr: id,
          files: [],
          workspaceRoot: null,
          space: 'system',
          createdAt: 1,
        },
        sessionId: 'source',
        status: 'pending',
        summary: 'old summary',
        duplicateCount: 0,
        updatedAt: 1,
      },
      id
    )
    db.prepare('UPDATE flagged_tasks SET transcript_json = ? WHERE id = ?').run(
      '[{"kind":"text","text":"old body"}]',
      id
    )
  }
  const order = []
  const secondStarted = gate()
  const firstConfirming = gate()
  const secondConfirmed = gate()
  const secondRelease = gate()
  let firstConfirmations = 0
  const service = new FlaggedTaskService(
    {
      async run({ sourceSessionId, events }) {
        const id = sourceSessionId.endsWith('one') ? 'one' : 'two'
        order.push(`run:${id}`)
        if (id === 'two') {
          secondStarted.resolve()
          await secondRelease.promise
        }
        events.emitTextDelta('new body')
      },
    },
    configService,
    { getActiveRootPath: () => null },
    () => config,
    repository,
    {
      start(sourceSessionId) {
        const id = sourceSessionId.endsWith('one') ? 'one' : 'two'
        return {
          confirmPersisted: async () => {
            order.push(`confirm:${id}`)
            assert.equal(repository.get(id).status, 'completed')
            assert.deepEqual(repository.getTranscript(id), [{ kind: 'text', text: 'new body' }])
            if (id === 'one') {
              firstConfirmations += 1
              firstConfirming.resolve()
              if (ackGate) await ackGate.promise
            } else secondConfirmed.resolve()
          },
        }
      },
      emitAgent(_sessionId, event) {
        if (event.type === 'worker-thread')
          order.push(`worker:${event.payload.taskId}:${event.payload.event}`)
      },
      emitRuntime(_sessionId, event) {
        order.push(`runtime:${event.kind}`)
      },
    }
  )
  return {
    db,
    repository,
    service,
    order,
    firstConfirming,
    secondStarted,
    secondConfirmed,
    secondRelease,
    firstConfirmations: () => firstConfirmations,
  }
}

check('文件转录 owner 仅在成功保存后返回 committed，写入失败给出明确原因', async () => {
  const store = new ScheduledTaskTranscriptFileStore()
  const transcript = {
    version: 1,
    runId: 'file-success',
    taskId: 'task',
    taskName: 'probe',
    prompt: 'probe',
    startedAt: 1,
    finishedAt: 2,
    status: 'success',
    detail: null,
    blocks: [{ kind: 'text', text: '完成。' }],
  }
  assert.deepEqual(store.save(transcript), committed)
  assert.deepEqual(store.load(transcript.runId), transcript)
  const failed = { ...transcript, runId: 'file-failure' }
  await mkdir(storagePathService.getScheduledTaskRunTranscriptPath(failed.runId), {
    recursive: true,
  })
  assert.deepEqual(store.save(failed), { status: 'not-committed', reason: 'write-failed' })
})

check('Sidecar 仅将 committed 保存回成成功，已关闭会话的保存给出本地化错误', async () => {
  const chatStateStore = new ChatStateStore()
  const router = new SidecarChannelRouter({ chatStateStore, chatExecution: {}, projectRead: {} })
  const sessionId = 'sidecar-commit'
  const payload = {
    sessionId,
    snapshot: serializeSessionForDiskSnapshot(createSession({ id: sessionId })),
  }
  assert.equal(await router.dispatch(IpcChannel.Chat_SaveSessionState, payload), null)
  await chatStateStore.deleteSession(sessionId)
  await assert.rejects(router.dispatch(IpcChannel.Chat_SaveSessionState, payload), (error) => {
    assert.equal(error.code, 'STORAGE_WRITE_FAILED')
    assert.equal(error.context.userMessage.key, 'errors.storage.streamRecoveryUnavailable')
    assert.equal(error.context.reason, 'not-applied')
    return true
  })
})

check('Scheduled 最终转录写入失败不确认 WAL，陈旧 finishedAt 不能伪装成功', async () => {
  const f = scheduledFixture({ finalTranscriptFails: true })
  assert.equal((await f.service.runNow(f.task.id)).status, 'success')
  assert.equal(f.confirmations(), 0)
  assert.equal(f.reads(), 0)
})

check('Scheduled recordRun 终态写入失败不确认 WAL', async () => {
  const f = scheduledFixture({ finalRunFails: true })
  await assert.rejects(f.service.runNow(f.task.id), /final recordRun failed/u)
  assert.equal(f.confirmations(), 0)
})

check('Scheduled 本次转录和终态提交后才确认，确认期间仍持有运行互斥', async () => {
  const ackGate = gate()
  const f = scheduledFixture({ ackGate })
  const running = f.service.runNow(f.task.id)
  await f.confirming.promise
  assert.ok(f.order.indexOf('transcript-committed') < f.order.indexOf('confirm-start'))
  assert.ok(f.order.indexOf('run-committed') < f.order.indexOf('confirm-start'))
  assert.equal(f.service.getTask(f.task.id).running, true)
  assert.equal((await f.service.runNow(f.task.id)).status, 'skipped')
  assert.equal(f.calls(), 1)
  ackGate.resolve()
  await running
  assert.equal(f.service.getTask(f.task.id).running, undefined)
  assert.equal(f.reads(), 0)
})

check('Scheduled 删除先取消/等待本轮提交与确认，再关闭 WAL 并删除任务', async () => {
  const executionGate = gate()
  const f = scheduledFixture({ executionGate })
  const running = f.service.runNow(f.task.id)
  await f.started.promise
  const deleting = f.service.deleteTask(f.task.id)
  assert.equal(f.signal().aborted, true)
  assert.ok(!f.order.includes('journal-closed'))
  executionGate.resolve()
  await Promise.all([running, deleting])
  assert.ok(f.order.includes('confirm-end'))
  assert.ok(f.order.indexOf('confirm-end') < f.order.indexOf('journal-closed'))
  assert.ok(f.order.indexOf('journal-closed') < f.order.indexOf('task-deleted'))
})

check('Flagged SQLite 终态事务失败不留下半份正文，不发终态通知或确认 WAL', async () => {
  notifications.length = 0
  const f = flaggedFixture({ failTerminal: true })
  try {
    await f.service.acceptMany(['one', 'two'])
    await f.secondStarted.promise // 前一条失败已释放车道，已执行所有错误处理。
    assert.equal(f.repository.get('one').status, 'running')
    assert.equal(f.repository.get('one').summary, 'old summary')
    assert.deepEqual(f.repository.getTranscript('one'), [{ kind: 'text', text: 'old body' }])
    assert.equal(f.firstConfirmations(), 0)
    assert.ok(!f.order.includes('worker:one:completed'))
    assert.ok(!f.order.includes('worker:one:failed'))
    assert.ok(
      !notifications.some(
        (entry) =>
          entry.record?.suggestion.id === 'one' &&
          ['completed', 'failed'].includes(entry.record.status)
      )
    )
    f.secondRelease.resolve()
    await f.secondConfirmed.promise
  } finally {
    f.secondRelease.resolve()
    f.db.close()
  }
})

check('Flagged 正文与终态提交后才通知/确认，下一条冲突任务等待确认结束', async () => {
  const ackGate = gate()
  const f = flaggedFixture({ ackGate })
  try {
    await f.service.acceptMany(['one', 'two'])
    await f.firstConfirming.promise
    assert.ok(!f.order.includes('run:two'))
    assert.ok(f.order.indexOf('worker:one:completed') < f.order.indexOf('confirm:one'))
    ackGate.resolve()
    await f.secondStarted.promise
    f.secondRelease.resolve()
    await f.secondConfirmed.promise
  } finally {
    ackGate.resolve()
    f.secondRelease.resolve()
    f.db.close()
  }
})

try {
  for (const [name, run] of checks) {
    await run()
    console.log(`PASS ${name}`)
  }
  console.log(`task persistence receipts: ${checks.length}/${checks.length} passed`)
} finally {
  await rm(root, { recursive: true, force: true })
}
