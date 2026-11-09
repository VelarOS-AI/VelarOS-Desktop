// 用途：隔离进程宿主，贯通真实任务、Skill 租约与会话存储的退出和删除屏障。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { mock } from 'bun:test'

let currentHost
const executionLocal = await import('@velaros-ai/velaros/execution/local')
mock.module('@velaros-ai/velaros/execution/local', () => ({ ...executionLocal, createLocalShellHost: () => currentHost }))
const repository = resolve(import.meta.dirname, '../../../../..')
const { ShellHostRegistry } = await import(resolve(repository, 'src/main/application/services/ShellHostRegistry.ts'))
const { SkillEnvironmentOwner } = await import(resolve(repository, 'src/main/application/runtime/SkillEnvironmentOwner.ts'))
const { createConversationRuntime } = await import(resolve(repository, 'src/main/application/runtime/ConversationRuntime.ts'))
const { HistoryService } = await import(resolve(repository, 'src/main/application/services/HistoryService.ts'))
const { ChatStateStore } = await import(resolve(repository, 'src/main/application/state/ChatStateStore.ts'))
const { ChatFolderRegistryStore } = await import(resolve(repository, 'src/main/application/state/ChatFolderRegistryStore.ts'))
const { ConversationSessionStore } = await import(resolve(repository, 'src/main/application/state/ConversationSessionStore.ts'))
const { StreamRecoveryStore } = await import(resolve(repository, 'src/main/application/state/StreamRecoveryStore.ts'))
const { branchTimelineKey, ChatSessionStorageVersion, DEFAULT_ACTIVE_BRANCH_ID } = await import(resolve(repository, 'packages/ipc/src/index.ts'))
const { AppError } = await import('@velaros-ai/velaros/core/error')
const { ConversationFixturePerson, createConversationFixtureIdentity } = await import(resolve(repository, 'tests/fixtures/conversationPerson.ts'))

function fixture() {
  const records = new Map()
  const observers = new Map()
  const watches = new Map()
  const events = []
  const calls = { lists: 0, interrupts: 0, terminations: 0, disposals: 0, commands: 0, observations: 0, support: 0 }
  const state = { fast: false, refuse: false, pendingClose: false, cleanupIncomplete: false, observation: { available: false, reason: 'fixture backend unavailable' } }
  let sequence = 0
  const publish = (record) => {
    records.set(record.id, record)
    observers.get(record.id)(structuredClone(record))
  }
  const settle = (taskId, cleanupIncomplete = false) => {
    const record = records.get(taskId)
    publish({
      ...record,
      status: cleanupIncomplete ? 'unknown' : 'exited',
      finishedAt: Date.now(),
      cleanupIncomplete,
      console: { ...record.console, acceptsInput: false },
    })
  }
  const report = (taskId, terminated) => ({
    taskId, sessionId: 'session', pid: 100, signal: 'SIGKILL',
    statusBefore: 'running', statusAfter: records.get(taskId).status,
    terminated, message: 'actual owner receipt',
  })
  const host = {
    observationSupport() {
      assert.equal(this, host, 'the real host remains the receiver')
      calls.support++
      return state.observation
    },
    runObservationCommand: async () => {
      calls.observations++
      assert.fail('support queries must not execute observation commands')
    },
    runCommand: async (_command, options) => {
      calls.commands++
      const taskId = `task-${++sequence}`
      const record = {
        id: taskId, runId: taskId, sessionId: options.sessionId,
        command: 'fixture', cwd: '/workspace', pid: 100,
        logPath: null, ports: [], reason: null,
        terminateCommand: null, forceTerminateCommand: null, fallbackTerminateCommand: null,
        requested: true, autoStarted: false, startedAt: 1, updatedAt: 1,
        status: 'running', recentOutput: null,
        console: { taskId, channel: 'pipe', acceptsInput: true },
      }
      assert.equal(typeof options.onBackgroundTaskState, 'function')
      observers.set(taskId, options.onBackgroundTaskState)
      publish(record)
      if (state.fast) {
        settle(taskId)
        // 模拟 owner 的有界历史；真实终态先交付，记录随后裁剪，甚至早于 runCommand 返回。
        records.delete(taskId)
      }
      return { backgroundProcess: { taskId, sessionId: record.sessionId, console: record.console } }
    },
    listBackgroundTasks: async (query = {}) => {
      calls.lists++
      return [...records.values()].filter((record) =>
        (!query.taskId || query.taskId === record.id) &&
        (!query.sessionId || query.sessionId === record.sessionId) &&
        (!query.onlyRunning || record.status === 'running')
      ).map((record) => structuredClone(record))
    },
    watchConsoleOutput: ({ taskId }, listener) => {
      watches.set(taskId, listener)
      return () => watches.delete(taskId)
    },
    interruptConsole: async ({ taskId }) => {
      calls.interrupts++
      if (state.refuse) return { taskId, accepted: false, status: 'running', message: 'refused by owner' }
      settle(taskId, state.cleanupIncomplete)
      return { taskId, accepted: !state.cleanupIncomplete, status: records.get(taskId).status, message: 'actual owner receipt' }
    },
    terminateBackgroundTask: async ({ taskId }) => {
      calls.terminations++
      if (state.pendingClose) publish({ ...records.get(taskId), status: 'unknown' })
      else settle(taskId, state.cleanupIncomplete)
      return report(taskId, records.get(taskId).status === 'exited')
    },
    dispose: async () => {
      calls.disposals++
      for (const record of [...records.values()]) {
        if (record.status === 'exited') continue
        settle(record.id, state.cleanupIncomplete)
      }
      if (state.cleanupIncomplete) throw new AppError('PLATFORM', 'cleanup remains unconfirmed')
      records.clear()
    },
  }
  currentHost = host
  const shells = new ShellHostRegistry()
  shells.addBackgroundTasksListener((event) => { events.push(event) })
  return {
    shells, records, watches, events, calls, state, settle,
    start: () => shells.startConsoleCommand({ sessionId: 'session', command: 'fixture', cwd: '/workspace' }),
    emit: (taskId, text) => watches.get(taskId)?.({ taskId, text, cursor: text.length }),
    markDraining: (taskId) => records.set(taskId, { ...records.get(taskId), status: 'unknown' }),
  }
}

