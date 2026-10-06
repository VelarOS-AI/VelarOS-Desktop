import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { SystemBackgroundTaskRecord } from '@velaros/ipc'

import type { ShellDescriptor } from '@velaros-ai/velaros/execution/contracts'

import {
  ChatCommandConsoleStateStore,
  commandOutputDisplayLimit,
} from '../../../../../src/renderer/src/features/chat/surfaces/ChatCommandConsoleState'

function consoleTask(id: string, startedAt = 1): SystemBackgroundTaskRecord {
  return {
    id,
    runId: id,
    sessionId: 'session-a',
    command: `run ${id}`,
    cwd: '/project',
    pid: 42,
    logPath: null,
    ports: [],
    reason: null,
    terminateCommand: null,
    forceTerminateCommand: null,
    fallbackTerminateCommand: null,
    requested: true,
    autoStarted: false,
    startedAt,
    updatedAt: startedAt,
    status: 'running',
    console: { taskId: id, channel: 'pipe', acceptsInput: true, note: '' },
  }
}

const shell: ShellDescriptor = {
  kind: 'posix',
  name: 'zsh',
  shellPath: '/bin/zsh',
  args: [],
  readiness: 'ready',
  version: null,
  recommendation: null,
}

void describe('chat command console state', () => {
  void test('keeps the command display boundary outside an emoji surrogate pair', () => {
    const text = `${'x'.repeat(5_999)}🙂tail`
    assert.equal(commandOutputDisplayLimit(text), 5_999)
    assert.equal(text.slice(0, commandOutputDisplayLimit(text)), 'x'.repeat(5_999))
    assert.equal(commandOutputDisplayLimit(`${'x'.repeat(6_000)}🙂`), 6_000)
  })

  void test('registers a console task once and lets the console claim one first seen as the agent’s', () => {
    const store = new ChatCommandConsoleStateStore(100)

    assert.equal(store.track('session-a', consoleTask('task-a'), 'agent'), true)
    assert.equal(store.track('session-a', consoleTask('task-a'), 'human', shell), false)

    const [task] = store.getSessionState('session-a').tasks
    assert.equal(task?.source, 'human')
    assert.equal(task?.shell?.name, 'zsh')
    assert.equal(store.track('session-a', consoleTask('task-a'), 'agent'), false)
    assert.equal(store.getSessionState('session-a').tasks[0]?.source, 'human')
  })

  void test('syncs status from the task list and registers console tasks it has not seen as the agent’s', () => {
    const store = new ChatCommandConsoleStateStore(100)
    store.track('session-a', consoleTask('task-a'), 'human')
    const ended: SystemBackgroundTaskRecord = {
      ...consoleTask('task-a'),
      status: 'exited',
      exitCode: 2,
      finishedAt: 9,
      console: { taskId: 'task-a', channel: 'pty', acceptsInput: false, note: '' },
    }
    const plain: SystemBackgroundTaskRecord = { ...consoleTask('server', 2), console: undefined }

    store.sync('session-a', [ended, consoleTask('task-b', 3), plain], 10)

    const [first, second] = store.getSessionState('session-a').tasks
    assert.deepEqual(
      [first?.taskId, first?.source, first?.status, first?.acceptsInput, first?.exitCode],
      ['task-a', 'human', 'exited', false, 2]
    )
    assert.deepEqual([second?.taskId, second?.source, second?.channel], ['task-b', 'agent', 'pipe'])
    assert.equal(store.getSessionState('session-a').tasks.length, 2)
  })

  void test('a running task missing from a listing sent after it started stops counting as running', () => {
    const store = new ChatCommandConsoleStateStore(100)
    store.track('session-a', consoleTask('gone', 1), 'agent')
    store.track('session-a', consoleTask('fresh', 20), 'human')
    let notifications = 0
    store.subscribe(() => {
      notifications += 1
    })

    // 列表在 10 发出：1 起的那条早该在里面却没有；20 才起的那条本来就不在里面。
    store.sync('session-a', [], 10)

    const [gone, fresh] = store.getSessionState('session-a').tasks
    assert.deepEqual([gone?.status, gone?.acceptsInput], ['unknown', false])
    assert.deepEqual([fresh?.status, fresh?.acceptsInput], ['running', true])
    store.sync('session-a', [consoleTask('fresh', 20)], 30)
    assert.equal(notifications, 1)
  })

  void test('keeps tasks in start order within the history limit and across subscriber teardown', () => {
    const store = new ChatCommandConsoleStateStore(2)
    let notifications = 0
    const unsubscribe = store.subscribe(() => {
      notifications += 1
    })

    store.track('session-a', consoleTask('late', 3), 'agent')
    store.track('session-a', consoleTask('early', 1), 'human')
    unsubscribe()
    store.track('session-a', consoleTask('middle', 2), 'human')

    assert.deepEqual(
      store.getSessionState('session-a').tasks.map((task) => task.taskId),
      ['middle', 'late']
    )
    assert.equal(notifications, 2)
  })
})
