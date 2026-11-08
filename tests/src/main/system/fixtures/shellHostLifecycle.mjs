// 用途：隔离 Platform 宿主，贯通真实 ShellHostRegistry 与 Skill 环境租约的终态观察和释放等待。
import assert from 'node:assert/strict'
import { resolve } from 'node:path'

import { mock } from 'bun:test'

let currentHost
mock.module('@velaros-ai/velaros/execution/local', () => ({ createLocalShellHost: () => currentHost }))
const repository = resolve(import.meta.dirname, '../../../../..')
const { ShellHostRegistry } = await import(resolve(repository, 'src/main/application/services/ShellHostRegistry.ts'))
const { SkillEnvironmentOwner } = await import(resolve(repository, 'src/main/application/runtime/SkillEnvironmentOwner.ts'))
const { AppError } = await import('@velaros-ai/velaros/core/error')

function fixture() {
  const records = new Map()
  const observers = new Map()
  const watches = new Map()
  const events = []
  const calls = { lists: 0, interrupts: 0, terminations: 0, disposals: 0 }
  const state = { fast: false, refuse: false, cleanupIncomplete: false }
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
    runCommand: async (_command, options) => {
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
      settle(taskId, state.cleanupIncomplete)
      return report(taskId, !state.cleanupIncomplete)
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

process.stdout.write('Shell host lifecycle verified\n')