async function verifyObservationSupport() {
  const f = fixture()
  try {
    const borrowed = f.shells.host('/workspace')
    assert.equal(borrowed.observationSupport(), f.state.observation)
    f.state.observation = { available: true }
    assert.equal(borrowed.observationSupport(), f.state.observation)
    f.state.observation = { available: false, reason: 'backend changed' }
    assert.equal(f.shells.host('/workspace').observationSupport(), f.state.observation)
    assert.equal(f.calls.support, 3)
    assert.equal(f.calls.commands, 0)
    assert.equal(f.calls.observations, 0)
    assert.equal(f.records.size, 0)
  } finally { await f.shells.dispose() }
}

async function verifyTaskReceipts() {
  {
    const f = fixture()
    try {
      f.state.fast = true
      const observed = []
      const host = f.shells.host('/workspace')
      const burst = 256
      for (let index = 0; index < burst; index++)
        await host.runCommand('fast fixture', {
          background: true, interactive: true, sessionId: 'session',
          onBackgroundTaskState: (task) => observed.push(task.status),
        })
      assert.equal(f.events.filter((event) => event.changeKind === 'recorded').length, burst)
      assert.equal(f.events.filter((event) => event.changeKind === 'exited').length, burst)
      assert.deepEqual(observed, Array.from({ length: burst }, () => ['running', 'exited']).flat())
      assert.equal(f.records.size, 0)
      assert.equal(f.watches.size, 0)
      assert.equal(f.calls.lists, 0)
    } finally { await f.shells.dispose() }
  }

  {
    const f = fixture()
    try {
      const { task } = await f.start()
      f.state.refuse = true
      const result = await f.shells.interruptConsole({ taskId: task.id, sessionId: 'session' })
      assert.deepEqual(result, { taskId: task.id, accepted: false, status: 'running', message: 'refused by owner' })
      assert.equal(f.calls.interrupts, 1)
      assert.equal(f.calls.terminations, 0)
      assert.equal(f.watches.size, 1)
      assert.deepEqual(f.events.map((event) => event.changeKind), ['recorded'])
      f.settle(task.id)
      assert.equal(f.watches.size, 0)
    } finally { await f.shells.dispose() }
  }

  {
    const f = fixture()
    try {
      const { task } = await f.start()
      const output = []
      f.shells.addConsoleOutputListener((event) => output.push(event.text))
      f.markDraining(task.id)
      f.emit(task.id, 'last pipe output')
      assert.deepEqual(output, ['last pipe output'])
      assert.equal(f.watches.size, 1)
      assert.deepEqual(f.events.map((event) => event.changeKind), ['recorded'])
      f.state.cleanupIncomplete = true
      const interrupted = await f.shells.interruptConsole({ taskId: task.id, sessionId: 'session' })
      assert.deepEqual([interrupted.accepted, interrupted.status], [false, 'unknown'])
      const terminated = await f.shells.terminateBackgroundTask({ taskId: task.id, sessionId: 'session', force: true })
      assert.deepEqual([terminated.terminated, terminated.statusAfter], [false, 'unknown'])
      assert.equal(f.records.get(task.id).cleanupIncomplete, true)
      assert.equal(f.watches.size, 1)
      assert.deepEqual(f.events.map((event) => event.changeKind), ['recorded'])
      const before = f.calls.lists
      await new Promise((resolve) => setTimeout(resolve, 1_100))
      assert.equal(f.calls.lists, before)
      f.state.cleanupIncomplete = false
      f.settle(task.id)
      assert.equal(f.watches.size, 0)
      assert.deepEqual(f.events.map((event) => event.changeKind), ['recorded', 'exited'])
    } finally {
      f.state.cleanupIncomplete = false
      await f.shells.dispose()
    }
  }

  {
    const f = fixture()
    const cleanup = Promise.withResolvers()
    try {
      const { task } = await f.start()
      const entered = Promise.withResolvers()
      let released = false
      let collected = false
      const owner = new SkillEnvironmentOwner({
        environment: { id: 'environment', packages: [], skills: [] }, skills: [],
        release: async () => { entered.resolve(); await cleanup.promise; released = true },
      }, { collect: async () => { collected = true; return [] } }, f.shells, 'session')
      await owner.release()
      assert.equal(released, false)
      let returned = false
      const interrupting = f.shells.interruptConsole({ taskId: task.id, sessionId: 'session' }).then((result) => {
        returned = true
        return result
      })
      await entered.promise
      assert.equal(returned, false)
      assert.equal(f.watches.size, 0)
      cleanup.resolve()
      assert.deepEqual(await interrupting, { taskId: task.id, accepted: true, status: 'exited', message: 'actual owner receipt' })
      assert.equal(released, true)
      assert.equal(collected, true)
    } finally {
      cleanup.resolve()
      await f.shells.dispose()
    }
  }

  {
    const f = fixture()
    try {
      const { task } = await f.start()
      f.state.cleanupIncomplete = true
      const closing = f.shells.dispose()
      assert.equal(f.shells.dispose(), closing)
      await assert.rejects(closing, { code: 'PLATFORM' })
      assert.equal(f.records.get(task.id).status, 'unknown')
      assert.equal(f.watches.size, 1)
      assert.deepEqual(f.events.map((event) => event.changeKind), ['recorded'])
      // 失败没有清观察或锁死 owner；可以复核、继续显示输出并重试真实收尾。
      const output = []
      f.shells.addConsoleOutputListener((event) => output.push(event.text))
      f.emit(task.id, 'still observed')
      assert.deepEqual(output, ['still observed'])
      assert.equal((await f.shells.listBackgroundTasks({ taskId: task.id }))[0].cleanupIncomplete, true)
      f.shells.host('/workspace')
      f.state.cleanupIncomplete = false
      const retried = f.shells.dispose()
      assert.notEqual(retried, closing)
      await retried
      assert.equal(f.calls.disposals, 2)
      assert.equal(f.watches.size, 0)
      assert.deepEqual(f.events.map((event) => event.changeKind), ['recorded', 'exited'])
    } finally {
      f.state.cleanupIncomplete = false
      await f.shells.dispose()
    }
  }

  {
    const f = fixture()
    try {
      await f.start()
      let reentrant
      f.shells.addBackgroundTasksListener((event) => {
        if (event.changeKind === 'exited') reentrant = f.shells.dispose()
      })
      const closing = f.shells.dispose()
      await closing
      assert.equal(reentrant, closing)
      assert.equal(f.calls.disposals, 1)
    } finally { await f.shells.dispose() }
  }
}

