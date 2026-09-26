import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ShellDescriptor } from '@velaros-ai/velaros/shell/contracts'
import type { SystemBackgroundTaskRecord, SystemConsoleOutput } from '@velaros/ipc'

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

function read(fields: Partial<SystemConsoleOutput>): SystemConsoleOutput {
  return {
    taskId: 'task-a',
    text: '',
    cursor: 0,
    droppedChars: 0,
    status: 'running',
    acceptsInput: true,
    ...fields,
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

  void test('appends output from the expected cursor and drops a read that raced another', () => {
    const store = new ChatCommandConsoleStateStore(100)
    store.track('session-a', consoleTask('task-a'), 'human')

    store.applyOutput('session-a', 'task-a', 0, read({ text: 'first\n', cursor: 6 }))
    store.applyOutput('session-a', 'task-a', 0, read({ text: 'first\n', cursor: 6 }))
    store.applyOutput('session-a', 'task-a', 6, read({ text: 'second\n', cursor: 13 }))

    const [task] = store.getSessionState('session-a').tasks
    assert.equal(task?.output, 'first\nsecond\n')
    assert.equal(task?.cursor, 13)
  })

  void test('keeps only the tail of long output and counts what can no longer be seen', () => {
    const store = new ChatCommandConsoleStateStore(100)
    store.track('session-a', consoleTask('task-a'), 'human')

    const text = '🙂'.repeat(10_000)
    store.applyOutput(
      'session-a',
      'task-a',
      0,
      read({ text, cursor: text.length, droppedChars: 5 })
    )

    const [task] = store.getSessionState('session-a').tasks
    assert.equal(task?.output.length, 12_000)
    assert.equal(task?.output.codePointAt(0), '🙂'.codePointAt(0))
    assert.equal(task?.droppedChars, 5 + text.length - 12_000)
  })

  void test('echoes a written line into a pipe console’s output, never into a real terminal’s', () => {
    const store = new ChatCommandConsoleStateStore(100)
    const terminal = consoleTask('task-b', 2)
    terminal.console = { taskId: 'task-b', channel: 'pty', acceptsInput: true, note: '' }
    store.track('session-a', consoleTask('task-a'), 'agent')
    store.track('session-a', terminal, 'agent')

    store.applyOutput('session-a', 'task-a', 0, read({ text: 'name: ', cursor: 6 }))
    store.echoInput('session-a', 'task-a', 'Bob')
    store.echoInput('session-a', 'task-b', 'Bob')
    store.applyOutput('session-a', 'task-a', 6, read({ text: 'hi Bob\n', cursor: 13 }))

    const [pipe, pty] = store.getSessionState('session-a').tasks
    assert.equal(pipe?.output, 'name: Bob\nhi Bob\n')
    assert.equal(pipe?.cursor, 13)
    assert.equal(pty?.output, '')
  })

  void test('records how a task ended and stops taking input', () => {
    const store = new ChatCommandConsoleStateStore(100)
    store.track('session-a', consoleTask('task-a'), 'human')

    store.applyOutput(
      'session-a',
      'task-a',
      0,
      read({ cursor: 0, status: 'exited', acceptsInput: false, exitCode: 2, finishedAt: 9 })
    )

    const [task] = store.getSessionState('session-a').tasks
    assert.equal(task?.status, 'exited')
    assert.equal(task?.acceptsInput, false)
    assert.equal(task?.exitCode, 2)
    assert.equal(task?.finishedAt, 9)
  })

  void test('a task that can no longer be read stops counting as running', () => {
    const store = new ChatCommandConsoleStateStore(100)
    store.track('session-a', consoleTask('task-a'), 'agent')

    store.markUnavailable('session-a', 'task-a')

    const [task] = store.getSessionState('session-a').tasks
    assert.equal(task?.status, 'unknown')
    assert.equal(task?.acceptsInput, false)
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
