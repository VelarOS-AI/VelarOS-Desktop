import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import type { SystemBackgroundTasksChangedEvent } from '@velaros/ipc'

import { readUserFacingErrorMessage } from '@shared/UserFacingError'
import {
  createShellHostRegistry,
  type ShellHostRegistryApi,
} from '@main/application/services/ShellHostRegistry'

let root: string

before(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'velaros-shell-hosts-')))
})

after(async () => {
  await rm(root, { recursive: true, force: true })
})

/** 每个用例一张新表，用完释放，不留后台进程。 */
async function withRegistry(
  run: (shells: ShellHostRegistryApi, events: SystemBackgroundTasksChangedEvent[]) => Promise<void>
): Promise<void> {
  const shells = createShellHostRegistry()
  const events: SystemBackgroundTasksChangedEvent[] = []
  shells.addBackgroundTasksListener((event) => {
    events.push(event)
  })
  try {
    await run(shells, events)
  } finally {
    await shells.dispose()
  }
}

async function startInBackground(
  shells: ShellHostRegistryApi,
  sessionId: string,
  command = 'sleep 30'
): Promise<string> {
  const result = await shells
    .host(root)
    .runCommand(command, { cwd: root, background: true, sessionId })
  const taskId = result.backgroundProcess?.taskId
  assert.ok(taskId, 'background command should register a task')
  return taskId
}