async function verifySessionDeletion(pending) {
  const f = fixture()
  const directory = await mkdtemp(join(tmpdir(), 'velaros-session-delete-'))
  const platformRoot = join(directory, 'platform')
  const identity = createConversationFixtureIdentity()
  const sessions = new ConversationSessionStore(platformRoot)
  await sessions.bindPerson('session', identity.account(), ConversationFixturePerson.id, identity.access.createLease().assertCurrent)
  const platformDirectory = sessions.path('session')
  const memberPath = (sessionId) => join(directory, 'sessions', sessionId)
  const archivePath = (sessionId) => join(memberPath(sessionId), 'archive')
  const state = new ChatStateStore({
    paths: {
      getChatSessionsPath: () => join(directory, 'sessions'),
      getMemberSessionPath: memberPath,
      getSessionArchivePath: archivePath,
    },
    isTurnInput: (message) => message.role === 'user',
  })
  const recovery = new StreamRecoveryStore({
    pathOf: (sessionId) => join(archivePath(sessionId), 'recovery.jsonl'),
    sessionsRoot: () => join(directory, 'sessions'),
    reportError: (error) => { throw error },
  })
  const runtime = createConversationRuntime({
    ...identity,
    dataDir: platformRoot,
    nodeExecutable: process.execPath,
    shells: f.shells,
    configure: async () => assert.fail('deletion must not start a model run'),
    stream: () => assert.fail('deletion must not open a renderer stream'),
  })
  const deleted = []
  const history = new HistoryService({
    state,
    folders: new ChatFolderRegistryStore(() => join(directory, 'folders.json')),
    recovery,
    stopSession: (sessionId) => runtime.deleteSession(sessionId),
    observers: [{ name: 'deletion-receipt', deleted: (sessionId) => { deleted.push(sessionId) } }],
  })
  try {
    // SQLite 适配器走实际 Node 宿主；Bun 进程只控制产品端口与任务退出时点。
    execFileSync('node', ['--input-type=module', '-e', `
      import { join } from 'node:path';
      import { createRuntime } from '@velaros-ai/velaros';
      import { localContextStorage } from '@velaros-ai/velaros/context/node';
      const storage = localContextStorage({ path: join(process.argv[1], 'context.sqlite') });
      const platform = await createRuntime({
        storage,
        binding: { executionIdentity: 'deletion-fixture', authorizationScope: 'fixture-authorized-person' },
        runner: { environment: 'node', cwd: process.argv[1], run: async () => { throw new Error('deletion must not execute a program'); } },
      });
      try {
        await platform.openSession('session');
        await storage.put('session', 'keep the actual Platform context');
      } finally { await platform.close(); await storage.close(); }
    `, platformDirectory], { cwd: repository, encoding: 'utf8', timeout: 15_000 })
    const platformFile = join(platformDirectory, 'context.sqlite')
    const platformBytes = await readFile(platformFile)
    const message = { id: 'input', role: 'user', conversationKind: 'turn-input', timestamp: 1, blocks: [{ type: 'text', text: 'keep the chat history' }] }
    const snapshot = {
      version: ChatSessionStorageVersion,
      session: { title: 'Retain until cleanup completes', activeBranchId: DEFAULT_ACTIVE_BRANCH_ID },
      timeline: { key: branchTimelineKey(DEFAULT_ACTIVE_BRANCH_ID), messages: [message], messagePaging: null },
      payloads: {},
      workerThreads: [],
    }
    await history.saveSession({ sessionId: 'session', snapshot })
    const manifestFile = join(archivePath('session'), 'manifest.json')
    const manifestBytes = await readFile(manifestFile)
    const { task } = await f.start()
    f.state[pending] = true
    // 第二次删除要重新处理 unknown，不能因 onlyRunning 过滤或旧失败回执而跳过。
    for (let attempt = 1; attempt <= 2; attempt++) {
      await assert.rejects(history.deleteSession('session'), { code: 'PLATFORM' })
      assert.equal(f.calls.terminations, attempt)
      assert.equal(f.records.get(task.id).status, 'unknown')
      assert.equal(f.watches.size, 1)
      assert.deepEqual(await readFile(platformFile), platformBytes)
      assert.deepEqual(await readFile(manifestFile), manifestBytes)
      assert.deepEqual(JSON.parse((await state.loadSession('session')).data).messages, [message])
      assert.deepEqual(deleted, [])
      assert.deepEqual(f.events.map((event) => event.changeKind), ['recorded'])
    }
    assert.throws(() => history.saveSession({ sessionId: 'session', snapshot }), /Chat history is closed/)
    f.state[pending] = false
    await history.deleteSession('session')
    assert.equal(f.calls.terminations, 3)
    assert.equal(f.records.get(task.id).status, 'exited')
    assert.equal(f.watches.size, 0)
    assert.deepEqual(deleted, ['session'])
    assert.deepEqual(f.events.map((event) => event.changeKind), ['recorded', 'exited'])
    await assert.rejects(stat(platformDirectory), { code: 'ENOENT' })
    await assert.rejects(stat(memberPath('session')), { code: 'ENOENT' })
  } finally {
    f.state[pending] = false
    await history.close()
    await runtime.close()
    await f.shells.dispose()
    await recovery.close()
    await rm(directory, { recursive: true, force: true })
  }
}

const scenario = process.argv[2]
if (scenario === 'observationSupport') await verifyObservationSupport()
else if (scenario === 'receipts') await verifyTaskReceipts()
else {
  assert.ok(scenario === 'pendingClose' || scenario === 'cleanupIncomplete', 'Unknown lifecycle scenario')
  await verifySessionDeletion(scenario)
}

process.stdout.write('Shell host lifecycle verified\n')