async function waitFor(condition: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition not met in time')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

function userMessageKey(error: unknown): string | undefined {
  return readUserFacingErrorMessage(error)?.key
}

/** 按游标一直读到任务结束，返回读到的全部输出和最后一次读的结果。 */
async function readUntilExit(shells: ShellHostRegistryApi, sessionId: string, taskId: string) {
  const deadline = Date.now() + 5_000
  let text = ''
  let cursor = 0
  for (;;) {
    const read = await shells.readConsoleOutput({ sessionId, taskId, cursor })
    text += read.text
    cursor = read.cursor
    if (read.status === 'exited') return { text, last: read }
    if (Date.now() > deadline) throw new Error('console task did not finish in time')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

void describe('shared shell hosts', () => {
  void test('a background task keeps running and shows up for its session only', async () => {
    await withRegistry(async (shells, events) => {
      const taskId = await startInBackground(shells, 'session-a')

      const own = await shells.listBackgroundTasks({ sessionId: 'session-a', onlyRunning: true })
      assert.deepEqual(
        own.map((task) => [task.id, task.status]),
        [[taskId, 'running']]
      )
      assert.deepEqual(await shells.listBackgroundTasks({ sessionId: 'session-b' }), [])
      assert.deepEqual(
        events.map((event) => [event.changeKind, event.sessionId, event.taskIds]),
        [['recorded', 'session-a', [taskId]]]
      )
    })
  })

  void test('multiple commands share the same root host and task list', async () => {
    await withRegistry(async (shells) => {
      const open = await startInBackground(shells, 'session-a')
      const second = await startInBackground(shells, 'session-a')

      const listed = await shells.listBackgroundTasks({ sessionIds: ['session-a'] })
      assert.deepEqual(new Set(listed.map((task) => task.id)), new Set([open, second]))
      assert.deepEqual(
        (await shells.listBackgroundTasks({ sessionIds: ['session-a'], limit: 1 })).length,
        1
      )
    })
  })

  void test('stopping a task from another session is refused with a readable reason', async () => {
    await withRegistry(async (shells) => {
      const taskId = await startInBackground(shells, 'session-a')

      await assert.rejects(
        shells.terminateBackgroundTask({ taskId, sessionId: 'session-b', force: true }),
        (error: unknown) => userMessageKey(error) === 'errors.backgroundTasks.otherSession'
      )
      await assert.rejects(
        shells.terminateBackgroundTask({ taskId: 'missing', sessionId: 'session-a', force: true }),
        (error: unknown) => userMessageKey(error) === 'errors.backgroundTasks.notFound'
      )
      assert.equal((await shells.listBackgroundTasks({ taskId, onlyRunning: true })).length, 1)
    })
  })

  void test('stopping a task reports it and tells listeners', async () => {
    await withRegistry(async (shells, events) => {
      const taskId = await startInBackground(shells, 'session-a')

      const report = await shells.terminateBackgroundTask({
        taskId,
        sessionId: 'session-a',
        force: false,
      })

      assert.equal(report.terminated, true)
      assert.equal(report.statusBefore, 'running')
      assert.equal(report.statusAfter, 'exited')
      assert.deepEqual(events.at(-1)?.changeKind, 'exited')
      assert.deepEqual(await shells.listBackgroundTasks({ onlyRunning: true }), [])
    })
  })

  void test('stopping a session stops every running task in it and leaves the others', async () => {
    await withRegistry(async (shells) => {
      await startInBackground(shells, 'session-a')
      await startInBackground(shells, 'session-a')
      const other = await startInBackground(shells, 'session-b')

      const result = await shells.terminateSessionBackgroundTasks('session-a', true)

      assert.equal(result.requestedCount, 2)
      assert.equal(result.terminatedCount, 2)
      assert.deepEqual(
        (await shells.listBackgroundTasks({ onlyRunning: true })).map((task) => task.id),
        [other]
      )
    })
  })

  void test('a task that exits on its own is announced once', async () => {
    await withRegistry(async (shells, events) => {
      const taskId = await startInBackground(shells, 'session-a', 'sleep 0.2')

      await waitFor(() => events.some((event) => event.changeKind === 'exited'))

      assert.deepEqual(
        events.map((event) => [event.changeKind, event.taskIds]),
        [
          ['recorded', [taskId]],
          ['exited', [taskId]],
        ]
      )
      const [task] = await shells.listBackgroundTasks({ taskId })
      assert.equal(task?.status, 'exited')
      assert.equal(task?.exitCode, 0)
    })
  })

  void test('stopping everything keeps the hosts usable', async () => {
    await withRegistry(async (shells, events) => {
      await startInBackground(shells, 'session-a')
      await startInBackground(shells, 'session-b')

      await shells.terminateAll()

      assert.deepEqual(await shells.listBackgroundTasks({ onlyRunning: true }), [])
      assert.deepEqual(
        events
          .filter((event) => event.changeKind === 'exited')
          .map((event) => event.sessionId)
          .sort(),
        ['session-a', 'session-b']
      )
      const result = await shells.host(root).runCommand('printf ok', {
        cwd: root,
      })
      assert.equal(result.stdout, 'ok')
    })
  })

  void test('a console command takes typed input and reports how it ended', async () => {
    await withRegistry(async (shells) => {
      const { task } = await shells.startConsoleCommand({
        sessionId: 'session-a',
        command: 'read line; printf "got:%s" "$line"',
        cwd: root,
      })
      assert.equal(task.console?.acceptsInput, true)

      const written = await shells.writeConsoleInput({
        sessionId: 'session-a',
        taskId: task.id,
        text: 'hello',
      })
      assert.equal(written.accepted, true)

      const { text, last } = await readUntilExit(shells, 'session-a', task.id)
      assert.equal(text, 'got:hello')
      assert.equal(last.status, 'exited')
      assert.equal(last.exitCode, 0)
      assert.equal(last.acceptsInput, false)
      assert.ok(last.finishedAt)
    })
  })

  void test('console output keeps characters whose bytes arrive in separate chunks', async () => {
    await withRegistry(async (shells) => {
      // 中 = E4 B8 AD、文 = E6 96 87、🙂 = F0 9F 99 82：第一个字的字节拆在两次输出里。
      const { task } = await shells.startConsoleCommand({
        sessionId: 'session-a',
        command:
          "printf '\\344\\270'; sleep 0.2; printf '\\255\\346\\226\\207\\360\\237\\231\\202'",
        cwd: root,
      })

      const { text } = await readUntilExit(shells, 'session-a', task.id)
      assert.equal(text, '中文🙂')
    })
  })

  void test('interrupting a console command follows the platform control contract', async () => {
    await withRegistry(async (shells) => {
      const { task } = await shells.startConsoleCommand({
        sessionId: 'session-a',
        command: 'sleep 30',
        cwd: root,
      })

      const interrupted = await shells.interruptConsole({ sessionId: 'session-a', taskId: task.id })
      assert.equal(interrupted.accepted, true)

      const { last } = await readUntilExit(shells, 'session-a', task.id)
      assert.equal(last.status, 'exited')
    })
  })

  void test('task ownership follows real terminal receipts and waits for asynchronous cleanup', () => {
    const output = execFileSync(
      process.execPath,
      [join(import.meta.dirname, 'fixtures/shellHostLifecycle.mjs')],
      { encoding: 'utf8', timeout: 10_000 }
    )
    assert.match(output, /Shell host lifecycle verified/u)
  })

  void test('another session cannot read, type into or interrupt a console', async () => {
    await withRegistry(async (shells) => {
      const { task } = await shells.startConsoleCommand({
        sessionId: 'session-a',
        command: 'sleep 30',
        cwd: root,
      })
      const request = { sessionId: 'session-b', taskId: task.id }
      for (const attempt of [
        shells.readConsoleOutput(request),
        shells.writeConsoleInput({ ...request, text: 'x' }),
        shells.interruptConsole(request),
      ])
        await assert.rejects(
          attempt,
          (error: unknown) => userMessageKey(error) === 'errors.backgroundTasks.otherSession'
        )
    })
  })

  void test('after dispose no host is lent and nothing keeps running', async () => {
    const shells = createShellHostRegistry()
    const host = shells.host(root)
    await startInBackground(shells, 'session-a')

    await shells.dispose()

    assert.deepEqual(await shells.listBackgroundTasks({ onlyRunning: true }), [])
    assert.throws(() => shells.host(root), /不再执行命令/)
    await assert.rejects(host.runCommand('printf late', { cwd: root }), /不再执行命令/)
  })
})
